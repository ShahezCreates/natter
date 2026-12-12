import { useState } from 'react';
import { api, setToken } from './api.js';
import { unlockAudio } from './sounds.js';
import { isNative, getServer } from './native.js';
import { APP_NAME, APP_TAGLINE } from './brand.js';
import Wordmark from './Wordmark.jsx';

const STORY = [
  { emoji: '👋', cmd: 'auth --user', title: 'Pick a username', text: 'No phone number needed. Choose a username and a password and you are in.' },
  { emoji: '🔒', cmd: 'store --local', title: 'Chats stay on your phone', text: 'Messages, photos and files are saved only on your device. Our server just passes them along.' },
  { emoji: '🎉', cmd: 'send --any', title: 'Say it your way', text: 'Stickers, voice notes, photos, videos and any file.' },
  { emoji: '📞', cmd: 'call --hd', title: 'Calls that never say busy', text: 'Crystal clear HD voice and video, with call waiting.' },
];
const CHIPS = ['ping!', 'ack ✓', 'brb ☕', '200 OK', 'typing…', 'chai? 🫖', 'gg', '<3'];

export default function Login({ existing, onDone }) {
  const [step, setStep] = useState(existing ? 'name' : 'auth');
  const [mode, setMode] = useState('login'); // or 'signup'
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const validName = /^[A-Za-z0-9_.]{3,20}$/.test(username);
  const signup = mode === 'signup';
  const ready = validName && (signup ? password.length >= 8 && password === confirmPw : password.length > 0);

  const run = (fn) => async (e) => {
    e.preventDefault();
    unlockAudio();
    setError(''); setBusy(true);
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const login = run(async () => {
    const res = await api(signup ? '/api/auth/signup' : '/api/auth/login', { method: 'POST', body: { username, password, name: signup ? name : undefined } });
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
        {step === 'auth' && (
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
              <div className="auth-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={!signup} className={signup ? '' : 'on'} onClick={() => { setMode('login'); setError(''); }}>$ login</button>
                <button type="button" role="tab" aria-selected={signup} className={signup ? 'on' : ''} onClick={() => { setMode('signup'); setError(''); }}>$ sign-up</button>
              </div>
              <label className="phone-field">
                <span className="prefix">@</span>
                <input autoFocus autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" placeholder="username" maxLength={20}
                  value={username} onChange={(e) => setUsername(e.target.value.replace(/[^A-Za-z0-9_.]/g, ''))} aria-label="Username" />
              </label>
              {signup && username && !validName && <p className="hint">3 to 20 letters, numbers, dots or underscores.</p>}
              <input className="text-input" type="password" autoComplete={signup ? 'new-password' : 'current-password'} placeholder="Password"
                value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Password" />
              {signup && (
                <>
                  <input className="text-input" type="password" autoComplete="new-password" placeholder="Password again"
                    value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} aria-label="Password again" />
                  {password && password.length < 8 && <p className="hint">At least 8 characters.</p>}
                  {confirmPw && password !== confirmPw && <p className="hint">The passwords don't match.</p>}
                  <input className="text-input" maxLength={50} placeholder="Your name (what people see)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Your name" />
                  <p className="hint">Accounts unused for 20 days are deleted.</p>
                </>
              )}
              <button className="cta" disabled={busy || !ready}>{busy ? 'Connecting…' : signup ? 'Create account →' : 'Log in →'}</button>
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
        {isNative && step === 'auth' && (
          <button type="button" className="link" onClick={() => { localStorage.removeItem('natter.server'); location.reload(); }}>
            Server: {getServer().replace(/^https?:\/\//, '')} · change
          </button>
        )}
      </div>
    </div>
  );
}
