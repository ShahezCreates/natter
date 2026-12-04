import { useState } from 'react';
import { checkServer, setServer } from './native.js';

export default function ServerSetup({ onDone }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      setServer(await checkServer(url));
      onDone();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return (
    <div className="login">
      <div className="login-card">
        <img src="/icon.svg" alt="" width="64" height="64" />
        <h1>Natter</h1>
        <form onSubmit={submit}>
          <p>Enter your Natter server address.</p>
          <input autoFocus inputMode="url" autoCapitalize="off" autoCorrect="off" placeholder="https://chat.example.com" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button disabled={busy || !url.trim()}>{busy ? 'Checking…' : 'Connect'}</button>
        </form>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
