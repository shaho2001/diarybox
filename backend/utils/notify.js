const { randomUUID: uuid } = require('crypto');
const db = require('../db/db');

function notify(userId, title, body, link) {
  db.prepare('INSERT INTO notifications (id, user_id, title, body, link) VALUES (?,?,?,?,?)')
    .run(uuid(), userId, title, body || null, link || null);
}

function notifyAllAdmins(title, body, link) {
  const admins = db.prepare("SELECT id FROM users WHERE role = 'admin'").all();
  admins.forEach(a => notify(a.id, title, body, link));
}

module.exports = { notify, notifyAllAdmins };
