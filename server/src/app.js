import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { db, chatIdFor, rowToMessage, rowToUser } from './db.js';
import { normalizePhone, sendOtp, checkOtp } from './otp.js';
import { iceServersFor } from './turn.js';
import { saveToken } from './push.js';

export const uploadDir = path.join(config.dataDir, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

export function signToken(userId) {
  return jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: '90d' });
}
export function verifyToken(token) {
  try {
    const { sub } = jwt.verify(token, config.jwtSecret);
    return db.prepare('SELECT * FROM users WHERE id = ?').get(sub) ? sub : null;
  } catch {
    return null;
  }
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const userId = verifyToken(token);
  if (!userId) return res.status(401).json({ error: 'Not signed in' });
  req.userId = userId;
  next();
}

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).replace(/[^.\w]/g, '').slice(0, 10);
      cb(null, crypto.randomBytes(16).toString('hex') + ext);
    },
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024 },
});

export function createApp({ isOnline = () => false } = {}) {
  const app = express();
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // ---- Auth: phone number + one-time code ----
  app.post('/api/auth/request-otp', wrap(async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    if (!phone) return res.status(400).json({ error: 'Enter your number with country code, like +14155550123.' });
    const result = await sendOtp(phone);
    res.json({ ok: true, phone, ...(config.devOtp ? result : {}) });
  }));

  app.post('/api/auth/verify-otp', wrap(async (req, res) => {
    const phone = normalizePhone(req.body?.phone);
    const code = String(req.body?.code || '').trim();
    if (!phone || !/^\d{4,8}$/.test(code)) return res.status(400).json({ error: 'Invalid code' });
    if (!(await checkOtp(phone, code))) return res.status(401).json({ error: 'Wrong or expired code' });
    let user = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
    if (!user) {
      const id = crypto.randomUUID();
      db.prepare('INSERT INTO users (id, phone, created_at) VALUES (?, ?, ?)').run(id, phone, Date.now());
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    }
    res.json({ token: signToken(user.id), user: rowToUser(user), isNew: !user.name });
  }));

  // ---- Profile ----
  app.get('/api/me', auth, (req, res) => {
    res.json(rowToUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId)));
  });
  app.patch('/api/me', auth, (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 50) : undefined;
    const about = typeof req.body?.about === 'string' ? req.body.about.trim().slice(0, 140) : undefined;
    const avatarUrl = typeof req.body?.avatarUrl === 'string' ? req.body.avatarUrl : undefined;
    if (name !== undefined) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.userId);
    if (about !== undefined) db.prepare('UPDATE users SET about = ? WHERE id = ?').run(about, req.userId);
    if (avatarUrl !== undefined && avatarUrl.startsWith('/uploads/')) {
      db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(avatarUrl, req.userId);
    }
    res.json(rowToUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId)));
  });

  // ---- Find people by phone number ----
  app.get('/api/users/lookup', auth, (req, res) => {
    const phone = normalizePhone(String(req.query.phone || ''));
    if (!phone) return res.status(400).json({ error: 'Enter a number with country code' });
    const user = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
    if (!user) return res.status(404).json({ error: 'That number is not on Natter yet' });
    res.json({ ...rowToUser(user), online: isOnline(user.id) });
  });
  app.get('/api/users/:id', auth, (req, res) => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!user) return res.status(404).json({ error: 'Not found' });
    res.json({ ...rowToUser(user), online: isOnline(user.id) });
  });

  // ---- Conversations ----
  app.get('/api/chats', auth, (req, res) => {
    const me = req.userId;
    const rows = db.prepare(`
      SELECT m.* FROM messages m
      JOIN (SELECT chat_id, MAX(created_at) AS t FROM messages
            WHERE sender_id = ? OR recipient_id = ? GROUP BY chat_id) last
        ON last.chat_id = m.chat_id AND last.t = m.created_at
      ORDER BY m.created_at DESC`).all(me, me);
    const seen = new Set();
    const chats = [];
    for (const r of rows) {
      if (seen.has(r.chat_id)) continue;
      seen.add(r.chat_id);
      const otherId = r.sender_id === me ? r.recipient_id : r.sender_id;
      const other = db.prepare('SELECT * FROM users WHERE id = ?').get(otherId);
      const unread = db.prepare('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND recipient_id = ? AND read_at IS NULL')
        .get(r.chat_id, me).n;
      chats.push({ user: { ...rowToUser(other), online: isOnline(otherId) }, lastMessage: rowToMessage(r), unread });
    }
    res.json(chats);
  });

  app.get('/api/messages/:userId', auth, (req, res) => {
    const chatId = chatIdFor(req.userId, req.params.userId);
    const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
    const rows = db.prepare('SELECT * FROM messages WHERE chat_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT 100')
      .all(chatId, before);
    res.json(rows.reverse().map(rowToMessage));
  });

  // ---- Files ----
  app.post('/api/upload', auth, upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file' });
    res.json({
      url: `/uploads/${req.file.filename}`,
      name: Buffer.from(req.file.originalname, 'latin1').toString('utf8'),
      size: req.file.size,
      mime: req.file.mimetype,
    });
  });
  app.use('/uploads', express.static(uploadDir, { maxAge: '30d', immutable: true }));

  // ---- Push notifications (Android app) ----
  app.post('/api/push/register', auth, (req, res) => {
    const token = String(req.body?.token || '');
    if (!token) return res.status(400).json({ error: 'No token' });
    saveToken(req.userId, token, String(req.body?.platform || 'android'));
    res.json({ ok: true });
  });

  // ---- Calls: STUN/TURN servers for WebRTC ----
  app.get('/api/ice', auth, (req, res) => res.json({ iceServers: iceServersFor(req.userId) }));

  // Serve the built web client in production
  const clientDist = process.env.CLIENT_DIST || new URL('../../client/dist/', import.meta.url).pathname;
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^\/(?!api|uploads|socket\.io).*/, (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  app.use((err, _req, res, _next) => {
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Files can be up to ${config.maxUploadMb} MB` });
    if (!err.status) console.error(err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Server error' });
  });
  return app;
}
