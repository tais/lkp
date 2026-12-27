// Paints the battlefield. The ground is shaded pixel by pixel from the tile grid (soft, noisy borders, sun shadows,
// contact shade), then walls, sandbags, hedges and so on are drawn on top as vectors. The same routine paints the
// whole map at 8 px per metre, the sharper chunks used when zoomed in, and the small patches after an explosion,
// so everything always matches. Long jobs run in slices from update().
import { T, TILES } from '../data/tiles.js';
import { TAU, clamp, lerp } from '../core/math.js';
import { fbm, noise2 } from '../core/rng.js';
import { makeCanvas } from './pencil.js';
import { tone } from './sprites.js';
import { TREES, crownSprite, treeShade } from './crowns.js';
import { derelict } from './aircraft.js';
import { oldCar } from './vehicles.js';
import { surfaces, weave, woven } from './surfaces.js';
import { findWear, scatter } from './wear.js';
import { paintRoof } from './roofs.js';
import { furnishRoom, drawPiece, drawHouseWalls, ageStones } from './rooms.js';

export const PPM = 8;                 // px per metre of the base painting
const FINE = 20;                      // px per metre of the close-up chunks
const CHUNK = 32;                     // metres
const SHARP = 13;                     // from this many device px per metre the close-up chunks are used
const MAX_FINE = 20;                  // close-up chunks kept in memory
const SPM = 4;                        // shadow map samples per metre
const MAX_DECALS = 420, MAX_TRACKS = 900;
const NONE = { all: null, cracks: null };
const SLOW = 0.00021;                 // ms for one pixel of the rough ground, three times what an Apple M1 needs: a computer that takes longer does without the extras, see paint()
const TASTE = 9;                      // metres between them, see buildAll()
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
// a and b: the two sides of a row, fill: how much of the ground it covers, plant: how many plants in a metre of row, lump: how much they differ,
// lie: how easily rain and wind lay it down.
const CROP = {
  wheat: { a: [178, 156, 98], b: [150, 128, 76], soil: [138, 116, 76], gap: 0.46, fill: 0.72, plant: 30, lump: 0.5, lie: 1 },
  maize: { a: [110, 128, 56], b: [70, 90, 40], soil: [104, 86, 60], gap: 0.8, fill: 0.62, plant: 46, lump: 1.1, lie: 0 },
  beet: { a: [98, 122, 60], b: [66, 86, 44], soil: [112, 92, 66], gap: 0.62, fill: 0.5, plant: 52, lump: 1.2, lie: 0 },
  plough: { a: [128, 106, 78], b: [88, 71, 52], soil: [106, 87, 63], gap: 0.7, fill: 0.5, plant: 40, lump: 0.6, lie: 0 },
  tall: { a: [128, 130, 76], b: [102, 108, 62], soil: [112, 112, 66], gap: 0.9, fill: 0.8, plant: 24, lump: 1, lie: 0.6 },
  hay: { a: [172, 158, 100], b: [142, 132, 80], soil: [126, 118, 72], gap: 2.2, fill: 0.8, plant: 20, lump: 0.7, lie: 0.5 },
};
const STANDS = new Map([['wheat', 0.6], ['maize', 0.7], ['tall', 0.6], ['hay', 0.3], ['beet', 0.2]].map(([k, v]) => [CROP[k].soil, v]));   // metres, for the shadow at the edge of a field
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
// What every field needs, whatever it looks like. For a quiet moment before the first battle.
export function* warmGround() { noiseTables(); yield; yield* weave(cloudNoise); }
export function cloudNoise(x, y) { noiseTables(); return SMOOTH[((y | 0) & 511) << 9 | ((x | 0) & 511)]; }
// How far a border of soft ground strays from the grid, in metres, never much more than one.
const stray = (n, m) => { const e = (n - 0.5) * 4; return e / (1.25 + (e < 0 ? -e : e) * 0.7) + (m - 0.5) * 0.8; };
// 129 steps from one colour through a second to a third, for the pixel loop.
const ramp = (a, b, c) => Float32Array.from({ length: 387 }, (_, i) => { const t = ((i / 3) | 0) / 64, k = i % 3; return t < 1 ? a[k] + (b[k] - a[k]) * t : b[k] + (c[k] - b[k]) * (t - 1); });
const hash = (a, b = 0) => {
  let n = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};

// ---------- small painted sprites ----------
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
const F_HARD = 1, F_IN = 2, F_CRATER = 4, F_RUBBLE = 8, F_SOFTMIX = 16, F_SPOIL = 32, F_WEAR = 64, F_LITTER = 128;   // F_WEAR: a path, a rut or long grass, F_LITTER: leaves under trees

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
    this.turns = 0; this.drawnMap = null;
    this.map = map; this.w = map.w; this.h = map.h; this.kind = map.kind || spec.kind || 'village';
    this.biome = LAND[map.biome] ? map.biome : LAND[spec.biome] ? spec.biome : 'temperate';
    this.seed = (map.seed || spec.seed || 1) | 0; this.light = daylight(spec.hour === undefined ? 12 : spec.hour);
    this.pal = LAND[this.biome]; this.decals = []; this.tracks = []; this.fine = new Map(); this.jobs = []; this.ready = false; this.progress = 0;
    this.frame = 0; this.rich = true; this.pace = Infinity;   // see paint()
    this.offX = (hash(this.seed, 1) * 512) | 0; this.offY = (hash(this.seed, 2) * 512) | 0;
    this.spare = null; this.kits = new Map(); this.sprites = new Map(); this.roofs = new Map(); this.openness = new Map(); this.disposed = false;
    this.preview = null; this.base = null; this.top = null; this.lived = false; this.build = this.buildAll();
    this.rough = false; // true once there is a painting of the whole field to show, however coarse
  }
  // The ground as it is drawn, for who asks about it before a click: what changed where nobody can see it is still the old here. The map itself when that is the same.
  get ground() { return this.hidden.size || this.map.dirty.length ? Object.assign(this.drawnMap ??= Object.create(this.map), { tiles: this.known || this.first, version: this.turns }) : this.map; }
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
    yield* this.traceRoads(); yield; 
    for (let y = 0; y < h; y += 48) { this.blur(0, y, w, Math.min(h, y + 48)); yield; }
    this.waterDepth(); yield;
    for (let y = 0; y < h; y += 48) { this.heights(0, y, w, Math.min(h, y + 48)); yield; }
    for (let y = 0; y < h; y += 24) { this.shadows(0, y, w, Math.min(h, y + 24)); yield; }
    this.base = makeCanvas(w * PPM, h * PPM); this.g = this.base.getContext('2d');
    this.half = makeCanvas(w * 4, h * 4); this.quarter = makeCanvas(w * 2, h * 2); yield;
    this.top = makeCanvas(w * PPM, h * PPM); this.topG = this.top.getContext('2d');
    this.topHalf = makeCanvas(w * 4, h * 4); this.topQuarter = makeCanvas(w * 2, h * 2); yield;
    this.g.fillStyle = `rgb(${this.pal.mid.join(',')})`; this.g.fillRect(0, 0, w * PPM, h * PPM);
    for (let v = 0; v < 20; v++) { this.leaf(v < 12 ? 'tree' : v < 16 ? 'bush' : 'hedge', v < 12 ? v : v & 3, 48); yield; }
    // A few pixels from everywhere first. The browser translates a loop that runs often, and starts again whenever something comes along that it has not seen before.
    { const n = Math.ceil(w / TASTE), m = Math.ceil(h / TASTE) - 1, a = new Uint8ClampedArray(n * m * 4); for (const flat of woven() ? [true, false] : [true]) this.shadeRows(a, 0, 0, n, 0, m, 1 / TASTE, flat); } yield;
    // First the whole field at a quarter of the detail: a true picture within a second, also of a large one. In bands, so that no frame waits for it.
    const rough = this.quarter.getContext('2d'), crowns = this.topQuarter.getContext('2d'), blow = (from, to, ppm, y, n) => { const g = to.getContext('2d'); g.imageSmoothingEnabled = true; g.drawImage(from, 0, y * 2, w * 2, n * 2, 0, y * ppm, w * ppm, n * ppm); };
    for (let y = 0; y < h; y += CHUNK) {
      const n = Math.min(CHUNK, h - y); yield* this.paint(rough, 0, y, w, y + n, 2, 0, y * 2); yield; this.paintTrees(0, y, w, y + n, crowns, 2); yield;
      blow(this.quarter, this.half, 4, y, n); blow(this.topQuarter, this.topHalf, 4, y, n); blow(this.quarter, this.base, PPM, y, n); yield; blow(this.topQuarter, this.top, PPM, y, n); yield;
    }
    this.rough = true; this.rich = this.pace < SLOW;
    yield* weave(cloudNoise); yield* findWear(this); yield; this.wearFlags(); this.lived = true; yield;   // what the rough picture can do without
    // Then properly, roofs and all, piece by piece from where the player is looking.
    const left = []; for (let y = 0; y < h; y += CHUNK) for (let x = 0; x < w; x += CHUNK) left.push({ x, y, x1: Math.min(w, x + CHUNK), y1: Math.min(h, y + CHUNK) });
    for (const all = left.length; left.length;) {
      const e = this.eye || { x: w / 2, y: h / 2 }, far = c => (c.x + CHUNK / 2 - e.x) ** 2 + ((c.y + CHUNK / 2 - e.y) * 1.3) ** 2; let k = 0; for (let i = 1; i < left.length; i++) if (far(left[i]) < far(left[k])) k = i;
      const { x, y, x1, y1 } = left.splice(k, 1)[0]; yield* this.paint(this.g, x, y, x1, y1, PPM, x * PPM, y * PPM);
      this.paintTrees(x, y, x1, y1); this.mips(x, y, x1, y1); this.progress = 1 - left.length / all; yield;
      for (const b of this.map.buildings) if (b.x + b.w / 2 >= x && b.x + b.w / 2 < x1 && b.y + b.h / 2 >= y && b.y + b.h / 2 < y1) { yield* this.roofJob(this.roofOf(b), false); yield; }
    }
    this.ready = true; this.spare = this.stock();
  }
  // Made before they are needed, one a frame, when nothing else is left to do.
  *stock() { for (let v = 0; v < 3; v++) { this.scorch(v); yield; this.pit(v, false); yield; this.pit(v, true); yield; } for (let v = 0; v < 8; v++) { this.leaf(v < 4 ? 'bush' : 'hedge', v & 3, 112); yield; } }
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
    this.waterD = new Float32Array(n); this.kinds = new Uint8Array(n);
    this.wear = new Int8Array(n * SPM * SPM); this.litter = new Uint8Array(n); this.worn = new Uint8Array(n);   // see wear.js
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
        if (DUG.has(t)) { if (this.dug[q]) sp += wt2; else cr += wt2; } else if (t === T.RUBBLE) rb += this.scrap(q) ? 0 : wt2;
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
        for (let m = -1; m <= 2; m++) { const q = clamp(y + j, 0, h - 1) * w + clamp(x + m, 0, w - 1); if (this.soft[q] !== s0 || (s0 === 3 && this.fieldOf[q] !== this.fieldOf[i])) { softPure = false; break; } }   // two fields side by side are a border too
      let q = 0; for (let k = 1; k < 6; k++) { const v = W[k]; if (v[i] || v[i + r] || v[i + d] || v[i + r + d]) q |= 1 << k; } this.kinds[i] = q;      // which hard kinds the pixel loop has to look at
      if (!pure) f |= F_HARD; if (!softPure) f |= F_SOFTMIX;
      if (this.inside[i] || this.inside[i + r] || this.inside[i + d] || this.inside[i + r + d]) f |= F_IN;
      if (this.crater[i] || this.crater[i + r] || this.crater[i + d] || this.crater[i + r + d]) f |= F_CRATER;
      if (this.spoil[i] || this.spoil[i + r] || this.spoil[i + d] || this.spoil[i + r + d]) f |= F_SPOIL;
      if (this.rubble[i] || this.rubble[i + r] || this.rubble[i + d] || this.rubble[i + r + d]) f |= F_RUBBLE;
      this.flags[i] = f | this.wornAt(i, r, d);
    }
  }
  wornAt(i, r, d) { const a = this.worn; return (a[i] | a[i + r] | a[i + d] | a[i + r + d]) * F_WEAR; }
  wearFlags() { const { w, h, flags } = this; for (let i = 0; i < w * h; i++) flags[i] |= this.wornAt(i, i % w < w - 1 ? 1 : 0, i < w * (h - 1) ? w : 0); }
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
      if (k === this.fields.length) this.fields.push({ c: Math.cos(a), s: Math.sin(a), ...CROP[crop], id: k * 37, bare: crop === 'plough', sun: -(Math.cos(a) * this.light.x + Math.sin(a) * this.light.y) });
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
    // Old earth crumbles and is overgrown: clods on the bank and grass that leans against it from outside. outline() keeps the hole on the right hand.
    const dry = this.biome === 'arid', green = dry ? this.pal.dry : this.pal.mid; g.save(); g.lineCap = 'round';
    for (const [o, color, width] of [[0, c(soil, 0.74, 0.45), 0.13], [20, c(soil, 1.28, 0.4), 0.09], [40, c(green, 0.66, 0.5), 0.05], [60, c(green, 1, 0.6), 0.04]]) {
      g.beginPath(); for (const l of loops) for (let q = 0; q < l.length; q++) {
        const [x, y] = l[q], [x1, y1] = l[(q + 1) % l.length], d = Math.hypot(x1 - x, y1 - y) || 1, i = (x * 16) | 0, j = (y * 16) | 0, r = hash(i, j + o + 1), far = o < 40 ? 0.05 + r * 0.4 : 0.42 + r * 0.3, X = x + (y1 - y) / d * far, Y = y - (x1 - x) / d * far;
        if (o < 40) { g.moveTo(X, Y); g.lineTo(X + 0.03, Y); } else if (hash(i, j + o) < 0.6) for (let k = -3; k < 4; k++) { const u = X + k * 0.07 + (hash(i, j + k) - 0.5) * 0.12, v = Y + (hash(j, i + k) - 0.5) * 0.12; g.moveTo(u, v + 0.05); g.lineTo(u + k * 0.02, v - 0.07 - hash(i + k, j) * 0.08); }
      }
      g.strokeStyle = color; g.lineWidth = width; g.stroke();
    }
    g.restore();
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
    const r = near >= 3 ? 1.5 + hash(i, 12) * 0.7 : 1.9 + hash(i, 12) * 0.9, s = this.seed & 0xffff, mix = hash(i, 15); let wood = 0;
    for (let j = Math.max(0, y - 4); j <= Math.min(this.h - 1, y + 4); j++) for (let m = Math.max(0, x - 4); m <= Math.min(w - 1, x + 4); m++) if (this.known[j * w + m] === T.TREE) wood++;
    // In a wood the same kinds stand together, others in between. Trees on their own are of one kind for each garden or row.
    const v = wood > 4 ? (mix < 0.6 ? clamp((noise2(x / 11, y / 11, s + 21) - 0.5) * 1.7 + 0.5, 0, 0.999) * 8 : mix * 97 % 8) | 0 : 8 + (mix < 0.7 ? hash((x / 20 | 0) + s, y / 20 | 0) * 4 : mix * 97 % 4) | 0;
    this.trees.set(i,
      { x: x + 0.5 + (hash(i, 13) - 0.5) * 0.5, y: y + 0.5 + (hash(i, 14) - 0.5) * 0.5, r, v, a: hash(i, 16) * TAU });
  }
  furnish(c, big) { furnishRoom(this, c, big, hash); }
  hull(x, y) { return !!this.isHull && this.isHull(x + 0.5, y + 0.5); }
  findBoxes() {
    const t = this.known, { w } = this; this.boxes = []; this.jets = new Set();   // jets: their tiles, the drawing brings its own shadow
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
        && c.tiles.length < W * H * 0.55; if (plane) for (const i of c.tiles) this.jets.add(i);
      this.boxes.push({ kind: plane ? 'plane' : 'wreck', x: c.x0, y: c.y0, w: W, h: H, n: c.tiles.length, tiles: c.tiles, seed: c.first });
    }
  }

  // ---------- roads ----------
  // Finds centre lines by measuring the road's width in many directions, so markings and wear follow curves.
  *traceRoads() {
    const { w, h, hard } = this; const lanes = this.lanes = [];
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
    const { soft0, hard0 } = this; yield* run(i => soft0[i] === SOFT.DIRT && !hard0[i] && !this.inside[i] && !this.fieldOf[i], 1.5, 6, 14, 'track');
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
    const { w, map, offX, offY } = this, W = w * SPM, N = SMOOTH; let low = false;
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
      else if (t === T.CONTAINER) v = 2.6; else if (t === T.WRECK && !this.hull(x, y)) v = this.jets.has(i) ? 0 : 1.1;
      const o = y * SPM * W + x * SPM, S0 = this.soft, C = SOFT.CROPS, wild = !v && (this.flags[i] & F_SOFTMIX) && (S0[i] === C || S0[i + 2] === C || S0[i - 2] === C || S0[i + 2 * w] === C || S0[i - 2 * w] === C), high = v || wild ? v : this.standing(i);
      for (let j = 0; j < SPM; j++) for (let k = o + j * W, e = k + SPM; k < e; k++) { H[k] = high; HI[k] = inner; }
      if (wild || (t === T.HEDGE && b < 0)) for (let j = 0; j < SPM; j++) {
        const Y = y + (j + 0.5) / SPM, r1 = ((Y * 6 + offY) & 511) << 9, r2 = ((Y * 23 + offY) & 511) << 9, r3 = ((Y * 40) & 511) << 9, r4 = ((Y * 6 + offX + 99) & 511) << 9;
        for (let m = 0; m < SPM; m++) {
          const X = x + (m + 0.5) / SPM; if (!wild) { H[o + j * W + m] = 1 + N[r3 | ((X * 40) & 511)]; continue; }
          const n2 = N[r2 | ((X * 23 + offX) & 511)], u = clamp(X + stray(N[r1 | ((X * 6 + offX) & 511)], n2), 0, w - 1) | 0, q = clamp(Y + stray(N[r4 | ((X * 6 + offY + 57) & 511)], n2), 0, this.h - 1) | 0;
          H[o + j * W + m] = this.standing(q * w + u);                      // the same wandering edge as in the painting
        }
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
      if (t === T.BUSH) round(x + 0.5, y + 0.5, 0.8, 0.9);
    }
  }
  standing(i) { if (this.soft[i] !== SOFT.CROPS || this.hard[i]) return 0; const F = this.fields[this.fieldOf[i]]; return F ? (F.high ??= STANDS.get(F.soil) || 0) : 0; }   // how high the crop is
  get reach() { return Math.ceil(7 * this.light.len) + 1; }   // longest shadow in metres
  // Sweeps away from the sun: each row inherits the shadow height of the row before, a little lower.
  shadows(x0, y0, x1, y1) {
    const { w, h, H, HI, S, light } = this, W = w * SPM, m = this.reach, slope = light.x / light.y;
    const ax = Math.max(0, x0 - m) * SPM, bx = Math.min(w, x1 + m) * SPM, all = x0 === 0 && x1 === w, on = all && this.swept?.y === y0 && this.swept, ay = (on ? y0 : Math.max(0, y0 - m - 8)) * SPM, by = y1 * SPM, n = bx - ax;   // on: goes on where the band above ended
    const drop = Math.hypot(1, slope) / SPM / light.len;
    let A = on ? on.A : new Float32Array(n), B = new Float32Array(n), C = on ? on.C : new Float32Array(n), D = new Float32Array(n);
    const from = new Int32Array(n), part = new Float64Array(n), { inside, known } = this; for (let x = 0; x < n; x++) { const sx = clamp(x - slope, 0, n - 1.001); from[x] = sx; part[x] = sx - from[x]; }
    for (let y = ay; y < by; y++) {
      const write = y >= y0 * SPM, tiles = ((y / SPM) | 0) * w, go = y > ay || on, k1 = y * W + ax, k0 = y > 0 ? k1 - W : k1;
      for (let x = 0; x < n; x++) {
        const i = from[x], f = part[x], k = k1 + x;
        let a = 0, c = 0;
        if (go) {
          const p = A[i], q = H[k0 + i], u = A[i + 1], v = H[k0 + i + 1]; a = (p > q ? p : q) * (1 - f) + (u > v ? u : v) * f - drop;
          const r = C[i], s = HI[k0 + i], t = C[i + 1], z = HI[k0 + i + 1]; c = (r > s ? r : s) * (1 - f) + (t > z ? t : z) * f - drop;
        }
        B[x] = a > 0 ? a : 0; D[x] = c > 0 ? c : 0;
        if (write) {
          const gx = ax + x; if (gx < x0 * SPM || gx >= x1 * SPM) continue;
          const tile = tiles + ((gx / SPM) | 0), indoor = inside[tile] > 0 && !RUIN.has(known[tile]);
          let v = indoor ? D[x] * 1.5 : (B[x] - (H[k] < 0.75 ? H[k] : 0) - 0.05) * 1.35; v = v > 1 ? 1 : v < 0 ? 0 : v; v = v * v * (3 - 2 * v);
          if (indoor) {
            let near = 0; if (gx >= 2 && HI[k - 2] > 0.9) near++;
            if (gx < W - 2 && HI[k + 2] > 0.9) near++; if (y >= 2 && HI[k - 2 * W] > 0.9) near++;
            if (y < h * SPM - 2 && HI[k + 2 * W] > 0.9) near++; v = 1 - (1 - v) * (1 - near * 0.12);
          }
          S[k] = v * 255;
        }
      }
      let t = A; A = B; B = t; t = C; C = D; D = t;
    }
    this.swept = all && y1 < h ? { y: y1, A, C } : null; this.sky(x0, y0, x1, y1); this.leafShade(x0, y0, x1, y1);
  }
  covered(tile) { return this.inside[tile] > 0 && !RUIN.has(this.known[tile]); }
  // Less sky, less light: the ground beside anything tall gets softly darker over a metre and a quarter.
  sky(x0, y0, x1, y1) {
    const { w, h, H, S } = this, W = w * SPM, R = 5, X0 = x0 * SPM, X1 = x1 * SPM, Y0 = y0 * SPM, Y1 = y1 * SPM, n = X1 - X0 + 2 * R + 1, m = Y1 - Y0 + 2 * R + 1, sum = new Uint32Array((n + 1) * (m + 1));
    for (let y = 0; y < m; y++) {
      const at = clamp(Y0 - R + y, 0, h * SPM - 1) * W, o = (y + 1) * (n + 1) + 1; let run = 0;
      for (let x = 0; x < n; x++) { const X = X0 - R + x; if (H[at + (X < 0 ? 0 : X >= W ? W - 1 : X)] > 0.75) run++; sum[o + x] = sum[o + x - n - 1] + run; }
    }
    const D = 2 * R + 1, all = D * D;
    const box = (x, y, p, q) => { const a = (y - Y0) * (n + 1) + x - X0, b = a + q * (n + 1); return sum[b + p] - sum[b] - sum[a + p] + sum[a]; };
    for (let Y = y0; Y < y1; Y++) for (let X = x0; X < x1; X++) {
      if (!box(X * SPM, Y * SPM, D + SPM - 1, D + SPM - 1) || this.covered(Y * w + X)) continue;                    // nothing tall near this tile
      for (let y = Y * SPM; y < Y * SPM + SPM; y++) for (let x = X * SPM; x < X * SPM + SPM; x++) {
        const f = box(x, y, D, D) / all, i = y * W + x; if (f && H[i] <= 0.75) S[i] = 255 - (255 - S[i]) * (1 - (f > 0.5 ? 0.5 : f) * 0.9);
      }
    }
  }
  // The shadow of each tree has the form of the tree, a ragged edge and spots of light in it, and lies where the sun throws it.
  leafShade(x0, y0, x1, y1) {
    const { w, S, light: L } = this, W = w * SPM, X0 = x0 * SPM, X1 = x1 * SPM, Y0 = y0 * SPM, Y1 = y1 * SPM, at = Math.hypot(L.x, L.y) || 1, lx = L.x / at, ly = L.y / at;
    for (const t of this.trees.values()) {
      if (!t.r) continue; const { cone, star, high, open } = treeShade(this.biome, t.v), r = t.r * 0.94, tip = Math.min(star ? 5.8 : 99, (2.4 + t.r * 0.9) * L.len * high), a1 = Math.max(0, tip - r), a0 = star ? a1 : a1 * 0.3, f = r * 1.29;   // from a0 to a1 it has its full width
      const X = lx * tip, Y = ly * tip, ax = t.x - f + Math.min(0, X), bx = t.x + f + Math.max(0, X), ay = t.y - f + Math.min(0, Y), by = t.y + f + Math.max(0, Y);
      if (bx < x0 || ax > x1 || by < y0 || ay > y1) continue;
      const xs = Math.max(X0, Math.floor(ax * SPM)), xe = Math.min(X1, bx * SPM), ye = Math.min(Y1, by * SPM), rr = 1 / (r * r);
      for (let y = Math.max(Y0, Math.floor(ay * SPM)); y < ye; y++) { const dy = (y + 0.5) / SPM - t.y, n1 = ((y * 5.3 + 77) & 511) << 9, n2 = ((y * 2.1) & 511) << 9; for (let x = xs; x < xe; x++) {
        const i = y * W + x, was = S[i]; if (was > 241) continue; const dx = (x + 0.5) / SPM - t.x, c = dx * ly - dy * lx; if (c > f || c < -f) continue; const a = dx * lx + dy * ly, u2 = (a * a + c * c) * rr;
        const d = a < a0 ? a - a0 : a > a1 ? a - a1 : 0, q = star ? Math.sqrt(d * d + c * c) / (r * (0.62 + 0.42 * Math.abs(Math.sin(Math.atan2(c, d) * 4.5 + t.a)))) : !cone ? Math.sqrt(d * d + c * c) / r : a < 0 ? Math.sqrt(u2) : a > tip ? 9 : Math.abs(c) / (r * (1 - a / tip * 0.86)); let v = u2 < 1.66 ? 0.7 - u2 * 0.42 : 0; if (star && a > 0 && a < a1 && c < 0.45 && c > -0.45) v = Math.max(v, Math.min(0.92, 1.3 - Math.abs(c) * 2.9));   // the trunk of a palm
        if (q < 1.31) {
          const n = SMOOTH[n1 | ((x * 5.3) & 511)]; let z = (1 - q + (SMOOTH[n2 | ((x * 2.1 + 99) & 511)] - 0.5) * 0.45 + (n - 0.5) * 0.4) * 4; if (z > 1) z = 1;
          if (n > 0.6) z *= 1 - open * Math.min(1, (n - 0.6) * 7); if (z < 0.9 && a > 0 && a < a1 && c < 0.16 && c > -0.16) z = 0.9;   // the trunk
          if (z > v) v = z;
        }
        v *= 242; if (v > was && !this.covered(((y / SPM) | 0) * w + ((x / SPM) | 0))) S[i] = v;
      } }
    }
  }
  shadeAt(x, y) {
    const i = clamp((y * SPM) | 0, 0, this.h * SPM - 1) * this.w * SPM + clamp((x * SPM) | 0, 0, this.w * SPM - 1);
    return 1 - this.S[i] / 255 * this.light.shade;
  }

  // ---------- the pixel loop ----------
  // A slow computer shades the ground at half the size, a quarter of the work. What stands on it is as sharp as ever.
  *paint(g, x0, y0, x1, y1, ppm, dx, dy) {
    const k = this.rich || ppm < 5 ? 1 : 2, q = ppm / k, pw = (x1 - x0) * q, ph = (y1 - y0) * q, small = k > 1 && makeCanvas(pw, ph), to = small ? small.getContext('2d') : g, im = to.createImageData(pw, ph);
    const step = Math.max(4, Math.round(9000 / pw));
    for (let r = 0; r < ph; r += step) { const c = performance.now(); this.shadeRows(im.data, x0, y0, pw, r, Math.min(ph, r + step), q, ppm < 5); this.pace = Math.min(this.pace, (performance.now() - c) / (pw * Math.min(step, ph - r))); yield; }
    // No pause between these two, or a wall would blink for a frame.
    to.putImageData(im, small ? 0 : dx, small ? 0 : dy); g.save(); g.beginPath(); g.rect(dx, dy, pw * k, ph * k); g.clip(); if (small) { g.imageSmoothingEnabled = true; g.drawImage(small, dx, dy, pw * k, ph * k); small.width = small.height = 1; }
    g.translate(dx - x0 * ppm, dy - y0 * ppm); g.scale(ppm, ppm);
    this.details(g, x0, y0, x1, y1, ppm); g.restore();
  }
  // The colours of all kinds of ground, made once for a scale and kept, so that the loop in shadeRows() has its own names to itself: that is a good deal faster.
  colours(ppm, flat) {
    const { w, h, soft, crater, bare, waterD, fieldOf, fields, pal, light, offX, offY, wear, rich } = this, key = `${ppm}${flat}${rich}`, had = this.kits.get(key); if (had) return had;
    const N = SMOOTH, G = GRAIN, SW = w * SPM, SH = h * SPM, arid = this.biome === 'arid', fine = ppm > 12;
    const { lush: gl, mid: gm, dry: gd, soil: s1, soil2: s2, sand } = pal, roadC = arid ? [134, 126, 112] : [108, 106, 101];
    // The crater field between the tiles, so its slope runs on smoothly over their borders.
    const depth = (x, y) => {
      const X = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x, Y = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y, u = X | 0, v = Y | 0, a = X - u, b = Y - v,
        i = v * w + u;
      return (crater[i] * (1 - a) + crater[i + 1] * a) * (1 - b) + (crater[i + w] * (1 - a) + crater[i + w + 1] * a) * b;
    };
    const hw = new Float32Array(6);
    // The painted textures, not used in the first rough painting. P holds what the functions below know about this pixel and the colour they give back:
    // 0 1 2 colour, x, y, lush, n1 n2 n3 noise from large to small, blades, clods, worn (1) or overgrown (-1), and one more large noise.
    const { all: TX, cracks: CK } = flat ? NONE : surfaces(cloudNoise), U = 1 / 255, bs = fine ? 20 : 12, soften = flat ? 0.3 : fine ? 1 : 0.95, green = this.kind === 'urban' ? 0 : 1,
      P = new Float64Array(13), wet = !arid, F0 = {};
    const wearAt = (x, y) => {
      const X = x * SPM - 0.5, Y = y * SPM - 0.5, x1 = X < 0 ? 0 : X > SW - 1.001 ? SW - 1.001 : X, y1 = Y < 0 ? 0 : Y > SH - 1.001 ? SH - 1.001 : Y, u = x1 | 0, v = y1 | 0, a = x1 - u, b = y1 - v, k = v * SW + u;
      return ((wear[k] * (1 - a) + wear[k + 1] * a) * (1 - b) + (wear[k + SW] * (1 - a) + wear[k + SW + 1] * a) * b) / 127;
    };
    const mix = (c0, c1, c2, f) => { P[0] += (c0 - P[0]) * f; P[1] += (c1 - P[1]) * f; P[2] += (c2 - P[2]) * f; };
    const { grass: GR, earth: ER } = (this.ramps ||= { grass: ramp(gd, gm, gl), earth: ramp(s1, s1.map((v, k) => (v + s2[k]) / 2), s2) });
    // Rows of plants that follow the field, with thin places, wheel marks, and corn that lies down here and there. Ploughed land is ridges of clods.
    const crops = i => {
      const F = fields[fieldOf[i]] || fields[1]; if (!F) { P[0] = gm[0]; P[1] = gm[1]; P[2] = gm[2]; return; }
      const x = P[3], y = P[4], n1 = P[6], n2 = P[7], fa = F.a, fb = F.b, fs = F.soil, own = bare[i] + (n1 - 0.5) * 0.3, across = x * F.c + y * F.s + (n1 - 0.5) * 0.3, along = y * F.c - x * F.s, u = across / F.gap, row = Math.floor(u), fr = u - row,
        side = (0.5 - fr) * F.sun;
      if (F.bare) {
        const lit = 0.5 + side * 0.9 * soften + (P[10] - 0.5) * 0.8, q = 0.985 + (n1 - 0.5) * 0.2 + (n2 - 0.5) * 0.14 + (P[5] - 0.5) * 0.1; P[0] = (fb[0] + (fa[0] - fb[0]) * lit) * q; P[1] = (fb[1] + (fa[1] - fb[1]) * lit) * q; P[2] = (fb[2] + (fa[2] - fb[2]) * lit) * q;
        const g = (0.24 - bare[i]) * 3 + (P[9] - 0.5) * 1.6 + (n2 - 0.5) - 0.2; if (g > 0) mix(gm[0], gm[1], gm[2], g > 0.7 ? 0.7 : g); return;
      }
      const tx = fine ? (TX[((along * bs + F.id) & 511) << 9 | ((across * bs) & 511)] & 255) * U - 0.5 : P[9] - 0.5, pn = flat ? 0 : N[((row * 61 + F.id) & 511) << 9 | ((along * F.plant * (fine ? 1 : 0.5)) & 511)] - 0.5, v = Math.abs(fr - 0.5) * 2; const thin = Math.max(0, Math.min(0.5, (own - 0.62) * 1.5)); let k = soften;
      const low = (0.36 - own) * 5 * F.lie; if (low > 0) k *= 1 - (low > 0.85 ? 0.85 : low);
      let on = (F.fill - thin + pn * F.lump * (fine ? 1 : 0.5) + (n2 - 0.5) * (fine ? 0.35 : 0.2) - v) * 2.4 + 0.5; on = Math.max(0, Math.min(1, on)) * k + (1 - k) * (F.fill - thin * 0.8);
      const t = across / 15, tr = t - Math.floor(t), d1 = Math.abs(tr - 0.013), d2 = Math.abs(tr - 0.133), d = Math.min(d1, d2) * 15; if (d < 0.3) { const q = (0.3 - d) * 6; on *= 1 - (q > 1 ? 1 : q) * (0.55 + n2 * 0.4); }
      if (P[11] > 0) on *= 1 - P[11];
      const lit = 0.5 + side * 0.8 * k + tx * (fine ? 0.8 : 0.4), q = 1.01 + (P[5] - 0.5) * 0.22 + (n1 - 0.5) * 0.18 + tx * 0.12 + (n2 - 0.5) * 0.08 + (P[8] - 0.5) * 0.06, e = (0.95 + P[10] * 0.18) * (1 - on * 0.16);
      const u0 = fs[0] * e, u1 = fs[1] * e, u2 = fs[2] * e; P[0] = u0 + ((fb[0] + (fa[0] - fb[0]) * lit) * q - u0) * on; P[1] = u1 + ((fb[1] + (fa[1] - fb[1]) * lit) * q - u1) * on; P[2] = u2 + ((fb[2] + (fa[2] - fb[2]) * lit) * q - u2) * on;
    };
    // Colour of one class of ground at a point. Grass and earth are written out in one piece with the mixing: Firefox does not take functions of this size into a loop, and calling them costs more than what they do.
    const shadeSoft = (cls, i) => {
      if (cls === 3) { crops(i); return; }
      const n1 = P[6], n2 = P[7], n3 = P[8], bl = P[9], cl = P[10], wv = P[11]; let bald = 1, more = 0, r = 0, g = 0, b = 0, part = 0; // bald: how much of it is earth
      if (cls === 0) {
        bald = bare[i] * 5 + n1 * 2.1 + n2 * 1.3 - bl * 1.5 - 4.45; if (wv > 0) { const k = wv * 2.6 + n2 * 2.2 - bl * 1.5 - 0.85; if (k > bald) bald = k; } else more = wv * -0.45; if (bald < 0) bald = 0; else if (bald > 1) bald = 1;
      } else if (cls === 1) { const p = n1 * 1.5 + bl * 1.9 + n2 * 1.1 - bare[i] * 3.4 - 1.68 - (wv < 0 ? wv * 3.6 : wv * 2.4); if (p > 0) bald = 1 - (p > 1 ? 1 : p) * (arid ? 0.55 : 0.85); }   // what grows again
      else {
        const q = 0.88 + n3 * 0.05 + cl * 0.14 + (n1 - 0.5) * 0.16 + (flat ? 0 : Math.sin((P[3] * 1.3 + P[4] * 2.6 + n1 * 9 + n2 * 1.4) * 2.1) * 0.016); r = sand[0] * q; g = sand[1] * q; b = sand[2] * q;
        const p = n2 * 2.4 + bl * 1.8 - bare[i] * 3 - 1.64; if (p > 0) { const e = 0.78 + bl * 0.34, f = p > 0.55 ? 0.55 : p; r += (gd[0] * e - r) * f; g += (gd[1] * e - g) * f; b += (gd[2] * e - b) * f; }   // dry tufts
        if (wv > 0) { const k = wv * 1.7 + (n2 - 0.5) * 1.4 + (0.5 - cl) * 0.6 - 0.3; if (k > 0) part = k > 0.9 ? 0.9 : k; } if (!part) { P[0] = r; P[1] = g; P[2] = b; return; }
      }
      if (cls !== 2 && bald < 1) {
        const t = P[5] + more + n1 * 0.55 + n2 * 0.34 + bl * 0.12 - 0.505, k = (t <= 0 ? 0 : t >= 1 ? 128 : (t * 128) | 0) * 3; let q = 0.84 + n2 * 0.12 + bl * 0.2 + n3 * 0.04; if (n2 > 0.6) q -= (n2 - 0.6) * (0.75 - bl * 0.6);
        r = GR[k] * q; g = GR[k + 1] * q; b = GR[k + 2] * q; part = bald; if (!part) { P[0] = r; P[1] = g; P[2] = b; return; }
      }
      const q = 0.83 + cl * 0.27 + n3 * 0.08, f = n1 * 0.9 + n2 * 0.4 - cl * 0.2 - 0.2, k = (f <= 0 ? 0 : f >= 1 ? 128 : (f * 128) | 0) * 3, e0 = ER[k] * q, e1 = ER[k + 1] * q, e2 = ER[k + 2] * q;
      if (cls !== 2 && bald === 1) { P[0] = e0; P[1] = e1; P[2] = e2; } else { P[0] = e0 + (r - e0) * (1 - part); P[1] = e1 + (g - e1) * (1 - part); P[2] = e2 + (b - e2) * (1 - part); }
    };
    const shadeHard = (cls, i, wt) => {
      const x = P[3], y = P[4], n1 = P[6], n2 = P[7], n3 = P[8]; let r, g, b, m = 0;                                                     // m: something green in the seams
      const old = flat ? 0.5 : N[((y * 2.6 + offX + n3) & 511) << 9 | ((x * 2.6 + offY + n2 * 1.6) & 511)], ck = flat || cls > 3 ? 0 : CK[((y * 14 + x * 4 + offY) & 511) << 9 | ((x * 14 - y * 4 + offX) & 511)] * U;   // old: large stains and patches
      if (cls === 1) {
        let q = 0.915 + n3 * 0.1 + (n1 - 0.5) * 0.09 + (n2 - 0.5) * 0.05 + (old - 0.5) * 0.16; if (ck > 0.1) q *= 1 - ck * (old < 0.45 ? 0.3 : 0.16); if (old > 0.7) q -= (old - 0.7) * 0.3;
        r = roadC[0] * q; g = roadC[1] * q; b = roadC[2] * q;
        if (wt < 0.97) { const f = (0.97 - wt) * (0.3 + n2 * 0.6 + P[10] * 0.4); r += (s1[0] - r) * f; g += (s1[1] - g) * f; b += (s1[2] - b) * f; }
      } else if (cls === 2) {
        const ix = Math.floor(x / 0.8), v = y / 0.8 + (ix & 1) * 0.5, iy = Math.floor(v), fx = x / 0.8 - ix, fy = v - iy, t = G[((iy * 57) & 511) << 9 | ((ix * 131) & 511)];
        let q = 0.94 + t * 0.08 + (n3 - 0.5) * 0.06 + (n1 - 0.5) * 0.08 + (old - 0.5) * 0.12; if (fx < 0.09 || fy < 0.09) { q *= 0.89; m = (n2 - 0.42) * 0.9 + (0.5 - old) * 0.5; } else if (ck > 0.1 && t > 0.6) q *= 1 - ck * 0.22;
        const c = (t * 97) % 1 * 4 - 2; r = (150 + c) * q; g = 146 * q; b = (135 - c) * q; if (arid) { r += 14; g += 5; b -= 8; }
      } else if (cls === 3) {
        const fx = x / 4.5, fy = y / 4.5, ix = Math.floor(fx), iy = Math.floor(fy), t = G[((iy * 91) & 511) << 9 | ((ix * 47) & 511)];
        let q = 0.93 + t * 0.09 + (n3 - 0.5) * 0.07 + (n1 - 0.5) * 0.1 + (n2 - 0.5) * 0.06 + (old - 0.5) * 0.14; if (fx - ix < 0.022 || fy - iy < 0.022) { q *= 0.84; m = (n2 - 0.38) * 0.9; } else if (ck > 0.1 && t > 0.72) q *= 1 - ck * 0.24; if (n1 > 0.8) q *= 1 - (n1 - 0.8) * 0.9;
        r = 152 * q; g = 149 * q; b = 139 * q;
      } else if (cls === 4) {
        const X = x - 0.5 < 0 ? 0 : x - 0.5 > w - 1.001 ? w - 1.001 : x - 0.5, Y = y - 0.5 < 0 ? 0 : y - 0.5 > h - 1.001 ? h - 1.001 : y - 0.5, u = X | 0, v = Y | 0, p = X - u, o = Y - v, k = v * w + u,
          dp = (waterD[k] * (1 - p) + waterD[k + 1] * p) * (1 - o) + (waterD[k + w] * (1 - p) + waterD[k + w + 1] * p) * o, a = dp / 4.6 + (n1 - 0.5) * 0.3 + (old - 0.5) * 0.35, f = a < 0 ? 0 : a > 1 ? 1 : a,
          rp = N[((y * 26 + offY + n1 * 30) & 511) << 9 | ((x * 9 + offX) & 511)], sp = N[((y * 61 + n2 * 24) & 511) << 9 | ((x * 21 + offY) & 511)];
        let q = 0.945 + (rp - 0.5) * 0.17 + (sp - 0.5) * 0.12 + (1 - f) * (1 - f) * (P[10] - 0.5) * 0.3; if (rp > 0.68) q += (rp - 0.68) * (0.35 + sp * 0.5);     // the bed shows where it is shallow
        r = (104 - 54 * f) * q; g = (118 - 44 * f) * q; b = (102 - 20 * f) * q;
      } else {
        const q = 0.92 + n3 * 0.09 + (n1 - 0.5) * 0.14, fr = x / 3 - Math.floor(x / 3); r = 158 * q; g = 151 * q; b = 134 * q; if (fr < 0.025) { r *= 0.8; g *= 0.8; b *= 0.8; }
      }
      if (m > 0) { if (m > 0.35) m = 0.35; r += (gm[0] * 0.8 - r) * m; g += (gm[1] * 0.8 - g) * m; b += (gm[2] * 0.8 - b) * m; }
      P[0] = r; P[1] = g; P[2] = b;
    };
    const dead0 = s2[0] * 0.6 + s1[0] * 0.4 + 6, dead1 = s2[1] * 0.6 + s1[1] * 0.4, dead2 = s2[2] * 0.6 + s1[2] * 0.4 - 8;   // brown leaves
    // Ruts and paths: pressed flat, lit on the side away from the sun, and with water in them where it is low.
    const trodden = (u, v) => {
      const wv = P[11]; let q = 1 - wv * 0.09; if (!flat) { const e = (wv - wearAt(u - light.x * 0.22, v - light.y * 0.22)) * (wv - 0.45) * 2; q -= e < -0.16 ? -0.16 : e > 0.2 ? 0.2 : e; } P[0] *= q; P[1] *= q; P[2] *= q;
      if (wet && wv > 0.62) { const m = (0.36 - P[6] - (P[7] - 0.5) * 0.25) * 9 + (wv - 0.8) * 2, p = m > 1 ? 0.72 : m * 0.72; if (p > 0) { const e = p < 0.3 ? 1.06 : 0.96 + P[8] * 0.05; mix(82 * e, 86 * e, 81 * e, p); } }
    };
    // Natural ground. At a border the two strongest kinds round a wandering position lie over each other: the taller one grows over the lower in tufts, crops end in stalks.
    const height = (c, crop, n2, bl, cl) => (c === 0 ? (crop ? bl * 1.1 + n2 * 0.9 : bl * 2.1 + n2 * 2.2) : c === 3 ? bl * 0.9 + n2 * 0.4 : c === 1 || crop ? cl : n2 * 1.6);
    // The tile of crop that a place belongs to: the field that has most of the four tiles round it, so two fields do not meet in steps.
    const plot = (X, Y) => {
      const u = X | 0, v = Y | 0, i = v * w + u, a = X - u, b = Y - v, q = fieldOf[i], near = ((Y + 0.5) | 0) * w + ((X + 0.5) | 0); if (soft[i] === 3 && soft[near] === 3 && fieldOf[i + 1] === q && fieldOf[i + w] === q && fieldOf[i + w + 1] === q) return near;
      let best = i, most = -1; for (let k = 0; k < 4; k++) { const m = i + (k >> 1) * w + (k & 1); if (soft[m] !== 3) continue; let n = 0; for (let j = 0; j < 4; j++) { const o = i + (j >> 1) * w + (j & 1); if (soft[o] === 3 && fieldOf[o] === fieldOf[m]) n += (j & 1 ? a : 1 - a) * (j > 1 ? b : 1 - b); } if (n > most) { most = n; best = m; } }
      return best;
    };
    const border = (X, Y) => { // round this place lie two kinds or more
      const n2 = P[7] - 0.5, bl = P[9] - 0.5, cl = P[10] - 0.5, u = X | 0, v = Y | 0, a = X - u, b = Y - v; let i = v * w + u; const A = soft[i], c2 = soft[i + 1], c3 = soft[i + w], c4 = soft[i + w + 1], w2 = a * (1 - b), w3 = (1 - a) * b, w4 = a * b;
      let one = A, wa = (1 - a) * (1 - b), C = -1, k = i, wb = 0; // A and C: the two kinds, wa and wb: how much there is of them
      if (c2 === A) wa += w2; else { C = c2; k = i + 1; wb = w2; } if (c3 === A) wa += w3; else if (C < 0 || (c3 !== C && w3 > wb)) { C = c3; k = i + w; wb = w3; } else if (c3 === C) wb += w3; if (c4 === A) wa += w4; else if (C < 0 || (c4 !== C && w4 > wb)) { C = c4; k = i + w + 1; wb = w4; } else if (c4 === C) wb += w4;
      const crop = A === 3 || C === 3, earthy = !crop && A * C === 2 ? 0.75 : crop && A !== 0 && C !== 0 && (fields[fieldOf[A === 3 ? i : k]] || F0).bare ? 1.2 : 2.2; // earth and sand run into each other
      const f = 0.5 + (wa - wb + 4 * wa * wb * (height(A, crop, n2, bl, cl) - height(C, crop, n2, bl, cl))) * earthy, soften = rich && !flat; if (A === 3) i = plot(X, Y); else if (C === 3) k = plot(X, Y); let at = i; if (f <= (soften ? 0.94 : 0.5)) { one = C; at = k; }
      shadeSoft(one, at); if (soften && f <= 0.94 && f > 0.06) { const r = P[0], g = P[1], b = P[2], q = 1 - f; shadeSoft(A, i); P[0] = P[0] * f + r * q; P[1] = P[1] * f + g * q; P[2] = P[2] * f + b * q; }
    };
    const softAt = (near, gx, gy, fl) => {
      const n2 = P[7] - 0.5, bl = P[9] - 0.5, cl = P[10] - 0.5;
      if (fl & F_SOFTMIX) {
        const jx = gx + stray(P[6], P[7]), jy = gy + stray(P[12], P[7]), X = jx < 0 ? 0 : jx > w - 1.001 ? w - 1.001 : jx, Y = jy < 0 ? 0 : jy > h - 1.001 ? h - 1.001 : jy, i = (Y | 0) * w + (X | 0), A = soft[i];
        if (A !== soft[i + 1] || A !== soft[i + w] || A !== soft[i + w + 1]) border(X, Y); else shadeSoft(A, A === 3 ? plot(X, Y) : i);
      } else shadeSoft(soft[near], near);
      if (fl & F_HARD) {                                                // trodden verge beside roads, wet earth beside water
        const e = (hw[1] + hw[2] + hw[3]) * 1.15 + (n2 * 0.4 - bl * 0.5) * green;
        if (e > 0.2) { const k = 0.96 + cl * 0.2; mix(s1[0] * k, s1[1] * k, s1[2] * k, e > 0.75 ? 0.55 : e - 0.2); }
        const we = hw[4] * 1.7 - bl * 0.35; if (we > 0.12 && hw[4] > 0.01) { const k = 0.8 + cl * 0.2; mix(s2[0] * k, s2[1] * k * 1.02, s2[2] * k * 1.04, we > 0.92 ? 0.8 : we - 0.12); }
      }
    };
    const kit = { P, hw, TX, bs, green, GR, ER, dead: [dead0, dead1, dead2], depth, wearAt, mix, crops, shadeSoft, shadeHard, trodden, plot, border, softAt }; this.kits.set(key, kit); return kit;
  }
  shadeRows(out, X0, Y0, pw, r0, r1, ppm, flat = ppm < 5) {
    const { w, h, soft, flags, inside, W, crater, spoil, rubble, lush, bare, hill, hard, S, pal, light, room, rooms, offX, offY, wear, litter, kinds, known } = this,
      { P, hw, TX, bs, green, GR, dead: [dead0, dead1, dead2], depth, wearAt, mix, crops, shadeSoft, shadeHard, trodden, plot, border, softAt } = this.colours(ppm, flat), { soil: s1, soil2: s2 } = pal;
    const N = SMOOTH, G = GRAIN, U = 1 / 255, SW = w * SPM, SH = h * SPM, [, wr, wp, wc, ww, wb] = W, k255 = light.shade / 255, edge = ppm * 0.42, fine = ppm > 12; let R = 0, Gc = 0, B = 0;
    // What only depends on the column, once for all rows of a piece.
    let cols = this.cols; if (!cols || cols.X0 !== X0 || cols.pw !== pw || cols.ppm !== ppm) {
      cols = this.cols = { X0, pw, ppm, KX: new Float64Array(pw), KG: new Float64Array(pw), KI: new Int32Array(pw), K1: new Int32Array(pw), K2: new Int32Array(pw), KT: new Int32Array(pw), K4: new Int32Array(pw), KW: new Int32Array(pw), KS: new Int32Array(pw), KF: new Float64Array(pw) };
      for (let c = 0; c < pw; c++) {
        const x = X0 + (c + 0.5) / ppm; cols.KX[c] = x; cols.KG[c] = x - 0.5 < 0 ? 0 : x - 0.5 > w - 1.001 ? w - 1.001 : x - 0.5; cols.KI[c] = cols.KG[c];
        cols.K1[c] = (x * 6 + offX) & 511; cols.K2[c] = (x * 23 + offX) & 511; cols.KT[c] = (x * bs + offX) & 511; cols.K4[c] = (x * 6 + offY + 57) & 511; cols.KW[c] = clamp(Math.floor(x * SPM - 0.5), 0, SW - 2); const s = clamp(x * SPM - 0.5, 0, SW - 1.001); cols.KS[c] = s; cols.KF[c] = s - (s | 0);
      }
    }
    const { KX, KG, KI, K1, K2, KT, K4, KW, KS, KF } = cols;
    const so = k => (known[k] === T.WALL || known[k] === T.WINDOW ? 1 : 0);
    for (let r = r0; r < r1; r++) {
      const y = Y0 + (r + 0.5) / ppm, gy = clamp(y - 0.5, 0, h - 1.001), ty = gy | 0, fy = gy - ty; let o = r * pw * 4;
      const sy = clamp(y * SPM - 0.5, 0, SH - 1.001), sy0 = sy | 0, sfy = sy - sy0;
      const v1 = y * 6 + offY, fv1 = v1 - (v1 | 0), nr1b = ((v1 + 1) & 511) << 9, nr1 = ((y * 6 + offY) & 511) << 9,
        nr2 = ((y * 23 + offY) & 511) << 9, tr = ((y * bs + offY) & 511) << 9, v4 = y * 6 + offX + 99, fv4 = v4 - (v4 | 0), nr4 = (v4 & 511) << 9, nr4b = ((v4 + 1) & 511) << 9, nrw = clamp(Math.floor(y * SPM - 0.5), 0, SH - 2) * SW;
      let was = -1, fl = 0, l0 = 0, l1 = 0, h0 = 0, h1 = 0, was2 = -1, s0 = 0, s1b = 0; const top = 1 - fy, half = fy < 0.5 ? 0 : w, sTop = 1 - sfy;   // what runs in a straight line along the row is worked out once a tile
      for (let c = 0; c < pw; c++, o += 4) {
        const x = KX[c], gx = KG[c], tx = KI[c], fx = gx - tx, i = ty * w + tx, near = i + half + (fx < 0.5 ? 0 : 1);
        if (i !== was) { was = i; fl = flags[i]; l0 = lush[i] * top + lush[i + w] * fy; l1 = lush[i + 1] * top + lush[i + w + 1] * fy - l0; h0 = hill[i] * top + hill[i + w] * fy; h1 = hill[i + 1] * top + hill[i + w + 1] * fy - h0; }
        const a = (1 - fx) * top, b = fx * top, cc = (1 - fx) * fy, d = fx * fy;
        let n1 = N[nr1 | K1[c]]; const n2 = N[nr2 | K2[c]], mt = flat ? 0 : TX[tr | KT[c]], n3 = flat ? G[tr | KT[c]] : (mt >> 16) * U;
        if (fine) {
          const u = x * 6 + offX, fu = u - (u | 0), a1 = N[nr1 | ((u + 1) & 511)], b0 = N[nr1b | (u & 511)], b1 = N[nr1b | ((u + 1) & 511)];
          n1 = (n1 + (a1 - n1) * fu) * (1 - fv1) + (b0 + (b1 - b0) * fu) * fv1;
        }
        let done = false, indoor = false;
        if (fl & F_IN && inside[i] * a + inside[i + 1] * b + inside[i + w] * cc + inside[i + w + 1] * d > 0.5) {
          const rm = rooms[room[near]] || rooms[1] || { style: 2, along: true, tone: 1 }; indoor = done = true;
          const by = so(i) * a + so(i + 1) * b + so(i + w) * cc + so(i + w + 1) * d, foul = (by > 0.6 ? 0.76 : 1 - by * by * 0.66) * (1 - Math.max(0, n1 - 0.6) * 0.55); // darker along the walls and where the dirt is
          if (rm.style === 0) {
            const u = rm.along ? x : y, v = rm.along ? y : x, bi = Math.floor(v / 0.19), fr = v / 0.19 - bi,
              sh = G[((bi * 37) & 511) << 9 | (rm.along ? 5 : 77)], ln = u / 2.3 + sh * 4, li = Math.floor(ln),
              t = G[((bi * 71 + li * 13) & 511) << 9 | 33];
            let q = (0.76 + t * 0.24 + (N[((v * 40) & 511) << 9 | ((u * 5 + bi * 40) & 511)] - 0.5) * 0.26) * rm.tone * foul;
            if (fr < 0.14) q *= 0.78; if (ln - li < 0.014) q *= 0.76; q *= 1 - Math.max(0, n2 - 0.6) * 0.4; R = 150 * q; Gc = 124 * q; B = 94 * q;
          } else if (rm.style === 4) {
            const st = (N[((y * 30 + x * 9) & 511) << 9 | ((x * 44 - y * 12 + 512) & 511)] - 0.62 + by * 0.12) * 2.2, k = st < 0 ? 0 : st > 0.4 ? 0.4 : st, q = (0.86 + n3 * 0.1 + (n1 - 0.5) * 0.24 + (n2 - 0.5) * 0.1) * rm.tone * foul; R = (128 + 34 * k) * q; Gc = (113 + 34 * k) * q; B = (90 + 12 * k) * q;   // trodden earth, with chaff in it
          } else if (rm.style !== 2) {
            const z = rm.style === 3 ? 0.3 : 0.45, ix = Math.floor(x / z), iy = Math.floor(y / z), ex = x / z - ix, ey = y / z - iy, own = G[((iy * 57 + 9) & 511) << 9 | ((ix * 31) & 511)];
            let q = (rm.style === 1 && (ix + iy) & 1 ? 0.92 : 1) * rm.tone * (0.9 + own * 0.12 + n3 * 0.05 + (n1 - 0.5) * 0.14) * foul;
            if (ex < 0.07 || ey < 0.07) q *= 0.83; if (own > 0.975) q *= 0.72; if (rm.style === 3) { R = 142 * q; Gc = 112 * q; B = 92 * q; } else { R = 148 * q; Gc = 141 * q; B = 127 * q; }
          } else { const cr = n1 - 0.5, q = (0.84 + n3 * 0.09 + (n1 - 0.5) * 0.3 + (n2 - 0.5) * 0.12 - (cr < 0.006 && cr > -0.006 && n2 > 0.42 ? 0.16 : 0)) * rm.tone * foul; R = 130 * q; Gc = 126 * q; B = 117 * q; }
        }
        if (!done) {
          const bl = flat ? 0.5 : (mt & 255) * U; let cls = hard[i], quick = false, wv = 0, n5 = 0;
          if (fl & F_SOFTMIX) { n5 = N[nr4 | K4[c]]; if (fine) { const u = x * 6 + offY + 57, fu = u - (u | 0), a1 = N[nr4 | ((u + 1) & 511)], b0 = N[nr4b | (u & 511)], b1 = N[nr4b | ((u + 1) & 511)]; n5 = (n5 + (a1 - n5) * fu) * (1 - fv4) + (b0 + (b1 - b0) * fu) * fv4; } }
          if (fl & F_WEAR) { const s = wear[nrw + KW[c] + ((n2 * 1.9999999) | 0) + (mt >> 7 & 1) * SW]; wv = fine || s > 70 ? wearAt(x + n2 * 0.34 - 0.17, y + bl * 0.2 - 0.1) : s / 127; }   // for faint wear from afar one of the four samples round it will do
          let one = 0, at = near, mx = 0, my = 0; const lu = l0 + l1 * fx, open = cls === 0 && !(fl & F_HARD);
          if (open) {
            one = soft[near];
            if (fl & F_SOFTMIX) { // the same wandering place as in softAt(): with one kind of ground all round it there is nothing to mix
              const jx = gx + stray(n1, n2), jy = gy + stray(n5, n2), X = jx < 0 ? 0 : jx > w - 1.001 ? w - 1.001 : jx, Y = jy < 0 ? 0 : jy > h - 1.001 ? h - 1.001 : jy; mx = X; my = Y; at = (Y | 0) * w + (X | 0); one = soft[at]; if (one !== soft[at + 1] || one !== soft[at + w] || one !== soft[at + w + 1]) one = -1; else if (one === 3) at = plot(X, Y);
            }
            if (one === 0 && wv <= 0.45 && !(fl & F_LITTER) && bare[at] * 5 + n1 * 2.1 + n2 * 1.3 - bl * 1.5 <= 4.45 && (wv <= 0 || wv * 2.6 + n2 * 2.2 - bl * 1.5 <= 0.85)) { // the grass of shadeSoft() without a detour: most of all pixels are this
              const v = lu + (wv < 0 ? wv * -0.45 : 0) + n1 * 0.55 + n2 * 0.34 + bl * 0.12 - 0.505, k = (v <= 0 ? 0 : v >= 1 ? 128 : (v * 128) | 0) * 3; let q = 0.84 + n2 * 0.12 + bl * 0.2 + n3 * 0.04; if (n2 > 0.6) q -= (n2 - 0.6) * (0.75 - bl * 0.6);
              R = GR[k] * q; Gc = GR[k + 1] * q; B = GR[k + 2] * q; if (wv > 0.05) { q = 1 - wv * 0.09; R *= q; Gc *= q; B *= q; } quick = true;
            }
          }
          if (!quick) {
            let second = -1, cover = 1, weight = 1; P[3] = x; P[4] = y; P[5] = lu; P[6] = n1; P[7] = n2; P[8] = n3; P[9] = bl; P[10] = flat ? 0.5 : ((mt >> 8) & 255) * U; P[11] = wv; P[12] = n5;
            if (fl & F_HARD) {
              const has = kinds[i];
              hw[1] = has & 2 ? wr[i] * a + wr[i + 1] * b + wr[i + w] * cc + wr[i + w + 1] * d : 0;
              hw[2] = has & 4 ? wp[i] * a + wp[i + 1] * b + wp[i + w] * cc + wp[i + w + 1] * d : 0;
              hw[3] = has & 8 ? wc[i] * a + wc[i + 1] * b + wc[i + w] * cc + wc[i + w + 1] * d : 0;
              hw[4] = has & 16 ? ww[i] * a + ww[i + 1] * b + ww[i + w] * cc + ww[i + w + 1] * d : 0;
              hw[5] = has & 32 ? wb[i] * a + wb[i + 1] * b + wb[i + w] * cc + wb[i + w + 1] * d : 0;
              hw[0] = 1 - hw[1] - hw[2] - hw[3] - hw[4] - hw[5] + (n2 - 0.5) * 0.3 + (n1 - 0.5) * 0.16 + (hw[1] + hw[3]) * (bl - 0.45) * 0.7 * green; cls = 0; let m1 = hw[0], m2 = -1;
              for (let k = 1; k < 6; k++) if (has >> k & 1) { const v = hw[k]; if (v > m1) { m2 = m1; second = cls; m1 = v; cls = k; } else if (v > m2) { m2 = v; second = k; } }
              weight = m1; cover = 0.5 + (m1 - (m2 < 0 ? 0 : m2)) * edge; if (cover >= 1) cover = 1;
            }
            if (open) { if (one < 0) border(mx, my); else if (one === 3) crops(at); else shadeSoft(one, at); } else if (cls === 0) softAt(near, gx, gy, fl); else shadeHard(cls, near, weight);
            if (cover < 1 && second >= 0) {
              const r1 = P[0], g1 = P[1], b1 = P[2];
              if (second === 0) softAt(near, gx, gy, fl); else shadeHard(second, near, 1 - weight);
              mix(r1, g1, b1, cover);
            }
            if (cls === 0) { if (fl & F_LITTER) {
              const v = (litter[i] * a + litter[i + 1] * b + litter[i + w] * cc + litter[i + w + 1] * d) * U * 1.3 + (n2 - 0.5) * 1.6 + (0.5 - bl) * 1.2 - 0.35, k = v > 0.8 ? 0.8 : v; if (k > 0) { const q = 0.72 + P[10] * 0.34 + (bl - 0.5) * 0.3; P[0] += (dead0 * q - P[0]) * k; P[1] += (dead1 * q - P[1]) * k; P[2] += (dead2 * q - P[2]) * k; }
            } if (wv > 0.45) trodden(x + n2 * 0.34 - 0.17, y + bl * 0.2 - 0.1); else if (wv > 0.05) { const q = 1 - wv * 0.09; P[0] *= q; P[1] *= q; P[2] *= q; } }
            R = P[0]; Gc = P[1]; B = P[2];
            if (fl & F_HARD && hw[1] + hw[5] > 0.02 && hw[2] + hw[3] > 0.02) {   // kerb: a pale stone line with a dark gutter
              const k = hw[2] + hw[3] - hw[1] - hw[5];
              if (k > 0 && k < 0.3) {
                const q = 0.96 + n3 * 0.07 - (k > 0.23 ? 0.16 : 0); R = 170 * q; Gc = 165 * q; B = 153 * q;
              } else if (k <= 0 && k > -0.26) { const q = 0.76 + (-k) * 0.9; R *= q; Gc *= q; B *= q; }
            } else if (fl & F_HARD && cls === 4 && weight < 0.8) { const q = 1 + (0.8 - weight) * 0.5; R *= q; Gc *= q; B *= q; }
          }
          const hl = 1 + (h0 + h1 * fx) * (cls === 0 ? 1 : 0.35); R *= hl; Gc *= hl; B *= hl;
        }
        if (fl & F_RUBBLE) {
          const v = (rubble[i] * a + rubble[i + 1] * b + rubble[i + w] * cc + rubble[i + w + 1] * d) * 1.5 + (n2 - 0.5) * 0.6;
          if (v > 0.12) {
            const f = v > 0.85 ? 0.85 : v, q = 0.72 + n2 * 0.4 + n3 * 0.2; R += (150 * q - R) * f; Gc += (140 * q - Gc) * f; B += (124 * q - B) * f;
          }
        }
        if (fl & F_SPOIL) {                                               // earth thrown up beside a trench
          const q0 = spoil[i] * a + spoil[i + 1] * b + spoil[i + w] * cc + spoil[i + w + 1] * d, v = q0 * 2.4 + ((n1 - 0.5) * 1.5 + (n2 - 0.5) * 1.1) * (q0 < 0.2 ? q0 * 5 : 1);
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
        const sx0 = KS[c]; if (sx0 !== was2) { was2 = sx0; const k = sy0 * SW + sx0; s0 = (S[k] * sTop + S[k + SW] * sfy) * k255; s1b = (S[k + 1] * sTop + S[k + SW + 1] * sfy) * k255 - s0; }
        const sh = (s0 + s1b * KF[c]) * (indoor ? 0.85 : 1);
        // Warm sun, cool shade.
        const grey = (R * 0.3 + Gc * 0.59 + B * 0.11) * 0.12; R = R * 0.88 + grey; Gc = Gc * 0.88 + grey; B = B * 0.88 + grey;
        out[o] = R * (1.04 - sh * 1.04) + sh * 5; out[o + 1] = Gc * (1.02 - sh * 0.95) + sh * 7; out[o + 2] = B * (0.97 - sh * 0.79) + sh * 11; out[o + 3] = 255;
      }
    }
  }

  // ---------- things on the ground ----------
  leaf(kind, v, px) {
    const key = `${kind}${v}${px}`; let s = this.sprites.get(key);
    if (!s) { const [form, color] = kind === 'tree' ? TREES[this.biome][v] : [kind, this.pal.bush[v % this.pal.bush.length]]; this.sprites.set(key, s = crownSprite(px, v * 17 + (kind === 'tree' ? 3 : 400), form, color, this.light, kind === 'hedge' ? (v < 2 ? -0.2 : 0.02) : 0)); }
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
    if (this.rich && ppm > 4) scatter(this, g, x0, y0, x1, y1, ppm);
    for (const f of map.features || []) if (f.type === 'rail' || f.type === 'runway') this.drawFeature(g, f);
    for (const c of this.trenches) if (hit(c)) this.drawTrench(g, c);
    for (const c of this.ditches) if (hit(c)) this.drawDitch(g, c);
    for (const d of this.pits) if (d.x + d.r > x0 && d.x - d.r < x1 && d.y + d.r > y0 && d.y - d.r < y1) this.drawPit(g, d);
    for (const list of [this.tracks, this.decals])
      for (const d of list) if (d.x + d.r > x0 && d.x - d.r < x1 && d.y + d.r > y0 && d.y - d.r < y1 && !(d.t > this.clock)) this.drawDecal(g, d);
    if (ppm > 2) for (const f of this.furniture) if (f.x > X0 && f.x < X1 && f.y > Y0 && f.y < Y1 && t[f.i] === T.FLOOR) this.drawFurniture(g, f, ppm);
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : t[y * w + x]);
    const each = (id, fn) => { for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) if (t[y * w + x] === id) fn(x, y, y * w + x); };
    each(T.BRIDGE, (x, y) => this.drawRail(g, x, y, at));
    each(T.RUBBLE, (x, y, i) => (this.scrap(i) ? this.drawScrap(g, x, y, i) : this.drawChunks(g, x, y, i, 8, 0.8))); each(T.BREACH, (x, y, i) => this.drawChunks(g, x, y, i, 5, 0.62));
    if (ppm > 2) each(T.CRATER, (x, y, i) => { if (hash(i, 5) < (this.dug[i] ? 0.22 : 0.6)) this.drawChunks(g, x, y, i, this.dug[i] ? 2 : 3, 0.9, true); });

    const low = [];
    each(T.TREE, (x, y, i) => {
      const tr = this.trees.get(i); if (!tr) return; if (!tr.r) low.push(i); g.fillStyle = 'rgba(30,24,16,0.35)'; oval(g, tr.x, tr.y, 0.42, 0.42);
      g.fillStyle = tone('#6b5439', this.shadeAt(tr.x, tr.y)); oval(g, tr.x, tr.y, 0.2, 0.2);
    });
    // Hedges: a dark bed first, then clumps, so a row reads as one plant and not as beads.
    g.strokeStyle = 'rgba(34,40,24,0.55)'; g.lineWidth = 0.95; g.lineCap = 'round'; g.beginPath();
    each(T.HEDGE, (x, y) => {
      g.moveTo(x + 0.5, y + 0.5); g.lineTo(x + 0.5, y + 0.51);
      for (const [a, b] of [[1, 0], [0, 1]]) if (at(x + a, y + b) === T.HEDGE) { g.moveTo(x + 0.5, y + 0.5); g.lineTo(x + 0.5 + a, y + 0.5 + b); }
    });
    g.stroke();
    if (ppm > 2) each(T.FENCE, (x, y) => this.drawFence(g, x, y, at));
    this.drawLowWalls(g, each, at, ppm);
    each(T.SANDBAG, (x, y, i) => this.drawBags(g, x, y, i, at));
    each(T.TEETH, (x, y, i) => this.drawTooth(g, x, y, i));
    for (const b of this.boxes)
      if (b.x < X1 && b.x + b.w > X0 && b.y < Y1 && b.y + b.h > Y0)
        this[{ box: 'drawContainer', tank: 'drawTank', plane: 'drawPlane', wreck: 'drawWreck' }[b.kind]](g, b, ppm);
    this.drawWalls(g, each, at, ppm);
    const px = this.leafPx(ppm), clump = (kind, i, x, y, r, v = (hash(i, 71) * 4) | 0) => g.drawImage(this.leaf(kind, v, px), x - r, y - r, r * 2, r * 2);
    for (const i of low) if (hash(i, 72) < 0.6) clump('bush', i, i % w + hash(i, 73), ((i / w) | 0) + hash(i, 74), 0.5 + hash(i, 75) * 0.35);   // young trees between the trunks
    // A hedge is one plant: a dark flank on the far side, and a back of leaves that lies in the sun.
    const lx = this.light.x * 0.13, ly = this.light.y * 0.13;
    const thin = ppm < 4 || (!this.rich && ppm < 12) ? 2 : ppm > 12 ? 0 : 1; for (let p = 0; p < 2; p++) each(T.HEDGE, (x, y, i) => {                 // seen from afar two or three clumps less do as well
      for (let k = p * 3; k < 3 + p * 4 - thin; k++) { const o = p ? -0.6 : 1, e = p ? 0.72 : 0.86; clump('hedge', i * 5 + k, x + 0.5 + lx * o + (hash(i, 80 + k) - 0.5) * e, y + 0.5 + ly * o + (hash(i, 90 + k) - 0.5) * e, (p ? 0.42 : 0.44) + hash(i, 100 + k) * 0.16, p * 2 + (hash(i, 110 + k) * 2 | 0)); }
    });
    each(T.BUSH, (x, y, i) => {
      if (thin < 2) for (let k = 0; k < 3; k++) if (hash(i, 84 + k) < 0.75) clump('bush', i + 9 * k, x + hash(i, 85 + k), y + hash(i, 88 + k), 0.36 + hash(i, 91 + k) * 0.24);
      clump('bush', i, x + 0.5 + (hash(i, 81) - 0.5) * 0.3, y + 0.5 + (hash(i, 82) - 0.5) * 0.3, 0.78 + hash(i, 83) * 0.34);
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
    if (l.kind === 'track') return;   // ruts are in the ground itself, see wear.js
    const path = pts => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke(); };
    g.save(); g.lineCap = 'butt'; g.lineJoin = 'round';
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
      // Tracks press a strip with soft bars in it and push up a pale edge, wheels leave two plain strips. Both fade here and there, and leave little on hard ground.
      const l = Math.hypot(d.bx - d.ax, d.by - d.ay) || 1, nx = -(d.by - d.ay) / l, ny = (d.bx - d.ax) / l, k = d.a * (0.55 + 0.6 * cloudNoise(d.ax * 9, d.ay * 9)), run = (c, a, w, o = 0) => { g.strokeStyle = `rgba(${c},${a.toFixed(3)})`; g.lineWidth = w; g.beginPath(); g.moveTo(d.ax + nx * o, d.ay + ny * o); g.lineTo(d.bx + nx * o, d.by + ny * o); g.stroke(); }, earth = '38,30,22';
      if (d.w < 0.4) { run(earth, k * 0.55, d.w); run(earth, k * 0.6, d.w * 0.5); }
      else { run(earth, k * 0.24, d.w + 0.2); run(earth, k * 0.34, d.w); if (d.a > 0.2 && k > d.a * 0.8) { const s = nx * this.light.x + ny * this.light.y > 0 ? 1 : -1; run('226,206,168', k * 0.24, 0.11, s * (d.w / 2 + 0.07)); run('20,15,10', k * 0.3, 0.1, -s * (d.w / 2)); } g.lineDashOffset = d.ax * 3 + d.ay; g.setLineDash([0.15, 0.13, 0.11, 0.17, 0.14, 0.15]); run(earth, k * 0.26, d.w * 0.92); g.setLineDash([0.06, 0.22, 0.05, 0.23, 0.08, 0.21]); g.lineDashOffset -= 0.04; run(earth, k * 0.26, d.w * 0.7); }
    }
    g.restore();
  }
  drawFurniture(g, f, ppm = PPM) { drawPiece(this, g, f, hash, ppm); }
  // Rubble where no wall ever stood is what tracks leave of a car.
  scrap(i) { const was = this.first[i]; return was !== T.RUBBLE && TILES[was].to !== T.RUBBLE && this.map.building[i] < 0; }
  drawScrap(g, x, y, i, high = 0.05) { // high: how far the sheets stand off the ground
    const q = this.shadeAt(x + 0.5, y + 0.5), o = this.light; x += 0.5; y += 0.5; g.fillStyle = 'rgba(18,16,13,0.32)'; oval(g, x + o.x * high, y + o.y * high, 0.74, 0.68);
    for (let k = 0; k < 4; k++) { // sheets pressed flat, with a crease
      const l = 0.34 + hash(i, k + 24) * 0.4, b = 0.16 + hash(i, k + 40) * 0.2, c = ['#5f625f', '#4b4944', '#6b5344', '#757369'][(hash(i, k + 32) * 4) | 0], e = j => 0.72 + hash(i, k * 4 + j + 50) * 0.4;
      g.save(); g.translate(x + (hash(i, k) - 0.5) * 0.8, y + (hash(i, k + 8) - 0.5) * 0.8); const a = hash(i, k + 16) * TAU; g.rotate(a);
      const sheet = (dx, dy) => { g.beginPath(); g.moveTo(-l * e(0) + dx, -b * e(1) + dy); g.lineTo(l * e(2) + dx, -b * e(3) + dy); g.lineTo(l * e(3) + dx, b * e(0) + dy); g.lineTo(-l * e(1) + dx, b * e(2) + dy); g.closePath(); g.fill(); };
      const u = Math.cos(a), v = Math.sin(a); g.fillStyle = 'rgba(12,11,9,0.5)'; sheet((o.x * u + o.y * v) * high, (o.y * u - o.x * v) * high); g.fillStyle = tone(c, q * (0.8 + hash(i, k + 70) * 0.25)); sheet(0, 0);
      g.lineCap = 'butt'; g.lineWidth = 0.035; g.strokeStyle = 'rgba(12,11,9,0.45)'; seg(g, -l * 0.7, b * 0.3, l * 0.6, -b * 0.35); g.strokeStyle = 'rgba(255,248,230,0.16)'; seg(g, -l * 0.7, b * 0.3 - 0.04, l * 0.6, -b * 0.35 - 0.04); g.restore();
    }
    g.fillStyle = tone('#aebdbd', q, 0.42); for (let k = 0; k < 4; k++) oval(g, x + (hash(i, k + 80) - 0.5) * 1.3, y + (hash(i, k + 90) - 0.5) * 1.3, 0.035, 0.025); // glass
    if (hash(i, 99) < 0.14) { g.lineWidth = 0.13; g.strokeStyle = tone('#1d1c19', q); g.beginPath(); g.ellipse(x, y, 0.3, 0.24, hash(i, 98) * TAU, 0, TAU); g.stroke(); } // a tyre
  }
  drawChunks(g, x, y, i, n, spread, earth = false) {
    const deep = earth && this.dug[i] ? 0.62 : 1, base = earth ? tone('#5b4c3a', deep) : null, b = this.map.building[i], house = b >= 0 && !earth && this.map.buildings.find(c => c.id === b), own = b >= 0 ? this.wallColor(b) : this.pal.stone,
      q = this.shadeAt(x + 0.5, y + 0.5) * (house ? 0.86 : 1), kinds = house ? [own, own, this.roofOf(house).style.color, '#857d70'] : [own];
    if (house && hash(i, 96) < 0.4) { // a beam of the roof among the stones
      const a = hash(i, 97) * TAU, l = 0.5 + hash(i, 98) * 0.4, bx = Math.cos(a) * l, by = Math.sin(a) * l, o = this.light; g.lineCap = 'butt'; g.lineWidth = 0.13; g.strokeStyle = 'rgba(14,11,8,0.5)'; seg(g, x + 0.5 - bx + o.x * 0.1, y + 0.5 - by + o.y * 0.1, x + 0.5 + bx + o.x * 0.1, y + 0.5 + by + o.y * 0.1); g.strokeStyle = tone('#5d4730', q); seg(g, x + 0.5 - bx, y + 0.5 - by, x + 0.5 + bx, y + 0.5 + by);
    }
    for (let k = 0; k < n; k++) {
      const cx = x + 0.5 + (hash(i, k * 3 + 1) - 0.5) * spread * 1.5, cy = y + 0.5 + (hash(i, k * 3 + 2) - 0.5) * spread * 1.5,
        r = (0.09 + hash(i, k * 3 + 3) ** 2 * 0.24) * (earth ? 0.6 : 1), a = hash(i, k + 50) * TAU, m = 4 + ((hash(i, k + 60) * 3) | 0), mat = kinds[(hash(i, k + 65) * kinds.length) | 0];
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
      g.fillStyle = tone(earth ? '#7a6851' : mat, Math.min(1.25, f * 1.2) * deep); shape(-this.light.x * r * 0.16, -this.light.y * r * 0.16, 0.62);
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
  // Every piece of low wall that touches this tile: to its neighbours, or halfway into a house wall. Gives the place of a loose stone.
  stonesAt(x, y, at, fn) {
    const { w, stones } = this, p = stones.get(y * w + x) || [x + 0.5, y + 0.5, null]; let alone = true;
    for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const t = at(x + a, y + b); if (t !== T.WALL && t !== T.LOWWALL) continue; alone = false;
      const k = (y + b) * w + x + a, q = t === T.WALL ? [x + 0.5 + a * 0.52, y + 0.5 + b * 0.52, null] : stones.get(k) || [x + a + 0.5, y + b + 0.5, null], slants = p[2] !== null;
      if ((t === T.LOWWALL && a + b < 0) || (slants !== (q[2] !== null) && !this.wallEnd(slants ? k - a - b * w : k))) continue; fn(p[0], p[1], q[0], q[1]);
    }
    return alone ? p : null;
  }
  // A slanting wall that runs along a straight one is joined to it by its last stone only: every stone would give a row of teeth.
  wallEnd(i) { const s = this.stones, n = d => { const q = s.get(i + d); return q && q[2] !== null ? 1 : 0; }; return n(1) + n(-1) + n(this.w) + n(-this.w) < 2; }
  drawLowWalls(g, each, at, ppm = PPM) {
    const segs = [], blocks = [], discs = [], tiles = [], { w, stones, light: L } = this, c = this.pal.stone, H = 0.22,
      low = (x, y) => at(x, y) === T.LOWWALL, square = i => { const p = stones.get(i); return !p || p[2] === null; };
    each(T.LOWWALL, (x, y, i) => {
      tiles.push([x, y, i]); this.stonesAt(x, y, at, (...q) => segs.push(q)); const p = stones.get(i) || [x + 0.5, y + 0.5];
      if (square(i)) blocks.push([p[0] - H, p[1] - H, 2 * H]); else discs.push(p);
      // Four together are solid.
      if (low(x + 1, y) && low(x, y + 1) && low(x + 1, y + 1) && [i, i + 1, i + w, i + w + 1].every(square)) blocks.push([x + 0.5, y + 0.5, 1]);
    });
    if (!tiles.length) return; g.lineCap = 'butt'; g.lineJoin = 'round';
    // Three coats: shade side, lit side, top.
    const coat = (color, dx, dy, k) => {
      const r = H + k; g.strokeStyle = g.fillStyle = color; g.lineWidth = 2 * r; g.beginPath();
      for (const [x0, y0, x1, y1] of segs) { g.moveTo(x0 + dx, y0 + dy); g.lineTo(x1 + dx, y1 + dy); }
      g.stroke(); g.beginPath(); for (const [x, y, s] of blocks) g.rect(x - k + dx, y - k + dy, s + 2 * k, s + 2 * k);
      g.fill(); g.beginPath(); for (const [x, y] of discs) { g.moveTo(x + dx + r, y + dy); g.arc(x + dx, y + dy, r, 0, TAU); }
      g.fill();
    };
    coat('rgba(18,16,12,0.5)', L.x * 0.19, L.y * 0.19, 0.03); coat(tone(c, 0.5), 0, 0, 0.035); coat(tone(c, 1.32), -L.x * 0.02, -L.y * 0.02, -0.015);
    coat(tone(c, 0.72), L.x * 0.045, L.y * 0.045, -0.04); coat(c, 0, 0, -0.075);
    if (ppm > 4) ageStones(this, g, tiles, square, hash);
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
  drawPlane(g, b, ppm = PPM) { derelict(g, b.x + b.w / 2, b.y + b.h / 2, b.w < b.h ? Math.PI : -Math.PI / 2, Math.max(b.w, b.h) / 2 - 0.15, Math.min(24, ppm), this.light, b.seed); }   // the generator points the nose west or north
  drawWreck(g, b, ppm = PPM) {
    const W = Math.max(b.w, b.h), H = Math.min(b.w, b.h);
    if (!(b.n === b.w * b.h && H <= 3 && W >= 3 && W <= 7)) {            // a heap: twisted sheets
      for (const i of b.tiles) this.drawScrap(g, i % this.w, (i / this.w) | 0, i, 0.13);
      return;
    }
    const rot = (b.h > b.w ? Math.PI / 2 : 0) + (hash(b.seed, 1) - 0.5) * 0.08 + (hash(b.seed, 2) < 0.5 ? Math.PI : 0),
      L = this.light, c = Math.cos(rot), s = Math.sin(rot);
    g.save(); g.translate(b.x + b.w / 2, b.y + b.h / 2); g.rotate(rot); oldCar(g, Math.min(W, 5) - 0.3, Math.min(H, 2.1) - 0.2, b.seed, -(L.x * c + L.y * s), -(-L.x * s + L.y * c), ppm); g.restore();
  }
  wallColor(b) {
    const bd = this.map.buildings[b] && this.map.buildings[b].id === b ? this.map.buildings[b] : this.map.buildings.find(q => q.id === b),
      s = bd ? bd.roof === undefined ? b : bd.roof : 0;
    if (this.kind === 'industrial' || (this.kind === 'airfield' && hash(s * 97 | 0, 8) < 0.6))
      return ['#a3a49e', '#8d9496', '#b3aa96', '#9a7460'][(hash((s * 1000) | 0, 6) * 4) | 0];
    return this.pal.wall[(hash((s * 1000) | 0, 6) * this.pal.wall.length) | 0];
  }
  drawWalls(g, each, at, ppm = PPM) { drawHouseWalls(this, g, each, at, ppm, hash); }

  // ---------- trees and roofs ----------
  paintTrees(x0, y0, x1, y1, g = this.topG, ppm = PPM) {
    g.save(); g.beginPath(); g.rect(x0 * ppm, y0 * ppm, (x1 - x0) * ppm, (y1 - y0) * ppm); g.clip();
    g.clearRect(x0 * ppm, y0 * ppm, (x1 - x0) * ppm, (y1 - y0) * ppm); g.scale(ppm, ppm);
    for (const tr of this.crowns()) if (tr.x + tr.r > x0 && tr.x - tr.r < x1 && tr.y + tr.r > y0 && tr.y - tr.r < y1) this.drawTree(g, tr, 48);
    g.restore();
  }
  crowns() { return this.order ||= [...this.trees.values()].filter(t => t.r).sort((a, b) => a.r - b.r || a.x - b.x || a.y - b.y); }   // small ones first, large ones over them
  // Sprites are lit from the sun, so they may not be turned: the variants give the variety.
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
    r.busy = true; if (!fine) r.stale = false; const ppm = this.rich ? (fine ? FINE : PPM) : fine ? 14 : 6, cv = makeCanvas(r.w * ppm, r.h * ppm);
    yield* this.paintRoof(r, ppm, cv);
    const old = fine ? r.fine : r.cv; if (fine) r.fine = cv; else { r.cv = cv; if (r.fine) { r.fine.width = 1; r.fine = null; } }
    if (old) { old.width = 1; old.height = 1; } r.busy = false;
  }
  *paintRoof(r, ppm, cv) { yield* paintRoof(this, r, ppm, cv, SMOOTH, GRAIN, hash); }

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
    const old = this.known[i], was = this.first[i], b = this.map.building[i]; this.known[i] = t; this.turns++;
    this.soft[i] = this.soft0[i]; this.hard[i] = this.hard0[i];
    if (b >= 0) { for (const r of this.roofs.values()) if (r.id === b) r.stale = true; }
    else if (t !== was) {
      if (SOFT_OF[t] !== undefined && !HARD_OF[was]) {
        if (SOFT_OF[t] !== SOFT.GRASS || SOFT_OF[was] !== undefined) this.soft[i] = SOFT_OF[t];
        if (t === T.DIRT) this.hard[i] = 0;
      } else if (HARD_OF[t]) this.hard[i] = HARD_OF[t];
    }
    if (old === T.TREE || t === T.TREE) this.order = null; if (old === T.TREE) this.trees.delete(i);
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
    work(true); if (this.spare && !this.jobs.length && performance.now() < until && this.spare.next().done) this.spare = null;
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
      const list = [], px = this.closeLeaf(dev);
      for (const t of this.crowns()) if (t.x + t.r > v.x0 && t.x - t.r < v.x1 && t.y + t.r > v.y0 && t.y - t.r < v.y1) { list.push(t); if (list.length > 420) break; }
      if (list.length <= 420) {
        ctx.save(); ctx.translate(xf.ox, xf.oy); ctx.scale(xf.scale, xf.scale);
        for (const t of list) this.drawTree(ctx, t, px, Math.sin(time * 1.1 + t.x * 0.7 + t.y * 0.4) * 0.035); ctx.restore();
        return;
      }
    }
    const [cv, ppm] = dev <= 2.3 ? [this.topQuarter, 2] : dev <= 4.6 ? [this.topHalf, 4] : [this.top, PPM]; this.sheet(ctx, cv, ppm, xf, dpr, v);
  }
  // The sharp leaves are made on first use, one picture a frame. Until a set is complete the coarser one is shown.
  closeLeaf(dev) {
    let best = 48;
    for (const px of dev > 26 && this.rich !== false ? [112, 192] : [112]) { for (let v = 0; v < 12; v++) if (!this.sprites.has(`tree${v}${px}`)) { this.leaf('tree', v, px); return best; } best = px; }
    return best;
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
