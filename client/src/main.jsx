import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import Landing from './Landing.jsx';
import UpdateBanner from './UpdateBanner.jsx';
import { isNative } from './native.js';
import { applyTheme } from './theme.js';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import './theme-ide.css';

applyTheme();

// Material-style ripple on every button and tappable element.
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('button, .tappable, .chat-list li');
  if (!el || el.disabled) return;
  const r = el.getBoundingClientRect();
  const size = Math.max(r.width, r.height) * 2;
  const dot = document.createElement('span');
  dot.className = 'ripple';
  dot.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.classList.add('has-ripple');
  el.appendChild(dot);
  dot.addEventListener('animationend', () => dot.remove());
  navigator.vibrate?.(8);
});

// The website shows the story page at "/", the app lives at "/app".
// The Android app always opens the app.
const showLanding = !isNative && location.pathname === '/';
createRoot(document.getElementById('root')).render(showLanding ? <Landing /> : <><App />{isNative && <UpdateBanner />}</>);
