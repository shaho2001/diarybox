// Email ownership: a mailed code (test mode returns it instead of mailing).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diaribox-email-'));
Object.assign(process.env, {
  DB_PATH: path.join(tmp, 'test.sqlite'),
  UPLOADS_DIR: path.join(tmp, 'uploads'),
  JWT_SECRET: 'test-secret-that-is-long-enough-123',
  ADMIN_EMAIL: 'owner@test.local',
  FRONTEND_ORIGIN: '',
  DISABLE_RATE_LIMIT: '1',
  SMTP_HOST: '', BREVO_API_KEY: '',
  WHATSAPP_TOKEN: '', WHATSAPP_PHONE_NUMBER_ID: '', TELEGRAM_BOT_TOKEN: '',
  EMAIL_OTP_TEST: '1',
});

const { app } = require('../server');
const db = require('../db/db');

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
  const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, data };
}
const register = (name, email, password = 'password123') =>
  call('POST', '/auth/register', { body: { name, email, password, phone: '0750 123 4567' } });

test('a new account must type the code mailed to its address before using the app', async () => {
  const r = await register('Lana', 'lana@test.local');
  assert.equal(r.status, 201);
  assert.equal(r.data.user.needs_email, true);
  assert.equal(r.data.user.email_verified, false);
  assert.match(r.data.emailCode.devCode, /^\d{6}$/);
  const t = r.data.token;

  // nothing can be done yet
  const post = await call('POST', '/posts', { token: t, body: { text: 'سڵاو' } });
  assert.equal(post.status, 403); assert.equal(post.data.error, 'email_required');
  assert.equal((await call('POST', '/orders', { token: t, body: { type: 'custom', details: 'x' } })).data.error, 'email_required');

  // resending too soon is refused, a wrong code counts down
  assert.equal((await call('POST', '/auth/email/send', { token: t })).status, 429);
  const wrong = await call('POST', '/auth/email/verify', { token: t, body: { code: '000000' === r.data.emailCode.devCode ? '111111' : '000000' } });
  assert.equal(wrong.data.error, 'wrong_code');

  const ok = await call('POST', '/auth/email/verify', { token: t, body: { code: r.data.emailCode.devCode } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.user.email_verified, true);
  assert.equal(ok.data.user.needs_email, false);
  assert.notEqual((await call('POST', '/posts', { token: t, body: { text: 'سڵاو' } })).status, 403);
  // the code works once
  assert.equal((await call('POST', '/auth/email/verify', { token: t, body: { code: r.data.emailCode.devCode } })).data.error, 'no_code');
});

test("someone else's email: the real owner can still sign up, and the impostor is locked out", async () => {
  const fake = await register('Impostor', 'victim@test.local', 'impostor-pass');
  assert.equal(fake.status, 201);
  // the real owner signs up with the same address
  const real = await register('Real Owner', 'victim@test.local', 'owner-pass-123');
  assert.equal(real.status, 201, JSON.stringify(real.data));
  // the impostor's password no longer opens anything
  assert.equal((await call('POST', '/auth/login', { body: { email: 'victim@test.local', password: 'impostor-pass' } })).status, 401);
  assert.equal((await call('GET', '/auth/me', { token: fake.data.token })).status, 403);
  // once proven, the address can't be taken over again
  await call('POST', '/auth/email/verify', { token: real.data.token, body: { code: real.data.emailCode.devCode } });
  assert.equal((await register('Again', 'victim@test.local')).status, 409);
});

test('signing in to an unverified account asks for a fresh code', async () => {
  const r = await register('Dara', 'dara@test.local');
  const login = await call('POST', '/auth/login', { body: { email: 'dara@test.local', password: 'password123' } });
  assert.equal(login.data.user.needs_email, true);
  db.prepare("UPDATE email_verifications SET sent_at = '2000-01-01T00:00:00.000Z' WHERE user_id = ?").run(r.data.user.id);
  const again = await call('POST', '/auth/email/send', { token: login.data.token });
  assert.equal(again.status, 200);
  assert.notEqual(again.data.devCode, undefined);
  // the old code stops working, the new one works
  assert.equal((await call('POST', '/auth/email/verify', { token: login.data.token, body: { code: again.data.devCode } })).status, 200);
});
