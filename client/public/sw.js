// Service worker: lets the site be installed, and shows pop-up notifications
// for new messages and calls while the tab is in the background or closed.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });
const ICON = '/icon.svg';

async function closeTag(tag) {
  for (const n of await self.registration.getNotifications({ tag })) n.close();
}

async function onPush(d) {
  d.from = d.peer || d.from; // the server sends the sender as "peer"
  const wins = await windows();
  const focused = wins.some((w) => w.focused && w.visibilityState === 'visible');
  const name = d.title || 'pingd';
  if (d.kind === 'message') {
    if (focused && d.test !== '1') return; // the open chat shows it
    // One pop-up per chat that grows with each message, and alerts every time.
    const tag = `msg-${d.from}`;
    const [prev] = await self.registration.getNotifications({ tag });
    const lines = [...(prev?.data?.lines || []), d.body || 'New message'].slice(-5);
    return self.registration.showNotification(name, {
      body: lines.join('\n'), tag, renotify: true, icon: ICON, badge: ICON,
      timestamp: Number(d.sentAt) || Date.now(), data: { peer: d.from, lines },
    });
  }
  if (d.kind === 'call') {
    if (wins.length) return; // an open tab rings by itself
    return self.registration.showNotification(name, {
      body: `Incoming ${d.media === 'video' ? 'video' : 'voice'} call · click to answer`, tag: `call-${d.callId}`,
      renotify: true, requireInteraction: true, icon: ICON, badge: ICON, vibrate: [800, 400, 800, 400, 800],
      data: { peer: d.from, call: d.callId },
    });
  }
  if (d.kind === 'call_end') return closeTag(`call-${d.callId}`);
  if (d.kind === 'missed') {
    await closeTag(`call-${d.callId}`);
    if (focused) return;
    return self.registration.showNotification(name, {
      body: d.body || 'Missed call', tag: `missed-${d.from}`, icon: ICON, badge: ICON, data: { peer: d.from },
    });
  }
}

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data?.json() || {}; } catch {}
  e.waitUntil(onPush(d));
});

// Click: bring pingd to the front (or open it) on that chat.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const peer = e.notification.data?.peer;
  e.waitUntil(windows().then(async (cs) => {
    const w = cs.find((c) => new URL(c.url).pathname.startsWith('/app')) || cs[0];
    if (w) {
      await w.focus().catch(() => {});
      if (peer) w.postMessage({ type: 'open-chat', peer });
      return;
    }
    return self.clients.openWindow(peer ? `/app?chat=${encodeURIComponent(peer)}` : '/app');
  }));
});
