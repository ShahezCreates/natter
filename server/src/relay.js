// Short-lived relay for photos, videos, voice notes and files.
// The server never keeps them: a file waits in a temporary folder only until
// every device that needs it (the recipient's phones and browsers, and the
// sender's other ones) has downloaded it, then it is deleted. Files nobody
// collects are deleted after RELAY_TTL_HOURS. Nothing goes to the database.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'natter-relay-'));
const TTL_MS = Number(process.env.RELAY_TTL_HOURS || 72) * 3600_000;
const files = new Map(); // id -> { path, owner, to, mime, name, size, expires }

export const relayDir = DIR;

export function registerFile({ tmpPath, owner, to, mime, name, size, waiting = new Set() }) {
  const id = crypto.randomBytes(16).toString('hex');
  const dest = path.join(DIR, id);
  fs.renameSync(tmpPath, dest);
  files.set(id, { path: dest, owner, to, mime, name, size, waiting, expires: Date.now() + TTL_MS });
  return id;
}

export function getFile(id) {
  return files.get(String(id)) || null;
}

export function dropFile(id) {
  const f = files.get(id);
  if (!f) return;
  files.delete(id);
  fs.promises.unlink(f.path).catch(() => {});
}

setInterval(() => {
  const now = Date.now();
  for (const [id, f] of files) if (f.expires < now) dropFile(id);
}, 10 * 60_000).unref();
