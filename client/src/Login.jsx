import { useState } from 'react';
import { api, setToken } from './api.js';
import { unlockAudio } from './sounds.js';
import { isNative, getServer } from './native.js';
import { APP_NAME, APP_TAGLINE } from './brand.js';
import Wordmark from './Wordmark.jsx';

const STORY = [
  { emoji: '👋', cmd: 'auth --number', title: 'Just your number', text: 'No passwords, no codes. Type your mobile number and you are in.' },
  { emoji: '🔒', cmd: 'store --local', title: 'Chats stay on your phone', text: 'Messages, photos and files are saved only on your device. Our server just passes them along.' },
  { emoji: '🎉', cmd: 'send --any', title: 'Say it your way', text: 'Stickers, voice notes, photos, videos and any file.' },
  { emoji: '📞', cmd: 'call --hd', title: 'Calls that never say busy', text: 'Crystal clear HD voice and video, with call waiting.' },
];
const CHIPS = ['ping!', 'ack ✓', 'brb ☕', '200 OK', 'typing…', 'chai? 🫖', 'gg', '<3'];

export default function Login({ existing, onDone }) {
  const [step, setStep] = useState(existing ? 'name' : 'phone');
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const digits = number.replace(/\D/g, '').slice(-10);
  const valid = /^[6-9]\d{9}$/.test(digits);

  const run = (fn) => async (e) => {
    e.preventDefault();
    unlockAudio();
    setError(''); setBusy(true);
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const login = run(async () => {
    const res = await api('/api/auth/login', { method: 'POST', body: { phone: `+91${digits}` } });
    setToken(res.token);
    if (res.user.name) return onDone(res.user);
    setStep('name');
  });
  const saveName = run(async () => {
    onDone(await api('/api/me', { method: 'PATCH', body: { name } }));
  });

  return (
    <div className="login">
      <div className="chips" aria-hidden="true">
        {CHIPS.map((c, i) => <span key={c} style={{ '--i': i }}>{c}</span>)}
      </div>
      <div className="login-card">
        <div className="term-bar" aria-hidden="true"><i /><i /><i /><span>~/{APP_NAME} — login</span></div>
        <img className="login-logo" src="/icon.svg" alt="" width="64" height="64" />
        <Wordmark as="h1" />
        <p className="tagline">{APP_TAGLINE}</p>
        {step === 'phone' && (
          <>
            <div className="story" aria-label={`What ${APP_NAME} does`}>
              {STORY.map((s) => (
                <article key={s.title} className="story-card">
                  <code>$ {APP_NAME} {s.cmd}</code>
                  <span className="story-emoji">{s.emoji}</span>
                  <b>{s.title}</b>
                  <p>{s.text}</p>
                </article>
              ))}
            </div>
            <form onSubmit={login}>
              <label className="phone-field">
                <span className="prefix">🇮🇳 +91</span>
                <input autoFocus inputMode="numeric" autoComplete="tel-national" placeholder="98765 43210" maxLength={14}
                  value={number} onChange={(e) => setNumber(e.target.value.replace(/[^\d ]/g, ''))} aria-label="Mobile number" />
              </label>
              {number && !valid && digits.length === 10 && <p className="error">Indian mobile numbers start with 6, 7, 8 or 9.</p>}
              <button className="cta" disabled={busy || !valid}>{busy ? 'Connecting…' : 'Continue →'}</button>
            </form>
          </>
        )}
        {step === 'name' && (
          <form onSubmit={saveName}>
            <p className="prompt">Welcome! What should people see as your name?</p>
            <input className="text-input" autoFocus maxLength={50} placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="cta" disabled={busy || !name.trim()}>Let's go</button>
          </form>
        )}
        {error && <p className="error">{error}</p>}
        {isNative && step === 'phone' && (
          <button type="button" className="link" onClick={() => { localStorage.removeItem('natter.server'); location.reload(); }}>
            Server: {getServer().replace(/^https?:\/\//, '')} · change
          </button>
        )}
      </div>
    </div>
  );
}
