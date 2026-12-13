// Website pop-up notifications, like WhatsApp Web. With permission, the
// browser subscribes to Web Push so messages pop up even when the tab is in
// the background or closed (the service worker shows them, see public/sw.js).
import { isNative } from './native.js';
import { api } from './api.js';

let swReg = null;
let webPushOn = false;
const PUSH_TOKEN_KEY = 'natter.pushToken';
const KEY_KEY = 'natter.webPushKey';
const listeners = new Set();

export const notifySupported = () => !isNative && 'Notification' in window && 'serviceWorker' in navigator;
export const notifyPermission = () => (notifySupported() ? Notification.permission : 'unsupported');
export const onNotifyChange = (fn) => (listeners.add(fn), () => listeners.delete(fn));

export async function setupNotifications({ onOpenChat } = {}) {
  if (!notifySupported()) return;
  swReg = await navigator.serviceWorker.register('/sw.js').catch(() => null);
  if (!swReg) return;
  await navigator.serviceWorker.ready.catch(() => null);
  // A click on a pop-up opens that chat.
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'open-chat' && e.data.peer) onOpenChat?.(e.data.peer);
  });
  const chat = new URLSearchParams(location.search).get('chat');
  if (chat) {
    onOpenChat?.(chat);
    history.replaceState(null, '', location.pathname);
  }
  if (Notification.permission === 'granted') subscribeWebPush();
}

// Asked from a button: browsers ignore permission requests without a click.
export async function enableNotifications() {
  if (!notifySupported()) return 'unsupported';
  const p = await Notification.requestPermission().catch(() => 'denied');
  if (p === 'granted') await subscribeWebPush();
  listeners.forEach((l) => l(p));
  return p;
}

function keyBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function subscribeWebPush() {
  if (!swReg?.pushManager) return;
  try {
    const { key } = await api('/api/push/web-key');
    let sub = await swReg.pushManager.getSubscription();
    if (sub && localStorage.getItem(KEY_KEY) !== key) { await sub.unsubscribe().catch(() => {}); sub = null; }
    if (!sub) sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    localStorage.setItem(KEY_KEY, key);
    const subscription = sub.toJSON();
    await api('/api/push/web-subscribe', { method: 'POST', body: { subscription } });
    // Kept so signing out can stop the pop-ups (same format the server stores).
    localStorage.setItem(PUSH_TOKEN_KEY, JSON.stringify({ endpoint: subscription.endpoint, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } }));
    webPushOn = true;
  } catch (e) {
    console.warn('web push unavailable', e);
  }
}

export async function stopWebPush() {
  const sub = await swReg?.pushManager?.getSubscription().catch(() => null);
  await sub?.unsubscribe().catch(() => {});
  webPushOn = false;
}

// Pop-up from the open tab itself. Messages come through Web Push when it is
// on, so they are not shown twice.
export function notify(title, body, tag, { requireInteraction = false, peer, kind = 'message' } = {}) {
  if (!notifySupported() || Notification.permission !== 'granted') return;
  if (kind === 'message' && webPushOn) return;
  if (document.visibilityState === 'visible' && document.hasFocus() && !requireInteraction) return;
  const opts = { body, tag, icon: '/icon.svg', requireInteraction, renotify: true, data: { peer } };
  if (swReg) swReg.showNotification(title, opts).catch(() => {});
  else new Notification(title, opts);
}
