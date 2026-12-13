import { useStore, openChat, previewOf } from './store.js';
import Avatar from './Avatar.jsx';
import { displayName, timeLabel } from './util.js';
import { Star } from './Icons.jsx';

// Jump to a message: open its chat, scroll to it and flash it.
export function jumpTo(user, id) {
  openChat(user);
  setTimeout(() => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1600);
  }, 250);
}

// Starred messages, from every chat or from one person.
export default function Starred({ peer }) {
  const { me, messages, chats } = useStore();
  const list = Object.entries(messages)
    .filter(([p]) => !peer || p === peer)
    .flatMap(([, l]) => l.filter((m) => m.starred && m.type !== 'deleted'))
    .sort((a, b) => b.createdAt - a.createdAt);
  if (!list.length) {
    return (
      <div className="empty-list">
        <Star size={34} />
        <p>No starred messages yet.<br />Tap a message and choose <b>Star</b> to keep it here.</p>
      </div>
    );
  }
  return (
    <ul className="starred-list">
      {list.map((m) => {
        const user = chats[m.peer]?.user || { id: m.peer };
        const who = m.from === me.id ? 'You' : displayName(user);
        return (
          <li key={m.id} className="tappable" onClick={() => jumpTo(user, m.id)}>
            <Avatar user={m.from === me.id ? me : user} size={36} />
            <div>
              <div className="row"><b>{who}{!peer && m.from === me.id && <span className="muted"> ▸ {displayName(user)}</span>}</b><small>{timeLabel(m.createdAt)}</small></div>
              <p>{previewOf(m)}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
