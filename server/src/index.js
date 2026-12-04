import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';
import { createRealtime } from './realtime.js';

let realtime;
const app = createApp({ isOnline: (id) => realtime?.isOnline(id) });
const server = http.createServer(app);
realtime = createRealtime(server);

server.listen(config.port, () => {
  console.log(`Natter server on http://localhost:${config.port}`);
  if (config.devOtp) console.log('[otp] dev mode: login codes are printed here and shown in the app (no SMS sent).');
  if (!config.turn.urls.length) console.log('[turn] no TURN server configured: calls may fail between some networks. See README.');
});
