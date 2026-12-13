const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const { DB_PATH } = require('../config');

// Uses Node's built-in SQLite (node:sqlite, available in Node 22.5+) instead of
// better-sqlite3. This avoids native compilation (node-gyp / Visual Studio Build
// Tools) entirely, which is the #1 source of Windows install failures.

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA busy_timeout = 5000;');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

// --- lightweight migrations for columns added after initial release ---
function hasColumn(table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column);
}
function addColumn(table, columnDef) {
  const name = columnDef.split(/\s+/)[0];
  if (!hasColumn(table, name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${columnDef}`);
}
addColumn('users', 'blocked INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'avatar_path TEXT');
addColumn('orders', 'delivered INTEGER NOT NULL DEFAULT 0');
addColumn('orders', 'delivered_at TEXT');
addColumn('orders', 'discount_code TEXT');
addColumn('orders', 'original_price INTEGER');
addColumn('orders', 'items_json TEXT');
addColumn('orders', 'updated_at TEXT');
addColumn('game_answers', 'answer_ms INTEGER');
// payment_status: 'unpaid' | 'pending' (online payment started) | 'cod' (pay on delivery) | 'paid'
//                 | 'refund_due' (paid, then rejected/canceled) | 'refunded'
addColumn('orders', "payment_status TEXT NOT NULL DEFAULT 'unpaid'");
addColumn('orders', 'payment_method TEXT');
addColumn('orders', 'paid_at TEXT');
// marketplace: a game discount code can be sponsored by one store (only that store's products are discounted)
addColumn('game_discount_codes', 'store_id TEXT');
addColumn('orders', 'sponsor_store_id TEXT');
addColumn('orders', 'discount_amount INTEGER');
// Phase 10: paid orders can be approved automatically; otherwise the reason a human must look
addColumn('orders', 'auto_approved INTEGER NOT NULL DEFAULT 0');
addColumn('orders', 'review_reason TEXT');
// Phase 11: social sign-in + verified phone
addColumn('users', 'google_id TEXT');
addColumn('users', 'facebook_id TEXT');
addColumn('users', 'phone_verified_at TEXT');
// a typed number waiting for an admin to approve it (people without Telegram)
addColumn('users', 'phone_review_at TEXT');
// the email address was proven with a mailed code (services/emailVerify.js); Google accounts count as proven
if (!hasColumn('users', 'email_verified_at')) {
  db.exec('ALTER TABLE users ADD COLUMN email_verified_at TEXT');
  db.exec("UPDATE users SET email_verified_at = datetime('now') WHERE google_id IS NOT NULL");
}
// Telegram verification is for the number the user typed; the bot only accepts that same number
addColumn('telegram_links', 'phone TEXT');
addColumn('telegram_links', 'mismatch_phone TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google ON users(google_id) WHERE google_id IS NOT NULL');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_facebook ON users(facebook_id) WHERE facebook_id IS NOT NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone)');

// Daily game sessions get a local calendar key so "one game per day" works across time zones.
if (!hasColumn('game_sessions', 'day_key')) {
  db.exec('ALTER TABLE game_sessions ADD COLUMN day_key TEXT');
  // Old rows stored scheduled_at in *local* time; convert still-pending ones to UTC.
  const { toDbUtc } = require('../utils/time');
  const rows = db.prepare("SELECT id, scheduled_at, status FROM game_sessions").all();
  const upd = db.prepare('UPDATE game_sessions SET day_key = ?, scheduled_at = ? WHERE id = ?');
  for (const r of rows) {
    const dayKey = String(r.scheduled_at).slice(0, 10);
    let scheduled = r.scheduled_at;
    if (r.status === 'scheduled') {
      const local = new Date(String(r.scheduled_at).replace(' ', 'T')); // parsed as local time
      if (!Number.isNaN(local.getTime())) scheduled = toDbUtc(local);
    }
    upd.run(dayKey, scheduled, r.id);
  }
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
  CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
  CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at);
  CREATE INDEX IF NOT EXISTS idx_game_sessions_status ON game_sessions(status);
  CREATE INDEX IF NOT EXISTS idx_game_sessions_day ON game_sessions(day_key);
  CREATE INDEX IF NOT EXISTS idx_discount_user ON game_discount_codes(user_id);
`);

/**
 * Runs `fn` inside a transaction (node:sqlite has no built-in helper).
 * Nested calls simply join the outer transaction.
 */
let depth = 0;
db.tx = function tx(fn) {
  if (depth > 0) return fn();
  depth++;
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  } finally {
    depth--;
  }
};

// --- seed default catalog content on first run only ---
require('./seed')(db);

module.exports = db;
