// Database (accounts, reserved usernames, push tokens, device ids and server keys only; chats and files are never stored):
// SQLite on local disk by default, or Postgres when DATABASE_URL is
// set (for free hosts like Render whose disk is wiped on restart, e.g. with a
// free Supabase or Neon database). Queries are written once with `?`
// placeholders and portable SQL, and both backends share one async API.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  username_key TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  about TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  created_at BIGINT NOT NULL,
  last_active BIGINT NOT NULL,
  last_seen BIGINT
);
CREATE TABLE IF NOT EXISTS push_tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  last_seen BIGINT NOT NULL,
  PRIMARY KEY (user_id, device_id)
);
CREATE TABLE IF NOT EXISTS outbox (
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  seq BIGINT NOT NULL,
  event TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, device_id, seq)
);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reserved_usernames (
  username_key TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  reason TEXT NOT NULL,
  reserved_at BIGINT NOT NULL
);
`;

// Accounts used to be phone numbers with no password. Those can't be carried
// over to username + password, so an old database is reset once: the old
// accounts, push tokens and the tables older versions kept (messages, login
// codes) are dropped and everyone signs up again. The children go first, since
// they point at users and would otherwise block dropping it.
const LEGACY_TABLES = ['push_tokens', 'messages', 'otps', 'users'];
const LEGACY_DROP = LEGACY_TABLES.map((t) => `DROP TABLE IF EXISTS ${t};`).join(' ');
async function isLegacy(probe) {
  try { await probe('SELECT phone FROM users LIMIT 1'); return true; } catch { return false; }
}
function warnReset() {
  console.warn('[db] found phone-number accounts from an older version: removed them. Everyone signs up again with a username and password.');
}

async function sqliteBackend() {
  const { DatabaseSync } = await import('node:sqlite');
  fs.mkdirSync(config.dataDir, { recursive: true });
  const d = new DatabaseSync(process.env.DB_PATH || path.join(config.dataDir, 'natter.db'));
  d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  if (await isLegacy(async (q) => d.prepare(q).get())) { d.exec(LEGACY_DROP); warnReset(); }
  d.exec(SCHEMA);
  const plain = (r) => (r ? { ...r } : r);
  return {
    kind: 'sqlite',
    get: async (sql, ...p) => plain(d.prepare(sql).get(...p)),
    all: async (sql, ...p) => d.prepare(sql).all(...p).map(plain),
    run: async (sql, ...p) => { d.prepare(sql).run(...p); },
  };
}

async function postgresBackend(url) {
  const pg = (await import('pg')).default;
  pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v))); // BIGINT -> number
  const pool = new pg.Pool({
    connectionString: url, max: 5,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
  });
  // Keep Natter's tables in their own schema, so it can share a database
  // (e.g. an existing Supabase project) without touching other tables.
  const schema = (process.env.DB_SCHEMA || 'natter').replace(/[^a-z0-9_]/gi, '');
  // Supabase's "Transaction pooler" (port 6543) hands each statement to any
  // database connection, so a SET search_path made once doesn't stick and
  // queries could land in another schema. There, pin every query in a short
  // transaction with SET LOCAL. The "Session pooler" (port 5432) keeps it.
  const perQuery = /:6543(\/|$|\?)/.test(url) || process.env.DB_POOL_MODE === 'transaction';
  async function query(sql, params) {
    const client = await pool.connect();
    try {
      if (perQuery) {
        await client.query('BEGIN');
        try {
          await client.query(`SET LOCAL search_path TO "${schema}"`);
          const r = await client.query(sql, params);
          await client.query('COMMIT');
          return r;
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        }
      }
      if (!client.natterReady) {
        await client.query(`SET search_path TO "${schema}"`);
        client.natterReady = true;
      }
      return await client.query(sql, params);
    } finally {
      client.release();
    }
  }
  await pool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  // Only ever looks at (and resets) pingd's own schema, never another app's tables.
  const legacy = await pool.query(
    "SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'users' AND column_name = 'phone'", [schema],
  );
  if (legacy.rowCount) {
    await pool.query(LEGACY_TABLES.map((t) => `DROP TABLE IF EXISTS "${schema}".${t} CASCADE;`).join(' '));
    warnReset();
  }
  await query(SCHEMA);
  const conv = (sql) => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
  return {
    kind: 'postgres',
    get: async (sql, ...p) => (await query(conv(sql), p)).rows[0],
    all: async (sql, ...p) => (await query(conv(sql), p)).rows,
    run: async (sql, ...p) => { await query(conv(sql), p); },
  };
}

export const db = process.env.DATABASE_URL ? await postgresBackend(process.env.DATABASE_URL) : await sqliteBackend();
console.log(`[db] using ${db.kind}`);
// Hosts like Render wipe the server's disk on every deploy and restart, so a
// SQLite file there loses every account. Say so loudly.
export const dbWarning = db.kind === 'sqlite' && (process.env.RENDER || process.env.NODE_ENV === 'production')
  ? 'DATABASE_URL is not set, so accounts are kept in a file that this host deletes on every deploy or restart. Set DATABASE_URL to your Supabase connection string.'
  : null;
if (dbWarning) console.error(`[db] WARNING: ${dbWarning}`);

export const chatIdFor = (a, b) => [a, b].sort().join(':');

export function rowToMessage(r) {
  if (!r) return null;
  return {
    id: r.id, chatId: r.chat_id, from: r.sender_id, to: r.recipient_id, type: r.type, body: r.body,
    meta: r.meta ? JSON.parse(r.meta) : null,
    createdAt: r.created_at, deliveredAt: r.delivered_at, readAt: r.read_at,
  };
}

export function rowToUser(r) {
  if (!r) return null;
  return { id: r.id, username: r.username, name: r.name, about: r.about, avatarUrl: r.avatar_url, lastSeen: r.last_seen };
}

export const getUser = async (id) => rowToUser(await db.get('SELECT * FROM users WHERE id = ?', id));
