const express = require('express');
const { randomUUID: uuid } = require('crypto');
const db = require('../db/db');
const { canUseOffers, OFFERS_NEED_VERIFIED_MSG } = require('../services/phoneVerify');
const { storeSummary } = require('../services/marketplace');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { fromDbUtc, toDbUtc } = require('../utils/time');

const router = express.Router();
const RECENT_FINISH_MS = 30 * 60 * 1000;

function parseIds(session) {
  try { return JSON.parse(session.question_ids_json || '[]'); } catch (e) { return []; }
}
function questionRow(session) {
  const qid = parseIds(session)[session.current_question_idx];
  return qid ? db.prepare('SELECT * FROM game_questions WHERE id = ?').get(qid) : null;
}

/** A session you can still join or play in: live first, then the next scheduled one. */
function pickActiveSession() {
  return db.prepare("SELECT * FROM game_sessions WHERE status = 'live' ORDER BY started_at DESC LIMIT 1").get()
    || db.prepare("SELECT * FROM game_sessions WHERE status = 'scheduled' ORDER BY scheduled_at ASC LIMIT 1").get()
    || null;
}

/** What to show: live → just finished (30 min, so the winner sees the result) → next scheduled → last finished. */
function pickDisplaySession() {
  const live = db.prepare("SELECT * FROM game_sessions WHERE status = 'live' ORDER BY started_at DESC LIMIT 1").get();
  if (live) return live;
  const lastFinished = db.prepare("SELECT * FROM game_sessions WHERE status = 'finished' ORDER BY finished_at DESC LIMIT 1").get();
  if (lastFinished && Date.now() - fromDbUtc(lastFinished.finished_at).getTime() < RECENT_FINISH_MS) return lastFinished;
  return db.prepare("SELECT * FROM game_sessions WHERE status = 'scheduled' ORDER BY scheduled_at ASC LIMIT 1").get()
    || lastFinished
    || null;
}

// GET /api/game/current  (works whether logged in or not; personalized fields need auth)
router.get('/current', optionalAuth, (req, res) => {
  const session = pickDisplaySession();
  if (!session) return res.json({ session: null, server_time: new Date().toISOString() });
  const viewerId = req.user ? req.user.id : null;

  const counts = db.prepare(
    'SELECT COUNT(*) total, COALESCE(SUM(CASE WHEN eliminated = 0 THEN 1 ELSE 0 END), 0) alive FROM game_participants WHERE session_id = ?'
  ).get(session.id);

  const out = {
    id: session.id,
    status: session.status,
    scheduled_at: fromDbUtc(session.scheduled_at).toISOString(),
    question_duration_seconds: session.question_duration_seconds,
    discount_percent: session.discount_percent,
    participant_count: counts.total,
    alive_count: counts.alive,
    total_questions: parseIds(session).length,
  };

  let me = null;
  if (viewerId) {
    me = db.prepare('SELECT * FROM game_participants WHERE session_id = ? AND user_id = ?').get(session.id, viewerId);
    out.joined = !!me;
    out.eliminated = me ? !!me.eliminated : false;
  }

  if (session.status === 'live') {
    out.current_question_idx = session.current_question_idx;
    const q = questionRow(session);
    out.question = q ? { id: q.id, text: q.text, options: JSON.parse(q.options_json || '[]') } : null;
    const elapsed = (Date.now() - fromDbUtc(session.question_started_at).getTime()) / 1000;
    out.seconds_left = Math.max(0, Math.ceil(session.question_duration_seconds - elapsed));
    if (me) {
      const ans = db.prepare('SELECT correct FROM game_answers WHERE session_id = ? AND user_id = ? AND question_idx = ?')
        .get(session.id, viewerId, session.current_question_idx);
      out.already_answered = !!ans;
    }
  }

  if (session.status === 'finished') {
    out.finished_at = session.finished_at ? fromDbUtc(session.finished_at).toISOString() : null;
    out.winner = session.winner_user_id
      ? db.prepare('SELECT id, name, avatar_path FROM users WHERE id = ?').get(session.winner_user_id) || null
      : null;
    if (viewerId && session.winner_user_id === viewerId) {
      const code = db.prepare('SELECT * FROM game_discount_codes WHERE session_id = ? AND user_id = ?').get(session.id, viewerId);
      out.my_discount_code = code ? { code: code.code, percent: code.percent, used: !!code.used, store: activeSponsor(code.store_id) } : null;
    }
    // Let a viewer know when the next game is.
    const next = db.prepare("SELECT scheduled_at FROM game_sessions WHERE status = 'scheduled' ORDER BY scheduled_at ASC LIMIT 1").get();
    out.next_scheduled_at = next ? fromDbUtc(next.scheduled_at).toISOString() : null;
  }

  res.json({ session: out, server_time: new Date().toISOString() });
});

/** The daily game is an offer: only accounts with a verified phone may play (one person, one account). */
function requireVerifiedPhone(req, res, next) {
  const u = db.prepare('SELECT email, email_verified_at, phone, phone_verified_at FROM users WHERE id = ?').get(req.user.id);
  if (!canUseOffers(u)) return res.status(403).json({ error: 'phone_unverified', message: OFFERS_NEED_VERIFIED_MSG });
  next();
}

// POST /api/game/join
router.post('/join', requireAuth, requireVerifiedPhone, (req, res) => {
  const session = pickActiveSession();
  if (!session) return res.status(404).json({ error: 'no_session', message: 'هیچ یاریەکی چالاک یان خشتەکراو نییە.' });
  const canJoin = session.status === 'scheduled' || (session.status === 'live' && session.current_question_idx === 0);
  if (!canJoin) return res.status(400).json({ error: 'too_late', message: 'یاریەکە دەستیپێکردووە، ناتوانیت بەشداری بکەیت.' });
  const existing = db.prepare('SELECT id FROM game_participants WHERE session_id = ? AND user_id = ?').get(session.id, req.user.id);
  if (existing) return res.json({ ok: true, alreadyJoined: true });
  db.prepare('INSERT INTO game_participants (id, session_id, user_id) VALUES (?,?,?)').run(uuid(), session.id, req.user.id);
  res.status(201).json({ ok: true });
});

// POST /api/game/answer  { optionIdx }
router.post('/answer', requireAuth, requireVerifiedPhone, (req, res) => {
  const session = db.prepare("SELECT * FROM game_sessions WHERE status = 'live' ORDER BY started_at DESC LIMIT 1").get();
  if (!session) return res.status(400).json({ error: 'not_live', message: 'یاریەکە ئێستا کارا نییە.' });
  const participant = db.prepare('SELECT * FROM game_participants WHERE session_id = ? AND user_id = ?').get(session.id, req.user.id);
  if (!participant) return res.status(403).json({ error: 'not_joined', message: 'تۆ لەم یاریە بەشدار نیت.' });
  if (participant.eliminated) return res.status(403).json({ error: 'eliminated', message: 'تۆ لە یاریەکە دەرکراویت.' });

  const question = questionRow(session);
  if (!question) return res.status(400).json({ error: 'no_question' });
  const options = JSON.parse(question.options_json || '[]');
  const optionIdx = Number((req.body || {}).optionIdx);
  if (!Number.isInteger(optionIdx) || optionIdx < 0 || optionIdx >= options.length) {
    return res.status(400).json({ error: 'invalid_option', message: 'هەڵبژاردنەکە نادروستە.' });
  }

  const elapsedMs = Date.now() - fromDbUtc(session.question_started_at).getTime();
  if (elapsedMs > session.question_duration_seconds * 1000) {
    return res.status(400).json({ error: 'too_late', message: 'کاتەکە تەواو بوو.' });
  }

  const correct = optionIdx === question.correct_index ? 1 : 0;
  try {
    db.prepare(
      'INSERT INTO game_answers (id, session_id, user_id, question_idx, option_idx, correct, answer_ms, answered_at) VALUES (?,?,?,?,?,?,?,?)'
    ).run(uuid(), session.id, req.user.id, session.current_question_idx, optionIdx, correct, Math.max(0, elapsedMs), toDbUtc(new Date()));
  } catch (e) {
    // UNIQUE(session_id, user_id, question_idx) — a double click or a second tab.
    return res.status(409).json({ error: 'already_answered', message: 'پێشتر وەڵامت داوەتەوە.' });
  }
  res.json({ correct: !!correct });
});

// GET /api/game/history — last finished sessions, for a "wall of winners"
router.get('/history', (req, res) => {
  const rows = db.prepare(
    `SELECT s.id, s.finished_at, s.discount_percent, u.name as winner_name, u.avatar_path as winner_avatar
     FROM game_sessions s LEFT JOIN users u ON u.id = s.winner_user_id
     WHERE s.status = 'finished' ORDER BY s.finished_at DESC LIMIT 10`
  ).all();
  res.json({ history: rows.map(r => ({ ...r, finished_at: r.finished_at ? fromDbUtc(r.finished_at).toISOString() : null })) });
});

// GET /api/game/my-codes  (my discount codes, newest first)
router.get('/my-codes', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT code, percent, used, created_at, store_id FROM game_discount_codes WHERE user_id = ? ORDER BY created_at DESC, rowid DESC').all(req.user.id);
  res.json({ codes: rows.map(({ store_id, ...c }) => ({ ...c, store: activeSponsor(store_id) })) });
});

/** Sponsor store of a code, only while it is approved (otherwise Diari Box covers the whole order). */
function activeSponsor(storeId) {
  const s = storeSummary(storeId);
  return s && s.status === 'approved' ? { id: s.id, name: s.name, logo_path: s.logo_path } : null;
}

module.exports = router;
