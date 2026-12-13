import { APP_NAME } from './brand.js';
// Bits that differ between the web app and the Android app (Capacitor).
import { Capacitor, registerPlugin } from '@capacitor/core';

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

const PUSH_TOKEN_KEY = 'natter.pushToken';
export const getPushToken = () => localStorage.getItem(PUSH_TOKEN_KEY);

export async function setupPush(registerToken) {
  if (!isNative || !PUSH_ENABLED) return;
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive !== 'granted') perm = await PushNotifications.requestPermissions();
    if (perm.receive !== 'granted') return;
    PushNotifications.addListener('registration', ({ value }) => {
      localStorage.setItem(PUSH_TOKEN_KEY, value);
      registerToken(value);
    });
    PushNotifications.addListener('registrationError', (e) => console.warn('push registration failed', e));
    await PushNotifications.register();
    askFullScreenOnce();
  } catch (e) {
    // Built without Firebase (google-services.json): the app works, but
    // calls only ring while it is open.
    console.warn('push unavailable', e);
  }
}

// ---- Native call and message notifications (Android) ----
// The app draws them itself (see PingdNotifications.java): calls ring full
// screen with Answer and Decline, messages stack per chat.
const Pingd = isNative ? registerPlugin('Pingd') : null;
const quiet = (p) => p?.catch?.(() => {});

// So Decline on a ringing notification can reach the server while the app is closed.
export const setNativeSession = (token) => quiet(Pingd?.setSession({ server: getServer(), token: token || null }));
// The app is showing this call on screen: silence the ringing notification.
export const hideNativeCall = (callId) => quiet(Pingd?.hideCall({ callId }));

// Answer / open-chat taps on notifications, including the one that started the app.
export async function onNotificationAction(handler) {
  if (!Pingd) return;
  Pingd.addListener('action', (a) => a?.action && handler(a));
  const first = await Pingd.takeAction().catch(() => null);
  if (first?.action) handler(first);
}

// Android 14+ asks the user before an app may show a full-screen call over the
// lock screen. Ask once; without it calls still ring as a banner.
const FULLSCREEN_ASKED = 'natter.fullscreenAsked';
async function askFullScreenOnce() {
  if (!Pingd || localStorage.getItem(FULLSCREEN_ASKED)) return;
  const { allowed } = await Pingd.fullScreenStatus().catch(() => ({ allowed: true }));
  if (allowed) return;
  localStorage.setItem(FULLSCREEN_ASKED, '1');
  if (confirm(`Let ${APP_NAME} show incoming calls on the full screen, even when your phone is locked? Turn on "Allow full screen notifications" on the next screen.`)) {
    quiet(Pingd.openFullScreenSettings());
  }
}

// For the "Test notifications" button: what this phone has set up.
export async function localPushStatus() {
  if (!isNative) return { native: false };
  let permission = 'unknown';
  try {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    permission = (await PushNotifications.checkPermissions()).receive;
  } catch {}
  const fullScreen = await Pingd?.fullScreenStatus().then((r) => r.allowed).catch(() => null);
  return { native: true, builtWithFirebase: PUSH_ENABLED, permission, registered: !!getPushToken(), fullScreen };
}
export const openNotificationSettings = () => quiet(Pingd?.openFullScreenSettings());
