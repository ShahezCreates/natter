import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

// A stand-in for Supabase Storage that records what it receives.
const stored = {};
const fake = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.url === '/storage/v1/bucket') return res.end('{}');
    stored[req.url] = { body: Buffer.concat(chunks).toString(), type: req.headers['content-type'], auth: req.headers.authorization };
    res.end('{}');
  });
});
await new Promise((r) => fake.listen(0, r));
process.env.SUPABASE_URL = `http://localhost:${fake.address().port}`;
process.env.SUPABASE_SERVICE_KEY = 'service-key';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'natter-storage-'));
process.env.JWT_SECRET = 'test';
const { createApp } = await import('../src/app.js');
const app = http.createServer(createApp());
await new Promise((r) => app.listen(0, r));
const base = `http://localhost:${app.address().port}`;
after(() => { app.close(); fake.close(); });

test('uploads go to Supabase Storage and /uploads redirects there', async () => {
  const post = (u, b) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  const { devCode } = await post('/api/auth/request-otp', { phone: '+15552220001' });
  const { token } = await post('/api/auth/verify-otp', { phone: '+15552220001', code: devCode });
  const form = new FormData();
  form.append('file', new Blob(['hello'], { type: 'text/plain' }), 'hi.txt');
  const info = await fetch(base + '/api/upload', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form }).then((r) => r.json());
  assert.match(info.url, /^\/uploads\/[0-9a-f]{32}\.txt$/);
  const name = info.url.split('/').pop();
  const saved = stored[`/storage/v1/object/natter/${name}`];
  assert.equal(saved.body, 'hello');
  assert.equal(saved.auth, 'Bearer service-key');
  const r = await fetch(base + info.url, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), `${process.env.SUPABASE_URL}/storage/v1/object/public/natter/${name}`);
  assert.equal(fs.readdirSync(path.join(process.env.DATA_DIR, 'uploads')).length, 0, 'local temp copy removed');
});
