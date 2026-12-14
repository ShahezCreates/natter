import { useEffect, useState } from 'react';
import { api } from './api.js';
import { timeLabel } from './util.js';

const DAY = 24 * 3600 * 1000;
const daysAgo = (t) => {
  const d = Math.floor((Date.now() - t) / DAY);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};
const daysLeft = (t) => Math.max(0, Math.ceil((t - Date.now()) / DAY));

// Admin screen: every account, how long until inactive ones are deleted,
// password resets, and giving a kept-back username to someone again.
export default function Admin({ me, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [form, setForm] = useState(null); // { username, password, name, reallocate }
  const [filter, setFilter] = useState('');

  const load = () => api('/api/admin/users').then(setData, (e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const act = (fn, done) => async () => {
    setError(''); setNote('');
    try { await fn(); if (done) setNote(done); await load(); } catch (e) { setError(e.message); }
  };

  const resetPassword = (u) => {
    const password = prompt(`New password for @${u.username} (8+ characters). They'll be signed out everywhere.`);
    if (password) act(() => api(`/api/admin/users/${u.id}/password`, { method: 'POST', body: { password } }), `@${u.username}'s password was changed. Tell them the new one.`)();
  };
  const remove = (u) => {
    if (confirm(`Delete @${u.username} permanently? Only you can give the username out again.`)) {
      act(() => api(`/api/admin/users/${u.id}`, { method: 'DELETE' }), `@${u.username} was deleted.`)();
    }
  };
  const release = (r) => {
    if (confirm(`Let anyone sign up as @${r.username} again?`)) act(() => api(`/api/admin/reserved/${encodeURIComponent(r.username)}`, { method: 'DELETE' }), `@${r.username} is free to sign up.`)();
  };
  const create = async (e) => {
    e.preventDefault();
    await act(() => api('/api/admin/users', { method: 'POST', body: form }),
      `@${form.username} is ready. Give them their username and password.`)();
    setForm(null);
  };

  const users = (data?.users || []).filter((u) => !filter || `${u.username} ${u.name}`.toLowerCase().includes(filter.toLowerCase()));
  const soon = (u) => !u.isAdmin && daysLeft(u.deletesAt) <= 5;

  return (
    <div className="admin-wrap" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="admin pop" role="dialog" aria-label="Admin">
        <div className="term-bar"><i /><i /><i /><span>~/admin — signed in as @{me.username}</span></div>
        <header className="admin-head">
          <div>
            <h2>Accounts</h2>
            <small className="muted">
              {data ? `${data.users.length} accounts · unused for ${data.inactiveDays} days = deleted for good` : 'Loading…'}
            </small>
          </div>
          <button className="cta small" onClick={() => setForm({ username: '', password: '', name: '' })}>+ New account</button>
          <button className="icon-btn" title="Close" onClick={onClose}>✕</button>
        </header>
        {error && <p className="error">{error}</p>}
        {data?.dbWarning && <p className="error">⚠ {data.dbWarning}</p>}
        {note && <p className="admin-note">{note}</p>}
        {form && (
          <form className="admin-form" onSubmit={create}>
            <b>{form.reallocate ? `Give @${form.username} to someone` : 'New account'}</b>
            <input className="text-input" placeholder="username" autoCapitalize="none" value={form.username} readOnly={!!form.reallocate}
              onChange={(e) => setForm({ ...form, username: e.target.value.replace(/[^A-Za-z0-9_.]/g, '') })} />
            <input className="text-input" placeholder="Their name (optional)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <input className="text-input" placeholder="Password (8+ characters)" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <div className="row-btns">
              <button type="button" className="ghost" onClick={() => setForm(null)}>Cancel</button>
              <button className="cta small" disabled={form.username.length < 3 || form.password.length < 8}>Create</button>
            </div>
          </form>
        )}
        <input className="search" placeholder="Search accounts" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <ul className="admin-list">
          {users.map((u) => (
            <li key={u.id} className={soon(u) ? 'soon' : ''}>
              <div className="who">
                <div className="who-line"><b>@{u.username}</b>{u.isAdmin && <span className="tag is-admin">admin</span>}{u.online && <span className="tag">online</span>}</div>
                <small className="muted">{u.name || 'no name yet'} · active {daysAgo(u.lastActive)}</small>
                {!u.isAdmin && <small className={soon(u) ? 'warn' : 'muted'}>deleted in {daysLeft(u.deletesAt)} days unless they use pingd</small>}
              </div>
              <div className="acts">
                <button className="ghost" onClick={() => resetPassword(u)}>Reset password</button>
                {!u.isAdmin && <button className="ghost danger" onClick={() => remove(u)}>Delete</button>}
              </div>
            </li>
          ))}
        </ul>
        {data?.reserved?.length > 0 && (
          <>
            <h3>Deleted usernames</h3>
            <small className="muted">Nobody can sign up with these. Give one to someone, or free it for anyone.</small>
            <ul className="admin-list">
              {data.reserved.map((r) => (
                <li key={r.username}>
                  <div className="who">
                    <b>@{r.username}</b>
                    <small className="muted">{r.reason === 'inactive' ? 'deleted for being inactive' : 'deleted by admin'} · {timeLabel(r.reservedAt)}</small>
                  </div>
                  <div className="acts">
                    <button className="ghost" onClick={() => setForm({ username: r.username, password: '', name: '', reallocate: true })}>Reallocate</button>
                    <button className="ghost" onClick={() => release(r)}>Free it</button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
