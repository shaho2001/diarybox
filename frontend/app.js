/* ============ state ============ */
let state = {
  token: localStorage.getItem('diaribox_token') || null,
  theme: localStorage.getItem('diaribox_theme') || 'light',
  user: null,
  view: 'home',
  authMode: 'login', // 'login' | 'register'
  authError: '',
  authLoading: false,
  showPassword: false,
  quizStep: 0,
  quizAnswers: {},
  quizResults: null,
  builderSel: {},
  builderNotes: '',
  builderImageFile: null,
  sendToOther: false,
  recipient: { name: '', phone: '', address: '' },
  myOrders: [],
  notifications: [],
  unreadCount: 0,
  adminTab: 'requests',
  adminOrders: [],
  adminUsers: [],
  adminStats: null,
  adminQuestions: [],
  adminItems: [],
  adminTemplates: [],
  adminUserDetail: null,
  adminGameSettings: null,
  adminGameQuestions: [],
  adminGameSessions: [],
  catalogQuestions: null,
  catalogItems: null,
  catalogTemplates: null,
  feedTab: 'all',
  feedPosts: [],
  feedSavedPosts: [],
  feedPostedToday: false,
  feedComposerText: '',
  feedComposerImage: null,
  feedOpenComments: {},
  feedCommentDraft: {},
  gameSession: null,
  chatOpenOrderId: null,
  chatDraft: '',
  aiLoadingImageIdx: null,
  aiLoadingBuilderImage: false,
  aiLoadingBuilderSuggestion: false,
  builderAiImage: null,
  builderAiSuggestion: null,
  wishlist: [],
  wishlistIds: new Set(),
  myCodes: [],
  adminOrderSearch: '',
  adminUserSearch: '',
  gameHistory: [],
  feedHasMore: false,
  booting: true,
};

const API_BASE = (typeof window.API_BASE === 'string') ? window.API_BASE.replace(/\/$/, '') : 'http://localhost:4000';

/* ============ api helper ============ */
/**
 * Phone photos are often 3–10 MB. They are scaled down to at most 1600 px before upload, which makes
 * posting fast and every feed/store image load much faster. Anything that can't be shrunk is sent as is.
 */
async function shrinkImage(file, maxSide = 1600, quality = 0.84) {
  if (!(file instanceof File) || !/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 300 * 1024 || !window.createImageBitmap) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const toBlob = type => new Promise(r => c.toBlob(r, type, quality));
    // JPEG stays JPEG; PNG/WebP become WebP (keeps transparency) when the browser can encode it
    let blob = await toBlob(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp');
    if (!blob || (file.type !== 'image/jpeg' && blob.type !== 'image/webp')) return file;
    if (blob.size >= file.size) return file;
    const ext = blob.type === 'image/jpeg' ? '.jpg' : '.webp';
    return new File([blob], (file.name || 'image').replace(/\.[^.]+$/, '') + ext, { type: blob.type });
  } catch (e) { return file; }
}

async function api(path, { method = 'GET', body, isForm = false } = {}) {
  if (isForm && body instanceof FormData) {
    for (const [k, v] of Array.from(body.entries())) {
      if (v instanceof File) { const small = await shrinkImage(v); if (small !== v) body.set(k, small, small.name); }
    }
  }
  const headers = {};
  if (!isForm && body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  let res;
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method,
      headers,
      body: isForm ? body : body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new Error('پەیوەندی بە سێرڤەرەوە نەکرا. تکایە ئینتەرنێتەکەت بپشکنە.');
  }
  let data = {};
  try { data = await res.json(); } catch (e) { /* empty body */ }
  if (!res.ok) {
    // Expired / invalid session or blocked account: drop back to the login screen.
    if (state.token && (res.status === 401 || data.error === 'blocked') && !path.startsWith('/auth/login')) {
      logout(true);
    }
    if (data.error === 'email_required' && state.user && !state.user.needs_email) {
      state.user.needs_email = true;
      setTimeout(render, 0);
    }
    if (data.error === 'phone_required' && state.user && !state.user.needs_phone) {
      state.user.needs_phone = true;
      setTimeout(render, 0);
    }
    const err = new Error(data.message || 'هەڵەیەک ڕوویدا');
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

function toast(msg, kind = '') {
  const root = document.getElementById('toastRoot');
  root.querySelectorAll('.toast').forEach(t => t.remove()); // never stack toasts on top of each other
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.setAttribute('role', 'status');
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/** Absolute, attribute-safe URL for a file stored on the backend (/uploads/...). */
function fileUrl(p) {
  return p ? escapeHtml(`${API_BASE}${p}`) : '';
}
/** Parses both SQLite "YYYY-MM-DD HH:MM:SS" (UTC) and ISO strings. Safari-safe. */
function parseDate(s) {
  if (!s) return null;
  const str = String(s);
  const iso = str.includes('T') ? str : str.replace(' ', 'T') + 'Z';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}
function fmtDate(s) {
  const d = parseDate(s);
  return d ? d.toLocaleDateString('en-GB') : '';
}
function fmtDateTime(s) {
  const d = parseDate(s);
  return d ? `${d.toLocaleDateString('en-GB')} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : '';
}
function money(n) {
  return `${Number(n || 0).toLocaleString('en-US')} د.ع`;
}
const STATUS_TEXT = { pending: 'چاوەڕوانی پەسەندکردن', approved: 'پەسەندکرا', rejected: 'ڕەتکرایەوە', canceled: 'هەڵوەشێنرایەوە' };
function statusBadge(status) {
  return `<span class="badge ${escapeHtml(status)}">${STATUS_TEXT[status] || escapeHtml(status)}</span>`;
}
function avatarHtml(path, size = 28) {
  return path
    ? `<img src="${fileUrl(path)}" alt="" class="avatar" style="width:${size}px; height:${size}px;" loading="lazy">`
    : `<span class="avatar avatar-empty" style="width:${size}px; height:${size}px; font-size:${Math.round(size * 0.5)}px;">👤</span>`;
}

/** A person's photo or name. For an admin it opens that person's profile; for anyone else it is plain. */
function profileLink(userId, inner) {
  if (!userId || !state.user || state.user.role !== 'admin') return inner;
  const id = escapeHtml(userId);
  return `<span class="user-link" role="button" tabindex="0" title="بینینی پڕۆفایل" onclick="event.stopPropagation(); openUserDetail('${id}')" onkeydown="if(event.key==='Enter'){event.stopPropagation(); openUserDetail('${id}')}">${inner}</span>`;
}
/** Small photo + name of a person (clickable for admins). */
function personChip(userId, name, avatar, size = 22) {
  return profileLink(userId, `<span class="person-chip">${avatarHtml(avatar, size)}<b>${escapeHtml(name || '')}</b></span>`);
}

function giftSvg(color, size = 42) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none">
    <rect x="3" y="9" width="18" height="11" rx="1.5" fill="${color}" opacity="0.15"/>
    <rect x="3" y="9" width="18" height="11" rx="1.5" stroke="${color}" stroke-width="1.4"/>
    <rect x="3" y="6" width="18" height="4" rx="1" fill="${color}"/>
    <path d="M12 6V20" stroke="${color === '#fff' ? '#211C17' : '#fff'}" stroke-width="1.6"/>
    <path d="M12 6C12 6 9 2.5 7 3.5C5 4.5 6.5 6 12 6Z" fill="${color}"/>
    <path d="M12 6C12 6 15 2.5 17 3.5C19 4.5 17.5 6 12 6Z" fill="${color}"/>
  </svg>`;
}
function heroGiftSvg() {
  return `<svg class="gift" viewBox="0 0 160 160" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="hgBox" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFD27A"/><stop offset="1" stop-color="#F08A24"/></linearGradient>
      <linearGradient id="hgLid" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFE3A3"/><stop offset="1" stop-color="#F5A524"/></linearGradient>
      <linearGradient id="hgRib" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF7A7F"/><stop offset="1" stop-color="#D0313F"/></linearGradient>
    </defs>
    <ellipse cx="80" cy="146" rx="46" ry="7" fill="rgba(0,0,0,.18)"/>
    <rect x="30" y="66" width="100" height="74" rx="12" fill="url(#hgBox)"/>
    <rect x="30" y="66" width="100" height="14" fill="#000" opacity=".08"/>
    <rect x="22" y="46" width="116" height="28" rx="10" fill="url(#hgLid)"/>
    <rect x="71" y="46" width="18" height="94" fill="url(#hgRib)"/>
    <path d="M80 46c-6-16-30-30-40-20-8 8 4 20 40 20Z" fill="url(#hgRib)"/>
    <path d="M80 46c6-16 30-30 40-20 8 8-4 20-40 20Z" fill="url(#hgRib)"/>
    <circle cx="80" cy="44" r="7" fill="#C2283A"/>
    <rect x="36" y="50" width="30" height="5" rx="2.5" fill="#fff" opacity=".55"/>
  </svg>`;
}
const NAV_ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
  feed: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-5A8 8 0 1 1 21 12Z"/><path d="M8.5 11h7M8.5 14h4"/>',
  game: '<rect x="2" y="6.5" width="20" height="11" rx="5.5"/><path d="M7 10v4M5 12h4"/><circle cx="15.5" cy="11" r=".9" fill="currentColor"/><circle cx="17.8" cy="13.2" r=".9" fill="currentColor"/>',
  more: '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><circle cx="17" cy="17" r="3.5"/>',
  gift: '<rect x="3" y="8" width="18" height="4.5" rx="1.5"/><path d="M5 12.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7.5M12 8v13"/><path d="M12 8C10.5 5 7 3.5 6 5.2 5 7 8 8 12 8Zm0 0c1.5-3 5-4.5 6-2.8 1 1.8-2 2.8-6 2.8Z"/>',
  bell: '<path d="M18 8.5a6 6 0 1 0-12 0c0 6.5-3 8.5-3 8.5h18s-3-2-3-8.5"/><path d="M13.7 20.5a2 2 0 0 1-3.4 0"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6.5 8-6.5s8 2.5 8 6.5"/>',
  quiz: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>',
  build: '<path d="M21 8 12 3 3 8l9 5 9-5Z"/><path d="M3 8v8l9 5 9-5V8M12 13v8"/>',
  store: '<path d="M4 9.5 5.5 4h13L20 9.5"/><path d="M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M5 11.5V20h14v-8.5M10 20v-5h4v5"/>',
  admin: '<path d="M12 2.5 19.5 6v6c0 4.8-3.3 8.3-7.5 9.5C7.8 20.3 4.5 16.8 4.5 12V6L12 2.5Z"/><path d="m9 12 2 2 4-4"/>',
};
function navIcon(name) {
  return `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NAV_ICONS[name] || ''}</svg>`;
}
function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('diaribox_theme', state.theme);
  syncThemeColor();
}
function syncThemeColor() {
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', state.theme === 'dark' ? '#0D0A19' : '#FBF8F5');
}

/* ============ nav / view ============ */
/* ---------- going back: the page's back button and the phone's own back button ---------- */
const navStack = [];   // the pages before this one
function pushNavEntry() { try { history.pushState({ db: navStack.length }, ''); } catch (e) { /* ignore */ } }
function setView(v, opts = {}) {
  closeSheet();
  if (!opts.back && v !== state.view && state.user) {
    navStack.push({ view: state.view, storeId: state.storeId });
    if (navStack.length > 40) navStack.shift();
    pushNavEntry();
  }
  state.view = v;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (v === 'notifications') { loadMyOrders(); loadNotifications(); }
  if (v === 'feed') loadFeed();
  if (v === 'admin') loadAdminData();
  if (v === 'home') { state.feedTab = 'all'; loadGameState(); loadFeed(); }
  if (v === 'stores') { loadStores(); loadMyCodes(); }
  if (v === 'store') { loadStorePage(); loadMyCodes(); }
  if (v === 'myStore') loadMyStore();
  if (v === 'builder') { refreshCart(); loadWishlist(); }
  if (v === 'profile') { loadWishlist(); loadMyCodes(); }
  if (v === 'game') { loadGameState(); loadGameHistory(); startGamePolling(); } else { stopGamePolling(); }
}

/** One step back: a quiz question, the quiz itself, or the previous page (home when there is none). */
function goBack(fromPhone) {
  if (state.view === 'quiz' && state.quizStep > 0) { state.quizStep--; render(); if (fromPhone) pushNavEntry(); return; }
  if (state.view === 'quizResult') { state.view = 'quiz'; render(); if (fromPhone) pushNavEntry(); return; }
  // let the browser step back too, so its history and ours stay in step (popstate comes back here)
  if (!fromPhone && navStack.length && history.state && history.state.db) { history.back(); return; }
  const prev = navStack.pop() || { view: 'home' };
  if (prev.view === 'store' && prev.storeId && prev.storeId !== state.storeId) { state.storeId = prev.storeId; state.storePage = null; }
  setView(prev.view === state.view && prev.view !== 'home' ? 'home' : prev.view, { back: true });
}
window.addEventListener('popstate', () => {
  // the phone's back button first closes what is open on top of the page
  const modal = document.querySelector('#modalRoot .modal-bg');
  const sheet = document.querySelector('#sheetRoot .sheet-bg');
  if (modal || sheet) { if (modal) closeModal(); else closeSheet(); pushNavEntry(); return; }
  if (!state.user || state.user.needs_email || state.user.needs_phone) return;
  if (state.phoneChange) { cancelPhoneChange(); pushNavEntry(); return; }
  goBack(true);
});
function backBar() {
  return `<div class="page-back"><button type="button" class="btn ghost small" onclick="goBack()" aria-label="گەڕانەوە بۆ پەڕەی پێشوو">گەڕانەوە</button></div>`;
}

function render() {
  document.documentElement.setAttribute('data-theme', state.theme);
  renderHeader();
  renderNav();
  const app = document.getElementById('app');
  if (state.booting) {
    app.innerHTML = `<div class="boot"><span class="spinner dark"></span></div>`;
    return;
  }
  if (!state.user) {
    state._renderedKey = 'auth';
    app.classList.remove('no-anim');
    app.innerHTML = renderAuth();
    mountSocialButtons();
    return;
  }
  // A new account first proves its email address (a mailed code), then its phone number.
  if (state.user.needs_email) {
    const fresh = state._renderedKey !== 'email';
    state._renderedKey = 'email';
    app.classList.toggle('no-anim', !fresh);
    app.innerHTML = renderEmailStep();
    mountEmailStep();
    return;
  }
  // First sign-in (or changing the number): the one-time phone step comes before anything else.
  if (state.user.needs_phone || state.phoneChange) {
    const fresh = state._renderedKey !== 'phone';
    state._renderedKey = 'phone';
    app.classList.toggle('no-anim', !fresh);
    app.innerHTML = renderPhoneStep();
    mountPhoneStep();
    return;
  }
  if (state.view === 'admin' && state.user.role !== 'admin') state.view = 'home';
  let html;
  switch (state.view) {
    case 'home': html = renderHome(); break;
    case 'quiz': html = renderQuiz(); break;
    case 'quizResult': html = renderQuizResult(); break;
    case 'builder': html = renderBuilder(); break;
    case 'profile': html = renderProfile(); break;
    case 'notifications': html = renderNotifications(); break;
    case 'feed': html = renderFeed(); break;
    case 'game': html = renderGame(); break;
    case 'admin': html = renderAdmin(); break;
    case 'stores': html = renderStores(); break;
    case 'store': html = renderStorePage(); break;
    case 'myStore': html = renderMyStore(); break;
    default: html = renderHome();
  }
  if (state.view !== 'home') html = backBar() + html;   // every page but the first one has a way back
  const key = `${state.view}`;
  const changed = state._renderedKey !== key;
  state._renderedKey = key;
  app.classList.toggle('no-anim', !changed);
  const wrapped = `<div class="${changed ? 'view-enter' : ''}">${html}</div>`;
  // A new screen is built fresh; a refresh of the same screen is patched in place, so images don't
  // reload, nothing flickers, and scroll position, focus and half-typed text are kept.
  if (changed || !app.firstElementChild) app.innerHTML = wrapped;
  else morphHtml(app, wrapped);
  setupReveal(changed);
  if (state.view === 'home') watchFeedMore();
}

/* ---------- in-place DOM updates ---------- */
/** Sets an element's content, touching the DOM only where something changed. */
function setHtml(el, html) {
  if (el._html === html) return;
  if (el._html === undefined || !html) el.innerHTML = html; else morphHtml(el, html);
  el._html = html;
}
const morphTpl = document.createElement('template');
function morphHtml(container, html) {
  morphTpl.innerHTML = html;
  if (typeof iconizeTree === 'function') iconizeTree(morphTpl.content);   // same shape as the live buttons (btnicons.js)
  morphChildren(container, morphTpl.content);
}
function nodeKey(n) { return n.nodeType === 1 ? (n.getAttribute('data-key') || n.id || null) : null; }
function sameNode(a, b) { return a.nodeType === b.nodeType && a.nodeName === b.nodeName && nodeKey(a) === nodeKey(b); }
function morphChildren(from, to) {
  let f = from.firstChild;
  let t = to.firstChild;
  while (t) {
    const nextT = t.nextSibling;
    if (!f) { from.appendChild(t); t = nextT; continue; }
    if (sameNode(f, t)) { morphNode(f, t); f = f.nextSibling; t = nextT; continue; }
    const key = nodeKey(t);
    let match = null;
    if (key) for (let c = f.nextSibling; c; c = c.nextSibling) { if (nodeKey(c) === key && c.nodeName === t.nodeName) { match = c; break; } }
    if (match) { from.insertBefore(match, f); morphNode(match, t); }
    else from.insertBefore(t, f);
    t = nextT;
  }
  while (f) { const n = f.nextSibling; from.removeChild(f); f = n; }
}
function morphNode(f, t) {
  if (f.nodeType !== 1) { if (f.nodeValue !== t.nodeValue) f.nodeValue = t.nodeValue; return; }
  // unchanged parts (most of the page on a refresh) are skipped in one fast native check;
  // form fields are always looked at, since their typed value isn't part of that check
  if (!f.querySelector('input, textarea, select') && f.nodeName !== 'INPUT' && f.nodeName !== 'TEXTAREA' && f.isEqualNode(t)) return;
  for (const a of Array.from(f.attributes)) if (!t.hasAttribute(a.name)) f.removeAttribute(a.name);
  for (const a of Array.from(t.attributes)) if (f.getAttribute(a.name) !== a.value) f.setAttribute(a.name, a.value);
  const tag = f.nodeName;
  const focused = f === document.activeElement;
  if (tag === 'INPUT') {
    if (f.type === 'file') return;                       // keeps the chosen file
    if (!focused && f.value !== t.value) f.value = t.value;
    if (f.checked !== t.checked) f.checked = t.checked;
    return;
  }
  if (tag === 'TEXTAREA') { if (!focused && f.value !== t.value) f.value = t.value; return; }
  morphChildren(f, t);
  if (tag === 'SELECT' && !focused && f.value !== t.value) f.value = t.value;
}

/** Fades sections in as they scroll into view (only on a fresh screen, not on data refreshes). */
let revealObserver = null;
function setupReveal(fresh) {
  const els = document.querySelectorAll('#app .reveal:not(.in)');
  if (!fresh || !('IntersectionObserver' in window)) { els.forEach(el => el.classList.add('in')); return; }
  if (!revealObserver) {
    revealObserver = new IntersectionObserver(entries => entries.forEach(en => {
      if (en.isIntersecting) { en.target.classList.add('in'); revealObserver.unobserve(en.target); }
    }), { rootMargin: '0px 0px -8% 0px' });
  }
  els.forEach(el => revealObserver.observe(el));
}

function renderHeader() {
  const authArea = document.getElementById('authArea');
  if (!state.user) { setHtml(authArea, ''); return; }
  const n = state.unreadCount;
  setHtml(authArea, `
    <button type="button" class="icon-btn" onclick="setView('notifications')" aria-label="ئاگەداری و داواکاریەکان${n ? ` (${n})` : ''}" title="ئاگەداری و داواکاریەکان">
      ${navIcon('bell')}${n > 0 ? `<span class="hdr-count num">${n > 99 ? '99+' : n}</span>` : ''}
    </button>
    <button type="button" class="icon-btn avatar-btn" onclick="setView('profile')" aria-label="پڕۆفایل" title="${escapeHtml(state.user.name)}">
      ${avatarHtml(state.user.avatar_path, 38)}
    </button>`);
}

const DOCK_VIEWS = ['home', 'stores', 'store', 'game'];
const CREATE_VIEWS = ['quiz', 'quizResult', 'builder'];
function renderNav() {
  const bar = document.getElementById('bottomNav');
  if (!state.user || state.user.needs_email || state.user.needs_phone || state.phoneChange) { setHtml(bar, ''); bar.style.display = 'none'; return; }
  bar.style.display = '';
  bar.className = 'bottom-nav';
  const gameLive = state.gameSession && state.gameSession.status === 'live';
  const moreActive = !DOCK_VIEWS.includes(state.view) && !CREATE_VIEWS.includes(state.view);
  const item = (v, icon, label, action, active, extra = '') => `
    <button type="button" class="bn-item ${active ? 'active' : ''}" aria-label="${label}" ${active ? 'aria-current="page"' : ''} onclick="${action}">
      ${active ? '<div class="bn-pill"></div>' : ''}${navIcon(icon)}${extra}<span>${label}</span>
    </button>`;
  setHtml(bar, [
    item('home', 'home', 'سەرەکی', "setView('home')", state.view === 'home'),
    item('stores', 'store', 'فرۆشگاکان', "setView('stores')", state.view === 'stores' || state.view === 'store'),
    `<button type="button" class="bn-fab ${CREATE_VIEWS.includes(state.view) ? 'active' : ''}" aria-label="دیاری نوێ" onclick="openCreateSheet()">${navIcon('gift')}</button>`,
    item('game', 'game', 'یاری', "setView('game')", state.view === 'game', gameLive ? '<div class="bell-dot"></div>' : ''),
    item('more', 'more', 'زیاتر', 'openMoreSheet()', moreActive),
  ].join(''));
}

/* ---------- bottom sheets ---------- */
function openSheet(html, label) {
  const root = document.getElementById('sheetRoot');
  root.innerHTML = `<div class="sheet-bg" onclick="if(event.target===this) closeSheet()">
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${label}">${html}</div></div>`;
  document.body.style.overflow = 'hidden';
}
function closeSheet() {
  const root = document.getElementById('sheetRoot');
  if (root && root.firstChild) root.innerHTML = '';
  document.body.style.overflow = '';
}
function sheetGo(action) { closeSheet(); action(); }

function openCreateSheet() {
  const wl = state.wishlist || [];
  openSheet(`
    <div class="sheet-title">🎁 دیاریەکی نوێ</div>
    <div class="create-grid">
      <button type="button" class="create-card" onclick="sheetGo(startQuiz)">
        <span class="ti t-gold" style="background:var(--grad-warm)">🎯</span>
        <span><b>دیاری بۆم بدۆزەرەوە</b><small>چەند پرسیارێکی خێرا وەڵام بدەرەوە، باشترین پێشنیارەکان وەردەگریت.</small></span>
      </button>
      <button type="button" class="create-card" onclick="sheetGo(() => setView('builder'))">
        <span class="ti" style="background:var(--grad-primary)">🧩</span>
        <span><b>بۆکسی خۆم دروست دەکەم</b><small>خۆت ئایتمەکان هەڵبژێرە و بۆ هەر کەسێک بینێرە.</small></span>
      </button>
      <button type="button" class="create-card" onclick="sheetGo(() => setView('stores'))">
        <span class="ti" style="background:linear-gradient(135deg,#1FB5A8,#138A86)">🏪</span>
        <span><b>کڕین لە فرۆشگاکانەوە</b><small>کاڵا لە چەند فرۆشگایەک هەڵبژێرە؛ ئێمە کۆیان دەکەینەوە و دەیانکەین بە بۆکسی دیاری.</small></span>
      </button>
      ${wl.length ? `<button type="button" class="create-card" onclick="sheetGo(() => setView('profile'))">
        <span class="ti" style="background:var(--grad-rose)">❤️</span>
        <span><b>لە دڵخوازەکانمەوە</b><small>${wl.length} بۆکسی پاشەکەوتکراوت هەیە.</small></span>
      </button>` : ''}
    </div>`, 'دیاری نوێ');
}

function openMoreSheet() {
  const n = state.unreadCount;
  const dark = state.theme === 'dark';
  const canInstall = !isStandalone();
  const tile = (cls, icon, label, action, extra = '') =>
    `<button type="button" class="sheet-tile ${cls.includes('danger') ? 'danger' : ''}" onclick="${action}"><span class="ti ${cls}">${icon}</span>${label}${extra}</button>`;
  openSheet(`
    <div class="sheet-title">${escapeHtml(state.user.name)}</div>
    <div class="sheet-grid">
      ${tile('t-indigo', '📦', 'داواکاری و ئاگەداری', "setView('notifications')", n ? `<span class="tile-badge num">${n > 99 ? '99+' : n}</span>` : '')}
      ${tile('t-teal', '👤', 'پڕۆفایل', "setView('profile')")}
      ${tile('t-gold', '🏪', 'فرۆشگاکەم', "setView('myStore')")}
      ${tile('t-rose', '💬', 'کۆمەڵگا', "setView('feed')")}
      ${state.user.role === 'admin' ? tile('t-green', '🛡️', 'بەڕێوەبردن', "setView('admin')") : ''}
      ${tile('t-slate', dark ? '☀️' : '🌙', dark ? 'ڕووکاری ڕوون' : 'ڕووکاری تاریک', 'sheetGo(toggleTheme)')}
      ${canInstall ? tile('t-indigo', '📲', 'دامەزراندنی ئەپ', 'sheetGo(installApp)') : ''}
      ${tile('t-rose danger', '🚪', 'چوونەدەرەوە', 'sheetGo(() => logout())')}
    </div>
    <div class="auth-legal" style="margin-top:12px;"><a href="/privacy.html" target="_blank" rel="noopener">سیاسەتی تایبەتمەندی</a> · <a href="/terms.html" target="_blank" rel="noopener">مەرجەکانی بەکارهێنان</a></div>`, 'زیاتر');
}

/* ============ auth ============ */
function switchAuthMode(m) { state.authMode = m; state.authError = ''; render(); }
function toggleShowPassword() { state.showPassword = !state.showPassword; render(); const inp = document.getElementById('au-password'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } }

const AUTH_ICONS = {
  user: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>`,
  mail: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>`,
  phone: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"/></svg>`,
  pin: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/></svg>`,
  lock: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="9" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`,
  eye: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>`,
  eyeOff: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M6.6 6.7C4 8.3 1.5 12 1.5 12s3.5 7 10.5 7c1.8 0 3.4-.45 4.7-1.1M17.9 17.9C20.3 16.2 22.5 12 22.5 12s-1.6-3.2-4.6-5.2A12 12 0 0 0 12 5c-.7 0-1.4.06-2 .17"/></svg>`,
};
function inputIconField({ id, type, icon, placeholder, withToggle }) {
  const t = withToggle && state.showPassword ? 'text' : type;
  const autocomplete = { 'au-name': 'name', 'au-email': 'email', 'au-phone': 'tel', 'au-address': 'street-address' }[id]
    || (state.authMode === 'login' ? 'current-password' : 'new-password');
  const prev = document.getElementById(id); // keep typed values across re-renders (e.g. after an error)
  const value = prev ? prev.value : '';
  return `<div class="input-icon-wrap">
    <span class="input-icon">${AUTH_ICONS[icon]}</span>
    <input type="${t}" id="${id}"${type === 'email' || type === 'password' ? ' dir="ltr" class="ltr-field"' : ''} placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="${autocomplete}" value="${escapeHtml(value)}"
      onkeydown="if(event.key==='Enter'){ ${state.authMode === 'login' ? 'doLogin()' : 'doRegister()'} }">
    ${withToggle ? `<span class="input-icon input-icon-toggle" role="button" aria-label="پیشاندانی وشەی نهێنی" onclick="toggleShowPassword()">${AUTH_ICONS[state.showPassword ? 'eyeOff' : 'eye']}</span>` : ''}
  </div>`;
}

function renderAuth() {
  // with Google on, accounts are made only through Google: the email form is only for signing in to an old account
  const googleOnly = state.providers.emailSignup === false;
  if (googleOnly) state.authMode = 'login';
  const isLogin = state.authMode === 'login';
  return `
  <div class="auth-shell">
    <div class="auth-visual">
      <div class="blob blob-1"></div>
      <div class="blob blob-2"></div>
      <div class="auth-visual-inner">
        <div class="brand-seal" style="width:60px; height:60px; border-radius:20px; margin-bottom:18px;">${brandGlyph()}</div>
        <h2 style="font-size:26px; font-weight:800; margin:0 0 10px; color:#fff;">دیاری بۆکس</h2>
        <p style="color:rgba(255,255,255,.8); font-size:14px; line-height:1.9; margin:0 0 22px;">دیاریەکی جیاواز، هەر جارێک. بچۆرەژوورەوە بۆ بەردەوامبوون لە گەشتی دیاریەکانت.</p>
        <ul class="auth-points">
          <li>✓ دۆزینەوەی دیاری گونجاو بە یارمەتی پرسیار</li>
          <li>✓ دروستکردنی بۆکسی تایبەت بە خۆت</li>
          <li>✓ شوێنپێی ڕوونی داواکاری، هەنگاو بە هەنگاو</li>
          <li>✓ پارەدانی ئاسان: FIB، کارت یان کاش</li>
        </ul>
      </div>
    </div>
    <div class="auth-form-panel">
      ${hasSocial() ? renderSocialAuth() : ''}
      ${!hasSocial() || state.showEmailAuth ? `
      ${googleOnly ? '' : `<div class="auth-tabs">
        <div class="auth-tab ${isLogin ? 'active' : ''}" onclick="switchAuthMode('login')">چوونەژوورەوە</div>
        <div class="auth-tab ${!isLogin ? 'active' : ''}" onclick="switchAuthMode('register')">هەژمارێکی نوێ</div>
      </div>`}
      <div class="auth-fields">
        ${!isLogin ? inputIconField({ id: 'au-name', type: 'text', icon: 'user', placeholder: 'ناوی تەواو' }) : ''}
        ${inputIconField({ id: 'au-email', type: 'email', icon: 'mail', placeholder: 'ئیمەیل' })}
        ${!isLogin ? inputIconField({ id: 'au-phone', type: 'tel', icon: 'phone', placeholder: 'ژمارەی مۆبایل' }) : ''}
        ${!isLogin ? inputIconField({ id: 'au-address', type: 'text', icon: 'pin', placeholder: 'ناونیشان' }) : ''}
        ${inputIconField({ id: 'au-password', type: 'password', icon: 'lock', placeholder: 'وشەی نهێنی', withToggle: true })}
        ${state.authError ? `<div class="auth-error-banner">⚠️ ${escapeHtml(state.authError)}</div>` : ''}
        <button class="btn block" style="margin-top:6px;" ${state.authLoading ? 'disabled' : ''} onclick="${isLogin ? 'doLogin()' : 'doRegister()'}">
          ${state.authLoading ? `<span class="spinner"></span> تکایە چاوەڕێبە...` : (isLogin ? 'چوونەژوورەوە' : 'دروستکردنی هەژمار')}
        </button>
      </div>
      ${googleOnly ? '' : `<div class="auth-switch">
        ${isLogin ? `هەژمارت نییە؟ <a onclick="switchAuthMode('register')">هەژمارێکی نوێ دروست بکە</a>` : `هەژمارت هەیە؟ <a onclick="switchAuthMode('login')">بچۆرەژوورەوە</a>`}
      </div>`}` : ''}
      <div class="auth-legal">بە بەردەوامبوون، ڕازی دەبیت بە <a href="/terms.html" target="_blank" rel="noopener">مەرجەکانی بەکارهێنان</a> و <a href="/privacy.html" target="_blank" rel="noopener">سیاسەتی تایبەتمەندی</a>.</div>
    </div>
  </div>`;
}

async function doRegister() {
  const name = document.getElementById('au-name').value.trim();
  const email = document.getElementById('au-email').value.trim();
  const phone = document.getElementById('au-phone').value.trim();
  const address = document.getElementById('au-address').value.trim();
  const password = document.getElementById('au-password').value;
  if (!name || !email || !password) { state.authError = 'تکایە هەموو خانە پێویستەکان پڕبکەرەوە.'; render(); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { state.authError = 'ئیمەیلەکە دروست نییە.'; render(); return; }
  if (password.length < 8) { state.authError = 'وشەی نهێنی پێویستە لانیکەم ٨ پیت بێت.'; render(); return; }
  state.authLoading = true; state.authError = ''; render();
  try {
    const data = await api('/auth/register', { method: 'POST', body: { name, email, password, phone, address } });
    if (data.emailCode && typeof noteEmailCodeSent === 'function') noteEmailCodeSent(data.emailCode);
    finishLogin(data);
  } catch (e) { state.authError = e.message; }
  state.authLoading = false; render();
}

async function doLogin() {
  const email = document.getElementById('au-email').value.trim();
  const password = document.getElementById('au-password').value;
  if (!email || !password) { state.authError = 'تکایە ئیمەیل و وشەی نهێنی بنووسە.'; render(); return; }
  state.authLoading = true; state.authError = ''; render();
  try {
    const data = await api('/auth/login', { method: 'POST', body: { email, password } });
    finishLogin(data);
  } catch (e) { state.authError = e.message; }
  state.authLoading = false; render();
}

function finishLogin(data) {
  state.token = data.token;
  state.user = data.user;
  localStorage.setItem('diaribox_token', data.token);
  state.authError = '';
  state.view = 'home';
  render();
  toast(`بەخێربێیتەوە، ${data.user.name}`);
  refreshUnreadCount();
  startNotifPolling();
  loadGameState();
  loadWishlist();
}

function logout(expired = false) {
  navStack.length = 0;
  try { localStorage.removeItem(BOOT_CACHE); localStorage.removeItem(FEED_CACHE); } catch (e) { /* ignore */ }
  stopNotifPolling();
  stopGamePolling();
  stopChatPolling();
  closeModal();
  state.token = null;
  state.user = null;
  state.notifications = []; state.unreadCount = 0; state.myOrders = [];
  state.wishlist = []; state.wishlistIds = new Set(); state.myCodes = [];
  state.adminOrders = []; state.adminUsers = [];
  localStorage.removeItem('diaribox_token');
  if (state.emailStep) state.emailStep = { requested: false, sentTo: '', devCode: null, resendAt: 0, error: '', loading: false, info: '' };
  state.view = 'home';
  state.authMode = 'login';
  render();
  if (expired) toast('دانیشتنەکەت بەسەرچووە، تکایە دووبارە بچۆرەژوورەوە.');
}

async function tryRestoreSession() {
  if (!state.token) return;
  try {
    const data = await api('/auth/me');
    state.user = data.user;
  } catch (e) {
    // Only forget the token if the server actually rejected it (not on a network hiccup).
    if (e.status === 401 || e.status === 403) {
      state.token = null;
      localStorage.removeItem('diaribox_token');
    }
  }
}

/* ============ HOME ============ */
const DEFAULT_TEMPLATES = [
  { name: 'بۆکسی زەماوەندی زێڕین', price_label: '75,000 - 120,000', color_hex: '#C79A4B', items: [] },
  { name: 'بۆکسی دایکی خۆشەویست', price_label: '40,000 - 65,000', color_hex: '#A63D40', items: [] },
  { name: 'بۆکسی هاوڕێیەتی', price_label: '20,000 - 35,000', color_hex: '#254235', items: [] },
  { name: 'بۆکسی سوپاسگوزاری کار', price_label: '30,000 - 50,000', color_hex: '#8F8676', items: [] },
];

async function loadCatalog() {
  try {
    const [q, i, t] = await Promise.all([api('/catalog/questions'), api('/catalog/items'), api('/catalog/templates')]);
    state.catalogQuestions = q.questions;
    state.catalogItems = i.items;
    state.catalogTemplates = t.templates;
  } catch (e) { /* keep defaults on failure */ }
}
function featuredTemplates() { return (state.catalogTemplates && state.catalogTemplates.length) ? state.catalogTemplates : DEFAULT_TEMPLATES; }
function builderItems() { return (state.catalogItems && state.catalogItems.length) ? state.catalogItems : []; }

function renderHome() {
  const first = escapeHtml((state.user && state.user.name || '').split(' ')[0]);
  return `
  <div class="home-col">
  <div id="gameBanner">${gameBannerHtml()}</div>
  <section class="hero-card hero-compact">
    <span class="confetti cf1"></span><span class="confetti cf3"></span>
    <div class="hc-top">
      <div class="hc-text">
        <div class="hc-hello">✨ ${first ? `سڵاو ${first}` : 'بەخێربێیت'}</div>
        <h1 class="hc-title">دیاریەک کە <span class="accent">لەبیر ناچێتەوە</span></h1>
      </div>
      <div class="hc-art">${heroGiftSvg()}</div>
    </div>
    <div class="hc-actions">
      <button class="btn gold small" onclick="startQuiz()">🎯 دیاری بۆم بدۆزەرەوە</button>
      <button class="btn glass small" onclick="setView('builder')">🧩 بۆکسی خۆم</button>
    </div>
  </section>
  ${renderHomeFeed()}
  </div>`;
}

/** Home is a social feed: a Facebook-style composer, then the community posts (endless scroll). */
function renderHomeFeed() {
  const posts = state.feedPosts || [];
  const me = state.user || {};
  return `
  <div class="feed-head"><h2>📰 کۆمەڵگا</h2><button type="button" class="link-btn" onclick="state.feedTab='saved'; setView('feed')">🔖 هەڵگیراوەکانم</button></div>
  ${renderComposer(me)}
  ${!state.feedLoaded ? `<div class="post-skeleton"></div><div class="post-skeleton"></div>` :
    posts.length === 0 ? `<div class="empty" style="padding:26px 20px;">هێشتا هیچ پۆستێک نییە. یەکەم کەس بە کە پۆست دەکات! ✍️</div>` : `
  <div class="feed-list">${posts.map(p => renderPostCard(p)).join('')}</div>
  ${state.feedHasMore ? `<div id="feedMore" class="feed-more"><button class="btn ghost small" onclick="loadMorePosts()">پۆستی زیاتر</button></div>` : `<div class="feed-end">🎁 هەموو پۆستەکانت بینی</div>`}`}`;
}

function renderComposer(me) {
  if (state.feedPostedToday) {
    return `<div class="composer done">${avatarHtml(me.avatar_path, 40)}<span>✅ ئەمڕۆ پۆستی خۆتت نارد — سبەینێ دەتوانیت پۆستێکی نوێ بنێریت.</span></div>`;
  }
  if (!state.composerOpen) {
    return `
    <div class="composer">
      <div class="composer-row">
        ${avatarHtml(me.avatar_path, 40)}
        <button type="button" class="composer-fake" onclick="openComposer()">چی لە دڵتدایە، ${escapeHtml((me.name || '').split(' ')[0])}؟</button>
      </div>
      <div class="composer-tools">
        <button type="button" onclick="openComposer(true)">🖼️ وێنە</button>
        <button type="button" onclick="openComposer()">🎁 بیرۆکەی دیاری</button>
      </div>
    </div>`;
  }
  return `
  <div class="composer open">
    <div class="composer-row">${avatarHtml(me.avatar_path, 40)}<b>${escapeHtml(me.name || '')}</b></div>
    <textarea id="feedText" maxlength="1000" placeholder="بیرۆکە یان بۆکسی دڵخوازت بنووسە..." oninput="state.feedComposerText=this.value; const c=document.getElementById('feedCount'); if(c) c.textContent=this.value.length;">${escapeHtml(state.feedComposerText)}</textarea>
    <div id="composerPreview">${state.feedComposerPreview ? `<img src="${escapeHtml(state.feedComposerPreview)}" alt="" class="composer-img">` : ''}</div>
    <div class="composer-foot">
      <label class="btn ghost small" style="cursor:pointer;">🖼️ وێنە<input type="file" id="feedImageInput" accept="image/jpeg,image/png,image/webp,image/gif" hidden onchange="onFeedImage(this)"></label>
      <span class="meta"><span id="feedCount" class="num">${state.feedComposerText.length}</span>/1000 · یەک پۆست لە ڕۆژێکدا</span>
      <span style="display:flex; gap:8px;">
        <button class="btn ghost small" onclick="closeComposer()">پاشگەزبوونەوە</button>
        <button class="btn small" id="postBtn" onclick="submitPost()">بڵاوکردنەوە</button>
      </span>
    </div>
  </div>`;
}
function openComposer(pickImage) {
  state.composerOpen = true;
  render();
  const t = document.getElementById('feedText');
  if (pickImage) { const i = document.getElementById('feedImageInput'); if (i) i.click(); }
  else if (t) t.focus();
}
function closeComposer() {
  state.composerOpen = false; state.feedComposerText = ''; state.feedComposerImage = null; state.feedComposerPreview = null;
  render();
}

/** Loads the next page when the bottom of the home feed scrolls into view. */
let feedMoreObserver = null;
let feedMoreBusy = false;
function watchFeedMore() {
  const el = document.getElementById('feedMore');
  if (!el || !('IntersectionObserver' in window)) return;
  if (!feedMoreObserver) {
    feedMoreObserver = new IntersectionObserver(async entries => {
      if (!entries.some(e => e.isIntersecting) || feedMoreBusy || state.view !== 'home') return;
      feedMoreBusy = true;
      try { await loadMorePosts(); } finally { feedMoreBusy = false; }
    }, { rootMargin: '600px 0px' });
  }
  feedMoreObserver.disconnect();
  feedMoreObserver.observe(el);
}

function brandGlyph() {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NAV_ICONS.gift}</svg>`;
}

async function loadWishlist() {
  if (!state.user) return;
  try {
    const data = await api('/wishlist');
    state.wishlist = data.wishlist;
    state.wishlistIds = new Set(data.ids);
    if (state.view === 'builder' || state.view === 'profile') render();
  } catch (e) { /* silent */ }
}

async function toggleWishlist(templateId) {
  const saved = state.wishlistIds.has(templateId);
  // flip the heart at once, then tell the server
  if (saved) state.wishlistIds.delete(templateId); else state.wishlistIds.add(templateId);
  render();
  toast(saved ? 'لابرا لە دڵخوازەکانت' : 'زیادکرا بۆ دڵخوازەکانت 💛');
  try {
    if (saved) await api(`/wishlist/${encodeURIComponent(templateId)}`, { method: 'DELETE' });
    else await api('/wishlist', { method: 'POST', body: { templateId } });
  } catch (e) {
    if (saved) state.wishlistIds.add(templateId); else state.wishlistIds.delete(templateId);
    render();
    toast(e.message, 'error');
  }
  loadWishlist();
}

function startFromTemplate(t) {
  state.builderSel = {};
  (t.items || []).forEach(it => { state.builderSel[it.id] = true; });
  // no note: a note would send the paid order to manual review
  state.builderNotes = '';
  setView('builder');
  toast('ئایتمەکانی ئەم نموونەیە خۆکارانە هەڵبژێردران، دەتوانیت بیانگۆڕیت');
}
/** Popular ready-made boxes: a quick start for the builder (❤️ saves one to the wishlist). */
function renderTemplateRow() {
  const templates = featuredTemplates();
  if (!templates.length) return '';
  return `
  <div class="tpl-strip-head"><b>⚡ دەستپێکی خێرا — بۆکسە بەناوبانگەکان</b><span class="meta">یەکێک هەڵبژێرە یان 🤍 دابگرە بۆ پاشەکەوتکردن</span></div>
  <div class="scroll-row tpl-strip">
    ${templates.map((t, i) => {
      const saved = t.id && state.wishlistIds.has(t.id);
      const c = /^#[0-9a-fA-F]{6}$/.test(t.color_hex || '') ? t.color_hex : '#7B4DFF';
      return `
      <div class="tpl-card" onclick="quickStartTemplate(${i})">
        ${t.id && state.user ? `<button type="button" class="heart-btn ${saved ? 'on' : ''}" title="${saved ? 'لابردن لە دڵخوازەکان' : 'زیادکردن بۆ دڵخوازەکان'}" aria-label="دڵخواز" onclick="event.stopPropagation(); toggleWishlist('${escapeHtml(t.id)}')">${saved ? '❤️' : '🤍'}</button>` : ''}
        <div class="tpl-art" style="background:linear-gradient(135deg, color-mix(in srgb, ${c} 30%, var(--surface)), color-mix(in srgb, ${c} 8%, var(--surface)));">${giftSvg(c, 48)}</div>
        <h4>${escapeHtml(t.name)}</h4>
        <div class="tpl-price num">${escapeHtml(t.price_label)} د.ع</div>
      </div>`;
    }).join('')}
  </div>`;
}
function quickStartTemplate(idx) { startFromTemplate(featuredTemplates()[idx]); }
function startFromWishlist(idx) { startFromTemplate(state.wishlist[idx]); }

/* ============ QUIZ ============ */
const DEFAULT_QUIZ_QUESTIONS = [
  { key: 'occasion', title: 'بۆچی مەبەستە بۆ ئەم دیاریە؟', options: ['ڕۆژی لەدایکبوون', 'زەماوەند / نیشتەجێبوونی نوێ', 'ڕۆژی خۆشەویستی', 'سوپاسگوزاری', 'بێ هۆکارێکی تایبەت'].map(label => ({ label })) },
  { key: 'relation', title: 'دیاریەکە بۆ کێیە؟', options: ['هاوسەر / خۆشەویست', 'دایک یان باوک', 'هاوڕێ', 'هاوکار / کۆمپانیا', 'منداڵ'].map(label => ({ label })) },
  { key: 'budget', title: 'باجەتی خۆت چەندە؟ (دینار)', options: [
    { label: 'کەمتر لە ٢٥,٠٠٠', min_price: 12000, max_price: 22000 },
    { label: '٢٥,٠٠٠ - ٥٠,٠٠٠', min_price: 28000, max_price: 48000 },
    { label: '٥٠,٠٠٠ - ١٠٠,٠٠٠', min_price: 55000, max_price: 95000 },
    { label: 'زیاتر لە ١٠٠,٠٠٠', min_price: 110000, max_price: 180000 },
  ] },
  { key: 'style', title: 'کام شێواز زیاتر لەبیردایە؟', options: [
    { label: 'سادە و کلاسیک', color_hex: '#8B8073' }, { label: 'مۆدێرن و ڕەنگاوڕەنگ', color_hex: '#A63D40' },
    { label: 'لوکس و ئازایانە', color_hex: '#C79A4B' }, { label: 'سروشتی و گیاهی', color_hex: '#2F4A3C' },
  ] },
  { key: 'color', title: 'ڕەنگی دڵخوازت بۆ بۆکسەکە؟', options: ['زێڕی / ئاڵتوونی', 'سپی و سەوز', 'پەمەیی و سور', 'شین و ئاسمانی'].map(label => ({ label })) },
];
function quizQuestions() { return (state.catalogQuestions && state.catalogQuestions.length) ? state.catalogQuestions : DEFAULT_QUIZ_QUESTIONS; }

function startQuiz() { state.quizStep = 0; state.quizAnswers = {}; state.quizResults = null; setView('quiz'); }
function selectQuizOpt(stepIdx, optIdx) {
  const q = quizQuestions()[stepIdx];
  if (!q) return;
  state.quizAnswers[q.key] = q.options[optIdx];
  render();
}
function quizNext() {
  if (state.quizStep < quizQuestions().length - 1) state.quizStep++;
  else { computeQuizResults(); state.view = 'quizResult'; }
  render();
}
function quizBack() { goBack(); }

function computeQuizResults() {
  const a = state.quizAnswers;
  const budget = a.budget || {};
  const lo = budget.min_price || 28000, hi = budget.max_price || 48000;
  const styleColor = (a.style && a.style.color_hex) || '#2F4A3C';
  const sizes = [{ label: 'بۆکسی بچووک', mult: 0.75 }, { label: 'بۆکسی مامناوەند', mult: 1 }, { label: 'بۆکسی گەورە', mult: 1.35 }];
  // The displayed price mirrors the server's formula (services/pricing.js); the server recomputes it on order.
  state.quizResults = sizes.map((s, sizeIdx) => ({
    name: `${s.label} - ${(a.style && a.style.label) || 'دڵخواز'}`,
    desc: `تایبەت بۆ ${(a.relation && a.relation.label) || 'کەسی خۆشەویست'}، بۆنەی ${(a.occasion && a.occasion.label) || 'تایبەت'}، ڕەنگی ${(a.color && a.color.label) || 'دڵخواز'}.`,
    price: Math.round(((lo + hi) / 2) * s.mult / 500) * 500,
    color: /^#[0-9a-fA-F]{6}$/.test(styleColor) ? styleColor : '#2F4A3C',
    sizeIdx,
    budgetOptionId: budget.id || null,
  }));
}

function renderQuiz() {
  const questions = quizQuestions();
  const q = questions[state.quizStep];
  const dots = questions.map((_, i) => `<div class="step-dot ${i <= state.quizStep ? 'done' : ''}"></div>`).join('');
  const sel = state.quizAnswers[q.key];
  return `
  <div class="card" style="max-width:560px; margin:0 auto;">
    <div class="step-track">${dots}</div>
    <div class="meta" style="margin-bottom:6px;">پرسیاری <span class="num">${state.quizStep + 1}</span> لە <span class="num">${questions.length}</span></div>
    <div class="q-title" style="margin-bottom:16px;">${escapeHtml(q.title)}</div>
    <div class="opt-list">${q.options.map((o, i) => `<div class="opt ${sel && sel.label === o.label ? 'sel' : ''}" role="button" tabindex="0" onclick="selectQuizOpt(${state.quizStep}, ${i})" onkeydown="if(event.key==='Enter'){selectQuizOpt(${state.quizStep}, ${i})}"><span>${escapeHtml(o.label)}</span>${sel && sel.label === o.label ? '<span>✓</span>' : ''}</div>`).join('')}</div>
    <div class="row-between">
      <button class="btn ghost small" onclick="quizBack()">گەڕانەوە</button>
      <button class="btn small" ${!sel ? 'style="opacity:.4; pointer-events:none;"' : ''} onclick="quizNext()">${state.quizStep === questions.length - 1 ? 'بینینی پێشنیارەکان' : 'دواتر'}</button>
    </div>
  </div>`;
}

function renderQuizResult() {
  const r = state.quizResults || [];
  return `
  <div class="hero" style="padding-top:6px;"><div class="eyebrow">✨ پێشنیارەکانت ئامادەن</div><h1 class="display" style="font-size:27px;">هەڵبژاردنێک بکە کە پێت خۆشە</h1></div>
  <div class="suggest-grid stagger">
    ${r.map((it, idx) => {
      const loadingThis = state.aiLoadingImageIdx === idx;
      return `
      <div class="sg-card">
        <div class="ribbon-tab" style="background:${it.color}"></div>
        ${loadingThis ? `<div class="skeleton" style="width:100%; aspect-ratio:1; margin-bottom:8px;"></div>` : (it.aiImage
          ? `<img src="${fileUrl(it.aiImage)}" alt="${escapeHtml(it.name)}" style="width:100%; aspect-ratio:1; object-fit:cover; border-radius:12px; margin-bottom:8px;">`
          : giftSvg(it.color))}
        <h4>${escapeHtml(it.name)}</h4>
        <div class="desc">${escapeHtml(it.desc)}</div>
        <div class="price-tag num">${money(it.price)}</div>
        ${!it.aiImage ? `<button class="btn ghost small" style="margin-bottom:8px;" ${loadingThis ? 'disabled' : ''} onclick="generateAIImageForResult(${idx})">${loadingThis ? '⏳ دروستکردنی وێنە...' : '🎨 وێنەی AI دروستبکە'}</button><br>` : ''}
        <button class="btn small" onclick="chooseQuizResult(${idx})">ئەمە هەڵدەبژێرم</button>
      </div>`;
    }).join('')}
  </div>
  <div style="text-align:center; margin-top:20px;"><button class="btn ghost" onclick="startQuiz()">دووبارە هەوڵبدەمەوە بە هەڵبژاردنێکی جیاواز</button></div>`;
}

async function generateAIImageForResult(idx) {
  state.aiLoadingImageIdx = idx;
  render();
  try {
    const item = state.quizResults[idx];
    const data = await api('/ai/generate-image', { method: 'POST', body: { prompt: `${item.name}. ${item.desc}` } });
    item.aiImage = data.imagePath;
    toast('وێنەکە بە سەرکەوتوویی دروستکرا 🎉');
  } catch (e) {
    toast(e.message, 'error');
  }
  state.aiLoadingImageIdx = null;
  render();
}

function chooseQuizResult(idx) {
  const item = state.quizResults[idx];
  // Human-readable summary of the answers for the admin (instead of raw JSON).
  const details = quizQuestions()
    .filter(q => state.quizAnswers[q.key])
    .map(q => `${q.title} ${state.quizAnswers[q.key].label}`)
    .join('\n');
  openRecipientModal({
    type: 'quiz', title: item.name, price: item.price, details,
    quizSize: item.sizeIdx, budgetOptionId: item.budgetOptionId, aiImagePath: item.aiImage || null,
  });
}

/* ============ BUILDER ============ */
function toggleBuilderItem(id) { state.builderSel[id] = !state.builderSel[id]; render(); }
function builderTotal() { return builderItems().filter(i => state.builderSel[i.id]).reduce((s, i) => s + i.price, 0) + cartTotal(); }
function onBuilderImage(input) {
  const f = input.files[0] || null;
  if (f && !validImageFile(f)) { input.value = ''; state.builderImageFile = null; return; }
  state.builderImageFile = f;
}
/** Client-side pre-check (the server enforces the same rules). */
function validImageFile(f, maxMb = 5) {
  if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) { toast('تەنها وێنەی JPG، PNG، WEBP یان GIF ڕێگەپێدراوە.', 'error'); return false; }
  // photos are shrunk before upload, so big camera pictures are fine; GIFs are sent as they are
  if (f.type !== 'image/gif' && window.createImageBitmap) maxMb = Math.max(maxMb, 30);
  if (f.size > maxMb * 1024 * 1024) { toast(`قەبارەی وێنەکە نابێت لە ${maxMb}MB زیاتر بێت.`, 'error'); return false; }
  return true;
}

function renderBuilder() {
  const total = builderTotal();
  const items = builderItems();
  return `
  <div class="section-title">بۆکسی خۆتی دیاری دروست بکە</div>
  <div class="section-sub">ئایتمەکان هەڵبژێرە، وێنەیەک زیاد بکە ئەگەر بتەوێت، یان لە خانەی خوارەوە بنووسە پێویستیت چیە.</div>
  ${renderTemplateRow()}
  <div class="card">
    <div class="items-grid">
      ${items.length === 0 ? `<div class="empty">هێشتا ئایتمێک لە بەشی بەڕێوەبردنەوە زیاد نەکراوە.</div>` : items.map(i => `
        <div class="item-check ${state.builderSel[i.id] ? 'sel' : ''}" role="checkbox" tabindex="0" aria-checked="${!!state.builderSel[i.id]}" onclick="toggleBuilderItem('${escapeHtml(i.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault(); toggleBuilderItem('${escapeHtml(i.id)}')}">
          <span>${state.builderSel[i.id] ? '✓ ' : ''}${escapeHtml(i.label)}</span>
          <span class="p num">${money(i.price)}</span>
        </div>`).join('')}
    </div>
    ${renderBuilderStoreSection()}
    <label class="field" for="builderNotes">هەر شتێکی تر یان تێبینی تایبەت</label>
    <textarea id="builderNotes" maxlength="2000" oninput="state.builderNotes=this.value">${escapeHtml(state.builderNotes)}</textarea>

    <div class="card" style="margin-top:16px; background:var(--primary-tint); border-color:transparent; box-shadow:none;">
      <label class="field" style="margin-top:0;">🤖 یارمەتی زیرەکی دەستکرد (AI)</label>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn ghost small" ${state.aiLoadingBuilderSuggestion ? 'disabled' : ''} onclick="suggestBoxAI()">${state.aiLoadingBuilderSuggestion ? '⏳ داواکردنی پێشنیار...' : '💡 پێشنیاری ناوەڕۆکی بۆکس وەربگرە'}</button>
        <button class="btn ghost small" ${state.aiLoadingBuilderImage ? 'disabled' : ''} onclick="generateBuilderImage()">${state.aiLoadingBuilderImage ? '⏳ دروستکردنی وێنە...' : '🎨 وێنەی بۆکسەکە بە AI دروست بکە'}</button>
      </div>
      ${state.aiLoadingBuilderSuggestion ? `<div class="skeleton" style="height:70px; margin-top:14px;"></div><div class="meta" style="margin-top:6px;">AI بیر دەکاتەوە... لەوانەیە تا خولەکێک بخایەنێت.</div>` : ''}
      ${renderAiSuggestionCard()}
      ${state.aiLoadingBuilderImage ? `<div class="skeleton" style="width:100%; max-width:280px; aspect-ratio:1; margin-top:14px;"></div>` : ''}
      ${state.builderAiImage ? `<img src="${fileUrl(state.builderAiImage)}" alt="وێنەی AI ی بۆکس" style="width:100%; max-width:280px; border-radius:12px; margin-top:14px; display:block;">` : ''}
    </div>

    <label class="field">وێنەی نموونە (ئارەزوومەندانە، ئەگەر بتەوێت وێنەی خۆت بنێریت لەبری وێنەی AI)</label>
    <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onchange="onBuilderImage(this); render();">
    ${state.builderImageFile ? `<div class="meta">📎 ${escapeHtml(state.builderImageFile.name)} <a href="javascript:void 0" onclick="state.builderImageFile=null; render();">لابردن</a></div>` : ''}
    <div class="row-between">
      <div class="price-tag num">کۆی گشتی: ${money(total)}</div>
      <button class="btn" onclick="submitBuilder()">داواکاری بنێرە</button>
    </div>
  </div>`;
}

function renderAiSuggestionCard() {
  const s = state.builderAiSuggestion;
  if (!s) return '';
  const picks = s.picks || [];
  const inBox = p => p.kind === 'product' ? !!state.cart[p.id] : !!state.builderSel[p.id];
  const missing = picks.filter(p => !inBox(p));
  return `
    <div class="ai-sug">
      <div class="ai-sug-title">${escapeHtml(s.title || '')}</div>
      ${s.description ? `<div class="ai-sug-desc">${escapeHtml(s.description)}</div>` : ''}
      ${picks.length ? `
        <div class="ai-sug-h">🎁 ئایتمە گونجاوەکان لە دیاری بۆکس</div>
        <div class="ai-picks">${picks.map(p => `
          <span class="ai-pick ${inBox(p) ? 'on' : ''}">${inBox(p) ? '✓ ' : ''}${escapeHtml(p.label)}
            <small class="num">${money(p.price)}${p.store_name ? ` · ${escapeHtml(p.store_name)}` : ''}</small></span>`).join('')}
        </div>` : ''}
      ${(s.tips || []).length ? `<div class="ai-sug-h">📝 ڕێنمایی</div><ul class="ai-list">${s.tips.map(t => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : ''}
      ${(s.ideas || []).length ? `<div class="ai-sug-h">✨ بیرۆکەی زیاتر</div><ul class="ai-list">${s.ideas.map(t => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : ''}
      <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
        ${missing.length ? `<button class="btn small" onclick="acceptAiSuggestion()">➕ ئەم ${missing.length} ئایتمە بخە ناو بۆکسەکەم</button>` : (picks.length ? `<span class="meta">✓ هەموو ئایتمەکان لە بۆکسەکەتدان</span>` : '')}
        <button class="btn ghost small" onclick="state.builderAiSuggestion=null; render();">داخستن</button>
      </div>
      ${s.source === 'local' ? `<div class="meta" style="margin-top:8px;">ℹ️ AI ئێستا سەرقاڵ بوو، ئەم پێشنیارە بەپێی هەڵبژاردنەکانت ئامادەکرا.</div>` : ''}
    </div>`;
}

async function suggestBoxAI() {
  const selectedIds = builderItems().filter(i => state.builderSel[i.id]).map(i => i.id);
  const productIds = cartList().map(p => p.id);
  const notes = (state.builderNotes || '').trim();
  if (!notes && !selectedIds.length && !productIds.length) {
    toast('تکایە سەرەتا هەندێک ئایتم هەڵبژێرە یان بنووسە بۆ کێیە و بۆ چ بۆنەیەکە');
    return;
  }
  state.aiLoadingBuilderSuggestion = true;
  state.builderAiSuggestion = null;
  render();
  try {
    const data = await api('/ai/suggest-box', { method: 'POST', body: { notes, selectedIds, productIds } });
    state.builderAiSuggestion = data.suggestion;
  } catch (e) { toast(e.message, 'error'); }
  state.aiLoadingBuilderSuggestion = false;
  render();
}

/** Puts the suggested items into the box: Diari Box items are ticked, store products go to the cart. */
function acceptAiSuggestion() {
  const s = state.builderAiSuggestion;
  if (!s) return;
  let added = 0;
  for (const p of s.picks || []) {
    if (p.kind === 'product') {
      if (state.cart[p.id] || cartList().length >= 50) continue;
      state.cart[p.id] = { id: p.id, name: p.label, price: p.price, store_id: p.store_id, store_name: p.store_name, image_path: p.image_path || null };
      added++;
    } else if (!state.builderSel[p.id] && builderItems().some(i => i.id === p.id)) {
      state.builderSel[p.id] = true;
      added++;
    }
  }
  saveCart();
  toast(added ? `${added} ئایتم زیادکرا بۆ بۆکسەکەت 🎁` : 'ئەم ئایتمانە پێشتر لە بۆکسەکەتدان', added ? 'success' : undefined);
  render();
}

async function generateBuilderImage() {
  const chosen = builderItems().filter(i => state.builderSel[i.id]).map(i => i.label).join('، ');
  const prompt = [chosen, state.builderNotes].filter(Boolean).join(' — ');
  if (!prompt.trim()) { toast('تکایە سەرەتا هەندێک ئایتم هەڵبژێرە یان تێبینی بنووسە'); return; }
  state.aiLoadingBuilderImage = true;
  render();
  try {
    const data = await api('/ai/generate-image', { method: 'POST', body: { prompt } });
    state.builderAiImage = data.imagePath;
    toast('وێنەکە بە سەرکەوتوویی دروستکرا 🎉');
  } catch (e) { toast(e.message, 'error'); }
  state.aiLoadingBuilderImage = false;
  render();
}

function submitBuilder() {
  const chosen = builderItems().filter(i => state.builderSel[i.id]);
  const products = cartList();
  if (chosen.length === 0 && products.length === 0 && !state.builderNotes.trim()) { toast('تکایە لانیکەم یەک ئایتم هەڵبژێرە یان تێبینی بنووسە'); return; }
  openRecipientModal({
    type: 'custom',
    title: [...chosen.map(c => c.label), ...products.map(p => p.name)].join('، ') || 'بۆکسی تایبەت',
    price: builderTotal(),
    itemIds: chosen.map(c => c.id),
    productIds: products.map(p => p.id),
    products,
    details: state.builderNotes,
    imageFile: state.builderImageFile,
    aiImagePath: state.builderImageFile ? null : state.builderAiImage,
  });
}

/* ============ RECIPIENT MODAL ============ */
let pendingOrder = null;
let myUnusedDiscount = null;
let storeOnlyCode = null;
async function openRecipientModal(order) {
  pendingOrder = order;
  state.sendToOther = false;
  let methods = [];
  try { methods = await loadPayMethods(); } catch (e) { methods = [{ id: 'cod', label: 'پارەدان لە کاتی گەیاندن' }]; }
  // default to an online method when the shop has one
  state.orderPayMethod = (methods.find(m => m.id !== 'cod') || methods[0] || { id: 'cod' }).id;
  state.recipient = { name: '', phone: '', address: '' };
  state.useDiscount = false;
  myUnusedDiscount = null;
  storeOnlyCode = null;
  if (state.user) {
    try {
      const data = await api('/game/my-codes');
      const codes = (data.codes || []).filter(c => !c.used);
      const boxStores = new Set((order.products || []).map(p => p.store_id));
      // a store-sponsored code only works when the box has that store's products
      myUnusedDiscount = codes.find(c => c.store && boxStores.has(c.store.id)) || codes.find(c => !c.store) || null;
      storeOnlyCode = myUnusedDiscount ? null : (codes.find(c => c.store) || null);
    } catch (e) { /* silent */ }
  }
  document.getElementById('modalRoot').innerHTML = `
  <div class="modal-bg" onclick="if(event.target===this) closeModal()">
    <div class="modal" role="dialog" aria-modal="true" aria-label="دوایین هەنگاو">
      <div class="section-title" style="font-size:18px;">دوایین هەنگاو</div>
      <div class="section-sub">${escapeHtml(order.title)} — <span class="num" id="orderPriceDisplay">${money(order.price)}</span></div>
      <div class="summary-box">
        <div class="row-between" style="margin:0;"><span>📍 ناردن بۆ</span><b>${escapeHtml(state.user.address || 'ناونیشانی پڕۆفایلەکەت')}</b></div>
        ${!state.user.phone ? `<div class="meta" style="color:var(--seal);">⚠️ ژمارەی مۆبایلت لە پڕۆفایل دانەناوە — تیمەکەمان پێویستی پێیەتی بۆ پەیوەندی.</div>` : ''}
      </div>
      ${myUnusedDiscount && offersLocked() ? offerLockHtml(`داشکاندنی ${Number(myUnusedDiscount.percent)}٪`) : myUnusedDiscount ? `
        <div class="toggle-line" onclick="toggleDiscountUse()"><div class="switch" id="discountSwitch"></div><span>🎉 داشکاندنی ${Number(myUnusedDiscount.percent)}٪ی یاریی ڕۆژانەم هەیە${myUnusedDiscount.store ? ` (لەسەر کاڵاکانی ${escapeHtml(myUnusedDiscount.store.name)})` : ''} — بەکاری بهێنم؟</span></div>` : ''}
      ${storeOnlyCode ? `<div class="meta" style="margin-top:12px;">🎁 کۆدی داشکاندنی ${Number(storeOnlyCode.percent)}٪ت هەیە، بەڵام تەنها لەسەر کاڵاکانی فرۆشگای <a href="javascript:void 0" onclick="closeModal(); openStore('${escapeHtml(storeOnlyCode.store.id)}')">${escapeHtml(storeOnlyCode.store.name)}</a> کاردەکات.</div>` : ''}
      <div class="toggle-line" onclick="toggleSendOther()"><div class="switch" id="sendOtherSwitch"></div><span>دەمەوێت ڕاستەوخۆ بۆ کەسێکی دیاری بنێرم</span></div>
      <div id="recipientFields"></div>
      <div class="field" style="margin-top:16px;">💳 ڕێگەی پارەدان</div>
      <div class="pay-methods compact" role="radiogroup" aria-label="ڕێگەی پارەدان">
        ${methods.map(m => `
          <button type="button" class="pay-method${m.id === state.orderPayMethod ? ' selected' : ''}" role="radio" aria-checked="${m.id === state.orderPayMethod}" data-method="${escapeHtml(m.id)}" onclick="pickOrderPayMethod('${escapeHtml(m.id)}')">
            <span class="pay-icon">${PAY_ICON[m.id] || '💰'}</span><span>${escapeHtml(m.label)}</span><span class="pay-check">✓</span>
          </button>`).join('')}
      </div>
      <div class="meta">ئەگەر ئەدمین داواکاریەکە ڕەت بکاتەوە یان خۆت هەڵیبوەشێنیتەوە، پارەکەت بۆ دەگەڕێندرێتەوە.</div>
      <div class="row-between">
        <button class="btn ghost small" onclick="closeModal()">پاشگەزبوونەوە</button>
        <button class="btn small" id="confirmOrderBtn" onclick="confirmOrder()">${orderConfirmLabel()}</button>
      </div>
    </div>
  </div>`;
  renderRecipientFields();
}
function toggleDiscountUse() {
  state.useDiscount = !state.useDiscount;
  document.getElementById('discountSwitch').classList.toggle('on', state.useDiscount);
  const priceEl = document.getElementById('orderPriceDisplay');
  const c = myUnusedDiscount;
  const base = c.store ? (pendingOrder.products || []).filter(p => p.store_id === c.store.id).reduce((s, p) => s + p.price, 0) : pendingOrder.price;
  const off = base - Math.max(0, Math.round(base * (1 - c.percent / 100) / 500) * 500);
  const shown = state.useDiscount ? Math.max(0, pendingOrder.price - off) : pendingOrder.price;
  priceEl.innerHTML = state.useDiscount
    ? `<s style="opacity:.55">${money(pendingOrder.price)}</s> ${money(shown)}`
    : money(shown);
}
function orderConfirmLabel() {
  return state.orderPayMethod && state.orderPayMethod !== 'cod' ? 'ناردن و پارەدان' : 'ناردنی داواکاری';
}
function pickOrderPayMethod(id) {
  state.orderPayMethod = id;
  document.querySelectorAll('.pay-methods.compact .pay-method').forEach(b => {
    const on = b.dataset.method === id;
    b.classList.toggle('selected', on); b.setAttribute('aria-checked', String(on));
  });
  const btn = document.getElementById('confirmOrderBtn');
  if (btn && !btn.disabled) btn.textContent = orderConfirmLabel();
}
function toggleSendOther() {
  state.sendToOther = !state.sendToOther;
  document.getElementById('sendOtherSwitch').classList.toggle('on', state.sendToOther);
  renderRecipientFields();
}
function renderRecipientFields() {
  const box = document.getElementById('recipientFields');
  if (!state.sendToOther) { box.innerHTML = ''; return; }
  box.innerHTML = `
    <label class="field">ناوی وەرگر *</label><input type="text" maxlength="80" value="${escapeHtml(state.recipient.name)}" oninput="state.recipient.name=this.value">
    <label class="field">ژمارەی مۆبایل</label><input type="tel" dir="ltr" inputmode="tel" maxlength="20" placeholder="0750 123 4567" value="${escapeHtml(state.recipient.phone)}" oninput="state.recipient.phone=this.value">
    <label class="field">ناونیشان</label><input type="text" maxlength="300" value="${escapeHtml(state.recipient.address)}" oninput="state.recipient.address=this.value">`;
}
function closeModal() {
  stopChatPolling();
  stopPayPolling();
  state.chatOpenOrderId = null;
  const root = document.getElementById('modalRoot');
  if (root) root.innerHTML = '';
  pendingOrder = null;
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); closeSheet(); } });

async function confirmOrder() {
  if (state.sendToOther && !state.recipient.name.trim()) { toast('تکایە ناوی وەرگر بنووسە'); return; }
  const btn = document.getElementById('confirmOrderBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> ناردن...'; }
  const form = new FormData();
  form.append('type', pendingOrder.type);
  form.append('title', pendingOrder.title);
  form.append('details', pendingOrder.details || '');
  if (pendingOrder.itemIds) form.append('itemIds', JSON.stringify(pendingOrder.itemIds));
  if (pendingOrder.productIds && pendingOrder.productIds.length) form.append('productIds', JSON.stringify(pendingOrder.productIds));
  if (pendingOrder.quizSize !== undefined) form.append('quizSize', String(pendingOrder.quizSize));
  if (pendingOrder.budgetOptionId) form.append('budgetOptionId', pendingOrder.budgetOptionId);
  form.append('forOther', state.sendToOther ? 'true' : 'false');
  if (state.useDiscount && myUnusedDiscount && !offersLocked()) form.append('discountCode', myUnusedDiscount.code);
  if (state.sendToOther) {
    form.append('recipientName', state.recipient.name);
    form.append('recipientPhone', state.recipient.phone);
    form.append('recipientAddress', state.recipient.address);
  }
  if (pendingOrder.imageFile) form.append('image', pendingOrder.imageFile);
  else if (pendingOrder.aiImagePath) form.append('aiImagePath', pendingOrder.aiImagePath);
  const pendingOrderWasCustom = pendingOrder.type === 'custom';
  const method = state.orderPayMethod || 'cod';
  let order;
  try {
    order = (await api('/orders', { method: 'POST', body: form, isForm: true })).order;
  } catch (e) {
    toast(e.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = orderConfirmLabel(); }
    return;
  }
  closeModal();
  // reset the builder so the next box starts clean
  state.builderSel = {}; state.builderNotes = ''; state.builderImageFile = null;
  if (pendingOrderWasCustom) clearCart();
  state.builderAiImage = null; state.builderAiSuggestion = null;
  setView('notifications');
  await payNewOrder(order, method);
}

/** Starts paying for an order that was just sent. The order is saved either way, so a failure here
 *  only means the customer finishes paying later from "my orders". */
async function payNewOrder(order, method) {
  if (!order) { toast('داواکاریەکەت نێردرا!', 'success'); return; }
  let payment;
  try {
    payment = (await api(`/payments/orders/${encodeURIComponent(order.id)}`, { method: 'POST', body: { method } })).payment;
  } catch (e) {
    toast(`داواکاریەکەت نێردرا، بەڵام پارەدان دەستی پێنەکرد: ${e.message} — دەتوانیت لە داواکاریەکانم پارە بدەیت.`, 'error');
    loadMyOrders();
    return;
  }
  if (method === 'cod') {
    toast('داواکاریەکەت نێردرا! پارەکە لە کاتی گەیاندندا دەدەیت 💵', 'success');
    loadMyOrders();
    return;
  }
  if (method === 'stripe') {
    const url = payment.details && payment.details.checkoutUrl;
    if (url && /^https:\/\/checkout\.stripe\.com\//.test(url)) { toast('دەچیتە پەڕەی پارەدانی کارت...'); window.location.href = url; return; }
    toast('بەستەری پارەدان نادروستە — لە داواکاریەکانم دووبارە هەوڵبدەرەوە.', 'error');
    return;
  }
  payOrderId = order.id;
  renderPaymentStep(order, payment);
}

/* ============ PROFILE ============ */
function renderProfile() {
  const p = state.user;
  const codes = state.myCodes || [];
  return `
  <div class="profile-hero">
    <div class="profile-avatar">${p.avatar_path ? `<img src="${fileUrl(p.avatar_path)}" alt="">` : `<span style="font-size:30px;">👤</span>`}</div>
    <div style="position:relative; z-index:1; min-width:0;">
      <div style="font-weight:900; font-size:20px; line-height:1.4;">${escapeHtml(p.name)}</div>
      <div class="meta">ئەندام لە ${fmtDate(p.created_at) || '-'}${p.role === 'admin' ? ' · 🛡️ ئەدمین' : ''}</div>
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" id="pf-avatar" style="display:none;" onchange="uploadAvatar(this)">
      <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">
        <button class="btn glass small" onclick="document.getElementById('pf-avatar').click()">📷 ${p.avatar_path ? 'گۆڕینی وێنە' : 'زیادکردنی وێنە'}</button>
        <button class="btn glass small" onclick="logout()">🚪 چوونەدەرەوە</button>
      </div>
    </div>
  </div>
  <div class="profile-grid">
    <div class="card">
      <div class="card-title">📝 زانیاریەکانم</div>
      <label class="field" for="pf-name">ناوی تەواو</label><input type="text" id="pf-name" maxlength="80" value="${escapeHtml(p.name)}">
      ${profilePhoneField(p)}
      <label class="field" for="pf-address">ناونیشان</label><input type="text" id="pf-address" maxlength="300" value="${escapeHtml(p.address || '')}">
      ${p.email ? `<label class="field">ئیمەیل</label><input type="email" dir="ltr" class="ltr-field" value="${escapeHtml(p.email)}" disabled style="opacity:.6;">` : ''}
      ${p.linked && (p.linked.google || p.linked.facebook) ? `<div class="meta" style="margin-top:10px;">🔗 بەستراوە بە ${[p.linked.google ? 'Google' : '', p.linked.facebook ? 'Facebook' : ''].filter(Boolean).join(' و ')}</div>` : ''}
      <div style="margin-top:18px; text-align:left;"><button class="btn" onclick="saveProfile()">پاشەکەوتکردن</button></div>
    </div>

    <div style="display:flex; flex-direction:column; gap:18px;">
      <div class="card">
        <div class="card-title">🎟️ کۆدەکانی داشکاندنم</div>
        ${codes.length === 0 ? `<div class="meta">هێشتا کۆدی داشکاندنت نییە. لە <a href="javascript:void 0" onclick="setView('game')">یاریی ڕۆژانە</a> بیبەرەوە!</div>` : codes.map(c => `
          <div class="code-row ${c.used ? 'used' : ''}">
            <span class="num">${escapeHtml(c.code)}</span>
            <span style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
              ${c.store && !c.used ? `<button class="btn ghost small" onclick="openStore('${escapeHtml(c.store.id)}')">🏪 ${escapeHtml(c.store.name)}</button>` : ''}
              <span class="badge ${c.used ? 'rejected' : 'approved'}">${c.used ? 'بەکارهاتووە' : `${Number(c.percent)}٪ ئامادەیە`}</span>
            </span>
          </div>`).join('')}
      </div>

      <div class="card">
        <div class="card-title">❤️ بۆکسە دڵخوازەکانم</div>
        ${state.wishlist.length === 0 ? `<div class="meta">هیچ بۆکسێکت پاشەکەوت نەکردووە. لە پەڕەی سەرەکی 🤍 دابگرە.</div>` : state.wishlist.map((t, i) => `
          <div class="code-row">
            <span style="display:flex; align-items:center; gap:8px;">${giftSvg(escapeHtml(t.color_hex), 24)} <b>${escapeHtml(t.name)}</b> <span class="meta num" style="margin:0;">${escapeHtml(t.price_label)}</span></span>
            <span style="display:flex; gap:6px;">
              <button class="btn small" onclick="startFromWishlist(${i})">دروستکردن</button>
              <button class="btn ghost small" aria-label="لابردن" onclick="toggleWishlist('${escapeHtml(t.id)}')">✕</button>
            </span>
          </div>`).join('')}
      </div>

      ${p.has_password === false ? '' : `<div class="card">
        <div class="card-title" style="margin-bottom:0;">🔒 گۆڕینی وشەی نهێنی</div>
        <label class="field" for="pw-current">وشەی نهێنی ئێستا</label><input type="password" id="pw-current" dir="ltr" class="ltr-field" autocomplete="current-password">
        <label class="field" for="pw-new">وشەی نهێنی نوێ (لانیکەم ٨ پیت)</label><input type="password" id="pw-new" dir="ltr" class="ltr-field" autocomplete="new-password">
        <div style="margin-top:14px; text-align:left;"><button class="btn ghost small" onclick="changePassword()">گۆڕین</button></div>
      </div>`}
    </div>
  </div>`;
}

async function loadMyCodes() {
  try {
    const data = await api('/game/my-codes');
    state.myCodes = data.codes;
    if (['profile', 'stores', 'store'].includes(state.view)) render();
  } catch (e) { /* silent */ }
}

async function changePassword() {
  const currentPassword = document.getElementById('pw-current').value;
  const newPassword = document.getElementById('pw-new').value;
  if (!currentPassword || !newPassword) { toast('تکایە هەردوو خانەکە پڕبکەرەوە'); return; }
  if (newPassword.length < 8) { toast('وشەی نهێنی نوێ پێویستە لانیکەم ٨ پیت بێت'); return; }
  try {
    await api('/auth/me/password', { method: 'PUT', body: { currentPassword, newPassword } });
    document.getElementById('pw-current').value = '';
    document.getElementById('pw-new').value = '';
    toast('وشەی نهێنی گۆڕدرا ✅', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

async function uploadAvatar(input) {
  const file = input.files[0];
  if (!file || !validImageFile(file, 3)) { input.value = ''; return; }
  const form = new FormData();
  form.append('avatar', file);
  try {
    const data = await api('/auth/me/avatar', { method: 'POST', body: form, isForm: true });
    state.user = data.user;
    toast('وێنەی پڕۆفایل نوێکرایەوە 🖼️');
    render();
  } catch (e) { toast(e.message, 'error'); }
}

async function saveProfile() {
  const name = document.getElementById('pf-name').value.trim();
  const phoneEl = document.getElementById('pf-phone'); // only when phone verification is off
  const phone = phoneEl ? phoneEl.value.trim() : undefined;
  const address = document.getElementById('pf-address').value.trim();
  if (!name || (phoneEl && !phone)) { toast('تکایە ناو و ژمارەی مۆبایل پڕبکەرەوە'); return; }
  try {
    const data = await api('/auth/me', { method: 'PUT', body: phoneEl ? { name, phone, address } : { name, address } });
    state.user = data.user;
    toast('پڕۆفایلەکەت پاشەکەوت کرا');
    render();
  } catch (e) { toast(e.message, 'error'); }
}

/* ============ NOTIFICATIONS (customer) ============ */
let notifPollTimer = null;
function startNotifPolling() {
  if (notifPollTimer) clearInterval(notifPollTimer);
  notifPollTimer = setInterval(() => { if (!document.hidden) refreshUnreadCount(); }, 25000);
}
function stopNotifPolling() {
  if (notifPollTimer) { clearInterval(notifPollTimer); notifPollTimer = null; }
}
async function refreshUnreadCount() {
  if (!state.user) return;
  try {
    const data = await api('/notifications/unread-count');
    const changed = data.unread !== state.unreadCount;
    state.unreadCount = data.unread;
    renderHeader();
    renderNav();
    if (changed && state.view === 'notifications') loadNotifications();
    document.title = state.unreadCount > 0 ? `(${state.unreadCount}) دیاری بۆکس` : 'دیاری بۆکس';
  } catch (e) { /* silent */ }
}
async function loadNotifications() {
  try {
    const data = await api('/notifications');
    state.notifications = data.notifications;
    state.unreadCount = data.unread;
    if (state.view === 'notifications') render();
  } catch (e) { toast(e.message, 'error'); }
}
async function loadMyOrders() {
  try {
    const data = await api('/orders/mine');
    state.myOrders = data.orders;
    if (state.view === 'notifications') render();
  } catch (e) { toast(e.message, 'error'); }
}
async function markAllNotifsRead() {
  try {
    await api('/notifications/read-all', { method: 'PATCH' });
    await loadNotifications();
    refreshUnreadCount();
  } catch (e) { toast(e.message, 'error'); }
}
async function clearReadNotifs() {
  try { await api('/notifications/read', { method: 'DELETE' }); await loadNotifications(); }
  catch (e) { toast(e.message, 'error'); }
}
/** Marks a notification read and follows its link (order chat, game, or community feed). */
async function openNotification(notifId) {
  const n = (state.notifications || []).find(x => x.id === notifId);
  if (!n) return;
  if (!n.read) { try { await api(`/notifications/${encodeURIComponent(n.id)}/read`, { method: 'PATCH' }); } catch (e) { /* ignore */ } }
  const link = n.link || '';
  const orderMatch = link.match(/^\/orders\/([\w-]+)/);
  if (orderMatch) openChat(orderMatch[1]);
  else if (link.startsWith('/game')) { setView('game'); }
  else if (link.startsWith('/admin/stores')) { state.adminTab = 'stores'; setView('admin'); }
  else if (link.startsWith('/admin/phones')) { state.adminTab = 'phones'; setView('admin'); }
  else if (link.startsWith('/profile')) {
    try { state.user = (await api('/auth/me')).user; } catch (e) { /* keep the old copy */ }
    setView('profile');
  }
  else if (link.startsWith('/stores/')) { openStore(link.split('/')[2]); }
  else if (link.startsWith('/store')) { setView('myStore'); }
  else if (link.startsWith('/posts')) { state.feedTab = 'all'; setView('feed'); }
  await loadNotifications();
  refreshUnreadCount();
}
function timeAgo(iso) {
  const d = parseDate(iso);
  if (!d) return '';
  const diffSec = Math.round((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return 'ئێستا';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin} خولەک لەمەوپێش`;
  const h = Math.round(diffMin / 60);
  if (h < 24) return `${h} کاتژمێر لەمەوپێش`;
  const days = Math.round(h / 24);
  if (days < 30) return `${days} ڕۆژ لەمەوپێش`;
  return fmtDate(iso);
}

function renderNotifications() {
  const feed = state.notifications || [];
  const mine = state.myOrders || [];
  return `
  <div class="row-between" style="align-items:center;">
    <div><div class="section-title" style="margin-bottom:2px;">ئاگەداریەکانم</div><div class="section-sub" style="margin-bottom:0;">هەموو ئاگەداری و بارودۆخی داواکاریەکانت لێرەن.</div></div>
    <div style="display:flex; gap:8px; flex-wrap:wrap;">
      ${feed.some(n => !n.read) ? `<button class="btn ghost small" onclick="markAllNotifsRead()">هەمووی وەک خوێندراوە نیشانبدە</button>` : ''}
      ${feed.some(n => n.read) ? `<button class="btn ghost small" onclick="clearReadNotifs()">سڕینەوەی خوێندراوەکان</button>` : ''}
    </div>
  </div>

  ${feed.length === 0 ? `<div class="empty" style="padding:26px 20px;">هیچ ئاگەدارییەک نییە هێشتا.</div>` : `
  <div class="notif-list stagger" style="margin:16px 0 28px;">
    ${feed.map(n => `
      <div class="notif-item ${n.read ? '' : 'unread'}" role="button" tabindex="0" onclick="openNotification('${escapeHtml(n.id)}')" onkeydown="if(event.key==='Enter'){openNotification('${escapeHtml(n.id)}')}">
        <div class="notif-dot"></div>
        <div style="flex:1;">
          <div class="notif-title">${escapeHtml(n.title)}</div>
          ${n.body ? `<div class="notif-body">${escapeHtml(n.body)}</div>` : ''}
          <div class="notif-time">${timeAgo(n.created_at)}</div>
        </div>
      </div>`).join('')}
  </div>`}

  <div class="section-title" style="font-size:18px;">داواکاریەکانم</div>
  ${mine.length === 0 ? `<div class="empty">هێشتا هیچ داواکاریەکت نەناردووە.<br><button class="btn" style="margin-top:14px;" onclick="setView('home')">دەستپێبکە</button></div>` : mine.map(o => `
    <div class="order-row" style="flex-direction:column; align-items:stretch;">
      <div class="row-between" style="margin-top:0;">
        <div style="display:flex; gap:12px; align-items:flex-start;">
          ${o.image_path ? `<img src="${fileUrl(o.image_path)}" alt="" class="order-thumb" loading="lazy">` : ''}
          <div>
            <div style="font-weight:800;">${escapeHtml(o.title)}</div>
            <div class="meta">${o.type === 'quiz' ? 'لە ڕێگەی پرسیارەکان' : 'بۆکسی تایبەت'} ·
              ${o.original_price ? `<s class="num">${money(o.original_price)}</s> ` : ''}<span class="num">${money(o.price)}</span>
              ${o.discount_code ? ' · 🎟️ داشکاندن' : ''}${o.for_other ? ` · 🎁 بۆ ${escapeHtml(o.recipient_name || 'کەسێکی تر')}` : ''}</div>
            <div class="meta">${fmtDateTime(o.created_at)} · ژمارە: <span class="num">#${escapeHtml(o.id.slice(0, 8))}</span></div>
          </div>
        </div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          ${statusBadge(o.status)}
          ${paymentBadge(o)}
          ${['pending', 'approved'].includes(o.status) && ['unpaid', 'pending'].includes(o.payment_status) ? `<button class="btn gold small" onclick="openPayModal('${escapeHtml(o.id)}')">💳 ${o.payment_status === 'pending' ? 'تەواوکردنی پارەدان' : 'پارەدان'}</button>` : ''}
          <button class="btn ghost small" onclick="openChat('${escapeHtml(o.id)}')">💬 چات${o.messages && o.messages.length ? ` (${o.messages.length})` : ''}</button>
          ${o.status === 'pending' ? `<button class="btn ghost small" onclick="cancelMyOrder('${escapeHtml(o.id)}')">هەڵوەشاندنەوە</button>` : ''}
        </div>
      </div>
      ${o.status === 'approved' ? renderDeliveryTracker(o) : ''}
    </div>`).join('')}`;
}

async function cancelMyOrder(id) {
  const o = (state.myOrders || []).find(x => x.id === id);
  const paid = o && o.payment_status === 'paid';
  if (!confirm(paid ? 'دڵنیایت لە هەڵوەشاندنەوەی ئەم داواکاریە؟ ئەو پارەیەی داوتە بۆت دەگەڕێندرێتەوە.' : 'دڵنیایت لە هەڵوەشاندنەوەی ئەم داواکاریە؟')) return;
  try {
    await api(`/orders/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
    toast('داواکاریەکە هەڵوەشێنرایەوە');
    await loadMyOrders();
  } catch (e) { toast(e.message, 'error'); }
}

function renderDeliveryTracker(o) {
  const steps = ['پەسەندکرا', o.payment_status === 'cod' ? 'پارە لە گەیاندن' : 'پارەدان', 'ئامادەکردن و گەیاندن', 'گەیشتە دەست'];
  const paidStep = o.payment_status === 'paid' || o.payment_status === 'cod';
  const activeIdx = o.delivered ? 3 : paidStep ? 2 : 1;
  return `
  <div class="delivery-tracker">
    ${steps.map((s, i) => `
      <div class="dt-step ${i <= activeIdx ? 'done' : ''}">
        <div class="dt-dot">${i < activeIdx ? '✓' : (i === activeIdx ? '●' : '')}</div>
        <div class="dt-label">${s}</div>
      </div>
      ${i < steps.length - 1 ? `<div class="dt-line ${i < activeIdx ? 'done' : ''}"></div>` : ''}
    `).join('')}
  </div>
  ${o.delivered && o.delivered_at ? `<div class="meta" style="text-align:center; margin-top:4px;">🎁 گەیشتە دەستت لە ${fmtDate(o.delivered_at)}</div>` : ''}`;
}

/* ============ FEED (community posts) ============ */
async function loadFeed({ quiet = false } = {}) {
  try {
    const [feedData, statusData] = await Promise.all([
      api(state.feedTab === 'saved' ? '/posts/saved/mine' : '/posts'),
      state.feedTab === 'saved' ? Promise.resolve(null) : api('/posts/status/mine'),
    ]);
    if (state.feedTab === 'saved') state.feedSavedPosts = feedData.posts;
    else {
      state.feedPosts = feedData.posts; state.feedHasMore = !!feedData.hasMore; state.feedPostedToday = statusData.postedToday; state.feedLoaded = true; state.feedFresh = true;
      saveCache(FEED_CACHE, { posts: feedData.posts.slice(0, 10), hasMore: true });
    }
    if (state.view === 'feed' || state.view === 'home') render();
  } catch (e) { if (!quiet) toast(e.message, 'error'); }
}
async function loadMorePosts() {
  const last = state.feedPosts[state.feedPosts.length - 1];
  if (!last) return;
  try {
    const data = await api(`/posts?before=${encodeURIComponent(last.seq)}`);
    state.feedPosts = state.feedPosts.concat(data.posts);
    state.feedHasMore = !!data.hasMore;
    render();
  } catch (e) { toast(e.message, 'error'); }
}
function setFeedTab(t) { state.feedTab = t; render(); loadFeed(); }
function onFeedImage(input) {
  const f = input.files[0] || null;
  if (f && !validImageFile(f)) { input.value = ''; state.feedComposerImage = null; return; }
  state.feedComposerImage = f;
  if (state.feedComposerPreview) URL.revokeObjectURL(state.feedComposerPreview);
  state.feedComposerPreview = f ? URL.createObjectURL(f) : null;
  const box = document.getElementById('composerPreview');
  if (box) box.innerHTML = state.feedComposerPreview ? `<img src="${state.feedComposerPreview}" alt="" class="composer-img">` : '';
}

function renderFeed() {
  const posts = state.feedTab === 'saved' ? state.feedSavedPosts : state.feedPosts;
  return `
  <div class="section-title">کۆمەڵگای دیاری بۆکس</div>
  <div class="section-sub">بیرۆکە و بۆکسی دڵخوازی خۆت لەگەڵ خەڵکی تر بڵاو بکەرەوە.</div>
  <div class="tabs">
    <div class="tab ${state.feedTab === 'all' ? 'active' : ''}" onclick="setFeedTab('all')">هەموو پۆستەکان</div>
    <div class="tab ${state.feedTab === 'saved' ? 'active' : ''}" onclick="setFeedTab('saved')">هەڵگیراوەکانم</div>
  </div>

  ${state.feedTab === 'all' ? renderComposer(state.user || {}) : ''}

  ${posts.length === 0 ? `<div class="empty" style="padding:26px 20px;">${state.feedTab === 'saved' ? 'هێشتا هیچ پۆستێکت هەڵنەگرتووە.' : 'هێشتا هیچ پۆستێک نییە. یەکەم کەس بە کە پۆست دەکات!'}</div>` : `
  <div class="feed-list">
    ${posts.map(p => renderPostCard(p)).join('')}
  </div>
  ${state.feedTab === 'all' && state.feedHasMore ? `<div style="text-align:center; margin-top:18px;"><button class="btn ghost" onclick="loadMorePosts()">پۆستی زیاتر</button></div>` : ''}`}`;
}

function renderPostCard(p) {
  const canDelete = state.user && (state.user.role === 'admin' || state.user.id === p.user_id);
  const comments = state.feedOpenComments[p.id];
  const pid = escapeHtml(p.id);
  const likes = Number(p.reaction_count || 0), ncom = Number(p.comment_count || 0);
  return `
  <article class="post-card fb" data-key="post-${pid}">
    <div class="post-head">
      ${profileLink(p.user_id, avatarHtml(p.author_avatar, 42))}
      <div class="post-who">
        ${profileLink(p.user_id, `<b>${escapeHtml(p.author_name)}</b>`)}
        <span class="meta" title="${escapeHtml(fmtDateTime(p.created_at))}">${timeAgo(p.created_at)} · 🌍</span>
      </div>
      ${canDelete ? `<button class="icon-btn small" title="سڕینەوە" aria-label="سڕینەوەی پۆست" onclick="deletePost('${pid}')"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13"/><path d="M10 11v5.5M14 11v5.5"/></svg></button>` : ''}
    </div>
    ${p.text ? `<p class="post-text">${escapeHtml(p.text)}</p>` : ''}
    ${p.image_path ? `<img src="${fileUrl(p.image_path)}" alt="" loading="lazy" class="post-img" onclick="openImage(this.src)">` : ''}
    ${likes || ncom ? `
    <div class="post-stats">
      <span>${likes ? `<span class="like-dot">❤</span> <span class="num">${likes}</span>` : ''}</span>
      <button type="button" class="link-btn" onclick="toggleComments('${pid}')">${ncom ? `<span class="num">${ncom}</span> کۆمێنت` : ''}</button>
    </div>` : ''}
    <div class="post-actions">
      <button type="button" class="${p.reacted_by_me ? 'on' : ''}" aria-pressed="${!!p.reacted_by_me}" onclick="reactToPost('${pid}')">${p.reacted_by_me ? '❤️' : '🤍'} حەزم لێیە</button>
      <button type="button" onclick="toggleComments('${pid}')">💬 کۆمێنت</button>
      <button type="button" class="${p.saved_by_me ? 'on' : ''}" aria-pressed="${!!p.saved_by_me}" onclick="toggleSavePost('${pid}')">🔖 ${p.saved_by_me ? 'هەڵگیراوە' : 'هەڵگرتن'}</button>
    </div>
    ${comments ? `
      <div class="post-comments">
        ${comments.length === 0 ? `<div class="meta">هێشتا کۆمێنتێک نییە — یەکەم کەس بە.</div>` : comments.map(c => `
          <div class="comment">
            ${profileLink(c.user_id, avatarHtml(c.author_avatar, 30))}
            <div class="bubble">${profileLink(c.user_id, `<b>${escapeHtml(c.author_name)}</b>`)}<div>${escapeHtml(c.text)}</div></div>
            <div class="comment-meta"><span>${timeAgo(c.created_at)}</span>${(state.user && (state.user.role === 'admin' || state.user.id === c.user_id)) ? `<button type="button" class="link-btn" onclick="deleteComment('${escapeHtml(c.id)}','${pid}')">سڕینەوە</button>` : ''}</div>
          </div>`).join('')}
        <div class="comment-form">
          ${avatarHtml(state.user && state.user.avatar_path, 30)}
          <input type="text" maxlength="500" placeholder="کۆمێنتێک بنووسە..." id="comment-input-${pid}" onkeydown="if(event.key==='Enter'){addComment('${pid}')}">
          <button class="btn small" onclick="addComment('${pid}')" aria-label="ناردن">➤</button>
        </div>
      </div>` : ''}
  </article>`;
}

function openImage(src) {
  document.getElementById('modalRoot').innerHTML = `
  <div class="modal-bg" onclick="closeModal()">
    <img src="${escapeHtml(src)}" alt="" class="lightbox-img">
  </div>`;
}

async function submitPost() {
  const text = (document.getElementById('feedText').value || '').trim();
  if (!text && !state.feedComposerImage) { toast('تکایە دەق بنووسە یان وێنەیەک زیاد بکە'); return; }
  const form = new FormData();
  form.append('text', text);
  if (state.feedComposerImage) form.append('image', state.feedComposerImage);
  const btn = document.getElementById('postBtn');
  if (btn) btn.disabled = true;
  try {
    await api('/posts', { method: 'POST', body: form, isForm: true });
    state.feedComposerText = '';
    state.feedComposerImage = null;
    if (state.feedComposerPreview) URL.revokeObjectURL(state.feedComposerPreview);
    state.feedComposerPreview = null;
    state.composerOpen = false;
    toast('پۆستەکەت بڵاوکرایەوە 🎉', 'success');
    await loadFeed();
  } catch (e) {
    toast(e.message, 'error');
    if (btn) btn.disabled = false;
  }
}

async function deletePost(id) {
  if (!confirm('دڵنیایت لە سڕینەوەی ئەم پۆستە؟')) return;
  try { await api(`/posts/${id}`, { method: 'DELETE' }); toast('سڕایەوە'); await loadFeed(); }
  catch (e) { toast(e.message, 'error'); }
}

async function reactToPost(id) {
  const list = state.feedTab === 'saved' ? state.feedSavedPosts : state.feedPosts;
  const p = list.find(x => x.id === id);
  if (!p || p._reacting) return;
  // show it at once; the server confirms (or we undo)
  const before = { reacted_by_me: p.reacted_by_me, reaction_count: p.reaction_count };
  p._reacting = true;
  p.reacted_by_me = !before.reacted_by_me;
  p.reaction_count = Math.max(0, Number(before.reaction_count || 0) + (p.reacted_by_me ? 1 : -1));
  render();
  try {
    const data = await api(`/posts/${id}/react`, { method: 'POST' });
    p.reaction_count = data.reaction_count; p.reacted_by_me = data.reacted_by_me;
  } catch (e) { Object.assign(p, before); toast(e.message, 'error'); }
  p._reacting = false;
  render();
}

async function toggleSavePost(id) {
  const list = state.feedTab === 'saved' ? state.feedSavedPosts : state.feedPosts;
  const p = list.find(x => x.id === id);
  if (!p || p._saving) return;
  const was = !!p.saved_by_me;
  p._saving = true;
  p.saved_by_me = !was;
  render();
  toast(!was ? 'زیادکرا بۆ هەڵگیراوەکان' : 'لابرا لە هەڵگیراوەکان');
  try {
    const data = await api(`/posts/${id}/save`, { method: 'POST' });
    p.saved_by_me = data.saved_by_me;
    if (state.feedTab === 'saved') loadFeed();
  } catch (e) { p.saved_by_me = was; toast(e.message, 'error'); }
  p._saving = false;
  render();
}

async function toggleComments(id) {
  if (state.feedOpenComments[id]) { delete state.feedOpenComments[id]; render(); return; }
  try {
    const data = await api(`/posts/${id}/comments`);
    state.feedOpenComments[id] = data.comments;
    render();
  } catch (e) { toast(e.message, 'error'); }
}

async function addComment(postId) {
  const input = document.getElementById(`comment-input-${postId}`);
  const text = (input.value || '').trim();
  if (!text) return;
  try {
    const data = await api(`/posts/${postId}/comments`, { method: 'POST', body: { text } });
    state.feedOpenComments[postId] = data.comments;
    const list = state.feedTab === 'saved' ? state.feedSavedPosts : state.feedPosts;
    const p = list.find(x => x.id === postId);
    if (p) p.comment_count = data.comments.length;
    render();
  } catch (e) { toast(e.message, 'error'); }
}

async function deleteComment(commentId, postId) {
  try {
    await api(`/posts/comments/${commentId}`, { method: 'DELETE' });
    const data = await api(`/posts/${postId}/comments`);
    state.feedOpenComments[postId] = data.comments;
    const list = state.feedTab === 'saved' ? state.feedSavedPosts : state.feedPosts;
    const p = list.find(x => x.id === postId);
    if (p) p.comment_count = data.comments.length;
    render();
  } catch (e) { toast(e.message, 'error'); }
}

/* ============ DAILY GAME ============ */
let gamePollTimer = null;
let serverClockOffset = 0; // serverTime - clientTime, so countdowns are right even if the device clock is off
let lastGameQuestionKey = null;
let gameAnswerResult = null; // { key, correct }

function startGamePolling() {
  stopGamePolling();
  // Countdowns tick every second via updateGameCountdowns (see init) without re-rendering the page.
  gamePollTimer = setInterval(() => { if (!document.hidden) loadGameState(); }, 2000);
}
function stopGamePolling() {
  if (gamePollTimer) { clearInterval(gamePollTimer); gamePollTimer = null; }
}
function serverNow() { return Date.now() + serverClockOffset; }

async function loadGameState() {
  try {
    const t0 = Date.now();
    const data = await api('/game/current');
    if (data.server_time) {
      const rtt = Date.now() - t0;
      serverClockOffset = new Date(data.server_time).getTime() + rtt / 2 - Date.now();
    }
    const g = data.session;
    if (g && g.status === 'live') {
      g._deadline = serverNow() + (g.seconds_left || 0) * 1000;
      const key = `${g.id}:${g.current_question_idx}`;
      if (key !== lastGameQuestionKey) { lastGameQuestionKey = key; gameAnswerResult = null; }
    }
    const prev = state.gameSession;
    state.gameSession = g;
    if (state.view === 'game') {
      // Avoid needless re-renders (keeps focus/scroll steady): only when something meaningful changed.
      const sig = s => s ? JSON.stringify([s.id, s.status, s.current_question_idx, s.joined, s.eliminated, s.already_answered, s.alive_count, s.participant_count, s.winner && s.winner.id]) : '';
      if (sig(prev) !== sig(g)) render();
    }
    if (state.view === 'home') renderGameBanner();
    if (state.user) renderNav();
  } catch (e) { /* silent */ }
}
async function loadGameHistory() {
  try {
    const data = await api('/game/history');
    state.gameHistory = data.history;
    if (state.view === 'game') render();
  } catch (e) { /* silent */ }
}
/* ---------- offers (daily game + discount codes) need a verified phone ---------- */
function offersLocked() { return !!state.user && state.user.can_use_offers === false; }
function offerLockHtml(what) {
  const u = state.user || {};
  return `
  <div class="offer-lock">
    <div class="offer-lock-icon">🔒</div>
    <div style="flex:1; min-width:0;">
      <b>${escapeHtml(what)} تەنها بۆ ئەکاونتی پشتڕاستکراوەیە</b>
      <div class="meta">${u.phone_pending
        ? '⏳ ژمارەکەت چاوەڕێی پەسەندکردنی ئەدمینە. دوای پەسەندکردن دەتوانیت سوودی لێ وەربگریت — یان ئێستا بە Telegram پشتڕاستی بکەرەوە.'
        : 'بۆ بەکارهێنانی ئۆفەر و داشکاندنەکان، ژمارەی مۆبایلەکەت پشتڕاست بکەرەوە.'}</div>
    </div>
    <button type="button" class="btn small" onclick="closeModal(); startPhoneChange()">پشتڕاستکردنەوە</button>
  </div>`;
}
async function joinGame() {
  if (offersLocked()) { setView('game'); return; }
  try {
    await api('/game/join', { method: 'POST' });
    toast('بەشداریت کرد! چاوەڕێی دەستپێکردنی یاری بە 🎮', 'success');
    await loadGameState();
    render();
  } catch (e) { toast(e.message, 'error'); }
}
async function answerGame(optionIdx) {
  const g = state.gameSession;
  if (!g || g.already_answered) return;
  g.already_answered = true; // optimistic: block double taps
  document.querySelectorAll('.opt-list .opt').forEach((el, i) => { el.classList.add('locked'); if (i === optionIdx) el.classList.add('sel'); });
  try {
    const data = await api('/game/answer', { method: 'POST', body: { optionIdx } });
    gameAnswerResult = { key: `${g.id}:${g.current_question_idx}`, correct: data.correct };
    toast(data.correct ? '✅ وەڵامی ڕاست! چاوەڕێی پرسیاری داهاتوو بە' : '❌ وەڵامی هەڵە — دەرکرایت لە یاریەکە', data.correct ? 'success' : 'error');
  } catch (e) {
    toast(e.message, 'error');
  }
  await loadGameState();
  render();
}

function countdownParts(targetMs) {
  const diff = Math.max(0, targetMs - serverNow());
  const h = Math.floor(diff / 3600000), m = Math.floor((diff % 3600000) / 60000), s = Math.floor((diff % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
function gameCountdownText(scheduledAt) {
  const d = parseDate(scheduledAt);
  return d ? countdownParts(d.getTime()) : '--:--:--';
}
function updateGameCountdowns() {
  const g = state.gameSession;
  if (!g) return;
  document.querySelectorAll('[data-countdown]').forEach(el => { el.textContent = gameCountdownText(el.getAttribute('data-countdown')); });
  if (g.status === 'live' && g._deadline) {
    const left = Math.max(0, Math.ceil((g._deadline - serverNow()) / 1000));
    const el = document.getElementById('gameSecondsLeft');
    if (el) {
      el.textContent = `⏱ ${left}`;
      el.classList.toggle('urgent', left <= 5);
    }
    const bar = document.getElementById('gameTimeBar');
    if (bar) bar.style.width = `${Math.min(100, (left / (g.question_duration_seconds || 30)) * 100)}%`;
  }
}

function renderGameBanner() {
  const el = document.getElementById('gameBanner');
  if (el) el.innerHTML = gameBannerHtml();
}
function gameBannerHtml() {
  const g = state.gameSession;
  if (!g || g.status === 'canceled' || g.status === 'finished') return '';
  if (g.status === 'scheduled') {
    return `
    <div class="card game-banner" onclick="setView('game')">
      <div class="row-between" style="align-items:center; margin-top:0;">
        <div><div style="font-weight:800;">🎮 یاریی ڕۆژانەی داشکاندن — ${Number(g.discount_percent)}٪</div><div class="meta">دەستپێدەکات لە <span class="num" data-countdown="${escapeHtml(g.scheduled_at)}">${gameCountdownText(g.scheduled_at)}</span></div></div>
        <button class="btn small">${g.joined ? 'بەشدارت کردووە ✓' : 'بەشداریکردن'}</button>
      </div>
    </div>`;
  } else if (g.status === 'live') {
    return `
    <div class="card game-banner live" onclick="setView('game')">
      <div class="row-between" style="align-items:center; margin-top:0;">
        <div><div style="font-weight:800;">🔴 یاری ئێستا چالاکە!</div><div class="meta">${Number(g.alive_count)} کەس ماوە لە یاریەکە</div></div>
        <button class="btn small gold">بینین</button>
      </div>
    </div>`;
  }
  return '';
}

function renderWinnersWall() {
  const h = (state.gameHistory || []).filter(x => x.winner_name);
  if (h.length === 0) return '';
  return `
  <div class="section-heading" style="margin-top:36px;"><h2>🏆 دیواری براوەکان</h2><p>دوایین براوەکانی یاریی ڕۆژانە</p></div>
  <div class="winners-row">
    ${h.map(w => `
      <div class="winner-chip">
        ${avatarHtml(w.winner_avatar, 34)}
        <div><div style="font-weight:800; font-size:13px;">${escapeHtml(w.winner_name)}</div><div class="meta" style="margin:0;">${fmtDate(w.finished_at)} · ${Number(w.discount_percent)}٪</div></div>
      </div>`).join('')}
  </div>`;
}

function renderGame() {
  const g = state.gameSession;
  if (!g) return `<div class="section-title">🎮 یاریی ڕۆژانە</div><div class="empty" style="padding:26px 20px;">هێشتا هیچ یاریەک خشتە نەکراوە.</div>${renderWinnersWall()}`;

  if (g.status === 'scheduled') {
    return `
    <div class="hero" style="padding-top:10px;">
      <div class="eyebrow">🎮 یاریی ڕۆژانەی داشکاندن</div>
      <h1 class="display" style="font-size:26px;">یاری بەم زووانە دەستپێدەکات</h1>
      <p class="lead">وەڵامی هەموو پرسیارەکان بە ڕاستی و خێرایی بدەرەوە. خێراترین کەس کە تا کۆتایی دەمێنێتەوە داشکاندنی ${Number(g.discount_percent)}٪ بەدەست دەهێنێت!</p>
    </div>
    <div class="card" style="max-width:420px; margin:0 auto; text-align:center;">
      <div class="stat-num num" style="font-size:34px; margin-bottom:6px;" data-countdown="${escapeHtml(g.scheduled_at)}">${gameCountdownText(g.scheduled_at)}</div>
      <div class="meta" style="margin-bottom:4px;">کاتی دەستپێکردن: ${fmtDateTime(g.scheduled_at)}</div>
      <div class="meta" style="margin-bottom:16px;">${Number(g.participant_count)} کەس ئامادەن · ${Number(g.question_duration_seconds)} چرکە بۆ هەر پرسیارێک</div>
      ${g.joined ? `<div class="empty" style="padding:14px;">✅ بەشداریت کردووە، چاوەڕێبە...</div>` : offersLocked() ? offerLockHtml('یاریی ڕۆژانە') : `<button class="btn" onclick="joinGame()">بەشداریکردن لە یاریەکە</button>`}
    </div>
    <div class="card game-rules">
      <div style="font-weight:800; margin-bottom:8px;">📜 یاساکانی یاری</div>
      <ol>
        <li>پێش دەستپێکردن (یان لە کاتی پرسیاری یەکەم) بەشداری بکە.</li>
        <li>بۆ هەر پرسیارێک ${Number(g.question_duration_seconds)} چرکەت هەیە. وەڵامی هەڵە یان وەڵام نەدانەوە = دەرچوون.</li>
        <li>ئەوانەی تا کۆتایی دەمێننەوە، خێراترینیان دەبێتە براوە و کۆدی داشکاندن وەردەگرێت.</li>
      </ol>
    </div>
    ${renderWinnersWall()}`;
  }

  if (g.status === 'live') {
    if (!g.joined) {
      return `
      <div class="section-title">🔴 یاری ئێستا چالاکە</div>
      <div class="card" style="max-width:420px; margin:0 auto; text-align:center;">
        ${g.current_question_idx === 0
          ? (offersLocked() ? offerLockHtml('یاریی ڕۆژانە') : `<p>یاریەکە دەستیپێکردووە، بەڵام هێشتا لە پرسیاری یەکەمدایە — خێرا بەشداری بکە!</p><button class="btn" onclick="joinGame()">بەشداریکردن</button>`)
          : `<p>یاریەکە تێپەڕیوە بۆ پرسیاری ${Number(g.current_question_idx) + 1}، ئیتر ناتوانیت بەشداری بکەیت.</p><div class="meta">${Number(g.alive_count)} کەس هێشتا ماونەتەوە</div>`}
      </div>`;
    }
    if (g.eliminated) {
      return `
      <div class="section-title">😢 دەرکرایت لە یاریەکە</div>
      <div class="card" style="max-width:420px; margin:0 auto; text-align:center;">
        <p>هەوڵێکی باش بوو! سبەینێ دووبارە هەوڵبدەرەوە.</p>
        <div class="meta">${Number(g.alive_count)} کەس هێشتا ماونەتەوە لە یاریەکە...</div>
      </div>`;
    }
    if (!g.question) {
      return `<div class="section-title">🎮 یاری</div><div class="empty">چاوەڕوانی پرسیاری داهاتوو بە...</div>`;
    }
    const left = g._deadline ? Math.max(0, Math.ceil((g._deadline - serverNow()) / 1000)) : g.seconds_left;
    const result = gameAnswerResult && gameAnswerResult.key === `${g.id}:${g.current_question_idx}` ? gameAnswerResult : null;
    return `
    <div class="card" style="max-width:520px; margin:0 auto;">
      <div class="row-between" style="align-items:center; margin:0 0 10px;">
        <span class="badge approved">پرسیار ${Number(g.current_question_idx) + 1} / ${Number(g.total_questions)}</span>
        <span id="gameSecondsLeft" class="stat-num num game-timer ${left <= 5 ? 'urgent' : ''}">⏱ ${left}</span>
      </div>
      <div class="time-bar"><div id="gameTimeBar" style="width:${Math.min(100, (left / (g.question_duration_seconds || 30)) * 100)}%"></div></div>
      <div class="q-title" style="margin:16px 0;">${escapeHtml(g.question.text)}</div>
      ${g.already_answered
        ? `<div class="empty" style="padding:16px;">${result ? (result.correct ? '✅ وەڵامەکەت ڕاست بوو!' : '❌ وەڵامەکەت هەڵە بوو') : 'وەڵامت دایەوە'} — چاوەڕێی پرسیاری داهاتوو بە...</div>`
        : `<div class="opt-list">${g.question.options.map((o, i) => `<div class="opt" role="button" tabindex="0" onclick="answerGame(${i})" onkeydown="if(event.key==='Enter'){answerGame(${i})}">${escapeHtml(o)}</div>`).join('')}</div>`}
      <div class="meta" style="text-align:center; margin-top:10px;">${Number(g.alive_count)} کەس هێشتا ماونەتەوە</div>
    </div>`;
  }

  if (g.status === 'finished') {
    return `
    <div class="hero" style="padding-top:10px;">
      <div class="eyebrow">🎮 یاریی ئەمڕۆ تەواو بوو</div>
      <h1 class="display" style="font-size:26px;">${g.winner ? 'پیرۆزە بۆ براوەکە!' : 'کەس نەگەیشتە کۆتایی'}</h1>
    </div>
    ${g.winner ? `
    <div class="card" style="max-width:420px; margin:0 auto; text-align:center;">
      ${g.winner.avatar_path ? `<img src="${fileUrl(g.winner.avatar_path)}" alt="" style="width:84px; height:84px; border-radius:50%; object-fit:cover; margin:0 auto 12px; display:block; border:3px solid var(--gold);">` : `<div style="font-size:50px;">🏆</div>`}
      <div style="font-weight:800; font-size:18px;">${escapeHtml(g.winner.name)}</div>
      <div class="meta">براوەی یاریی ئەمڕۆ</div>
      ${g.my_discount_code ? `
        <div class="card" style="margin-top:16px; background:var(--gold-soft);">
          <div style="font-weight:800;">🎉 پیرۆزە! داشکاندنی ${Number(g.my_discount_code.percent)}٪ بۆت چالاککرا</div>
          <div class="meta" style="margin-top:6px;">کۆدەکەت: <span class="num">${escapeHtml(g.my_discount_code.code)}</span></div>
          ${g.my_discount_code.store ? `<div class="meta" style="margin-top:6px;">🏪 سپۆنسەر: <b>${escapeHtml(g.my_discount_code.store.name)}</b> — داشکاندنەکە لەسەر کاڵاکانی ئەم فرۆشگایەیە.</div>` : ''}
          <div class="meta">${g.my_discount_code.used ? '✅ بەکارهێنراوە' : 'کاتێک داواکاریەک دەنێریت، خۆکار پێشنیارت دەکرێت'}</div>
          ${g.my_discount_code.store && !g.my_discount_code.used ? `<button class="btn gold small" style="margin-top:10px;" onclick="openStore('${escapeHtml(g.my_discount_code.store.id)}')">🛍️ بچۆ بۆ فرۆشگاکە</button>` : ''}
        </div>` : ''}
    </div>` : `<div class="empty" style="max-width:420px; margin:0 auto;">هیچ کەسێک نەیتوانی هەموو پرسیارەکان ڕاست وەڵام بداتەوە. یاریی داهاتوو بەخت هەڵبژێرە!</div>`}
    ${g.next_scheduled_at ? `<div class="card" style="max-width:420px; margin:18px auto 0; text-align:center;"><div class="meta">یاریی داهاتوو دەستپێدەکات لە</div><div class="stat-num num" data-countdown="${escapeHtml(g.next_scheduled_at)}">${gameCountdownText(g.next_scheduled_at)}</div></div>` : ''}
    ${renderWinnersWall()}`;
  }

  return `<div class="empty">یاریەک نییە ئێستا.</div>`;
}

/* ============ ADMIN ============ */
async function loadAdminData() {
  loadAdminStores();
  try {
    const [ordersData, usersData, statsData, questionsData, itemsData, templatesData, gameSettingsData, gameQuestionsData, gameSessionsData] = await Promise.all([
      api('/orders'), api('/users'), api('/admin/stats'),
      api('/admin/questions'), api('/admin/items'), api('/admin/templates'),
      api('/admin/game/settings'), api('/admin/game/questions'), api('/admin/game/sessions'),
    ]);
    loadAdminPhones();
    api('/admin/shop/settings').then(d => {
      state.adminShopSettings = d.settings;
      const box = document.getElementById('autoApproveBox');
      if (box) box.outerHTML = renderAutoApproveBox();
    }).catch(() => {});
    state.adminOrders = ordersData.orders;
    state.adminUsers = usersData.users;
    state.adminStats = statsData;
    state.adminQuestions = questionsData.questions;
    state.adminItems = itemsData.items;
    state.adminTemplates = templatesData.templates;
    state.adminGameSettings = gameSettingsData.settings;
    state.adminTimezone = gameSettingsData.timezone;
    state.adminGameQuestions = gameQuestionsData.questions;
    state.adminGameSessions = gameSessionsData.sessions;
    if (state.view === 'admin') render();
  } catch (e) { toast(e.message, 'error'); }
}

function setAdminTab(k) { state.adminTab = k; render(); }

/* ---------- phone numbers waiting for approval (people without Telegram) ---------- */
async function loadAdminPhones() {
  try {
    state.adminPhones = (await api('/admin/phones')).requests;
    if (state.view === 'admin') render();
  } catch (e) { /* the tab shows the error-free empty state */ }
}
function renderAdminPhones() {
  const list = state.adminPhones || [];
  const intro = `<div class="meta" style="margin-bottom:12px;">ئەمانە ئەو کەسانەن کە Telegramـیان نییە و ژمارەکەیان بە دەست نووسیوە. پێش پەسەندکردن، پەیوەندییان پێوە بکە (بۆ نموونە پەیوەندی تەلەفۆنی) بۆ ئەوەی دڵنیابیت ژمارەکە هی خۆیانە.</div>`;
  if (!list.length) return intro + `<div class="empty">هیچ ژمارەیەک چاوەڕێی پەسەندکردن نییە. ✅</div>`;
  return intro + list.map(u => {
    const id = escapeHtml(u.id);
    return `
    <div class="card" style="display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:10px;">
      ${profileLink(u.id, avatarHtml(u.avatar_path, 40))}
      <div style="flex:1; min-width:180px;">
        <div>${profileLink(u.id, `<b>${escapeHtml(u.name)}</b>`)} <span class="meta">${escapeHtml(u.email || '')}</span></div>
        <div style="margin-top:4px;"><a class="num" dir="ltr" href="tel:${escapeHtml(u.phone)}" style="font-size:1.1em; font-weight:700;">${escapeHtml(prettyPhone(u.phone))}</a></div>
        <div class="meta" style="margin-top:2px;">داواکراوە: ${fmtDate(u.phone_review_at)} · ${u.orders || 0} داواکاری</div>
        ${u.taken_by ? `<div class="meta" style="color:var(--danger,#dc2626); margin-top:2px;">⚠️ ئەم ژمارەیە پێشتر بۆ «${escapeHtml(u.taken_by)}» پشتڕاستکراوەتەوە</div>` : ''}
      </div>
      <div style="display:flex; gap:8px;">
        <button class="btn small" ${u.taken_by ? 'disabled' : ''} onclick="reviewPhone('${id}', true)">✓ پەسەندکردن</button>
        <button class="btn seal small" onclick="reviewPhone('${id}', false)">✕ ڕەتکردنەوە</button>
      </div>
    </div>`;
  }).join('');
}
async function reviewPhone(id, approve) {
  const u = (state.adminPhones || []).find(x => x.id === id);
  if (!approve && !confirm(`ژمارەی «${u ? u.name : ''}» ڕەت دەکرێتەوە و دەبێت ژمارەیەکی نوێ بنووسێت. دڵنیایت؟`)) return;
  try {
    await api(`/admin/phones/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, { method: 'POST' });
    toast(approve ? 'ژمارەکە پەسەند کرا ✅' : 'ژمارەکە ڕەتکرایەوە', approve ? 'success' : undefined);
    state.adminPhones = (state.adminPhones || []).filter(x => x.id !== id);
    if (state.adminStats) state.adminStats.phoneRequests = Math.max(0, (state.adminStats.phoneRequests || 1) - 1);
    render();
  } catch (e) { toast(e.message, 'error'); loadAdminPhones(); }
}

/** Re-renders only the admin list body while typing in a search box (keeps focus). */
function onAdminSearch(kind, value) {
  if (kind === 'orders') state.adminOrderSearch = value; else state.adminUserSearch = value;
  const box = document.getElementById('adminBody');
  if (box) box.innerHTML = adminTabBody();
}
function matches(q, ...fields) {
  if (!q) return true;
  const needle = q.trim().toLowerCase();
  return fields.some(f => String(f || '').toLowerCase().includes(needle));
}

function adminTabBody() {
  const orders = (state.adminOrders || []).filter(o => matches(state.adminOrderSearch, o.title, o.owner_name, o.owner_email, o.owner_phone, o.recipient_name, o.id));
  switch (state.adminTab) {
    case 'requests': return renderAdminRequests(orders);
    case 'pending': return renderAutoApproveBox() + renderAdminRequests(sortPendingForReview(orders.filter(o => o.status === 'pending')));
    case 'approved': return renderAdminRequests(orders.filter(o => o.status === 'approved'));
    case 'rejected': return renderAdminRequests(orders.filter(o => o.status === 'rejected' || o.status === 'canceled'));
    case 'users': return renderAdminUsers();
    case 'questions': return renderAdminQuestions();
    case 'items': return renderAdminItems();
    case 'boxes': return renderAdminBoxes();
    case 'game': return renderAdminGame();
    case 'stats': return renderAdminStats();
    case 'stores': return renderAdminStores();
    case 'phones': return renderAdminPhones();
    default: return '';
  }
}

function renderAdmin() {
  const c = state.adminStats || {};
  const tabs = [
    { k: 'stats', label: '📊 ئامار' },
    { k: 'pending', label: `چاوەڕوان (${c.pending || 0})` },
    { k: 'requests', label: `هەموو داواکاریەکان (${c.totalOrders || 0})` },
    { k: 'approved', label: `پەسەندکراوەکان (${c.approved || 0})` },
    { k: 'rejected', label: `ڕەتکراو/هەڵوەشاوە (${(c.rejected || 0) + (c.canceled || 0)})` },
    { k: 'users', label: `بەکارهێنەران (${c.totalUsers || 0})` },
    { k: 'phones', label: `📱 ژمارەکان${c.phoneRequests ? ` (${c.phoneRequests})` : ''}` },
    { k: 'questions', label: 'پرسیارەکان' },
    { k: 'items', label: 'ئایتمەکان' },
    { k: 'boxes', label: 'بۆکسی بۆنە' },
    { k: 'game', label: '🎮 یاریی ڕۆژانە' },
    { k: 'stores', label: `🏪 فرۆشگاکان<span id="adminStoreCount">${adminStorePendingCount() ? ` (${adminStorePendingCount()})` : ''}</span>` },
  ];
  const isOrderTab = ['requests', 'pending', 'approved', 'rejected'].includes(state.adminTab);
  return `
  <div class="row-between" style="align-items:flex-end; margin-top:0;">
    <div><div class="section-title">بەڕێوەبردنی دیاری بۆکس</div><div class="section-sub" style="margin-bottom:0;">ئەم بەشە تەنها بۆ خاوەن بەرنامەیە.</div></div>
    <div style="display:flex; gap:8px;">
      <button class="btn ghost small" onclick="loadAdminData()">🔄 نوێکردنەوە</button>
      <button class="btn ghost small" onclick="exportOrdersCsv()">⬇️ داواکاریەکان (CSV)</button>
    </div>
  </div>
  <div class="tabs" role="tablist" style="margin-top:18px;">
    ${tabs.map(t => `<div class="tab ${state.adminTab === t.k ? 'active' : ''}" role="tab" tabindex="0" aria-selected="${state.adminTab === t.k}" onclick="setAdminTab('${t.k}')" onkeydown="if(event.key==='Enter'){setAdminTab('${t.k}')}">${t.label}</div>`).join('')}
  </div>
  ${isOrderTab ? `<input type="search" class="search-box" placeholder="🔍 گەڕان بە ناو، ئیمەیل، مۆبایل یان ناونیشانی داواکاری..." value="${escapeHtml(state.adminOrderSearch)}" oninput="onAdminSearch('orders', this.value)">` : ''}
  ${state.adminTab === 'users' ? `<input type="search" class="search-box" placeholder="🔍 گەڕان بە ناو، ئیمەیل یان مۆبایل..." value="${escapeHtml(state.adminUserSearch)}" oninput="onAdminSearch('users', this.value)">` : ''}
  <div id="adminBody">${adminTabBody()}</div>`;
}

async function exportOrdersCsv() {
  try {
    const res = await fetch(`${API_BASE}/api/admin/orders.csv`, { headers: { Authorization: `Bearer ${state.token}` } });
    if (!res.ok) throw new Error('هەناردەکردن سەرکەوتوو نەبوو');
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `diaribox-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (e) { toast(e.message, 'error'); }
}

/** Paid orders that are waiting for a human come first: they are the ones to act on. */
function sortPendingForReview(list) {
  const rank = o => (o.payment_status === 'paid' ? 0 : o.payment_status === 'cod' ? 1 : 2);
  return list.slice().sort((a, b) => rank(a) - rank(b));
}
function renderAutoApproveBox() {
  const st = state.adminShopSettings;
  const on = !st || st.autoApprovePaid;
  return `
  <div class="auto-approve" id="autoApproveBox">
    <div class="toggle-line" style="margin:0;" onclick="toggleAutoApprove()" role="switch" aria-checked="${on}">
      <div class="switch${on ? ' on' : ''}"></div>
      <span><b>🤖 پەسەندکردنی ئۆتۆماتیکی</b></span>
    </div>
    <div class="meta">${on
      ? 'کاتێک کڕیار پارە دەدات و هەموو ئایتم و کاڵاکانی بەردەستن، داواکاریەکە خۆکار پەسەند دەکرێت. ئەگەر کڕیار داوایەکی تایبەتی نووسیبێت، بۆکسی پرسیار بێت، یان کاڵایەک نەمابێت، ئاگاداری تۆ دەکرێتەوە بۆ پەسەندکردن.'
      : 'ناچالاکە — هەموو داواکاریەکان، تەنانەت پارەدراوەکانیش، چاوەڕێی پەسەندکردنی تۆ دەکەن.'}</div>
  </div>`;
}
async function toggleAutoApprove() {
  const st = state.adminShopSettings;
  const next = !(!st || st.autoApprovePaid);
  try {
    state.adminShopSettings = (await api('/admin/shop/settings', { method: 'PUT', body: { autoApprovePaid: next } })).settings;
    const box = document.getElementById('autoApproveBox');
    if (box) box.outerHTML = renderAutoApproveBox();
    toast(next ? 'پەسەندکردنی ئۆتۆماتیکی چالاک کرا' : 'پەسەندکردنی ئۆتۆماتیکی ناچالاک کرا', 'success');
  } catch (e) { toast(e.message, 'error'); }
}

function renderAdminRequests(list) {
  if (!list || list.length === 0) return `<div class="empty">هیچ داواکاریەک لێرە نییە.</div>`;
  return list.map(o => {
    const id = escapeHtml(o.id);
    const details = o.details ? (o.details.length > 300 ? o.details.slice(0, 300) + '…' : o.details) : '';
    return `
    <div class="order-row">
      <div class="row-between" style="margin-top:0; align-items:flex-start;">
        <div style="display:flex; gap:12px; align-items:flex-start; min-width:0;">
          ${o.image_path ? `<a href="${fileUrl(o.image_path)}" target="_blank" rel="noopener"><img src="${fileUrl(o.image_path)}" alt="" class="order-thumb" loading="lazy"></a>` : ''}
          <div style="min-width:0;">
            <div style="font-weight:800;">${escapeHtml(o.title)} <span class="meta num">#${escapeHtml(o.id.slice(0, 8))}</span></div>
            <div class="meta">${personChip(o.user_id, o.owner_name, o.owner_avatar, 20)} · ${escapeHtml(o.owner_phone || 'بێ ژمارە')}${o.owner_phone ? (o.owner_phone_verified ? ' <span title="ژمارەکە پشتڕاستکراوەتەوە" style="color:var(--success,#16a34a)">✓</span>' : ' <span class="meta" title="ژمارەکە پشتڕاست نەکراوەتەوە">(پشتڕاست نەکراوە)</span>') : ''} · ${escapeHtml(o.owner_email || '')}</div>
            ${!o.for_other && o.owner_address ? `<div class="meta">📍 ${escapeHtml(o.owner_address)}</div>` : ''}
            ${o.for_other ? `<div class="meta">🎁 بۆ: ${escapeHtml(o.recipient_name || '')} · ${escapeHtml(o.recipient_phone || '')} · ${escapeHtml(o.recipient_address || '')}</div>` : ''}
            <div class="meta">${o.original_price ? `<s class="num">${money(o.original_price)}</s> ` : ''}<span class="num" style="font-weight:700; color:var(--green);">${money(o.price)}</span>${o.discount_code ? ` · 🎟️ ${escapeHtml(o.discount_code)}` : ''} · ${fmtDateTime(o.created_at)} · ${o.type === 'quiz' ? 'پرسیار' : 'بۆکسی تایبەت'}</div>
            ${(o.items || []).length ? `<div class="meta">📦 ${o.items.map(i => `${escapeHtml(i.label)} (${money(i.price)})${i.store_name ? ` <b>🏪 ${escapeHtml(i.store_name)}</b>` : ''}`).join('، ')}</div>` : ''}
            ${o.discount_amount ? `<div class="meta">🎮 داشکاندن: <span class="num">${money(o.discount_amount)}</span>${o.sponsor_store_id ? ' (سپۆنسەر: فرۆشگا)' : ''}</div>` : ''}
            ${details ? `<div class="meta" style="white-space:pre-line;">📝 ${escapeHtml(details)}</div>` : ''}
            ${o.status === 'pending' && o.review_reason ? `<div class="review-reason">⚠️ پێویستی بە پەسەندکردنی تۆیە: ${escapeHtml(o.review_reason)}</div>` : ''}
            ${o.auto_approved ? `<div class="meta">🤖 دوای پارەدان بە ئۆتۆماتیکی پەسەندکرا</div>` : ''}
          </div>
        </div>
        <div class="order-actions">
          ${statusBadge(o.status)}
          ${paymentBadge(o)}
          ${o.status === 'approved' && o.payment_status !== 'paid' ? `<button class="btn ghost small" onclick="adminMarkPaid('${id}')">💵 پارە وەرگیرا</button>` : ''}
          ${o.payment_status === 'refund_due' ? `<button class="btn seal small" onclick="adminMarkRefunded('${id}')">↩️ پارە گەڕێندرایەوە</button>` : ''}
          ${o.status === 'pending' ? `
            <button class="btn small" onclick="setOrderStatus('${id}','approved')">پەسەندکردن</button>
            <button class="btn seal small" onclick="setOrderStatus('${id}','rejected')">ڕەتکردنەوە</button>` : ''}
          ${o.status === 'approved' ? `
            <button class="btn ${o.delivered ? 'ghost' : 'gold'} small" onclick="toggleDelivered('${id}', ${o.delivered ? 'false' : 'true'})">
              ${o.delivered ? '✓ گەیشتووە' : '📦 نیشانکردن وەک گەیشتوو'}
            </button>` : ''}
          ${o.status === 'approved' || (o.status === 'rejected' && !['refund_due', 'refunded'].includes(o.payment_status)) ? `<button class="btn ghost small" title="گەڕاندنەوە بۆ چاوەڕوان" onclick="setOrderStatus('${id}','pending')">↩︎</button>` : ''}
          <button class="btn ghost small" onclick="openChat('${id}')">💬 چات${(o.messages || []).length ? ` (${o.messages.length})` : ''}</button>
        </div>
      </div>
    </div>`;
  }).join('');
}

async function toggleDelivered(id, delivered) {
  try {
    await api(`/orders/${encodeURIComponent(id)}/delivered`, { method: 'PATCH', body: { delivered } });
    toast(delivered ? 'وەک گەیشتوو نیشانکرا' : 'گەڕایەوە بۆ لە ڕێگەدا');
    await loadAdminData();
  } catch (e) { toast(e.message, 'error'); }
}

async function setOrderStatus(id, status) {
  const o = (state.adminOrders || []).find(x => x.id === id);
  if (status === 'rejected' && !confirm(o && o.payment_status === 'paid'
    ? 'پارەی ئەم داواکاریە دراوە. ئەگەر ڕەتی بکەیتەوە دەبێت پارەکە بگەڕێنیتەوە بۆ کڕیار. بەردەوام دەبیت؟'
    : 'دڵنیایت لە ڕەتکردنەوەی ئەم داواکاریە؟ کڕیار ئاگەدار دەکرێتەوە.')) return;
  if (status === 'approved' && o && o.status === 'pending' && !['paid', 'cod'].includes(o.payment_status)
    && !confirm('⚠️ کڕیار هێشتا پارەی نەداوە. هەر پەسەندی دەکەیت؟')) return;
  try {
    await api(`/orders/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { status } });
    toast({ approved: 'داواکاریەکە پەسەند کرا', rejected: 'داواکاریەکە ڕەتکرایەوە', pending: 'گەڕایەوە بۆ چاوەڕوان' }[status], 'success');
    await loadAdminData();
  } catch (e) { toast(e.message, 'error'); }
}

/* ---------- admin: users ---------- */
function renderAdminUsers() {
  const users = (state.adminUsers || []).filter(u => matches(state.adminUserSearch, u.name, u.email, u.phone));
  if (users.length === 0) return `<div class="empty">هیچ بەکارهێنەرێک نەدۆزرایەوە.</div>`;
  return `<div class="card" style="overflow:auto; padding:10px 14px;"><table><thead><tr>
      <th>ناو</th><th>ئیمەیل</th><th>مۆبایل</th><th>تۆمار</th><th>ڕۆڵ</th><th>دۆخ</th><th></th>
    </tr></thead><tbody>
    ${users.map(u => {
      const id = escapeHtml(u.id);
      const isMe = state.user && u.id === state.user.id;
      return `<tr>
      <td>${personChip(u.id, u.name, u.avatar_path, 26)}</td>
      <td>${escapeHtml(u.email)}</td>
      <td class="num">${escapeHtml(u.phone || '-')}${u.phone ? (u.phone_verified ? ' <span title="پشتڕاستکراوەتەوە" style="color:var(--success,#16a34a)">✓</span>' : u.phone_pending ? ' <span class="meta" title="چاوەڕێی پەسەندکردنی ئەدمینە">⏳</span>' : '') : ''}</td>
      <td class="num" style="white-space:nowrap;">${fmtDate(u.created_at)}</td>
      <td><span class="badge ${u.role === 'admin' ? 'approved' : 'pending'}">${u.role === 'admin' ? 'ئەدمین' : 'کڕیار'}</span></td>
      <td>${u.blocked ? '<span class="badge rejected">بلۆککراوە</span>' : '<span class="badge approved">چالاک</span>'}</td>
      <td style="white-space:nowrap;">
        <button class="btn ghost small" onclick="openUserDetail('${id}')">وردەکاری</button>
        ${u.role !== 'admin' ? `
          <button class="btn ghost small" onclick="toggleUserBlock('${id}', ${u.blocked ? 'false' : 'true'})">${u.blocked ? 'کردنەوە' : 'بلۆک'}</button>
          <button class="btn ghost small" onclick="setUserRole('${id}', 'admin')">کردن بە ئەدمین</button>
          <button class="btn seal small" onclick="deleteUserConfirm('${id}')">سڕینەوە</button>`
        : (!isMe ? `<button class="btn ghost small" onclick="setUserRole('${id}', 'customer')">لابردنی ئەدمین</button>` : '')}
      </td>
    </tr>`;
    }).join('')}
  </tbody></table></div>`;
}

async function toggleUserBlock(id, blocked) {
  try {
    await api(`/admin/users/${encodeURIComponent(id)}/block`, { method: 'PATCH', body: { blocked } });
    toast(blocked ? 'بەکارهێنەر بلۆککرا' : 'بلۆککردن لابرا');
    await loadAdminData();
  } catch (e) { toast(e.message, 'error'); }
}
async function setUserRole(id, role) {
  const msg = role === 'admin' ? 'دڵنیایت لەوەی ئەم بەکارهێنەرە دەکەیت بە ئەدمین؟' : 'دڵنیایت لە لابردنی ڕۆڵی ئەدمین لەم بەکارهێنەرە؟';
  if (!confirm(msg)) return;
  try {
    await api(`/admin/users/${encodeURIComponent(id)}/role`, { method: 'PATCH', body: { role } });
    toast(role === 'admin' ? 'بەکارهێنەر بوو بە ئەدمین' : 'ڕۆڵی ئەدمین لابرا', 'success');
    await loadAdminData();
  } catch (e) { toast(e.message, 'error'); }
}
async function deleteUserConfirm(id) {
  // Look the name up by id — never interpolate user-controlled text into inline JS.
  const u = (state.adminUsers || []).find(x => x.id === id);
  if (!confirm(`دڵنیایت لە سڕینەوەی هەژماری "${u ? u.name : ''}"؟ هەموو داواکاری و پۆستەکانیشی دەسڕێنەوە. ئەم کردارە ناگەڕێتەوە.`)) return;
  try {
    await api(`/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast('هەژمار سڕایەوە');
    await loadAdminData();
  } catch (e) { toast(e.message, 'error'); }
}
async function openUserDetail(id) {
  if (!state.user || state.user.role !== 'admin') return;   // profiles are for admins only
  closeSheet();
  try {
    const data = await api(`/admin/users/${encodeURIComponent(id)}`);
    state.adminUserDetail = data;
    document.getElementById('modalRoot').innerHTML = renderUserDetailModal();
  } catch (e) { toast(e.message, 'error'); }
}
function closeUserDetail() { state.adminUserDetail = null; closeModal(); }
function renderUserDetailModal() {
  const d = state.adminUserDetail;
  if (!d) return '';
  const u = d.user;
  const spent = d.orders.filter(o => o.status === 'approved').reduce((s, o) => s + o.price, 0);
  const phone = u.phone
    ? `<a class="num" dir="ltr" href="tel:${escapeHtml(u.phone)}">${escapeHtml(prettyPhone(u.phone))}</a> ${u.phone_verified ? '<span class="badge approved">✓ پشتڕاستکراوە</span>' : u.phone_pending ? '<span class="badge pending">⏳ چاوەڕێی پەسەندکردن</span>' : '<span class="badge pending">پشتڕاست نەکراوە</span>'}`
    : '<span class="meta">بێ ژمارە</span>';
  const STORE_ST = { pending: 'چاوەڕوان', approved: 'چالاک', rejected: 'ڕەتکراوە', suspended: 'ڕاگیراو' };
  return `
  <div class="modal-bg" onclick="if(event.target===this) closeUserDetail()">
    <div class="modal" role="dialog" aria-modal="true" aria-label="پڕۆفایلی ${escapeHtml(u.name)}" style="max-width:560px;">
      <div class="up-head">
        ${u.avatar_path ? `<a href="${fileUrl(u.avatar_path)}" target="_blank" rel="noopener">${avatarHtml(u.avatar_path, 72)}</a>` : avatarHtml(null, 72)}
        <div style="min-width:0;">
          <div class="section-title" style="font-size:19px; margin:0;">${escapeHtml(u.name)}</div>
          <div class="meta" style="margin:2px 0 0;">ئەندام لە ${fmtDate(u.created_at)}</div>
          <div class="up-badges">
            <span class="badge ${u.role === 'admin' ? 'approved' : 'pending'}">${u.role === 'admin' ? '🛡 ئەدمین' : 'کڕیار'}</span>
            ${u.blocked ? '<span class="badge rejected">⛔ بلۆککراوە</span>' : '<span class="badge approved">چالاک</span>'}
            ${u.google ? '<span class="badge pending">Google</span>' : ''}
            ${d.store ? `<span class="badge pending">🏪 خاوەن فرۆشگا</span>` : ''}
          </div>
        </div>
      </div>
      <div class="up-grid">
        <div><b class="num">${d.orders.length}</b><span>داواکاری</span></div>
        <div><b class="num">${money(spent).replace(' د.ع', '')}</b><span>کۆی کڕین (د.ع)</span></div>
        <div><b class="num">${Number(d.postCount || 0)}</b><span>پۆست</span></div>
        <div><b class="num">${Number(d.gamesWon || 0)}</b><span>یاریی بردووە</span></div>
      </div>
      <div class="up-info">
        <div><span>📧 ئیمەیل</span><span dir="ltr" style="overflow:hidden; text-overflow:ellipsis;">${u.email ? `<a href="mailto:${escapeHtml(u.email)}">${escapeHtml(u.email)}</a>` : '—'}</span></div>
        <div><span>📱 مۆبایل</span><span>${phone}</span></div>
        <div><span>📍 ناونیشان</span><span>${escapeHtml(u.address || '—')}</span></div>
        ${d.store ? `<div><span>🏪 فرۆشگا</span><span style="display:inline-flex; align-items:center; gap:6px;">${escapeHtml(d.store.name)} <span class="badge ${d.store.status === 'approved' ? 'approved' : d.store.status === 'pending' ? 'pending' : 'rejected'}">${STORE_ST[d.store.status] || d.store.status}</span>${d.store.status === 'approved' ? `<button type="button" class="link-btn" onclick="closeUserDetail(); openStore('${escapeHtml(d.store.id)}')">بینین</button>` : ''}</span></div>` : ''}
      </div>
      <div class="up-sec">داواکاریەکان (${d.orders.length})</div>
      ${d.orders.length === 0 ? `<div class="meta">هیچ داواکاریەک نییە.</div>` : d.orders.slice(0, 8).map(o => `
        <div class="meta" style="margin-bottom:6px;">• ${escapeHtml(o.title)} — <span class="num">${money(o.price)}</span> — ${fmtDate(o.created_at)} ${statusBadge(o.status)}</div>
      `).join('')}
      <div class="up-sec">دوایین پۆستەکان (${Number(d.postCount || 0)})</div>
      ${!d.posts || d.posts.length === 0 ? `<div class="meta">هیچ پۆستێکی نییە.</div>` : d.posts.map(p => `
        <div class="up-post">${p.image_path ? `<img src="${fileUrl(p.image_path)}" alt="" loading="lazy">` : ''}<span class="t">${escapeHtml(p.text || '🖼️ وێنە')}</span><span class="meta" style="margin:0; white-space:nowrap;">${timeAgo(p.created_at)}</span></div>
      `).join('')}
      <div class="up-sec">دڵخوازەکان (${d.wishlist.length})</div>
      ${d.wishlist.length === 0 ? `<div class="meta">هیچ شتێکی دڵخواز نییە.</div>` : d.wishlist.map(w => `
        <div class="meta" style="margin-bottom:6px;">🎁 ${escapeHtml(w.name)} — ${escapeHtml(w.price_label)} د.ع</div>
      `).join('')}
      <div style="display:flex; gap:8px; justify-content:flex-end; flex-wrap:wrap; margin-top:18px;">
        ${u.role !== 'admin' ? `<button class="btn ${u.blocked ? '' : 'seal'} small" onclick="toggleUserBlockFromProfile('${escapeHtml(u.id)}', ${u.blocked ? 'false' : 'true'})">${u.blocked ? 'کردنەوە' : 'بلۆک'}</button>` : ''}
        <button class="btn ghost small" onclick="closeUserDetail()">داخستن</button>
      </div>
    </div>
  </div>`;
}
async function toggleUserBlockFromProfile(id, blocked) {
  if (blocked && !confirm('دڵنیایت لە بلۆککردنی ئەم بەکارهێنەرە؟')) return;
  try {
    await api(`/admin/users/${encodeURIComponent(id)}/block`, { method: 'PATCH', body: { blocked } });
    toast(blocked ? 'بەکارهێنەر بلۆککرا' : 'بلۆککردن لابرا');
    openUserDetail(id);
    if (state.view === 'admin') loadAdminData();
  } catch (e) { toast(e.message, 'error'); }
}

/* ---------- admin: shared helpers ---------- */
function findById(list, id) { return (list || []).find(x => x.id === id) || null; }
function moveButtons(kind, id, idx, len) {
  return `
    <button class="btn ghost small" title="بۆ سەرەوە" ${idx === 0 ? 'disabled' : ''} onclick="moveRow('${kind}','${escapeHtml(id)}',-1)">▲</button>
    <button class="btn ghost small" title="بۆ خوارەوە" ${idx === len - 1 ? 'disabled' : ''} onclick="moveRow('${kind}','${escapeHtml(id)}',1)">▼</button>`;
}
async function moveRow(kind, id, dir) {
  const path = { questions: '/admin/questions', items: '/admin/items', boxes: '/admin/templates', game: '/admin/game/questions' }[kind];
  try {
    await api(`${path}/${encodeURIComponent(id)}/move`, { method: 'POST', body: { dir } });
    await loadAdminData();
    loadCatalog();
  } catch (e) { toast(e.message, 'error'); }
}

/* ---------- admin: quiz questions ---------- */
function renderAdminQuestions() {
  const list = state.adminQuestions || [];
  return `
  <div class="row-between" style="align-items:center; margin:0 0 14px;">
    <div class="section-sub" style="margin-bottom:0;">پرسیارەکانی بەشی "نازانم چی هەڵبژێرم" لێرە دەستکاری بکە.</div>
    <button class="btn small" onclick="openQuestionEditor(null)">+ پرسیاری نوێ</button>
  </div>
  ${list.map((q, idx) => `
    <div class="order-row">
      <div class="row-between" style="margin-top:0;">
        <div>
          <div style="font-weight:800;">${escapeHtml(q.title)} ${q.active ? '' : '<span class="badge rejected">ناچالاک</span>'}</div>
          <div class="meta">کلیل: ${escapeHtml(q.key)} · ${q.options.length} هەڵبژاردن: ${q.options.map(o => escapeHtml(o.label)).join('، ')}</div>
        </div>
        <div class="order-actions">
          ${moveButtons('questions', q.id, idx, list.length)}
          <button class="btn ghost small" onclick="openQuestionEditor('${escapeHtml(q.id)}')">دەستکاری</button>
          <button class="btn seal small" onclick="deleteQuestion('${escapeHtml(q.id)}')">سڕینەوە</button>
        </div>
      </div>
    </div>`).join('')}`;
}

let editorOptions = [];
function questionOptionRows(key) {
  const isBudget = key === 'budget';
  const isStyle = key === 'style';
  return editorOptions.map((o, i) => `
    <div class="opt-edit-row">
      <input type="text" placeholder="دەقی هەڵبژاردن" value="${escapeHtml(o.label || '')}" oninput="editorOptions[${i}].label=this.value">
      ${isBudget ? `
        <input type="number" min="0" placeholder="کەمترین نرخ" value="${o.min_price ?? ''}" oninput="editorOptions[${i}].min_price=this.value">
        <input type="number" min="0" placeholder="زۆرترین نرخ" value="${o.max_price ?? ''}" oninput="editorOptions[${i}].max_price=this.value">` : ''}
      ${isStyle ? `<input type="color" value="${escapeHtml(o.color_hex || '#254235')}" oninput="editorOptions[${i}].color_hex=this.value">` : ''}
      <button class="btn ghost small" aria-label="سڕینەوە" onclick="editorOptions.splice(${i},1); refreshOptionRows()">✕</button>
    </div>`).join('');
}
function refreshOptionRows() {
  const key = (document.getElementById('q-key') || {}).value || '';
  document.getElementById('q-option-rows').innerHTML = questionOptionRows(key.trim());
}
function openQuestionEditor(id) {
  const q = id ? findById(state.adminQuestions, id) : null;
  const isNew = !q;
  editorOptions = q ? q.options.map(o => ({ ...o })) : [{ label: '' }, { label: '' }];
  document.getElementById('modalRoot').innerHTML = `
  <div class="modal-bg" onclick="if(event.target===this) closeModal()">
    <div class="modal" role="dialog" aria-modal="true" style="max-width:560px;">
      <div class="section-title" style="font-size:17px;">${isNew ? 'پرسیاری نوێ' : 'دەستکاری پرسیار'}</div>
      <label class="field">کلیل (occasion / relation / budget / style / color / ...)</label>
      <input type="text" id="q-key" value="${q ? escapeHtml(q.key) : ''}" oninput="refreshOptionRows()">
      <div class="meta">"budget" ← نرخی کەمترین/زۆرترین بۆ هەر هەڵبژاردنێک. "style" ← ڕەنگی بۆکس.</div>
      <label class="field">دەقی پرسیار</label>
      <input type="text" id="q-title" maxlength="200" value="${q ? escapeHtml(q.title) : ''}">
      <label class="field">هەڵبژاردنەکان</label>
      <div id="q-option-rows">${questionOptionRows(q ? q.key : '')}</div>
      <button class="btn ghost small" style="margin-top:8px;" onclick="editorOptions.push({label:''}); refreshOptionRows()">+ هەڵبژاردنی نوێ</button>
      ${!isNew ? `<label class="toggle-line" style="margin-top:12px;"><input type="checkbox" id="q-active" ${q.active ? 'checked' : ''} style="width:16px;height:16px;"> چالاکە (لە وێبسایتەکە دەردەکەوێت)</label>` : ''}
      <div class="row-between" style="margin-top:16px;">
        <button class="btn ghost small" onclick="closeModal()">پاشگەزبوونەوە</button>
        <button class="btn small" onclick="saveQuestion(${isNew ? 'null' : `'${escapeHtml(q.id)}'`})">پاشەکەوتکردن</button>
      </div>
    </div>
  </div>`;
}

async function saveQuestion(id) {
  const key = document.getElementById('q-key').value.trim();
  const title = document.getElementById('q-title').value.trim();
  const options = editorOptions
    .map(o => ({
      label: (o.label || '').trim(),
      min_price: o.min_price === '' || o.min_price == null ? null : Number(o.min_price),
      max_price: o.max_price === '' || o.max_price == null ? null : Number(o.max_price),
      color_hex: o.color_hex || null,
    }))
    .filter(o => o.label);
  const activeEl = document.getElementById('q-active');
  if (!key || !title || options.length < 2) { toast('پرسیار و کلیل پێویستە، لانیکەم دوو هەڵبژاردنیش پێویستە'); return; }
  if (key === 'budget' && options.some(o => o.min_price == null || o.max_price == null || o.min_price > o.max_price)) {
    toast('بۆ پرسیاری باجەت، هەموو هەڵبژاردنێک پێویستی بە نرخی کەمترین و زۆرترینی دروستە'); return;
  }
  try {
    if (id) await api(`/admin/questions/${encodeURIComponent(id)}`, { method: 'PUT', body: { key, title, options, active: activeEl ? activeEl.checked : true } });
    else await api('/admin/questions', { method: 'POST', body: { key, title, options } });
    toast('پاشەکەوت کرا', 'success');
    closeModal();
    await loadAdminData();
    loadCatalog();
  } catch (e) { toast(e.message, 'error'); }
}

async function deleteQuestion(id) {
  if (!confirm('دڵنیایت لە سڕینەوەی ئەم پرسیارە؟')) return;
  try { await api(`/admin/questions/${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('سڕایەوە'); await loadAdminData(); loadCatalog(); }
  catch (e) { toast(e.message, 'error'); }
}

/* ---------- admin: box items ---------- */
function renderAdminItems() {
  const list = state.adminItems || [];
  return `
  <div class="row-between" style="align-items:center; margin:0 0 14px;">
    <div class="section-sub" style="margin-bottom:0;">ئایتمەکانی بەشی "خۆم دیاری هەڵدەبژێرم" لێرە دەستکاری بکە.</div>
    <button class="btn small" onclick="openItemEditor(null)">+ ئایتمی نوێ</button>
  </div>
  ${list.length === 0 ? `<div class="empty">هیچ ئایتمێک نییە.</div>` : list.map((i, idx) => `
    <div class="order-row" style="padding:12px 16px;">
      <div class="row-between" style="margin-top:0;">
        <div><b>${escapeHtml(i.label)}</b> ${i.active ? '' : '<span class="badge rejected">ناچالاک</span>'} <span class="meta num">${money(i.price)}</span></div>
        <div class="order-actions">
          ${moveButtons('items', i.id, idx, list.length)}
          <button class="btn ghost small" onclick="openItemEditor('${escapeHtml(i.id)}')">دەستکاری</button>
          <button class="btn seal small" onclick="deleteItem('${escapeHtml(i.id)}')">سڕینەوە</button>
        </div>
      </div>
    </div>`).join('')}`;
}

function openItemEditor(id) {
  const it = id ? findById(state.adminItems, id) : null;
  document.getElementById('modalRoot').innerHTML = `
  <div class="modal-bg" onclick="if(event.target===this) closeModal()">
    <div class="modal" role="dialog" aria-modal="true" style="max-width:420px;">
      <div class="section-title" style="font-size:17px;">${it ? 'دەستکاری ئایتم' : 'ئایتمی نوێ'}</div>
      <label class="field">ناوی ئایتم</label>
      <input type="text" id="it-label" maxlength="120" value="${it ? escapeHtml(it.label) : ''}">
      <label class="field">نرخ (دینار)</label>
      <input type="number" min="0" step="500" id="it-price" value="${it ? Number(it.price) : ''}">
      ${it ? `<label class="toggle-line" style="margin-top:10px;"><input type="checkbox" id="it-active" ${it.active ? 'checked' : ''} style="width:16px;height:16px;"> چالاکە</label>` : ''}
      <div class="row-between" style="margin-top:16px;">
        <button class="btn ghost small" onclick="closeModal()">پاشگەزبوونەوە</button>
        <button class="btn small" onclick="saveItem(${it ? `'${escapeHtml(it.id)}'` : 'null'})">پاشەکەوتکردن</button>
      </div>
    </div>
  </div>`;
}

async function saveItem(id) {
  const label = document.getElementById('it-label').value.trim();
  const price = Number(document.getElementById('it-price').value);
  const activeEl = document.getElementById('it-active');
  if (!label) { toast('ناوی ئایتم پێویستە'); return; }
  if (!Number.isFinite(price) || price < 0) { toast('نرخەکە دروست نییە'); return; }
  try {
    if (id) await api(`/admin/items/${encodeURIComponent(id)}`, { method: 'PUT', body: { label, price, active: activeEl ? activeEl.checked : true } });
    else await api('/admin/items', { method: 'POST', body: { label, price } });
    toast('پاشەکەوت کرا', 'success');
    closeModal();
    await loadAdminData();
    loadCatalog();
  } catch (e) { toast(e.message, 'error'); }
}
async function deleteItem(id) {
  if (!confirm('دڵنیایت لە سڕینەوەی ئەم ئایتمە؟ لە بۆکسەکانی بۆنەش لادەبرێت.')) return;
  try { await api(`/admin/items/${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('سڕایەوە'); await loadAdminData(); loadCatalog(); }
  catch (e) { toast(e.message, 'error'); }
}

/* ---------- admin: occasion boxes (templates) ---------- */
function renderAdminBoxes() {
  const list = state.adminTemplates || [];
  return `
  <div class="row-between" style="align-items:center; margin:0 0 14px;">
    <div class="section-sub" style="margin-bottom:0;">بۆکسە تایبەتەکانی بۆنەکان کە لە پەڕەی سەرەکی دەردەکەون.</div>
    <button class="btn small" onclick="openBoxEditor(null)">+ بۆکسی نوێ</button>
  </div>
  ${list.map((t, idx) => {
    const itemLabels = (t.item_ids || []).map(id => (findById(state.adminItems, id) || {}).label).filter(Boolean);
    return `
    <div class="order-row">
      <div class="row-between" style="margin-top:0;">
        <div style="display:flex; gap:10px; align-items:center;">
          ${giftSvg(escapeHtml(t.color_hex), 30)}
          <div>
            <div style="font-weight:800;">${escapeHtml(t.name)} ${t.active ? '' : '<span class="badge rejected">ناچالاک</span>'}</div>
            <div class="meta"><span class="num">${escapeHtml(t.price_label)}</span> د.ع · ئایتمەکان: ${itemLabels.map(escapeHtml).join('، ') || '-'}</div>
          </div>
        </div>
        <div class="order-actions">
          ${moveButtons('boxes', t.id, idx, list.length)}
          <button class="btn ghost small" onclick="openBoxEditor('${escapeHtml(t.id)}')">دەستکاری</button>
          <button class="btn seal small" onclick="deleteBox('${escapeHtml(t.id)}')">سڕینەوە</button>
        </div>
      </div>
    </div>`;
  }).join('')}`;
}

function openBoxEditor(id) {
  const t = id ? findById(state.adminTemplates, id) : null;
  const selectedIds = t ? (t.item_ids || []) : [];
  document.getElementById('modalRoot').innerHTML = `
  <div class="modal-bg" onclick="if(event.target===this) closeModal()">
    <div class="modal" role="dialog" aria-modal="true" style="max-width:520px;">
      <div class="section-title" style="font-size:17px;">${t ? 'دەستکاری بۆکس' : 'بۆکسی نوێ'}</div>
      <label class="field">ناوی بۆکس</label>
      <input type="text" id="bx-name" maxlength="120" value="${t ? escapeHtml(t.name) : ''}">
      <label class="field">نرخ (وەک دەق، بۆ نموونە 40,000 - 65,000)</label>
      <input type="text" id="bx-price" maxlength="60" value="${t ? escapeHtml(t.price_label) : ''}">
      <label class="field">ڕەنگ</label>
      <input type="color" id="bx-color" value="${t ? escapeHtml(t.color_hex) : '#254235'}">
      <label class="field">ئایتمەکانی ناو بۆکس</label>
      <div class="items-grid">
        ${(state.adminItems || []).map(i => `
          <div class="item-check ${selectedIds.includes(i.id) ? 'sel' : ''}" onclick="this.classList.toggle('sel')" data-item-id="${escapeHtml(i.id)}">
            <span>${escapeHtml(i.label)}</span><span class="p num">${money(i.price)}</span>
          </div>`).join('')}
      </div>
      ${t ? `<label class="toggle-line" style="margin-top:10px;"><input type="checkbox" id="bx-active" ${t.active ? 'checked' : ''} style="width:16px;height:16px;"> چالاکە</label>` : ''}
      <div class="row-between" style="margin-top:16px;">
        <button class="btn ghost small" onclick="closeModal()">پاشگەزبوونەوە</button>
        <button class="btn small" onclick="saveBox(${t ? `'${escapeHtml(t.id)}'` : 'null'})">پاشەکەوتکردن</button>
      </div>
    </div>
  </div>`;
}

async function saveBox(id) {
  const name = document.getElementById('bx-name').value.trim();
  const price_label = document.getElementById('bx-price').value.trim();
  const color_hex = document.getElementById('bx-color').value.trim() || '#254235';
  const item_ids = Array.from(document.querySelectorAll('[data-item-id].sel')).map(el => el.getAttribute('data-item-id'));
  const activeEl = document.getElementById('bx-active');
  if (!name || !price_label) { toast('ناو و نرخ پێویستن'); return; }
  try {
    if (id) await api(`/admin/templates/${encodeURIComponent(id)}`, { method: 'PUT', body: { name, price_label, color_hex, item_ids, active: activeEl ? activeEl.checked : true } });
    else await api('/admin/templates', { method: 'POST', body: { name, price_label, color_hex, item_ids } });
    toast('پاشەکەوت کرا', 'success');
    closeModal();
    await loadAdminData();
    loadCatalog();
  } catch (e) { toast(e.message, 'error'); }
}
async function deleteBox(id) {
  if (!confirm('دڵنیایت لە سڕینەوەی ئەم بۆکسە؟')) return;
  try { await api(`/admin/templates/${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('سڕایەوە'); await loadAdminData(); loadCatalog(); }
  catch (e) { toast(e.message, 'error'); }
}

/* ---------- admin: daily game ---------- */
function renderAdminGame() {
  const s = state.adminGameSettings || {};
  const sessions = state.adminGameSessions || [];
  const qs = state.adminGameQuestions || [];
  const liveSession = sessions.find(x => x.status === 'live');
  const statusLabel = { scheduled: 'خشتەکراو', live: '🔴 چالاکە ئێستا', finished: 'تەواوبووە', canceled: 'هەڵوەشێنراوەتەوە' };
  return `
  <div class="card" style="margin-bottom:18px;">
    <div style="font-weight:800; margin-bottom:12px;">ڕێکخستنی یاری</div>
    <div class="form-grid">
      <div><label class="field" style="margin-top:0;">کاتی یاری ڕۆژانە (${escapeHtml(state.adminTimezone || 'کاتی سێرڤەر')})</label>
      <input type="time" id="gs-time" value="${escapeHtml(s.daily_time || '20:00')}"></div>
      <div><label class="field" style="margin-top:0;">چرکە بۆ هەر پرسیار (٥-٣٠٠)</label>
      <input type="number" min="5" max="300" id="gs-duration" value="${Number(s.question_duration_seconds || 30)}"></div>
      <div><label class="field" style="margin-top:0;">ڕێژەی داشکاندنی براوە (%)</label>
      <input type="number" min="1" max="100" id="gs-discount" value="${Number(s.discount_percent || 50)}"></div>
    </div>
    <label class="toggle-line" style="margin-top:10px;"><input type="checkbox" id="gs-enabled" ${s.enabled ? 'checked' : ''} style="width:16px;height:16px;"> یاری چالاکە (ڕۆژانە خۆکار دەستپێدەکات)</label>
    <div style="text-align:left; margin-top:14px;"><button class="btn small" onclick="saveGameSettings()">پاشەکەوتکردن</button></div>
  </div>

  <div class="card" style="margin-bottom:18px;">
    <div class="row-between" style="align-items:center; margin-top:0;">
      <div style="font-weight:800;">چاودێری یاری</div>
      <div style="display:flex; gap:8px;">
        <button class="btn ${liveSession ? 'ghost' : ''} small" ${liveSession ? 'disabled' : ''} onclick="adminStartGameNow()">▶️ ئێستا دەستیپێبکات</button>
        <button class="btn seal small" ${!liveSession ? 'disabled' : ''} onclick="adminEndGameNow()">⏹️ کۆتایی پێبهێنە</button>
      </div>
    </div>
    ${sessions.length === 0 ? `<div class="empty" style="padding:16px;">هێشتا یاریەک نەبووە.</div>` : sessions.map(sess => `
      <div class="order-row" style="margin-top:12px; margin-bottom:0;">
        <div class="row-between" style="margin-top:0;">
          <div>
            <div style="font-weight:800;">${statusLabel[sess.status] || escapeHtml(sess.status)}</div>
            <div class="meta">کات: ${fmtDateTime(sess.scheduled_at)} · بەشدارەکان: ${Number(sess.participant_count)} · ماوەکان: ${Number(sess.alive_count)}</div>
            ${sess.winner_name ? `<div class="meta">🏆 براوە: ${escapeHtml(sess.winner_name)}</div>` : ''}
          </div>
          ${sess.status === 'scheduled' ? `<button class="btn ghost small" onclick="adminCancelSession('${escapeHtml(sess.id)}')">هەڵوەشاندنەوە</button>` : ''}
        </div>
      </div>`).join('')}
  </div>

  <div class="row-between" style="align-items:center; margin:0 0 14px;">
    <div class="section-sub" style="margin-bottom:0;">پرسیارەکانی یاری (${qs.filter(q => q.active).length} چالاک)</div>
    <button class="btn small" onclick="openGameQuestionEditor(null)">+ پرسیاری نوێ</button>
  </div>
  ${qs.map((q, idx) => `
    <div class="order-row">
      <div class="row-between" style="margin-top:0;">
        <div>
          <div style="font-weight:800;">${escapeHtml(q.text)} ${q.active ? '' : '<span class="badge rejected">ناچالاک</span>'}</div>
          <div class="meta">${q.options.map((o, i) => `${i === q.correct_index ? '✅' : '◻️'} ${escapeHtml(o)}`).join('   ')}</div>
        </div>
        <div class="order-actions">
          ${moveButtons('game', q.id, idx, qs.length)}
          <button class="btn ghost small" onclick="openGameQuestionEditor('${escapeHtml(q.id)}')">دەستکاری</button>
          <button class="btn seal small" onclick="deleteGameQuestion('${escapeHtml(q.id)}')">سڕینەوە</button>
        </div>
      </div>
    </div>`).join('')}`;
}

async function saveGameSettings() {
  const daily_time = document.getElementById('gs-time').value.trim();
  const question_duration_seconds = Number(document.getElementById('gs-duration').value) || 30;
  const discount_percent = Number(document.getElementById('gs-discount').value) || 50;
  const enabled = document.getElementById('gs-enabled').checked;
  try {
    await api('/admin/game/settings', { method: 'PUT', body: { daily_time, question_duration_seconds, discount_percent, enabled } });
    toast('ڕێکخستنەکان پاشەکەوت کران', 'success');
    await loadAdminData();
  } catch (e) { toast(e.message, 'error'); }
}

async function adminStartGameNow() {
  if (!confirm('دڵنیایت لە دەستپێکردنی یاری ئێستا؟')) return;
  try { await api('/admin/game/start-now', { method: 'POST' }); toast('یاری دەستیپێکرد', 'success'); await loadAdminData(); }
  catch (e) { toast(e.message, 'error'); }
}
async function adminEndGameNow() {
  if (!confirm('دڵنیایت لە کۆتایی پێهێنانی یاری ئێستا؟')) return;
  try { await api('/admin/game/end-now', { method: 'POST' }); toast('یاری تەواو بوو'); await loadAdminData(); }
  catch (e) { toast(e.message, 'error'); }
}
async function adminCancelSession(id) {
  if (!confirm('دڵنیایت لە هەڵوەشاندنەوەی ئەم یاریە؟')) return;
  try { await api(`/admin/game/cancel/${encodeURIComponent(id)}`, { method: 'POST' }); toast('هەڵوەشێنرایەوە'); await loadAdminData(); }
  catch (e) { toast(e.message, 'error'); }
}

function openGameQuestionEditor(id) {
  const q = id ? findById(state.adminGameQuestions, id) : null;
  const opts = q ? q.options.slice() : ['', '', '', ''];
  while (opts.length < 4) opts.push('');
  document.getElementById('modalRoot').innerHTML = `
  <div class="modal-bg" onclick="if(event.target===this) closeModal()">
    <div class="modal" role="dialog" aria-modal="true" style="max-width:520px;">
      <div class="section-title" style="font-size:17px;">${q ? 'دەستکاری پرسیار' : 'پرسیاری نوێی یاری'}</div>
      <label class="field">دەقی پرسیار</label>
      <input type="text" id="gq-text" maxlength="300" value="${q ? escapeHtml(q.text) : ''}">
      <label class="field">هەڵبژاردنەکان — وەڵامی ڕاست بە ⦿ دیاری بکە (لانیکەم ٢)</label>
      ${opts.slice(0, 6).map((o, i) => `
        <div class="opt-edit-row">
          <input type="radio" name="gq-correct" value="${i}" ${(q ? q.correct_index : 0) === i ? 'checked' : ''} aria-label="وەڵامی ڕاست">
          <input type="text" class="gq-opt" maxlength="150" placeholder="هەڵبژاردنی ${i + 1}" value="${escapeHtml(o)}">
        </div>`).join('')}
      ${q ? `<label class="toggle-line" style="margin-top:8px;"><input type="checkbox" id="gq-active" ${q.active ? 'checked' : ''} style="width:16px;height:16px;"> چالاکە</label>` : ''}
      <div class="row-between" style="margin-top:16px;">
        <button class="btn ghost small" onclick="closeModal()">پاشگەزبوونەوە</button>
        <button class="btn small" onclick="saveGameQuestion(${q ? `'${escapeHtml(q.id)}'` : 'null'})">پاشەکەوتکردن</button>
      </div>
    </div>
  </div>`;
}

async function saveGameQuestion(id) {
  const text = document.getElementById('gq-text').value.trim();
  const raw = Array.from(document.querySelectorAll('.gq-opt')).map(el => el.value.trim());
  const checked = document.querySelector('input[name="gq-correct"]:checked');
  const correctRaw = checked ? Number(checked.value) : 0;
  if (!raw[correctRaw]) { toast('هەڵبژاردنی وەڵامی ڕاست بەتاڵە'); return; }
  // Drop empty options, and shift the correct index accordingly.
  const options = [];
  let correct_index = 0;
  raw.forEach((o, i) => { if (o) { if (i === correctRaw) correct_index = options.length; options.push(o); } });
  const activeEl = document.getElementById('gq-active');
  if (!text || options.length < 2) { toast('پرسیار و لانیکەم دوو هەڵبژاردن پێویستن'); return; }
  try {
    if (id) await api(`/admin/game/questions/${encodeURIComponent(id)}`, { method: 'PUT', body: { text, options, correct_index, active: activeEl ? activeEl.checked : true } });
    else await api('/admin/game/questions', { method: 'POST', body: { text, options, correct_index } });
    toast('پاشەکەوت کرا', 'success');
    closeModal();
    await loadAdminData();
  } catch (e) { toast(e.message, 'error'); }
}
async function deleteGameQuestion(id) {
  if (!confirm('دڵنیایت لە سڕینەوەی ئەم پرسیارە؟')) return;
  try { await api(`/admin/game/questions/${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('سڕایەوە'); await loadAdminData(); }
  catch (e) { toast(e.message, 'error'); }
}

/* ---------- admin: stats ---------- */
function renderAdminStats() {
  const s = state.adminStats || {};
  const cards = [
    { label: 'کۆی داواکاری', val: s.totalOrders || 0 },
    { label: 'چاوەڕوان', val: s.pending || 0, tab: 'pending' },
    { label: 'پەسەندکراو', val: s.approved || 0, tab: 'approved' },
    { label: 'گەیشتووە', val: s.delivered || 0 },
    { label: 'چاوەڕوانی پارەدان', val: s.awaitingPayment || 0, tab: 'approved' },
    { label: 'ڕەتکراو / هەڵوەشاوە', val: (s.rejected || 0) + (s.canceled || 0), tab: 'rejected' },
    { label: 'بەکارهێنەر', val: s.totalUsers || 0, tab: 'users' },
    { label: 'بەکارهێنەری نوێ (٧ ڕۆژ)', val: s.newUsers7d || 0 },
    { label: 'پۆستی کۆمەڵگا', val: s.totalPosts || 0 },
    { label: 'یاریی تەواوبوو', val: s.gamesPlayed || 0 },
    { label: 'بلۆککراو', val: s.blockedUsers || 0 },
  ];
  const days = s.salesByDay || [];
  const maxRev = Math.max(1, ...days.map(d => d.revenue));
  const topItems = s.topItems || [];
  const maxItem = Math.max(1, ...topItems.map(i => i.count));
  return `
  <div class="stat-grid">
    ${cards.map(c => `<div class="stat-card" ${c.tab ? `style="cursor:pointer;" onclick="setAdminTab('${c.tab}')"` : ''}><div class="stat-num">${Number(c.val).toLocaleString('en-US')}</div><div class="stat-lbl">${c.label}</div></div>`).join('')}
  </div>
  <div class="form-grid" style="margin-bottom:18px;">
    <div class="card"><div style="font-weight:800; margin-bottom:4px;">💰 کۆی داهاتی پەسەندکراو</div><div class="stat-num num" style="font-size:26px;">${money(s.revenue)}</div></div>
    <div class="card"><div style="font-weight:800; margin-bottom:4px;">📅 داهاتی ئەم مانگە</div><div class="stat-num num" style="font-size:26px;">${money(s.monthRevenue)}</div></div>
    <div class="card"><div style="font-weight:800; margin-bottom:4px;">💳 پارەی وەرگیراو</div><div class="stat-num num" style="font-size:26px;">${money(s.paidRevenue)}</div></div>
    <div class="card"><div style="font-weight:800; margin-bottom:4px;">🧾 تێکڕای داواکاری</div><div class="stat-num num" style="font-size:26px;">${money(s.avgOrder)}</div></div>
  </div>
  <div class="card" style="margin-bottom:18px;">
    <div style="font-weight:800; margin-bottom:14px;">فرۆشتنی ١٤ ڕۆژی ڕابردوو</div>
    ${days.some(d => d.revenue > 0) ? `
      <div class="bar-chart" role="img" aria-label="چارتی فرۆشتنی ١٤ ڕۆژ">
        ${days.map(d => `
          <div class="bar-col" title="${escapeHtml(d.day)}: ${money(d.revenue)} (${Number(d.orders)} داواکاری)">
            <div class="bar-val num">${d.revenue ? Math.round(d.revenue / 1000) + 'k' : ''}</div>
            <div class="bar" style="height:${Math.max(2, Math.round((d.revenue / maxRev) * 100))}%"></div>
            <div class="bar-lbl num">${escapeHtml(d.day.slice(5))}</div>
          </div>`).join('')}
      </div>` : `<div class="empty" style="padding:20px;">هێشتا هیچ فرۆشتنێک نییە لەم ماوەیەدا.</div>`}
  </div>
  <div class="card">
    <div style="font-weight:800; margin-bottom:14px;">🏷️ داواکراوترین ئایتمەکان</div>
    ${topItems.length ? topItems.map(i => `
      <div style="display:flex; align-items:center; gap:10px; margin-bottom:10px;">
        <div style="width:150px; font-size:12.5px;">${escapeHtml(i.label)}</div>
        <div class="stat-bar" style="flex:1; margin-top:0; height:8px;"><div style="width:${Math.round((i.count / maxItem) * 100)}%; background:linear-gradient(90deg, var(--green), var(--gold));"></div></div>
        <div class="num" style="width:40px; text-align:left; font-size:12px;">${Number(i.count)}</div>
      </div>`).join('') : `<div class="empty" style="padding:20px;">هێشتا داتا نییە.</div>`}
  </div>`;
}

/* ============ PAYMENTS ============ */
const PAY_TEXT = { unpaid: 'پارە نەدراوە', pending: 'چاوەڕوانی پارەدان', cod: 'پارەدان لە کاتی گەیاندن', paid: 'پارە دراوە', refund_due: 'پارەکە دەگەڕێندرێتەوە', refunded: 'پارە گەڕێندرایەوە' };
const PAY_ICON = { cod: '💵', fib: '🏦', stripe: '💳', test: '🧪' };
let payMethodsCache = null;
let payPollTimer = null;
let payOrderId = null;

function paymentBadge(o) {
  if (['refund_due', 'refunded'].includes(o.payment_status)) {
    return `<span class="badge ${o.payment_status === 'refunded' ? 'approved' : 'rejected'}">↩️ ${PAY_TEXT[o.payment_status]}</span>`;
  }
  if (!['pending', 'approved'].includes(o.status) && o.payment_status !== 'paid') return '';
  const cls = { paid: 'approved', cod: 'pending', pending: 'pending', unpaid: 'rejected' }[o.payment_status] || 'pending';
  return `<span class="badge ${cls}">${PAY_ICON[o.payment_method] || '💰'} ${PAY_TEXT[o.payment_status] || ''}</span>`;
}
function stopPayPolling() {
  if (payPollTimer) { clearInterval(payPollTimer); payPollTimer = null; }
}
async function loadPayMethods() {
  if (!payMethodsCache) payMethodsCache = (await api('/payments/methods')).methods;
  return payMethodsCache;
}

async function openPayModal(orderId) {
  const o = (state.myOrders || []).find(x => x.id === orderId);
  if (!o) return;
  payOrderId = orderId;
  // Resume an unfinished FIB / test payment instead of starting a new one.
  if (o.payment && o.payment.status === 'pending' && ['fib', 'test'].includes(o.payment.provider)) {
    renderPaymentStep(o, o.payment);
    return;
  }
  let methods;
  try { methods = await loadPayMethods(); } catch (e) { toast(e.message, 'error'); return; }
  document.getElementById('modalRoot').innerHTML = `
  <div class="modal-bg" onclick="if(event.target===this) closeModal()">
    <div class="modal" role="dialog" aria-modal="true" aria-label="پارەدان">
      <div class="section-title" style="font-size:18px;">💳 پارەدان</div>
      <div class="section-sub">${escapeHtml(o.title)}</div>
      <div class="pay-total"><span>کۆی گشتی</span><b class="num">${money(o.price)}</b></div>
      <div class="pay-methods">
        ${methods.map(m => `
          <button type="button" class="pay-method" onclick="startPayment('${escapeHtml(m.id)}')">
            <span class="pay-icon">${PAY_ICON[m.id] || '💰'}</span>
            <span>${escapeHtml(m.label)}</span>
          </button>`).join('')}
      </div>
      ${methods.some(m => m.id === 'stripe') ? `<div class="meta">بۆ کارتی بانکی، بڕەکە بە دۆلار دەگۆڕدرێت.</div>` : ''}
      <div style="text-align:left; margin-top:16px;"><button class="btn ghost small" onclick="closeModal()">داخستن</button></div>
    </div>
  </div>`;
}

async function startPayment(method) {
  const orderId = payOrderId;
  document.querySelectorAll('.pay-method').forEach(b => { b.disabled = true; });
  try {
    const { payment } = await api(`/payments/orders/${encodeURIComponent(orderId)}`, { method: 'POST', body: { method } });
    if (method === 'cod') {
      closeModal();
      toast('باشە! پارەکە لە کاتی گەیاندندا دەدەیت 💵', 'success');
      await loadMyOrders();
      return;
    }
    if (method === 'stripe') {
      const url = payment.details && payment.details.checkoutUrl;
      if (!url || !/^https:\/\/checkout\.stripe\.com\//.test(url)) throw new Error('بەستەری پارەدان نادروستە');
      toast('دەچیتە پەڕەی پارەدانی کارت...');
      window.location.href = url;
      return;
    }
    const o = (state.myOrders || []).find(x => x.id === orderId);
    renderPaymentStep(o, payment);
  } catch (e) {
    toast(e.message, 'error');
    document.querySelectorAll('.pay-method').forEach(b => { b.disabled = false; });
  }
}

/** FIB: QR + code + app link, polling until paid. Test: a single confirm button. */
function renderPaymentStep(o, payment) {
  stopPayPolling();
  const d = payment.details || {};
  const qr = typeof d.qrCode === 'string' && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(d.qrCode) ? d.qrCode : null;
  const appLink = [d.personalAppLink, d.businessAppLink].find(l => typeof l === 'string' && /^https?:\/\//.test(l));
  const body = payment.provider === 'test'
    ? `<div class="summary-box" style="text-align:center;">🧪 ئەمە پارەدانێکی تاقیکارییە — هیچ پارەیەکی ڕاستەقینە نابرێت.</div>
       <div style="text-align:center; margin-top:14px;"><button class="btn" id="testPayBtn" onclick="confirmTestPayment('${escapeHtml(payment.id)}')">✅ پارەدان (تاقیکاری)</button></div>`
    : `<div style="text-align:center;">
        ${qr ? `<img src="${escapeHtml(qr)}" alt="QR کۆدی FIB" class="pay-qr">` : ''}
        <div class="meta">بە ئەپی FIB کۆدەکە سکان بکە، یان ئەم کۆدە بنووسە:</div>
        ${d.readableCode ? `<div class="pay-code num">${escapeHtml(d.readableCode)}</div>` : ''}
        ${appLink ? `<a class="btn gold" href="${escapeHtml(appLink)}" target="_blank" rel="noopener">📱 کردنەوە لە ئەپی FIB</a>` : ''}
        ${d.validUntil ? `<div class="meta" style="margin-top:10px;">بەسەردەچێت لە ${fmtDateTime(d.validUntil)}</div>` : ''}
        <div class="meta" id="payWaiting" style="margin-top:10px;"><span class="spinner dark" style="width:14px; height:14px;"></span> چاوەڕێی پشتڕاستکردنەوەی پارەدان...</div>
      </div>`;
  document.getElementById('modalRoot').innerHTML = `
  <div class="modal-bg" onclick="if(event.target===this) closeModal()">
    <div class="modal" role="dialog" aria-modal="true" aria-label="پارەدان">
      <div class="section-title" style="font-size:18px;">${PAY_ICON[payment.provider] || '💰'} پارەدان</div>
      <div class="pay-total"><span>${escapeHtml(o ? o.title : '')}</span><b class="num">${money(payment.amount)}</b></div>
      ${body}
      <div class="row-between">
        <button class="btn ghost small" onclick="closeModal()">داخستن</button>
        ${payment.provider === 'fib' ? `<button class="btn ghost small" onclick="payOrderId='${escapeHtml(o ? o.id : '')}'; changePaymentMethod()">ڕێگەیەکی تر</button>` : ''}
      </div>
    </div>
  </div>`;
  if (payment.provider === 'fib') payPollTimer = setInterval(() => pollPayment(payment.id), 4000);
}

async function changePaymentMethod() {
  stopPayPolling();
  const o = (state.myOrders || []).find(x => x.id === payOrderId);
  if (o) o.payment = null; // show the method list instead of resuming
  openPayModal(payOrderId);
}

async function pollPayment(paymentId) {
  if (document.hidden) return;
  try {
    const { payment } = await api(`/payments/${encodeURIComponent(paymentId)}`);
    if (payment.status === 'paid') {
      stopPayPolling();
      closeModal();
      toast('پارەدان سەرکەوتوو بوو ✅ سوپاس!', 'success');
      await loadMyOrders();
    } else if (payment.status === 'failed' || payment.status === 'canceled') {
      stopPayPolling();
      const w = document.getElementById('payWaiting');
      if (w) w.textContent = '❌ پارەدانەکە سەرکەوتوو نەبوو یان بەسەرچوو. تکایە دووبارە هەوڵبدەرەوە.';
    }
  } catch (e) { /* keep polling */ }
}

async function confirmTestPayment(paymentId) {
  const btn = document.getElementById('testPayBtn');
  if (btn) btn.disabled = true;
  try {
    await api(`/payments/${encodeURIComponent(paymentId)}/confirm-test`, { method: 'POST' });
    closeModal();
    toast('پارەدان سەرکەوتوو بوو ✅ (تاقیکاری)', 'success');
    await loadMyOrders();
  } catch (e) {
    toast(e.message, 'error');
    if (btn) btn.disabled = false;
  }
}

/** Handles ?payment=success|pending|canceled after returning from Stripe. */
function handlePaymentReturn() {
  const params = new URLSearchParams(location.search);
  const result = params.get('payment');
  if (!result) return;
  history.replaceState(null, '', location.pathname);
  if (!state.user) return;
  const msg = { success: ['پارەدان سەرکەوتوو بوو ✅ سوپاس!', 'success'], pending: ['پارەدانەکە هێشتا پشتڕاست نەکراوەتەوە، چەند خولەکێکی تر بپشکنە.', ''], canceled: ['پارەدان هەڵوەشێنرایەوە.', 'error'] }[result];
  if (msg) toast(msg[0], msg[1]);
  setView('notifications');
}

/* ---------- admin ---------- */
async function adminMarkPaid(id) {
  if (!confirm('دڵنیایت کە پارەی ئەم داواکاریە وەرگیراوە؟')) return;
  try {
    await api(`/orders/${encodeURIComponent(id)}/paid`, { method: 'PATCH' });
    toast('وەک پارەدراو تۆمارکرا 💰', 'success');
    await loadAdminData();
  } catch (e) { toast(e.message, 'error'); }
}

async function adminMarkRefunded(id) {
  if (!confirm('دڵنیایت کە پارەی ئەم داواکاریە بۆ کڕیار گەڕێندراوەتەوە؟')) return;
  try {
    await api(`/orders/${encodeURIComponent(id)}/refunded`, { method: 'PATCH' });
    toast('گەڕاندنەوەی پارە تۆمارکرا ↩️', 'success');
    await loadAdminData();
  } catch (e) { toast(e.message, 'error'); }
}

/* ============ CHAT ============ */
let chatMessagesCache = [];
let chatOrder = null;
let chatPollTimer = null;

function stopChatPolling() {
  if (chatPollTimer) { clearInterval(chatPollTimer); chatPollTimer = null; }
}
async function openChat(orderId) {
  stopChatPolling();
  state.chatOpenOrderId = orderId;
  state.chatDraft = '';
  try {
    const data = await api(`/orders/${encodeURIComponent(orderId)}`);
    chatOrder = data.order;
    chatMessagesCache = data.order.messages;
  } catch (e) {
    toast(e.message, 'error');
    state.chatOpenOrderId = null;
    return;
  }
  document.getElementById('modalRoot').innerHTML = renderChatModal();
  scrollChatToBottom();
  const input = document.getElementById('chatInput');
  if (input) input.focus();
  // Poll for new messages while the chat is open.
  chatPollTimer = setInterval(refreshChat, 5000);
}
async function refreshChat() {
  if (!state.chatOpenOrderId || document.hidden) return;
  try {
    const data = await api(`/orders/${encodeURIComponent(state.chatOpenOrderId)}`);
    if (data.order.messages.length !== chatMessagesCache.length) {
      chatMessagesCache = data.order.messages;
      const box = document.getElementById('chatMsgs');
      if (box) { box.innerHTML = chatMessagesHtml(); scrollChatToBottom(); }
    }
  } catch (e) { stopChatPolling(); }
}
function closeChat() { closeModal(); }
function scrollChatToBottom() {
  const box = document.getElementById('chatMsgs');
  if (box) box.scrollTop = box.scrollHeight;
}
function chatTime(iso) {
  const d = parseDate(iso);
  return d ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
}
function chatMessagesHtml() {
  // On a customer's order an admin writes as 'admin'; the owner always writes as 'user'.
  const iAmStaff = state.user && state.user.role === 'admin' && chatOrder && chatOrder.user_id !== state.user.id;
  const myRole = iAmStaff ? 'admin' : 'user';
  if (chatMessagesCache.length === 0) return `<div class="empty" style="padding:20px;">هیچ پەیامێک نییە هێشتا. یەکەم پەیام بنێرە!</div>`;
  return chatMessagesCache.map(m => `<div class="chat-msg ${m.sender_role === myRole ? 'user' : 'admin'}">
    <div class="who"><span>${escapeHtml(m.sender_name || (m.sender_role === 'admin' ? 'دیاری بۆکس' : 'کڕیار'))}</span><span class="t">${chatTime(m.created_at)}</span></div>
    <div style="white-space:pre-wrap;">${escapeHtml(m.text)}</div>
  </div>`).join('');
}

function renderChatModal() {
  if (!state.chatOpenOrderId) return '';
  return `
  <div class="modal-bg" onclick="if(event.target===this) closeChat()">
    <div class="modal" role="dialog" aria-modal="true" aria-label="چات">
      <div class="section-title" style="font-size:17px;">💬 چات دەربارەی داواکاری</div>
      ${chatOrder ? `<div class="meta">${escapeHtml(chatOrder.title)} · ${statusBadge(chatOrder.status)}</div>` : ''}
      <div class="chat-box" id="chatMsgs">${chatMessagesHtml()}</div>
      <textarea id="chatInput" maxlength="2000" placeholder="پەیامێک بنووسە... (Enter بۆ ناردن، Shift+Enter بۆ دێڕی نوێ)" oninput="state.chatDraft=this.value" onkeydown="if(event.key==='Enter' && !event.shiftKey){event.preventDefault(); sendChat();}">${escapeHtml(state.chatDraft)}</textarea>
      <div class="row-between">
        <button class="btn ghost small" onclick="closeChat()">داخستن</button>
        <button class="btn small" id="chatSendBtn" onclick="sendChat()">ناردن</button>
      </div>
    </div>
  </div>`;
}

async function sendChat() {
  const input = document.getElementById('chatInput');
  const text = (input.value || '').trim();
  if (!text) return;
  const btn = document.getElementById('chatSendBtn');
  if (btn) btn.disabled = true;
  try {
    const data = await api(`/orders/${encodeURIComponent(state.chatOpenOrderId)}/messages`, { method: 'POST', body: { text } });
    chatMessagesCache = data.messages;
    state.chatDraft = '';
    input.value = '';
    document.getElementById('chatMsgs').innerHTML = chatMessagesHtml();
    scrollChatToBottom();
    input.focus();
  } catch (e) { toast(e.message, 'error'); }
  if (btn) btn.disabled = false;
}

/* ============ init ============ */
// What the app last knew (account, catalog, first posts) is kept on the phone, so the next start shows
// the app at once and refreshes it in the background instead of waiting on the server.
const BOOT_CACHE = 'diaribox_boot';
const FEED_CACHE = 'diaribox_feed';
function readCache(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } }
function saveCache(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* storage full or off */ } }
function applyBootData(d) {
  if (d.providers) state.providers = d.providers;
  if (d.questions) state.catalogQuestions = d.questions;
  if (d.items) state.catalogItems = d.items;
  if (d.templates) state.catalogTemplates = d.templates;
  if ('user' in d) state.user = d.user;
  if (typeof d.unread === 'number') state.unreadCount = d.unread;
}
/** One request for everything needed to open the app. Returns false on a network error. */
async function bootstrap() {
  try {
    const d = await api('/bootstrap');
    if (state.token && !d.user) {           // the session is no longer valid
      state.token = null;
      localStorage.removeItem('diaribox_token');
    }
    applyBootData(d);
    saveCache(BOOT_CACHE, { ...d, user: state.token ? d.user : null });
    return true;
  } catch (e) {
    return false;
  }
}

/* ---------- welcome screen (index.html #splash): stays until fresh data is in ---------- */
const wait = ms => new Promise(r => setTimeout(r, ms));
const splash = { shownAt: performance.now(), timers: [] };
function splashText(sub, title) {
  const s = document.getElementById('spSub'), t = document.getElementById('spTitle');
  if (s && sub) { s.style.opacity = 0; setTimeout(() => { s.textContent = sub; s.style.opacity = ''; }, 250); }
  if (t && title) t.textContent = title;
}
/** The longer a sleeping server takes to wake, the more reassuring the line under the welcome. */
function splashMessages() {
  splash.timers.forEach(clearTimeout);
  splash.timers = [
    setTimeout(() => splashText('ئامادەکردنی دیارییەکانت... 🎀'), 3500),
    setTimeout(() => splashText('کەمێکی تر... هەموو شتێک بۆ تۆ ئامادە دەکەین ✨'), 11000),
    setTimeout(() => splashText('سوپاس بۆ چاوەڕێکردنت، خەریکە تەواو دەبێت 💜'), 25000),
    setTimeout(() => splashText('سێرڤەرەکە لە خەو هەڵدەستێت — تەنها کەمێکی تر 🙏'), 45000),
  ];
}
function showSplash() {
  const el = document.getElementById('splash');
  if (!el) return;
  const name = state.user && state.user.name ? String(state.user.name).split(' ')[0] : '';
  splashText(null, name ? `بەخێربێیتەوە، ${name}! 💜` : 'بەخێربێیت بۆ دیاری بۆکس 🎁');
  const sub = document.getElementById('spSub'); if (sub) sub.textContent = 'نوێکردنەوەی هەموو شتێک بۆت... 🔄';
  el.classList.remove('hide');
  splash.shownAt = performance.now();
  splashMessages();
}
async function hideSplash() {
  const el = document.getElementById('splash');
  if (!el || el.classList.contains('hide')) return;
  const shown = performance.now() - splash.shownAt;
  if (shown < 1100) await wait(1100 - shown);   // long enough to read the welcome, never a flash
  splash.timers.forEach(clearTimeout);
  el.classList.add('hide');
}

/** Fresh account, catalog and (on the home page) posts. A waking server is given time; returns false if offline. */
async function loadFreshData() {
  const t0 = Date.now();
  // a sleeping free server can take a minute or more to wake (it first restores its data from backup)
  let ok = await bootstrap();
  while (!ok && Date.now() - t0 < 120000) { await wait(2500); ok = await bootstrap(); }
  if (!ok) return false;
  const onHome = state.user && state.view === 'home';
  state.feedFresh = false;
  await Promise.all([
    onHome ? Promise.race([loadFeedWithRetry(), wait(60000)]) : null,
    Promise.race([loadGameState(), wait(10000)]),
  ]);
  return true;
}
/** The posts, tried again if the first try fails while the server is still waking. */
async function loadFeedWithRetry() {
  for (let i = 0; i < 4; i++) {
    await loadFeed({ quiet: i < 3 });
    if (state.feedLoaded && state.feedFresh) return;
    await wait(2000);
  }
}
/** Waits until the pictures on the first screen (posts, photos, logos) have arrived, so the page appears
 *  complete instead of filling in. Pictures further down keep loading as usual. Gives up after maxMs. */
function waitForVisibleImages(maxMs = 25000) {
  const app = document.getElementById('app');
  if (!app) return Promise.resolve();
  const limit = window.innerHeight * 1.6;
  const imgs = [...app.querySelectorAll('img')].filter(img => {
    const r = img.getBoundingClientRect();
    return r.top < limit && r.bottom > -50;
  });
  imgs.forEach(img => { if (img.loading === 'lazy') img.loading = 'eager'; });
  const pending = imgs.filter(img => !(img.complete && img.naturalWidth));
  if (!pending.length) return Promise.resolve();
  return Promise.race([
    Promise.all(pending.map(img => new Promise(res => {
      if (img.complete) return res();
      img.addEventListener('load', res, { once: true });
      img.addEventListener('error', res, { once: true });
    }))),
    wait(maxMs),
  ]);
}

(async function init() {
  document.documentElement.setAttribute('data-theme', state.theme);
  splashMessages();
  // stores.js / auth.js load after this file: wait until every script has run.
  if (document.readyState === 'loading') await new Promise(r => document.addEventListener('DOMContentLoaded', r, { once: true }));
  const cached = readCache(BOOT_CACHE);
  const fresh = await loadFreshData();
  if (!fresh) {
    // offline: what the app knew last time is better than nothing
    if (cached && (cached.user || !state.token)) {
      applyBootData(state.token ? cached : { ...cached, user: null });
      const feed = state.token && readCache(FEED_CACHE);
      if (feed && Array.isArray(feed.posts) && !state.feedPosts.length) { state.feedPosts = feed.posts; state.feedHasMore = !!feed.hasMore; state.feedLoaded = true; }
    } else {
      await Promise.all([tryRestoreSession(), loadCatalog(), loadProviders()]);
    }
    toast('پەیوەندی بە سێرڤەرەوە نەکرا. تکایە ئینتەرنێتەکەت بپشکنە.', 'error');
  }
  state.booting = false;
  render();
  await waitForVisibleImages();
  hideSplash();
  if (state.user) { startNotifPolling(); loadWishlist(); }
  handlePaymentReturn();
  setupPwa();
  // Keep the home banner fresh, and tick any visible countdowns every second.
  setInterval(() => { if (state.view === 'home' && !document.hidden) loadGameState(); }, 15000);
  setInterval(updateGameCountdowns, 1000);
  // Catch up when the tab becomes visible again. After a long break everything is reloaded behind the
  // welcome screen, so nobody sees old data being replaced.
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > 5 * 60 * 1000 && !document.querySelector('.modal-bg') && !(state.user && (state.user.needs_email || state.user.needs_phone || state.phoneChange))) {
      hiddenAt = 0;
      // the old page stays hidden behind the welcome screen until everything new is in
      showSplash();
      await loadFreshData();
      render();
      await waitForVisibleImages();
      hideSplash();
      return;
    }
    hiddenAt = 0;
    if (state.user) { refreshUnreadCount(); loadGameState(); }
  });
})();

/* =========================================================
   INSTALLABLE APP (PWA)
   ========================================================= */
let deferredInstall = null;

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function setupPwa() {
  // Service workers only run on https or localhost; on plain http (e.g. phone over Wi-Fi)
  // the app still installs to the home screen, it just has no offline cache.
  if ('serviceWorker' in navigator && window.isSecureContext) {
    const register = () => navigator.serviceWorker.register('/sw.js').catch(err => console.warn('SW registration failed', err));
    // setupPwa runs after start-up, often after 'load' has already fired
    if (document.readyState === 'complete') register(); else window.addEventListener('load', register, { once: true });
    // A new version was installed in the background: switch to it the next time the app is left,
    // so nobody is interrupted mid-use.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      const reloadWhenHidden = () => { if (document.hidden) location.reload(); };
      document.addEventListener('visibilitychange', reloadWhenHidden);
    });
  }
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredInstall = e;
    const btn = document.getElementById('installBtn');
    if (btn) btn.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    deferredInstall = null;
    const btn = document.getElementById('installBtn');
    if (btn) btn.hidden = true;
    toast('دیاری بۆکس دامەزرا 🎁', 'success');
  });

  // iPhone/iPad Safari has no install prompt: show the button with instructions instead.
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIos && !isStandalone()) {
    const btn = document.getElementById('installBtn');
    if (btn) btn.hidden = false;
  }
}

async function installApp() {
  if (deferredInstall) {
    deferredInstall.prompt();
    try { await deferredInstall.userChoice; } catch (e) {}
    deferredInstall = null;
    document.getElementById('installBtn').hidden = true;
    return;
  }
  document.getElementById('modalRoot').innerHTML = `
  <div class="modal-bg" onclick="if(event.target===this) closeModal()">
    <div class="modal" role="dialog" aria-modal="true" aria-label="دامەزراندنی ئەپ">
      <div class="section-title" style="font-size:18px;">📲 دامەزراندنی دیاری بۆکس</div>
      <ol style="line-height:2.1; padding-inline-start:22px; margin:0 0 16px;">
        <li>لە <b>Safari</b> دوگمەی <b>Share</b> دابگرە (چوارگۆشە و تیرێک بەرەو سەرەوە)</li>
        <li><b>Add to Home Screen</b> هەڵبژێرە</li>
        <li><b>Add</b> دابگرە — ئایکۆنی دیاری بۆکس لەسەر شاشەکەت دەردەکەوێت</li>
      </ol>
      <button class="btn" onclick="closeModal()">باشە</button>
    </div>
  </div>`;
}
