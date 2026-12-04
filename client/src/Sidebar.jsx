import { useRef, useState } from 'react';
import { api, uploadFile } from './api.js';
import { useStore, openChat, logout, previewOf, updateProfile } from './store.js';
import Avatar from './Avatar.jsx';
import { displayName, timeLabel } from './util.js';
import { Plus, Logout, Check, Camera } from './Icons.jsx';

export default function Sidebar() {
  const { me, chats, online, activeChat, typing, connected } = useStore();
  const [adding, setAdding] = useState(false);
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState(false);

  const list = Object.values(chats)
    .filter((c) => !filter || displayName(c.user).toLowerCase().includes(filter.toLowerCase()) || c.user.phone?.includes(filter))
    .sort((a, b) => (b.lastMessage?.createdAt || Infinity) - (a.lastMessage?.createdAt || Infinity));

  async function startChat(e) {
    e.preventDefault();
    setError('');
    try {
      const user = await api(`/api/users/lookup?phone=${encodeURIComponent(phone.replace(/[^\d+]/g, ''))}`);
      if (user.id === me.id) throw new Error("That's your own number");
      setAdding(false); setPhone('');
      openChat(user);
    } catch (err) { setError(err.message); }
  }

  return (
    <aside className="sidebar">
      <header>
        <button className="me-btn" onClick={() => setEditing((e) => !e)} title="Edit profile">
          <Avatar user={me} size={40} />
          <div className="me">
            <b>{me.name}</b>
            <small>{connected ? me.about || me.phone : 'Connecting…'}</small>
          </div>
        </button>
        <button className="icon-btn" title="New chat" onClick={() => setAdding((a) => !a)}><Plus /></button>
        <button className="icon-btn" title="Log out" onClick={() => confirm('Log out of Natter?') && logout()}><Logout /></button>
      </header>
      {editing && <Profile me={me} onClose={() => setEditing(false)} />}
      {adding && (
        <form className="new-chat" onSubmit={startChat}>
          <input autoFocus inputMode="tel" placeholder="Phone number with country code, e.g. +44…" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <button disabled={!phone}>Chat</button>
          {error && <p className="error">{error}</p>}
        </form>
      )}
      <input className="search" placeholder="Search chats" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <ul className="chat-list">
        {list.length === 0 && <li className="empty">No chats yet. Tap + and enter a friend's number to start one.</li>}
        {list.map(({ user, lastMessage: m, unread }) => {
          const isTyping = Date.now() - (typing[user.id] || 0) < 3000;
          return (
            <li key={user.id} className={activeChat === user.id ? 'active' : ''} onClick={() => openChat(user)}>
              <Avatar user={user} online={online[user.id]} />
              <div className="chat-meta">
                <div className="row"><b>{displayName(user)}</b><small className={unread ? 'unread-time' : ''}>{timeLabel(m?.createdAt)}</small></div>
                <div className="row">
                  <span className="preview">
                    {isTyping ? <i className="typing-text">typing…</i> : (
                      <>{m && m.from === me.id && m.type !== 'call' && <Check double={!!m.deliveredAt} read={!!m.readAt} />} {previewOf(m)}</>
                    )}
                  </span>
                  {unread > 0 && <span className="badge">{unread}</span>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function Profile({ me, onClose }) {
  const [name, setName] = useState(me.name);
  const [about, setAbout] = useState(me.about || '');
  const [busy, setBusy] = useState(false);
  const file = useRef(null);

  async function setPhoto(f) {
    if (!f?.type.startsWith('image/')) return;
    setBusy(true);
    try {
      const info = await uploadFile(f);
      await updateProfile({ avatarUrl: info.url });
    } catch (e) { alert(e.message); } finally { setBusy(false); }
  }
  async function save(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try { await updateProfile({ name, about }); onClose(); } catch (err) { alert(err.message); } finally { setBusy(false); }
  }
  return (
    <form className="profile" onSubmit={save}>
      <button type="button" className="avatar-edit" onClick={() => file.current.click()} title="Change profile photo">
        <Avatar user={me} size={96} /><span><Camera /></span>
      </button>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { setPhoto(e.target.files[0]); e.target.value = ''; }} />
      <label>Name<input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} /></label>
      <label>About<input value={about} maxLength={140} placeholder="Hey there! I'm on Natter." onChange={(e) => setAbout(e.target.value)} /></label>
      <small className="muted">{me.phone}</small>
      <div className="row-btns">
        <button type="button" className="secondary" onClick={onClose}>Cancel</button>
        <button disabled={busy || !name.trim()}>Save</button>
      </div>
    </form>
  );
}
