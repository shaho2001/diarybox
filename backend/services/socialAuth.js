// Sign in with Google / Facebook. The browser gets a token from the provider; we never trust it
// as-is: each one is checked with the provider (and that it was issued for *our* app) before use.
//   Google   — needs GOOGLE_CLIENT_ID (an OAuth "Web application" client).
//   Facebook — needs FACEBOOK_APP_ID + FACEBOOK_APP_SECRET.
const crypto = require('crypto');

const TIMEOUT_MS = 10000;
const FB_GRAPH = 'https://graph.facebook.com/v21.0';

function googleClientId() { return (process.env.GOOGLE_CLIENT_ID || '').trim() || null; }
function facebookAppId() {
  return process.env.FACEBOOK_APP_ID && process.env.FACEBOOK_APP_SECRET ? process.env.FACEBOOK_APP_ID.trim() : null;
}

async function getJson(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    let body = null;
    try { body = await r.json(); } catch (e) { /* not json */ }
    return { ok: r.ok, status: r.status, body };
  } finally { clearTimeout(t); }
}

class SocialAuthError extends Error {}

/** Returns { providerId, email, emailVerified, name, picture } for a Google ID token. */
async function verifyGoogle(credential) {
  const clientId = googleClientId();
  if (!clientId) throw new SocialAuthError('google_disabled');
  if (typeof credential !== 'string' || credential.length < 20 || credential.length > 4096) throw new SocialAuthError('bad_token');
  const { ok, body } = await getJson(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
  if (!ok || !body) throw new SocialAuthError('bad_token');
  if (body.aud !== clientId) throw new SocialAuthError('wrong_audience');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(body.iss)) throw new SocialAuthError('wrong_issuer');
  if (!body.exp || Number(body.exp) * 1000 < Date.now()) throw new SocialAuthError('expired');
  if (!body.sub) throw new SocialAuthError('bad_token');
  return {
    providerId: String(body.sub),
    email: body.email ? String(body.email).toLowerCase() : null,
    emailVerified: body.email_verified === true || body.email_verified === 'true',
    name: body.name || body.given_name || null,
    picture: body.picture || null,
  };
}

/** Returns { providerId, email, emailVerified, name, picture } for a Facebook user access token. */
async function verifyFacebook(accessToken) {
  const appId = facebookAppId();
  if (!appId) throw new SocialAuthError('facebook_disabled');
  if (typeof accessToken !== 'string' || accessToken.length < 20 || accessToken.length > 4096) throw new SocialAuthError('bad_token');
  const appToken = `${appId}|${process.env.FACEBOOK_APP_SECRET}`;
  const dbg = await getJson(`${FB_GRAPH}/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(appToken)}`);
  const d = dbg.body && dbg.body.data;
  if (!dbg.ok || !d || !d.is_valid) throw new SocialAuthError('bad_token');
  if (String(d.app_id) !== String(appId)) throw new SocialAuthError('wrong_audience');
  const proof = crypto.createHmac('sha256', process.env.FACEBOOK_APP_SECRET).update(accessToken).digest('hex');
  const me = await getJson(`${FB_GRAPH}/me?fields=id,name,email,picture.width(256).height(256)&access_token=${encodeURIComponent(accessToken)}&appsecret_proof=${proof}`);
  if (!me.ok || !me.body || !me.body.id || String(me.body.id) !== String(d.user_id)) throw new SocialAuthError('bad_token');
  const pic = me.body.picture && me.body.picture.data;
  return {
    providerId: String(me.body.id),
    // Facebook only returns an email the person has confirmed with Facebook.
    email: me.body.email ? String(me.body.email).toLowerCase() : null,
    emailVerified: !!me.body.email,
    name: me.body.name || null,
    picture: pic && !pic.is_silhouette ? pic.url : null,
  };
}

module.exports = { googleClientId, facebookAppId, verifyGoogle, verifyFacebook, SocialAuthError };
