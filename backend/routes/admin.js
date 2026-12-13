const express = require('express');
const { randomUUID: uuid } = require('crypto');
const db = require('../db/db');
const { ADMIN_EMAIL } = require('../config');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { removeUpload } = require('../middleware/upload');
const { notify } = require('../utils/notify');
const { str, int, bool, hexColor } = require('../utils/validate');
const { toDbUtc, fromDbUtc } = require('../utils/time');

const router = express.Router();
router.use(requireAuth, requireAdmin);

const count = (sql, ...p) => db.prepare(sql).get(...p).c;

/* ============================== STATS ============================== */
// GET /api/admin/stats
router.get('/stats', (req, res) => {
  const byStatus = Object.fromEntries(
    db.prepare('SELECT status, COUNT(*) c FROM orders GROUP BY status').all().map(r => [r.status, r.c])
  );
  const revenue = db.prepare("SELECT COALESCE(SUM(price),0) s, COUNT(*) c FROM orders WHERE status = 'approved'").get();
  const monthRevenue = db.prepare(
    "SELECT COALESCE(SUM(price),0) s FROM orders WHERE status = 'approved' AND created_at >= datetime('now','start of month')"
  ).get().s;

  // sales for the last 14 days (approved orders, grouped by day) — zero-filled so the chart has no gaps
  const raw = db.prepare(
    `SELECT substr(created_at,1,10) day, COUNT(*) orders, COALESCE(SUM(price),0) revenue
     FROM orders WHERE status = 'approved' AND created_at >= datetime('now','-13 days','start of day')
     GROUP BY day`
  ).all();
  const byDay = Object.fromEntries(raw.map(r => [r.day, r]));
  const salesByDay = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    salesByDay.push(byDay[day] || { day, orders: 0, revenue: 0 });
  }

  // most requested items in custom boxes
  const itemCounts = {};
  db.prepare("SELECT items_json FROM orders WHERE items_json IS NOT NULL AND status != 'canceled'").all().forEach(r => {
    try { JSON.parse(r.items_json).forEach(i => { itemCounts[i.label] = (itemCounts[i.label] || 0) + 1; }); } catch (e) { /* ignore */ }
  });
  const topItems = Object.entries(itemCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([label, c]) => ({ label, count: c }));

  res.json({
    totalUsers: count('SELECT COUNT(*) c FROM users'),
    newUsers7d: count("SELECT COUNT(*) c FROM users WHERE created_at >= datetime('now','-7 days')"),
    blockedUsers: count('SELECT COUNT(*) c FROM users WHERE blocked = 1'),
    phoneRequests: count('SELECT COUNT(*) c FROM users WHERE phone_review_at IS NOT NULL AND phone_verified_at IS NULL AND phone IS NOT NULL'),
    totalOrders: count('SELECT COUNT(*) c FROM orders'),
    pending: byStatus.pending || 0,
    approved: byStatus.approved || 0,
    rejected: byStatus.rejected || 0,
    canceled: byStatus.canceled || 0,
    delivered: count('SELECT COUNT(*) c FROM orders WHERE delivered = 1'),
    revenue: revenue.s,
    avgOrder: revenue.c ? Math.round(revenue.s / revenue.c) : 0,
    monthRevenue,
    paidRevenue: db.prepare("SELECT COALESCE(SUM(amount),0) s FROM payments WHERE status = 'paid'").get().s,
    awaitingPayment: count("SELECT COUNT(*) c FROM orders WHERE status = 'approved' AND payment_status IN ('unpaid','pending')"),
    totalPosts: count('SELECT COUNT(*) c FROM posts'),
    gamesPlayed: count("SELECT COUNT(*) c FROM game_sessions WHERE status = 'finished'"),
    salesByDay,
    topItems,
  });
});

/* ============================== PHONE NUMBERS ============================== */
// Numbers typed by people without Telegram wait here until an admin approves them.
// GET /api/admin/phones
router.get('/phones', (req, res) => {
  const requests = db.prepare(
    `SELECT u.id, u.name, u.email, u.phone, u.avatar_path, u.created_at, u.phone_review_at,
            (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS orders,
            (SELECT v.name FROM users v WHERE v.phone = u.phone AND v.phone_verified_at IS NOT NULL AND v.id != u.id) AS taken_by
     FROM users u WHERE u.phone_review_at IS NOT NULL AND u.phone_verified_at IS NULL AND u.phone IS NOT NULL
     ORDER BY u.phone_review_at ASC`
  ).all();
  res.json({ requests });
});

// POST /api/admin/phones/:id/approve
router.post('/phones/:id/approve', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u || !u.phone || !u.phone_review_at || u.phone_verified_at) {
    return res.status(404).json({ error: 'not_found', message: 'ئەم داواکارییە نەماوە.' });
  }
  if (db.prepare('SELECT id FROM users WHERE phone = ? AND phone_verified_at IS NOT NULL AND id != ?').get(u.phone, u.id)) {
    return res.status(409).json({ error: 'phone_taken', message: 'ئەم ژمارەیە پێشتر بۆ هەژمارێکی تر پشتڕاستکراوەتەوە.' });
  }
  db.prepare("UPDATE users SET phone_verified_at = datetime('now'), phone_review_at = NULL WHERE id = ?").run(u.id);
  notify(u.id, '✅ ژمارەی مۆبایلەکەت پشتڕاستکرایەوە', 'ئەدمین ژمارەکەتی پەسەند کرد.', '/profile');
  res.json({ ok: true });
});

// POST /api/admin/phones/:id/reject  — the number is removed; the user is asked for a number again
router.post('/phones/:id/reject', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u || !u.phone_review_at || u.phone_verified_at) {
    return res.status(404).json({ error: 'not_found', message: 'ئەم داواکارییە نەماوە.' });
  }
  db.prepare('UPDATE users SET phone = NULL, phone_review_at = NULL WHERE id = ?').run(u.id);
  notify(u.id, '❌ ژمارەی مۆبایلەکەت پەسەند نەکرا', 'تکایە ژمارەیەکی دروست بنووسە یان بە Telegram پشتڕاستی بکەرەوە.', '/profile');
  res.json({ ok: true });
});

/* ============================== ORDERS EXPORT ============================== */
// GET /api/admin/orders.csv  — Excel-friendly CSV (UTF-8 BOM) of every order
router.get('/orders.csv', (req, res) => {
  const rows = db.prepare(
    `SELECT o.*, u.name owner_name, u.email owner_email, u.phone owner_phone
     FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.created_at DESC, o.rowid DESC`
  ).all();
  const cols = [
    ['id', 'ID'], ['created_at', 'بەروار'], ['status', 'دۆخ'], ['delivered', 'گەیشتووە'], ['type', 'جۆر'],
    ['title', 'ناونیشان'], ['price', 'نرخ'], ['original_price', 'نرخی پێش داشکاندن'], ['discount_code', 'کۆدی داشکاندن'], ['payment_status', 'دۆخی پارەدان'], ['payment_method', 'ڕێگەی پارەدان'], ['paid_at', 'کاتی پارەدان'],
    ['owner_name', 'کڕیار'], ['owner_email', 'ئیمەیل'], ['owner_phone', 'مۆبایل'],
    ['recipient_name', 'وەرگر'], ['recipient_phone', 'مۆبایلی وەرگر'], ['recipient_address', 'ناونیشانی وەرگر'], ['details', 'تێبینی'],
  ];
  const esc = v => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // neutralise spreadsheet formula injection
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.map(c => c[1]).join(',')]
    .concat(rows.map(r => cols.map(([k]) => esc(r[k])).join(',')))
    .join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="diaribox-orders-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send('﻿' + csv);
});

/* ============================== USERS ============================== */
// GET /api/admin/users/:id  (detail: profile + their orders + wishlist)
router.get('/users/:id', (req, res) => {
  const user = db.prepare(
    `SELECT id, name, email, phone, address, role, blocked, avatar_path, created_at, google_id IS NOT NULL AS google,
            phone_verified_at IS NOT NULL AS phone_verified, (phone_review_at IS NOT NULL AND phone_verified_at IS NULL) AS phone_pending
     FROM users WHERE id = ?`
  ).get(req.params.id);
  if (!user) return res.status(404).json({ error: 'not_found', message: 'ئەم بەکارهێنەرە نەماوە.' });
  if (user.email && user.email.endsWith('@no-email.diaribox.local')) user.email = null;
  const store = db.prepare('SELECT id, name, logo_path, status, city, created_at FROM stores WHERE owner_id = ?').get(user.id) || null;
  const postCount = count('SELECT COUNT(*) c FROM posts WHERE user_id = ?', user.id);
  const posts = db.prepare('SELECT id, text, image_path, created_at FROM posts WHERE user_id = ? ORDER BY rowid DESC LIMIT 5').all(user.id);
  const commentCount = count('SELECT COUNT(*) c FROM post_comments WHERE user_id = ?', user.id);
  const gamesWon = count('SELECT COUNT(*) c FROM game_sessions WHERE winner_user_id = ?', user.id);
  const orders = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, rowid DESC').all(user.id);
  const wishlist = db.prepare(
    `SELECT w.id as wishlist_id, w.created_at as saved_at, t.* FROM wishlist w
     JOIN templates t ON t.id = w.template_id WHERE w.user_id = ? ORDER BY w.created_at DESC`
  ).all(user.id);
  res.json({ user, orders, wishlist, store, posts, postCount, commentCount, gamesWon });
});

// PATCH /api/admin/users/:id/block  { blocked: true|false }
router.patch('/users/:id/block', (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'not_found' });
  if (user.role === 'admin') return res.status(400).json({ error: 'cannot_block_admin', message: 'ناتوانرێت ئەدمین بلۆک بکرێت.' });
  db.prepare('UPDATE users SET blocked = ? WHERE id = ?').run(bool((req.body || {}).blocked) ? 1 : 0, user.id);
  res.json({ ok: true });
});

// PATCH /api/admin/users/:id/role  { role: 'admin'|'customer' }
router.patch('/users/:id/role', (req, res) => {
  const { role } = req.body || {};
  if (!['admin', 'customer'].includes(role)) return res.status(400).json({ error: 'invalid_role' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'not_found' });
  if (user.id === req.user.id && role !== 'admin') {
    return res.status(400).json({ error: 'cannot_demote_self', message: 'ناتوانیت ڕۆڵی خۆت لە ئەدمین دابگۆڕیت.' });
  }
  if (ADMIN_EMAIL && user.email === ADMIN_EMAIL && role !== 'admin') {
    return res.status(400).json({ error: 'cannot_demote_owner', message: 'ناتوانرێت ڕۆڵی خاوەنی بەرنامە بگۆڕدرێت.' });
  }
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, user.id);
  if (role === 'admin' && user.role !== 'admin') notify(user.id, 'بوویت بە ئەدمین 🎉', 'ئێستا دەستت دەگاتە بەشی بەڕێوەبردنی دیاری بۆکس.');
  res.json({ ok: true });
});

// DELETE /api/admin/users/:id  — removes the user and everything that belongs to them
router.delete('/users/:id', (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'not_found' });
  if (user.role === 'admin') return res.status(400).json({ error: 'cannot_delete_admin', message: 'ناتوانرێت ئەدمین بسڕدرێتەوە.' });

  const files = [user.avatar_path]
    .concat(db.prepare('SELECT image_path FROM posts WHERE user_id = ?').all(user.id).map(r => r.image_path));
  db.tx(() => {
    const postIds = db.prepare('SELECT id FROM posts WHERE user_id = ?').all(user.id).map(p => p.id);
    for (const pid of postIds) {
      db.prepare('DELETE FROM post_reactions WHERE post_id = ?').run(pid);
      db.prepare('DELETE FROM post_comments WHERE post_id = ?').run(pid);
      db.prepare('DELETE FROM post_saves WHERE post_id = ?').run(pid);
    }
    db.prepare('DELETE FROM posts WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM post_reactions WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM post_comments WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM post_saves WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM wishlist WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM game_answers WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM game_participants WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM game_discount_codes WHERE user_id = ?').run(user.id);
    require('./stores').deleteStoreOfUser(user.id);
    db.prepare('UPDATE game_sessions SET winner_user_id = NULL WHERE winner_user_id = ?').run(user.id);
    db.prepare('DELETE FROM messages WHERE order_id IN (SELECT id FROM orders WHERE user_id = ?)').run(user.id);
    db.prepare('DELETE FROM orders WHERE user_id = ?').run(user.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
  });
  files.forEach(removeUpload);
  res.json({ ok: true });
});

/* ============================== QUIZ QUESTIONS ============================== */
function cleanOptions(options) {
  return (Array.isArray(options) ? options : [])
    .map(o => ({
      label: str(o && o.label, 120),
      min_price: int(o && o.min_price, 0, 100000000, null),
      max_price: int(o && o.max_price, 0, 100000000, null),
      color_hex: hexColor(o && o.color_hex, null),
    }))
    .filter(o => o.label)
    .slice(0, 20);
}
function insertOptions(questionId, options) {
  options.forEach((o, i) => {
    db.prepare('INSERT INTO quiz_options (id, question_id, label, min_price, max_price, color_hex, sort_order) VALUES (?,?,?,?,?,?,?)')
      .run(uuid(), questionId, o.label, o.min_price, o.max_price, o.color_hex, i);
  });
}

// GET /api/admin/questions  (all, including inactive, with options)
router.get('/questions', (req, res) => {
  const questions = db.prepare('SELECT * FROM quiz_questions ORDER BY sort_order ASC').all();
  const options = db.prepare('SELECT * FROM quiz_options ORDER BY sort_order ASC').all();
  const byQ = {};
  options.forEach(o => { (byQ[o.question_id] = byQ[o.question_id] || []).push(o); });
  res.json({ questions: questions.map(q => ({ ...q, options: byQ[q.id] || [] })) });
});

// POST /api/admin/questions  { key, title, options:[{label,min_price,max_price,color_hex}] }
router.post('/questions', (req, res) => {
  const key = str((req.body || {}).key, 40);
  const title = str((req.body || {}).title, 200);
  const options = cleanOptions((req.body || {}).options);
  if (!key || !title || options.length < 2) {
    return res.status(400).json({ error: 'missing_fields', message: 'کلیل، پرسیار و لانیکەم دوو هەڵبژاردن پێویستن.' });
  }
  const id = uuid();
  db.tx(() => {
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order),-1) m FROM quiz_questions').get().m;
    db.prepare('INSERT INTO quiz_questions (id, key, title, sort_order, active) VALUES (?,?,?,?,1)').run(id, key, title, maxOrder + 1);
    insertOptions(id, options);
  });
  res.status(201).json({ ok: true, id });
});

// PUT /api/admin/questions/:id  { key, title, active, options:[...] }  — full replace of options
router.put('/questions/:id', (req, res) => {
  const q = db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(req.params.id);
  if (!q) return res.status(404).json({ error: 'not_found' });
  const body = req.body || {};
  const options = Array.isArray(body.options) ? cleanOptions(body.options) : null;
  if (options && options.length < 2) {
    return res.status(400).json({ error: 'missing_options', message: 'لانیکەم دوو هەڵبژاردن پێویستە.' });
  }
  db.tx(() => {
    db.prepare('UPDATE quiz_questions SET key = ?, title = ?, active = ? WHERE id = ?').run(
      str(body.key, 40) || q.key, str(body.title, 200) || q.title,
      body.active === undefined ? q.active : (bool(body.active) ? 1 : 0), q.id
    );
    if (options) {
      db.prepare('DELETE FROM quiz_options WHERE question_id = ?').run(q.id);
      insertOptions(q.id, options);
    }
  });
  res.json({ ok: true });
});

// POST /api/admin/questions/:id/move  { dir: -1 | 1 }
router.post('/questions/:id/move', (req, res) => moveRow('quiz_questions', req, res));

// DELETE /api/admin/questions/:id
router.delete('/questions/:id', (req, res) => {
  db.tx(() => {
    db.prepare('DELETE FROM quiz_options WHERE question_id = ?').run(req.params.id);
    db.prepare('DELETE FROM quiz_questions WHERE id = ?').run(req.params.id);
  });
  res.json({ ok: true });
});

/** Swaps sort_order with the neighbouring row. Table name is never user input. */
function moveRow(table, req, res) {
  const dir = Number((req.body || {}).dir) < 0 ? -1 : 1;
  const rows = db.prepare(`SELECT id, sort_order FROM ${table} ORDER BY sort_order ASC`).all();
  const idx = rows.findIndex(r => r.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'not_found' });
  const other = rows[idx + dir];
  if (!other) return res.json({ ok: true });
  db.tx(() => {
    // Re-number everything first so duplicate sort_order values can't block the swap.
    rows.forEach((r, i) => db.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ?`).run(i, r.id));
    db.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ?`).run(idx + dir, rows[idx].id);
    db.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ?`).run(idx, other.id);
  });
  res.json({ ok: true });
}

/* ============================== BOX ITEMS ============================== */
// GET /api/admin/items  (all, including inactive)
router.get('/items', (req, res) => {
  res.json({ items: db.prepare('SELECT * FROM box_items ORDER BY sort_order ASC').all() });
});

// POST /api/admin/items  { label, price }
router.post('/items', (req, res) => {
  const label = str((req.body || {}).label, 120);
  if (!label) return res.status(400).json({ error: 'missing_label', message: 'ناوی ئایتم پێویستە.' });
  const price = int((req.body || {}).price, 0, 100000000, 0);
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order),-1) m FROM box_items').get().m;
  const id = uuid();
  db.prepare('INSERT INTO box_items (id, label, price, active, sort_order) VALUES (?,?,?,1,?)').run(id, label, price, maxOrder + 1);
  res.status(201).json({ ok: true, id });
});

// PUT /api/admin/items/:id  { label, price, active }
router.put('/items/:id', (req, res) => {
  const it = db.prepare('SELECT * FROM box_items WHERE id = ?').get(req.params.id);
  if (!it) return res.status(404).json({ error: 'not_found' });
  const body = req.body || {};
  db.prepare('UPDATE box_items SET label = ?, price = ?, active = ? WHERE id = ?').run(
    str(body.label, 120) || it.label,
    body.price === undefined ? it.price : int(body.price, 0, 100000000, it.price),
    body.active === undefined ? it.active : (bool(body.active) ? 1 : 0),
    it.id
  );
  res.json({ ok: true });
});

router.post('/items/:id/move', (req, res) => moveRow('box_items', req, res));

// DELETE /api/admin/items/:id  — also removes it from any template that referenced it
router.delete('/items/:id', (req, res) => {
  db.tx(() => {
    db.prepare('SELECT id, items_json FROM templates').all().forEach(t => {
      let ids = [];
      try { ids = JSON.parse(t.items_json || '[]'); } catch (e) { /* ignore */ }
      if (ids.includes(req.params.id)) {
        db.prepare('UPDATE templates SET items_json = ? WHERE id = ?').run(JSON.stringify(ids.filter(x => x !== req.params.id)), t.id);
      }
    });
    db.prepare('DELETE FROM box_items WHERE id = ?').run(req.params.id);
  });
  res.json({ ok: true });
});

/* ============================== OCCASION TEMPLATES ============================== */
function cleanItemIds(v) {
  if (!Array.isArray(v)) return null;
  const ids = v.map(String).slice(0, 50);
  if (ids.length === 0) return [];
  const known = new Set(db.prepare(`SELECT id FROM box_items WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map(r => r.id));
  return ids.filter(id => known.has(id));
}

// GET /api/admin/templates  (all, including inactive)
router.get('/templates', (req, res) => {
  const templates = db.prepare('SELECT * FROM templates ORDER BY sort_order ASC').all();
  res.json({ templates: templates.map(t => ({ ...t, item_ids: JSON.parse(t.items_json || '[]') })) });
});

// POST /api/admin/templates  { name, price_label, color_hex, item_ids:[] }
router.post('/templates', (req, res) => {
  const body = req.body || {};
  const name = str(body.name, 120);
  const priceLabel = str(body.price_label, 60);
  if (!name || !priceLabel) return res.status(400).json({ error: 'missing_fields', message: 'ناو و نرخ پێویستن.' });
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order),-1) m FROM templates').get().m;
  const id = uuid();
  db.prepare('INSERT INTO templates (id, name, price_label, color_hex, items_json, active, sort_order) VALUES (?,?,?,?,?,1,?)')
    .run(id, name, priceLabel, hexColor(body.color_hex, '#254235'), JSON.stringify(cleanItemIds(body.item_ids) || []), maxOrder + 1);
  res.status(201).json({ ok: true, id });
});

// PUT /api/admin/templates/:id
router.put('/templates/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM templates WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'not_found' });
  const body = req.body || {};
  const ids = cleanItemIds(body.item_ids);
  db.prepare('UPDATE templates SET name = ?, price_label = ?, color_hex = ?, items_json = ?, active = ? WHERE id = ?').run(
    str(body.name, 120) || t.name,
    str(body.price_label, 60) || t.price_label,
    hexColor(body.color_hex, t.color_hex),
    ids ? JSON.stringify(ids) : t.items_json,
    body.active === undefined ? t.active : (bool(body.active) ? 1 : 0),
    t.id
  );
  res.json({ ok: true });
});

router.post('/templates/:id/move', (req, res) => moveRow('templates', req, res));

// DELETE /api/admin/templates/:id
router.delete('/templates/:id', (req, res) => {
  db.tx(() => {
    db.prepare('DELETE FROM wishlist WHERE template_id = ?').run(req.params.id);
    db.prepare('DELETE FROM templates WHERE id = ?').run(req.params.id);
  });
  res.json({ ok: true });
});

/* ============================== DAILY GAME ============================== */

// GET /api/admin/shop/settings  — shop-wide switches
router.get('/shop/settings', (req, res) => {
  const s = db.prepare('SELECT auto_approve_paid FROM shop_settings WHERE id = 1').get() || { auto_approve_paid: 1 };
  res.json({ settings: { autoApprovePaid: !!s.auto_approve_paid } });
});

// PUT /api/admin/shop/settings  { autoApprovePaid }
router.put('/shop/settings', (req, res) => {
  const on = (req.body || {}).autoApprovePaid;
  if (typeof on !== 'boolean') return res.status(400).json({ error: 'invalid', message: 'نرخی نادروست.' });
  db.prepare('INSERT INTO shop_settings (id, auto_approve_paid) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET auto_approve_paid = excluded.auto_approve_paid').run(on ? 1 : 0);
  res.json({ settings: { autoApprovePaid: on } });
});

// GET /api/admin/game/settings
router.get('/game/settings', (req, res) => {
  res.json({ settings: db.prepare('SELECT * FROM game_settings WHERE id = 1').get(), timezone: process.env.TZ });
});

// PUT /api/admin/game/settings  { enabled, daily_time, question_duration_seconds, discount_percent }
router.put('/game/settings', (req, res) => {
  const s = db.prepare('SELECT * FROM game_settings WHERE id = 1').get();
  const body = req.body || {};
  let dailyTime = s.daily_time;
  if (body.daily_time !== undefined) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(body.daily_time).trim());
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
      return res.status(400).json({ error: 'invalid_time', message: 'کاتەکە دەبێت بە شێوەی HH:MM بێت (بۆ نموونە 20:00).' });
    }
    dailyTime = `${m[1].padStart(2, '0')}:${m[2]}`;
  }
  db.prepare('UPDATE game_settings SET enabled = ?, daily_time = ?, question_duration_seconds = ?, discount_percent = ? WHERE id = 1').run(
    body.enabled === undefined ? s.enabled : (bool(body.enabled) ? 1 : 0),
    dailyTime,
    body.question_duration_seconds === undefined ? s.question_duration_seconds : int(body.question_duration_seconds, 5, 300, s.question_duration_seconds),
    body.discount_percent === undefined ? s.discount_percent : int(body.discount_percent, 1, 100, s.discount_percent)
  );
  require('../services/gameEngine').applySettingsToScheduled();
  res.json({ ok: true, settings: db.prepare('SELECT * FROM game_settings WHERE id = 1').get() });
});

function cleanGameQuestion(body, existing) {
  const text = str(body.text, 300) || (existing && existing.text);
  const options = Array.isArray(body.options)
    ? body.options.map(o => str(o, 150)).filter(Boolean).slice(0, 6)
    : (existing ? JSON.parse(existing.options_json || '[]') : []);
  const correct = body.correct_index === undefined ? (existing ? existing.correct_index : 0) : int(body.correct_index, 0, 5, -1);
  if (!text || options.length < 2) return { error: 'پرسیار و لانیکەم دوو هەڵبژاردن پێویستن.' };
  if (correct < 0 || correct >= options.length) return { error: 'ژمارەی وەڵامی ڕاست دەرەوەی سنوورە.' };
  return { text, options, correct };
}

// GET /api/admin/game/questions
router.get('/game/questions', (req, res) => {
  const rows = db.prepare('SELECT * FROM game_questions ORDER BY sort_order ASC').all();
  res.json({ questions: rows.map(q => ({ ...q, options: JSON.parse(q.options_json || '[]') })) });
});

// POST /api/admin/game/questions  { text, options:[...], correct_index }
router.post('/game/questions', (req, res) => {
  const v = cleanGameQuestion(req.body || {}, null);
  if (v.error) return res.status(400).json({ error: 'invalid_question', message: v.error });
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order),-1) m FROM game_questions').get().m;
  const id = uuid();
  db.prepare('INSERT INTO game_questions (id, text, options_json, correct_index, sort_order, active) VALUES (?,?,?,?,?,1)')
    .run(id, v.text, JSON.stringify(v.options), v.correct, maxOrder + 1);
  res.status(201).json({ ok: true, id });
});

// PUT /api/admin/game/questions/:id
router.put('/game/questions/:id', (req, res) => {
  const q = db.prepare('SELECT * FROM game_questions WHERE id = ?').get(req.params.id);
  if (!q) return res.status(404).json({ error: 'not_found' });
  const body = req.body || {};
  const v = cleanGameQuestion(body, q);
  if (v.error) return res.status(400).json({ error: 'invalid_question', message: v.error });
  db.prepare('UPDATE game_questions SET text = ?, options_json = ?, correct_index = ?, active = ? WHERE id = ?').run(
    v.text, JSON.stringify(v.options), v.correct, body.active === undefined ? q.active : (bool(body.active) ? 1 : 0), q.id
  );
  res.json({ ok: true });
});

router.post('/game/questions/:id/move', (req, res) => moveRow('game_questions', req, res));

// DELETE /api/admin/game/questions/:id
router.delete('/game/questions/:id', (req, res) => {
  db.prepare('DELETE FROM game_questions WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// GET /api/admin/game/sessions  (recent, for the live monitor)
router.get('/game/sessions', (req, res) => {
  const rows = db.prepare(
    `SELECT s.*, u.name winner_name,
       (SELECT COUNT(*) FROM game_participants p WHERE p.session_id = s.id) participant_count,
       (SELECT COUNT(*) FROM game_participants p WHERE p.session_id = s.id AND p.eliminated = 0) alive_count
     FROM game_sessions s LEFT JOIN users u ON u.id = s.winner_user_id
     ORDER BY s.scheduled_at DESC LIMIT 15`
  ).all();
  res.json({
    sessions: rows.map(s => ({
      ...s,
      scheduled_at: fromDbUtc(s.scheduled_at).toISOString(),
      finished_at: s.finished_at ? fromDbUtc(s.finished_at).toISOString() : null,
    })),
  });
});

// POST /api/admin/game/start-now  — start the next scheduled session immediately (or a new one)
router.post('/game/start-now', (req, res) => {
  const { startSession } = require('../services/gameEngine');
  if (db.prepare("SELECT id FROM game_sessions WHERE status = 'live'").get()) {
    return res.status(409).json({ error: 'already_live', message: 'یاریەک ئێستا چالاکە.' });
  }
  let session = db.prepare("SELECT * FROM game_sessions WHERE status = 'scheduled' ORDER BY scheduled_at ASC LIMIT 1").get();
  if (!session) {
    const settings = db.prepare('SELECT * FROM game_settings WHERE id = 1').get();
    const id = uuid();
    db.prepare(
      "INSERT INTO game_sessions (id, status, scheduled_at, question_duration_seconds, discount_percent) VALUES (?, 'scheduled', ?, ?, ?)"
    ).run(id, toDbUtc(new Date()), settings ? settings.question_duration_seconds : 30, settings ? settings.discount_percent : 50);
    session = db.prepare('SELECT * FROM game_sessions WHERE id = ?').get(id);
  }
  if (!startSession(session)) {
    return res.status(400).json({ error: 'no_questions', message: 'هیچ پرسیارێکی چالاکی یاری نییە.' });
  }
  res.json({ ok: true });
});

// POST /api/admin/game/end-now  — force-finish the current live session
router.post('/game/end-now', (req, res) => {
  const { finishSession } = require('../services/gameEngine');
  const session = db.prepare("SELECT * FROM game_sessions WHERE status = 'live' LIMIT 1").get();
  if (!session) return res.status(404).json({ error: 'no_live_session', message: 'هیچ یاریەکی چالاک نییە.' });
  finishSession(session);
  res.json({ ok: true });
});

// POST /api/admin/game/cancel/:id  — cancel a scheduled session (e.g. skip today)
router.post('/game/cancel/:id', (req, res) => {
  db.prepare("UPDATE game_sessions SET status = 'canceled' WHERE id = ? AND status = 'scheduled'").run(req.params.id);
  require('../services/gameEngine').ensureUpcomingSession();
  res.json({ ok: true });
});

module.exports = router;
