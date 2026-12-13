// Marketplace: anyone can open one online store and list products in it.
// Nothing reaches customers before an admin approves it — stores and every product
// (new or edited) are reviewed first.
const express = require('express');
const { randomUUID: uuid } = require('crypto');
const db = require('../db/db');
const { requireAuth, requireAdmin, requirePhone } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { imageUpload, removeUpload } = require('../middleware/upload');
const { notify, notifyAllAdmins } = require('../utils/notify');
const { str, int, bool } = require('../utils/validate');
const { visibleProductsByIds, visibleProductsOfStore } = require('../services/marketplace');
const { normalizePhone } = require('../services/phoneVerify');
const STORE_PHONE_MSG = 'ژمارەی مۆبایلی فرۆشگا پێویستە و دەبێت ژمارەی عێراق بێت (+964). نموونە: 0750 123 4567';

const router = express.Router();
const logoUpload = imageUpload({ prefix: 'store-', maxMb: 3 });
const productUpload = imageUpload({ prefix: 'product-', maxMb: 5 });

const MAX_PRODUCTS = 200;
const MIN_PRICE = 250;
const MAX_PRICE = 50000000;
const STORE_STATUS_TEXT = { approved: 'پەسەندکرا', rejected: 'ڕەتکرایەوە', suspended: 'ڕاگیرا', pending: 'چاوەڕوانی پێداچوونەوەیە' };

function gamePercent() {
  const s = db.prepare('SELECT discount_percent FROM game_settings WHERE id = 1').get();
  return s ? s.discount_percent : 50;
}
function myStore(userId) {
  return db.prepare('SELECT * FROM stores WHERE owner_id = ?').get(userId);
}
function uploadedPath(req) {
  return req.file ? `/uploads/${req.file.filename}` : null;
}
/** Drops a just-uploaded file when the request is rejected, so it doesn't linger on disk. */
function discardUpload(req) {
  if (req.file) removeUpload(`/uploads/${req.file.filename}`);
}
function publicStore(s, extra = {}) {
  // who runs the store: name and photo are shown on the store page (only admins can open the profile)
  const o = s.owner_id ? db.prepare('SELECT id, name, avatar_path FROM users WHERE id = ?').get(s.owner_id) : null;
  return {
    id: s.id, name: s.name, description: s.description, phone: s.phone, city: s.city, address: s.address,
    logo_path: s.logo_path, created_at: s.created_at,
    owner: o ? { id: o.id, name: o.name, avatar_path: o.avatar_path || null } : null,
    ...extra,
  };
}

function readStoreBody(body) {
  return {
    name: str(body.name, 60),
    description: str(body.description, 500),
    phone: normalizePhone(str(body.phone, 30) || ''),   // Iraqi mobiles only
    city: str(body.city, 60),
    address: str(body.address, 200),
  };
}
function readProductBody(body) {
  return {
    name: str(body.name, 80),
    description: str(body.description, 500),
    price: int(body.price, 0, MAX_PRICE * 10, null),
  };
}
function productError(p) {
  if (!p.name || p.name.length < 2) return 'ناوی کاڵا پێویستە (لانیکەم ٢ پیت).';
  if (p.price === null || p.price < MIN_PRICE || p.price > MAX_PRICE) return `نرخ دەبێت لە نێوان ${MIN_PRICE.toLocaleString()} و ${MAX_PRICE.toLocaleString()} د.ع بێت.`;
  return null;
}

/* ===================== public browsing ===================== */

// GET /api/stores — approved stores that have something to sell
router.get('/', (req, res) => {
  const rows = db.prepare(
    `SELECT s.*, COUNT(p.id) AS product_count, MIN(p.price) AS min_price
     FROM stores s JOIN store_products p ON p.store_id = s.id AND p.status = 'approved' AND p.active = 1
     WHERE s.status = 'approved'
     GROUP BY s.id ORDER BY s.approved_at DESC, s.rowid DESC`
  ).all();
  res.json({ stores: rows.map(s => publicStore(s, { product_count: s.product_count, min_price: s.min_price })) });
});

// GET /api/stores/products?ids=a,b — current data for products in the customer's box
router.get('/products', (req, res) => {
  const ids = String(req.query.ids || '').split(',').filter(Boolean);
  res.json({ products: visibleProductsByIds(ids) });
});

// GET /api/stores/terms — what a store owner agrees to before opening a store
router.get('/terms', (req, res) => {
  res.json({ discountPercent: gamePercent() });
});

/* ===================== store owner ===================== */

// GET /api/stores/mine — my store (any status) with all my products
router.get('/mine', requireAuth, (req, res) => {
  const store = myStore(req.user.id);
  if (!store) return res.json({ store: null, products: [], terms: { discountPercent: gamePercent() } });
  const products = db.prepare('SELECT * FROM store_products WHERE store_id = ? ORDER BY created_at DESC, rowid DESC').all(store.id);
  res.json({ store, products, terms: { discountPercent: gamePercent() } });
});

// POST /api/stores — apply to open a store
router.post('/', requireAuth, requirePhone, rateLimit({ name: 'store-apply', windowMs: 60 * 60 * 1000, max: 5 }), logoUpload.single('logo'), (req, res) => {
  const body = req.body || {};
  if (myStore(req.user.id)) {
    discardUpload(req);
    return res.status(409).json({ error: 'store_exists', message: 'تۆ پێشتر فرۆشگایەکت هەیە.' });
  }
  if (!bool(body.agreeSponsor)) {
    discardUpload(req);
    return res.status(400).json({ error: 'terms_required', message: 'بۆ کردنەوەی فرۆشگا، پێویستە مەرجی سپۆنسەرکردنی داشکاندنی یاری قبووڵ بکەیت.' });
  }
  const s = readStoreBody(body);
  if (!s.name || s.name.length < 2) { discardUpload(req); return res.status(400).json({ error: 'invalid_name', message: 'ناوی فرۆشگا پێویستە (لانیکەم ٢ پیت).' }); }
  if (!s.phone) { discardUpload(req); return res.status(400).json({ error: 'invalid_phone', message: STORE_PHONE_MSG }); }

  const id = uuid();
  db.prepare(
    `INSERT INTO stores (id, owner_id, name, description, phone, city, address, logo_path, status, sponsor_agreed_at)
     VALUES (?,?,?,?,?,?,?,?, 'pending', datetime('now'))`
  ).run(id, req.user.id, s.name, s.description, s.phone, s.city, s.address, uploadedPath(req));
  notifyAllAdmins('🏪 داواکاری فرۆشگای نوێ', `${req.user.name} داوای کردنەوەی فرۆشگای "${s.name}"ی کرد.`, '/admin/stores');
  res.status(201).json({ store: myStore(req.user.id) });
});

// PUT /api/stores/mine — edit store details. Changing what customers see sends it back to review.
router.put('/mine', requireAuth, logoUpload.single('logo'), (req, res) => {
  const store = myStore(req.user.id);
  if (!store) { discardUpload(req); return res.status(404).json({ error: 'no_store' }); }
  if (store.status === 'suspended') { discardUpload(req); return res.status(403).json({ error: 'suspended', message: 'فرۆشگاکەت ڕاگیراوە؛ پەیوەندی بە بەڕێوەبەرەوە بکە.' }); }
  const s = readStoreBody(req.body || {});
  if (!s.name || s.name.length < 2) { discardUpload(req); return res.status(400).json({ error: 'invalid_name', message: 'ناوی فرۆشگا پێویستە (لانیکەم ٢ پیت).' }); }
  if (!s.phone) { discardUpload(req); return res.status(400).json({ error: 'invalid_phone', message: STORE_PHONE_MSG }); }
  const newLogo = uploadedPath(req);
  const visibleChange = s.name !== store.name || (s.description || null) !== (store.description || null) || !!newLogo;
  const needsReview = store.status === 'rejected' || (store.status === 'approved' && visibleChange);

  db.prepare(
    `UPDATE stores SET name = ?, description = ?, phone = ?, city = ?, address = ?, logo_path = COALESCE(?, logo_path),
       status = ?, review_note = CASE WHEN ? THEN NULL ELSE review_note END, updated_at = datetime('now') WHERE id = ?`
  ).run(s.name, s.description, s.phone, s.city, s.address, newLogo,
    needsReview ? 'pending' : store.status, needsReview ? 1 : 0, store.id);
  if (newLogo && store.logo_path) removeUpload(store.logo_path);
  if (needsReview) notifyAllAdmins('🏪 فرۆشگایەک دەستکاری کرا', `فرۆشگای "${s.name}" پێویستی بە پێداچوونەوەی دووبارە هەیە.`, '/admin/stores');
  res.json({ store: myStore(req.user.id), reReview: needsReview });
});

// POST /api/stores/mine/products — add a product (waits for admin approval)
router.post('/mine/products', requireAuth, rateLimit({ name: 'store-products', windowMs: 60 * 60 * 1000, max: 60 }), productUpload.single('image'), (req, res) => {
  const store = myStore(req.user.id);
  if (!store) { discardUpload(req); return res.status(404).json({ error: 'no_store', message: 'سەرەتا فرۆشگاکەت دروست بکە.' }); }
  if (store.status === 'suspended' || store.status === 'rejected') {
    discardUpload(req);
    return res.status(403).json({ error: 'store_not_active', message: 'ناتوانیت کاڵا زیاد بکەیت تا فرۆشگاکەت پەسەند نەکرێت.' });
  }
  const count = db.prepare('SELECT COUNT(*) c FROM store_products WHERE store_id = ?').get(store.id).c;
  if (count >= MAX_PRODUCTS) { discardUpload(req); return res.status(400).json({ error: 'too_many', message: `زۆرترین ژمارەی کاڵا ${MAX_PRODUCTS}ـە.` }); }
  const p = readProductBody(req.body || {});
  const err = productError(p);
  if (err) { discardUpload(req); return res.status(400).json({ error: 'invalid_product', message: err }); }

  const id = uuid();
  db.prepare(
    `INSERT INTO store_products (id, store_id, name, description, price, image_path, status) VALUES (?,?,?,?,?,?, 'pending')`
  ).run(id, store.id, p.name, p.description, p.price, uploadedPath(req));
  if (store.status === 'approved') {
    notifyAllAdmins('📦 کاڵای نوێ بۆ پێداچوونەوە', `فرۆشگای "${store.name}" کاڵای "${p.name}"ی زیاد کرد.`, '/admin/stores');
  }
  res.status(201).json({ product: db.prepare('SELECT * FROM store_products WHERE id = ?').get(id) });
});

function ownProduct(req) {
  const store = myStore(req.user.id);
  if (!store) return {};
  const product = db.prepare('SELECT * FROM store_products WHERE id = ? AND store_id = ?').get(req.params.pid, store.id);
  return { store, product };
}

// PUT /api/stores/mine/products/:pid — edit a product. Any change is reviewed again.
router.put('/mine/products/:pid', requireAuth, productUpload.single('image'), (req, res) => {
  const { store, product } = ownProduct(req);
  if (!product) { discardUpload(req); return res.status(404).json({ error: 'not_found' }); }
  if (store.status === 'suspended') { discardUpload(req); return res.status(403).json({ error: 'suspended', message: 'فرۆشگاکەت ڕاگیراوە.' }); }
  const p = readProductBody(req.body || {});
  const err = productError(p);
  if (err) { discardUpload(req); return res.status(400).json({ error: 'invalid_product', message: err }); }
  const newImage = uploadedPath(req);
  db.prepare(
    `UPDATE store_products SET name = ?, description = ?, price = ?, image_path = COALESCE(?, image_path),
       status = 'pending', review_note = NULL, updated_at = datetime('now') WHERE id = ?`
  ).run(p.name, p.description, p.price, newImage, product.id);
  if (newImage && product.image_path) removeUpload(product.image_path);
  if (store.status === 'approved') {
    notifyAllAdmins('📦 کاڵایەک دەستکاری کرا', `فرۆشگای "${store.name}" کاڵای "${p.name}"ی گۆڕی.`, '/admin/stores');
  }
  res.json({ product: db.prepare('SELECT * FROM store_products WHERE id = ?').get(product.id) });
});

// PATCH /api/stores/mine/products/:pid/active — show / hide (e.g. out of stock). No review needed.
router.patch('/mine/products/:pid/active', requireAuth, (req, res) => {
  const { product } = ownProduct(req);
  if (!product) return res.status(404).json({ error: 'not_found' });
  db.prepare("UPDATE store_products SET active = ?, updated_at = datetime('now') WHERE id = ?")
    .run(bool((req.body || {}).active) ? 1 : 0, product.id);
  res.json({ product: db.prepare('SELECT * FROM store_products WHERE id = ?').get(product.id) });
});

// DELETE /api/stores/mine/products/:pid
router.delete('/mine/products/:pid', requireAuth, (req, res) => {
  const { product } = ownProduct(req);
  if (!product) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM store_products WHERE id = ?').run(product.id);
  removeUpload(product.image_path);
  res.json({ ok: true });
});

// GET /api/stores/mine/orders — approved orders that contain my products (no customer personal data).
router.get('/mine/orders', requireAuth, (req, res) => {
  const store = myStore(req.user.id);
  if (!store) return res.json({ orders: [] });
  const rows = db.prepare(
    `SELECT i.order_id, i.name, i.price, i.sponsored, o.status, o.payment_status, o.delivered, o.created_at
     FROM order_store_items i JOIN orders o ON o.id = i.order_id
     WHERE i.store_id = ? AND o.status = 'approved'
     ORDER BY o.created_at DESC, o.rowid DESC, i.rowid ASC LIMIT 1000`
  ).all(store.id);
  // The sponsored discount this store bears: the exact amount saved on the order at checkout.
  const sponsor = {};
  db.prepare(
    `SELECT o.id, o.discount_amount, c.percent FROM orders o LEFT JOIN game_discount_codes c ON c.code = o.discount_code
     WHERE o.sponsor_store_id = ? AND o.status = 'approved'`
  ).all(store.id).forEach(r => { sponsor[r.id] = { percent: r.percent || null, amount: r.discount_amount || 0 }; });
  const byOrder = new Map();
  for (const r of rows) {
    if (!byOrder.has(r.order_id)) {
      byOrder.set(r.order_id, {
        id: r.order_id, short: r.order_id.slice(0, 8), status: r.status, payment_status: r.payment_status,
        delivered: !!r.delivered, created_at: r.created_at, sponsor_percent: sponsor[r.order_id] ? sponsor[r.order_id].percent : null,
        discount_amount: sponsor[r.order_id] ? sponsor[r.order_id].amount : 0, items: [], total: 0, net: 0,
      });
    }
    const o = byOrder.get(r.order_id);
    o.items.push({ name: r.name, price: r.price, sponsored: !!r.sponsored });
    o.total += r.price;
  }
  const orders = [...byOrder.values()];
  const summary = { gross: 0, discount: 0, net: 0, count: orders.length };
  for (const o of orders) {
    o.net = Math.max(0, o.total - o.discount_amount);
    summary.gross += o.total; summary.discount += o.discount_amount; summary.net += o.net;
  }
  res.json({ orders, summary });
});

/* ===================== admin review ===================== */

// GET /api/stores/admin/all — every store + product counts, and all products waiting for review
router.get('/admin/all', requireAuth, requireAdmin, (req, res) => {
  const stores = db.prepare(
    `SELECT s.*, u.name AS owner_name, u.email AS owner_email, u.phone AS owner_phone, u.avatar_path AS owner_avatar,
       (SELECT COUNT(*) FROM store_products p WHERE p.store_id = s.id) AS product_count,
       (SELECT COUNT(*) FROM store_products p WHERE p.store_id = s.id AND p.status = 'pending') AS pending_products
     FROM stores s JOIN users u ON u.id = s.owner_id
     ORDER BY CASE s.status WHEN 'pending' THEN 0 ELSE 1 END, s.created_at DESC, s.rowid DESC`
  ).all();
  const pendingProducts = db.prepare(
    `SELECT p.*, s.name AS store_name, s.status AS store_status FROM store_products p JOIN stores s ON s.id = p.store_id
     WHERE p.status = 'pending' ORDER BY p.updated_at IS NULL, COALESCE(p.updated_at, p.created_at) ASC, p.rowid ASC LIMIT 300`
  ).all();
  res.json({ stores, pendingProducts });
});

// GET /api/stores/admin/:id/products — all products of one store
router.get('/admin/:id/products', requireAuth, requireAdmin, (req, res) => {
  const products = db.prepare('SELECT * FROM store_products WHERE store_id = ? ORDER BY created_at DESC, rowid DESC').all(req.params.id);
  res.json({ products });
});

// PATCH /api/stores/admin/:id/status  { status: approved | rejected | suspended, note }
router.patch('/admin/:id/status', requireAuth, requireAdmin, (req, res) => {
  const { status } = req.body || {};
  if (!['approved', 'rejected', 'suspended'].includes(status)) return res.status(400).json({ error: 'invalid_status' });
  const store = db.prepare('SELECT * FROM stores WHERE id = ?').get(req.params.id);
  if (!store) return res.status(404).json({ error: 'not_found' });
  const note = status === 'approved' ? null : str((req.body || {}).note, 300);
  db.prepare(
    `UPDATE stores SET status = ?, review_note = ?, updated_at = datetime('now'),
       approved_at = CASE WHEN ? = 'approved' THEN COALESCE(approved_at, datetime('now')) ELSE approved_at END WHERE id = ?`
  ).run(status, note, status, store.id);
  const body = status === 'approved'
    ? `فرۆشگای "${store.name}" پەسەندکرا و ئێستا بۆ هەمووان دیارە. کاڵاکانت دوای پەسەندکردن دەردەکەون.`
    : `فرۆشگای "${store.name}" ${STORE_STATUS_TEXT[status]}.${note ? ` هۆکار: ${note}` : ''}`;
  notify(store.owner_id, `🏪 فرۆشگاکەت ${STORE_STATUS_TEXT[status]}`, body, '/store');
  res.json({ store: db.prepare('SELECT * FROM stores WHERE id = ?').get(store.id) });
});

// PATCH /api/stores/admin/products/:pid/status  { status: approved | rejected, note }
router.patch('/admin/products/:pid/status', requireAuth, requireAdmin, (req, res) => {
  const { status } = req.body || {};
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'invalid_status' });
  const product = db.prepare(
    'SELECT p.*, s.owner_id, s.name AS store_name FROM store_products p JOIN stores s ON s.id = p.store_id WHERE p.id = ?'
  ).get(req.params.pid);
  if (!product) return res.status(404).json({ error: 'not_found' });
  const note = status === 'approved' ? null : str((req.body || {}).note, 300);
  db.prepare("UPDATE store_products SET status = ?, review_note = ?, updated_at = datetime('now') WHERE id = ?").run(status, note, product.id);
  notify(product.owner_id,
    status === 'approved' ? '✅ کاڵاکەت پەسەندکرا' : '❌ کاڵاکەت ڕەتکرایەوە',
    status === 'approved' ? `"${product.name}" ئێستا لە فرۆشگاکەتدا دیارە.` : `"${product.name}" ڕەتکرایەوە.${note ? ` هۆکار: ${note}` : ''}`,
    '/store');
  res.json({ product: db.prepare('SELECT * FROM store_products WHERE id = ?').get(product.id) });
});

/* ===================== single store (keep last: /:id catches everything) ===================== */

// GET /api/stores/:id — an approved store with its visible products
router.get('/:id', (req, res) => {
  const store = db.prepare("SELECT * FROM stores WHERE id = ? AND status = 'approved'").get(req.params.id);
  if (!store) return res.status(404).json({ error: 'not_found', message: 'ئەم فرۆشگایە بوونی نییە یان هێشتا پەسەند نەکراوە.' });
  res.json({ store: publicStore(store), products: visibleProductsOfStore(store.id) });
});

/** Removes a user's store, its products and their images (used when an admin deletes the user). */
function deleteStoreOfUser(userId) {
  const store = myStore(userId);
  if (!store) return;
  const products = db.prepare('SELECT image_path FROM store_products WHERE store_id = ?').all(store.id);
  db.prepare('DELETE FROM store_products WHERE store_id = ?').run(store.id);
  db.prepare('DELETE FROM stores WHERE id = ?').run(store.id);
  products.forEach(p => removeUpload(p.image_path));
  removeUpload(store.logo_path);
}

module.exports = { router, deleteStoreOfUser };
