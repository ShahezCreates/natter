export const initials = (u) => (u?.name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
export const displayName = (u) => u?.name || (u?.username ? `@${u.username}` : 'Unknown');
const hue = (s = '') => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
// Flat, sticker-like colours that sit well on both the cream and the ink theme.
const SWATCHES = ['#c8f051', '#b9a4ff', '#ff8a5c', '#7dd3fc', '#ff9ecf', '#6ee7b7', '#fde047', '#fca5a5'];
export const avatarColor = (u) => SWATCHES[hue(u?.id) % SWATCHES.length];

export function timeLabel(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}
export const clock = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export function dayLabel(ts) {
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
export function lastSeenLabel(ts) {
  if (!ts) return 'offline';
  return `last seen ${timeLabel(ts) === clock(ts) ? 'today at ' + clock(ts) : timeLabel(ts).toLowerCase() + ' at ' + clock(ts)}`;
}
export const fileSize = (n = 0) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const duration = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
