// Paints the battlefield. The ground is shaded pixel by pixel from the tile grid (soft, noisy borders, sun shadows,
// contact shade), then walls, sandbags, hedges and so on are drawn on top as vectors. The same routine paints the
// whole map at 8 px per metre, the sharper chunks used when zoomed in, and the small patches after an explosion,
// so everything always matches. Long jobs run in slices from update().
import { T } from '../data/tiles.js';
import { TAU, clamp, lerp } from '../core/math.js';
import { fbm, noise2 } from '../core/rng.js';
import { makeCanvas } from './pencil.js';
import { tone } from './sprites.js';

export const PPM = 8;                 // px per metre of the base painting
const FINE = 20;                      // px per metre of the close-up chunks
const CHUNK = 32;                     // metres
const SHARP = 13;                     // from this many device px per metre the close-up chunks are used
const MAX_FINE = 20;                  // close-up chunks kept in memory
const SPM = 4;                        // shadow map samples per metre
const MAX_DECALS = 420, MAX_TRACKS = 900;
const CELL = 16;                      // metres, the pieces in which the replay repaints the ground

// ---------- light ----------
// hour, tint (multiplied over the whole scene), shadow length per metre of height, shadow strength, night 0..1
const DAY = [
  [0, 96, 116, 172, 0.9, 0.42, 1], [4.6, 96, 116, 172, 0.9, 0.42, 1], [6, 178, 164, 188, 2, 0.4, 0.4], [7.4, 255, 224, 192, 1.8, 0.5, 0],
    [10, 255, 247, 234, 1.1, 0.53, 0],
  [13, 255, 254, 248, 0.85, 0.53, 0], [16.5, 255, 242, 220, 1.25, 0.53, 0], [18.6, 255, 212, 164, 1.9, 0.5, 0], [20, 208, 168, 172, 2, 0.4, 0.3],
    [21.4, 108, 124, 176, 1, 0.42, 0.9], [24, 96, 116, 172, 0.9, 0.42, 1],
];
export function daylight(hour = 12) {
  const h = ((hour % 24) + 24) % 24; let i = 0; while (i < DAY.length - 2 && DAY[i + 1][0] <= h) i++;
  const a = DAY[i], b = DAY[i + 1], t = clamp((h - a[0]) / (b[0] - a[0]), 0, 1), v = k => lerp(a[k], b[k], t);
  // The sun always stands in the upper half of the screen: relief lit from below reads inside out.
  let deg = lerp(132, 48, clamp((h - 6) / 13, 0, 1)); if (Math.abs(deg - 90) < 14) deg = deg > 90 ? 104 : 76;
  const an = deg * Math.PI / 180, tint = [v(1), v(2), v(3)].map(Math.round);
  return { x: Math.cos(an), y: Math.sin(an), len: v(4), shade: v(5), night: v(6), tint, css: `rgb(${tint.join(',')})` };
}

// The hour over a battle. While you command one the world clock runs at 0.4 of its pace, a fiftieth of an hour a second. A single mission has no
// campaign to keep up with, so there a minute is a minute and the night stays a night.
export const battleHour = (spec, time = 0) => (spec && spec.hour !== undefined ? spec.hour : 12) + time * (spec && spec.minutes ? 1 / 3600 : 0.02);

// ---------- palettes ----------
const LAND = {
  temperate: { lush: [84, 101, 50], mid: [108, 118, 64], dry: [140, 135, 84], soil: [124, 104, 76], soil2: [93, 76, 55], sand: [188, 169, 128],
    leaf: ['#4f6a34', '#5d7638', '#6d7f3c', '#48633a'], bush: ['#5b7338', '#6b7c3f'], wall: ['#c8bda3', '#a3705a', '#b9b1a0', '#cdb58c'],
    stone: '#a39d8c' },
  arid: { lush: [120, 122, 74], mid: [150, 140, 94], dry: [178, 160, 114], soil: [172, 145, 106], soil2: [138, 113, 80], sand: [206, 183, 138],
    leaf: ['#6f7a48', '#7d8450', '#667347', '#858a58'], bush: ['#7d8150', '#8d8a58'], wall: ['#d0b88f', '#c4a87e', '#d8c7a4', '#b99a74'],
    stone: '#b7a583' },
  boreal: { lush: [66, 84, 56], mid: [86, 97, 64], dry: [118, 114, 80], soil: [96, 83, 68], soil2: [70, 61, 51], sand: [166, 156, 130],
    leaf: ['#3c5640', '#466046', '#4d6644', '#37503f'], bush: ['#50694a', '#60714a'], wall: ['#8d5444', '#b4ab97', '#7c7f7a', '#a58f6e'],
    stone: '#8f8d85' },
};
const CROP = {
  wheat: { a: [178, 156, 98], b: [150, 128, 76], soil: [138, 116, 76], gap: 0.46, fill: 0.72 },
  maize: { a: [110, 128, 56], b: [70, 90, 40], soil: [104, 86, 60], gap: 0.8, fill: 0.62 },
  beet: { a: [98, 122, 60], b: [66, 86, 44], soil: [112, 92, 66], gap: 0.62, fill: 0.5 },
  plough: { a: [128, 106, 78], b: [88, 71, 52], soil: [106, 87, 63], gap: 0.7, fill: 0.5 },
  tall: { a: [128, 130, 76], b: [102, 108, 62], soil: [112, 112, 66], gap: 0.9, fill: 0.8 },
  hay: { a: [172, 158, 100], b: [142, 132, 80], soil: [126, 118, 72], gap: 2.2, fill: 0.8 },
};
const CROPS_BY = { temperate: ['wheat', 'maize', 'beet', 'wheat'], arid: ['hay', 'wheat'], boreal: ['beet', 'hay', 'maize'] };
const CONTAINER_COLORS = ['#7d4f3e', '#50677a', '#65724f', '#8d7d50', '#73736d', '#6b4a4a'];

// ---------- shared noise ----------
let SMOOTH = null, GRAIN = null;
function noiseTables() {
  if (SMOOTH) return;
  const n = 512; SMOOTH = new Float32Array(n * n); GRAIN = new Float32Array(n * n);
  let lo = 1, hi = 0, s = 12345;
  for (const [cells, amp] of [[32, 0.52], [64, 0.27], [128, 0.14], [256, 0.07]]) {
    const g = new Float32Array(cells * cells), k = n / cells;
    for (let i = 0; i < g.length; i++) { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9E3779B9 | 0; g[i] = ((s ^ (s >>> 13)) >>> 0) / 4294967296; }
    for (let y = 0; y < n; y++) {
      const gy = y / k, y0 = gy | 0, fy = gy - y0, v = fy * fy * (3 - 2 * fy), r0 = y0 * cells, r1 = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < n; x++) {
        const gx = x / k, x0 = gx | 0, fx = gx - x0, u = fx * fx * (3 - 2 * fx), x1 = (x0 + 1) % cells;
        SMOOTH[y * n + x] += amp * ((g[r0 + x0] * (1 - u) + g[r0 + x1] * u) * (1 - v) + (g[r1 + x0] * (1 - u) + g[r1 + x1] * u) * v);
      }
    }
  }
  for (let i = 0; i < n * n; i++) {
    if (SMOOTH[i] < lo) lo = SMOOTH[i]; if (SMOOTH[i] > hi) hi = SMOOTH[i]; s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9E3779B9 | 0;
    GRAIN[i] = ((s ^ (s >>> 13)) >>> 0) / 4294967296;
  }
  for (let i = 0; i < n * n; i++) SMOOTH[i] = (SMOOTH[i] - lo) / (hi - lo);
}
// Smooth tiling noise, 0..1, period 512 in both directions. Shared with the effects.
export function cloudNoise(x, y) { noiseTables(); return SMOOTH[((y | 0) & 511) << 9 | ((x | 0) & 511)]; }
const hash = (a, b = 0) => {
  let n = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};

// ---------- small painted sprites ----------
// A clump of leaves seen from above: a few overlapping domes, lit from the sun, with ragged edges.
function leafSprite(px, seed, color, light, style) {
  const cv = makeCanvas(px, px), g = cv.getContext('2d'), im = g.createImageData(px, px), d = im.data, H = new Float32Array(px * px),
    A = new Float32Array(px * px);
  const blobs = [], n = style === 'bush' ? 6 : 11, R = px / 2;
  for (let i = 0; i < n; i++) {
    const a = hash(seed, i) * TAU, q = Math.sqrt(hash(seed, i + 40)) * 0.56, r = 0.3 + hash(seed, i + 80) * 0.18;
    blobs.push(Math.cos(a) * q, Math.sin(a) * q, r, 0.55 + hash(seed, i + 120) * 0.45);
  }
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const u = (x + 0.5 - R) / R, v = (y + 0.5 - R) / R, dd = Math.hypot(u, v); if (dd >= 1) continue;
    const m = SMOOTH[(((v + 1) * 90 + seed * 37) & 511) << 9 | (((u + 1) * 90 + seed * 91) & 511)],
      f = GRAIN[(((v + 1) * 46 + seed * 7) & 511) << 9 | (((u + 1) * 46 + seed * 13) & 511)];
    let h = 0, a = 0;
    if (style === 'conifer') {
      const an = Math.atan2(v, u), spoke = Math.abs(Math.sin(an * 6.5 + seed)), edge = 0.7 + 0.24 * spoke + (m - 0.5) * 0.12;
      a = clamp((edge - dd) * 9, 0, 1); h = (1 - dd) * 1.25 + spoke * 0.16 * dd + (Math.sin(dd * 17) * 0.05);
    } else {
      for (let i = 0; i < blobs.length; i += 4) {
        const q = ((u - blobs[i]) ** 2 + (v - blobs[i + 1]) ** 2) / (blobs[i + 2] ** 2);
        if (q < 1) { const e = Math.sqrt(1 - q); h = Math.max(h, e * blobs[i + 3] * 0.5 + (1 - dd * dd) * 0.42); a = Math.max(a, e); }
      }
      a = clamp((a - 0.18 - (m - 0.5) * 0.5) * 5, 0, 1);
    }
    H[y * px + x] = h + (m - 0.5) * 0.2 + (f - 0.5) * 0.07; A[y * px + x] = a;
  }
  const c = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const i = y * px + x; if (A[i] <= 0) continue;
    const gx = (H[i + (x < px - 1 ? 1 : 0)] - H[i - (x > 0 ? 1 : 0)]) * px * 0.11,
      gy = (H[i + (y < px - 1 ? px : 0)] - H[i - (y > 0 ? px : 0)]) * px * 0.11;
    const l = clamp(0.74 + (gx * light.x + gy * light.y) * 0.5 + (H[i] - 0.45) * 0.52 + (GRAIN[(i * 7) & 262143] - 0.5) * 0.1, 0.3, 1.62),
      warm = l > 1 ? (l - 1) * 34 : 0, k = i * 4;
    d[k] = c[0] * l + warm; d[k + 1] = c[1] * l + warm * 0.8; d[k + 2] = c[2] * l * 0.96; d[k + 3] = A[i] * 255;
  }
  g.putImageData(im, 0, 0); return cv;
}
function palmSprite(px, seed, light) {
  const cv = makeCanvas(px, px), g = cv.getContext('2d'), R = px / 2; g.translate(R, R); g.lineCap = 'round';
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 11; i++) {
    const a = i / 11 * TAU + hash(seed, i) * 0.4, l = R * (0.72 + 0.24 * hash(seed, i + 30)), lit = -(Math.cos(a) * light.x + Math.sin(a) * light.y);
    g.save(); g.rotate(a); g.strokeStyle = pass ? tone('#7f8a4a', 0.95 + lit * 0.25) : '#46502c'; g.lineWidth = pass ? R * 0.035 : R * 0.07;
    g.beginPath();
    for (let k = 2; k < 13; k++) {
      const t = k / 13, x = l * t, bend = Math.sin(t * 2.2) * R * 0.06, s = R * 0.2 * Math.sin(t * 2.9) + R * 0.03; g.moveTo(x, bend);
      g.lineTo(x + s * 0.7, bend - s); g.moveTo(x, bend); g.lineTo(x + s * 0.7, bend + s);
    }
    g.stroke(); g.restore();
  }
  g.fillStyle = '#5a4a30'; g.beginPath(); g.arc(0, 0, R * 0.08, 0, TAU); g.fill(); return cv;
}
function scorchSprite(px, seed) {
  const cv = makeCanvas(px, px), g = cv.getContext('2d'), im = g.createImageData(px, px), d = im.data, R = px / 2;
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const u = (x + 0.5 - R) / R, v = (y + 0.5 - R) / R, r = Math.hypot(u, v), a = Math.atan2(v, u);
    const ray = SMOOTH[((a * 27 + seed * 50) & 511) << 9 | ((r * 14 + seed * 17) & 511)],
      m = SMOOTH[(((v + 1) * 60 + seed * 31) & 511) << 9 | (((u + 1) * 60) & 511)];
    const q = clamp(1 - r * (0.92 + (0.55 - ray) * 0.95), 0, 1), k = (y * px + x) * 4;
    d[k] = 26; d[k + 1] = 23; d[k + 2] = 19; d[k + 3] = 255 * clamp(q * 1.55, 0, 0.82) * (0.62 + m * 0.5) * clamp((1 - r) * 5, 0, 1);
  }
  g.putImageData(im, 0, 0); return cv;
}
// A shell hole: a bowl that is dark on the side of the sun and lit on the other, a raised rim, and thrown-out earth in short
// rays. The hole itself has radius 1, the picture reaches to PIT times that.
const PIT = 2.1;
function craterSprite(px, seed, light, pit, earth) {
  const cv = makeCanvas(px, px), g = cv.getContext('2d'), im = g.createImageData(px, px), d = im.data, R = px / 2,
    around = (c, s, k, o) => SMOOTH[((s * k + 200 + seed * 31 + o) & 511) << 9 | ((c * k + 200 + seed * 57) & 511)];
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const u = (x + 0.5 - R) / R * PIT, v = (y + 0.5 - R) / R * PIT, q = Math.hypot(u, v) || 0.001, c = u / q, s = v / q; if (q > PIT) continue;
    const r = q * (1 + (around(c, s, 24, 0) - 0.5) * 0.34 + (around(c, s, 92, 30) - 0.5) * 0.2),
      m = SMOOTH[((y * 1.7 + seed * 40) & 511) << 9 | ((x * 1.7) & 511)],
      f = GRAIN[((y + seed * 11) & 511) << 9 | (x & 511)], k = (y * px + x) * 4;
    const rim = 0.2 * Math.exp(-(((r - 1.08) / 0.2) ** 2)), slope = (r < 1 ? 1.25 * r * r : 0) - rim * 2 * (r - 1.08) / 0.04,
      l = clamp(1 + slope * (c * light.x + s * light.y) * 0.44, 0.5, 1.42), t = clamp((1.15 - r) / 0.55, 0, 1), far = (r - 1.15) / 0.9,
      ray = around(c, s, 104, 90),
      dark = l * (0.78 + m * 0.34 + f * 0.13) * (1 - 0.2 * t) * (r < 0.5 ? 1 - 0.3 * (1 - r / 0.5) : 1) * (r > 1.15 && ray < 0.52 ? 0.72 : 1);
    for (let i = 0; i < 3; i++) d[k + i] = Math.min(255, (earth[i] + (pit[i] - earth[i]) * t) * dark);
    const thrown = clamp((Math.abs(ray - 0.5) * 2.6 + 0.35 - far * 1.15 + (m - 0.5) * 0.9) * 1.3, 0, 1) * 0.72 * clamp(1.1 - far, 0, 1);
    d[k + 3] = 255 * clamp((PIT - q) * 6, 0, 1) * (r < 1.15 ? 0.94 : thrown);
  }
  g.putImageData(im, 0, 0); return cv;
}

const HARD = { ROAD: 1, PAVE: 2, CONC: 3, WATER: 4, BRIDGE: 5 };
const HARD_OF = { [T.ROAD]: 1, [T.PAVEMENT]: 2, [T.CONCRETE]: 3, [T.WATER]: 4, [T.BRIDGE]: 5 };
const SOFT = { GRASS: 0, DIRT: 1, SAND: 2, CROPS: 3 };
const SOFT_OF = { [T.GRASS]: 0, [T.DIRT]: 1, [T.SAND]: 2, [T.CROPS]: 3 };
const PLANT = new Set([T.TREE, T.BUSH, T.HEDGE]);
const WALLISH = new Set([T.WALL, T.WINDOW, T.DOOR, T.BREACH]);
const RUIN = new Set([T.RUBBLE, T.CRATER, T.BREACH]);
const DUG = new Set([T.CRATER, T.TRENCH]);
const F_HARD = 1, F_IN = 2, F_CRATER = 4, F_RUBBLE = 8, F_SOFTMIX = 16, F_SPOIL = 32;

// The mark of a shell on open ground, r metres wide at the hole.
export const craterMark = (x, y, r, hard, t) => ({ kind: 'crater', x, y, r: r * PIT, hard, t });

// What gets thrown up when something hits this tile.
export function dustAt(map, x, y) {
  const t = map.tile(x, y);
  if (t === T.WATER) return { color: '214,226,228', hard: false, water: true };
  if (t === T.WALL || t === T.WINDOW || t === T.RUBBLE || t === T.LOWWALL || t === T.BREACH || t === T.TEETH) return { color: '196,186,166', hard: true };
  if (t === T.CONTAINER || t === T.WRECK) return { color: '150,146,138', hard: true, metal: true };
  if (t === T.ROAD || t === T.PAVEMENT || t === T.CONCRETE || t === T.BRIDGE || t === T.FLOOR || t === T.DOOR)
    return { color: '172,167,156', hard: true };
  if (t === T.SAND) return { color: '206,188,150', hard: false };
  return { color: map.biome === 'arid' ? '194,170,130' : map.biome === 'boreal' ? '128,114,96' : '152,132,102', hard: false };
}

// The tiles a battlefield began with, for everybody who has to paint it without giving away what happened since.
const opening = new WeakMap();
export function keepOpening(map) { let t = opening.get(map); if (!t) opening.set(map, t = map.tiles.slice()); return t; }
export const openingTiles = map => opening.get(map) || map.tiles;

export class Terrain {
  // canSee(x, y): when given, damage is only painted once somebody can see the spot. isHull(x, y): true where a tile
  // became a wreck because a vehicle died there; its sprite is drawn by the battle view instead. tiles: the ground as
  // the battle began, for a painting that is made later.
  constructor(map, spec = {}, { canSee = null, isHull = null, tiles = null } = {}) {
    noiseTables(); this.canSee = canSee; this.isHull = isHull; this.hidden = new Set();
    this.first = tiles || map.tiles.slice(); this.early = new Map();   // changes from before the painting was made that we can see
    if (tiles) for (let i = 0; i < tiles.length; i++) {
      if (map.tiles[i] === tiles[i]) continue;
      if (!canSee || canSee(i % map.w + 0.5, ((i / map.w) | 0) + 0.5)) this.early.set(i, map.tiles[i]); else this.hidden.add(i);
    }
    this.clock = Infinity; this.goal = null; this.unlit = new Set(); this.redo = new Set();   // for the replay
    this.map = map; this.w = map.w; this.h = map.h; this.kind = map.kind || spec.kind || 'village';
    this.biome = LAND[map.biome] ? map.biome : LAND[spec.biome] ? spec.biome : 'temperate';
    this.seed = (map.seed || spec.seed || 1) | 0; this.light = daylight(spec.hour === undefined ? 12 : spec.hour);
    this.pal = LAND[this.biome]; this.decals = []; this.tracks = []; this.fine = new Map(); this.jobs = []; this.ready = false; this.progress = 0;
    this.frame = 0;
    this.offX = (hash(this.seed, 1) * 512) | 0; this.offY = (hash(this.seed, 2) * 512) | 0;
    this.sprites = new Map(); this.roofs = new Map(); this.openness = new Map(); this.disposed = false;
    this.preview = null; this.base = null; this.top = null; this.build = this.buildAll();
    this.rough = false; // true once there is a painting of the whole field to show, however coarse
  }
  dispose() {
    this.disposed = true;
    for (const c of [this.preview, this.base, this.top, this.half, this.quarter, this.topHalf, this.topQuarter,
      ...[...this.fine.values()].map(f => f.cv), ...[...this.roofs.values()].flatMap(r => [r.cv, r.fine])])
      if (c) { c.width = 1; c.height = 1; }
    this.fine.clear(); this.roofs.clear(); this.sprites.clear(); this.jobs = [];
    this.base = this.top = this.half = this.quarter = this.topHalf = this.topQuarter = null; this.ready = this.rough = false;
  }

  // ---------- building the painting ----------
  *buildAll() {
    const { w, h } = this;
    this.makePreview(); yield;
    yield* this.readTiles(); yield; yield* this.findParts(); yield; this.findTrenches(); yield;
    this.soft0 = this.soft.slice(); this.hard0 = this.hard.slice(); this.trees0 = new Map(this.trees);   // the way back, for the replay
    this.refind([...this.early].reduce((found, [i, t]) => found | this.turn(i, t), 0)); yield;
    for (let y = 0; y < h; y += 48) { this.blur(0, y, w, Math.min(h, y + 48)); yield; }
    this.waterDepth(); yield;
    yield* this.traceRoads(); yield;
    for (let y = 0; y < h; y += 48) { this.heights(0, y, w, Math.min(h, y + 48)); yield; }
    for (let y = 0; y < h; y += 24) { this.shadows(0, y, w, Math.min(h, y + 24)); yield; }
    this.base = makeCanvas(w * PPM, h * PPM); this.g = this.base.getContext('2d');
    this.half = makeCanvas(w * 4, h * 4); this.quarter = makeCanvas(w * 2, h * 2); yield;
    this.top = makeCanvas(w * PPM, h * PPM); this.topG = this.top.getContext('2d');
    this.topHalf = makeCanvas(w * 4, h * 4); this.topQuarter = makeCanvas(w * 2, h * 2); yield;
    this.g.fillStyle = `rgb(${this.pal.mid.join(',')})`; this.g.fillRect(0, 0, w * PPM, h * PPM);
    // First the whole field at a quarter of the detail: a true picture within a second, also of a large one. In bands, so that no frame waits for it.
    const rough = this.quarter.getContext('2d'), crowns = this.topQuarter.getContext('2d'), blow = (from, to, ppm, y, n) => { const g = to.getContext('2d'); g.imageSmoothingEnabled = true; g.drawImage(from, 0, y * 2, w * 2, n * 2, 0, y * ppm, w * ppm, n * ppm); };
    for (let y = 0; y < h; y += CHUNK) {
      const n = Math.min(CHUNK, h - y); yield* this.paint(rough, 0, y, w, y + n, 2, 0, y * 2); yield; this.paintTrees(0, y, w, y + n, crowns, 2); yield;
      blow(this.quarter, this.half, 4, y, n); blow(this.topQuarter, this.topHalf, 4, y, n); blow(this.quarter, this.base, PPM, y, n); yield; blow(this.topQuarter, this.top, PPM, y, n); yield;
    }
    this.rough = true;
    // Then properly, roofs and all, piece by piece from where the player is looking.
    const left = []; for (let y = 0; y < h; y += CHUNK) for (let x = 0; x < w; x += CHUNK) left.push({ x, y, x1: Math.min(w, x + CHUNK), y1: Math.min(h, y + CHUNK) });
    for (const all = left.length; left.length;) {
      const e = this.eye || { x: w / 2, y: h / 2 }, far = c => (c.x + CHUNK / 2 - e.x) ** 2 + ((c.y + CHUNK / 2 - e.y) * 1.3) ** 2; let k = 0; for (let i = 1; i < left.length; i++) if (far(left[i]) < far(left[k])) k = i;
      const { x, y, x1, y1 } = left.splice(k, 1)[0]; yield* this.paint(this.g, x, y, x1, y1, PPM, x * PPM, y * PPM);
      this.paintTrees(x, y, x1, y1); this.mips(x, y, x1, y1); this.progress = 1 - left.length / all; yield;
      for (const b of this.map.buildings) if (b.x + b.w / 2 >= x && b.x + b.w / 2 < x1 && b.y + b.h / 2 >= y && b.y + b.h / 2 < y1) { yield* this.roofJob(this.roofOf(b), false); yield; }
    }
    // ready before they are needed
    for (let v = 0; v < 3; v++) { this.scorch(v); this.pit(v, false); yield; this.pit(v, true); yield; }
    for (let v = 0; v < 10; v++) { this.leaf(v < 6 ? 'tree' : 'bush', v < 6 ? v : v - 6, 112); yield; }
    this.ready = true;
  }
  // Shown for the first few frames: one pixel per metre, blurred by the scaling.
  makePreview() {
    const { w, h, map, pal } = this, tiles = this.first; this.preview = makeCanvas(w, h);
    const g = this.preview.getContext('2d'), im = g.createImageData(w, h), flat = { [T.GRASS]: pal.mid, [T.DIRT]: pal.soil, [T.SAND]: pal.sand,
      [T.ROAD]: [112, 110, 104], [T.PAVEMENT]: [150, 146, 136], [T.CONCRETE]: [146, 144, 136], [T.WATER]: [72, 92, 96], [T.BRIDGE]: [150, 144, 130],
      [T.CROPS]: [150, 138, 80], [T.TREE]: pal.lush.map(v => v * 0.7), [T.BUSH]: pal.lush, [T.HEDGE]: pal.lush.map(v => v * 0.8) };
    for (let i = 0; i < w * h; i++) {
      const c = map.building[i] >= 0 ? [128, 108, 92] : flat[this.early.get(i) ?? tiles[i]] || pal.mid;
      im.data[i * 4] = c[0]; im.data[i * 4 + 1] = c[1]; im.data[i * 4 + 2] = c[2]; im.data[i * 4 + 3] = 255;
    }
    g.putImageData(im, 0, 0);
  }

  // ---------- reading the grid ----------
  *readTiles() {
    const { w, h, map } = this, n = w * h, tiles = this.first;
    this.soft = new Uint8Array(n).fill(255); this.hard = new Uint8Array(n).fill(255); this.inside = new Float32Array(n);
    this.known = new Uint8Array(tiles);     // the tiles as painted: damage nobody has seen yet is missing here
    this.floorTile = new Uint8Array(n);     // 1 = room floor when the battle began
    const natural = this.biome === 'arid' ? SOFT.SAND : SOFT.GRASS;
    for (let i = 0; i < n; i++) {
      const t = tiles[i], b = map.building[i];
      if (SOFT_OF[t] !== undefined) { this.soft[i] = SOFT_OF[t]; this.hard[i] = 0; } else if (HARD_OF[t]) this.hard[i] = HARD_OF[t];
      else if (PLANT.has(t) && b < 0) this.hard[i] = 0;
      if (b >= 0) {
        const wall = WALLISH.has(t); this.inside[i] = wall ? 0.5 : 1; this.floorTile[i] = wall ? 0 : 1; this.hard[i] = 255; this.soft[i] = 255;
      }
      else if (t === T.FLOOR) { this.inside[i] = 1; this.floorTile[i] = 1; }
    }
    // Things that stand on the ground take the ground of their nearest neighbour.
    this.spread(this.soft, natural); this.spread(this.hard, 0); yield;
    this.W = [null]; for (let k = 1; k <= 5; k++) this.W.push(new Float32Array(n));
    this.crater = new Float32Array(n); this.spoil = new Float32Array(n); this.rubble = new Float32Array(n); this.flags = new Uint8Array(n);
    this.waterD = new Float32Array(n);
    this.lush = new Float32Array(n); this.bare = new Float32Array(n); this.hill = new Float32Array(n);
    const s = this.seed & 0xffff, H = new Float32Array(n);
    for (let y = 0; y < h; y++, y % 24 || (yield)) for (let x = 0; x < w; x++) {
      const i = y * w + x; this.lush[i] = clamp((fbm(x / 38, y / 38, s, 3) - 0.5) * 2.3 + 0.5, 0, 1);
      this.bare[i] = noise2(x / 15, y / 15, s + 9) * 0.7 + noise2(x / 6, y / 6, s + 11) * 0.3; H[i] = fbm(x / 26, y / 26, s + 5, 3);
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, gx = H[y * w + Math.min(w - 1, x + 1)] - H[y * w + Math.max(0, x - 1)],
        gy = H[Math.min(h - 1, y + 1) * w + x] - H[Math.max(0, y - 1) * w + x];
      this.hill[i] = clamp((gx * this.light.x + gy * this.light.y) * 2.6, -0.14, 0.14);
    }
    yield; this.furrows();
  }
  spread(a, fallback) {
    const { w, h } = this, q = []; for (let i = 0; i < a.length; i++) if (a[i] !== 255) q.push(i);
    if (!q.length) { a.fill(fallback); return; }
    for (let k = 0; k < q.length; k++) {
      const i = q[k], x = i % w, y = (i / w) | 0;
      if (x > 0 && a[i - 1] === 255) { a[i - 1] = a[i]; q.push(i - 1); } if (x < w - 1 && a[i + 1] === 255) { a[i + 1] = a[i]; q.push(i + 1); }
      if (y > 0 && a[i - w] === 255) { a[i - w] = a[i]; q.push(i - w); } if (y < h - 1 && a[i + w] === 255) { a[i + w] = a[i]; q.push(i + w); }
    }
  }
  // Softened coverage of each hard surface, craters and rubble, plus flags that let the pixel loop skip work.
  blur(x0, y0, x1, y1) {
    const { w, h, hard, W, map } = this;
    x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(w, x1 + 1); y1 = Math.min(h, y1 + 1);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * w + x; for (let k = 1; k <= 5; k++) W[k][i] = 0; let cr = 0, rb = 0, sp = 0;
      for (let j = -1; j <= 1; j++) for (let m = -1; m <= 1; m++) {
        const q = clamp(y + j, 0, h - 1) * w + clamp(x + m, 0, w - 1), wt = (j ? 0.2 : 0.6) * (m ? 0.2 : 0.6), c = hard[q]; if (c) W[c][i] += wt;
        const wt2 = (j ? 0.25 : 0.5) * (m ? 0.25 : 0.5), t = this.known[q];
        if (DUG.has(t)) { if (this.dug[q]) sp += wt2; else cr += wt2; } else if (t === T.RUBBLE) rb += wt2;
        else if (t === T.BREACH) rb += wt2 * 0.7;
      }
      this.crater[i] = cr; this.rubble[i] = rb; this.spoil[i] = sp;
    }
    for (let y = Math.max(0, y0 - 1); y < y1; y++) for (let x = Math.max(0, x0 - 1); x < x1; x++) {
      const i = y * w + x, r = x < w - 1 ? 1 : 0, d = y < h - 1 ? w : 0; let f = 0;
      const c0 = hard[i], s0 = this.soft[i]; let pure = true, softPure = true;
      for (let j = -1; j <= 2 && pure; j++)
        for (let m = -1; m <= 2; m++) if (hard[clamp(y + j, 0, h - 1) * w + clamp(x + m, 0, w - 1)] !== c0) { pure = false; break; }
      for (let j = -1; j <= 2 && softPure; j++)
        for (let m = -1; m <= 2; m++) if (this.soft[clamp(y + j, 0, h - 1) * w + clamp(x + m, 0, w - 1)] !== s0) { softPure = false; break; }
      if (!pure) f |= F_HARD; if (!softPure) f |= F_SOFTMIX;
      if (this.inside[i] || this.inside[i + r] || this.inside[i + d] || this.inside[i + r + d]) f |= F_IN;
      if (this.crater[i] || this.crater[i + r] || this.crater[i + d] || this.crater[i + r + d]) f |= F_CRATER;
      if (this.spoil[i] || this.spoil[i + r] || this.spoil[i + d] || this.spoil[i + r + d]) f |= F_SPOIL;
      if (this.rubble[i] || this.rubble[i + r] || this.rubble[i + d] || this.rubble[i + r + d]) f |= F_RUBBLE;
      this.flags[i] = f;
    }
  }
  // Broad bare earth in open country is a ploughed field: give it furrows. Yards and tracks are too narrow to qualify.
  furrows() {
    if (this.kind === 'urban' || this.kind === 'industrial') return;
    const { w, h, soft, hard, known } = this, R = 5, need = Math.round((2 * R + 1) ** 2 * 0.9), sum = new Int32Array((w + 1) * (h + 1)),
      core = new Uint8Array(w * h);
    const bare = i => soft[i] === SOFT.DIRT && !hard[i] && !this.inside[i] && !DUG.has(known[i]) && known[i] !== T.HEDGE;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + sum[(y + 1) * (w + 1) + x] - sum[y * (w + 1) + x] + (bare(y * w + x) ? 1 : 0);
    for (let y = R; y < h - R; y++)
      for (let x = R; x < w - R; x++) {
        const a = (y - R) * (w + 1), b = (y + R + 1) * (w + 1);
        if (sum[b + x + R + 1] - sum[b + x - R] - sum[a + x + R + 1] + sum[a + x - R] >= need) core[y * w + x] = 1;
      }
    for (const c of this.groups(i => core[i])) {
      if (c.tiles.length < 420) continue;
      for (const i of c.tiles) {
        const x = i % w, y = (i / w) | 0;
        for (let j = -R; j <= R; j++)
          for (let m = -R; m <= R; m++) { const q = (y + j) * w + x + m; if (bare(q) || (known[q] === T.GRASS && !hard[q])) soft[q] = SOFT.CROPS; }
      }
    }
  }
  waterDepth() {
    const { w, h, hard, waterD: D } = this, wet = c => c === HARD.WATER || c === HARD.BRIDGE;
    for (let i = 0; i < D.length; i++) D[i] = wet(hard[i]) ? 9 : 0;
    const g = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 9 : D[y * w + x]);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x; if (D[i]) D[i] = Math.min(D[i], g(x - 1, y) + 1, g(x, y - 1) + 1, g(x - 1, y - 1) + 1.4, g(x + 1, y - 1) + 1.4);
      }
    for (let y = h - 1; y >= 0; y--)
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x; if (D[i]) D[i] = Math.min(D[i], g(x + 1, y) + 1, g(x, y + 1) + 1, g(x + 1, y + 1) + 1.4, g(x - 1, y + 1) + 1.4);
      }
  }
  groups(match, limit = Infinity) {
    const { w, h } = this, seen = new Uint8Array(w * h), out = [];
    for (let i = 0; i < w * h; i++) {
      if (seen[i] || !match(i)) continue;
      const q = [i]; seen[i] = 1; const c = { tiles: q, x0: w, y0: h, x1: 0, y1: 0, id: out.length, first: i };
      for (let k = 0; k < q.length && k < limit; k++) {
        const j = q[k], x = j % w, y = (j / w) | 0; c.x0 = Math.min(c.x0, x); c.y0 = Math.min(c.y0, y); c.x1 = Math.max(c.x1, x + 1);
        c.y1 = Math.max(c.y1, y + 1);
        for (const m of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1])
          if (m >= 0 && !seen[m] && match(m, j)) { seen[m] = 1; q.push(m); }
      }
      out.push(c);
    }
    return out;
  }
  // Fields, rooms, furniture, trees, containers and wrecks: things larger than one tile.
  *findParts() {
    const { w, h, map } = this, t = this.known, n = w * h;
    this.fieldOf = new Uint8Array(n); this.fields = [null];
    const names = CROPS_BY[this.biome];
    const strips = this.groups(i => this.soft[i] === SOFT.CROPS), of = new Int32Array(n).fill(-1), up = strips.map((_, i) => i),
      top = i => { while (up[i] !== i) i = up[i]; return i; };
    strips.forEach((c, k) => {                                                  // principal axis of the strip
      let mx = 0, my = 0, xx = 0, yy = 0, xy = 0; const m = c.tiles.length;
      for (const i of c.tiles) { of[i] = k; mx += i % w; my += (i / w) | 0; } mx /= m; my /= m;
      for (const i of c.tiles) { const a = i % w - mx, b = ((i / w) | 0) - my; xx += a * a; yy += b * b; xy += a * b; }
      c.a = Math.atan2(2 * xy, xx - yy) / 2; c.sure = Math.hypot(xx - yy, 2 * xy) / (xx + yy + 1);
      c.ploughed = c.tiles.filter(i => t[i] === T.DIRT).length * 2 > m;
    });
    yield;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = of[y * w + x]; if (k < 0) continue;
      for (const [a, b] of [[2, 0], [3, 0], [0, 2], [0, 3], [2, 2], [-2, 2]]) {
        const X = x + a, Y = y + b, q = X >= 0 && X < w && Y < h ? of[Y * w + X] : -1;
        if (q < 0 || q === k) continue; const A = strips[k], B = strips[q], d = Math.abs(Math.sin(A.a - B.a));
        if (A.ploughed === B.ploughed && (d < 0.12 || A.sure < 0.6 || B.sure < 0.6)) up[top(k)] = top(q);
      }
    }
    yield; const whole = new Map(); strips.forEach((c, k) => { const r = top(k); if (!whole.has(r)) whole.set(r, []); whole.get(r).push(c); });
    for (const list of whole.values()) {
      const lead = list.reduce((p, q) => (q.tiles.length * (0.2 + q.sure) > p.tiles.length * (0.2 + p.sure) ? q : p)),
        size = list.reduce((m, q) => m + q.tiles.length, 0), r = hash(lead.first, this.seed), a = lead.a + Math.PI / 2,
        k = this.fields.length < 255 ? this.fields.length : 1;
      const crop = lead.ploughed ? 'plough' : size < 60 || lead.tiles.length < 40 ? 'tall' : names[(r * names.length) | 0];
      if (k === this.fields.length) this.fields.push({ c: Math.cos(a), s: Math.sin(a), ...CROP[crop] });
      for (const c of list) for (const i of c.tiles) this.fieldOf[i] = k;
    }
    yield; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {                  // rows run on under hedges and into the soft edge
      const i = y * w + x; if (this.fieldOf[i]) continue;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
        const X = x + a, Y = y + b;
        if (X >= 0 && Y >= 0 && X < w && Y < h && this.soft[Y * w + X] === SOFT.CROPS && this.fieldOf[Y * w + X]) {
          this.fieldOf[i] = this.fieldOf[Y * w + X]; break;
        }
      }
    }
    // Tractor lines are one tile of bare earth: take them into the field, the shader draws proper wheel marks instead.
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x; if (this.soft[i] !== SOFT.DIRT || this.hard[i] || this.inside[i]) continue;
      for (const d of [1, w, w + 1, w - 1]) {
        const a = this.soft[i - d] === SOFT.CROPS ? this.fieldOf[i - d] : this.fieldOf[i - 2 * d],
          b = this.soft[i + d] === SOFT.CROPS ? this.fieldOf[i + d] : this.fieldOf[i + 2 * d];
        if (a && a === b) { this.soft[i] = SOFT.CROPS; this.fieldOf[i] = a; break; }
      }
    }
    yield; this.room = new Uint8Array(n); this.rooms = [null]; this.furniture = []; let done = 0;
    for (const c of this.groups((i, from) => this.floorTile[i] && (from === undefined || map.building[i] === map.building[from]))) {
      const r = hash(c.first, 3), area = c.tiles.length, big = area > 90 || this.kind === 'industrial' || this.kind === 'airfield';
      const style = big ? (r < 0.75 ? 2 : 1) : r < 0.55 ? 0 : r < 0.8 ? 1 : 2,
        k = this.rooms.length < 255 ? this.rooms.length : 1 + (this.rooms.length % 200);
      if (k === this.rooms.length) this.rooms.push({ style, along: c.x1 - c.x0 > c.y1 - c.y0, tone: 0.9 + hash(c.first, 4) * 0.2 });
      for (const i of c.tiles) this.room[i] = k;
      this.furnish(c, big); if (++done % 80 === 0) yield;
    }
    for (let k = 0; k < 2; k++) {
      const src = this.room.slice();
      for (let i = 0; i < n; i++)
        if (!src[i] && this.inside[i]) this.room[i] = src[i - 1] || src[i + 1] || src[i - w] || src[i + w] || src[i - w - 1] || src[i + w + 1] || 0;
    }
    yield; this.trees = new Map(); for (let i = 0; i < n; i++) if (t[i] === T.TREE) this.plant(i);
    yield; this.findBoxes(); yield; this.findFences(); yield; this.findStones();
  }
  // Holes that were there before the battle. Round ones are old shell holes, all the others were dug: those get a clean line.
  findTrenches() {
    const { w, known: t } = this; this.dug = new Uint8Array(w * this.h); this.pits = []; this.trenches = [];
    for (const c of this.groups(i => t[i] === T.CRATER)) {
      const n = c.tiles.length, W = c.x1 - c.x0, H = c.y1 - c.y0; if (n < 4) continue; for (const i of c.tiles) this.dug[i] = 1;
      if (n > W * H * 0.5 && Math.max(W, H) <= Math.max(3, Math.min(W, H) * 1.8)) {
        const mid = f => c.tiles.reduce((q, i) => q + f(i), 0) / n + 0.5;
        this.pits.push(withSeed(craterMark(mid(i => i % w), mid(i => (i / w) | 0), Math.sqrt(n / Math.PI) * 0.95, false)));
      } else this.trenches.push({ loops: this.outline(c.tiles), x0: c.x0 - 2, y0: c.y0 - 2, x1: c.x1 + 2, y1: c.y1 + 2 });
    }
    this.findDitches();
  }
  // What engineers dug before the battle is one tile wide: a line through the middle of the tiles, smoothed, instead of an outline.
  findDitches() {
    const { w, h, known: t } = this, on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && t[y * w + x] === T.TRENCH, seen = new Set(); this.ditches = [];
    // Straight neighbours, and slanting ones where no straight one connects them.
    const beside = i => {
      const x = i % w, y = (i / w) | 0, out = []; for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) if (on(x + a, y + b)) out.push(i + a + b * w);
      for (const [a, b] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) if (on(x + a, y + b) && !on(x + a, y) && !on(x, y + b)) out.push(i + a + b * w); return out;
    };
    // Every tile moves to the middle of the stretch around it, as far as that runs on to both sides: the ends stay where they are.
    const middle = i => {
      const x = i % w, y = (i / w) | 0, near = new Set([i]); let ring = [i], sx = x, sy = y, n = 1, at = [x + 0.5, y + 0.5], way = 0;
      for (let r = 1; r <= 4 && ring.length; r++) {
        ring = ring.flatMap(beside).filter(k => !near.has(k) && near.add(k)); const d = ring.map(k => [k % w - x, ((k / w) | 0) - y]);
        if (r === 1 && d.length) way = Math.atan2(d[0][1], d[0][0]);
        const pair = d.flatMap((p, k) => d.slice(k + 1).filter(q => p[0] * q[0] + p[1] * q[1] < 0).map(q => [p, q]))[0]; if (!pair) break;
        for (const k of ring) { sx += k % w; sy += (k / w) | 0; n++; } at = [sx / n + 0.5, sy / n + 0.5]; way = Math.atan2(pair[0][1] - pair[1][1], pair[0][0] - pair[1][0]);
      }
      return [...at, way];
    };
    for (let i = 0; i < t.length; i++) {
      if (t[i] !== T.TRENCH || seen.has(i)) continue; const list = [i], at = new Map(), segs = [], boards = []; seen.add(i);
      for (const k of list) { this.dug[k] = 1; at.set(k, middle(k)); for (const q of beside(k)) if (!seen.has(q)) { seen.add(q); list.push(q); } }
      for (const [k, p] of at) { for (const q of beside(k)) if (q >= k) segs.push([p[0], p[1], ...at.get(q)]); if (!beside(k).length) segs.push([p[0] - 0.3, p[1], p[0] + 0.3, p[1]]); if (hash(k, 71) < 0.3) boards.push(p); }
      const xs = [...at.values()].map(p => p[0]), ys = [...at.values()].map(p => p[1]);
      this.ditches.push({ segs, boards, x0: Math.min(...xs) - 3, y0: Math.min(...ys) - 3, x1: Math.max(...xs) + 3, y1: Math.max(...ys) + 3 });
    }
  }
  // Walks round the edges of a group of tiles with the group always on the same hand, then takes the corners off.
  outline(tiles) {
    const { w } = this, inside = new Set(tiles), next = new Map(), loops = [], key = (x, y) => x * 1024 + y;
    const side = (x0, y0, x1, y1) => { const k = key(x0, y0); if (!next.has(k)) next.set(k, []); next.get(k).push([x1, y1]); };
    for (const i of tiles) {
      const x = i % w, y = (i / w) | 0;
      if (!inside.has(i - w)) side(x, y, x + 1, y); if (!inside.has(i + 1) || x === w - 1) side(x + 1, y, x + 1, y + 1);
      if (!inside.has(i + w)) side(x + 1, y + 1, x, y + 1); if (!inside.has(i - 1) || !x) side(x, y + 1, x, y);
    }
    const by = (x, y) => (cloudNoise(x * 23 + 90, y * 23 + 40) - 0.5) * 0.7;                    // it was dug by hand
    for (const [start, list] of next) while (list.length) {
      let k = start, pts = [];
      for (let e = list.pop(); e; e = k === start ? null : (next.get(k) || []).pop()) {
        pts.push([(((k / 1024) | 0) + e[0]) / 2, (k % 1024 + e[1]) / 2]); k = key(e[0], e[1]);
      }
      const n = pts.length;
      for (let j = 0; j < 4; j++)
        pts = pts.map((p, i) => [0, 1].map(d => (pts[(i + n - 1) % n][d] + p[d] * 2 + pts[(i + 1) % n][d]) / 4));
      loops.push(pts.map(([x, y]) => [x + by(x, y), y + by(y + 50, x)]));
    }
    return loops;
  }
  // A trench: a low bank all round, dark inside, and the wall that faces the sun in the light.
  drawTrench(g, { loops }) {
    const L = this.light, { soil, soil2 } = this.pal, c = (p, k, a = 1) => `rgba(${p.map(v => Math.min(255, Math.round(v * k))).join(',')},${a})`;
    const path = (k = 0) => {                                            // k: metres moved away from the sun
      g.beginPath();
      for (const l of loops) { l.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x + L.x * k, y + L.y * k)); g.closePath(); }
    };
    const bank = (k, width, color) => { path(k); g.lineWidth = width; g.strokeStyle = color; g.stroke(); },
      floor = (k, color) => { path(k); g.fillStyle = color; g.fill('evenodd'); };
    g.save(); g.lineJoin = 'round'; bank(0.2, 1.05, 'rgba(24,20,14,0.2)'); bank(0.08, 0.9, c(soil, 0.74, 0.85));
    bank(-0.08, 0.8, c(soil, 1.2, 0.85)); bank(0, 0.56, c(soil, 1)); floor(0, c(soil, 0.9)); g.clip('evenodd');
    floor(-0.3, c(soil2, 0.8)); floor(-0.85, c(soil2, 0.48, 0.8)); floor(-1.25, c(soil2, 0.36, 0.6)); g.restore();
  }
  // The same look as drawTrench(), with boards across the bottom here and there.
  drawDitch(g, { segs, boards }) {
    const L = this.light, { soil, soil2 } = this.pal, c = (p, k, a = 1) => `rgba(${p.map(v => Math.min(255, Math.round(v * k))).join(',')},${a})`;
    const run = (k, width, color) => { g.beginPath(); for (const [x0, y0, x1, y1] of segs) { g.moveTo(x0 + L.x * k, y0 + L.y * k); g.lineTo(x1 + L.x * k, y1 + L.y * k); } g.lineWidth = width; g.strokeStyle = color; g.stroke(); };
    g.save(); g.lineCap = g.lineJoin = 'round'; run(0.2, 2.2, 'rgba(24,20,14,0.2)'); run(0.08, 2.05, c(soil, 0.74, 0.85)); run(-0.08, 1.95, c(soil, 1.2, 0.85)); run(0, 1.72, c(soil, 1));
    run(0, 1.14, c(soil, 0.88)); run(-0.09, 0.98, c(soil2, 0.8)); run(-0.17, 0.74, c(soil2, 0.5)); run(-0.24, 0.5, c(soil2, 0.36)); g.lineCap = 'butt'; g.lineWidth = 0.17; g.strokeStyle = 'rgba(125,103,72,0.8)'; g.beginPath();
    for (const [x, y, a] of boards) { const u = -Math.sin(a) * 0.42, v = Math.cos(a) * 0.42; g.moveTo(x - u, y - v); g.lineTo(x + u, y + v); } g.stroke(); g.restore();
  }
  // Slanting walls are staircases on the grid too, and two or three tiles thick at every step. Where the tiles around one
  // lie in a slanting line, it moves onto that line. Straight walls, corners and blocks stay where they are.
  findStones() {
    const { w, h, known: t } = this, at = this.stones = new Map();
    // A quay is built square and two stones thick, also where the water bends.
    const wet = i => {
      const x0 = i % w, y0 = (i / w) | 0;
      for (let y = Math.max(0, y0 - 2); y <= Math.min(h - 1, y0 + 2); y++)
        for (let x = Math.max(0, x0 - 2); x <= Math.min(w - 1, x0 + 2); x++) if (t[y * w + x] === T.WATER) return true;
      return false;
    };
    for (let i = 0; i < t.length; i++) if (t[i] === T.LOWWALL)
      at.set(i, (!wet(i) && (this.slant(i, 7) || this.slant(i, 4))) || [i % w + 0.5, ((i / w) | 0) + 0.5, null]);
  }
  // The place on the line through the low walls within R tiles, and its angle. Null when they make no slanting line.
  slant(i, R) {
    const { w, h, known: t } = this, x = i % w, y = (i / w) | 0, seen = new Set([i]), q = [[0, 0]], rows = new Map(), cols = new Map();
    const note = (list, k, v) => {
      let r = list.get(k); if (!r) list.set(k, r = { k, n: 0, a: v, b: v }); r.n++; r.a = Math.min(r.a, v); r.b = Math.max(r.b, v);
    };
    let mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
    for (const [a, b] of q) {
      mx += a; my += b; xx += a * a; yy += b * b; xy += a * b; note(rows, b, a); note(cols, a, b);
      for (const [p, r] of [[a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]]) {
        const X = x + p, Y = y + r, k = Y * w + X; if (X < 0 || Y < 0 || X >= w || Y >= h || p * p + r * r > R * R) continue;
        if (t[k] === T.LOWWALL && !seen.has(k)) { seen.add(k); q.push([p, r]); }
      }
    }
    const n = q.length; if (n < 5) return null; mx /= n; my /= n; xx = xx / n - mx * mx; yy = yy / n - my * my; xy = xy / n - mx * my;
    const an = Math.atan2(2 * xy, xx - yy) / 2, c = Math.cos(an), s = Math.sin(an), off = (a, b) => (a - mx) * -s + (b - my) * c,
      steps = [...(xx > yy ? rows : cols).values()].sort((p, r) => (xy > 0 ? p.k - r.k : r.k - p.k));
    // One loose stone beside a straight wall, or the start of a corner, is no slant.
    if (Math.abs(Math.sin(an * 2)) < 0.07 || steps.length < 2 || (steps.length === 2 && Math.min(steps[0].n, steps[1].n) < 2)) return null;
    if (q.some(([a, b]) => Math.abs(off(a, b)) > 0.85)) return null;
    for (let k = 1; k < steps.length; k++) {        // and where a wall is simply thicker, the second row reaches no further than the first
      const p = steps[k - 1], r = steps[k]; if (Math.min(p.n, r.n) < 3) continue;
      if ((r.a <= p.a && r.a > 1 - R) || (r.b <= p.b && p.b < R - 1)) return null;
    }
    const o = off(0, 0); return [x + 0.5 + s * o, y + 0.5 - c * o, an];
  }
  // Diagonal fences are staircases on the grid. Pulling every post towards its neighbours makes a straight line of them.
  findFences() {
    const { w, known: t } = this, ids = []; for (let i = 0; i < t.length; i++) if (t[i] === T.FENCE) ids.push(i);
    const n = ids.length, slot = this.slot ||= new Int32Array(t.length), A = new Int32Array(n).fill(-1), B = new Int32Array(n); ids.forEach((i, k) => { slot[i] = k; });
    ids.forEach((i, k) => { const near = [i - 1, i + 1, i - w, i + w].filter(j => t[j] === T.FENCE); if (near.length === 2) { A[k] = slot[near[0]]; B[k] = slot[near[1]]; } });
    let X = Float64Array.from(ids, i => i % w + 0.5), Y = Float64Array.from(ids, i => ((i / w) | 0) + 0.5), P = X.slice(), Q = Y.slice(); // plain arrays: this runs again whenever a shell takes out a piece of fence
    for (let q = 0; q < 4; q++) {
      for (let k = 0; k < n; k++) if (A[k] >= 0) { P[k] = (X[A[k]] + X[B[k]] + X[k] * 2) / 4; Q[k] = (Y[A[k]] + Y[B[k]] + Y[k] * 2) / 4; }
      [X, P] = [P, X]; [Y, Q] = [Q, Y];
    }
    this.posts = new Map(ids.map((i, k) => [i, [X[k], Y[k]]]));
  }
  plant(i) {
    const { w } = this, x = i % w, y = (i / w) | 0; let near = 0;
    for (let j = -1; j <= 1; j++)
      for (let m = -1; m <= 1; m++)
        if ((j || m) && x + m >= 0 && y + j >= 0 && x + m < w && y + j < this.h && this.known[(y + j) * w + x + m] === T.TREE) near++;
    // In dense wood every tile holds a trunk, but the canopies share the light: fewer and smaller crowns.
    if (near >= 4 && hash(i, 61) < 0.45) { this.trees.set(i, { x: x + 0.5, y: y + 0.5, r: 0, v: 0, a: 0 }); return; }
    const r = near >= 3 ? 1.5 + hash(i, 12) * 0.7 : 1.9 + hash(i, 12) * 0.9;
    this.trees.set(i,
      { x: x + 0.5 + (hash(i, 13) - 0.5) * 0.5, y: y + 0.5 + (hash(i, 14) - 0.5) * 0.5, r, v: (hash(i, 15) * 6) | 0, a: hash(i, 16) * TAU });
  }
  furnish(c, big) {
    const { w, known } = this, area = c.tiles.length; if (area < 6) return;
    const set = new Set(c.tiles), used = new Set(), wall = j => known[j] === T.WALL || known[j] === T.WINDOW,
      near = (j, t) => [j - 1, j + 1, j - w, j + w].some(q => known[q] === t);
    const want = clamp(Math.round(area / (big ? 16 : 8)), 1, 14); let made = 0;
    for (let k = 0; k < want * 7 && made < want; k++) {
      const i = c.tiles[(hash(c.first + k * 31, 17) * area) | 0], x = i % w, y = (i / w) | 0, r = hash(c.first + k, 18);
      const side = wall(i - w) ? 1 : wall(i + w) ? 3 : wall(i - 1) ? 0 : wall(i + 1) ? 2 : -1;       // which way it faces, away from the wall
      const kind = big ? (r < 0.55 ? 'crate' : r < 0.8 ? 'pallet' : 'bench') : side < 0 ? 'table' : r < 0.3 ? 'bed' : r < 0.55 ? 'shelf' : r < 0.8
        ? 'sofa' : 'crate';
      if (side < 0 && !big && area < 16) continue;
      const long = kind === 'bed' || kind === 'sofa' || kind === 'shelf' || kind === 'bench' || kind === 'table',
        dx = side === 1 || side === 3 ? 1 : 0, j = i + (long ? (dx ? 1 : w) : 0);
      if (used.has(i) || used.has(j) || !set.has(j) || near(i, T.DOOR) || near(j, T.DOOR)) continue;
      used.add(i); used.add(j); made++;
      this.furniture.push({ kind, x: x + 0.5 + (long ? (dx ? 0.5 : 0) : 0), y: y + 0.5 + (long ? (dx ? 0 : 0.5) : 0),
        rot: side < 0 ? (dx ? 0 : Math.PI / 2) : side * Math.PI / 2, seed: i, i });
    }
  }
  hull(x, y) { return !!this.isHull && this.isHull(x + 0.5, y + 0.5); }
  findBoxes() {
    const t = this.known, { w } = this; this.boxes = [];
    for (const c of this.groups(i => t[i] === T.CONTAINER)) {
      const W = c.x1 - c.x0, H = c.y1 - c.y0, n = c.tiles.length, full = n === W * H;
      if (!full && Math.abs(W - H) < 2 && W >= 4 && n > W * H * 0.54) {
        this.boxes.push({ kind: 'tank', x: c.x0, y: c.y0, w: W, h: H, seed: c.first }); continue;
      }
      if (!full) { for (const i of c.tiles) this.boxes.push({ kind: 'box', x: i % w, y: (i / w) | 0, w: 1, h: 1, seed: c.first }); continue; }
      // Neighbouring containers form one block of tiles; cut it back into boxes of about 2.5 by 6 metres.
      const flat = W >= H, L = flat ? W : H, S = flat ? H : W, nl = Math.max(1, Math.round(L / 6)),
        ns = Math.max(1, S <= 3 ? 1 : Math.round(S / 2.5));
      for (let a = 0; a < nl; a++)
        for (let b = 0; b < ns; b++) {
          const l0 = L * a / nl, s0 = S * b / ns;
          this.boxes.push({ kind: 'box', x: c.x0 + (flat ? l0 : s0), y: c.y0 + (flat ? s0 : l0), w: flat ? L / nl : S / ns, h: flat ? S / ns : L / nl,
            seed: c.first + a * 7 + b * 13 });
        }
    }
    for (const c of this.groups(i => t[i] === T.WRECK && !this.hull(i % w, (i / w) | 0))) {
      const W = c.x1 - c.x0, H = c.y1 - c.y0, plane = Math.max(W, H) >= 12 && Math.max(W, H) <= 15 && Math.min(W, H) >= 11 && c.tiles.length > 45
        && c.tiles.length < W * H * 0.55;
      this.boxes.push({ kind: plane ? 'plane' : 'wreck', x: c.x0, y: c.y0, w: W, h: H, n: c.tiles.length, tiles: c.tiles, seed: c.first });
    }
  }

  // ---------- roads ----------
  // Finds centre lines by measuring the road's width in many directions, so markings and wear follow curves.
  *traceRoads() {
    const { w, h, hard, soft } = this; const lanes = this.lanes = [];
    const run = function* (match, minW, maxW, minLen, kind) {
      const cross = new Map(), ok = (x, y) => match(clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1));
      const N = 12, cs = Array.from({ length: N }, (_, k) => [Math.cos(k / N * Math.PI), Math.sin(k / N * Math.PI)]);
      const measure = i => {
        let c = cross.get(i); if (c !== undefined) return c; const x = i % w + 0.5, y = ((i / w) | 0) + 0.5; let best = 99, bk = 0, bo = 0;
        for (let k = 0; k < N; k++) {
          let a = 0, b = 0; const [cx, cy] = cs[k];
          while (a < 9 && ok(Math.floor(x + cx * (a + 0.5)), Math.floor(y + cy * (a + 0.5)))) a += 0.5;
          while (b < 9 && ok(Math.floor(x - cx * (b + 0.5)), Math.floor(y - cy * (b + 0.5)))) b += 0.5;
          if (a + b < best - 0.01) { best = a + b; bk = k; bo = (a - b) / 2; }
        }
        c = { w: best, nx: cs[bk][0], ny: cs[bk][1], off: bo }; cross.set(i, c); return c;
      };
      const seen = new Uint8Array(w * h);
      let work = 0;
      for (let i = 0; i < w * h; i++) {
        if (seen[i] || !match(i)) continue; if (++work % 260 === 0) yield;
        const c = measure(i); if (c.w < minW || c.w > maxW || Math.abs(c.off) > 0.8) continue;
        const sx = i % w + 0.5 + c.nx * c.off, sy = ((i / w) | 0) + 0.5 + c.ny * c.off, ends = [];
        const halves = [1, -1].map(dir => {
          let x = sx, y = sy, dx = -c.ny * dir, dy = c.nx * dir; const pts = []; let end = 'open';
          for (let k = 0; k < 400; k++) {
            x += dx; y += dy; if (x < 0 || y < 0 || x >= w || y >= h) { end = 'edge'; pts.push([x, y]); break; }
            const j = (y | 0) * w + (x | 0); if (!match(j)) break;
            const m = measure(j); if (m.w > c.w * 1.45 + 0.6 || m.w < c.w * 0.5) { end = 'junction'; break; }
            if (seen[j] === 2) break;
            const tx = -m.ny, ty = m.nx, sgn = tx * dx + ty * dy < 0 ? -1 : 1, ex = (x | 0) + 0.5 + m.nx * m.off - x,
              ey = (y | 0) + 0.5 + m.ny * m.off - y, side = ex * m.nx + ey * m.ny;
            dx = dx * 0.7 + tx * sgn * 0.3; dy = dy * 0.7 + ty * sgn * 0.3; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
            x += m.nx * side * 0.35; y += m.ny * side * 0.35; pts.push([x, y]);
          }
          ends.push(end); return pts;
        });
        let pts = [...halves[1].reverse(), [sx, sy], ...halves[0]];
        const R = c.w / 2 + 0.7;
        for (const [x, y] of pts)
          for (let j = Math.floor(y - R); j <= y + R; j++)
            for (let m = Math.floor(x - R); m <= x + R; m++)
              if (m >= 0 && j >= 0 && m < w && j < h && (m + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2 < R * R) seen[j * w + m] = 2;
        if (pts.length < minLen) continue;
        for (let k = 0; k < 5; k++)
          pts = pts.map((p, q) => (q && q < pts.length - 1
            ? [(pts[q - 1][0] + p[0] * 2 + pts[q + 1][0]) / 4, (pts[q - 1][1] + p[1] * 2 + pts[q + 1][1]) / 4] : p));
        // The road is not equally wide everywhere. Its real width at every point, and its usual one, for the lines along the edge.
        const wide = pts.map(([x, y]) => { const j = clamp(y | 0, 0, h - 1) * w + clamp(x | 0, 0, w - 1); return match(j) ? measure(j).w : 0; }),
          usual = wide.filter(Boolean).sort((a, b) => a - b)[wide.filter(Boolean).length >> 1] || c.w;
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        lanes.push({ kind, pts, w: c.w, wide, usual, ends: [ends[1], ends[0]], x0: Math.min(...xs) - c.w, y0: Math.min(...ys) - c.w,
          x1: Math.max(...xs) + c.w,
          y1: Math.max(...ys) + c.w, seed: i });
      }
    };
    if ((this.map.roads || []).length) yield* this.knownRoads(lanes); else yield* run(i => hard[i] === HARD.ROAD || hard[i] === HARD.BRIDGE, 3, 14, 8, 'road');
    yield* run(i => soft[i] === SOFT.DIRT && !hard[i] && !this.inside[i] && !this.fieldOf[i], 1.5, 6, 14, 'track');
    if (this.kind === 'airfield' && !(this.map.features || []).some(f => f.type === 'runway'))
      yield* run(i => hard[i] === HARD.CONC, 15, 18, 60, 'runway');
  }

  // The map says where its streets run, so they are painted dead straight where they are straight. A road runs on past the mouth of a side
  // street, a side street stops at its kerb, and where two streets of the same kind cross, both stop and get their zebra stripes.
  *knownRoads(lanes) {
    const { w, h, hard } = this, tar = (x, y) => { if (x < 0 || y < 0 || x >= w || y >= h) return false; const c = hard[(y | 0) * w + (x | 0)]; return c === HARD.ROAD || c === HARD.BRIDGE; };
    const roads = this.map.roads.map((r, id) => { // a point every metre
      const pts = []; for (let i = 0; i < r.pts.length - 1; i++) { const [ax, ay] = r.pts[i], [bx, by] = r.pts[i + 1], n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay))); for (let k = i ? 1 : 0; k <= n; k++) pts.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]); }
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), m = r.width / 2 + 0.6; return { id, w: r.width, pts, x0: Math.min(...xs) - m, x1: Math.max(...xs) + m, y0: Math.min(...ys) - m, y1: Math.max(...ys) + m };
    });
    const nearest = (r, x, y) => { let k = 0, d = Infinity; for (let i = 0; i < r.pts.length; i++) { const q = (r.pts[i][0] - x) ** 2 + (r.pts[i][1] - y) ** 2; if (q < d) { d = q; k = i; } } return { k, d: Math.sqrt(d) }; };
    const way = (r, i) => { const a = r.pts[Math.max(0, i - 1)], b = r.pts[Math.min(r.pts.length - 1, i + 1)], q = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / q, (b[1] - a[1]) / q]; };
    for (const r of roads) {
      const stop = r.pts.map(([x, y], i) => {
        if (!tar(x, y)) return 'open'; const [dx, dy] = way(r, i);
        for (const o of roads) {
          if (o === r || o.w < r.w * 0.8 || x < o.x0 || x > o.x1 || y < o.y0 || y > o.y1) continue; const { k, d } = nearest(o, x, y); if (d > o.w / 2 + 0.6) continue;
          const [ox, oy] = way(o, k), along = Math.abs(dx * ox + dy * oy) > 0.94; if (along) { if (d < 2 && (o.w > r.w || (o.w === r.w && o.id < r.id))) return 'open'; continue; } // the same street twice
          if (o.w > r.w * 1.25) return 'junction';
          const ends = q => { const m = q === r ? i : k; return Math.min(m, q.pts.length - 1 - m) < q.w / 2 + 5; }; // a street that ends here gives way, and one that runs on does not notice
          if (ends(r) || !ends(o)) return 'junction';
        }
        return null;
      });
      for (let i = 0; i < r.pts.length;) {
        if (stop[i]) { i++; continue; } let j = i; while (j + 1 < r.pts.length && !stop[j + 1]) j++;
        const pts = r.pts.slice(i, j + 1); if (pts.length > 5) { const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]); lanes.push({ kind: 'road', pts, w: r.w, wide: pts.map(() => r.w), usual: r.w, ends: [stop[i - 1] || 'edge', stop[j + 1] || 'edge'], x0: Math.min(...xs) - r.w, y0: Math.min(...ys) - r.w, x1: Math.max(...xs) + r.w, y1: Math.max(...ys) + r.w, seed: r.id * 97 + i }); }
        i = j + 1;
      }
      yield;
    }
  }

  // ---------- heights and shadows ----------
  heights(x0, y0, x1, y1) {
    const { w, map } = this, W = w * SPM; let low = false;
    if (!this.H) {
      this.H = new Float32Array(W * this.h * SPM); this.HI = new Float32Array(W * this.h * SPM); this.S = new Uint8Array(W * this.h * SPM);
    }
    const { H, HI } = this, tall = {}; for (const b of map.buildings) tall[b.id] = 2.4 + Math.min(4, b.floors || 1) * 1.1;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * w + x, t = this.known[i], b = map.building[i]; let v = 0, inner = 0;
      if (b >= 0) { v = RUIN.has(t) ? 0.4 : tall[b] || 3.4; inner = t === T.WALL ? 1.3 : t === T.WINDOW ? 0.55 : 0; }
      else if (t === T.WALL)
        v = 2.2; else if (t === T.WINDOW) v = 1; else if (t === T.LOWWALL) low = true; else if (t === T.HEDGE) v = 1.5;
        else if (t === T.SANDBAG || t === T.TEETH) v = 0.8;
      else if (t === T.CONTAINER) v = 2.6; else if (t === T.WRECK && !this.hull(x, y)) v = 1.1;
      for (let j = 0; j < SPM; j++)
        for (let m = 0; m < SPM; m++) {
          const k = (y * SPM + j) * W + x * SPM + m; H[k] = v; HI[k] = inner;
        }
    }
    const round = (cx, cy, r, top) => {
      for (let j = Math.max(y0 * SPM, Math.floor((cy - r) * SPM)); j < Math.min(y1 * SPM, (cy + r) * SPM); j++)
        for (let m = Math.max(x0 * SPM, Math.floor((cx - r) * SPM)); m < Math.min(x1 * SPM, (cx + r) * SPM); m++) {
        const q = (((m + 0.5) / SPM - cx) ** 2 + ((j + 0.5) / SPM - cy) ** 2) / (r * r);
        if (q < 1) { const k = j * W + m; H[k] = Math.max(H[k], top * (0.45 + 0.55 * Math.sqrt(1 - q))); }
      }
    };
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= this.h ? -1 : this.known[y * w + x]), bar = (ax, ay, bx, by) => {
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 5));
      for (let q = 0; q <= n; q++) {
        const X = Math.floor((ax + (bx - ax) * q / n) * SPM - 0.5), Y = Math.floor((ay + (by - ay) * q / n) * SPM - 0.5);
        for (let j = Math.max(Y, y0 * SPM); j <= Math.min(Y + 1, y1 * SPM - 1); j++) for (let m = Math.max(X, x0 * SPM);
          m <= Math.min(X + 1, x1 * SPM - 1); m++) H[j * W + m] = Math.max(H[j * W + m], 0.9);
      }
    };
    if (low) for (let y = Math.max(0, y0 - 2); y < Math.min(this.h, y1 + 2); y++) for (let x = Math.max(0, x0 - 2); x < Math.min(w, x1 + 2); x++)
      if (this.known[y * w + x] === T.LOWWALL) { const p = this.stonesAt(x, y, at, bar); if (p) bar(p[0], p[1], p[0], p[1]); }
    for (let y = Math.max(0, y0 - 4); y < Math.min(this.h, y1 + 4); y++) for (let x = Math.max(0, x0 - 4); x < Math.min(w, x1 + 4); x++) {
      const i = y * w + x, t = this.known[i];
      if (t === T.TREE) {
        const tr = this.trees.get(i); if (tr && tr.r) round(tr.x, tr.y, tr.r * 0.86, 2.4 + tr.r * 0.9);
      } else if (t === T.BUSH) round(x + 0.5, y + 0.5, 0.8, 0.9);
    }
  }
  get reach() { return Math.ceil(7 * this.light.len) + 1; }   // longest shadow in metres
  // Sweeps away from the sun: each row inherits the shadow height of the row before, a little lower.
  shadows(x0, y0, x1, y1) {
    const { w, h, H, HI, S, light } = this, W = w * SPM, m = this.reach, slope = light.x / light.y;
    const ax = Math.max(0, x0 - m) * SPM, bx = Math.min(w, x1 + m) * SPM, ay = Math.max(0, y0 - m) * SPM, by = y1 * SPM, n = bx - ax;
    const drop = Math.hypot(1, slope) / SPM / light.len;
    let A = new Float32Array(n), B = new Float32Array(n), C = new Float32Array(n), D = new Float32Array(n);
    for (let y = ay; y < by; y++) {
      const write = y >= y0 * SPM;
      for (let x = 0; x < n; x++) {
        const sx = clamp(x - slope, 0, n - 1.001), i = sx | 0, f = sx - i, k = y * W + ax + x, k0 = (y > 0 ? k - W : k) - x;
        let a = 0, c = 0;
        if (y > ay) {
          a = Math.max(A[i], H[k0 + i]) * (1 - f) + Math.max(A[i + 1], H[k0 + i + 1]) * f - drop;
          c = Math.max(C[i], HI[k0 + i]) * (1 - f) + Math.max(C[i + 1], HI[k0 + i + 1]) * f - drop;
        }
        B[x] = a > 0 ? a : 0; D[x] = c > 0 ? c : 0;
        if (write) {
          const gx = ax + x; if (gx < x0 * SPM || gx >= x1 * SPM) continue;
          const tile = ((y / SPM) | 0) * w + ((gx / SPM) | 0), indoor = this.inside[tile] > 0 && !RUIN.has(this.known[tile]);
          let v = indoor ? D[x] * 1.5 : (B[x] - 0.05) * 1.35; v = v > 1 ? 1 : v < 0 ? 0 : v; v = v * v * (3 - 2 * v);
          // Contact shade: the ground is a little darker right beside anything tall.
          if (!indoor) {
            let near = 0;
            for (let r = 2; r <= 4; r += 2) {
              if (gx >= r && H[k - r] > 0.7) near++; if (gx < W - r && H[k + r] > 0.7) near++;
              if (y >= r && H[k - r * W] > 0.7) near++; if (y < h * SPM - r && H[k + r * W] > 0.7) near++;
            }
            v = 1 - (1 - v) * (1 - near * 0.055);
          } else {
            let near = 0; if (gx >= 2 && HI[k - 2] > 0.9) near++;
            if (gx < W - 2 && HI[k + 2] > 0.9) near++; if (y >= 2 && HI[k - 2 * W] > 0.9) near++;
            if (y < h * SPM - 2 && HI[k + 2 * W] > 0.9) near++; v = 1 - (1 - v) * (1 - near * 0.12);
          }
          S[k] = v * 255;
        }
      }
      let t = A; A = B; B = t; t = C; C = D; D = t;
    }
  }
  shadeAt(x, y) {
    const i = clamp((y * SPM) | 0, 0, this.h * SPM - 1) * this.w * SPM + clamp((x * SPM) | 0, 0, this.w * SPM - 1);
    return 1 - this.S[i] / 255 * this.light.shade;
  }

  // ---------- the pixel loop ----------
  *paint(g, x0, y0, x1, y1, ppm, dx, dy) {
    const pw = (x1 - x0) * ppm, ph = (y1 - y0) * ppm, im = g.createImageData(pw, ph);
    const step = Math.max(4, Math.round(9000 / pw));
    for (let r = 0; r < ph; r += step) { this.shadeRows(im.data, x0, y0, pw, r, Math.min(ph, r + step), ppm); yield; }
    // No pause between these two, or a wall would blink for a frame.
    g.putImageData(im, dx, dy);
    g.save(); g.beginPath(); g.rect(dx, dy, pw, ph); g.clip(); g.translate(dx - x0 * ppm, dy - y0 * ppm); g.scale(ppm, ppm);
    this.details(g, x0, y0, x1, y1, ppm); g.restore();
  }
  shadeRows(out, X0, Y0, pw, r0, r1, ppm) {
    const { w, h, soft, flags, inside, W, crater, spoil, rubble, lush, bare, hill, waterD, S, fieldOf, fields, pal, light, room, rooms, offX,
      offY } = this;
    const N = SMOOTH, G = GRAIN, SW = w * SPM, SH = h * SPM, [, wr, wp, wc, ww, wb] = W, k1 = light.shade, arid = this.biome === 'arid',
      fine = ppm > 12;
    const { lush: gl, mid: gm, dry: gd, soil: s1, soil2: s2, sand } = pal, roadC = arid ? [134, 126, 112] : [108, 106, 101];
    // The crater field between the tiles, so its slope runs on smoothly over their borders.
    const depth = (x, y) => {
      const X = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x, Y = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y, u = X | 0, v = Y | 0, a = X - u, b = Y - v,
        i = v * w + u;
      return (crater[i] * (1 - a) + crater[i + 1] * a) * (1 - b) + (crater[i + w] * (1 - a) + crater[i + w + 1] * a) * b;
    };
    const edge = ppm * 0.42, hw = new Float32Array(6); let R = 0, Gc = 0, B = 0;
    // Colour of one class of ground at a point.
    const shadeSoft = (cls, i, x, y, l, n1, n2, n3) => {
      if (cls === 0) {
        let t = l + (n1 - 0.5) * 0.62 + (n2 - 0.5) * 0.3; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const a = t < 0.5 ? gd : gm, b = t < 0.5 ? gm : gl, f = t < 0.5 ? t * 2 : t * 2 - 1;
        let q = 0.9 + n2 * 0.14 + n3 * 0.1; if (n2 > 0.66 && n3 > 0.35) q *= 0.86;
        R = (a[0] + (b[0] - a[0]) * f) * q; Gc = (a[1] + (b[1] - a[1]) * f) * q; B = (a[2] + (b[2] - a[2]) * f) * q;
        const p = (bare[i] - 0.7 + (n1 - 0.5) * 0.42 + (n2 - 0.5) * 0.14) * 7;
        if (p > 0) {
          const u = p > 0.75 ? 0.75 : p, e = 0.86 + n3 * 0.22; R += (s1[0] * e - R) * u; Gc += (s1[1] * e - Gc) * u; B += (s1[2] * e - B) * u;
        }
      } else if (cls === 1) {
        let f = 0.35 + (n1 - 0.5) * 1.1 + (n2 - 0.5) * 0.5; f = f < 0 ? 0 : f > 1 ? 1 : f; const q = 0.92 + n3 * 0.16 + (n3 > 0.972 ? 0.2 : 0);
        R = (s1[0] + (s2[0] - s1[0]) * f) * q; Gc = (s1[1] + (s2[1] - s1[1]) * f) * q; B = (s1[2] + (s2[2] - s1[2]) * f) * q;
      } else if (cls === 2) {
        const q = 0.93 + n3 * 0.1 + (n1 - 0.5) * 0.18 + Math.sin((x * 1.3 + y * 2.6 + n1 * 5) * 2.1) * 0.022; R = sand[0] * q; Gc = sand[1] * q;
        B = sand[2] * q;
      } else {
        const F = fields[fieldOf[i]] || fields[1]; if (!F) { R = gm[0]; Gc = gm[1]; B = gm[2]; return; }
        const across = x * F.c + y * F.s + (n1 - 0.5) * 0.3, tram = across / 15 - Math.floor(across / 15);
        if (tram < 0.026 || (tram > 0.12 && tram < 0.146)) {
          const q = 0.8 + n2 * 0.2 + n3 * 0.1; R = F.soil[0] * q; Gc = F.soil[1] * q; B = F.soil[2] * q;
          return;
        }
        const u = across / F.gap, fr = u - Math.floor(u), v = Math.abs(fr - 0.5) * 2, on = v < F.fill + (n2 - 0.5) * 0.5;
        const c = on ? (fr < 0.5 ? F.a : F.b) : F.soil, q = 0.86 + n2 * 0.16 + n3 * 0.13 + (l - 0.5) * 0.16; R = c[0] * q; Gc = c[1] * q;
        B = c[2] * q;
      }
    };
    const shadeHard = (cls, x, y, n1, n2, n3, i, wt) => {
      if (cls === 1) {
        let q = 0.9 + n3 * 0.13 + (n1 - 0.5) * 0.16; const cr = n1 - 0.52; if (cr < 0.008 && cr > -0.008 && n2 > 0.44) q *= 0.8;
        R = roadC[0] * q; Gc = roadC[1] * q; B = roadC[2] * q;
        if (wt < 0.97) { const f = (0.97 - wt) * (0.35 + n2 * 0.9); R += (s1[0] - R) * f; Gc += (s1[1] - Gc) * f; B += (s1[2] - B) * f; }
      } else if (cls === 2) {
        const ix = Math.floor(x / 0.8), v = y / 0.8 + (ix & 1) * 0.5, iy = Math.floor(v), fx = x / 0.8 - ix, fy = v - iy,
          t = G[((iy * 57) & 511) << 9 | ((ix * 131) & 511)];
        let q = 0.93 + t * 0.09 + (n3 - 0.5) * 0.06 + (n1 - 0.5) * 0.14;
        if (fx < 0.09 || fy < 0.09) q *= 0.87; R = 150 * q; Gc = 146 * q; B = 135 * q;
        if (arid) { R += 14; Gc += 5; B -= 8; }
      } else if (cls === 3) {
        const fx = x / 4.5, fy = y / 4.5, ex = fx - Math.floor(fx), ey = fy - Math.floor(fy),
          t = G[((Math.floor(fy) * 91) & 511) << 9 | ((Math.floor(fx) * 47) & 511)];
        let q = 0.94 + t * 0.06 + (n3 - 0.5) * 0.07 + (n1 - 0.5) * 0.2;
        if (ex < 0.022 || ey < 0.022) q *= 0.8; if (n1 > 0.8) q *= 1 - (n1 - 0.8) * 1.2; R = 152 * q; Gc = 149 * q; B = 139 * q;
      } else if (cls === 4) {
        const dp = waterD[i], a = dp / 4.5 + (n1 - 0.5) * 0.4, f = a < 0 ? 0 : a > 1 ? 1 : a,
          rp = N[((y * 26 + offY + n1 * 30) & 511) << 9 | ((x * 9 + offX) & 511)];
        let q = 0.94 + (rp - 0.5) * 0.34; if (rp > 0.76) q += 0.16;
        R = (104 - 54 * f) * q; Gc = (118 - 44 * f) * q; B = (102 - 20 * f) * q;
      } else {
        const q = 0.92 + n3 * 0.09 + (n1 - 0.5) * 0.14, fr = x / 3 - Math.floor(x / 3); R = 158 * q; Gc = 151 * q; B = 134 * q;
        if (fr < 0.025) { R *= 0.8; Gc *= 0.8; B *= 0.8; }
      }
    };
    // Natural ground: picks the class from a wandering position, so borders are ragged instead of square.
    const softAt = (near, x, y, gx, gy, l, n1, n2, n3, fl, nr2) => {
      let j = near;
      if (fl & F_SOFTMIX) {
        const jx = gx + (n1 - 0.5) * 3.3 + (n2 - 0.5) * 1.1 + (n3 - 0.5) * 0.5,
          jy = gy + (N[nr2 | ((x * 7 + 200) & 511)] - 0.5) * 2.4 + (n1 - 0.5) * 1.6 + (n3 - 0.5) * 0.5,
          X = jx + 0.5 < 0 ? 0 : jx + 0.5 >= w ? w - 1 : (jx + 0.5) | 0, Y = jy + 0.5 < 0 ? 0 : jy + 0.5 >= h ? h - 1 : (jy + 0.5) | 0;
        j = Y * w + X;
      }
      shadeSoft(soft[j], j, x, y, l, n1, n2, n3);
      if (fl & F_HARD) {                                                // trodden verge beside roads, wet earth beside water
        const e = (hw[1] + hw[2] + hw[3]) * 0.9;
        if (e > 0.03) { const q = e > 0.5 ? 0.5 : e; R += (s1[0] * 0.95 - R) * q; Gc += (s1[1] * 0.95 - Gc) * q; B += (s1[2] * 0.95 - B) * q; }
        const we = hw[4] * 1.5;
        if (we > 0.03) { const q = we > 0.8 ? 0.8 : we; R += (s2[0] * 0.78 - R) * q; Gc += (s2[1] * 0.8 - Gc) * q; B += (s2[2] * 0.82 - B) * q; }
      }
    };
    for (let r = r0; r < r1; r++) {
      const y = Y0 + (r + 0.5) / ppm, gy = clamp(y - 0.5, 0, h - 1.001), ty = gy | 0, fy = gy - ty; let o = r * pw * 4;
      const sy = clamp(y * SPM - 0.5, 0, SH - 1.001), sy0 = sy | 0, sfy = sy - sy0;
      const v1 = y * 6 + offY, fv1 = v1 - (v1 | 0), nr1b = ((v1 + 1) & 511) << 9, nr1 = ((y * 6 + offY) & 511) << 9,
        nr2 = ((y * 23 + offY) & 511) << 9, nr3 = ((y * (fine ? 30 : 16) + offX) & 511) << 9;
      for (let c = 0; c < pw; c++, o += 4) {
        const x = X0 + (c + 0.5) / ppm, gx = x - 0.5 < 0 ? 0 : x - 0.5 > w - 1.001 ? w - 1.001 : x - 0.5, tx = gx | 0, fx = gx - tx, i = ty * w + tx;
        const a = (1 - fx) * (1 - fy), b = fx * (1 - fy), cc = (1 - fx) * fy, d = fx * fy, fl = flags[i],
          near = (fy < 0.5 ? i : i + w) + (fx < 0.5 ? 0 : 1);
        let n1 = N[nr1 | ((x * 6 + offX) & 511)]; const n2 = N[nr2 | ((x * 23 + offX) & 511)], n3 = G[nr3 | ((x * (fine ? 30 : 16) + offY) & 511)];
        if (fine) {
          const u = x * 6 + offX, fu = u - (u | 0), a1 = N[nr1 | ((u + 1) & 511)], b0 = N[nr1b | (u & 511)], b1 = N[nr1b | ((u + 1) & 511)];
          n1 = (n1 + (a1 - n1) * fu) * (1 - fv1) + (b0 + (b1 - b0) * fu) * fv1;
        }
        let done = false, indoor = false;
        if (fl & F_IN && inside[i] * a + inside[i + 1] * b + inside[i + w] * cc + inside[i + w + 1] * d > 0.5) {
          const rm = rooms[room[near]] || rooms[1] || { style: 2, along: true, tone: 1 }; indoor = done = true;
          if (rm.style === 0) {
            const u = rm.along ? x : y, v = rm.along ? y : x, bi = Math.floor(v / 0.19), fr = v / 0.19 - bi,
              sh = G[((bi * 37) & 511) << 9 | (rm.along ? 5 : 77)], ln = u / 2.3 + sh * 4, li = Math.floor(ln),
              t = G[((bi * 71 + li * 13) & 511) << 9 | 33];
            let q = (0.84 + t * 0.2 + (N[((v * 40) & 511) << 9 | ((u * 5 + bi * 40) & 511)] - 0.5) * 0.2) * rm.tone;
            if (fr < 0.14) q *= 0.8; if (ln - li < 0.014) q *= 0.78; R = 144 * q; Gc = 113 * q; B = 79 * q;
          } else if (rm.style === 1) {
            const ix = Math.floor(x / 0.45), iy = Math.floor(y / 0.45), ex = x / 0.45 - ix, ey = y / 0.45 - iy;
            let q = ((ix + iy) & 1 ? 0.86 : 1) * rm.tone * (0.96 + n3 * 0.05 + (n1 - 0.5) * 0.12);
            if (ex < 0.07 || ey < 0.07) q *= 0.86; R = 164 * q; Gc = 157 * q; B = 142 * q;
          } else { const q = (0.86 + n3 * 0.07 + (n1 - 0.5) * 0.26) * rm.tone; R = 138 * q; Gc = 134 * q; B = 125 * q; }
        }
        if (!done) {
          let cls = this.hard[i], second = -1, cover = 1, weight = 1;
          if (fl & F_HARD) {
            hw[1] = wr[i] * a + wr[i + 1] * b + wr[i + w] * cc + wr[i + w + 1] * d;
            hw[2] = wp[i] * a + wp[i + 1] * b + wp[i + w] * cc + wp[i + w + 1] * d;
            hw[3] = wc[i] * a + wc[i + 1] * b + wc[i + w] * cc + wc[i + w + 1] * d;
            hw[4] = ww[i] * a + ww[i + 1] * b + ww[i + w] * cc + ww[i + w + 1] * d;
            hw[5] = wb[i] * a + wb[i + 1] * b + wb[i + w] * cc + wb[i + w + 1] * d;
            hw[0] = 1 - hw[1] - hw[2] - hw[3] - hw[4] - hw[5] + (n2 - 0.5) * 0.3 + (n1 - 0.5) * 0.16; cls = 0; let m1 = hw[0], m2 = -1;
            for (let k = 1; k < 6; k++)
              if (hw[k] > m1) { m2 = m1; second = cls; m1 = hw[k]; cls = k; } else if (hw[k] > m2) { m2 = hw[k]; second = k; }
            weight = m1; cover = 0.5 + (m1 - m2) * edge; if (cover >= 1) { cover = 1; }
          }
          const l = lush[i] * a + lush[i + 1] * b + lush[i + w] * cc + lush[i + w + 1] * d;
          if (cls === 0) softAt(near, x, y, gx, gy, l, n1, n2, n3, fl, nr2); else shadeHard(cls, x, y, n1, n2, n3, near, weight);
          if (cover < 1 && second >= 0) {
            const r1 = R, g1 = Gc, b1 = B;
            if (second === 0) softAt(near, x, y, gx, gy, l, n1, n2, n3, fl, nr2); else shadeHard(second, x, y, n1, n2, n3, near, 1 - weight);
            R = r1 * cover + R * (1 - cover); Gc = g1 * cover + Gc * (1 - cover); B = b1 * cover + B * (1 - cover);
          }
          if (fl & F_HARD && hw[1] + hw[5] > 0.02 && hw[2] + hw[3] > 0.02) {   // kerb: a pale stone line with a dark gutter
            const k = hw[2] + hw[3] - hw[1] - hw[5];
            if (k > 0 && k < 0.3) {
              const q = 0.96 + n3 * 0.07 - (k > 0.23 ? 0.16 : 0); R = 170 * q; Gc = 165 * q; B = 153 * q;
            } else if (k <= 0 && k > -0.26) { const q = 0.76 + (-k) * 0.9; R *= q; Gc *= q; B *= q; }
          } else if (fl & F_HARD && cls === 4 && weight < 0.8) { const q = 1 + (0.8 - weight) * 0.5; R *= q; Gc *= q; B *= q; }
          const hl = 1 + (hill[i] * a + hill[i + 1] * b + hill[i + w] * cc + hill[i + w + 1] * d) * (cls === 0 ? 1 : 0.35); R *= hl; Gc *= hl;
          B *= hl;
        }
        if (fl & F_RUBBLE) {
          const v = (rubble[i] * a + rubble[i + 1] * b + rubble[i + w] * cc + rubble[i + w + 1] * d) * 1.5 + (n2 - 0.5) * 0.6;
          if (v > 0.12) {
            const f = v > 0.85 ? 0.85 : v, q = 0.72 + n2 * 0.4 + n3 * 0.2; R += (150 * q - R) * f; Gc += (140 * q - Gc) * f; B += (124 * q - B) * f;
          }
        }
        if (fl & F_SPOIL) {                                               // earth thrown up beside a trench
          const v = (spoil[i] * a + spoil[i + 1] * b + spoil[i + w] * cc + spoil[i + w + 1] * d) * 2.4 + (n1 - 0.5) * 1.5 + (n2 - 0.5) * 1.1;
          if (v > 0.2) {
            const f = v > 1 ? 0.8 : v - 0.2, q = 0.84 + n2 * 0.16 + n3 * 0.14; R += (s1[0] * q - R) * f; Gc += (s1[1] * q - Gc) * f; B += (s1[2] * q - B) * f;
          }
        }
        if (fl & F_CRATER) {
          const v = crater[i] * a + crater[i + 1] * b + crater[i + w] * cc + crater[i + w + 1] * d + (n2 - 0.5) * 0.12;
          if (v > 0.04) {
            const ex = depth(gx + 0.5, gy) - depth(gx - 0.5, gy), ey = depth(gx, gy + 0.5) - depth(gx, gy - 0.5);
            const f = v > 0.4 ? 0.94 : v * 2.35, sl = (ex * light.x + ey * light.y), q = (0.74 - v * 0.28 + n2 * 0.2 + n3 * 0.1) * (1 - sl * 0.75);
            R += (s2[0] * q - R) * f; Gc += (s2[1] * q - Gc) * f; B += (s2[2] * q - B) * f;
          }
        }
        const sx = x * SPM - 0.5 < 0 ? 0 : x * SPM - 0.5 > SW - 1.001 ? SW - 1.001 : x * SPM - 0.5, sx0 = sx | 0, sfx = sx - sx0, si = sy0 * SW + sx0;
        const sh = ((S[si] * (1 - sfx) + S[si + 1] * sfx) * (1 - sfy) + (S[si + SW] * (1 - sfx) + S[si + SW + 1] * sfx) * sfy) / 255 * k1 * (indoor
          ? 0.85 : 1);
        out[o] = R * (1 - sh); out[o + 1] = Gc * (1 - sh * 0.93); out[o + 2] = B * (1 - sh * 0.8); out[o + 3] = 255;
      }
    }
  }

  // ---------- things on the ground ----------
  leaf(kind, v, px) {
    const key = `${kind}${v}${px}`; let s = this.sprites.get(key);
    if (!s) {
      const p = this.pal, sty = kind === 'bush' ? 'bush' : this.biome === 'boreal' && v % 6 < 4 ? 'conifer' : 'tree',
        col = kind === 'bush' ? p.bush[v % p.bush.length] : p.leaf[v % p.leaf.length];
      s = kind === 'tree' && this.biome === 'arid' && v < 2 ? palmSprite(px, v + 5, this.light)
        : leafSprite(px, v * 17 + (kind === 'bush' ? 400 : 3), col, this.light, sty);
      this.sprites.set(key, s);
    }
    return s;
  }
  scorch(v) { const k = 'scorch' + v; let s = this.sprites.get(k); if (!s) { s = scorchSprite(128, v + 1); this.sprites.set(k, s); } return s; }
  pit(v, hard) {
    const k = `pit${v}${hard}`, p = this.pal; let s = this.sprites.get(k);
    if (!s) this.sprites.set(k, s = craterSprite(192, v + 1, this.light, p.soil2.map(c => c * (hard ? 0.74 : 0.8)), hard ? [138, 133, 123] : p.soil));
    return s;
  }
  leafPx(ppm) { return ppm > 12 ? 112 : 48; }

  details(g, x0, y0, x1, y1, ppm) {
    const { w, h, map } = this, t = this.known, X0 = Math.max(0, x0 - 3), Y0 = Math.max(0, y0 - 3), X1 = Math.min(w, x1 + 3),
      Y1 = Math.min(h, y1 + 3), hit = b => b.x1 > X0 && b.x0 < X1 && b.y1 > Y0 && b.y0 < Y1;
    for (const l of this.lanes) if (hit(l)) this.drawLane(g, l);
    for (const f of map.features || []) if (f.type === 'rail' || f.type === 'runway') this.drawFeature(g, f);
    for (const c of this.trenches) if (hit(c)) this.drawTrench(g, c);
    for (const c of this.ditches) if (hit(c)) this.drawDitch(g, c);
    for (const d of this.pits) if (d.x + d.r > x0 && d.x - d.r < x1 && d.y + d.r > y0 && d.y - d.r < y1) this.drawPit(g, d);
    for (const list of [this.tracks, this.decals])
      for (const d of list) if (d.x + d.r > x0 && d.x - d.r < x1 && d.y + d.r > y0 && d.y - d.r < y1 && !(d.t > this.clock)) this.drawDecal(g, d);
    for (const f of this.furniture) if (f.x > X0 && f.x < X1 && f.y > Y0 && f.y < Y1 && t[f.i] === T.FLOOR) this.drawFurniture(g, f);
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : t[y * w + x]);
    const each = (id, fn) => { for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) if (t[y * w + x] === id) fn(x, y, y * w + x); };
    each(T.BRIDGE, (x, y) => this.drawRail(g, x, y, at));
    each(T.RUBBLE, (x, y, i) => this.drawChunks(g, x, y, i, 8, 0.8)); each(T.BREACH, (x, y, i) => this.drawChunks(g, x, y, i, 5, 0.62));
    each(T.CRATER, (x, y, i) => { if (hash(i, 5) < 0.6) this.drawChunks(g, x, y, i, 3, 0.9, true); });

    each(T.TREE, (x, y, i) => {
      const tr = this.trees.get(i); if (!tr) return; g.fillStyle = 'rgba(30,24,16,0.35)'; oval(g, tr.x, tr.y, 0.42, 0.42);
      g.fillStyle = tone('#6b5439', this.shadeAt(tr.x, tr.y)); oval(g, tr.x, tr.y, 0.2, 0.2);
    });
    // Hedges: a dark bed first, then clumps, so a row reads as one plant and not as beads.
    g.strokeStyle = 'rgba(34,40,24,0.55)'; g.lineWidth = 0.95; g.lineCap = 'round'; g.beginPath();
    each(T.HEDGE, (x, y) => {
      g.moveTo(x + 0.5, y + 0.5); g.lineTo(x + 0.5, y + 0.51);
      for (const [a, b] of [[1, 0], [0, 1]]) if (at(x + a, y + b) === T.HEDGE) { g.moveTo(x + 0.5, y + 0.5); g.lineTo(x + 0.5 + a, y + 0.5 + b); }
    });
    g.stroke();
    each(T.FENCE, (x, y) => this.drawFence(g, x, y, at));
    this.drawLowWalls(g, each, at);
    each(T.SANDBAG, (x, y, i) => this.drawBags(g, x, y, i, at));
    each(T.TEETH, (x, y, i) => this.drawTooth(g, x, y, i));
    for (const b of this.boxes)
      if (b.x < X1 && b.x + b.w > X0 && b.y < Y1 && b.y + b.h > Y0)
        this[{ box: 'drawContainer', tank: 'drawTank', plane: 'drawPlane', wreck: 'drawWreck' }[b.kind]](g, b, ppm);
    this.drawWalls(g, each, at);
    const px = this.leafPx(ppm), clump = (kind, i, x, y, r) => {
      const s = this.leaf(kind, (hash(i, 71) * 4) | 0, px); g.save(); g.translate(x, y); g.drawImage(s, -r, -r, r * 2, r * 2); g.restore();
    };
    each(T.HEDGE, (x, y, i) => {
      for (let k = 0; k < 3; k++)
        clump('bush', i * 3 + k, x + 0.5 + (hash(i, 80 + k) - 0.5) * 0.7, y + 0.5 + (hash(i, 90 + k) - 0.5) * 0.7, 0.56 + hash(i, 100 + k) * 0.16);
    });
    each(T.BUSH, (x, y, i) => {
      clump('bush', i, x + 0.5 + (hash(i, 81) - 0.5) * 0.3, y + 0.5 + (hash(i, 82) - 0.5) * 0.3, 0.86 + hash(i, 83) * 0.3);
      if (hash(i, 84) < 0.7) clump('bush', i + 9, x + hash(i, 85), y + hash(i, 86), 0.5 + hash(i, 87) * 0.2);
    });
  }
  side(l, off) { // the centre line moved sideways
    return l.pts.map((p, i) => {
      const a = l.pts[Math.max(0, i - 1)], b = l.pts[Math.min(l.pts.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1],
        q = Math.hypot(dx, dy) || 1;
      return [p[0] - dy / q * off, p[1] + dx / q * off];
    });
  }
  // The painted edge of a road, as far in as the road is wide there, and only where there is road under it.
  edgeLine(g, l, s) {
    const { w, h, hard } = this, n = l.pts.length, road = (x, y) => {
      const c = hard[clamp(y | 0, 0, h - 1) * w + clamp(x | 0, 0, w - 1)]; return c === HARD.ROAD || c === HARD.BRIDGE;
    };
    const off = l.pts.map((_, i) => l.wide.slice(Math.max(0, i - 2), i + 3).reduce((m, v) => (v ? Math.min(m, v) : m), l.usual) / 2 - 0.45);
    let down = false; g.beginPath();
    l.pts.forEach(([x, y], i) => {
      const a = l.pts[Math.max(0, i - 1)], b = l.pts[Math.min(n - 1, i + 1)], q = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / q * s,
        ny = (b[0] - a[0]) / q * s, o = (off[Math.max(0, i - 1)] + off[i] * 2 + off[Math.min(n - 1, i + 1)]) / 4, on = d => road(x + nx * d, y + ny * d);
      // Road that goes on beyond the line is the mouth of a side street.
      const ok = on(o) && on(o + 0.3) && !on(o + 2.6); if (ok) g[down ? 'lineTo' : 'moveTo'](x + nx * o, y + ny * o); down = ok;
    });
    g.stroke();
  }
  drawLane(g, l) {
    const path = pts => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke(); };
    g.save(); g.lineCap = 'butt'; g.lineJoin = 'round';
    if (l.kind === 'track') {
      g.lineWidth = Math.min(0.9, l.w * 0.3); g.strokeStyle = 'rgba(120,122,70,0.16)'; path(l.pts);
      for (const o of [-0.72, 0.72]) {
        g.lineWidth = 0.42; g.strokeStyle = 'rgba(52,39,26,0.26)'; path(this.side(l, o)); g.lineWidth = 0.13;
        g.strokeStyle = 'rgba(228,208,170,0.16)'; path(this.side(l, o - this.light.x * 0.22));
      }
      g.restore(); return;
    }
    if (l.kind === 'runway') {
      g.strokeStyle = 'rgba(30,30,28,0.10)'; for (const o of [-2.2, 2.2]) { g.lineWidth = 1.6; path(this.side(l, o)); }
      g.strokeStyle = 'rgba(232,226,206,0.72)'; g.lineWidth = 0.5; g.setLineDash([9, 7]); path(l.pts); g.setLineDash([]); g.lineWidth = 0.32;
      for (const s of [-1, 1]) path(this.side(l, s * (l.w / 2 - 1))); g.restore();
      return;
    }
    const two = l.w >= 5.4;
    for (const o of two ? [-l.w / 4, l.w / 4] : [0]) {
      g.lineWidth = 0.55; g.strokeStyle = 'rgba(28,27,24,0.13)'; for (const s of [-0.74, 0.74]) path(this.side(l, o + s));
      g.lineWidth = 0.5; g.strokeStyle = 'rgba(226,218,198,0.07)'; path(this.side(l, o));
    }
    if (l.w >= 5) {
      const paint = this.biome === 'arid' ? 'rgba(226,212,178,0.5)' : 'rgba(228,224,210,0.62)'; g.strokeStyle = paint;
      g.lineWidth = 0.14; g.setLineDash([1.9, 2.3]); path(l.pts); g.setLineDash([]);
      if (l.w >= 7.4) { g.lineWidth = 0.12; g.globalAlpha *= 0.75; for (const s of [-1, 1]) this.edgeLine(g, l, s); }
      if (this.kind === 'urban' && l.pts.length > 14) l.ends.forEach((e, k) => {           // zebra crossings where streets meet
        if (e !== 'junction') return;
        const p = l.pts, q = k ? p.length - 3 : 2, a = p[q], b = p[k ? q - 1 : q + 1], dx = b[0] - a[0], dy = b[1] - a[1],
          m = Math.hypot(dx, dy) || 1;
        g.save(); g.translate(a[0], a[1]); g.rotate(Math.atan2(dy / m, dx / m)); g.fillStyle = 'rgba(228,224,210,0.5)';
        for (let s = -l.w / 2 + 0.6; s < l.w / 2 - 0.5; s += 0.95) g.fillRect(-0.2, s, 2.3, 0.5); g.restore();
      });
    }
    g.restore();
  }
  drawFeature(g, f) {
    const p = f.pts.map(q => (q.x === undefined ? q : [q.x, q.y])), W = f.width || 3, line = () => {
      g.beginPath(); p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.stroke();
    };
    const lane = { pts: p, w: W }, off = o => {
      const keep = p.slice(), s = this.side(lane, o); p.splice(0, p.length, ...s); line(); p.splice(0, p.length, ...keep);
    };
    g.save(); g.lineCap = 'butt';
    if (f.type === 'rail') {
      g.strokeStyle = 'rgba(112,104,92,0.75)'; g.lineWidth = W; line(); g.strokeStyle = 'rgba(70,64,56,0.35)'; g.lineWidth = W + 0.7;
      g.setLineDash([0.16, 0.21]); line();
      g.strokeStyle = '#4c3b2b'; g.lineWidth = 2.3; g.setLineDash([0.26, 0.4]); line(); g.setLineDash([]);
      for (const o of [-0.74, 0.74]) {
        g.strokeStyle = 'rgba(20,18,15,0.45)'; g.lineWidth = 0.2; off(o + 0.06); g.strokeStyle = '#8e8a83'; g.lineWidth = 0.11; off(o);
      }
    } else {
      const white = 'rgba(230,226,212,0.62)'; g.strokeStyle = 'rgba(30,29,27,0.10)'; for (const o of [-2.4, 2.4]) { g.lineWidth = 1.7; off(o); }
      g.strokeStyle = white; g.lineWidth = 0.55; g.setLineDash([9, 6.5]); line(); g.setLineDash([]); g.lineWidth = 0.32;
      for (const s of [-1, 1]) off(s * (W / 2 - 0.9));
      for (const e of [0, 1]) {
        const a = p[e ? p.length - 1 : 0], b = p[e ? p.length - 2 : 1], an = Math.atan2(b[1] - a[1], b[0] - a[0]),
          len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 30) continue; g.save(); g.translate(a[0], a[1]); g.rotate(an); g.fillStyle = white;
        const s0 = Math.max(9, a[0] < 0 || a[1] < 0 ? 12 : 9);
        for (let k = -W / 2 + 1.9; k < W / 2 - 1.8; k += 1.7) g.fillRect(s0, k, 7, 0.85); g.restore();
      }
    }
    g.restore();
  }
  // lit from the sun, so it is never turned
  drawPit(g, d) { g.drawImage(this.pit(Math.abs(d.seed * 7 | 0) % 3, !!d.hard), d.x - d.r, d.y - d.r, d.r * 2, d.r * 2); }
  drawDecal(g, d) {
    g.save();
    if (d.kind === 'scorch') {
      g.globalAlpha = d.a; g.translate(d.x, d.y); g.rotate(d.seed);
      g.drawImage(this.scorch(Math.abs(d.seed * 7 | 0) % 3), -d.r, -d.r, d.r * 2, d.r * 2);
    }
    else if (d.kind === 'crater') this.drawPit(g, d);
    else if (d.kind === 'blood') {
      g.fillStyle = `rgba(70,18,13,${d.a})`;
      for (let k = 0; k < 4; k++)
        oval(g, d.x + (hash(d.seed * 99, k) - 0.5) * d.r, d.y + (hash(d.seed * 99, k + 9) - 0.5) * d.r, d.r * (0.2 + 0.3 * hash(d.seed * 99, k + 20)),
          d.r * (0.16 + 0.2 * hash(d.seed * 99, k + 30)));
    }
    else if (d.kind === 'track') {
      g.strokeStyle = `rgba(38,30,22,${d.a})`; g.lineWidth = d.w; g.setLineDash([0.12, 0.13]); g.beginPath(); g.moveTo(d.ax, d.ay);
      g.lineTo(d.bx, d.by); g.stroke();
    }
    g.restore();
  }
  drawFurniture(g, f) {
    const q = this.shadeAt(f.x, f.y), r = (x, y, w, h, c, rad = 0.05) => {
      g.fillStyle = tone(c, q); g.beginPath(); g.roundRect(x, y, w, h, rad); g.fill();
    }, v = hash(f.seed, 22);
    g.save(); g.translate(f.x, f.y); g.rotate(f.rot - (f.kind === 'crate' || f.kind === 'pallet' ? f.rot - (v - 0.5) * 0.3 : 0));
    g.globalAlpha = 0.88;
    const sh = (x, y, w, h) => { g.fillStyle = 'rgba(20,16,10,0.28)'; g.fillRect(x + 0.05, y + 0.07, w, h); };
    // Local frame: the wall is on the left (x = -0.5), the long side runs along y.
    if (f.kind === 'bed') {
      sh(-0.45, -0.95, 0.9, 1.9); r(-0.45, -0.95, 0.92, 1.9, '#7c6248'); r(-0.4, -0.9, 0.82, 1.8, '#b9b2a0');
      r(-0.4, -0.35, 0.82, 1.24, v < 0.5 ? '#6f7f86' : '#8a6654'); r(-0.3, -0.82, 0.62, 0.36, '#d4cebd', 0.1);
    }
    else if (f.kind === 'sofa') {
      sh(-0.45, -0.9, 0.8, 1.8); r(-0.45, -0.9, 0.8, 1.8, '#5f594c', 0.12); r(-0.22, -0.74, 0.54, 0.7, '#7d7563', 0.08);
      r(-0.22, 0.03, 0.54, 0.7, '#7d7563', 0.08);
    }
    else if (f.kind === 'shelf') {
      sh(-0.48, -0.9, 0.38, 1.8); r(-0.48, -0.9, 0.38, 1.8, '#6d543a');
      for (let k = 0; k < 7; k++)
        r(-0.44, -0.84 + k * 0.25, 0.28, 0.16, ['#8a5a48', '#5d6d72', '#a3946c', '#6a7252'][(hash(f.seed, k) * 4) | 0], 0.02);
    }
    else if (f.kind === 'bench') {
      sh(-0.46, -0.95, 0.66, 1.9); r(-0.46, -0.95, 0.66, 1.9, '#6c6a60'); r(-0.36, -0.6, 0.34, 0.5, '#4b4f4c'); r(-0.3, 0.2, 0.26, 0.4, '#8a7a4c');
    }
    else if (f.kind === 'table') {
      for (const [a, b] of [[-0.62, -0.4], [-0.62, 0.4], [0.62, -0.4], [0.62, 0.4]]) r(a - 0.19, b - 0.19, 0.38, 0.38, '#77603f', 0.08);
      sh(-0.45, -0.8, 0.9, 1.6); r(-0.45, -0.8, 0.9, 1.6, '#8c6d49', 0.06); g.strokeStyle = 'rgba(40,28,16,0.25)'; g.lineWidth = 0.03;
      g.strokeRect(-0.38, -0.72, 0.76, 1.44);
    }
    else if (f.kind === 'pallet') { sh(-0.5, -0.45, 1, 0.9); for (let k = 0; k < 5; k++) r(-0.5, -0.45 + k * 0.19, 1, 0.13, '#957a52', 0.01); }
    else {
      const s = 0.62 + v * 0.3; sh(-s / 2, -s / 2, s, s); r(-s / 2, -s / 2, s, s, v < 0.4 ? '#8a7048' : v < 0.7 ? '#6b7350' : '#7d7768', 0.03);
      g.strokeStyle = 'rgba(30,24,14,0.45)'; g.lineWidth = 0.045; g.strokeRect(-s / 2 + 0.06, -s / 2 + 0.06, s - 0.12, s - 0.12); g.beginPath();
      g.moveTo(-s / 2 + 0.06, -s / 2 + 0.06); g.lineTo(s / 2 - 0.06, s / 2 - 0.06); g.stroke();
    }
    g.restore();
  }
  drawChunks(g, x, y, i, n, spread, earth = false) {
    const base = earth ? tone('#5b4c3a', 1) : null, b = this.map.building[i], mat = b >= 0 ? this.wallColor(b) : this.pal.stone,
      q = this.shadeAt(x + 0.5, y + 0.5);
    for (let k = 0; k < n; k++) {
      const cx = x + 0.5 + (hash(i, k * 3 + 1) - 0.5) * spread * 1.5, cy = y + 0.5 + (hash(i, k * 3 + 2) - 0.5) * spread * 1.5,
        r = (0.09 + hash(i, k * 3 + 3) ** 2 * 0.24) * (earth ? 0.6 : 1), a = hash(i, k + 50) * TAU, m = 4 + ((hash(i, k + 60) * 3) | 0);
      const shape = (ox, oy, s) => {
        g.beginPath();
        for (let j = 0; j < m; j++) {
          const an = a + j / m * TAU, rr = r * s * (0.72 + 0.4 * hash(i + j, k + 70));
          g.lineTo(cx + ox + Math.cos(an) * rr, cy + oy + Math.sin(an) * rr);
        }
        g.closePath(); g.fill();
      };
      g.fillStyle = 'rgba(22,18,12,0.42)'; shape(this.light.x * r * 0.45, this.light.y * r * 0.45, 1.05);
      const f = (0.68 + hash(i, k + 90) * 0.42) * q; g.fillStyle = base || tone(mat, f); shape(0, 0, 1);
      g.fillStyle = tone(earth ? '#7a6851' : mat, Math.min(1.25, f * 1.2)); shape(-this.light.x * r * 0.16, -this.light.y * r * 0.16, 0.62);
    }
  }
  drawRail(g, x, y, at) {
    const line = (ax, ay, bx, by) => {
      g.lineCap = 'square'; g.strokeStyle = 'rgba(24,22,18,0.4)'; g.lineWidth = 0.3;
      seg(g, ax + this.light.x * 0.14, ay + this.light.y * 0.14, bx + this.light.x * 0.14, by + this.light.y * 0.14); g.strokeStyle = '#8f897b';
      g.lineWidth = 0.3; seg(g, ax, ay, bx, by); g.strokeStyle = '#c9c2b0'; g.lineWidth = 0.14; seg(g, ax, ay, bx, by);
    };
    if (at(x, y - 1) === T.WATER) line(x + 0.1, y + 0.12, x + 0.9, y + 0.12);
    if (at(x, y + 1) === T.WATER) line(x + 0.1, y + 0.88, x + 0.9, y + 0.88);
    if (at(x - 1, y) === T.WATER) line(x + 0.12, y + 0.1, x + 0.12, y + 0.9);
    if (at(x + 1, y) === T.WATER) line(x + 0.88, y + 0.1, x + 0.88, y + 0.9);
  }
  drawFence(g, x, y, at) {
    const wire = this.kind === 'industrial' || this.kind === 'airfield' || this.kind === 'urban',
      [cx, cy] = this.posts.get(y * this.w + x) || [x + 0.5, y + 0.5], L = this.light, join = v => v === T.FENCE || v === T.WALL || v === T.LOWWALL;
    for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const n = at(x + a, y + b); if (!join(n)) continue;
      const q = this.posts.get((y + b) * this.w + x + a), ex = q ? (cx + q[0]) / 2 : cx + a * 0.6, ey = q ? (cy + q[1]) / 2 : cy + b * 0.6;
      g.lineCap = 'butt';
      g.strokeStyle = 'rgba(20,18,12,0.32)'; g.lineWidth = 0.09; seg(g, cx + L.x * 0.4, cy + L.y * 0.4, ex + L.x * 0.4, ey + L.y * 0.4);
      if (wire) {
        g.strokeStyle = 'rgba(70,72,70,0.85)'; g.lineWidth = 0.09; seg(g, cx, cy, ex, ey); g.strokeStyle = 'rgba(190,192,186,0.7)';
        g.lineWidth = 0.04; seg(g, cx, cy, ex, ey);
      }
      else {
        g.strokeStyle = '#4c3c29'; g.lineWidth = 0.15; seg(g, cx, cy, ex, ey); g.strokeStyle = '#94795a'; g.lineWidth = 0.08; seg(g, cx, cy, ex, ey);
      }
    }
    g.fillStyle = wire ? '#4a4c4a' : '#3d3021'; g.fillRect(cx - 0.1, cy - 0.1, 0.2, 0.2); g.fillStyle = wire ? '#a5a7a1' : '#a88a66';
    g.fillRect(cx - 0.07, cy - 0.07, 0.11, 0.11);
  }
  // Fills one merged shape three times: shade side, lit side, top. Cheap, and corners join cleanly.
  relief(g, rects, color, depth) {
    const L = this.light, fill = (c, dx, dy, k) => {
      g.fillStyle = c; g.beginPath();
      for (let i = 0; i < rects.length; i += 4) g.rect(rects[i] - k + dx, rects[i + 1] - k + dy, rects[i + 2] + 2 * k, rects[i + 3] + 2 * k);
      g.fill();
    };
    fill('rgba(18,16,12,0.5)', L.x * depth * 1.6, L.y * depth * 1.6, 0.03); fill(tone(color, 0.5), 0, 0, 0.035);
    fill(tone(color, 1.32), -L.x * 0.02, -L.y * 0.02, -0.015); fill(tone(color, 0.72), L.x * 0.045, L.y * 0.045, -0.04); fill(color, 0, 0, -0.075);
  }
  arms(x, y, half, joins) {
    const r = [x + 0.5 - half, y + 0.5 - half, half * 2, half * 2];
    if (joins(x + 1, y)) r.push(x + 0.5, y + 0.5 - half, 0.52, half * 2); if (joins(x - 1, y)) r.push(x - 0.02, y + 0.5 - half, 0.52, half * 2);
    if (joins(x, y + 1)) r.push(x + 0.5 - half, y + 0.5, half * 2, 0.52);
    if (joins(x, y - 1)) r.push(x + 0.5 - half, y - 0.02, half * 2, 0.52);
    return r;
  }
  // Every piece of low wall that touches this tile: to its neighbours, or halfway into a house wall. Gives the place of a loose stone.
  stonesAt(x, y, at, fn) {
    const { w, stones } = this, p = stones.get(y * w + x) || [x + 0.5, y + 0.5, null]; let alone = true;
    for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const t = at(x + a, y + b); if (t !== T.WALL && t !== T.LOWWALL) continue; alone = false;
      if (t === T.WALL) { fn(p[0], p[1], x + 0.5 + a * 0.52, y + 0.5 + b * 0.52); continue; }
      if (a + b < 0) continue; const q = stones.get((y + b) * w + x + a) || [x + a + 0.5, y + b + 0.5]; fn(p[0], p[1], q[0], q[1]);
    }
    return alone ? p : null;
  }
  drawLowWalls(g, each, at) {
    const segs = [], blocks = [], discs = [], tiles = [], { w, stones, light: L } = this, c = this.pal.stone, H = 0.22,
      low = (x, y) => at(x, y) === T.LOWWALL, square = i => { const p = stones.get(i); return !p || p[2] === null; };
    each(T.LOWWALL, (x, y, i) => {
      tiles.push([x, y, i]); this.stonesAt(x, y, at, (...q) => segs.push(q)); const p = stones.get(i) || [x + 0.5, y + 0.5];
      if (square(i)) blocks.push([p[0] - H, p[1] - H, 2 * H]); else discs.push(p);
      // Four together are solid.
      if (low(x + 1, y) && low(x, y + 1) && low(x + 1, y + 1) && [i, i + 1, i + w, i + w + 1].every(square)) blocks.push([x + 0.5, y + 0.5, 1]);
    });
    if (!tiles.length) return; g.lineCap = 'butt'; g.lineJoin = 'round';
    // The same coats as relief(): shade side, lit side, top.
    const coat = (color, dx, dy, k) => {
      const r = H + k; g.strokeStyle = g.fillStyle = color; g.lineWidth = 2 * r; g.beginPath();
      for (const [x0, y0, x1, y1] of segs) { g.moveTo(x0 + dx, y0 + dy); g.lineTo(x1 + dx, y1 + dy); }
      g.stroke(); g.beginPath(); for (const [x, y, s] of blocks) g.rect(x - k + dx, y - k + dy, s + 2 * k, s + 2 * k);
      g.fill(); g.beginPath(); for (const [x, y] of discs) { g.moveTo(x + dx + r, y + dy); g.arc(x + dx, y + dy, r, 0, TAU); }
      g.fill();
    };
    coat('rgba(18,16,12,0.5)', L.x * 0.19, L.y * 0.19, 0.03); coat(tone(c, 0.5), 0, 0, 0.035); coat(tone(c, 1.32), -L.x * 0.02, -L.y * 0.02, -0.015);
    coat(tone(c, 0.72), L.x * 0.045, L.y * 0.045, -0.04); coat(c, 0, 0, -0.075);
    g.strokeStyle = 'rgba(50,46,38,0.35)'; g.lineWidth = 0.035; g.beginPath(); const line = (a, b, x, y) => { g.moveTo(a, b); g.lineTo(x, y); };
    for (const [x, y, i] of tiles) {                                     // joints between the stones
      if (!square(i)) {
        const [X, Y, a] = stones.get(i), o = hash(i, 30) * 0.3 - 0.15, C = Math.cos(a), S = Math.sin(a), q = X + C * o, r = Y + S * o;
        line(q - S * 0.2, r + C * 0.2, q + S * 0.2, r - C * 0.2); continue;
      }
      const joins = d => low(x + d, y) || at(x + d, y) === T.WALL, flat = joins(1) || joins(-1);
      for (let j = 0; j < 3; j++) {
        const o = (j + hash(i, j + 30) * 0.6) / 3; if (flat) line(x + o, y + 0.3, x + o, y + 0.7); else line(x + 0.3, y + o, x + 0.7, y + o);
      }
    }
    g.stroke();
  }
  drawBags(g, x, y, i, at) {
    const joins = (a, b) => at(a, b) === T.SANDBAG, hz = joins(x + 1, y) || joins(x - 1, y), vt = joins(x, y + 1) || joins(x, y - 1),
      q = this.shadeAt(x + 0.5, y + 0.5), L = this.light, col = this.biome === 'arid' ? '#bda67a' : '#a3946c';
    const row = (vert) => {
      for (let r = 0; r < 3; r++) for (let k = 0; k < 2; k++) {
        const lane = (r === 2 ? 0.5 : 0.3 + r * 0.4), along = k * 0.5 + (r === 1 ? 0.5 : 0.25) + (r === 2 ? 0.25 : 0),
          u = (along > 1 ? along - 1 : along), cx = x + (vert ? lane : u) + (hash(i, r * 5 + k) - 0.5) * 0.05,
          cy = y + (vert ? u : lane) + (hash(i, r * 5 + k + 9) - 0.5) * 0.05;
        g.save(); g.translate(cx, cy); g.rotate((vert ? Math.PI / 2 : 0) + (hash(i, r * 7 + k + 20) - 0.5) * 0.2);
        const f = (0.86 + hash(i, r * 3 + k + 40) * 0.22) * q, bag = (dx, dy, w, h, c) => {
          g.fillStyle = c; g.beginPath(); g.roundRect(dx - w / 2, dy - h / 2, w, h, h * 0.42); g.fill();
        };
        bag(0, 0, 0.55, 0.37, tone(col, f * 0.45)); bag(0, 0, 0.5, 0.32, tone(col, f * (r === 2 ? 1.02 : 0.86))); g.rotate(-(vert ? Math.PI / 2 : 0));
        bag(-L.x * 0.05, -L.y * 0.05, vert ? 0.15 : 0.32, vert ? 0.32 : 0.15, tone(col, Math.min(1.25, f * (r === 2 ? 1.22 : 1.04)))); g.restore();
      }
    };
    row(vt && !hz);
  }
  // A concrete pyramid with its top cut off: four faces, the ones towards the sun lighter.
  drawTooth(g, x, y, i) {
    const cx = x + 0.5 + (hash(i, 3) - 0.5) * 0.14, cy = y + 0.5 + (hash(i, 4) - 0.5) * 0.14, L = this.light, q = this.shadeAt(cx, cy), a = 0.52, b = 0.2, col = '#aaa598';
    g.fillStyle = 'rgba(24,22,18,0.4)'; g.fillRect(cx - a - 0.06, cy - a - 0.06, a * 2 + 0.12, a * 2 + 0.12);
    for (const [nx, ny] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      g.fillStyle = tone(col, q * (0.78 - (nx * L.x + ny * L.y) * 0.32)); g.beginPath(); const tx = -ny, ty = nx;
      g.moveTo(cx + nx * a + tx * a, cy + ny * a + ty * a); g.lineTo(cx + nx * a - tx * a, cy + ny * a - ty * a); g.lineTo(cx + nx * b - tx * b, cy + ny * b - ty * b); g.lineTo(cx + nx * b + tx * b, cy + ny * b + ty * b); g.fill();
    }
    g.fillStyle = tone(col, q * 1.12); g.fillRect(cx - b, cy - b, b * 2, b * 2);
  }
  drawContainer(g, b, ppm) {
    const c = CONTAINER_COLORS[(hash(b.seed, 3) * CONTAINER_COLORS.length) | 0], x = b.x + 0.07, y = b.y + 0.07, w = b.w - 0.14, h = b.h - 0.14,
      flat = w >= h, L = this.light;
    g.fillStyle = tone(c, 0.42); g.fillRect(x - 0.05, y - 0.05, w + 0.1, h + 0.1); g.fillStyle = c; g.fillRect(x, y, w, h);
    const step = ppm > 12 ? 0.3 : 0.5; g.fillStyle = tone(c, 0.84);
    for (let s = 0.2; s < (flat ? w : h) - 0.15; s += step) {
      if (flat) g.fillRect(x + s, y + 0.1, step * 0.45, h - 0.2); else g.fillRect(x + 0.1, y + s, w - 0.2, step * 0.45);
    }
    const rust = hash(b.seed, 8); g.fillStyle = 'rgba(96,58,34,0.28)';
    for (let k = 0; k < 4; k++) oval(g, x + hash(b.seed, k + 10) * w, y + hash(b.seed, k + 20) * h, 0.2 + rust * 0.5, 0.12 + rust * 0.25);
    g.strokeStyle = tone(c, 1.35); g.lineWidth = 0.09; g.beginPath(); g.moveTo(x, y + (L.x > 0 ? h : 0));
    if (L.x > 0) { g.lineTo(x, y); g.lineTo(x + w, y); } else { g.lineTo(x + w, y); g.lineTo(x + w, y + h); } g.stroke();
    g.strokeStyle = tone(c, 0.55); g.beginPath();
    if (L.x > 0) {
      g.moveTo(x + w, y); g.lineTo(x + w, y + h); g.lineTo(x, y + h);
    } else { g.moveTo(x, y); g.lineTo(x, y + h); g.lineTo(x + w, y + h); }
    g.stroke();
    if (b.w > 1.5 || b.h > 1.5) {
      g.fillStyle = tone(c, 0.6);
      if (flat) {
        g.fillRect(x + w - 0.16, y + 0.1, 0.05, h - 0.2); g.fillRect(x + w - 0.1, y + h / 2 - 0.03, 0.1, 0.06);
      } else { g.fillRect(x + 0.1, y + h - 0.16, w - 0.2, 0.05); g.fillRect(x + w / 2 - 0.03, y + h - 0.1, 0.06, 0.1); }
    }
    g.fillStyle = tone(c, 0.35);
    for (const [a, d] of [[0, 0], [w - 0.17, 0], [0, h - 0.17], [w - 0.17, h - 0.17]]) g.fillRect(x + a, y + d, 0.17, 0.17);
  }
  drawTank(g, b) {                                                       // storage tank or silo, seen on its lid
    const x = b.x + b.w / 2, y = b.y + b.h / 2, r = Math.min(b.w, b.h) / 2 - 0.08, L = this.light,
      c = ['#a9a89c', '#9aa09c', '#b3a88c', '#93816d'][(hash(b.seed, 2) * 4) | 0];
    g.fillStyle = tone(c, 0.42); oval(g, x, y, r + 0.08, r + 0.08);
    const lit = g.createLinearGradient(x + L.x * r, y + L.y * r, x - L.x * r, y - L.y * r); lit.addColorStop(0, tone(c, 0.72));
    lit.addColorStop(1, tone(c, 1.22)); g.fillStyle = lit; oval(g, x, y, r, r);
    const lid = g.createLinearGradient(x + L.x * r, y + L.y * r, x - L.x * r, y - L.y * r); lid.addColorStop(0, tone(c, 1.06));
    lid.addColorStop(1, tone(c, 0.96)); g.fillStyle = lid; oval(g, x, y, r * 0.86, r * 0.86);
    g.strokeStyle = tone(c, 0.7); g.lineWidth = 0.05;
    for (let k = 0; k < 8; k++) {
      const a = k / 8 * TAU + b.seed;
      seg(g, x + Math.cos(a) * r * 0.2, y + Math.sin(a) * r * 0.2, x + Math.cos(a) * r * 0.86, y + Math.sin(a) * r * 0.86);
    }
    g.fillStyle = tone(c, 0.6); oval(g, x, y, r * 0.2, r * 0.2); g.fillStyle = tone(c, 1.15);
    oval(g, x - L.x * 0.05, y - L.y * 0.05, r * 0.15, r * 0.15);
    g.fillStyle = 'rgba(110,62,34,0.3)';
    for (let k = 0; k < 5; k++) {
      const a = hash(b.seed, k) * TAU, q = r * (0.5 + 0.4 * hash(b.seed, k + 9)); oval(g, x + Math.cos(a) * q, y + Math.sin(a) * q, 0.3, 0.18);
    }
    g.strokeStyle = '#4c4a44'; g.lineWidth = 0.08; const a = hash(b.seed, 5) * TAU; g.save(); g.translate(x, y); g.rotate(a);
    for (const o of [-0.2, 0.2]) seg(g, r * 0.55, o, r + 0.05, o);
    for (let k = 0; k < 5; k++) seg(g, r * 0.58 + k * r * 0.1, -0.2, r * 0.58 + k * r * 0.1, 0.2); g.restore();
  }
  drawPlane(g, b) {                                                      // a derelict jet; the generator points the nose west or north
    const along = b.w < b.h ? Math.PI : -Math.PI / 2, x = b.x + b.w / 2, y = b.y + b.h / 2, L = this.light, burnt = hash(b.seed, 3) < 0.4,
      c = burnt ? '#5a5650' : '#8f9691', half = Math.max(b.w, b.h) / 2;
    const shape = (k, col) => {
      g.fillStyle = col;
      const p = (...v) => { g.beginPath(); for (let i = 0; i < v.length; i += 2) g.lineTo(v[i], v[i + 1]); g.closePath(); g.fill(); };
      for (const s of [-1, 1]) {
        p(1.4 + k, s * 0.5, -1.7 - k, s * (half - 0.2 + k), -3.1 - k, s * (half - 0.2 + k), -2.2 - k, s * 0.5);
        p(-4.4 + k, s * 0.4, -5.5, s * (2.7 + k), -6.4 - k, s * (2.7 + k), -6.1 - k, s * 0.4);
      }
      g.beginPath(); g.moveTo(6.6 + k, 0); g.quadraticCurveTo(4.6, -0.85 - k, 1.5, -0.95 - k); g.lineTo(-5.4, -0.72 - k); g.lineTo(-6.3 - k, -0.4);
      g.lineTo(-6.3 - k, 0.4); g.lineTo(-5.4, 0.72 + k); g.lineTo(1.5, 0.95 + k); g.quadraticCurveTo(4.6, 0.85 + k, 6.6 + k, 0); g.fill();
    };
    g.save(); g.translate(x, y); g.save(); g.translate(L.x * 1.1 * L.len, L.y * 1.1 * L.len); g.rotate(along); shape(0, 'rgba(14,14,10,0.34)');
    g.restore(); g.rotate(along);
    const co = Math.cos(along), si = Math.sin(along), ly = -(-L.x * si + L.y * co); shape(0.07, tone(c, 0.42)); shape(0, c);
    g.fillStyle = tone(c, 1.16); g.beginPath(); g.ellipse(0, ly * 0.28, 5.4, 0.4, 0, 0, TAU); g.fill();
    g.fillStyle = '#26302f'; oval(g, 3.9, 0, 1.05, 0.42); g.fillStyle = 'rgba(200,220,225,0.4)'; oval(g, 4.1, ly * 0.16, 0.7, 0.13);
    g.strokeStyle = tone(c, 0.66); g.lineWidth = 0.05;
    for (const s of [-1, 1]) { seg(g, -0.4, s * 0.9, -2.2, s * (half - 0.7)); seg(g, 0.7, s * 1.2, -1.9, s * 1.2); }
    seg(g, 2.2, -0.9, 2.2, 0.9); g.fillStyle = tone(c, 0.58); g.fillRect(-6.1, -0.12, 2.4, 0.24); g.fillStyle = 'rgba(24,20,16,0.5)';
    for (let k = 0; k < (burnt ? 9 : 4); k++)
      oval(g, (hash(b.seed, k + 4) - 0.5) * 9, (hash(b.seed, k + 20) - 0.5) * 3.4, 0.4 + hash(b.seed, k + 30) * 0.6, 0.3);
    g.restore();
  }
  drawWreck(g, b) {
    const W = Math.max(b.w, b.h), H = Math.min(b.w, b.h), L = this.light;
    if (!(b.n === b.w * b.h && H <= 3 && W >= 3 && W <= 7)) {            // a heap: twisted plates
      for (const i of b.tiles) {
        const x = i % this.w + 0.5, y = ((i / this.w) | 0) + 0.5; g.fillStyle = 'rgba(20,17,13,0.55)'; oval(g, x, y, 0.62, 0.58);
        for (let k = 0; k < 4; k++) {
          g.save(); g.translate(x + (hash(i, k) - 0.5) * 0.7, y + (hash(i, k + 8) - 0.5) * 0.7); g.rotate(hash(i, k + 16) * TAU);
          const s = 0.3 + hash(i, k + 24) * 0.5; g.fillStyle = tone('#3a322b', 1); g.fillRect(-s / 2 + 0.03, -0.12 + 0.04, s, 0.26);
          g.fillStyle = tone(['#6a4c38', '#58504a', '#7a5a42', '#4a4743'][k], 0.85 + hash(i, k + 32) * 0.3); g.fillRect(-s / 2, -0.12, s, 0.22);
          g.restore();
        }
      }
      return;
    }
    const rot = (b.h > b.w ? Math.PI / 2 : 0) + (hash(b.seed, 1) - 0.5) * 0.08 + (hash(b.seed, 2) < 0.5 ? Math.PI : 0),
      body = ['#6b4a38', '#5a5650', '#74604a', '#4e5553'][(hash(b.seed, 4) * 4) | 0], l = Math.min(W, 5) - 0.3, k = Math.min(H, 2.1) - 0.2;
    g.save(); g.translate(b.x + b.w / 2, b.y + b.h / 2); g.rotate(rot);
    const c = Math.cos(rot), s = Math.sin(rot), lx = -(L.x * c + L.y * s), ly = -(-L.x * s + L.y * c), box = (x, y, w, h, r, col) => {
      g.fillStyle = col; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill();
    };
    g.fillStyle = 'rgba(20,18,14,0.35)'; oval(g, 0.1, 0.05, l * 0.62, k * 0.72);
    for (const [a, d] of [[-0.3, -0.5], [0.3, -0.5], [-0.3, 0.5], [0.3, 0.5]]) box(a * l - 0.32, d * k - 0.1, 0.64, 0.2, 0.05, '#1c1a17');
    box(-l / 2, -k / 2, l, k, 0.3, tone(body, 0.55)); box(-l / 2 + 0.05 + lx * 0.03, -k / 2 + 0.05 + ly * 0.03, l - 0.1, k - 0.1, 0.26, body);
    box(-l * 0.28, -k / 2 + 0.14, l * 0.5, k - 0.28, 0.12, '#191714'); box(-l * 0.18, -k / 2 + 0.2, l * 0.3, k - 0.4, 0.1, tone(body, 0.82));
    g.fillStyle = 'rgba(120,66,34,0.35)';
    for (let j = 0; j < 5; j++) oval(g, (hash(b.seed, j + 5) - 0.5) * l * 0.9, (hash(b.seed, j + 15) - 0.5) * k * 0.8, 0.28, 0.16);
    g.strokeStyle = 'rgba(18,14,10,0.5)'; g.lineWidth = 0.05; seg(g, l * 0.26, -k * 0.35, l * 0.42, k * 0.36); g.restore();
  }
  wallColor(b) {
    const bd = this.map.buildings[b] && this.map.buildings[b].id === b ? this.map.buildings[b] : this.map.buildings.find(q => q.id === b),
      s = bd ? bd.roof === undefined ? b : bd.roof : 0;
    if (this.kind === 'industrial' || (this.kind === 'airfield' && hash(s * 97 | 0, 8) < 0.6))
      return ['#a3a49e', '#8d9496', '#b3aa96', '#9a7460'][(hash((s * 1000) | 0, 6) * 4) | 0];
    return this.pal.wall[(hash((s * 1000) | 0, 6) * this.pal.wall.length) | 0];
  }
  drawWalls(g, each, at) {
    const byColor = new Map(), joins = (x, y) => {
      const t = at(x, y); return t === T.WALL || t === T.WINDOW || t === T.DOOR || t === T.BREACH;
    }, L = this.light;
    const put = (i, rects) => {
      const c = this.map.building[i] >= 0 ? this.wallColor(this.map.building[i]) : this.pal.stone;
      if (!byColor.has(c)) byColor.set(c, []); byColor.get(c).push(...rects);
    };
    each(T.WALL, (x, y, i) => put(i, this.arms(x, y, 0.35, joins)));
    each(T.WINDOW, (x, y) => {                                         // the wall drops to a sill with a pane in it
      const hz = joins(x + 1, y) || joins(x - 1, y), r = (o, s, c) => {
        g.fillStyle = c; if (hz) g.fillRect(x - 0.02, y + 0.5 - s + o, 1.04, s * 2); else g.fillRect(x + 0.5 - s + o, y - 0.02, s * 2, 1.04);
      };
      r(0, 0.36, '#4a443a'); r(0, 0.32, '#b9b1a0'); r(hz ? 0.12 : 0.12, 0.12, '#8d8677'); r(0, 0.085, '#2f3b40'); r(-0.02, 0.05, '#a9c0c6');
      g.fillStyle = '#d8d2c2'; if (hz) g.fillRect(x + 0.46, y + 0.38, 0.08, 0.24); else g.fillRect(x + 0.38, y + 0.46, 0.24, 0.08);
    });
    each(T.DOOR, (x, y, i) => {
      const hz = joins(x + 1, y) || joins(x - 1, y), a = (hash(i, 3) < 0.5 ? 1 : -1) * (1 + hash(i, 4) * 0.5); g.fillStyle = 'rgba(60,48,34,0.5)';
      if (hz) g.fillRect(x, y + 0.16, 1, 0.68); else g.fillRect(x + 0.16, y, 0.68, 1);
      g.save(); g.translate(x + (hz ? 0.06 : 0.5), y + (hz ? 0.5 : 0.06)); g.rotate((hz ? 0 : Math.PI / 2) + a); g.fillStyle = 'rgba(16,12,8,0.4)';
      g.fillRect(L.x * 0.06, L.y * 0.06, 0.88, 0.1); g.fillStyle = '#4b3521'; g.fillRect(0, -0.06, 0.9, 0.12); g.fillStyle = '#8d6a44';
      g.fillRect(0.02, -0.04, 0.86, 0.06); g.restore();
    });
    for (const [c, rects] of byColor) this.relief(g, rects, c, 0.14);
  }

  // ---------- trees and roofs ----------
  paintTrees(x0, y0, x1, y1, g = this.topG, ppm = PPM) {
    g.save(); g.beginPath(); g.rect(x0 * ppm, y0 * ppm, (x1 - x0) * ppm, (y1 - y0) * ppm); g.clip();
    g.clearRect(x0 * ppm, y0 * ppm, (x1 - x0) * ppm, (y1 - y0) * ppm); g.scale(ppm, ppm);
    for (const tr of this.trees.values())
      if (tr.r && tr.x + tr.r > x0 && tr.x - tr.r < x1 && tr.y + tr.r > y0 && tr.y - tr.r < y1) this.drawTree(g, tr, 48);
    g.restore();
  }
  // Sprites are lit from the sun, so they may only be turned by a hair; the variants give the variety.
  drawTree(g, tr, px, sway = 0) { g.drawImage(this.leaf('tree', tr.v, px), tr.x - tr.r + sway, tr.y - tr.r + sway * 0.6, tr.r * 2, tr.r * 2); }
  roofStyle(b) {
    const area = b.w * b.h, r = hash(((b.roof || 0) * 1000) | 0, b.id + 5), n = b.name || '', st = b.style || '';
    if (st === 'bunker') return { form: 'flat', skin: 'gravel', color: '#7d7b6f' };
    if (/church/.test(n) || st === 'church') return { form: 'gable', skin: 'tile', color: '#5d6268', church: true };
    if (/hangar/.test(n) || (this.kind === 'airfield' && area > 220)) return { form: 'arch', skin: 'sheet', color: '#8b9189' };
    if (/barn|granary/.test(n) || st === 'barn' || (st === 'shed' && this.kind !== 'urban'))
      return { form: 'gable', skin: 'sheet', color: this.biome === 'arid' ? '#a08c68' : '#8a5140' };
    if (this.kind === 'industrial')
      return area > 110 ? { form: 'gable', skin: 'sheet', color: ['#8b9189', '#7d8a90', '#9a8f78', '#8a5f4c'][(r * 4) | 0] }
        : { form: 'flat', skin: 'gravel', color: '#8f8b80' };
    if (this.kind === 'airfield' || (this.biome === 'arid' && r < 0.72))
      return { form: 'flat', skin: 'gravel', color: this.biome === 'arid' ? '#b9a27c' : '#8f8d84' };
    if (this.kind === 'urban' && (area > 130 || (b.floors || 1) > 1 || r < 0.4))
      return { form: 'flat', skin: 'gravel', color: ['#8c8980', '#7f7f79', '#97907f'][(r * 3) | 0] };
    const cols = this.biome === 'boreal' ? ['#6b4038', '#54595c', '#6a6a60', '#4e5a50'] : ['#96634c', '#885645', '#6d6860', '#9a7152'];
    return { form: area > 45 && r > 0.45 ? 'hip' : 'gable', skin: 'tile', color: cols[(hash(((b.roof || 0) * 1000) | 0, 9) * cols.length) | 0] };
  }
  roofOf(b) {
    let r = this.roofs.get(b.id);
    if (!r) {
      r = { id: b.id, b, x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2, cv: null, fine: null, style: this.roofStyle(b), stale: true, busy: false };
      this.roofs.set(b.id, r);
    }
    return r;
  }
  // Paints a roof beside the one on show and swaps them when it is done.
  *roofJob(r, fine) {
    r.busy = true; if (!fine) r.stale = false; const cv = makeCanvas(r.w * (fine ? FINE : PPM), r.h * (fine ? FINE : PPM));
    yield* this.paintRoof(r, fine ? FINE : PPM, cv);
    const old = fine ? r.fine : r.cv; if (fine) r.fine = cv; else { r.cv = cv; if (r.fine) { r.fine.width = 1; r.fine = null; } }
    if (old) { old.width = 1; old.height = 1; } r.busy = false;
  }
  *paintRoof(r, ppm, cv) {
    const { map, w, light, known } = this, { b, style } = r, pw = r.w * ppm, ph = r.h * ppm;
    const g = cv.getContext('2d'), im = g.createImageData(pw, ph), out = im.data, tw = r.w, th = r.h, on = new Uint8Array(tw * th),
      gone = new Uint8Array(tw * th);
    for (let y = 0; y < th; y++)
      for (let x = 0; x < tw; x++) {
        const X = r.x + x, Y = r.y + y;
        if (map.buildingAt(X, Y) === b.id) {
          on[y * tw + x] = 1; const t = known[Y * w + X]; if (t === T.RUBBLE || t === T.CRATER || t === T.WRECK) gone[y * tw + x] = 1;
        }
      }
    const L = new Int16Array(tw * th), Rr = new Int16Array(tw * th), U = new Int16Array(tw * th), D = new Int16Array(tw * th);
    for (let y = 0; y < th; y++)
      for (let x = 0; x < tw; x++) {
        const i = y * tw + x; if (on[i]) { L[i] = x && on[i - 1] ? L[i - 1] : x; U[i] = y && on[i - tw] ? U[i - tw] : y; }
      }
    for (let y = th - 1; y >= 0; y--)
      for (let x = tw - 1; x >= 0; x--) {
        const i = y * tw + x; if (on[i]) { Rr[i] = x < tw - 1 && on[i + 1] ? Rr[i + 1] : x + 1; D[i] = y < th - 1 && on[i + tw] ? D[i + tw] : y + 1; }
      }
    const c = [1, 3, 5].map(k => parseInt(style.color.slice(k, k + 2), 16)), wide = b.w >= b.h, over = style.form === 'flat' ? 0.06 : 0.28,
      seed = (b.id * 71 + this.seed) & 511, half = (wide ? b.h : b.w) / 2;
    const maskAt = (x, y) => { const X = Math.floor(x), Y = Math.floor(y); return X >= 0 && Y >= 0 && X < tw && Y < th && on[Y * tw + X]; };
    const rows = Math.max(4, Math.round(6000 / pw));
    for (let py = 0; py < ph; py++, py % rows || (yield)) for (let qx = 0; qx < pw; qx++) {
      let x = (qx + 0.5) / ppm, y = (py + 0.5) / ppm, eave = false;
      if (!maskAt(x, y)) {                                             // the overhang takes the colour of the roof beside it
        let hit = false;
        for (const [a, d] of [[over, 0], [-over, 0], [0, over], [0, -over], [over, over], [-over, over], [over, -over], [-over, -over]])
          if (maskAt(x + a, y + d)) { x += a; y += d; hit = true; break; }
        if (!hit) continue; eave = true;
      }
      const X = x | 0, Y = y | 0, i = Y * tw + X, n1 = SMOOTH[((y * 9 + seed) & 511) << 9 | ((x * 9 + seed * 3) & 511)],
        n3 = GRAIN[((py + seed) & 511) << 9 | (qx & 511)];
      let hole = 0;
      for (let j = -1; j <= 1; j++)
        for (let m = -1; m <= 1; m++) {
          const a = X + m, d = Y + j;
          if (a >= 0 && d >= 0 && a < tw && d < th && gone[d * tw + a]) {
            const q = 1.25 - Math.hypot(a + 0.5 - x, d + 0.5 - y) + (n1 - 0.5) * 0.9;
            if (q > hole) hole = q;
          }
        }
      if (hole > 0.42) continue;
      const dl = x - L[i], dr = Rr[i] - x, du = y - U[i], dd = D[i] - y; let nx = 0, ny = 0, m = 0, along = 0, q = 1;
      if (style.form === 'hip') {
        m = Math.min(dl, dr, du, dd);
        if (m === dl) { nx = -1; along = y; } else if (m === dr) { nx = 1; along = y; } else if (m === du) { ny = -1; along = x; } else { ny = 1; along = x; }
      }
      else if (style.form === 'gable') {
        if (wide) { m = Math.min(du, dd); ny = du < dd ? -1 : 1; along = x; } else { m = Math.min(dl, dr); nx = dl < dr ? -1 : 1; along = y; }
      }
      else if (style.form === 'arch') {
        const a = wide ? du : dl, z = wide ? dd : dr, t = a / (a + z) * 2 - 1;
        if (wide) ny = t; else nx = t; along = wide ? x : y; m = Math.min(a, z);
      }
      const lit = -(nx * light.x + ny * light.y);
      if (style.form !== 'flat') q = 1 + lit * (style.form === 'arch' ? 0.3 : 0.24);
      if (style.skin === 'tile') {
        const co = m / 0.36, ci = Math.floor(co), fr = co - ci, ti = Math.floor(along / 0.3 + (ci & 1) * 0.5);
        q *= 0.92 + GRAIN[((ci * 53 + seed) & 511) << 9 | ((ti * 29 + (nx + 1) * 90 + (ny + 1) * 200) & 511)] * 0.17 + (n1 - 0.5) * 0.24;
        if (fr < 0.2) q *= 0.83; else if (fr > 0.82) q *= 1.07;
        const e = style.form === 'hip'
          ? Math.min(Math.abs((nx ? Math.min(du, dd) : Math.min(dl, dr)) - m), Math.abs((wide ? Math.min(du, dd) : Math.min(dl, dr)) - half))
          : Math.abs((wide ? du - dd : dl - dr) / 2);
        if (e < 0.13) q *= lit > 0 ? 1.22 : 1.08; else if (e < 0.24) q *= 0.78;
      } else if (style.skin === 'sheet') {
        const fr = along / 0.34 - Math.floor(along / 0.34), pi = Math.floor(along / 2.4);
        q *= (fr < 0.3 ? 0.88 : fr > 0.7 ? 1.07 : 1) * (0.94 + GRAIN[(pi * 77 + seed) & 511] * 0.1);
        if (style.form === 'gable' && Math.abs(wide ? du - dd : dl - dr) < 0.34) q *= 1.16;
        const cr = m / 3.1; if (cr - Math.floor(cr) < 0.03) q *= 0.82;
      } else {
        const e = Math.min(dl, dr, du, dd); q *= 0.93 + n3 * 0.12 + (n1 - 0.5) * 0.2;
        if (e < 0.42) {
          q = 1.2 + (n3 - 0.5) * 0.05; if (e > 0.34) q = 0.6;
        } else {
          const s = (dl < 1.3 && light.x > 0 ? 1.3 - dl : dr < 1.3 && light.x < 0 ? 1.3 - dr : 0) + (du < 1.3 ? 1.3 - du : 0);
          q *= 1 - Math.min(0.34, s * 0.3);
        }
      }
      let R = c[0] * q, G = c[1] * q, B = c[2] * q;
      if (style.skin === 'sheet' && n1 > 0.62) {
        const f = Math.min(0.5, (n1 - 0.62) * 2.4); R += (122 * q - R) * f; G += (78 * q - G) * f; B += (50 * q - B) * f;
      }
      if (style.skin !== 'sheet' && n1 < 0.3) { const f = (0.3 - n1) * 0.9; R += (92 - R) * f; G += (98 - G) * f; B += (70 - B) * f; }
      if (eave) { R *= 0.94; G *= 0.94; B *= 0.94; }
      if (hole > 0) { const f = 1 - Math.min(0.85, hole * 1.9); R *= f; G *= f; B *= f; }
      const o = (py * pw + qx) * 4; out[o] = R; out[o + 1] = G; out[o + 2] = B; out[o + 3] = 255;
    }
    g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(im, 0, 0);
    // Chimneys, vents and the like, kept off the holes and off the edge.
    g.save(); g.scale(ppm, ppm);
    const free = (x, y) => {
      for (let j = -1; j <= 1; j++)
        for (let m = -1; m <= 1; m++) {
          const X = Math.floor(x) + m, Y = Math.floor(y) + j;
          if (X < 0 || Y < 0 || X >= tw || Y >= th || !on[Y * tw + X] || gone[Y * tw + X]) return false;
        }
      return true;
    };
    const item = (x, y, a, d, col, tall) => {
      g.fillStyle = 'rgba(14,14,10,0.36)'; const s = tall * light.len * 0.8; g.beginPath(); g.moveTo(x, y); g.lineTo(x + a, y);
      g.lineTo(x + a + light.x * s, y + light.y * s); g.lineTo(x + a + light.x * s, y + d + light.y * s);
      g.lineTo(x + light.x * s, y + d + light.y * s); g.lineTo(x, y + d); g.closePath(); g.fill(); g.fillStyle = tone(col, 0.55);
      g.fillRect(x - 0.05, y - 0.05, a + 0.1, d + 0.1); g.fillStyle = col; g.fillRect(x, y, a, d); g.fillStyle = tone(col, 1.25);
      g.fillRect(x, y, a, 0.07); g.fillRect(light.x > 0 ? x : x + a - 0.07, y, 0.07, d);
    };
    const rnd = k => hash(b.id * 13 + k, this.seed & 1023);
    if (style.church) {
      const s = Math.min(4, Math.min(b.w, b.h) * 0.6), x = 1 + (wide ? 0.6 : (b.w - s) / 2), y = 1 + (wide ? (b.h - s) / 2 : 0.6);
      if (free(x + s / 2, y + s / 2)) {
        item(x, y, s, s, '#b9b1a0', 2.6); const m = [x + s / 2, y + s / 2];
        for (const [p, q, nx, ny] of [[[x, y], [x + s, y], 0, -1], [[x + s, y], [x + s, y + s], 1, 0], [[x + s, y + s], [x, y + s], 0, 1],
          [[x, y + s], [x, y], -1, 0]]) {
          g.fillStyle = tone('#5d6268', 1 - (nx * light.x + ny * light.y) * 0.32); g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.lineTo(...m);
          g.closePath(); g.fill();
        }
        g.strokeStyle = '#e8dfc4'; g.lineWidth = 0.16; seg(g, m[0] - 0.55, m[1], m[0] + 0.55, m[1]); seg(g, m[0], m[1] - 0.8, m[0], m[1] + 0.8);
      }
    } else if (style.form === 'flat') {
      const n = clamp(Math.round(b.w * b.h / 45), 1, 7);
      for (let k = 0; k < n; k++) {
        const x = 2.2 + rnd(k) * Math.max(0, b.w - 3.4), y = 2.2 + rnd(k + 20) * Math.max(0, b.h - 3.4), v = rnd(k + 40);
        if (!free(x + 0.4, y + 0.4)) continue;
        if (v < 0.4) {
          item(x, y, 1, 0.8, '#a7aaa4', 0.7); g.strokeStyle = '#4b4e4a'; g.lineWidth = 0.05; g.beginPath(); g.arc(x + 0.5, y + 0.4, 0.27, 0, TAU);
          g.stroke(); seg(g, x + 0.31, y + 0.21, x + 0.69, y + 0.59); seg(g, x + 0.69, y + 0.21, x + 0.31, y + 0.59);
        } else if (v < 0.65) item(x, y, 0.36, 0.36, '#8f8f88', 0.6);
        else if (v < 0.85) {
          item(x, y, 1.3, 0.7, '#6f8790', 0.18); g.fillStyle = 'rgba(230,240,242,0.35)'; g.fillRect(x + 0.1, y + 0.1, 0.45, 0.5);
        } else item(x, y, 1.6, 1.3, '#a59e8e', 1.6);
      }
    } else if (style.skin === 'tile') {
      if (b.w * b.h > 24) {
        const x = 1 + b.w * (0.22 + rnd(3) * 0.5), y = 1 + b.h * (0.3 + rnd(4) * 0.3);
        if (free(x + 0.3, y + 0.3)) { item(x, y, 0.62, 0.62, '#8d6a58', 0.9); g.fillStyle = '#1d1815'; g.fillRect(x + 0.16, y + 0.16, 0.3, 0.3); }
      }
    }
    else {
      const n = clamp(Math.round((wide ? b.w : b.h) / 6), 1, 6);
      for (let k = 0; k < n; k++) {
        const t = 1 + (k + 0.5) / n * (wide ? b.w : b.h), x = wide ? t : 1 + b.w / 2, y = wide ? 1 + b.h / 2 : t;
        if (free(x, y)) item(x - 0.35, y - 0.35, 0.7, 0.7, '#a2a49d', 0.4);
      }
    }
    g.restore();
  }

  // ---------- keeping up with the battle ----------
  mips(x0, y0, x1, y1) {
    for (const [src, half, quarter, clear] of [[this.base, this.half, this.quarter, false], [this.top, this.topHalf, this.topQuarter, true]]) {
      const w = x1 - x0, h = y1 - y0, a = half.getContext('2d'), b = quarter.getContext('2d');
      a.imageSmoothingEnabled = b.imageSmoothingEnabled = true;
      if (clear) { a.clearRect(x0 * 4, y0 * 4, w * 4, h * 4); b.clearRect(x0 * 2, y0 * 2, w * 2, h * 2); }
      a.drawImage(src, x0 * PPM, y0 * PPM, w * PPM, h * PPM, x0 * 4, y0 * 4, w * 4, h * 4);
      b.drawImage(half, x0 * 4, y0 * 4, w * 4, h * 4, x0 * 2, y0 * 2, w * 2, h * 2);
    }
  }
  // A lasting mark. kind: 'scorch' | 'crater' | 'blood' | 'track'. Drawn straight away and remembered for later repaints.
  addDecal(d) {
    if (this.disposed) return; withSeed(d);
    const list = d.kind === 'track' ? this.tracks : this.decals, most = d.kind === 'track' ? MAX_TRACKS : MAX_DECALS; list.push(d);
    if (list.length > most) list.splice(0, 60);
    if (this.ready) this.stamp(d); else if (this.base) this.wipeUnder(d);      // that piece may have been painted already
  }
  stamp(d) {
    const x0 = clamp(Math.floor(d.x - d.r), 0, this.w - 1), y0 = clamp(Math.floor(d.y - d.r), 0, this.h - 1),
      x1 = clamp(Math.ceil(d.x + d.r), x0 + 1, this.w), y1 = clamp(Math.ceil(d.y + d.r), y0 + 1, this.h);
    this.g.save(); this.g.scale(PPM, PPM); this.drawDecal(this.g, d); this.g.restore(); this.mipDirty = grow(this.mipDirty, x0, y0, x1, y1);
    for (const f of this.fine.values())
      if (f.done && x1 > f.x && x0 < f.x + CHUNK && y1 > f.y && y0 < f.y + CHUNK) {
        const g = f.cv.getContext('2d'); g.save(); g.translate(-f.x * FINE, -f.y * FINE); g.scale(FINE, FINE); this.drawDecal(g, d); g.restore();
      }
  }
  drain() {
    const { map, w } = this; const list = map.dirty.splice(0); const rects = [];
    // a few each frame, in turn
    if (this.hidden.size) {
      let n = this.canSee ? 8 : Infinity; for (const i of this.hidden) { if (n-- <= 0) break; this.hidden.delete(i); list.push(i); }
    }
    if (!list.length) return;
    let found = 0;
    for (const i of list) {
      const t = map.tiles[i]; if (t === this.known[i]) continue;
      const x = i % w, y = (i / w) | 0; if (this.canSee && !this.canSee(x + 0.5, y + 0.5)) { this.hidden.add(i); continue; }
      found |= this.turn(i, t);
      const q = rects.find(r => x > r[0] - 4 && x < r[2] + 4 && y > r[1] - 4 && y < r[3] + 4);
      if (q) {
        q[0] = Math.min(q[0], x); q[1] = Math.min(q[1], y); q[2] = Math.max(q[2], x + 1); q[3] = Math.max(q[3], y + 1);
      } else rects.push([x, y, x + 1, y + 1]);
    }
    this.refind(found); for (const r of rects) this.jobs.push(this.patch(...this.relay(...r)));
  }
  // One tile becomes another, forwards in the battle or backwards in the replay. Tells refind() what to look at again.
  turn(i, t) {
    const old = this.known[i], was = this.first[i], b = this.map.building[i]; this.known[i] = t;
    this.soft[i] = this.soft0[i]; this.hard[i] = this.hard0[i];
    if (b >= 0) { for (const r of this.roofs.values()) if (r.id === b) r.stale = true; }
    else if (t !== was) {
      if (SOFT_OF[t] !== undefined && !HARD_OF[was]) {
        if (SOFT_OF[t] !== SOFT.GRASS || SOFT_OF[was] !== undefined) this.soft[i] = SOFT_OF[t];
        if (t === T.DIRT) this.hard[i] = 0;
      } else if (HARD_OF[t]) this.hard[i] = HARD_OF[t];
    }
    if (old === T.TREE) this.trees.delete(i);
    if (t === T.TREE) { if (this.trees0.has(i)) this.trees.set(i, this.trees0.get(i)); else this.plant(i); }
    return (t === T.CONTAINER || old === T.CONTAINER || t === T.WRECK || old === T.WRECK ? 1 : 0) | (t === T.FENCE || old === T.FENCE ? 2 : 0);
  }
  refind(found) { if (found & 1) this.findBoxes(); if (found & 2) this.findFences(); }
  // New borders, heights and shadows around changed ground. Returns the part of the painting they reach.
  relay(x0, y0, x1, y1) {
    const { w, h } = this, m = this.reach; this.blur(x0, y0, x1, y1);
    const a = Math.max(0, x0 - 4), b = Math.max(0, y0 - 4), c = Math.min(w, x1 + 4), d = Math.min(h, y1 + 4); this.heights(a, b, c, d);
    const X0 = Math.max(0, a - (this.light.x < 0 ? m : 1)), X1 = Math.min(w, c + (this.light.x > 0 ? m : 1)), Y0 = Math.max(0, b - 1),
      Y1 = Math.min(h, d + m);
    this.shadows(X0, Y0, X1, Y1); return [X0, Y0, X1, Y1];
  }
  *patch(x0, y0, x1, y1) {
    yield* this.paint(this.g, x0, y0, x1, y1, PPM, x0 * PPM, y0 * PPM); this.paintTrees(x0, y0, x1, y1); this.mips(x0, y0, x1, y1); yield;
    for (const f of [...this.fine.values()]) {
      const a = Math.max(x0, f.x), b = Math.max(y0, f.y), c = Math.min(x1, f.x + f.w), d = Math.min(y1, f.y + f.h); if (a >= c || b >= d) continue;
      if (!f.done) { f.redo = true; continue; }
      yield* this.paint(f.cv.getContext('2d'), a, b, c, d, FINE, (a - f.x) * FINE, (b - f.y) * FINE);
    }
  }
  *fineChunk(f) {
    do { f.redo = false; yield* this.paint(f.cv.getContext('2d'), f.x, f.y, f.x + f.w, f.y + f.h, FINE, 0, 0); } while (f.redo);
    f.done = true;
  }
  // Everything that happened becomes visible, for the replay after the battle.
  revealAll() { this.canSee = null; }

  // ---------- the replay ----------
  // From here on the painting follows the recording. marks: every decal of the battle with the time t it was made, the oldest first.
  startReplay(marks) {
    this.canSee = null; for (const l of [this.tracks, this.decals]) for (const d of l) this.wipeUnder(d);
    marks.forEach(withSeed); this.tracks = marks.filter(d => d.kind === 'track'); this.decals = marks.filter(d => d.kind !== 'track');
    this.clock = -1;
  }
  // The moment to show. n: how many changes `tiles` holds, so standing still costs nothing.
  showAt(time, tiles, n) { this.goal = { time, tiles, n }; }
  wipe(x0, y0, x1, y1, set = this.redo) { // marks the cells under this part for a new coat
    const c = v => Math.floor(v / CELL);
    for (let y = c(Math.max(0, y0)); y <= c(Math.min(this.h, y1) - 0.01); y++)
      for (let x = c(Math.max(0, x0)); x <= c(Math.min(this.w, x1) - 0.01); x++) set.add(y * 64 + x);
  }
  wipeUnder(d) { this.wipe(d.x - d.r, d.y - d.r, d.x + d.r, d.y + d.r); }
  // Steps the ground to the chosen moment, in either direction.
  follow() {
    const { time, tiles, n } = this.goal, { known, w } = this; this.map.dirty.length = 0; this.hidden.clear();
    if (n !== this.shownN) {
      this.shownN = n; let found = 0;
      for (let i = 0; i < known.length; i++) if (known[i] !== tiles[i]) {
        const x = i % w, y = (i / w) | 0; found |= this.turn(i, tiles[i]); this.wipe(x, y, x + 1, y + 1, this.unlit);
      }
      this.refind(found);
    }
    if (time === this.clock) return;
    const upTo = (l, t) => { let a = 0, b = l.length; while (a < b) { const m = (a + b) >> 1; if (l[m].t <= t) a = m + 1; else b = m; } return a; };
    const from = this.clock; this.clock = time;
    for (const l of [this.tracks, this.decals]) {
      const a = upTo(l, from), b = upTo(l, time), few = b - a < 40;          // a new mark goes on top, one that is not made yet needs a new coat
      for (let k = Math.min(a, b); k < Math.max(a, b); k++) {
        const d = l[k]; if (b > a && few) this.stamp(d); else this.wipeUnder(d);
      }
    }
  }
  // The next piece to do again, what is in view first. False when there is nothing left (to see).
  coat(view, all) {
    const box = k => { const x = (k % 64) * CELL, y = ((k / 64) | 0) * CELL; return [x, y, Math.min(this.w, x + CELL), Math.min(this.h, y + CELL)]; };
    for (const k of this.unlit) { this.unlit.delete(k); this.wipe(...this.relay(...box(k))); return true; }
    let next = -1;
    for (const k of this.redo) {
      const [x0, y0, x1, y1] = box(k);
      if (!view || (x1 > view.x0 && x0 < view.x1 && y1 > view.y0 && y0 < view.y1)) { next = k; break; } if (all) next = k;
    }
    if (next < 0) return false; this.redo.delete(next); this.jobs.push(this.patch(...box(next))); return true;
  }
  // Call once per frame. view: the visible part of the map in metres, dev: device px per metre.
  update(budget, view, dev) {
    if (this.disposed) return; this.frame++; const until = performance.now() + budget;
    // changes wait in map.dirty until then
    if (!this.ready) { if (view) this.eye = { x: (view.x0 + view.x1) / 2, y: (view.y0 + view.y1) / 2 }; do if (this.build.next().done) break; while (performance.now() < until + 6); return; }
    if (this.goal) this.follow(); else this.drain();
    if (this.mipDirty) { const m = this.mipDirty; this.mipDirty = null; this.mips(...m); }
    const work = all => {
      while (performance.now() < until)
        if (this.jobs.length) { if (this.jobs[0].next().done) this.jobs.shift(); } else if (!this.coat(view, all)) break;
    };
    work(false);
    if (dev > SHARP && view) {
      let next = null, nd = Infinity; const mx = (view.x0 + view.x1) / 2, my = (view.y0 + view.y1) / 2;
      for (let y = Math.max(0, Math.floor(view.y0 / CHUNK)); y * CHUNK < Math.min(this.h, view.y1); y++)
        for (let x = Math.max(0, Math.floor(view.x0 / CHUNK)); x * CHUNK < Math.min(this.w, view.x1); x++) {
        const k = y * 64 + x, f = this.fine.get(k); if (f) { f.used = this.frame; if (f.done) continue; }
        const d = f ? -1 : Math.hypot((x + 0.5) * CHUNK - mx, (y + 0.5) * CHUNK - my);
        if (d < nd) { nd = d; next = { k, x: x * CHUNK, y: y * CHUNK, f }; }
      }
      if (next) {
        let f = next.f;
        if (!f) {
          this.trim(); const w = Math.min(CHUNK, this.w - next.x), h = Math.min(CHUNK, this.h - next.y);
          f = { x: next.x, y: next.y, w, h, cv: makeCanvas(w * FINE, h * FINE), done: false, redo: false, used: this.frame, alpha: 0 };
          f.job = this.fineChunk(f); this.fine.set(next.k, f);
        }
        while (!f.done && performance.now() < until) if (f.job.next().done) break;
      }
    }
    work(true);
  }
  trim() {
    if (this.fine.size < MAX_FINE) return; let k = null, u = Infinity;
    for (const [q, f] of this.fine) if (f.used < u && f.used < this.frame) { u = f.used; k = q; }
    if (k !== null) { const f = this.fine.get(k); f.cv.width = 1; f.cv.height = 1; this.fine.delete(k); }
  }

  // ---------- drawing ----------
  // Rounds to whole device pixels, so chunks that touch never show a seam.
  place(ctx, cv, xf, dpr, x, y, w, h, sx, sy, sw, sh) {
    const q = v => Math.round(v * dpr) / dpr, x0 = q(xf.ox + x * xf.scale), y0 = q(xf.oy + y * xf.scale), x1 = q(xf.ox + (x + w) * xf.scale),
      y1 = q(xf.oy + (y + h) * xf.scale);
    if (x1 <= x0 || y1 <= y0) return;
    if (sw === undefined) ctx.drawImage(cv, x0, y0, x1 - x0, y1 - y0); else ctx.drawImage(cv, sx, sy, sw, sh, x0, y0, x1 - x0, y1 - y0);
  }
  // Only the visible part of a full-map canvas, cut on whole metres.
  sheet(ctx, cv, ppm, xf, dpr, v) {
    const x0 = clamp(Math.floor(v.x0), 0, this.w), y0 = clamp(Math.floor(v.y0), 0, this.h), x1 = clamp(Math.ceil(v.x1), 0, this.w),
      y1 = clamp(Math.ceil(v.y1), 0, this.h);
    if (x1 <= x0 || y1 <= y0) return;
    this.place(ctx, cv, xf, dpr, x0, y0, x1 - x0, y1 - y0, x0 * ppm, y0 * ppm, (x1 - x0) * ppm, (y1 - y0) * ppm);
  }
  drawGround(ctx, xf, v, dpr) {
    ctx.imageSmoothingEnabled = true; const dev = xf.scale * dpr;
    if (!this.rough) { if (this.preview) this.sheet(ctx, this.preview, 1, xf, dpr, v); return; }
    const [cv, ppm] = dev <= 2.3 ? [this.quarter, 2] : dev <= 4.6 ? [this.half, 4] : [this.base, PPM]; this.sheet(ctx, cv, ppm, xf, dpr, v);
    if (dev > SHARP) for (const f of this.fine.values()) {
      if (!f.done || f.x + CHUNK < v.x0 || f.x > v.x1 || f.y + CHUNK < v.y0 || f.y > v.y1) continue;
      f.alpha = Math.min(1, f.alpha + 0.12); const a = ctx.globalAlpha; ctx.globalAlpha = a * f.alpha;
      this.place(ctx, f.cv, xf, dpr, f.x, f.y, f.w, f.h); ctx.globalAlpha = a;
    }
  }
  drawCanopy(ctx, xf, v, dpr, time = 0) {
    if (!this.rough) return; const dev = xf.scale * dpr;
    if (dev > SHARP) {
      const list = [];
      for (const t of this.trees.values())
        if (t.r && t.x + t.r > v.x0 && t.x - t.r < v.x1 && t.y + t.r > v.y0 && t.y - t.r < v.y1) { list.push(t); if (list.length > 420) break; }
      if (list.length <= 420) {
        ctx.save(); ctx.translate(xf.ox, xf.oy); ctx.scale(xf.scale, xf.scale);
        for (const t of list) this.drawTree(ctx, t, 112, Math.sin(time * 1.1 + t.x * 0.7 + t.y * 0.4) * 0.035); ctx.restore();
        return;
      }
    }
    const [cv, ppm] = dev <= 2.3 ? [this.topQuarter, 2] : dev <= 4.6 ? [this.topHalf, 4] : [this.top, PPM]; this.sheet(ctx, cv, ppm, xf, dpr, v);
  }
  // open: ids of buildings to look into. Returns nothing; fading is kept per building.
  drawRoofs(ctx, xf, v, dpr, open, dt) {
    if (!this.base) return; const base = ctx.globalAlpha, dev = xf.scale * dpr;
    for (const b of this.map.buildings) {
      const goal = open && open.has(b.id) ? 0 : 1; const have = this.roofs.get(b.id);
      let a = this.openness.get(b.id) || 0; if (have && have.cv) a += clamp(goal - a, -dt * 4, dt * 4); this.openness.set(b.id, a);
      if (b.x + b.w + 1 < v.x0 || b.x - 1 > v.x1 || b.y + b.h + 1 < v.y0 || b.y - 1 > v.y1 || a < 0.01) continue;
      const r = this.roofOf(b);
      if (this.ready && !r.busy && (r.stale || (dev > SHARP && !r.fine))) { r.busy = true; this.jobs.push(this.roofJob(r, !r.stale)); }
      if (!r.cv) continue;
      ctx.globalAlpha = base * a * a * (3 - 2 * a); this.place(ctx, dev > SHARP && r.fine ? r.fine : r.cv, xf, dpr, r.x, r.y, r.w, r.h);
    }
    ctx.globalAlpha = base;
  }
}
function withSeed(d) { if (!d.seed) d.seed = hash((d.x * 100) | 0, (d.y * 100) | 0) * TAU; return d; }
function oval(g, x, y, rx, ry) { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fill(); }
function seg(g, ax, ay, bx, by) { g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); }
function grow(r, x0, y0, x1, y1) { return r ? [Math.min(r[0], x0), Math.min(r[1], y0), Math.max(r[2], x1), Math.max(r[3], y1)] : [x0, y0, x1, y1]; }
