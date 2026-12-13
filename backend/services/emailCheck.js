// Only real mailboxes may register: no temporary/disposable inboxes (mailchecker keeps a list of
// tens of thousands of such domains), and in production the domain must be able to receive mail.
const dns = require('dns').promises;
const MailChecker = require('mailchecker');
const { isEmail } = require('../utils/validate');
const { isProd } = require('../config');

const DNS_TIMEOUT_MS = 4000;
const mxCache = new Map(); // domain → { ok, at }
const MX_CACHE_MS = 6 * 60 * 60 * 1000;

/** A misspelt big provider ("gmial.com") — suggest the right one. */
const TYPOS = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gmail.co': 'gmail.com',
  'gmail.con': 'gmail.com', 'gmailcom': 'gmail.com', 'gnail.com': 'gmail.com', 'gmaill.com': 'gmail.com',
  'yaho.com': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'yhoo.com': 'yahoo.com',
  'hotmal.com': 'hotmail.com', 'hotmail.con': 'hotmail.com', 'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outlook.con': 'outlook.com', 'icloud.con': 'icloud.com', 'iclod.com': 'icloud.com',
};

async function domainReceivesMail(domain) {
  const hit = mxCache.get(domain);
  if (hit && Date.now() - hit.at < MX_CACHE_MS) return hit.ok;
  let ok;
  try {
    const mx = await Promise.race([
      dns.resolveMx(domain),
      new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), DNS_TIMEOUT_MS)),
    ]);
    // a "null MX" (RFC 7505: a single record with an empty exchange) means "never sends or receives mail"
    ok = mx.some(r => r.exchange && r.exchange !== '.');
  } catch (e) {
    if (e.code === 'ENOTFOUND' || e.code === 'ENODATA') ok = false;
    else return true; // DNS trouble on our side: don't lock real people out
  }
  mxCache.set(domain, { ok, at: Date.now() });
  return ok;
}

/** null when the address may be used, otherwise a message for the user. */
async function emailProblem(email) {
  if (!isEmail(email)) return 'ئیمەیلەکە دروست نییە.';
  const domain = email.split('@').pop().toLowerCase();
  if (TYPOS[domain]) return `ئیمەیلەکە هەڵەی تێدایە — مەبەستت @${TYPOS[domain]} بوو؟`;
  if (!MailChecker.isValid(email)) return 'ئیمەیلی کاتی (temp mail) قبووڵ ناکرێت. تکایە ئیمەیلی ڕاستەقینەی خۆت بنووسە، بۆ نموونە Gmail.';
  if ((isProd || process.env.EMAIL_MX_CHECK === '1') && !(await domainReceivesMail(domain))) {
    return 'ئەم ئیمەیلە بوونی نییە یان نامە وەرناگرێت. تکایە ئیمەیلێکی ڕاستەقینە بنووسە.';
  }
  return null;
}

module.exports = { emailProblem };
