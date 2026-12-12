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

test('the bot verifies the number shared from the same Telegram account', async () => {
  const a = await reg('Aram', 'aram@test.local');
  const link = await call('POST', '/auth/phone/telegram', { token: a.token });
  assert.equal(link.status, 200, JSON.stringify(link.data));
  assert.match(link.data.url, /^https:\/\/t\.me\/DiariBoxBot\?start=[\w-]+$/);
  const t = link.data.token;
  assert.equal((await call('GET', `/auth/phone/telegram/${t}`, { token: a.token })).data.state, 'pending');

  await tgv.handleUpdate(msg(111, { text: `/start ${t}` }));
  const ask = sent[sent.length - 1];
  assert.equal(ask.reply_markup.keyboard[0][0].request_contact, true);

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
  const lb = (await call('POST', '/auth/phone/telegram', { token: b.token })).data;
  await tgv.handleUpdate(msg(333, { text: `/start ${lb.token}` }));
  await tgv.handleUpdate(msg(444, { contact: { phone_number: '9647504445566', user_id: 444 } }));
  assert.equal((await call('GET', `/auth/phone/telegram/${lb.token}`, { token: b.token })).data.state, 'pending');

  // a number already verified on another account is refused
  await tgv.handleUpdate(msg(333, { contact: { phone_number: '+9647501112233', user_id: 333 } }));
  assert.match(sent[sent.length - 1].text, /هەژمارێکی تر/);
  assert.equal((await call('GET', `/auth/phone/telegram/${lb.token}`, { token: b.token })).data.state, 'pending');
});

test('an unknown or used link only gets a friendly message', async () => {
  await tgv.handleUpdate(msg(555, { text: '/start nonsense' }));
  assert.match(sent[sent.length - 1].text, /بەسەرچووە/);
  // someone else's status can't be read
  const a = await reg('Dara', 'dara@test.local');
  const b = await reg('Hevi', 'hevi@test.local');
  const l = (await call('POST', '/auth/phone/telegram', { token: a.token })).data;
  assert.equal((await call('GET', `/auth/phone/telegram/${l.token}`, { token: b.token })).data.state, 'expired');
});

test('without Telegram the number can be typed in; it is kept as unverified', async () => {
  const a = await reg('Karwan', 'karwan@test.local');
  const r = await call('POST', '/auth/phone/start', { token: a.token, body: { phone: '0750 777 8899' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.saved, true);
  assert.equal(r.data.user.phone, '+9647507778899');
  assert.equal(r.data.user.phone_verified, false);
  assert.equal(r.data.user.needs_phone, false);
  // and the account can now order/post
  const p = await call('POST', '/posts', { token: a.token, body: { text: 'سڵاو' } });
  assert.notEqual(p.status, 403);
});
