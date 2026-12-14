import { useState } from 'react';
import { useUpdate, runUpdate, checkForUpdate } from './update.js';
import { APP_NAME } from './brand.js';

export function updateText(u) {
  switch (u.status) {
    case 'checking': return 'Checking for updates…';
    case 'latest': return `You're on the latest version (${u.installed}).`;
    case 'available': return `Version ${u.latest} is ready. You have ${u.installed}.`;
    case 'downloading': return u.percent ? `Downloading… ${u.percent}%` : 'Getting the update…';
    case 'install': return 'Tap Install on the next screen to finish.';
    case 'permission': return 'Turn on "Allow from this source", then come back.';
    case 'error': return `Update didn't finish: ${u.error}`;
    default: return `Version ${u.installed}`;
  }
}

// Floating "new version ready, Update" card for the Android app.
export default function UpdateBanner() {
  const u = useUpdate();
  const [hidden, setHidden] = useState(null); // the version the user said "Later" to
  const show = ['available', 'downloading', 'install', 'permission'].includes(u.status) || (u.status === 'error' && u.kind);
  if (!show || hidden === u.latest) return null;
  const busy = u.status === 'downloading';
  const text = u.status === 'available' ? `A new version of ${APP_NAME} is ready.` : updateText(u);
  return (
    <div className="update-bar pop" role="status">
      <span>{text}</span>
      {busy ? <i className="update-progress" style={{ width: `${u.percent}%` }} /> : (
        <>
          <button className="cta small" onClick={runUpdate}>{u.status === 'available' ? 'Update' : 'Try again'}</button>
          <button className="update-later" onClick={() => setHidden(u.latest)} aria-label="Later">Later</button>
        </>
      )}
    </div>
  );
}

// "App version" row for the Profile tab: always says where you stand.
export function UpdateRow() {
  const u = useUpdate();
  const busy = ['checking', 'downloading'].includes(u.status);
  const canApply = u.status === 'available' || (u.status === 'error' && u.kind);
  return (
    <div className="setting update-row">
      <span className="field-text"><small>App version</small><span>{updateText(u)}</span></span>
      {canApply
        ? <button className="cta small" onClick={runUpdate}>Update</button>
        : <button className="update-check" disabled={busy || u.status === 'install' || u.status === 'permission'} onClick={() => checkForUpdate()}>{u.status === 'checking' ? 'Checking…' : 'Check for updates'}</button>}
      {u.status === 'downloading' && <i className="update-progress" style={{ width: `${u.percent}%` }} />}
    </div>
  );
}
