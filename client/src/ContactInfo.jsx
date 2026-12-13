import { useState } from 'react';
import { useStore } from './store.js';
import { useLocalFile } from './files.js';
import Avatar from './Avatar.jsx';
import Lightbox from './Lightbox.jsx';
import Starred, { jumpTo } from './Starred.jsx';
import { displayName, lastSeenLabel } from './util.js';
import { Phone, Video, Search, Close, Image, Star } from './Icons.jsx';

// Someone's profile: photo, name, username, about, shared photos and starred messages.
export default function ContactInfo({ user, onClose, onCall, onSearch }) {
  const { messages, online, typing } = useStore();
  const [viewPhoto, setViewPhoto] = useState(false);
  const [section, setSection] = useState('media');
  const list = messages[user.id] || [];
  const media = list.filter((m) => (m.type === 'image' || m.type === 'video') && m.meta?.fileId).reverse();
  const starredCount = list.filter((m) => m.starred && m.type !== 'deleted').length;
  const isTyping = Date.now() - (typing[user.id] || 0) < 3000;
  const status = isTyping ? 'typing…' : online[user.id] ? 'online' : lastSeenLabel(user.lastSeen);

  return (
    <aside className="contact-info" role="dialog" aria-label={`${displayName(user)}'s profile`}>
      <div className="tab-title">
        <button className="icon-btn" onClick={onClose} aria-label="Close"><Close /></button>
        <h2>Contact info</h2>
      </div>
      <div className="contact-scroll">
        <section className="profile-hero">
          <Avatar user={user} size={132} onClick={user.avatarUrl ? () => setViewPhoto(true) : undefined} />
          <h3>{displayName(user)}</h3>
          {user.username && <span className="mono muted">@{user.username}</span>}
          <small className={`status ${online[user.id] ? 'on' : ''}`}>{status}</small>
          <div className="hero-actions">
            <button onClick={() => onCall('audio')}><Phone /> Voice</button>
            <button onClick={() => onCall('video')}><Video /> Video</button>
            <button onClick={onSearch}><Search /> Search</button>
          </div>
        </section>
        <div className="setting static">
          <span className="field-text"><small>About</small><span className={user.about ? '' : 'muted'}>{user.about || 'Nothing here yet'}</span></span>
        </div>
        <div className="seg wide">
          <button className={section === 'media' ? 'on' : ''} onClick={() => setSection('media')}><Image size={16} /> Media · {media.length}</button>
          <button className={section === 'starred' ? 'on' : ''} onClick={() => setSection('starred')}><Star size={16} /> Starred · {starredCount}</button>
        </div>
        {section === 'media' && (media.length ? (
          <div className="media-grid">
            {media.map((m) => <Thumb key={m.id} m={m} onClick={() => { onClose(); jumpTo(user, m.id); }} />)}
          </div>
        ) : <div className="empty-list"><Image size={30} /><p>Photos and videos you share with {displayName(user)} show up here.</p></div>)}
        {section === 'starred' && <Starred peer={user.id} />}
      </div>
      {viewPhoto && <Lightbox src={user.avatarUrl} title={displayName(user)} onClose={() => setViewPhoto(false)} />}
    </aside>
  );
}

function Thumb({ m, onClick }) {
  const version = useStore((s) => s.fileVersion);
  const { url } = useLocalFile(m.meta.fileId, version);
  return (
    <button className="thumb" onClick={onClick} title={m.meta.name}>
      {!url ? <span className="spinner" /> : m.type === 'image' ? <img src={url} alt="" /> : <><video src={url} muted preload="metadata" /><i>▶</i></>}
    </button>
  );
}
