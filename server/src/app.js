import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db, rowToUser } from './db.js';
import { iceServersFor } from './turn.js';
import { saveToken } from './push.js';
import { relayDir, registerFile, getFile, dropFile } from './relay.js';

export function signToken(userId) {
  return jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: '365d' });
}
export async function verifyToken(token) {
  let sub;
  try { ({ sub } = jwt.verify(token, config.jwtSecret)); } catch { return null; }
  return (await db.get('SELECT id FROM users WHERE id = ?', sub)) ? sub : null;
}

// Indian mobile numbers: +91 followed by 10 digits starting with 6-9.
export function normalizeIndianPhone(input) {
  if (typeof input !== 'string') return null;
  let d = input.replace(/[^\d]/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '') || String(req.query.t || '');
  const userId = await verifyToken(token).catch(() => null);
  if (!userId) return res.status(401).json({ error: 'Not signed in' });
  req.userId = userId;
  next();
}

const upload = multer({
  storage: multer.diskStorage({
    destination: relayDir,
    filename: (_req, _file, cb) => cb(null, `up-${crypto.randomBytes(12).toString('hex')}`),
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
});

export function createApp({ isOnline = () => false, onFileCollected = () => {} } = {}) {
  const app = express();
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // ---- Sign in with an Indian mobile number (no code) ----
  app.post('/api/auth/login', wrap(async (req, res) => {
    const phone = normalizeIndianPhone(req.body?.phone);
    if (!phone) return res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
    let user = await db.get('SELECT * FROM users WHERE phone = ?', phone);
    if (!user) {
      const id = crypto.randomUUID();
      await db.run('INSERT INTO users (id, phone, created_at) VALUES (?, ?, ?)', id, phone, Date.now());
      user = await db.get('SELECT * FROM users WHERE id = ?', id);
    }
    res.json({ token: signToken(user.id), user: rowToUser(user), isNew: !user.name });
  }));

  // ---- Profile (name and "about" only; photos stay on the phone) ----
  app.get('/api/me', auth, wrap(async (req, res) => {
    res.json(rowToUser(await db.get('SELECT * FROM users WHERE id = ?', req.userId)));
  }));
  app.patch('/api/me', auth, wrap(async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 50) : undefined;
    const about = typeof req.body?.about === 'string' ? req.body.about.trim().slice(0, 140) : undefined;
    if (name !== undefined) await db.run('UPDATE users SET name = ? WHERE id = ?', name, req.userId);
    if (about !== undefined) await db.run('UPDATE users SET about = ? WHERE id = ?', about, req.userId);
    res.json(rowToUser(await db.get('SELECT * FROM users WHERE id = ?', req.userId)));
  }));

  app.get('/api/users/lookup', auth, wrap(async (req, res) => {
    const phone = normalizeIndianPhone(String(req.query.phone || ''));
    if (!phone) return res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number' });
    const user = await db.get('SELECT * FROM users WHERE phone = ?', phone);
    if (!user) return res.status(404).json({ error: 'That number is not on Natter yet. Invite them!' });
    res.json({ ...rowToUser(user), online: isOnline(user.id) });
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
    const fileId = registerFile({ tmpPath: req.file.path, owner: req.userId, to, mime: req.file.mimetype, name, size: req.file.size });
    res.json({ fileId, name, size: req.file.size, mime: req.file.mimetype });
  }));

  app.get('/api/relay/:id', auth, (req, res) => {
    const f = getFile(req.params.id);
    if (!f || f.to !== req.userId) return res.status(404).json({ error: 'File expired or already downloaded' });
    res.setHeader('content-type', f.mime || 'application/octet-stream');
    res.setHeader('cache-control', 'no-store');
    const stream = fs.createReadStream(f.path);
    stream.pipe(res);
    res.on('finish', () => { dropFile(req.params.id); onFileCollected(f); });
  });

  // ---- Push notifications (Android app) ----
  app.post('/api/push/register', auth, wrap(async (req, res) => {
    const token = String(req.body?.token || '');
    if (!token) return res.status(400).json({ error: 'No token' });
    await saveToken(req.userId, token, String(req.body?.platform || 'android'));
    res.json({ ok: true });
  }));

  // ---- Calls: STUN/TURN servers for WebRTC ----
  app.get('/api/ice', auth, (req, res) => res.json({ iceServers: iceServersFor(req.userId) }));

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
