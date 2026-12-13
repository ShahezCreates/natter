// Firebase Cloud Messaging (HTTP v1) so the Android app rings for calls and
// shows messages while it is closed. Configure with FIREBASE_SERVICE_ACCOUNT:
// either the service account JSON itself or a path to the file.
import fs from 'node:fs';
import jwt from 'jsonwebtoken';
import { db } from './db.js';

let account = null;
try {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) account = JSON.parse(raw.trim().startsWith('{') ? raw : fs.readFileSync(raw, 'utf8'));
} catch (e) {
  console.warn('[push] FIREBASE_SERVICE_ACCOUNT could not be read:', e.message);
}
export const pushEnabled = !!account;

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

export async function dropToken(userId, token) {
  await db.run('DELETE FROM push_tokens WHERE user_id = ? AND token = ?', userId, String(token));
}

// Sends a data-only, high-priority message. The Android app draws the
// notification itself, so a call can ring like a phone call (full screen,
// Answer and Decline, rings until answered) and messages stack per chat.
// data.kind: 'call' | 'call_end' | 'missed' | 'message'
export async function pushTo(userId, { ttlSeconds = 3600, ...data }) {
  if (!account) return;
  const tokens = (await db.all('SELECT token FROM push_tokens WHERE user_id = ?', userId)).map((r) => r.token);
  if (!tokens.length) return;
  const payload = Object.fromEntries(Object.entries({ ...data, sentAt: Date.now() })
    .filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v).slice(0, 1000)]));
  try {
    const auth = await accessToken();
    await Promise.all(tokens.map(async (token) => {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message: { token, data: payload, android: { priority: 'HIGH', ttl: `${ttlSeconds}s` } } }),
      });
      if (res.status === 404 || res.status === 400) {
        const err = await res.json().catch(() => ({}));
        if (/UNREGISTERED|INVALID_ARGUMENT/.test(JSON.stringify(err))) await db.run('DELETE FROM push_tokens WHERE token = ?', token);
      }
    }));
  } catch (e) {
    console.warn('[push] send failed:', e.message);
  }
}
