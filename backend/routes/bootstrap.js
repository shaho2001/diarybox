// GET /api/bootstrap — everything the app needs to open, in one request
// (on a slow host each request costs a full round trip; this used to be six).
const express = require('express');
const db = require('../db/db');
const { optionalAuth } = require('../middleware/auth');
const catalog = require('./catalog');
const auth = require('./auth');

const router = express.Router();

router.get('/', optionalAuth, (req, res) => {
  const out = {
    providers: auth.providersData(),
    questions: catalog.questionsData(),
    items: catalog.itemsData(),
    templates: catalog.templatesData(),
    user: null,
    unread: 0,
  };
  if (req.user) {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (u) {
      out.user = auth.publicUser(u);
      out.unread = db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND read = 0').get(u.id).c;
    }
  }
  res.set('Cache-Control', 'no-store').json(out);
});

module.exports = router;
