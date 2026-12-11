// Payment flow tests. FIB and Stripe are stubbed (no network, no real money).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diaribox-pay-'));
Object.assign(process.env, {
  DB_PATH: path.join(tmp, 'test.sqlite'),
  UPLOADS_DIR: path.join(tmp, 'uploads'),
  JWT_SECRET: 'test-secret-that-is-long-enough-123',
  ADMIN_EMAIL: 'owner@test.local',
  FRONTEND_ORIGIN: '',
  DISABLE_RATE_LIMIT: '1',
  SMTP_HOST: '',
  PAYMENT_TEST_MODE: '1',
  FIB_CLIENT_ID: 'fib-id',
  FIB_CLIENT_SECRET: 'fib-secret',
  STRIPE_SECRET_KEY: 'sk_test_x',
  IQD_PER_USD: '1300',
});

// --- fake providers ---
const realFetch = global.fetch;
const fake = { fibStatus: 'UNPAID', stripeStatus: 'unpaid', fibCreated: null, stripeParams: null };
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (u.includes('/openid-connect/token')) return json({ access_token: 'tok', expires_in: 60 });
  if (u.endsWith('/protected/v1/payments') && opts.method === 'POST') {
    fake.fibCreated = JSON.parse(opts.body);
    return json({ paymentId: 'fib-123', readableCode: 'ABCD-1234', qrCode: 'data:image/png;base64,AAAA', personalAppLink: 'https://fib.iq/pay', validUntil: '2030-01-01T00:00:00Z' }, 202);
  }
  if (u.includes('/protected/v1/payments/fib-123/status')) return json({ paymentId: 'fib-123', status: fake.fibStatus });
  if (u.includes('/protected/v1/payments/') && u.endsWith('/cancel')) return new Response(null, { status: 204 });
  if (u === 'https://api.stripe.com/v1/checkout/sessions') {
    fake.stripeParams = new URLSearchParams(String(opts.body));
    return json({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1', payment_status: 'unpaid', status: 'open' });
  }
  if (u.startsWith('https://api.stripe.com/v1/checkout/sessions/cs_test_1')) return json({ id: 'cs_test_1', payment_status: fake.stripeStatus, status: 'complete' });
  return realFetch(url, opts);
};

const { app } = require('../server');
const db = require('../db/db');

let server, base, owner, cust;
before(async () => {
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  owner = await reg('Owner', 'owner@test.local');
  cust = await reg('Cust', 'cust@test.local');
});
after(() => { server.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function call(method, p, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await realFetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  let data = null;
  try { data = await res.json(); } catch (e) { /* redirect / empty */ }
  return { status: res.status, data, headers: res.headers };
}
async function reg(name, email) {
  return (await call('POST', '/auth/register', { body: { name, email, password: 'password123' } })).data;
}
async function approvedOrder() {
  const items = (await call('GET', '/catalog/items')).data.items;
  const form = new FormData();
  form.append('type', 'custom');
  form.append('itemIds', JSON.stringify([items[0].id, items[1].id]));
  const r = await realFetch(`${base}/orders`, { method: 'POST', headers: { Authorization: `Bearer ${cust.token}` }, body: form });
  const order = (await r.json()).order;
  await call('PATCH', `/orders/${order.id}/status`, { token: owner.token, body: { status: 'approved' } });
  return order;
}

test('all configured methods are offered', async () => {
  const ids = (await call('GET', '/payments/methods')).data.methods.map(m => m.id);
  assert.deepEqual(ids, ['cod', 'fib', 'stripe', 'test']);
});

test('cannot pay before approval, or for someone else\'s order', async () => {
  const items = (await call('GET', '/catalog/items')).data.items;
  const form = new FormData();
  form.append('type', 'custom');
  form.append('itemIds', JSON.stringify([items[0].id]));
  const r = await realFetch(`${base}/orders`, { method: 'POST', headers: { Authorization: `Bearer ${cust.token}` }, body: form });
  const order = (await r.json()).order;
  assert.equal((await call('POST', `/payments/orders/${order.id}`, { token: cust.token, body: { method: 'test' } })).status, 400);
  await call('PATCH', `/orders/${order.id}/status`, { token: owner.token, body: { status: 'approved' } });
  assert.equal((await call('POST', `/payments/orders/${order.id}`, { token: owner.token, body: { method: 'test' } })).status, 404);
});

test('test payment marks the order paid and blocks rejecting it', async () => {
  const order = await approvedOrder();
  const start = await call('POST', `/payments/orders/${order.id}`, { token: cust.token, body: { method: 'test' } });
  assert.equal(start.status, 201);
  assert.equal(start.data.payment.amount, order.price);
  const done = await call('POST', `/payments/${start.data.payment.id}/confirm-test`, { token: cust.token });
  assert.equal(done.data.payment.status, 'paid');
  const o = (await call('GET', `/orders/${order.id}`, { token: cust.token })).data.order;
  assert.equal(o.payment_status, 'paid');
  assert.equal(o.payment.status, 'paid');
  assert.equal((await call('POST', `/payments/orders/${order.id}`, { token: cust.token, body: { method: 'test' } })).status, 400);
  assert.equal((await call('PATCH', `/orders/${order.id}/status`, { token: owner.token, body: { status: 'rejected' } })).status, 400);
});

test('cash on delivery, then the admin records the cash', async () => {
  const order = await approvedOrder();
  await call('POST', `/payments/orders/${order.id}`, { token: cust.token, body: { method: 'cod' } });
  let o = (await call('GET', `/orders/${order.id}`, { token: cust.token })).data.order;
  assert.equal(o.payment_status, 'cod');
  assert.equal((await call('PATCH', `/orders/${order.id}/paid`, { token: cust.token })).status, 403);
  o = (await call('PATCH', `/orders/${order.id}/paid`, { token: owner.token })).data.order;
  assert.equal(o.payment_status, 'paid');
  assert.equal(o.payment_method, 'cod');
});

test('FIB: QR code returned, paid only after FIB confirms', async () => {
  const order = await approvedOrder();
  const start = await call('POST', `/payments/orders/${order.id}`, { token: cust.token, body: { method: 'fib' } });
  assert.equal(start.status, 201);
  assert.equal(fake.fibCreated.monetaryValue.currency, 'IQD');
  assert.equal(fake.fibCreated.monetaryValue.amount, order.price.toFixed(2));
  assert.equal(start.data.payment.details.readableCode, 'ABCD-1234');
  const pid = start.data.payment.id;

  // a forged callback while FIB still says UNPAID must not mark it paid
  await call('POST', '/payments/fib/callback', { body: { id: 'fib-123', status: 'PAID' } });
  assert.equal((await call('GET', `/payments/${pid}`, { token: cust.token })).data.payment.status, 'pending');

  fake.fibStatus = 'PAID';
  await call('POST', '/payments/fib/callback', { body: { id: 'fib-123', status: 'PAID' } });
  assert.equal((await call('GET', `/orders/${order.id}`, { token: cust.token })).data.order.payment_status, 'paid');
});

test('Stripe: converted to USD cents, verified on return', async () => {
  const order = await approvedOrder();
  const start = await call('POST', `/payments/orders/${order.id}`, { token: cust.token, body: { method: 'stripe' } });
  assert.equal(start.status, 201);
  assert.equal(fake.stripeParams.get('line_items[0][price_data][currency]'), 'usd');
  assert.equal(fake.stripeParams.get('line_items[0][price_data][unit_amount]'), String(Math.round((order.price / 1300) * 100)));
  assert.equal(start.data.payment.details.checkoutUrl, 'https://checkout.stripe.com/c/pay/cs_test_1');

  const pid = start.data.payment.id;
  let r = await call('GET', `/payments/stripe/return?pid=${pid}`);
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /payment=pending/);

  fake.stripeStatus = 'paid';
  r = await call('GET', `/payments/stripe/return?pid=${pid}`);
  assert.match(r.headers.get('location'), /payment=success/);
  assert.equal((await call('GET', `/orders/${order.id}`, { token: cust.token })).data.order.payment_status, 'paid');
  const n = (await call('GET', '/notifications', { token: cust.token })).data.notifications;
  assert.ok(n.some(x => x.title.includes('پارەدان')));
});
