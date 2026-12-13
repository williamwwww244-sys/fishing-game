// Seeded randomness for Tidebound Angler.
//
// A tiny mulberry32 generator keeps every run reproducible: the same
// ?seed= value always produces the same sequence of fish, waits and
// fights, which is what makes the automated play tests (and replays)
// trustworthy. Visual-only randomness (bubbles, decor) uses its own
// generator instance so frame timing can never perturb gameplay rolls.

export function makeRng(seed) {
  // Normalise any input to a non-zero 32-bit state.
  let state = (seed >>> 0) || 0x9e3779b9;
  return function nextFloat() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Read ?seed=NUMBER from the address bar; fall back to a clock seed so
// casual visits still feel fresh.
export function seedFromUrl() {
  const raw = new URLSearchParams(location.search).get('seed');
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  return Date.now() % 2147483647;
}

// Screenshot staging flag: ?shot=cast|reel|catch|log freezes the game
// in a representative pose for the submission captures.
export function shotFromUrl() {
  return new URLSearchParams(location.search).get('shot') || '';
}
