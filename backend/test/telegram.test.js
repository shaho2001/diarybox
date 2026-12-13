// Phone verification with the Telegram bot. The Telegram API is stubbed (no network).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diaribox-tg-'));
Object.assign(process.env, {
  DB_PATH: path.join(tmp, 'test.sqlite'),
  UPLOADS_DIR: path.join(tmp, 'uploads'),
  JWT_SECRET: 'test-secret-that-is-long-enough-123',
  ADMIN_EMAIL: 'owner@test.local',
  FRONTEND_ORIGIN: '',
  DISABLE_RATE_LIMIT: '1',
  SMTP_HOST: '',
  WHATSAPP_TOKEN: '',
  WHATSAPP_PHONE_NUMBER_ID: '',
  TELEGRAM_BOT_TOKEN: '123:test-token',
});

const realFetch = global.fetch;
const sent = [];
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith('https://api.telegram.org/bot123:test-token/')) {
    const method = u.split('/').pop();
    const body = opts.body ? JSON.parse(opts.body) : {};
    if (method === 'getMe') return new Response(JSON.stringify({ ok: true, result: { username: 'DiariBoxBot' } }));
    if (method === 'sendMessage') { sent.push(body); return new Response(JSON.stringify({ ok: true, result: {} })); }
    return new Response(JSON.stringify({ ok: true, result: true }));
  }
  return realFetch(url, opts);
};

const { app } = require('../server');
const db = require('../db/db');
const tgv = require('../services/telegramVerify');

let server, base;
before(async () => {
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function call(method, p, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await realFetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, data };
}
async function reg(name, email) {
  return (await call('POST', '/auth/register', { body: { name, email, password: 'password123' } })).data;
}
const msg = (from, extra) => ({ update_id: Math.floor(Math.random() * 1e9), message: { chat: { id: from, type: 'private' }, from: { id: from, first_name: 'Lana' }, ...extra } });

test('providers report telegram mode; an account without a phone must do the phone step', async () => {
  const p = await call('GET', '/auth/providers');
  assert.equal(p.data.phoneVerification, 'telegram');
  const a = await reg('Lana', 'lana@test.local');
  assert.equal(a.user.needs_phone, true);
});

test('the bot verifies the typed number when the same Telegram account shares it', async () => {
  const a = await reg('Aram', 'aram@test.local');
  // a number is required first
  assert.equal((await call('POST', '/auth/phone/telegram', { token: a.token })).data.error, 'invalid_phone');
  const link = await call('POST', '/auth/phone/telegram', { token: a.token, body: { phone: '0750 111 2233' } });
  assert.equal(link.status, 200, JSON.stringify(link.data));
  assert.match(link.data.url, /^https:\/\/t\.me\/DiariBoxBot\?start=[\w-]+$/);
  const t = link.data.token;
  assert.equal((await call('GET', `/auth/phone/telegram/${t}`, { token: a.token })).data.state, 'pending');

  await tgv.handleUpdate(msg(111, { text: `/start ${t}` }));
  const ask = sent[sent.length - 1];
  assert.equal(ask.reply_markup.keyboard[0][0].request_contact, true);
  assert.match(ask.text, /0750 111 2233/);

  // somebody else's contact card is refused
  await tgv.handleUpdate(msg(111, { contact: { phone_number: '9647509999999', user_id: 222 } }));
  assert.match(sent[sent.length - 1].text, /ژمارەی خۆت/);
  assert.equal((await call('GET', `/auth/phone/telegram/${t}`, { token: a.token })).data.state, 'pending');

  // their own contact verifies the account
  await tgv.handleUpdate(msg(111, { contact: { phone_number: '9647501112233', user_id: 111 } }));
  assert.match(sent[sent.length - 1].text, /✅/);
  const st = await call('GET', `/auth/phone/telegram/${t}`, { token: a.token });
  assert.equal(st.data.state, 'done');
  assert.equal(st.data.user.phone, '+9647501112233');
  assert.equal(st.data.user.phone_verified, true);
  assert.equal(st.data.user.needs_phone, false);

  // another account's link can't be finished from a different Telegram account than the one that opened it
  const b = await reg('Shno', 'shno@test.local');
  // a number already verified on another account can't even get a link
  assert.equal((await call('POST', '/auth/phone/telegram', { token: b.token, body: { phone: '07501112233' } })).status, 409);
  const lb = (await call('POST', '/auth/phone/telegram', { token: b.token, body: { phone: '07504445566' } })).data;
  await tgv.handleUpdate(msg(333, { text: `/start ${lb.token}` }));
  await tgv.handleUpdate(msg(444, { contact: { phone_number: '9647504445566', user_id: 444 } }));
  assert.equal((await call('GET', `/auth/phone/telegram/${lb.token}`, { token: b.token })).data.state, 'pending');
});

test('a Telegram account with a different number than the typed one verifies nothing', async () => {
  const a = await reg('Rezan', 'rezan@test.local');
  const l = (await call('POST', '/auth/phone/telegram', { token: a.token, body: { phone: '0750 222 3344' } })).data;
  await tgv.handleUpdate(msg(777, { text: `/start ${l.token}` }));
  await tgv.handleUpdate(msg(777, { contact: { phone_number: '9647709998877', user_id: 777 } }));
  assert.match(sent[sent.length - 1].text, /وەک یەک نین/);
  const st = (await call('GET', `/auth/phone/telegram/${l.token}`, { token: a.token })).data;
  assert.equal(st.state, 'mismatch');
  assert.equal(st.phone, '+9647502223344');
  assert.equal(st.telegramPhone, '+9647709998877');
  const me = (await call('GET', '/auth/me', { token: a.token })).data.user;
  assert.equal(me.phone, null);
  assert.equal(me.phone_verified, false);
  assert.equal(me.needs_phone, true);

  // typing the Telegram account's own number then works
  const l2 = (await call('POST', '/auth/phone/telegram', { token: a.token, body: { phone: '0770 999 8877' } })).data;
  await tgv.handleUpdate(msg(777, { text: `/start ${l2.token}` }));
  await tgv.handleUpdate(msg(777, { contact: { phone_number: '+9647709998877', user_id: 777 } }));
  const done = (await call('GET', `/auth/phone/telegram/${l2.token}`, { token: a.token })).data;
  assert.equal(done.state, 'done');
  assert.equal(done.user.phone_verified, true);
});

test('an unknown or used link only gets a friendly message', async () => {
  await tgv.handleUpdate(msg(555, { text: '/start nonsense' }));
  assert.match(sent[sent.length - 1].text, /بەسەرچووە/);
  // someone else's status can't be read
  const a = await reg('Dara', 'dara@test.local');
  const b = await reg('Hevi', 'hevi@test.local');
  const l = (await call('POST', '/auth/phone/telegram', { token: a.token, body: { phone: '07505556677' } })).data;
  assert.equal((await call('GET', `/auth/phone/telegram/${l.token}`, { token: b.token })).data.state, 'expired');
});

test('without Telegram the typed number waits for an admin, who approves or rejects it', async () => {
  const admin = await reg('Owner', 'owner@test.local');
  const a = await reg('Karwan', 'karwan@test.local');
  const r = await call('POST', '/auth/phone/start', { token: a.token, body: { phone: '0750 777 8899' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.review, true);
  assert.equal(r.data.user.phone, '+9647507778899');
  assert.equal(r.data.user.phone_verified, false);
  assert.equal(r.data.user.phone_pending, true);
  assert.equal(r.data.user.needs_phone, false);
  // the account can go on meanwhile
  const p = await call('POST', '/posts', { token: a.token, body: { text: 'سڵاو' } });
  assert.notEqual(p.status, 403);

  // customers can't see or approve requests
  assert.equal((await call('GET', '/admin/phones', { token: a.token })).status, 403);
  assert.equal((await call('POST', `/admin/phones/${a.user.id}/approve`, { token: a.token })).status, 403);

  const list = (await call('GET', '/admin/phones', { token: admin.token })).data.requests;
  assert.ok(list.some(u => u.id === a.user.id && u.phone === '+9647507778899'));
  assert.ok((await call('GET', '/admin/stats', { token: admin.token })).data.phoneRequests >= 1);
  assert.equal((await call('POST', `/admin/phones/${a.user.id}/approve`, { token: admin.token })).status, 200);
  const me = (await call('GET', '/auth/me', { token: a.token })).data.user;
  assert.equal(me.phone_verified, true);
  assert.equal(me.phone_pending, false);
  assert.ok(!(await call('GET', '/admin/phones', { token: admin.token })).data.requests.some(u => u.id === a.user.id));

  // a rejected number is removed and the phone step comes back
  const b = await reg('Nali', 'nali@test.local');
  await call('POST', '/auth/phone/start', { token: b.token, body: { phone: '0750 888 9900' } });
  assert.equal((await call('POST', `/admin/phones/${b.user.id}/reject`, { token: admin.token })).status, 200);
  const mb = (await call('GET', '/auth/me', { token: b.token })).data.user;
  assert.equal(mb.phone, null);
  assert.equal(mb.needs_phone, true);
  // nothing left to approve
  assert.equal((await call('POST', `/admin/phones/${b.user.id}/approve`, { token: admin.token })).status, 404);
});

test('temporary and misspelt emails can not register; only Iraqi mobile numbers are accepted', async () => {
  const bad = async (email, phone) => (await call('POST', '/auth/register', { body: { name: 'X', email, password: 'password123', ...(phone ? { phone } : {}) } }));
  let r = await bad('someone@mailinator.com');
  assert.equal(r.status, 400); assert.match(r.data.message, /temp mail/);
  r = await bad('someone@10minutemail.com');
  assert.equal(r.status, 400);
  r = await bad('someone@gmial.com');
  assert.equal(r.status, 400); assert.match(r.data.message, /gmail\.com/);
  // non-Iraqi or non-mobile numbers
  for (const phone of ['+44 7700 900123', '+1 202 555 0143', '0660 123 4567', '066 123 4567', '0750 123 456']) {
    r = await bad(`p${Math.random()}@example-real.org`, phone);
    assert.equal(r.status, 400, phone); assert.equal(r.data.error, 'invalid_phone', phone);
  }
  const ok = await bad('real.person@example-real.org', '0770 123 4567');
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.user.phone, '+9647701234567');
  const a = await reg('Iraqi', 'iraqi@test.local');
  assert.equal((await call('POST', '/auth/phone/telegram', { token: a.token, body: { phone: '+44 7700 900123' } })).data.error, 'invalid_phone');
  assert.equal((await call('POST', '/auth/phone/start', { token: a.token, body: { phone: '+90 532 123 4567' } })).data.error, 'invalid_phone');
});

test('offers (daily game, discount codes) need a verified phone', async () => {
  const a = await reg('Bawan', 'bawan@test.local');
  await call('POST', '/auth/phone/start', { token: a.token, body: { phone: '0750 321 6547' } }); // waits for an admin
  let me = (await call('GET', '/auth/me', { token: a.token })).data.user;
  assert.equal(me.can_use_offers, false);
  let r = await call('POST', '/game/join', { token: a.token });
  assert.equal(r.status, 403); assert.equal(r.data.error, 'phone_unverified');
  r = await call('POST', '/game/answer', { token: a.token, body: { optionIdx: 0 } });
  assert.equal(r.data.error, 'phone_unverified');
  // a discount code can't be used either
  db.prepare("INSERT INTO game_sessions (id, status, scheduled_at) VALUES ('s-test', 'finished', datetime('now'))").run();
  db.prepare("INSERT INTO game_discount_codes (id, session_id, code, user_id, percent, used) VALUES ('c1', 's-test', 'WIN-TEST', ?, 50, 0)").run(a.user.id);
  r = await call('POST', '/orders', { token: a.token, body: { type: 'custom', details: 'گوڵ', discountCode: 'WIN-TEST' } });
  assert.equal(r.status, 403); assert.equal(r.data.error, 'phone_unverified');
  assert.equal(db.prepare("SELECT used FROM game_discount_codes WHERE code = 'WIN-TEST'").get().used, 0);
  // once verified (here: approved by the admin) the offers open up
  const admin = (await call('POST', '/auth/login', { body: { email: 'owner@test.local', password: 'password123' } })).data;
  assert.equal((await call('POST', `/admin/phones/${a.user.id}/approve`, { token: admin.token })).status, 200);
  me = (await call('GET', '/auth/me', { token: a.token })).data.user;
  assert.equal(me.can_use_offers, true);
  r = await call('POST', '/game/join', { token: a.token });
  assert.notEqual(r.data && r.data.error, 'phone_unverified');
  r = await call('POST', '/orders', { token: a.token, body: { type: 'custom', details: 'گوڵ', discountCode: 'WIN-TEST' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(db.prepare("SELECT used FROM game_discount_codes WHERE code = 'WIN-TEST'").get().used, 1);
});
