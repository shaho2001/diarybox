CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  role TEXT NOT NULL DEFAULT 'customer',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,               -- 'quiz' or 'custom'
  title TEXT NOT NULL,
  details TEXT,
  image_path TEXT,
  price INTEGER DEFAULT 0,
  for_other INTEGER NOT NULL DEFAULT 0,
  recipient_name TEXT,
  recipient_phone TEXT,
  recipient_address TEXT,
  status TEXT NOT NULL DEFAULT 'pending',  -- 'pending' | 'approved' | 'rejected'
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  sender_role TEXT NOT NULL,  -- 'user' or 'admin'
  sender_name TEXT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (order_id) REFERENCES orders(id)
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_order ON messages(order_id);

-- ===================== Phase 3: admin-manageable content =====================

CREATE TABLE IF NOT EXISTS quiz_questions (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL,              -- 'occasion' | 'relation' | 'budget' | 'style' | 'color' | custom
  title TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS quiz_options (
  id TEXT PRIMARY KEY,
  question_id TEXT NOT NULL,
  label TEXT NOT NULL,
  min_price INTEGER,               -- used when question key = 'budget'
  max_price INTEGER,               -- used when question key = 'budget'
  color_hex TEXT,                  -- used when question key = 'style'
  sort_order INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (question_id) REFERENCES quiz_questions(id)
);

CREATE TABLE IF NOT EXISTS box_items (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_label TEXT NOT NULL,        -- display text e.g. "75,000 - 120,000"
  color_hex TEXT NOT NULL DEFAULT '#254235',
  items_json TEXT NOT NULL DEFAULT '[]',  -- JSON array of box_item ids
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS wishlist (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  template_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (template_id) REFERENCES templates(id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_wishlist_user ON wishlist(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_quiz_options_q ON quiz_options(question_id);

-- ===================== Phase 5: community feed (posts) =====================

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  text TEXT,
  image_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS post_reactions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '❤️',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (post_id) REFERENCES posts(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE(post_id, user_id)
);

CREATE TABLE IF NOT EXISTS post_comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (post_id) REFERENCES posts(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS post_saves (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (post_id) REFERENCES posts(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE(post_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id);
CREATE INDEX IF NOT EXISTS idx_post_reactions_post ON post_reactions(post_id);
CREATE INDEX IF NOT EXISTS idx_post_comments_post ON post_comments(post_id);
CREATE INDEX IF NOT EXISTS idx_post_saves_user ON post_saves(user_id);

-- ===================== Phase 7: daily live quiz game =====================

CREATE TABLE IF NOT EXISTS game_questions (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  options_json TEXT NOT NULL,      -- JSON array of option strings
  correct_index INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS game_sessions (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'scheduled',   -- scheduled | live | finished | canceled
  scheduled_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  question_ids_json TEXT NOT NULL DEFAULT '[]', -- snapshot of game_question ids in order
  current_question_idx INTEGER NOT NULL DEFAULT -1,
  question_started_at TEXT,
  question_duration_seconds INTEGER NOT NULL DEFAULT 30,
  discount_percent INTEGER NOT NULL DEFAULT 50,
  winner_user_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS game_participants (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  eliminated INTEGER NOT NULL DEFAULT 0,
  eliminated_at_question INTEGER,
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (session_id) REFERENCES game_sessions(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  UNIQUE(session_id, user_id)
);

CREATE TABLE IF NOT EXISTS game_answers (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  question_idx INTEGER NOT NULL,
  option_idx INTEGER,
  correct INTEGER NOT NULL DEFAULT 0,
  answered_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (session_id) REFERENCES game_sessions(id),
  UNIQUE(session_id, user_id, question_idx)
);

CREATE TABLE IF NOT EXISTS game_discount_codes (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  percent INTEGER NOT NULL DEFAULT 50,
  used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (session_id) REFERENCES game_sessions(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS game_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  daily_time TEXT NOT NULL DEFAULT '20:00',        -- HH:MM, server local time
  question_duration_seconds INTEGER NOT NULL DEFAULT 30,
  discount_percent INTEGER NOT NULL DEFAULT 50
);

CREATE INDEX IF NOT EXISTS idx_game_participants_session ON game_participants(session_id);
CREATE INDEX IF NOT EXISTS idx_game_answers_session ON game_answers(session_id);

-- ===================== Phase 8: online payments =====================

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,                  -- 'cod' | 'fib' | 'stripe' | 'test'
  status TEXT NOT NULL DEFAULT 'pending',  -- 'pending' | 'paid' | 'failed' | 'canceled'
  amount INTEGER NOT NULL,                 -- always in IQD
  external_id TEXT,                        -- FIB paymentId / Stripe session id
  details_json TEXT,                       -- QR code, readable code, checkout url, ...
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT,
  FOREIGN KEY (order_id) REFERENCES orders(id)
);

CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_external ON payments(external_id);

-- ===================== Phase 9: marketplace (online stores) =====================
-- Any user may open one store. Stores AND products are hidden until an admin approves them.

CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  phone TEXT,
  city TEXT,
  address TEXT,
  logo_path TEXT,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected | suspended
  review_note TEXT,                         -- admin's reason when rejected / suspended
  sponsor_agreed_at TEXT NOT NULL,          -- owner accepted sponsoring daily-game discounts
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT,
  approved_at TEXT,
  FOREIGN KEY (owner_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS store_products (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  price INTEGER NOT NULL,                   -- IQD
  image_path TEXT,
  status TEXT NOT NULL DEFAULT 'pending',   -- pending | approved | rejected
  review_note TEXT,
  active INTEGER NOT NULL DEFAULT 1,        -- owner can hide a product (e.g. out of stock)
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT,
  FOREIGN KEY (store_id) REFERENCES stores(id)
);

-- Store products inside an order (what each store has to hand over for the gift box).
CREATE TABLE IF NOT EXISTS order_store_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  product_id TEXT,
  name TEXT NOT NULL,
  price INTEGER NOT NULL,                   -- price at order time, before any discount
  sponsored INTEGER NOT NULL DEFAULT 0,     -- 1 = covered by this store's game-discount sponsorship
  FOREIGN KEY (order_id) REFERENCES orders(id)
);

CREATE INDEX IF NOT EXISTS idx_stores_status ON stores(status);
CREATE INDEX IF NOT EXISTS idx_store_products_store ON store_products(store_id);
CREATE INDEX IF NOT EXISTS idx_store_products_status ON store_products(status);
CREATE INDEX IF NOT EXISTS idx_order_store_items_order ON order_store_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_store_items_store ON order_store_items(store_id);

-- Phase 10: shop settings (single row)
CREATE TABLE IF NOT EXISTS shop_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  auto_approve_paid INTEGER NOT NULL DEFAULT 1   -- approve paid orders automatically when nothing needs a human
);
INSERT OR IGNORE INTO shop_settings (id) VALUES (1);

-- Phase 11: sign in with Google / Facebook, phone verification over WhatsApp
CREATE TABLE IF NOT EXISTS phone_verifications (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  code_hash TEXT NOT NULL,          -- HMAC of the code, never the code itself
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL
);

-- One-time links for verifying a phone number with the Telegram bot (services/telegramVerify.js)
CREATE TABLE IF NOT EXISTS telegram_links (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tg_user_id INTEGER,               -- the Telegram account that opened the link
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  done_at TEXT,
  phone TEXT,                       -- the number the user typed; the Telegram account must have it
  mismatch_phone TEXT               -- set when the Telegram account sent a different number
);
CREATE INDEX IF NOT EXISTS idx_telegram_links_tg ON telegram_links(tg_user_id);

-- One-time codes that prove a user owns their email address (services/emailVerify.js)
CREATE TABLE IF NOT EXISTS email_verifications (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,          -- HMAC of the code, never the code itself
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL
);
