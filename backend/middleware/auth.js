const jwt = require('jsonwebtoken');
const db = require('../db/db');
const { JWT_SECRET } = require('../config');

function tokenFrom(req) {
  const header = req.headers['authorization'] || '';
  return header.startsWith('Bearer ') ? header.slice(7) : null;
}

function loadUser(token) {
  const payload = jwt.verify(token, JWT_SECRET);
  return db.prepare('SELECT id, name, email, role, blocked FROM users WHERE id = ?').get(payload.id) || null;
}

function requireAuth(req, res, next) {
  const token = tokenFrom(req);
  if (!token) {
    return res.status(401).json({ error: 'unauthorized', message: 'تکایە بچۆرەژوورەوە.' });
  }
  let fresh;
  try {
    fresh = loadUser(token);
  } catch (e) {
    fresh = null;
  }
  if (!fresh) {
    return res.status(401).json({ error: 'invalid_token', message: 'دانیشتنەکەت بەسەرچووە، تکایە دووبارە بچۆرەژوورەوە.' });
  }
  if (fresh.blocked) {
    return res.status(403).json({ error: 'blocked', message: 'هەژمارەکەت بلۆک کراوە. پەیوەندی بە پشتگیری بکە.' });
  }
  // Always trust the DB's current role/blocked state, not the (possibly stale) token payload.
  req.user = { id: fresh.id, name: fresh.name, email: fresh.email, role: fresh.role };
  next();
}

/** Sets req.user when a valid token is present, but never rejects the request. */
function optionalAuth(req, res, next) {
  const token = tokenFrom(req);
  if (token) {
    try {
      const u = loadUser(token);
      if (u && !u.blocked) req.user = { id: u.id, name: u.name, email: u.email, role: u.role };
    } catch (e) { /* anonymous */ }
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'forbidden', message: 'ئەم بەشە تەنها بۆ خاوەن بەرنامەیە.' });
  }
  next();
}

/** Blocks creating orders/stores/posts until the account finished the phone step (see services/phoneVerify). */
function requirePhone(req, res, next) {
  const { needsPhone } = require('../services/phoneVerify');
  const { needsEmail } = require('../services/emailVerify');
  const u = db.prepare('SELECT email, email_verified_at, phone, phone_verified_at FROM users WHERE id = ?').get(req.user.id);
  if (needsEmail(u)) {
    return res.status(403).json({ error: 'email_required', message: 'تکایە سەرەتا ئیمەیلەکەت پشتڕاست بکەرەوە.' });
  }
  if (needsPhone(u)) {
    return res.status(403).json({ error: 'phone_required', message: 'تکایە سەرەتا ژمارەی مۆبایلەکەت پشتڕاست بکەرەوە.' });
  }
  next();
}

module.exports = { requireAuth, optionalAuth, requireAdmin, requirePhone };
