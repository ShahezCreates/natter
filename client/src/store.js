// Tiny global store for chats, messages and presence, shared via useSyncExternalStore.
import { useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';
import { api, getToken } from './api.js';
import { notify } from './notify.js';
import { getServer, setupPush } from './native.js';

const listeners = new Set();
let state = {
  me: null,
  chats: {},        // userId -> { user, lastMessage, unread }
  messages: {},     // userId -> [message]
  online: {},       // userId -> bool
  typing: {},       // userId -> timestamp
  activeChat: null, // userId
  connected: false,
};
const set = (patch) => {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  listeners.forEach((l) => l());
};
export const getState = () => state;
export const useStore = (sel = (s) => s) =>
  useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => sel(state));

export let socket = null;
const otherOf = (m) => (m.from === state.me.id ? m.to : m.from);

function upsertMessage(m, { countUnread = true } = {}) {
  const peer = otherOf(m);
  set((s) => {
    const list = s.messages[peer] ? [...s.messages[peer]] : null;
    if (list) {
      const i = list.findIndex((x) => x.id === m.id || (m.meta?.clientId && x.meta?.clientId === m.meta.clientId));
      if (i >= 0) list[i] = m; else list.push(m);
    }
    const prev = s.chats[peer];
    const isIncoming = m.from !== s.me.id;
    const viewing = s.activeChat === peer && document.visibilityState === 'visible';
    return {
      messages: list ? { ...s.messages, [peer]: list } : s.messages,
      chats: {
        ...s.chats,
        [peer]: {
          user: prev?.user || { id: peer, name: '', phone: '' },
          lastMessage: !prev?.lastMessage || prev.lastMessage.createdAt <= m.createdAt ? m : prev.lastMessage,
          unread: (prev?.unread || 0) + (countUnread && isIncoming && !viewing && !m.readAt && !m.pending ? 1 : 0),
        },
      },
    };
  });
}

export async function connect(me) {
  set({ me });
  const chats = await api('/api/chats');
  set({
    chats: Object.fromEntries(chats.map((c) => [c.user.id, c])),
    online: Object.fromEntries(chats.map((c) => [c.user.id, c.user.online])),
  });

  socket = io(getServer() || undefined, { auth: { token: getToken() }, transports: ['websocket', 'polling'] });
  socket.on('connect', () => set({ connected: true }));
  socket.on('disconnect', () => set({ connected: false }));
  socket.on('connect_error', (e) => { if (e.message === 'unauthorized') logout(); });

  socket.on('message:new', async (m) => {
    const peer = otherOf(m);
    if (!state.chats[peer]?.user?.name) {
      const user = await api(`/api/users/${peer}`).catch(() => null);
      if (user) set((s) => ({ chats: { ...s.chats, [peer]: { ...(s.chats[peer] || { unread: 0 }), user } }, online: { ...s.online, [peer]: user.online } }));
    }
    upsertMessage(m);
    if (state.typing[m.from]) set((s) => ({ typing: { ...s.typing, [m.from]: 0 } }));
    if (m.from !== state.me.id && m.type !== 'call') {
      if (state.activeChat === peer && document.visibilityState === 'visible') markRead(peer);
      else notify(state.chats[peer]?.user?.name || 'New message', previewOf(m), `msg-${peer}`);
    }
  });
  socket.on('message:update', (m) => upsertMessage(m, { countUnread: false }));
  socket.on('message:status', ({ ids, readAt, deliveredAt }) => {
    const idSet = new Set(ids);
    set((s) => {
      const messages = {};
      for (const [peer, list] of Object.entries(s.messages)) {
        messages[peer] = list.some((m) => idSet.has(m.id))
          ? list.map((m) => (idSet.has(m.id) ? { ...m, readAt: readAt || m.readAt, deliveredAt: deliveredAt || m.deliveredAt } : m))
          : list;
      }
      const chats = {};
      for (const [peer, c] of Object.entries(s.chats)) {
        const lm = c.lastMessage && idSet.has(c.lastMessage.id)
          ? { ...c.lastMessage, readAt: readAt || c.lastMessage.readAt, deliveredAt: deliveredAt || c.lastMessage.deliveredAt } : c.lastMessage;
        chats[peer] = { ...c, lastMessage: lm, unread: readAt && c.lastMessage?.from === peer && idSet.has(c.lastMessage?.id) ? 0 : c.unread };
      }
      return { messages, chats };
    });
  });
  socket.on('presence', ({ userId, online, lastSeen }) => set((s) => ({
    online: { ...s.online, [userId]: online },
    chats: s.chats[userId] && lastSeen ? { ...s.chats, [userId]: { ...s.chats[userId], user: { ...s.chats[userId].user, lastSeen } } } : s.chats,
  })));
  socket.on('typing', ({ from }) => {
    set((s) => ({ typing: { ...s.typing, [from]: Date.now() } }));
    setTimeout(() => set((s) => ({ typing: { ...s.typing } })), 3100);
  });
  setupPush((token) => api('/api/push/register', { method: 'POST', body: { token, platform: 'android' } }).catch(() => {}));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.activeChat) markRead(state.activeChat);
  });
  return socket;
}

export function logout() {
  const server = localStorage.getItem('natter.server');
  localStorage.clear();
  if (server) localStorage.setItem('natter.server', server);
  location.reload();
}

export async function openChat(user) {
  set((s) => ({
    activeChat: user?.id || null,
    chats: user && !s.chats[user.id] ? { ...s.chats, [user.id]: { user, lastMessage: null, unread: 0 } } : s.chats,
    online: user && user.online !== undefined ? { ...s.online, [user.id]: user.online } : s.online,
  }));
  if (!user) return;
  if (!state.messages[user.id]) {
    const list = await api(`/api/messages/${user.id}`);
    set((s) => ({ messages: { ...s.messages, [user.id]: list } }));
  }
  markRead(user.id);
}

export function markRead(peerId) {
  socket?.emit('message:read', { chatWith: peerId });
  set((s) => (s.chats[peerId] ? { chats: { ...s.chats, [peerId]: { ...s.chats[peerId], unread: 0 } } } : {}));
}

export function sendMessage(to, { type, body = '', meta = {}, replyTo = null }) {
  const clientId = crypto.randomUUID();
  const replyMeta = replyTo ? { id: replyTo.id, from: replyTo.from, type: replyTo.type, preview: previewOf(replyTo) } : undefined;
  const optimistic = {
    id: clientId, from: state.me.id, to, type, body, meta: { ...meta, clientId, replyTo: replyMeta },
    createdAt: Date.now(), pending: true,
  };
  upsertMessage(optimistic);
  return new Promise((resolve) => {
    socket.timeout(15000).emit('message:send', { to, type, body, meta, clientId, replyToId: replyTo?.id }, (err, res) => {
      if (err || res?.error) {
        upsertMessage({ ...optimistic, pending: false, failed: true });
        return resolve(null);
      }
      upsertMessage(res.message);
      resolve(res.message);
    });
  });
}

export function deleteMessage(id) {
  socket.emit('message:delete', { id }, (res) => res?.error && alert(res.error));
}

export async function updateProfile(patch) {
  const me = await api('/api/me', { method: 'PATCH', body: patch });
  set({ me });
  return me;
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
