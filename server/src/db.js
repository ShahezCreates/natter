// Database: SQLite on local disk by default, or Postgres when DATABASE_URL is
// set (for free hosts like Render whose disk is wiped on restart, e.g. with a
// free Supabase or Neon database). Queries are written once with `?`
// placeholders and portable SQL, and both backends share one async API.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  about TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  created_at BIGINT NOT NULL,
  last_seen BIGINT
);
CREATE TABLE IF NOT EXISTS otps (
  phone TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  sender_id TEXT NOT NULL REFERENCES users(id),
  recipient_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  meta TEXT,
  created_at BIGINT NOT NULL,
  delivered_at BIGINT,
  read_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_recipient ON messages(recipient_id, read_at);
CREATE TABLE IF NOT EXISTS push_tokens (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  platform TEXT NOT NULL,
  updated_at BIGINT NOT NULL
);
`;

async function sqliteBackend() {
  const { DatabaseSync } = await import('node:sqlite');
  fs.mkdirSync(config.dataDir, { recursive: true });
  const d = new DatabaseSync(process.env.DB_PATH || path.join(config.dataDir, 'natter.db'));
  d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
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
  async function query(sql, params) {
    const client = await pool.connect();
    try {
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
  return { id: r.id, phone: r.phone, name: r.name, about: r.about, avatarUrl: r.avatar_url, lastSeen: r.last_seen };
}

export const getUser = async (id) => rowToUser(await db.get('SELECT * FROM users WHERE id = ?', id));
