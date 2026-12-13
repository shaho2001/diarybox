// Google / Facebook sign-in and WhatsApp phone verification. All providers are stubbed (no network).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diaribox-social-'));
Object.assign(process.env, {
  DB_PATH: path.join(tmp, 'test.sqlite'),
  UPLOADS_DIR: path.join(tmp, 'uploads'),
  JWT_SECRET: 'test-secret-that-is-long-enough-123',
  ADMIN_EMAIL: 'owner@test.local',
  FRONTEND_ORIGIN: '',
  DISABLE_RATE_LIMIT: '1',
  SMTP_HOST: '',
  TELEGRAM_BOT_TOKEN: '',
  GOOGLE_CLIENT_ID: 'google-client.apps.googleusercontent.com',
  FACEBOOK_APP_ID: '1234',
  FACEBOOK_APP_SECRET: 'fb-secret',
  WHATSAPP_TOKEN: 'wa-token',
  WHATSAPP_PHONE_NUMBER_ID: '555',
});

// --- fake providers ---
const realFetch = global.fetch;
const fake = { google: {}, fb: {}, fbDebug: {}, sent: [], waFail: false };
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (u.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
    const tok = new URL(u).searchParams.get('id_token');
    const t = fake.google[tok];
    return t ? json(t) : json({ error: 'invalid_token' }, 400);
  }
  if (u.startsWith('https://graph.facebook.com/v21.0/debug_token')) {
    const tok = new URL(u).searchParams.get('input_token');
    return json({ data: fake.fbDebug[tok] || { is_valid: false } });
  }
  if (u.startsWith('https://graph.facebook.com/v21.0/me')) {
    const tok = new URL(u).searchParams.get('access_token');
    return fake.fb[tok] ? json(fake.fb[tok]) : json({ error: {} }, 400);
  }
  if (u === 'https://graph.facebook.com/v21.0/555/messages') {
    if (fake.waFail) return json({ error: { message: 'bad number' } }, 400);
    const body = JSON.parse(opts.body);
    fake.sent.push({ to: body.to, code: body.template.components[0].parameters[0].text, auth: opts.headers.Authorization });
    return json({ messages: [{ id: 'wamid.1' }] });
  }
  return realFetch(url, opts);
};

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
  const res = await realFetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, data };
}
const exp = () => String(Math.floor(Date.now() / 1000) + 3600);
function googleToken(name, claims) {
  const tok = `google-id-token-${name}-xxxxxxxxxxxx`;
  fake.google[tok] = { aud: process.env.GOOGLE_CLIENT_ID, iss: 'https://accounts.google.com', exp: exp(), email_verified: 'true', ...claims };
  return tok;
}
async function verifyPhone(token, phone) {
  const s = await call('POST', '/auth/phone/start', { token, body: { phone } });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const code = fake.sent[fake.sent.length - 1].code;
  return call('POST', '/auth/phone/verify', { token, body: { code } });
}

test('providers endpoint lists the enabled sign-in methods', async () => {
  const r = await call('GET', '/auth/providers');
  assert.deepEqual(r.data, { google: process.env.GOOGLE_CLIENT_ID, facebook: '1234', phoneVerification: 'whatsapp', emailSignup: false });
});

test('with Google on, new accounts can only be made through Google', async () => {
  const r = await call('POST', '/auth/register', { body: { name: 'X', email: 'someone@example.org', password: 'password123' } });
  assert.equal(r.status, 403);
  assert.equal(r.data.error, 'google_only');
});

test('Google sign-up creates an account that must verify its phone first', async () => {
  const tok = googleToken('new', { sub: 'g-1', email: 'Lana@Gmail.com', name: 'Lana' });
  const r = await call('POST', '/auth/google', { body: { credential: tok } });
  assert.equal(r.status, 201);
  assert.equal(r.data.isNew, true);
  assert.equal(r.data.user.email, 'lana@gmail.com');
  assert.equal(r.data.user.needs_phone, true);
  assert.equal(r.data.user.has_password, false);
  // nothing can be ordered/posted before the phone step
  const o = await call('POST', '/posts', { token: r.data.token, body: { text: 'hi' } });
  assert.equal(o.status, 403);
  assert.equal(o.data.error, 'phone_required');
  // signing in again finds the same account
  const again = await call('POST', '/auth/google', { body: { credential: tok } });
  assert.equal(again.status, 200);
  assert.equal(again.data.user.id, r.data.user.id);
});

test('Google tokens for another app, unverified issuers or expired ones are refused', async () => {
  const wrongAud = googleToken('aud', { sub: 'g-2', email: 'x@gmail.com', aud: 'someone-else' });
  assert.equal((await call('POST', '/auth/google', { body: { credential: wrongAud } })).status, 401);
  const expired = googleToken('exp', { sub: 'g-3', email: 'y@gmail.com', exp: '1000' });
  assert.equal((await call('POST', '/auth/google', { body: { credential: expired } })).status, 401);
  assert.equal((await call('POST', '/auth/google', { body: { credential: 'not-a-real-google-token-123' } })).status, 401);
});

test('Google sign-in links to an existing email account (and the owner stays admin)', async () => {
  // an account made earlier with email + password (before sign-up became Google-only)
  const hash = await require('bcryptjs').hash('password123', 4);
  db.prepare("INSERT INTO users (id, name, email, password_hash, role) VALUES ('legacy-owner', 'Owner', 'owner@test.local', ?, 'admin')").run(hash);
  const reg = await call('POST', '/auth/login', { body: { email: 'owner@test.local', password: 'password123' } });
  assert.equal(reg.status, 200, 'old accounts can still sign in with their password');
  assert.equal(reg.data.user.role, 'admin');
  const tok = googleToken('owner', { sub: 'g-owner', email: 'owner@test.local', name: 'Owner G' });
  const r = await call('POST', '/auth/google', { body: { credential: tok } });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.id, reg.data.user.id);
  assert.equal(r.data.user.role, 'admin');
  assert.equal(r.data.user.linked.google, true);
  // an UNverified Google email must not take over an account
  const sneaky = googleToken('sneaky', { sub: 'g-evil', email: 'owner@test.local', email_verified: 'false' });
  const s = await call('POST', '/auth/google', { body: { credential: sneaky } });
  assert.notEqual(s.data.user.id, reg.data.user.id);
  assert.equal(s.data.user.role, 'customer');
});

test('Facebook sign-in is checked against our app id; no email gets a hidden placeholder', async () => {
  fake.fbDebug['fb-token-good-xxxxxxxxxxxx'] = { is_valid: true, app_id: '1234', user_id: 'fb-9' };
  fake.fb['fb-token-good-xxxxxxxxxxxx'] = { id: 'fb-9', name: 'Hemin' };
  const r = await call('POST', '/auth/facebook', { body: { accessToken: 'fb-token-good-xxxxxxxxxxxx' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.name, 'Hemin');
  assert.equal(r.data.user.email, null);
  assert.equal(r.data.user.linked.facebook, true);

  fake.fbDebug['fb-token-other-app-xxxxxxx'] = { is_valid: true, app_id: '9999', user_id: 'fb-10' };
  fake.fb['fb-token-other-app-xxxxxxx'] = { id: 'fb-10', name: 'X' };
  assert.equal((await call('POST', '/auth/facebook', { body: { accessToken: 'fb-token-other-app-xxxxxxx' } })).status, 401);
});

test('WhatsApp code: wrong code counts attempts; right code verifies once and for all', async () => {
  const tok = googleToken('phone', { sub: 'g-phone', email: 'phone@gmail.com', name: 'Phone' });
  const t = (await call('POST', '/auth/google', { body: { credential: tok } })).data.token;

  assert.equal((await call('POST', '/auth/phone/start', { token: t, body: { phone: '12' } })).status, 400);
  const s = await call('POST', '/auth/phone/start', { token: t, body: { phone: '0750 123 4567' } });
  assert.equal(s.status, 200);
  assert.equal(s.data.phone, '+9647501234567');
  assert.equal(s.data.devCode, undefined, 'the code is never sent to the browser in WhatsApp mode');
  const sent = fake.sent[fake.sent.length - 1];
  assert.equal(sent.to, '9647501234567');
  assert.equal(sent.auth, 'Bearer wa-token');
  assert.match(sent.code, /^\d{6}$/);
  // resending immediately is throttled
  assert.equal((await call('POST', '/auth/phone/start', { token: t, body: { phone: '07501234567' } })).status, 429);

  const wrong = sent.code === '000000' ? '111111' : '000000';
  const w = await call('POST', '/auth/phone/verify', { token: t, body: { code: wrong } });
  assert.equal(w.status, 400);
  assert.equal(w.data.error, 'wrong_code');
  const ok = await call('POST', '/auth/phone/verify', { token: t, body: { code: sent.code } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.phone, '+9647501234567');
  assert.equal(ok.data.user.needs_phone, false);
  // the code is single-use
  assert.equal((await call('POST', '/auth/phone/verify', { token: t, body: { code: sent.code } })).status, 400);
  // posting now works, and a later sign-in needs nothing more
  assert.equal((await call('POST', '/posts', { token: t, body: { text: 'سڵاو' } })).status, 201);
  const again = await call('POST', '/auth/google', { body: { credential: tok } });
  assert.equal(again.data.user.needs_phone, false);
  // the verified number cannot be swapped silently through the profile form
  const pf = await call('PUT', '/auth/me', { token: t, body: { phone: '07709999999' } });
  assert.equal(pf.status, 400);
  assert.equal(pf.data.error, 'phone_needs_verification');
});

test('a verified number belongs to one account; five wrong codes lock the code', async () => {
  const tok = googleToken('dup', { sub: 'g-dup', email: 'dup@gmail.com', name: 'Dup' });
  const t = (await call('POST', '/auth/google', { body: { credential: tok } })).data.token;
  const taken = await call('POST', '/auth/phone/start', { token: t, body: { phone: '+9647501234567' } });
  assert.equal(taken.status, 409);

  await call('POST', '/auth/phone/start', { token: t, body: { phone: '07701112233' } });
  const code = fake.sent[fake.sent.length - 1].code;
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await call('POST', '/auth/phone/verify', { token: t, body: { code: wrong } });
  const locked = await call('POST', '/auth/phone/verify', { token: t, body: { code } });
  assert.equal(locked.status, 429);
  assert.equal(locked.data.error, 'too_many_attempts');
});

test('a failed WhatsApp send is reported and stores nothing', async () => {
  const tok = googleToken('fail', { sub: 'g-fail', email: 'fail@gmail.com', name: 'Fail' });
  const t = (await call('POST', '/auth/google', { body: { credential: tok } })).data.token;
  fake.waFail = true;
  const r = await call('POST', '/auth/phone/start', { token: t, body: { phone: '07505556677' } });
  fake.waFail = false;
  assert.equal(r.status, 502);
  assert.equal(r.data.error, 'send_failed');
  assert.equal((await call('POST', '/auth/phone/verify', { token: t, body: { code: '123456' } })).data.error, 'no_code');
});
