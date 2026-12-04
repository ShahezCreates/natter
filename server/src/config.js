import 'dotenv/config';
import crypto from 'node:crypto';

const env = process.env;

export const config = {
  port: Number(env.PORT || 4000),
  jwtSecret: env.JWT_SECRET || crypto.randomBytes(32).toString('hex'),
  dataDir: env.DATA_DIR || new URL('../data/', import.meta.url).pathname,
  // When no SMS provider is configured, OTP codes are logged to the console
  // and returned to the client so you can test without paying for SMS.
  devOtp: env.DEV_OTP === 'true' || (!env.TWILIO_VERIFY_SERVICE_SID && !env.SMS_GATEWAY_USER),
  // Free option: "SMS Gateway for Android" (sms-gate.app) sends the codes from
  // your own Android phone and SIM plan.
  smsGateway: {
    url: env.SMS_GATEWAY_URL || 'https://api.sms-gate.app/3rdparty/v1/messages',
    user: env.SMS_GATEWAY_USER,
    pass: env.SMS_GATEWAY_PASS,
  },
  appName: env.APP_NAME || 'Natter',
  twilio: {
    accountSid: env.TWILIO_ACCOUNT_SID,
    authToken: env.TWILIO_AUTH_TOKEN,
    verifySid: env.TWILIO_VERIFY_SERVICE_SID,
  },
  // TURN: coturn with `use-auth-secret` / `static-auth-secret=TURN_SECRET`.
  turn: {
    urls: (env.TURN_URLS || '').split(',').map((s) => s.trim()).filter(Boolean),
    secret: env.TURN_SECRET || '',
    ttl: Number(env.TURN_TTL || 12 * 3600),
  },
  stunUrls: (env.STUN_URLS || 'stun:stun.l.google.com:19302').split(',').map((s) => s.trim()).filter(Boolean),
  maxUploadMb: Number(env.MAX_UPLOAD_MB || 100),
  ringTimeoutMs: Number(env.RING_TIMEOUT_MS || 45000),
  corsOrigin: env.CORS_ORIGIN || true,
};

if (!env.JWT_SECRET) {
  console.warn('[config] JWT_SECRET not set: using a random one, so logins reset when the server restarts.');
}
