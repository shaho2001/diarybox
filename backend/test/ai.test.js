// AI box suggestions. Pollinations is stubbed (no network).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diaribox-ai-'));
Object.assign(process.env, {
  DB_PATH: path.join(tmp, 'test.sqlite'),
  UPLOADS_DIR: path.join(tmp, 'uploads'),
  JWT_SECRET: 'test-secret-that-is-long-enough-123',
  ADMIN_EMAIL: 'owner@test.local',
  FRONTEND_ORIGIN: '',
  DISABLE_RATE_LIMIT: '1',
  SMTP_HOST: '',
  TELEGRAM_BOT_TOKEN: '',
  POLLINATIONS_API_KEY: '',
});

const realFetch = global.fetch;
const fake = { reply: null, status: 200, calls: [] };
global.fetch = async (url, opts = {}) => {
  if (String(url) === 'https://text.pollinations.ai/openai') {
    fake.calls.push(JSON.parse(opts.body));
    if (fake.status !== 200) return new Response('Free tier limit. Retry after 120s', { status: fake.status });
    return new Response(JSON.stringify({ choices: [{ message: { content: fake.reply } }] }), { status: 200 });
  }
  return realFetch(url, opts);
};

const { app } = require('../server');
const db = require('../db/db');

let server, base, token, items;
before(async () => {
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  token = (await call('POST', '/auth/register', { body: { name: 'Ari', email: 'ari@test.local', password: 'password123', phone: '0750 123 4567' } })).data.token;
  items = (await call('GET', '/catalog/items')).data.items;
});
after(() => { server.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function call(method, p, { token: t, body } = {}) {
  const headers = {};
  if (t) headers.Authorization = `Bearer ${t}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await realFetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, data };
}

test('needs a note or a selection', async () => {
  const r = await call('POST', '/ai/suggest-box', { token, body: {} });
  assert.equal(r.status, 400);
});

test('AI picks are mapped to real catalog items', async () => {
  fake.status = 200;
  fake.reply = 'Sure! ' + JSON.stringify({ title: 'بۆکسی لەدایکبوون', description: 'بۆکسێکی جوان.', tips: ['کارتێک زیاد بکە'], picks: [1, 2, 999], ideas: ['گوڵ'] });
  const r = await call('POST', '/ai/suggest-box', { token, body: { notes: 'دیاری لەدایکبوون بۆ خوشکم', selectedIds: [items[0].id] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = r.data.suggestion;
  assert.equal(s.source, 'ai');
  assert.equal(s.title, 'بۆکسی لەدایکبوون');
  assert.deepEqual(s.picks.map(p => p.id), [items[0].id, items[1].id]); // 999 is dropped
  assert.equal(s.picks[0].kind, 'item');
  assert.deepEqual(s.tips, ['کارتێک زیاد بکە']);
  // the catalog with the selection marked was sent to the model
  const prompt = fake.calls[fake.calls.length - 1].messages[1].content;
  assert.match(prompt, /\[هەڵبژێردراوە\]/);
});

test('when the free AI limit is hit, a local suggestion is returned instead of an error', async () => {
  fake.status = 402;
  const r = await call('POST', '/ai/suggest-box', { token, body: { notes: 'دیاری بۆ لەدایکبوونی هاوڕێکەم', selectedIds: [items[0].id] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = r.data.suggestion;
  assert.equal(s.source, 'local');
  assert.ok(s.title);
  assert.ok(s.tips.length > 0);
  assert.ok(s.picks.length > 0);
  assert.ok(s.picks.every(p => items.some(i => i.id === p.id)));
});
