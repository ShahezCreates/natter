import crypto from 'node:crypto';
import { config } from './config.js';

// ICE servers for calls. STUN finds a direct path; TURN relays the call when
// there is none, which is the usual case on mobile data (carrier NAT). Without
// a working TURN relay, calls stay on "Connecting…" forever.
//
// Sources, best first:
//   1. Cloudflare TURN    CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_API_TOKEN
//   2. Metered TURN       METERED_TURN_APP + METERED_TURN_API_KEY
//   3. coturn-style shared secret   TURN_URLS + TURN_SECRET
//   4. Open Relay's public shared secret (built in, best effort)
// If a keyed provider fails, the next one is used, so a call always gets
// some TURN relay. ExpressTURN (EXPRESSTURN_USERNAME + EXPRESSTURN_PASSWORD)
// is offered alongside any of 1-3: the phones use whichever relay works, so
// a provider whose free allowance has run out doesn't break calls.

const OPEN_RELAY = {
  urls: [
    'turn:staticauth.openrelay.metered.ca:80',
    'turn:staticauth.openrelay.metered.ca:80?transport=tcp',
    'turn:staticauth.openrelay.metered.ca:443',
    'turns:staticauth.openrelay.metered.ca:443?transport=tcp',
  ],
  secret: 'openrelayprojectsecret',
};

const TTL = 24 * 3600;
let cache = null; // { servers, source, until }
let lastError = null; // why the last keyed provider failed

// Time-limited credentials (the "TURN REST API" scheme of coturn's
// `use-auth-secret`). They expire, so they are safe to hand to clients.
function sharedSecret(urls, secret, userId, ttl) {
  const username = `${Math.floor(Date.now() / 1000) + ttl}:${userId}`;
  const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
  return { urls, username, credential };
}

// Browsers refuse ICE URLs on port 53, and one bad URL can break the list.
function clean(servers) {
  return servers
    .map((s) => ({ ...s, urls: [].concat(s.urls || s.url || []).filter((u) => typeof u === 'string' && !/:53(\?|$)/.test(u)) }))
    .filter((s) => s.urls.length)
    .map(({ url, ...s }) => s);
}

async function fetchJson(url, init) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function cloudflare() {
  const { keyId, token } = config.turn.cloudflare;
  const body = await fetchJson(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: TTL }),
  });
  return [].concat(body.iceServers || []);
}

async function metered() {
  const { app, apiKey } = config.turn.metered;
  const host = app.includes('.') ? app : `${app}.metered.live`;
  const body = await fetchJson(`https://${host}/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`);
  return Array.isArray(body) ? body : [].concat(body.iceServers || []);
}

// Which relay calls will use, for the health check.
export function turnSource() {
  const main = mainSource();
  if (!hasExpress()) return main;
  return main === 'open-relay' ? 'expressturn' : `${main}+expressturn`;
}

const hasExpress = () => !!(config.turn.expressturn.username && config.turn.expressturn.password && config.turn.expressturn.urls.length);

function mainSource() {
  if (config.turn.cloudflare.keyId && config.turn.cloudflare.token) return 'cloudflare';
  if (config.turn.metered.app && config.turn.metered.apiKey) return 'metered';
  if (config.turn.urls.length && config.turn.secret) return 'shared-secret';
  return 'open-relay';
}

async function keyedServers() {
  if (cache && cache.until > Date.now()) return cache;
  const providers = [];
  if (config.turn.cloudflare.keyId && config.turn.cloudflare.token) providers.push(['cloudflare', cloudflare]);
  if (config.turn.metered.app && config.turn.metered.apiKey) providers.push(['metered', metered]);
  const errors = [];
  for (const [source, get] of providers) {
    try {
      const servers = clean(await get());
      if (servers.some((s) => s.username && s.credential)) {
        // Refresh well before the credentials expire.
        cache = { servers, source, until: Date.now() + (TTL / 2) * 1000 };
        lastError = null;
        return cache;
      }
      throw new Error('no TURN servers in the reply');
    } catch (e) {
      errors.push(`${source}: ${e.message}`);
      lastError = errors.join('; ');
      console.warn(`[turn] ${source} failed: ${e.message}`);
    }
  }
  return null;
}

export async function iceServersFor(userId) {
  const servers = [];
  if (config.stunUrls.length) servers.push({ urls: config.stunUrls });
  const keyed = await keyedServers();
  if (keyed) {
    servers.push(...keyed.servers.filter((s) => s.username)); // keep our own STUN list short
  } else if (config.turn.urls.length && config.turn.secret) {
    servers.push(sharedSecret(config.turn.urls, config.turn.secret, userId, config.turn.ttl));
  } else if (!hasExpress()) {
    servers.push(sharedSecret(OPEN_RELAY.urls, OPEN_RELAY.secret, userId, config.turn.ttl));
  }
  if (hasExpress()) {
    const { urls, username, password } = config.turn.expressturn;
    servers.push({ urls, username, credential: password });
  }
  return servers;
}

// For /api/health?check: fetch relay credentials now and say whether it worked.
export async function checkTurn() {
  const servers = await iceServersFor('health-check');
  const turn = servers.filter((s) => s.username);
  return {
    source: turnSource(),
    using: cache && cache.until > Date.now() ? cache.source : null,
    error: lastError,
    relays: [...new Set(turn.flatMap((s) => [].concat(s.urls)).map((u) => (u.match(/^turns?:([^:?]+)/) || [])[1]))],
  };
}

export function _resetTurnCache() { cache = null; lastError = null; }
