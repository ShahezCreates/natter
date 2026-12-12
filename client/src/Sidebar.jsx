import { useState } from 'react';
import { api } from './api.js';
import { useStore, openChat, logout, previewOf, updateProfile } from './store.js';
import Avatar from './Avatar.jsx';
import Wordmark from './Wordmark.jsx';
import { APP_NAME } from './brand.js';
import { displayName, timeLabel } from './util.js';
import { Plus, Logout, Check } from './Icons.jsx';

export default function Sidebar() {
  const { me, chats, online, activeChat, typing, connected } = useStore();
  const [adding, setAdding] = useState(false);
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState(false);

  const list = Object.values(chats)
    .filter((c) => c.lastMessage || c.user.id === activeChat)
    .filter((c) => !filter || displayName(c.user).toLowerCase().includes(filter.toLowerCase()) || c.user.phone?.includes(filter))
    .sort((a, b) => (b.lastMessage?.createdAt || Infinity) - (a.lastMessage?.createdAt || Infinity));

  async function startChat(e) {
    e.preventDefault();
    setError('');
    try {
      const user = await api(`/api/users/lookup?phone=${encodeURIComponent(phone.replace(/\D/g, '').slice(-10))}`);
      if (user.id === me.id) throw new Error("That's your own number");
      setAdding(false); setPhone('');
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
            <small>{connected ? me.about || me.phone : 'Connecting…'}</small>
          </div>
        </button>
        <button className="icon-btn light" title="Log out" onClick={() => confirm(`Log out of ${APP_NAME}? Your chats stay saved on this device.`) && logout()}><Logout /></button>
      </header>
      {editing && <Profile me={me} onClose={() => setEditing(false)} />}
      {adding && (
        <form className="new-chat pop" onSubmit={startChat}>
          <label className="phone-field small">
            <span className="prefix">+91</span>
            <input autoFocus inputMode="numeric" placeholder="Friend's mobile number" maxLength={14} value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d ]/g, ''))} />
          </label>
          <button className="cta small" disabled={phone.replace(/\D/g, '').length < 10}>Chat</button>
          {error && <p className="error">{error}</p>}
        </form>
      )}
      <input className="search" placeholder="Search chats" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <ul className="chat-list">
        {list.length === 0 && (
          <li className="empty">
            <span className="empty-emoji">💬</span>
            No chats yet. Tap the <b>+</b> button and enter a friend's number.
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
      <small className="muted">{me.phone} · chats are saved only on this device</small>
      <div className="row-btns">
        <button type="button" className="secondary" onClick={onClose}>Cancel</button>
        <button disabled={busy || !name.trim()}>Save</button>
      </div>
    </form>
  );
}
