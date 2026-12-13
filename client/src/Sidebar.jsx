import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useStore, openChat, logout, previewOf, updateProfile } from './store.js';
import Avatar from './Avatar.jsx';
import Wordmark from './Wordmark.jsx';
import { APP_NAME, APK_URL } from './brand.js';
import { isNative, localPushStatus } from './native.js';
import { displayName, timeLabel } from './util.js';
import { Plus, Logout, Check, Shield, Download } from './Icons.jsx';
import Admin from './Admin.jsx';
import { setToken } from './api.js';
import { notifyPermission, enableNotifications, onNotifyChange } from './notify.js';

export default function Sidebar() {
  const { me, chats, online, activeChat, typing, connected } = useStore();
  const [adding, setAdding] = useState(false);
  const [username, setUsername] = useState('');
  const [admin, setAdmin] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState(false);

  const list = Object.values(chats)
    .filter((c) => c.lastMessage || c.user.id === activeChat)
    .filter((c) => !filter || displayName(c.user).toLowerCase().includes(filter.toLowerCase()) || c.user.username?.toLowerCase().includes(filter.toLowerCase().replace(/^@/, '')))
    .sort((a, b) => (b.lastMessage?.createdAt || Infinity) - (a.lastMessage?.createdAt || Infinity));

  async function startChat(e) {
    e.preventDefault();
    setError('');
    try {
      const user = await api(`/api/users/lookup?username=${encodeURIComponent(username.trim().replace(/^@/, ''))}`);
      if (user.id === me.id) throw new Error("That's you!");
      setAdding(false); setUsername('');
      openChat(user);
    } catch (err) { setError(err.message); }
  }

  return (
    <aside className="sidebar">
      <div className="side-brand">
        <Wordmark caret={false} />
        <span className={`daemon ${connected ? 'up' : ''}`}>{connected ? 'running' : 'starting…'}</span>
      </div>
      <header className="side-head">
        <button className="me-btn" onClick={() => setEditing((e) => !e)} title="Edit profile">
          <Avatar user={me} size={42} />
          <div className="me">
            <b>{me.name}</b>
            <small>{connected ? me.about || `@${me.username}` : 'Connecting…'}</small>
          </div>
        </button>
        {me.isAdmin && <button className="icon-btn light" title="Admin" onClick={() => setAdmin(true)}><Shield /></button>}
        <button className="icon-btn light" title="Log out" onClick={() => confirm(`Log out of ${APP_NAME}? Your chats stay saved on this device.`) && logout()}><Logout /></button>
      </header>
      {!isNative && (
        <a className="get-apk" href={APK_URL} download="pingd.apk" rel="noopener">
          <Download size={18} /> Get the Android app
        </a>
      )}
      <NotifyBanner />
      {editing && <Profile me={me} onClose={() => setEditing(false)} />}
      {admin && <Admin me={me} onClose={() => setAdmin(false)} />}
      {adding && (
        <form className="new-chat pop" onSubmit={startChat}>
          <label className="phone-field small">
            <span className="prefix">@</span>
            <input autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="friend's username" maxLength={21}
              value={username} onChange={(e) => setUsername(e.target.value.replace(/[^A-Za-z0-9_.@]/g, ''))} />
          </label>
          <button className="cta small" disabled={username.replace(/^@/, '').length < 3}>Chat</button>
          {error && <p className="error">{error}</p>}
        </form>
      )}
      <input className="search" placeholder="Search chats" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <ul className="chat-list">
        {list.length === 0 && (
          <li className="empty">
            <span className="empty-emoji">💬</span>
            No chats yet. Tap the <b>+</b> button and enter a friend's username.
          </li>
        )}
        {list.map(({ user, lastMessage: m, unread }, i) => {
          const isTyping = Date.now() - (typing[user.id] || 0) < 3000;
          return (
            <li key={user.id} style={{ '--i': i }} className={activeChat === user.id ? 'active' : ''} onClick={() => openChat(user)}>
              <Avatar user={user} online={online[user.id]} />
              <div className="chat-meta">
                <div className="row"><b>{displayName(user)}</b><small className={unread ? 'unread-time' : ''}>{timeLabel(m?.createdAt)}</small></div>
                <div className="row">
                  <span className="preview">
                    {isTyping ? <i className="typing-text">typing…</i> : (
                      <>{m && m.from === me.id && m.type !== 'call' && m.type !== 'deleted' && <Check double={!!m.deliveredAt} read={!!m.readAt} />} {previewOf(m)}</>
                    )}
                  </span>
                  {unread > 0 && <span className="badge">{unread}</span>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <button className={`fab ${adding ? 'open' : ''}`} title="New chat" onClick={() => setAdding((a) => !a)}><Plus size={26} /></button>
    </aside>
  );
}

function Profile({ me, onClose }) {
  const [name, setName] = useState(me.name);
  const [about, setAbout] = useState(me.about || '');
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try { await updateProfile({ name, about }); onClose(); } catch (err) { alert(err.message); } finally { setBusy(false); }
  }
  return (
    <form className="profile pop" onSubmit={save}>
      <Avatar user={{ ...me, name }} size={84} />
      <label>Name<input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} /></label>
      <label>About<input value={about} maxLength={140} placeholder={`Hey there! I'm on ${APP_NAME}.`} onChange={(e) => setAbout(e.target.value)} /></label>
      <small className="muted">@{me.username} · chats are saved only on this device</small>
      <PasswordChange />
      <TestNotifications />
      <div className="row-btns">
        <button type="button" className="secondary" onClick={onClose}>Cancel</button>
        <button disabled={busy || !name.trim()}>Save</button>
      </div>
    </form>
  );
}

function PasswordChange() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  async function change() {
    setMsg('');
    try {
      const { token } = await api('/api/me/password', { method: 'POST', body: { current, password: next } });
      setToken(token);
      setCurrent(''); setNext(''); setOpen(false);
      setMsg('Password changed. Your other devices are signed out.');
    } catch (err) { setMsg(err.message); }
  }
  if (!open) return (
    <>
      {msg && <small className="muted">{msg}</small>}
      <button type="button" className="link" onClick={() => setOpen(true)}>Change password</button>
    </>
  );
  return (
    <>
      <label>Current password<input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></label>
      <label>New password (8+ characters)<input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></label>
      {msg && <p className="error">{msg}</p>}
      <div className="row-btns">
        <button type="button" className="secondary" onClick={() => { setOpen(false); setMsg(''); }}>Cancel</button>
        <button type="button" disabled={!current || next.length < 8} onClick={change}>Change password</button>
      </div>
    </>
  );
}

// Like WhatsApp Web: ask once, from a click, to show pop-ups for new messages.
function NotifyBanner() {
  const [perm, setPerm] = useState(notifyPermission());
  const [hidden, setHidden] = useState(() => localStorage.getItem('natter.notifyBannerHidden') === '1');
  useEffect(() => onNotifyChange(setPerm), []);
  if (perm !== 'default' || hidden) return null;
  return (
    <div className="notify-banner">
      <span>🔔 Get a pop-up for every new message, even when {APP_NAME} is in the background.</span>
      <div>
        <button className="cta small" onClick={() => enableNotifications()}>Turn on</button>
        <button className="link-btn" onClick={() => { localStorage.setItem('natter.notifyBannerHidden', '1'); setHidden(true); }}>Not now</button>
      </div>
    </div>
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
      if (!local.registered && local.builtWithFirebase && local.permission === 'granted') out.push('✗ This phone has not registered for notifications yet. Close and reopen the app.');
      if (local.fullScreen === false) out.push('• Full-screen calls are off (Settings → Apps → pingd → allow full screen notifications).');
    } else if (notifyPermission() !== 'granted') {
      out.push('✗ Pop-ups are not turned on in this browser yet. Use "Turn on" in the banner, or allow notifications for this site.');
    }
    try {
      const s = await api('/api/push/test', { method: 'POST', body: { delaySeconds: 8 } });
      if (local.native && !s.androidPush) out.push('✗ The server is missing Firebase (FIREBASE_SERVICE_ACCOUNT on Render).');
      const n = local.native ? s.devices.android : s.devices.web;
      out.push(`${n ? '✓' : '✗'} The server knows ${n} ${local.native ? 'phone' : 'browser'}${n === 1 ? '' : 's'} for your account.`);
      if (n) out.push(`Now ${local.native ? 'press Home (leave the app)' : 'switch to another tab'}. A test notification should arrive in about 8 seconds.`);
    } catch (e) {
      out.push(`✗ Could not reach the server: ${e.message}`);
    }
    setLines(out);
  }
  return (
    <div className="test-notify">
      <button type="button" className="secondary" onClick={run}>Test notifications</button>
      {lines && <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
    </div>
  );
}
