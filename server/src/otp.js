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

async function sendViaGateway(phone, text) {
  const { url, user, pass } = config.smsGateway;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ textMessage: { text }, phoneNumbers: [phone], ttl: 300 }),
  }).catch(() => null);
  if (!res?.ok) {
    console.warn('[otp] SMS gateway error', res?.status, await res?.text().catch(() => ''));
    throw Object.assign(new Error("Couldn't send the SMS right now. Please try again."), { status: 502 });
  }
}

export async function sendOtp(phone) {
  const now = Date.now();
  const existing = await db.get('SELECT sent_at FROM otps WHERE phone = ?', phone);
  if (existing && now - existing.sent_at < RESEND_COOLDOWN_MS) {
    throw Object.assign(new Error('Please wait a few seconds before asking for a new code.'), { status: 429 });
  }
  if (!config.devOtp && config.twilio.verifySid) {
    await twilio('Verifications', { To: phone, Channel: 'sms' });
    await db.run('INSERT INTO otps (phone, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT (phone) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at', phone, 'twilio', now + OTP_TTL_MS, now);
    return {};
  }
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  if (!config.devOtp) await sendViaGateway(phone, `${code} is your ${config.appName} code. It expires in 5 minutes. Don't share it.`);
  await db.run('INSERT INTO otps (phone, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT (phone) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = excluded.sent_at', phone, hash(code), now + OTP_TTL_MS, now);
  if (config.devOtp) console.log(`[otp] code for ${phone}: ${code}`);
  return config.devOtp ? { devCode: code } : {};
}

export async function checkOtp(phone, code) {
  const row = await db.get('SELECT * FROM otps WHERE phone = ?', phone);
  if (!row || row.expires_at < Date.now()) return false;
  if (row.attempts >= MAX_ATTEMPTS) {
    throw Object.assign(new Error('Too many attempts. Request a new code.'), { status: 429 });
  }
  await db.run('UPDATE otps SET attempts = attempts + 1 WHERE phone = ?', phone);
  let ok;
  if (row.code_hash === 'twilio') {
    const data = await twilio('VerificationCheck', { To: phone, Code: String(code) });
    ok = data.status === 'approved';
  } else {
    const a = Buffer.from(hash(String(code)));
    const b = Buffer.from(row.code_hash);
    ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (ok) await db.run('DELETE FROM otps WHERE phone = ?', phone);
  return ok;
}
