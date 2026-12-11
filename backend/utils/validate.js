// Small, dependency-free input helpers shared by all routes.

/** Trimmed string capped at `max` chars, or `fallback` when empty / not a string. */
function str(v, max = 500, fallback = null) {
  if (v === undefined || v === null) return fallback;
  const s = String(v).trim();
  if (!s) return fallback;
  return s.slice(0, max);
}

/** Integer clamped to [min, max]; returns `fallback` when not a finite number. */
function int(v, min, max, fallback = null) {
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function bool(v) {
  return v === true || v === 'true' || v === 1 || v === '1';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function isEmail(v) {
  return typeof v === 'string' && v.length <= 254 && EMAIL_RE.test(v.trim());
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
function hexColor(v, fallback) {
  return typeof v === 'string' && HEX_RE.test(v.trim()) ? v.trim() : fallback;
}

/** Parses a JSON array from a string (multipart forms) or passes arrays through. */
function jsonArray(v) {
  if (Array.isArray(v)) return v;
  if (typeof v !== 'string' || !v.trim()) return [];
  try {
    const parsed = JSON.parse(v);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function safeJson(text, fallback) {
  try { return JSON.parse(text); } catch (e) { return fallback; }
}

module.exports = { str, int, bool, isEmail, hexColor, jsonArray, safeJson };
