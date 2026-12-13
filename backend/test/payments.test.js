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
  TELEGRAM_BOT_TOKEN: '',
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
  return (await call('POST', '/auth/register', { body: { name, email, password: 'password123', phone: '0750 123 4567' } })).data;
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

async function newOrder(note = '', itemIdx = 0) {
  const items = (await call('GET', '/catalog/items')).data.items;
  const form = new FormData();
  form.append('type', 'custom');
  form.append('itemIds', JSON.stringify([items[itemIdx].id]));
  if (note) form.append('details', note);
  const r = await realFetch(`${base}/orders`, { method: 'POST', headers: { Authorization: `Bearer ${cust.token}` }, body: form });
  return (await r.json()).order;
}
async function payTest(order) {
  const start = await call('POST', `/payments/orders/${order.id}`, { token: cust.token, body: { method: 'test' } });
  assert.equal(start.status, 201);
  return call('POST', `/payments/${start.data.payment.id}/confirm-test`, { token: cust.token });
}

test('customers can pay when sending the order, but not for someone else\'s or a rejected one', async () => {
  const order = await newOrder('تکایە کارتێکی سووری تێدا بێت');
  assert.equal(order.status, 'pending');
  assert.equal((await call('POST', `/payments/orders/${order.id}`, { token: owner.token, body: { method: 'test' } })).status, 404);
  const done = await payTest(order);
  assert.equal(done.data.payment.status, 'paid');
  const o = (await call('GET', `/orders/${order.id}`, { token: cust.token })).data.order;
  assert.equal(o.status, 'pending'); // a written request needs the admin
  assert.equal(o.payment_status, 'paid');

  const rejected = await newOrder();
  await call('PATCH', `/orders/${rejected.id}/status`, { token: owner.token, body: { status: 'rejected' } });
  const r = await call('POST', `/payments/orders/${rejected.id}`, { token: cust.token, body: { method: 'test' } });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'not_payable');
});

test('test payment marks the order paid; it cannot be paid twice', async () => {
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
});

test('rejecting a paid order flags a refund; the admin records it; it cannot be re-approved', async () => {
  const order = await newOrder();
  await payTest(order);
  const rej = await call('PATCH', `/orders/${order.id}/status`, { token: owner.token, body: { status: 'rejected' } });
  assert.equal(rej.status, 200);
  assert.equal(rej.data.order.payment_status, 'refund_due');
  assert.equal((await call('PATCH', `/orders/${order.id}/status`, { token: owner.token, body: { status: 'approved' } })).status, 400);
  assert.equal((await call('PATCH', `/orders/${order.id}/refunded`, { token: cust.token })).status, 403);
  const ref = await call('PATCH', `/orders/${order.id}/refunded`, { token: owner.token });
  assert.equal(ref.data.order.payment_status, 'refunded');
  assert.equal((await call('PATCH', `/orders/${order.id}/refunded`, { token: owner.token })).status, 400);
});

test('a customer canceling a paid order gets a refund; an unfinished payment is closed', async () => {
  const paid = await newOrder('شتێکی تایبەت');
  await payTest(paid);
  let c = await call('POST', `/orders/${paid.id}/cancel`, { token: cust.token });
  assert.equal(c.data.order.status, 'canceled');
  assert.equal(c.data.order.payment_status, 'refund_due');

  const open = await newOrder();
  fake.fibStatus = 'UNPAID';
  await call('POST', `/payments/orders/${open.id}`, { token: cust.token, body: { method: 'fib' } });
  c = await call('POST', `/orders/${open.id}/cancel`, { token: cust.token });
  assert.equal(c.data.order.payment_status, 'unpaid');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments WHERE order_id = ? AND status = 'pending'").get(open.id).n, 0);
});

test('a payment that arrives after the order was rejected becomes a refund', async () => {
  const order = await newOrder();
  const start = await call('POST', `/payments/orders/${order.id}`, { token: cust.token, body: { method: 'test' } });
  // simulate the provider confirming late: the attempt is still open in the provider's eyes
  await call('PATCH', `/orders/${order.id}/status`, { token: owner.token, body: { status: 'rejected' } });
  db.prepare("UPDATE payments SET status = 'pending' WHERE id = ?").run(start.data.payment.id);
  require('../routes/payments').markPaid(start.data.payment.id);
  const o = (await call('GET', `/orders/${order.id}`, { token: owner.token })).data.order;
  assert.equal(o.status, 'rejected');
  assert.equal(o.payment_status, 'refund_due');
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

test('a paid builder box with available items is approved automatically', async () => {
  const order = await newOrder();
  await payTest(order);
  const o = (await call('GET', `/orders/${order.id}`, { token: cust.token })).data.order;
  assert.equal(o.status, 'approved');
  assert.equal(o.auto_approved, 1);
  const admins = db.prepare("SELECT title FROM notifications WHERE user_id = ? ORDER BY rowid DESC LIMIT 3").all(owner.user.id).map(n => n.title);
  assert.ok(admins.some(t => t.includes('ئۆتۆماتیکی')), admins.join('|'));
});

test('paid orders that need a human stay pending, with the reason sent to the admin', async () => {
  // 1) the customer wrote something we may not stock
  const noted = await newOrder('مۆمی بۆنی لاڤەندەر');
  await payTest(noted);
  let o = (await call('GET', `/orders/${noted.id}`, { token: owner.token })).data.order;
  assert.equal(o.status, 'pending');
  assert.match(o.review_reason, /لاڤەندەر/);
  const n = db.prepare("SELECT title, body FROM notifications WHERE user_id = ? ORDER BY rowid DESC LIMIT 1").get(owner.user.id);
  assert.match(n.title, /پەسەندکردنی تۆیە/);
  assert.match(n.body, /لاڤەندەر/);

  // 2) an item became unavailable before the payment arrived
  const items = (await call('GET', '/catalog/items')).data.items;
  const gone = await newOrder('', 2);
  db.prepare('UPDATE box_items SET active = 0 WHERE id = ?').run(items[2].id);
  await payTest(gone);
  o = (await call('GET', `/orders/${gone.id}`, { token: owner.token })).data.order;
  assert.equal(o.status, 'pending');
  assert.match(o.review_reason, /بەردەست نین/);
  db.prepare('UPDATE box_items SET active = 1 WHERE id = ?').run(items[2].id);

  // 3) quiz boxes are always picked by hand
  const form = new FormData();
  form.append('type', 'quiz'); form.append('title', 'بۆکسی پرسیار'); form.append('quizSize', '1');
  const quiz = (await (await realFetch(`${base}/orders`, { method: 'POST', headers: { Authorization: `Bearer ${cust.token}` }, body: form })).json()).order;
  await payTest(quiz);
  assert.equal((await call('GET', `/orders/${quiz.id}`, { token: owner.token })).data.order.status, 'pending');

  // a manual approval clears the reason
  o = (await call('PATCH', `/orders/${noted.id}/status`, { token: owner.token, body: { status: 'approved' } })).data.order;
  assert.equal(o.status, 'approved');
  assert.equal(o.review_reason, null);
  assert.equal(o.auto_approved, 0);
});

test('the admin can switch automatic approval off', async () => {
  assert.equal((await call('PUT', '/admin/shop/settings', { token: cust.token, body: { autoApprovePaid: false } })).status, 403);
  let r = await call('PUT', '/admin/shop/settings', { token: owner.token, body: { autoApprovePaid: false } });
  assert.equal(r.data.settings.autoApprovePaid, false);
  const order = await newOrder();
  await payTest(order);
  const o = (await call('GET', `/orders/${order.id}`, { token: owner.token })).data.order;
  assert.equal(o.status, 'pending');
  assert.match(o.review_reason, /ناچالاکە/);
  r = await call('PUT', '/admin/shop/settings', { token: owner.token, body: { autoApprovePaid: true } });
  assert.equal((await call('GET', '/admin/shop/settings', { token: owner.token })).data.settings.autoApprovePaid, true);
});
