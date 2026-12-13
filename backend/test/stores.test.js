// Marketplace tests: store approval, product review, box orders with store products,
// and store-sponsored game discounts.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diaribox-stores-'));
Object.assign(process.env, {
  DB_PATH: path.join(tmp, 'test.sqlite'),
  UPLOADS_DIR: path.join(tmp, 'uploads'),
  JWT_SECRET: 'test-secret-that-is-long-enough-123',
  ADMIN_EMAIL: 'owner@test.local',
  FRONTEND_ORIGIN: '',
  DISABLE_RATE_LIMIT: '1',
  SMTP_HOST: '',
  TELEGRAM_BOT_TOKEN: '',
});

const { app } = require('../server');
const db = require('../db/db');
const { pickSponsorStore } = require('../services/marketplace');

let server, base, admin, seller, seller2, cust;
before(async () => {
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  admin = await reg('Owner', 'owner@test.local');
  seller = await reg('Seller', 'seller@test.local');
  seller2 = await reg('Seller Two', 'seller2@test.local');
  cust = await reg('Cust', 'cust@test.local');
});
after(() => { server.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function call(method, p, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, data };
}
async function reg(name, email) {
  return (await call('POST', '/auth/register', { body: { name, email, password: 'password123', phone: '0750 123 4567' } })).data;
}

let store, productA, productB, store2, product2;

test('opening a store requires accepting the sponsorship terms and admin approval', async () => {
  const terms = await call('GET', '/stores/terms');
  assert.equal(typeof terms.data.discountPercent, 'number');

  let r = await call('POST', '/stores', { token: seller.token, body: { name: 'گوڵفرۆشی ئاسۆ', phone: '0750 123 4567' } });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'terms_required');

  r = await call('POST', '/stores', { token: seller.token, body: { name: 'گوڵفرۆشی ئاسۆ', phone: '0750 123 4567', city: 'هەولێر', agreeSponsor: true } });
  assert.equal(r.status, 201);
  store = r.data.store;
  assert.equal(store.status, 'pending');
  assert.ok(store.sponsor_agreed_at);

  r = await call('POST', '/stores', { token: seller.token, body: { name: 'دووەم', phone: '1', agreeSponsor: true } });
  assert.equal(r.status, 409, 'one store per user');

  assert.equal((await call('GET', `/stores/${store.id}`)).status, 404, 'pending store is hidden');
  assert.equal((await call('GET', '/stores')).data.stores.length, 0);
});

test('only admins can review stores', async () => {
  assert.equal((await call('GET', '/stores/admin/all', { token: seller.token })).status, 403);
  assert.equal((await call('PATCH', `/stores/admin/${store.id}/status`, { token: seller.token, body: { status: 'approved' } })).status, 403);
});

test('products stay hidden until both the store and the product are approved', async () => {
  let r = await call('POST', '/stores/mine/products', { token: seller.token, body: { name: 'گوڵی سوور', price: 10 } });
  assert.equal(r.status, 400, 'price too low');
  r = await call('POST', '/stores/mine/products', { token: seller.token, body: { name: 'گوڵی سوور', price: 20000, description: 'دەستەیەک گوڵ' } });
  assert.equal(r.status, 201);
  productA = r.data.product;
  assert.equal(productA.status, 'pending');
  productB = (await call('POST', '/stores/mine/products', { token: seller.token, body: { name: 'شەمامە', price: 8000 } })).data.product;

  await call('PATCH', `/stores/admin/${store.id}/status`, { token: admin.token, body: { status: 'approved' } });
  let pub = await call('GET', `/stores/${store.id}`);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.products.length, 0, 'products not approved yet');
  assert.equal((await call('GET', '/stores')).data.stores.length, 0, 'store with nothing to sell is not listed');

  const all = await call('GET', '/stores/admin/all', { token: admin.token });
  assert.equal(all.data.pendingProducts.length, 2);
  await call('PATCH', `/stores/admin/products/${productA.id}/status`, { token: admin.token, body: { status: 'approved' } });
  await call('PATCH', `/stores/admin/products/${productB.id}/status`, { token: admin.token, body: { status: 'approved' } });

  pub = await call('GET', `/stores/${store.id}`);
  assert.equal(pub.data.products.length, 2);
  assert.equal(pub.data.store.owner_id, undefined, 'owner id not exposed');
  const list = (await call('GET', '/stores')).data.stores;
  assert.equal(list.length, 1);
  assert.equal(list[0].product_count, 2);

  const notes = db.prepare('SELECT title FROM notifications WHERE user_id = ?').all(seller.user.id).map(n => n.title);
  assert.ok(notes.some(t => t.includes('پەسەندکرا')), 'seller is notified');
});

test('editing a product sends it back to review; hiding needs no review', async () => {
  let r = await call('PUT', `/stores/mine/products/${productB.id}`, { token: seller.token, body: { name: 'شەمامەی گەورە', price: 9000 } });
  assert.equal(r.data.product.status, 'pending');
  assert.equal((await call('GET', `/stores/${store.id}`)).data.products.length, 1);
  await call('PATCH', `/stores/admin/products/${productB.id}/status`, { token: admin.token, body: { status: 'approved' } });

  r = await call('PATCH', `/stores/mine/products/${productB.id}/active`, { token: seller.token, body: { active: false } });
  assert.equal(r.data.product.status, 'approved');
  assert.equal((await call('GET', `/stores/${store.id}`)).data.products.length, 1, 'hidden product not shown');
  await call('PATCH', `/stores/mine/products/${productB.id}/active`, { token: seller.token, body: { active: true } });

  // another seller cannot touch it
  assert.equal((await call('DELETE', `/stores/mine/products/${productB.id}`, { token: seller2.token })).status, 404);
});

test('a box can mix Diari Box items and store products; price is computed on the server', async () => {
  const item = db.prepare('SELECT id, price FROM box_items WHERE active = 1 LIMIT 1').get();
  const r = await call('POST', '/orders', { token: cust.token, body: { type: 'custom', itemIds: JSON.stringify([item.id]), productIds: JSON.stringify([productA.id, productB.id, 'fake-id']), price: 1 } });
  assert.equal(r.status, 201);
  const o = r.data.order;
  assert.equal(o.price, item.price + 20000 + 9000);
  const products = o.items.filter(i => i.kind === 'product');
  assert.equal(products.length, 2);
  assert.equal(products[0].store_name, 'گوڵفرۆشی ئاسۆ');

  // the store sees it only after admin approval, and without customer data
  assert.equal((await call('GET', '/stores/mine/orders', { token: seller.token })).data.orders.length, 0);
  await call('PATCH', `/orders/${o.id}/status`, { token: admin.token, body: { status: 'approved' } });
  const so = (await call('GET', '/stores/mine/orders', { token: seller.token })).data.orders;
  assert.equal(so.length, 1);
  assert.equal(so[0].items.length, 2);
  assert.equal(so[0].total, 29000);
  assert.ok(!JSON.stringify(so).includes('cust@test.local'));
});

test('a store-sponsored game code only discounts that store\'s products', async () => {
  // second store, approved, with one product
  store2 = (await call('POST', '/stores', { token: seller2.token, body: { name: 'شیرینی ڕۆژ', phone: '0751 123 4567', agreeSponsor: 'true' } })).data.store;
  product2 = (await call('POST', '/stores/mine/products', { token: seller2.token, body: { name: 'کێک', price: 15000 } })).data.product;
  await call('PATCH', `/stores/admin/${store2.id}/status`, { token: admin.token, body: { status: 'approved' } });
  await call('PATCH', `/stores/admin/products/${product2.id}/status`, { token: admin.token, body: { status: 'approved' } });

  const sponsor = pickSponsorStore();
  assert.ok([store.id, store2.id].includes(sponsor.id), 'sponsor is one of the approved stores');

  const sess = db.prepare("INSERT INTO game_sessions (id, status, scheduled_at) VALUES ('s-test', 'finished', datetime('now'))").run();
  assert.ok(sess);
  db.prepare("INSERT INTO game_discount_codes (id, session_id, user_id, code, percent, store_id) VALUES ('c1', 's-test', ?, 'GIFT50-TEST0001', 50, ?)")
    .run(cust.user.id, store.id);

  const codes = (await call('GET', '/game/my-codes', { token: cust.token })).data.codes;
  assert.equal(codes[0].store.name, 'گوڵفرۆشی ئاسۆ');

  // box without the sponsor's products → refused, code stays unused
  let r = await call('POST', '/orders', { token: cust.token, body: { type: 'custom', productIds: JSON.stringify([product2.id]), discountCode: 'GIFT50-TEST0001' } });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'discount_store_mismatch');
  assert.equal(db.prepare("SELECT used FROM game_discount_codes WHERE id = 'c1'").get().used, 0);

  // with the sponsor's product: 50% off 20,000 only → 10,000 + 15,000
  r = await call('POST', '/orders', { token: cust.token, body: { type: 'custom', productIds: JSON.stringify([productA.id, product2.id]), discountCode: 'GIFT50-TEST0001' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.order.original_price, 35000);
  assert.equal(r.data.order.price, 25000);
  assert.equal(r.data.order.discount_amount, 10000);
  assert.equal(r.data.order.sponsor_store_id, store.id);
  const rows = db.prepare('SELECT store_id, sponsored FROM order_store_items WHERE order_id = ?').all(r.data.order.id);
  assert.deepEqual(rows.find(x => x.store_id === store.id).sponsored, 1);
  assert.deepEqual(rows.find(x => x.store_id === store2.id).sponsored, 0);

  // once approved, the sponsor store sees the same percent and the exact dinar amount it bears;
  // the other store in the box bears nothing
  await call('PATCH', `/orders/${r.data.order.id}/status`, { token: admin.token, body: { status: 'approved' } });
  const mine = (await call('GET', '/stores/mine/orders', { token: seller.token })).data;
  const so = mine.orders.find(o => o.id === r.data.order.id);
  assert.equal(so.sponsor_percent, 50);
  assert.equal(so.total, 20000);
  assert.equal(so.discount_amount, 10000);
  assert.equal(so.net, 10000);
  assert.equal(mine.summary.discount, 10000);
  assert.equal(mine.summary.net, mine.summary.gross - 10000);
  const other = (await call('GET', '/stores/mine/orders', { token: seller2.token })).data.orders.find(o => o.id === r.data.order.id);
  assert.equal(other.discount_amount, 0);
  assert.equal(other.net, 15000);

  // rejecting the order gives the code back
  await call('PATCH', `/orders/${r.data.order.id}/status`, { token: admin.token, body: { status: 'rejected' } });
  assert.equal(db.prepare("SELECT used FROM game_discount_codes WHERE id = 'c1'").get().used, 0);
});

test('a suspended store disappears, and its sponsored code then covers the whole order', async () => {
  await call('PATCH', `/stores/admin/${store.id}/status`, { token: admin.token, body: { status: 'suspended', note: 'تاقیکردنەوە' } });
  assert.equal((await call('GET', `/stores/${store.id}`)).status, 404);
  assert.equal((await call('GET', `/stores/products?ids=${productA.id}`)).data.products.length, 0);

  const r = await call('POST', '/orders', { token: cust.token, body: { type: 'custom', productIds: JSON.stringify([product2.id]), discountCode: 'GIFT50-TEST0001' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.order.price, 7500, '50% of 15,000');
  assert.equal(r.data.order.sponsor_store_id, null);

  const edit = await call('PUT', '/stores/mine', { token: seller.token, body: { name: 'نوێ', phone: '1' } });
  assert.equal(edit.status, 403, 'suspended store cannot be edited');
});

test('editing an approved store\'s public details sends it back to review', async () => {
  const r = await call('PUT', '/stores/mine', { token: seller2.token, body: { name: 'شیرینی ڕۆژی نوێ', phone: '0751 123 4567' } });
  assert.equal(r.data.reReview, true);
  assert.equal(r.data.store.status, 'pending');
  assert.equal((await call('GET', `/stores/${store2.id}`)).status, 404);
  const phoneOnly = await call('PATCH', `/stores/admin/${store2.id}/status`, { token: admin.token, body: { status: 'approved' } });
  assert.equal(phoneOnly.data.store.status, 'approved');
  const r2 = await call('PUT', '/stores/mine', { token: seller2.token, body: { name: 'شیرینی ڕۆژی نوێ', phone: '0770 123 4567' } });
  assert.equal(r2.data.reReview, false, 'changing only the phone keeps it live');
});

test('a store page shows its owner; only admins can open a member profile', async () => {
  const list = (await call('GET', '/stores')).data.stores;
  const s = list.find(x => x.id === store.id) || list[0];
  assert.ok(s && s.owner && s.owner.name, 'owner name on the public store');
  assert.equal(s.owner.email, undefined, 'no private details in public');
  const page = (await call('GET', `/stores/${s.id}`)).data.store;
  assert.ok(page.owner.id && 'avatar_path' in page.owner);

  // customers and store owners can't read profiles
  assert.equal((await call('GET', `/admin/users/${page.owner.id}`, { token: cust.token })).status, 403);
  assert.equal((await call('GET', `/admin/users/${page.owner.id}`)).status, 401);
  // an admin sees the full profile, the store and posts
  const prof = await call('GET', `/admin/users/${page.owner.id}`, { token: admin.token });
  assert.equal(prof.status, 200);
  assert.ok(prof.data.user.email);
  assert.equal(prof.data.store.id, s.id);
  assert.equal(typeof prof.data.postCount, 'number');
  assert.ok(Array.isArray(prof.data.posts));
});
