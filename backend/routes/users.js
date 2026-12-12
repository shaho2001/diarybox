const express = require('express');
const db = require('../db/db');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// GET /api/users  (admin only — list of all registered users)
router.get('/', requireAuth, requireAdmin, (req, res) => {
  const users = db
    .prepare('SELECT id, name, email, phone, (phone_verified_at IS NOT NULL) AS phone_verified, (phone_review_at IS NOT NULL AND phone_verified_at IS NULL) AS phone_pending, address, role, blocked, avatar_path, created_at FROM users ORDER BY created_at DESC, rowid DESC')
    .all();
  res.json({ users });
});

module.exports = router;
