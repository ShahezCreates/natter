import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';
import { createRealtime } from './realtime.js';
import { seedAdmin, scheduleCleanup } from './accounts.js';

let realtime;
const app = createApp({
  isOnline: (id) => realtime?.isOnline(id),
  disconnectUser: (id, opts) => realtime?.disconnectUser(id, opts),
  declineCall: (id, callId) => realtime?.declineCall(id, callId),
  onProfileChange: (user) => realtime?.profileChanged(user),
});
const server = http.createServer(app);
realtime = createRealtime(server);

await seedAdmin().catch((e) => console.error('[accounts] admin not set up:', e.message));
scheduleCleanup({ onDeleted: (id) => realtime.disconnectUser(id, { deleted: true }) });

server.listen(config.port, () => {
  console.log(`pingd server on http://localhost:${config.port}`);
  if (!config.turn.urls.length) console.log('[turn] no TURN server configured: calls may fail between some networks. See README.');
});
