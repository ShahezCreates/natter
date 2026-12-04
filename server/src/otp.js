import crypto from 'node:crypto';
import { db } from './db.js';
import { config } from './config.js';

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_ATTEMPTS = 5;

const hash = (code) => crypto.createHmac('sha256', config.jwtSecret).update(code).digest('hex');

export function normalizePhone(input) {
  if (typeof input !== 'string') return null;
  const digits = input.replace(/[\s\-().]/g, '');
  return /^\+[1-9]\d{6,14}$/.test(digits) ? digits : null; // E.164
}

async function twilio(pathname, params) {
  const { accountSid, authToken, verifySid } = config.twilio;
  const res = await fetch(`https://verify.twilio.com/v2/Services/${verifySid}/${pathname}`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || 'SMS provider error'), { status: 502 });
  return data;
}

export async function sendOtp(phone) {
  const now = Date.now();
  const existing = db.prepare('SELECT sent_at FROM otps WHERE phone = ?').get(phone);
  if (existing && now - existing.sent_at < RESEND_COOLDOWN_MS) {
    throw Object.assign(new Error('Please wait a few seconds before asking for a new code.'), { status: 429 });
  }
  if (!config.devOtp) {
    await twilio('Verifications', { To: phone, Channel: 'sms' });
    db.prepare('INSERT OR REPLACE INTO otps (phone, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?)')
      .run(phone, 'twilio', now + OTP_TTL_MS, now);
    return {};
  }
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  db.prepare('INSERT OR REPLACE INTO otps (phone, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?)')
    .run(phone, hash(code), now + OTP_TTL_MS, now);
  console.log(`[otp] code for ${phone}: ${code}`);
  return { devCode: code };
}

export async function checkOtp(phone, code) {
  const row = db.prepare('SELECT * FROM otps WHERE phone = ?').get(phone);
  if (!row || row.expires_at < Date.now()) return false;
  if (row.attempts >= MAX_ATTEMPTS) {
    throw Object.assign(new Error('Too many attempts. Request a new code.'), { status: 429 });
  }
  db.prepare('UPDATE otps SET attempts = attempts + 1 WHERE phone = ?').run(phone);
  let ok;
  if (row.code_hash === 'twilio') {
    const data = await twilio('VerificationCheck', { To: phone, Code: String(code) });
    ok = data.status === 'approved';
  } else {
    const a = Buffer.from(hash(String(code)));
    const b = Buffer.from(row.code_hash);
    ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (ok) db.prepare('DELETE FROM otps WHERE phone = ?').run(phone);
  return ok;
}
