// Marketplace helpers shared by the stores, orders and game modules.
const crypto = require('crypto');
const db = require('../db/db');

// A product is visible to customers only when BOTH it and its store are approved,
// and the owner has not hidden it.
const VISIBLE_PRODUCT_SQL = `
  SELECT p.id, p.store_id, p.name, p.description, p.price, p.image_path, s.name AS store_name
  FROM store_products p JOIN stores s ON s.id = p.store_id
  WHERE p.status = 'approved' AND p.active = 1 AND s.status = 'approved'`;

function visibleProductsByIds(ids) {
  const clean = [...new Set((ids || []).map(String))].slice(0, 50);
  if (clean.length === 0) return [];
  return db.prepare(`${VISIBLE_PRODUCT_SQL} AND p.id IN (${clean.map(() => '?').join(',')})`).all(...clean);
}

function visibleProductsOfStore(storeId) {
  return db.prepare(`${VISIBLE_PRODUCT_SQL} AND p.store_id = ? ORDER BY p.created_at DESC, p.rowid DESC`).all(storeId);
}

/** Random approved store with at least one visible product — sponsors a game discount. */
function pickSponsorStore() {
  const stores = db.prepare(
    `SELECT s.id, s.name, s.owner_id FROM stores s
     WHERE s.status = 'approved'
       AND EXISTS (SELECT 1 FROM store_products p WHERE p.store_id = s.id AND p.status = 'approved' AND p.active = 1)`
  ).all();
  if (stores.length === 0) return null;
  return stores[crypto.randomInt(stores.length)];
}

function storeSummary(storeId) {
  if (!storeId) return null;
  return db.prepare('SELECT id, name, logo_path, status FROM stores WHERE id = ?').get(storeId) || null;
}

module.exports = { visibleProductsByIds, visibleProductsOfStore, pickSponsorStore, storeSummary };
