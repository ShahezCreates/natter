import { useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import { connect, useStore } from './store.js';
import { calls } from './calls.js';
import { setupNotifications } from './notify.js';
import Login from './Login.jsx';
import ServerSetup from './ServerSetup.jsx';
import { isNative, getServer } from './native.js';
import Sidebar from './Sidebar.jsx';
import ChatView from './ChatView.jsx';
import CallOverlay from './CallOverlay.jsx';

export default function App() {
  const [me, setMe] = useState(null);
  const [needsServer, setNeedsServer] = useState(isNative && !getServer());
  const [loading, setLoading] = useState(!!getToken() && !needsServer);
  const activeChat = useStore((s) => s.activeChat);

  useEffect(() => {
    if (!getToken()) return;
    api('/api/me')
      .then(start)
      .catch(() => { setToken(null); setLoading(false); });
  }, []);

  async function start(user) {
    const socket = await connect(user);
    calls.init(socket);
    setupNotifications();
    setMe(user);
    setLoading(false);
  }

  if (needsServer) return <ServerSetup onDone={() => setNeedsServer(false)} />;
  if (loading) return <div className="splash">Natter</div>;
  if (!me?.name) return <Login existing={me} onDone={start} />;
  return (
    <div className={`app ${activeChat ? 'has-chat' : ''}`}>
      <Sidebar />
      <ChatView />
      <CallOverlay />
    </div>
  );
}
