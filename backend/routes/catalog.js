const express = require('express');
const db = require('../db/db');

const router = express.Router();

// GET /api/catalog/questions — active quiz questions with their options, in order
function questionsData() {
  const questions = db.prepare('SELECT * FROM quiz_questions WHERE active = 1 ORDER BY sort_order ASC').all();
  const options = db.prepare('SELECT * FROM quiz_options ORDER BY sort_order ASC').all();
  const byQ = {};
  options.forEach(o => { (byQ[o.question_id] = byQ[o.question_id] || []).push(o); });
  return questions.map(q => ({ ...q, options: byQ[q.id] || [] }));
}
router.get('/questions', (req, res) => res.json({ questions: questionsData() }));

// GET /api/catalog/items — active box-builder items
const itemsData = () => db.prepare('SELECT * FROM box_items WHERE active = 1 ORDER BY sort_order ASC').all();
router.get('/items', (req, res) => res.json({ items: itemsData() }));

// GET /api/catalog/templates — active featured/occasion boxes, with resolved item labels
function templatesData() {
  const templates = db.prepare('SELECT * FROM templates WHERE active = 1 ORDER BY sort_order ASC').all();
  const allItems = db.prepare('SELECT * FROM box_items').all();
  const itemsById = Object.fromEntries(allItems.map(i => [i.id, i]));
  const resolved = templates.map(t => {
    let ids = [];
    try { ids = JSON.parse(t.items_json || '[]'); } catch (e) { /* ignore */ }
    return { ...t, items: ids.map(id => itemsById[id]).filter(Boolean) };
  });
  return resolved;
}
router.get('/templates', (req, res) => res.json({ templates: templatesData() }));

module.exports = router;
module.exports.questionsData = questionsData;
module.exports.itemsData = itemsData;
module.exports.templatesData = templatesData;
