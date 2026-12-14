import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { io as connect } from 'socket.io-client';

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'natter-push-'));
process.env.JWT_SECRET = 'test';
process.env.SIGNUPS_PER_HOUR = '100';
process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({
  project_id: 'demo', client_email: 'svc@demo.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
});

// Intercept calls to Google; let local requests through.
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (String(url).startsWith('https://oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
  if (String(url).startsWith('https://fcm.googleapis.com')) {
    const message = JSON.parse(opts.body).message;
    if (message.token.startsWith('dead-')) return new Response(JSON.stringify({ error: { code: 404, message: 'NotRegistered', status: 'NOT_FOUND' } }), { status: 404 });
    sent.push(message);
    return new Response('{}');
  }
  return realFetch(url, opts);
};

const { createApp } = await import('../src/app.js');
const { createRealtime } = await import('../src/realtime.js');
let rt;
const server = http.createServer(createApp({ isOnline: (id) => rt?.isOnline(id), declineCall: (u, c) => rt?.declineCall(u, c) }));
rt = createRealtime(server);
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;
after(() => rt.io.close());

const post = (u, body, token) => realFetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) }).then((r) => r.json());
const login = (username) => post('/api/auth/signup', { username, password: 'push-test-pass' });

test('closed app gets a ringing push for calls and a push for messages', async () => {
  const a = await login('push_a');
  const b = await login('push_b');
  assert.ok((await post('/api/push/register', { token: 'device-b' }, b.token)).ok);
  const sa = connect(base, { auth: { token: a.token }, transports: ['websocket'] });
  await new Promise((r) => sa.on('connect', r));
  // Bob has no open connection: the app is closed.
  await new Promise((r) => sa.emit('message:send', { to: b.user.id, id: 'p1', type: 'text', body: 'you there?' }, r));
  const { callId } = await new Promise((r) => sa.emit('call:invite', { to: b.user.id, media: 'video' }, r));
  await new Promise((r) => setTimeout(r, 100));
  sa.emit('call:end', { callId });
  await new Promise((r) => setTimeout(r, 100));
  sa.close();

  assert.equal(sent.length, 3);
  for (const m of sent) { assert.equal(m.android.priority, 'HIGH'); assert.equal(m.notification, undefined); assert.equal(m.android.notification, undefined); }
  // Firebase refuses messages with reserved data keys ("from", "message_type", google.*, gcm.*).
  for (const m of sent) for (const k of Object.keys(m.data)) assert.ok(!/^(from|message_type|notification|google\.|gcm\.)/.test(k), `reserved FCM key ${k}`);
  assert.equal(sent[0].data.peer, a.user.id);
  assert.equal(sent[0].data.kind, 'message');
  assert.equal(sent[0].data.body, 'you there?');
  assert.equal(sent[1].data.kind, 'call');
  assert.equal(sent[1].data.media, 'video');
  assert.equal(sent[1].data.callId, callId);
  assert.equal(sent[2].data.kind, 'missed'); // stops the ringing
  assert.equal(sent[2].data.callId, callId);
  assert.match(sent[2].data.body, /Missed video call/);
});

test('declining from the notification ends the call for the caller', async () => {
  sent.length = 0;
  const a = await login('push_c');
  const b = await login('push_d');
  await post('/api/push/register', { token: 'device-d' }, b.token);
  const sa = connect(base, { auth: { token: a.token }, transports: ['websocket'] });
  await new Promise((r) => sa.on('connect', r));
  const ended = new Promise((r) => sa.on('call:ended', r));
  const { callId } = await new Promise((r) => sa.emit('call:invite', { to: b.user.id, media: 'audio' }, r));
  assert.equal((await post(`/api/calls/${callId}/decline`, {}, a.token)).ok, false); // only the callee can
  assert.equal((await post(`/api/calls/${callId}/decline`, {}, b.token)).ok, true);
  assert.equal((await ended).reason, 'declined');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(sent.at(-1).data.kind, 'call_end');
  assert.ok((await post('/api/push/unregister', { token: 'device-d' }, b.token)).ok);
  sa.close();
});

test('website gets a pop-up for each message through Web Push', async () => {
  const { default: webpush } = await import('web-push');
  const webSent = [];
  webpush.sendNotification = async (sub, body, opts) => { webSent.push({ sub, body: JSON.parse(body), opts }); return {}; };
  const a = await login('push_e');
  const b = await login('push_f');
  const { key } = await realFetch(`${base}/api/push/web-key`).then((r) => r.json());
  assert.ok(key.length > 40);
  assert.equal((await realFetch(`${base}/api/push/web-key`).then((r) => r.json())).key, key); // stays the same
  const subscription = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'p', auth: 'a' } };
  assert.equal((await post('/api/push/web-subscribe', { subscription: { endpoint: 'http://x' } }, b.token)).error, 'Bad subscription');
  assert.ok((await post('/api/push/web-subscribe', { subscription }, b.token)).ok);
  const sa = connect(base, { auth: { token: a.token }, transports: ['websocket'] });
  await new Promise((r) => sa.on('connect', r));
  await new Promise((r) => sa.emit('message:send', { to: b.user.id, id: 'w1', type: 'text', body: 'hi web' }, r));
  await new Promise((r) => sa.emit('message:send', { to: b.user.id, id: 'w2', type: 'text', body: 'second' }, r));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(webSent.length, 2);
  assert.equal(webSent[0].sub.endpoint, subscription.endpoint);
  assert.equal(webSent[0].body.kind, 'message');
  assert.equal(webSent[1].body.body, 'second');
  assert.equal(webSent[0].opts.vapidDetails.publicKey, key);
  // Signing out stops them.
  assert.ok((await post('/api/push/unregister', { token: JSON.stringify(subscription) }, b.token)).ok);
  await new Promise((r) => sa.emit('message:send', { to: b.user.id, id: 'w3', type: 'text', body: 'gone' }, r));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(webSent.length, 2);
  sa.close();
});

test('a dead phone token (old install) is removed, and the live one still gets it', async () => {
  const u = await login('push_dead');
  await post('/api/push/register', { token: 'dead-old-install' }, u.token);
  await post('/api/push/register', { token: 'live-install' }, u.token);
  const first = await post('/api/push/test', {}, u.token);
  assert.equal(first.devices.android, 2);
  assert.deepEqual(first.results.android.map((r) => r.ok).sort(), [false, true]);
  assert.ok(first.results.android.find((r) => !r.ok).gone);
  const second = await post('/api/push/test', {}, u.token);
  assert.equal(second.devices.android, 1);
  assert.deepEqual(second.results.android.map((r) => r.ok), [true]);
});
