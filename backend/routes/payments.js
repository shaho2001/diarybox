const express = require('express');
const { randomUUID: uuid } = require('crypto');
const db = require('../db/db');
const { ADMIN_EMAIL } = require('../config');
const { requireAuth } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { notify, notifyAllAdmins } = require('../utils/notify');
const { sendMail } = require('../utils/mailer');
const payments = require('../services/payments');
const wrap = require('../utils/asyncHandler');

const router = express.Router();

// Payment happens after the admin approves an order (the price is final by then).
// Customers pay when they send the order (pending) or later, once approved.
const PAYABLE_STATUSES = ['pending', 'approved'];

/** Public base URL used for provider callbacks/redirects. Set PUBLIC_URL in production. */
function baseUrl(req) {
  return (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}
function frontendUrl(req) {
  return (process.env.FRONTEND_URL || baseUrl(req)).replace(/\/$/, '');
}
function publicPayment(p) {
  if (!p) return null;
  let details = {};
  try { details = p.details_json ? JSON.parse(p.details_json) : {}; } catch (e) { /* ignore */ }
  return { id: p.id, order_id: p.order_id, provider: p.provider, status: p.status, amount: p.amount, created_at: p.created_at, paid_at: p.paid_at, details };
}

/** Marks a payment (and its order) as paid exactly once, then notifies everyone. */
function markPaid(paymentId) {
  const changed = db.tx(() => {
    const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    if (!p || p.status === 'paid') return null;
    db.prepare("UPDATE payments SET status = 'paid', paid_at = datetime('now') WHERE id = ?").run(p.id);
    // A payment that lands after the order was rejected/canceled must be given back.
    const o = db.prepare('SELECT status FROM orders WHERE id = ?').get(p.order_id);
    const ps = o && ['rejected', 'canceled'].includes(o.status) ? 'refund_due' : 'paid';
    db.prepare("UPDATE orders SET payment_status = ?, payment_method = ?, paid_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
      .run(ps, p.provider, p.order_id);
    // Any other open attempts for this order are now obsolete.
    db.prepare("UPDATE payments SET status = 'canceled' WHERE order_id = ? AND id != ? AND status = 'pending'").run(p.order_id, p.id);
    return p;
  });
  if (!changed) return;
  const order = db.prepare('SELECT o.*, u.name owner_name, u.email owner_email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?').get(changed.order_id);
  const amount = `${changed.amount.toLocaleString('en-US')} د.ع`;
  notify(order.user_id, 'پارەدان سەرکەوتوو بوو ✅', `پارەی داواکاری "${order.title}" (${amount}) وەرگیرا. سوپاس!`, `/orders/${order.id}`);
  // Paid while waiting for approval: approve automatically when nothing needs a human.
  let auto = { approved: false, reason: null };
  if (order.status === 'pending' && order.payment_status === 'paid') {
    auto = require('./orders').autoApproveIfEligible(order.id);
  }
  if (auto.approved) {
    notifyAllAdmins('✅ داواکاری پەسەندکرا (ئۆتۆماتیکی)', `${order.owner_name} پارەی "${order.title}"ی دا (${amount}) و هەموو کاڵاکان بەردەستن — بە ئۆتۆماتیکی پەسەندکرا.`, `/orders/${order.id}`);
  } else if (auto.reason) {
    notifyAllAdmins('⚠️ پارە دراوە — چاوەڕێی پەسەندکردنی تۆیە', `${order.owner_name} پارەی "${order.title}"ی دا (${amount}). ${auto.reason}`, `/orders/${order.id}`);
  } else {
    notifyAllAdmins('پارەدانێکی نوێ 💰', `${order.owner_name} پارەی "${order.title}"ی دا (${amount}).`, `/orders/${order.id}`);
  }
  sendMail(order.owner_email, 'پارەدانەکەت وەرگیرا — دیاری بۆکس', `سڵاو ${order.owner_name}،\nپارەی داواکاری "${order.title}" بە بڕی ${amount} وەرگیرا.\nدیاریەکەت ئامادە دەکرێت و بەم زووانە دەگات.`).catch(() => {});
  if (ADMIN_EMAIL) sendMail(ADMIN_EMAIL, 'پارەدانێکی نوێ — دیاری بۆکس', `${order.owner_name} پارەی "${order.title}"ی دا (${amount}) بە ڕێگەی ${changed.provider}.`).catch(() => {});
}

/** Asks the provider for the latest status and stores it. */
async function refreshPayment(p) {
  if (p.status !== 'pending' || !['fib', 'stripe'].includes(p.provider)) return p;
  const status = await payments.checkStatus(p);
  if (status === 'paid') markPaid(p.id);
  else if (status === 'failed') {
    db.prepare("UPDATE payments SET status = 'failed' WHERE id = ? AND status = 'pending'").run(p.id);
    db.prepare("UPDATE orders SET payment_status = 'unpaid' WHERE id = ? AND payment_status = 'pending'").run(p.order_id);
  }
  return db.prepare('SELECT * FROM payments WHERE id = ?').get(p.id);
}

// GET /api/payments/methods — which payment methods this shop accepts right now
router.get('/methods', (req, res) => {
  res.json({ methods: payments.enabledMethods() });
});

// POST /api/payments/orders/:orderId  { method }  — start paying for my approved order
router.post('/orders/:orderId', requireAuth, rateLimit({ name: 'pay', windowMs: 10 * 60 * 1000, max: 20 }), wrap(async (req, res) => {
  const method = String((req.body || {}).method || '');
  if (!payments.isEnabled(method)) {
    return res.status(400).json({ error: 'invalid_method', message: 'ئەم ڕێگەی پارەدانە بەردەست نییە.' });
  }
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.orderId);
  if (!order || order.user_id !== req.user.id) return res.status(404).json({ error: 'not_found' });
  if (!PAYABLE_STATUSES.includes(order.status)) {
    return res.status(400).json({ error: 'not_payable', message: 'ئەم داواکاریە ڕەتکراوەتەوە یان هەڵوەشێنراوەتەوە.' });
  }
  if (order.payment_status === 'paid') {
    return res.status(400).json({ error: 'already_paid', message: 'پارەی ئەم داواکاریە پێشتر دراوە.' });
  }
  if (order.price <= 0) {
    return res.status(400).json({ error: 'zero_price', message: 'نرخی ئەم داواکاریە سفرە.' });
  }

  // Close any earlier unfinished attempt before starting a new one.
  const open = db.prepare("SELECT * FROM payments WHERE order_id = ? AND status = 'pending'").all(order.id);
  for (const p of open) {
    await payments.cancelPayment(p);
    db.prepare("UPDATE payments SET status = 'canceled' WHERE id = ?").run(p.id);
  }

  const paymentId = uuid();
  if (method === 'cod') {
    db.prepare("INSERT INTO payments (id, order_id, user_id, provider, status, amount) VALUES (?,?,?,?, 'pending', ?)")
      .run(paymentId, order.id, req.user.id, 'cod', order.price);
    db.prepare("UPDATE orders SET payment_status = 'cod', payment_method = 'cod', updated_at = datetime('now') WHERE id = ?").run(order.id);
    notifyAllAdmins('پارەدان لە کاتی گەیاندن', `${req.user.name} پارەدان لە کاتی گەیاندنی بۆ "${order.title}" هەڵبژارد.`, `/orders/${order.id}`);
    return res.status(201).json({ payment: publicPayment(db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId)) });
  }

  let created;
  try {
    created = await payments.createPayment(method, {
      amountIqd: order.price,
      description: `Diari Box #${order.id.slice(0, 8)}`,
      callbackUrl: `${baseUrl(req)}/api/payments/fib/callback`,
      orderId: order.id,
      paymentId,
      returnBase: baseUrl(req),
    });
  } catch (e) {
    console.error('[payments] create failed:', e.message);
    return res.status(502).json({ error: 'provider_error', message: 'پەیوەندی بە دەزگای پارەدانەوە سەرکەوتوو نەبوو، تکایە دووبارە هەوڵبدەرەوە.' });
  }
  db.prepare("INSERT INTO payments (id, order_id, user_id, provider, status, amount, external_id, details_json) VALUES (?,?,?,?, 'pending', ?, ?, ?)")
    .run(paymentId, order.id, req.user.id, method, order.price, created.externalId, JSON.stringify(created.details));
  db.prepare("UPDATE orders SET payment_status = 'pending', payment_method = ?, updated_at = datetime('now') WHERE id = ?").run(method, order.id);

  res.status(201).json({ payment: publicPayment(db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId)) });
}));

// GET /api/payments/:id — current status (re-checked with the provider while pending)
router.get('/:id', requireAuth, wrap(async (req, res) => {
  let p = db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id);
  if (!p || (p.user_id !== req.user.id && req.user.role !== 'admin')) return res.status(404).json({ error: 'not_found' });
  try { p = await refreshPayment(p); } catch (e) { console.error('[payments] status check failed:', e.message); }
  res.json({ payment: publicPayment(p) });
}));

// POST /api/payments/:id/confirm-test — completes a fake payment (PAYMENT_TEST_MODE only)
router.post('/:id/confirm-test', requireAuth, (req, res) => {
  if (!payments.isEnabled('test')) return res.status(404).json({ error: 'not_found' });
  const p = db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id);
  if (!p || p.user_id !== req.user.id || p.provider !== 'test') return res.status(404).json({ error: 'not_found' });
  if (p.status !== 'pending') return res.status(400).json({ error: 'not_pending', message: 'ئەم پارەدانە کراوە یان هەڵوەشاوەتەوە.' });
  markPaid(p.id);
  res.json({ payment: publicPayment(db.prepare('SELECT * FROM payments WHERE id = ?').get(p.id)) });
});

// POST /api/payments/fib/callback — FIB notifies us of a status change. We never trust the
// body alone: the status is re-read from FIB's API before anything is marked paid.
router.post('/fib/callback', wrap(async (req, res) => {
  const externalId = String((req.body || {}).id || (req.body || {}).paymentId || '');
  const p = externalId ? db.prepare("SELECT * FROM payments WHERE provider = 'fib' AND external_id = ? ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 1").get(externalId) : null;
  if (p) {
    try { await refreshPayment(p); } catch (e) { console.error('[payments] FIB callback verify failed:', e.message); }
  }
  res.status(202).json({ ok: true });
}));

// GET /api/payments/stripe/return?pid= — Stripe redirects the customer here after checkout
router.get('/stripe/return', wrap(async (req, res) => {
  const p = db.prepare("SELECT * FROM payments WHERE id = ? AND provider = 'stripe'").get(String(req.query.pid || ''));
  let result = 'pending';
  if (p) {
    try { result = (await refreshPayment(p)).status; } catch (e) { console.error('[payments] Stripe return verify failed:', e.message); }
  }
  res.redirect(`${frontendUrl(req)}/?payment=${result === 'paid' ? 'success' : 'pending'}`);
}));

module.exports = { router, markPaid };
