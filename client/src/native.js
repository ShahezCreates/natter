import { APP_NAME } from './brand.js';
// Bits that differ between the web app and the Android app (Capacitor).
import { Capacitor } from '@capacitor/core';

export const isNative = Capacitor.isNativePlatform();
const SERVER_KEY = 'natter.server';

// The web app talks to the server it was loaded from. The Android app is
// bundled, so it asks once for the server address.
// A build can preset the address (VITE_DEFAULT_SERVER), so users never have to type it.
const DEFAULT_SERVER = (import.meta.env.VITE_DEFAULT_SERVER || '').replace(/\/+$/, '');
export const getServer = () => (isNative ? (localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER) : '');
export const setServer = (url) => localStorage.setItem(SERVER_KEY, url.replace(/\/+$/, ''));
export const abs = (url) => (url && url.startsWith('/') ? getServer() + url : url);

export async function checkServer(url) {
  const clean = url.trim().replace(/\/+$/, '');
  const withScheme = /^https?:\/\//.test(clean) ? clean : `https://${clean}`;
  const res = await fetch(`${withScheme}/api/health`).catch(() => null);
  if (!res?.ok) throw new Error(`Couldn't reach a ${APP_NAME} server at ${withScheme}`);
  return withScheme;
}

// Push notifications so calls ring and messages arrive while the app is closed.
// Only builds that include Firebase (google-services.json) may register: without
// it Android's Firebase throws on a background thread and the whole app closes,
// which no try/catch here can stop. The build sets VITE_PUSH=1 when Firebase is in.
const PUSH_ENABLED = import.meta.env.VITE_PUSH === '1';

export async function setupPush(registerToken) {
  if (!isNative || !PUSH_ENABLED) return;
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    await PushNotifications.createChannel({
      id: 'calls', name: 'Incoming calls', description: 'Rings when someone calls you',
      importance: 5, visibility: 1, sound: 'ringtone.wav', vibration: true, lights: true,
    });
    await PushNotifications.createChannel({ id: 'messages', name: 'Messages', importance: 4, visibility: 0, vibration: true });
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive !== 'granted') perm = await PushNotifications.requestPermissions();
    if (perm.receive !== 'granted') return;
    PushNotifications.addListener('registration', ({ value }) => registerToken(value));
    PushNotifications.addListener('registrationError', (e) => console.warn('push registration failed', e));
    await PushNotifications.register();
  } catch (e) {
    // Built without Firebase (google-services.json): the app works, but
    // calls only ring while it is open.
    console.warn('push unavailable', e);
  }
}
