import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db, rowToUser, dbWarning } from './db.js';
import {
  normalizeUsername, validPassword, USERNAME_RULES, PASSWORD_RULES, hashPassword, verifyPassword, burnTime,
  createLimiter, isReserved, createAccount, deleteAccount, touch, forgetTouch, inactiveCutoff,
} from './accounts.js';
import { iceServersFor, turnSource, checkTurn } from './turn.js';
import { saveToken, dropToken, webPushKey, pushTo, pushEnabled, devicesOf as pushDevicesOf } from './push.js';
import { relayDir, registerFile, getFile, dropFile } from './relay.js';
import { cleanDeviceId, devicesOf } from './devices.js';

export function signToken(user) {
  return jwt.sign({ sub: user.id, v: user.token_version || 0 }, config.jwtSecret, { expiresIn: '365d' });
}
// The user id for a valid token, or null. A token stops working when its
// account is deleted or its password is changed (token_version goes up).
export async function verifyToken(token) {
  let claims;
  try { claims = jwt.verify(token, config.jwtSecret); } catch { return null; }
  const user = await db.get('SELECT id, token_version FROM users WHERE id = ?', claims.sub);
  if (!user || (claims.v || 0) !== user.token_version) return null;
  touch(user.id).catch(() => {});
  return user.id;
}

const publicMe = (r) => r && ({ ...rowToUser(r), isAdmin: !!r.is_admin });

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '') || String(req.query.t || '');
  const userId = await verifyToken(token).catch(() => null);
  if (!userId) return res.status(401).json({ error: 'Not signed in' });
  req.userId = userId;
  next();
}

async function adminOnly(req, res, next) {
  const me = await db.get('SELECT is_admin FROM users WHERE id = ?', req.userId).catch(() => null);
  if (!me?.is_admin) return res.status(403).json({ error: 'Only the admin can do that' });
  next();
}

const DAY = 24 * 3600 * 1000;
const MAX_AVATAR_CHARS = 200_000; // a 320px JPEG is usually 15-40 KB
const tooMany = (res, secs) => res.status(429).set('retry-after', String(secs))
  .json({ error: `Too many attempts. Try again in ${Math.ceil(secs / 60)} minute${secs > 60 ? 's' : ''}.` });

const upload = multer({
  storage: multer.diskStorage({
    destination: relayDir,
    filename: (_req, _file, cb) => cb(null, `up-${crypto.randomBytes(12).toString('hex')}`),
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
});

export function createApp({ isOnline = () => false, onFileCollected = () => {}, disconnectUser = () => {}, declineCall = () => false, onProfileChange = () => {} } = {}) {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (req, res) => {
    // ?check also fetches relay credentials, to show whether the relay keys work.
    const turn = 'check' in req.query ? await checkTurn().catch((e) => ({ error: e.message })) : turnSource();
    res.json({ ok: true, db: db.kind, turn, androidPush: pushEnabled, ...(dbWarning && { warning: dbWarning }) });
  });

  // ---- Accounts: username + password ----
  // Wrong passwords: 8 tries per username from one address, 40 tries in all
  // from one address, per 15 minutes. New accounts: SIGNUPS_PER_HOUR per address.
  const loginPerName = createLimiter({ max: 8, windowMs: 15 * 60 * 1000 });
  const loginPerIp = createLimiter({ max: 40, windowMs: 15 * 60 * 1000 });
  const signupPerIp = createLimiter({ max: config.signupsPerHour, windowMs: 60 * 60 * 1000 });

  app.post('/api/auth/signup', wrap(async (req, res) => {
    const wait = signupPerIp.blocked(req.ip);
    if (wait) return tooMany(res, wait);
    const u = normalizeUsername(req.body?.username);
    if (!u) return res.status(400).json({ error: USERNAME_RULES });
    if (!validPassword(req.body?.password)) return res.status(400).json({ error: PASSWORD_RULES });
    if (await db.get('SELECT id FROM users WHERE username_key = ?', u.key)) return res.status(409).json({ error: 'That username is taken. Try another one.' });
    if (await isReserved(u.key)) return res.status(409).json({ error: 'That username belonged to an account that was deleted. Only the admin can give it out again.' });
    signupPerIp.hit(req.ip);
    let user;
    try {
      user = await createAccount({ ...u, password: req.body.password, name: typeof req.body?.name === 'string' ? req.body.name : '' });
    } catch (e) {
      if (/unique|constraint/i.test(e.message)) return res.status(409).json({ error: 'That username is taken. Try another one.' });
      throw e;
    }
    res.status(201).json({ token: signToken(user), user: publicMe(user), isNew: true });
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    const u = normalizeUsername(req.body?.username);
    const nameKey = `${req.ip}|${u?.key || ''}`;
    const wait = Math.max(loginPerName.blocked(nameKey), loginPerIp.blocked(req.ip));
    if (wait) return tooMany(res, wait);
    const user = u && await db.get('SELECT * FROM users WHERE username_key = ?', u.key);
    const ok = user ? await verifyPassword(req.body?.password, user.password_hash) : (await burnTime(req.body?.password), false);
    if (!ok) {
      loginPerName.hit(nameKey); loginPerIp.hit(req.ip);
      return res.status(401).json({ error: 'Wrong username or password.' });
    }
    loginPerName.reset(nameKey);
    await db.run('UPDATE users SET last_active = ? WHERE id = ?', Date.now(), user.id);
    res.json({ token: signToken(user), user: publicMe(user), isNew: !user.name });
  }));

  // Change your own password: signs out your other devices.
  app.post('/api/me/password', auth, wrap(async (req, res) => {
    const user = await db.get('SELECT * FROM users WHERE id = ?', req.userId);
    const wait = loginPerName.blocked(`${req.ip}|${user.username_key}`);
    if (wait) return tooMany(res, wait);
    if (!(await verifyPassword(req.body?.current, user.password_hash))) {
      loginPerName.hit(`${req.ip}|${user.username_key}`);
      return res.status(401).json({ error: 'Your current password is wrong.' });
    }
    if (!validPassword(req.body?.password)) return res.status(400).json({ error: PASSWORD_RULES });
    await db.run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', await hashPassword(req.body.password), user.id);
    const updated = await db.get('SELECT * FROM users WHERE id = ?', user.id);
    res.json({ token: signToken(updated) });
  }));

  // ---- Admin ----
  const adminView = (r, now) => ({
    ...rowToUser(r), isAdmin: !!r.is_admin, createdAt: r.created_at, lastActive: r.last_active, online: isOnline(r.id),
    deletesAt: r.is_admin ? null : r.last_active + (now - inactiveCutoff(now)),
  });
  app.get('/api/admin/users', auth, adminOnly, wrap(async (_req, res) => {
    const now = Date.now();
    const users = (await db.all('SELECT * FROM users ORDER BY last_active DESC')).map((r) => adminView(r, now));
    const reserved = (await db.all('SELECT * FROM reserved_usernames ORDER BY reserved_at DESC'))
      .map((r) => ({ username: r.username, reason: r.reason, reservedAt: r.reserved_at }));
    res.json({ users, reserved, inactiveDays: config.inactiveDays, dbWarning });
  }));
  // Create an account, including one for a username that was kept back after
  // its account was deleted ("reallocate").
  app.post('/api/admin/users', auth, adminOnly, wrap(async (req, res) => {
    const u = normalizeUsername(req.body?.username);
    if (!u) return res.status(400).json({ error: USERNAME_RULES });
    if (!validPassword(req.body?.password)) return res.status(400).json({ error: PASSWORD_RULES });
    if (await db.get('SELECT id FROM users WHERE username_key = ?', u.key)) return res.status(409).json({ error: 'That username already has an account.' });
    const user = await createAccount({ ...u, password: req.body.password, name: typeof req.body?.name === 'string' ? req.body.name : '' });
    res.status(201).json(adminView(user, Date.now()));
  }));
  app.post('/api/admin/users/:id/password', auth, adminOnly, wrap(async (req, res) => {
    if (!validPassword(req.body?.password)) return res.status(400).json({ error: PASSWORD_RULES });
    const user = await db.get('SELECT * FROM users WHERE id = ?', req.params.id);
    if (!user) return res.status(404).json({ error: 'No such account' });
    await db.run('UPDATE users SET password_hash = ?, token_version = token_version + 1, last_active = ? WHERE id = ?',
      await hashPassword(req.body.password), Date.now(), user.id);
    disconnectUser(user.id, { deleted: false });
    res.json({ ok: true });
  }));
  app.delete('/api/admin/users/:id', auth, adminOnly, wrap(async (req, res) => {
    const user = await db.get('SELECT * FROM users WHERE id = ?', req.params.id);
    if (!user) return res.status(404).json({ error: 'No such account' });
    if (user.is_admin) return res.status(400).json({ error: "The admin account can't be deleted" });
    await deleteAccount(user, 'admin');
    forgetTouch(user.id);
    disconnectUser(user.id, { deleted: true });
    res.json({ ok: true });
  }));
  // Let anyone sign up with a kept-back username again.
  app.delete('/api/admin/reserved/:username', auth, adminOnly, wrap(async (req, res) => {
    await db.run('DELETE FROM reserved_usernames WHERE username_key = ?', String(req.params.username).toLowerCase());
    res.json({ ok: true });
  }));

  // ---- Profile: name, "about" line and a small profile photo ----
  // The photo is resized on the phone to a small square JPEG and kept with the
  // account (as a data URL), so friends see it in their chat list.
  const savedProfile = async (userId) => {
    const row = await db.get('SELECT * FROM users WHERE id = ?', userId);
    onProfileChange(rowToUser(row));
    return publicMe(row);
  };
  app.get('/api/me', auth, wrap(async (req, res) => {
    res.json(publicMe(await db.get('SELECT * FROM users WHERE id = ?', req.userId)));
  }));
  app.patch('/api/me', auth, wrap(async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 50) : undefined;
    const about = typeof req.body?.about === 'string' ? req.body.about.trim().slice(0, 140) : undefined;
    if (name !== undefined) await db.run('UPDATE users SET name = ? WHERE id = ?', name, req.userId);
    if (about !== undefined) await db.run('UPDATE users SET about = ? WHERE id = ?', about, req.userId);
    res.json(await savedProfile(req.userId));
  }));
  app.put('/api/me/avatar', auth, wrap(async (req, res) => {
    const url = String(req.body?.dataUrl || '');
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) return res.status(400).json({ error: 'That photo could not be used. Try another one.' });
    if (url.length > MAX_AVATAR_CHARS) return res.status(413).json({ error: 'That photo is too big.' });
    await db.run('UPDATE users SET avatar_url = ? WHERE id = ?', url, req.userId);
    res.json(await savedProfile(req.userId));
  }));
  app.delete('/api/me/avatar', auth, wrap(async (req, res) => {
    await db.run('UPDATE users SET avatar_url = NULL WHERE id = ?', req.userId);
    res.json(await savedProfile(req.userId));
  }));

  app.get('/api/users/lookup', auth, wrap(async (req, res) => {
    const u = normalizeUsername(String(req.query.username || ''));
    if (!u) return res.status(400).json({ error: USERNAME_RULES });
    const user = await db.get('SELECT * FROM users WHERE username_key = ?', u.key);
    if (!user) return res.status(404).json({ error: `Nobody on pingd is called @${u.username}.` });
    res.json({ ...rowToUser(user), online: isOnline(user.id) });
  }));
  // Find people by username or by the name they show (like a nickname):
  // an exact username first, then usernames and names that contain the text.
  app.get('/api/users/search', auth, wrap(async (req, res) => {
    const q = String(req.query.q || '').trim().replace(/^@/, '').slice(0, 50);
    if (q.length < 2) return res.json({ users: [] });
    const exact = normalizeUsername(q);
    const like = `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await db.all(
      `SELECT * FROM users WHERE id != ? AND (username_key = ? OR username_key LIKE ? ESCAPE '\\' OR LOWER(name) LIKE ? ESCAPE '\\')
       ORDER BY CASE WHEN username_key = ? THEN 0 WHEN LOWER(name) = ? THEN 1 ELSE 2 END, last_active DESC LIMIT 10`,
      req.userId, exact?.key || '', like, like, exact?.key || '', q.toLowerCase(),
    );
    res.json({ users: rows.map((r) => ({ ...rowToUser(r), online: isOnline(r.id) })) });
  }));
  app.get('/api/users/:id', auth, wrap(async (req, res) => {
    const user = await db.get('SELECT * FROM users WHERE id = ?', req.params.id);
    if (!user) return res.status(404).json({ error: 'Not found' });
    res.json({ ...rowToUser(user), online: isOnline(user.id) });
  }));

  // ---- File relay: held only until the recipient downloads it ----
  app.post('/api/relay', auth, upload.single('file'), wrap(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file' });
    const to = String(req.body?.to || '');
    if (!(await db.get('SELECT id FROM users WHERE id = ?', to))) {
      fs.promises.unlink(req.file.path).catch(() => {});
      return res.status(400).json({ error: 'Unknown recipient' });
    }
    const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8').slice(0, 200);
    // Every device that will need it: all of the recipient's, and the sender's
    // other ones. '*' stands for "any device" of an account with none known yet.
    const myDevice = cleanDeviceId(req.get('x-device-id'));
    const theirs = devicesOf(to);
    const waiting = new Set([
      ...(theirs.length ? theirs.map((d) => `${to}|${d}`) : [`${to}|*`]),
      ...devicesOf(req.userId).filter((d) => d !== myDevice).map((d) => `${req.userId}|${d}`),
    ]);
    const fileId = registerFile({ tmpPath: req.file.path, owner: req.userId, to, mime: req.file.mimetype, name, size: req.file.size, waiting });
    res.json({ fileId, name, size: req.file.size, mime: req.file.mimetype });
  }));

  app.get('/api/relay/:id', auth, (req, res) => {
    const f = getFile(req.params.id);
    if (!f || (f.to !== req.userId && f.owner !== req.userId)) return res.status(404).json({ error: 'File expired or already downloaded' });
    const key = `${req.userId}|${cleanDeviceId(req.get('x-device-id'))}`;
    res.setHeader('content-type', f.mime || 'application/octet-stream');
    res.setHeader('cache-control', 'no-store');
    const stream = fs.createReadStream(f.path);
    stream.pipe(res);
    res.on('finish', () => {
      f.waiting.delete(key);
      if (req.userId === f.to) f.waiting.delete(`${f.to}|*`);
      if (!f.waiting.size) { dropFile(req.params.id); onFileCollected(f); }
    });
  });

  // ---- Push notifications (Android app) ----
  app.post('/api/push/register', auth, wrap(async (req, res) => {
    const token = String(req.body?.token || '');
    if (!token) return res.status(400).json({ error: 'No token' });
    await saveToken(req.userId, token, String(req.body?.platform || 'android'));
    console.log('[push] phone registered for', req.userId);
    res.json({ ok: true });
  }));
  // Website: the key browsers need to subscribe to pop-up notifications.
  app.get('/api/push/web-key', wrap(async (_req, res) => res.json({ key: await webPushKey() })));
  app.post('/api/push/web-subscribe', auth, wrap(async (req, res) => {
    const sub = req.body?.subscription;
    if (!sub?.endpoint || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) return res.status(400).json({ error: 'Bad subscription' });
    const token = JSON.stringify({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
    if (token.length > 4000) return res.status(400).json({ error: 'Bad subscription' });
    await saveToken(req.userId, token, 'web');
    res.json({ ok: true });
  }));

  // "Test notifications" button: what this account is set up for, then a test
  // notification after a few seconds, so there is time to leave the app.
  app.post('/api/push/test', auth, wrap(async (req, res) => {
    const delay = Math.min(Math.max(Number(req.body?.delaySeconds) || 0, 0), 15) * 1000;
    const status = { androidPush: pushEnabled, devices: await pushDevicesOf(req.userId) };
    const test = (body, now) => pushTo(req.userId, { kind: 'message', from: 'pingd-test', id: crypto.randomUUID(), title: 'pingd', body, ...(now && { test: '1' }) });
    // One now, shown even with the app open, so the result (e.g. Firebase
    // refusing) can be reported; one later, for when the app is in the background.
    const results = await test('Test notification: it works! ✓', true);
    if (delay) setTimeout(() => test('Test notification (app in background): it works! ✓').then((r) => console.log('[push] test for', req.userId, JSON.stringify(r))), delay);
    console.log('[push] test for', req.userId, JSON.stringify(results));
    res.json({ ...status, results });
  }));

  // Signing out stops this phone getting calls and messages for the account.
  app.post('/api/push/unregister', auth, wrap(async (req, res) => {
    await dropToken(req.userId, String(req.body?.token || ''));
    res.json({ ok: true });
  }));

  // ---- Decline a call from the ringing notification ----
  app.post('/api/calls/:id/decline', auth, (req, res) => {
    res.json({ ok: !!declineCall(req.userId, String(req.params.id)) });
  });

  // ---- Calls: STUN/TURN servers for WebRTC ----
  app.get('/api/ice', auth, async (req, res) => res.json({ iceServers: await iceServersFor(req.userId) }));

  // Serve the built web client: landing page at /, the app at /app
  const clientDist = process.env.CLIENT_DIST || new URL('../../client/dist/', import.meta.url).pathname;
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^\/(?!api|socket\.io).*/, (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  app.use((err, _req, res, _next) => {
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Files can be up to ${config.maxUploadMb} MB` });
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Server error' });
  });
  return app;
}
