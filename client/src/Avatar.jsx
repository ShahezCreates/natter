import { abs } from './native.js';
import { initials, avatarColor } from './util.js';
export default function Avatar({ user, size = 44, online }) {
  return (
    <div className="avatar" style={{ width: size, height: size, background: avatarColor(user), fontSize: size * 0.38 }}>
      {user?.avatarUrl ? <img src={abs(user.avatarUrl)} alt="" /> : initials(user)}
      {online && <span className="online-dot" />}
    </div>
  );
}
