// In-app update for the Android app (native side: AppUpdater.java).
// Most builds only change the screens: those download in a few seconds and
// switch over with no installer. Builds that change native Android code
// download the new APK and open Android's installer.
import { registerPlugin } from '@capacitor/core';
import { isNative } from './native.js';

// The build number of the screens running now. CI sets it; local builds are 0 and never update.
export const BUILD = Number(import.meta.env.VITE_BUILD || 0);
const Pingd = isNative ? registerPlugin('Pingd') : null;
export const canUpdate = !!Pingd && BUILD > 0;

// Tell the native side these screens started fine, so it keeps them.
if (Pingd) Pingd.updateStarted().catch(() => {});

/** null when up to date, else { build, kind: 'web' | 'apk' }. */
export async function checkForUpdate() {
  if (!canUpdate) return null;
  const v = await Pingd.checkUpdate();
  if (!v?.build || v.build <= BUILD) return null;
  return { build: v.build, kind: v.sameNative ? 'web' : 'apk' };
}

/** Resolves when done; for 'apk', { needsPermission } if Android asked to allow installs first. */
export async function applyUpdate(update, onProgress) {
  const sub = await Pingd.addListener('updateProgress', (e) => onProgress?.(e.percent));
  try {
    if (update.kind === 'web') return await Pingd.applyWebUpdate({ build: update.build });
    return await Pingd.installApk({ build: update.build });
  } finally {
    sub.remove();
  }
}
