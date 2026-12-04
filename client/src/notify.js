import { isNative } from './native.js';
let swReg = null;
export async function setupNotifications() {
  if (isNative) return; // Android uses push notifications instead
  if ('serviceWorker' in navigator) swReg = await navigator.serviceWorker.register('/sw.js').catch(() => null);
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}
export function notify(title, body, tag, { requireInteraction = false } = {}) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && !requireInteraction) return;
  const opts = { body, tag, icon: '/icon.svg', requireInteraction };
  if (swReg) swReg.showNotification(title, opts).catch(() => {});
  else new Notification(title, opts);
}
