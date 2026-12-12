// Keeps the database and uploaded images safe on hosts whose disk is wiped on every restart
// (Render's free plan). Everything is copied to S3-compatible storage (Backblaze B2, Cloudflare R2, …):
//   • on boot (boot.js), before the database is opened, the latest copy is downloaded;
//   • while running, the database is copied a few seconds after it changes, and new images are uploaded;
//   • images missing on disk are fetched from storage the first time someone asks for them;
//   • on shutdown (deploys, Render putting the service to sleep) a last copy is made.
// A dated copy of the database is also kept once per day, as a safety net.
//
// Turned on by BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_KEY_ID and BACKUP_S3_SECRET.
const fs = require('fs');
const path = require('path');
const aws4 = require('aws4');
const { DB_PATH, UPLOADS_DIR } = require('../config');

const env = () => ({
  endpoint: (process.env.BACKUP_S3_ENDPOINT || '').replace(/\/+$/, ''),
  bucket: process.env.BACKUP_S3_BUCKET || '',
  keyId: process.env.BACKUP_S3_KEY_ID || '',
  secret: process.env.BACKUP_S3_SECRET || '',
  region: process.env.BACKUP_S3_REGION || '',
  prefix: (process.env.BACKUP_PREFIX || 'diaribox').replace(/^\/+|\/+$/g, ''),
});
const enabled = () => { const e = env(); return !!(e.endpoint && e.bucket && e.keyId && e.secret); };
const INTERVAL_MS = () => Number(process.env.BACKUP_INTERVAL_MS) || 10000;
const DB_KEY = 'db/latest.sqlite';
const SAFE_NAME = /^[A-Za-z0-9._-]{1,200}$/;

const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };

/* ---------- a tiny S3 client ---------- */
async function s3(method, key, { body, query = '', timeoutMs = 30000, contentType } = {}) {
  const e = env();
  const base = /^https?:\/\//.test(e.endpoint) ? e.endpoint : `https://${e.endpoint}`;
  const u = new URL(base);
  const region = e.region || (/s3[.-]([a-z0-9-]+)\./.exec(u.hostname) || [])[1] || 'auto';
  const objectPath = `/${e.bucket}${key === null ? '' : `/${e.prefix}/${key}`}`.split('/').map(encodeURIComponent).join('/');
  const opts = {
    host: u.host,
    path: objectPath + (query ? `?${query}` : ''),
    method,
    service: 's3',
    region,
    headers: contentType ? { 'Content-Type': contentType } : {},
    body,
  };
  aws4.sign(opts, { accessKeyId: e.keyId, secretAccessKey: e.secret });
  // fetch sets these itself (with the same values that were signed)
  delete opts.headers.Host; delete opts.headers.host;
  delete opts.headers['Content-Length']; delete opts.headers['content-length'];
  const r = await fetch(`${u.protocol}//${u.host}${opts.path}`, {
    method, headers: opts.headers, body, signal: AbortSignal.timeout(timeoutMs),
  });
  return r;
}
class StorageError extends Error {}
async function expectOk(r, what) {
  if (r.ok) return r;
  let detail = '';
  try { detail = (await r.text()).slice(0, 300); } catch (e) { /* ignore */ }
  throw new StorageError(`${what}: ${r.status} ${detail}`);
}

/* ---------- state ---------- */
const state = {
  ready: false,          // true once boot found out what storage holds; nothing is uploaded before
  lastChanges: -1,       // total_changes() at the last database copy
  lastDaily: '',
  synced: new Set(),     // image names known to be in storage
  busy: null,
  timer: null,
  status: { lastBackupAt: null, lastError: null },
};

/**
 * Runs before the database is opened. If storage holds a copy and there is no database on disk
 * (a fresh Render instance), the copy is restored. Any storage error other than "no copy yet"
 * stops the boot: starting with an empty database would later overwrite the good copy.
 */
async function restore() {
  if (!enabled()) return { enabled: false };
  const retries = Number(process.env.BACKUP_RESTORE_RETRIES) || 6;
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const result = await restoreOnce();
      state.ready = true;
      return result;
    } catch (e) {
      lastErr = e;
      console.error(`[backup] ${attempt}/${retries} — نەتوانرا داتا لە storage وەربگیرێت:`, e.message);
      if (attempt < retries) await new Promise(r => setTimeout(r, Math.min(2000 * attempt, 10000)));
    }
  }
  throw lastErr;
}

async function restoreOnce() {
  // what images storage already has (so they aren't uploaded again)
  await listUploads();
  if (fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0 && process.env.BACKUP_RESTORE !== 'always') {
    console.log('[backup] داتابەیسێک لەسەر دیسک هەیە؛ لە storage دانابەزێنرێت.');
    return { enabled: true, restored: false, reason: 'local_db_exists' };
  }
  const r = await s3('GET', DB_KEY, { timeoutMs: 120000 });
  if (r.status === 404) {
    console.log('[backup] هێشتا هیچ کۆپییەک لە storage نییە — داتابەیسێکی نوێ دروست دەکرێت.');
    return { enabled: true, restored: false, reason: 'no_backup' };
  }
  await expectOk(r, 'GET database');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 100 || buf.subarray(0, 15).toString() !== 'SQLite format 3') throw new StorageError('the stored database is not a SQLite file');
  for (const f of [DB_PATH, `${DB_PATH}-wal`, `${DB_PATH}-shm`]) fs.rmSync(f, { force: true });
  fs.writeFileSync(`${DB_PATH}.restore`, buf);
  fs.renameSync(`${DB_PATH}.restore`, DB_PATH);
  console.log(`[backup] ✅ داتابەیس لە storage گەڕێنرایەوە (${Math.round(buf.length / 1024)} KB).`);
  return { enabled: true, restored: true, bytes: buf.length };
}

async function listUploads() {
  let token = '';
  do {
    const q = `list-type=2&prefix=${encodeURIComponent(`${env().prefix}/uploads/`)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`;
    const r = await expectOk(await s3('GET', null, { query: q }), 'list uploads');
    const xml = await r.text();
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) state.synced.add(path.posix.basename(m[1]));
    const next = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) && next ? next[1] : '';
  } while (token);
}

/* ---------- copies while running ---------- */
function dbChanges() {
  const db = require('../db/db');
  return db.prepare('SELECT total_changes() AS n').get().n;
}

async function backupDb(force) {
  const n = dbChanges();
  if (!force && n === state.lastChanges) return false;
  const db = require('../db/db');
  const tmp = `${DB_PATH}.snapshot`;
  fs.rmSync(tmp, { force: true });
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); // a consistent copy, even while the app is writing
  const buf = fs.readFileSync(tmp);
  fs.rmSync(tmp, { force: true });
  await expectOk(await s3('PUT', DB_KEY, { body: buf, contentType: 'application/vnd.sqlite3' }), 'PUT database');
  const day = new Date().toISOString().slice(0, 10);
  if (state.lastDaily !== day) {
    await expectOk(await s3('PUT', `db/daily/${day}.sqlite`, { body: buf, contentType: 'application/vnd.sqlite3' }), 'PUT daily database');
    state.lastDaily = day;
  }
  state.lastChanges = n;
  state.status.lastBackupAt = new Date().toISOString();
  return true;
}

async function syncUploads() {
  let names;
  try { names = await fs.promises.readdir(UPLOADS_DIR); } catch (e) { return 0; }
  let sent = 0;
  for (const name of names) {
    if (state.synced.has(name) || !SAFE_NAME.test(name) || name.endsWith('.tmp')) continue;
    const file = path.join(UPLOADS_DIR, name);
    let st;
    try { st = await fs.promises.stat(file); } catch (e) { continue; }
    if (!st.isFile() || Date.now() - st.mtimeMs < 1000) continue; // still being written
    const body = await fs.promises.readFile(file);
    await expectOk(await s3('PUT', `uploads/${name}`, { body, contentType: TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream' }), `PUT ${name}`);
    state.synced.add(name);
    sent++;
  }
  return sent;
}

/** One round: new images first (the database may point at them), then the database. */
function runOnce(force = false) {
  if (!enabled() || !state.ready) return Promise.resolve(false);
  if (state.busy) return state.busy.then(() => (force ? runOnce(true) : false));
  state.busy = (async () => {
    try {
      await syncUploads();
      await backupDb(force);
      state.status.lastError = null;
    } catch (e) {
      state.status.lastError = e.message;
      console.error('[backup] کۆپیکردن سەرکەوتوو نەبوو:', e.message);
    } finally {
      state.busy = null;
    }
  })();
  return state.busy;
}

function startLoop() {
  if (!enabled()) return;
  if (!state.ready) {
    // Started without boot.js: the database on disk may be empty, so never overwrite storage from it.
    console.error('[backup] ⚠️ سێرڤەر بەبێ boot.js دەستیپێکرد — کۆپیکردن ناچالاکە. بە "npm start" دەستی پێبکە.');
    return;
  }
  if (state.timer) return;
  console.log(`[backup] چالاکە — هەر ${Math.round(INTERVAL_MS() / 1000)} چرکە جارێک گۆڕانکارییەکان کۆپی دەکرێن.`);
  state.timer = setInterval(() => { runOnce(); }, INTERVAL_MS());
  runOnce();
}

/** Last copy before the process exits. */
async function flush() {
  if (!enabled() || !state.ready) return;
  clearInterval(state.timer);
  state.timer = null;
  await runOnce(true);
}

/* ---------- images that are not on disk (after a restart) ---------- */
const fetching = new Map();
function uploadsMiddleware(req, res, next) {
  if (!enabled() || !state.ready || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
  let name;
  try { name = decodeURIComponent(req.path.replace(/^\/+/, '')); } catch (e) { return next(); }
  if (!SAFE_NAME.test(name)) return next();
  const file = path.join(UPLOADS_DIR, name);
  if (fs.existsSync(file)) return next();
  if (!fetching.has(name)) {
    fetching.set(name, (async () => {
      const r = await s3('GET', `uploads/${name}`);
      if (r.status === 404) return;
      await expectOk(r, `GET ${name}`);
      const buf = Buffer.from(await r.arrayBuffer());
      await fs.promises.writeFile(`${file}.tmp`, buf);
      await fs.promises.rename(`${file}.tmp`, file);
      state.synced.add(name);
    })().catch(e => console.error('[backup] وێنە وەرنەگیرا:', e.message)).finally(() => fetching.delete(name)));
  }
  fetching.get(name).then(() => next(), () => next());
}

/** Makes sure an image is on disk (fetching it from storage if needed). */
async function ensureLocal(name) {
  if (!SAFE_NAME.test(name)) return false;
  const file = path.join(UPLOADS_DIR, name);
  if (fs.existsSync(file)) return true;
  if (!enabled() || !state.ready) return false;
  await new Promise(resolve => uploadsMiddleware({ method: 'GET', path: `/${name}` }, null, resolve));
  return fs.existsSync(file);
}

/** Removes a deleted image from storage too (best effort). */
function removeRemote(name) {
  if (!enabled() || !state.ready || !SAFE_NAME.test(name)) return;
  state.synced.delete(name);
  s3('DELETE', `uploads/${name}`).catch(() => {});
}

module.exports = { enabled, restore, startLoop, flush, runOnce, uploadsMiddleware, ensureLocal, removeRemote, status: () => ({ enabled: enabled(), ready: state.ready, ...state.status }) };
