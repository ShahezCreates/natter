import { APP_NAME } from './brand.js';
// Call engine: WebRTC peer connections, signaling over Socket.IO, hold and
// call waiting. Several calls can exist at once: one active, others on hold
// or ringing as "call waiting".
import { useSyncExternalStore } from 'react';
import { api } from './api.js';
import { playLoop, stopLoop, playEndTone } from './sounds.js';
import { notify } from './notify.js';
import { isNative, hideNativeCall } from './native.js';

// On Android a call that comes in while the app is in the background rings
// through its notification, so the app itself stays quiet until it is opened.
const screenOff = () => isNative && document.visibilityState !== 'visible';

const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48000 };
const VIDEO = (facingMode = 'user') => ({ width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 }, facingMode });
const MAX_VIDEO_BITRATE = 2_500_000;
// A call that has not connected by then is ended with a message, instead of
// sitting on "Connecting…" forever.
const CONNECT_TIMEOUT_MS = 30_000;
const FALLBACK_ICE = [{ urls: 'stun:stun.l.google.com:19302' }];

// Opus tuning for clearer voice that survives packet loss.
function tuneSdp(sdp) {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000/i);
  if (!m) return sdp;
  const pt = m[1];
  const extra = 'useinbandfec=1;usedtx=0;maxaveragebitrate=64000;maxplaybackrate=48000';
  return sdp.replace(new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`), (line, params) => {
    const kept = params.split(';').filter((p) => !/^(useinbandfec|usedtx|maxaveragebitrate|maxplaybackrate)=/.test(p));
    return `a=fmtp:${pt} ${[...kept, extra].join(';')}`;
  });
}

class CallManager {
  calls = new Map();
  focusId = null;
  version = 0;
  listeners = new Set();
  iceServers = null;

  init(socket) {
    this.socket = socket;
    socket.on('call:incoming', (c) => this.onIncoming(c));
    socket.on('call:ringing', ({ callId }) => this.update(callId, { status: 'ringing' }));
    socket.on('call:accepted', ({ callId }) => this.onAccepted(callId));
    socket.on('call:taken', ({ callId }) => this.cleanup(callId, 'answered elsewhere', true));
    socket.on('call:ended', ({ callId, reason }) => this.cleanup(callId, reason));
    socket.on('call:signal', ({ callId, data }) => this.onSignal(callId, data));
    socket.on('call:hold', ({ callId, held }) => this.update(callId, { heldByPeer: held }));
    socket.io.on('reconnect', () => {
      const ids = [...this.calls.keys()];
      if (ids.length) socket.emit('call:rejoin', { callIds: ids });
    });
    setInterval(() => this.pollStats(), 2000);
    document.addEventListener('visibilitychange', () => {
      if (!screenOff()) for (const c of this.list) if (c.status === 'incoming') hideNativeCall(c.callId);
      this.syncSounds();
    });
  }

  // Answer tapped on the ringing notification. The app may still be
  // connecting, so answer as soon as the call shows up.
  answerFromNotification(callId) {
    const call = this.calls.get(callId);
    if (call?.status === 'incoming') return this.accept(callId);
    this.autoAnswer = { callId, until: Date.now() + 60_000 };
  }

  // ----- store plumbing -----
  subscribe = (l) => (this.listeners.add(l), () => this.listeners.delete(l));
  getVersion = () => this.version;
  changed() { this.version++; this.syncSounds(); this.listeners.forEach((l) => l()); }
  update(callId, patch) { const c = this.calls.get(callId); if (c) { Object.assign(c, patch); this.changed(); } }
  get list() { return [...this.calls.values()]; }
  get focused() { return this.calls.get(this.focusId) || null; }
  get connectedCall() { return this.list.find((c) => ['connecting', 'active'].includes(c.status) && !c.heldByMe) || null; }

  syncSounds() {
    const calls = this.list;
    const inCall = calls.some((c) => ['connecting', 'active'].includes(c.status));
    const incoming = calls.some((c) => c.status === 'incoming');
    const outgoingRinging = calls.some((c) => c.direction === 'outgoing' && c.status === 'ringing');
    if (incoming && !(screenOff() && !inCall)) playLoop(inCall ? 'waiting' : 'ringtone');
    else if (outgoingRinging) playLoop('ringback');
    else stopLoop();
  }

  // Relay (TURN) credentials expire, so fetch fresh ones for each call, and
  // fall back to the last good ones if the server can't be reached.
  async getIce() {
    if (this.iceServers && Date.now() - this.iceFetched < 10 * 60_000) return this.iceServers;
    try {
      const { iceServers } = await api('/api/ice');
      if (Array.isArray(iceServers) && iceServers.length) {
        this.iceServers = iceServers;
        this.iceFetched = Date.now();
      }
    } catch (e) { console.warn('could not load call servers', e); }
    return this.iceServers || FALLBACK_ICE;
  }

  // Prefetch on answer/dial so the relay list is ready when it's needed.
  warmIce() { this.getIce().catch(() => {}); }

  async getMedia(media) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: AUDIO, video: media === 'video' ? VIDEO() : false });
    } catch (e) {
      if (media === 'video') {
        // No camera, or camera refused: fall back to voice only.
        return navigator.mediaDevices.getUserMedia({ audio: AUDIO, video: false });
      }
      throw e;
    }
  }

  // ----- outgoing -----
  async start(peer, media) {
    this.warmIce();
    const localStream = await this.getMedia(media);
    const current = this.connectedCall;
    if (current) this.setHold(current.callId, true);
    const res = await new Promise((r) => this.socket.timeout(10000).emit('call:invite', { to: peer.id, media }, (err, x) => r(err ? { error: 'Network error' } : x)));
    if (res.error) {
      localStream.getTracks().forEach((t) => t.stop());
      throw new Error(res.error);
    }
    this.calls.set(res.callId, this.newCall({ callId: res.callId, peer: res.peer || peer, media, direction: 'outgoing', status: 'calling', localStream }));
    this.focusId = res.callId;
    this.changed();
  }

  newCall(c) {
    return { muted: false, cameraOff: false, heldByMe: false, heldByPeer: false, remoteStream: new MediaStream(), facing: 'user',
      pendingCandidates: [], quality: null, answeredAt: null, pc: null, ...c };
  }

  async onAccepted(callId) {
    const call = this.calls.get(callId);
    if (!call) return;
    this.update(callId, { status: 'connecting', answeredAt: Date.now() });
    try {
      const pc = await this.createPc(call);
      const offer = await pc.createOffer();
      offer.sdp = tuneSdp(offer.sdp);
      await pc.setLocalDescription(offer);
      this.signal(callId, { description: pc.localDescription });
    } catch (e) {
      console.warn('call setup failed', e);
      this.fail(callId);
    }
  }

  // The call could not connect: end it on both sides and say so.
  async fail(callId) {
    const call = this.calls.get(callId);
    if (!call || call.failing) return;
    call.failing = true;
    const details = await this.diagnose(call).catch(() => '');
    if (this.calls.get(callId) !== call) return; // ended meanwhile
    this.socket.emit('call:end', { callId });
    this.cleanup(callId, 'failed');
    console.warn('call failed', details);
    alert(`Couldn't connect the call. Check your internet connection and try again.\n\n${details}`);
  }

  // A one-line summary of why a call didn't connect, for a screenshot:
  // which relays were offered, which network paths each side found, and
  // how far the connection got.
  async diagnose(call) {
    const pc = call.pc;
    const ice = this.iceServers || [];
    const turnUrls = ice.filter((s) => s.username).flatMap((s) => [].concat(s.urls));
    const host = (u) => (u.match(/^turns?:([^:?]+)/) || [])[1] || '?';
    const parts = [`relays: ${[...new Set(turnUrls.map(host))].join(',') || 'none'}`];
    if (!pc) return parts.concat('no connection made').join(' · ');
    const local = {}, remote = {};
    let pairs = 0;
    const stats = await pc.getStats();
    stats.forEach((r) => {
      if (r.type === 'local-candidate') local[r.candidateType] = (local[r.candidateType] || 0) + 1;
      if (r.type === 'remote-candidate') remote[r.candidateType] = (remote[r.candidateType] || 0) + 1;
      if (r.type === 'candidate-pair') pairs++;
    });
    const fmt = (o) => Object.entries(o).map(([k, v]) => `${k}${v}`).join(',') || 'none';
    parts.push(`mine: ${fmt(local)}`, `theirs: ${fmt(remote)}`, `pairs: ${pairs}`,
      `ice: ${pc.iceConnectionState}/${pc.iceGatheringState}`, `sdp: ${pc.signalingState}${pc.remoteDescription ? '' : ' (no answer)'}`);
    return parts.join(' · ');
  }

  // ----- incoming -----
  onIncoming(c) {
    if (this.calls.has(c.callId)) return;
    this.calls.set(c.callId, this.newCall({ ...c, status: 'incoming' }));
    if (!this.focused) this.focusId = c.callId;
    this.changed();
    if (this.autoAnswer?.callId === c.callId && Date.now() < this.autoAnswer.until) {
      this.autoAnswer = null;
      return this.accept(c.callId);
    }
    if (!screenOff()) hideNativeCall(c.callId);
    const kind = c.media === 'video' ? 'video' : 'voice';
    notify(`${c.peer?.name || c.peer?.username}`, c.waiting ? `Call waiting: incoming ${kind} call` : `Incoming ${kind} call`, `call-${c.callId}`, { requireInteraction: true, peer: c.peer?.id, kind: 'call' });
  }

  // mode: 'hold' (hold current call and answer) | 'end' (end current call and answer)
  async accept(callId, { mode = 'hold', video = true } = {}) {
    const call = this.calls.get(callId);
    if (!call || call.status !== 'incoming') return;
    for (const other of this.list) {
      if (other.callId === callId || other.status === 'incoming') continue;
      if (mode === 'end') this.end(other.callId);
      else if (!other.heldByMe) this.setHold(other.callId, true);
    }
    this.update(callId, { status: 'connecting' });
    this.warmIce();
    let localStream;
    try {
      localStream = await this.getMedia(call.media === 'video' && video ? 'video' : 'audio');
    } catch {
      this.decline(callId);
      alert(`${APP_NAME} needs microphone access to answer calls.`);
      return;
    }
    const res = await new Promise((r) => this.socket.timeout(10000).emit('call:accept', { callId }, (err, x) => r(err ? { error: 'Network error' } : x)));
    if (res.error) {
      localStream.getTracks().forEach((t) => t.stop());
      return this.cleanup(callId, res.error);
    }
    Object.assign(call, { localStream, answeredAt: Date.now() });
    this.focusId = callId;
    try {
      await this.createPc(call);
    } catch (e) {
      console.warn('call setup failed', e);
      return this.fail(callId);
    }
    this.changed();
    for (const d of (call.queued || []).splice(0)) await this.onSignal(callId, d);
  }

  decline(callId) {
    this.socket.emit('call:decline', { callId });
    this.cleanup(callId, 'declined', true);
  }

  end(callId) {
    this.socket.emit('call:end', { callId });
    this.cleanup(callId, 'hangup');
  }

  // ----- WebRTC -----
  async createPc(call) {
    const pc = new RTCPeerConnection({ iceServers: await this.getIce(), bundlePolicy: 'max-bundle', iceCandidatePoolSize: 2 });
    call.pc = pc;
    clearTimeout(call.connectTimer);
    call.connectTimer = setTimeout(() => {
      if (this.calls.get(call.callId) === call && call.status === 'connecting') this.fail(call.callId);
    }, CONNECT_TIMEOUT_MS);
    for (const track of call.localStream.getTracks()) {
      const sender = pc.addTrack(track, call.localStream);
      if (track.kind === 'video') track.contentHint = 'motion';
      if (track.kind === 'audio') track.contentHint = 'speech';
      void sender;
    }
    pc.ontrack = (e) => {
      if (!call.remoteStream.getTracks().includes(e.track)) call.remoteStream.addTrack(e.track);
      call.remoteStream = new MediaStream(call.remoteStream.getTracks()); // new object so React re-binds
      this.changed();
    };
    pc.onicecandidate = (e) => e.candidate && this.signal(call.callId, { candidate: e.candidate });
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected') {
        clearTimeout(call.connectTimer);
        this.update(call.callId, { status: 'active', reconnecting: false });
        this.tuneSenders(pc);
      } else if (s === 'disconnected') {
        this.update(call.callId, { reconnecting: true });
        clearTimeout(call.restartTimer);
        call.restartTimer = setTimeout(() => pc.connectionState !== 'connected' && this.restartIce(call), 2500);
      } else if (s === 'failed') {
        this.update(call.callId, { reconnecting: true });
        this.restartIce(call);
      }
    };
    return pc;
  }

  tuneSenders(pc) {
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind !== 'video') continue;
      const params = sender.getParameters();
      if (!params.encodings?.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = MAX_VIDEO_BITRATE;
      params.encodings[0].maxFramerate = 30;
      params.degradationPreference = 'balanced';
      sender.setParameters(params).catch(() => {});
    }
  }

  // The caller always makes offers, including ICE restarts after a network change.
  async restartIce(call) {
    const pc = call.pc;
    if (!pc || pc.signalingState === 'closed') return;
    if (call.direction !== 'outgoing') return; // the caller drives restarts
    try {
      const offer = await pc.createOffer({ iceRestart: true });
      offer.sdp = tuneSdp(offer.sdp);
      await pc.setLocalDescription(offer);
      this.signal(call.callId, { description: pc.localDescription });
    } catch (e) { console.warn('ICE restart failed', e); }
  }

  signal(callId, data) {
    this.socket.emit('call:signal', { callId, data: JSON.parse(JSON.stringify(data)) });
  }

  async onSignal(callId, data) {
    const call = this.calls.get(callId);
    if (!call) return;
    if (!call.pc) { (call.queued ||= []).push(data); return; } // accept() is still setting up
    const pc = call.pc;
    try {
      if (data.description) {
        await pc.setRemoteDescription(data.description);
        if (data.description.type === 'offer') {
          const answer = await pc.createAnswer();
          answer.sdp = tuneSdp(answer.sdp);
          await pc.setLocalDescription(answer);
          this.signal(callId, { description: pc.localDescription });
        }
        for (const c of call.pendingCandidates.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      } else if (data.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
        else call.pendingCandidates.push(data.candidate);
      }
    } catch (e) { console.warn('signal error', e); }
  }

  async pollStats() {
    for (const call of this.list) {
      if (!call.pc || call.status !== 'active') continue;
      try {
        const stats = await call.pc.getStats();
        let rtt = null, lost = 0, received = 0, relay = false;
        stats.forEach((r) => {
          if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') {
            rtt = r.currentRoundTripTime;
            const local = stats.get(r.localCandidateId);
            relay = local?.candidateType === 'relay';
          }
          if (r.type === 'inbound-rtp') { lost += r.packetsLost || 0; received += r.packetsReceived || 0; }
        });
        const prev = call.lastStats || { lost: 0, received: 0 };
        const dLost = lost - prev.lost, dRecv = received - prev.received;
        const loss = dLost + dRecv > 0 ? dLost / (dLost + dRecv) : 0;
        call.lastStats = { lost, received };
        const quality = (rtt ?? 0) > 0.4 || loss > 0.08 ? 'poor' : (rtt ?? 0) > 0.2 || loss > 0.03 ? 'fair' : 'good';
        if (quality !== call.quality || relay !== call.relay) this.update(call.callId, { quality, relay });
      } catch { /* ignore */ }
    }
  }

  // ----- in-call controls -----
  setHold(callId, held) {
    const call = this.calls.get(callId);
    if (!call) return;
    call.heldByMe = held;
    call.localStream?.getTracks().forEach((t) => (t.enabled = !held && !(t.kind === 'audio' ? call.muted : call.cameraOff)));
    this.socket.emit('call:hold', { callId, held });
    this.changed();
  }

  // Bring a held call back and put whichever call was live on hold.
  swapTo(callId) {
    for (const c of this.list) if (c.callId !== callId && !c.heldByMe && c.status !== 'incoming') this.setHold(c.callId, true);
    this.setHold(callId, false);
    this.focusId = callId;
    this.changed();
  }

  focus(callId) { this.focusId = callId; this.changed(); }

  toggleMute(callId) {
    const call = this.calls.get(callId);
    if (!call) return;
    call.muted = !call.muted;
    call.localStream?.getAudioTracks().forEach((t) => (t.enabled = !call.muted && !call.heldByMe));
    this.changed();
  }

  toggleCamera(callId) {
    const call = this.calls.get(callId);
    if (!call) return;
    call.cameraOff = !call.cameraOff;
    call.localStream?.getVideoTracks().forEach((t) => (t.enabled = !call.cameraOff && !call.heldByMe));
    this.changed();
  }

  async flipCamera(callId) {
    const call = this.calls.get(callId);
    const old = call?.localStream?.getVideoTracks()[0];
    if (!old) return;
    const facing = call.facing === 'user' ? 'environment' : 'user';
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: VIDEO(facing) });
      const track = s.getVideoTracks()[0];
      track.contentHint = 'motion';
      await call.pc?.getSenders().find((x) => x.track?.kind === 'video')?.replaceTrack(track);
      call.localStream.removeTrack(old);
      old.stop();
      call.localStream.addTrack(track);
      call.localStream = new MediaStream(call.localStream.getTracks());
      call.facing = facing;
      this.changed();
    } catch (e) { console.warn('camera switch failed', e); }
  }

  cleanup(callId, reason, silent = false) {
    hideNativeCall(callId);
    const call = this.calls.get(callId);
    if (!call) return;
    clearTimeout(call.restartTimer);
    clearTimeout(call.connectTimer);
    call.pc?.close();
    call.localStream?.getTracks().forEach((t) => t.stop());
    this.calls.delete(callId);
    if (!silent && call.status !== 'incoming') playEndTone();
    if (this.focusId === callId) {
      const next = this.list.find((c) => c.status !== 'incoming') || this.list[0];
      this.focusId = next?.callId || null;
    }
    this.lastEnded = { peer: call.peer, reason, at: Date.now() };
    this.changed();
  }
}

export const calls = new CallManager();
export function useCalls() {
  useSyncExternalStore(calls.subscribe, calls.getVersion);
  return calls;
}
