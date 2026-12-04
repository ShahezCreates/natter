import { useState } from 'react';
import { api, setToken } from './api.js';
import { unlockAudio } from './sounds.js';
import { isNative, getServer } from './native.js';

const COUNTRIES = [
  ['+1', 'US/CA'], ['+44', 'UK'], ['+91', 'IN'], ['+92', 'PK'], ['+971', 'AE'], ['+966', 'SA'], ['+880', 'BD'],
  ['+61', 'AU'], ['+49', 'DE'], ['+33', 'FR'], ['+34', 'ES'], ['+39', 'IT'], ['+55', 'BR'], ['+52', 'MX'],
  ['+234', 'NG'], ['+254', 'KE'], ['+27', 'ZA'], ['+20', 'EG'], ['+90', 'TR'], ['+62', 'ID'], ['+63', 'PH'], ['+65', 'SG'],
];

export default function Login({ existing, onDone }) {
  const [step, setStep] = useState(existing ? 'name' : 'phone');
  const [cc, setCc] = useState('+1');
  const [number, setNumber] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState('');
  const [name, setName] = useState('');
  const [user, setUser] = useState(existing);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const phone = cc + number.replace(/\D/g, '').replace(/^0+/, '');

  const run = (fn) => async (e) => {
    e.preventDefault();
    unlockAudio();
    setError(''); setBusy(true);
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const requestCode = run(async () => {
    const res = await api('/api/auth/request-otp', { method: 'POST', body: { phone } });
    setDevCode(res.devCode || '');
    setStep('code');
  });
  const verify = run(async () => {
    const res = await api('/api/auth/verify-otp', { method: 'POST', body: { phone, code } });
    setToken(res.token);
    setUser(res.user);
    if (res.user.name) return onDone(res.user);
    setStep('name');
  });
  const saveName = run(async () => {
    const updated = await api('/api/me', { method: 'PATCH', body: { name } });
    onDone(updated);
  });

  return (
    <div className="login">
      <div className="login-card">
        <img src="/icon.svg" alt="" width="64" height="64" />
        <h1>Natter</h1>
        {step === 'phone' && (
          <form onSubmit={requestCode}>
            <p>Enter your phone number. We'll send you a code to sign in.</p>
            <div className="phone-row">
              <select value={cc} onChange={(e) => setCc(e.target.value)} aria-label="Country code">
                {COUNTRIES.map(([c, n]) => <option key={c + n} value={c}>{n} {c}</option>)}
              </select>
              <input autoFocus inputMode="tel" placeholder="Phone number" value={number} onChange={(e) => setNumber(e.target.value)} />
            </div>
            <button disabled={busy || number.replace(/\D/g, '').length < 6}>{busy ? 'Sending…' : 'Send code'}</button>
          </form>
        )}
        {step === 'code' && (
          <form onSubmit={verify}>
            <p>Enter the 6-digit code sent to <b>{phone}</b></p>
            {devCode && <p className="dev-hint">Test mode (no SMS provider set up): your code is <b>{devCode}</b></p>}
            <input autoFocus className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="••••••" />
            <button disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Verify'}</button>
            <button type="button" className="link" onClick={() => { setStep('phone'); setCode(''); }}>Wrong number?</button>
          </form>
        )}
        {step === 'name' && (
          <form onSubmit={saveName}>
            <p>Welcome! What should people see as your name?</p>
            <input autoFocus maxLength={50} placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
            <button disabled={busy || !name.trim()}>Continue</button>
            {user?.phone && <p className="muted">Signed in as {user.phone}</p>}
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
