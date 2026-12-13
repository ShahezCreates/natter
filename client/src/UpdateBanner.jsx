import { useEffect, useRef, useState } from 'react';
import { canUpdate, checkForUpdate, applyUpdate } from './update.js';
import { APP_NAME } from './brand.js';

const EVERY = 10 * 60 * 1000; // check at most every 10 minutes when the app comes back

// "New version ready, Update" card for the Android app.
export default function UpdateBanner() {
  const [update, setUpdate] = useState(null);
  const [state, setState] = useState('idle'); // idle | busy | install | error
  const [percent, setPercent] = useState(0);
  const [hidden, setHidden] = useState(false);
  const lastCheck = useRef(0);
  const waitingForPermission = useRef(false);

  useEffect(() => {
    if (!canUpdate) return;
    const check = () => {
      if (document.hidden || Date.now() - lastCheck.current < EVERY) return;
      lastCheck.current = Date.now();
      checkForUpdate().then((u) => { if (u) { setUpdate(u); setHidden(false); } }).catch(() => {});
    };
    const onVisible = () => {
      if (document.hidden) return;
      // Back from "Allow from this source": carry on with the install.
      if (waitingForPermission.current) { waitingForPermission.current = false; run(); return; }
      check();
    };
    const t = setTimeout(check, 3000);
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', onVisible); };
  }, [update]);

  async function run() {
    if (!update) return;
    setState('busy');
    setPercent(0);
    try {
      const res = await applyUpdate(update, setPercent);
      if (update.kind === 'apk') {
        if (res?.needsPermission) waitingForPermission.current = true;
        setState('install');
      }
      // A 'web' update reloads the app by itself.
    } catch {
      setState('error');
    }
  }

  if (!update || hidden) return null;
  const busy = state === 'busy';
  let text = `A new version of ${APP_NAME} is ready.`;
  if (busy) text = percent ? `Downloading… ${percent}%` : 'Getting the update…';
  else if (state === 'install') text = waitingForPermission.current
    ? 'Turn on "Allow from this source", then come back.'
    : 'Tap Install on the next screen to finish.';
  else if (state === 'error') text = "Update didn't finish. Check your internet and try again.";

  return (
    <div className="update-bar pop" role="status">
      <span>{text}</span>
      {busy ? <i className="update-progress" style={{ width: `${percent}%` }} /> : (
        <>
          <button className="cta small" onClick={run}>{state === 'idle' ? 'Update' : 'Try again'}</button>
          <button className="update-later" onClick={() => setHidden(true)} aria-label="Later">Later</button>
        </>
      )}
    </div>
  );
}
