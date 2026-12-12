// Free phone verification through a Telegram bot (TELEGRAM_BOT_TOKEN from @BotFather).
// The site gives the user a one-time t.me link; the bot then asks for their number with Telegram's
// "share my contact" button. Telegram has already verified that number, and we only accept a contact
// whose user_id is the sender's own account, so nobody can submit someone else's number.
// Updates are read with long polling: it needs no public URL (works locally and on Render), and
// Telegram keeps undelivered updates for 24 h, so a sleeping free instance catches up when it wakes.
const crypto = require('crypto');
const db = require('../db/db');

const LINK_TTL_MS = 15 * 60 * 1000;
const POLL_TIMEOUT_S = 50;
const SHARE_LABEL = '📱 ناردنی ژمارەکەم';

const token = () => process.env.TELEGRAM_BOT_TOKEN || '';
const enabled = () => !!token();

async function tg(method, body, timeoutMs = 15000) {
  const r = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let data = null;
  try { data = await r.json(); } catch (e) { /* ignore */ }
  if (!data || !data.ok) {
    const err = new Error(`Telegram ${method} ${r.status} ${(data && data.description) || ''}`.trim());
    err.status = r.status;
    throw err;
  }
  return data.result;
}

let botUsername = null;
async function username() {
  if (!botUsername) botUsername = (await tg('getMe')).username;
  return botUsername;
}

/** A fresh one-time link for this account. Older unfinished links of the account stop working. */
async function createLink(userId) {
  const name = await username();
  const t = crypto.randomBytes(18).toString('base64url'); // Telegram start parameters allow A-Z a-z 0-9 _ -
  db.prepare('DELETE FROM telegram_links WHERE user_id = ? OR expires_at < ?').run(userId, new Date().toISOString());
  db.prepare('INSERT INTO telegram_links (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(t, userId, new Date(Date.now() + LINK_TTL_MS).toISOString());
  return { token: t, url: `https://t.me/${name}?start=${t}`, bot: name, expiresIn: LINK_TTL_MS / 1000 };
}

/** 'pending' | 'done' | 'expired' for a link of this account. */
function linkStatus(userId, t) {
  const l = db.prepare('SELECT * FROM telegram_links WHERE token = ? AND user_id = ?').get(String(t || ''), userId);
  if (!l) return { state: 'expired' };
  if (l.done_at) return { state: 'done' };
  if (Date.parse(l.expires_at) < Date.now()) return { state: 'expired' };
  return { state: 'pending', opened: !!l.tg_user_id };
}

const reply = (chatId, text, extra = {}) =>
  tg('sendMessage', { chat_id: chatId, text, ...extra }).catch(e => console.error('[telegram] reply failed:', e.message));

/** Handles one update from Telegram. Exported for tests. */
async function handleUpdate(update) {
  const msg = update && update.message;
  if (!msg || !msg.chat || msg.chat.type !== 'private' || !msg.from) return;
  const chatId = msg.chat.id;
  const now = new Date().toISOString();

  if (typeof msg.text === 'string' && msg.text.startsWith('/start')) {
    const t = msg.text.split(/\s+/)[1] || '';
    const link = t && db.prepare('SELECT * FROM telegram_links WHERE token = ? AND done_at IS NULL AND expires_at > ?').get(t, now);
    if (!link) {
      return reply(chatId, 'سڵاو! 👋 ئەمە بۆتی پشتڕاستکردنەوەی دیاری بۆکسە.\n\nئەم بەستەرە بەسەرچووە یان کۆنە. تکایە لە ماڵپەڕی دیاری بۆکس دووبارە دوگمەی «پشتڕاستکردنەوە بە Telegram» دابگرە.');
    }
    // the link now belongs to this Telegram account; a later contact must come from it
    db.prepare('UPDATE telegram_links SET tg_user_id = ? WHERE token = ?').run(msg.from.id, t);
    return reply(chatId,
      `سڵاو ${msg.from.first_name || ''}! 👋\n\nبۆ پشتڕاستکردنەوەی ژمارەی مۆبایلەکەت لە دیاری بۆکس، تەنها دوگمەی «${SHARE_LABEL}» لە خوارەوە دابگرە.`,
      { reply_markup: { keyboard: [[{ text: SHARE_LABEL, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
  }

  if (msg.contact) {
    if (msg.contact.user_id !== msg.from.id) {
      return reply(chatId, `⚠️ تکایە تەنها ژمارەی خۆت بنێرە، بە دوگمەی «${SHARE_LABEL}».`);
    }
    const link = db.prepare('SELECT * FROM telegram_links WHERE tg_user_id = ? AND done_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1').get(msg.from.id, now);
    if (!link) {
      return reply(chatId, 'ئەم داواکارییە بەسەرچووە. تکایە لە ماڵپەڕەکەوە دووبارە دوگمەی Telegram دابگرە.', { reply_markup: { remove_keyboard: true } });
    }
    const { normalizePhone } = require('./phoneVerify');
    const digits = String(msg.contact.phone_number || '').replace(/\D/g, '');
    const phone = normalizePhone('+' + digits);
    if (!phone) return reply(chatId, '⚠️ ئەم ژمارەیە ناناسرێتەوە. تکایە پەیوەندی بە دیاری بۆکسەوە بکە.', { reply_markup: { remove_keyboard: true } });

    let taken = false;
    db.tx(() => {
      taken = !!db.prepare('SELECT id FROM users WHERE phone = ? AND phone_verified_at IS NOT NULL AND id != ?').get(phone, link.user_id);
      if (taken) return;
      db.prepare("UPDATE users SET phone = ?, phone_verified_at = datetime('now') WHERE id = ?").run(phone, link.user_id);
      db.prepare('UPDATE telegram_links SET done_at = ? WHERE token = ?').run(now, link.token);
    });
    if (taken) {
      return reply(chatId, '⚠️ ئەم ژمارەیە پێشتر بۆ هەژمارێکی تری دیاری بۆکس پشتڕاستکراوەتەوە.', { reply_markup: { remove_keyboard: true } });
    }
    return reply(chatId, '✅ ژمارەکەت پشتڕاست کرایەوە!\n\nئێستا بگەڕێوە بۆ دیاری بۆکس، خۆکار بەردەوام دەبیت. 🎁', { reply_markup: { remove_keyboard: true } });
  }

  return reply(chatId, 'ئەم بۆتە تەنها بۆ پشتڕاستکردنەوەی ژمارەی مۆبایلە لە دیاری بۆکس. لە ماڵپەڕەکەوە دوگمەی «پشتڕاستکردنەوە بە Telegram» دابگرە.');
}

/* ---------- long polling ---------- */
let running = false;
async function poll() {
  let offset = 0;
  try { await tg('deleteWebhook', {}); } catch (e) { /* getUpdates reports the real problem */ }
  try { console.log(`[telegram] بۆتی پشتڕاستکردنەوە چالاکە: @${await username()}`); }
  catch (e) { console.error('[telegram] TELEGRAM_BOT_TOKEN کار ناکات:', e.message); }
  let warned409 = false;
  while (running) {
    try {
      const updates = await tg('getUpdates', { offset, timeout: POLL_TIMEOUT_S, allowed_updates: ['message'] }, (POLL_TIMEOUT_S + 10) * 1000);
      warned409 = false;
      for (const u of updates) {
        offset = u.update_id + 1;
        try { await handleUpdate(u); } catch (e) { console.error('[telegram] update failed:', e.message); }
      }
    } catch (e) {
      if (!running) break;
      if (e.status === 409) {
        // another server (e.g. the local one and Render) is reading the same bot
        if (!warned409) console.warn('[telegram] هەمان بۆت لە سێرڤەرێکی تریشدا کاردەکات؛ تەنها یەک سێرڤەر دەتوانێت بیخوێنێتەوە.');
        warned409 = true;
        await new Promise(r => setTimeout(r, 30000));
      } else {
        console.error('[telegram] polling:', e.message);
        await new Promise(r => setTimeout(r, 5000));
      }
    }
  }
}
function startPolling() {
  if (!enabled() || running) return;
  running = true;
  poll();
}
function stopPolling() { running = false; }

module.exports = { enabled, createLink, linkStatus, handleUpdate, startPolling, stopPolling };
