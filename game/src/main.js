// Tidebound Angler — game logic and renderer.
//
// The loop, end to end:
//   aim (sweeping power meter) -> cast -> wait while a readable fish
//   shadow closes on the bobber -> strike on the bite -> reel against
//   line tension (ease off during struggles, milk the perfect zone)
//   -> sell the catch, chain streaks for bonus coins -> upgrade tackle
//   -> fill the 12-species log across a 3-day season.
//
// Everything is static and self-contained: canvas-painted scenery with
// per-water underwater dressing and rising bubbles, synthesized audio,
// and a seeded RNG so ?seed= replays a run exactly. No network calls.

import { makeRng, seedFromUrl, shotFromUrl } from './rng.js';
import {
  FISH, SPOTS, SHOP, RARITIES, RARITY_COLORS,
  CASTS_PER_DAY, SEASON_DAYS, fishValue, seasonRank, streakBonus,
} from './data.js';
import { sfx } from './audio.js';

/* ------------------------------------------------------------------ */
/* Canvas + DOM handles                                                */
/* ------------------------------------------------------------------ */

const W = 1280, H = 720, WATER_Y = 438;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const $ = (id) => document.getElementById(id);

const els = {
  day: $('hud-day'), casts: $('hud-casts'), coins: $('hud-coins'), score: $('hud-score'), streak: $('hud-streak'),
  prompt: $('prompt'),
  powerWrap: $('power-wrap'), powerFill: $('power-fill'), powerZone: $('power-zone'),
  tensionWrap: $('tension-wrap'), tensionFill: $('tension-fill'), fishPhase: $('fish-phase'), fishDist: $('fish-dist'),
  action: $('btn-action'), sr: $('sr-status'), paused: $('paused'),
  title: $('panel-title'), catchP: $('panel-catch'), dayP: $('panel-day'),
  logP: $('panel-log'), shopP: $('panel-shop'), helpP: $('panel-help'),
};

/* ------------------------------------------------------------------ */
/* Randomness: gameplay rolls vs. purely visual randomness             */
/* ------------------------------------------------------------------ */

const seed = seedFromUrl();
const shot = shotFromUrl();
const rng = makeRng(seed);                 // fish, waits, fights — replay-critical
const visualRng = makeRng(seed ^ 0x5f3759df); // bubbles/decor — never touches gameplay
const rr = (a, b) => a + rng() * (b - a);
const vr = (a, b) => a + visualRng() * (b - a);

/* ------------------------------------------------------------------ */
/* Game state                                                          */
/* ------------------------------------------------------------------ */

const S = {
  mode: 'title', // title aim casting waiting bite reeling caught escaped dayEnd seasonEnd
  paused: false, time: 0, shotFrozen: !!shot,
  day: 1, spotIdx: 0, castsLeft: CASTS_PER_DAY,
  coins: 0, score: 0, dayCoins: 0, dayCatches: [], seasonCatches: [],
  dex: {}, best: null, upgrades: { line: 0, rod: 0, bait: 0, charm: 0 },
  streak: 0, bestStreak: 0,           // consecutive catches without an escape
  power: 20, powerDir: 1, castZone: 1, castX: 700, castT: 0,
  bobber: { x: 700, y: WATER_Y + 8 }, waitT: 0, biteAt: 3, biteWindow: 1, nibbleAt: 1.5,
  fish: null, weight: 0, distance: 0, tension: 0, phase: 'calm', phaseT: 0,
  holding: false, perfectTime: 0, reelTime: 0, reelClickT: 0,
  lastCatch: null, shadows: [], target: null, ripples: [], particles: [], bubbles: [],
  bubbleT: 0, jumpT: 0, panelReturn: 'aim', endless: false,
};

const spot = () => SPOTS[Math.min(S.spotIdx, SPOTS.length - 1)];
const zoneOf = (power) => (power < 34 ? 0 : power < 67 ? 1 : 2);
const zoneName = (z) => ['Near shore', 'Mid water', 'Far deep'][z];

/* ------------------------------------------------------------------ */
/* Small UI helpers                                                    */
/* ------------------------------------------------------------------ */

function setPrompt(text, bite = false) {
  els.prompt.textContent = text;
  els.prompt.classList.toggle('bite', bite);
  els.sr.textContent = text;
}

function updateHud() {
  els.day.textContent = `Day ${S.day} · ${spot().name} (${spot().time})`;
  els.casts.textContent = `🎯 ${S.castsLeft} cast${S.castsLeft === 1 ? '' : 's'} left`;
  els.coins.textContent = `🪙 ${S.coins}`;
  els.score.textContent = `⭐ ${S.score}`;
  const nextBonus = streakBonus(S.streak);
  els.streak.textContent = S.streak > 0
    ? `🔥 Streak ×${S.streak}${nextBonus ? ` · next +${nextBonus}` : ''}`
    : '🔥 Streak ×0';
  els.streak.classList.toggle('hot', S.streak >= 3);
}

function showPanel(el) {
  [els.catchP, els.dayP, els.logP, els.shopP, els.helpP].forEach((p) => p.classList.toggle('hidden', p !== el));
  if (el) el.classList.remove('hidden');
}
function hidePanels() {
  [els.catchP, els.dayP, els.logP, els.shopP, els.helpP].forEach((p) => p.classList.add('hidden'));
}
function setAction(label, reeling = false) {
  els.action.textContent = label;
  els.action.classList.toggle('reeling', reeling);
}

/* ------------------------------------------------------------------ */
/* Rolling fish and ambient life                                       */
/* ------------------------------------------------------------------ */

// Weighted species roll: zone match dominates, bait and spot flavour
// nudge rare fish up. Weight skews modest so giants stay special.
function rollFish(zone) {
  const bait = S.upgrades.bait;
  const weights = FISH.map((f) => {
    let w = [100, 46, 17, 6, 1.6][f.rarity];
    if (f.zone === zone) w *= 3.2;
    else if (Math.abs(f.zone - zone) === 1) w *= 1.1;
    else w *= 0.35;
    if (f.rarity >= 2) w *= 1 + bait * 0.9;
    if (spot().id === 'pier' && (f.id === 'moonfish' || f.id === 'leviathan' || f.id === 'eel')) w *= 2.4;
    if (spot().id === 'cove' && f.zone === 2) w *= 1.5;
    if (spot().id === 'pond' && f.zone === 0) w *= 1.4;
    return w;
  });
  let roll = rng() * weights.reduce((a, b) => a + b, 0);
  let fish = FISH[0];
  for (let i = 0; i < FISH.length; i++) {
    roll -= weights[i];
    if (roll <= 0) { fish = FISH[i]; break; }
  }
  const t = Math.pow(rng(), 1.35);
  const weight = +(fish.wMin + t * (fish.wMax - fish.wMin)).toFixed(2);
  return { fish, weight };
}

// How big the quarry's shadow should read on screen: heavier specimens
// and rarer species cast a larger silhouette, so the waiting phase
// genuinely telegraphs what is about to bite.
function shadowScaleFor(fish, weight) {
  const span = Math.max(0.01, fish.wMax - fish.wMin);
  const sizeT = Math.min(1, Math.max(0, (weight - fish.wMin) / span));
  return 0.5 + sizeT * 1.15 + fish.rarity * 0.14;
}

function newShadows() {
  S.shadows = [];
  const n = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    S.shadows.push({ x: rr(420, 1180), y: rr(480, 650), vx: rr(-26, 26) || 12, s: rr(0.6, 1.5), ph: rr(0, 6.28) });
  }
}

// The one shadow that matters: it starts wide of the bobber and closes
// in, accelerating hard in the last stretch before the bite.
function spawnTarget() {
  const side = rng() < 0.5 ? -1 : 1;
  S.target = {
    x: S.bobber.x + side * rr(180, 320),
    y: rr(500, 600),
    s: shadowScaleFor(S.fish, S.weight),
    ph: rr(0, 6.28),
  };
}

function splash(x, y, n = 14, power = 1) {
  for (let i = 0; i < n; i++) {
    S.particles.push({ x, y, vx: rr(-90, 90) * power, vy: rr(-190, -40) * power, life: rr(0.3, 0.8), t: 0 });
  }
  S.ripples.push({ x, y: WATER_Y + 6, r: 6, t: 0 });
}

/* ------------------------------------------------------------------ */
/* Season / day / cast flow                                            */
/* ------------------------------------------------------------------ */

function startSeason() {
  S.day = 1; S.spotIdx = 0; S.coins = 0; S.score = 0;
  S.dex = {}; S.seasonCatches = []; S.best = null;
  S.streak = 0; S.bestStreak = 0;
  S.upgrades = { line: 0, rod: 0, bait: 0, charm: 0 }; S.endless = false;
  els.title.classList.add('hidden');
  startDay();
}

function startDay() {
  S.castsLeft = CASTS_PER_DAY; S.dayCoins = 0; S.dayCatches = [];
  S.spotIdx = Math.min(S.day - 1, SPOTS.length - 1);
  hidePanels(); newShadows(); updateHud();
  toAim(`Day ${S.day} at ${spot().name}. ${spot().note} Time your cast!`);
}

function toAim(msg) {
  S.mode = 'aim'; S.fish = null; S.target = null; S.holding = false;
  S.power = rr(5, 30); S.powerDir = 1;
  els.powerWrap.classList.remove('hidden');
  els.tensionWrap.classList.add('hidden');
  setAction('Cast!');
  setPrompt(msg || 'Watch the power meter — press Space to cast.');
}

function doCast() {
  if (S.mode !== 'aim' || S.castsLeft <= 0) return;
  S.castsLeft--; updateHud();
  S.castZone = zoneOf(S.power);
  S.castX = 400 + (S.power / 100) * 740;
  S.castT = 0; S.mode = 'casting';
  els.powerWrap.classList.add('hidden');
  setAction('Casting…');
  setPrompt(`Casting to ${zoneName(S.castZone).toLowerCase()}…`);
  sfx.cast();
}

function landCast() {
  S.mode = 'waiting'; S.waitT = 0;
  const rolled = rollFish(S.castZone);
  S.fish = rolled.fish; S.weight = rolled.weight;
  S.biteAt = rr(1.6, 4.6) - S.fish.rarity * 0.15;
  S.nibbleAt = S.biteAt * rr(0.4, 0.65);
  S.biteWindow = Math.max(0.55, 1.15 - S.fish.rarity * 0.13 + S.upgrades.charm * 0.08);
  S.bobber = { x: S.castX, y: WATER_Y + 8 };
  spawnTarget();
  splash(S.castX, WATER_Y + 4, 16, 1); sfx.splash();
  setAction('Wait for it…');
  setPrompt('The bobber settles. Watch the big shadow — it rushes in just before the bite!');
}

function startBite() {
  S.mode = 'bite'; S.waitT = 0;
  splash(S.bobber.x, WATER_Y + 2, 26, 1.4); sfx.bite();
  setAction('HOOK IT!');
  setPrompt('💥 BITE! Press Space NOW!', true);
}

function hookFish() {
  S.mode = 'reeling';
  S.distance = 26 + S.castZone * 22 + S.fish.strength * 2;
  S.tension = 18; S.phase = 'calm'; S.phaseT = rr(1.1, 1.9);
  S.perfectTime = 0; S.reelTime = 0; S.holding = false;
  els.prompt.classList.remove('bite');
  els.tensionWrap.classList.remove('hidden');
  setAction('Hold to reel!', true); sfx.hook(); sfx.splash(true);
  splash(S.bobber.x, WATER_Y + 2, 30, 1.6);
  setPrompt(`Hooked a ${S.fish.name}! Hold to reel — ease off when it struggles!`);
}

function escape(reason) {
  const brokeStreak = S.streak;
  S.streak = 0; // an escape breaks the chain
  S.mode = 'escaped'; S.holding = false; S.target = null;
  els.tensionWrap.classList.add('hidden');
  els.prompt.classList.remove('bite');
  let msg;
  if (reason === 'snap') { sfx.snap(); msg = '💔 The line snapped! A stronger line would hold that fish.'; }
  else if (reason === 'missed') msg = 'Too slow — the fish took the bait and vanished.';
  else if (reason === 'scared') msg = 'You lifted too early and spooked it. Patience!';
  else msg = 'It shook the hook and slipped away.';
  if (brokeStreak >= 2) msg += ` Streak ×${brokeStreak} broken!`;
  setPrompt(msg);
  setAction('Cast again');
  updateHud();
  setTimeout(() => { if (S.mode === 'escaped') afterCast(); }, S.shotFrozen ? 999999 : 1400);
}

function afterCast() {
  if (S.castsLeft > 0) toAim(`${S.castsLeft} cast${S.castsLeft === 1 ? '' : 's'} left today. Cast again!`);
  else endDay();
}

function landFish() {
  const perfect = S.reelTime > 0 && (S.perfectTime / S.reelTime) >= 0.62;
  const bonus = streakBonus(S.streak); // chain built by previous catches
  const baseValue = fishValue(S.fish, S.weight, perfect, S.upgrades.charm);
  const value = baseValue + bonus;
  const isNew = !S.dex[S.fish.id];
  const entry = {
    id: S.fish.id, name: S.fish.name, rarity: S.fish.rarity, weight: S.weight,
    value, baseValue, streakBonus: bonus, streak: S.streak + 1, perfect, day: S.day, spot: spot().name,
  };
  S.streak++;
  S.bestStreak = Math.max(S.bestStreak, S.streak);
  S.dex[S.fish.id] = (S.dex[S.fish.id] || 0) + 1;
  S.dayCatches.push(entry); S.seasonCatches.push(entry);
  S.coins += value; S.dayCoins += value;
  S.score += value * 10 + Math.round(S.weight * 5) + (perfect ? 100 : 0) + (isNew ? 150 : 0) + bonus * 5;
  if (!S.best || value > S.best.value) S.best = entry;
  S.lastCatch = { ...entry, fish: S.fish, isNew };
  S.mode = 'caught'; S.jumpT = 0; S.holding = false; S.target = null;
  els.tensionWrap.classList.add('hidden');
  splash(330, WATER_Y + 2, 34, 1.7); sfx.catchFish(S.fish.rarity);
  if (bonus > 0) sfx.streak(S.streak);
  setTimeout(() => sfx.coin(), 350);
  updateHud(); renderCatch(); showPanel(els.catchP);
  setPrompt(bonus > 0
    ? `Caught a ${S.fish.name}! +${value} coins (streak ×${S.streak}, +${bonus} bonus).`
    : `Caught a ${S.fish.name}! +${value} coins.`);
  setAction('Keep fishing');
}

function endDay() {
  S.mode = 'dayEnd'; hidePanels(); sfx.dayEnd();
  const dexCount = Object.keys(S.dex).length;
  const isFinal = S.day >= SEASON_DAYS && !S.endless;
  if (isFinal) S.mode = 'seasonEnd';
  els.dayP.innerHTML = `
    <h2>${isFinal ? '🏆 Season Complete!' : `🌇 Day ${S.day} — ${spot().name} wrapped up`}</h2>
    <div class="summary-grid">
      <div><b>🪙 ${S.dayCoins}</b><span>Earned today</span></div>
      <div><b>🐟 ${S.dayCatches.length}</b><span>Fish caught</span></div>
      <div><b>📖 ${dexCount}/12</b><span>Log complete</span></div>
      <div><b>🪙 ${S.coins}</b><span>Coins in purse</span></div>
      <div><b>⭐ ${S.score}</b><span>Season score</span></div>
      <div><b>${S.best ? S.best.name : '—'}</b><span>Best catch${S.best ? ` (${S.best.weight} kg)` : ''}</span></div>
    </div>
    ${isFinal ? `<p class="sub">Final rank: <b style="color:#ffd166;font-size:20px">${seasonRank(S.score, dexCount)}</b><br>Best streak: 🔥 ×${S.bestStreak}. ${dexCount >= 12 ? 'Every species logged. The pier tells stories about you now.' : `${12 - dexCount} species still swim unlogged. One more season?`}</p>` : `<p class="sub">Tomorrow: <b>${SPOTS[Math.min(S.day, SPOTS.length - 1)].name}</b>. Spend today's coins before you sleep!</p>`}
    <div style="text-align:center">
      <button class="pbtn ghost" id="day-shop" type="button">🛒 Shop</button>
      <button class="pbtn ghost" id="day-log" type="button">📖 Log</button>
      ${isFinal ? `<button class="pbtn" id="day-again" type="button">↻ New Season</button><button class="pbtn ghost" id="day-endless" type="button">∞ Endless Days</button>` : `<button class="pbtn" id="day-next" type="button">Start Day ${S.day + 1} →</button>`}
    </div>`;
  showPanel(els.dayP);
  setPrompt(isFinal ? 'Season complete! Check your rank.' : `Day ${S.day} done — ${S.dayCoins} coins earned.`);
  setAction(isFinal ? 'New Season' : `Day ${S.day + 1} →`);
  $('day-shop').onclick = () => { S.panelReturn = 'day'; renderShop(); showPanel(els.shopP); };
  $('day-log').onclick = () => { S.panelReturn = 'day'; renderLog(); showPanel(els.logP); };
  if (isFinal) {
    $('day-again').onclick = startSeason;
    $('day-endless').onclick = () => { S.endless = true; S.day++; startDay(); };
  } else $('day-next').onclick = () => { S.day++; startDay(); };
}

/* ------------------------------------------------------------------ */
/* Panels: catch card, log, shop                                       */
/* ------------------------------------------------------------------ */

function renderCatch() {
  const c = S.lastCatch;
  if (!c) return;
  const f = c.fish;
  const streakLine = c.streak >= 2
    ? `<div class="streak-badge">🔥 STREAK ×${c.streak} · +${c.streakBonus} BONUS</div>`
    : (S.streak >= 1 ? `<div class="streak-badge">🔥 STREAK ×${S.streak} — next catch +${streakBonus(S.streak)}</div>` : '');
  els.catchP.innerHTML = `
    <div class="catch-fish">🐟</div>
    <div class="catch-name">${f.name}</div>
    <div class="rarity" style="color:${RARITY_COLORS[f.rarity]}">${RARITIES[f.rarity].toUpperCase()}</div>
    ${c.isNew ? '<div class="new-badge">✦ NEW LOG ENTRY!</div>' : ''} ${c.perfect ? '<div class="perfect-badge">★ PERFECT CATCH</div>' : ''} ${streakLine}
    <div class="catch-stats">
      <div><b>${c.weight} kg</b><span>Weight</span></div>
      <div><b>🪙 +${c.value}</b><span>Sold for</span></div>
      <div><b>🔥 ×${c.streak}</b><span>Streak</span></div>
      <div><b>${S.castsLeft}</b><span>Casts left</span></div>
    </div>
    <p class="blurb">“${f.blurb}”</p>
    <button class="pbtn big" id="catch-next" type="button">${S.castsLeft > 0 ? 'Keep fishing →' : 'Wrap up the day →'}</button>`;
  $('catch-next').onclick = () => { hidePanels(); afterCast(); };
}

function renderLog() {
  const dexCount = Object.keys(S.dex).length;
  const rows = [...S.seasonCatches].slice(-8).reverse().map((c) => `<tr><td><span style="color:${RARITY_COLORS[c.rarity]}">●</span> ${c.name}</td><td>${c.weight} kg</td><td>🪙 ${c.value}${c.streakBonus ? ` <span style="color:#ffb84d">(🔥+${c.streakBonus})</span>` : ''}</td><td>Day ${c.day}</td></tr>`).join('') || '<tr><td colspan="4">No catches yet — the water is waiting.</td></tr>';
  const dex = FISH.map((f) => S.dex[f.id]
    ? `<div><b style="color:${RARITY_COLORS[f.rarity]}">${f.name}</b>${RARITIES[f.rarity]} · ×${S.dex[f.id]}</div>`
    : `<div class="unknown"><b>???</b>${RARITIES[f.rarity]} · ${zoneName(f.zone)}</div>`).join('');
  els.logP.innerHTML = `
    <h2>📖 Fishing Log</h2>
    <p class="sub" style="text-align:left">Day ${S.day} earnings: <b style="color:#ffd166">🪙 ${S.dayCoins}</b> · Season: <b style="color:#ffd166">🪙 ${S.seasonCatches.reduce((a, c) => a + c.value, 0)}</b> · Best: <b>${S.best ? `${S.best.name} (${S.best.weight} kg, 🪙 ${S.best.value})` : '—'}</b> · Species: <b>${dexCount}/12</b> · Streak: <b style="color:#ffb84d">🔥 ×${S.streak}</b> (best ×${S.bestStreak})</p>
    <table class="log"><tr><th>Recent catches</th><th>Weight</th><th>Sold</th><th>When</th></tr>${rows}</table>
    <div class="dex">${dex}</div>
    <button class="pbtn" data-close="panel-log" type="button">Close log</button>`;
  bindClose(els.logP);
}

function renderShop() {
  const items = SHOP.map((item) => {
    const lvl = S.upgrades[item.id];
    const maxed = lvl >= item.prices.length;
    const price = maxed ? null : item.prices[lvl];
    return `<div class="shop-item"><div><b>${item.icon} ${item.name}</b> <span class="lvl">${'●'.repeat(lvl)}${'○'.repeat(item.prices.length - lvl)}</span><p>${item.desc}</p></div>
      <button class="pbtn" data-buy="${item.id}" type="button" ${maxed || S.coins < price ? 'disabled' : ''}>${maxed ? 'MAX' : `Buy 🪙 ${price}`}</button></div>`;
  }).join('');
  els.shopP.innerHTML = `
    <h2>🛒 Tackle Shop</h2>
    <p class="sub" style="text-align:left">Purse: <b style="color:#ffd166">🪙 ${S.coins}</b> · Today's catch sold for 🪙 ${S.dayCoins}. Upgrades last the whole season.</p>
    ${items}
    <button class="pbtn ghost" data-close="panel-shop" type="button">Close shop</button>`;
  els.shopP.querySelectorAll('[data-buy]').forEach((b) => { b.onclick = () => buyUpgrade(b.dataset.buy); });
  bindClose(els.shopP);
}

function buyUpgrade(id) {
  const item = SHOP.find((i) => i.id === id);
  const lvl = S.upgrades[id];
  if (!item || lvl >= item.prices.length || S.coins < item.prices[lvl]) return false;
  S.coins -= item.prices[lvl];
  S.upgrades[id]++;
  sfx.buy(); updateHud(); renderShop();
  setPrompt(`${item.name} upgraded to level ${S.upgrades[id]}!`);
  return true;
}

function bindClose(panel) {
  panel.querySelectorAll('[data-close]').forEach((b) => { b.onclick = closePanels; });
}
function closePanels() {
  hidePanels();
  if (S.panelReturn === 'day' && (S.mode === 'dayEnd' || S.mode === 'seasonEnd')) showPanel(els.dayP);
  S.panelReturn = 'aim';
}

/* ------------------------------------------------------------------ */
/* Simulation step                                                     */
/* ------------------------------------------------------------------ */

function fishX() {
  const startX = S.castX || 800;
  const total = 26 + S.castZone * 22 + (S.fish ? S.fish.strength * 2 : 4);
  const t = Math.max(0, Math.min(1, 1 - S.distance / total));
  return startX + (345 - startX) * t;
}

function updateAmbient(dt) {
  for (const sh of S.shadows) {
    sh.x += sh.vx * dt; sh.ph += dt * 3;
    if (sh.x < 360) sh.vx = Math.abs(sh.vx);
    if (sh.x > 1220) sh.vx = -Math.abs(sh.vx);
  }
  // The quarry shadow: drifts toward the bobber, then surges in as the
  // bite approaches — the player's tell that the strike is coming.
  if (S.target && (S.mode === 'waiting' || S.mode === 'bite')) {
    const progress = S.mode === 'bite' ? 1 : Math.min(1, S.waitT / Math.max(0.1, S.biteAt));
    const speed = 26 + progress * progress * 190; // px/s, quadratic rush
    const dx = S.bobber.x - S.target.x;
    const dy = (WATER_Y + 46) - S.target.y;
    S.target.x += Math.sign(dx) * Math.min(Math.abs(dx), speed * dt);
    S.target.y += Math.sign(dy) * Math.min(Math.abs(dy), speed * 0.35 * dt);
    S.target.ph += dt * (3 + progress * 7);
  }
  S.ripples = S.ripples.filter((r) => (r.t += dt) < 1.6);
  S.ripples.forEach((r) => { r.r += 46 * dt; });
  S.particles = S.particles.filter((p) => (p.t += dt) < p.life);
  S.particles.forEach((p) => { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 520 * dt; });
  // Rising bubbles from the weed beds / reef / pier shadows.
  S.bubbleT -= dt;
  if (S.bubbleT <= 0) {
    S.bubbleT = vr(0.25, 0.8);
    S.bubbles.push({ x: vr(380, 1220), y: H - vr(0, 30), r: vr(1.5, 4.5), vy: vr(24, 58), wob: vr(0, 6.28) });
  }
  S.bubbles = S.bubbles.filter((b) => b.y > WATER_Y + 8);
  S.bubbles.forEach((b) => { b.y -= b.vy * dt; b.x += Math.sin(S.time * 2 + b.wob) * 12 * dt; });
  if (S.mode === 'caught') S.jumpT += dt;
}

function update(dt) {
  S.time += dt;
  updateAmbient(dt);
  if (S.shotFrozen || S.paused) return;

  if (S.mode === 'aim') {
    S.power += S.powerDir * 62 * dt;
    if (S.power >= 100) { S.power = 100; S.powerDir = -1; }
    if (S.power <= 0) { S.power = 0; S.powerDir = 1; }
    els.powerFill.style.width = `${S.power}%`;
    els.powerZone.textContent = zoneName(zoneOf(S.power));
  } else if (S.mode === 'casting') {
    S.castT += dt / 0.72;
    const t = Math.min(1, S.castT);
    const x0 = 330, y0 = 322;
    S.bobber.x = x0 + (S.castX - x0) * t;
    S.bobber.y = y0 + (WATER_Y + 8 - y0) * t - Math.sin(t * Math.PI) * 130;
    if (S.castT >= 1) landCast();
  } else if (S.mode === 'waiting') {
    S.waitT += dt;
    S.bobber.y = WATER_Y + 8 + Math.sin(S.time * 2.4) * 2.5;
    if (S.nibbleAt && S.waitT >= S.nibbleAt) {
      S.nibbleAt = 0;
      splash(S.bobber.x, WATER_Y + 4, 6, 0.6); sfx.nibble();
      setPrompt('A nibble… hold on, not yet…');
    }
    if (S.waitT >= S.biteAt) startBite();
  } else if (S.mode === 'bite') {
    S.waitT += dt;
    S.bobber.y = WATER_Y + 14 + Math.sin(S.time * 30) * 3;
    if (S.waitT > S.biteWindow) escape('missed');
  } else if (S.mode === 'reeling') {
    S.reelTime += dt; S.phaseT -= dt;
    if (S.phaseT <= 0) {
      S.phase = S.phase === 'calm' ? 'struggle' : S.phase === 'struggle' ? 'tired' : 'calm';
      S.phaseT = S.phase === 'struggle' ? rr(0.8, 1.5) : S.phase === 'tired' ? rr(0.7, 1.1) : rr(1.2, 2.2);
      if (S.phase === 'struggle') { splash(fishX(), WATER_Y + 2, 18, 1.2); sfx.splash(); }
    }
    const lineFactor = 1 - S.upgrades.line * 0.13;
    const reelSpeed = (13 + S.upgrades.rod * 3) * (S.phase === 'tired' ? 1.5 : 1);
    if (S.holding) {
      S.distance -= reelSpeed * dt;
      const rise = (S.phase === 'struggle' ? 36 : S.phase === 'tired' ? 9 : 15) * (1 + S.fish.strength * 0.07) * lineFactor;
      S.tension += rise * dt;
      S.reelClickT -= dt;
      if (S.reelClickT <= 0) { S.reelClickT = 0.09; sfx.reelClick(); }
      if (S.tension > 78 && rng() < dt * 3) sfx.strain();
    } else {
      S.tension -= 30 * dt;
      if (S.phase === 'struggle') S.distance += (2 + S.fish.strength * 0.55) * dt;
      else S.distance -= 1.2 * dt;
    }
    S.tension = Math.max(0, S.tension);
    if (S.tension >= 20 && S.tension <= 65) S.perfectTime += dt;
    els.tensionFill.style.width = `${Math.min(100, S.tension)}%`;
    els.fishPhase.textContent = S.phase === 'struggle' ? '⚠ Struggling — ease off!' : S.phase === 'tired' ? '💨 Tired — reel fast!' : 'Calm — reel!';
    els.fishDist.textContent = `${Math.max(0, S.distance).toFixed(0)} m`;
    if (S.tension >= 100) escape('snap');
    else if (S.distance <= 0) landFish();
  }
}

/* ------------------------------------------------------------------ */
/* Renderer                                                            */
/* ------------------------------------------------------------------ */

function drawFishShape(x, y, s, fish, flip = 1, alpha = 1, wag = 0) {
  ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, y); ctx.scale(flip * s, s);
  const w = Math.sin(wag) * 6;
  ctx.fillStyle = fish.fin;
  ctx.beginPath(); ctx.moveTo(-34, 0); ctx.lineTo(-56, -16 + w); ctx.lineTo(-56, 16 + w); ctx.closePath(); ctx.fill();
  ctx.fillStyle = fish.body;
  ctx.beginPath(); ctx.ellipse(0, 0, 38, 17, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = fish.belly;
  ctx.beginPath(); ctx.ellipse(4, 6, 30, 9, 0, 0, Math.PI); ctx.fill();
  ctx.fillStyle = fish.fin;
  ctx.beginPath(); ctx.ellipse(-2, -15, 12, 6, -0.4, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(6, 10, 9, 5, 0.5, 0, Math.PI * 2); ctx.fill();
  if (fish.pattern === 'stripes') { ctx.fillStyle = 'rgba(0,0,0,.18)'; [-16, -4, 8].forEach((px) => ctx.fillRect(px, -15, 5, 30)); }
  if (fish.pattern === 'spots') { ctx.fillStyle = 'rgba(255,255,255,.5)'; [[-14, -5], [2, 3], [14, -7], [-4, -10]].forEach(([px, py]) => { ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill(); }); }
  if (fish.pattern === 'patches') { ctx.fillStyle = fish.fin; [[-12, -4, 9], [10, 4, 7]].forEach(([px, py, r]) => { ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill(); }); }
  if (fish.id === 'catfish') { ctx.strokeStyle = fish.belly; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(34, 2); ctx.quadraticCurveTo(48, 6, 54, 12); ctx.moveTo(34, -2); ctx.quadraticCurveTo(48, -6, 54, -12); ctx.stroke(); }
  ctx.fillStyle = '#10222e'; ctx.beginPath(); ctx.arc(26, -4, 3.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(27, -5, 1.2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawShadow(sh, alpha, tint) {
  ctx.save();
  ctx.globalAlpha = alpha; ctx.fillStyle = tint;
  ctx.translate(sh.x, sh.y + Math.sin(sh.ph) * 5);
  ctx.scale((sh.vx !== undefined ? Math.sign(sh.vx) || 1 : 1) * sh.s, sh.s);
  ctx.beginPath(); ctx.ellipse(0, 0, 34, 13, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-30, 0); ctx.lineTo(-48, -11 + Math.sin(sh.ph * 2) * 3); ctx.lineTo(-48, 11 + Math.sin(sh.ph * 2) * 3); ctx.closePath(); ctx.fill();
  ctx.restore();
}

// Per-water underwater dressing: each spot grows its own habitat so the
// three days feel like three different places, not one recolour.
function drawUnderwater(sp, t) {
  if (sp.decor === 'weed') {
    // Swaying weed beds + lily pads at the surface.
    ctx.strokeStyle = 'rgba(46,125,70,.8)'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    [430, 520, 660, 820, 960, 1100, 1190].forEach((x, i) => {
      const sway = Math.sin(t * 1.1 + i * 1.7) * 9;
      for (let b = -1; b <= 1; b++) {
        ctx.beginPath();
        ctx.moveTo(x + b * 9, H);
        ctx.quadraticCurveTo(x + b * 9 + sway * 0.4, H - 70, x + b * 9 + sway, H - 120 - (i % 3) * 22 - Math.abs(b) * 14);
        ctx.stroke();
      }
    });
    ctx.fillStyle = 'rgba(61,122,74,.85)';
    [[560, 18], [900, 24], [1140, 14]].forEach(([x, dy]) => {
      ctx.beginPath(); ctx.ellipse(x, WATER_Y + dy, 30, 7, 0, 0.3, Math.PI * 2 - 0.3); ctx.fill();
    });
    // Warm dawn light shafts.
    ctx.fillStyle = 'rgba(255,220,150,.07)';
    [520, 760, 1010].forEach((x) => {
      ctx.beginPath(); ctx.moveTo(x, WATER_Y); ctx.lineTo(x + 70, WATER_Y); ctx.lineTo(x + 130, H); ctx.lineTo(x + 20, H); ctx.closePath(); ctx.fill();
    });
  } else if (sp.decor === 'coral') {
    // Branching coral, fans and anemones on the reef floor.
    const branch = (x, y, len, ang, depth) => {
      if (depth === 0 || len < 6) return;
      const nx = x + Math.cos(ang) * len, ny = y + Math.sin(ang) * len;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(nx, ny); ctx.stroke();
      branch(nx, ny, len * 0.72, ang - 0.5, depth - 1);
      branch(nx, ny, len * 0.72, ang + 0.45, depth - 1);
    };
    ctx.lineCap = 'round';
    [[470, '#e8763a'], [700, '#ff8fd0'], [930, '#e8763a'], [1150, '#c792ff']].forEach(([x, col], i) => {
      ctx.strokeStyle = col; ctx.lineWidth = 6;
      branch(x, H, 46 + (i % 2) * 12, -Math.PI / 2, 3);
    });
    ctx.fillStyle = 'rgba(255,143,208,.75)';
    [580, 820, 1040].forEach((x, i) => {
      for (let k = 0; k < 7; k++) {
        ctx.beginPath(); ctx.ellipse(x + (k - 3) * 7, H - 8 + Math.sin(t * 2 + k + i) * 2, 4, 10, (k - 3) * 0.18, 0, Math.PI * 2); ctx.fill();
      }
    });
    ctx.fillStyle = 'rgba(180,240,255,.10)';
    [600, 860].forEach((x) => {
      ctx.beginPath(); ctx.moveTo(x, WATER_Y); ctx.lineTo(x + 90, WATER_Y); ctx.lineTo(x + 170, H); ctx.lineTo(x + 30, H); ctx.closePath(); ctx.fill();
    });
  } else {
    // Night pier: sunken timbers, a lantern's glow cone, drifting plankton.
    ctx.fillStyle = 'rgba(10,18,36,.85)';
    [560, 800, 1040].forEach((x) => { ctx.fillRect(x, WATER_Y + 40, 16, H - WATER_Y - 40); });
    ctx.save();
    ctx.globalAlpha = 0.16 + Math.sin(t * 1.4) * 0.03;
    const glow = ctx.createRadialGradient(300, WATER_Y + 10, 10, 300, WATER_Y + 120, 300);
    glow.addColorStop(0, '#ffd98a'); glow.addColorStop(1, 'rgba(255,217,138,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.moveTo(286, WATER_Y - 6); ctx.lineTo(314, WATER_Y - 6); ctx.lineTo(470, H); ctx.lineTo(140, H); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = 'rgba(190,230,255,.7)';
    for (let i = 0; i < 26; i++) {
      const px = (i * 211 + Math.sin(t * 0.6 + i) * 12) % W;
      const py = WATER_Y + 30 + ((i * 97) % 220) + Math.cos(t * 0.8 + i * 2) * 4;
      ctx.globalAlpha = 0.25 + 0.35 * Math.abs(Math.sin(t + i));
      ctx.beginPath(); ctx.arc(px, py, 1.8, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  // Rising bubbles in every water.
  ctx.strokeStyle = 'rgba(230,248,255,.75)'; ctx.lineWidth = 1.4;
  for (const b of S.bubbles) {
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    ctx.beginPath(); ctx.arc(b.x - b.r * 0.3, b.y - b.r * 0.3, b.r * 0.28, 0, Math.PI * 2); ctx.fill();
  }
}

function draw() {
  const sp = spot();
  const t = S.time;

  // Sky gradient + sun/moon.
  const sky = ctx.createLinearGradient(0, 0, 0, WATER_Y);
  sp.sky.forEach((c, i) => sky.addColorStop(i / (sp.sky.length - 1), c));
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, WATER_Y);
  if (sp.id === 'pier') {
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    for (let i = 0; i < 40; i++) ctx.fillRect((i * 173) % W, (i * 67) % 240, 2, 2);
  }
  ctx.fillStyle = sp.sun;
  ctx.beginPath(); ctx.arc(W * sp.sunX, WATER_Y * sp.sunY + 30, sp.id === 'pier' ? 26 : 34, 0, Math.PI * 2); ctx.fill();
  if (sp.id === 'pier') {
    ctx.fillStyle = sp.sky[0];
    ctx.beginPath(); ctx.arc(W * sp.sunX + 12, WATER_Y * sp.sunY + 22, 22, 0, Math.PI * 2); ctx.fill();
  }
  // Drifting clouds.
  ctx.fillStyle = sp.id === 'pier' ? 'rgba(255,255,255,.10)' : 'rgba(255,255,255,.75)';
  [[200, 80, 1], [560, 55, 0.8], [920, 95, 1.1]].forEach(([cx, cy, s], i) => {
    const x = cx + Math.sin(t * 0.05 + i) * 14;
    ctx.beginPath();
    ctx.ellipse(x, cy, 52 * s, 16 * s, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 34 * s, cy + 4, 38 * s, 13 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  });
  // Far shore hills, plus the pond's willow.
  ctx.fillStyle = sp.hill2;
  ctx.beginPath(); ctx.moveTo(0, WATER_Y); ctx.quadraticCurveTo(300, WATER_Y - 120, 620, WATER_Y - 40); ctx.quadraticCurveTo(950, WATER_Y - 110, W, WATER_Y - 30); ctx.lineTo(W, WATER_Y); ctx.fill();
  ctx.fillStyle = sp.hill;
  ctx.beginPath(); ctx.moveTo(0, WATER_Y); ctx.quadraticCurveTo(220, WATER_Y - 70, 480, WATER_Y - 18); ctx.quadraticCurveTo(820, WATER_Y - 80, W, WATER_Y - 10); ctx.lineTo(W, WATER_Y); ctx.fill();
  if (sp.id === 'pond') {
    ctx.strokeStyle = '#4a3520'; ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(105, WATER_Y - 24); ctx.quadraticCurveTo(112, WATER_Y - 120, 150, WATER_Y - 168); ctx.stroke();
    ctx.fillStyle = '#3d7a4a';
    [[150, -178, 62, 26], [108, -160, 44, 20], [192, -158, 46, 20]].forEach(([x, dy, rx, ry]) => { ctx.beginPath(); ctx.ellipse(x, WATER_Y + dy, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); });
    ctx.strokeStyle = 'rgba(61,122,74,.85)'; ctx.lineWidth = 3;
    for (let i = 0; i < 7; i++) {
      const x = 96 + i * 20;
      ctx.beginPath(); ctx.moveTo(x, WATER_Y - 168 + (i % 2) * 8); ctx.quadraticCurveTo(x + 4, WATER_Y - 120, x - 2, WATER_Y - 88 - (i % 3) * 10); ctx.stroke();
    }
  }

  // Water body + surface shimmer.
  const wat = ctx.createLinearGradient(0, WATER_Y, 0, H);
  wat.addColorStop(0, sp.water[0]); wat.addColorStop(1, sp.deep);
  ctx.fillStyle = wat; ctx.fillRect(0, WATER_Y, W, H - WATER_Y);
  drawUnderwater(sp, t);
  ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2;
  for (let i = 0; i < 9; i++) {
    const y = WATER_Y + 16 + i * 30;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 32) ctx.lineTo(x, y + Math.sin(x * 0.02 + t * 1.6 + i) * 3);
    ctx.globalAlpha = 0.16 + 0.1 * Math.sin(t + i); ctx.stroke(); ctx.globalAlpha = 1;
  }
  ctx.fillStyle = 'rgba(255,255,255,.25)';
  ctx.beginPath(); ctx.ellipse(W * sp.sunX, WATER_Y + 40, 90, 8, 0, 0, Math.PI * 2); ctx.fill();

  // Ambient shadows, then the quarry shadow (darker, sized by the fish).
  for (const sh of S.shadows) drawShadow(sh, 0.28, '#06222e');
  if (S.target && (S.mode === 'waiting' || S.mode === 'bite' || S.shotFrozen)) {
    drawShadow({ ...S.target, vx: S.bobber.x >= S.target.x ? 1 : -1 }, 0.5, '#04141f');
  }

  // Ripples + splash particles.
  ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 2;
  for (const r of S.ripples) {
    ctx.globalAlpha = 1 - r.t / 1.6;
    ctx.beginPath(); ctx.ellipse(r.x, r.y, r.r, r.r * 0.28, 0, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.globalAlpha = 1; ctx.fillStyle = '#eaf7ff';
  for (const p of S.particles) {
    ctx.globalAlpha = 1 - p.t / p.life;
    ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Dock, bucket, tackle box — and a lantern after dark.
  ctx.fillStyle = '#7a5230'; ctx.fillRect(40, WATER_Y - 6, 290, 16);
  ctx.fillStyle = '#5d3d22'; [70, 160, 290].forEach((x) => ctx.fillRect(x, WATER_Y + 8, 14, 90));
  ctx.fillStyle = 'rgba(0,0,0,.15)'; for (let x = 52; x < 320; x += 34) ctx.fillRect(x, WATER_Y - 6, 3, 16);
  ctx.fillStyle = '#c94f4f'; ctx.fillRect(96, WATER_Y - 30, 30, 24);
  ctx.fillStyle = '#8e3232'; ctx.fillRect(96, WATER_Y - 30, 30, 6);
  ctx.fillStyle = '#2e7d9e'; ctx.fillRect(140, WATER_Y - 24, 38, 18);
  if (sp.id === 'pier') {
    ctx.fillStyle = '#2b2118'; ctx.fillRect(296, WATER_Y - 34, 4, 28);
    ctx.fillStyle = '#ffd98a'; ctx.beginPath(); ctx.arc(298, WATER_Y - 40, 7, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#2b2118'; ctx.lineWidth = 2; ctx.strokeRect(291, WATER_Y - 48, 14, 16);
  }

  // The angler: a chibi (Q-version) anime fisherman — big head, small
  // body, straw fishing hat, hugging his rod. Pose and face follow the
  // game mode; the rod bends with line tension.
  const ax = 245, ay = WATER_Y - 6;
  const bend = S.mode === 'reeling' ? Math.min(46, S.tension * 0.5) : S.mode === 'casting' ? 12 : 4;
  let lean = Math.sin(t * 2) * 0.02, bobY = Math.sin(t * 2.4) * 1.6, jumpY = 0;
  if (S.mode === 'casting') { lean = 0.24 * Math.sin(Math.min(1, S.castT || 0) * Math.PI); bobY = 0; }
  else if (S.mode === 'bite') { lean = -0.13; bobY = -3; }
  else if (S.mode === 'reeling') { lean = -0.12 - S.tension * 0.0012; bobY = Math.sin(t * 10) * 1.2; }
  else if (S.mode === 'caught') { jumpY = -Math.abs(Math.sin(t * 7)) * 13; bobY = 0; }
  else if (S.mode === 'escaped') { lean = 0.1; bobY = 2; }
  // Rod tip in world space (local tip rotated by lean, lifted by bob/jump).
  const ltx = 92, lty = -122 + bend;
  const cosL = Math.cos(lean), sinL = Math.sin(lean);
  const tipX = ax + ltx * cosL - lty * sinL, tipY = ay + bobY + jumpY + ltx * sinL + lty * cosL;

  ctx.save();
  ctx.translate(ax, ay + bobY + jumpY);
  ctx.rotate(lean);
  // Short legs and boots.
  ctx.fillStyle = '#3b5bdb';
  ctx.beginPath(); ctx.roundRect(-13, -26, 10, 20, 4); ctx.fill();
  ctx.beginPath(); ctx.roundRect(3, -26, 10, 20, 4); ctx.fill();
  ctx.fillStyle = '#5d3d22';
  ctx.beginPath(); ctx.roundRect(-15, -8, 13, 8, 3); ctx.fill();
  ctx.beginPath(); ctx.roundRect(2, -8, 13, 8, 3); ctx.fill();
  // Round little body: cream shirt + teal fishing vest.
  ctx.fillStyle = '#fff3d6'; ctx.beginPath(); ctx.roundRect(-19, -58, 38, 36, 12); ctx.fill();
  ctx.fillStyle = '#1f9d8f'; ctx.beginPath(); ctx.roundRect(-19, -58, 38, 30, 12); ctx.fill();
  ctx.fillStyle = '#fff3d6'; ctx.beginPath(); ctx.roundRect(-5, -58, 10, 30, 4); ctx.fill();
  ctx.fillStyle = '#15776c'; ctx.fillRect(-17, -40, 9, 8); ctx.fillRect(8, -40, 9, 8);
  ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(0, -50, 2.6, 0, Math.PI * 2); ctx.fill();
  // Arms hugging the rod forward.
  ctx.strokeStyle = '#1f9d8f'; ctx.lineWidth = 9; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-14, -50); ctx.lineTo(16, -42); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(14, -52); ctx.lineTo(30, -46); ctx.stroke();
  ctx.fillStyle = '#ffd9b8';
  ctx.beginPath(); ctx.arc(18, -42, 5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(32, -46, 5, 0, Math.PI * 2); ctx.fill();
  // Rod from the hands, bending with tension.
  ctx.strokeStyle = '#4a3220'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(26, -46); ctx.quadraticCurveTo(66, -108 + bend * 0.4, ltx, lty); ctx.stroke();
  ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(34, -44, 4, 0, Math.PI * 2); ctx.fill();
  // Big chibi head.
  const hx = 0, hy = -84, hr = 27;
  ctx.fillStyle = '#ffd9b8'; ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.fill();
  // Orange hair: fringe + side tufts under the hat.
  ctx.fillStyle = '#ff8c42';
  ctx.beginPath(); ctx.arc(hx, hy - 6, hr, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
  ctx.beginPath(); ctx.ellipse(hx - hr + 3, hy + 6, 6, 12, 0.15, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(hx + hr - 3, hy + 6, 6, 12, -0.15, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(hx - 16, hy - 18); ctx.lineTo(hx - 8, hy - 8); ctx.lineTo(hx - 2, hy - 17);
  ctx.lineTo(hx + 5, hy - 8); ctx.lineTo(hx + 12, hy - 17); ctx.lineTo(hx + 17, hy - 9);
  ctx.lineTo(hx + 18, hy - 20); ctx.closePath(); ctx.fill();
  // Straw fishing hat.
  ctx.fillStyle = '#f2c14e';
  ctx.beginPath(); ctx.ellipse(hx, hy - 19, 34, 8, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.roundRect(hx - 17, hy - 34, 34, 17, 8); ctx.fill();
  ctx.fillStyle = '#e8763a'; ctx.fillRect(hx - 17, hy - 22, 34, 5);
  ctx.fillStyle = '#2e7d9e'; ctx.beginPath(); ctx.arc(hx + 12, hy - 26, 3.4, 0, Math.PI * 2); ctx.fill();
  // Face: big anime eyes, blush, mode-driven mouth.
  const eyeY = hy + 1, wide = S.mode === 'bite';
  for (const s of [-1, 1]) {
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.ellipse(hx + s * 10, eyeY, wide ? 6 : 5.4, wide ? 8 : 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#26324a'; ctx.beginPath(); ctx.ellipse(hx + s * 10.6, eyeY + 0.6, 3.4, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(hx + s * 11.8, eyeY - 1.8, 1.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#26324a'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(hx + s * 10, eyeY - 1, 5.6, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,120,140,.55)';
  ctx.beginPath(); ctx.ellipse(hx - 17, hy + 9, 5, 3, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(hx + 17, hy + 9, 5, 3, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#8a4b2a'; ctx.lineWidth = 2; ctx.lineCap = 'round';
  if (S.mode === 'caught') { // open happy mouth
    ctx.fillStyle = '#8a4b2a'; ctx.beginPath(); ctx.arc(hx, hy + 9, 5, 0, Math.PI); ctx.fill();
    ctx.fillStyle = '#ff8fa3'; ctx.beginPath(); ctx.arc(hx, hy + 11.5, 2.6, 0, Math.PI); ctx.fill();
  } else if (S.mode === 'reeling') { // effort grit
    ctx.beginPath(); ctx.moveTo(hx - 5, hy + 11); ctx.lineTo(hx + 5, hy + 11); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(hx - 8, hy - 8); ctx.lineTo(hx - 3, hy - 5.4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(hx + 8, hy - 8); ctx.lineTo(hx + 3, hy - 5.4); ctx.stroke();
    if (S.phase === 'struggle') { ctx.fillStyle = '#7fd4ff'; ctx.beginPath(); ctx.ellipse(hx + 24, hy - 12 + Math.sin(t * 12) * 2, 2.4, 3.6, 0.3, 0, Math.PI * 2); ctx.fill(); }
  } else if (S.mode === 'bite') { // surprised O
    ctx.fillStyle = '#8a4b2a'; ctx.beginPath(); ctx.arc(hx, hy + 10, 3.2, 0, Math.PI * 2); ctx.fill();
  } else if (S.mode === 'escaped') { // droop
    ctx.beginPath(); ctx.arc(hx, hy + 15, 4.6, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  } else { // gentle smile
    ctx.beginPath(); ctx.arc(hx, hy + 7, 5, Math.PI * 0.15, Math.PI * 0.85); ctx.stroke();
  }
  ctx.restore();
  if (S.mode === 'caught') { // celebration sparkles
    ctx.fillStyle = '#ffd166';
    for (let i = 0; i < 5; i++) {
      const sx = ax - 34 + i * 18, sy = ay - 128 + Math.sin(t * 9 + i * 1.7) * 6;
      ctx.beginPath();
      ctx.moveTo(sx, sy - 6); ctx.lineTo(sx + 2, sy - 2); ctx.lineTo(sx + 6, sy); ctx.lineTo(sx + 2, sy + 2);
      ctx.lineTo(sx, sy + 6); ctx.lineTo(sx - 2, sy + 2); ctx.lineTo(sx - 6, sy); ctx.lineTo(sx - 2, sy - 2);
      ctx.closePath(); ctx.fill();
    }
  }

  // Line, bobber, hooked fish.
  const inWater = ['casting', 'waiting', 'bite', 'reeling'].includes(S.mode);
  if (inWater) {
    let lx = S.bobber.x, ly = S.bobber.y;
    if (S.mode === 'reeling') { lx = fishX(); ly = WATER_Y + 16 + Math.sin(t * 6) * 4; }
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(tipX, tipY);
    ctx.quadraticCurveTo((tipX + lx) / 2, Math.min(tipY, ly) + 26 + (S.mode === 'reeling' ? -14 : 10), lx, ly);
    ctx.stroke();
    if (S.mode === 'reeling' && S.fish) {
      const surf = S.phase === 'struggle' || S.distance < 16;
      drawFishShape(lx, surf ? WATER_Y + 18 : WATER_Y + 52, 0.9 + S.fish.strength * 0.07, S.fish, -1, surf ? 1 : 0.75, t * 14);
      if (surf && Math.sin(t * 9) > 0.4) splash(lx, WATER_Y + 4, 2, 0.7);
    } else {
      ctx.fillStyle = '#e83a3a'; ctx.beginPath(); ctx.arc(lx, ly, 7, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(lx, ly, 7, 0, Math.PI); ctx.fill();
      ctx.fillStyle = '#333'; ctx.fillRect(lx - 1, ly - 13, 2, 7);
      if (S.mode === 'bite') { ctx.fillStyle = '#ffd166'; ctx.font = '900 44px sans-serif'; ctx.fillText('!', lx - 7, ly - 26 + Math.sin(t * 18) * 3); }
    }
  }
  if (S.mode === 'caught' && S.lastCatch) {
    const jt = Math.min(1, S.jumpT * 1.6);
    drawFishShape(345 + jt * 40, WATER_Y - Math.sin(jt * Math.PI) * 120, 1.15, S.lastCatch.fish, -1, 1, t * 16);
  }
  if (S.mode === 'aim') {
    ctx.font = '700 15px sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.75)';
    ctx.fillText('Near', 430, WATER_Y + 34); ctx.fillText('Mid water', 700, WATER_Y + 34); ctx.fillText('Far deep', 1000, WATER_Y + 34);
  }
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

function primaryPress() {
  if (S.paused) return;
  if (S.mode === 'title') { startSeason(); return; }
  if (S.mode === 'aim') doCast();
  else if (S.mode === 'waiting') escape('scared');
  else if (S.mode === 'bite') hookFish();
  else if (S.mode === 'reeling') S.holding = true;
  else if (S.mode === 'caught') { hidePanels(); afterCast(); }
  else if (S.mode === 'escaped') afterCast();
  else if (S.mode === 'dayEnd') { S.day++; startDay(); }
  else if (S.mode === 'seasonEnd') startSeason();
}
function primaryRelease() { if (S.mode === 'reeling') S.holding = false; }

els.action.addEventListener('pointerdown', (e) => { e.preventDefault(); primaryPress(); });
window.addEventListener('pointerup', primaryRelease);
canvas.addEventListener('pointerdown', () => primaryPress());
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) primaryPress(); }
  else if (e.key === 'ArrowLeft' && S.mode === 'aim') { S.power = Math.max(0, S.power - 5); els.powerFill.style.width = `${S.power}%`; }
  else if (e.key === 'ArrowRight' && S.mode === 'aim') { S.power = Math.min(100, S.power + 5); els.powerFill.style.width = `${S.power}%`; }
  else if (e.key.toLowerCase() === 'p') { S.paused = !S.paused; els.paused.classList.toggle('hidden', !S.paused); }
  else if (e.key.toLowerCase() === 'm') { toggleMute(); }
  else if (e.key.toLowerCase() === 'l') { renderLog(); showPanel(els.logP); }
  else if (e.key.toLowerCase() === 's') { renderShop(); showPanel(els.shopP); }
});
window.addEventListener('keyup', (e) => { if (e.code === 'Space') primaryRelease(); });

function toggleMute() { $('btn-mute').textContent = sfx.toggleMute() ? '🔇' : '🔊'; }
$('btn-mute').onclick = toggleMute;
$('btn-log').onclick = () => { renderLog(); showPanel(els.logP); };
$('btn-shop').onclick = () => { renderShop(); showPanel(els.shopP); };
$('btn-help').onclick = () => showPanel(els.helpP);
bindClose(els.helpP);
$('btn-start').onclick = startSeason;

/* ------------------------------------------------------------------ */
/* Screenshot staging (?shot=…) — real renders, frozen mid-action      */
/* ------------------------------------------------------------------ */

function setupShot(name) {
  els.title.classList.add('hidden');
  S.coins = 186; S.score = 2140; S.dayCoins = 214;
  if (name === 'cast') {
    S.day = 1; S.spotIdx = 0; S.castsLeft = 7; S.mode = 'casting'; S.castT = 0.45; S.castX = 980; S.castZone = 2; S.power = 78;
    S.bobber = { x: 620, y: 300 }; newShadows(); updateHud();
    els.powerWrap.classList.remove('hidden'); els.powerFill.style.width = '78%'; els.powerZone.textContent = 'Far deep';
    setAction('Casting…'); setPrompt('Casting to far deep water — giants live out there.');
  } else if (name === 'reel') {
    S.day = 2; S.spotIdx = 1; S.castsLeft = 5; S.mode = 'reeling'; S.castX = 1020; S.castZone = 2;
    S.fish = FISH.find((f) => f.id === 'aurora'); S.weight = 3.42; S.distance = 34; S.tension = 52; S.phase = 'struggle'; S.phaseT = 99;
    S.streak = 2; S.bestStreak = 2;
    newShadows(); updateHud(); els.tensionWrap.classList.remove('hidden'); els.tensionFill.style.width = '52%';
    els.fishPhase.textContent = '⚠ Struggling — ease off!'; els.fishDist.textContent = '34 m';
    setAction('Hold to reel!', true); setPrompt('Hooked an Aurora Trout! Hold to reel — ease off when it struggles!');
    splash(760, WATER_Y + 2, 22, 1.3);
  } else if (name === 'catch') {
    S.day = 1; S.spotIdx = 0; S.castsLeft = 6; S.mode = 'caught'; S.jumpT = 0.45;
    const f = FISH.find((x) => x.id === 'goldkoi');
    S.streak = 3; S.bestStreak = 3;
    S.lastCatch = { id: f.id, name: f.name, rarity: f.rarity, weight: 3.18, value: 188, baseValue: 168, streakBonus: 20, streak: 3, perfect: true, day: 1, spot: 'Willow Pond', fish: f, isNew: true };
    S.dex = { minnow: 2, bluegill: 1, goldkoi: 1 }; S.best = S.lastCatch;
    S.dayCatches = [S.lastCatch]; S.seasonCatches = [S.lastCatch];
    newShadows(); updateHud(); renderCatch(); showPanel(els.catchP);
    setAction('Keep fishing'); setPrompt('Caught a Golden Koi! +188 coins (streak ×3, +20 bonus).');
  } else if (name === 'log') {
    S.day = 2; S.spotIdx = 1; S.castsLeft = 3; S.mode = 'aim';
    const mk = (id, w, v, d, sb = 0) => { const f = FISH.find((x) => x.id === id); return { id, name: f.name, rarity: f.rarity, weight: w, value: v, baseValue: v - sb, streakBonus: sb, streak: sb ? 2 : 1, perfect: false, day: d, spot: 'Coral Cove' }; };
    S.seasonCatches = [mk('minnow', 0.42, 7, 1), mk('bluegill', 0.86, 12, 1), mk('trout', 2.1, 34, 2), mk('goldkoi', 3.18, 188, 1, 20), mk('sturgeon', 8.4, 102, 2), mk('perch', 1.2, 16, 2)];
    S.dayCatches = S.seasonCatches.filter((c) => c.day === 2);
    S.dex = { minnow: 2, bluegill: 1, trout: 1, goldkoi: 1, sturgeon: 1, perch: 1 };
    S.best = S.seasonCatches[3]; S.coins = 284; S.score = 3360; S.dayCoins = 152;
    S.streak = 2; S.bestStreak = 3;
    S.upgrades = { line: 1, rod: 1, bait: 0, charm: 0 };
    newShadows(); updateHud(); renderLog(); showPanel(els.logP);
    els.powerWrap.classList.remove('hidden'); els.powerFill.style.width = '46%'; els.powerZone.textContent = 'Mid water';
    setAction('Cast!'); setPrompt('Day 2 at Coral Cove — 3 casts left. Cast again!');
  }
  window.__shotReady = true;
}

/* ------------------------------------------------------------------ */
/* Boot + frame loop                                                   */
/* ------------------------------------------------------------------ */

newShadows(); updateHud();
if (shot) setupShot(shot);
else { setPrompt('Welcome to Tidebound Angler. Start Day 1 when ready!'); setAction('Start!'); }

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt); draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/* ------------------------------------------------------------------ */
/* Test hooks — same code paths as real input                          */
/* ------------------------------------------------------------------ */

window.Tidebound = {
  state: () => ({
    mode: S.mode, day: S.day, castsLeft: S.castsLeft, coins: S.coins, score: S.score,
    fish: S.fish?.name || null, distance: +S.distance.toFixed(1), tension: +S.tension.toFixed(1),
    dex: Object.keys(S.dex).length, dayCatches: S.dayCatches.length, upgrades: { ...S.upgrades },
    streak: S.streak, bestStreak: S.bestStreak,
  }),
  start: startSeason,
  press: primaryPress,
  release: primaryRelease,
  hold: (v) => { S.holding = !!v; },
  setPower: (p) => { S.power = p; },
  forceBite: () => { if (S.mode === 'waiting') startBite(); },
  buy: buyUpgrade,
  nextDay: () => { S.day++; startDay(); },
  unfreeze: () => { S.shotFrozen = false; },
};
