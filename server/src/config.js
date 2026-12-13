import 'dotenv/config';
import crypto from 'node:crypto';

const env = process.env;

export const config = {
  port: Number(env.PORT || 4000),
  jwtSecret: env.JWT_SECRET || crypto.randomBytes(32).toString('hex'),
  dataDir: env.DATA_DIR || new URL('../data/', import.meta.url).pathname,
  // TURN: coturn with `use-auth-secret` / `static-auth-secret=TURN_SECRET`.
  turn: {
    urls: (env.TURN_URLS || '').split(',').map((s) => s.trim()).filter(Boolean),
    secret: env.TURN_SECRET || '',
    ttl: Number(env.TURN_TTL || 12 * 3600),
    // Hosted TURN relays with free tiers (see FREE-HOSTING.md).
    cloudflare: { keyId: env.CLOUDFLARE_TURN_KEY_ID || '', token: env.CLOUDFLARE_TURN_API_TOKEN || '' },
    metered: { app: env.METERED_TURN_APP || '', apiKey: env.METERED_TURN_API_KEY || '' },
    // ExpressTURN: free plan with a fixed username and password (no card).
    expressturn: {
      username: env.EXPRESSTURN_USERNAME || '',
      password: env.EXPRESSTURN_PASSWORD || '',
      urls: (env.EXPRESSTURN_URLS || 'turn:relay1.expressturn.com:3478?transport=udp,turn:relay1.expressturn.com:3478?transport=tcp,turns:relay1.expressturn.com:443?transport=tcp')
        .split(',').map((s) => s.trim()).filter(Boolean),
    },
  },
  stunUrls: (env.STUN_URLS || 'stun:stun.l.google.com:19302').split(',').map((s) => s.trim()).filter(Boolean),
  maxUploadMb: Number(env.MAX_UPLOAD_MB || 50),
  ringTimeoutMs: Number(env.RING_TIMEOUT_MS || 45000),
  corsOrigin: env.CORS_ORIGIN || true,
  // Accounts not used for this many days are deleted permanently (admins never are).
  inactiveDays: Number(env.INACTIVE_DAYS || 20),
  signupsPerHour: Number(env.SIGNUPS_PER_HOUR || 5),
  // The admin account. Set these in the server's environment, never in code.
  admin: { username: env.ADMIN_USERNAME || '', password: env.ADMIN_PASSWORD || '' },
  // Behind a reverse proxy (Render, Caddy), the number of proxies in front, so
  // login rate limits see each visitor's real IP address.
  trustProxy: env.TRUST_PROXY === undefined ? 'loopback' : (/^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY),
};

if (!env.JWT_SECRET) {
  console.warn('[config] JWT_SECRET not set: using a random one, so logins reset when the server restarts.');
}
