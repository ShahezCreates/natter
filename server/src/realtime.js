import crypto from 'node:crypto';
import { Server } from 'socket.io';
import { config } from './config.js';
import { db, getUser } from './db.js';
import { verifyToken } from './app.js';
import { pushTo } from './push.js';
import { previewOf } from './preview.js';
import { enqueue as saveForLater, pendingFor, removeDelivered, clearDevice, clearUser } from './outbox.js';
import { cleanDeviceId, touchDevice, devicesOf, forgetDevice, forgetUser } from './devices.js';

// Chats are not kept on the server. Messages, receipts and deletions are
// passed to every phone and browser of the people in the chat (the sender's
// other devices too), and each one saves them. Until a device confirms it has
// saved one, it waits in the database (outbox.js), so a closed tab, a phone
// that lost signal or a server restart never loses it; it is deleted the
// moment that device confirms.
const MESSAGE_TYPES = new Set(['text', 'sticker', 'image', 'video', 'audio', 'voice', 'file']);
const RECONNECT_GRACE_MS = 20000;
const ACK_TIMEOUT_MS = 20000;
// Run an async socket handler and log (rather than crash on) errors.
const safe = (fn) => (...args) => Promise.resolve().then(() => fn(...args)).catch((e) => console.error('[socket]', e));

export function createRealtime(httpServer) {
  const io = new Server(httpServer, { cors: { origin: config.corsOrigin }, maxHttpBufferSize: 2e6 });
  const online = new Map(); // userId -> Set(socketId)
  const calls = new Map(); // callId -> call

  const isOnline = (userId) => (online.get(userId)?.size || 0) > 0;
  const room = (userId) => `user:${userId}`;
  const deviceRoom = (userId, deviceId) => `dev:${userId}:${deviceId}`;
  const deviceOnline = (userId, deviceId) => (io.sockets.adapter.rooms.get(deviceRoom(userId, deviceId))?.size || 0) > 0;

  // Send to every device of the user. Each copy is saved in the outbox first
  // and removed only when that device confirms it, so if the device is closed
  // (or its connection is dead and nobody knows yet) it gets it on reconnect.
  // '*' stands for "any device" of an account with none known yet.
  // `exceptDevice` skips the device that sent it.
  function deliver(userId, event, payload, { exceptDevice } = {}) {
    let devices = devicesOf(userId).filter((d) => d !== exceptDevice);
    if (!devices.length && !exceptDevice) devices = ['*'];
    let sent = false;
    for (const d of devices) {
      const { seq, saved } = saveForLater(userId, d, event, payload);
      if (d === '*' || !deviceOnline(userId, d)) continue;
      sent = true;
      io.to(deviceRoom(userId, d)).timeout(ACK_TIMEOUT_MS).emit(event, payload, (_err, acks) => {
        if (acks?.length) saved.then(() => removeDelivered(userId, [[d, seq]])).catch(() => {});
      });
    }
    return sent;
  }
  // The same, for the sender's own other devices.
  const toMyOtherDevices = (socket, event, payload) =>
    deliver(socket.data.userId, event, payload, { exceptDevice: socket.data.deviceId });

  // ---------- Calls ----------
  // A user who is already on a call is never reported as "busy". The caller
  // hears normal ringing, and the callee gets a call-waiting alert and can
  // hold the current call and answer, end it and answer, or decline.
  const callsOf = (userId) => [...calls.values()].filter((c) => c.callerId === userId || c.calleeId === userId);
  const isInActiveCall = (userId) => callsOf(userId).some((c) => c.state === 'active');
  const otherSocket = (call, userId) => (userId === call.callerId ? call.calleeSocket : call.callerSocket);

  function publicCall(call, forUser) {
    const peerId = forUser === call.callerId ? call.calleeId : call.callerId;
    return {
      callId: call.id, media: call.media, state: call.state, direction: forUser === call.callerId ? 'outgoing' : 'incoming',
      peer: call.users[peerId], startedAt: call.startedAt, answeredAt: call.answeredAt,
      waiting: forUser === call.calleeId && call.state === 'ringing' && isInActiveCall(call.calleeId),
    };
  }

  function ringCallee(call) {
    if (!isOnline(call.calleeId)) return;
    io.to(room(call.calleeId)).emit('call:incoming', publicCall(call, call.calleeId));
    if (!call.ringingSent) {
      call.ringingSent = true;
      io.to(call.callerSocket).emit('call:ringing', { callId: call.id });
    }
  }

  function endCall(call, reason, endedBy) {
    if (call.state === 'ended') return;
    const wasActive = call.state === 'active';
    call.state = 'ended';
    clearTimeout(call.timer);
    for (const t of Object.values(call.graceTimers || {})) clearTimeout(t);
    calls.delete(call.id);
    const payload = { callId: call.id, reason, endedBy };
    io.to(room(call.callerId)).to(room(call.calleeId)).emit('call:ended', payload);
    const duration = wasActive ? Math.round((Date.now() - call.answeredAt) / 1000) : 0;
    const caller = call.users[call.callerId];
    if (!wasActive && reason !== 'declined') {
      // Stops the ringing on the callee's phone and leaves a missed call.
      pushTo(call.calleeId, { kind: 'missed', callId: call.id, from: call.callerId, title: caller?.name || caller?.username, body: `Missed ${call.media === 'video' ? 'video' : 'voice'} call`, media: call.media });
    } else if (!wasActive) {
      pushTo(call.calleeId, { kind: 'call_end', callId: call.id, ttlSeconds: 120 });
    }
    // The call log entry is sent to both phones, which store it themselves.
    const log = {
      id: crypto.randomUUID(), from: call.callerId, to: call.calleeId, type: 'call', body: '', createdAt: Date.now(),
      meta: { media: call.media, status: wasActive ? 'completed' : reason === 'declined' ? 'declined' : 'missed', duration },
    };
    deliver(call.callerId, 'message:new', log);
    deliver(call.calleeId, 'message:new', log);
  }

  io.use((socket, next) => {
    verifyToken(socket.handshake.auth?.token).then((userId) => {
      if (!userId) return next(new Error('unauthorized'));
      socket.data.userId = userId;
      socket.data.deviceId = cleanDeviceId(socket.handshake.auth?.deviceId);
      next();
    }, () => next(new Error('unavailable')));
  });

  io.on('connection', (socket) => {
    const me = socket.data.userId;
    const myDevice = socket.data.deviceId;
    socket.join(room(me));
    socket.join(deviceRoom(me, myDevice));
    touchDevice(me, myDevice);
    if (!online.has(me)) online.set(me, new Set());
    const firstSocket = online.get(me).size === 0;
    online.get(me).add(socket.id);
    if (firstSocket) socket.broadcast.emit('presence', { userId: me, online: true });

    // Hand over everything that arrived while this device was closed. Each item
    // is deleted from the outbox once the device confirms it has saved it.
    pendingFor(me, myDevice).then((rows) => {
      if (!rows.length || !socket.connected) return;
      socket.timeout(60000).emit('sync', rows.map(({ event, payload }) => ({ event, payload })), (err) => {
        if (!err) removeDelivered(me, rows.map((r) => r.key)).catch((e) => console.error('[outbox]', e.message));
      });
    }).catch((e) => console.error('[outbox]', e.message));
    // Ring for calls that started while this user was offline.
    for (const c of callsOf(me)) if (c.state === 'ringing' && c.calleeId === me) ringCallee(c);

    // ---- chat (relay only) ----
    socket.on('message:send', safe(async (msg, ack = () => {}) => {
      const to = String(msg?.to || '');
      const recipient = await getUser(to);
      if (!recipient) return ack({ error: 'Unknown recipient' });
      if (!MESSAGE_TYPES.has(msg.type)) return ack({ error: 'Bad message type' });
      const body = String(msg.body || '').slice(0, 10000);
      if (msg.type === 'text' && !body.trim()) return ack({ error: 'Empty message' });
      const meta = msg.meta && typeof msg.meta === 'object' ? msg.meta : null;
      if (JSON.stringify(meta || {}).length > 600_000) return ack({ error: 'Too large' });
      const env = { id: String(msg.id || crypto.randomUUID()).slice(0, 64), from: me, to, type: msg.type, body, meta, createdAt: Date.now() };
      deliver(to, 'message:new', env);
      toMyOtherDevices(socket, 'message:new', env);
      ack({ ok: true, message: env });
      // Always pushed: the phone may be connected but in the background. The
      // app shows it only when it is not open on the screen.
      const sender = await getUser(me);
      pushTo(to, { kind: 'message', from: me, id: env.id, title: sender?.name || sender?.username || 'New message', body: previewOf(env) });
    }));

    // The recipient's phone confirms it saved messages: tell the sender "delivered".
    socket.on('message:ack', ({ items } = {}) => {
      const bySender = new Map();
      for (const it of Array.isArray(items) ? items.slice(0, 1000) : []) {
        if (!it?.from || !it?.id) continue;
        if (!bySender.has(it.from)) bySender.set(it.from, []);
        bySender.get(it.from).push(String(it.id));
      }
      const now = Date.now();
      for (const [from, ids] of bySender) if (from !== me) deliver(from, 'message:status', { ids, peer: me, deliveredAt: now });
    });

    socket.on('message:read', ({ chatWith, ids } = {}) => {
      if (!chatWith || !Array.isArray(ids) || !ids.length) return;
      const now = Date.now();
      deliver(String(chatWith), 'message:status', { ids: ids.slice(0, 1000).map(String), peer: me, readAt: now, deliveredAt: now });
      toMyOtherDevices(socket, 'message:status', { ids: ids.slice(0, 1000).map(String), peer: String(chatWith), readAt: now, mine: false });
    });

    // Delete for everyone: tell the other phone to replace it with a placeholder.
    socket.on('message:delete', ({ id, to } = {}, ack = () => {}) => {
      if (!id || !to) return ack({ error: 'Cannot delete' });
      const update = { id: String(id), from: me, to: String(to), type: 'deleted' };
      deliver(String(to), 'message:update', update);
      toMyOtherDevices(socket, 'message:update', update);
      ack({ ok: true });
    });

    // Reactions and edits travel the same way as deletes: straight to the
    // other phone (and my other devices), which update their own copy.
    socket.on('message:react', ({ id, to, emoji } = {}, ack = () => {}) => {
      if (!id || !to) return ack({ error: 'Cannot react' });
      const e = typeof emoji === 'string' ? [...emoji].slice(0, 8).join('') : '';
      const update = { id: String(id), from: me, to: String(to), type: 'reaction', emoji: e };
      deliver(String(to), 'message:update', update);
      toMyOtherDevices(socket, 'message:update', update);
      ack({ ok: true });
    });
    socket.on('message:edit', ({ id, to, body } = {}, ack = () => {}) => {
      const text = String(body || '').slice(0, 10000);
      if (!id || !to || !text.trim()) return ack({ error: 'Cannot edit' });
      const update = { id: String(id), from: me, to: String(to), type: 'edited', body: text, editedAt: Date.now() };
      deliver(String(to), 'message:update', update);
      toMyOtherDevices(socket, 'message:update', update);
      ack({ ok: true, editedAt: update.editedAt });
    });

    // Stop holding messages for this device. The app no longer sends this when
    // logging out (its chats stay on the device, so it should still get new ones).
    socket.on('device:leave', (ack = () => {}) => {
      forgetDevice(me, myDevice);
      clearDevice(me, myDevice);
      if (typeof ack === 'function') ack();
    });

    socket.on('typing', ({ to } = {}) => io.to(room(String(to))).emit('typing', { from: me }));
    socket.on('presence:get', ({ userIds } = {}, ack = () => {}) => {
      const out = {};
      for (const id of (Array.isArray(userIds) ? userIds : []).slice(0, 500)) out[id] = isOnline(id);
      ack(out);
    });

    // ---- calls ----
    socket.on('call:invite', safe(async ({ to, media } = {}, ack = () => {}) => {
      to = String(to || '');
      const [caller, callee] = to === me ? [] : await Promise.all([getUser(me), getUser(to)]);
      if (!callee) return ack({ error: 'Cannot call this user' });
      const call = {
        id: crypto.randomUUID(), callerId: me, calleeId: to, callerSocket: socket.id, calleeSocket: null,
        media: media === 'video' ? 'video' : 'audio', state: 'ringing', startedAt: Date.now(), answeredAt: null,
        graceTimers: {}, users: { [me]: caller, [to]: callee },
      };
      calls.set(call.id, call);
      call.timer = setTimeout(() => endCall(call, 'no-answer'), config.ringTimeoutMs);
      ack({ callId: call.id, peer: callee });
      ringCallee(call);
      // Ring the callee's phone even if the app is closed. Opening it reconnects
      // and the server re-sends the ringing call.
      pushTo(to, {
        kind: 'call', callId: call.id, from: me, media: call.media, title: caller?.name || caller?.username,
        body: `Incoming ${call.media === 'video' ? 'video' : 'voice'} call`, expiresAt: call.startedAt + config.ringTimeoutMs,
        ttlSeconds: Math.ceil(config.ringTimeoutMs / 1000),
      });
    }));

    socket.on('call:accept', ({ callId } = {}, ack = () => {}) => {
      const call = calls.get(callId);
      if (!call || call.calleeId !== me || call.state !== 'ringing') return ack({ error: 'Call is no longer available' });
      clearTimeout(call.timer);
      call.state = 'active';
      call.answeredAt = Date.now();
      call.calleeSocket = socket.id;
      ack({ ok: true, call: publicCall(call, me) });
      io.to(call.callerSocket).emit('call:accepted', { callId });
      // Stop ringing on this user's other devices.
      socket.to(room(me)).emit('call:taken', { callId });
      pushTo(me, { kind: 'call_end', callId, ttlSeconds: 120 });
    });

    socket.on('call:decline', ({ callId } = {}) => {
      const call = calls.get(callId);
      if (call && call.calleeId === me && call.state === 'ringing') endCall(call, 'declined', me);
    });

    socket.on('call:end', ({ callId } = {}) => {
      const call = calls.get(callId);
      if (call && (call.callerId === me || call.calleeId === me)) endCall(call, call.state === 'ringing' ? 'cancelled' : 'hangup', me);
    });

    // SDP offers/answers, ICE candidates and renegotiation.
    socket.on('call:signal', ({ callId, data } = {}) => {
      const call = calls.get(callId);
      if (!call || call.state !== 'active') return;
      if (socket.id !== call.callerSocket && socket.id !== call.calleeSocket) return;
      const target = otherSocket(call, me);
      if (target) io.to(target).emit('call:signal', { callId, data });
    });

    socket.on('call:hold', ({ callId, held } = {}) => {
      const call = calls.get(callId);
      if (!call || call.state !== 'active') return;
      const target = otherSocket(call, me);
      if (target) io.to(target).emit('call:hold', { callId, held: !!held });
    });

    // After a network blip the client reconnects with a new socket and
    // reclaims its calls; the WebRTC media usually survives the blip.
    socket.on('call:rejoin', ({ callIds } = {}, ack = () => {}) => {
      const kept = [];
      for (const id of Array.isArray(callIds) ? callIds : []) {
        const call = calls.get(id);
        if (!call) continue;
        if (call.callerId === me) call.callerSocket = socket.id;
        else if (call.calleeId === me && call.state === 'active') call.calleeSocket = socket.id;
        else continue;
        clearTimeout(call.graceTimers[me]);
        kept.push(id);
      }
      ack({ kept });
    });

    socket.on('disconnect', () => {
      const set = online.get(me);
      set?.delete(socket.id);
      if (!set?.size) {
        online.delete(me);
        db.run('UPDATE users SET last_seen = ? WHERE id = ?', Date.now(), me).catch(() => {});
        io.emit('presence', { userId: me, online: false, lastSeen: Date.now() });
      }
      for (const call of callsOf(me)) {
        if (call.callerSocket !== socket.id && call.calleeSocket !== socket.id) continue;
        call.graceTimers[me] = setTimeout(() => {
          const still = calls.get(call.id);
          if (still && (still.callerSocket === socket.id || still.calleeSocket === socket.id)) endCall(still, 'disconnected', me);
        }, RECONNECT_GRACE_MS);
      }
    });
  });

  // Signs a user out everywhere (password reset), or for a deleted account
  // also ends their calls and drops anything still waiting for them.
  function disconnectUser(userId, { deleted = false } = {}) {
    if (deleted) {
      for (const call of callsOf(userId)) endCall(call, 'hangup', userId);
      clearUser(userId);
      forgetUser(userId);
    }
    io.to(room(userId)).emit('session:ended', { reason: deleted ? 'deleted' : 'signed-out' });
    io.in(room(userId)).disconnectSockets(true);
  }

  // Decline button on the ringing notification: the app may not be running.
  function declineCall(userId, callId) {
    const call = calls.get(callId);
    if (!call || call.calleeId !== userId || call.state !== 'ringing') return false;
    endCall(call, 'declined', userId);
    return true;
  }

  // A new photo, name or "about" line: tell everyone who is online, so their
  // chat lists update straight away (others get it next time they open the app).
  function profileChanged(user) {
    if (user) io.emit('profile', user);
  }

  return { io, isOnline, deliver, disconnectUser, declineCall, profileChanged };
}
