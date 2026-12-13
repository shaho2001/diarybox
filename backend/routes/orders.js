const express = require('express');
const fs = require('fs');
const path = require('path');
const { randomUUID: uuid } = require('crypto');
const db = require('../db/db');
const { UPLOADS_DIR, ADMIN_EMAIL } = require('../config');
const { requireAuth, requireAdmin, requirePhone } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { imageUpload } = require('../middleware/upload');
const { sendMail } = require('../utils/mailer');
const { notify, notifyAllAdmins } = require('../utils/notify');
const { str, int, bool, jsonArray } = require('../utils/validate');
const { QUIZ_SIZES, quizPrice, applyDiscount } = require('../services/pricing');
const { visibleProductsByIds, storeSummary } = require('../services/marketplace');
const { normalizePhone, canUseOffers, OFFERS_NEED_VERIFIED_MSG } = require('../services/phoneVerify');

const router = express.Router();
const upload = imageUpload({ maxMb: 5 });

/**
 * Called inside the tx when an order is rejected or canceled: open payment attempts are closed,
 * and money already received is flagged so the admin gives it back. Returns true if a refund is due.
 */
function closeOrderPayments(order) {
  const open = db.prepare("SELECT * FROM payments WHERE order_id = ? AND status = 'pending'").all(order.id);
  db.prepare("UPDATE payments SET status = 'canceled' WHERE order_id = ? AND status = 'pending'").run(order.id);
  // best effort: also close them at the provider (outside the tx, never blocks)
  setImmediate(() => {
    const payments = require('../services/payments');
    open.filter(p => ['fib', 'stripe'].includes(p.provider))
      .forEach(p => Promise.resolve().then(() => payments.cancelPayment(p)).catch(() => {}));
  });
  if (order.payment_status === 'paid') {
    db.prepare("UPDATE orders SET payment_status = 'refund_due', updated_at = datetime('now') WHERE id = ?").run(order.id);
    return true;
  }
  if (['pending', 'cod'].includes(order.payment_status)) {
    db.prepare("UPDATE orders SET payment_status = 'unpaid', updated_at = datetime('now') WHERE id = ?").run(order.id);
  }
  return false;
}

function notifyStoresOfOrder(order) {
  const stores = db.prepare(
    `SELECT DISTINCT s.owner_id, s.name FROM order_store_items i JOIN stores s ON s.id = i.store_id WHERE i.order_id = ?`
  ).all(order.id);
  stores.forEach(s => notify(s.owner_id, '🛍️ داواکاریەکی نوێ بۆ فرۆشگاکەت',
    `داواکاری #${order.id.slice(0, 8)} کاڵای فرۆشگای "${s.name}"ی تێدایە. تکایە ئامادەی بکە بۆ تیمی دیاری بۆکس.`, '/store'));
}

/**
 * Why a paid order still needs a human, or null when it can be approved automatically:
 * only builder boxes whose every item / store product is still available and that carry no
 * free-text request from the customer (which may name something we do not stock).
 */
function reviewReason(order) {
  if (order.type !== 'custom') return 'بۆکسی پرسیارە — ناوەڕۆکەکەی دەبێت ئەدمین هەڵیبژێرێت.';
  const note = (order.details || '').trim();
  if (note) return `کڕیار داوای تایبەتی نووسیوە: "${note.length > 120 ? note.slice(0, 120) + '…' : note}"`;
  const items = parseItems(order.items_json);
  if (items.length === 0) return 'هیچ ئایتمێکی دیاریکراوی تێدا نییە.';
  const productIds = items.filter(i => i.kind === 'product').map(i => i.id);
  const visible = new Set(visibleProductsByIds(productIds).map(p => p.id));
  const itemOk = db.prepare('SELECT 1 FROM box_items WHERE id = ? AND active = 1');
  const missing = items.filter(i => (i.kind === 'product' ? !visible.has(i.id) : !itemOk.get(i.id)));
  if (missing.length) return `ئەمانە ئێستا بەردەست نین: ${missing.map(i => i.label).join('، ')}`;
  return null;
}

function autoApproveEnabled() {
  const s = db.prepare('SELECT auto_approve_paid FROM shop_settings WHERE id = 1').get();
  return !s || !!s.auto_approve_paid;
}

/**
 * Called once an order is paid. Approves it when nothing needs a human; otherwise stores the
 * reason so the admin sees why. Returns { approved, reason }.
 */
function autoApproveIfEligible(orderId) {
  const order = getOrder(orderId);
  if (!order || order.status !== 'pending' || order.payment_status !== 'paid') return { approved: false, reason: null };
  const reason = autoApproveEnabled() ? reviewReason(order) : 'پەسەندکردنی ئۆتۆماتیکی ناچالاکە.';
  if (reason) {
    db.prepare('UPDATE orders SET review_reason = ? WHERE id = ?').run(reason, order.id);
    return { approved: false, reason };
  }
  const r = db.prepare("UPDATE orders SET status = 'approved', auto_approved = 1, review_reason = NULL, updated_at = datetime('now') WHERE id = ? AND status = 'pending'").run(order.id);
  if (r.changes === 0) return { approved: false, reason: null };
  notifyStoresOfOrder(order);
  const owner = db.prepare('SELECT * FROM users WHERE id = ?').get(order.user_id);
  if (owner) {
    notify(owner.id, 'داواکاریەکەت پەسەندکرا ✅', `داواکاریەکەت "${order.title}" پەسەندکرا و ئامادە دەکرێت.`, `/orders/${order.id}`);
    sendMail(owner.email, 'داواکاریەکەت پەسەندکرا — دیاری بۆکس',
      `سڵاو ${owner.name}،\nپارەکەت وەرگیرا و داواکاریەکەت "${order.title}" پەسەندکرا. دیاریەکەت ئامادە دەکرێت.\nسوپاس بۆ متمانەت بە دیاری بۆکس.`).catch(() => {});
  }
  return { approved: true, reason: null };
}

const STATUS_LABEL = { pending: 'چاوەڕوانە', approved: 'پەسەندکرا', rejected: 'ڕەتکرایەوە', canceled: 'هەڵوەشێنرایەوە' };
const AI_IMAGE_RE = /^\/uploads\/ai-[0-9a-f-]{36}\.jpg$/;

/** Attaches messages to a list of orders with a single query (no N+1). */
function withMessages(orders) {
  if (orders.length === 0) return [];
  const ids = orders.map(o => o.id);
  const rows = db.prepare(
    `SELECT * FROM messages WHERE order_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at ASC`
  ).all(...ids);
  const byOrder = {};
  rows.forEach(m => { (byOrder[m.order_id] = byOrder[m.order_id] || []).push(m); });
  // latest payment attempt per order (so the customer can resume an unfinished FIB/Stripe payment)
  const pays = db.prepare(
    `SELECT * FROM payments WHERE order_id IN (${ids.map(() => '?').join(',')}) ORDER BY created_at ASC, rowid ASC`
  ).all(...ids);
  const lastPay = {};
  pays.forEach(p => { lastPay[p.order_id] = p; });
  return orders.map(o => ({
    ...o, items: parseItems(o.items_json), messages: byOrder[o.id] || [], payment: paymentView(lastPay[o.id]),
  }));
}
function paymentView(p) {
  if (!p) return null;
  let details = {};
  try { details = p.details_json ? JSON.parse(p.details_json) : {}; } catch (e) { /* ignore */ }
  return { id: p.id, provider: p.provider, status: p.status, amount: p.amount, created_at: p.created_at, paid_at: p.paid_at, details };
}
function parseItems(json) {
  try { return json ? JSON.parse(json) : []; } catch (e) { return []; }
}
function getOrder(id) {
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
}
function canAccess(order, user) {
  return order && (order.user_id === user.id || user.role === 'admin');
}
function releaseDiscount(order) {
  if (order.discount_code) {
    db.prepare('UPDATE game_discount_codes SET used = 0 WHERE code = ? AND user_id = ?').run(order.discount_code, order.user_id);
  }
}

// POST /api/orders  (create new order — quiz result or custom box)
router.post(
  '/',
  requireAuth,
  requirePhone,
  rateLimit({ name: 'orders', windowMs: 60 * 60 * 1000, max: 20 }),
  upload.single('image'),
  // an AI image made before a restart may only be in backup storage
  (req, res, next) => {
    const p = req.body && req.body.aiImagePath;
    if (typeof p === 'string' && AI_IMAGE_RE.test(p)) require('../services/backup').ensureLocal(path.basename(p)).catch(() => {}).finally(() => next());
    else next();
  },
  (req, res) => {
    const body = req.body || {};
    const type = body.type === 'quiz' || body.type === 'custom' ? body.type : null;
    if (!type) return res.status(400).json({ error: 'invalid_type', message: 'جۆری داواکاری نادروستە.' });

    let title;
    let basePrice;
    let itemsSnapshot = null;
    let storeProducts = [];
    const details = str(body.details, 2000);

    if (type === 'custom') {
      const ids = jsonArray(body.itemIds).map(String).slice(0, 50);
      const items = ids.length
        ? db.prepare(`SELECT id, label, price FROM box_items WHERE active = 1 AND id IN (${ids.map(() => '?').join(',')})`).all(...ids)
        : [];
      // Products picked from marketplace stores — only approved & visible ones count.
      storeProducts = visibleProductsByIds(jsonArray(body.productIds));
      if (items.length === 0 && storeProducts.length === 0 && !details) {
        return res.status(400).json({ error: 'empty_box', message: 'تکایە لانیکەم یەک ئایتم هەڵبژێرە یان تێبینی بنووسە.' });
      }
      const snapshot = [
        ...items.map(i => ({ id: i.id, label: i.label, price: i.price, kind: 'item' })),
        ...storeProducts.map(p => ({ id: p.id, label: p.name, price: p.price, kind: 'product', store_id: p.store_id, store_name: p.store_name })),
      ];
      basePrice = snapshot.reduce((s, i) => s + i.price, 0);
      title = snapshot.map(i => i.label).join('، ').slice(0, 200) || 'بۆکسی تایبەت';
      itemsSnapshot = JSON.stringify(snapshot);
    } else {
      const sizeIdx = int(body.quizSize, 0, QUIZ_SIZES.length - 1, 1);
      const budget = body.budgetOptionId
        ? db.prepare('SELECT min_price, max_price FROM quiz_options WHERE id = ?').get(String(body.budgetOptionId))
        : null;
      basePrice = quizPrice(budget, sizeIdx);
      title = str(body.title, 200) || QUIZ_SIZES[sizeIdx].label;
    }

    // Image: a directly uploaded file wins; otherwise only accept an AI image this server generated.
    let imagePath = null;
    if (req.file) {
      imagePath = `/uploads/${req.file.filename}`;
    } else if (typeof body.aiImagePath === 'string' && AI_IMAGE_RE.test(body.aiImagePath)
      && fs.existsSync(path.join(UPLOADS_DIR, path.basename(body.aiImagePath)))) {
      imagePath = body.aiImagePath;
    }

    const forOther = bool(body.forOther);
    const recipientName = forOther ? str(body.recipientName, 80) : null;
    if (forOther && !recipientName) {
      return res.status(400).json({ error: 'missing_recipient', message: 'تکایە ناوی وەرگر بنووسە.' });
    }
    const rawRecipientPhone = forOther ? str(body.recipientPhone, 30) : null;
    const recipientPhone = rawRecipientPhone ? normalizePhone(rawRecipientPhone) : null;
    if (rawRecipientPhone && !recipientPhone) {
      return res.status(400).json({ error: 'invalid_phone', message: 'ژمارەی مۆبایلی وەرگر دەبێت ژمارەی عێراق بێت (+964). نموونە: 0750 123 4567' });
    }

    // Offers (game discount codes) are only for accounts with a verified phone number.
    if (body.discountCode && !canUseOffers(db.prepare('SELECT email, email_verified_at, phone, phone_verified_at FROM users WHERE id = ?').get(req.user.id))) {
      return res.status(403).json({ error: 'phone_unverified', message: OFFERS_NEED_VERIFIED_MSG });
    }

    // Game discount codes: a store-sponsored code only discounts that store's products.
    let discount = null; // { code, percent, sponsorStoreId, amount }
    if (body.discountCode) {
      const code = db.prepare('SELECT * FROM game_discount_codes WHERE code = ? AND user_id = ? AND used = 0')
        .get(String(body.discountCode), req.user.id);
      if (code) {
        const sponsor = code.store_id ? storeSummary(code.store_id) : null;
        if (sponsor && sponsor.status === 'approved') {
          const sponsored = storeProducts.filter(p => p.store_id === sponsor.id);
          if (sponsored.length === 0) {
            if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
            return res.status(400).json({
              error: 'discount_store_mismatch',
              message: `ئەم کۆدە تەنها بۆ کاڵاکانی فرۆشگای "${sponsor.name}"ـە. کاڵایەک لەو فرۆشگایە بخەرە ناو بۆکسەکەتەوە.`,
            });
          }
          const sub = sponsored.reduce((s, p) => s + p.price, 0);
          discount = { code, percent: code.percent, sponsorStoreId: sponsor.id, amount: sub - applyDiscount(sub, code.percent) };
        } else {
          // Diari Box's own code (or the sponsor store is no longer active): the whole order is discounted.
          discount = { code, percent: code.percent, sponsorStoreId: null, amount: basePrice - applyDiscount(basePrice, code.percent) };
        }
      }
    }

    const id = uuid();
    let created;
    try {
      created = db.tx(() => {
        let finalPrice = basePrice;
        if (discount) {
          const r = db.prepare('UPDATE game_discount_codes SET used = 1 WHERE id = ? AND used = 0').run(discount.code.id);
          if (r.changes === 0) discount = null; // used meanwhile by another request
          else finalPrice = Math.max(0, basePrice - discount.amount);
        }
        db.prepare(
          `INSERT INTO orders (id, user_id, type, title, details, image_path, price, original_price, discount_code,
             discount_amount, sponsor_store_id, items_json, for_other, recipient_name, recipient_phone, recipient_address)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id, req.user.id, type, title, details, imagePath, finalPrice, discount ? basePrice : null,
          discount ? discount.code.code : null, discount ? discount.amount : null, discount ? discount.sponsorStoreId : null,
          itemsSnapshot, forOther ? 1 : 0, recipientName,
          recipientPhone, forOther ? str(body.recipientAddress, 300) : null
        );
        const ins = db.prepare('INSERT INTO order_store_items (id, order_id, store_id, product_id, name, price, sponsored) VALUES (?,?,?,?,?,?,?)');
        for (const p of storeProducts) {
          ins.run(uuid(), id, p.store_id, p.id, p.name, p.price, discount && discount.sponsorStoreId === p.store_id ? 1 : 0);
        }
        return getOrder(id);
      });
    } catch (e) {
      if (req.file) fs.promises.unlink(req.file.path).catch(() => {});
      throw e;
    }

    if (ADMIN_EMAIL) {
      sendMail(
        ADMIN_EMAIL,
        'داواکاریەکی نوێ لە دیاری بۆکس',
        `داواکاریەکی نوێ هات لەلایەن ${req.user.name} (${req.user.email}).\nناونیشان: ${title}\nنرخ: ${created.price.toLocaleString()} د.ع\nتکایە بەشی بەڕێوەبردن بپشکنە.`
      ).catch(() => {});
    }
    notifyAllAdmins('داواکاریەکی نوێ هات', `${req.user.name} داواکاریەکی نوێی کرد: ${title}`, `/orders/${id}`);

    res.status(201).json({ order: withMessages([created])[0] });
  }
);

// GET /api/orders/mine  (customer's own orders)
router.get('/mine', requireAuth, (req, res) => {
  const orders = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC, rowid DESC').all(req.user.id);
  res.json({ orders: withMessages(orders) });
});

// GET /api/orders  (admin: all orders, optional ?status=&q=)
router.get('/', requireAuth, requireAdmin, (req, res) => {
  const where = [];
  const params = [];
  if (STATUS_LABEL[req.query.status]) { where.push('o.status = ?'); params.push(req.query.status); }
  const q = str(req.query.q, 100);
  if (q) {
    where.push('(o.title LIKE ? OR u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ? OR o.recipient_name LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }
  const rows = db.prepare(
    `SELECT o.*, u.name as owner_name, u.avatar_path as owner_avatar, u.email as owner_email, u.phone as owner_phone, (u.phone_verified_at IS NOT NULL) as owner_phone_verified, u.address as owner_address
     FROM orders o JOIN users u ON u.id = o.user_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY o.created_at DESC, o.rowid DESC LIMIT 500`
  ).all(...params);
  res.json({ orders: withMessages(rows) });
});

// PATCH /api/orders/:id/status  (admin: approve / reject / back to pending)
router.patch('/:id/status', requireAuth, requireAdmin, (req, res) => {
  const { status } = req.body || {};
  if (!['approved', 'rejected', 'pending'].includes(status)) {
    return res.status(400).json({ error: 'invalid_status' });
  }
  const order = getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'not_found' });
  if (order.status === 'canceled') {
    return res.status(400).json({ error: 'order_canceled', message: 'ئەم داواکاریە لەلایەن کڕیارەوە هەڵوەشێنراوەتەوە.' });
  }
  if (order.status === status) return res.json({ order: withMessages([order])[0] });
  if (order.status === 'rejected' && ['refund_due', 'refunded'].includes(order.payment_status)) {
    return res.status(400).json({ error: 'refunded', message: 'پارەی ئەم داواکاریە گەڕێندراوەتەوە یان دەگەڕێندرێتەوە؛ کڕیار دەبێت داواکاریەکی نوێ بنێرێت.' });
  }

  let refundDue = false;
  db.tx(() => {
    db.prepare("UPDATE orders SET status = ?, review_reason = NULL, updated_at = datetime('now') WHERE id = ?").run(status, order.id);
    // A rejected order gives the customer's game discount code back, and any payment is closed/refunded.
    if (status === 'rejected') { releaseDiscount(order); refundDue = closeOrderPayments(order); }
    if (order.status === 'rejected' && order.discount_code) {
      db.prepare('UPDATE game_discount_codes SET used = 1 WHERE code = ? AND user_id = ?').run(order.discount_code, order.user_id);
    }
  });

  if (status === 'approved') notifyStoresOfOrder(order);

  const owner = db.prepare('SELECT * FROM users WHERE id = ?').get(order.user_id);
  if (owner) {
    const label = STATUS_LABEL[status];
    const payHint = refundDue ? ' ئەو پارەیەی داوتە بۆت دەگەڕێندرێتەوە.'
      : status === 'approved' && order.payment_status === 'unpaid' ? ' ئێستا دەتوانیت پارەکەی بدەیت.' : '';
    sendMail(
      owner.email,
      `داواکاریەکەت ${label} — دیاری بۆکس`,
      `سڵاو ${owner.name}،\nداواکاریەکەت "${order.title}" ${label}.${payHint}\nسوپاس بۆ متمانەت بە دیاری بۆکس.`
    ).catch(() => {});
    notify(owner.id, `داواکاریەکەت ${label}`, `داواکاریەکەت "${order.title}" ${label}.${payHint}`, `/orders/${order.id}`);
  }
  res.json({ order: withMessages([getOrder(order.id)])[0] });
});

// PATCH /api/orders/:id/delivered  (admin: mark delivered / not delivered)
router.patch('/:id/delivered', requireAuth, requireAdmin, (req, res) => {
  const order = getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'not_found' });
  if (order.status !== 'approved') {
    return res.status(400).json({ error: 'not_approved', message: 'تەنها داواکاری پەسەندکراو دەتوانرێت وەک گەیشتوو نیشان بکرێت.' });
  }
  const val = bool((req.body || {}).delivered) ? 1 : 0;
  db.prepare("UPDATE orders SET delivered = ?, delivered_at = ?, updated_at = datetime('now') WHERE id = ?")
    .run(val, val ? new Date().toISOString() : null, order.id);
  if (val) {
    notify(order.user_id, 'دیاریەکەت گەیشت 🎁', `داواکاریەکەت "${order.title}" بە دەستت گەیشت. سوپاس بۆ متمانەت!`, `/orders/${order.id}`);
  }
  res.json({ order: withMessages([getOrder(order.id)])[0] });
});

// PATCH /api/orders/:id/paid  (admin: record a payment collected by hand, e.g. cash on delivery)
router.patch('/:id/paid', requireAuth, requireAdmin, (req, res) => {
  const order = getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'not_found' });
  if (order.status !== 'approved') {
    return res.status(400).json({ error: 'not_approved', message: 'تەنها داواکاری پەسەندکراو دەتوانرێت وەک پارەدراو نیشان بکرێت.' });
  }
  if (order.payment_status === 'paid') return res.json({ order: withMessages([order])[0] });
  const { markPaid } = require('./payments');
  let p = db.prepare("SELECT * FROM payments WHERE order_id = ? AND provider = 'cod' AND status = 'pending' ORDER BY created_at DESC LIMIT 1").get(order.id);
  if (!p) {
    const id = uuid();
    db.prepare("INSERT INTO payments (id, order_id, user_id, provider, status, amount) VALUES (?,?,?, 'cod', 'pending', ?)")
      .run(id, order.id, order.user_id, order.price);
    p = { id };
  }
  markPaid(p.id);
  res.json({ order: withMessages([getOrder(order.id)])[0] });
});

// PATCH /api/orders/:id/refunded  (admin: the money of a rejected/canceled order was given back)
router.patch('/:id/refunded', requireAuth, requireAdmin, (req, res) => {
  const order = getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'not_found' });
  if (order.payment_status !== 'refund_due') {
    return res.status(400).json({ error: 'no_refund_due', message: 'ئەم داواکاریە پارەی گەڕاندنەوەی لەسەر نییە.' });
  }
  db.prepare("UPDATE orders SET payment_status = 'refunded', updated_at = datetime('now') WHERE id = ?").run(order.id);
  notify(order.user_id, 'پارەکەت گەڕێندرایەوە ↩️', `پارەی داواکاری "${order.title}" (${order.price.toLocaleString('en-US')} د.ع) بۆت گەڕێندرایەوە.`, `/orders/${order.id}`);
  res.json({ order: withMessages([getOrder(order.id)])[0] });
});

// POST /api/orders/:id/cancel  (owner: cancel own pending order)
router.post('/:id/cancel', requireAuth, (req, res) => {
  const order = getOrder(req.params.id);
  if (!order || order.user_id !== req.user.id) return res.status(404).json({ error: 'not_found' });
  if (order.status !== 'pending') {
    return res.status(400).json({ error: 'not_cancelable', message: 'تەنها داواکاری چاوەڕوان دەتوانرێت هەڵبوەشێنرێتەوە.' });
  }
  let refundDue = false;
  db.tx(() => {
    db.prepare("UPDATE orders SET status = 'canceled', updated_at = datetime('now') WHERE id = ?").run(order.id);
    releaseDiscount(order);
    refundDue = closeOrderPayments(order);
  });
  notifyAllAdmins('داواکاریەک هەڵوەشێنرایەوە',
    `${req.user.name} داواکاری "${order.title}"ی هەڵوەشاندەوە.${refundDue ? ` ⚠️ پارەکەی دراوە (${order.price.toLocaleString('en-US')} د.ع) — بیگەڕێنەوە.` : ''}`, `/orders/${order.id}`);
  res.json({ order: withMessages([getOrder(order.id)])[0] });
});

// GET /api/orders/:id  (owner or admin)
router.get('/:id', requireAuth, (req, res) => {
  const order = getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'not_found' });
  if (!canAccess(order, req.user)) return res.status(403).json({ error: 'forbidden' });
  res.json({ order: withMessages([order])[0] });
});

// POST /api/orders/:id/messages  (owner or admin — chat)
router.post('/:id/messages', requireAuth, rateLimit({ name: 'chat', windowMs: 60 * 1000, max: 20 }), (req, res) => {
  const text = str((req.body || {}).text, 2000);
  if (!text) return res.status(400).json({ error: 'empty_message', message: 'پەیامەکە بەتاڵە.' });
  const order = getOrder(req.params.id);
  if (!order) return res.status(404).json({ error: 'not_found' });
  if (!canAccess(order, req.user)) return res.status(403).json({ error: 'forbidden' });

  const senderRole = req.user.role === 'admin' && order.user_id !== req.user.id ? 'admin' : 'user';
  db.prepare('INSERT INTO messages (id, order_id, sender_role, sender_name, text) VALUES (?, ?, ?, ?, ?)')
    .run(uuid(), order.id, senderRole, req.user.name, text);

  const preview = text.length > 120 ? text.slice(0, 120) + '…' : text;
  if (senderRole === 'admin') {
    notify(order.user_id, 'نامەیەکی نوێ لە بەڕێوەبەر', `${req.user.name}: ${preview}`, `/orders/${order.id}`);
  } else {
    notifyAllAdmins('نامەیەکی نوێ لە کڕیار', `${req.user.name}: ${preview}`, `/orders/${order.id}`);
  }
  const messages = db.prepare('SELECT * FROM messages WHERE order_id = ? ORDER BY created_at ASC').all(order.id);
  res.status(201).json({ messages });
});

module.exports = router;
module.exports.autoApproveIfEligible = autoApproveIfEligible;
