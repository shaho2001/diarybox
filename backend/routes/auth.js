const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { randomUUID: uuid } = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../db/db');
const { JWT_SECRET, ADMIN_EMAIL, UPLOADS_DIR } = require('../config');
const social = require('../services/socialAuth');
const phoneVerify = require('../services/phoneVerify');
const telegramVerify = require('../services/telegramVerify');
const { emailProblem } = require('../services/emailCheck');
const emailVerify = require('../services/emailVerify');
const { requireAuth } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { imageUpload, removeUpload } = require('../middleware/upload');
const { str } = require('../utils/validate');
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

// Accounts created with Google/Facebook have no password: this value can never match a bcrypt hash.
const NO_PASSWORD = '!';

function publicUser(u) {
  return {
    id: u.id, name: u.name, email: isPlaceholderEmail(u.email) ? null : u.email, phone: u.phone, address: u.address,
    role: u.role, avatar_path: u.avatar_path || null, created_at: u.created_at,
    email_verified: !!u.email_verified_at,
    needs_email: emailVerify.needsEmail(u),
    phone_verified: !!u.phone_verified_at,
    phone_pending: !u.phone_verified_at && !!u.phone_review_at,   // waiting for an admin to approve it
    can_use_offers: phoneVerify.canUseOffers(u),                  // the daily game and discount codes
    needs_phone: phoneVerify.needsPhone(u),
    has_password: u.password_hash !== NO_PASSWORD,
    linked: { google: !!u.google_id, facebook: !!u.facebook_id },
  };
}

// Facebook accounts may come without an email; they get a unique placeholder we never mail to.
const PLACEHOLDER_DOMAIN = '@no-email.diaribox.local';
function isPlaceholderEmail(email) { return typeof email === 'string' && email.endsWith(PLACEHOLDER_DOMAIN); }

function isOwnerEmail(email) {
  return !!ADMIN_EMAIL && email === ADMIN_EMAIL;
}

// POST /api/auth/register
router.post('/register', registerLimiter, wrap(async (req, res) => {
  // With Google sign-in on, new accounts are made only through Google, which has already proven the
  // email belongs to the person — nobody can sign up with someone else's address.
  if (social.googleClientId()) {
    return res.status(403).json({ error: 'google_only', message: 'هەژماری نوێ تەنها بە Google دروست دەکرێت. دوگمەی «Sign in with Google» دابگرە.' });
  }
  const body = req.body || {};
  const name = str(body.name, 80);
  const email = str(body.email, 254, '').toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const rawPhone = str(body.phone, 30);
  const phone = rawPhone ? phoneVerify.normalizePhone(rawPhone) : null;
  const address = str(body.address, 300);

  if (!name || !email || !password) {
    return res.status(400).json({ error: 'missing_fields', message: 'ناو، ئیمەیل و وشەی نهێنی پێویستن.' });
  }
  const emailIssue = await emailProblem(email);
  if (emailIssue) {
    return res.status(400).json({ error: 'invalid_email', message: emailIssue });
  }
  if (rawPhone && !phone) {
    return res.status(400).json({ error: 'invalid_phone', message: phoneVerify.INVALID_PHONE_MSG });
  }
  if (password.length < MIN_PASSWORD || password.length > 128) {
    return res.status(400).json({ error: 'weak_password', message: `وشەی نهێنی پێویستە لانیکەم ${MIN_PASSWORD} پیت بێت.` });
  }
  const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (existing) {
    // Someone may have signed up with an address that isn't theirs: an account that never proved its
    // email and has done nothing yet doesn't block the real owner, who simply signs up again.
    const unproven = emailVerify.mode() !== 'off' && !existing.email_verified_at && existing.password_hash !== NO_PASSWORD
      && existing.role !== 'admin' && !isOwnerEmail(existing.email)
      && !db.prepare('SELECT 1 FROM orders WHERE user_id = ? UNION SELECT 1 FROM posts WHERE user_id = ? UNION SELECT 1 FROM stores WHERE owner_id = ? LIMIT 1').get(existing.id, existing.id, existing.id);
    if (!unproven) return res.status(409).json({ error: 'email_taken', message: 'ئەم ئیمەیلە پێشتر تۆمارکراوە.' });
    // retire it: it keeps nothing worth keeping, can't sign in any more and frees the address
    db.prepare('UPDATE users SET email = ?, password_hash = ?, blocked = 1 WHERE id = ?')
      .run(`replaced-${existing.id}${PLACEHOLDER_DOMAIN}`, NO_PASSWORD, existing.id);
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

  // mail the code that proves the address (the account can't be used until it is typed back)
  let emailCode = null;
  if (emailVerify.mode() !== 'off') {
    try { emailCode = await emailVerify.sendCode(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)); }
    catch (e) { emailCode = { error: e.message }; }
  }
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  res.status(201).json({ token: signToken(fresh), user: publicUser(fresh), emailCode });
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

// GET /api/auth/providers — which sign-in methods are switched on (public client ids only)
const providersData = () => ({
  google: social.googleClientId(),
  facebook: social.facebookAppId(),
  phoneVerification: phoneVerify.mode(),
  emailSignup: !social.googleClientId(),   // new accounts with email + password (only when Google is off)
});
router.get('/providers', (req, res) => res.json(providersData()));

const socialLimiter = rateLimit({ name: 'social', windowMs: 15 * 60 * 1000, max: 30, key: req => req.ip });

/** Copies the provider's profile picture into our uploads (best effort, small images only). */
async function importAvatar(userId, url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !/(^|\.)(googleusercontent\.com|fbcdn\.net|fbsbx\.com|facebook\.com)$/.test(u.hostname)) return null;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    const r = await fetch(url, { signal: ctrl.signal }).finally(() => clearTimeout(t));
    const type = (r.headers.get('content-type') || '').split(';')[0];
    const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[type];
    if (!r.ok || !ext) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length === 0 || buf.length > 2 * 1024 * 1024) return null;
    const name = `avatar-${userId}-${uuid()}${ext}`;
    await fs.promises.writeFile(path.join(UPLOADS_DIR, name), buf);
    return `/uploads/${name}`;
  } catch (e) { return null; }
}

/**
 * Finds the account for a Google/Facebook identity: first by the provider id, then by a verified
 * email (so an existing email account — including the owner's — is linked, not duplicated), else creates one.
 */
async function socialSignIn(provider, info) {
  if (!['google', 'facebook'].includes(provider)) throw new Error('unknown provider ' + provider);
  const col = provider === 'google' ? 'google_id' : 'facebook_id';
  let user = db.prepare(`SELECT * FROM users WHERE ${col} = ?`).get(info.providerId);
  let isNew = false;
  if (!user && info.email && info.emailVerified) {
    user = db.prepare('SELECT * FROM users WHERE email = ?').get(info.email);
    if (user) {
      db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(info.providerId, user.id);
      if (!user.email_verified_at) {
        // the provider proves this person owns the address; a password set by someone who never
        // proved it stops working (the owner signs in with the provider from now on)
        db.prepare("UPDATE users SET email_verified_at = datetime('now'), password_hash = ? WHERE id = ?").run(NO_PASSWORD, user.id);
      }
    }
  }
  if (!user) {
    const id = uuid();
    const emailFree = info.email && !db.prepare('SELECT id FROM users WHERE email = ?').get(info.email);
    const email = emailFree && info.emailVerified ? info.email : `${provider}-${info.providerId}${PLACEHOLDER_DOMAIN}`;
    const role = info.emailVerified && isOwnerEmail(email) ? 'admin' : 'customer';
    db.prepare(`INSERT INTO users (id, name, email, password_hash, role, ${col}, email_verified_at) VALUES (?, ?, ?, ?, ?, ?, ${info.emailVerified ? "datetime('now')" : 'NULL'})`)
      .run(id, (info.name || 'بەکارهێنەر').slice(0, 80), email, NO_PASSWORD, role, info.providerId);
    if (info.picture) {
      const avatar = await importAvatar(id, info.picture);
      if (avatar) db.prepare('UPDATE users SET avatar_path = ? WHERE id = ?').run(avatar, id);
    }
    isNew = true;
    user = { id };
  }
  user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  if (isOwnerEmail(user.email) && info.emailVerified && user.role !== 'admin') {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
    user.role = 'admin';
  }
  return { user, isNew };
}

function socialHandler(provider, verify, field) {
  return wrap(async (req, res) => {
    let info;
    try {
      info = await verify((req.body || {})[field]);
    } catch (e) {
      if (e instanceof social.SocialAuthError) {
        const disabled = /disabled$/.test(e.message);
        return res.status(disabled ? 404 : 401).json({
          error: disabled ? 'provider_disabled' : 'invalid_social_token',
          message: disabled ? 'ئەم ڕێگەیەی چوونەژوورەوە چالاک نییە.' : 'چوونەژوورەوە سەرکەوتوو نەبوو، تکایە دووبارە هەوڵبدەرەوە.',
        });
      }
      console.error(`[auth] ${provider} verify failed:`, e.message);
      return res.status(502).json({ error: 'provider_unreachable', message: 'پەیوەندی بە ' + provider + ' سەرکەوتوو نەبوو، تکایە دووبارە هەوڵبدەرەوە.' });
    }
    const { user, isNew } = await socialSignIn(provider.toLowerCase(), info);
    if (user.blocked) {
      return res.status(403).json({ error: 'blocked', message: 'هەژمارەکەت بلۆک کراوە. پەیوەندی بە پشتگیری بکە.' });
    }
    res.status(isNew ? 201 : 200).json({ token: signToken(user), user: publicUser(user), isNew });
  });
}

// POST /api/auth/google    { credential }   — the ID token from Google Identity Services
router.post('/google', socialLimiter, socialHandler('Google', social.verifyGoogle, 'credential'));
// POST /api/auth/facebook  { accessToken }  — the user access token from the Facebook JS SDK
router.post('/facebook', socialLimiter, socialHandler('Facebook', social.verifyFacebook, 'accessToken'));

const phoneLimiter = rateLimit({ name: 'phone', windowMs: 60 * 60 * 1000, max: 8, key: req => (req.user ? req.user.id : req.ip) });
const verifyLimiter = rateLimit({ name: 'phone-verify', windowMs: 15 * 60 * 1000, max: 20, key: req => (req.user ? req.user.id : req.ip) });

function phoneErr(res, e) {
  if (e instanceof phoneVerify.PhoneError) return res.status(e.status).json({ error: e.code, message: e.message, ...e.extra });
  throw e;
}

/* ---------- email ownership: a mailed 6-digit code ---------- */
const emailSendLimiter = rateLimit({ name: 'email-send', windowMs: 60 * 60 * 1000, max: 6, key: req => (req.user ? req.user.id : req.ip) });
const emailVerifyLimiter = rateLimit({ name: 'email-verify', windowMs: 15 * 60 * 1000, max: 20, key: req => (req.user ? req.user.id : req.ip) });
function emailErr(res, e) {
  if (e instanceof emailVerify.EmailError) return res.status(e.status).json({ error: e.code, message: e.message, ...e.extra });
  throw e;
}
// POST /api/auth/email/send — mails a (new) code to the account's address
router.post('/email/send', requireAuth, emailSendLimiter, wrap(async (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  try { res.json(await emailVerify.sendCode(user)); } catch (e) { return emailErr(res, e); }
}));
// POST /api/auth/email/verify  { code }
router.post('/email/verify', requireAuth, emailVerifyLimiter, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  try { emailVerify.confirmCode(user, (req.body || {}).code); } catch (e) { return emailErr(res, e); }
  res.json({ ok: true, user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) });
});

// POST /api/auth/phone/start  { phone }  — sends a WhatsApp code (or just saves the number when verification is off)
router.post('/phone/start', requireAuth, phoneLimiter, wrap(async (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  try {
    const r = await phoneVerify.startVerification(user, (req.body || {}).phone);
    const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    res.json({ ...r, user: publicUser(fresh) });
  } catch (e) { return phoneErr(res, e); }
}));

// POST /api/auth/phone/verify  { code }
router.post('/phone/verify', requireAuth, verifyLimiter, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  try {
    phoneVerify.confirmVerification(user, (req.body || {}).code);
  } catch (e) { return phoneErr(res, e); }
  res.json({ ok: true, user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) });
});

// POST /api/auth/phone/telegram  { phone }  — a one-time t.me link; the bot verifies only this number
const telegramLimiter = rateLimit({ name: 'phone-telegram', windowMs: 60 * 60 * 1000, max: 30, key: req => (req.user ? req.user.id : req.ip) });
router.post('/phone/telegram', requireAuth, telegramLimiter, wrap(async (req, res) => {
  if (phoneVerify.mode() !== 'telegram') return res.status(400).json({ error: 'telegram_off', message: 'پشتڕاستکردنەوە بە Telegram چالاک نییە.' });
  const phone = phoneVerify.normalizePhone((req.body || {}).phone);
  if (!phone) return res.status(400).json({ error: 'invalid_phone', message: phoneVerify.INVALID_PHONE_MSG });
  if (db.prepare('SELECT id FROM users WHERE phone = ? AND phone_verified_at IS NOT NULL AND id != ?').get(phone, req.user.id)) {
    return res.status(409).json({ error: 'phone_taken', message: 'ئەم ژمارەیە پێشتر بۆ هەژمارێکی تر پشتڕاستکراوەتەوە.' });
  }
  try {
    res.json(await telegramVerify.createLink(req.user.id, phone));
  } catch (e) {
    console.error('[telegram] createLink:', e.message);
    res.status(502).json({ error: 'telegram_unavailable', message: 'پەیوەندی لەگەڵ Telegram سەرکەوتوو نەبوو. تکایە دووبارە هەوڵبدەرەوە.' });
  }
}));

// GET /api/auth/phone/telegram/:token  — the browser polls this while the user is in Telegram
router.get('/phone/telegram/:token', requireAuth, (req, res) => {
  const s = telegramVerify.linkStatus(req.user.id, req.params.token);
  if (s.state === 'done') s.user = publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id));
  res.json(s);
});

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
  let phone = user.phone;
  if (body.phone !== undefined && str(body.phone, 30) !== user.phone) {
    if (phoneVerify.mode() !== 'off') {
      return res.status(400).json({ error: 'phone_needs_verification', message: 'بۆ گۆڕینی ژمارەی مۆبایل، لە پرۆفایلەکەت دوگمەی «گۆڕین» دابگرە.' });
    }
    phone = str(body.phone, 30) ? phoneVerify.normalizePhone(str(body.phone, 30)) : null;
    if (str(body.phone, 30) && !phone) return res.status(400).json({ error: 'invalid_phone', message: phoneVerify.INVALID_PHONE_MSG });
  }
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
module.exports.publicUser = publicUser;
module.exports.providersData = providersData;
