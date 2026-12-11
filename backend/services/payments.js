// Payment providers. Each one turns an approved order into a payment the customer completes.
//
//   cod    — cash on delivery (always available)
//   fib    — First Iraqi Bank online payments (QR code / app link). Needs FIB_CLIENT_ID + FIB_CLIENT_SECRET.
//            Docs: https://fib.iq/integrations/web-payments/
//   stripe — card payments via Stripe Checkout. Needs STRIPE_SECRET_KEY. Charged in STRIPE_CURRENCY
//            (default usd, converted from IQD with IQD_PER_USD) because Stripe does not settle IQD.
//   test   — instant fake payment for trying the flow. Only when PAYMENT_TEST_MODE=1 and not in production.

const { isProd } = require('../config');

const FIB_BASE = (process.env.FIB_BASE_URL || 'https://fib.stage.fib.iq').replace(/\/$/, '');
const FIB_TIMEOUT_MS = 20000;

function enabledMethods() {
  const list = [{ id: 'cod', label: 'پارەدان لە کاتی گەیاندن' }];
  if (process.env.FIB_CLIENT_ID && process.env.FIB_CLIENT_SECRET) list.push({ id: 'fib', label: 'FIB — بانکی یەکەمی عێراقی' });
  if (process.env.STRIPE_SECRET_KEY) list.push({ id: 'stripe', label: 'کارتی بانکی (Visa / Mastercard)' });
  if (process.env.PAYMENT_TEST_MODE === '1' && !isProd) list.push({ id: 'test', label: 'پارەدانی تاقیکاری (تەنها بۆ تاقیکردنەوە)' });
  return list;
}
function isEnabled(id) {
  return enabledMethods().some(m => m.id === id);
}

/* ------------------------------ FIB ------------------------------ */
let fibToken = null; // { value, expiresAt }

async function fibAccessToken() {
  if (fibToken && fibToken.expiresAt > Date.now() + 5000) return fibToken.value;
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: process.env.FIB_CLIENT_ID,
    client_secret: process.env.FIB_CLIENT_SECRET,
  });
  const r = await fetch(`${FIB_BASE}/auth/realms/fib-online-shop/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(FIB_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`FIB auth failed (${r.status})`);
  const data = await r.json();
  fibToken = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 60) * 1000 };
  return fibToken.value;
}

async function fibRequest(method, path, body) {
  const token = await fibAccessToken();
  const r = await fetch(`${FIB_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(FIB_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`FIB ${method} ${path} failed (${r.status})`);
  const text = await r.text();
  return text ? JSON.parse(text) : {};
}

async function fibCreate({ amountIqd, description, callbackUrl }) {
  const data = await fibRequest('POST', '/protected/v1/payments', {
    monetaryValue: { amount: amountIqd.toFixed(2), currency: 'IQD' },
    statusCallbackUrl: callbackUrl || undefined,
    description: String(description || '').slice(0, 50),
  });
  return {
    externalId: data.paymentId,
    details: {
      qrCode: typeof data.qrCode === 'string' && data.qrCode.startsWith('data:image/') ? data.qrCode : null,
      readableCode: data.readableCode || null,
      personalAppLink: data.personalAppLink || null,
      businessAppLink: data.businessAppLink || null,
      corporateAppLink: data.corporateAppLink || null,
      validUntil: data.validUntil || null,
    },
  };
}

/** Maps FIB status to ours: PAID → paid, DECLINED → failed, UNPAID → pending. */
async function fibStatus(externalId) {
  const data = await fibRequest('GET', `/protected/v1/payments/${encodeURIComponent(externalId)}/status`);
  if (data.status === 'PAID') return 'paid';
  if (data.status === 'DECLINED') return 'failed';
  return 'pending';
}

async function fibCancel(externalId) {
  try { await fibRequest('POST', `/protected/v1/payments/${encodeURIComponent(externalId)}/cancel`); } catch (e) { /* already paid/expired */ }
}

/* ------------------------------ Stripe ------------------------------ */
function stripeAmount(amountIqd) {
  const currency = (process.env.STRIPE_CURRENCY || 'usd').toLowerCase();
  if (currency === 'iqd') return { currency, unit: Math.round(amountIqd) };
  const rate = Number(process.env.IQD_PER_USD) || 1310;
  return { currency, unit: Math.max(50, Math.round((amountIqd / rate) * 100)) }; // smallest unit (cents)
}

async function stripeRequest(method, path, params) {
  const r = await fetch(`https://api.stripe.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: params ? new URLSearchParams(params) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`Stripe: ${(data.error && data.error.message) || r.status}`);
  return data;
}

async function stripeCreate({ amountIqd, description, orderId, paymentId, returnBase }) {
  const { currency, unit } = stripeAmount(amountIqd);
  const session = await stripeRequest('POST', '/checkout/sessions', {
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': currency,
    'line_items[0][price_data][unit_amount]': String(unit),
    'line_items[0][price_data][product_data][name]': String(description || 'Diari Box').slice(0, 200),
    client_reference_id: orderId,
    'metadata[order_id]': orderId,
    'metadata[payment_id]': paymentId,
    success_url: `${returnBase}/api/payments/stripe/return?pid=${encodeURIComponent(paymentId)}`,
    cancel_url: `${returnBase}/?payment=canceled`,
  });
  return { externalId: session.id, details: { checkoutUrl: session.url, currency, unitAmount: unit } };
}

async function stripeStatus(externalId) {
  const s = await stripeRequest('GET', `/checkout/sessions/${encodeURIComponent(externalId)}`);
  if (s.payment_status === 'paid' || s.payment_status === 'no_payment_required') return 'paid';
  if (s.status === 'expired') return 'failed';
  return 'pending';
}

/* ------------------------------ dispatch ------------------------------ */
async function createPayment(method, args) {
  if (method === 'fib') return fibCreate(args);
  if (method === 'stripe') return stripeCreate(args);
  if (method === 'test') return { externalId: null, details: {} };
  throw new Error(`unsupported method ${method}`);
}

async function checkStatus(payment) {
  if (payment.provider === 'fib') return fibStatus(payment.external_id);
  if (payment.provider === 'stripe') return stripeStatus(payment.external_id);
  return payment.status;
}

async function cancelPayment(payment) {
  if (payment.provider === 'fib' && payment.external_id) await fibCancel(payment.external_id);
}

module.exports = { enabledMethods, isEnabled, createPayment, checkStatus, cancelPayment, stripeAmount };
