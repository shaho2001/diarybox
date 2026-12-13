/* =====================================================================
   Diari Box — sign in with Google / Facebook + one-time WhatsApp phone check
   (loaded after app.js; uses its globals: state, api, render, toast, …)
   ===================================================================== */

Object.assign(state, {
  providers: { google: null, facebook: null, phoneVerification: 'off' },
  showEmailAuth: false,
  socialLoading: null,          // 'google' | 'facebook' while signing in
  phoneChange: false,           // changing an already verified number from the profile
  phoneStep: { stage: 'enter', phone: '', sentTo: '', devCode: null, resendAt: 0, error: '', loading: false },
});

async function loadProviders() {
  try { state.providers = await api('/auth/providers'); } catch (e) { /* email sign-in still works */ }
}
function hasSocial() { return !!(state.providers.google || state.providers.facebook); }
function telegramMode() { return state.providers.phoneVerification === 'telegram'; }
function phoneVerificationOn() { return state.providers.phoneVerification && state.providers.phoneVerification !== 'off'; }

/* ---------- third-party SDKs (loaded only when switched on) ---------- */
const sdkPromises = {};
function loadScript(key, src) {
  if (!sdkPromises[key]) {
    sdkPromises[key] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true; s.defer = true;
      s.onload = resolve;
      s.onerror = () => { delete sdkPromises[key]; reject(new Error('sdk')); };
      document.head.appendChild(s);
    });
  }
  return sdkPromises[key];
}

let googleReady = false;
async function setupGoogle() {
  if (!state.providers.google) return;
  try { await loadScript('google', 'https://accounts.google.com/gsi/client'); } catch (e) { return; }
  if (!googleReady && window.google && google.accounts && google.accounts.id) {
    google.accounts.id.initialize({ client_id: state.providers.google, callback: onGoogleCredential, ux_mode: 'popup', auto_select: false });
    googleReady = true;
  }
  renderGoogleButton();
}
function renderGoogleButton() {
  const slot = document.getElementById('googleBtn');
  if (!slot || !googleReady || slot.dataset.ready) return;
  slot.dataset.ready = '1';
  const width = Math.max(220, Math.min(400, Math.round(slot.getBoundingClientRect().width) || 320));
  google.accounts.id.renderButton(slot, { type: 'standard', theme: state.theme === 'dark' ? 'filled_black' : 'outline', size: 'large', text: 'continue_with', shape: 'pill', logo_alignment: 'center', width });
}
async function onGoogleCredential(resp) {
  if (!resp || !resp.credential) return;
  await socialSignIn('google', '/auth/google', { credential: resp.credential });
}

let facebookReady = false;
async function setupFacebook() {
  if (!state.providers.facebook || facebookReady) return;
  try { await loadScript('facebook', 'https://connect.facebook.net/en_US/sdk.js'); } catch (e) { return; }
  if (window.FB) {
    FB.init({ appId: state.providers.facebook, cookie: false, xfbml: false, version: 'v21.0' });
    facebookReady = true;
  }
}
function facebookLogin() {
  // FB.login must run straight from the click, or the browser blocks its popup.
  if (!facebookReady || !window.FB) { toast('تکایە چرکەیەک چاوەڕێبە و دووبارە هەوڵبدەرەوە'); setupFacebook(); return; }
  FB.login(resp => {
    if (resp && resp.authResponse && resp.authResponse.accessToken) {
      socialSignIn('facebook', '/auth/facebook', { accessToken: resp.authResponse.accessToken });
    } else {
      toast('چوونەژوورەوە بە Facebook هەڵوەشێنرایەوە');
    }
  }, { scope: 'public_profile,email' });
}

async function socialSignIn(kind, path, body) {
  state.socialLoading = kind; state.authError = ''; render();
  try {
    const data = await api(path, { method: 'POST', body });
    state.socialLoading = null;
    finishLogin(data);
  } catch (e) {
    state.socialLoading = null;
    state.authError = e.message;
    render();
  }
}

/** Called after every render of the sign-in screen. */
function mountSocialButtons() {
  if (state.providers.google) { if (googleReady) renderGoogleButton(); else setupGoogle(); }
  if (state.providers.facebook) setupFacebook();
}

const FB_LOGO = `<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M13.5 22v-8h2.7l.4-3.2h-3.1V8.8c0-.9.3-1.5 1.6-1.5h1.7V4.4c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.4-4 4.1v2.4H7.7V14h2.7v8h3.1Z"/></svg>`;

function renderSocialAuth() {
  return `
  <div class="social-auth">
    <div class="social-head">
      <h3>بەخێربێیت 👋</h3>
      <p>بە یەک کرتە هەژمار دروست بکە یان بچۆرەژوورەوە</p>
    </div>
    ${state.providers.google ? `<div class="google-slot"><div id="googleBtn"></div>${state.socialLoading === 'google' ? '<div class="social-busy"><span class="spinner dark"></span></div>' : ''}</div>` : ''}
    ${state.providers.facebook ? `
      <button type="button" class="social-btn fb" onclick="facebookLogin()" ${state.socialLoading ? 'disabled' : ''}>
        ${state.socialLoading === 'facebook' ? '<span class="spinner"></span>' : FB_LOGO}<span>بەردەوامبوون بە Facebook</span>
      </button>` : ''}
    ${state.authError && !state.showEmailAuth ? `<div class="auth-error-banner">⚠️ ${escapeHtml(state.authError)}</div>` : ''}
    <div class="social-note">🔒 Google ئیمەیلەکەت پشتڕاست دەکاتەوە، بۆیە کەس ناتوانێت بە ناوی تۆوە هەژمار دروست بکات. دوای یەکەم چوونەژوورەوە، تەنها یەکجار ژمارەی مۆبایلەکەت پشتڕاست دەکەینەوە.</div>
    ${state.providers.emailSignup === false ? `
    <div class="legacy-login">
      <button type="button" class="link-btn" onclick="state.showEmailAuth=!state.showEmailAuth; state.authMode='login'; state.authError=''; render()">
        ${state.showEmailAuth ? '▲ شاردنەوە' : 'هەژمارێکی کۆنت بە ئیمەیل و وشەی نهێنی هەیە؟ لێرەوە بچۆ ژوورەوە'}
      </button>
    </div>` : `
    <div class="or-line"><span>یان</span></div>
    <button type="button" class="link-btn email-toggle" onclick="state.showEmailAuth=!state.showEmailAuth; state.authError=''; render()">
      ${state.showEmailAuth ? '▲ شاردنەوەی ئیمەیل' : '✉️ بە ئیمەیل و وشەی نهێنی'}
    </button>`}
  </div>`;
}

/* ---------- email step: the code mailed to the address proves it belongs to this person ---------- */
state.emailStep = { requested: false, sentTo: '', devCode: null, resendAt: 0, error: '', loading: false, info: '' };
/** The code was mailed at sign-up (register's response). */
function noteEmailCodeSent(r) {
  const st = state.emailStep;
  st.requested = true;
  if (r && r.error) { st.error = r.error; return; }
  Object.assign(st, { sentTo: r.sentTo || '', devCode: r.devCode || null, resendAt: Date.now() + (r.resendAfter || 60) * 1000, error: '' });
}
function renderEmailStep() {
  const st = state.emailStep;
  const u = state.user || {};
  const first = escapeHtml((u.name || '').split(' ')[0]);
  return `
  <div class="phone-gate">
    <div class="phone-card">
      <div class="phone-icon plain">✉️</div>
      <h2>${first ? `${first}، ` : ''}ئیمەیلەکەت پشتڕاست بکەرەوە</h2>
      <div class="sent-to">کۆدێکی ٦ ژمارەییمان نارد بۆ<br><b dir="ltr" class="num">${escapeHtml(st.sentTo || u.email || '')}</b></div>
      ${st.devCode ? `<div class="dev-code">🧪 دۆخی تاقیکاری — کۆدەکە: <b class="num">${escapeHtml(st.devCode)}</b></div>` : ''}
      <input type="text" id="em-code" class="otp-input num" dir="ltr" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••"
        oninput="this.value=this.value.replace(/[^0-9٠-٩۰-۹]/g,''); if(this.value.length===6) verifyEmailCode()">
      ${st.error ? `<div class="auth-error-banner" style="margin-top:12px;">⚠️ ${escapeHtml(st.error)}</div>` : ''}
      ${st.info ? `<div class="meta" style="margin-top:10px;">${escapeHtml(st.info)}</div>` : ''}
      <button class="btn block" style="margin-top:14px;" ${st.loading ? 'disabled' : ''} onclick="verifyEmailCode()">
        ${st.loading === 'verify' ? '<span class="spinner"></span> پشکنین...' : 'پشتڕاستکردنەوە'}
      </button>
      <div class="tg-note">ئیمەیلەکەت نەبینی؟ سەیری بەشی <b>Spam</b> یان <b>Promotions</b>یش بکە.</div>
      <div class="otp-links">
        <button type="button" class="link-btn" id="emailResendBtn" onclick="requestEmailCode(true)"></button>
        <button type="button" class="link-btn muted" onclick="logout()">ئیمەیلی هەڵەم نووسیوە</button>
      </div>
    </div>
  </div>`;
}
let emailResendTimer = null;
function tickEmailResend() {
  const btn = document.getElementById('emailResendBtn');
  if (!btn) { clearInterval(emailResendTimer); emailResendTimer = null; return; }
  const left = Math.ceil((state.emailStep.resendAt - Date.now()) / 1000);
  btn.disabled = left > 0 || state.emailStep.loading === 'send';
  btn.textContent = state.emailStep.loading === 'send' ? 'ناردن...' : left > 0 ? `ناردنەوەی کۆد (${left})` : 'ناردنەوەی کۆد';
}
function mountEmailStep() {
  const st = state.emailStep;
  // signed in on another visit: ask for a code once (a recent one is still valid if it is too soon)
  if (!st.requested) { st.requested = true; requestEmailCode(false); }
  tickEmailResend();
  if (!emailResendTimer) emailResendTimer = setInterval(tickEmailResend, 1000);
  const c = document.getElementById('em-code'); if (c && !st.loading && document.activeElement !== c) c.focus();
}
async function requestEmailCode(byUser) {
  const st = state.emailStep;
  if (st.loading) return;
  st.loading = 'send'; st.error = ''; st.info = ''; render();
  try {
    const r = await api('/auth/email/send', { method: 'POST' });
    Object.assign(st, { sentTo: r.sentTo, devCode: r.devCode || null, resendAt: Date.now() + (r.resendAfter || 60) * 1000 });
    if (byUser) toast('کۆدێکی نوێ نێردرا ✉️');
  } catch (e) {
    if (e.data && e.data.retryAfter) { st.resendAt = Date.now() + e.data.retryAfter * 1000; if (!byUser) st.info = 'کۆدێک پێشتر نێردراوە — سەیری ئیمەیلەکەت بکە.'; else st.error = e.message; }
    else if (e.data && e.data.error === 'already_verified') { await refreshMe(); }
    else st.error = e.message;
  }
  st.loading = false;
  render();
}
async function refreshMe() {
  try { state.user = (await api('/auth/me')).user; } catch (e) { /* ignore */ }
}
async function verifyEmailCode() {
  const st = state.emailStep;
  const el = document.getElementById('em-code');
  const code = el ? el.value.trim() : '';
  if (code.length !== 6) { st.error = 'کۆدەکە ٦ ژمارەیە.'; render(); return; }
  if (st.loading) return;
  st.loading = 'verify'; st.error = ''; render();
  try {
    const r = await api('/auth/email/verify', { method: 'POST', body: { code } });
    state.user = r.user;
    state.emailStep = { requested: false, sentTo: '', devCode: null, resendAt: 0, error: '', loading: false, info: '' };
    toast('✅ ئیمەیلەکەت پشتڕاستکرایەوە', 'success');
    state.view = 'home';
    render();
    if (typeof loadFeed === 'function') loadFeed();
  } catch (e) {
    st.loading = false; st.error = e.message;
    const i = document.getElementById('em-code'); if (i) i.value = '';
    render();
  }
}

/* ---------- phone step (shown once, right after the first sign-in) ---------- */
function startPhoneChange() {
  state.phoneChange = true;
  state.phoneStep = { stage: 'enter', phone: '', sentTo: '', devCode: null, resendAt: 0, error: '', loading: false };
  render();
}
function cancelPhoneChange() { state.phoneChange = false; render(); }

function prettyPhone(p) {
  const m = /^\+964(\d{3})(\d{3})(\d{4})$/.exec(p || '');
  return m ? `0${m[1]} ${m[2]} ${m[3]}` : (p || '');
}

function renderPhoneStep() {
  const st = state.phoneStep;
  if (telegramMode()) return renderTelegramStep();
  const on = phoneVerificationOn() && !telegramMode();
  const first = escapeHtml(((state.user && state.user.name) || '').split(' ')[0]);
  const prefill = st.phone || (state.phoneChange ? '' : ((state.user && state.user.phone) || ''));
  const enter = `
    <label class="field" for="ph-input">ژمارەی مۆبایل</label>
    <input type="tel" id="ph-input" dir="ltr" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="0750 123 4567" value="${escapeHtml(prefill)}"
      onkeydown="if(event.key==='Enter') sendPhoneCode()">
    ${st.error ? `<div class="auth-error-banner" style="margin-top:12px;">⚠️ ${escapeHtml(st.error)}</div>` : ''}
    <button class="btn block ${on ? 'wa' : ''}" style="margin-top:14px;" ${st.loading ? 'disabled' : ''} onclick="sendPhoneCode()">
      ${st.loading ? '<span class="spinner"></span> ناردن...' : on ? `${WA_ICON} ناردنی کۆد بە WhatsApp` : 'پاشەکەوتکردن'}
    </button>`;
  const code = `
    <div class="sent-to">کۆدێکی ٦ ژمارەیی نێردرا بۆ WhatsAppـی <b dir="ltr" class="num">${escapeHtml(prettyPhone(st.sentTo))}</b></div>
    ${st.devCode ? `<div class="dev-code">🧪 دۆخی تاقیکاری — کۆدەکە: <b class="num">${escapeHtml(st.devCode)}</b></div>` : ''}
    <input type="text" id="ph-code" class="otp-input num" dir="ltr" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="••••••"
      oninput="this.value=this.value.replace(/[^0-9٠-٩]/g,''); if(this.value.length===6) verifyPhoneCode()">
    ${st.error ? `<div class="auth-error-banner" style="margin-top:12px;">⚠️ ${escapeHtml(st.error)}</div>` : ''}
    <button class="btn block" style="margin-top:14px;" ${st.loading ? 'disabled' : ''} onclick="verifyPhoneCode()">
      ${st.loading ? '<span class="spinner"></span> پشکنین...' : 'پشتڕاستکردنەوە'}
    </button>
    <div class="otp-links">
      <button type="button" class="link-btn" id="resendBtn" onclick="sendPhoneCode(true)"></button>
      <button type="button" class="link-btn" onclick="state.phoneStep.stage='enter'; state.phoneStep.error=''; render()">گۆڕینی ژمارە</button>
    </div>`;
  return `
  <div class="phone-gate">
    <div class="phone-card">
      <div class="phone-icon ${on ? '' : 'plain'}">${on ? WA_ICON_BIG : '📱'}</div>
      <h2>${state.phoneChange ? 'گۆڕینی ژمارەی مۆبایل' : `${first ? `${first}، ` : ''}تەنها یەک هەنگاوی تر ماوە`}</h2>
      <p class="lead-sm">${on
        ? 'ژمارەی مۆبایلەکەت بنووسە، کۆدێکی پشتڕاستکردنەوەت بە WhatsApp بۆ دەنێرین. ئەمە تەنها یەکجارە — جاری داهاتوو ڕاستەوخۆ دەچیتە ژوورەوە.'
        : 'ژمارەی مۆبایلەکەت بنووسە بۆ ئەوەی تیمەکەمان بتوانێت پەیوەندیت پێوە بکات لە کاتی گەیاندندا.'}</p>
      ${st.stage === 'code' ? code : enter}
      <div class="phone-foot">
        ${state.phoneChange
          ? '<button type="button" class="link-btn" onclick="cancelPhoneChange()">پاشگەزبوونەوە</button>'
          : '<button type="button" class="link-btn muted" onclick="logout()">چوونەدەرەوە</button>'}
      </div>
    </div>
  </div>`;
}

/* ---------- Telegram: the user types a number, the bot checks it is their Telegram account's number ---------- */
function renderTelegramStep() {
  const st = state.phoneStep;
  const tg = st.tg;
  const first = escapeHtml(((state.user && state.user.name) || '').split(' ')[0]);
  const title = state.phoneChange ? 'پشتڕاستکردنەوەی ژمارەی مۆبایل' : `${first ? `${first}، ` : ''}تەنها یەک هەنگاوی تر ماوە`;
  const prefill = st.phone || (state.phoneChange ? ((state.user && !state.user.phone_verified && prettyPhone(state.user.phone)) || '') : ((state.user && prettyPhone(state.user.phone)) || ''));
  const foot = `<div class="phone-foot">${state.phoneChange
    ? '<button type="button" class="link-btn" onclick="cancelPhoneChange()">پاشگەزبوونەوە</button>'
    : '<button type="button" class="link-btn muted" onclick="logout()">چوونەدەرەوە</button>'}</div>`;

  // 1) type the number, then pick how to verify it
  if (st.stage !== 'tg' || !tg) {
    return `
  <div class="phone-gate">
    <div class="phone-card">
      <div class="phone-icon plain">📱</div>
      <h2>${title}</h2>
      <p class="lead-sm">ژمارەی مۆبایلەکەت بنووسە، دواتر بە Telegram پشتڕاستی بکەرەوە — خۆڕاییە و تەنها چەند کرتەیەکە.</p>
      <label class="field" for="ph-input">ژمارەی مۆبایل</label>
      <input type="tel" id="ph-input" dir="ltr" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="0750 123 4567" value="${escapeHtml(prefill)}"
        onkeydown="if(event.key==='Enter') startTelegramVerify()">
      ${st.error ? `<div class="auth-error-banner" style="margin-top:12px;">⚠️ ${escapeHtml(st.error)}</div>` : ''}
      <button class="btn block tg" style="margin-top:14px;" ${st.loading ? 'disabled' : ''} onclick="startTelegramVerify()">
        ${st.loading === 'tg' ? '<span class="spinner"></span> ئامادەکردن...' : `${TG_ICON} پشتڕاستکردنەوە بە Telegram`}
      </button>
      <div class="tg-note">ژمارەکە دەبێت هەمان ژمارەی ئەکاونتی Telegramـەکەت بێت.</div>
      <div class="tg-alt">
        <button type="button" class="link-btn" ${st.loading ? 'disabled' : ''} onclick="requestPhoneReview()">
          ${st.loading === 'review' ? '<span class="spinner"></span> ناردن...' : 'Telegram م نییە — بینێرە بۆ ئەدمین بۆ پەسەندکردن'}
        </button>
      </div>
      ${foot}
    </div>
  </div>`;
  }

  // 2) open the bot and share the contact
  const mismatch = tg.mismatch ? `
      <div class="auth-error-banner" style="margin-top:12px; text-align:start;">
        ❌ ژمارەکان وەک یەک نین.<br>
        ژمارەی Telegramـەکەت: <b class="num" dir="ltr">${escapeHtml(prettyPhone(tg.mismatch))}</b><br>
        ئەو ژمارەیەی نووسیوتە: <b class="num" dir="ltr">${escapeHtml(prettyPhone(tg.phone))}</b>
      </div>
      <button class="btn block" style="margin-top:12px;" onclick="backToPhoneEntry()">گۆڕینی ژمارە</button>
      <div class="tg-alt"><button type="button" class="link-btn" onclick="backToPhoneEntry(); requestPhoneReview()">ئەم ژمارەیە بنێرە بۆ ئەدمین بۆ پەسەندکردن</button></div>` : '';
  return `
  <div class="phone-gate">
    <div class="phone-card">
      <div class="phone-icon tg">${TG_ICON_BIG}</div>
      <h2>${title}</h2>
      <p class="lead-sm">پشتڕاستکردنەوەی <b class="num" dir="ltr">${escapeHtml(prettyPhone(tg.phone))}</b> بە Telegram</p>
      ${tg.mismatch ? mismatch : `
      <ol class="tg-steps">
        <li>دوگمەی خوارەوە دابگرە، Telegram دەکرێتەوە.</li>
        <li><b>Start</b> دابگرە.</li>
        <li>دوگمەی <b>📱 ناردنی ژمارەکەم</b> دابگرە و بگەڕێوە ئێرە.</li>
      </ol>
      <a class="btn block tg" href="${escapeHtml(tg.url)}" target="_blank" rel="noopener" onclick="telegramOpened()">${TG_ICON} کردنەوەی Telegram</a>
      ${tg.waiting ? `<div class="tg-wait"><span class="spinner"></span> چاوەڕێی Telegram... دوای ناردنی ژمارەکە خۆکار بەردەوام دەبیت.</div>` : ''}
      <div class="tg-alt"><button type="button" class="link-btn" onclick="backToPhoneEntry()">گۆڕینی ژمارە</button></div>`}
      ${foot}
    </div>
  </div>`;
}

let tgPollTimer = null;
function backToPhoneEntry() {
  stopTelegramWatch();
  const st = state.phoneStep;
  if (st.tg && st.tg.phone) st.phone = prettyPhone(st.tg.phone);
  st.stage = 'enter'; st.tg = null; st.error = ''; st.loading = false;
  render();
}
function typedPhone() {
  const input = document.getElementById('ph-input');
  const phone = input ? input.value.trim() : state.phoneStep.phone;
  state.phoneStep.phone = phone;
  return phone;
}
async function startTelegramVerify() {
  const st = state.phoneStep;
  if (st.loading) return;
  const phone = typedPhone();
  if (!phone) { st.error = 'تکایە ژمارەی مۆبایلەکەت بنووسە.'; render(); return; }
  st.loading = 'tg'; st.error = ''; render();
  try {
    const r = await api('/auth/phone/telegram', { method: 'POST', body: { phone } });
    Object.assign(st, { loading: false, stage: 'tg', tg: { url: r.url, token: r.token, phone: r.phone } });
  } catch (e) {
    st.loading = false; st.error = e.message;
  }
  render();
}
/** No Telegram: the typed number waits for an admin to approve it; the user can go on meanwhile. */
async function requestPhoneReview() {
  const st = state.phoneStep;
  if (st.loading) return;
  const phone = typedPhone();
  if (!phone) { st.error = 'تکایە ژمارەی مۆبایلەکەت بنووسە.'; render(); return; }
  st.loading = 'review'; st.error = ''; render();
  try {
    const r = await api('/auth/phone/start', { method: 'POST', body: { phone } });
    state.user = r.user;
    state.phoneChange = false;
    state.phoneStep = { stage: 'enter', phone: '', sentTo: '', devCode: null, resendAt: 0, error: '', loading: false };
    toast(r.user.phone_verified ? 'ژمارەکەت پشتڕاستکراوەیە ✅' : '📨 ژمارەکەت نێردرا بۆ ئەدمین. دوای پەسەندکردن ئاگادارت دەکەینەوە.', 'success');
    render();
  } catch (e) {
    st.loading = false; st.error = e.message;
    render();
  }
}
function telegramOpened() {
  const tg = state.phoneStep.tg;
  if (!tg) return;
  tg.waiting = true;
  render();
  watchTelegram();
}
function watchTelegram() {
  if (tgPollTimer) return;
  tgPollTimer = setInterval(checkTelegram, 2500);
}
function stopTelegramWatch() { clearInterval(tgPollTimer); tgPollTimer = null; }
async function checkTelegram() {
  const st = state.phoneStep;
  const tg = st && st.tg;
  const onStep = state.user && (state.user.needs_phone || state.phoneChange) && telegramMode() && st.stage === 'tg';
  if (!onStep || !tg || !tg.token || tg.mismatch) { stopTelegramWatch(); return; }
  let r;
  try { r = await api(`/auth/phone/telegram/${encodeURIComponent(tg.token)}`); } catch (e) { return; }
  if (state.phoneStep.tg !== tg) return;       // the user went back meanwhile
  if (r.state === 'done') {
    stopTelegramWatch();
    state.user = r.user;
    state.phoneChange = false;
    state.phoneStep = { stage: 'enter', phone: '', sentTo: '', devCode: null, resendAt: 0, error: '', loading: false };
    toast('✅ ژمارەکەت پشتڕاستکرایەوە. بەخێربێیت!', 'success');
    state.view = 'home';
    render();
    if (typeof loadFeed === 'function') loadFeed();
  } else if (r.state === 'mismatch') {
    stopTelegramWatch();
    tg.mismatch = r.telegramPhone;
    render();
  } else if (r.state === 'expired') {
    stopTelegramWatch();
    st.error = 'بەستەرەکە بەسەرچوو. تکایە دووبارە هەوڵبدەرەوە.';
    st.stage = 'enter'; st.phone = prettyPhone(tg.phone); st.tg = null;
    render();
  } else if (r.opened && !tg.waiting) {
    tg.waiting = true;
    render();
  }
}
// coming back from the Telegram app: check at once
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && tgPollTimer) checkTelegram(); });

let resendTimer = null;
function tickResend() {
  const btn = document.getElementById('resendBtn');
  if (!btn) { clearInterval(resendTimer); resendTimer = null; return; }
  const left = Math.ceil((state.phoneStep.resendAt - Date.now()) / 1000);
  btn.disabled = left > 0;
  btn.textContent = left > 0 ? `ناردنەوەی کۆد (${left})` : 'ناردنەوەی کۆد';
}
/** Called after every render of the phone step. */
function mountPhoneStep() {
  const st = state.phoneStep;
  if (telegramMode()) {
    if (st.stage === 'tg' && st.tg && st.tg.token && !st.tg.mismatch) watchTelegram();   // also notices a number sent from another device
    else { const i = document.getElementById('ph-input'); if (i && !st.loading && document.activeElement !== i) i.focus(); }
    return;
  }
  if (st.stage === 'code') {
    tickResend();
    if (!resendTimer) resendTimer = setInterval(tickResend, 1000);
    const c = document.getElementById('ph-code'); if (c && !st.loading) c.focus();
  } else {
    const i = document.getElementById('ph-input'); if (i && !st.loading) i.focus();
  }
}

async function sendPhoneCode(resend) {
  const st = state.phoneStep;
  const input = document.getElementById('ph-input');
  const phone = resend ? st.phone : (input ? input.value.trim() : st.phone);
  if (!phone) { st.error = 'تکایە ژمارەی مۆبایلەکەت بنووسە.'; render(); return; }
  st.phone = phone; st.loading = true; st.error = ''; render();
  try {
    const r = await api('/auth/phone/start', { method: 'POST', body: { phone } });
    st.loading = false;
    if (r.saved) {                       // verification is off: the number is simply saved
      state.user = r.user; state.phoneChange = false;
      toast('ژمارەکەت پاشەکەوت کرا ✅', 'success');
      render();
      return;
    }
    Object.assign(st, { stage: 'code', sentTo: r.phone, devCode: r.devCode || null, resendAt: Date.now() + (r.resendAfter || 60) * 1000 });
    if (resend) toast('کۆدێکی نوێ نێردرا');
    render();
  } catch (e) {
    st.loading = false;
    st.error = e.message;
    if (e.data && e.data.retryAfter && st.stage === 'code') st.resendAt = Date.now() + e.data.retryAfter * 1000;
    render();
  }
}

async function verifyPhoneCode() {
  const st = state.phoneStep;
  const el = document.getElementById('ph-code');
  const code = el ? el.value.trim() : '';
  if (code.length !== 6) { st.error = 'کۆدەکە ٦ ژمارەیە.'; render(); return; }
  if (st.loading) return;
  st.loading = true; st.error = ''; render();
  try {
    const r = await api('/auth/phone/verify', { method: 'POST', body: { code } });
    state.user = r.user;
    state.phoneChange = false;
    state.phoneStep = { stage: 'enter', phone: '', sentTo: '', devCode: null, resendAt: 0, error: '', loading: false };
    toast('✅ ژمارەکەت پشتڕاستکرایەوە. بەخێربێیت!', 'success');
    state.view = 'home';
    render();
    loadFeed();
  } catch (e) {
    st.loading = false;
    st.error = e.message;
    render();
  }
}

/* ---------- profile: the phone line ---------- */
function profilePhoneField(p) {
  if (!phoneVerificationOn()) {
    return `<label class="field" for="pf-phone">ژمارەی مۆبایل</label><input type="tel" id="pf-phone" dir="ltr" inputmode="tel" maxlength="20" placeholder="0750 123 4567" value="${escapeHtml(prettyPhone(p.phone) || '')}">`;
  }
  return `
    <label class="field">ژمارەی مۆبایل</label>
    <div class="phone-line">
      <span class="num" dir="ltr">${escapeHtml(prettyPhone(p.phone) || '—')}</span>
      ${p.phone_verified ? '<span class="badge approved">✓ پشتڕاستکراوە</span>' : p.phone_pending ? '<span class="badge pending">⏳ چاوەڕێی پەسەندکردنی ئەدمین</span>' : '<span class="badge pending">پشتڕاست نەکراوە</span>'}
      <button type="button" class="btn ghost small" onclick="startPhoneChange()">${!p.phone_verified && telegramMode() ? 'پشتڕاستکردنەوە' : 'گۆڕین'}</button>
    </div>`;
}

const WA_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3c-.2.3-.9.9-.9 2.2s1 2.6 1.1 2.7c.1.2 1.9 2.9 4.6 4 1.7.7 2.4.8 3.2.7.5-.1 1.5-.6 1.8-1.2.2-.6.2-1.1.1-1.2l-.2-.3Z"/></svg>`;
const WA_ICON_BIG = WA_ICON.replace('width="18" height="18"', 'width="38" height="38"');

const TG_ICON = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21.9 4.3 18.7 19.4c-.2 1-.9 1.3-1.7.8l-4.7-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.8 8.8-7.9c.4-.3-.1-.5-.6-.2L6.6 13.3 2 11.9c-1-.3-1-1 .2-1.5L20.6 3.3c.8-.3 1.6.2 1.3 1Z"/></svg>`;
const TG_ICON_BIG = TG_ICON.replace('width="18" height="18"', 'width="38" height="38"');
