const express = require('express');
const path = require('path');
const fs = require('fs');
const { randomUUID: uuid } = require('crypto');
const { UPLOADS_DIR } = require('../config');
const { requireAuth } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { str } = require('../utils/validate');
const wrap = require('../utils/asyncHandler');

const router = express.Router();

// Uses Pollinations.ai — free, keyless image & text generation.
// No API key, no account, no billing needed. https://pollinations.ai

const IMAGE_TIMEOUT_MS = 90 * 1000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const suggestLimiter = rateLimit({ name: 'ai-text', windowMs: 60 * 60 * 1000, max: 30, message: 'سنووری پێشنیاری AI بۆ ئەم کاتژمێرە تەواو بوو.' });
const imageLimiter = rateLimit({ name: 'ai-image', windowMs: 60 * 60 * 1000, max: 15, message: 'سنووری دروستکردنی وێنەی AI بۆ ئەم کاتژمێرە تەواو بوو.' });

const db = require('../db/db');
const aiText = require('../services/aiText');

/** What the shop can actually put in a box: Diari Box items + approved store products. */
function availableCatalog() {
  const items = db.prepare('SELECT id, label, price FROM box_items WHERE active = 1 ORDER BY sort_order, label').all()
    .map(i => ({ id: i.id, label: i.label, price: i.price, kind: 'item' }));
  const products = db.prepare(
    `SELECT p.id, p.name AS label, p.price, p.image_path, s.name AS store_name, s.id AS store_id FROM store_products p JOIN stores s ON s.id = p.store_id
     WHERE p.status = 'approved' AND p.active = 1 AND s.status = 'approved' ORDER BY p.updated_at DESC LIMIT 40`
  ).all().map(p => ({ id: p.id, label: p.label, price: p.price, kind: 'product', store_id: p.store_id, store_name: p.store_name, image_path: p.image_path || null }));
  return [...items, ...products];
}

const money = n => `${Number(n).toLocaleString('en-US')} د.ع`;
const clean = (v, n) => str(v, n, '').replace(/\s+/g, ' ').trim();

/** Pulls the first {...} object out of a model reply. */
function parseJsonObject(raw) {
  const m = String(raw).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch (e) { return null; }
}

const OCCASIONS = [
  [/لەدایکبوون|birthday/i, 'بۆکسی ڕۆژی لەدایکبوون 🎂'],
  [/زەماوەند|هاوسەرگیری|wedding/i, 'بۆکسی زەماوەندی زێڕین 💍'],
  [/دایک|باوک|mother|father/i, 'بۆکسی دایک و باوکی خۆشەویست 💐'],
  [/خۆشەویست|ئەڤین|عاشق|valentine/i, 'بۆکسی خۆشەویستی ❤️'],
  [/هاوڕێ|friend/i, 'بۆکسی هاوڕێیەتی 🤝'],
  [/سوپاس|کار|thank/i, 'بۆکسی سوپاسگوزاری 🙏'],
  [/نەخۆش|چاکبوونەوە/i, 'بۆکسی هیوای چاکبوونەوە 🌿'],
];

/** Used when the AI is unavailable: a sensible suggestion built from the shop's own items. */
function localSuggestion(notes, catalog, selectedIds) {
  const text = notes || '';
  const title = (OCCASIONS.find(([re]) => re.test(text)) || [null, 'بۆکسی تایبەتی تۆ 🎁'])[1];
  const words = text.split(/[\s،,.\-—]+/).filter(w => w.length >= 3);
  const score = it => words.reduce((s, w) => s + (it.label.includes(w) ? 2 : 0), 0);
  const chosen = catalog.filter(it => selectedIds.has(it.id));
  const rest = catalog.filter(it => !selectedIds.has(it.id))
    .map(it => ({ it, s: score(it) }))
    .sort((a, b) => b.s - a.s || a.it.price - b.it.price)
    .map(x => x.it);
  const picks = [...chosen, ...rest].slice(0, Math.max(4, Math.min(6, chosen.length + 3)));
  return {
    title,
    description: 'بۆکسێکی هاوسەنگ لە ئایتمە بەردەستەکانی دیاری بۆکس: شتێکی بەتام، شتێکی بۆنخۆش و شتێک کە بۆ هەمیشە دەمێنێتەوە، لەگەڵ کارتێکی دەستنووس کە هەستەکانت دەگەیەنێت.',
    tips: [
      'ڕەنگی پێچانەوە لەگەڵ ڕەنگی دڵخوازی وەرگرەکە یەک بخە.',
      'کارتێکی بچووک بە دەستی خۆت بنووسە — گرنگترین بەشی دیاریەکەیە.',
      'لە نێوان ٤ تا ٦ ئایتم هەڵبژێرە بۆ ئەوەی بۆکسەکە پڕ و ڕێکخراو دەربکەوێت.',
    ],
    picks,
    ideas: [],
    source: 'local',
  };
}

// POST /api/ai/suggest-box   { notes, selectedIds: [...], productIds: [...] }
// A gift-box idea in Kurdish: a name, a short description, tips, and items picked from what the shop
// actually sells (so they can be added to the box with one tap). Never fails: falls back to a local idea.
router.post('/suggest-box', requireAuth, suggestLimiter, wrap(async (req, res) => {
  const b = req.body || {};
  const notes = clean(b.notes, 600);
  const selectedIds = new Set([...(Array.isArray(b.selectedIds) ? b.selectedIds : []), ...(Array.isArray(b.productIds) ? b.productIds : [])].map(String).slice(0, 60));
  const catalog = availableCatalog();
  if (!notes && selectedIds.size === 0) {
    return res.status(400).json({ error: 'missing_input', message: 'تکایە سەرەتا هەندێک ئایتم هەڵبژێرە یان بنووسە بۆنەکە چییە.' });
  }

  const list = catalog.map((it, i) => `${i + 1}. ${it.label} — ${money(it.price)}${it.store_name ? ` (فرۆشگای ${it.store_name})` : ''}${selectedIds.has(it.id) ? ' [هەڵبژێردراوە]' : ''}`).join('\n');
  const system =
    'تۆ ڕاوێژکارێکی پسپۆڕی دیزاینی بۆکسی دیاریت بۆ فرۆشگای "دیاری بۆکس" لە کوردستان. هەمیشە بە کوردیی سۆرانی (پیتی عەرەبی) وەڵام بدەرەوە. ' +
    'تەنها JSON بگەڕێنەوە بەم شێوەیە: {"title":"ناوێکی جوانی بۆکس","description":"٢-٣ ڕستە","tips":["ڕێنمایی کورت", "..."],"picks":[ژمارەکانی ئایتم لە لیستەکە],"ideas":["بیرۆکەی زیادە کە لە لیستەکەدا نییە"]}. ' +
    'لە "picks" تەنها ژمارەی ئەو ئایتمانە دابنێ کە لە لیستەکەدا هەن (٣ تا ٦ دانە)، ئایتمە هەڵبژێردراوەکان بهێڵەوە ئەگەر گونجاون، و ئاگاداری باجەت بە ئەگەر باسکرابێت. "tips" ٢ تا ٤ ڕێنمایی کورت بێت.';
  const user = `داواکاری کڕیار: ${notes || '(نەینووسیوە)'}\n\nئایتمە بەردەستەکانی فرۆشگا:\n${list || '(هیچ ئایتمێک نییە)'}`;

  let suggestion = null;
  try {
    const raw = await aiText.chat([{ role: 'system', content: system }, { role: 'user', content: user }], { json: true });
    const obj = parseJsonObject(raw);
    if (obj) {
      const picks = [...new Set((Array.isArray(obj.picks) ? obj.picks : []).map(n => Number(n) - 1))]
        .filter(i => Number.isInteger(i) && i >= 0 && i < catalog.length).slice(0, 8).map(i => catalog[i]);
      suggestion = {
        title: clean(obj.title, 120) || 'پێشنیاری AI',
        description: clean(obj.description, 600),
        tips: (Array.isArray(obj.tips) ? obj.tips : []).map(t => clean(t, 200)).filter(Boolean).slice(0, 5),
        picks,
        ideas: (Array.isArray(obj.ideas) ? obj.ideas : []).map(t => clean(t, 120)).filter(Boolean).slice(0, 5),
        source: 'ai',
      };
      if (!suggestion.description && !picks.length) suggestion = null;
    }
  } catch (e) {
    console.error('[ai] suggest-box unavailable, using local suggestion:', e.message);
  }
  if (!suggestion) suggestion = localSuggestion(notes, catalog, selectedIds);
  // only what the browser needs
  suggestion.picks = suggestion.picks.map(it => ({ id: it.id, label: it.label, price: it.price, kind: it.kind, store_id: it.store_id || null, store_name: it.store_name || null, image_path: it.image_path || null }));
  res.json({ suggestion });
}));

// POST /api/ai/generate-image
// Generates a product-style image of the gift box using Pollinations' free image API,
// downloads it, and saves it locally.
router.post('/generate-image', requireAuth, imageLimiter, wrap(async (req, res) => {
  const prompt = str((req.body || {}).prompt, 500);
  if (!prompt) {
    return res.status(400).json({ error: 'missing_prompt', message: 'وەسفی بۆکسەکە پێویستە.' });
  }
  try {
    const fullPrompt = `Elegant professional product photograph of a beautifully wrapped gift box, ${prompt}. Studio lighting, soft shadows, ribbon and bow detail, warm and premium aesthetic, photorealistic, top-down or three-quarter angle, no text or watermarks.`;
    const seed = Math.floor(Math.random() * 1e9);
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(fullPrompt)}?width=1024&height=1024&nologo=true&seed=${seed}`;
    const opts = () => ({
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
      headers: process.env.POLLINATIONS_API_KEY ? { Authorization: `Bearer ${process.env.POLLINATIONS_API_KEY}` } : {},
    });
    let r = await fetch(url, opts());
    if (r.status === 402 || r.status === 429) {
      // free tier is busy: wait for the slot once, then try again
      const m = /retry after (\d+)\s*s/i.exec(await r.text().catch(() => ''));
      const wait = m ? Number(m[1]) : 20;
      if (wait > 50) throw new Error(`rate limited ${wait}s`);
      await new Promise(res2 => setTimeout(res2, (wait + 1) * 1000));
      r = await fetch(url, opts());
    }
    if (!r.ok) throw new Error(`status ${r.status}`);
    const type = r.headers.get('content-type') || '';
    if (!type.startsWith('image/')) throw new Error(`unexpected content-type ${type}`);
    const buffer = Buffer.from(await r.arrayBuffer());
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) throw new Error('bad image size');

    const filename = `ai-${uuid()}.jpg`;
    await fs.promises.writeFile(path.join(UPLOADS_DIR, filename), buffer);
    res.json({ imagePath: `/uploads/${filename}` });
  } catch (e) {
    console.error('[ai] generate-image failed:', e.message);
    res.status(502).json({ error: 'ai_error', message: 'خزمەتگوزاری وێنەی AI ئێستا سەرقاڵە. تکایە خولەکێکی تر دووبارە هەوڵبدەرەوە.' });
  }
}));

module.exports = router;
