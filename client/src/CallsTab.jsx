import { useStore } from './store.js';
import { calls } from './calls.js';
import Avatar from './Avatar.jsx';
import { displayName, timeLabel, clock, duration } from './util.js';
import { Phone, Video, CallIn, CallOut } from './Icons.jsx';

// Every call from every chat, newest first, with one-tap call back.
export default function CallsTab() {
  const { me, messages, chats, online } = useStore();
  const list = Object.values(messages).flat().filter((m) => m.type === 'call').sort((a, b) => b.createdAt - a.createdAt).slice(0, 300);

  async function call(user, media) {
    try { await calls.start(user, media); } catch (e) { alert(e.name === 'NotAllowedError' ? 'Allow microphone and camera access to make calls.' : e.message); }
  }

  if (!list.length) {
    return (
      <div className="tab-page">
        <div className="empty-list"><Phone size={34} /><p>No calls yet.<br />Open a chat and tap the phone or camera to call.</p></div>
      </div>
    );
  }
  return (
    <div className="tab-page">
      <ul className="chat-list calls-list">
        {list.map((m, i) => {
          const user = chats[m.peer]?.user || { id: m.peer };
          const outgoing = m.from === me.id;
          const missed = m.meta?.status !== 'completed';
          const media = m.meta?.media === 'video' ? 'video' : 'audio';
          return (
            <li key={m.id} style={{ '--i': Math.min(i, 12) }} onClick={() => call(user, media)}>
              <Avatar user={user} online={online[user.id]} />
              <div className="chat-meta">
                <div className="row"><b className={missed && !outgoing ? 'missed-name' : ''}>{displayName(user)}</b></div>
                <div className={`call-line ${missed ? 'missed' : ''}`}>
                  {outgoing ? <CallOut size={15} /> : <CallIn size={15} />}
                  <span>{timeLabel(m.createdAt)}{timeLabel(m.createdAt) !== clock(m.createdAt) ? `, ${clock(m.createdAt)}` : ''}</span>
                  {!missed && m.meta?.duration ? <span className="muted">· {duration(m.meta.duration)}</span> : null}
                  {missed && <span>· {outgoing ? 'no answer' : 'missed'}</span>}
                </div>
              </div>
              <button className="icon-btn" title={`${media === 'video' ? 'Video' : 'Voice'} call ${displayName(user)}`} onClick={(e) => { e.stopPropagation(); call(user, media); }}>
                {media === 'video' ? <Video /> : <Phone />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
