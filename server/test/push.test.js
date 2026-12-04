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
process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({
  project_id: 'demo', client_email: 'svc@demo.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
});

// Intercept calls to Google; let local requests through.
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (String(url).startsWith('https://oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
  if (String(url).startsWith('https://fcm.googleapis.com')) { sent.push(JSON.parse(opts.body).message); return new Response('{}'); }
  return realFetch(url, opts);
};

const { createApp } = await import('../src/app.js');
const { createRealtime } = await import('../src/realtime.js');
let rt;
const server = http.createServer(createApp({ isOnline: (id) => rt?.isOnline(id) }));
rt = createRealtime(server);
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;
after(() => rt.io.close());

const post = (u, body, token) => realFetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) }).then((r) => r.json());
async function login(phone) {
  const { devCode } = await post('/api/auth/request-otp', { phone });
  return post('/api/auth/verify-otp', { phone, code: devCode });
}

test('closed app gets a ringing push for calls and a push for messages', async () => {
  const a = await login('+15551110001');
  const b = await login('+15551110002');
  assert.ok((await post('/api/push/register', { token: 'device-b' }, b.token)).ok);
  const sa = connect(base, { auth: { token: a.token }, transports: ['websocket'] });
  await new Promise((r) => sa.on('connect', r));
  // Bob has no open connection: the app is closed.
  await new Promise((r) => sa.emit('message:send', { to: b.user.id, type: 'text', body: 'you there?' }, r));
  const { callId } = await new Promise((r) => sa.emit('call:invite', { to: b.user.id, media: 'video' }, r));
  await new Promise((r) => setTimeout(r, 100));
  sa.emit('call:end', { callId });
  await new Promise((r) => setTimeout(r, 100));
  sa.close();

  assert.equal(sent.length, 3);
  assert.equal(sent[0].android.notification.body, 'you there?');
  assert.equal(sent[1].android.notification.channel_id, 'calls');
  assert.equal(sent[1].android.notification.sound, 'ringtone.wav');
  assert.equal(sent[1].data.callId, callId);
  assert.equal(sent[2].android.notification.tag, `call-${callId}`); // replaces the ringing one
  assert.match(sent[2].android.notification.body, /Missed video call/);
});
