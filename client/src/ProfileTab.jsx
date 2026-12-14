import { useRef, useState } from 'react';
import { api, setToken } from './api.js';
import { useStore, updateProfile, setAvatar, logout, registerPushToken } from './store.js';
import Avatar from './Avatar.jsx';
import Lightbox from './Lightbox.jsx';
import Starred from './Starred.jsx';
import Admin from './Admin.jsx';
import { squarePhoto } from './photo.js';
import { THEMES, getTheme, setTheme } from './theme.js';
import { APP_NAME, APK_URL } from './brand.js';
import { isNative, localPushStatus, getPushToken, getPushStatus, pushDebug } from './native.js';
import { notifyPermission } from './notify.js';
import { UpdateRow } from './UpdateBanner.jsx';
import { canUpdate } from './update.js';
import { Camera, Pencil, Copy, Star, Shield, Logout, Download, Moon, Check, Close, Back } from './Icons.jsx';

const ABOUT_IDEAS = ['Available', 'Busy', 'At school', 'At work', 'In a meeting', 'Sleeping 😴', 'Battery about to die 🔋', 'Only urgent calls'];

// The Profile tab: your photo, name, "about" line and settings.
export default function ProfileTab() {
  const me = useStore((s) => s.me);
  const [page, setPage] = useState(null); // null | 'starred'
  const [viewPhoto, setViewPhoto] = useState(false);
  const [admin, setAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const picker = useRef(null);

  async function pickPhoto(file) {
    if (!file) return;
    setBusy(true); setNote('');
    try { await setAvatar(await squarePhoto(file)); setNote('Profile photo updated'); } catch (e) { setNote(e.message); } finally { setBusy(false); }
  }
  async function removePhoto() {
    if (!confirm('Remove your profile photo?')) return;
    setBusy(true);
    try { await setAvatar(null); setNote('Profile photo removed'); } catch (e) { setNote(e.message); } finally { setBusy(false); }
  }

  if (page === 'starred') {
    return (
      <div className="tab-page">
        <div className="tab-title"><button className="icon-btn" onClick={() => setPage(null)} aria-label="Back"><Back /></button><h2>Starred messages</h2></div>
        <Starred />
      </div>
    );
  }

  return (
    <div className="tab-page profile-tab">
      <section className="profile-hero">
        <div className={`hero-photo ${busy ? 'busy' : ''}`}>
          <Avatar user={me} size={132} onClick={() => (me.avatarUrl ? setViewPhoto(true) : picker.current.click())} />
          <button className="photo-btn" title="Change profile photo" aria-label="Change profile photo" onClick={() => picker.current.click()}><Camera size={20} /></button>
          <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => { pickPhoto(e.target.files[0]); e.target.value = ''; }} />
        </div>
        {me.avatarUrl && <button className="link small-link" onClick={removePhoto}>Remove photo</button>}
        {note && <small className="note">{note}</small>}
      </section>

      <EditableRow label="Name" value={me.name} max={50} required onSave={(name) => updateProfile({ name })} />
      <EditableRow label="About" value={me.about || ''} max={140} placeholder={`Hey there! I'm on ${APP_NAME}.`} ideas={ABOUT_IDEAS}
        onSave={(about) => updateProfile({ about })} />
      <UsernameRow username={me.username} />

      <button className="setting tappable" onClick={() => setPage('starred')}>
        <span className="setting-label"><Star size={18} /> Starred messages</span><span className="chev">›</span>
      </button>
      {me.isAdmin && (
        <button className="setting tappable" onClick={() => setAdmin(true)}>
          <span className="setting-label"><Shield size={18} /> Admin</span><span className="chev">›</span>
        </button>
      )}
      <PasswordChange />
      <TestNotifications />
      {canUpdate && <UpdateRow />}
      {!isNative && (
        <a className="setting tappable" href={APK_URL} download="pingd.apk" rel="noopener">
          <span className="setting-label"><Download size={18} /> Get the Android app</span><span className="chev">›</span>
        </a>
      )}
      <button className="setting tappable danger" onClick={() => confirm(`Log out of ${APP_NAME}? Your chats stay saved on this device.`) && logout()}>
        <span className="setting-label"><Logout size={18} /> Log out</span>
      </button>
      <p className="fine-print">Your photo, name and about are visible to people you chat with. Chats and files are saved only on this device.</p>

      {viewPhoto && <Lightbox src={me.avatarUrl} title={me.name} onClose={() => setViewPhoto(false)} />}
      {admin && <Admin me={me} onClose={() => setAdmin(false)} />}
    </div>
  );
}

function EditableRow({ label, value, max, placeholder, required, ideas, onSave }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const start = () => { setText(value); setError(''); setEditing(true); };
  async function save(next = text) {
    if (required && !next.trim()) return setError(`${label} can't be empty`);
    setSaving(true);
    try { await onSave(next.trim()); setEditing(false); } catch (e) { setError(e.message); } finally { setSaving(false); }
  }
  if (!editing) {
    return (
      <button className="setting field tappable" onClick={start}>
        <span className="field-text"><small>{label}</small><span className={value ? '' : 'muted'}>{value || placeholder}</span></span>
        <Pencil size={17} />
      </button>
    );
  }
  return (
    <form className="setting field editing pop" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <label className="field-text"><small>{label} <i>{max - text.length}</i></small>
        <input autoFocus value={text} maxLength={max} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />
      </label>
      <button type="button" className="icon-btn" aria-label="Cancel" onClick={() => setEditing(false)}><Close size={18} /></button>
      <button className="icon-btn ok" aria-label="Save" disabled={saving}><Check /></button>
      {ideas && (
        <div className="ideas">
          {ideas.map((i) => <button type="button" key={i} onClick={() => save(i)}>{i}</button>)}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function UsernameRow({ username }) {
  const [copied, setCopied] = useState(false);
  return (
    <button className="setting field tappable" onClick={() => { navigator.clipboard?.writeText(`@${username}`); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
      <span className="field-text"><small>Username · friends find you with this</small><span className="mono">@{username}</span></span>
      {copied ? <small className="copied">copied</small> : <Copy size={17} />}
    </button>
  );
}

function ThemePicker() {
  const [theme, setT] = useState(getTheme);
  return (
    <div className="seg">
      {THEMES.map(([id, label]) => (
        <button key={id} className={theme === id ? 'on' : ''} onClick={() => { setTheme(id); setT(id); }}>{label}</button>
      ))}
    </div>
  );
}

function PasswordChange() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  async function change(e) {
    e.preventDefault();
    setMsg('');
    try {
      const { token } = await api('/api/me/password', { method: 'POST', body: { current, password: next } });
      setToken(token);
      setCurrent(''); setNext(''); setOpen(false);
      setMsg('Password changed. Your other devices are signed out.');
    } catch (err) { setMsg(err.message); }
  }
  if (!open) return (
    <button className="setting tappable" onClick={() => setOpen(true)}>
      <span className="setting-label">🔑 Change password</span>{msg ? <small className="copied">{msg}</small> : <span className="chev">›</span>}
    </button>
  );
  return (
    <form className="setting password pop" onSubmit={change}>
      <label>Current password<input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
      <label>New password (8+ characters)<input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
      {msg && <p className="error">{msg}</p>}
      <div className="row-btns">
        <button type="button" className="secondary" onClick={() => { setOpen(false); setMsg(''); }}>Cancel</button>
        <button disabled={!current || next.length < 8}>Change password</button>
      </div>
    </form>
  );
}

// Checks every link in the chain and sends a test notification.
function TestNotifications() {
  const [lines, setLines] = useState(null);
  async function run() {
    setLines(['Checking…']);
    const out = [];
    const local = await localPushStatus();
    if (local.native) {
      if (!local.builtWithFirebase) out.push('✗ This copy of the app was built without Firebase. Install the latest pingd.apk.');
      if (local.permission !== 'granted') out.push('✗ Notifications are turned off for pingd. Turn them on in Android Settings → Apps → pingd → Notifications.');
      const st = local.status;
      if (st?.step === 'firebase-error') out.push(`✗ Firebase refused this phone: ${st.detail}`);
      if (st?.step === 'firebase-timeout') out.push('✗ Firebase never answered this phone. Check that Google Play services is installed and up to date, then reopen the app.');
      if (!local.registered && local.builtWithFirebase && local.permission === 'granted' && !/firebase/.test(st?.step || '')) out.push('✗ This phone has no notification token yet. Close the app fully and reopen it.');
      // Send this phone's token again right now, so a server that lost it learns it.
      if (local.registered) {
        const ok = await registerPushToken(getPushToken());
        if (!ok) out.push(`✗ The server would not save this phone: ${getPushStatus()?.detail || 'unknown error'}`);
      }
      if (local.fullScreen === false) out.push('• Full-screen calls are off (Settings → Apps → pingd → allow full screen notifications).');
    } else if (notifyPermission() !== 'granted') {
      out.push('✗ Pop-ups are not turned on in this browser yet. Use "Turn on" in the banner, or allow notifications for this site.');
    }
    try {
      const s = await api('/api/push/test', { method: 'POST', body: { delaySeconds: 8 } });
      if (local.native && !s.androidPush) out.push('✗ The server is missing Firebase (FIREBASE_SERVICE_ACCOUNT on Render).');
      const n = local.native ? s.devices.android : s.devices.web;
      out.push(`${n ? '✓' : '✗'} The server knows ${n} ${local.native ? 'phone' : 'browser'}${n === 1 ? '' : 's'} for your account.`);
      const results = local.native ? (s.results?.android || []) : (s.results?.web || []);
      const gone = results.filter((r) => r.gone).length;
      const accepted = results.filter((r) => r.ok).length;
      if (gone) out.push(`• Removed ${gone} old ${local.native ? 'phone' : 'browser'} registration${gone === 1 ? '' : 's'} that no longer work${gone === 1 ? 's' : ''} (from an earlier install).`);
      for (const r of results) if (!r.ok && !r.gone) out.push(`✗ ${local.native ? 'Firebase' : 'The browser'} refused the test notification: ${r.error}`);
      if (accepted) out.push(`✓ ${local.native ? 'Firebase' : 'The browser'} accepted the test notification.`);
      if (local.native && accepted) {
        // Did it reach this phone, and could the app show it?
        const sentAt = Date.now() - 2000;
        let dbg = null;
        for (let i = 0; i < 10; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          dbg = await pushDebug();
          if (dbg?.lastPushAt > sentAt) break;
        }
        if (!dbg) out.push('✗ This app version cannot check delivery. Install the latest pingd.apk.');
        else if (dbg.lastPushAt > sentAt) {
          if (dbg.lastShowError) out.push(`✗ It reached this phone, but the app could not show it: ${dbg.lastShowError}`);
          else out.push('✓ It reached this phone. You should see a pingd notification now.');
        } else out.push('✗ It did not reach this phone within 10 seconds. Turn off battery saving for pingd (Settings → Apps → pingd → Battery → Unrestricted) and check your internet.');
        if (dbg && !dbg.notificationsEnabled) out.push('✗ Android has notifications turned off for pingd.');
        if (dbg && !dbg.messagesChannelOn) out.push('✗ The "Messages" notification category is turned off for pingd in Android settings.');
        if (dbg && !dbg.callsChannelOn) out.push('✗ The "Incoming calls" notification category is turned off for pingd in Android settings.');
      }
      if (n && accepted) out.push(`A test notification was sent now. Next ${local.native ? 'press Home (leave the app)' : 'switch to another tab'}: a second one should arrive in about 8 seconds.`);
    } catch (e) {
      out.push(`✗ Could not reach the server: ${e.message}`);
    }
    setLines(out);
  }
  return (
    <div className="test-notify">
      <button type="button" className="setting tappable" onClick={run}>
        <span className="setting-label">🔔 Test notifications</span><span className="chev">›</span>
      </button>
      {lines && <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
    </div>
  );
}
