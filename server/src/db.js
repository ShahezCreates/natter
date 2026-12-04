import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(config.dataDir, { recursive: true });
export const db = new DatabaseSync(process.env.DB_PATH || path.join(config.dataDir, 'natter.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  about TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  created_at INTEGER NOT NULL,
  last_seen INTEGER
);
CREATE TABLE IF NOT EXISTS otps (
  phone TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  sender_id TEXT NOT NULL REFERENCES users(id),
  recipient_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,            -- text | sticker | image | video | audio | file | call
  body TEXT NOT NULL DEFAULT '',
  meta TEXT,                     -- JSON: file info, sticker id, call info
  created_at INTEGER NOT NULL,
  delivered_at INTEGER,
  read_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_recipient ON messages(recipient_id, read_at);
`);

export const chatIdFor = (a, b) => [a, b].sort().join(':');

export function rowToMessage(r) {
  if (!r) return null;
  return {
    id: r.id,
    chatId: r.chat_id,
    from: r.sender_id,
    to: r.recipient_id,
    type: r.type,
    body: r.body,
    meta: r.meta ? JSON.parse(r.meta) : null,
    createdAt: r.created_at,
    deliveredAt: r.delivered_at,
    readAt: r.read_at,
  };
}

export function rowToUser(r) {
  if (!r) return null;
  return { id: r.id, phone: r.phone, name: r.name, about: r.about, avatarUrl: r.avatar_url, lastSeen: r.last_seen };
}
