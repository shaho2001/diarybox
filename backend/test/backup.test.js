// Backups to S3-compatible storage: data must survive a restart on a wiped disk.
// Runs the real server (boot.js) in child processes against an in-memory fake S3.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diaribox-backup-'));
const objects = new Map();
const fake = { failDb: false, requests: [] };
let s3, s3Port;

before(async () => {
  s3 = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    fake.requests.push(`${req.method} ${u.pathname}`);
    if (!String(req.headers.authorization || '').startsWith('AWS4-HMAC-SHA256 ')) { res.writeHead(403); return res.end(); }
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const key = decodeURIComponent(u.pathname);
      if (req.method === 'GET' && u.searchParams.get('list-type') === '2') {
        const prefix = '/bucket/' + u.searchParams.get('prefix');
        const keys = [...objects.keys()].filter(k => k.startsWith(prefix)).map(k => k.slice('/bucket/'.length));
        res.writeHead(200, { 'Content-Type': 'application/xml' });
        return res.end(`<ListBucketResult>${keys.map(k => `<Contents><Key>${k}</Key></Contents>`).join('')}<IsTruncated>false</IsTruncated></ListBucketResult>`);
      }
      if (fake.failDb && key.endsWith('/db/latest.sqlite')) { res.writeHead(500); return res.end('boom'); }
      if (req.method === 'PUT') { objects.set(key, Buffer.concat(chunks)); res.writeHead(200); return res.end(); }
      if (req.method === 'GET') {
        if (!objects.has(key)) { res.writeHead(404); return res.end('<Error><Code>NoSuchKey</Code></Error>'); }
        res.writeHead(200); return res.end(objects.get(key));
      }
      if (req.method === 'DELETE') { objects.delete(key); res.writeHead(204); return res.end(); }
      res.writeHead(400); res.end();
    });
  });
  await new Promise(r => s3.listen(0, r));
  s3Port = s3.address().port;
});
const children = [];
after(() => {
  for (const c of children) if (c.exitCode === null) c.kill();
  s3.closeAllConnections(); s3.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* files may still be held on Windows */ }
});

let portSeed = 4600 + Math.floor(Math.random() * 300);
function boot(name, extraEnv = {}) {
  const dir = path.join(tmp, name);
  const port = portSeed++;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'boot.js')], {
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: path.join(dir, 'db.sqlite'),
      UPLOADS_DIR: path.join(dir, 'uploads'),
      JWT_SECRET: 'test-secret-that-is-long-enough-123',
      ADMIN_EMAIL: 'owner@test.local',
      NODE_ENV: 'test',
      DISABLE_RATE_LIMIT: '1',
      SMTP_HOST: '', TELEGRAM_BOT_TOKEN: '', WHATSAPP_TOKEN: '', GOOGLE_CLIENT_ID: '', FACEBOOK_APP_ID: '',
      BACKUP_S3_ENDPOINT: `http://127.0.0.1:${s3Port}`,
      BACKUP_S3_BUCKET: 'bucket',
      BACKUP_S3_KEY_ID: 'key',
      BACKUP_S3_SECRET: 'secret',
      BACKUP_S3_REGION: 'us-west-004',
      BACKUP_INTERVAL_MS: '300',
      BACKUP_RESTORE_RETRIES: '1',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const exited = new Promise(r => child.on('exit', code => r(code)));
  const base = `http://127.0.0.1:${port}/api`;
  const ready = (async () => {
    for (let i = 0; i < 80; i++) {
      try { if ((await fetch(`${base}/health`)).ok) return true; } catch (e) { /* not yet */ }
      if (child.exitCode !== null) return false;
      await new Promise(r => setTimeout(r, 100));
    }
    return false;
  })();
  return { child, base, ready, exited, log: () => out, stop: () => { child.kill(); return exited; } };
}
const wait = ms => new Promise(r => setTimeout(r, ms));
async function json(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  return { status: r.status, data: await r.json().catch(() => null) };
}
// a 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test('accounts, posts and images survive a restart on an empty disk', async () => {
  const a = boot('first');
  assert.ok(await a.ready, a.log());
  const reg = await json(`${a.base}/auth/register`, { method: 'POST', body: JSON.stringify({ name: 'Lana', email: 'lana@test.local', password: 'password123', phone: '0750 123 4567' }) });
  assert.equal(reg.status, 201, JSON.stringify(reg.data));
  const auth = { Authorization: `Bearer ${reg.data.token}` };
  // an avatar image
  const form = new FormData();
  form.append('avatar', new Blob([PNG], { type: 'image/png' }), 'a.png');
  const av = await fetch(`${a.base}/auth/me/avatar`, { method: 'POST', headers: auth, body: form });
  const avData = await av.json();
  assert.equal(av.status, 200, JSON.stringify(avData));
  const avatarPath = avData.user ? avData.user.avatar_path : avData.avatar_path;
  assert.match(avatarPath, /^\/uploads\//);

  await wait(1800); // let the backup loop copy everything
  assert.ok(objects.has('/bucket/diaribox/db/latest.sqlite'), [...objects.keys()].join(', '));
  assert.ok([...objects.keys()].some(k => k.startsWith('/bucket/diaribox/db/daily/')));
  assert.ok(objects.has(`/bucket/diaribox/uploads/${path.basename(avatarPath)}`));
  await a.stop();

  // a brand-new disk, like a Render restart
  const b = boot('second');
  assert.ok(await b.ready, b.log());
  assert.match(b.log(), /گەڕێنرایەوە/);
  const login = await json(`${b.base}/auth/login`, { method: 'POST', body: JSON.stringify({ email: 'lana@test.local', password: 'password123' }) });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  assert.equal(login.data.user.avatar_path, avatarPath);
  // the image is fetched from storage on first request
  const img = await fetch(b.base.replace('/api', '') + avatarPath);
  assert.equal(img.status, 200);
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG);
  await b.stop();
});

test('if storage cannot be read, the server refuses to start instead of starting empty', async () => {
  fake.failDb = true;
  const before = objects.get('/bucket/diaribox/db/latest.sqlite');
  const c = boot('third');
  assert.equal(await c.ready, false);
  assert.notEqual(await c.exited, 0);
  assert.match(c.log(), /دەست پێناکات/);
  assert.equal(objects.get('/bucket/diaribox/db/latest.sqlite'), before); // the good copy is untouched
  fake.failDb = false;
});

test('server.js refuses to start directly when backups are on', async () => {
  const dir = path.join(tmp, 'direct');
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(portSeed++), DB_PATH: path.join(dir, 'db.sqlite'), UPLOADS_DIR: path.join(dir, 'up'), JWT_SECRET: 'test-secret-that-is-long-enough-123', TELEGRAM_BOT_TOKEN: '',
      BACKUP_S3_ENDPOINT: `http://127.0.0.1:${s3Port}`, BACKUP_S3_BUCKET: 'bucket', BACKUP_S3_KEY_ID: 'k', BACKUP_S3_SECRET: 's' },
    stdio: 'ignore',
  });
  children.push(child);
  const code = await new Promise(r => child.on('exit', r));
  assert.equal(code, 1);
});
