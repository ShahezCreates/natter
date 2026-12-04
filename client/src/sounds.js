// Ringtones generated with Web Audio, so no audio files are needed.
let ctx;
const audio = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());
export const unlockAudio = () => audio().state === 'suspended' && audio().resume();

function beep(freqs, start, dur, gain = 0.15) {
  const c = audio();
  const g = c.createGain();
  g.gain.setValueAtTime(0, c.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + start + 0.02);
  g.gain.setValueAtTime(gain, c.currentTime + start + dur - 0.03);
  g.gain.linearRampToValueAtTime(0, c.currentTime + start + dur);
  g.connect(c.destination);
  for (const f of freqs) {
    const o = c.createOscillator();
    o.frequency.value = f;
    o.connect(g);
    o.start(c.currentTime + start);
    o.stop(c.currentTime + start + dur);
  }
}

const patterns = {
  // Heard by the caller while the other phone rings.
  ringback: { every: 4000, play: () => { beep([440, 480], 0, 1.2, 0.08); } },
  // Incoming call.
  ringtone: { every: 2600, play: () => { [0, 0.18, 0.36, 0.9, 1.08, 1.26].forEach((t, i) => beep([i % 3 === 1 ? 880 : 660], t, 0.15)); } },
  // Soft double beep when a second call comes in during a call.
  waiting: { every: 3500, play: () => { beep([620], 0, 0.18, 0.08); beep([620], 0.35, 0.18, 0.08); } },
};

let current = null;
export function playLoop(name) {
  if (current?.name === name) return;
  stopLoop();
  const p = patterns[name];
  unlockAudio();
  p.play();
  current = { name, id: setInterval(p.play, p.every) };
}
export function stopLoop(name) {
  if (!current || (name && current.name !== name)) return;
  clearInterval(current.id);
  current = null;
}
export const playEndTone = () => { beep([480], 0, 0.2, 0.08); beep([380], 0.25, 0.3, 0.08); };
