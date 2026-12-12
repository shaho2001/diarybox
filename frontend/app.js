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
async function api(path, { method = 'GET', body, isForm = false } = {}) {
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
  return `<svg width="96" height="96" viewBox="0 0 96 96" fill="none">
    <rect x="14" y="40" width="68" height="42" rx="6" fill="var(--green)" opacity="0.12"/>
    <rect x="14" y="40" width="68" height="42" rx="6" stroke="var(--green)" stroke-width="2.5"/>
    <rect x="14" y="28" width="68" height="16" rx="4" fill="var(--gold)"/>
    <path d="M48 28V82" stroke="var(--paper)" stroke-width="3"/>
    <path d="M48 28C48 28 36 10 26 14C16 18 22 28 48 28Z" fill="var(--gold-deep)"/>
    <path d="M48 28C48 28 60 10 70 14C80 18 74 28 48 28Z" fill="var(--gold-deep)"/>
    <circle cx="48" cy="20" r="4" fill="var(--seal)"/>
  </svg>`;
}
function navIcon(name, active) {
  const c = active ? 'var(--green)' : 'var(--ink-faint)';
  const icons = {
    home: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v9a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1v-9"/></svg>`,
    quiz: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v3M12 18v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M3 12h3M18 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/><circle cx="12" cy="12" r="3"/></svg>`,
    build: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8l-9-5-9 5 9 5 9-5Z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>`,
    bell: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>`,
    feed: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/></svg>`,
    game: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="10" rx="5"/><circle cx="7.5" cy="12" r="1.4" fill="${c}"/><circle cx="16.5" cy="10.5" r="1" fill="${c}"/><circle cx="16.5" cy="13.5" r="1" fill="${c}"/></svg>`,
    profile: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>`,
    admin: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l7 4v6c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-4Z"/></svg>`,
  };
  return icons[name] || '';
}
function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('diaribox_theme', state.theme);
}

/* ============ nav / view ============ */
function setView(v) {
  state.view = v;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (v === 'notifications') { loadMyOrders(); loadNotifications(); }
  if (v === 'feed') loadFeed();
  if (v === 'admin') loadAdminData();
  if (v === 'home') { loadGameState(); loadWishlist(); }
  if (v === 'profile') { loadWishlist(); loadMyCodes(); }
  if (v === 'game') { loadGameState(); loadGameHistory(); startGamePolling(); } else { stopGamePolling(); }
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
    app.innerHTML = renderAuth();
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
    default: html = renderHome();
  }
  app.innerHTML = `<div class="view-enter">${html}</div>`;
}

function renderHeader() {
  const authArea = document.getElementById('authArea');
  if (!state.user) {
    authArea.innerHTML = '';
    return;
  }
  authArea.innerHTML = `<div class="auth-pill">
    <span class="auth-pill-user" onclick="setView('profile')">${avatarHtml(state.user.avatar_path, 26)}<span class="hide-sm">سڵاو، ${escapeHtml(state.user.name)}</span></span>
    <button class="btn ghost small" onclick="logout()">چوونەدەرەوە</button></div>`;
}

function renderNav() {
  const bar = document.getElementById('bottomNav');
  if (!state.user) { bar.innerHTML = ''; bar.style.display = 'none'; return; }
  bar.style.display = 'flex';
  bar.className = 'bottom-nav';
  const items = [
    { v: 'home', icon: 'home', label: 'سەرەکی' },
    { v: 'quiz', icon: 'quiz', label: 'دۆزینەوە', action: 'startQuiz()' },
    { v: 'builder', icon: 'build', label: 'دروستکردن' },
    { v: 'feed', icon: 'feed', label: 'کۆمەڵگا' },
    { v: 'game', icon: 'game', label: 'یاری' },
    { v: 'notifications', icon: 'bell', label: 'ئاگەداری', action: "setView('notifications')" },
    { v: 'profile', icon: 'profile', label: 'پڕۆفایل' },
  ];
  if (state.user.role === 'admin') items.push({ v: 'admin', icon: 'admin', label: 'بەڕێوەبردن' });
  bar.innerHTML = items.map(i => {
    const active = state.view === i.v;
    const showDot = i.v === 'game' && state.gameSession && state.gameSession.status === 'live';
    return `<button type="button" class="bn-item ${active ? 'active' : ''}" aria-label="${i.label}" ${active ? 'aria-current="page"' : ''} onclick="${i.action || `setView('${i.v}')`}">
      ${active ? '<div class="bn-pill"></div>' : ''}
      ${navIcon(i.icon, active)}
      ${showDot ? '<div class="bell-dot"></div>' : ''}
      ${i.v === 'notifications' && state.unreadCount > 0 ? `<span class="bn-count num">${state.unreadCount > 99 ? '99+' : state.unreadCount}</span>` : ''}
      <span>${i.label}</span>
    </button>`;
  }).join('');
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
    <input type="${t}" id="${id}" placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="${autocomplete}" value="${escapeHtml(value)}"
      onkeydown="if(event.key==='Enter'){ ${state.authMode === 'login' ? 'doLogin()' : 'doRegister()'} }">
    ${withToggle ? `<span class="input-icon input-icon-toggle" role="button" aria-label="پیشاندانی وشەی نهێنی" onclick="toggleShowPassword()">${AUTH_ICONS[state.showPassword ? 'eyeOff' : 'eye']}</span>` : ''}
  </div>`;
}

function renderAuth() {
  const isLogin = state.authMode === 'login';
  return `
  <div class="auth-shell">
    <div class="auth-visual">
      <div class="blob blob-1"></div>
      <div class="blob blob-2"></div>
      <div class="auth-visual-inner">
        <div class="brand-seal" style="width:56px; height:56px; margin-bottom:18px;">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none"><path d="M12 2L14.5 8H21L15.5 12L17.5 20L12 15.5L6.5 20L8.5 12L3 8H9.5L12 2Z" fill="#F2E4C7"/></svg>
        </div>
        <h2 style="font-size:26px; font-weight:800; margin:0 0 10px; color:#fff;">دیاری بۆکس</h2>
        <p style="color:rgba(255,255,255,.8); font-size:14px; line-height:1.9; margin:0 0 22px;">دیاریەکی جیاواز، هەر جارێک. بچۆرەژوورەوە بۆ بەردەوامبوون لە گەشتی دیاریەکانت.</p>
        <ul class="auth-points">
          <li>✓ دۆزینەوەی دیاری گونجاو بە یارمەتی پرسیار</li>
          <li>✓ دروستکردنی بۆکسی تایبەت بە خۆت</li>
          <li>✓ شوێنپێی ڕوونی داواکاری، هەنگاو بە هەنگاو</li>
        </ul>
      </div>
    </div>
    <div class="auth-form-panel">
      <div class="auth-tabs">
        <div class="auth-tab ${isLogin ? 'active' : ''}" onclick="switchAuthMode('login')">چوونەژوورەوە</div>
        <div class="auth-tab ${!isLogin ? 'active' : ''}" onclick="switchAuthMode('register')">هەژمارێکی نوێ</div>
      </div>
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
      <div class="auth-switch">
        ${isLogin ? `هەژمارت نییە؟ <a onclick="switchAuthMode('register')">هەژمارێکی نوێ دروست بکە</a>` : `هەژمارت هەیە؟ <a onclick="switchAuthMode('login')">بچۆرەژوورەوە</a>`}
      </div>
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
  const templates = featuredTemplates();
  return `
  <div id="gameBanner"></div>
  <div class="hero">
    <div class="blob blob-1"></div>
    <div class="blob blob-2"></div>
    <div class="blob blob-3"></div>
    <div class="hero-illustration">${heroGiftSvg()}</div>
    <div class="eyebrow">🎁 دیاریەکی لەبیرنەکراو</div>
    <h1 class="display">چ <span class="accent">دیاریەکت</span> لە دڵدایە؟</h1>
    <p class="lead">یارمەتیت دەدەین باشترین دیاری هەڵبژێریت، یان خۆت هەرچی حەزت لێیە کۆی بکەیتەوە لە بۆکسێکی تایبەت بە خۆت.</p>
  </div>
  <div class="choice-grid stagger">
    <div class="choice-card" onclick="startQuiz()">
      <div class="cc-icon">${giftSvg('#254235', 46)}</div>
      <h3>نازانم چی هەڵبژێرم</h3>
      <p>چەند پرسیاری سادەت لێ دەکەین و لە کۆتاییدا چەند پێشنیارێکی تایبەتت پێشکەش دەکەین.</p>
      <button class="btn">دەستپێکردنی پرسیارەکان</button>
    </div>
    <div class="choice-card" onclick="setView('builder')">
      <div class="cc-icon">${giftSvg('#C79A4B', 46)}</div>
      <h3>خۆم دیاری هەڵدەبژێرم</h3>
      <p>خۆت ئایتم و شتەکانی ناو بۆکسەکە هەڵبژێرە، وە دەتوانیت ڕاستەوخۆ بۆ کەسێکی دیاریش بینێریت.</p>
      <button class="btn gold">دروستکردنی بۆکسی خۆم</button>
    </div>
  </div>

  <div class="section-heading"><h2>چۆن کاردەکات</h2><p>سێ هەنگاوی سادە بۆ گەیاندنی دیاریەکی تەواو</p></div>
  <div class="steps-grid stagger">
    <div class="step-card"><div class="step-num">١</div><h4>هەڵبژاردن یان دیزاینکردن</h4><p>پرسیارەکان وەڵام بدەرەوە یان خۆت ئایتمەکان هەڵبژێرە</p></div>
    <div class="step-card"><div class="step-num">٢</div><h4>پێداچوونەوە</h4><p>تیمی دیاری بۆکس داواکاریەکەت دەبینێت و پەسەندی دەکات</p></div>
    <div class="step-card"><div class="step-num">٣</div><h4>گەیشتن</h4><p>دیاریەکەت ئامادە دەکرێت و بۆ ناونیشانی خۆت یان خۆشەویستەکەت دەنێردرێت</p></div>
  </div>

  <div class="section-heading"><h2>نموونە بەناوبانگەکان</h2><p>کرتە لەسەریان بکە بۆ دەستپێکردنی خێرا بە هەمان شێواز، یان بیکە بە دڵخواز</p></div>
  <div class="scroll-row stagger">
    ${templates.map((t, i) => {
      const saved = t.id && state.wishlistIds.has(t.id);
      return `
      <div class="tpl-card" style="position:relative;">
        ${t.id && state.user ? `<button type="button" class="heart-btn ${saved ? 'on' : ''}" title="${saved ? 'لابردن لە دڵخوازەکان' : 'زیادکردن بۆ دڵخوازەکان'}" aria-label="دڵخواز" onclick="event.stopPropagation(); toggleWishlist('${escapeHtml(t.id)}')">${saved ? '❤️' : '🤍'}</button>` : ''}
        <div onclick="quickStartTemplate(${i})">
          ${giftSvg(escapeHtml(t.color_hex), 38)}
          <div class="tpl-badge">تایبەت</div>
          <h4>${escapeHtml(t.name)}</h4>
          <div class="tpl-price num">${escapeHtml(t.price_label)} د.ع</div>
          ${(t.items || []).length ? `<div class="tpl-items">${t.items.map(it => escapeHtml(it.label)).join(' · ')}</div>` : ''}
        </div>
      </div>`;
    }).join('')}
  </div>

  <div class="section-heading"><h2>بیروڕای کڕیارە خۆشحاڵەکان</h2><p>نموونەیەک لە هەستی کڕیارانمان</p></div>
  <div class="testi-grid stagger">
    <div class="testi-card"><div class="testi-stars">★★★★★</div><p class="testi-quote">"بۆکسەکە زۆر جوان بوو، تەواو بەپێی ئەوەی داوام کرد بوو دروستکرابوو."</p><div class="testi-name">ئاڤان ک.</div><div class="testi-role">هەولێر</div></div>
    <div class="testi-card"><div class="testi-stars">★★★★★</div><p class="testi-quote">"پرسیارەکان یارمەتیدەرن، نەمدەزانی چی بکڕم بۆ دایکم و ئەوان یارمەتیان دام."</p><div class="testi-name">هۆشیار م.</div><div class="testi-role">سلێمانی</div></div>
    <div class="testi-card"><div class="testi-stars">★★★★☆</div><p class="testi-quote">"خزمەتگوزاری خێرا و پەیوەندی باش لەگەڵ تیمەکە."</p><div class="testi-name">شنۆ ع.</div><div class="testi-role">دهۆک</div></div>
  </div>

  <footer>دیاری بۆکس © ٢٠٢٦ — دیاریەکی جیاواز، هەر جارێک</footer>`;
}

async function loadWishlist() {
  if (!state.user) return;
  try {
    const data = await api('/wishlist');
    state.wishlist = data.wishlist;
    state.wishlistIds = new Set(data.ids);
    if (state.view === 'home' || state.view === 'profile') render();
  } catch (e) { /* silent */ }
}

async function toggleWishlist(templateId) {
  const saved = state.wishlistIds.has(templateId);
  try {
    if (saved) await api(`/wishlist/${encodeURIComponent(templateId)}`, { method: 'DELETE' });
    else await api('/wishlist', { method: 'POST', body: { templateId } });
    toast(saved ? 'لابرا لە دڵخوازەکانت' : 'زیادکرا بۆ دڵخوازەکانت 💛');
    await loadWishlist();
  } catch (e) { toast(e.message, 'error'); }
}

function startFromTemplate(t) {
  state.builderSel = {};
  (t.items || []).forEach(it => { state.builderSel[it.id] = true; });
  state.builderNotes = `پێشنیاری خێرا لەسەر بنەمای: ${t.name}`;
  setView('builder');
  toast('ئایتمەکانی ئەم نموونەیە خۆکارانە هەڵبژێردران، دەتوانیت بیانگۆڕیت');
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
function quizBack() { if (state.quizStep > 0) { state.quizStep--; render(); } else setView('home'); }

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
    <div class="opt-list">${q.options.map((o, i) => `<div class="opt ${sel && sel.label === o.label ? 'sel' : ''}" role="button" tabindex="0" onclick="selectQuizOpt(${state.quizStep}, ${i})" onkeydown="if(event.key==='Enter'){selectQuizOpt(${state.quizStep}, ${i})}">${escapeHtml(o.label)} ${sel && sel.label === o.label ? '✓' : ''}</div>`).join('')}</div>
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
function builderTotal() { return builderItems().filter(i => state.builderSel[i.id]).reduce((s, i) => s + i.price, 0); }
function onBuilderImage(input) {
  const f = input.files[0] || null;
  if (f && !validImageFile(f)) { input.value = ''; state.builderImageFile = null; return; }
  state.builderImageFile = f;
}
/** Client-side pre-check (the server enforces the same rules). */
function validImageFile(f, maxMb = 5) {
  if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) { toast('تەنها وێنەی JPG، PNG، WEBP یان GIF ڕێگەپێدراوە.', 'error'); return false; }
  if (f.size > maxMb * 1024 * 1024) { toast(`قەبارەی وێنەکە نابێت لە ${maxMb}MB زیاتر بێت.`, 'error'); return false; }
  return true;
}

function renderBuilder() {
  const total = builderTotal();
  const items = builderItems();
  return `
  <div class="section-title">بۆکسی خۆتی دیاری دروست بکە</div>
  <div class="section-sub">ئایتمەکان هەڵبژێرە، وێنەیەک زیاد بکە ئەگەر بتەوێت، یان لە خانەی خوارەوە بنووسە پێویستیت چیە.</div>
  <div class="card">
    <div class="items-grid">
      ${items.length === 0 ? `<div class="empty">هێشتا ئایتمێک لە بەشی بەڕێوەبردنەوە زیاد نەکراوە.</div>` : items.map(i => `
        <div class="item-check ${state.builderSel[i.id] ? 'sel' : ''}" role="checkbox" tabindex="0" aria-checked="${!!state.builderSel[i.id]}" onclick="toggleBuilderItem('${escapeHtml(i.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault(); toggleBuilderItem('${escapeHtml(i.id)}')}">
          <span>${state.builderSel[i.id] ? '✓ ' : ''}${escapeHtml(i.label)}</span>
          <span class="p num">${money(i.price)}</span>
        </div>`).join('')}
    </div>
    <label class="field" for="builderNotes">هەر شتێکی تر یان تێبینی تایبەت</label>
    <textarea id="builderNotes" maxlength="2000" oninput="state.builderNotes=this.value">${escapeHtml(state.builderNotes)}</textarea>

    <div class="card" style="margin-top:16px; background:var(--green-tint, #E7EEE9);">
      <label class="field" style="margin-top:0;">🤖 یارمەتی زیرەکی دەستکرد (AI)</label>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn ghost small" ${state.aiLoadingBuilderSuggestion ? 'disabled' : ''} onclick="suggestBoxAI()">${state.aiLoadingBuilderSuggestion ? '⏳ داواکردنی پێشنیار...' : '💡 پێشنیاری ناوەڕۆکی بۆکس وەربگرە'}</button>
        <button class="btn ghost small" ${state.aiLoadingBuilderImage ? 'disabled' : ''} onclick="generateBuilderImage()">${state.aiLoadingBuilderImage ? '⏳ دروستکردنی وێنە...' : '🎨 وێنەی بۆکسەکە بە AI دروست بکە'}</button>
      </div>
      ${state.aiLoadingBuilderSuggestion ? `<div class="skeleton" style="height:70px; margin-top:14px;"></div>` : ''}
      ${state.builderAiSuggestion ? `
        <div style="margin-top:14px; padding:14px; background:var(--paper); border-radius:12px; border:1px solid var(--border);">
          <div style="font-weight:800; margin-bottom:4px;">${escapeHtml(state.builderAiSuggestion.title || '')}</div>
          <div style="font-size:13px; color:var(--ink-soft); margin-bottom:8px;">${escapeHtml(state.builderAiSuggestion.description || '')}</div>
          ${(state.builderAiSuggestion.items || []).length ? `<ul style="margin:0 0 10px; padding-right:18px; font-size:13px;">${state.builderAiSuggestion.items.map(i => `<li>${escapeHtml(i)}</li>`).join('')}</ul>` : ''}
          <button class="btn small" onclick="acceptAiSuggestion()">بەکارهێنانی ئەم پێشنیارە</button>
        </div>` : ''}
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

async function suggestBoxAI() {
  const chosen = builderItems().filter(i => state.builderSel[i.id]).map(i => i.label).join('، ');
  const notes = [chosen, state.builderNotes].filter(Boolean).join(' — ');
  if (!notes.trim()) { toast('تکایە سەرەتا هەندێک ئایتم هەڵبژێرە یان تێبینی بنووسە'); return; }
  state.aiLoadingBuilderSuggestion = true;
  render();
  try {
    const data = await api('/ai/suggest-box', { method: 'POST', body: { notes } });
    state.builderAiSuggestion = data.suggestion;
  } catch (e) { toast(e.message, 'error'); }
  state.aiLoadingBuilderSuggestion = false;
  render();
}

function acceptAiSuggestion() {
  const s = state.builderAiSuggestion;
  if (!s) return;
  const itemsText = (s.items || []).join('، ');
  state.builderNotes = [s.title, s.description, itemsText].filter(Boolean).join('\n');
  toast('پێشنیارەکە زیادکرا بۆ خانەی تێبینی');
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
  if (chosen.length === 0 && !state.builderNotes.trim()) { toast('تکایە لانیکەم یەک ئایتم هەڵبژێرە یان تێبینی بنووسە'); return; }
  openRecipientModal({
    type: 'custom',
    title: chosen.map(c => c.label).join('، ') || 'بۆکسی تایبەت',
    price: builderTotal(),
    itemIds: chosen.map(c => c.id),
    details: state.builderNotes,
    imageFile: state.builderImageFile,
    aiImagePath: state.builderImageFile ? null : state.builderAiImage,
  });
}

/* ============ RECIPIENT MODAL ============ */
let pendingOrder = null;
let myUnusedDiscount = null;
async function openRecipientModal(order) {
  pendingOrder = order;
  state.sendToOther = false;
  state.recipient = { name: '', phone: '', address: '' };
  state.useDiscount = false;
  myUnusedDiscount = null;
  if (state.user) {
    try {
      const data = await api('/game/my-codes');
      myUnusedDiscount = (data.codes || []).find(c => !c.used) || null;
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
      ${myUnusedDiscount ? `
        <div class="toggle-line" onclick="toggleDiscountUse()"><div class="switch" id="discountSwitch"></div><span>🎉 داشکاندنی ${Number(myUnusedDiscount.percent)}٪ی یاریی ڕۆژانەم هەیە — بەکاری بهێنم؟</span></div>` : ''}
      <div class="toggle-line" onclick="toggleSendOther()"><div class="switch" id="sendOtherSwitch"></div><span>دەمەوێت ڕاستەوخۆ بۆ کەسێکی دیاری بنێرم</span></div>
      <div id="recipientFields"></div>
      <div class="row-between">
        <button class="btn ghost small" onclick="closeModal()">پاشگەزبوونەوە</button>
        <button class="btn small" id="confirmOrderBtn" onclick="confirmOrder()">ناردنی داواکاری</button>
      </div>
    </div>
  </div>`;
  renderRecipientFields();
}
function toggleDiscountUse() {
  state.useDiscount = !state.useDiscount;
  document.getElementById('discountSwitch').classList.toggle('on', state.useDiscount);
  const priceEl = document.getElementById('orderPriceDisplay');
  const shown = state.useDiscount ? Math.round(pendingOrder.price * (1 - myUnusedDiscount.percent / 100) / 500) * 500 : pendingOrder.price;
  priceEl.innerHTML = state.useDiscount
    ? `<s style="opacity:.55">${money(pendingOrder.price)}</s> ${money(shown)}`
    : money(shown);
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
    <label class="field">ژمارەی مۆبایل</label><input type="tel" maxlength="30" value="${escapeHtml(state.recipient.phone)}" oninput="state.recipient.phone=this.value">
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
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

async function confirmOrder() {
  if (state.sendToOther && !state.recipient.name.trim()) { toast('تکایە ناوی وەرگر بنووسە'); return; }
  const btn = document.getElementById('confirmOrderBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> ناردن...'; }
  const form = new FormData();
  form.append('type', pendingOrder.type);
  form.append('title', pendingOrder.title);
  form.append('details', pendingOrder.details || '');
  if (pendingOrder.itemIds) form.append('itemIds', JSON.stringify(pendingOrder.itemIds));
  if (pendingOrder.quizSize !== undefined) form.append('quizSize', String(pendingOrder.quizSize));
  if (pendingOrder.budgetOptionId) form.append('budgetOptionId', pendingOrder.budgetOptionId);
  form.append('forOther', state.sendToOther ? 'true' : 'false');
  if (state.useDiscount && myUnusedDiscount) form.append('discountCode', myUnusedDiscount.code);
  if (state.sendToOther) {
    form.append('recipientName', state.recipient.name);
    form.append('recipientPhone', state.recipient.phone);
    form.append('recipientAddress', state.recipient.address);
  }
  if (pendingOrder.imageFile) form.append('image', pendingOrder.imageFile);
  else if (pendingOrder.aiImagePath) form.append('aiImagePath', pendingOrder.aiImagePath);
  try {
    await api('/orders', { method: 'POST', body: form, isForm: true });
    closeModal();
    // reset the builder so the next box starts clean
    state.builderSel = {}; state.builderNotes = ''; state.builderImageFile = null;
    state.builderAiImage = null; state.builderAiSuggestion = null;
    toast('داواکاریەکەت نێردرا! دەتوانیت لە بەشی ئاگەداری چاودێری بکەیت', 'success');
    setView('notifications');
  } catch (e) {
    toast(e.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'ناردنی داواکاری'; }
  }
}

/* ============ PROFILE ============ */
function renderProfile() {
  const p = state.user;
  const codes = state.myCodes || [];
  return `
  <div class="section-title">پڕۆفایلی من</div>
  <div class="section-sub">ئەم زانیارییانە بۆ ناردن و پەیوەندیکردنی داواکاریەکانت بەکاردێن.</div>
  <div class="profile-grid">
    <div class="card">
      <div style="display:flex; align-items:center; gap:16px; margin-bottom:18px;">
        <div class="profile-avatar">${p.avatar_path ? `<img src="${fileUrl(p.avatar_path)}" alt="">` : `<span style="font-size:26px;">👤</span>`}</div>
        <div>
          <div style="font-weight:800;">${escapeHtml(p.name)}</div>
          <div class="meta">ئەندام لە ${fmtDate(p.created_at) || '-'}${p.role === 'admin' ? ' · <span class="badge approved" style="padding:2px 8px;">ئەدمین</span>' : ''}</div>
          <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" id="pf-avatar" style="display:none;" onchange="uploadAvatar(this)">
          <button class="btn ghost small" style="margin-top:8px;" onclick="document.getElementById('pf-avatar').click()">${p.avatar_path ? 'گۆڕینی وێنە' : 'زیادکردنی وێنە'}</button>
        </div>
      </div>
      <label class="field" for="pf-name">ناوی تەواو</label><input type="text" id="pf-name" maxlength="80" value="${escapeHtml(p.name)}">
      <label class="field" for="pf-phone">ژمارەی مۆبایل</label><input type="tel" id="pf-phone" maxlength="30" value="${escapeHtml(p.phone || '')}">
      <label class="field" for="pf-address">ناونیشان</label><input type="text" id="pf-address" maxlength="300" value="${escapeHtml(p.address || '')}">
      <label class="field">ئیمەیل</label><input type="email" value="${escapeHtml(p.email)}" disabled style="opacity:.6;">
      <div style="margin-top:18px; text-align:left;"><button class="btn" onclick="saveProfile()">پاشەکەوتکردن</button></div>
    </div>

    <div style="display:flex; flex-direction:column; gap:18px;">
      <div class="card">
        <div style="font-weight:800; margin-bottom:10px;">🎟️ کۆدەکانی داشکاندنم</div>
        ${codes.length === 0 ? `<div class="meta">هێشتا کۆدی داشکاندنت نییە. لە <a href="javascript:void 0" onclick="setView('game')">یاریی ڕۆژانە</a> بیبەرەوە!</div>` : codes.map(c => `
          <div class="code-row ${c.used ? 'used' : ''}">
            <span class="num">${escapeHtml(c.code)}</span>
            <span class="badge ${c.used ? 'rejected' : 'approved'}">${c.used ? 'بەکارهاتووە' : `${Number(c.percent)}٪ ئامادەیە`}</span>
          </div>`).join('')}
      </div>

      <div class="card">
        <div style="font-weight:800; margin-bottom:10px;">❤️ بۆکسە دڵخوازەکانم</div>
        ${state.wishlist.length === 0 ? `<div class="meta">هیچ بۆکسێکت پاشەکەوت نەکردووە. لە پەڕەی سەرەکی 🤍 دابگرە.</div>` : state.wishlist.map((t, i) => `
          <div class="code-row">
            <span style="display:flex; align-items:center; gap:8px;">${giftSvg(escapeHtml(t.color_hex), 24)} <b>${escapeHtml(t.name)}</b> <span class="meta num" style="margin:0;">${escapeHtml(t.price_label)}</span></span>
            <span style="display:flex; gap:6px;">
              <button class="btn small" onclick="startFromWishlist(${i})">دروستکردن</button>
              <button class="btn ghost small" aria-label="لابردن" onclick="toggleWishlist('${escapeHtml(t.id)}')">✕</button>
            </span>
          </div>`).join('')}
      </div>

      <div class="card">
        <div style="font-weight:800; margin-bottom:4px;">🔒 گۆڕینی وشەی نهێنی</div>
        <label class="field" for="pw-current">وشەی نهێنی ئێستا</label><input type="password" id="pw-current" autocomplete="current-password">
        <label class="field" for="pw-new">وشەی نهێنی نوێ (لانیکەم ٨ پیت)</label><input type="password" id="pw-new" autocomplete="new-password">
        <div style="margin-top:14px; text-align:left;"><button class="btn ghost small" onclick="changePassword()">گۆڕین</button></div>
      </div>
    </div>
  </div>`;
}

async function loadMyCodes() {
  try {
    const data = await api('/game/my-codes');
    state.myCodes = data.codes;
    if (state.view === 'profile') render();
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
  const phone = document.getElementById('pf-phone').value.trim();
  const address = document.getElementById('pf-address').value.trim();
  if (!name || !phone) { toast('تکایە ناو و ژمارەی مۆبایل پڕبکەرەوە'); return; }
  try {
    const data = await api('/auth/me', { method: 'PUT', body: { name, phone, address } });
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
          ${o.status === 'approved' && ['unpaid', 'pending'].includes(o.payment_status) ? `<button class="btn gold small" onclick="openPayModal('${escapeHtml(o.id)}')">💳 ${o.payment_status === 'pending' ? 'تەواوکردنی پارەدان' : 'پارەدان'}</button>` : ''}
          <button class="btn ghost small" onclick="openChat('${escapeHtml(o.id)}')">💬 چات${o.messages && o.messages.length ? ` (${o.messages.length})` : ''}</button>
          ${o.status === 'pending' ? `<button class="btn ghost small" onclick="cancelMyOrder('${escapeHtml(o.id)}')">هەڵوەشاندنەوە</button>` : ''}
        </div>
      </div>
      ${o.status === 'approved' ? renderDeliveryTracker(o) : ''}
    </div>`).join('')}`;
}

async function cancelMyOrder(id) {
  if (!confirm('دڵنیایت لە هەڵوەشاندنەوەی ئەم داواکاریە؟')) return;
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
async function loadFeed() {
  try {
    const [feedData, statusData] = await Promise.all([
      api(state.feedTab === 'saved' ? '/posts/saved/mine' : '/posts'),
      state.feedTab === 'saved' ? Promise.resolve(null) : api('/posts/status/mine'),
    ]);
    if (state.feedTab === 'saved') state.feedSavedPosts = feedData.posts;
    else { state.feedPosts = feedData.posts; state.feedHasMore = !!feedData.hasMore; state.feedPostedToday = statusData.postedToday; }
    if (state.view === 'feed') render();
  } catch (e) { toast(e.message, 'error'); }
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

  ${state.feedTab === 'all' ? `
  <div class="card" style="margin-bottom:20px;">
    ${state.feedPostedToday ? `
      <div class="empty" style="padding:16px;">✅ ئەمڕۆ پۆستی خۆتت نارد. سبەینێ دەتوانیت پۆستێکی نوێ بنێریت.</div>` : `
      <label class="field" style="margin-top:0;">بیرۆکە یان بۆکسی دڵخوازت بنووسە (یەک پۆست بۆ هەر ڕۆژێک)</label>
      <textarea id="feedText" maxlength="1000" placeholder="چیت لەبیرە بیبڵاوبکەرەوە..." oninput="state.feedComposerText=this.value; const c=document.getElementById('feedCount'); if(c) c.textContent=this.value.length;">${escapeHtml(state.feedComposerText)}</textarea>
      <div class="meta" style="text-align:left;"><span id="feedCount" class="num">${state.feedComposerText.length}</span>/1000</div>
      <label class="field">وێنە (ئارەزوومەندانە)</label>
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onchange="onFeedImage(this)">
      <div style="text-align:left; margin-top:10px;"><button class="btn small" id="postBtn" onclick="submitPost()">بڵاوکردنەوە</button></div>`}
  </div>` : ''}

  ${posts.length === 0 ? `<div class="empty" style="padding:26px 20px;">${state.feedTab === 'saved' ? 'هێشتا هیچ پۆستێکت هەڵنەگرتووە.' : 'هێشتا هیچ پۆستێک نییە. یەکەم کەس بە کە پۆست دەکات!'}</div>` : `
  <div class="feed-list" style="display:flex; flex-direction:column; gap:16px;">
    ${posts.map(p => renderPostCard(p)).join('')}
  </div>
  ${state.feedTab === 'all' && state.feedHasMore ? `<div style="text-align:center; margin-top:18px;"><button class="btn ghost" onclick="loadMorePosts()">پۆستی زیاتر</button></div>` : ''}`}`;
}

function renderPostCard(p) {
  const canDelete = state.user && (state.user.role === 'admin' || state.user.id === p.user_id);
  const comments = state.feedOpenComments[p.id];
  return `
  <div class="card post-card">
    <div class="row-between" style="align-items:center;">
      <div style="display:flex; align-items:center; gap:8px; font-weight:800;">
        ${avatarHtml(p.author_avatar, 30)}
        ${escapeHtml(p.author_name)}
      </div>
      <div style="display:flex; align-items:center; gap:8px;">
        <span class="meta" title="${escapeHtml(fmtDateTime(p.created_at))}">${timeAgo(p.created_at)}</span>
        ${canDelete ? `<button class="btn ghost small" onclick="deletePost('${escapeHtml(p.id)}')">سڕینەوە</button>` : ''}
      </div>
    </div>
    ${p.text ? `<p class="post-text">${escapeHtml(p.text)}</p>` : ''}
    ${p.image_path ? `<img src="${fileUrl(p.image_path)}" alt="" loading="lazy" class="post-img" onclick="openImage(this.src)">` : ''}
    <div class="row-between" style="margin-top:10px;">
      <div style="display:flex; gap:10px;">
        <button class="btn ${p.reacted_by_me ? '' : 'ghost'} small" aria-pressed="${!!p.reacted_by_me}" onclick="reactToPost('${escapeHtml(p.id)}')">${p.reacted_by_me ? '❤️' : '🤍'} ${p.reaction_count || 0}</button>
        <button class="btn ghost small" onclick="toggleComments('${escapeHtml(p.id)}')">💬 ${p.comment_count || 0}</button>
      </div>
      <button class="btn ghost small" aria-pressed="${!!p.saved_by_me}" onclick="toggleSavePost('${escapeHtml(p.id)}')">${p.saved_by_me ? '🔖 هەڵگیراوە' : '🔖 هەڵگرتن'}</button>
    </div>
    ${comments ? `
      <div style="margin-top:14px; padding-top:14px; border-top:1px solid var(--border);">
        ${comments.length === 0 ? `<div class="meta">هێشتا کۆمێنتێک نییە.</div>` : comments.map(c => `
          <div class="comment">
            ${avatarHtml(c.author_avatar, 24)}
            <div style="flex:1;"><b>${escapeHtml(c.author_name)}</b> <span class="meta">${timeAgo(c.created_at)}</span><div>${escapeHtml(c.text)}</div></div>
            ${(state.user && (state.user.role === 'admin' || state.user.id === c.user_id)) ? `<button class="btn ghost small" style="padding:2px 8px; font-size:10px;" onclick="deleteComment('${escapeHtml(c.id)}','${escapeHtml(p.id)}')">سڕینەوە</button>` : ''}
          </div>`).join('')}
        <div style="display:flex; gap:8px; margin-top:8px;">
          <input type="text" maxlength="500" placeholder="کۆمێنتێک بنووسە..." style="flex:1;" id="comment-input-${escapeHtml(p.id)}" onkeydown="if(event.key==='Enter'){addComment('${escapeHtml(p.id)}')}">
          <button class="btn small" onclick="addComment('${escapeHtml(p.id)}')">ناردن</button>
        </div>
      </div>` : ''}
  </div>`;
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
  try {
    const data = await api(`/posts/${id}/react`, { method: 'POST' });
    const list = state.feedTab === 'saved' ? state.feedSavedPosts : state.feedPosts;
    const p = list.find(x => x.id === id);
    if (p) { p.reaction_count = data.reaction_count; p.reacted_by_me = data.reacted_by_me; render(); }
  } catch (e) { toast(e.message, 'error'); }
}

async function toggleSavePost(id) {
  try {
    const data = await api(`/posts/${id}/save`, { method: 'POST' });
    const list = state.feedTab === 'saved' ? state.feedSavedPosts : state.feedPosts;
    const p = list.find(x => x.id === id);
    if (p) p.saved_by_me = data.saved_by_me;
    if (state.feedTab === 'saved') await loadFeed(); else render();
    toast(data.saved_by_me ? 'زیادکرا بۆ هەڵگیراوەکان' : 'لابرا لە هەڵگیراوەکان');
  } catch (e) { toast(e.message, 'error'); }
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
async function joinGame() {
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
  if (!el) return;
  const g = state.gameSession;
  if (!g || g.status === 'canceled' || g.status === 'finished') { el.innerHTML = ''; return; }
  if (g.status === 'scheduled') {
    el.innerHTML = `
    <div class="card game-banner" onclick="setView('game')">
      <div class="row-between" style="align-items:center; margin-top:0;">
        <div><div style="font-weight:800;">🎮 یاریی ڕۆژانەی داشکاندن — ${Number(g.discount_percent)}٪</div><div class="meta">دەستپێدەکات لە <span class="num" data-countdown="${escapeHtml(g.scheduled_at)}">${gameCountdownText(g.scheduled_at)}</span></div></div>
        <button class="btn small">${g.joined ? 'بەشدارت کردووە ✓' : 'بەشداریکردن'}</button>
      </div>
    </div>`;
  } else if (g.status === 'live') {
    el.innerHTML = `
    <div class="card game-banner live" onclick="setView('game')">
      <div class="row-between" style="align-items:center; margin-top:0;">
        <div><div style="font-weight:800;">🔴 یاری ئێستا چالاکە!</div><div class="meta">${Number(g.alive_count)} کەس ماوە لە یاریەکە</div></div>
        <button class="btn small gold">بینین</button>
      </div>
    </div>`;
  }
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
      ${g.joined ? `<div class="empty" style="padding:14px;">✅ بەشداریت کردووە، چاوەڕێبە...</div>` : `<button class="btn" onclick="joinGame()">بەشداریکردن لە یاریەکە</button>`}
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
          ? `<p>یاریەکە دەستیپێکردووە، بەڵام هێشتا لە پرسیاری یەکەمدایە — خێرا بەشداری بکە!</p><button class="btn" onclick="joinGame()">بەشداریکردن</button>`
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
          <div class="meta">${g.my_discount_code.used ? '✅ بەکارهێنراوە' : 'کاتێک داواکاریەک دەنێریت، خۆکار پێشنیارت دەکرێت'}</div>
        </div>` : ''}
    </div>` : `<div class="empty" style="max-width:420px; margin:0 auto;">هیچ کەسێک نەیتوانی هەموو پرسیارەکان ڕاست وەڵام بداتەوە. یاریی داهاتوو بەخت هەڵبژێرە!</div>`}
    ${g.next_scheduled_at ? `<div class="card" style="max-width:420px; margin:18px auto 0; text-align:center;"><div class="meta">یاریی داهاتوو دەستپێدەکات لە</div><div class="stat-num num" data-countdown="${escapeHtml(g.next_scheduled_at)}">${gameCountdownText(g.next_scheduled_at)}</div></div>` : ''}
    ${renderWinnersWall()}`;
  }

  return `<div class="empty">یاریەک نییە ئێستا.</div>`;
}

/* ============ ADMIN ============ */
async function loadAdminData() {
  try {
    const [ordersData, usersData, statsData, questionsData, itemsData, templatesData, gameSettingsData, gameQuestionsData, gameSessionsData] = await Promise.all([
      api('/orders'), api('/users'), api('/admin/stats'),
      api('/admin/questions'), api('/admin/items'), api('/admin/templates'),
      api('/admin/game/settings'), api('/admin/game/questions'), api('/admin/game/sessions'),
    ]);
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
    case 'pending': return renderAdminRequests(orders.filter(o => o.status === 'pending'));
    case 'approved': return renderAdminRequests(orders.filter(o => o.status === 'approved'));
    case 'rejected': return renderAdminRequests(orders.filter(o => o.status === 'rejected' || o.status === 'canceled'));
    case 'users': return renderAdminUsers();
    case 'questions': return renderAdminQuestions();
    case 'items': return renderAdminItems();
    case 'boxes': return renderAdminBoxes();
    case 'game': return renderAdminGame();
    case 'stats': return renderAdminStats();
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
    { k: 'questions', label: 'پرسیارەکان' },
    { k: 'items', label: 'ئایتمەکان' },
    { k: 'boxes', label: 'بۆکسی بۆنە' },
    { k: 'game', label: '🎮 یاریی ڕۆژانە' },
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
            <div class="meta">👤 ${escapeHtml(o.owner_name)} · ${escapeHtml(o.owner_phone || 'بێ ژمارە')} · ${escapeHtml(o.owner_email || '')}</div>
            ${!o.for_other && o.owner_address ? `<div class="meta">📍 ${escapeHtml(o.owner_address)}</div>` : ''}
            ${o.for_other ? `<div class="meta">🎁 بۆ: ${escapeHtml(o.recipient_name || '')} · ${escapeHtml(o.recipient_phone || '')} · ${escapeHtml(o.recipient_address || '')}</div>` : ''}
            <div class="meta">${o.original_price ? `<s class="num">${money(o.original_price)}</s> ` : ''}<span class="num" style="font-weight:700; color:var(--green);">${money(o.price)}</span>${o.discount_code ? ` · 🎟️ ${escapeHtml(o.discount_code)}` : ''} · ${fmtDateTime(o.created_at)} · ${o.type === 'quiz' ? 'پرسیار' : 'بۆکسی تایبەت'}</div>
            ${(o.items || []).length ? `<div class="meta">📦 ${o.items.map(i => `${escapeHtml(i.label)} (${money(i.price)})`).join('، ')}</div>` : ''}
            ${details ? `<div class="meta" style="white-space:pre-line;">📝 ${escapeHtml(details)}</div>` : ''}
          </div>
        </div>
        <div class="order-actions">
          ${statusBadge(o.status)}
          ${paymentBadge(o)}
          ${o.status === 'approved' && o.payment_status !== 'paid' ? `<button class="btn ghost small" onclick="adminMarkPaid('${id}')">💵 پارە وەرگیرا</button>` : ''}
          ${o.status === 'pending' ? `
            <button class="btn small" onclick="setOrderStatus('${id}','approved')">پەسەندکردن</button>
            <button class="btn seal small" onclick="setOrderStatus('${id}','rejected')">ڕەتکردنەوە</button>` : ''}
          ${o.status === 'approved' ? `
            <button class="btn ${o.delivered ? 'ghost' : 'gold'} small" onclick="toggleDelivered('${id}', ${o.delivered ? 'false' : 'true'})">
              ${o.delivered ? '✓ گەیشتووە' : '📦 نیشانکردن وەک گەیشتوو'}
            </button>` : ''}
          ${o.status === 'approved' || o.status === 'rejected' ? `<button class="btn ghost small" title="گەڕاندنەوە بۆ چاوەڕوان" onclick="setOrderStatus('${id}','pending')">↩︎</button>` : ''}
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
  if (status === 'rejected' && !confirm('دڵنیایت لە ڕەتکردنەوەی ئەم داواکاریە؟ کڕیار ئاگەدار دەکرێتەوە.')) return;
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
      <td><span style="display:inline-flex; align-items:center; gap:8px;">${avatarHtml(u.avatar_path, 26)} ${escapeHtml(u.name)}</span></td>
      <td>${escapeHtml(u.email)}</td>
      <td class="num">${escapeHtml(u.phone || '-')}</td>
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
  const spent = d.orders.filter(o => o.status === 'approved').reduce((s, o) => s + o.price, 0);
  return `
  <div class="modal-bg" onclick="if(event.target===this) closeUserDetail()">
    <div class="modal" role="dialog" aria-modal="true" style="max-width:560px;">
      <div style="display:flex; align-items:center; gap:12px;">
        ${avatarHtml(d.user.avatar_path, 48)}
        <div><div class="section-title" style="font-size:18px; margin:0;">${escapeHtml(d.user.name)}</div>
        <div class="meta">ئەندام لە ${fmtDate(d.user.created_at)} · کۆی کڕین: <span class="num">${money(spent)}</span></div></div>
      </div>
      <div class="section-sub" style="margin-top:10px;">${escapeHtml(d.user.email)} · ${escapeHtml(d.user.phone || 'بێ ژمارە')} · ${escapeHtml(d.user.address || 'بێ ناونیشان')}</div>
      <div class="section-title" style="font-size:14px; margin-top:14px;">داواکاریەکان (${d.orders.length})</div>
      ${d.orders.length === 0 ? `<div class="meta">هیچ داواکاریەک نییە.</div>` : d.orders.map(o => `
        <div class="meta" style="margin-bottom:6px;">• ${escapeHtml(o.title)} — <span class="num">${money(o.price)}</span> — ${fmtDate(o.created_at)} ${statusBadge(o.status)}</div>
      `).join('')}
      <div class="section-title" style="font-size:14px; margin-top:14px;">دڵخوازەکان (${d.wishlist.length})</div>
      ${d.wishlist.length === 0 ? `<div class="meta">هیچ شتێکی دڵخواز نییە.</div>` : d.wishlist.map(w => `
        <div class="meta" style="margin-bottom:6px;">🎁 ${escapeHtml(w.name)} — ${escapeHtml(w.price_label)} د.ع</div>
      `).join('')}
      <div style="text-align:left; margin-top:16px;"><button class="btn ghost small" onclick="closeUserDetail()">داخستن</button></div>
    </div>
  </div>`;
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
const PAY_TEXT = { unpaid: 'پارە نەدراوە', pending: 'چاوەڕوانی پارەدان', cod: 'پارەدان لە کاتی گەیاندن', paid: 'پارە دراوە' };
const PAY_ICON = { cod: '💵', fib: '🏦', stripe: '💳', test: '🧪' };
let payMethodsCache = null;
let payPollTimer = null;
let payOrderId = null;

function paymentBadge(o) {
  if (o.status !== 'approved' && o.payment_status !== 'paid') return '';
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
(async function init() {
  document.documentElement.setAttribute('data-theme', state.theme);
  render(); // boot spinner
  await Promise.all([tryRestoreSession(), loadCatalog()]);
  state.booting = false;
  render();
  if (state.user) { refreshUnreadCount(); startNotifPolling(); loadWishlist(); }
  handlePaymentReturn();
  setupPwa();
  loadGameState();
  // Keep the home banner fresh, and tick any visible countdowns every second.
  setInterval(() => { if (state.view === 'home' && !document.hidden) loadGameState(); }, 15000);
  setInterval(updateGameCountdowns, 1000);
  // Catch up immediately when the tab becomes visible again.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.user) { refreshUnreadCount(); loadGameState(); }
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
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(err => console.warn('SW registration failed', err));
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
