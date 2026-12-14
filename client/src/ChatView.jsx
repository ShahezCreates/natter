import { useEffect, useRef, useState, Fragment } from 'react';
import { useStore, openChat, sendMessage, sendTyping, deleteMessage, retryMessage, previewOf, react, canEdit, editMessage, lastEditable, toggleStar, forwardMessage } from './store.js';
import ContactInfo from './ContactInfo.jsx';
import { useLocalFile } from './files.js';
import { VoiceRecorder, VoicePlayer } from './Voice.jsx';
import { calls } from './calls.js';
import Avatar from './Avatar.jsx';
import Wordmark from './Wordmark.jsx';
import { stickerPacks, stickerSrc, customStickers, addCustomSticker, stickerFromImage, emojis } from './stickers.js';
import { displayName, clock, dayLabel, lastSeenLabel, fileSize, duration } from './util.js';
import { Phone, Video, Send, Clip, Smile, Back, Download, FileIcon, Check, Plus, Mic, Reply, Copy, Trash, Close, Star, Forward, Pencil, Search } from './Icons.jsx';

const QUICK_REACTIONS = ['❤️', '😂', '👍', '😮', '😢', '🙏', '🔥'];

const kindOf = (mime = '') => (mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'audio' : 'file');

export default function ChatView() {
  const { me, activeChat, chats, messages, online, typing } = useStore();
  const chat = chats[activeChat];
  const list = messages[activeChat];
  const bottom = useRef(null);
  const [uploads, setUploads] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(null);
  const [forwarding, setForwarding] = useState(null);
  const [info, setInfo] = useState(false);
  const [search, setSearch] = useState(null); // null = closed, '' = open

  useEffect(() => { setReplyTo(null); setSelected(null); setEditing(null); setInfo(false); setSearch(null); }, [activeChat]);

  // Scroll only the message list. scrollIntoView also scrolled the whole page
  // sideways while the chat slid in on phones, leaving it cut off on the left.
  useEffect(() => {
    const box = bottom.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [list?.length, activeChat]);

  if (!chat) {
    return (
      <main className="chat empty-state">
        <img src="/icon.svg" alt="" width="96" />
        <Wordmark as="h2" />
        <p className="mono-line">$ pick a chat, or hit <b>+</b> to ping someone by their username</p>
      </main>
    );
  }
  const peer = chat.user;
  const isTyping = Date.now() - (typing[peer.id] || 0) < 3000;
  const q = search?.trim().toLowerCase();
  const shown = q ? list?.filter((m) => (m.type === 'text' ? m.body : m.type === 'file' ? m.meta?.name || '' : '').toLowerCase().includes(q)) : list;

  async function sendFiles(files, extra = {}) {
    for (const file of files) {
      const key = crypto.randomUUID();
      setUploads((u) => [...u, { key, name: file.name, progress: 0 }]);
      try {
        const sent = await sendMessage(peer.id, {
          type: extra.type || kindOf(file.type), meta: { ...extra.meta }, replyTo, file,
          onProgress: (p) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x))),
        });
        setReplyTo(null);
        if (sent?.failed) throw new Error('Could not send. Check your internet and tap the message to retry.');
      } catch (e) {
        alert(`${file.name}: ${e.message}`);
      } finally {
        setUploads((u) => u.filter((x) => x.key !== key));
      }
    }
  }

  async function call(media) {
    try { await calls.start(peer, media); } catch (e) { alert(e.name === 'NotAllowedError' ? 'Allow microphone and camera access to make calls.' : e.message); }
  }

  return (
    <main
      className={`chat ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); sendFiles([...e.dataTransfer.files]); }}
    >
      <header>
        <button className="icon-btn back" onClick={() => openChat(null)} aria-label="Back"><Back /></button>
        <Avatar user={peer} size={40} onClick={() => setInfo(true)} />
        <div className="peer tappable" onClick={() => setInfo(true)} title="Contact info">
          <b>{displayName(peer)}</b>
          <small>{isTyping ? 'typing…' : online[peer.id] ? 'online' : lastSeenLabel(peer.lastSeen)}{peer.about ? <span className="peer-about"> · {peer.about}</span> : null}</small>
        </div>
        <button className="icon-btn hide-narrow" title="Search in chat" onClick={() => setSearch((x) => (x === null ? '' : null))}><Search /></button>
        <button className="icon-btn" title="Voice call" onClick={() => call('audio')}><Phone /></button>
        <button className="icon-btn" title="Video call" onClick={() => call('video')}><Video /></button>
      </header>

      {search !== null && (
        <div className="chat-search pop">
          <Search size={18} />
          <input autoFocus placeholder="Search this chat" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setSearch(null)} />
          {q && <small>{shown.length} found</small>}
          <button className="icon-btn" aria-label="Close search" onClick={() => setSearch(null)}><Close size={18} /></button>
        </div>
      )}
      <div className="messages">
        {!list && <p className="center muted">Loading…</p>}
        {list?.length === 0 && <p className="center muted">Say hi to {displayName(peer)} 👋</p>}
        {q && shown.length === 0 && <p className="center muted">No messages with “{search.trim()}”</p>}
        {shown?.map((m, i) => {
          const newDay = i === 0 || new Date(shown[i - 1].createdAt).toDateString() !== new Date(m.createdAt).toDateString();
          return (
            <Fragment key={m.meta?.clientId || m.id}>
              {newDay && <div className="day"><span>{dayLabel(m.createdAt)}</span></div>}
              <Message m={m} mine={m.from === me.id} myId={me.id} onCallBack={call} peerName={displayName(peer)} highlight={q}
                selected={selected === m.id} onSelect={() => setSelected((x) => (x === m.id ? null : m.id))}
                onReply={() => { setReplyTo(m); setEditing(null); setSelected(null); }}
                onEdit={() => { setEditing(m); setReplyTo(null); setSelected(null); }}
                onForward={() => { setForwarding(m); setSelected(null); }} />
            </Fragment>
          );
        })}
        <div ref={bottom} />
      </div>

      {uploads.map((u) => (
        <div className="upload" key={u.key}>Sending {u.name}… <progress value={u.progress} max="1" /></div>
      ))}
      <Composer peer={peer} onFiles={sendFiles} replyTo={replyTo} clearReply={() => setReplyTo(null)} peerName={displayName(peer)} myId={me.id}
        editing={editing} clearEdit={() => setEditing(null)} startEdit={(m) => { setEditing(m); setReplyTo(null); setSelected(null); }} />
      {forwarding && <ForwardPicker m={forwarding} onClose={() => setForwarding(null)} />}
      {info && <ContactInfo user={peer} onClose={() => setInfo(false)} onCall={call} onSearch={() => { setInfo(false); setSearch(''); }} />}
    </main>
  );
}

// Photos, videos, voice notes and files, read from this device's storage.
function LocalMedia({ m }) {
  const meta = m.meta;
  const version = useStore((st) => st.fileVersion);
  const { url, missing } = useLocalFile(meta.fileId, version);
  if (!url) {
    const mine = m.from !== m.peer;
    return (
      <div className="media-wait">
        {missing && (meta.expired || mine) ? '⚠️ Not saved on this device' : <><span className="spinner" /> Downloading…</>}
        <small>{meta.name} · {fileSize(meta.size)}</small>
      </div>
    );
  }
  if (m.type === 'voice') return <VoicePlayer src={url} seconds={meta.duration} />;
  if (m.type === 'image') return <a href={url} target="_blank" rel="noreferrer"><img className="media" src={url} alt={meta.name} /></a>;
  if (m.type === 'video') return <video className="media" src={url} controls preload="metadata" playsInline />;
  if (m.type === 'audio') return <audio src={url} controls preload="metadata" />;
  return (
    <a className="file-card" href={url} download={meta.name}>
      <FileIcon size={30} />
      <span><b>{meta.name}</b><small>{fileSize(meta.size)}</small></span>
      <Download size={20} />
    </a>
  );
}

function Quote({ q, mine, peerName, myId, onClose }) {
  if (!q) return null;
  const who = q.from === myId ? 'You' : peerName;
  return (
    <div className={`quote ${q.from === myId ? 'me' : ''}`}>
      <b>{who}</b><span>{q.preview}</span>
      {onClose && <button type="button" className="icon-btn" onClick={onClose} aria-label="Cancel reply"><Close size={18} /></button>}
    </div>
  );
}

// Search matches are marked in the text.
function Highlight({ text, q }) {
  if (!q) return text;
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'));
  return parts.map((p, i) => (p.toLowerCase() === q ? <mark key={i}>{p}</mark> : p));
}

function Reactions({ m, myId }) {
  const counts = {};
  for (const e of Object.values(m.reactions || {})) if (e) counts[e] = (counts[e] || 0) + 1;
  const entries = Object.entries(counts);
  if (!entries.length) return null;
  const mineEmoji = m.reactions?.[myId];
  return (
    <div className="reactions" onClick={(e) => e.stopPropagation()}>
      {entries.map(([e, n]) => (
        <button key={e} className={e === mineEmoji ? 'me' : ''} title={e === mineEmoji ? 'Tap to remove your reaction' : 'React with this too'} onClick={() => react(m, e)}>
          {e}{n > 1 && <small>{n}</small>}
        </button>
      ))}
    </div>
  );
}

function Message({ m, mine, myId, onCallBack, selected, onSelect, onReply, onEdit, onForward, peerName, highlight }) {
  if (m.type === 'call') {
    const missed = m.meta?.status !== 'completed';
    const label = `${m.meta?.media === 'video' ? 'Video' : 'Voice'} call`;
    return (
      <div className={`call-log ${missed ? 'missed' : ''}`}>
        {m.meta?.media === 'video' ? <Video size={16} /> : <Phone size={16} />}
        <span>{missed ? (mine ? `${label}, no answer` : `Missed ${label.toLowerCase()}`) : `${label} · ${duration(m.meta.duration)}`}</span>
        <small>{clock(m.createdAt)}</small>
        <button className="link" onClick={() => onCallBack(m.meta?.media || 'audio')}>Call back</button>
      </div>
    );
  }
  const meta = m.meta || {};
  if (m.type === 'deleted') {
    return <div className={`msg deleted ${mine ? 'mine' : ''}`}><p>🚫 {mine ? 'You deleted this message' : 'This message was deleted'}</p><span className="msg-foot">{clock(m.createdAt)}</span></div>;
  }
  const sent = !m.pending && !m.failed;
  // Long-press on a phone, or right-click on a computer, opens the same menu as a tap.
  const openMenu = (e) => {
    if (e.target.closest('a,video,audio,.voice')) return;
    e.preventDefault();
    if (!selected) onSelect();
  };
  const actions = selected && !m.pending && (
    <div className={`msg-tools ${mine ? 'mine' : ''}`} onClick={(e) => e.stopPropagation()}>
      {sent && (
        <div className="quick-react">
          {QUICK_REACTIONS.map((e) => (
            <button key={e} className={m.reactions?.[myId] === e ? 'on' : ''} onClick={() => { react(m, e); onSelect(); }} aria-label={`React ${e}`}>{e}</button>
          ))}
        </div>
      )}
      <div className="msg-actions">
        {canEdit(m) && <button className="primary" onClick={onEdit}><Pencil size={16} /> Edit</button>}
        {sent && <button onClick={onReply}><Reply size={16} /> Reply</button>}
        {m.type === 'text' && <button onClick={() => { navigator.clipboard?.writeText(m.body); onSelect(); }}><Copy size={16} /> Copy</button>}
        <button onClick={() => { toggleStar(m); onSelect(); }}><Star size={16} filled={m.starred} /> {m.starred ? 'Unstar' : 'Star'}</button>
        {sent && <button onClick={onForward}><Forward size={16} /> Forward</button>}
        {mine && m.failed && <button onClick={() => { retryMessage(m); onSelect(); }}>↻ Retry</button>}
        {mine && <button className="danger" onClick={() => { if (confirm('Delete this message for everyone?')) deleteMessage(m); onSelect(); }}><Trash size={16} /> Delete</button>}
      </div>
    </div>
  );
  const quote = meta.replyTo && <Quote q={meta.replyTo} peerName={peerName} myId={mine ? m.from : m.to} />;
  const forwarded = meta.forwarded && <span className="fwd"><Forward size={13} /> Forwarded</span>;
  const status = mine && (m.failed ? <span className="failed">!</span> : m.pending ? <span className="clock">🕓</span> : <Check double={!!m.deliveredAt} read={!!m.readAt} />);
  const footer = (
    <span className="msg-foot">
      {m.starred && <Star size={11} filled />}{m.editedAt && <i className="edited">edited</i>}{clock(m.createdAt)} {status}
    </span>
  );
  const hasReactions = Object.values(m.reactions || {}).some(Boolean);

  if (m.type === 'sticker') {
    return <><div id={`msg-${m.id}`} className={`msg sticker ${mine ? 'mine' : ''} ${hasReactions ? 'reacted' : ''}`} onClick={onSelect} onContextMenu={openMenu}>{forwarded}{quote}<img src={stickerSrc(meta)} alt="Sticker" />{footer}<Reactions m={m} myId={myId} /></div>{actions}</>;
  }
  return (
    <>
    <div id={`msg-${m.id}`} className={`msg ${mine ? 'mine' : ''} ${m.type} ${selected ? 'selected' : ''} ${hasReactions ? 'reacted' : ''}`} onClick={(e) => { if (!e.target.closest('a,video,audio,button,.voice')) onSelect(); }} onContextMenu={openMenu}>
      {forwarded}
      {quote}
      {meta.fileId && <LocalMedia m={m} />}
      {m.body && <p><Highlight text={m.body} q={highlight} /></p>}
      {footer}
      <Reactions m={m} myId={myId} />
    </div>
    {actions}
    </>
  );
}

function Composer({ peer, onFiles, replyTo, clearReply, peerName, myId, editing, clearEdit, startEdit }) {
  const [text, setText] = useState('');
  const [recording, setRecording] = useState(false);
  const [panel, setPanel] = useState(null); // 'emoji' | pack id | 'mine'
  const fileInput = useRef(null);
  const stickerInput = useRef(null);
  const input = useRef(null);
  const [mine, setMine] = useState(customStickers);

  useEffect(() => { setText(''); setPanel(null); setRecording(false); }, [peer.id]);
  useEffect(() => { if (replyTo) input.current?.focus(); }, [replyTo]);
  useEffect(() => {
    if (!editing) return;
    setText(editing.body);
    setPanel(null);
    setTimeout(() => input.current?.focus(), 0);
  }, [editing]);
  const cancelEdit = () => { clearEdit(); setText(''); };
  // An edit that could not be saved goes back in the box, so the text is not lost.
  const onEditAgain = (m, body) => { startEdit(m); setTimeout(() => setText(body), 0); };

  function submit(e) {
    e?.preventDefault();
    const body = text.trim();
    if (!body) return;
    if (editing) {
      const m = editing;
      cancelEdit();
      editMessage(m, body).catch((err) => { alert(err.message); onEditAgain(m, body); });
      return;
    }
    sendMessage(peer.id, { type: 'text', body, replyTo });
    clearReply();
    setText('');
    input.current?.focus();
  }

  const sendSticker = (meta) => { sendMessage(peer.id, { type: 'sticker', meta, replyTo }); clearReply(); setPanel(null); };

  async function makeSticker(file) {
    if (!file?.type.startsWith('image/')) return;
    addCustomSticker(await stickerFromImage(file));
    setMine(customStickers());
  }

  return (
    <div className="composer-wrap">
      {panel && (
        <div className="panel">
          <nav>
            <button className={panel === 'emoji' ? 'on' : ''} onClick={() => setPanel('emoji')}>Emoji</button>
            {stickerPacks.map((p) => <button key={p.id} className={panel === p.id ? 'on' : ''} onClick={() => setPanel(p.id)}>{p.name}</button>)}
            <button className={panel === 'mine' ? 'on' : ''} onClick={() => setPanel('mine')}>My stickers</button>
          </nav>
          <div className={`grid ${panel === 'emoji' ? 'emoji-grid' : ''}`}>
            {panel === 'emoji' && emojis.map((e) => <button key={e} onClick={() => setText((t) => t + e)}>{e}</button>)}
            {stickerPacks.filter((p) => p.id === panel).flatMap((p) => Object.entries(p.items).map(([id, src]) => (
              <button key={id} onClick={() => sendSticker({ pack: p.id, id })}><img src={src} alt={id} /></button>
            )))}
            {panel === 'mine' && (
              <>
                <button className="add-sticker" onClick={() => stickerInput.current.click()} title="Make a sticker from an image"><Plus /></button>
                {mine.map((url) => <button key={url.slice(-40)} onClick={() => sendSticker({ dataUrl: url })}><img src={url} alt="" /></button>)}
              </>
            )}
          </div>
          <input ref={stickerInput} type="file" accept="image/*" hidden onChange={(e) => { makeSticker(e.target.files[0]); e.target.value = ''; }} />
        </div>
      )}
      {replyTo && <Quote q={{ from: replyTo.from, preview: previewOf(replyTo) }} peerName={peerName} myId={myId} onClose={clearReply} />}
      {editing && (
        <div className="quote me editing-bar">
          <b><Pencil size={12} /> Editing message</b><span>{editing.body}</span>
          <button type="button" className="icon-btn" onClick={cancelEdit} aria-label="Cancel edit"><Close size={18} /></button>
        </div>
      )}
      {recording ? (
        <VoiceRecorder onCancel={() => setRecording(false)}
          onSend={(file, secs) => { setRecording(false); onFiles([file], { type: 'voice', meta: { duration: secs } }); }} />
      ) : (
      <form className="composer" onSubmit={submit}>
        <button type="button" className="icon-btn" title="Emoji and stickers" onClick={() => setPanel((p) => (p ? null : 'emoji'))}><Smile /></button>
        <button type="button" className="icon-btn" title="Attach files" onClick={() => fileInput.current.click()}><Clip /></button>
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { onFiles([...e.target.files]); e.target.value = ''; }} />
        <textarea
          ref={input} rows={1} placeholder="Message" value={text}
          onChange={(e) => { setText(e.target.value); sendTyping(peer.id); }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && editing) cancelEdit();
            if (e.key === 'ArrowUp' && !text && !editing) {
              const last = lastEditable(peer.id);
              if (last) { e.preventDefault(); startEdit(last); }
            }
            if (e.key === 'Enter' && !e.shiftKey && !/Mobi/.test(navigator.userAgent)) { e.preventDefault(); submit(); }
          }}
          onPaste={(e) => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); onFiles(files); } }}
        />
        {text.trim() || editing
          ? <button className="send" aria-label={editing ? 'Save edit' : 'Send'}>{editing ? <Check /> : <Send />}</button>
          : <button type="button" className="send" aria-label="Record voice message" title="Record voice message" onClick={() => setRecording(true)}><Mic /></button>}
      </form>
      )}
    </div>
  );
}

// Pick a chat to forward a message to.
function ForwardPicker({ m, onClose }) {
  const { chats, me } = useStore();
  const [filter, setFilter] = useState('');
  const [sentTo, setSentTo] = useState([]);
  const list = Object.values(chats)
    .filter((c) => c.user.id !== me.id && (c.lastMessage || c.user.name))
    .filter((c) => !filter || displayName(c.user).toLowerCase().includes(filter.toLowerCase()) || c.user.username?.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => (b.lastMessage?.createdAt || 0) - (a.lastMessage?.createdAt || 0));
  async function send(user) {
    setSentTo((s) => [...s, user.id]);
    try { await forwardMessage(m, user.id); } catch (e) { alert(e.message); setSentTo((s) => s.filter((x) => x !== user.id)); }
  }
  return (
    <div className="sheet-wrap" onClick={onClose}>
      <div className="sheet pop" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head"><b>Forward to…</b><button className="icon-btn" onClick={onClose} aria-label="Close"><Close /></button></div>
        <p className="sheet-preview">{previewOf(m)}</p>
        <input className="search" placeholder="Search chats" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <ul className="pick-list">
          {list.length === 0 && <li className="muted">No chats to forward to yet.</li>}
          {list.map(({ user }) => (
            <li key={user.id}>
              <Avatar user={user} size={36} />
              <span>{displayName(user)}</span>
              <button className={`pill-btn ${sentTo.includes(user.id) ? 'done' : ''}`} disabled={sentTo.includes(user.id)} onClick={() => send(user)}>
                {sentTo.includes(user.id) ? 'Sent' : 'Send'}
              </button>
            </li>
          ))}
        </ul>
        <button className="cta small done-btn" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}
