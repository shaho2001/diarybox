const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { randomUUID: uuid } = require('crypto');
const db = require('../db/db');
const { JWT_SECRET, ADMIN_EMAIL } = require('../config');
const { requireAuth } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { imageUpload, removeUpload } = require('../middleware/upload');
const { str, isEmail } = require('../utils/validate');
const wrap = require('../utils/asyncHandler');

const router = express.Router();

const uploadAvatar = imageUpload({ prefix: req => `avatar-${req.user.id}-`, maxMb: 3 });
const MIN_PASSWORD = 8;
const DUMMY_HASH = bcrypt.hashSync('timing-safe-dummy-password', 10);

// Brute-force protection: per IP for registration, per IP+email for login.
const registerLimiter = rateLimit({ name: 'register', windowMs: 60 * 60 * 1000, max: 10, key: req => req.ip });
const loginLimiter = rateLimit({
  name: 'login',
  windowMs: 15 * 60 * 1000,
  max: 10,
  key: req => `${req.ip}:${String((req.body && req.body.email) || '').toLowerCase()}`,
  message: 'هەوڵی چوونەژوورەوەی زۆرت داوە. تکایە ١٥ خولەک چاوەڕێبە.',
});

function signToken(user) {
  // Only the id is needed — role/name are always re-read from the DB on each request.
  return jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: '30d' });
}

function publicUser(u) {
  return {
    id: u.id, name: u.name, email: u.email, phone: u.phone, address: u.address,
    role: u.role, avatar_path: u.avatar_path || null, created_at: u.created_at,
  };
}

function isOwnerEmail(email) {
  return !!ADMIN_EMAIL && email === ADMIN_EMAIL;
}

// POST /api/auth/register
router.post('/register', registerLimiter, wrap(async (req, res) => {
  const body = req.body || {};
  const name = str(body.name, 80);
  const email = str(body.email, 254, '').toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const phone = str(body.phone, 30);
  const address = str(body.address, 300);

  if (!name || !email || !password) {
    return res.status(400).json({ error: 'missing_fields', message: 'ناو، ئیمەیل و وشەی نهێنی پێویستن.' });
  }
  if (!isEmail(email)) {
    return res.status(400).json({ error: 'invalid_email', message: 'ئیمەیلەکە دروست نییە.' });
  }
  if (password.length < MIN_PASSWORD || password.length > 128) {
    return res.status(400).json({ error: 'weak_password', message: `وشەی نهێنی پێویستە لانیکەم ${MIN_PASSWORD} پیت بێت.` });
  }
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    return res.status(409).json({ error: 'email_taken', message: 'ئەم ئیمەیلە پێشتر تۆمارکراوە.' });
  }

  const user = {
    id: uuid(),
    name,
    email,
    password_hash: await bcrypt.hash(password, 10),
    phone,
    address,
    role: isOwnerEmail(email) ? 'admin' : 'customer',
  };
  db.prepare(
    'INSERT INTO users (id, name, email, password_hash, phone, address, role) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(user.id, user.name, user.email, user.password_hash, user.phone, user.address, user.role);

  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  res.status(201).json({ token: signToken(fresh), user: publicUser(fresh) });
}));

// POST /api/auth/login
router.post('/login', loginLimiter, wrap(async (req, res) => {
  const email = str((req.body || {}).email, 254, '').toLowerCase();
  const password = typeof (req.body || {}).password === 'string' ? req.body.password : '';
  if (!email || !password) {
    return res.status(400).json({ error: 'missing_fields', message: 'ئیمەیل و وشەی نهێنی پێویستن.' });
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  // Compare against a dummy hash when the user doesn't exist so timing doesn't reveal registered emails.
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) {
    return res.status(401).json({ error: 'invalid_credentials', message: 'ئیمەیل یان وشەی نهێنی هەڵەیە.' });
  }
  if (user.blocked) {
    return res.status(403).json({ error: 'blocked', message: 'هەژمارەکەت بلۆک کراوە. پەیوەندی بە پشتگیری بکە.' });
  }
  // The owner (ADMIN_EMAIL) is promoted even if they registered before ADMIN_EMAIL was configured.
  if (isOwnerEmail(user.email) && user.role !== 'admin') {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
    user.role = 'admin';
  }
  res.json({ token: signToken(user), user: publicUser(user) });
}));

// GET /api/auth/me
router.get('/me', requireAuth, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'not_found' });
  res.json({ user: publicUser(user) });
});

// PUT /api/auth/me  (update own profile)
router.put('/me', requireAuth, (req, res) => {
  const body = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'not_found' });
  const name = body.name !== undefined ? str(body.name, 80) : user.name;
  if (!name) return res.status(400).json({ error: 'missing_name', message: 'ناو پێویستە.' });
  const phone = body.phone !== undefined ? str(body.phone, 30) : user.phone;
  const address = body.address !== undefined ? str(body.address, 300) : user.address;
  db.prepare('UPDATE users SET name = ?, phone = ?, address = ? WHERE id = ?').run(name, phone, address, user.id);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) });
});

// PUT /api/auth/me/password  { currentPassword, newPassword }
router.put('/me/password', requireAuth, rateLimit({ name: 'pwchange', windowMs: 15 * 60 * 1000, max: 10 }), wrap(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    return res.status(400).json({ error: 'missing_fields', message: 'وشەی نهێنی ئێستا و نوێ پێویستن.' });
  }
  if (newPassword.length < MIN_PASSWORD || newPassword.length > 128) {
    return res.status(400).json({ error: 'weak_password', message: `وشەی نهێنی نوێ پێویستە لانیکەم ${MIN_PASSWORD} پیت بێت.` });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!(await bcrypt.compare(currentPassword, user.password_hash))) {
    return res.status(400).json({ error: 'wrong_password', message: 'وشەی نهێنی ئێستا هەڵەیە.' });
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await bcrypt.hash(newPassword, 10), user.id);
  res.json({ ok: true });
}));

// POST /api/auth/me/avatar  (upload/replace profile picture)
router.post('/me/avatar', requireAuth, uploadAvatar.single('avatar'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'missing_file', message: 'تکایە وێنەیەک هەڵبژێرە.' });
  const old = db.prepare('SELECT avatar_path FROM users WHERE id = ?').get(req.user.id);
  const avatar_path = `/uploads/${req.file.filename}`;
  db.prepare('UPDATE users SET avatar_path = ? WHERE id = ?').run(avatar_path, req.user.id);
  if (old && old.avatar_path) removeUpload(old.avatar_path);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});

module.exports = router;
