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

const TEXT_TIMEOUT_MS = 45 * 1000;
const IMAGE_TIMEOUT_MS = 90 * 1000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const suggestLimiter = rateLimit({ name: 'ai-text', windowMs: 60 * 60 * 1000, max: 30, message: 'سنووری پێشنیاری AI بۆ ئەم کاتژمێرە تەواو بوو.' });
const imageLimiter = rateLimit({ name: 'ai-image', windowMs: 60 * 60 * 1000, max: 15, message: 'سنووری دروستکردنی وێنەی AI بۆ ئەم کاتژمێرە تەواو بوو.' });

/** Pulls the first {...} object out of a model reply and keeps only the expected, string-typed fields. */
function parseSuggestion(raw) {
  const match = raw.match(/\{[\s\S]*\}/);
  let obj = null;
  if (match) {
    try { obj = JSON.parse(match[0]); } catch (e) { obj = null; }
  }
  if (!obj || typeof obj !== 'object') {
    return { title: 'پێشنیاری AI', description: raw.slice(0, 600), items: [] };
  }
  return {
    title: str(obj.title, 120, 'پێشنیاری AI'),
    description: str(obj.description, 600, ''),
    items: (Array.isArray(obj.items) ? obj.items : []).map(i => str(i, 120)).filter(Boolean).slice(0, 8),
  };
}

// POST /api/ai/suggest-box
// Gives back a JSON suggestion: title, description, list of items — written in Kurdish.
router.post('/suggest-box', requireAuth, suggestLimiter, wrap(async (req, res) => {
  const b = req.body || {};
  const notes = str(b.notes, 600);
  const context = notes
    ? `تێبینی کڕیار: ${notes}`
    : `بۆنە: ${str(b.occasion, 80, '-')}, بۆ کێیە: ${str(b.relation, 80, '-')}, باجەت: ${str(b.budget, 80, '-')}, شێواز: ${str(b.style, 80, '-')}, ڕەنگی دڵخواز: ${str(b.color, 80, '-')}`;
  const prompt =
    'تۆ ڕاوێژکارێکی پسپۆڕی دیزاینی بۆکسی دیاریت. وەڵامەکەت تەنها دەبێت بە فۆرماتی JSON بێت، بەبێ هیچ نووسینێکی زیادە یان Markdown یان ```json، بەم شێوەیە: {"title": "...", "description": "...", "items": ["...", "..."]}. هەموو دەقەکان بە زمانی کوردیی سۆرانی بنووسە.\n\n' +
    `${context}\nتکایە ناوێکی جوان بۆ بۆکسەکە پێشنیار بکە، وەسفێکی کورت (٢-٣ ڕستە)، و لیستی ٤ تا ٦ ئایتم کە پێویستە لەناو بۆکسەکەدا هەبن.`;
  try {
    const r = await fetch(`https://text.pollinations.ai/${encodeURIComponent(prompt)}?model=openai`, {
      signal: AbortSignal.timeout(TEXT_TIMEOUT_MS),
    });
    if (!r.ok) throw new Error(`status ${r.status}`);
    const raw = (await r.text()).trim();
    res.json({ suggestion: parseSuggestion(raw) });
  } catch (e) {
    console.error('[ai] suggest-box failed:', e.message);
    res.status(502).json({ error: 'ai_error', message: 'پەیوەندی لەگەڵ AI سەرکەوتوو نەبوو، تکایە دووبارە هەوڵبدەرەوە.' });
  }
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
    const r = await fetch(url, { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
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
    res.status(502).json({ error: 'ai_error', message: 'وێنە دروست نەکرا، تکایە دووبارە هەوڵبدەرەوە.' });
  }
}));

module.exports = router;
