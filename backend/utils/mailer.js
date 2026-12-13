const nodemailer = require('nodemailer');

let transporter = null;
function getTransporter() {
  if (transporter) return transporter;
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return null; // not configured
  }
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  return transporter;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Simple branded RTL HTML version of a plain-text message. */
function toHtml(subject, text) {
  const body = escapeHtml(text).replace(/\n/g, '<br>');
  return `<!DOCTYPE html><html lang="ckb" dir="rtl"><body style="margin:0;background:#FAF6EF;font-family:Tahoma,Arial,sans-serif;">
  <div style="max-width:520px;margin:24px auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #eee;">
    <div style="background:#254235;color:#F2E4C7;padding:18px 22px;font-size:18px;font-weight:bold;">🎁 دیاری بۆکس</div>
    <div style="padding:22px;color:#211C17;font-size:15px;line-height:1.9;text-align:right;">
      <div style="font-weight:bold;margin-bottom:10px;">${escapeHtml(subject)}</div>${body}
    </div>
    <div style="padding:12px 22px;color:#8F8676;font-size:12px;border-top:1px solid #eee;">دیاری بۆکس — دیاریەکی جیاواز، هەر جارێک</div>
  </div></body></html>`;
}

const brevoOn = () => !!(process.env.BREVO_API_KEY && process.env.MAIL_FROM);
// The owner's own Gmail through a Google Apps Script web app (tools/gmail-mailer.gs): free, ~100 a day.
const gmailScriptOn = () => !!(process.env.GMAIL_SCRIPT_URL && process.env.GMAIL_SCRIPT_SECRET);

/** Mail can be sent. Render's free plan blocks SMTP, so the HTTP ways (Gmail script, Brevo) come first. */
function mailConfigured() {
  return gmailScriptOn() || brevoOn() || !!getTransporter();
}

async function sendGmailScript(to, subject, text, html) {
  // Apps Script answers a POST with a redirect to the result; fetch follows it with a GET.
  const r = await fetch(process.env.GMAIL_SCRIPT_URL, {
    method: 'POST',
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ secret: process.env.GMAIL_SCRIPT_SECRET, to, subject, text, html, name: process.env.MAIL_FROM_NAME || 'دیاری بۆکس' }),
  });
  let data = null;
  try { data = JSON.parse(await r.text()); } catch (e) { /* not JSON: wrong URL or not deployed for "Anyone" */ }
  if (!r.ok || !data || !data.ok) throw new Error(`Gmail script ${r.status} ${(data && data.error) || 'unexpected answer (check the web app URL and that access is "Anyone")'}`);
}

async function sendBrevo(to, subject, text, html) {
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: process.env.MAIL_FROM_NAME || 'دیاری بۆکس', email: process.env.MAIL_FROM },
      to: [{ email: to }],
      subject,
      textContent: text,
      htmlContent: html,
    }),
  });
  if (!r.ok) {
    let detail = '';
    try { detail = JSON.stringify(await r.json()); } catch (e) { /* ignore */ }
    throw new Error(`Brevo ${r.status} ${detail}`);
  }
}

async function sendMail(to, subject, text, { html } = {}) {
  // Facebook accounts without an email get a placeholder address that must never be mailed.
  if (!to || String(to).endsWith('@no-email.diaribox.local')) return { sent: false, reason: 'no_email' };
  if (gmailScriptOn()) {
    try {
      await sendGmailScript(to, subject, text, html || toHtml(subject, text));
      return { sent: true };
    } catch (e) {
      console.error('[mailer] هەڵە لە ناردنی ئیمەیل (Gmail):', e.message);
      if (!brevoOn()) return { sent: false, reason: e.message };
    }
  }
  if (brevoOn()) {
    try {
      await sendBrevo(to, subject, text, html || toHtml(subject, text));
      return { sent: true };
    } catch (e) {
      console.error('[mailer] هەڵە لە ناردنی ئیمەیل (Brevo):', e.message);
      return { sent: false, reason: e.message };
    }
  }
  const t = getTransporter();
  if (!t) {
    console.log(`[mailer] SMTP نەڕێکخراوە — ئیمەیل نەنێردرا. (بابەت: ${subject})`);
    return { sent: false, reason: 'smtp_not_configured' };
  }
  try {
    await t.sendMail({
      from: process.env.SMTP_FROM || `"دیاری بۆکس" <${process.env.SMTP_USER}>`,
      to,
      subject,
      text,
      html: html || toHtml(subject, text),
    });
    return { sent: true };
  } catch (e) {
    console.error('[mailer] هەڵە لە ناردنی ئیمەیل:', e.message);
    return { sent: false, reason: e.message };
  }
}

module.exports = { sendMail, mailConfigured, escapeHtml };
