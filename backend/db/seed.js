const { randomUUID: uuid } = require('crypto');

// Original hardcoded defaults (previously baked into the frontend) — now the
// starting content in the database, editable from the admin panel afterwards.

const DEFAULT_GAME_QUESTIONS = [
  { text: 'باشترین دیاری بۆ ڕۆژی لەدایکبوون کامیانە؟', options: ['بۆکسی دیاری تایبەت', 'کاغەزی بەتاڵ', 'کۆنی پیاو', 'قوتوو بەتاڵ'], correct_index: 0 },
  { text: 'گوڵی سور زیاتر نیشانەی چیە؟', options: ['خۆشەویستی', 'تووڕەیی', 'بێزاری', 'پشوو'], correct_index: 0 },
  { text: 'لە دیاری بۆکسدا، "کارتی پیرۆزبایی" چی پێدەبەخشرێت؟', options: ['پەیامی کەسی', 'خواردن', 'جل', 'مۆبایل'], correct_index: 0 },
  { text: 'باشترین کات بۆ ناردنی دیاری بۆ هاوسەرت لە بۆنەی زەماوەنددا کەیە؟', options: ['پێش یان لە ڕۆژی زەماوەند', 'دوای ساڵێک', 'کاتی کۆچکردن', 'هیچ کات باش نییە'], correct_index: 0 },
  { text: 'عەتر زیاتر پەیوەستە بە؟', options: ['بۆن و ئارامی', 'خواردن', 'وەرزش', 'یاری'], correct_index: 0 },
  { text: 'دیاری بۆکس چ جۆرە خزمەتگوزاریەکە پێشکەش دەکات؟', options: ['هەڵبژاردن و ناردنی دیاری تایبەت', 'فرۆشتنی خواردن', 'گەشتیاری', 'وەرزش'], correct_index: 0 },
];

const DEFAULT_QUESTIONS = [
  {
    key: 'occasion', title: 'بۆچی مەبەستە بۆ ئەم دیاریە؟',
    options: ['ڕۆژی لەدایکبوون', 'زەماوەند / نیشتەجێبوونی نوێ', 'ڕۆژی خۆشەویستی', 'سوپاسگوزاری', 'بێ هۆکارێکی تایبەت'].map(label => ({ label })),
  },
  {
    key: 'relation', title: 'دیاریەکە بۆ کێیە؟',
    options: ['هاوسەر / خۆشەویست', 'دایک یان باوک', 'هاوڕێ', 'هاوکار / کۆمپانیا', 'منداڵ'].map(label => ({ label })),
  },
  {
    key: 'budget', title: 'باجەتی خۆت چەندە؟ (دینار)',
    options: [
      { label: 'کەمتر لە ٢٥,٠٠٠', min_price: 12000, max_price: 22000 },
      { label: '٢٥,٠٠٠ - ٥٠,٠٠٠', min_price: 28000, max_price: 48000 },
      { label: '٥٠,٠٠٠ - ١٠٠,٠٠٠', min_price: 55000, max_price: 95000 },
      { label: 'زیاتر لە ١٠٠,٠٠٠', min_price: 110000, max_price: 180000 },
    ],
  },
  {
    key: 'style', title: 'کام شێواز زیاتر لەبیردایە؟',
    options: [
      { label: 'سادە و کلاسیک', color_hex: '#8B8073' },
      { label: 'مۆدێرن و ڕەنگاوڕەنگ', color_hex: '#A63D40' },
      { label: 'لوکس و ئازایانە', color_hex: '#C79A4B' },
      { label: 'سروشتی و گیاهی', color_hex: '#2F4A3C' },
    ],
  },
  {
    key: 'color', title: 'ڕەنگی دڵخوازت بۆ بۆکسەکە؟',
    options: ['زێڕی / ئاڵتوونی', 'سپی و سەوز', 'پەمەیی و سور', 'شین و ئاسمانی'].map(label => ({ label })),
  },
];

const DEFAULT_ITEMS = [
  { label: 'شۆکولاتە و شیرینی', price: 15000 },
  { label: 'گوڵ', price: 20000 },
  { label: 'عەتر', price: 35000 },
  { label: 'کرێم / کۆسمیتیک', price: 30000 },
  { label: 'کارتی پیرۆزبایی تایبەت', price: 5000 },
  { label: 'مۆم / یادگاری بچووک', price: 12000 },
  { label: 'چای / قاوەی هەڵبژێردراو', price: 14000 },
  { label: 'کەلوپەلی زێڕ/بازنی سادە', price: 60000 },
];

// Templates reference items by their (stable, human-readable) label since the
// original data used plain keys — we map those keys to the default item labels.
const KEY_TO_LABEL = {
  chocolate: 'شۆکولاتە و شیرینی', flowers: 'گوڵ', perfume: 'عەتر', cosmetics: 'کرێم / کۆسمیتیک',
  card: 'کارتی پیرۆزبایی تایبەت', candle: 'مۆم / یادگاری بچووک', tea: 'چای / قاوەی هەڵبژێردراو', jewelry: 'کەلوپەلی زێڕ/بازنی سادە',
};

const DEFAULT_TEMPLATES = [
  { name: 'بۆکسی زەماوەندی زێڕین', price_label: '75,000 - 120,000', color_hex: '#C79A4B', keys: ['jewelry', 'flowers', 'card'] },
  { name: 'بۆکسی دایکی خۆشەویست', price_label: '40,000 - 65,000', color_hex: '#A63D40', keys: ['perfume', 'cosmetics', 'card'] },
  { name: 'بۆکسی هاوڕێیەتی', price_label: '20,000 - 35,000', color_hex: '#254235', keys: ['chocolate', 'tea', 'card'] },
  { name: 'بۆکسی سوپاسگوزاری کار', price_label: '30,000 - 50,000', color_hex: '#8F8676', keys: ['candle', 'tea', 'chocolate'] },
];

module.exports = function seed(db) {
  const qCount = db.prepare('SELECT COUNT(*) c FROM quiz_questions').get().c;
  if (qCount === 0) {
    DEFAULT_QUESTIONS.forEach((q, qi) => {
      const qid = uuid();
      db.prepare('INSERT INTO quiz_questions (id, key, title, sort_order, active) VALUES (?,?,?,?,1)')
        .run(qid, q.key, q.title, qi);
      q.options.forEach((o, oi) => {
        db.prepare('INSERT INTO quiz_options (id, question_id, label, min_price, max_price, color_hex, sort_order) VALUES (?,?,?,?,?,?,?)')
          .run(uuid(), qid, o.label, o.min_price ?? null, o.max_price ?? null, o.color_hex ?? null, oi);
      });
    });
  }

  const itemLabelToId = {};
  const itemCount = db.prepare('SELECT COUNT(*) c FROM box_items').get().c;
  if (itemCount === 0) {
    DEFAULT_ITEMS.forEach((it, i) => {
      const id = uuid();
      itemLabelToId[it.label] = id;
      db.prepare('INSERT INTO box_items (id, label, price, active, sort_order) VALUES (?,?,?,1,?)')
        .run(id, it.label, it.price, i);
    });
  } else {
    db.prepare('SELECT id, label FROM box_items').all().forEach(r => { itemLabelToId[r.label] = r.id; });
  }

  const tCount = db.prepare('SELECT COUNT(*) c FROM templates').get().c;
  if (tCount === 0) {
    DEFAULT_TEMPLATES.forEach((t, i) => {
      const ids = t.keys.map(k => itemLabelToId[KEY_TO_LABEL[k]]).filter(Boolean);
      db.prepare('INSERT INTO templates (id, name, price_label, color_hex, items_json, active, sort_order) VALUES (?,?,?,?,?,1,?)')
        .run(uuid(), t.name, t.price_label, t.color_hex, JSON.stringify(ids), i);
    });
  }

  // --- game settings (singleton row) ---
  const settingsExist = db.prepare('SELECT id FROM game_settings WHERE id = 1').get();
  if (!settingsExist) {
    db.prepare('INSERT INTO game_settings (id, enabled, daily_time, question_duration_seconds, discount_percent) VALUES (1, 1, ?, ?, ?)')
      .run('20:00', 30, 50);
  }

  // --- default game trivia questions ---
  const gqCount = db.prepare('SELECT COUNT(*) c FROM game_questions').get().c;
  if (gqCount === 0) {
    DEFAULT_GAME_QUESTIONS.forEach((q, i) => {
      db.prepare('INSERT INTO game_questions (id, text, options_json, correct_index, sort_order, active) VALUES (?,?,?,?,?,1)')
        .run(uuid(), q.text, JSON.stringify(q.options), q.correct_index, i);
    });
  }
};
