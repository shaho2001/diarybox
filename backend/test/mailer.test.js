// Sending through a Google Apps Script web app (tools/gmail-mailer.gs), simulated locally:
// like Google, the POST is answered with a 302 to the result, which is fetched with a GET.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-that-is-long-enough-123';
const { sendMail, mailConfigured } = require('../utils/mailer');

const received = [];
let lastResult = { ok: true };
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/exec') {
      const d = JSON.parse(body);
      lastResult = d.secret === 'right-secret' ? (received.push(d), { ok: true, remaining: 99 }) : { ok: false, error: 'forbidden' };
      res.writeHead(302, { Location: '/echo' });
      return res.end();
    }
    if (req.method === 'GET' && req.url === '/echo') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(lastResult));
    }
    res.writeHead(404); res.end('<html>not found</html>');
  });
});
let url;
before(async () => { await new Promise(r => fake.listen(0, r)); url = `http://127.0.0.1:${fake.address().port}`; });
after(() => fake.close());

test('mail goes out through the Gmail script; a wrong secret or URL is reported', async () => {
  Object.assign(process.env, { GMAIL_SCRIPT_URL: `${url}/exec`, GMAIL_SCRIPT_SECRET: 'right-secret', BREVO_API_KEY: '', SMTP_HOST: '' });
  assert.equal(mailConfigured(), true);
  const ok = await sendMail('person@example.org', 'کۆد', 'سڵاو 123456', { html: '<b>123456</b>' });
  assert.deepEqual(ok, { sent: true });
  assert.equal(received.length, 1);
  assert.equal(received[0].to, 'person@example.org');
  assert.equal(received[0].html, '<b>123456</b>');
  assert.equal(received[0].text, 'سڵاو 123456');

  process.env.GMAIL_SCRIPT_SECRET = 'wrong';
  const bad = await sendMail('person@example.org', 'x', 'y');
  assert.equal(bad.sent, false); assert.match(bad.reason, /forbidden/);

  Object.assign(process.env, { GMAIL_SCRIPT_URL: `${url}/nope`, GMAIL_SCRIPT_SECRET: 'right-secret' });
  const wrongUrl = await sendMail('person@example.org', 'x', 'y');
  assert.equal(wrongUrl.sent, false);

  // placeholder addresses are never mailed
  assert.equal((await sendMail('facebook-1@no-email.diaribox.local', 'x', 'y')).sent, false);
  Object.assign(process.env, { GMAIL_SCRIPT_URL: '', GMAIL_SCRIPT_SECRET: '' });
});
