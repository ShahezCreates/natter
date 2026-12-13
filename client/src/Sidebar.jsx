import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useStore, openChat, previewOf } from './store.js';
import Avatar from './Avatar.jsx';
import Wordmark from './Wordmark.jsx';
import ProfileTab from './ProfileTab.jsx';
import CallsTab from './CallsTab.jsx';
import { APP_NAME, APK_URL } from './brand.js';
import { notifyPermission, enableNotifications, onNotifyChange } from './notify.js';
import { isNative } from './native.js';
import { displayName, timeLabel } from './util.js';
import { Plus, Check, Download, Chats, Phone, User } from './Icons.jsx';

const TABS = [['chats', 'Chats', Chats], ['calls', 'Calls', Phone], ['profile', 'Profile', User]];

export default function Sidebar() {
  const { me, chats, online, activeChat, typing, connected } = useStore();
  const [adding, setAdding] = useState(false);
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [tab, setTab] = useState('chats');
  const missed = Object.values(chats).reduce((n, c) => n + (c.unread || 0), 0);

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
        <button className="me-btn" onClick={() => setTab('profile')} title="Your profile">
          <Avatar user={me} size={42} />
          <div className="me">
            <b>{me.name}</b>
            <small>{connected ? me.about || `@${me.username}` : 'Connecting…'}</small>
          </div>
        </button>
      </header>
      {tab === 'profile' && <ProfileTab />}
      {tab === 'calls' && <CallsTab />}
      {tab === 'chats' && !isNative && (
        <a className="get-apk" href={APK_URL} download="pingd.apk" rel="noopener">
          <Download size={18} /> Get the Android app
        </a>
      )}
      {tab === 'chats' && <>
      <NotifyBanner />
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
      </>}
      <nav className="tabbar" role="tablist">
        {TABS.map(([id, label, Icon]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
            <span className="tab-icon">{id === 'profile' ? <Avatar user={me} size={24} /> : <Icon size={22} />}
              {id === 'chats' && missed > 0 && <i className="tab-badge">{missed > 99 ? '99+' : missed}</i>}</span>
            {label}
          </button>
        ))}
      </nav>
    </aside>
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
