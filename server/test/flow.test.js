import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { io as connect } from 'socket.io-client';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'natter-test-'));
process.env.JWT_SECRET = 'test-secret';
process.env.RING_TIMEOUT_MS = '3000';
const { createApp } = await import('../src/app.js');
const { createRealtime } = await import('../src/realtime.js');
const { db } = await import('../src/db.js');

let server, base, rt;
const sockets = [];
before(async () => {
  server = http.createServer(createApp({ isOnline: (id) => rt?.isOnline(id) }));
  rt = createRealtime(server);
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => { sockets.forEach((s) => s.close()); rt.io.close(); });

const post = (url, body, token) => fetch(base + url, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, data: await r.json() }));

function open(token) {
  const socket = connect(base, { auth: { token }, transports: ['websocket'], forceNew: true });
  sockets.push(socket);
  return new Promise((r) => socket.on('connect', () => r(socket)));
}
async function login(phone, name) {
  const { status, data } = await post('/api/auth/login', { phone });
  assert.equal(status, 200);
  await fetch(base + '/api/me', { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${data.token}` }, body: JSON.stringify({ name }) });
  return { ...data, socket: await open(data.token) };
}
const once = (s, ev) => new Promise((r) => s.once(ev, r));
const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));

let alice, bob, carol;
test('login with just an Indian mobile number', async () => {
  alice = await login('98765 43210', 'Alice');
  assert.equal(alice.user.phone, '+919876543210');
  bob = await login('+91 9123456780', 'Bob');
  carol = await login('09000000001', 'Carol');
  assert.equal(carol.user.phone, '+919000000001');
  const again = await post('/api/auth/login', { phone: '+919876543210' });
  assert.equal(again.data.user.id, alice.user.id, 'same number, same account');
  for (const bad of ['12345', '5123456789', '+14155550123', '98765']) {
    assert.equal((await post('/api/auth/login', { phone: bad })).status, 400, bad);
  }
});

test('messages are relayed, never stored on the server', async () => {
  const got = once(bob.socket, 'message:new');
  const res = await emit(alice.socket, 'message:send', { to: bob.user.id, id: 'm1', type: 'text', body: 'hi bob' });
  assert.ok(res.ok);
  const m = await got;
  assert.equal(m.body, 'hi bob');
  assert.equal(m.id, 'm1');
  // Bob's phone confirms it saved the message: Alice sees "delivered", then "read".
  const delivered = once(alice.socket, 'message:status');
  bob.socket.emit('message:ack', { items: [{ id: 'm1', from: alice.user.id }] });
  assert.ok((await delivered).deliveredAt);
  const read = once(alice.socket, 'message:status');
  bob.socket.emit('message:read', { chatWith: alice.user.id, ids: ['m1'] });
  assert.ok((await read).readAt);
  const tables = (await db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map((t) => t.name);
  assert.deepEqual(tables.sort(), ['push_tokens', 'users']);
});

test('offline phone gets queued messages on reconnect, then the queue is gone', async () => {
  carol.socket.close();
  await new Promise((r) => setTimeout(r, 50));
  await emit(alice.socket, 'message:send', { to: carol.user.id, id: 'q1', type: 'text', body: 'while you were away' });
  await emit(alice.socket, 'message:delete', { id: 'q0', to: carol.user.id });
  const s = connect(base, { auth: { token: carol.token }, transports: ['websocket'], forceNew: true });
  sockets.push(s);
  const batch = await new Promise((r) => s.on('sync', (items, ack) => { ack(); r(items); }));
  assert.deepEqual(batch.map((b) => b.event), ['message:new', 'message:update']);
  assert.equal(batch[0].payload.body, 'while you were away');
  carol.socket = s;
  // Reconnect again: nothing is waiting any more.
  let resent = false;
  const s2 = await open(carol.token);
  s2.on('sync', () => { resent = true; });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(resent, false);
  s2.close();
});

test('files wait on the server only until the recipient downloads them', async () => {
  const form = new FormData();
  form.append('to', bob.user.id);
  form.append('file', new Blob(['photo-bytes'], { type: 'image/jpeg' }), 'pic.jpg');
  const info = await fetch(base + '/api/relay', { method: 'POST', headers: { authorization: `Bearer ${alice.token}` }, body: form }).then((r) => r.json());
  assert.match(info.fileId, /^[0-9a-f]{32}$/);
  const notMine = await fetch(`${base}/api/relay/${info.fileId}`, { headers: { authorization: `Bearer ${carol.token}` } });
  assert.equal(notMine.status, 404, 'only the recipient can collect it');
  const r = await fetch(`${base}/api/relay/${info.fileId}`, { headers: { authorization: `Bearer ${bob.token}` } });
  assert.equal(await r.text(), 'photo-bytes');
  await new Promise((r) => setTimeout(r, 50));
  const gone = await fetch(`${base}/api/relay/${info.fileId}`, { headers: { authorization: `Bearer ${bob.token}` } });
  assert.equal(gone.status, 404, 'deleted after download');
});

test('call waiting: caller never gets busy, callee gets a waiting alert', async () => {
  const incoming1 = once(bob.socket, 'call:incoming');
  const { callId: c1 } = await emit(alice.socket, 'call:invite', { to: bob.user.id, media: 'video' });
  assert.equal((await incoming1).waiting, false);
  const accepted = once(alice.socket, 'call:accepted');
  assert.ok((await emit(bob.socket, 'call:accept', { callId: c1 })).ok);
  await accepted;
  const sig = once(bob.socket, 'call:signal');
  alice.socket.emit('call:signal', { callId: c1, data: { sdp: 'x' } });
  assert.deepEqual((await sig).data, { sdp: 'x' });

  const ringing = once(carol.socket, 'call:ringing');
  const incoming2 = once(bob.socket, 'call:incoming');
  let busy = false;
  carol.socket.on('call:ended', (e) => { if (e.reason === 'busy') busy = true; });
  const { callId: c2 } = await emit(carol.socket, 'call:invite', { to: bob.user.id, media: 'audio' });
  await ringing;
  const waitingCall = await incoming2;
  assert.equal(waitingCall.waiting, true);
  assert.equal(waitingCall.peer.name, 'Carol');
  const held = once(alice.socket, 'call:hold');
  bob.socket.emit('call:hold', { callId: c1, held: true });
  assert.equal((await held).held, true);
  assert.ok((await emit(bob.socket, 'call:accept', { callId: c2 })).ok);
  assert.equal(busy, false);

  const ended = once(alice.socket, 'call:ended');
  const log = once(alice.socket, 'message:new');
  bob.socket.emit('call:end', { callId: c1 });
  assert.equal((await ended).reason, 'hangup');
  assert.equal((await log).type, 'call', 'call log is sent to the phones');
  carol.socket.emit('call:end', { callId: c2 });
});

test('unanswered call times out as missed, never busy', async () => {
  const ended = once(alice.socket, 'call:ended');
  const log = once(alice.socket, 'message:new');
  await emit(alice.socket, 'call:invite', { to: carol.user.id, media: 'audio' });
  assert.equal((await ended).reason, 'no-answer');
  assert.equal((await log).meta.status, 'missed');
});
