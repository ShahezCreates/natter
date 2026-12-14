// In-app update for the Android app (native side: AppUpdater.java).
// Most builds only change the screens: those download in a few seconds and
// switch over with no installer. Builds that change native Android code
// download the new APK and open Android's installer.
//
// The banner and the "App version" row in Profile share this one state.
import { useSyncExternalStore } from 'react';
import { registerPlugin } from '@capacitor/core';
import { isNative } from './native.js';

// The build number of the screens running now. CI sets it; local builds are 0.
export const BUILD = Number(import.meta.env.VITE_BUILD || 0);
const Pingd = isNative ? registerPlugin('Pingd') : null;
export const canUpdate = !!Pingd && BUILD > 0;

// Tell the native side these screens started fine, so it keeps them.
if (Pingd) Pingd.updateStarted().catch(() => {});

// status: idle | checking | latest | available | downloading | install | permission | error
let state = { status: 'idle', installed: BUILD, latest: null, kind: null, percent: 0, error: '', checkedAt: 0 };
const listeners = new Set();
const set = (patch) => { state = { ...state, ...patch }; listeners.forEach((l) => l()); };
export const useUpdate = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state);

let checking = null;
/** Asks the release which build is newest. quiet: a failed background check stays silent. */
export function checkForUpdate({ quiet = false } = {}) {
  if (!canUpdate) return Promise.resolve(state);
  if (['downloading', 'install', 'permission'].includes(state.status)) return Promise.resolve(state);
  if (checking) return checking;
  const before = state.status;
  if (!quiet) set({ status: 'checking', error: '' });
  checking = Pingd.checkUpdate()
    .then((v) => {
      // What is installed: the newer of the screens running now and the APK itself.
      const installed = Math.max(BUILD, Number(v.apkBuild) || 0);
      const latest = Number(v.build) || 0;
      if (!latest) throw new Error('The update server gave no version');
      if (latest <= installed) set({ status: 'latest', installed, latest, kind: null, error: '', checkedAt: Date.now() });
      else set({ status: 'available', installed, latest, kind: v.sameNative ? 'web' : 'apk', error: '', checkedAt: Date.now() });
    })
    .catch((e) => {
      if (quiet) set({ status: before === 'checking' ? 'idle' : before });
      else set({ status: 'error', error: friendly(e) });
    })
    .finally(() => { checking = null; });
  return checking;
}

/** Downloads and applies the newest build. */
export async function runUpdate() {
  if (!canUpdate || !state.latest || !state.kind) return;
  set({ status: 'downloading', percent: 0, error: '' });
  const sub = await Pingd.addListener('updateProgress', (e) => set({ percent: e.percent }));
  try {
    if (state.kind === 'web') {
      await Pingd.applyWebUpdate({ build: state.latest });
      // The app reloads itself onto the new screens.
    } else {
      const res = await Pingd.installApk({ build: state.latest });
      set({ status: res?.needsPermission ? 'permission' : 'install' });
    }
  } catch (e) {
    set({ status: 'error', error: friendly(e) });
  } finally {
    sub.remove();
  }
}

// Back from Android's "Allow from this source" screen or its installer.
if (canUpdate) {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (state.status === 'permission') runUpdate();
    else if (state.status === 'install') set({ status: 'available' }); // installer was closed without installing
    else if (Date.now() - state.checkedAt > 10 * 60 * 1000) checkForUpdate({ quiet: true });
  });
  setTimeout(() => checkForUpdate({ quiet: true }), 3000);
}

function friendly(e) {
  const m = String(e?.message || e || '');
  if (/Unable to resolve host|UnknownHost|timeout|timed out|failed to connect|Network/i.test(m)) return "Couldn't reach the update server. Check your internet.";
  if (/answered 404/.test(m)) return 'A new version is being published right now. Try again in a minute.';
  return m || 'Something went wrong';
}
