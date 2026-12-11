// Central runtime configuration. Loaded first by server.js.
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const path = require('path');
const fs = require('fs');

// Scheduling (daily game, "one post per day") uses local time. Default to Kurdistan/Iraq.
if (!process.env.TZ) process.env.TZ = 'Asia/Baghdad';

const isProd = process.env.NODE_ENV === 'production';

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const DB_PATH = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(DATA_DIR, 'database.sqlite');
const UPLOADS_DIR = process.env.UPLOADS_DIR ? path.resolve(process.env.UPLOADS_DIR) : path.join(__dirname, 'uploads');

for (const dir of [path.dirname(DB_PATH), UPLOADS_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const DEFAULT_SECRET = 'change-this-to-a-long-random-secret';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET === DEFAULT_SECRET || JWT_SECRET.length < 16) {
  const msg = '[config] JWT_SECRET دانەنراوە یان زۆر کورتە (لانیکەم ١٦ پیت). لە فایلی .env دایبنێ.';
  if (isProd || !JWT_SECRET) {
    console.error(msg);
    process.exit(1);
  }
  console.warn(msg);
}

const FRONTEND_ORIGINS = (process.env.FRONTEND_ORIGIN || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

module.exports = {
  isProd,
  PORT: Number(process.env.PORT) || 4000,
  JWT_SECRET,
  ADMIN_EMAIL: (process.env.ADMIN_EMAIL || '').toLowerCase().trim(),
  FRONTEND_ORIGINS,
  PUBLIC_API_BASE: process.env.PUBLIC_API_BASE || '',
  DB_PATH,
  UPLOADS_DIR,
};
