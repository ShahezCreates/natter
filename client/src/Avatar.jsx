import { initials, avatarColor } from './util.js';
// A profile photo when the person has one, otherwise their initials on a colour.
export default function Avatar({ user, size = 44, online, onClick }) {
  const photo = user?.avatarUrl;
  return (
    <div className={`avatar ${photo ? 'has-photo' : ''} ${onClick ? 'tappable' : ''}`} onClick={onClick}
      style={{ width: size, height: size, background: avatarColor(user), fontSize: size * 0.38 }}>
      {photo ? <img src={photo} alt="" draggable={false} /> : initials(user)}
      {online && <span className="online-dot" />}
    </div>
  );
}
