import { useCallback, useEffect, useRef, useState } from 'react';
import { useCalls } from './calls.js';
import Avatar from './Avatar.jsx';
import { displayName, duration } from './util.js';
import { Phone, Video, VideoOff, Mic, MicOff, Hangup, Flip, Swap, Pause } from './Icons.jsx';

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function Media({ stream, muted, mirror, className, kind = 'video', style, onSize }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream || null;
  }, [stream]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !onSize) return;
    const report = () => el.videoWidth && onSize(el.videoWidth, el.videoHeight);
    el.addEventListener('loadedmetadata', report);
    el.addEventListener('resize', report); // the other phone rotated or switched camera
    report();
    return () => { el.removeEventListener('loadedmetadata', report); el.removeEventListener('resize', report); };
  }, [onSize]);
  useEffect(() => { if (ref.current) ref.current.muted = !!muted; }, [muted]);
  const Tag = kind;
  // A blank poster stops Android's grey play-button placeholder before the first frame.
  const poster = kind === 'video' ? BLANK : undefined;
  return <Tag ref={ref} autoPlay playsInline muted={muted} poster={poster} style={style} className={`${className || ''} ${mirror ? 'mirror' : ''}`} />;
}

// The other person's video, shown like WhatsApp: it fills the screen when its
// shape matches (portrait on a phone, landscape on a laptop); otherwise the
// whole picture is shown, over a blurred copy of itself, instead of being
// cropped and blown up.
// My own picture in the corner, in the shape my camera actually sends
// (landscape on a laptop, portrait on a phone), so it isn't cropped.
function LocalVideo({ stream, mirror }) {
  const [ratio, setRatio] = useState(null);
  const onSize = useCallback((w, h) => setRatio(`${w} / ${h}`), []);
  return <Media className="local-video" stream={stream} muted mirror={mirror} onSize={onSize} style={ratio ? { aspectRatio: ratio } : undefined} />;
}

function RemoteVideo({ stream }) {
  const [size, setSize] = useState(null);
  const [screen, setScreen] = useState(() => [window.innerWidth, window.innerHeight]);
  useEffect(() => {
    const onResize = () => setScreen([window.innerWidth, window.innerHeight]);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const onSize = useCallback((w, h) => setSize((s) => (s && s[0] === w && s[1] === h ? s : [w, h])), []);
  const fit = size && (size[0] >= size[1]) !== (screen[0] >= screen[1]) ? 'contain' : 'cover';
  return (
    <div className={`remote-stage ${fit}`}>
      {fit === 'contain' && <Media className="remote-backdrop" stream={stream} muted />}
      <Media className="remote-video" stream={stream} muted onSize={onSize} style={{ objectFit: fit }} />
    </div>
  );
}

function useTick() {
  const [, set] = useState(0);
  useEffect(() => { const id = setInterval(() => set((x) => x + 1), 1000); return () => clearInterval(id); }, []);
}

function statusText(c) {
  if (c.heldByMe) return 'On hold';
  if (c.heldByPeer) return `${displayName(c.peer)} put you on hold`;
  if (c.reconnecting) return 'Reconnecting…';
  switch (c.status) {
    case 'calling': return 'Calling…';
    case 'ringing': return 'Ringing…';
    case 'connecting': return 'Connecting…';
    case 'active': return duration((Date.now() - c.answeredAt) / 1000);
    default: return '';
  }
}

export default function CallOverlay() {
  const calls = useCalls();
  const [minimized, setMinimized] = useState(false);
  useTick();
  const list = calls.list;
  if (!list.length) return null;

  const ongoing = list.filter((c) => c.status !== 'incoming');
  const incoming = list.filter((c) => c.status === 'incoming');
  const focused = calls.focused?.status !== 'incoming' ? calls.focused : ongoing[0] || null;

  // Remote audio for every connected call; a held call is muted locally.
  const audio = list.filter((c) => c.pc).map((c) => <Media key={c.callId} kind="audio" stream={c.remoteStream} muted={c.heldByMe} />);

  // A fresh incoming call with nothing else going on: full-screen ringing.
  if (!ongoing.length) {
    const c = incoming[0];
    return (
      <div className="call-screen incoming">
        {audio}
        <div className="call-peer">
          <Avatar user={c.peer} size={120} />
          <h2>{displayName(c.peer)}</h2>
          <p>{c.media === 'video' ? 'Incoming video call' : 'Incoming voice call'}</p>
        </div>
        <div className="call-actions">
          <button className="round red" onClick={() => calls.decline(c.callId)} title="Decline"><Hangup size={28} /></button>
          {c.media === 'video' && <button className="round green" onClick={() => calls.accept(c.callId, { video: false })} title="Answer with voice only"><Phone size={28} /></button>}
          <button className="round green pulse" onClick={() => calls.accept(c.callId)} title="Answer">{c.media === 'video' ? <Video size={28} /> : <Phone size={28} />}</button>
        </div>
      </div>
    );
  }

  const c = focused;
  // Show the other person's video only once the call has connected; before
  // that the video is blank and Android draws a big play icon over it.
  const remoteVideo = c.status === 'active' && c.remoteStream?.getVideoTracks().some((t) => t.readyState === 'live');
  const localVideo = c.localStream?.getVideoTracks().length > 0;
  const others = ongoing.filter((x) => x.callId !== c.callId);

  const waitingBanners = incoming.map((w) => (
    <div className="waiting" key={w.callId}>
      <Avatar user={w.peer} size={36} />
      <div className="info"><b>{displayName(w.peer)}</b><small>Call waiting · {w.media === 'video' ? 'video' : 'voice'}</small></div>
      <button className="pill red" onClick={() => calls.decline(w.callId)}>Decline</button>
      <button className="pill" onClick={() => calls.accept(w.callId, { mode: 'end' })}>End &amp; answer</button>
      <button className="pill green" onClick={() => calls.accept(w.callId, { mode: 'hold' })}>Hold &amp; answer</button>
    </div>
  ));

  if (minimized) {
    return (
      <div className="call-mini" onClick={() => setMinimized(false)}>
        {audio}
        <span className={`dot ${c.quality || ''}`} />
        <b>{displayName(c.peer)}</b> <span>{statusText(c)}</span>
        {incoming.length > 0 && <span className="mini-waiting">· {displayName(incoming[0].peer)} is calling</span>}
        <span className="mini-hint">Tap to return to call</span>
      </div>
    );
  }

  return (
    <div className={`call-screen ${c.media === 'video' ? 'video' : 'voice'}`}>
      {audio}
      {remoteVideo && !c.heldByMe ? (
        <RemoteVideo stream={c.remoteStream} />
      ) : (
        <div className="call-peer">
          <Avatar user={c.peer} size={120} />
          <h2>{displayName(c.peer)}</h2>
        </div>
      )}
      <div className="call-top">
        <button className="link light" onClick={() => setMinimized(true)}>‹ Back to chats</button>
        <div className="call-status">
          {remoteVideo && <b>{displayName(c.peer)} · </b>}
          {statusText(c)}
          {c.status === 'active' && c.quality && <span className={`quality ${c.quality}`} title={c.relay ? 'Connected through relay server' : 'Direct connection'}>{c.quality === 'good' ? 'HD' : c.quality === 'fair' ? 'Weak network' : 'Poor network'}</span>}
        </div>
      </div>
      {localVideo && !c.cameraOff && <LocalVideo stream={c.localStream} mirror={c.facing === 'user'} />}

      <div className="call-stack">
        {waitingBanners}
        {others.map((o) => (
          <div className="held" key={o.callId}>
            <Pause size={16} />
            <span className="info"><b>{displayName(o.peer)}</b> · {statusText(o)}</span>
            <button className="pill" onClick={() => calls.swapTo(o.callId)}><Swap size={16} /> Swap</button>
            <button className="pill red" onClick={() => calls.end(o.callId)}>End</button>
          </div>
        ))}
      </div>

      <div className="call-actions">
        {c.heldByMe ? (
          <button className="round green" onClick={() => calls.swapTo(c.callId)} title="Resume"><Phone size={26} /></button>
        ) : (
          <>
            <button className={`round ${c.muted ? 'on' : ''}`} onClick={() => calls.toggleMute(c.callId)} title={c.muted ? 'Unmute' : 'Mute'}>{c.muted ? <MicOff /> : <Mic />}</button>
            {localVideo && <button className={`round ${c.cameraOff ? 'on' : ''}`} onClick={() => calls.toggleCamera(c.callId)} title="Camera">{c.cameraOff ? <VideoOff /> : <Video />}</button>}
            {localVideo && <button className="round" onClick={() => calls.flipCamera(c.callId)} title="Switch camera"><Flip /></button>}
          </>
        )}
        <button className="round red" onClick={() => calls.end(c.callId)} title="End call"><Hangup size={28} /></button>
      </div>
    </div>
  );
}
