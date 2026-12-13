// End-to-end API tests against a throw-away database. Run with: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diaribox-test-'));
process.env.DB_PATH = path.join(tmp, 'test.sqlite');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-123';
process.env.ADMIN_EMAIL = 'owner@test.local';
process.env.FRONTEND_ORIGIN = '';
process.env.DISABLE_RATE_LIMIT = '1';
process.env.SMTP_HOST = '';
process.env.TELEGRAM_BOT_TOKEN = '';

const { app } = require('../server');
const db = require('../db/db');

let server;
let base;
before(async () => {
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => {
  server.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function call(method, p, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + p, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  let data = null;
  try { data = await res.json(); } catch (e) { /* not json */ }
  return { status: res.status, data };
}

async function register(name, email, password = 'password123') {
  const r = await call('POST', '/auth/register', { body: { name, email, password, phone: '0750 123 4567' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}

let owner;
let alice;
let bob;

test('registration validates input and promotes the owner email', async () => {
  assert.equal((await call('POST', '/auth/register', { body: { name: 'x', email: 'bad', password: 'password123' } })).status, 400);
  assert.equal((await call('POST', '/auth/register', { body: { name: 'x', email: 'a@b.co', password: 'short' } })).status, 400);
  owner = await register('Owner', 'OWNER@test.local');
  assert.equal(owner.user.role, 'admin');
  alice = await register('Alice', 'alice@test.local');
  bob = await register('Bob', 'bob@test.local');
  assert.equal(alice.user.role, 'customer');
  assert.equal((await call('POST', '/auth/register', { body: { name: 'A', email: 'alice@test.local', password: 'password123' } })).status, 409);
});

test('login works and rejects bad passwords', async () => {
  assert.equal((await call('POST', '/auth/login', { body: { email: 'alice@test.local', password: 'nope-nope' } })).status, 401);
  const r = await call('POST', '/auth/login', { body: { email: 'Alice@test.local', password: 'password123' } });
  assert.equal(r.status, 200);
  assert.ok(r.data.token);
});

test('customers cannot reach admin endpoints', async () => {
  assert.equal((await call('GET', '/admin/stats', { token: alice.token })).status, 403);
  assert.equal((await call('GET', '/orders', { token: alice.token })).status, 403);
  assert.equal((await call('GET', '/admin/stats', { token: owner.token })).status, 200);
});

test('custom order price is computed on the server, not trusted from the client', async () => {
  const items = (await call('GET', '/catalog/items')).data.items;
  const picked = items.slice(0, 2);
  const expected = picked.reduce((s, i) => s + i.price, 0);
  const form = new FormData();
  form.append('type', 'custom');
  form.append('price', '1'); // attacker-supplied, must be ignored
  form.append('itemIds', JSON.stringify(picked.map(i => i.id)));
  form.append('aiImagePath', '/uploads/x" onerror="alert(1).jpg'); // must be rejected
  const r = await call('POST', '/orders', { token: alice.token, form });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.price, expected);
  assert.equal(r.data.order.image_path, null);
  assert.equal(r.data.order.items.length, 2);
});

test('quiz order price comes from the budget option and box size', async () => {
  const qs = (await call('GET', '/catalog/questions')).data.questions;
  const budget = qs.find(q => q.key === 'budget').options[0]; // 12000 - 22000
  const form = new FormData();
  form.append('type', 'quiz');
  form.append('title', 'بۆکسی گەورە');
  form.append('budgetOptionId', budget.id);
  form.append('quizSize', '2');
  form.append('price', '0');
  const r = await call('POST', '/orders', { token: alice.token, form });
  assert.equal(r.status, 201);
  assert.equal(r.data.order.price, Math.round(((12000 + 22000) / 2) * 1.35 / 500) * 500);
});

test('non-image uploads are refused', async () => {
  const form = new FormData();
  form.append('text', 'hi');
  form.append('image', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');
  const r = await call('POST', '/posts', { token: bob.token, form });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'invalid_file_type');
});

test('order lifecycle: cancel, approve, deliver, access control', async () => {
  const mine = (await call('GET', '/orders/mine', { token: alice.token })).data.orders;
  assert.equal(mine.length, 2);
  const [o1, o2] = mine;

  assert.equal((await call('GET', `/orders/${o1.id}`, { token: bob.token })).status, 403);
  assert.equal((await call('POST', `/orders/${o1.id}/cancel`, { token: bob.token })).status, 404);

  const c = await call('POST', `/orders/${o1.id}/cancel`, { token: alice.token });
  assert.equal(c.data.order.status, 'canceled');
  assert.equal((await call('PATCH', `/orders/${o1.id}/status`, { token: owner.token, body: { status: 'approved' } })).status, 400);

  assert.equal((await call('PATCH', `/orders/${o2.id}/delivered`, { token: owner.token, body: { delivered: true } })).status, 400);
  const a = await call('PATCH', `/orders/${o2.id}/status`, { token: owner.token, body: { status: 'approved' } });
  assert.equal(a.data.order.status, 'approved');
  const d = await call('PATCH', `/orders/${o2.id}/delivered`, { token: owner.token, body: { delivered: true } });
  assert.equal(d.data.order.delivered, 1);

  const msg = await call('POST', `/orders/${o2.id}/messages`, { token: alice.token, body: { text: 'سڵاو' } });
  assert.equal(msg.status, 201);
  const notifs = (await call('GET', '/notifications', { token: owner.token })).data;
  assert.ok(notifs.unread > 0);
});

test('discount codes are applied once and refunded when the order is rejected', async () => {
  db.prepare("INSERT INTO game_sessions (id, status, scheduled_at) VALUES ('s-test', 'finished', datetime('now'))").run();
  db.prepare("INSERT INTO game_discount_codes (id, session_id, user_id, code, percent) VALUES ('c1', 's-test', ?, 'GIFT50-TEST', 50)").run(bob.user.id);
  const items = (await call('GET', '/catalog/items')).data.items;
  const make = async () => {
    const form = new FormData();
    form.append('type', 'custom');
    form.append('itemIds', JSON.stringify([items[2].id]));
    form.append('discountCode', 'GIFT50-TEST');
    return (await call('POST', '/orders', { token: bob.token, form })).data.order;
  };
  const first = await make();
  assert.equal(first.price, Math.round(items[2].price * 0.5 / 500) * 500);
  assert.equal(first.original_price, items[2].price);
  const second = await make();
  assert.equal(second.price, items[2].price, 'a used code must not apply twice');
  await call('PATCH', `/orders/${first.id}/status`, { token: owner.token, body: { status: 'rejected' } });
  const codes = (await call('GET', '/game/my-codes', { token: bob.token })).data.codes;
  assert.equal(codes[0].used, 0);
});

test('posts: one per day, reactions, comments, saves', async () => {
  const form = new FormData();
  form.append('text', 'یەکەم پۆست');
  const p = await call('POST', '/posts', { token: bob.token, form });
  assert.equal(p.status, 201);
  const form2 = new FormData();
  form2.append('text', 'دووەم');
  assert.equal((await call('POST', '/posts', { token: bob.token, form: form2 })).status, 429);

  const id = p.data.post.id;
  assert.equal((await call('POST', `/posts/${id}/react`, { token: alice.token })).data.reaction_count, 1);
  assert.equal((await call('POST', `/posts/${id}/comments`, { token: alice.token, body: { text: 'جوانە' } })).data.comments.length, 1);
  assert.equal((await call('POST', `/posts/${id}/save`, { token: alice.token })).data.saved_by_me, true);
  const feed = (await call('GET', '/posts', { token: alice.token })).data;
  assert.equal(feed.posts[0].reacted_by_me, true);
  assert.equal((await call('DELETE', `/posts/${id}`, { token: alice.token })).status, 403);
});

test('admin question edits keep budget ranges', async () => {
  const qs = (await call('GET', '/admin/questions', { token: owner.token })).data.questions;
  const budget = qs.find(q => q.key === 'budget');
  const options = budget.options.map(o => ({ ...o, label: o.label + ' ✓' }));
  assert.equal((await call('PUT', `/admin/questions/${budget.id}`, { token: owner.token, body: { options } })).status, 200);
  const after = (await call('GET', '/admin/questions', { token: owner.token })).data.questions.find(q => q.id === budget.id);
  assert.equal(after.options[0].min_price, budget.options[0].min_price);
  assert.equal(after.options[1].label, budget.options[1].label + ' ✓');
});

test('daily game: join, answer, win a discount code', async () => {
  const start = await call('POST', '/admin/game/start-now', { token: owner.token });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  // joining is still allowed during the first question
  assert.equal((await call('POST', '/game/join', { token: alice.token })).status, 201);
  const cur = (await call('GET', '/game/current', { token: alice.token })).data.session;
  assert.equal(cur.status, 'live');
  assert.equal(cur.joined, true);
  const q = db.prepare('SELECT * FROM game_questions WHERE id = ?').get(cur.question.id);
  const ans = await call('POST', '/game/answer', { token: alice.token, body: { optionIdx: q.correct_index } });
  assert.equal(ans.data.correct, true);
  assert.equal((await call('POST', '/game/answer', { token: alice.token, body: { optionIdx: 0 } })).status, 409);

  assert.equal((await call('POST', '/admin/game/end-now', { token: owner.token })).status, 200);
  const done = (await call('GET', '/game/current', { token: alice.token })).data.session;
  assert.equal(done.status, 'finished');
  assert.equal(done.winner.id, alice.user.id);
  assert.match(done.my_discount_code.code, /^GIFT\d+-[0-9A-F]{8}$/);
});

test('admin can export orders as CSV and delete users cleanly', async () => {
  const res = await fetch(`${base}/admin/orders.csv`, { headers: { Authorization: `Bearer ${owner.token}` } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/csv/);
  assert.equal((await call('DELETE', `/admin/users/${bob.user.id}`, { token: owner.token })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM orders WHERE user_id = ?').get(bob.user.id).c, 0);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM game_discount_codes WHERE user_id = ?').get(bob.user.id).c, 0);
  assert.equal((await call('GET', '/auth/me', { token: bob.token })).status, 401);
});

test('unknown API routes return JSON 404', async () => {
  const r = await call('GET', '/does-not-exist');
  assert.equal(r.status, 404);
  assert.equal(r.data.error, 'not_found');
});
