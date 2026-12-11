// Date helpers. The database stores timestamps as UTC "YYYY-MM-DD HH:MM:SS"
// (SQLite's datetime('now') format); scheduling uses the server's local time,
// which is controlled by the TZ environment variable (default Asia/Baghdad).

function pad2(n) { return String(n).padStart(2, '0'); }

/** Date -> UTC "YYYY-MM-DD HH:MM:SS" (same format as SQLite datetime('now')). */
function toDbUtc(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/** UTC "YYYY-MM-DD HH:MM:SS" -> Date. */
function fromDbUtc(s) {
  if (!s) return null;
  return new Date(String(s).replace(' ', 'T') + (String(s).endsWith('Z') ? '' : 'Z'));
}

/** Local calendar key "YYYY-MM-DD" for a Date (server local time zone). */
function localDayKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Local midnight of the given date, as a Date. */
function startOfLocalDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Date at local HH:MM on the day `dayOffset` days from `base`. */
function localTimeOnDay(hhmm, dayOffset = 0, base = new Date()) {
  const [hh, mm] = String(hhmm || '20:00').split(':').map(Number);
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hh || 0, mm || 0, 0, 0);
  return d;
}

module.exports = { pad2, toDbUtc, fromDbUtc, localDayKey, startOfLocalDay, localTimeOnDay };
