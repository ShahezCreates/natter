// The phones and browsers each account uses. Chats live only on devices, so
// every message has to reach each of them, including ones that are closed
// right now. The list is kept in memory and saved in the database (just ids
// and when they were last seen), so a server restart doesn't forget a closed
// phone. A device that hasn't connected for FORGET_DAYS is forgotten.
import { db } from './db.js';

const FORGET_MS = Number(process.env.DEVICE_FORGET_DAYS || 30) * 86_400_000;
const SAVE_EVERY_MS = 3600_000;
const MAX_DEVICES = 10;
const known = new Map(); // userId -> Map(deviceId -> lastSeen)
const save = (p) => p.catch((e) => console.error('[devices]', e.message));

for (const r of await db.all('SELECT user_id, device_id, last_seen FROM devices ORDER BY last_seen').catch(() => [])) {
  if (!known.has(r.user_id)) known.set(r.user_id, new Map());
  known.get(r.user_id).set(r.device_id, Number(r.last_seen));
}

export const cleanDeviceId = (v) => String(v || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'default';

export function touchDevice(userId, deviceId) {
  if (!known.has(userId)) known.set(userId, new Map());
  const devs = known.get(userId);
  const before = devs.get(deviceId);
  const now = Date.now();
  devs.delete(deviceId);
  devs.set(deviceId, now); // most recent last
  if (!before) save(db.run('INSERT INTO devices (user_id, device_id, last_seen) VALUES (?, ?, ?) ON CONFLICT (user_id, device_id) DO UPDATE SET last_seen = excluded.last_seen', userId, deviceId, now));
  else if (now - before > SAVE_EVERY_MS) save(db.run('UPDATE devices SET last_seen = ? WHERE user_id = ? AND device_id = ?', now, userId, deviceId));
  while (devs.size > MAX_DEVICES) forgetDevice(userId, devs.keys().next().value);
}

export function devicesOf(userId) {
  const devs = known.get(userId);
  if (!devs) return [];
  const cutoff = Date.now() - FORGET_MS;
  for (const [id, seen] of devs) if (seen < cutoff) forgetDevice(userId, id);
  return [...devs.keys()];
}

export function forgetDevice(userId, deviceId) {
  known.get(userId)?.delete(deviceId);
  save(db.run('DELETE FROM devices WHERE user_id = ? AND device_id = ?', userId, deviceId));
}

export function forgetUser(userId) {
  known.delete(userId);
  save(db.run('DELETE FROM devices WHERE user_id = ?', userId));
}
