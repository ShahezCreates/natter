// Where uploaded files live. By default on local disk. On free hosts whose
// disk is wiped on restart (like Render), set SUPABASE_URL and
// SUPABASE_SERVICE_KEY to keep files in a free Supabase Storage bucket.
// Either way files are addressed as /uploads/<name>, so messages never change.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export const uploadDir = path.join(config.dataDir, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const SUPA_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPA_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const BUCKET = process.env.SUPABASE_BUCKET || 'natter';
export const remoteStorage = !!(SUPA_URL && SUPA_KEY);
// New-style secret keys (sb_secret_…) go in the apikey header only; legacy
// service_role keys are JWTs and also go in Authorization.
const headers = SUPA_KEY.startsWith('sb_') ? { apikey: SUPA_KEY } : { Authorization: `Bearer ${SUPA_KEY}`, apikey: SUPA_KEY };

export async function initStorage() {
  if (!remoteStorage) return;
  // Create the public bucket on first run; "already exists" is fine.
  const res = await fetch(`${SUPA_URL}/storage/v1/bucket`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true }),
  }).catch((e) => ({ ok: false, text: async () => e.message }));
  const text = res.ok ? '' : await res.text();
  if (!res.ok && !/already exists|Duplicate/i.test(text)) console.warn('[storage] could not create bucket:', text);
  console.log(`[storage] files in Supabase bucket "${BUCKET}"`);
}

// Called after multer has written the upload to local disk.
export async function persistUpload(file) {
  if (!remoteStorage) return;
  const body = await fs.promises.readFile(file.path);
  const res = await fetch(`${SUPA_URL}/storage/v1/object/${BUCKET}/${file.filename}`, {
    method: 'POST',
    headers: { ...headers, 'content-type': file.mimetype || 'application/octet-stream', 'cache-control': '31536000', 'x-upsert': 'true' },
    body,
  });
  fs.promises.unlink(file.path).catch(() => {});
  if (!res.ok) {
    console.warn('[storage] upload failed', res.status, await res.text().catch(() => ''));
    throw Object.assign(new Error('Could not store the file'), { status: 502 });
  }
}

export const publicUrl = (name) => `${SUPA_URL}/storage/v1/object/public/${BUCKET}/${encodeURIComponent(name)}`;
