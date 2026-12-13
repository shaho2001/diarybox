/* =====================================================================
   Diari Box — every button shows a line icon with a small label under it.
   Buttons are written as plain text (often with an emoji); this turns each `.btn` into
   [icon above, small label below] with one consistent icon set, wherever it appears.
   Loaded after app.js; app.js calls iconizeTree() on the HTML it patches in, and an observer
   handles everything else (modals, sheets, buttons whose label changes while loading).
   ===================================================================== */

const BTN_ICONS = {
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>',
  box: '<path d="M21 8 12 3 3 8l9 5 9-5Z"/><path d="M3 8v8l9 5 9-5V8M12 13v8"/>',
  gift: '<rect x="3" y="8" width="18" height="4.5" rx="1.5"/><path d="M5 12.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7.5M12 8v13"/><path d="M12 8C10.5 5 7 3.5 6 5.2 5 7 8 8 12 8Zm0 0c1.5-3 5-4.5 6-2.8 1 1.8-2 2.8-6 2.8Z"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9.5" r="1.8"/><path d="m21 16-5-5-9 9"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.5" r="3.5"/>',
  store: '<path d="M4 9.5 5.5 4h13L20 9.5"/><path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M5 11.5V20h14v-8.5M10 20v-5h4v5"/>',
  bag: '<path d="M5 8h14l-1 12H6L5 8Z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-5A8 8 0 1 1 21 12Z"/><path d="M8.5 11h7M8.5 14h4"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M2.5 10h19M6.5 15h4"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.8"/><path d="M6 9.5v5M18 9.5v5"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.5L3.5 9"/><path d="M3.5 4v5h5"/><path d="M4 13a8 8 0 0 0 14.6 4.5l1.9-2.5"/><path d="M20.5 20v-5h-5"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13"/><path d="M10 11v5.5M14 11v5.5"/>',
  login: '<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4"/><path d="M15 16.5 19.5 12 15 7.5M19.5 12H9"/>',
  userPlus: '<circle cx="10" cy="8" r="4"/><path d="M2.5 21c0-4 3.5-6.5 7.5-6.5 1.6 0 3 .4 4.3 1"/><path d="M18.5 14v7M15 17.5h7"/>',
  logout: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M9 16.5 4.5 12 9 7.5M4.5 12H15"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.7 8.5 2 12 2 12s3.6 7 10 7c1.8 0 3.4-.5 4.8-1.3"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5.5-6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5"/><path d="M4.5 19.5h15"/>',
  play: '<path d="M7 4.5v15l12.5-7.5L7 4.5Z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2.5"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  back: '<path d="M5 12h14M13 6l6 6-6 6"/>',          // right-pointing: "back" in a right-to-left page
  forward: '<path d="M19 12H5M11 6l-6 6 6 6"/>',      // left-pointing: "next" in a right-to-left page
  send: '<path d="M20.5 3.5 10 14"/><path d="M20.5 3.5 14 20.5l-4-6.5-6.5-4 17-6.5Z"/>',
  save: '<path d="M5 3.5h11l3.5 3.5v12.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M8 3.5V8h7V3.5M8 20.5v-6h8v6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  sparkles: '<path d="M12 3.5 13.8 9 19.5 11l-5.7 2-1.8 5.5-1.8-5.5L4.5 11l5.7-2L12 3.5Z"/><path d="M19 3v3.5M17.2 4.8h3.6"/>',
  shield: '<path d="M12 2.5 19.5 6v6c0 4.8-3.3 8.3-7.5 9.5C7.8 20.3 4.5 16.8 4.5 12V6L12 2.5Z"/><path d="m9 12 2 2 4-4"/>',
  shieldOff: '<path d="M12 2.5 19.5 6v6c0 4.8-3.3 8.3-7.5 9.5C7.8 20.3 4.5 16.8 4.5 12V6L12 2.5Z"/><path d="M9.5 9.5l5 5M14.5 9.5l-5 5"/>',
  unlock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 7.7-1.5"/>',
  telegram: '<path fill="currentColor" stroke="none" d="M21.9 4.3 18.7 19.4c-.2 1-.9 1.3-1.7.8l-4.7-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.8 8.8-7.9c.4-.3-.1-.5-.6-.2L6.6 13.3 2 11.9c-1-.3-1-1 .2-1.5L20.6 3.3c.8-.3 1.6.2 1.3 1Z"/>',
  bell: '<path d="M18 8.5a6 6 0 1 0-12 0c0 6.5-3 8.5-3 8.5h18s-3-2-3-8.5"/><path d="M13.7 20.5a2 2 0 0 1-3.4 0"/>',
  checks: '<path d="m2.5 12.5 4.5 4.5 9-10"/><path d="m12 16.5.5.5 9-10"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6.5 8-6.5s8 2.5 8 6.5"/>',
  game: '<rect x="2" y="6.5" width="20" height="11" rx="5.5"/><path d="M7 10v4M5 12h4"/><circle cx="15.5" cy="11" r=".9" fill="currentColor"/><circle cx="17.8" cy="13.2" r=".9" fill="currentColor"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
  heart: '<path d="M12 20s-7.5-4.6-9.2-9.4C1.6 7 4 4 7.2 4c2 0 3.6 1.2 4.8 3 1.2-1.8 2.8-3 4.8-3C20 4 22.4 7 21.2 10.6 19.5 15.4 12 20 12 20Z"/>',
  more: '<path d="m6 9 6 6 6-6"/>',
  bookmark: '<path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.5-6.5 4.5v-16a1 1 0 0 1 1-1Z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.5"/>',
  dot: '<circle cx="12" cy="12" r="3.5"/>',
};

/** First emoji/symbol of a label → icon. */
const EMOJI_ICON = {
  '🎯': 'target', '🧩': 'box', '🎁': 'gift', '🖼': 'image', '📷': 'camera', '🏪': 'store', '🛍': 'bag', '🛒': 'bag',
  '💬': 'chat', '💳': 'card', '💵': 'cash', '💰': 'cash', '📱': 'phone', '📞': 'phone', '🔄': 'refresh', '🗑': 'trash',
  '🚪': 'logout', '✏': 'edit', '📝': 'edit', '👁': 'eye', '🙈': 'eyeOff', '✓': 'check', '✔': 'check', '✅': 'checkCircle',
  '✕': 'x', '✖': 'x', '❌': 'x', '➕': 'plus', '+': 'plus', '⬇': 'download', '📥': 'download', '▶': 'play', '⏹': 'stop',
  '⛔': 'ban', '🚫': 'ban', '↩': 'undo', '→': 'back', '←': 'forward', '➤': 'send', '📤': 'send', '▲': 'up', '▼': 'down',
  '📦': 'box', '✨': 'sparkles', '🪄': 'sparkles', '🤖': 'sparkles', '⏳': 'sparkles', '🎮': 'game', '🔔': 'bell', '📍': 'pin',
  '❤': 'heart', '💜': 'heart', '🤍': 'heart', '🔖': 'bookmark', '👤': 'user', '🛡': 'shield', '🔓': 'unlock', '💾': 'save', 'ℹ': 'info',
};

/** Labels without an emoji: the first matching word picks the icon. */
const WORD_ICON = [
  [/Telegram/i, 'telegram'],
  [/سڕینەوە/, 'trash'],
  [/چوونەدەرەوە/, 'logout'],
  [/چوونەژوورەوە|بچۆرەژوورەوە/, 'login'],
  [/تۆمارکردن|هەژمار/, 'userPlus'],
  [/دەستکاری|گۆڕین/, 'edit'],
  [/پاشەکەوت/, 'save'],
  [/پەسەند|پشتڕاست|باشە|هەڵدەبژێرم|وەرگیرا|تەواو/, 'check'],
  [/ڕەتکردنەوە|داخستن|پاشگەزبوونەوە|هەڵوەشاندنەوە|لابردن/, 'x'],
  [/خوێندراو/, 'checks'],
  [/ناردن|بنێرە|بڵاوکردنەوە/, 'send'],
  [/نوێ|زیادکردن/, 'plus'],
  [/دروستکردن/, 'sparkles'],
  [/دووبارە|نوێکردنەوە/, 'refresh'],
  [/بەشداری|دەستپێبکە|دەستپێدەکات/, 'play'],
  [/بلۆک|ڕاگرتن/, 'ban'],
  [/کردنەوە/, 'unlock'],
  [/ئەدمین/, 'shield'],
  [/بینین|وردەکاری/, 'eye'],
  [/گەڕانەوە/, 'back'],
  [/بۆکس/, 'box'],
  [/فرۆشگا/, 'store'],
  [/چات/, 'chat'],
  [/زیاتر/, 'more'],
  [/پارە/, 'cash'],
];

const LEADING_SYMBOL = /^\s*((?:\p{Extended_Pictographic}|[+✓✕▲▼➤←→↩↪ℹ])(?:️|︎|‍\p{Extended_Pictographic})*)\s*/u;

function btnIconSvg(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${BTN_ICONS[name] || BTN_ICONS.dot}</svg>`;
}

/** Turns one `.btn` into icon + small label. Safe to call again: a button already done is left alone. */
function iconizeButton(btn) {
  if (btn.classList.contains('no-ic')) return;
  for (const c of btn.children) if (c.classList.contains('bi')) return;
  const doc = btn.ownerDocument;
  btn.classList.add('ic');

  // the first thing in the button: a spinner/icon it already has, or the start of its text
  const nodes = [...btn.childNodes];
  const lead = nodes.find(n => n.nodeType === 1 || (n.nodeType === 3 && n.nodeValue.trim()));
  let iconEl = doc.createElement('span');
  iconEl.className = 'bi';
  if (lead && lead.nodeType === 1 && (lead.nodeName.toLowerCase() === 'svg' || lead.classList.contains('spinner'))) {
    btn.insertBefore(iconEl, lead);
    iconEl.appendChild(lead);
  } else {
    // an emoji at the start of the label picks the icon (and is removed); otherwise a word does
    let name = null;
    if (lead && lead.nodeType === 3) {
      const m = LEADING_SYMBOL.exec(lead.nodeValue);
      if (m) {
        const sym = m[1].replace(/[\uFE0F\uFE0E]/g, '');
        name = EMOJI_ICON[sym] || EMOJI_ICON[[...sym][0]] || 'dot';
        lead.nodeValue = lead.nodeValue.slice(m[0].length);
      }
    }
    if (!name) {
      const text = btn.textContent || '';
      const hit = WORD_ICON.find(([re]) => re.test(text));
      name = hit ? hit[1] : 'dot';
    }
    iconEl.innerHTML = btnIconSvg(name);
    btn.insertBefore(iconEl, btn.firstChild);
  }

  // everything after the icon is the label
  const rest = [];
  for (let n = iconEl.nextSibling; n; n = n.nextSibling) rest.push(n);
  const hasLabel = rest.some(n => (n.nodeType === 3 && n.nodeValue.trim()) || n.nodeType === 1);
  if (!hasLabel) {
    rest.forEach(n => n.remove());
    btn.classList.add('ic-only');
    return;
  }
  const label = doc.createElement('span');
  label.className = 'bl';
  rest.forEach(n => label.appendChild(n));
  if (label.firstChild && label.firstChild.nodeType === 3) label.firstChild.nodeValue = label.firstChild.nodeValue.replace(/^\s+/, '');
  btn.appendChild(label);
}

/** Which buttons get an icon: all action buttons, plus the post and composer actions. */
const ICON_BUTTONS = '.btn, .post-actions > button, .composer-tools > button';
/** Every such button under `root` (a node, fragment or document). */
function iconizeTree(root) {
  if (!root) return;
  if (root.nodeType === 1 && root.matches(ICON_BUTTONS)) iconizeButton(root);
  if (root.querySelectorAll) root.querySelectorAll(ICON_BUTTONS).forEach(iconizeButton);
}

// Content put on the page any other way (modals, sheets, a button whose label is swapped while it
// works) is picked up here, before the browser paints it.
new MutationObserver(list => {
  for (const m of list) {
    m.addedNodes.forEach(n => { if (n.nodeType === 1) iconizeTree(n); });
    const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
    const btn = t && t.closest && t.closest(ICON_BUTTONS);
    if (btn) iconizeButton(btn);
  }
}).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
iconizeTree(document);
