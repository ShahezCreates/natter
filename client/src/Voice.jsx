import { useEffect, useRef, useState } from 'react';
import { duration } from './util.js';
import { Mic, Send, Trash } from './Icons.jsx';

const pickMime = () => ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']
  .find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';

// Tap the mic to record, then send or throw away the recording.
export function VoiceRecorder({ onSend, onCancel }) {
  const [secs, setSecs] = useState(0);
  const [error, setError] = useState('');
  const rec = useRef(null);
  const chunks = useRef([]);
  const started = useRef(0);
  const cancelled = useRef(false);

  useEffect(() => {
    let stream;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        const mimeType = pickMime();
        const r = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 48000 });
        r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
        r.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          if (cancelled.current) return;
          const type = r.mimeType || 'audio/webm';
          const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
          const blob = new Blob(chunks.current, { type });
          const secs = (Date.now() - started.current) / 1000;
          if (secs < 0.7) return onCancel();
          onSend(new File([blob], `voice-${Date.now()}.${ext}`, { type }), Math.round(secs));
        };
        r.start(250);
        rec.current = r;
        started.current = Date.now();
      } catch {
        setError('Allow microphone access to record voice messages.');
      }
    })();
    const id = setInterval(() => started.current && setSecs((Date.now() - started.current) / 1000), 250);
    return () => {
      clearInterval(id);
      if (rec.current?.state === 'recording') { cancelled.current = true; rec.current.stop(); }
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stop = (cancel) => {
    cancelled.current = cancel;
    if (rec.current?.state === 'recording') rec.current.stop();
    if (cancel || !rec.current) onCancel();
  };

  return (
    <div className="recorder">
      <button type="button" className="icon-btn" title="Discard" onClick={() => stop(true)}><Trash /></button>
      {error ? <span className="error">{error}</span> : (
        <span className="rec-time"><span className="rec-dot" /> {duration(secs)} <small>Recording…</small></span>
      )}
      <button type="button" className="send" title="Send voice message" disabled={!!error} onClick={() => stop(false)}><Send /></button>
    </div>
  );
}

export function VoicePlayer({ src, seconds }) {
  const audio = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const total = seconds || audio.current?.duration || 0;
  return (
    <div className="voice">
      <button type="button" className="play" onClick={() => (playing ? audio.current.pause() : audio.current.play())} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? '❚❚' : '▶'}
      </button>
      <div className="voice-bar" onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (total && Number.isFinite(total)) audio.current.currentTime = ((e.clientX - r.left) / r.width) * total;
      }}>
        <div style={{ width: `${total ? Math.min(100, (pos / total) * 100) : 0}%` }} />
      </div>
      <small>{duration(playing || pos ? pos : total)}</small>
      <Mic size={16} />
      <audio ref={audio} src={src} preload="metadata"
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setPos(0); }} onTimeUpdate={(e) => setPos(e.target.currentTime)} />
    </div>
  );
}
