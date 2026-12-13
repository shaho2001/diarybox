/**
 * Diari Box — sends the site's emails from your own Gmail (free, about 100 emails a day).
 *
 * Setup (script.google.com → New project → paste this file → Deploy → New deployment →
 * type "Web app", Execute as "Me", Who has access "Anyone" → Deploy → allow access).
 * Put the Web app URL in Render as GMAIL_SCRIPT_URL, and the same SECRET as GMAIL_SCRIPT_SECRET.
 * Change SECRET below to a long random text of your own before deploying.
 */
const SECRET = 'CHANGE-ME-to-a-long-random-text';

function doPost(e) {
  try {
    const d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (SECRET.indexOf('CHANGE-ME') === 0 || d.secret !== SECRET) return reply({ ok: false, error: 'forbidden' });
    const to = String(d.to || '').trim();
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to)) return reply({ ok: false, error: 'bad_recipient' });
    MailApp.sendEmail({
      to: to,
      subject: String(d.subject || '').slice(0, 250),
      body: String(d.text || ''),
      htmlBody: d.html ? String(d.html) : undefined,
      name: String(d.name || 'Diari Box').slice(0, 60),
    });
    return reply({ ok: true, remaining: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err) });
  }
}

// Opening the URL in a browser just shows that it works (no email is sent).
function doGet() {
  return reply({ ok: true, service: 'diaribox-mailer', remaining: MailApp.getRemainingDailyQuota() });
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
