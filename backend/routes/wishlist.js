const express = require('express');
const { randomUUID: uuid } = require('crypto');
const db = require('../db/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// GET /api/wishlist  (mine, with each template's items resolved)
router.get('/', requireAuth, (req, res) => {
  const rows = db.prepare(
    `SELECT t.*, w.created_at as saved_at FROM wishlist w JOIN templates t ON t.id = w.template_id
     WHERE w.user_id = ? ORDER BY w.created_at DESC`
  ).all(req.user.id);
  const itemsById = Object.fromEntries(db.prepare('SELECT * FROM box_items WHERE active = 1').all().map(i => [i.id, i]));
  const wishlist = rows.map(t => {
    let ids = [];
    try { ids = JSON.parse(t.items_json || '[]'); } catch (e) { /* ignore */ }
    return { ...t, items: ids.map(id => itemsById[id]).filter(Boolean) };
  });
  res.json({ wishlist, ids: wishlist.map(w => w.id) });
});

// POST /api/wishlist  { templateId }
router.post('/', requireAuth, (req, res) => {
  const templateId = String((req.body || {}).templateId || '');
  if (!templateId) return res.status(400).json({ error: 'missing_template' });
  if (!db.prepare('SELECT id FROM templates WHERE id = ?').get(templateId)) {
    return res.status(404).json({ error: 'not_found', message: 'ئەم بۆکسە نەدۆزرایەوە.' });
  }
  const exists = db.prepare('SELECT id FROM wishlist WHERE user_id = ? AND template_id = ?').get(req.user.id, templateId);
  if (exists) return res.status(200).json({ ok: true, alreadySaved: true });
  db.prepare('INSERT INTO wishlist (id, user_id, template_id) VALUES (?,?,?)').run(uuid(), req.user.id, templateId);
  res.status(201).json({ ok: true });
});

// DELETE /api/wishlist/:templateId
router.delete('/:templateId', requireAuth, (req, res) => {
  db.prepare('DELETE FROM wishlist WHERE user_id = ? AND template_id = ?').run(req.user.id, req.params.templateId);
  res.json({ ok: true });
});

module.exports = router;
