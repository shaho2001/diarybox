// Text AI through Pollinations (https://pollinations.ai).
// Without a key Pollinations allows about one reply every 45 s per IP, and on a shared host (Render)
// that slot is often taken. So: one request at a time, a single wait-and-retry when the free limit
// answers 402/429, and callers fall back to a local suggestion when the AI is still unavailable.
// POLLINATIONS_API_KEY (free at https://enter.pollinations.ai) removes the limit.

const ENDPOINT = 'https://text.pollinations.ai/openai';
const REQUEST_TIMEOUT_MS = 40 * 1000;
const MAX_WAIT_S = 50;          // longest we wait for the free-tier slot before giving up

let chain = Promise.resolve();  // serialises calls so they don't burn each other's slot

function headers() {
  const h = { 'Content-Type': 'application/json' };
  if (process.env.POLLINATIONS_API_KEY) h.Authorization = `Bearer ${process.env.POLLINATIONS_API_KEY}`;
  return h;
}

class AiUnavailable extends Error {}

async function once(messages, { json }) {
  const body = { model: process.env.POLLINATIONS_MODEL || 'openai', messages, temperature: 0.8, ...(json ? { response_format: { type: 'json_object' } } : {}) };
  if (process.env.POLLINATIONS_REFERRER) body.referrer = process.env.POLLINATIONS_REFERRER;
  const r = await fetch(ENDPOINT, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  const text = await r.text();
  if (r.status === 402 || r.status === 429) {
    const m = /retry after (\d+)\s*s/i.exec(text) || /"retryAfter"\s*:\s*(\d+)/.exec(text);
    const e = new AiUnavailable(`rate limited (${r.status})`);
    e.retryAfter = m ? Number(m[1]) : 45;
    throw e;
  }
  if (!r.ok) throw new AiUnavailable(`status ${r.status}`);
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new AiUnavailable('bad json'); }
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (typeof content !== 'string' || !content.trim()) throw new AiUnavailable('empty reply');
  return content.trim();
}

/** Returns the model's reply text, or throws AiUnavailable. */
function chat(messages, opts = {}) {
  const run = async () => {
    try {
      return await once(messages, opts);
    } catch (e) {
      if (e.retryAfter && e.retryAfter <= MAX_WAIT_S) {
        await new Promise(r => setTimeout(r, (e.retryAfter + 1) * 1000));
        return once(messages, opts);
      }
      throw e;
    }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

module.exports = { chat, AiUnavailable };
