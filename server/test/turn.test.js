import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = 'test';
process.env.CLOUDFLARE_TURN_KEY_ID = 'key1';
process.env.CLOUDFLARE_TURN_API_TOKEN = 'tok';
process.env.METERED_TURN_APP = 'pingd';
process.env.METERED_TURN_API_KEY = 'mk';

let cfStatus = 201;
const hits = [];
const okFetch = async (url, opts = {}) => {
  hits.push(String(url));
  if (String(url).startsWith('https://rtc.live.cloudflare.com/v1/turn/keys/key1/credentials/generate-ice-servers')) {
    assert.equal(opts.headers.Authorization, 'Bearer tok');
    return new Response(JSON.stringify({ iceServers: [
      { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
      { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' },
    ] }), { status: cfStatus });
  }
  if (String(url).startsWith('https://pingd.metered.live/api/v1/turn/credentials?apiKey=mk')) {
    return new Response(JSON.stringify([{ urls: 'turn:global.relay.metered.ca:80', username: 'mu', credential: 'mc' }]));
  }
  throw new Error('unexpected ' + url);
};

globalThis.fetch = okFetch;

const { iceServersFor, turnSource, _resetTurnCache } = await import('../src/turn.js');

test('uses Cloudflare TURN, drops port 53 URLs, and caches', async () => {
  assert.equal(turnSource(), 'cloudflare');
  const servers = await iceServersFor('u1');
  const turn = servers.find((s) => s.username === 'u');
  assert.deepEqual(turn.urls, ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp']);
  assert.ok(servers[0].urls.some((u) => u.startsWith('stun:')));
  const before = hits.length;
  await iceServersFor('u2');
  assert.equal(hits.length, before, 'second call is served from cache');
});

test('falls back to Metered when Cloudflare fails', async () => {
  _resetTurnCache();
  cfStatus = 500;
  const servers = await iceServersFor('u1');
  assert.ok(servers.some((s) => s.username === 'mu' && s.urls === 'turn:global.relay.metered.ca:80' || (Array.isArray(s.urls) && s.urls.includes('turn:global.relay.metered.ca:80'))));
});

test('falls back to Open Relay when no provider works', async () => {
  _resetTurnCache();
  globalThis.fetch = async () => { throw new Error('offline'); };
  const servers = await iceServersFor('u1');
  const turn = servers.find((s) => s.username);
  assert.ok(turn.urls.some((u) => u.includes('openrelay.metered.ca')));
  assert.match(turn.username, /^\d+:u1$/);
});

test('ExpressTURN is offered alongside a keyed provider', async () => {
  _resetTurnCache();
  process.env.EXPRESSTURN_USERNAME = 'eu';
  process.env.EXPRESSTURN_PASSWORD = 'ep';
  const { config } = await import('../src/config.js');
  Object.assign(config.turn.expressturn, { username: 'eu', password: 'ep' });
  cfStatus = 201;
  globalThis.fetch = okFetch;
  assert.equal(turnSource(), 'cloudflare+expressturn');
  const servers = await iceServersFor('u1');
  assert.ok(servers.some((s) => s.username === 'u'));
  assert.ok(servers.some((s) => s.username === 'eu'));
  assert.ok(!servers.some((s) => [].concat(s.urls).some((u) => u.includes('openrelay'))));
});

test('health check reports why a relay key fails', async () => {
  const { checkTurn } = await import('../src/turn.js');
  _resetTurnCache();
  cfStatus = 401;
  globalThis.fetch = async (url, opts) => (String(url).includes('metered') ? new Response('no', { status: 403 }) : okFetch(url, opts));
  const r = await checkTurn();
  assert.equal(r.using, null);
  assert.match(r.error, /cloudflare: HTTP 401; metered: HTTP 403/);
  cfStatus = 201;
  globalThis.fetch = okFetch;
  _resetTurnCache();
  const ok = await checkTurn();
  assert.equal(ok.using, 'cloudflare');
  assert.equal(ok.error, null);
  assert.ok(ok.relays.includes('turn.cloudflare.com'));
});
