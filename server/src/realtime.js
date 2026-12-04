import crypto from 'node:crypto';
import { Server } from 'socket.io';
import { config } from './config.js';
import { db, chatIdFor, rowToMessage, getUser } from './db.js';
import { verifyToken } from './app.js';
import { pushTo } from './push.js';
import { previewOf } from './preview.js';

const MESSAGE_TYPES = new Set(['text', 'sticker', 'image', 'video', 'audio', 'voice', 'file']);
const PREVIEW = { sticker: 'Sticker', image: 'Photo', video: 'Video', audio: 'Audio', voice: 'Voice message', file: 'File' };
const RECONNECT_GRACE_MS = 20000;
// Run an async socket handler and log (rather than crash on) errors.
const safe = (fn) => (...args) => Promise.resolve().then(() => fn(...args)).catch((e) => console.error('[socket]', e));

export function createRealtime(httpServer) {
  const io = new Server(httpServer, { cors: { origin: config.corsOrigin }, maxHttpBufferSize: 1e6 });
  const online = new Map(); // userId -> Set(socketId)
  const calls = new Map(); // callId -> call

  const isOnline = (userId) => (online.get(userId)?.size || 0) > 0;
  const room = (userId) => `user:${userId}`;
  async function saveMessage({ from, to, type, body = '', meta = null }) {
    const msg = {
      id: crypto.randomUUID(), chat_id: chatIdFor(from, to), sender_id: from, recipient_id: to,
      type, body, meta: meta ? JSON.stringify(meta) : null, created_at: Date.now(),
      delivered_at: isOnline(to) ? Date.now() : null, read_at: null,
    };
    await db.run(`INSERT INTO messages (id, chat_id, sender_id, recipient_id, type, body, meta, created_at, delivered_at, read_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, 
      msg.id, msg.chat_id, msg.sender_id, msg.recipient_id, msg.type, msg.body, msg.meta,
      msg.created_at, msg.delivered_at, msg.read_at);
    const out = rowToMessage(msg);
    io.to(room(to)).to(room(from)).emit('message:new', out);
    if (!isOnline(to) && type !== 'call') {
      const sender = await getUser(from);
      pushTo(to, { title: sender?.name || sender?.phone || 'New message', body: previewOf(out), channel: 'messages', tag: `chat-${from}`, data: { kind: 'message', from } });
    }
    return out;
  }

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
    if (!wasActive && reason !== 'declined') {
      // Replaces the ringing notification on the callee's phone.
      const caller = call.users[call.callerId];
      pushTo(call.calleeId, { title: caller?.name || caller?.phone, body: `Missed ${call.media === 'video' ? 'video' : 'voice'} call`, channel: 'messages', tag: `call-${call.id}`, data: { kind: 'missed', from: call.callerId } });
    }
    saveMessage({
      from: call.callerId, to: call.calleeId, type: 'call', body: '',
      meta: { media: call.media, status: wasActive ? 'completed' : reason === 'declined' ? 'declined' : 'missed', duration },
    }).catch((e) => console.error('[call log]', e));
  }

  io.use((socket, next) => {
    verifyToken(socket.handshake.auth?.token).then((userId) => {
      if (!userId) return next(new Error('unauthorized'));
      socket.data.userId = userId;
      next();
    }, () => next(new Error('unavailable')));
  });

  io.on('connection', (socket) => {
    const me = socket.data.userId;
    socket.join(room(me));
    if (!online.has(me)) online.set(me, new Set());
    const firstSocket = online.get(me).size === 0;
    online.get(me).add(socket.id);
    if (firstSocket) socket.broadcast.emit('presence', { userId: me, online: true });

    // Messages sent while this user was offline are now delivered.
    safe(async () => {
      const pending = await db.all('SELECT id, sender_id, chat_id FROM messages WHERE recipient_id = ? AND delivered_at IS NULL', me);
      if (!pending.length) return;
      const now = Date.now();
      await db.run('UPDATE messages SET delivered_at = ? WHERE recipient_id = ? AND delivered_at IS NULL', now, me);
      for (const p of pending) io.to(room(p.sender_id)).emit('message:status', { ids: [p.id], chatId: p.chat_id, deliveredAt: now });
    })();
    // Ring for calls that started while this user was offline.
    for (const c of callsOf(me)) if (c.state === 'ringing' && c.calleeId === me) ringCallee(c);

    // ---- chat ----
    socket.on('message:send', async (msg, ack = () => {}) => {
      try {
        const to = String(msg?.to || '');
        if (!(await getUser(to))) return ack({ error: 'Unknown recipient' });
        if (!MESSAGE_TYPES.has(msg.type)) return ack({ error: 'Bad message type' });
        const body = String(msg.body || '').slice(0, 10000);
        if (msg.type === 'text' && !body.trim()) return ack({ error: 'Empty message' });
        const meta = msg.meta && typeof msg.meta === 'object' ? { ...msg.meta, clientId: msg.clientId } : { clientId: msg.clientId };
        if (meta.url && !String(meta.url).startsWith('/uploads/')) return ack({ error: 'Bad file' });
        // Replies carry a server-built snapshot of the quoted message.
        delete meta.replyTo;
        if (msg.replyToId) {
          const q = await db.get('SELECT * FROM messages WHERE id = ? AND chat_id = ?', String(msg.replyToId), chatIdFor(me, to));
          if (q && q.type !== 'deleted') {
            const qm = rowToMessage(q);
            meta.replyTo = { id: q.id, from: q.sender_id, type: q.type, preview: q.type === 'text' ? q.body.slice(0, 200) : qm.meta?.name && q.type === 'file' ? qm.meta.name : PREVIEW[q.type] || '' };
          }
        }
        const saved = await saveMessage({ from: me, to, type: msg.type, body, meta });
        ack({ message: saved });
      } catch (e) {
        console.error(e);
        ack({ error: 'Could not send' });
      }
    });

    socket.on('message:read', safe(async ({ chatWith } = {}) => {
      const chatId = chatIdFor(me, String(chatWith));
      const ids = (await db.all('SELECT id FROM messages WHERE chat_id = ? AND recipient_id = ? AND read_at IS NULL', chatId, me)).map((r) => r.id);
      if (!ids.length) return;
      const now = Date.now();
      await db.run('UPDATE messages SET read_at = ?, delivered_at = COALESCE(delivered_at, ?) WHERE chat_id = ? AND recipient_id = ? AND read_at IS NULL', now, now, chatId, me);
      io.to(room(chatWith)).to(room(me)).emit('message:status', { ids, chatId, readAt: now, deliveredAt: now });
    }));

    // Delete for everyone: only the sender can, and the message becomes a placeholder.
    socket.on('message:delete', safe(async ({ id } = {}, ack = () => {}) => {
      const row = await db.get('SELECT * FROM messages WHERE id = ?', String(id));
      if (!row || row.sender_id !== me || row.type === 'call') return ack({ error: 'Cannot delete this message' });
      await db.run("UPDATE messages SET type = 'deleted', body = '', meta = NULL WHERE id = ?", row.id);
      const updated = rowToMessage(await db.get('SELECT * FROM messages WHERE id = ?', row.id));
      io.to(room(row.recipient_id)).to(room(me)).emit('message:update', updated);
      ack({ ok: true });
    }));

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
        title: caller?.name || caller?.phone, body: `Incoming ${call.media === 'video' ? 'video' : 'voice'} call · tap to answer`,
        channel: 'calls', tag: `call-${call.id}`, ttlSeconds: Math.ceil(config.ringTimeoutMs / 1000), data: { kind: 'call', callId: call.id, from: me },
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

  return { io, isOnline };
}
