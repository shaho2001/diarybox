// Phone number verification with a one-time code sent over WhatsApp (WhatsApp Cloud API by Meta).
//   whatsapp — WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID (+ an approved "authentication" template,
//              WHATSAPP_TEMPLATE, default "verification_code", language WHATSAPP_TEMPLATE_LANG, default "en").
//   telegram — TELEGRAM_BOT_TOKEN: free; the user types a number and the bot checks that their own
//              Telegram account has that same number (services/telegramVerify.js). People without
//              Telegram send the typed number to an admin, who approves it (users.phone_review_at).
//   test     — OTP_TEST_MODE=1 outside production: the code is returned to the browser (no message sent).
//   off      — neither: the phone number is only collected, not verified.
const crypto = require('crypto');
const db = require('../db/db');
const { JWT_SECRET, isProd } = require('../config');

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_AFTER_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const TIMEOUT_MS = 15000;

function mode() {
  if (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) return 'whatsapp';
  if (process.env.TELEGRAM_BOT_TOKEN) return 'telegram';
  if (process.env.OTP_TEST_MODE === '1' && !isProd) return 'test';
  return 'off';
}

/**
 * Normalises an Iraqi mobile number to E.164 (+9647XXXXXXXXX). Accepts 07XX XXX XXXX, 7XX XXX XXXX,
 * 9647…, +9647… and 009647…. Only Iraqi mobiles (Korek, Asiacell, Zain, …: 074–079) are accepted;
 * anything else returns null.
 */
function normalizePhone(input) {
  if (typeof input !== 'string') return null;
  // Kurdish/Arabic-Indic digits → ASCII
  let s = input.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
  s = s.replace(/[\s\-().]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (/^07\d{9}$/.test(s)) s = '+964' + s.slice(1);          // 0750 123 4567
  else if (/^7\d{9}$/.test(s)) s = '+964' + s;               // 750 123 4567
  else if (/^9647\d{9}$/.test(s)) s = '+' + s;               // 9647501234567
  return /^\+9647[4-9]\d{8}$/.test(s) ? s : null; // Iraqi mobiles: +964 7[4-9]X XXX XXXX

}

function hashCode(userId, phone, code) {
  return crypto.createHmac('sha256', JWT_SECRET).update(`${userId}|${phone}|${code}`).digest('hex');
}

async function sendWhatsApp(phone, code) {
  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID)}/messages`;
  const components = [{ type: 'body', parameters: [{ type: 'text', text: code }] }];
  // Authentication templates have a "copy code" button that must receive the code too.
  if (process.env.WHATSAPP_TEMPLATE_BUTTON !== '0') {
    components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] });
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: phone.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: process.env.WHATSAPP_TEMPLATE || 'verification_code',
          language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'en' },
          components,
        },
      }),
    });
    if (!r.ok) {
      let detail = '';
      try { detail = JSON.stringify((await r.json()).error || {}); } catch (e) { /* ignore */ }
      throw new Error(`WhatsApp API ${r.status} ${detail}`);
    }
  } finally { clearTimeout(t); }
}

const INVALID_PHONE_MSG = 'تەنها ژمارەی مۆبایلی عێراق قبووڵ دەکرێت (+964). نموونە: 0750 123 4567';

class PhoneError extends Error {
  constructor(code, message, status = 400, extra = {}) { super(message); this.code = code; this.status = status; this.extra = extra; }
}

/** Starts verification: stores a hashed code and sends it. Returns { mode, phone, devCode? }. */
async function startVerification(user, rawPhone) {
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new PhoneError('invalid_phone', INVALID_PHONE_MSG);
  const taken = db.prepare('SELECT id FROM users WHERE phone = ? AND phone_verified_at IS NOT NULL AND id != ?').get(phone, user.id);
  if (taken) throw new PhoneError('phone_taken', 'ئەم ژمارەیە پێشتر بۆ هەژمارێکی تر پشتڕاستکراوەتەوە.', 409);

  const m = mode();
  if (m === 'off') {
    // No code to send: keep the number so the team can still reach the customer.
    if (phone !== user.phone) db.prepare('UPDATE users SET phone = ?, phone_verified_at = NULL, phone_review_at = NULL WHERE id = ?').run(phone, user.id);
    return { mode: m, phone, saved: true };
  }
  if (m === 'telegram') {
    // The user has no Telegram: an admin approves the typed number by hand.
    if (phone === user.phone && user.phone_verified_at) return { mode: m, phone, saved: true };
    const alreadyWaiting = phone === user.phone && user.phone_review_at;
    db.prepare("UPDATE users SET phone = ?, phone_verified_at = NULL, phone_review_at = COALESCE(?, datetime('now')) WHERE id = ?")
      .run(phone, alreadyWaiting ? user.phone_review_at : null, user.id);
    if (!alreadyWaiting) {
      require('../utils/notify').notifyAllAdmins('📱 ژمارەی مۆبایل چاوەڕێی پەسەندکردنە', `${user.name || ''} — ${phone}`, '/admin/phones');
    }
    return { mode: m, phone, saved: true, review: true };
  }

  const prev = db.prepare('SELECT * FROM phone_verifications WHERE user_id = ?').get(user.id);
  if (prev && prev.phone === phone && Date.now() - Date.parse(prev.sent_at) < RESEND_AFTER_MS) {
    const wait = Math.ceil((RESEND_AFTER_MS - (Date.now() - Date.parse(prev.sent_at))) / 1000);
    throw new PhoneError('too_soon', `تکایە ${wait} چرکە چاوەڕێبە پێش ناردنەوەی کۆد.`, 429, { retryAfter: wait });
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  if (m === 'whatsapp') {
    try { await sendWhatsApp(phone, code); }
    catch (e) {
      console.error('[phone] WhatsApp send failed:', e.message);
      throw new PhoneError('send_failed', 'ناردنی کۆد بە WhatsApp سەرکەوتوو نەبوو. دڵنیابە ژمارەکە WhatsAppـی لەسەرە و دووبارە هەوڵبدەرەوە.', 502);
    }
  }
  const now = new Date();
  db.prepare(`INSERT INTO phone_verifications (user_id, phone, code_hash, expires_at, attempts, sent_at)
              VALUES (?, ?, ?, ?, 0, ?)
              ON CONFLICT(user_id) DO UPDATE SET phone = excluded.phone, code_hash = excluded.code_hash,
                expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at`)
    .run(user.id, phone, hashCode(user.id, phone, code), new Date(now.getTime() + CODE_TTL_MS).toISOString(), now.toISOString());
  return { mode: m, phone, resendAfter: RESEND_AFTER_MS / 1000, ...(m === 'test' ? { devCode: code } : {}) };
}

/** Checks the code; on success the number becomes the account's verified phone. */
function confirmVerification(user, rawCode) {
  const code = String(rawCode || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, '');
  const p = db.prepare('SELECT * FROM phone_verifications WHERE user_id = ?').get(user.id);
  if (!p) throw new PhoneError('no_code', 'سەرەتا کۆدێک داوا بکە.');
  if (Date.parse(p.expires_at) < Date.now()) throw new PhoneError('expired', 'کۆدەکە بەسەرچووە. کۆدێکی نوێ داوا بکە.');
  if (p.attempts >= MAX_ATTEMPTS) throw new PhoneError('too_many_attempts', 'هەوڵی زۆرت دا. کۆدێکی نوێ داوا بکە.', 429);
  const expected = Buffer.from(p.code_hash, 'hex');
  const given = Buffer.from(hashCode(user.id, p.phone, code), 'hex');
  if (code.length !== 6 || !crypto.timingSafeEqual(expected, given)) {
    db.prepare('UPDATE phone_verifications SET attempts = attempts + 1 WHERE user_id = ?').run(user.id);
    const left = MAX_ATTEMPTS - p.attempts - 1;
    throw new PhoneError('wrong_code', left > 0 ? `کۆدەکە هەڵەیە. ${left} هەوڵت ماوە.` : 'کۆدەکە هەڵەیە. کۆدێکی نوێ داوا بکە.');
  }
  db.tx(() => {
    const taken = db.prepare('SELECT id FROM users WHERE phone = ? AND phone_verified_at IS NOT NULL AND id != ?').get(p.phone, user.id);
    if (taken) throw new PhoneError('phone_taken', 'ئەم ژمارەیە پێشتر بۆ هەژمارێکی تر پشتڕاستکراوەتەوە.', 409);
    db.prepare("UPDATE users SET phone = ?, phone_verified_at = datetime('now') WHERE id = ?").run(p.phone, user.id);
    db.prepare('DELETE FROM phone_verifications WHERE user_id = ?').run(user.id);
  });
  return p.phone;
}

const OFFERS_NEED_VERIFIED_MSG = 'بۆ بەکارهێنانی ئۆفەر و داشکاندنەکان، سەرەتا ژمارەی مۆبایلەکەت پشتڕاست بکەرەوە (پڕۆفایل ← پشتڕاستکردنەوە).';
/** Offers (the daily game and its discount codes) are only for accounts with a verified phone.
 *  With verification switched off there is nothing to verify, so a phone number is enough. */
function canUseOffers(u) {
  if (!u) return false;
  if ('email' in u && require('./emailVerify').needsEmail(u)) return false;
  return mode() === 'off' ? !!u.phone : !!u.phone_verified_at;
}

/** True while this account still has to go through the phone step. */
function needsPhone(u) {
  if (!u) return false;
  const m = mode();
  return m === 'off' || m === 'telegram' ? !u.phone : !u.phone_verified_at;
}

module.exports = { INVALID_PHONE_MSG, OFFERS_NEED_VERIFIED_MSG, canUseOffers, mode, normalizePhone, startVerification, confirmVerification, needsPhone, PhoneError };
