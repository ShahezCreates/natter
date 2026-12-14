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
process.env.ADMIN_USERNAME = 'Boss';
process.env.SIGNUPS_PER_HOUR = '100';
process.env.ADMIN_PASSWORD = 'admin-test-password';
const { createApp } = await import('../src/app.js');
const { createRealtime } = await import('../src/realtime.js');
const { db } = await import('../src/db.js');
const accounts = await import('../src/accounts.js');

let server, base, rt;
const sockets = [];
before(async () => {
  await accounts.seedAdmin();
  server = http.createServer(createApp({ isOnline: (id) => rt?.isOnline(id), disconnectUser: (id, o) => rt?.disconnectUser(id, o), onProfileChange: (u) => rt?.profileChanged(u) }));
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
const get = (url, token) => fetch(base + url, { headers: { authorization: `Bearer ${token}` } })
  .then(async (r) => ({ status: r.status, data: await r.json() }));
const del = (url, token) => fetch(base + url, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } })
  .then(async (r) => ({ status: r.status, data: await r.json() }));
async function login(username, name) {
  const { status, data } = await post('/api/auth/signup', { username, password: `${username}-secret-pw` });
  assert.equal(status, 201);
  await fetch(base + '/api/me', { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${data.token}` }, body: JSON.stringify({ name }) });
  return { ...data, socket: await open(data.token) };
}
const once = (s, ev) => new Promise((r) => s.once(ev, r));
const emit = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));

let alice, bob, carol;
test('sign up and log in with a username and password', async () => {
  alice = await login('Alice', 'Alice');
  assert.equal(alice.user.username, 'Alice');
  assert.equal(alice.user.phone, undefined);
  bob = await login('bob_1', 'Bob');
  carol = await login('carol.c', 'Carol');

  const again = await post('/api/auth/login', { username: 'alice', password: 'Alice-secret-pw' });
  assert.equal(again.status, 200);
  assert.equal(again.data.user.id, alice.user.id, 'usernames ignore case');
  assert.equal((await post('/api/auth/login', { username: 'Alice', password: 'wrong-password' })).status, 401);
  assert.equal((await post('/api/auth/login', { username: 'nobody_here', password: 'whatever1' })).status, 401);
  assert.equal((await post('/api/auth/signup', { username: 'ALICE', password: 'another-pass' })).status, 409, 'taken');
  for (const bad of ['ab', 'has space', 'way_too_long_username_123', 'émoji', '']) {
    assert.equal((await post('/api/auth/signup', { username: bad, password: 'good-password' })).status, 400, bad);
  }
  assert.equal((await post('/api/auth/signup', { username: 'shortpw', password: '1234567' })).status, 400);

  const row = await db.get('SELECT password_hash FROM users WHERE id = ?', alice.user.id);
  assert.match(row.password_hash, /^scrypt\$/);
  assert.ok(!row.password_hash.includes('Alice-secret-pw'));
});

test('find people by username', async () => {
  const found = await get('/api/users/lookup?username=@BOB_1', alice.token);
  assert.equal(found.status, 200);
  assert.equal(found.data.id, bob.user.id);
  assert.equal((await get('/api/users/lookup?username=ghost_user', alice.token)).status, 404);
});

test('too many wrong passwords are rate limited', async () => {
  await post('/api/auth/signup', { username: 'target', password: 'target-password' });
  let last;
  for (let i = 0; i < 9; i++) last = await post('/api/auth/login', { username: 'target', password: `nope-${i}-pass` });
  assert.equal(last.status, 429);
  assert.equal((await post('/api/auth/login', { username: 'target', password: 'target-password' })).status, 429, 'even the right password waits');
});

test('messages are relayed, and only kept until each device has them', async () => {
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
  assert.deepEqual(tables.sort(), ['app_settings', 'devices', 'outbox', 'push_tokens', 'reserved_usernames', 'users']);
});

test('profile photo: set, seen by friends, removed', async () => {
  const put = (dataUrl, token) => fetch(base + '/api/me/avatar', {
    method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ dataUrl }),
  }).then(async (r) => ({ status: r.status, data: await r.json() }));
  const photo = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg-bytes').toString('base64');
  const pushed = once(bob.socket, 'profile');
  const res = await put(photo, alice.token);
  assert.equal(res.status, 200);
  assert.equal(res.data.avatarUrl, photo);
  const seen = await pushed;
  assert.equal(seen.id, alice.user.id, 'online friends hear about the new photo');
  assert.equal(seen.avatarUrl, photo);
  assert.equal((await get(`/api/users/${alice.user.id}`, bob.token)).data.avatarUrl, photo);
  assert.equal((await put('javascript:alert(1)', alice.token)).status, 400);
  assert.equal((await put('data:image/jpeg;base64,' + 'A'.repeat(250_000), alice.token)).status, 413);
  const removed = await fetch(base + '/api/me/avatar', { method: 'DELETE', headers: { authorization: `Bearer ${alice.token}` } }).then((r) => r.json());
  assert.equal(removed.avatarUrl, null);
});

test('reactions and edits are relayed to the other phone', async () => {
  const reacted = once(bob.socket, 'message:update');
  assert.ok((await emit(alice.socket, 'message:react', { id: 'm1', to: bob.user.id, emoji: '🔥' })).ok);
  assert.deepEqual(await reacted, { id: 'm1', from: alice.user.id, to: bob.user.id, type: 'reaction', emoji: '🔥' });
  const edited = once(bob.socket, 'message:update');
  const ack = await emit(alice.socket, 'message:edit', { id: 'm1', to: bob.user.id, body: 'hi bob!!' });
  assert.ok(ack.ok);
  const e = await edited;
  assert.equal(e.type, 'edited');
  assert.equal(e.body, 'hi bob!!');
  assert.ok(e.editedAt);
  assert.ok((await emit(alice.socket, 'message:edit', { id: 'm1', to: bob.user.id, body: '  ' })).error, 'empty edits are refused');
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

test('admin: list, reset a password, delete, and reallocate a username', async () => {
  assert.equal((await get('/api/admin/users', alice.token)).status, 403, 'not for normal users');
  const { data: boss } = await post('/api/auth/login', { username: 'boss', password: 'admin-test-password' });
  assert.equal(boss.user.isAdmin, true);
  const list = await get('/api/admin/users', boss.token);
  assert.equal(list.status, 200);
  assert.equal(list.data.inactiveDays, 20);
  const carolRow = list.data.users.find((u) => u.username === 'carol.c');
  assert.ok(carolRow.deletesAt > Date.now() + 19 * 86400e3);

  // Reset Carol's password: her old token stops working.
  assert.equal((await post(`/api/admin/users/${carol.user.id}/password`, { password: 'carol-new-pass' }, boss.token)).status, 200);
  assert.equal((await get('/api/me', carol.token)).status, 401);
  assert.equal((await post('/api/auth/login', { username: 'carol.c', password: 'carol-new-pass' })).status, 200);

  // Delete Carol: the username is kept back from sign-up.
  assert.equal((await del(`/api/admin/users/${carol.user.id}`, boss.token)).status, 200);
  assert.equal((await post('/api/auth/login', { username: 'carol.c', password: 'carol-new-pass' })).status, 401);
  const taken = await post('/api/auth/signup', { username: 'Carol.C', password: 'grab-the-name' });
  assert.equal(taken.status, 409);
  assert.match(taken.data.error, /admin/);
  assert.equal((await del(`/api/admin/users/${boss.user.id}`, boss.token)).status, 400, 'admin is never deleted');

  // Only the admin can give it out again.
  const realloc = await post('/api/admin/users', { username: 'carol.c', password: 'welcome-back-1', name: 'Carol' }, boss.token);
  assert.equal(realloc.status, 201);
  assert.equal((await post('/api/auth/login', { username: 'carol.c', password: 'welcome-back-1' })).status, 200);
  assert.equal((await get('/api/admin/users', boss.token)).data.reserved.length, 0);
});

test('accounts inactive for more than 20 days are deleted, admin is kept', async () => {
  const day = 86400e3;
  const { data: dora } = await post('/api/auth/signup', { username: 'dora', password: 'dora-password' });
  await db.run('UPDATE users SET last_active = ? WHERE id = ?', Date.now() - 21 * day, dora.user.id);
  await db.run('UPDATE users SET last_active = ? WHERE id = ?', Date.now() - 19 * day, bob.user.id);
  await db.run("UPDATE users SET last_active = ? WHERE username_key = 'boss'", Date.now() - 400 * day);
  const deleted = await accounts.deleteInactiveAccounts();
  assert.deepEqual(deleted, ['dora']);
  assert.equal((await get('/api/me', dora.token)).status, 401);
  assert.equal((await get('/api/me', bob.token)).status, 200, '19 days is still fine');
  assert.ok(await db.get("SELECT id FROM users WHERE username_key = 'boss'"));
  assert.equal((await post('/api/auth/signup', { username: 'dora', password: 'dora-password' })).status, 409);
});

test('an old phone-number database is reset to the new accounts', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'natter-legacy-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE users (id TEXT PRIMARY KEY, phone TEXT UNIQUE NOT NULL, name TEXT, created_at BIGINT); INSERT INTO users VALUES ('u1', '+919876543210', 'Old', 0);");
  old.close();
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e',
    "const { db } = await import(process.argv[1]); console.log(JSON.stringify(await db.all('SELECT * FROM users')));",
    new URL('../src/db.js', import.meta.url).href], { env: { ...process.env, DB_PATH: file } }).toString();
  assert.match(out, /\[\]\s*$/);
});

test('every device of an account gets messages, even ones that were closed', async () => {
  const dev = (token, deviceId) => {
    const s = connect(base, { auth: { token, deviceId }, transports: ['websocket'], forceNew: true });
    sockets.push(s);
    return s;
  };
  const opened = (s) => new Promise((r) => (s.connected ? r(s) : s.once('connect', () => r(s))));
  const dana = await login('dana', 'Dana');
  const erin = await login('erin', 'Erin');
  // Their first connections were from a device they no longer use.
  for (const u of [dana, erin]) { await new Promise((r) => u.socket.emit('device:leave', r)); u.socket.close(); }
  // Dana uses a phone and the website; Erin uses one phone.
  const danaPhone = await opened(dev(dana.token, 'dana-phone'));
  const danaWeb = await opened(dev(dana.token, 'dana-web'));
  const erinPhone = await opened(dev(erin.token, 'erin-phone'));
  danaPhone.close();
  await new Promise((r) => setTimeout(r, 50));

  // Erin writes while Dana's phone is closed: the website gets it now...
  const live = once(danaWeb, 'message:new');
  await emit(erinPhone, 'message:send', { to: dana.user.id, id: 'md1', type: 'text', body: 'hi dana' });
  assert.equal((await live).body, 'hi dana');
  // ...and Dana answers from the website: Erin gets it, Dana's phone will too.
  const toErin = once(erinPhone, 'message:new');
  await emit(danaWeb, 'message:send', { to: erin.user.id, id: 'md2', type: 'text', body: 'hey erin' });
  assert.equal((await toErin).body, 'hey erin');

  // Dana's phone opens again and catches up on both messages.
  const phone2 = dev(dana.token, 'dana-phone');
  const batch = await new Promise((r) => phone2.on('sync', (items, ack) => { ack(); r(items); }));
  assert.deepEqual(batch.filter((b) => b.event === 'message:new').map((b) => b.payload.id), ['md1', 'md2']);
  await opened(phone2);

  // A photo Erin sends waits until both of Dana's devices have it, and Dana's
  // other device can fetch the photos Dana sends too.
  const form = new FormData();
  form.append('to', dana.user.id);
  form.append('file', new Blob(['pic'], { type: 'image/jpeg' }), 'p.jpg');
  const info = await fetch(base + '/api/relay', { method: 'POST', headers: { authorization: `Bearer ${erin.token}`, 'x-device-id': 'erin-phone' }, body: form }).then((r) => r.json());
  const fetchAs = (token, deviceId) => fetch(`${base}/api/relay/${info.fileId}`, { headers: { authorization: `Bearer ${token}`, 'x-device-id': deviceId } });
  assert.equal(await (await fetchAs(dana.token, 'dana-web')).text(), 'pic');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(await (await fetchAs(dana.token, 'dana-phone')).text(), 'pic', 'still there for the second device');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await fetchAs(dana.token, 'dana-phone')).status, 404, 'gone once every device has it');

  // Logging out on a device stops the server holding messages for it.
  await new Promise((r) => phone2.emit('device:leave', r));
  phone2.close();
  await emit(erinPhone, 'message:send', { to: dana.user.id, id: 'md3', type: 'text', body: 'bye' });
  const again = dev(dana.token, 'dana-phone');
  let synced = false;
  again.on('sync', () => { synced = true; });
  await opened(again);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(synced, false);
});

test('messages for a closed tab are kept in the database until it confirms them', async () => {
  const dev = (token, deviceId) => {
    const s = connect(base, { auth: { token, deviceId }, transports: ['websocket'], forceNew: true });
    sockets.push(s);
    return s;
  };
  const opened = (s) => new Promise((r) => (s.connected ? r(s) : s.once('connect', () => r(s))));
  const fay = await login('fay', 'Fay');
  const gus = await login('gus', 'Gus');
  for (const u of [fay, gus]) { await new Promise((r) => u.socket.emit('device:leave', r)); u.socket.close(); }
  const gusPhone = await opened(dev(gus.token, 'gus-phone'));
  const fayTab = await opened(dev(fay.token, 'fay-tab'));
  fayTab.close(); // Ctrl+W
  await new Promise((r) => setTimeout(r, 50));
  await emit(gusPhone, 'message:send', { to: fay.user.id, id: 'o1', type: 'text', body: 'did you have lunch?' });
  await new Promise((r) => setTimeout(r, 50));
  const waiting = await db.all('SELECT device_id, event FROM outbox WHERE user_id = ?', fay.user.id);
  assert.deepEqual(waiting, [{ device_id: 'fay-tab', event: 'message:new' }], 'saved in the database, so a restart keeps it');

  // A tab that gets a message live but never confirms it (connection died
  // before saving) gets it again on the next connect.
  const tab2 = dev(fay.token, 'fay-tab');
  const first = await new Promise((r) => tab2.once('sync', (items, ack) => { ack(); r(items); }));
  assert.equal(first[0].payload.body, 'did you have lunch?');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await db.all('SELECT * FROM outbox WHERE user_id = ?', fay.user.id)).length, 0, 'gone once confirmed');

  const live = new Promise((r) => tab2.once('message:new', (m) => r(m))); // no ack
  await emit(gusPhone, 'message:send', { to: fay.user.id, id: 'o2', type: 'text', body: 'breakfast' });
  assert.equal((await live).id, 'o2');
  tab2.close();
  const tab3 = dev(fay.token, 'fay-tab');
  const again = await new Promise((r) => tab3.once('sync', (items, ack) => { ack(); r(items); }));
  assert.deepEqual(again.map((i) => i.payload.id), ['o2']);

  // Confirmed live messages are not sent again.
  await opened(tab3);
  const live2 = new Promise((r) => tab3.once('message:new', (m, ack) => { ack(true); r(m); }));
  await emit(gusPhone, 'message:send', { to: fay.user.id, id: 'o3', type: 'text', body: 'ok' });
  await live2;
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await db.all('SELECT * FROM outbox WHERE user_id = ?', fay.user.id)).length, 0);
});

test('find people by username or by the name they show', async () => {
  const hana = await login('nithaa_22', 'nithaa');
  const ivan = await login('ivan', 'Ivan the Great');
  const search = (q, token = ivan.token) => get(`/api/users/search?q=${encodeURIComponent(q)}`, token).then((r) => r.data.users.map((u) => u.username));
  assert.deepEqual(await search('nithaa'), ['nithaa_22'], 'by name, even when the username differs');
  assert.deepEqual(await search('@nithaa_22'), ['nithaa_22'], 'by username');
  assert.deepEqual(await search('NITH'), ['nithaa_22'], 'part of it, any case');
  assert.deepEqual(await search('great', hana.token), ['ivan']);
  assert.deepEqual(await search('ivan'), [], 'never yourself');
  assert.deepEqual(await search('%'), [], 'wildcards are taken literally');
});
