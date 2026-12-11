// Minimal in-memory fixed-window rate limiter (no external dependency).
// Good enough for a single-instance deployment; swap for a shared store
// (e.g. Redis) if the backend is ever scaled to several instances.

const buckets = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k);
}, 60 * 1000).unref();

/**
 * @param {object} opts
 * @param {number} opts.windowMs  window length
 * @param {number} opts.max       allowed hits per window
 * @param {string} opts.name      bucket namespace
 * @param {(req)=>string} [opts.key] key builder (defaults to user id, then IP)
 */
function rateLimit({ windowMs, max, name, key, message }) {
  return (req, res, next) => {
    if (process.env.DISABLE_RATE_LIMIT === '1') return next();
    const id = key ? key(req) : (req.user && req.user.id) || req.ip;
    const k = `${name}:${id}`;
    const now = Date.now();
    let b = buckets.get(k);
    if (!b || b.reset <= now) {
      b = { count: 0, reset: now + windowMs };
      buckets.set(k, b);
    }
    b.count++;
    if (b.count > max) {
      const retry = Math.ceil((b.reset - now) / 1000);
      res.setHeader('Retry-After', String(retry));
      return res.status(429).json({
        error: 'rate_limited',
        message: message || 'داواکاری زۆرت ناردووە، تکایە کەمێک چاوەڕێبە و دووبارە هەوڵبدەرەوە.',
      });
    }
    next();
  };
}

module.exports = { rateLimit };
