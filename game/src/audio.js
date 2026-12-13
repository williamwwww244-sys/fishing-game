// Synthesized sound for Tidebound Angler.
//
// Every effect is built live from oscillators and filtered noise —
// cast whoosh, splashes, the bite alarm, reel clicks, the catch
// arpeggio — so the game ships zero audio files. The AudioContext is
// created lazily on the first user gesture (browser autoplay rules),
// and M / the speaker button toggles a global mute.

let context = null;
let muted = false;

function audio() {
  if (!context) {
    try {
      context = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      return null; // audio is decoration; never let it break the game
    }
  }
  if (context.state === 'suspended') context.resume();
  return context;
}

// One enveloped oscillator note, optionally gliding to a second pitch.
function note(freq, seconds, { type = 'sine', gain = 0.12, glideTo = null, delay = 0 } = {}) {
  if (muted) return;
  const c = audio();
  if (!c) return;
  const start = c.currentTime + delay;
  const osc = c.createOscillator();
  const amp = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, start + seconds);
  amp.gain.setValueAtTime(gain, start);
  amp.gain.exponentialRampToValueAtTime(0.001, start + seconds);
  osc.connect(amp).connect(c.destination);
  osc.start(start);
  osc.stop(start + seconds + 0.02);
}

// A burst of low-passed white noise — splashes, whooshes, clicks.
function wash(seconds, { gain = 0.1, cutoff = 1200, delay = 0 } = {}) {
  if (muted) return;
  const c = audio();
  if (!c) return;
  const start = c.currentTime + delay;
  const frames = Math.floor(c.sampleRate * seconds);
  const buffer = c.createBuffer(1, frames, c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
  const source = c.createBufferSource();
  source.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  const amp = c.createGain();
  amp.gain.value = gain;
  source.connect(filter).connect(amp).connect(c.destination);
  source.start(start);
}

export const sfx = {
  cast() { wash(0.35, { gain: 0.06, cutoff: 2400 }); note(320, 0.3, { gain: 0.03, glideTo: 720 }); },
  splash(big = false) { wash(big ? 0.5 : 0.25, { gain: big ? 0.16 : 0.09, cutoff: 900 }); note(180, 0.2, { gain: 0.05, glideTo: 90 }); },
  nibble() { note(660, 0.07, { type: 'triangle', gain: 0.05 }); },
  bite() { note(880, 0.12, { type: 'square', gain: 0.08 }); note(1175, 0.16, { type: 'square', gain: 0.08, delay: 0.09 }); },
  hook() { note(520, 0.1, { type: 'triangle', gain: 0.1, glideTo: 780 }); wash(0.15, { gain: 0.08, cutoff: 1400 }); },
  reelClick() { wash(0.03, { gain: 0.03, cutoff: 3000 }); },
  strain() { note(140, 0.15, { type: 'sawtooth', gain: 0.04, glideTo: 110 }); },
  snap() { wash(0.2, { gain: 0.14, cutoff: 2600 }); note(900, 0.25, { type: 'sawtooth', gain: 0.06, glideTo: 200 }); },
  // Catch fanfare climbs a little higher for rarer fish.
  catchFish(rarity = 0) {
    const base = 523 + rarity * 60;
    [0, 4, 7, 12].forEach((semi, i) => note(base * Math.pow(2, semi / 12), 0.22, { type: 'triangle', gain: 0.1, delay: i * 0.09 }));
    if (rarity >= 2) [16, 19].forEach((semi, i) => note(base * Math.pow(2, semi / 12), 0.3, { gain: 0.09, delay: 0.36 + i * 0.1 }));
  },
  streak(chain = 1) { note(740 + chain * 60, 0.12, { type: 'triangle', gain: 0.08, glideTo: 980 + chain * 60 }); },
  coin() { note(1320, 0.08, { type: 'square', gain: 0.05 }); note(1760, 0.14, { type: 'square', gain: 0.05, delay: 0.07 }); },
  buy() { note(740, 0.09, { type: 'triangle', gain: 0.09 }); note(1108, 0.16, { type: 'triangle', gain: 0.09, delay: 0.08 }); },
  dayEnd() { [392, 494, 587, 784].forEach((f, i) => note(f, 0.3, { gain: 0.08, delay: i * 0.13 })); },
  toggleMute() { muted = !muted; return muted; },
  get muted() { return muted; },
};
