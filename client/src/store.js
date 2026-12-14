// App state. Chats, photos and files live only on this device (IndexedDB);
// the server just passes messages between phones.
import { useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';
import { api, getToken, getDeviceId, uploadFile } from './api.js';
import { notify, stopWebPush } from './notify.js';
import { calls } from './calls.js';
import { getServer, setupPush, setNativeSession, onNotificationAction, getPushToken, setPushStatus } from './native.js';
import { openDb, persistStorage, copyChats } from './idb.js';

const listeners = new Set();
let state = {
  me: null,
  chats: {},        // peerId -> { user, lastMessage, unread }
  messages: {},     // peerId -> [message] (sorted by time)
  online: {},
  typing: {},
  activeChat: null,
  connected: false,
  fileVersion: 0,   // bumps when a downloaded file lands, so media re-render
};
const set = (patch) => {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  listeners.forEach((l) => l());
};
export const getState = () => state;
export const useStore = (sel = (s) => s) =>
  useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => sel(state));

export let socket = null;
let db = null;
const peerOf = (m) => (m.from === state.me.id ? m.to : m.from);

export const getFileBlob = (fileId) => (db ? db.get('files', fileId) : Promise.resolve(null));

// ----- local storage of messages -----
function rebuildChat(s, peer, list) {
  const prev = s.chats[peer] || { user: { id: peer, name: '', username: '' }, unread: 0 };
  const lastMessage = list[list.length - 1] || null;
  const unread = list.filter((m) => m.from === peer && !m.readAt && m.type !== 'call').length;
  return { ...prev, lastMessage, unread };
}

async function saveMessage(m) {
  const peer = peerOf(m);
  // Keep what only this device knows (stars, reactions, edits) when a message is saved again.
  const existing = (state.messages[peer] || []).find((x) => x.id === m.id);
  const local = { ...existing, ...m, peer };
  await db.put('messages', local);
  set((s) => {
    const list = [...(s.messages[peer] || [])];
    const i = list.findIndex((x) => x.id === local.id);
    if (i >= 0) list[i] = { ...list[i], ...local }; else list.push(local);
    list.sort((a, b) => a.createdAt - b.createdAt);
    return { messages: { ...s.messages, [peer]: list }, chats: { ...s.chats, [peer]: rebuildChat(s, peer, list) } };
  });
  ensureContact(peer);
  return local;
}

async function patchMessages(peer, ids, patch) {
  const idSet = new Set(ids);
  const list = state.messages[peer] || [];
  const changed = [];
  const next = list.map((m) => {
    if (!idSet.has(m.id)) return m;
    const updated = typeof patch === 'function' ? patch(m) : { ...m, ...patch };
    changed.push(updated);
    return updated;
  });
  if (!changed.length) return;
  await Promise.all(changed.map((m) => db.put('messages', m)));
  set((s) => ({ messages: { ...s.messages, [peer]: next }, chats: { ...s.chats, [peer]: rebuildChat(s, peer, next) } }));
}

const contactsLoading = new Set();
async function ensureContact(id, fresh = false) {
  if (!fresh && (state.chats[id]?.user?.name || contactsLoading.has(id))) return;
  contactsLoading.add(id);
  try {
    const user = await api(`/api/users/${id}`);
    await db.put('contacts', user);
    set((s) => ({
      chats: { ...s.chats, [id]: { ...(s.chats[id] || { lastMessage: null, unread: 0 }), user } },
      online: { ...s.online, [id]: user.online },
    }));
  } catch { /* offline: try again later */ } finally { contactsLoading.delete(id); }
}

// ----- receiving -----
// Edits whose message has not been saved on this device yet (they can arrive
// a moment before it). Applied when the message lands.
const earlyEdits = new Map();

async function receive(m) {
  const mine = m.from === state.me.id;
  const existing = (state.messages[peerOf(m)] || []).find((x) => x.id === m.id);
  // A re-sent copy must not undo an edit or a delete that already landed here.
  const kept = existing && (existing.type === 'deleted'
    ? { type: 'deleted', body: '', meta: null }
    : existing.editedAt ? { body: existing.body, editedAt: existing.editedAt } : {});
  let next = existing ? { ...m, ...kept, deliveredAt: existing.deliveredAt, readAt: existing.readAt } : m;
  // An edit that arrived a moment before its message is applied now.
  const early = earlyEdits.get(m.id);
  if (early && early.from === m.from && next.type === 'text' && !(next.editedAt >= early.editedAt)) next = { ...next, body: early.body, editedAt: early.editedAt };
  earlyEdits.delete(m.id);
  const saved = await saveMessage(next);
  // Files I sent from another device are downloaded here too.
  if (m.meta?.fileId && (!mine || !(await db.get('files', m.meta.fileId).catch(() => null)))) downloadFile(saved);
  return { saved, mine };
}

async function downloadFile(m) {
  try {
    const res = await fetch(`${getServer()}/api/relay/${m.meta.fileId}`, { headers: { authorization: `Bearer ${getToken()}`, 'x-device-id': getDeviceId() } });
    if (!res.ok) throw new Error('gone');
    await db.put('files', await res.blob(), m.meta.fileId);
    set((s) => ({ fileVersion: s.fileVersion + 1 }));
  } catch {
    patchMessages(peerOf(m), [m.id], (x) => ({ ...x, meta: { ...x.meta, expired: true } }));
  }
}

async function applyEvent(event, payload) {
  if (event === 'message:new') return receive(payload);
  if (event === 'message:status') {
    const { ids, peer, deliveredAt, readAt } = payload;
    return patchMessages(peer, ids, (m) => ({
      ...m, deliveredAt: m.deliveredAt || deliveredAt || null, readAt: m.readAt || readAt || null, pending: false,
    }));
  }
  if (event === 'message:update' && payload.type === 'reaction') {
    const peer = payload.from === state.me.id ? payload.to : payload.from;
    return patchMessages(peer, [payload.id], (m) => withReaction(m, payload.from, payload.emoji));
  }
  if (event === 'message:update' && payload.type === 'edited') {
    const peer = payload.from === state.me.id ? payload.to : payload.from;
    const target = (state.messages[peer] || []).find((m) => m.id === payload.id);
    if (!target) {
      if (earlyEdits.size > 500) earlyEdits.clear();
      earlyEdits.set(payload.id, payload);
      return null;
    }
    if (target.from !== payload.from || target.type !== 'text') return null; // only the sender can edit
    if (target.editedAt && target.editedAt > payload.editedAt) return null; // an older edit arriving late
    return patchMessages(peer, [payload.id], (m) => ({ ...m, body: payload.body, editedAt: payload.editedAt }));
  }
  if (event === 'message:update' && payload.type === 'deleted') {
    const peer = payload.from === state.me.id ? payload.to : payload.from;
    const target = (state.messages[peer] || []).find((m) => m.id === payload.id);
    if (target?.meta?.fileId) db.del('files', target.meta.fileId).catch(() => {});
    return patchMessages(peer, [payload.id], (m) => ({ ...m, type: 'deleted', body: '', meta: null }));
  }
  return null;
}

function ackSaved(list) {
  const items = list.filter((m) => m && m.from !== state.me.id && m.type !== 'call').map((m) => ({ id: m.id, from: m.from }));
  if (items.length) socket.emit('message:ack', { items });
}

// Which account each chat database on this device belongs to, by server and
// username. Logging out never deletes a database, so logging back in opens the
// same one. If the account comes back under a new id (deleted and made again,
// or the server moved to a new database), its chats are copied across.
const ACCOUNTS_KEY = 'natter.localAccounts';
const readAccounts = () => { try { return JSON.parse(localStorage.getItem(ACCOUNTS_KEY)) || {}; } catch { return {}; } };
const accountKey = (u) => (u?.id && u.username ? `${getServer()}|${u.username.toLowerCase()}` : null);
function rememberAccount(u, { replace = true } = {}) {
  const key = accountKey(u);
  const all = readAccounts();
  if (!key || all[key]?.id === u.id || (all[key] && !replace)) return;
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify({ ...all, [key]: { id: u.id } }));
}
// Devices that had chats before this list existed: the account last used here.
try { rememberAccount(JSON.parse(localStorage.getItem('natter.me')), { replace: false }); } catch { /* none */ }

async function adoptOldChats(me) {
  const prev = readAccounts()[accountKey(me)];
  if (prev?.id && prev.id !== me.id && !(await db.count('messages'))) {
    await copyChats(`natter-${prev.id}`, db, prev.id, me.id).catch((e) => console.warn('Could not bring old chats across', e));
  }
  rememberAccount(me);
}

export async function connect(me) {
  db = await openDb(`natter-${me.id}`);
  persistStorage();
  await adoptOldChats(me);
  const [msgs, contacts] = await Promise.all([db.all('messages'), db.all('contacts')]);
  const messages = {};
  for (const m of msgs.sort((a, b) => a.createdAt - b.createdAt)) (messages[m.peer] ||= []).push(m);
  const chats = {};
  for (const c of contacts) chats[c.id] = { user: c, lastMessage: null, unread: 0 };
  set({ me, messages, chats });
  set((s) => {
    const next = { ...s.chats };
    for (const peer of Object.keys(messages)) next[peer] = rebuildChat({ chats: next }, peer, messages[peer]);
    return { chats: next };
  });
  // Messages that never got sent (app closed while offline) are marked failed.
  for (const list of Object.values(messages)) {
    const stuck = list.filter((m) => m.pending);
    if (stuck.length) patchMessages(stuck[0].peer, stuck.map((m) => m.id), { pending: false, failed: true });
  }
  for (const c of contacts) ensureContact(c.id, true);

  socket = io(getServer() || undefined, { auth: { token: getToken(), deviceId: getDeviceId() }, transports: ['websocket', 'polling'] });
  socket.on('connect', () => set({ connected: true }));
  socket.on('disconnect', () => set({ connected: false }));
  socket.on('connect_error', (e) => { if (e.message === 'unauthorized') logout(); });
  // Password reset or account deleted by the admin: back to the login screen.
  socket.on('session:ended', ({ reason } = {}) => {
    if (reason === 'deleted') alert('Your account was deleted. Ask the admin if you need it back.');
    logout();
  });

  socket.on('sync', async (items, ack) => {
    const received = [];
    for (const { event, payload } of items) {
      const r = await applyEvent(event, payload).catch(() => null);
      if (event === 'message:new' && r && !r.mine) received.push(r.saved);
    }
    ack?.();
    ackSaved(received);
    if (received.length) afterIncoming(received[received.length - 1], received.length);
  });
  // Each one is confirmed to the server once it is saved here; until then the
  // server keeps it and re-sends it the next time this device connects.
  const confirm = (ack) => typeof ack === 'function' && ack(true);
  socket.on('message:new', async (m, ack) => {
    const { saved, mine } = await receive(m);
    confirm(ack);
    if (!mine) { ackSaved([saved]); afterIncoming(saved, 1); }
  });
  socket.on('message:status', async (p, ack) => { await applyEvent('message:status', p).catch(() => {}); confirm(ack); });
  socket.on('message:update', async (p, ack) => { await applyEvent('message:update', p).catch(() => {}); confirm(ack); });
  socket.on('presence', ({ userId, online, lastSeen }) => set((s) => ({
    online: { ...s.online, [userId]: online },
    chats: s.chats[userId] && lastSeen ? { ...s.chats, [userId]: { ...s.chats[userId], user: { ...s.chats[userId].user, lastSeen } } } : s.chats,
  })));
  // A friend changed their photo, name or "about" line.
  socket.on('profile', (user) => {
    if (!user?.id) return;
    if (user.id === state.me.id) {
      const me = { ...state.me, ...user };
      localStorage.setItem('natter.me', JSON.stringify(me));
      return set({ me });
    }
    if (!state.chats[user.id]) return;
    const merged = { ...state.chats[user.id].user, ...user };
    db.put('contacts', merged).catch(() => {});
    set((s) => ({ chats: { ...s.chats, [user.id]: { ...s.chats[user.id], user: merged } } }));
  });
  socket.on('typing', ({ from }) => {
    set((s) => ({ typing: { ...s.typing, [from]: Date.now() } }));
    setTimeout(() => set((s) => ({ typing: { ...s.typing } })), 3100);
  });
  setupPush(registerPushToken);
  socket.on('connect', () => setupPush(registerPushToken)); // after reconnects too
  setNativeSession(getToken());
  // Taps on notifications: open the chat, or answer the call.
  onNotificationAction(({ action, peer, callId }) => {
    if (action === 'answer' && callId) calls.answerFromNotification(callId);
    else if (action === 'chat' && peer && peer !== 'pingd-test') openChat(state.chats[peer]?.user || { id: peer });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.activeChat) markRead(state.activeChat);
  });
  return socket;
}

// Tells the server which phone to ring. Exported for "Test notifications".
export function registerPushToken(token) {
  return api('/api/push/register', { method: 'POST', body: { token, platform: 'android' } })
    .then(() => { setPushStatus({ step: 'registered' }); return true; })
    .catch((e) => { setPushStatus({ step: 'server-error', detail: e.message }); return false; });
}

function afterIncoming(m, count) {
  if (m.type === 'call') return;
  const peer = m.from;
  if (state.typing[peer]) set((s) => ({ typing: { ...s.typing, [peer]: 0 } }));
  if (state.activeChat === peer && document.visibilityState === 'visible') markRead(peer);
  else notify(state.chats[peer]?.user?.name || 'New message', count > 1 ? `${count} new messages` : previewOf(m), `msg-${peer}`, { peer });
}

export async function logout() {
  // This phone stops getting calls and messages for the account.
  const pushToken = getPushToken();
  if (pushToken) await Promise.race([api('/api/push/unregister', { method: 'POST', body: { token: pushToken } }).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
  await setNativeSession(null);
  // The server keeps holding this account's new messages for this device, and
  // the chats saved here stay, so logging back in shows everything.
  await stopWebPush();
  localStorage.removeItem('natter.pushToken');
  const server = localStorage.getItem('natter.server');
  localStorage.removeItem('natter.token');
  if (server) localStorage.setItem('natter.server', server);
  location.reload();
}

export function openChat(user) {
  set((s) => ({
    activeChat: user?.id || null,
    chats: user && !s.chats[user.id] ? { ...s.chats, [user.id]: { user, lastMessage: null, unread: 0 } } : s.chats,
    online: user && user.online !== undefined ? { ...s.online, [user.id]: user.online } : s.online,
  }));
  if (!user) return;
  if (user.name) db.put('contacts', user).catch(() => {});
  markRead(user.id);
}

export function markRead(peerId) {
  const ids = (state.messages[peerId] || []).filter((m) => m.from === peerId && !m.readAt && m.type !== 'call').map((m) => m.id);
  if (!ids.length) return;
  patchMessages(peerId, ids, { readAt: Date.now() });
  socket?.emit('message:read', { chatWith: peerId, ids });
}

// Send text, a sticker, or a file. Files are uploaded to the relay, which
// deletes them once the other phone has downloaded them.
export async function sendMessage(to, { type, body = '', meta = {}, replyTo = null, file = null, onProgress }) {
  const id = crypto.randomUUID();
  const reply = replyTo ? { id: replyTo.id, from: replyTo.from, type: replyTo.type, preview: previewOf(replyTo) } : undefined;
  let fullMeta = { ...meta, ...(reply && { replyTo: reply }) };
  if (file) fullMeta = { ...fullMeta, fileId: `local-${id}`, name: file.name, size: file.size, mime: file.type };
  const draft = { id, from: state.me.id, to, type, body, meta: fullMeta, createdAt: Date.now(), pending: true };
  if (file) await db.put('files', file, fullMeta.fileId);
  await saveMessage(draft);
  try {
    if (file) {
      const info = await uploadFile(file, to, onProgress);
      await db.put('files', file, info.fileId);
      db.del('files', fullMeta.fileId).catch(() => {});
      fullMeta = { ...fullMeta, fileId: info.fileId };
      await saveMessage({ ...draft, meta: fullMeta });
      set((s) => ({ fileVersion: s.fileVersion + 1 }));
    }
    const res = await new Promise((resolve) => {
      socket.timeout(15000).emit('message:send', { to, id, type, body, meta: fullMeta }, (err, r) => resolve(err ? { error: 'offline' } : r));
    });
    if (res?.error) throw new Error(res.error);
    return saveMessage({ ...draft, meta: fullMeta, pending: false, createdAt: res.message.createdAt });
  } catch {
    return saveMessage({ ...draft, meta: fullMeta, pending: false, failed: true });
  }
}

export async function retryMessage(m) {
  const file = m.meta?.fileId ? await getFileBlob(m.meta.fileId) : null;
  await db.del('messages', m.id);
  set((s) => {
    const list = (s.messages[m.peer] || []).filter((x) => x.id !== m.id);
    return { messages: { ...s.messages, [m.peer]: list }, chats: { ...s.chats, [m.peer]: rebuildChat(s, m.peer, list) } };
  });
  const meta = { ...m.meta };
  delete meta.fileId;
  return sendMessage(m.to, { type: m.type, body: m.body, meta, file: file ? new File([file], m.meta.name || 'file', { type: m.meta.mime }) : null });
}

export function deleteMessage(m) {
  socket.emit('message:delete', { id: m.id, to: m.to });
  if (m.meta?.fileId) db.del('files', m.meta.fileId).catch(() => {});
  patchMessages(m.peer, [m.id], (x) => ({ ...x, type: 'deleted', body: '', meta: null }));
}

const saveMe = (me) => { localStorage.setItem('natter.me', JSON.stringify(me)); set({ me }); return me; };
export async function updateProfile(patch) {
  return saveMe(await api('/api/me', { method: 'PATCH', body: patch }));
}
export async function setAvatar(dataUrl) {
  return saveMe(await api('/api/me/avatar', { method: dataUrl ? 'PUT' : 'DELETE', body: dataUrl ? { dataUrl } : undefined }));
}

// ----- reactions, edits, stars, forwarding -----
function withReaction(m, userId, emoji) {
  const reactions = { ...(m.reactions || {}) };
  if (emoji) reactions[userId] = emoji; else delete reactions[userId];
  return { ...m, reactions };
}

// Tap the same emoji again to take your reaction back.
export function react(m, emoji) {
  const next = m.reactions?.[state.me.id] === emoji ? '' : emoji;
  socket?.emit('message:react', { id: m.id, to: m.peer, emoji: next });
  return patchMessages(m.peer, [m.id], (x) => withReaction(x, state.me.id, next));
}

// Any text message you sent can be edited, at any time. The other person sees
// the new text with an "edited" label.
export const canEdit = (m) => m?.type === 'text' && m.from === state.me?.id && !m.pending && !m.failed;

// The last message I can edit in a chat (Up arrow in an empty box edits it).
export function lastEditable(peer) {
  const list = state.messages[peer] || [];
  for (let i = list.length - 1; i >= 0; i--) if (canEdit(list[i])) return list[i];
  return null;
}

export async function editMessage(m, body) {
  const text = body.trim();
  if (!text || text === m.body) return;
  if (!socket?.connected) throw new Error("You're offline. Try again when you're connected.");
  const res = await new Promise((resolve) => {
    socket.timeout(10000).emit('message:edit', { id: m.id, to: m.to, body: text }, (err, r) => resolve(err ? { error: 'offline' } : r));
  });
  if (res?.error) throw new Error(res.error === 'offline' ? "You're offline. Try again when you're connected." : res.error);
  return patchMessages(m.peer, [m.id], (x) => ({ ...x, body: text, editedAt: res.editedAt }));
}

// Stars are kept on this device only.
export const toggleStar = (m) => patchMessages(m.peer, [m.id], (x) => ({ ...x, starred: !x.starred }));

export async function forwardMessage(m, to) {
  const meta = { ...(m.meta || {}), forwarded: true };
  delete meta.replyTo;
  let file = null;
  if (meta.fileId) {
    const blob = await getFileBlob(meta.fileId);
    if (!blob) throw new Error('This file is no longer saved on this device.');
    file = new File([blob], meta.name || 'file', { type: meta.mime || blob.type });
    delete meta.fileId;
  }
  return sendMessage(to, { type: m.type, body: m.body, meta, file });
}

let lastTyping = 0;
export function sendTyping(to) {
  if (Date.now() - lastTyping > 2000) {
    lastTyping = Date.now();
    socket?.emit('typing', { to });
  }
}

export function previewOf(m) {
  if (!m) return '';
  switch (m.type) {
    case 'text': return m.body;
    case 'sticker': return 'Sticker';
    case 'image': return '📷 Photo';
    case 'video': return '🎬 Video';
    case 'audio': return '🎵 Audio';
    case 'voice': return `🎤 Voice message${m.meta?.duration ? ` (${Math.floor(m.meta.duration / 60)}:${String(Math.round(m.meta.duration % 60)).padStart(2, '0')})` : ''}`;
    case 'deleted': return '🚫 This message was deleted';
    case 'file': return `📄 ${m.meta?.name || 'File'}`;
    case 'call': {
      const kind = m.meta?.media === 'video' ? 'Video call' : 'Voice call';
      return m.meta?.status === 'completed' ? kind : `Missed ${kind.toLowerCase()}`;
    }
    default: return '';
  }
}
