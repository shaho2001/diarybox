const config = require('./config'); // must be first: loads .env, sets TZ, validates secrets
const express = require('express');
const cors = require('cors');
const path = require('path');

const db = require('./db/db');
const { startEngine, stopEngine } = require('./services/gameEngine');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // correct client IPs behind Railway/Render/Nginx (used by the rate limiter)

/* ---------- security headers (lightweight helmet equivalent) ---------- */
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); // images are loaded by a separately hosted frontend
  if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  next();
});

/* ---------- CORS ---------- */
// FRONTEND_ORIGIN may be a comma-separated list. Empty = allow any origin (development only).
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || config.FRONTEND_ORIGINS.length === 0 || config.FRONTEND_ORIGINS.includes('*')) return cb(null, true);
    return cb(null, config.FRONTEND_ORIGINS.includes(origin));
  },
}));

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

/* ---------- uploaded files ---------- */
// after a restart, images that are only in backup storage are fetched on first request
app.use('/uploads', require('./services/backup').uploadsMiddleware);
app.use('/uploads', express.static(config.UPLOADS_DIR, {
  maxAge: '30d',
  immutable: true, // file names are random UUIDs, so they never change
  setHeaders: res => res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox"),
}));

/* ---------- API ---------- */
app.get('/api/health', (req, res) => {
  try {
    db.prepare('SELECT 1').get();
    const b = require('./services/backup').status();
    res.json({
      ok: true, uptime: Math.round(process.uptime()), time: new Date().toISOString(),
      // no details (bucket names, errors) on this public endpoint
      backup: b.enabled ? { ready: b.ready, lastBackupAt: b.lastBackupAt, ok: !b.lastError } : null,
    });
  } catch (e) {
    res.status(503).json({ ok: false });
  }
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/bootstrap', require('./routes/bootstrap'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/users', require('./routes/users'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/catalog', require('./routes/catalog'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/wishlist', require('./routes/wishlist'));
app.use('/api/posts', require('./routes/posts'));
app.use('/api/game', require('./routes/game'));
app.use('/api/payments', require('./routes/payments').router);
app.use('/api/stores', require('./routes/stores').router);

app.use('/api', (req, res) => res.status(404).json({ error: 'not_found', message: 'ئەم ڕێڕەوە بوونی نییە.' }));

/* ---------- frontend (when served from the same server) ---------- */
// When the frontend is served from here, the API is on the same origin, so config.js points to "".
app.get('/config.js', (req, res) => {
  res.type('application/javascript').set('Cache-Control', 'no-cache')
    .send(`window.API_BASE = ${JSON.stringify(config.PUBLIC_API_BASE)};\nwindow.CONTACT_EMAIL = ${JSON.stringify(process.env.CONTACT_EMAIL || '')};\n`);
});
app.use(express.static(path.join(__dirname, '..', 'frontend'), {
  index: 'index.html',
  maxAge: config.isProd ? '1h' : 0,
  setHeaders: (res, filePath) => {
    // The service worker and manifest must always be re-checked so app updates reach installed phones.
    if (/[\\/](sw\.js|manifest\.webmanifest)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
    if (filePath.endsWith('.webmanifest')) res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  },
}));

/* ---------- errors ---------- */
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'file_too_large', message: 'قەبارەی وێنەکە زۆر گەورەیە.' });
  }
  if (err.code === 'INVALID_FILE_TYPE') {
    return res.status(400).json({ error: 'invalid_file_type', message: 'تەنها وێنەی JPG، PNG، WEBP یان GIF ڕێگەپێدراوە.' });
  }
  if (err.name === 'MulterError') {
    return res.status(400).json({ error: 'upload_error', message: 'هەڵە لە بارکردنی فایل.' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'payload_too_large', message: 'داواکاریەکە زۆر گەورەیە.' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'invalid_json', message: 'داتای نێردراو نادروستە.' });
  }
  console.error(`[error] ${req.method} ${req.originalUrl}:`, err);
  res.status(500).json({ error: 'server_error', message: 'هەڵەیەکی سێرڤەر ڕوویدا.' });
});

/* ---------- start ---------- */
function start(port = config.PORT) {
  const server = app.listen(port, () => {
    console.log(`دیاری بۆکس backend لەسەر پۆرتی ${server.address().port} کاردەکات (TZ=${process.env.TZ})`);
    startEngine();
    require('./services/telegramVerify').startPolling();
    require('./services/backup').startLoop();
  });
  const shutdown = async signal => {
    console.log(`${signal} وەرگیرا، سێرڤەر دادەخرێت...`);
    stopEngine();
    require('./services/telegramVerify').stopPolling();
    setTimeout(() => process.exit(0), 25000).unref();
    server.close();
    // last copy of the database and images before the disk goes away
    try { await require('./services/backup').flush(); } catch (e) { console.error('[backup] flush:', e.message); }
    try { db.close(); } catch (e) { /* ignore */ }
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  return server;
}

if (require.main === module) {
  // Always go through boot.js so backups are restored before the database is used.
  // The database is already open here, so a backup could not be restored first.
  if (require('./services/backup').enabled()) {
    console.error('[boot] ⛔ کاتێک backup چالاکە، سێرڤەر بە "npm start" (boot.js) دەستپێبکە، نەک "node server.js".');
    process.exit(1);
  }
  start();
}

module.exports = { app, start };
