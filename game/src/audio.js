// Tiny WebAudio synth: cast whoosh, splash, bite ding, reel clicks, catch chime.
// Created lazily on first user gesture; M toggles mute. No audio files.
let ctx = null;
let muted = false;

function ac() {
  if (!ctx) {
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, dur, type = 'sine', gain = 0.12, slideTo = null, delay = 0) {
  if (muted) return;
  const c = ac(); if (!c) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator(); const g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t); o.stop(t + dur + 0.02);
}

function noise(dur, gain = 0.1, freq = 1200, delay = 0) {
  if (muted) return;
  const c = ac(); if (!c) return;
  const t = c.currentTime + delay;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
  const g = c.createGain(); g.gain.value = gain;
  src.connect(f).connect(g).connect(c.destination);
  src.start(t);
}

export const sfx = {
  cast() { noise(0.35, 0.06, 2400); tone(320, 0.3, 'sine', 0.03, 720); },
  splash(big = false) { noise(big ? 0.5 : 0.25, big ? 0.16 : 0.09, 900); tone(180, 0.2, 'sine', 0.05, 90); },
  nibble() { tone(660, 0.07, 'triangle', 0.05); },
  bite() { tone(880, 0.12, 'square', 0.08); tone(1175, 0.16, 'square', 0.08, null, 0.09); },
  hook() { tone(520, 0.1, 'triangle', 0.1, 780); noise(0.15, 0.08, 1400); },
  reelClick() { noise(0.03, 0.03, 3000); },
  strain() { tone(140, 0.15, 'sawtooth', 0.04, 110); },
  snap() { noise(0.2, 0.14, 2600); tone(900, 0.25, 'sawtooth', 0.06, 200); },
  catchFish(rarity = 0) {
    const base = 523 + rarity * 60;
    [0, 4, 7, 12].forEach((s, i) => tone(base * Math.pow(2, s / 12), 0.22, 'triangle', 0.1, null, i * 0.09));
    if (rarity >= 2) [16, 19].forEach((s, i) => tone(base * Math.pow(2, s / 12), 0.3, 'sine', 0.09, null, 0.36 + i * 0.1));
  },
  coin() { tone(1320, 0.08, 'square', 0.05); tone(1760, 0.14, 'square', 0.05, null, 0.07); },
  buy() { tone(740, 0.09, 'triangle', 0.09); tone(1108, 0.16, 'triangle', 0.09, null, 0.08); },
  dayEnd() { [392, 494, 587, 784].forEach((f, i) => tone(f, 0.3, 'sine', 0.08, null, i * 0.13)); },
  toggleMute() { muted = !muted; return muted; },
  get muted() { return muted; },
};
