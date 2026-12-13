// Accounts: usernames, password hashing, login rate limiting, the admin
// account, and deleting accounts that have been inactive for too long.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';
import { db } from './db.js';

const scrypt = promisify(crypto.scrypt);
const DAY = 24 * 3600 * 1000;

// ---- Usernames ----
// 3 to 20 characters: letters, digits, dot and underscore. Case is kept for
// display, but "Shahez" and "shahez" are the same username.
export const USERNAME_RULES = 'Usernames are 3 to 20 letters, numbers, dots or underscores.';
export function normalizeUsername(input) {
  if (typeof input !== 'string') return null;
  const u = input.trim().replace(/^@/, '');
  return /^[A-Za-z0-9_.]{3,20}$/.test(u) ? { username: u, key: u.toLowerCase() } : null;
}

export const PASSWORD_RULES = 'Passwords need at least 8 characters.';
export const validPassword = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 200;

// ---- Password hashing (scrypt, salted, stored as scrypt$N$r$p$salt$hash) ----
const N = 16384, R = 8, P = 1, KEYLEN = 32;
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt' || typeof password !== 'string') return false;
  const [, n, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, 'base64');
  const got = await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return crypto.timingSafeEqual(got, expected);
}
// Used when the username doesn't exist, so a wrong username takes as long as a wrong password.
const DUMMY_HASH = await hashPassword(crypto.randomBytes(16).toString('hex'));
export const burnTime = (password) => verifyPassword(String(password || ''), DUMMY_HASH);

// ---- Rate limiting (in memory, per server process) ----
export function createLimiter({ max, windowMs }) {
  const hits = new Map(); // key -> { count, resetAt }
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, windowMs);
  sweep.unref();
  return {
    // Seconds to wait, or 0 if the key may try again.
    blocked(key) {
      const h = hits.get(key);
      if (!h || h.resetAt <= Date.now()) return 0;
      return h.count >= max ? Math.ceil((h.resetAt - Date.now()) / 1000) : 0;
    },
    hit(key) {
      const now = Date.now();
      const h = hits.get(key);
      if (!h || h.resetAt <= now) hits.set(key, { count: 1, resetAt: now + windowMs });
      else h.count++;
    },
    reset(key) { hits.delete(key); },
  };
}

// ---- Reserved usernames ----
// A deleted account's username is kept back: nobody can sign up with it, and
// only the admin can give it to someone again.
export async function isReserved(key) {
  return !!(await db.get('SELECT username_key FROM reserved_usernames WHERE username_key = ?', key));
}
async function reserve(user, reason) {
  await db.run('DELETE FROM reserved_usernames WHERE username_key = ?', user.username_key);
  await db.run('INSERT INTO reserved_usernames (username_key, username, reason, reserved_at) VALUES (?, ?, ?, ?)',
    user.username_key, user.username, reason, Date.now());
}

// Permanently deletes an account and its push tokens, and reserves the username.
export async function deleteAccount(user, reason) {
  await db.run('DELETE FROM push_tokens WHERE user_id = ?', user.id);
  await db.run('DELETE FROM devices WHERE user_id = ?', user.id);
  await db.run('DELETE FROM outbox WHERE user_id = ?', user.id);
  await db.run('DELETE FROM users WHERE id = ?', user.id);
  await reserve(user, reason);
}

export async function createAccount({ username, key, password, name = '', isAdmin = false }) {
  const id = crypto.randomUUID();
  const now = Date.now();
  await db.run(
    'INSERT INTO users (id, username, username_key, password_hash, is_admin, name, created_at, last_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, username, key, await hashPassword(password), isAdmin ? 1 : 0, String(name).trim().slice(0, 50), now, now,
  );
  await db.run('DELETE FROM reserved_usernames WHERE username_key = ?', key);
  return db.get('SELECT * FROM users WHERE id = ?', id);
}

// ---- Activity ----
// "Active" means signing in, opening the app, or using it while signed in.
// Saved at most once a minute per user to keep database writes low.
const lastTouch = new Map();
export async function touch(userId) {
  const now = Date.now();
  if (now - (lastTouch.get(userId) || 0) < 60_000) return;
  lastTouch.set(userId, now);
  await db.run('UPDATE users SET last_active = ? WHERE id = ?', now, userId);
}
export const forgetTouch = (userId) => lastTouch.delete(userId);

// ---- Inactive account cleanup ----
export const inactiveCutoff = (now = Date.now()) => now - config.inactiveDays * DAY;

export async function deleteInactiveAccounts({ now = Date.now(), onDeleted = () => {} } = {}) {
  const stale = await db.all('SELECT * FROM users WHERE is_admin = 0 AND last_active < ?', inactiveCutoff(now));
  for (const user of stale) {
    await deleteAccount(user, 'inactive');
    forgetTouch(user.id);
    onDeleted(user.id);
  }
  if (stale.length) console.log(`[accounts] deleted ${stale.length} account(s) inactive for more than ${config.inactiveDays} days`);
  return stale.map((u) => u.username);
}

export function scheduleCleanup(opts) {
  const run = () => deleteInactiveAccounts(opts).catch((e) => console.error('[accounts] cleanup failed', e));
  run();
  const timer = setInterval(run, 3600 * 1000); // hourly
  timer.unref();
  return timer;
}

// ---- Admin account, from ADMIN_USERNAME / ADMIN_PASSWORD ----
// The environment is the source of truth: if the account exists it is made
// admin and its password set to ADMIN_PASSWORD; otherwise it is created.
export async function seedAdmin() {
  const { username: rawName, password } = config.admin;
  if (!rawName || !password) {
    console.warn('[accounts] ADMIN_USERNAME / ADMIN_PASSWORD not set: there is no admin account.');
    return null;
  }
  const u = normalizeUsername(rawName);
  if (!u) throw new Error(`ADMIN_USERNAME is not a valid username. ${USERNAME_RULES}`);
  if (!validPassword(password)) throw new Error(`ADMIN_PASSWORD is too short. ${PASSWORD_RULES}`);
  const existing = await db.get('SELECT * FROM users WHERE username_key = ?', u.key);
  if (!existing) return createAccount({ ...u, password, name: u.username, isAdmin: true });
  if (!existing.is_admin) await db.run('UPDATE users SET is_admin = 1 WHERE id = ?', existing.id);
  if (!(await verifyPassword(password, existing.password_hash))) {
    await db.run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', await hashPassword(password), existing.id);
  }
  return db.get('SELECT * FROM users WHERE id = ?', existing.id);
}
