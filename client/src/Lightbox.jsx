import { Close } from './Icons.jsx';
// Full-screen view of a profile photo.
export default function Lightbox({ src, title, onClose }) {
  if (!src) return null;
  return (
    <div className="lightbox" onClick={onClose} role="dialog" aria-label={title}>
      <header><b>{title}</b><button className="icon-btn light" aria-label="Close"><Close /></button></header>
      <img src={src} alt={title} onClick={(e) => e.stopPropagation()} />
    </div>
  );
}
