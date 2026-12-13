import { useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';
import { connect, useStore, openChat, getState } from './store.js';
import { calls } from './calls.js';
import { setupNotifications } from './notify.js';
import Login from './Login.jsx';
import ServerSetup from './ServerSetup.jsx';
import { isNative, getServer } from './native.js';
import Sidebar from './Sidebar.jsx';
import ChatView from './ChatView.jsx';
import CallOverlay from './CallOverlay.jsx';
import Wordmark from './Wordmark.jsx';

const ME_KEY = 'natter.me';
const cachedMe = () => { try { return JSON.parse(localStorage.getItem(ME_KEY)); } catch { return null; } };

export default function App() {
  const [me, setMe] = useState(null);
  const [needsServer, setNeedsServer] = useState(isNative && !getServer());
  const [loading, setLoading] = useState(!!getToken() && !needsServer);
  const activeChat = useStore((s) => s.activeChat);

  useEffect(() => {
    if (!getToken() || needsServer) return;
    api('/api/me')
      .then(start)
      .catch((e) => {
        // Server asleep or no internet: open with the saved profile; chats are on this device anyway.
        if (e.status !== 401 && cachedMe()) return start(cachedMe());
        setToken(null);
        setLoading(false);
      });
  }, [needsServer]);

  async function start(user) {
    localStorage.setItem(ME_KEY, JSON.stringify(user));
    if (!user.name) { setMe(user); setLoading(false); return; }
    const socket = await connect(user);
    calls.init(socket);
    setupNotifications({ onOpenChat: (peer) => peer !== 'pingd-test' && openChat(getState().chats[peer]?.user || { id: peer }) });
    setMe(user);
    setLoading(false);
  }

  if (needsServer) return <ServerSetup onDone={() => setNeedsServer(false)} />;
  if (loading) return <div className="splash"><img src="/icon.svg" alt="" /><Wordmark as="b" /></div>;
  if (!me?.name) return <Login existing={me} onDone={start} />;
  return (
    <div className={`app ${activeChat ? 'has-chat' : ''}`}>
      <Sidebar />
      <ChatView />
      <CallOverlay />
    </div>
  );
}
