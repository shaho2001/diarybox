/* =========================================================
   MARKETPLACE — online stores inside Diari Box
   - Customers browse approved stores and add products to their gift box.
   - Anyone can apply to open a store; stores and every product are approved by an admin first.
   - Daily-game discounts are sponsored by a random approved store.
   Loaded after app.js; everything here is global so inline handlers can reach it.
   ========================================================= */

const STORE_STATUS = { pending: 'چاوەڕوانی پەسەندکردن', approved: 'پەسەندکراو', rejected: 'ڕەتکرایەوە', suspended: 'ڕاگیراوە' };
const PRODUCT_STATUS = { pending: 'چاوەڕوانی پەسەندکردن', approved: 'پەسەندکراو', rejected: 'ڕەتکرایەوە' };
const STATUS_CLS = { pending: 'pending', approved: 'approved', rejected: 'rejected', suspended: 'rejected' };

Object.assign(state, {
  stores: null,          // public list
  storeSearch: '',
  storeId: null,         // store being viewed
  storePage: null,       // { store, products }
  myStore: undefined,    // undefined = not loaded, else { store, products, terms }
  myStoreTab: 'products',
  myStoreOrders: [],
  editingProductId: null,
  storeTerms: null,
  adminStoresData: null, // { stores, pendingProducts }
  cart: loadCart(),      // productId -> product snapshot (store products in my gift box)
});

/* ---------- cart (store products in the gift box) ---------- */
function loadCart() {
  try {
    const c = JSON.parse(localStorage.getItem('diaribox_cart') || '{}');
    return c && typeof c === 'object' && !Array.isArray(c) ? c : {};
  } catch (e) { return {}; }
}
function saveCart() { localStorage.setItem('diaribox_cart', JSON.stringify(state.cart)); }
function cartList() { return Object.values(state.cart); }
function cartTotal() { return cartList().reduce((s, p) => s + (Number(p.price) || 0), 0); }
function clearCart() { state.cart = {}; saveCart(); }

function toggleCart(productId) {
  if (state.cart[productId]) {
    delete state.cart[productId];
    toast('لە بۆکسەکەت لابرا');
  } else {
    const p = state.storePage && state.storePage.products.find(x => x.id === productId);
    if (!p) return;
    if (cartList().length >= 50) { toast('زۆرترین ژمارە ٥٠ کاڵایە بۆ یەک بۆکس', 'error'); return; }
    state.cart[productId] = { id: p.id, name: p.name, price: p.price, store_id: p.store_id, store_name: p.store_name, image_path: p.image_path };
    toast('زیادکرا بۆ بۆکسەکەت 🎁', 'success');
  }
  saveCart();
  render();
}
function removeFromCart(productId) { delete state.cart[productId]; saveCart(); render(); }

/** Re-checks the products in the box (price changes, products/stores no longer available). */
async function refreshCart() {
  const ids = Object.keys(state.cart);
  if (ids.length === 0) return;
  try {
    const data = await api(`/stores/products?ids=${ids.map(encodeURIComponent).join(',')}`);
    const fresh = {};
    data.products.forEach(p => { fresh[p.id] = { id: p.id, name: p.name, price: p.price, store_id: p.store_id, store_name: p.store_name, image_path: p.image_path }; });
    const removed = ids.length - Object.keys(fresh).length;
    const changed = removed > 0 || ids.some(id => fresh[id] && fresh[id].price !== state.cart[id].price);
    state.cart = fresh;
    saveCart();
    if (removed > 0) toast(`${removed} کاڵا ئیتر بەردەست نییە و لە بۆکسەکەت لابرا`);
    if (changed && ['builder', 'stores', 'store'].includes(state.view)) render();
  } catch (e) { /* keep the cart as is */ }
}

function renderCartBar() {
  const items = cartList();
  if (items.length === 0 || !['stores', 'store'].includes(state.view)) return '';
  return `
  <div class="cart-bar" role="region" aria-label="بۆکسەکەم">
    <div><b>🎁 ${items.length} کاڵا لە بۆکسەکەتدا</b><div class="meta num">${money(cartTotal())}</div></div>
    <button class="btn gold small" onclick="setView('builder')">بۆکسەکەم ←</button>
  </div>`;
}

/* ---------- public: store list & store page ---------- */
async function loadStores() {
  try {
    const data = await api('/stores');
    state.stores = data.stores;
    if (state.view === 'stores' || state.view === 'home') render();
  } catch (e) { if (state.view === 'stores') toast(e.message, 'error'); }
}
function openStore(id) {
  state.storeId = id;
  state.storePage = null;
  setView('store');
}
async function loadStorePage() {
  if (!state.storeId) return;
  try {
    state.storePage = await api(`/stores/${encodeURIComponent(state.storeId)}`);
  } catch (e) {
    state.storePage = { error: e.message };
  }
  if (state.view === 'store') render();
}

function storeLogo(s, size = 56) {
  const letter = escapeHtml((s.name || '?').trim().charAt(0));
  return s.logo_path
    ? `<img src="${fileUrl(s.logo_path)}" alt="" class="store-logo" style="width:${size}px; height:${size}px;" loading="lazy">`
    : `<span class="store-logo store-logo-empty" style="width:${size}px; height:${size}px; font-size:${Math.round(size * 0.42)}px;">${letter}</span>`;
}

/** Unused game codes sponsored by a store (so the store page can say "your discount works here"). */
function sponsorCodeFor(storeId) {
  return (state.myCodes || []).find(c => !c.used && c.store && c.store.id === storeId) || null;
}

function onStoreSearch(v) {
  state.storeSearch = v;
  const box = document.getElementById('storeGrid');
  if (box) box.innerHTML = storeGridHtml();
}
function storeGridHtml() {
  const q = state.storeSearch.trim().toLowerCase();
  const list = (state.stores || []).filter(s => !q || [s.name, s.city, s.description].some(f => (f || '').toLowerCase().includes(q)));
  if (state.stores === null) return '<div class="skeleton" style="height:140px;"></div><div class="skeleton" style="height:140px;"></div>';
  if (list.length === 0) return `<div class="empty" style="grid-column:1/-1;">${q ? 'هیچ فرۆشگایەک نەدۆزرایەوە.' : 'هێشتا هیچ فرۆشگایەک نییە. یەکەم کەس بە!'}</div>`;
  return list.map(s => `
    <button type="button" class="store-card" onclick="openStore('${escapeHtml(s.id)}')">
      ${storeLogo(s, 58)}
      <span class="store-card-body">
        <b>${escapeHtml(s.name)}</b>
        <small>${s.city ? `📍 ${escapeHtml(s.city)} · ` : ''}${Number(s.product_count)} کاڵا</small>
        ${s.min_price ? `<small class="num">لە ${money(s.min_price)}ـەوە</small>` : ''}
      </span>
      ${sponsorCodeFor(s.id) ? '<span class="store-flag">🎉 داشکاندنی تۆ</span>' : ''}
    </button>`).join('');
}

function renderStores() {
  return `
  <div class="section-title">🏪 فرۆشگاکان</div>
  <div class="section-sub">کاڵا لە هەر فرۆشگایەک کە حەزت لێیە هەڵبژێرە؛ تیمی دیاری بۆکس هەموویان کۆدەکاتەوە و دەیکات بە بۆکسێکی جوانی دیاری.</div>
  ${renderSponsorBanner()}
  <input type="search" class="search-box" placeholder="🔍 گەڕان بە ناوی فرۆشگا یان شار..." value="${escapeHtml(state.storeSearch)}" oninput="onStoreSearch(this.value)">
  <div class="store-grid stagger" id="storeGrid">${storeGridHtml()}</div>
  <div class="open-store-cta reveal">
    <div><b>فرۆشگات هەیە؟</b><p>فرۆشگاکەت بە خۆڕایی لە ناو دیاری بۆکس بکەرەوە و کاڵاکانت بگەیەنە کڕیاری نوێ.</p></div>
    <button class="btn gold" onclick="setView('myStore')">🏪 فرۆشگاکەم</button>
  </div>
  ${renderCartBar()}`;
}

function renderSponsorBanner() {
  const c = (state.myCodes || []).find(x => !x.used && x.store);
  if (!c) return '';
  return `
  <div class="sponsor-banner" onclick="openStore('${escapeHtml(c.store.id)}')" role="button" tabindex="0">
    ${storeLogo(c.store, 46)}
    <div style="flex:1; min-width:0;"><b>🎉 داشکاندنی ${Number(c.percent)}٪ت هەیە!</b><div class="meta">سپۆنسەر: ${escapeHtml(c.store.name)} — کاڵایەک لەو فرۆشگایە بخەرە ناو بۆکسەکەتەوە.</div></div>
    <span class="btn small">بینین</span>
  </div>`;
}

function renderStorePage() {
  const sp = state.storePage;
  if (!sp) return '<div class="boot"><span class="spinner dark"></span></div>';
  if (sp.error) return `<div class="empty">${escapeHtml(sp.error)}<br><button class="btn" style="margin-top:14px;" onclick="setView('stores')">گەڕانەوە بۆ فرۆشگاکان</button></div>`;
  const s = sp.store;
  const code = sponsorCodeFor(s.id);
  return `
  <button class="btn ghost small" onclick="setView('stores')" style="margin-bottom:14px;">→ هەموو فرۆشگاکان</button>
  <div class="store-hero">
    ${storeLogo(s, 76)}
    <div style="min-width:0; position:relative; z-index:1;">
      <h1>${escapeHtml(s.name)}</h1>
      ${s.city ? `<div class="meta">📍 ${escapeHtml(s.city)}</div>` : ''}
      ${s.description ? `<p>${escapeHtml(s.description)}</p>` : ''}
    </div>
  </div>
  ${code ? `<div class="sponsor-banner static">🎉 <div><b>داشکاندنی ${Number(code.percent)}٪ی یاریەکەت لێرە کاردەکات!</b><div class="meta">کاڵا لێرە هەڵبژێرە، لە کاتی ناردنی داواکاری داشکاندنەکە خۆکار جێبەجێ دەکرێت.</div></div></div>` : ''}
  ${sp.products.length === 0 ? '<div class="empty">ئەم فرۆشگایە هێشتا کاڵای نییە.</div>' : `
  <div class="product-grid stagger">
    ${sp.products.map(p => {
      const on = !!state.cart[p.id];
      return `
      <div class="product-card ${on ? 'in' : ''}">
        <div class="product-img">${p.image_path ? `<img src="${fileUrl(p.image_path)}" alt="${escapeHtml(p.name)}" loading="lazy" onclick="openImage(this.src)">` : giftSvg('#7B4DFF', 56)}</div>
        <div class="product-body">
          <b>${escapeHtml(p.name)}</b>
          ${p.description ? `<small>${escapeHtml(p.description)}</small>` : ''}
          <div class="product-foot">
            <span class="price-tag num" style="margin:0; font-size:16px;">${money(p.price)}</span>
            <button class="btn ${on ? 'ghost' : ''} small" onclick="toggleCart('${escapeHtml(p.id)}')">${on ? '✓ لە بۆکسدایە' : '➕ بۆ بۆکس'}</button>
          </div>
        </div>
      </div>`;
    }).join('')}
  </div>`}
  ${renderCartBar()}`;
}

/* ---------- builder: store products section ---------- */
function renderBuilderStoreSection() {
  const items = cartList();
  return `
  <div class="card builder-stores" style="margin-top:16px;">
    <div class="row-between" style="margin:0 0 10px;">
      <div class="card-title" style="margin:0;">🏪 کاڵاکانی فرۆشگاکان</div>
      <button class="btn ghost small" onclick="setView('stores')">➕ زیادکردن لە فرۆشگاکان</button>
    </div>
    ${items.length === 0
      ? '<div class="meta">دەتوانیت کاڵا لە هەر فرۆشگایەکی ناو دیاری بۆکس هەڵبژێریت؛ هەموویان کۆدەکرێنەوە و دەکرێن بە یەک بۆکسی دیاری.</div>'
      : items.map(p => `
        <div class="code-row">
          <span style="display:flex; align-items:center; gap:10px; min-width:0;">
            ${p.image_path ? `<img src="${fileUrl(p.image_path)}" alt="" class="order-thumb" style="width:44px; height:44px;">` : '<span style="font-size:24px;">🛍️</span>'}
            <span style="min-width:0;"><b>${escapeHtml(p.name)}</b><div class="meta" style="margin:0;">🏪 ${escapeHtml(p.store_name)}</div></span>
          </span>
          <span style="display:flex; align-items:center; gap:8px;">
            <span class="num" style="font-weight:800;">${money(p.price)}</span>
            <button class="btn ghost small" aria-label="لابردن" onclick="removeFromCart('${escapeHtml(p.id)}')">✕</button>
          </span>
        </div>`).join('')}
  </div>`;
}

/* ---------- my store (seller) ---------- */
async function loadMyStore() {
  try {
    const data = await api('/stores/mine');
    state.myStore = data;
    if (data.store && data.store.status !== 'rejected') loadMyStoreOrders();
  } catch (e) { toast(e.message, 'error'); }
  if (state.view === 'myStore') render();
}
async function loadMyStoreOrders() {
  try {
    const data = await api('/stores/mine/orders');
    state.myStoreOrders = data.orders;
    state.myStoreSummary = data.summary || null;
    if (state.view === 'myStore' && state.myStoreTab === 'orders') render();
  } catch (e) { /* silent */ }
}
function setMyStoreTab(t) { state.myStoreTab = t; state.editingProductId = null; render(); }

function storeTermsHtml(percent) {
  return `
  <div class="terms-box">
    <div class="card-title">📜 مەرجەکانی فرۆشگا لە دیاری بۆکس</div>
    <ol>
      <li><b>پەسەندکردن:</b> فرۆشگاکەت و هەموو کاڵایەک (نوێ یان دەستکاریکراو) پێش ئەوەی بگاتە کڕیاران لەلایەن ئەدمینەوە پێداچوونەوەی بۆ دەکرێت و پەسەند دەکرێت.</li>
      <li><b>سپۆنسەری یاریی ڕۆژانە:</b> کاتێک براوەی یاریی ڕۆژانە دیاری دەکرێت، بە شێوەیەکی هەڕەمەکی یەکێک لە فرۆشگا پەسەندکراوەکان هەڵدەبژێردرێت بۆ سپۆنسەرکردنی داشکاندنەکە. ئەگەر فرۆشگاکەی تۆ هەڵبژێردرا، براوەکە دەتوانێت تەنها یەک جار داشکاندنی <b class="num">${Number(percent)}٪</b> (ڕێژەی ئێستای یاری) لەسەر کاڵاکانی فرۆشگاکەت وەربگرێت، و ئەو بڕە داشکاندنە <b>لەسەر فرۆشگاکەتە</b>.</li>
      <li><b>کۆکردنەوە و گەیاندن:</b> کڕیار پارە بە دیاری بۆکس دەدات؛ تیمی دیاری بۆکس کاڵاکان لە فرۆشگاکەت وەردەگرێت، دەیانکات بە بۆکسی دیاری و دەیانگەیەنێت.</li>
      <li><b>داواکاریەکان:</b> کاتێک داواکاریەک کە کاڵای تۆی تێدایە پەسەند دەکرێت، ئاگەدار دەکرێیتەوە و لە بەشی "داواکاریەکان" دەیبینیت.</li>
      <li>ئەدمین دەتوانێت فرۆشگا یان کاڵایەک ڕەت بکاتەوە یان ڕایبگرێت ئەگەر مەرجەکان پێشێل بکرێن.</li>
    </ol>
  </div>`;
}

function storeFormFields(s) {
  s = s || {};
  return `
    <div class="form-grid" style="grid-template-columns:1fr 1fr;">
      <div><label class="field" for="st-name">ناوی فرۆشگا *</label><input type="text" id="st-name" maxlength="60" value="${escapeHtml(s.name || '')}"></div>
      <div><label class="field" for="st-phone">ژمارەی مۆبایل *</label><input type="tel" id="st-phone" maxlength="30" value="${escapeHtml(s.phone || '')}"></div>
      <div><label class="field" for="st-city">شار</label><input type="text" id="st-city" maxlength="60" value="${escapeHtml(s.city || '')}"></div>
      <div><label class="field" for="st-address">ناونیشان</label><input type="text" id="st-address" maxlength="200" value="${escapeHtml(s.address || '')}"></div>
    </div>
    <label class="field" for="st-desc">دەربارەی فرۆشگا</label>
    <textarea id="st-desc" maxlength="500" placeholder="چی دەفرۆشیت؟ چی تایبەتە لە فرۆشگاکەتدا؟">${escapeHtml(s.description || '')}</textarea>
    <label class="field">لۆگۆی فرۆشگا (ئارەزوومەندانە)</label>
    <input type="file" id="st-logo" accept="image/jpeg,image/png,image/webp,image/gif">`;
}
function readStoreForm() {
  const form = new FormData();
  ['name', 'phone', 'city', 'address'].forEach(k => form.append(k, document.getElementById(`st-${k}`).value.trim()));
  form.append('description', document.getElementById('st-desc').value.trim());
  const f = document.getElementById('st-logo').files[0];
  if (f) {
    if (!validImageFile(f, 3)) return null;
    form.append('logo', f);
  }
  return form;
}

async function applyForStore() {
  const agree = document.getElementById('st-agree');
  if (!document.getElementById('st-name').value.trim() || !document.getElementById('st-phone').value.trim()) { toast('ناو و ژمارەی مۆبایلی فرۆشگا پێویستن', 'error'); return; }
  if (!agree.checked) { toast('تکایە سەرەتا مەرجەکان بخوێنەوە و قبووڵیان بکە', 'error'); return; }
  const form = readStoreForm();
  if (!form) return;
  form.append('agreeSponsor', 'true');
  const btn = document.getElementById('st-submit');
  btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> ناردن...';
  try {
    await api('/stores', { method: 'POST', body: form, isForm: true });
    toast('داواکاریەکەت نێردرا! دوای پەسەندکردن ئاگەدارت دەکەینەوە 🏪', 'success');
    await loadMyStore();
  } catch (e) {
    toast(e.message, 'error');
    btn.disabled = false; btn.textContent = 'ناردنی داواکاری';
  }
}
async function saveStoreInfo() {
  const form = readStoreForm();
  if (!form) return;
  try {
    const data = await api('/stores/mine', { method: 'PUT', body: form, isForm: true });
    toast(data.reReview ? 'پاشەکەوت کرا — فرۆشگاکەت دووبارە دەچێتەوە بۆ پێداچوونەوە' : 'پاشەکەوت کرا ✅', 'success');
    await loadMyStore();
  } catch (e) { toast(e.message, 'error'); }
}

function renderMyStore() {
  const ms = state.myStore;
  if (ms === undefined) return '<div class="boot"><span class="spinner dark"></span></div>';
  const percent = ms.terms ? ms.terms.discountPercent : 50;
  if (!ms.store) {
    return `
    <div class="store-intro">
      <div class="eyebrow">🏪 فرۆشگای ئۆنڵاین</div>
      <h1 class="display" style="font-size:clamp(26px,5vw,40px);">فرۆشگاکەت لە ناو <span class="accent">دیاری بۆکس</span> بکەرەوە</h1>
      <p class="lead" style="margin-bottom:0;">کاڵاکانت بڵاو بکەرەوە، کڕیاران دەیانخەنە ناو بۆکسی دیاریی خۆیانەوە و ئێمە کۆیان دەکەینەوە و دەیانگەیەنین.</p>
    </div>
    <div class="quick-row" style="grid-template-columns:repeat(3,1fr); margin-bottom:18px;">
      <div class="quick" style="cursor:default;"><span class="ti" style="background:var(--primary-tint)">🆓</span>بەخۆڕایی</div>
      <div class="quick" style="cursor:default;"><span class="ti" style="background:var(--accent-tint)">🚚</span>ئێمە دەیگەیەنین</div>
      <div class="quick" style="cursor:default;"><span class="ti" style="background:var(--rose-tint)">🎮</span>ڕیکلام لە یاری</div>
    </div>
    ${storeTermsHtml(percent)}
    <div class="card" style="margin-top:16px;">
      <div class="card-title">📝 زانیاری فرۆشگا</div>
      ${storeFormFields(null)}
      <label class="agree-line"><input type="checkbox" id="st-agree"> <span>مەرجەکانم خوێندەوە و قبووڵم کرد، بەتایبەتی سپۆنسەرکردنی داشکاندنی <b class="num">${Number(percent)}٪</b>ی یاریی ڕۆژانە ئەگەر فرۆشگاکەم هەڵبژێردرا.</span></label>
      <div style="margin-top:16px;"><button class="btn block lg" id="st-submit" onclick="applyForStore()">ناردنی داواکاری</button></div>
    </div>`;
  }

  const s = ms.store;
  const statusCard = s.status === 'approved' ? '' : `
    <div class="status-card ${STATUS_CLS[s.status]}">
      <span class="big">${s.status === 'pending' ? '⏳' : s.status === 'rejected' ? '❌' : '⛔'}</span>
      <div><b>فرۆشگاکەت ${STORE_STATUS[s.status]}</b>
        <div class="meta">${s.status === 'pending' ? 'ئەدمین بەم زووانە پێداچوونەوەی بۆ دەکات. دەتوانیت لە ئێستاوە کاڵا زیاد بکەیت.' : ''}
        ${s.review_note ? `هۆکار: ${escapeHtml(s.review_note)}` : ''}
        ${s.status === 'rejected' ? ' زانیاریەکان ڕاست بکەرەوە و دووبارە بنێرە.' : ''}</div></div>
    </div>`;
  const tabs = s.status === 'rejected' || s.status === 'suspended'
    ? [{ k: 'info', label: '⚙️ زانیاری فرۆشگا' }]
    : [{ k: 'products', label: `📦 کاڵاکان (${ms.products.length})` }, { k: 'orders', label: '🛍️ داواکاریەکان' }, { k: 'info', label: '⚙️ زانیاری فرۆشگا' }, { k: 'terms', label: '📜 مەرجەکان' }];
  if (!tabs.some(t => t.k === state.myStoreTab)) state.myStoreTab = tabs[0].k;
  let body = '';
  if (state.myStoreTab === 'products') body = renderMyProducts(ms.products);
  if (state.myStoreTab === 'orders') body = renderMyStoreOrders();
  if (state.myStoreTab === 'terms') body = storeTermsHtml(percent);
  if (state.myStoreTab === 'info') body = `
    <div class="card">
      ${s.status === 'approved' ? '<div class="meta" style="margin-bottom:6px;">⚠️ گۆڕینی ناو، دەربارە یان لۆگۆ فرۆشگاکەت دەگەڕێنێتەوە بۆ پێداچوونەوە (تا پەسەند دەکرێتەوە شاردراوە دەبێت). گۆڕینی مۆبایل و ناونیشان کاریگەری نییە.</div>' : ''}
      ${storeFormFields(s)}
      ${s.status !== 'suspended' ? `<div style="margin-top:16px; text-align:left;"><button class="btn" onclick="saveStoreInfo()">${s.status === 'rejected' ? 'دووبارە ناردن بۆ پێداچوونەوە' : 'پاشەکەوتکردن'}</button></div>` : ''}
    </div>`;
  return `
  <div class="store-hero">
    ${storeLogo(s, 70)}
    <div style="min-width:0; position:relative; z-index:1;">
      <h1>${escapeHtml(s.name)}</h1>
      <span class="badge ${STATUS_CLS[s.status]}">${STORE_STATUS[s.status]}</span>
      ${s.status === 'approved' ? `<button class="btn glass small" style="margin-inline-start:8px;" onclick="openStore('${escapeHtml(s.id)}')">👁️ بینینی فرۆشگا</button>` : ''}
    </div>
  </div>
  ${statusCard}
  <div class="tabs">${tabs.map(t => `<div class="tab ${state.myStoreTab === t.k ? 'active' : ''}" onclick="setMyStoreTab('${t.k}')">${t.label}</div>`).join('')}</div>
  ${body}`;
}

function productFormHtml(p) {
  p = p || {};
  return `
  <div class="card product-form">
    <div class="card-title">${p.id ? '✏️ دەستکاریکردنی کاڵا' : '➕ کاڵایەکی نوێ'}</div>
    <div class="form-grid" style="grid-template-columns:2fr 1fr;">
      <div><label class="field" for="pr-name">ناوی کاڵا *</label><input type="text" id="pr-name" maxlength="80" value="${escapeHtml(p.name || '')}"></div>
      <div><label class="field" for="pr-price">نرخ (د.ع) *</label><input type="number" id="pr-price" min="250" step="250" inputmode="numeric" value="${p.price || ''}"></div>
    </div>
    <label class="field" for="pr-desc">وەسف</label>
    <textarea id="pr-desc" maxlength="500" style="min-height:70px;">${escapeHtml(p.description || '')}</textarea>
    <label class="field">وێنەی کاڵا ${p.image_path ? '(بۆ گۆڕین)' : ''}</label>
    <input type="file" id="pr-image" accept="image/jpeg,image/png,image/webp,image/gif">
    <div class="meta">${p.id ? 'دوای پاشەکەوتکردن، کاڵاکە دووبارە دەچێتەوە بۆ پەسەندکردن.' : 'کاڵاکە دوای پەسەندکردن لەلایەن ئەدمینەوە بۆ کڕیاران دەردەکەوێت.'}</div>
    <div class="row-between" style="margin-top:14px;">
      ${p.id ? '<button class="btn ghost small" onclick="state.editingProductId=null; render();">پاشگەزبوونەوە</button>' : '<span></span>'}
      <button class="btn" id="pr-save" onclick="saveProduct(${p.id ? `'${escapeHtml(p.id)}'` : 'null'})">${p.id ? 'پاشەکەوتکردن' : 'زیادکردن'}</button>
    </div>
  </div>`;
}

function renderMyProducts(products) {
  const editing = state.editingProductId ? products.find(p => p.id === state.editingProductId) : null;
  return `
  ${editing ? productFormHtml(editing) : productFormHtml(null)}
  <div class="my-products stagger" style="margin-top:16px;">
    ${products.length === 0 ? '<div class="empty" style="padding:24px;">هێشتا کاڵات زیاد نەکردووە.</div>' : products.map(p => `
      <div class="my-product ${p.active ? '' : 'off'}">
        ${p.image_path ? `<img src="${fileUrl(p.image_path)}" alt="" class="order-thumb">` : '<span class="order-thumb" style="display:flex; align-items:center; justify-content:center; font-size:24px;">🛍️</span>'}
        <div style="flex:1; min-width:0;">
          <b>${escapeHtml(p.name)}</b> <span class="num" style="color:var(--primary); font-weight:800;">${money(p.price)}</span>
          <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:4px;">
            <span class="badge ${STATUS_CLS[p.status]}">${PRODUCT_STATUS[p.status]}</span>
            ${!p.active ? '<span class="badge canceled" style="text-decoration:none;">شاردراوە</span>' : ''}
          </div>
          ${p.review_note ? `<div class="meta">هۆکار: ${escapeHtml(p.review_note)}</div>` : ''}
        </div>
        <div class="order-actions">
          <button class="btn ghost small" onclick="editProduct('${escapeHtml(p.id)}')">✏️</button>
          <button class="btn ghost small" title="${p.active ? 'شاردنەوە' : 'پیشاندان'}" onclick="toggleProductActive('${escapeHtml(p.id)}', ${p.active ? 'false' : 'true'})">${p.active ? '🙈' : '👁️'}</button>
          <button class="btn ghost small" onclick="deleteProduct('${escapeHtml(p.id)}')">🗑️</button>
        </div>
      </div>`).join('')}
  </div>`;
}
function editProduct(id) { state.editingProductId = id; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }

async function saveProduct(id) {
  const name = document.getElementById('pr-name').value.trim();
  const price = document.getElementById('pr-price').value.trim();
  if (!name || !price) { toast('ناو و نرخی کاڵا پێویستن', 'error'); return; }
  const form = new FormData();
  form.append('name', name);
  form.append('price', price);
  form.append('description', document.getElementById('pr-desc').value.trim());
  const f = document.getElementById('pr-image').files[0];
  if (f) { if (!validImageFile(f)) return; form.append('image', f); }
  const btn = document.getElementById('pr-save');
  btn.disabled = true;
  try {
    await api(id ? `/stores/mine/products/${encodeURIComponent(id)}` : '/stores/mine/products', { method: id ? 'PUT' : 'POST', body: form, isForm: true });
    state.editingProductId = null;
    toast(id ? 'گۆڕدرا — چاوەڕوانی پەسەندکردنە' : 'زیادکرا — چاوەڕوانی پەسەندکردنە ⏳', 'success');
    await loadMyStore();
  } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
}
async function toggleProductActive(id, active) {
  try { await api(`/stores/mine/products/${encodeURIComponent(id)}/active`, { method: 'PATCH', body: { active } }); await loadMyStore(); }
  catch (e) { toast(e.message, 'error'); }
}
async function deleteProduct(id) {
  if (!confirm('ئەم کاڵایە بسڕدرێتەوە؟')) return;
  try { await api(`/stores/mine/products/${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('سڕایەوە'); await loadMyStore(); }
  catch (e) { toast(e.message, 'error'); }
}

function renderMyStoreOrders() {
  const list = state.myStoreOrders || [];
  if (list.length === 0) return '<div class="empty">هێشتا هیچ داواکاریەکی پەسەندکراو کاڵای تۆی تێدا نییە.</div>';
  const sm = state.myStoreSummary;
  const summary = sm ? `
    <div class="store-sum">
      <div><span>کۆی فرۆشتن</span><b class="num">${money(sm.gross)}</b></div>
      <div class="neg"><span>🎮 داشکاندنی سپۆنسەر</span><b class="num">${money(sm.discount)}</b></div>
      <div class="net"><span>بۆت دەمێنێتەوە</span><b class="num">${money(sm.net)}</b></div>
    </div>` : '';
  return summary + list.map(o => `
    <div class="order-row">
      <div class="row-between" style="margin:0 0 8px;">
        <b>داواکاری <span class="num">#${escapeHtml(o.short)}</span></b>
        <span style="display:flex; gap:6px; flex-wrap:wrap;">
          <span class="badge ${o.delivered ? 'approved' : 'pending'}">${o.delivered ? 'گەیەندرا' : 'ئامادەی بکە'}</span>
          ${o.payment_status === 'paid' ? '<span class="badge approved">پارە دراوە</span>' : ''}
        </span>
      </div>
      ${o.items.map(i => `<div class="code-row"><span>${escapeHtml(i.name)}${i.sponsored && o.discount_amount ? ` <span class="badge pending">🎮 سپۆنسەر${o.sponsor_percent ? ` ${Number(o.sponsor_percent)}٪` : ''}</span>` : ''}</span><span class="num">${money(i.price)}</span></div>`).join('')}
      ${o.discount_amount ? `
      <div class="code-row" style="color:var(--rose);"><span>🎮 داشکاندنی براوەی یاری${o.sponsor_percent ? ` (${Number(o.sponsor_percent)}٪)` : ''}</span><span class="num">${money(o.discount_amount)}</span></div>
      <div class="code-row"><b>بۆت دەمێنێتەوە</b><b class="num">${money(o.net)}</b></div>` : ''}
      <div class="meta">${fmtDateTime(o.created_at)} · کۆی کاڵاکانت: <b class="num">${money(o.total)}</b></div>
    </div>`).join('');
}

/* ---------- admin: review stores & products ---------- */
async function loadAdminStores() {
  try {
    state.adminStoresData = await api('/stores/admin/all');
    if (state.view === 'admin' && state.adminTab === 'stores') {
      const box = document.getElementById('adminBody');
      if (box) box.innerHTML = adminTabBody(); else render();
    }
    renderAdminStoreTabCount();
  } catch (e) { toast(e.message, 'error'); }
}
function adminStorePendingCount() {
  const d = state.adminStoresData;
  if (!d) return 0;
  return d.stores.filter(s => s.status === 'pending').length + d.pendingProducts.length;
}
function renderAdminStoreTabCount() {
  const el = document.getElementById('adminStoreCount');
  if (el) el.textContent = adminStorePendingCount() ? ` (${adminStorePendingCount()})` : '';
}

function renderAdminStores() {
  const d = state.adminStoresData;
  if (!d) { loadAdminStores(); return '<div class="skeleton" style="height:120px;"></div>'; }
  return `
  <div class="card-title">📦 کاڵا چاوەڕوانەکان (${d.pendingProducts.length})</div>
  ${d.pendingProducts.length === 0 ? '<div class="meta" style="margin-bottom:18px;">هیچ کاڵایەک چاوەڕوانی پێداچوونەوە نییە.</div>' : `
  <div class="review-grid">
    ${d.pendingProducts.map(p => `
      <div class="review-card">
        <div class="product-img" style="height:150px;">${p.image_path ? `<img src="${fileUrl(p.image_path)}" alt="" onclick="openImage(this.src)">` : giftSvg('#7B4DFF', 48)}</div>
        <div style="padding:12px 14px;">
          <b>${escapeHtml(p.name)}</b> <span class="num" style="color:var(--primary); font-weight:800;">${money(p.price)}</span>
          <div class="meta">🏪 ${escapeHtml(p.store_name)}${p.store_status !== 'approved' ? ` (${STORE_STATUS[p.store_status]})` : ''}${p.updated_at ? ' · دەستکاریکراو' : ''}</div>
          ${p.description ? `<div class="meta" style="white-space:pre-line;">${escapeHtml(p.description)}</div>` : ''}
          <div class="order-actions" style="margin-top:10px;">
            <button class="btn small" onclick="reviewProduct('${escapeHtml(p.id)}','approved')">✓ پەسەندکردن</button>
            <button class="btn seal small" onclick="reviewProduct('${escapeHtml(p.id)}','rejected')">ڕەتکردنەوە</button>
          </div>
        </div>
      </div>`).join('')}
  </div>`}

  <div class="card-title" style="margin-top:22px;">🏪 فرۆشگاکان (${d.stores.length})</div>
  ${d.stores.length === 0 ? '<div class="empty" style="padding:24px;">هێشتا کەس داوای فرۆشگای نەکردووە.</div>' : d.stores.map(s => `
    <div class="order-row">
      <div class="row-between" style="margin:0; align-items:flex-start;">
        <div style="display:flex; gap:12px; align-items:flex-start; min-width:0;">
          ${storeLogo(s, 52)}
          <div style="min-width:0;">
            <b>${escapeHtml(s.name)}</b> <span class="badge ${STATUS_CLS[s.status]}">${STORE_STATUS[s.status]}</span>
            <div class="meta">👤 ${escapeHtml(s.owner_name)} · ${escapeHtml(s.owner_email)} · 📞 ${escapeHtml(s.phone || '')}</div>
            <div class="meta">${s.city ? `📍 ${escapeHtml(s.city)} ${escapeHtml(s.address || '')} · ` : ''}📦 ${Number(s.product_count)} کاڵا${s.pending_products ? ` (${Number(s.pending_products)} چاوەڕوان)` : ''} · ${fmtDate(s.created_at)}</div>
            ${s.description ? `<div class="meta" style="white-space:pre-line;">📝 ${escapeHtml(s.description)}</div>` : ''}
            ${s.review_note ? `<div class="meta">هۆکار: ${escapeHtml(s.review_note)}</div>` : ''}
            <div class="meta">✅ مەرجی سپۆنسەری قبووڵ کردووە: ${fmtDate(s.sponsor_agreed_at)}</div>
          </div>
        </div>
        <div class="order-actions">
          ${s.status !== 'approved' ? `<button class="btn small" onclick="reviewStore('${escapeHtml(s.id)}','approved')">✓ پەسەندکردن</button>` : ''}
          ${s.status === 'pending' ? `<button class="btn seal small" onclick="reviewStore('${escapeHtml(s.id)}','rejected')">ڕەتکردنەوە</button>` : ''}
          ${s.status === 'approved' ? `<button class="btn seal small" onclick="reviewStore('${escapeHtml(s.id)}','suspended')">⛔ ڕاگرتن</button>` : ''}
          <button class="btn ghost small" onclick="adminStoreProducts('${escapeHtml(s.id)}')">📦 کاڵاکان</button>
        </div>
      </div>
    </div>`).join('')}`;
}

async function reviewStore(id, status) {
  let note = null;
  if (status !== 'approved') {
    note = prompt(status === 'suspended' ? 'هۆکاری ڕاگرتن (بۆ خاوەن فرۆشگا دەردەکەوێت):' : 'هۆکاری ڕەتکردنەوە (بۆ خاوەن فرۆشگا دەردەکەوێت):', '');
    if (note === null) return;
  }
  try {
    await api(`/stores/admin/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { status, note } });
    toast('نوێکرایەوە', 'success');
    await loadAdminStores();
  } catch (e) { toast(e.message, 'error'); }
}
async function reviewProduct(id, status) {
  let note = null;
  if (status === 'rejected') {
    note = prompt('هۆکاری ڕەتکردنەوە (بۆ خاوەن فرۆشگا دەردەکەوێت):', '');
    if (note === null) return;
  }
  try {
    await api(`/stores/admin/products/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { status, note } });
    toast(status === 'approved' ? 'کاڵاکە پەسەندکرا ✅' : 'ڕەتکرایەوە', 'success');
    await loadAdminStores();
  } catch (e) { toast(e.message, 'error'); }
}
async function adminStoreProducts(storeId) {
  try {
    const { products } = await api(`/stores/admin/${encodeURIComponent(storeId)}/products`);
    const s = state.adminStoresData.stores.find(x => x.id === storeId) || {};
    document.getElementById('modalRoot').innerHTML = `
    <div class="modal-bg" onclick="if(event.target===this) closeModal()">
      <div class="modal" role="dialog" aria-modal="true" aria-label="کاڵاکانی فرۆشگا" style="max-width:560px;">
        <div class="section-title" style="font-size:18px;">📦 کاڵاکانی ${escapeHtml(s.name || '')}</div>
        ${products.length === 0 ? '<div class="empty" style="padding:20px;">هیچ کاڵایەک نییە.</div>' : products.map(p => `
          <div class="code-row">
            <span style="display:flex; gap:10px; align-items:center; min-width:0;">
              ${p.image_path ? `<img src="${fileUrl(p.image_path)}" alt="" class="order-thumb" style="width:44px; height:44px;">` : '🛍️'}
              <span><b>${escapeHtml(p.name)}</b> <span class="num">${money(p.price)}</span><br>
                <span class="badge ${STATUS_CLS[p.status]}">${PRODUCT_STATUS[p.status]}</span>${!p.active ? ' <span class="meta">(شاردراوە)</span>' : ''}</span>
            </span>
            <span class="order-actions">
              ${p.status !== 'approved' ? `<button class="btn small" onclick="reviewProduct('${escapeHtml(p.id)}','approved').then(() => adminStoreProducts('${escapeHtml(storeId)}'))">✓</button>` : ''}
              ${p.status !== 'rejected' ? `<button class="btn seal small" onclick="reviewProduct('${escapeHtml(p.id)}','rejected').then(() => adminStoreProducts('${escapeHtml(storeId)}'))">✕</button>` : ''}
            </span>
          </div>`).join('')}
        <div style="margin-top:16px; text-align:left;"><button class="btn ghost small" onclick="closeModal()">داخستن</button></div>
      </div>
    </div>`;
  } catch (e) { toast(e.message, 'error'); }
}

/* ---------- home: featured stores ---------- */
function renderHomeStores() {
  const list = (state.stores || []).slice(0, 10);
  return `
  <div class="section-heading reveal"><h2>🏪 فرۆشگاکان</h2><p>کاڵا لە فرۆشگای جیاواز هەڵبژێرە، ئێمە دەیکەین بە یەک بۆکسی دیاری</p></div>
  ${list.length ? `
  <div class="scroll-row reveal">
    ${list.map(s => `
      <button type="button" class="store-chip" onclick="openStore('${escapeHtml(s.id)}')">
        ${storeLogo(s, 64)}
        <b>${escapeHtml(s.name)}</b>
        <small>${Number(s.product_count)} کاڵا</small>
      </button>`).join('')}
    <button type="button" class="store-chip more" onclick="setView('stores')"><span class="store-logo store-logo-empty" style="width:64px; height:64px; font-size:26px;">←</span><b>هەمووی</b><small>بینینی هەموو فرۆشگاکان</small></button>
  </div>` : ''}
  <div class="open-store-cta reveal">
    <div><b>فرۆشگات هەیە؟</b><p>فرۆشگاکەت بە خۆڕایی لە ناو دیاری بۆکس بکەرەوە و کاڵاکانت بگەیەنە کڕیاری نوێ.</p></div>
    <button class="btn gold" onclick="setView('myStore')">🏪 فرۆشگا بکەرەوە</button>
  </div>`;
}
