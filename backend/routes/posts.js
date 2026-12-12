const express = require('express');
const { randomUUID: uuid } = require('crypto');
const db = require('../db/db');
const { requireAuth, optionalAuth, requirePhone } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { imageUpload, removeUpload } = require('../middleware/upload');
const { notify } = require('../utils/notify');
const { str, int } = require('../utils/validate');
const { toDbUtc, startOfLocalDay } = require('../utils/time');

const router = express.Router();
const upload = imageUpload({ maxMb: 5 });
const PAGE_SIZE = 20;

const POST_SELECT = 'SELECT p.*, p.rowid as seq, u.name as author_name, u.avatar_path as author_avatar FROM posts p JOIN users u ON u.id = p.user_id';
const COMMENT_SELECT = 'SELECT c.*, u.name as author_name, u.avatar_path as author_avatar FROM post_comments c JOIN users u ON u.id = c.user_id';

function decoratePosts(rows, viewerId) {
  const ids = rows.map(r => r.id);
  if (ids.length === 0) return [];
  const ph = ids.map(() => '?').join(',');
  const rcMap = Object.fromEntries(
    db.prepare(`SELECT post_id, COUNT(*) c FROM post_reactions WHERE post_id IN (${ph}) GROUP BY post_id`).all(...ids).map(r => [r.post_id, r.c])
  );
  const ccMap = Object.fromEntries(
    db.prepare(`SELECT post_id, COUNT(*) c FROM post_comments WHERE post_id IN (${ph}) GROUP BY post_id`).all(...ids).map(r => [r.post_id, r.c])
  );
  let myReactions = new Set();
  let mySaves = new Set();
  if (viewerId) {
    myReactions = new Set(db.prepare(`SELECT post_id FROM post_reactions WHERE user_id = ? AND post_id IN (${ph})`).all(viewerId, ...ids).map(r => r.post_id));
    mySaves = new Set(db.prepare(`SELECT post_id FROM post_saves WHERE user_id = ? AND post_id IN (${ph})`).all(viewerId, ...ids).map(r => r.post_id));
  }
  return rows.map(r => ({
    ...r,
    reaction_count: rcMap[r.id] || 0,
    comment_count: ccMap[r.id] || 0,
    reacted_by_me: myReactions.has(r.id),
    saved_by_me: mySaves.has(r.id),
  }));
}

/** "One post per day" uses the local calendar day, not UTC midnight. */
function postedToday(userId) {
  const since = toDbUtc(startOfLocalDay());
  return !!db.prepare('SELECT id FROM posts WHERE user_id = ? AND created_at >= ? LIMIT 1').get(userId, since);
}

// GET /api/posts?before=<seq>  (public feed, newest first, cursor-paginated by insertion order)
router.get('/', optionalAuth, (req, res) => {
  const before = int(req.query.before, 0, Number.MAX_SAFE_INTEGER, null);
  const limit = int(req.query.limit, 1, 50, PAGE_SIZE);
  const rows = before
    ? db.prepare(`${POST_SELECT} WHERE p.rowid < ? ORDER BY p.rowid DESC LIMIT ?`).all(before, limit + 1)
    : db.prepare(`${POST_SELECT} ORDER BY p.rowid DESC LIMIT ?`).all(limit + 1);
  const hasMore = rows.length > limit;
  res.json({ posts: decoratePosts(rows.slice(0, limit), req.user && req.user.id), hasMore });
});

// GET /api/posts/saved/mine
router.get('/saved/mine', requireAuth, (req, res) => {
  const rows = db.prepare(
    `SELECT p.*, u.name as author_name, u.avatar_path as author_avatar FROM post_saves s
     JOIN posts p ON p.id = s.post_id JOIN users u ON u.id = p.user_id
     WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 100`
  ).all(req.user.id);
  res.json({ posts: decoratePosts(rows, req.user.id) });
});

// GET /api/posts/status/mine  — can I post today?
router.get('/status/mine', requireAuth, (req, res) => {
  res.json({ postedToday: postedToday(req.user.id) });
});

// POST /api/posts  (one per day per user)
router.post('/', requireAuth, requirePhone, rateLimit({ name: 'posts', windowMs: 60 * 1000, max: 5 }), upload.single('image'), (req, res) => {
  if (postedToday(req.user.id)) {
    if (req.file) removeUpload(`/uploads/${req.file.filename}`);
    return res.status(429).json({ error: 'daily_limit', message: 'لە ڕۆژێکدا تەنها یەک پۆست دەتوانیت بنێریت. سبەینێ دووبارە هەوڵبدەرەوە.' });
  }
  const text = str((req.body || {}).text, 1000, '');
  if (!text && !req.file) {
    return res.status(400).json({ error: 'empty_post', message: 'تکایە دەق بنووسە یان وێنەیەک زیاد بکە.' });
  }
  const id = uuid();
  db.prepare('INSERT INTO posts (id, user_id, text, image_path) VALUES (?,?,?,?)')
    .run(id, req.user.id, text, req.file ? `/uploads/${req.file.filename}` : null);
  const row = db.prepare(`${POST_SELECT} WHERE p.id = ?`).get(id);
  res.status(201).json({ post: decoratePosts([row], req.user.id)[0] });
});

// DELETE /api/posts/:id  (owner or admin)
router.delete('/:id', requireAuth, (req, res) => {
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'not_found' });
  if (post.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'forbidden' });
  db.tx(() => {
    db.prepare('DELETE FROM post_reactions WHERE post_id = ?').run(post.id);
    db.prepare('DELETE FROM post_comments WHERE post_id = ?').run(post.id);
    db.prepare('DELETE FROM post_saves WHERE post_id = ?').run(post.id);
    db.prepare('DELETE FROM posts WHERE id = ?').run(post.id);
  });
  removeUpload(post.image_path);
  res.json({ ok: true });
});

// POST /api/posts/:id/react  (toggle heart reaction)
router.post('/:id/react', requireAuth, rateLimit({ name: 'react', windowMs: 60 * 1000, max: 60 }), (req, res) => {
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'not_found' });
  const existing = db.prepare('SELECT * FROM post_reactions WHERE post_id = ? AND user_id = ?').get(post.id, req.user.id);
  if (existing) {
    db.prepare('DELETE FROM post_reactions WHERE id = ?').run(existing.id);
  } else {
    db.prepare('INSERT OR IGNORE INTO post_reactions (id, post_id, user_id, emoji) VALUES (?,?,?,?)').run(uuid(), post.id, req.user.id, '❤️');
    if (post.user_id !== req.user.id) {
      notify(post.user_id, 'ڕیاکشنێکی نوێ لەسەر پۆستەکەت', `${req.user.name} ڕیاکشنی بۆ پۆستەکەت دانا.`, `/posts/${post.id}`);
    }
  }
  const count = db.prepare('SELECT COUNT(*) c FROM post_reactions WHERE post_id = ?').get(post.id).c;
  res.json({ reaction_count: count, reacted_by_me: !existing });
});

// GET /api/posts/:id/comments
router.get('/:id/comments', (req, res) => {
  const rows = db.prepare(`${COMMENT_SELECT} WHERE c.post_id = ? ORDER BY c.created_at ASC LIMIT 200`).all(req.params.id);
  res.json({ comments: rows });
});

// POST /api/posts/:id/comments
router.post('/:id/comments', requireAuth, rateLimit({ name: 'comments', windowMs: 60 * 1000, max: 15 }), (req, res) => {
  const text = str((req.body || {}).text, 500);
  if (!text) return res.status(400).json({ error: 'empty_comment', message: 'کۆمێنتەکە بەتاڵە.' });
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'not_found' });
  db.prepare('INSERT INTO post_comments (id, post_id, user_id, text) VALUES (?,?,?,?)').run(uuid(), post.id, req.user.id, text);
  if (post.user_id !== req.user.id) {
    notify(post.user_id, 'کۆمێنتێکی نوێ لەسەر پۆستەکەت', `${req.user.name}: ${text.slice(0, 120)}`, `/posts/${post.id}`);
  }
  const rows = db.prepare(`${COMMENT_SELECT} WHERE c.post_id = ? ORDER BY c.created_at ASC LIMIT 200`).all(post.id);
  res.status(201).json({ comments: rows });
});

// DELETE /api/posts/comments/:commentId  (owner or admin)
router.delete('/comments/:commentId', requireAuth, (req, res) => {
  const c = db.prepare('SELECT * FROM post_comments WHERE id = ?').get(req.params.commentId);
  if (!c) return res.status(404).json({ error: 'not_found' });
  if (c.user_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'forbidden' });
  db.prepare('DELETE FROM post_comments WHERE id = ?').run(c.id);
  res.json({ ok: true });
});

// POST /api/posts/:id/save  (toggle bookmark)
router.post('/:id/save', requireAuth, (req, res) => {
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: 'not_found' });
  const existing = db.prepare('SELECT id FROM post_saves WHERE post_id = ? AND user_id = ?').get(post.id, req.user.id);
  if (existing) db.prepare('DELETE FROM post_saves WHERE id = ?').run(existing.id);
  else db.prepare('INSERT OR IGNORE INTO post_saves (id, post_id, user_id) VALUES (?,?,?)').run(uuid(), post.id, req.user.id);
  res.json({ saved_by_me: !existing });
});

module.exports = router;
