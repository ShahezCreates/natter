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

async function login(phone, name) {
  const { data } = await post('/api/auth/request-otp', { phone });
  assert.match(data.devCode, /^\d{6}$/);
  const bad = await post('/api/auth/verify-otp', { phone, code: '000000' === data.devCode ? '111111' : '000000' });
  assert.equal(bad.status, 401);
  const { data: auth } = await post('/api/auth/verify-otp', { phone, code: data.devCode });
  await fetch(base + '/api/me', { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${auth.token}` }, body: JSON.stringify({ name }) });
  const socket = connect(base, { auth: { token: auth.token }, transports: ['websocket'] });
  sockets.push(socket);
  await new Promise((r) => socket.on('connect', r));
  return { ...auth, socket };
}
const once = (s, ev) => new Promise((r) => s.once(ev, r));
const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));

let alice, bob, carol;
test('phone login', async () => {
  alice = await login('+15550000001', 'Alice');
  bob = await login('+15550000002', 'Bob');
  carol = await login('+15550000003', 'Carol');
  const bad = await post('/api/auth/request-otp', { phone: '12345' });
  assert.equal(bad.status, 400);
});

test('chat message, delivery and read receipts', async () => {
  const got = once(bob.socket, 'message:new');
  const { message } = await emit(alice.socket, 'message:send', { to: bob.user.id, type: 'text', body: 'hi bob' });
  assert.ok(message.deliveredAt, 'delivered because bob is online');
  assert.equal((await got).body, 'hi bob');
  const status = once(alice.socket, 'message:status');
  bob.socket.emit('message:read', { chatWith: alice.user.id });
  assert.ok((await status).readAt);
  const chats = await fetch(base + '/api/chats', { headers: { authorization: `Bearer ${bob.token}` } }).then((r) => r.json());
  assert.equal(chats[0].user.name, 'Alice');
  assert.equal(chats[0].unread, 0);
});

test('reply and delete for everyone', async () => {
  const { message: orig } = await emit(bob.socket, 'message:send', { to: alice.user.id, type: 'text', body: 'original' });
  const { message: reply } = await emit(alice.socket, 'message:send', { to: bob.user.id, type: 'voice', body: '', meta: { url: '/uploads/x.webm', duration: 3 }, replyToId: orig.id });
  assert.equal(reply.meta.replyTo.preview, 'original');
  assert.equal((await emit(bob.socket, 'message:delete', { id: reply.id })).error, 'Cannot delete this message');
  const upd = once(bob.socket, 'message:update');
  assert.ok((await emit(alice.socket, 'message:delete', { id: reply.id })).ok);
  const u = await upd;
  assert.equal(u.type, 'deleted');
  assert.equal(u.meta, null);
});

test('call waiting: caller never gets busy, callee gets a waiting alert', async () => {
  // Alice calls Bob, Bob answers.
  const incoming1 = once(bob.socket, 'call:incoming');
  const { callId: c1 } = await emit(alice.socket, 'call:invite', { to: bob.user.id, media: 'video' });
  assert.equal((await incoming1).waiting, false);
  const accepted = once(alice.socket, 'call:accepted');
  assert.ok((await emit(bob.socket, 'call:accept', { callId: c1 })).ok);
  await accepted;

  // Signals are relayed between the two parties.
  const sig = once(bob.socket, 'call:signal');
  alice.socket.emit('call:signal', { callId: c1, data: { sdp: 'x' } });
  assert.deepEqual((await sig).data, { sdp: 'x' });

  // Carol calls Bob while he is on the call: she hears ringing, he sees call waiting.
  const ringing = once(carol.socket, 'call:ringing');
  const incoming2 = once(bob.socket, 'call:incoming');
  let busy = false;
  carol.socket.on('call:ended', (e) => { if (e.reason === 'busy') busy = true; });
  const { callId: c2 } = await emit(carol.socket, 'call:invite', { to: bob.user.id, media: 'audio' });
  await ringing;
  const waitingCall = await incoming2;
  assert.equal(waitingCall.waiting, true);
  assert.equal(waitingCall.peer.name, 'Carol');

  // Bob holds Alice and answers Carol.
  const held = once(alice.socket, 'call:hold');
  bob.socket.emit('call:hold', { callId: c1, held: true });
  assert.equal((await held).held, true);
  assert.ok((await emit(bob.socket, 'call:accept', { callId: c2 })).ok);
  assert.equal(busy, false);

  // Ending calls logs them in the chat.
  const ended = once(alice.socket, 'call:ended');
  bob.socket.emit('call:end', { callId: c1 });
  assert.equal((await ended).reason, 'hangup');
  carol.socket.emit('call:end', { callId: c2 });
});

test('unanswered call times out as missed, never busy', async () => {
  const ended = once(alice.socket, 'call:ended');
  await emit(alice.socket, 'call:invite', { to: carol.user.id, media: 'audio' });
  assert.equal((await ended).reason, 'no-answer');
  const msgs = await fetch(base + `/api/messages/${carol.user.id}`, { headers: { authorization: `Bearer ${alice.token}` } }).then((r) => r.json());
  assert.equal(msgs.at(-1).type, 'call');
  assert.equal(msgs.at(-1).meta.status, 'missed');
});
