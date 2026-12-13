// Messages, receipts and deletions waiting for a device that is closed right
// now. They are kept in the database (not memory) so a server restart or
// redeploy doesn't lose them, and each one is deleted as soon as the device
// confirms it has saved it. Anything not collected within OUTBOX_DAYS is
// deleted too.
import { db } from './db.js';

const KEEP_MS = Number(process.env.OUTBOX_DAYS || 30) * 86_400_000;
const MAX_BATCH = 5000;
let counter = 0;
// Increasing, and unique enough: milliseconds × 1000 + a rolling counter.
const nextSeq = () => Date.now() * 1000 + (counter = (counter + 1) % 1000);
const log = (p) => p.catch((e) => console.error('[outbox]', e.message));

// Returns the row's seq right away, and `saved` once it is in the database.
export function enqueue(userId, deviceId, event, payload) {
  const seq = nextSeq();
  const saved = log(db.run(
    'INSERT INTO outbox (user_id, device_id, seq, event, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    userId, deviceId, seq, event, JSON.stringify(payload), Date.now(),
  ));
  return { seq, saved };
}

// Everything waiting for this device, plus what arrived before the account
// had any device ('*'), oldest first.
export async function pendingFor(userId, deviceId) {
  const rows = await db.all(
    `SELECT device_id, seq, event, payload FROM outbox WHERE user_id = ? AND device_id IN (?, '*') ORDER BY seq LIMIT ${MAX_BATCH}`,
    userId, deviceId,
  );
  return rows.map((r) => ({ key: [r.device_id, Number(r.seq)], event: r.event, payload: JSON.parse(r.payload) }));
}

export async function removeDelivered(userId, keys) {
  for (const [deviceId, seq] of keys) await db.run('DELETE FROM outbox WHERE user_id = ? AND device_id = ? AND seq = ?', userId, deviceId, seq);
}

export const clearDevice = (userId, deviceId) => log(db.run('DELETE FROM outbox WHERE user_id = ? AND device_id = ?', userId, deviceId));
export const clearUser = (userId) => log(db.run('DELETE FROM outbox WHERE user_id = ?', userId));

setInterval(() => log(db.run('DELETE FROM outbox WHERE created_at < ?', Date.now() - KEEP_MS)), 3600_000).unref();
