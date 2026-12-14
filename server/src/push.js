// Firebase Cloud Messaging (HTTP v1) so the Android app rings for calls and
// shows messages while it is closed. Configure with FIREBASE_SERVICE_ACCOUNT:
// either the service account JSON itself or a path to the file.
import fs from 'node:fs';
import jwt from 'jsonwebtoken';
import webpush from 'web-push';
import { db } from './db.js';

let account = null;
try {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) account = JSON.parse(raw.trim().startsWith('{') ? raw : fs.readFileSync(raw, 'utf8'));
} catch (e) {
  console.warn('[push] FIREBASE_SERVICE_ACCOUNT could not be read:', e.message);
}
export const pushEnabled = !!account;
console.log(account ? `[push] Android push on (Firebase project ${account.project_id})` : '[push] Android push off: FIREBASE_SERVICE_ACCOUNT not set');

export async function devicesOf(userId) {
  const rows = await db.all('SELECT platform FROM push_tokens WHERE user_id = ?', userId);
  return { android: rows.filter((r) => r.platform !== 'web').length, web: rows.filter((r) => r.platform === 'web').length };
}

let cached = { token: null, exp: 0 };
async function accessToken() {
  if (cached.token && Date.now() < cached.exp - 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 },
    account.private_key, { algorithm: 'RS256' });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || 'FCM auth failed');
  cached = { token: data.access_token, exp: Date.now() + data.expires_in * 1000 };
  return cached.token;
}

export async function saveToken(userId, token, platform = 'android') {
  await db.run('INSERT INTO push_tokens (token, user_id, platform, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform, updated_at = excluded.updated_at', String(token).slice(0, 4096), userId, platform, Date.now());
}

// ---- Web push (website pop-ups while the tab is in the background or closed) ----
// Standard Web Push with VAPID keys: no Firebase needed. The keys are made once
// and kept in the database (or set WEB_PUSH_PUBLIC_KEY / WEB_PUSH_PRIVATE_KEY).
let vapid = null;
export async function webPushKey() {
  if (vapid) return vapid.publicKey;
  let keys = process.env.WEB_PUSH_PUBLIC_KEY && process.env.WEB_PUSH_PRIVATE_KEY
    ? { publicKey: process.env.WEB_PUSH_PUBLIC_KEY, privateKey: process.env.WEB_PUSH_PRIVATE_KEY } : null;
  if (!keys) {
    const row = await db.get("SELECT value FROM app_settings WHERE key = 'vapid'");
    if (row) keys = JSON.parse(row.value);
    else {
      keys = webpush.generateVAPIDKeys();
      await db.run("INSERT INTO app_settings (key, value) VALUES ('vapid', ?) ON CONFLICT (key) DO NOTHING", JSON.stringify(keys));
      keys = JSON.parse((await db.get("SELECT value FROM app_settings WHERE key = 'vapid'")).value); // another server may have won
    }
  }
  vapid = keys;
  return vapid.publicKey;
}

async function sendWeb(token, payload, ttlSeconds) {
  await webPushKey();
  try {
    await webpush.sendNotification(JSON.parse(token), JSON.stringify(payload), {
      TTL: ttlSeconds, urgency: 'high',
      vapidDetails: { subject: 'mailto:noreply@pingd.app', publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    });
  } catch (e) {
    // The browser unsubscribed or the subscription expired.
    if (e.statusCode === 404 || e.statusCode === 410 || e instanceof SyntaxError) await db.run('DELETE FROM push_tokens WHERE token = ?', token);
    else console.warn('[push] web push failed:', e.statusCode || e.message);
    return { ok: false, error: String(e.statusCode || e.message) };
  }
  return { ok: true };
}

export async function dropToken(userId, token) {
  await db.run('DELETE FROM push_tokens WHERE user_id = ? AND token = ?', userId, String(token));
}

// Sends a data-only, high-priority message. The Android app draws the
// notification itself, so a call can ring like a phone call (full screen,
// Answer and Decline, rings until answered) and messages stack per chat.
// data.kind: 'call' | 'call_end' | 'missed' | 'message'
export async function pushTo(userId, { ttlSeconds = 3600, ...data }) {
  const rows = await db.all('SELECT token, platform FROM push_tokens WHERE user_id = ?', userId);
  if (!rows.length) return;
  // "from" (and message_type, google.*, gcm.*) are reserved by Firebase, which
  // refuses the whole message with "Invalid data payload key". The sender goes as "peer".
  const { from, ...rest } = data;
  const payload = Object.fromEntries(Object.entries({ ...rest, peer: from, sentAt: Date.now() })
    .filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v).slice(0, 1000)]));
  const web = rows.filter((r) => r.platform === 'web').map((r) => r.token);
  const android = account ? rows.filter((r) => r.platform !== 'web').map((r) => r.token) : [];
  const [webResults, androidResults] = await Promise.all([
    Promise.all(web.map((token) => sendWeb(token, payload, ttlSeconds).catch((e) => ({ ok: false, error: e.message })))),
    android.length ? sendAndroid(android, payload, ttlSeconds) : [],
  ]);
  return { web: webResults, android: androidResults };
}

async function sendAndroid(tokens, payload, ttlSeconds) {
  try {
    const auth = await accessToken();
    return await Promise.all(tokens.map(async (token) => {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: { token, data: payload, android: { priority: 'HIGH', ttl: `${ttlSeconds}s` } } }),
      });
      if (res.ok) return { ok: true };
      const err = await res.json().catch(() => ({}));
      // The phone's token is dead (app reinstalled, data cleared): forget it.
      // A 400 for a bad payload must not delete good tokens, so only a token error counts.
      const text = JSON.stringify(err);
      if (res.status === 404 || /UNREGISTERED|NotRegistered|registration token is not a valid/i.test(text)) {
        await db.run('DELETE FROM push_tokens WHERE token = ?', token);
        return { ok: false, gone: true, error: `${res.status} ${err?.error?.message || ''}`.trim() };
      }
      console.warn('[push] FCM refused:', res.status, err?.error?.message || '');
      return { ok: false, error: `${res.status} ${err?.error?.message || ''}`.trim() };
    }));
  } catch (e) {
    console.warn('[push] send failed:', e.message);
    return tokens.map(() => ({ ok: false, error: e.message }));
  }
}
