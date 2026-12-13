// Email ownership check: a 6-digit code is mailed to the address; until it is typed back the account
// can't use the app. Switched on with EMAIL_VERIFY=1 once mail can be sent (GMAIL_SCRIPT_URL +
// GMAIL_SCRIPT_SECRET, BREVO_API_KEY + MAIL_FROM, or SMTP — see utils/mailer.js).
//   test — EMAIL_OTP_TEST=1 outside production: the code is returned to the browser instead of mailed.
//   off  — no way to send mail: nothing to check (a code nobody receives would lock everyone out).
// Google accounts are verified by Google already.
const crypto = require('crypto');
const db = require('../db/db');
const { JWT_SECRET, isProd } = require('../config');
const { sendMail, mailConfigured } = require('../utils/mailer');

const CODE_TTL_MS = 15 * 60 * 1000;
const RESEND_AFTER_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const PLACEHOLDER = '@no-email.diaribox.local';

function mode() {
  if (process.env.EMAIL_OTP_TEST === '1' && !isProd) return 'test';
  // Opt-in: new accounts come through Google (already proven), so this only matters for email +
  // password sign-up. Never on by accident: a code that can't be delivered would lock people out.
  return process.env.EMAIL_VERIFY === '1' && mailConfigured() ? 'on' : 'off';
}

class EmailError extends Error {
  constructor(code, message, status = 400, extra = {}) { super(message); this.code = code; this.status = status; this.extra = extra; }
}

/** True while this account still has to prove it owns its email address. */
function needsEmail(u) {
  if (!u || mode() === 'off' || u.email_verified_at) return false;
  if (!u.email || String(u.email).endsWith(PLACEHOLDER)) return false;   // Facebook account without email
  return true;
}

function hashCode(userId, email, code) {
  return crypto.createHmac('sha256', JWT_SECRET).update(`email|${userId}|${email}|${code}`).digest('hex');
}

function mailBody(name, code) {
  const text = `سڵاو ${name || ''}،\n\nکۆدی پشتڕاستکردنەوەی ئیمەیلەکەت لە دیاری بۆکس:\n\n${code}\n\nئەم کۆدە ١٥ خولەک کار دەکات. ئەگەر تۆ ئەم هەژمارەت دروست نەکردووە، ئەم ئیمەیلە پشتگوێ بخە.`;
  const html = `<!DOCTYPE html><html lang="ckb" dir="rtl"><body style="margin:0;background:#F6F2FF;font-family:Tahoma,Arial,sans-serif;">
  <div style="max-width:480px;margin:24px auto;background:#fff;border-radius:18px;overflow:hidden;border:1px solid #ece6fb;">
    <div style="background:linear-gradient(135deg,#7c3aed,#6d28d9);color:#fff;padding:20px 24px;font-size:19px;font-weight:bold;">🎁 دیاری بۆکس</div>
    <div style="padding:24px;color:#221a36;font-size:15px;line-height:1.9;text-align:right;">
      سڵاو ${String(name || '').replace(/[<>&"]/g, '')}،<br>کۆدی پشتڕاستکردنەوەی ئیمەیلەکەت:
      <div dir="ltr" style="margin:18px 0;text-align:center;font-size:34px;letter-spacing:10px;font-weight:bold;color:#6d28d9;background:#f3eeff;border-radius:14px;padding:14px 0;">${code}</div>
      <span style="color:#7b7290;font-size:13px;">ئەم کۆدە ١٥ خولەک کار دەکات. ئەگەر تۆ ئەم هەژمارەت دروست نەکردووە، ئەم ئیمەیلە پشتگوێ بخە.</span>
    </div>
  </div></body></html>`;
  return { text, html };
}

/** Mails a fresh code. Returns { mode, sentTo, resendAfter, devCode? }. */
async function sendCode(user, { force = false } = {}) {
  const m = mode();
  if (m === 'off') throw new EmailError('email_off', 'پشتڕاستکردنەوەی ئیمەیل چالاک نییە.');
  if (user.email_verified_at) throw new EmailError('already_verified', 'ئیمەیلەکەت پێشتر پشتڕاستکراوەتەوە.');
  const prev = db.prepare('SELECT * FROM email_verifications WHERE user_id = ?').get(user.id);
  if (!force && prev && prev.email === user.email && Date.now() - Date.parse(prev.sent_at) < RESEND_AFTER_MS) {
    const wait = Math.ceil((RESEND_AFTER_MS - (Date.now() - Date.parse(prev.sent_at))) / 1000);
    throw new EmailError('too_soon', `تکایە ${wait} چرکە چاوەڕێبە پێش ناردنەوەی کۆد.`, 429, { retryAfter: wait });
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  if (m === 'on') {
    const { text, html } = mailBody(user.name, code);
    const r = await sendMail(user.email, `${code} — کۆدی پشتڕاستکردنەوەی دیاری بۆکس`, text, { html });
    if (!r.sent) throw new EmailError('send_failed', 'ناردنی ئیمەیل سەرکەوتوو نەبوو. تکایە کەمێکی تر دووبارە هەوڵبدەرەوە.', 502);
  }
  const now = new Date();
  db.prepare(`INSERT INTO email_verifications (user_id, email, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, ?, 0, ?)
              ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, code_hash = excluded.code_hash,
                expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at`)
    .run(user.id, user.email, hashCode(user.id, user.email, code), new Date(now.getTime() + CODE_TTL_MS).toISOString(), now.toISOString());
  return { mode: m, sentTo: user.email, resendAfter: RESEND_AFTER_MS / 1000, ...(m === 'test' ? { devCode: code } : {}) };
}

/** Checks the typed code; on success the email counts as verified. */
function confirmCode(user, rawCode) {
  const code = String(rawCode || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0)).replace(/\D/g, '');
  const p = db.prepare('SELECT * FROM email_verifications WHERE user_id = ?').get(user.id);
  if (!p || p.email !== user.email) throw new EmailError('no_code', 'سەرەتا کۆدێک داوا بکە.');
  if (Date.parse(p.expires_at) < Date.now()) throw new EmailError('expired', 'کۆدەکە بەسەرچووە. کۆدێکی نوێ داوا بکە.');
  if (p.attempts >= MAX_ATTEMPTS) throw new EmailError('too_many_attempts', 'هەوڵی زۆرت دا. کۆدێکی نوێ داوا بکە.', 429);
  const expected = Buffer.from(p.code_hash, 'hex');
  const given = Buffer.from(hashCode(user.id, p.email, code), 'hex');
  if (code.length !== 6 || !crypto.timingSafeEqual(expected, given)) {
    db.prepare('UPDATE email_verifications SET attempts = attempts + 1 WHERE user_id = ?').run(user.id);
    const left = MAX_ATTEMPTS - p.attempts - 1;
    throw new EmailError('wrong_code', left > 0 ? `کۆدەکە هەڵەیە. ${left} هەوڵت ماوە.` : 'کۆدەکە هەڵەیە. کۆدێکی نوێ داوا بکە.');
  }
  db.tx(() => {
    db.prepare("UPDATE users SET email_verified_at = datetime('now') WHERE id = ?").run(user.id);
    db.prepare('DELETE FROM email_verifications WHERE user_id = ?').run(user.id);
  });
}

module.exports = { mode, needsEmail, sendCode, confirmCode, EmailError };
