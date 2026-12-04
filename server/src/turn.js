import crypto from 'node:crypto';
import { config } from './config.js';

// Time-limited TURN credentials (the "TURN REST API" scheme that coturn
// supports with `use-auth-secret`). Credentials expire, so they are safe
// to hand to clients.
export function iceServersFor(userId) {
  const servers = [];
  if (config.stunUrls.length) servers.push({ urls: config.stunUrls });
  if (config.turn.urls.length && config.turn.secret) {
    const username = `${Math.floor(Date.now() / 1000) + config.turn.ttl}:${userId}`;
    const credential = crypto.createHmac('sha1', config.turn.secret).update(username).digest('base64');
    servers.push({ urls: config.turn.urls, username, credential });
  }
  return servers;
}
