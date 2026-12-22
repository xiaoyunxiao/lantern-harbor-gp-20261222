// Lantern Harbor GP — an original kart racer set on a festival harbor circuit
// at dusk. Pseudo-3D road renderer on a 2D canvas: 8 karts on a starting grid,
// item orbs, drift boosts, three laps, live positions and a podium finish.
// Controls: arrows/WASD drive, Shift drifts, Space uses an item, P pauses,
// M mutes, R restarts. Mouse steers while held; buttons are clickable.
import { SoundBank } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = 1280, H = 720;
const sound = new SoundBank();

// ---------- small helpers ----------
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const overlap = (x1, w1, x2, w2) => Math.abs(x1 - x2) < (w1 + w2) / 2;
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry(20261222);
const fmtTime = (s) => {
  if (!isFinite(s)) return '--:--.-';
  const m = Math.floor(s / 60), sec = s - m * 60;
  return `${m}:${sec.toFixed(1).padStart(4, '0')}`;
};
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : Math.min(n % 10, 4)] || 'th');

// ---------- track geometry ----------
const SEG_LEN = 200;              // world units per road segment
const RUMBLE = 3;                 // segments per colour band
const ROAD_W = 2000;              // half-width of the road in world units
const LANES = 3;
const CAM_H = 1050;
const CAM_DEPTH = 0.84;           // 1 / tan(fov/2), fov ~100 degrees
const PLAYER_Z = CAM_H * CAM_DEPTH;
const DRAW_DIST = 150;
const MAX_SPEED = SEG_LEN * 62;   // world units per second
const CENTRIFUGAL = 0.31;
const START_SEG = 14;             // start/finish line segment
const TOTAL_LAPS = 3;
const GRID_BACK = 2600;           // player starts this far behind the line

const PALETTE = {
  light: { road: '#4a4a63', grass: '#1e6f5c', rumble: '#ff5d5d', lane: '#ffe9b8' },
  dark:  { road: '#43435c', grass: '#1a6353', rumble: '#f4f1e6', lane: null },
  start: { road: '#55556e', grass: '#1e6f5c', rumble: '#ffd166', lane: '#ffffff' },
};

let segments = [];
let trackLength = 0;

function lastY() { return segments.length === 0 ? 0 : segments[segments.length - 1].p2.world.y; }

function addSegment(curve, y) {
  const n = segments.length;
  segments.push({
    index: n,
    p1: { world: { x: 0, y: lastY(), z: n * SEG_LEN }, camera: {}, screen: {} },
    p2: { world: { x: 0, y, z: (n + 1) * SEG_LEN }, camera: {}, screen: {} },
    curve,
    sprites: [], items: [], puddles: [],
    color: Math.floor(n / RUMBLE) % 2 ? 'dark' : 'light',
    fog: 0, clip: 0, looped: false,
  });
}

function addRoad(enter, hold, leave, curve, y = 0) {
  const startY = lastY(), endY = startY + y * SEG_LEN, total = enter + hold + leave;
  for (let n = 0; n < enter; n++) addSegment(curve * (n / enter), lerp(startY, endY, n / total));
  for (let n = 0; n < hold; n++) addSegment(curve, lerp(startY, endY, (enter + n) / total));
  for (let n = 0; n < leave; n++) addSegment(curve * (1 - n / leave), lerp(startY, endY, (enter + hold + n) / total));
}
const addStraight = (n = 25) => addRoad(n, n, n, 0);
const addCurve = (n = 30, curve = 2, y = 0) => addRoad(n, n, n, curve, y);
const addHill = (n = 25, y = 30) => addRoad(n, n, n, 0, y);

function buildTrack() {
  segments = [];
  addStraight(18);                    // harbor straight, start grid
  addCurve(28, 2, 14);                // lantern bend climbing
  addStraight(14);
  addCurve(30, -3, 10);               // lighthouse sweeper
  addHill(22, -26);                   // drop toward the water
  addCurve(26, 4, 0);                 // tight market hairpin approach
  addStraight(12);
  addCurve(24, -2, 18);               // pine ridge
  addCurve(24, 2, 12);                // S-bend over the ridge
  addHill(20, -34);                   // plunge to the docks
  addCurve(32, -4, 0);                // dockside carousel
  addStraight(16);
  addCurve(26, 3, 8);                 // festival esses
  addCurve(26, -3, 6);
  addStraight(14);
  addCurve(30, 5, -10);               // final corner onto the straight
  // settle back to the start height so the loop is seamless
  const drop = -lastY() / SEG_LEN;
  addRoad(20, 20, 20, 0, drop);
  trackLength = segments.length * SEG_LEN;
  for (let i = 0; i < 2; i++) segments[START_SEG + i].color = 'start';
  decorateTrack();
}

function decorateTrack() {
  const n = segments.length;
  for (let i = 0; i < n; i++) {
    const seg = segments[i];
    // festival lantern poles alternate sides the whole way round
    if (i % 6 === 0) seg.sprites.push({ type: 'lantern', offset: (i / 6) % 2 ? 1.55 : -1.55 });
    if (i % 6 === 3) seg.sprites.push({ type: 'lantern', offset: (i / 6) % 2 ? -1.55 : 1.55 });
    if (rng() < 0.16) seg.sprites.push({ type: 'pine', offset: (rng() < 0.5 ? -1 : 1) * (2.1 + rng() * 2.4) });
    if (rng() < 0.05) seg.sprites.push({ type: 'crate', offset: (rng() < 0.5 ? -1 : 1) * (1.7 + rng() * 0.7) });
    if (Math.abs(seg.curve) >= 3 && i % 9 === 0) {
      seg.sprites.push({ type: 'sign', offset: seg.curve > 0 ? -1.45 : 1.45, dir: Math.sign(seg.curve) });
    }
  }
  // landmarks: lighthouse on the sweeper, festival gates, harbour boats
  segments[118].sprites.push({ type: 'lighthouse', offset: -4.8 });
  segments[300].sprites.push({ type: 'lighthouse', offset: 3.6 });
  for (const at of [START_SEG, 150, 330]) segments[at].sprites.push({ type: 'gantry', offset: 0, finish: at === START_SEG });
  for (let i = 0; i < 7; i++) {
    segments[(40 + i * 63) % n].sprites.push({ type: 'boat', offset: (i % 2 ? 1 : -1) * (4.6 + rng() * 2) });
  }
  // item orb rows: three across the road, roughly every 55 segments
  for (let i = 46; i < n; i += 55) {
    for (const off of [-0.55, 0, 0.55]) segments[i].items.push({ offset: off, taken: 0 });
  }
  // slippery puddles on corner exits
  for (let i = 80; i < n; i += 71) {
    segments[i].puddles.push({ offset: (rng() - 0.5) * 1.1 });
  }
}

function findSegment(z) {
  return segments[Math.floor(z / SEG_LEN) % segments.length];
}

// Minimap outline: a stylised harbour loop; dots sit by race progress.
const MINIMAP_PATH = [
  [0.16, 0.82], [0.10, 0.55], [0.18, 0.30], [0.38, 0.16], [0.58, 0.24],
  [0.70, 0.10], [0.90, 0.18], [0.94, 0.42], [0.80, 0.58], [0.86, 0.80],
  [0.64, 0.92], [0.42, 0.84], [0.28, 0.94],
];
let minimapPts = MINIMAP_PATH;
function buildMinimap() { minimapPts = MINIMAP_PATH; }
function minimapPoint(frac) {
  const pts = MINIMAP_PATH;
  let total = 0; const lens = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    lens.push(l); total += l;
  }
  let d = ((frac % 1) + 1) % 1 * total;
  for (let i = 0; i < pts.length; i++) {
    if (d <= lens[i]) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const t = lens[i] ? d / lens[i] : 0;
      return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
    }
    d -= lens[i];
  }
  return pts[0];
}

// ---------- racers & items ----------
const RIVALS = [
  { name: 'Momo',  color: '#ff5d5d', skill: 0.965 },
  { name: 'Pip',   color: '#ffb703', skill: 0.955 },
  { name: 'Suki',  color: '#4cc9f0', skill: 0.948 },
  { name: 'Bruno', color: '#80ed99', skill: 0.94 },
  { name: 'Lila',  color: '#c77dff', skill: 0.932 },
  { name: 'Kaito', color: '#ff8fab', skill: 0.925 },
  { name: 'Noor',  color: '#ffd166', skill: 0.918 },
];
const ITEMS = [
  { id: 'chili',   label: 'Chili Turbo',   icon: '»', color: '#ff5d5d' },
  { id: 'bubble',  label: 'Bubble Shield', icon: '○', color: '#4cc9f0' },
  { id: 'magnet',  label: 'Magnet Surge',  icon: 'U', color: '#c77dff' },
  { id: 'confetti',label: 'Confetti Bomb', icon: '★', color: '#ffd166' },
];

const game = {
  state: 'title',           // title | countdown | race | paused | finish
  time: 0, countdown: 0, message: '', messageT: 0,
  skyOffset: 0, hillOffset: 0, shake: 0, flash: 0,
  particles: [], confetti: [], results: [], frozen: false,
};
const player = {
  name: 'You', color: '#00c2a8', isPlayer: true,
  progress: 0, x: 0, speed: 0, lap: 1, lapStart: 0, lapTimes: [],
  item: null, boostT: 0, shieldT: 0, spinT: 0, drift: 0, driftCharge: 0,
  steerVis: 0, finished: false, finishTime: 0, rank: 8,
};
let rivals = [];

function resetRace() {
  buildTrack(); buildMinimap();
  Object.assign(player, {
    progress: 0, x: 0.28, speed: 0, lap: 1, lapStart: 0, lapTimes: [],
    item: null, boostT: 0, shieldT: 0, spinT: 0, drift: 0, driftCharge: 0,
    finished: false, finishTime: 0, rank: 8,
  });
  // staggered grid ahead of the player: two columns, front row furthest
  rivals = RIVALS.map((r, i) => ({
    ...r, isPlayer: false,
    progress: 1500 + Math.floor(i / 2) * 1250 + (i % 2) * 320,
    x: i % 2 ? 0.42 : -0.42,
    lane: i % 2 ? 0.42 : -0.42,
    speed: 0, spinT: 0, boostT: 0, wobble: rng() * Math.PI * 2,
    finished: false, finishTime: 0, rank: i + 1,
  }));
  game.time = 0; game.particles = []; game.confetti = []; game.results = [];
  game.message = ''; game.messageT = 0; game.shake = 0;
  updateRanks();
}

const allRacers = () => [player, ...rivals];
function updateRanks() {
  const sorted = allRacers().slice().sort((a, b) => b.progress - a.progress);
  sorted.forEach((r, i) => { r.rank = i + 1; });
  return sorted;
}
const racerZ = (r) => {
  const baseZ = START_SEG * SEG_LEN - GRID_BACK;
  return ((baseZ + r.progress) % trackLength + trackLength) % trackLength;
};
const finishProgress = () => GRID_BACK + TOTAL_LAPS * trackLength;

function announce(text, secs = 2.2) { game.message = text; game.messageT = secs; }
function burst(x, y, color, count = 18, spread = 260) {
  for (let i = 0; i < count; i++) {
    game.particles.push({
      x, y, vx: (rng() - 0.5) * spread, vy: -rng() * spread * 0.9,
      life: 0.5 + rng() * 0.6, t: 0, color, size: 2 + rng() * 4,
    });
  }
}

// ---------- input ----------
const keys = {};
let mouseSteer = 0, mouseDown = false;
addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  if (e.repeat) return;
  keys[e.key.toLowerCase()] = true;
  sound.unlock();
  if (e.key === ' ' || e.key.toLowerCase() === 'e') useItem();
  if (e.key === 'Enter' && game.state === 'title') startCountdown();
  if (e.key.toLowerCase() === 'r' && game.state !== 'title') { resetRace(); startCountdown(); }
  if (e.key.toLowerCase() === 'm') announce(sound.toggleMute() ? 'Sound off' : 'Sound on', 1.2);
  if ((e.key.toLowerCase() === 'p' || e.key === 'Escape')) {
    if (game.state === 'race') game.state = 'paused';
    else if (game.state === 'paused') game.state = 'race';
  }
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('pointerdown', (e) => {
  sound.unlock();
  const r = canvas.getBoundingClientRect();
  const px = (e.clientX - r.left) / r.width * W;
  const py = (e.clientY - r.top) / r.height * H;
  mouseDown = true; mouseSteer = clamp((px - W / 2) / (W / 3), -1, 1);
  if (game.state === 'title' && py > H * 0.62) startCountdown();
  else if (game.state === 'finish' && py > H * 0.8) { resetRace(); startCountdown(); }
  else if (px < 190 && py > H - 190) useItem();   // tap the item slot
});
canvas.addEventListener('pointermove', (e) => {
  if (!mouseDown) return;
  const r = canvas.getBoundingClientRect();
  mouseSteer = clamp(((e.clientX - r.left) / r.width * W - W / 2) / (W / 3), -1, 1);
});
addEventListener('pointerup', () => { mouseDown = false; mouseSteer = 0; });

function startCountdown() {
  game.state = 'countdown';
  game.countdown = 3.6;
  statusEl.textContent = 'Race starting. Three laps, eight karts.';
}

function useItem() {
  if (game.state !== 'race' || !player.item || player.spinT > 0) return;
  const item = player.item; player.item = null;
  if (item.id === 'chili') { player.boostT = 2.6; sound.boost(); announce('Chili Turbo!', 1.4); }
  if (item.id === 'bubble') { player.shieldT = 9; sound.shield(); announce('Bubble Shield up', 1.4); }
  if (item.id === 'magnet') {
    player.boostT = Math.max(player.boostT, 1.6); sound.boost();
    for (const r of rivals) {
      const gap = r.progress - player.progress;
      if (gap > 0 && gap < 9000) r.speed *= 0.82;
    }
    announce('Magnet Surge!', 1.4);
  }
  if (item.id === 'confetti') {
    sound.pickup();
    let hit = 0;
    for (const r of rivals) {
      const gap = r.progress - player.progress;
      if (gap > -600 && gap < 11000) { r.spinT = Math.max(r.spinT, 1.6); hit++; }
    }
    announce(hit ? `Confetti Bomb! ${hit} rival${hit > 1 ? 's' : ''} spun` : 'Confetti Bomb fizzled', 1.6);
  }
}

// ---------- simulation ----------
function update(dt) {
  if (game.messageT > 0) game.messageT -= dt;
  updateParticles(dt);
  if (game.state === 'countdown') {
    const before = Math.ceil(game.countdown);
    game.countdown -= dt;
    const after = Math.ceil(game.countdown);
    if (after !== before && after >= 1 && after <= 3) sound.beep(false);
    if (game.countdown <= 0) {
      game.state = 'race'; game.time = 0; player.lapStart = 0;
      announce('GO!', 1.1); sound.beep(true);
    }
    sound.setEngine(0.25 + 0.2 * Math.sin(performance.now() / 90), true);
    return;
  }
  if (game.state !== 'race') { sound.setEngine(0, false); return; }
  game.time += dt;
  updatePlayer(dt);
  for (const r of rivals) updateRival(r, dt);
  updateRanks();
  sound.setEngine(player.speed / MAX_SPEED, true);
}

function updatePlayer(dt) {
  const seg = findSegment(racerZ(player));
  const speedRatio = player.speed / MAX_SPEED;
  const dx = dt * 2.1 * (0.35 + speedRatio);
  let steer = 0;
  if (keys['arrowleft'] || keys['a']) steer -= 1;
  if (keys['arrowright'] || keys['d']) steer += 1;
  if (mouseDown) steer = mouseSteer;
  const drifting = (keys['shift']) && Math.abs(steer) > 0.1 && speedRatio > 0.45 && player.spinT <= 0;

  if (player.spinT > 0) {
    player.spinT -= dt;
    player.speed = Math.max(0, player.speed - MAX_SPEED * 0.55 * dt);
  } else {
    player.x += dx * steer * (drifting ? 1.45 : 1);
    player.x -= dx * speedRatio * seg.curve * CENTRIFUGAL;
  }
  player.steerVis = lerp(player.steerVis, steer, Math.min(1, dt * 10));
  if (drifting) {
    player.drift = steer;
    player.driftCharge = Math.min(1.6, player.driftCharge + dt);
    if (rng() < 0.75) burst(W / 2 - steer * 120, H - 46, '#ffd166', 2, 180);
  } else {
    if (player.drift !== 0 && player.driftCharge > 0.55) {
      player.boostT = Math.max(player.boostT, 0.5 + player.driftCharge * 0.55);
      announce('Drift boost!', 1.0); sound.boost();
    }
    player.drift = 0; player.driftCharge = 0;
  }

  const offRoad = Math.abs(player.x) > 1;
  const boosting = player.boostT > 0;
  if (boosting) player.boostT -= dt;
  if (player.shieldT > 0) player.shieldT -= dt;
  const topSpeed = MAX_SPEED * (boosting ? 1.32 : 1) * (offRoad && !boosting ? 0.42 : 1);
  if (keys['arrowup'] || keys['w'] || mouseDown) {
    player.speed += MAX_SPEED * (boosting ? 0.85 : 0.5) * dt;
  } else if (keys['arrowdown'] || keys['s']) {
    player.speed -= MAX_SPEED * 0.95 * dt;
  } else {
    player.speed -= MAX_SPEED * 0.16 * dt;
  }
  if (offRoad && speedRatio > 0.42 && !boosting) {
    player.speed -= MAX_SPEED * 0.55 * dt;
    game.shake = Math.max(game.shake, 3);
    if (rng() < 0.6) burst(W / 2 + (rng() - 0.5) * 220, H - 30, '#c9b18c', 2, 150);
  }
  player.speed = clamp(player.speed, 0, topSpeed);
  player.x = clamp(player.x, -2.35, 2.35);
  player.progress += player.speed * dt;

  // item orbs on this segment
  for (const orb of seg.items) {
    if (orb.taken > 0) { orb.taken -= dt; continue; }
    if (!player.item && overlap(player.x, 0.55, orb.offset, 0.5)) {
      orb.taken = 9;
      player.item = ITEMS[Math.floor(rng() * ITEMS.length)];
      sound.pickup();
      announce(`${player.item.icon} ${player.item.label} — Space to use`, 1.8);
      burst(W / 2, H - 190, player.item.color, 22, 320);
    }
  }
  // puddles spin you unless the bubble shield eats it
  for (const pud of seg.puddles) {
    if (player.spinT <= 0 && speedRatio > 0.3 && overlap(player.x, 0.5, pud.offset, 0.55)) {
      if (player.shieldT > 0) {
        player.shieldT = 0; announce('Shield popped on a puddle!', 1.4); sound.shield();
        seg.puddles = seg.puddles.filter(p => p !== pud);
      } else {
        player.spinT = 1.25; sound.spin(); announce('Spun out!', 1.4);
      }
    }
  }
  // bumping rivals
  for (const r of rivals) {
    const gap = r.progress - player.progress;
    if (Math.abs(gap) < 620 && overlap(player.x, 0.52, r.x, 0.52)) {
      if (player.boostT > 0 && gap > 0) {
        r.spinT = Math.max(r.spinT, 1.3);
        announce(`${r.name} spun by your boost!`, 1.4);
      } else if (player.speed > r.speed) {
        player.speed = r.speed * 0.86;
        game.shake = Math.max(game.shake, 5); sound.bump();
      }
      player.x += (player.x < r.x ? -1 : 1) * dt * 1.4;
    }
  }
  // laps & finish
  const crossings = player.progress >= GRID_BACK
    ? Math.floor((player.progress - GRID_BACK) / trackLength) + 1 : 0;
  const newLap = clamp(crossings, 1, TOTAL_LAPS);
  if (newLap > player.lap && !player.finished) {
    player.lapTimes.push(game.time - player.lapStart);
    player.lapStart = game.time;
    player.lap = newLap;
    sound.lap();
    announce(newLap === TOTAL_LAPS ? '🏁 Final lap!' : `Lap ${newLap} of ${TOTAL_LAPS}`, 2);
  }
  if (!player.finished && player.progress >= finishProgress()) finishRace();
}

function updateRival(r, dt) {
  const seg = findSegment(racerZ(r));
  if (r.spinT > 0) {
    r.spinT -= dt;
    r.speed = Math.max(0, r.speed - MAX_SPEED * 0.6 * dt);
  } else {
    // gentle rubber-banding keeps the pack honest but beatable
    const gap = r.progress - player.progress;
    const rubber = clamp(1 - gap / 260000, 0.94, 1.045);
    const curveSlow = 1 - Math.min(0.3, Math.abs(seg.curve) * 0.045);
    let target = MAX_SPEED * r.skill * rubber * curveSlow;
    if (r.boostT > 0) { r.boostT -= dt; target *= 1.22; }
    else if (rng() < dt * 0.012 && gap < 0) r.boostT = 1.4;  // trailing rivals fight back
    r.speed += clamp(target - r.speed, -MAX_SPEED * 0.5 * dt, MAX_SPEED * 0.34 * dt);
    r.wobble += dt * (0.5 + r.skill * 0.4);
    const wantLane = Math.sin(r.wobble) * 0.55 - seg.curve * 0.06;
    r.lane = lerp(r.lane, clamp(wantLane, -0.72, 0.72), Math.min(1, dt * 0.8));
    r.x = lerp(r.x, r.lane, Math.min(1, dt * 2.2));
  }
  r.progress += r.speed * dt;
  if (!r.finished && r.progress >= finishProgress()) {
    r.finished = true; r.finishTime = game.time;
  }
}

function finishRace() {
  player.finished = true;
  player.finishTime = game.time;
  player.lapTimes.push(game.time - player.lapStart);
  game.state = 'finish';
  game.results = updateRanks().map(r => ({
    name: r.name, color: r.color, isPlayer: !!r.isPlayer,
    time: r.isPlayer ? player.finishTime
      : r.finished ? r.finishTime
      : player.finishTime + Math.max(0.4, (finishProgress() - r.progress) / (MAX_SPEED * 0.8)),
  }));
  sound.finish(); sound.setEngine(0, false);
  for (let i = 0; i < 130; i++) {
    game.confetti.push({
      x: rng() * W, y: -20 - rng() * H * 0.5,
      vx: (rng() - 0.5) * 60, vy: 90 + rng() * 160,
      rot: rng() * Math.PI, color: ['#ff5d5d', '#ffd166', '#4cc9f0', '#80ed99', '#ff8fab'][i % 5],
    });
  }
  statusEl.textContent = `Finished ${ordinal(player.rank)} of 8 in ${fmtTime(player.finishTime)}.`;
}

function updateParticles(dt) {
  for (const p of game.particles) {
    p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 520 * dt;
  }
  game.particles = game.particles.filter(p => p.t < p.life);
  for (const c of game.confetti) {
    c.x += c.vx * dt; c.y += c.vy * dt; c.rot += dt * 4;
    if (c.y > H + 20) { c.y = -20; c.x = rng() * W; }
  }
  if (game.shake > 0) game.shake = Math.max(0, game.shake - dt * 14);
}

// ---------- rendering ----------
function project(p, cameraX, cameraY, cameraZ) {
  p.camera.x = (p.world.x || 0) - cameraX;
  p.camera.y = (p.world.y || 0) - cameraY;
  p.camera.z = (p.world.z || 0) - cameraZ;
  p.screen.scale = CAM_DEPTH / Math.max(1, p.camera.z);
  p.screen.x = Math.round(W / 2 + p.screen.scale * p.camera.x * W / 2);
  p.screen.y = Math.round(H / 2 - p.screen.scale * p.camera.y * H / 2);
  p.screen.w = Math.round(p.screen.scale * ROAD_W * W / 2);
}

function polygon(x1, y1, x2, y2, x3, y3, x4, y4, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4);
  ctx.closePath(); ctx.fill();
}

function roundRect(x, y, w, h, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function drawSky(curve) {
  game.skyOffset = (game.skyOffset + curve * 0.6) % W;
  game.hillOffset = (game.hillOffset + curve * 1.6) % W;
  const grad = ctx.createLinearGradient(0, 0, 0, H * 0.62);
  grad.addColorStop(0, '#2b1055');
  grad.addColorStop(0.45, '#7b2d8b');
  grad.addColorStop(0.75, '#e85d75');
  grad.addColorStop(1, '#ffb703');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  // early stars up top
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 70; i++) {
    const sx = ((i * 173.3 - game.skyOffset * 0.3) % W + W) % W;
    const sy = (i * 37.7) % (H * 0.3);
    ctx.fillRect(sx, sy, i % 5 === 0 ? 2.4 : 1.4, i % 5 === 0 ? 2.4 : 1.4);
  }
  // setting sun with festival stripes
  const sunX = W * 0.72 - game.skyOffset * 0.35, sunY = H * 0.4;
  const sunGrad = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 130);
  sunGrad.addColorStop(0, 'rgba(255,236,170,0.95)');
  sunGrad.addColorStop(0.35, 'rgba(255,183,3,0.85)');
  sunGrad.addColorStop(1, 'rgba(255,93,93,0)');
  ctx.fillStyle = sunGrad;
  ctx.beginPath(); ctx.arc(sunX, sunY, 130, 0, Math.PI * 2); ctx.fill();
  // mountain silhouettes, two parallax layers
  drawRidge(H * 0.47, 90, '#4a1e6e', game.skyOffset, 0.9);
  drawRidge(H * 0.52, 64, '#33134f', game.hillOffset, 1.7);
  // harbour water band glinting below the horizon
  ctx.fillStyle = '#5e2a84';
  ctx.fillRect(0, H * 0.52, W, H * 0.05);
  ctx.fillStyle = 'rgba(255,209,102,0.5)';
  for (let i = 0; i < 46; i++) {
    const gx = ((i * 211.7 - game.hillOffset * 2) % W + W) % W;
    ctx.fillRect(gx, H * 0.525 + (i % 4) * 7, 22 + (i % 3) * 14, 2);
  }
}

function drawRidge(baseY, amp, color, offset, seedMul) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, baseY);
  for (let x = 0; x <= W; x += 32) {
    const t = (x + offset * seedMul) * 0.006;
    const y = baseY - Math.abs(Math.sin(t * 1.7) * amp + Math.sin(t * 4.3) * amp * 0.32);
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, baseY + 40); ctx.lineTo(0, baseY + 40);
  ctx.closePath(); ctx.fill();
}

function renderSegment(seg) {
  const c = PALETTE[seg.color];
  const p1 = seg.p1.screen, p2 = seg.p2.screen;
  const r1 = p1.w / 7, r2 = p2.w / 7;
  // grass / harbour-side ground
  ctx.fillStyle = c.grass;
  ctx.fillRect(0, p2.y, W, p1.y - p2.y);
  // rumble strips and road
  polygon(p1.x - p1.w - r1, p1.y, p1.x - p1.w, p1.y, p2.x - p2.w, p2.y, p2.x - p2.w - r2, p2.y, c.rumble);
  polygon(p1.x + p1.w + r1, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x + p2.w + r2, p2.y, c.rumble);
  polygon(p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x - p2.w, p2.y, c.road);
  if (c.lane) {
    const lw1 = p1.w / 42, lw2 = p2.w / 42;
    for (let lane = 1; lane < LANES; lane++) {
      const lx1 = p1.x - p1.w + (2 * p1.w * lane) / LANES;
      const lx2 = p2.x - p2.w + (2 * p2.w * lane) / LANES;
      polygon(lx1 - lw1, p1.y, lx1 + lw1, p1.y, lx2 + lw2, p2.y, lx2 - lw2, p2.y, c.lane);
    }
  }
  if (seg.color === 'start') {
    // chequered finish line across the road
    const cells = 10;
    for (let i = 0; i < cells; i++) {
      if ((i + seg.index) % 2) continue;
      const x1 = p1.x - p1.w + (2 * p1.w * i) / cells;
      const x2 = p1.x - p1.w + (2 * p1.w * (i + 1)) / cells;
      const x3 = p2.x - p2.w + (2 * p2.w * (i + 1)) / cells;
      const x4 = p2.x - p2.w + (2 * p2.w * i) / cells;
      polygon(x1, p1.y, x2, p1.y, x3, p2.y, x4, p2.y, '#15151f');
    }
  }
}

// A kart seen from behind: fat rear tyres, body, spoiler, driver + helmet.
function drawKart(cx, baseY, w, color, opts = {}) {
  const h = w * 0.62;
  const tilt = (opts.steer || 0) * 0.07 + (opts.spin ? Math.sin(opts.spin * 22) * 0.5 : 0);
  ctx.save();
  ctx.translate(cx, baseY);
  ctx.rotate(tilt);
  // shadow
  ctx.fillStyle = 'rgba(10,6,24,0.4)';
  ctx.beginPath(); ctx.ellipse(0, -h * 0.02, w * 0.52, h * 0.09, 0, 0, Math.PI * 2); ctx.fill();
  // boost flames
  if (opts.boost) {
    for (const s of [-1, 1]) {
      const fl = w * (0.3 + Math.random() * 0.22);
      const fg = ctx.createLinearGradient(s * w * 0.16, -h * 0.16, s * w * 0.16, -h * 0.16 + fl);
      fg.addColorStop(0, 'rgba(160,240,255,0.95)');
      fg.addColorStop(0.4, 'rgba(255,183,3,0.9)');
      fg.addColorStop(1, 'rgba(255,93,93,0)');
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(s * w * 0.16 - w * 0.055, -h * 0.18);
      ctx.lineTo(s * w * 0.16 + w * 0.055, -h * 0.18);
      ctx.lineTo(s * w * 0.16, -h * 0.18 + fl);
      ctx.closePath(); ctx.fill();
    }
  }
  // rear tyres
  for (const s of [-1, 1]) {
    ctx.fillStyle = '#17171f';
    roundRect(s * w * 0.5 - w * 0.11, -h * 0.42, w * 0.22, h * 0.42, w * 0.05, '#17171f');
    ctx.fillStyle = '#2c2c3a';
    roundRect(s * w * 0.5 - w * 0.07, -h * 0.36, w * 0.14, h * 0.3, w * 0.04, '#2c2c3a');
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(s * w * 0.5, -h * 0.2, w * 0.045, 0, Math.PI * 2); ctx.fill();
  }
  // body shell
  const bodyGrad = ctx.createLinearGradient(0, -h, 0, 0);
  bodyGrad.addColorStop(0, color);
  bodyGrad.addColorStop(1, shade(color, -42));
  polygon(-w * 0.42, -h * 0.08, w * 0.42, -h * 0.08, w * 0.3, -h * 0.52, -w * 0.3, -h * 0.52, bodyGrad);
  // side pods + number plate
  roundRect(-w * 0.2, -h * 0.34, w * 0.4, h * 0.2, w * 0.03, '#f4f1e6');
  ctx.fillStyle = '#22223a';
  ctx.font = `900 ${Math.max(9, w * 0.13)}px "Arial Black", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(opts.number || 7), 0, -h * 0.235);
  // exhausts
  for (const s of [-1, 1]) {
    ctx.fillStyle = '#9aa0b4';
    ctx.beginPath(); ctx.arc(s * w * 0.16, -h * 0.16, w * 0.045, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#33334a';
    ctx.beginPath(); ctx.arc(s * w * 0.16, -h * 0.16, w * 0.028, 0, Math.PI * 2); ctx.fill();
  }
  // seat, driver torso, arms to the wheel
  roundRect(-w * 0.17, -h * 0.72, w * 0.34, h * 0.34, w * 0.06, '#26263c');
  roundRect(-w * 0.14, -h * 0.78, w * 0.28, h * 0.3, w * 0.07, shade(color, 28));
  ctx.strokeStyle = shade(color, 28);
  ctx.lineWidth = w * 0.07; ctx.lineCap = 'round';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(s * w * 0.13, -h * 0.68);
    ctx.lineTo(s * w * 0.2, -h * 0.5);
    ctx.stroke();
  }
  // helmet with stripe and visor shadow
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(0, -h * 0.88, w * 0.155, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.beginPath(); ctx.ellipse(0, -h * 0.985, w * 0.028, w * 0.05, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = shade(color, -30);
  ctx.beginPath(); ctx.ellipse(0, -h * 0.8, w * 0.13, w * 0.05, 0, 0, Math.PI); ctx.fill();
  // rear spoiler on struts
  ctx.fillStyle = '#22223a';
  ctx.fillRect(-w * 0.24, -h * 0.62, w * 0.045, h * 0.16);
  ctx.fillRect(w * 0.2, -h * 0.62, w * 0.045, h * 0.16);
  roundRect(-w * 0.37, -h * 0.7, w * 0.74, h * 0.1, w * 0.03, shade(color, -18));
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(-w * 0.37, -h * 0.7, w * 0.74, h * 0.028);
  // bubble shield
  if (opts.shield) {
    ctx.strokeStyle = 'rgba(120,225,255,0.9)';
    ctx.fillStyle = 'rgba(120,225,255,0.16)';
    ctx.lineWidth = Math.max(2, w * 0.014);
    ctx.beginPath(); ctx.ellipse(0, -h * 0.48, w * 0.62, h * 0.62, 0, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.ellipse(-w * 0.3, -h * 0.82, w * 0.13, h * 0.07, -0.6, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  if (opts.name && w > 46) {
    ctx.font = `700 ${clamp(w * 0.11, 11, 19)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    const tw = ctx.measureText(opts.name).width + 16;
    roundRect(cx - tw / 2, baseY - h - 30, tw, 22, 11, 'rgba(18,12,38,0.72)');
    ctx.fillStyle = '#fff';
    ctx.fillText(opts.name, cx, baseY - h - 14);
  }
}

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255);
  const g = clamp(((n >> 8) & 0xff) + amt, 0, 255);
  const b = clamp((n & 0xff) + amt, 0, 255);
  return `rgb(${r},${g},${b})`;
}

// Roadside props, drawn with their base at (x, y) and pixel height h.
function drawSprite(type, x, y, h, extra = {}) {
  if (h < 4) return;
  ctx.save();
  ctx.translate(x, y);
  if (type === 'lantern') {
    ctx.fillStyle = '#2b2140';
    ctx.fillRect(-h * 0.02, -h, h * 0.04, h);
    ctx.fillRect(-h * 0.16, -h, h * 0.32, h * 0.035);
    for (const s of [-1, 1]) {
      const lx = s * h * 0.13, ly = -h * 0.86;
      const glow = ctx.createRadialGradient(lx, ly, 1, lx, ly, h * 0.17);
      glow.addColorStop(0, 'rgba(255,214,120,0.95)');
      glow.addColorStop(1, 'rgba(255,140,60,0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(lx, ly, h * 0.17, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = s < 0 ? '#ff5d5d' : '#ffb703';
      ctx.beginPath(); ctx.ellipse(lx, ly, h * 0.062, h * 0.085, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(90,20,20,0.55)'; ctx.lineWidth = Math.max(1, h * 0.008);
      for (const f of [-0.5, 0, 0.5]) {
        ctx.beginPath();
        ctx.ellipse(lx, ly, Math.abs(f) * h * 0.11 + h * 0.012, h * 0.085, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  } else if (type === 'pine') {
    ctx.fillStyle = '#4a2f22';
    ctx.fillRect(-h * 0.035, -h * 0.24, h * 0.07, h * 0.24);
    for (let i = 0; i < 3; i++) {
      const wdt = h * (0.62 - i * 0.15), top = -h * (0.34 + i * 0.26);
      ctx.fillStyle = ['#14532d', '#166534', '#15803d'][i];
      ctx.beginPath();
      ctx.moveTo(-wdt / 2, top + h * 0.34); ctx.lineTo(wdt / 2, top + h * 0.34); ctx.lineTo(0, top);
      ctx.closePath(); ctx.fill();
    }
  } else if (type === 'crate') {
    const s = h * 0.5;
    ctx.fillStyle = '#a9743f'; ctx.fillRect(-s / 2, -s, s, s);
    ctx.strokeStyle = '#7c5227'; ctx.lineWidth = Math.max(1.5, h * 0.02);
    ctx.strokeRect(-s / 2, -s, s, s);
    ctx.beginPath();
    ctx.moveTo(-s / 2, -s); ctx.lineTo(s / 2, 0);
    ctx.moveTo(s / 2, -s); ctx.lineTo(-s / 2, 0);
    ctx.stroke();
    ctx.fillStyle = '#c08547'; ctx.fillRect(-s * 0.32, -s * 1.55, s * 0.64, s * 0.55);
  } else if (type === 'sign') {
    ctx.fillStyle = '#3a3a52'; ctx.fillRect(-h * 0.025, -h * 0.62, h * 0.05, h * 0.62);
    roundRect(-h * 0.3, -h, h * 0.6, h * 0.42, h * 0.05, '#ffd166');
    ctx.fillStyle = '#22223a';
    ctx.font = `900 ${h * 0.3}px "Arial Black", sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(extra.dir > 0 ? '➜' : '⬅', 0, -h * 0.78);
  } else if (type === 'lighthouse') {
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = i % 2 ? '#f4f1e6' : '#e63946';
      const wdt = h * (0.3 - i * 0.028);
      ctx.fillRect(-wdt / 2, -h * (0.18 + i * 0.16), wdt, h * 0.16);
    }
    ctx.fillStyle = '#22223a';
    ctx.fillRect(-h * 0.11, -h * 1.06, h * 0.22, h * 0.1);
    const beam = ctx.createRadialGradient(0, -h * 1.0, 2, 0, -h * 1.0, h * 0.34);
    beam.addColorStop(0, 'rgba(255,240,180,0.95)');
    beam.addColorStop(1, 'rgba(255,240,180,0)');
    ctx.fillStyle = beam;
    ctx.beginPath(); ctx.arc(0, -h * 1.0, h * 0.34, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-h * 0.14, -h * 1.06); ctx.lineTo(h * 0.14, -h * 1.06); ctx.lineTo(0, -h * 1.22);
    ctx.closePath(); ctx.fillStyle = '#22223a'; ctx.fill();
  } else if (type === 'boat') {
    ctx.fillStyle = '#7c3f58';
    ctx.beginPath();
    ctx.moveTo(-h * 0.55, -h * 0.16); ctx.lineTo(h * 0.55, -h * 0.16);
    ctx.lineTo(h * 0.34, 0); ctx.lineTo(-h * 0.34, 0);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#e8dcc8'; ctx.lineWidth = Math.max(1.5, h * 0.02);
    ctx.beginPath(); ctx.moveTo(0, -h * 0.16); ctx.lineTo(0, -h * 0.95); ctx.stroke();
    ctx.fillStyle = 'rgba(255,244,214,0.95)';
    ctx.beginPath();
    ctx.moveTo(0, -h * 0.95); ctx.lineTo(h * 0.4, -h * 0.2); ctx.lineTo(0, -h * 0.2);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ff8fab';
    ctx.beginPath();
    ctx.moveTo(0, -h * 0.95); ctx.lineTo(h * 0.22, -h * 0.88); ctx.lineTo(0, -h * 0.8);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function drawGantry(seg) {
  const p = seg.p1.screen;
  const w = p.w * 2.5, topY = p.y - p.w * 1.05;
  if (w < 60 || topY < -80) return;
  ctx.fillStyle = '#2b2140';
  ctx.fillRect(p.x - w / 2, topY, Math.max(3, w * 0.035), p.y - topY);
  ctx.fillRect(p.x + w / 2 - Math.max(3, w * 0.035), topY, Math.max(3, w * 0.035), p.y - topY);
  const bh = Math.max(16, w * 0.13);
  roundRect(p.x - w / 2, topY, w, bh, 6, '#1d1440');
  // chequer trim
  const cells = 16, cw = w / cells;
  for (let i = 0; i < cells; i++) {
    ctx.fillStyle = i % 2 ? '#f4f1e6' : '#15151f';
    ctx.fillRect(p.x - w / 2 + i * cw, topY + bh - Math.max(4, bh * 0.16), cw, Math.max(4, bh * 0.16));
  }
  ctx.fillStyle = '#ffd166';
  ctx.font = `900 ${bh * 0.52}px "Arial Black", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('🏮 LANTERN HARBOR GP 🏮', p.x, topY + bh * 0.44);
  // hanging lanterns
  for (let i = 0; i < 7; i++) {
    const lx = p.x - w / 2 + (i + 0.5) * w / 7;
    ctx.fillStyle = ['#ff5d5d', '#ffb703', '#4cc9f0'][i % 3];
    ctx.beginPath(); ctx.ellipse(lx, topY + bh + bh * 0.22, bh * 0.16, bh * 0.22, 0, 0, Math.PI * 2); ctx.fill();
  }
}

function drawItemOrb(x, y, size, t) {
  const bob = Math.sin(t * 3.2 + x * 0.01) * size * 0.12;
  const cy = y - size * 0.85 + bob;
  const glow = ctx.createRadialGradient(x, cy, 1, x, cy, size * 1.15);
  glow.addColorStop(0, 'rgba(255,230,150,0.9)');
  glow.addColorStop(1, 'rgba(255,160,60,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(x, cy, size * 1.15, 0, Math.PI * 2); ctx.fill();
  const orb = ctx.createRadialGradient(x - size * 0.3, cy - size * 0.35, size * 0.1, x, cy, size * 0.72);
  orb.addColorStop(0, '#fff7d6');
  orb.addColorStop(0.55, '#ffb703');
  orb.addColorStop(1, '#fb8500');
  ctx.fillStyle = orb;
  ctx.beginPath(); ctx.arc(x, cy, size * 0.68, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = Math.max(1.5, size * 0.06);
  ctx.beginPath(); ctx.ellipse(x, cy, size * 0.95, size * 0.34, -0.35, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#7c2d12';
  ctx.font = `900 ${size * 0.85}px "Arial Black", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('?', x, cy + size * 0.04);
}

function render(now) {
  const playerZ = racerZ(player);
  const position = ((playerZ - PLAYER_Z) % trackLength + trackLength) % trackLength;
  const baseSeg = findSegment(position);
  const basePct = (position % SEG_LEN) / SEG_LEN;
  const playerSeg = findSegment(playerZ);
  const playerPct = (playerZ % SEG_LEN) / SEG_LEN;
  const playerY = lerp(playerSeg.p1.world.y, playerSeg.p2.world.y, playerPct);
  const maxYStart = H;

  ctx.save();
  if (game.shake > 0) ctx.translate((rng() - 0.5) * game.shake, (rng() - 0.5) * game.shake);
  drawSky(playerSeg.curve * (player.speed / MAX_SPEED) * 0.016);

  // rivals grouped by segment for painter's-order drawing
  const kartsBySeg = new Map();
  for (const r of rivals) {
    const idx = findSegment(racerZ(r)).index;
    if (!kartsBySeg.has(idx)) kartsBySeg.set(idx, []);
    kartsBySeg.get(idx).push(r);
  }

  let x = 0, dx = -(baseSeg.curve * basePct);
  let maxY = maxYStart;
  const drawList = [];
  for (let n = 0; n < DRAW_DIST; n++) {
    const seg = segments[(baseSeg.index + n) % segments.length];
    seg.looped = seg.index < baseSeg.index;
    seg.fog = Math.pow(n / DRAW_DIST, 2.1);
    seg.clip = maxY;
    const camZ = position - (seg.looped ? trackLength : 0);
    project(seg.p1, player.x * ROAD_W - x, playerY + CAM_H, camZ);
    project(seg.p2, player.x * ROAD_W - x - dx, playerY + CAM_H, camZ);
    x += dx; dx += seg.curve;
    if (seg.p1.camera.z <= CAM_DEPTH || seg.p2.screen.y >= seg.p1.screen.y || seg.p2.screen.y >= maxY) continue;
    renderSegment(seg);
    if (seg.fog > 0.02) {
      ctx.fillStyle = `rgba(232,93,117,${(seg.fog * 0.72).toFixed(3)})`;
      ctx.fillRect(0, seg.p2.screen.y, W, seg.p1.screen.y - seg.p2.screen.y);
    }
    drawList.push(seg);
    maxY = seg.p1.screen.y;
  }
  // far to near: props, orbs, puddles, rival karts
  for (let i = drawList.length - 1; i >= 0; i--) {
    const seg = drawList[i];
    const scale = seg.p1.screen.scale;
    for (const spr of seg.sprites) {
      if (spr.type === 'gantry') { drawGantry(seg); continue; }
      const sx = seg.p1.screen.x + scale * spr.offset * ROAD_W * W / 2;
      const heights = { lantern: 3000, pine: 3600, crate: 1300, sign: 1700, lighthouse: 8200, boat: 2600 };
      const sh = scale * (heights[spr.type] || 2400) * H / 2;
      if (sx > -sh && sx < W + sh) drawSprite(spr.type, sx, seg.p1.screen.y, sh, spr);
    }
    for (const pud of seg.puddles) {
      const px = seg.p1.screen.x + scale * pud.offset * ROAD_W * W / 2;
      const pw = scale * 950 * W / 2;
      ctx.fillStyle = 'rgba(30,40,80,0.78)';
      ctx.beginPath(); ctx.ellipse(px, seg.p1.screen.y, pw, pw * 0.16, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,209,102,0.45)';
      ctx.beginPath(); ctx.ellipse(px - pw * 0.2, seg.p1.screen.y - pw * 0.03, pw * 0.4, pw * 0.05, 0, 0, Math.PI * 2); ctx.fill();
    }
    for (const orb of seg.items) {
      if (orb.taken > 0) continue;
      const ox = seg.p1.screen.x + scale * orb.offset * ROAD_W * W / 2;
      drawItemOrb(ox, seg.p1.screen.y, clamp(scale * 410 * W / 2, 3, 58), now / 1000);
    }
    const karts = kartsBySeg.get(seg.index);
    if (karts) {
      for (const r of karts) {
        const kx = seg.p1.screen.x + scale * r.x * ROAD_W * W / 2;
        const kw = clamp(scale * 830 * W / 2, 4, 330);
        drawKart(kx, seg.p1.screen.y + 2, kw, r.color, {
          number: rivals.indexOf(r) + 1, name: r.name,
          boost: r.boostT > 0, spin: r.spinT > 0 ? now / 1000 : 0,
          steer: clamp((r.lane - r.x) * 2, -1, 1),
        });
      }
    }
  }

  // player kart, big at the bottom of the screen
  const bounce = Math.sin(now / 55) * (player.speed / MAX_SPEED) * 2.4;
  const playerScreenX = W / 2 - player.steerVis * 26 + player.drift * -34;
  drawKart(playerScreenX, H - 14 + bounce, 312, player.color, {
    number: 7, steer: player.steerVis + player.drift * 0.55,
    boost: player.boostT > 0, shield: player.shieldT > 0,
    spin: player.spinT > 0 ? now / 1000 : 0,
  });
  // speed lines while boosting
  if (player.boostT > 0) {
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 14; i++) {
      const lx = rng() * W, ly = rng() * H;
      const len = 60 + rng() * 130;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + (lx - W / 2) * 0.16, ly + len * 0.32);
      ctx.stroke();
    }
  }
  for (const p of game.particles) {
    ctx.globalAlpha = 1 - p.t / p.life;
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x, p.y, p.size, p.size);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  drawHUD();
  if (game.state === 'title') drawTitle();
  if (game.state === 'countdown') drawCountdown();
  if (game.state === 'paused') drawPaused();
  if (game.state === 'finish') drawFinish();
}

function panel(x, y, w, h) {
  roundRect(x, y, w, h, 16, 'rgba(18,12,38,0.68)');
  ctx.strokeStyle = 'rgba(255,209,102,0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 16); ctx.stroke();
}

function drawHUD() {
  if (game.state === 'title') return;
  // lap + race clock, top left
  panel(22, 20, 252, 92);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffd166';
  ctx.font = '900 34px "Arial Black", sans-serif';
  ctx.fillText(`LAP ${player.lap}/${TOTAL_LAPS}`, 42, 62);
  ctx.fillStyle = '#fff';
  ctx.font = '700 21px "Segoe UI", sans-serif';
  ctx.fillText(`⏱ ${fmtTime(game.time)}`, 42, 94);
  const best = player.lapTimes.length ? Math.min(...player.lapTimes) : NaN;
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '600 16px "Segoe UI", sans-serif';
  ctx.fillText(`best ${fmtTime(best)}`, 158, 94);
  // position, top right
  panel(W - 274, 20, 252, 92);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#fff';
  ctx.font = '900 52px "Arial Black", sans-serif';
  ctx.fillText(ordinal(player.rank), W - 112, 78);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '700 22px "Segoe UI", sans-serif';
  ctx.fillText('/ 8', W - 44, 78);
  ctx.font = '600 15px "Segoe UI", sans-serif';
  const ahead = rivals.filter(r => r.progress > player.progress)
    .sort((a, b) => a.progress - b.progress)[0];
  ctx.fillText(ahead ? `chasing ${ahead.name}` : 'you lead the pack!', W - 44, 100);
  // item slot, bottom left
  panel(22, H - 158, 150, 136);
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = '700 15px "Segoe UI", sans-serif';
  ctx.fillText('ITEM · SPACE', 97, H - 128);
  if (player.item) {
    roundRect(52, H - 122, 90, 76, 14, player.item.color);
    ctx.font = '52px sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(player.item.icon, 97, H - 62);
    ctx.fillStyle = '#fff';
    ctx.font = '700 14px "Segoe UI", sans-serif';
    ctx.fillText(player.item.label, 97, H - 30);
  } else {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.setLineDash([6, 6]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(52, H - 118, 90, 82, 14); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '700 15px "Segoe UI", sans-serif';
    ctx.fillText('grab an orb', 97, H - 72);
  }
  drawMinimap(196, H - 158, 196, 136);
  // speedometer, bottom right
  const kmh = Math.round(player.speed / MAX_SPEED * 148);
  panel(W - 232, H - 158, 210, 136);
  ctx.textAlign = 'center';
  ctx.fillStyle = player.boostT > 0 ? '#ffd166' : '#fff';
  ctx.font = '900 58px "Arial Black", sans-serif';
  ctx.fillText(String(kmh), W - 127, H - 74);
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.font = '700 16px "Segoe UI", sans-serif';
  ctx.fillText('km/h', W - 127, H - 48);
  // boost meter
  roundRect(W - 202, H - 40, 150, 10, 5, 'rgba(255,255,255,0.18)');
  if (player.boostT > 0) roundRect(W - 202, H - 40, 150 * clamp(player.boostT / 2.6, 0, 1), 10, 5, '#ffb703');
  else if (player.driftCharge > 0) roundRect(W - 202, H - 40, 150 * clamp(player.driftCharge / 1.6, 0, 1), 10, 5, '#4cc9f0');
  // centre announcements
  if (game.messageT > 0 && game.message) {
    ctx.globalAlpha = clamp(game.messageT, 0, 1);
    ctx.font = '900 44px "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(18,12,38,0.85)';
    ctx.strokeText(game.message, W / 2, 168);
    ctx.fillStyle = '#ffd166';
    ctx.fillText(game.message, W / 2, 168);
    ctx.globalAlpha = 1;
  }
}

function drawMinimap(x, y, w, h) {
  panel(x, y, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = '700 14px "Segoe UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('HARBOR CIRCUIT', x + 16, y + 24);
  const mx = x + 18, my = y + 34, mw = w - 36, mh = h - 48;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 5; ctx.lineJoin = 'round';
  ctx.beginPath();
  minimapPts.forEach(([px, py], i) => {
    const sx = mx + px * mw, sy = my + py * mh;
    if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
  });
  ctx.closePath(); ctx.stroke();
  for (const r of allRacers()) {
    const [px, py] = minimapPoint(r.progress / trackLength);
    ctx.fillStyle = r.color;
    ctx.beginPath();
    ctx.arc(mx + px * mw, my + py * mh, r.isPlayer ? 6 : 4.5, 0, Math.PI * 2);
    ctx.fill();
    if (r.isPlayer) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(mx + px * mw, my + py * mh, 8, 0, Math.PI * 2); ctx.stroke();
    }
  }
}

function drawTitle() {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(20,8,44,0.55)');
  grad.addColorStop(0.55, 'rgba(20,8,44,0.08)');
  grad.addColorStop(1, 'rgba(20,8,44,0.72)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = '900 30px "Segoe UI", sans-serif';
  ctx.fillStyle = '#ffd166';
  ctx.fillText('🏮  FESTIVAL NIGHT AT THE HARBOUR  🏮', W / 2, 74);
  ctx.font = '900 96px "Arial Black", sans-serif';
  ctx.lineWidth = 14; ctx.strokeStyle = 'rgba(24,10,48,0.9)';
  ctx.strokeText('LANTERN HARBOR', W / 2, 168);
  const titleGrad = ctx.createLinearGradient(0, 90, 0, 180);
  titleGrad.addColorStop(0, '#fff3c4');
  titleGrad.addColorStop(0.55, '#ffb703');
  titleGrad.addColorStop(1, '#ff5d5d');
  ctx.fillStyle = titleGrad;
  ctx.fillText('LANTERN HARBOR', W / 2, 168);
  ctx.font = '900 64px "Arial Black", sans-serif';
  ctx.strokeText('KART GP', W / 2, 240);
  ctx.fillStyle = '#4cc9f0';
  ctx.fillText('KART GP', W / 2, 240);
  ctx.font = '700 23px "Segoe UI", sans-serif';
  ctx.fillStyle = '#fff';
  ctx.fillText('8 karts · 3 laps · item orbs · drift boosts — cross the line first!', W / 2, 286);
  // start button
  const pulse = 1 + Math.sin(performance.now() / 280) * 0.02;
  ctx.save();
  ctx.translate(W / 2, H - 108); ctx.scale(pulse, pulse);
  roundRect(-190, -38, 380, 76, 38, '#ff5d5d');
  ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.roundRect(-190, -38, 380, 76, 38); ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = '900 34px "Arial Black", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('▶  START RACE', 0, 2);
  ctx.restore();
  ctx.textBaseline = 'alphabetic';
  ctx.font = '600 19px "Segoe UI", sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fillText('↑/W accelerate · ←→/AD steer · Shift drift · Space item · P pause · M mute', W / 2, H - 34);
}

function drawCountdown() {
  const n = Math.ceil(game.countdown);
  ctx.textAlign = 'center';
  ctx.font = '700 26px "Segoe UI", sans-serif';
  ctx.fillStyle = '#fff';
  ctx.fillText('On the grid — rev with ↑, launch on GO!', W / 2, 62);
  if (n >= 1 && n <= 3) {
    const frac = game.countdown - Math.floor(game.countdown);
    const scale = 1 + (1 - frac) * 0.35;
    ctx.save();
    ctx.translate(W / 2, H * 0.42); ctx.scale(scale, scale);
    ctx.font = '900 170px "Arial Black", sans-serif';
    ctx.lineWidth = 18; ctx.strokeStyle = 'rgba(24,10,48,0.9)';
    ctx.strokeText(String(n), 0, 60);
    ctx.fillStyle = ['#ff5d5d', '#ffb703', '#80ed99'][3 - n];
    ctx.fillText(String(n), 0, 60);
    ctx.restore();
    // start lights
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < 4 - n ? '#ff5d5d' : 'rgba(255,255,255,0.25)';
      ctx.beginPath(); ctx.arc(W / 2 + (i - 1) * 56, 102, 19, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(18,12,38,0.8)'; ctx.lineWidth = 4; ctx.stroke();
    }
  }
}

function drawPaused() {
  ctx.fillStyle = 'rgba(16,8,36,0.62)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  ctx.font = '900 64px "Arial Black", sans-serif';
  ctx.fillText('PAUSED', W / 2, H / 2 - 10);
  ctx.font = '600 22px "Segoe UI", sans-serif';
  ctx.fillText('P or Esc to resume · R to restart', W / 2, H / 2 + 38);
}

function drawFinish() {
  ctx.fillStyle = 'rgba(16,8,36,0.55)';
  ctx.fillRect(0, 0, W, H);
  for (const c of game.confetti) {
    ctx.save();
    ctx.translate(c.x, c.y); ctx.rotate(c.rot);
    ctx.fillStyle = c.color;
    ctx.fillRect(-5, -3, 10, 6);
    ctx.restore();
  }
  ctx.textAlign = 'center';
  ctx.font = '900 72px "Arial Black", sans-serif';
  ctx.lineWidth = 12; ctx.strokeStyle = 'rgba(24,10,48,0.9)';
  const headline = player.rank === 1 ? '🏆 YOU WIN!' : `FINISHED ${ordinal(player.rank).toUpperCase()}`;
  ctx.strokeText(headline, W / 2, 108);
  ctx.fillStyle = player.rank === 1 ? '#ffd166' : '#fff';
  ctx.fillText(headline, W / 2, 108);
  ctx.font = '700 24px "Segoe UI", sans-serif';
  ctx.fillStyle = '#fff';
  const best = player.lapTimes.length ? Math.min(...player.lapTimes) : NaN;
  ctx.fillText(`Race time ${fmtTime(player.finishTime)} · best lap ${fmtTime(best)}`, W / 2, 148);
  // results board
  const bx = W / 2 - 300, by = 176, bw = 600, rowH = 47;
  panel(bx, by, bw, rowH * game.results.length + 18);
  game.results.forEach((r, i) => {
    const ry = by + 12 + i * rowH;
    if (r.isPlayer) roundRect(bx + 10, ry, bw - 20, rowH - 6, 12, 'rgba(0,194,168,0.35)');
    ctx.textAlign = 'left';
    ctx.font = '900 26px "Arial Black", sans-serif';
    ctx.fillStyle = ['#ffd166', '#e8e8f0', '#e0a370'][i] || 'rgba(255,255,255,0.8)';
    ctx.fillText(ordinal(i + 1), bx + 30, ry + 31);
    ctx.fillStyle = r.color;
    ctx.beginPath(); ctx.arc(bx + 118, ry + 21, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '700 25px "Segoe UI", sans-serif';
    ctx.fillText(r.isPlayer ? 'You' : r.name, bx + 146, ry + 31);
    ctx.textAlign = 'right';
    ctx.font = '600 23px "Segoe UI", sans-serif';
    ctx.fillText(fmtTime(r.time), bx + bw - 30, ry + 31);
  });
  ctx.textAlign = 'center';
  roundRect(W / 2 - 190, H - 92, 380, 62, 31, '#00c2a8');
  ctx.fillStyle = '#fff';
  ctx.font = '900 28px "Arial Black", sans-serif';
  ctx.fillText('↻  RACE AGAIN (R)', W / 2, H - 52);
}

// ---------- screenshot presets (?shot=race|grid|drift|finish) ----------
function applyShot(name) {
  game.frozen = true;
  if (name === 'grid') {
    game.state = 'countdown'; game.countdown = 2.4;
    announce('', 0);
  } else if (name === 'race' || name === 'drift') {
    game.state = 'race';
    const lapBase = trackLength; // lap 2
    player.progress = lapBase + GRID_BACK + (name === 'race' ? 15000 : 33500);
    player.lap = 2; game.time = 47.3;
    player.lapTimes = [21.8];
    player.speed = MAX_SPEED * (name === 'race' ? 1.18 : 0.94);
    player.x = name === 'race' ? -0.18 : 0.34;
    player.steerVis = name === 'race' ? 0.25 : -0.8;
    if (name === 'race') {
      player.boostT = 1.9; player.item = ITEMS[1]; player.shieldT = 6;
      announce('🏁 Lap 2 — Chili Turbo!', 9);
    } else {
      player.drift = -1; player.driftCharge = 1.2; player.item = ITEMS[0];
      announce('Drifting the lighthouse sweeper!', 9);
      for (let i = 0; i < 26; i++) burst(W / 2 + 90 + rng() * 130, H - 52 - rng() * 26, '#ffd166', 1, 60);
    }
    const gaps = [5200, 3400, 1900, -1500, -3300, -5600, -8200];
    rivals.forEach((r, i) => {
      r.progress = player.progress + gaps[i];
      r.x = [-0.4, 0.35, -0.05, 0.45, -0.5, 0.1, -0.3][i];
      r.lane = r.x; r.speed = MAX_SPEED * 0.92;
      r.boostT = i === 1 ? 1.2 : 0;
    });
    updateRanks();
  } else if (name === 'finish') {
    game.state = 'race';
    player.progress = finishProgress() + 400;
    player.lap = TOTAL_LAPS; game.time = 63.7;
    player.lapTimes = [21.8, 20.9, 20.6];
    player.speed = MAX_SPEED * 0.9;
    rivals.forEach((r, i) => {
      r.progress = player.progress - 2600 - i * 2400;
      r.x = [-0.4, 0.35, -0.05, 0.45, -0.5, 0.1, -0.3][i];
      r.lane = r.x; r.speed = MAX_SPEED * 0.88;
    });
    updateRanks();
    finishRace();
    game.state = 'finish';
    for (const c of game.confetti) c.y = rng() * H * 0.85;
  }
  render(performance.now());
}

// ---------- boot & main loop ----------
resetRace();
const shot = new URLSearchParams(location.search).get('shot');
if (shot) {
  applyShot(shot);
} else {
  let last = performance.now();
  const frame = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    render(now);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  canvas.focus();
}
