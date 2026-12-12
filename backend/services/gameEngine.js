const crypto = require('crypto');
const { randomUUID: uuid } = require('crypto');
const db = require('../db/db');
const { notify } = require('../utils/notify');
const { pickSponsorStore } = require('./marketplace');
const { toDbUtc, fromDbUtc, localDayKey, localTimeOnDay } = require('../utils/time');

// All timestamps in game_sessions are UTC ("YYYY-MM-DD HH:MM:SS"). The admin's
// daily_time is interpreted in the server's local zone (TZ env, default Asia/Baghdad),
// and each daily session carries the local calendar day in `day_key`.

const LATE_START_GRACE_MS = 2 * 60 * 1000;

function genCode(percent) {
  return `GIFT${percent}-` + crypto.randomBytes(4).toString('hex').toUpperCase();
}

function getSettings() {
  return db.prepare('SELECT * FROM game_settings WHERE id = 1').get();
}

function parseIds(session) {
  try { return JSON.parse(session.question_ids_json || '[]'); } catch (e) { return []; }
}

/**
 * Makes sure the next daily session exists: today's if its time hasn't passed yet,
 * otherwise tomorrow's. A day that already has a session — including one the admin
 * canceled — is never re-created.
 */
function ensureUpcomingSession(now = new Date()) {
  const settings = getSettings();
  if (!settings || !settings.enabled) return;
  for (const offset of [0, 1]) {
    const at = localTimeOnDay(settings.daily_time, offset, now);
    const dayKey = localDayKey(at);
    if (db.prepare('SELECT id FROM game_sessions WHERE day_key = ?').get(dayKey)) {
      if (offset === 0 && at.getTime() < now.getTime() - LATE_START_GRACE_MS) continue;
      return;
    }
    if (at.getTime() < now.getTime() - LATE_START_GRACE_MS) continue; // today's slot already passed
    db.prepare(
      `INSERT INTO game_sessions (id, status, scheduled_at, day_key, question_duration_seconds, discount_percent)
       VALUES (?, 'scheduled', ?, ?, ?, ?)`
    ).run(uuid(), toDbUtc(at), dayKey, settings.question_duration_seconds, settings.discount_percent);
    return;
  }
}

/** Called after the admin changes game settings: re-times or cancels pending sessions. */
function applySettingsToScheduled() {
  const settings = getSettings();
  const pending = db.prepare("SELECT * FROM game_sessions WHERE status = 'scheduled'").all();
  const now = Date.now();
  db.tx(() => {
    for (const s of pending) {
      if (!settings.enabled) {
        db.prepare("UPDATE game_sessions SET status = 'canceled' WHERE id = ?").run(s.id);
        continue;
      }
      if (!s.day_key) continue; // a manual "start now" session — leave it alone
      const [y, m, d] = s.day_key.split('-').map(Number);
      const at = localTimeOnDay(settings.daily_time, 0, new Date(y, m - 1, d, 12));
      if (at.getTime() < now - LATE_START_GRACE_MS) {
        // New time is already in the past for that day: drop it, tomorrow's will be scheduled.
        db.prepare("UPDATE game_sessions SET status = 'canceled' WHERE id = ?").run(s.id);
      } else {
        db.prepare('UPDATE game_sessions SET scheduled_at = ?, question_duration_seconds = ?, discount_percent = ? WHERE id = ?')
          .run(toDbUtc(at), settings.question_duration_seconds, settings.discount_percent, s.id);
      }
    }
  });
  ensureUpcomingSession();
}

function startSession(session) {
  let questionIds = parseIds(session);
  if (questionIds.length === 0) {
    questionIds = db.prepare('SELECT id FROM game_questions WHERE active = 1 ORDER BY sort_order ASC').all().map(q => q.id);
  }
  if (questionIds.length === 0) {
    // nothing to play with — cancel rather than hang forever "live" with no questions
    db.prepare("UPDATE game_sessions SET status = 'canceled' WHERE id = ?").run(session.id);
    return false;
  }
  const nowDb = toDbUtc(new Date());
  db.prepare(
    `UPDATE game_sessions SET status = 'live', started_at = ?, question_ids_json = ?,
     current_question_idx = 0, question_started_at = ? WHERE id = ?`
  ).run(nowDb, JSON.stringify(questionIds), nowDb, session.id);

  const participants = db.prepare('SELECT user_id FROM game_participants WHERE session_id = ?').all(session.id);
  participants.forEach(p => notify(p.user_id, '🎮 یاریی ڕۆژانە دەستیپێکرد!', 'یاریی پرسیار-وەڵام ئێستا دەستیپێکرد. خێرا وەڵام بدەرەوە!', '/game'));
  return true;
}

function eliminateNonSurvivors(sessionId, questionIdx) {
  db.prepare(
    `UPDATE game_participants SET eliminated = 1, eliminated_at_question = ?
     WHERE session_id = ? AND eliminated = 0 AND user_id NOT IN (
       SELECT user_id FROM game_answers WHERE session_id = ? AND question_idx = ? AND correct = 1
     )`
  ).run(questionIdx, sessionId, sessionId, questionIdx);
}

/**
 * Winner = the survivor with the lowest total answer time (fastest correct answers).
 * Ties are broken randomly.
 */
function pickWinner(sessionId) {
  const rows = db.prepare(
    `SELECT p.user_id, COALESCE(SUM(a.answer_ms), 0) total_ms
     FROM game_participants p
     LEFT JOIN game_answers a ON a.session_id = p.session_id AND a.user_id = p.user_id AND a.correct = 1
     WHERE p.session_id = ? AND p.eliminated = 0
     GROUP BY p.user_id ORDER BY total_ms ASC`
  ).all(sessionId);
  if (rows.length === 0) return null;
  const best = rows.filter(r => r.total_ms === rows[0].total_ms);
  return best[crypto.randomInt(best.length)].user_id;
}

function finishSession(session) {
  const winnerId = pickWinner(session.id);
  let code = null;
  let sponsor = null;
  db.tx(() => {
    db.prepare("UPDATE game_sessions SET status = 'finished', finished_at = ?, winner_user_id = ? WHERE id = ?")
      .run(toDbUtc(new Date()), winnerId, session.id);
    if (winnerId) {
      code = genCode(session.discount_percent);
      sponsor = pickSponsorStore(); // random approved store; null = Diari Box covers the discount
      db.prepare('INSERT INTO game_discount_codes (id, session_id, user_id, code, percent, store_id) VALUES (?,?,?,?,?,?)')
        .run(uuid(), session.id, winnerId, code, session.discount_percent, sponsor ? sponsor.id : null);
    }
  });

  const allParticipants = db.prepare('SELECT user_id FROM game_participants WHERE session_id = ?').all(session.id);
  if (winnerId) {
    const winner = db.prepare('SELECT name FROM users WHERE id = ?').get(winnerId);
    notify(winnerId, '🏆 براوەی یاریی ئەمڕۆیت!', sponsor
      ? `پیرۆزە! داشکاندنی ${session.discount_percent}% لەسەر کاڵاکانی فرۆشگای "${sponsor.name}" (سپۆنسەر). کۆد: ${code}`
      : `پیرۆزە! کۆدی داشکاندنی ${session.discount_percent}%: ${code}`, sponsor ? `/stores/${sponsor.id}` : '/game');
    if (sponsor) {
      notify(sponsor.owner_id, '🎮 فرۆشگاکەت سپۆنسەری یاری بوو',
        `براوەی یاریی ئەمڕۆ داشکاندنی ${session.discount_percent}%ی لەسەر کاڵاکانی "${sponsor.name}" وەرگرت. چاوەڕێی داواکاری بکە!`, '/store');
    }
    allParticipants.filter(p => p.user_id !== winnerId).forEach(p => {
      notify(p.user_id, '🎮 یاریەکە تەواو بوو', `${winner ? winner.name : 'یەکێک'} براوەی یاریی ئەمڕۆ بوو. سوپاس بۆ بەشداریت، بەختت لە یاریی داهاتوودا تاقی بکەوە!`, '/game');
    });
  } else {
    allParticipants.forEach(p => notify(p.user_id, '🎮 یاریەکە تەواو بوو', 'ئەم جارە کەس نەگەیشتە کۆتایی. سبەینێ دووبارە هەوڵبدە!', '/game'));
  }
}

function advanceLiveSession(session, now) {
  let s = session;
  for (let guard = 0; s && s.status === 'live' && guard < 200; guard++) {
    const started = fromDbUtc(s.question_started_at).getTime();
    if ((now - started) / 1000 < s.question_duration_seconds) break;

    eliminateNonSurvivors(s.id, s.current_question_idx);
    const questionIds = parseIds(s);
    const aliveCount = db.prepare('SELECT COUNT(*) c FROM game_participants WHERE session_id = ? AND eliminated = 0').get(s.id).c;
    const nextIdx = s.current_question_idx + 1;

    if (nextIdx >= questionIds.length || aliveCount === 0) {
      finishSession(s);
    } else {
      // The next question always gets its full time window, even after a server pause.
      db.prepare('UPDATE game_sessions SET current_question_idx = ?, question_started_at = ? WHERE id = ?')
        .run(nextIdx, toDbUtc(new Date(now)), s.id);
    }
    s = db.prepare('SELECT * FROM game_sessions WHERE id = ?').get(s.id);
  }
}

function tick() {
  try {
    ensureUpcomingSession();
    const now = Date.now();
    const nowDb = toDbUtc(new Date(now));

    // 1) start any scheduled sessions whose time has come (only one live game at a time)
    const live = db.prepare("SELECT id FROM game_sessions WHERE status = 'live' LIMIT 1").get();
    if (!live) {
      const due = db.prepare("SELECT * FROM game_sessions WHERE status = 'scheduled' AND scheduled_at <= ? ORDER BY scheduled_at ASC LIMIT 1").get(nowDb);
      if (due) startSession(due);
    }

    // 2) advance live sessions whose current question has timed out
    db.prepare("SELECT * FROM game_sessions WHERE status = 'live'").all().forEach(s => advanceLiveSession(s, now));
  } catch (e) {
    console.error('game engine tick error:', e.message);
  }
}

let timer = null;
function startEngine() {
  if (timer) return;
  tick();
  timer = setInterval(tick, 1000);
  timer.unref();
}
function stopEngine() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { startEngine, stopEngine, tick, startSession, finishSession, ensureUpcomingSession, applySettingsToScheduled };
