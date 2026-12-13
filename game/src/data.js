// Tidebound Angler — the catalogue behind the water.
//
// Everything the game knows about fish, fishing spots and tackle lives
// here as plain data. Artwork is procedural: each fish carries a body /
// belly / fin palette plus a pattern tag, and the renderer paints it
// with canvas shapes. No images, no network, no build step.

// Rarity ladder, cheapest first. Index doubles as a tier number used by
// pricing, bite windows and the catch chime.
export const RARITIES = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'];
export const RARITY_COLORS = ['#9fb7c9', '#7fd08a', '#5ec8e6', '#c792ff', '#ffd166'];

// zone: 0 = near shore, 1 = mid water, 2 = far deep (chosen by cast power).
// strength: how hard the fish pulls during the reel fight (1 gentle … 8 brutal).
// value: base coin price before the weight multiplier is applied.
export const FISH = [
  { id: 'minnow',     name: 'Silver Minnow',    rarity: 0, wMin: 0.1,  wMax: 0.6,  value: 6,   strength: 1, zone: 0, body: '#c8d6e2', belly: '#eef4f8', fin: '#8fb3cc', pattern: 'plain',   blurb: 'Quick, bright, and always first to the bait.' },
  { id: 'bluegill',   name: 'Bluegill',         rarity: 0, wMin: 0.3,  wMax: 1.1,  value: 10,  strength: 2, zone: 0, body: '#5b8fd6', belly: '#ffd98a', fin: '#2f5f9e', pattern: 'stripes', blurb: 'A plucky pond regular with a sunny belly.' },
  { id: 'perch',      name: 'Golden Perch',     rarity: 0, wMin: 0.4,  wMax: 1.6,  value: 14,  strength: 2, zone: 1, body: '#e8b64c', belly: '#f7e3ae', fin: '#c97e2c', pattern: 'stripes', blurb: 'Striped like late light on the water.' },
  { id: 'trout',      name: 'Rainbow Trout',    rarity: 1, wMin: 0.8,  wMax: 3.2,  value: 28,  strength: 3, zone: 1, body: '#7fc7a8', belly: '#f2d7e8', fin: '#e07a9a', pattern: 'spots',   blurb: 'It wears the whole sky after rain.' },
  { id: 'catfish',    name: 'Ember Catfish',    rarity: 1, wMin: 1.5,  wMax: 6.0,  value: 36,  strength: 4, zone: 1, body: '#6b5b8e', belly: '#a99bc9', fin: '#4a3d66', pattern: 'plain',   blurb: 'Whiskers first, questions later. Heavy.' },
  { id: 'koi',        name: 'Pond Koi',         rarity: 1, wMin: 1.0,  wMax: 4.5,  value: 42,  strength: 3, zone: 0, body: '#f4f1e8', belly: '#ffffff', fin: '#e8763a', pattern: 'patches', blurb: 'Calm, curious, and worth a small fortune.' },
  { id: 'sturgeon',   name: 'Pearl Sturgeon',   rarity: 2, wMin: 4.0,  wMax: 12.0, value: 85,  strength: 5, zone: 2, body: '#8fa3b8', belly: '#dbe6f0', fin: '#5d748c', pattern: 'spots',   blurb: 'An old river armoured in pearl-grey.' },
  { id: 'moonfish',   name: 'Moonfish',         rarity: 2, wMin: 0.6,  wMax: 2.4,  value: 95,  strength: 4, zone: 2, body: '#b8c8ff', belly: '#eef1ff', fin: '#7d8fe0', pattern: 'plain',   blurb: 'It only rises when the moon touches water.' },
  { id: 'goldkoi',    name: 'Golden Koi',       rarity: 2, wMin: 1.2,  wMax: 5.0,  value: 120, strength: 4, zone: 0, body: '#ffd166', belly: '#fff0c2', fin: '#f0a832', pattern: 'patches', blurb: 'Luck, with fins. The pond holds its breath.' },
  { id: 'eel',        name: 'Crystal Eel',      rarity: 3, wMin: 1.8,  wMax: 5.5,  value: 180, strength: 6, zone: 2, body: '#9be8e0', belly: '#e6fffc', fin: '#4fb8c9', pattern: 'stripes', blurb: 'Glass-bright and slippery as a rumour.' },
  { id: 'aurora',     name: 'Aurora Trout',     rarity: 3, wMin: 1.5,  wMax: 4.8,  value: 210, strength: 6, zone: 1, body: '#7de0b8', belly: '#c9b8ff', fin: '#ff8fd0', pattern: 'spots',   blurb: 'Northern lights, briefly, in fish form.' },
  { id: 'leviathan',  name: 'Moonlit Leviathan', rarity: 4, wMin: 10.0, wMax: 28.0, value: 500, strength: 8, zone: 2, body: '#3d4a8a', belly: '#8fa8e8', fin: '#ffd166', pattern: 'spots',   blurb: 'The pier legend. Bring a strong line and luck.' },
];

// One spot per day. decor names the underwater dressing the renderer
// grows for that water: weed beds at the pond, coral at the cove, and
// pier timbers with lantern glow at night.
export const SPOTS = [
  {
    id: 'pond', name: 'Willow Pond', time: 'Dawn', unlockDay: 1, decor: 'weed',
    sky: ['#ffd9a0', '#ffb7a5', '#a8d8ea'], water: ['#3a9bb5', '#1f6f8b'], deep: '#144a5e',
    sun: '#fff3b0', sunX: 0.78, sunY: 0.22, hill: '#5a8a5e', hill2: '#3d6b45',
    note: 'Calm water. Perfect for learning the bite.',
  },
  {
    id: 'cove', name: 'Coral Cove', time: 'Midday', unlockDay: 2, decor: 'coral',
    sky: ['#8fe3ff', '#c8f4ff', '#e8fbff'], water: ['#2ec4c6', '#1a8a9e'], deep: '#0f5e70',
    sun: '#ffffff', sunX: 0.5, sunY: 0.14, hill: '#e8a87c', hill2: '#c97e5a',
    note: 'Bright reef water. Bigger fish cruise the drop-off.',
  },
  {
    id: 'pier', name: 'Moonlit Pier', time: 'Night', unlockDay: 3, decor: 'pier',
    sky: ['#1b2340', '#2d3a6e', '#4a5a9e'], water: ['#2a4a7e', '#16294d'], deep: '#0c1a33',
    sun: '#f4f1de', sunX: 0.8, sunY: 0.16, hill: '#232c4d', hill2: '#171f3a',
    note: 'Night water. Rare things rise after dark.',
  },
];

// Tackle shop: three levels each, bought with coins from sold catches.
export const SHOP = [
  { id: 'line',  name: 'Sturdy Line', icon: '🧵', prices: [60, 120, 220], desc: 'Tension rises 13% slower per level. Fewer snapped lines.' },
  { id: 'rod',   name: 'Power Rod',   icon: '🎣', prices: [70, 140, 240], desc: 'Reel 3 m/s faster per level. Shorter fights.' },
  { id: 'bait',  name: 'Glow Bait',   icon: '✨', prices: [80, 160, 260], desc: 'Rare fish bite far more often per level.' },
  { id: 'charm', name: 'Lucky Charm', icon: '🍀', prices: [90, 180, 300], desc: 'Wider bite window and +50 perfect-catch bonus per level.' },
];

export const CASTS_PER_DAY = 8;
export const SEASON_DAYS = 3;

// Catch-streak economy: landing fish back-to-back without one escaping
// pays a growing bonus — +10 coins per link in the chain, capped at +50.
// The first catch of a chain pays no bonus; an escape breaks the chain.
export const STREAK_STEP = 10;
export const STREAK_CAP = 50;
export function streakBonus(chainBefore) {
  return Math.min(STREAK_CAP, Math.max(0, chainBefore) * STREAK_STEP);
}

// Price of one fish: base value scaled by where its weight falls in the
// species range (0.6x for a tiddler … 1.5x for a specimen), plus the
// perfect-catch bonus, which the Lucky Charm sweetens.
export function fishValue(fish, weight, perfect, charmLevel) {
  const span = Math.max(0.01, fish.wMax - fish.wMin);
  const weightFactor = 0.6 + ((weight - fish.wMin) / span) * 0.9;
  let coins = Math.round(fish.value * weightFactor);
  if (perfect) coins += 25 + charmLevel * 50;
  return coins;
}

// End-of-season title, from score with a dex-completeness gate on Legend.
export function seasonRank(score, dexCount) {
  if (score >= 16000 && dexCount >= 10) return 'Legend Angler';
  if (score >= 11000) return 'Gold Angler';
  if (score >= 7000) return 'Silver Angler';
  if (score >= 3500) return 'Bronze Angler';
  return 'Novice Angler';
}
