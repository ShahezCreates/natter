import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = 'test';
process.env.EXPRESSTURN_USERNAME = 'eu';
process.env.EXPRESSTURN_PASSWORD = 'ep';
delete process.env.TURN_URLS;
delete process.env.TURN_SECRET;

const { iceServersFor, turnSource } = await import('../src/turn.js');

test('ExpressTURN alone replaces the public Open Relay', async () => {
  assert.equal(turnSource(), 'expressturn');
  const servers = await iceServersFor('u1');
  const turn = servers.filter((s) => s.username);
  assert.equal(turn.length, 1);
  assert.equal(turn[0].username, 'eu');
  assert.equal(turn[0].credential, 'ep');
  assert.ok(turn[0].urls.includes('turns:relay1.expressturn.com:443?transport=tcp'));
});
