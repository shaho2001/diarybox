const express = require('express');
const db = require('../db/db');

const router = express.Router();

// GET /api/catalog/questions — active quiz questions with their options, in order
router.get('/questions', (req, res) => {
  const questions = db.prepare('SELECT * FROM quiz_questions WHERE active = 1 ORDER BY sort_order ASC').all();
  const options = db.prepare('SELECT * FROM quiz_options ORDER BY sort_order ASC').all();
  const byQ = {};
  options.forEach(o => { (byQ[o.question_id] = byQ[o.question_id] || []).push(o); });
  res.json({ questions: questions.map(q => ({ ...q, options: byQ[q.id] || [] })) });
});

// GET /api/catalog/items — active box-builder items
router.get('/items', (req, res) => {
  const items = db.prepare('SELECT * FROM box_items WHERE active = 1 ORDER BY sort_order ASC').all();
  res.json({ items });
});

// GET /api/catalog/templates — active featured/occasion boxes, with resolved item labels
router.get('/templates', (req, res) => {
  const templates = db.prepare('SELECT * FROM templates WHERE active = 1 ORDER BY sort_order ASC').all();
  const allItems = db.prepare('SELECT * FROM box_items').all();
  const itemsById = Object.fromEntries(allItems.map(i => [i.id, i]));
  const resolved = templates.map(t => {
    let ids = [];
    try { ids = JSON.parse(t.items_json || '[]'); } catch (e) { /* ignore */ }
    return { ...t, items: ids.map(id => itemsById[id]).filter(Boolean) };
  });
  res.json({ templates: resolved });
});

module.exports = router;
