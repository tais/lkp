// The countryside between the paper map and the battlefield: 80 x 60 world units (3.2 x 2.4 km) around a site.
// Fields, woods, rivers and roads are planned once from the seed and the world map, then painted on canvases:
//   outer  the whole region at 25 px per world unit, with a soft ragged rim that melts into the paper
//   inner  the surroundings of the battlefield at 100 px per world unit
//   core   the battlefield itself, taken from the real battle map when there is one
// Planning and painting run in slices. The last three sites are kept.
import { MAP_W, MAP_H, M_PER_WU } from '../core/constants.js';
import { TAU, clamp, lerp, smooth, dist } from '../core/math.js';
import { RNG, hashSeed, noise2, fbm } from '../core/rng.js';
import { T } from '../data/tiles.js';
import { calmMotion, layerAlphas, REGION_W, REGION_H } from './camera.js';
import { makeCanvas } from './pencil.js';
import { tone } from './sprites.js';
import { daylight, battleHour, cloudNoise, openingTiles } from './terrain.js';
import { ForceLayer, landscapeOf, roadFrom, crossing, printedCurve, drawGrain, PAPER, PRINT, INK } from './worldView.js';

const OUTER = { x0: -REGION_W / 2, y0: -REGION_H / 2, x1: REGION_W / 2, y1: REGION_H / 2 }, INNER = { x0: -8, y0: -6, x1: 8, y1: 6 };
// The battlefield in the middle, in world units: as large as its map says. A place without a map counts as a small one.
const fieldRect = map => { const w = ((map && map.w) || MAP_W) / M_PER_WU / 2, h = ((map && map.h) || MAP_H) / M_PER_WU / 2; return { x0: -w, y0: -h, x1: w, y1: h }; };
const OUTER_PPU = 25, INNER_PPU = 100, KEEP = 3, WORK_MS = 3.5;
const G = 0.5, GX = REGION_W / G + 1, GY = REGION_H / G + 1;        // samples of height and woods
const M = 0.25, MX = REGION_W / M, MY = REGION_H / M;               // what is already taken by roads, houses and water
const ROAD = 1, HOUSE = 2, WATER = 3, TOWN = 4;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const CAPS = '"DIN Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif';

// The same ground colours as the battlefield painting in terrain.js, so the seam between the two does not show.
const LAND = {
  temperate: { lush: [84, 101, 50], mid: [108, 118, 64], dry: [140, 135, 84], soil: [124, 104, 76], soil2: [93, 76, 55],
    sand: [188, 169, 128], leaf: ['#4f6a34', '#5d7638', '#6d7f3c', '#48633a'], hedge: '#48592c',
    roof: ['#96634c', '#885645', '#6d6860', '#9a7152'] },
  arid: { lush: [120, 122, 74], mid: [150, 140, 94], dry: [178, 160, 114], soil: [172, 145, 106], soil2: [138, 113, 80],
    sand: [206, 183, 138], leaf: ['#6f7a48', '#7d8450', '#667347', '#858a58'], hedge: '#b7a583',
    roof: ['#b9a27c', '#c4a87e', '#a8916c', '#b58a66'] },
  boreal: { lush: [66, 84, 56], mid: [86, 97, 64], dry: [118, 114, 80], soil: [96, 83, 68], soil2: [70, 61, 51], sand: [166, 156, 130],
    leaf: ['#3c5640', '#466046', '#4d6644', '#37503f'], hedge: '#3f5138', roof: ['#6b4038', '#54595c', '#6a6a60', '#4e5a50'] },
};
// Crops: colour, how the rows show, and how often each is sown.
const CROPS = {
  temperate: [['wheat', [160, 140, 88], 3], ['maize', [94, 112, 53], 2], ['beet', [90, 108, 56], 2], ['pasture', [104, 116, 62], 4],
    ['meadow', [124, 126, 72], 3], ['plough', [112, 92, 67], 2], ['hay', [158, 146, 92], 1], ['orchard', [98, 112, 58], 1]],
  arid: [['dry', [180, 160, 116], 5], ['scrub', [158, 146, 100], 3], ['wheat', [172, 150, 98], 2], ['plough', [160, 133, 97], 2],
    ['orchard', [170, 148, 106], 2]],
  boreal: [['pasture', [88, 99, 63], 4], ['meadow', [108, 109, 72], 3], ['beet', [78, 95, 52], 2], ['hay', [136, 128, 84], 2],
    ['plough', [88, 75, 60], 2]],
};
const ROWS = { wheat: 0, maize: 1, beet: 1, plough: 1, hay: 2, dry: 0, meadow: 2 };
const css = (c, f = 1) => `rgb(${c.map(v => Math.round(clamp(v * f, 0, 255))).join(',')})`;
const inRect = (r, x, y, m = 0) => x > r.x0 - m && x < r.x1 + m && y > r.y0 - m && y < r.y1 + m;
const edgePoint = (F, e, out) => (e.edge === 'west' ? [F.x0 - out, e.pos / M_PER_WU + F.y0] : e.edge === 'east' ? [F.x1 + out, e.pos / M_PER_WU + F.y0]
  : e.edge === 'north' ? [e.pos / M_PER_WU + F.x0, F.y0 - out] : [e.pos / M_PER_WU + F.x0, F.y1 + out]);

// ---------- small painted things ----------
const sprites = new Map();
function treeSprite(color, kind, seed) {
  const key = `${color}${kind}${seed}`; if (sprites.has(key)) return sprites.get(key);
  const n = 48, c = makeCanvas(n, n), g = c.getContext('2d'), rng = new RNG(seed * 97 + 11), R = n / 2; g.translate(R, R);
  const blobs = (count, spread, r0, r1, dx, dy) => {
    g.beginPath();
    for (let i = 0; i < count; i++) {
      const a = rng.range(0, TAU), d = Math.sqrt(rng.next()) * spread * R, r = rng.range(r0, r1) * R, x = Math.cos(a) * d + dx * R,
        y = Math.sin(a) * d + dy * R;
      g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU);
    }
    g.fill();
  };
  if (kind === 'pine') {
    for (const [r, f, o] of [[0.94, 0.62, 0], [0.72, 0.86, -0.06], [0.44, 1.12, -0.12], [0.18, 1.36, -0.16]]) {
      g.fillStyle = tone(color, f); g.beginPath();
      for (let i = 0; i < 22; i++) {
        const a = i / 22 * TAU + seed, q = R * r * (i % 2 ? 0.72 : 1); g.lineTo(o * R + Math.cos(a) * q, o * R + Math.sin(a) * q);
      }
      g.closePath(); g.fill();
    }
  } else {
    g.fillStyle = tone(color, 0.64); blobs(11, 0.52, 0.32, 0.44, 0.02, 0.03); g.fillStyle = tone(color, 0.9);
    blobs(10, 0.46, 0.24, 0.34, -0.06, -0.08);
    g.fillStyle = tone(color, 1.12); blobs(9, 0.4, 0.13, 0.22, -0.13, -0.16); g.fillStyle = tone(color, 1.3, 0.7);
    blobs(7, 0.3, 0.06, 0.12, -0.2, -0.24);
  }
  sprites.set(key, c); return c;
}
// Stripes for crop rows: 0 fine, 1 strong, 2 mown swathes.
function rowTile(k) {
  const key = `rows${k}`; if (sprites.has(key)) return sprites.get(key);
  const h = [4, 5, 12][k], c = makeCanvas(8, h), g = c.getContext('2d'); g.fillStyle = `rgba(38,28,12,${[0.07, 0.15, 0.06][k]})`;
  g.fillRect(0, 0, 8, h * [0.4, 0.45, 0.5][k]);
  g.fillStyle = `rgba(255,246,214,${[0.04, 0.05, 0.04][k]})`; g.fillRect(0, h * 0.6, 8, h * 0.25); sprites.set(key, c); return c;
}
function speckle() { // fine unevenness over everything, dark and light
  if (sprites.has('speckle')) return sprites.get('speckle');
  const n = 256, c = makeCanvas(n, n), g = c.getContext('2d'), im = g.createImageData(n, n), d = im.data;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = (cloudNoise(x * 6, y * 6) - 0.5) * 0.7 + (cloudNoise(x * 14 + 90, y * 14) - 0.5) * 0.9, i = (y * n + x) * 4, dark = v < 0;
    d[i] = dark ? 24 : 255; d[i + 1] = dark ? 22 : 246; d[i + 2] = dark ? 10 : 214;
    d[i + 3] = Math.min(60, Math.abs(v) * (dark ? 140 : 84));
  }
  g.putImageData(im, 0, 0); sprites.set('speckle', c); return c;
}
function cloudSprite(k, shade = false) {
  const key = `cloud${k}${shade}`; if (sprites.has(key)) return sprites.get(key);
  const n = 200, c = makeCanvas(n, n), g = c.getContext('2d'), im = g.createImageData(n, n), d = im.data;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n * 2 - 1, v = y / n * 2 - 1, r = Math.hypot(u * 0.95, v * 1.35),
      w = cloudNoise(x * 0.62 + k * 131, y * 0.62 + k * 57) * 0.75 + cloudNoise(x * 2.1 + k * 31, y * 2.1) * 0.25;
    const a = smooth(0.42, 0.95, w + 0.42 - r * 0.72) * smooth(1, 0.72, r), i = (y * n + x) * 4; d[i] = shade ? 34 : 250;
    d[i + 1] = shade ? 40 : 249; d[i + 2] = shade ? 46 : 244; d[i + 3] = a * 255;
  }
  g.putImageData(im, 0, 0); sprites.set(key, c); return c;
}

// ---------- geometry ----------
function curve(pts, step = 0.6) { // a smooth line through all points
  if (pts.length < 3) return pts.slice();
  const out = [pts[0]], at = i => pts[clamp(i, 0, pts.length - 1)];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], n = Math.max(1, Math.min(40, Math.round(dist(...b, ...c) / step))),
      k = 0.42;
    const m1 = [(c[0] - a[0]) * k, (c[1] - a[1]) * k], m2 = [(d[0] - b[0]) * k, (d[1] - b[1]) * k], len = dist(...b, ...c),
      f1 = Math.min(1, len / (Math.hypot(...m1) || 1)), f2 = Math.min(1, len / (Math.hypot(...m2) || 1));
    for (let q = 1; q <= n; q++) {
      const t = q / n, t2 = t * t, t3 = t2 * t, h1 = 2 * t3 - 3 * t2 + 1, h2 = t3 - 2 * t2 + t, h3 = 3 * t2 - 2 * t3, h4 = t3 - t2;
      out.push([h1 * b[0] + h2 * m1[0] * f1 + h3 * c[0] + h4 * m2[0] * f2, h1 * b[1] + h2 * m1[1] * f1 + h3 * c[1] + h4 * m2[1] * f2]);
    }
  }
  return out;
}
// Points that leave `from` in the direction it was going and swing round to where `to` is heading.
function bendTo(from, to) {
  const a = from[from.length - 2], p = from[from.length - 1], q = to[0], r = to[1] || to[0], d = dist(...p, ...q),
    la = dist(...a, ...p) || 1, lr = dist(...q, ...r) || 1, out = from.slice();
  const u = [(p[0] - a[0]) / la * d, (p[1] - a[1]) / la * d], v = to[1] ? [(r[0] - q[0]) / lr * d, (r[1] - q[1]) / lr * d]
    : [q[0] - p[0], q[1] - p[1]];
  for (let k = 1; k < 8; k++) {
    const t = k / 8, t2 = t * t, t3 = t2 * t;
    const at = h => (2 * t3 - 3 * t2 + 1) * p[h] + (t3 - 2 * t2 + t) * u[h] + (3 * t2 - 2 * t3) * q[h] + (t3 - t2) * v[h];
    out.push([at(0), at(1)]);
  }
  return out;
}
const boxOf = (pts, m = 0) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x0: x0 - m, y0: y0 - m, x1: x1 + m, y1: y1 + m };
};
const touches = (a, b) => a.x1 > b.x0 && a.x0 < b.x1 && a.y1 > b.y0 && a.y0 < b.y1;
function cut(poly, px, py, nx, ny) { // splits a convex shape along a line -> [one side, other side, the cut itself]
  const A = [], B = [], seg = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], a = (p[0] - px) * nx + (p[1] - py) * ny, b = (q[0] - px) * nx + (q[1] - py) * ny;
    (a >= 0 ? A : B).push(p);
    if ((a >= 0) !== (b >= 0)) {
      const t = a / (a - b), m = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; A.push(m); B.push(m); seg.push(m);
    }
  }
  return [A, B, seg];
}
const areaOf = p => {
  let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
  return Math.abs(a) / 2;
};
const centreOf = p => { let x = 0, y = 0; for (const q of p) { x += q[0]; y += q[1]; } return [x / p.length, y / p.length]; };

// ===============================================================================================================
// One site: the plan and its paintings. All coordinates are world units from the centre of the site.

class Site {
  constructor(world, territory, map) {
    this.world = world; this.id = territory.id; this.t = territory; this.map = map; this.F = fieldRect(map);
    this.tiles = map ? openingTiles(map) : null;   // the ground before the battle, so this picture never tells what nobody has seen
    this.kind = (map && map.kind) || territory.kind;
    this.biome = LAND[territory.biome] ? territory.biome : 'temperate'; this.pal = LAND[this.biome]; this.land = landscapeOf(world);
    this.seed = hashSeed('region', territory.seed, territory.id) & 0xfffff;
    const b = (world.battles || []).find(q => q.territoryId === territory.id);
    this.light = daylight(b ? b.hour : clamp((world.time || 10) % 24, 8, 17));
    this.outer = this.inner = this.core = this.preview = null; this.ready = false; this.progress = 0; this.fade = 0;
    this.steps = this.build(); this.prev = null;
  }
  dispose() {
    for (const s of [this.outer, this.inner, this.core]) if (s) for (const c of s.mips) { c.width = 1; c.height = 1; }
    for (const c of [this.preview, this.ground, this.sea, this.relief]) if (c) { c.width = 1; c.height = 1; }
    this.outer = this.inner = this.core = this.preview = this.ground = this.sea = this.relief = null; this.steps = null; this.ready = false;
    if (this.prev) this.prev.dispose(); this.prev = null;
  }
  work(ms) {
    const end = now() + ms;
    while (this.steps && !this.ready) {
      if (this.steps.next().done) { this.ready = true; this.steps = null; break; } if (now() >= end) break;
    }
    return this.ready;
  }

  *build() {
    yield* this.survey(); yield* this.paintGround(); this.progress = 0.3;
    this.planWater(); yield; this.planRoads(); yield; this.planTown(); yield; this.planFarms(); yield; yield* this.planFields();
    this.progress = 0.45; yield;
    if (this.map) yield* this.paintCore();
    this.outer = yield* this.paint(OUTER, OUTER_PPU, 9); this.progress = 0.75;
    this.inner = yield* this.paint(INNER, INNER_PPU, 0.9); this.progress = 1;
    for (const c of [this.ground, this.sea, this.relief]) if (c) { c.width = 1; c.height = 1; } this.ground = this.sea = this.relief = null;
    // only the pictures and the road signs are needed from here on
    this.fields = this.edges = this.trees = this.houses = this.blocks = this.taken = this.H = this.W = null;
  }

  // ---------- the lie of the land ----------
  *survey() {
    const { t, land, seed } = this; this.H = new Float32Array(GX * GY); this.W = new Float32Array(GX * GY);
    this.taken = new Uint8Array(MX * MY); const bar = { temperate: 0.7, arid: 0.84, boreal: 0.6 }[this.biome];
    for (let j = 0; j < GY; j++) {
      for (let i = 0, k = j * GX; i < GX; i++, k++) {
        const x = OUTER.x0 + i * G, y = OUTER.y0 + j * G, h = this.H[k] = land.height(t.x + x, t.y + y);
        // The woods of the map with a ragged edge, plus small copses the map is too coarse to show.
        const big = land.wood(t.x + x, t.y + y, h) + (fbm(x / 7, y / 7, seed + 1, 2) - 0.5) * 0.16,
          copse = (noise2(x / 6.4, y / 6.4, seed + 2) * 0.72 + noise2(x / 2.6, y / 2.6, seed + 9) * 0.28 - bar) * 0.8, r = Math.hypot(x, y);
        const town = smooth(3.5, 0, r - land.townEdge(t, Math.atan2(y, x)) * 1.05) * 0.6,
          field = this.map && inRect(this.F, x, y, 0.8) ? 1 : 0;
        this.W[k] = Math.max(big, h < 0.012 ? -0.2 : copse) - town - field - (r < 7 ? 0.05 : 0);
      }
      if (j % 6 === 0) yield;
    }
  }
  at(a, x, y) {
    const u = clamp((x - OUTER.x0) / G, 0, GX - 1.001), v = clamp((y - OUTER.y0) / G, 0, GY - 1.001), i = u | 0, j = v | 0, f = u - i,
      g = v - j, k = j * GX + i;
    return (a[k] * (1 - f) + a[k + 1] * f) * (1 - g) + (a[k + GX] * (1 - f) + a[k + GX + 1] * f) * g;
  }
  what(x, y) {
    const i = Math.floor((x - OUTER.x0) / M), j = Math.floor((y - OUTER.y0) / M);
    return i < 0 || j < 0 || i >= MX || j >= MY ? 0 : this.taken[j * MX + i];
  }
  take(x, y, r, code) {
    const n = Math.ceil(r / M), i0 = Math.floor((x - OUTER.x0) / M), j0 = Math.floor((y - OUTER.y0) / M);
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const a = i0 + i, b = j0 + j;
      if (a < 0 || b < 0 || a >= MX || b >= MY || dist(OUTER.x0 + (a + 0.5) * M, OUTER.y0 + (b + 0.5) * M, x, y) > r + M * 0.45) continue;
      if (!this.taken[b * MX + a] || code === ROAD) this.taken[b * MX + a] = code;
    }
  }
  takeLine(pts, r, code) {
    for (let i = 0; i < pts.length - 1; i++) {
      const l = dist(...pts[i], ...pts[i + 1]), n = Math.max(1, Math.ceil(l / 0.2));
      for (let k = 0; k <= n; k++) this.take(lerp(pts[i][0], pts[i + 1][0], k / n), lerp(pts[i][1], pts[i + 1][1], k / n), r, code);
    }
  }
  free(x, y, r = 0) {
    if (this.map && inRect(this.F, x, y, r)) return false; if (this.what(x, y)) return false;
    return !r || !(this.what(x - r, y) || this.what(x + r, y) || this.what(x, y - r) || this.what(x, y + r));
  }

  // Bare ground, sea and the shadow of the hills as small soft pictures. The first one doubles as the preview.
  *paintGround() {
    const { pal, seed, biome } = this, P = 6, w = REGION_W * P, h = REGION_H * P, arid = biome === 'arid';
    const pic = makeCanvas(w, h), g = pic.getContext('2d'); let wet = false; for (const v of this.H) if (v < 0.004) { wet = true; break; }
    const sea = wet ? makeCanvas(w, h) : null, sg = sea && sea.getContext('2d'), BAND = 8,
      mix = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    for (let y0 = 0; y0 < h; y0 += BAND) {
      const rows = Math.min(BAND, h - y0), im = g.createImageData(w, rows), d = im.data, si = sg && sg.createImageData(w, rows); let o = 0;
      for (let r = 0; r < rows; r++) for (let q = 0; q < w; q++, o += 4) {
        const x = OUTER.x0 + (q + 0.5) / P, y = OUTER.y0 + (y0 + r + 0.5) / P, u = x * 0.82 - y * 0.57, v0 = x * 0.57 + y * 0.82,
          n1 = cloudNoise(u * 13 + 900 + seed % 200, v0 * 13 + 900) * 0.7 + cloudNoise(v0 * 31 + 1500, u * 31 + 1800) * 0.3,
          n2 = cloudNoise(u * 52 + 3500, v0 * 52 + 3700), hh = this.at(this.H, x, y), wd = this.at(this.W, x, y);
        const v = clamp(0.5 + (n1 - 0.5) * 1.05 + (n2 - 0.5) * 0.4, 0, 1);
        let c = arid ? (v < 0.62 ? mix(pal.soil, pal.sand, smooth(0.18, 0.5, v)) : mix(pal.sand, pal.mid, smooth(0.62, 0.95, v))) : v < 0.5
          ? mix(pal.dry, pal.mid, v * 2) : mix(pal.mid, pal.lush, v * 2 - 1);
        const q1 = (0.92 + n2 * 0.12) * (1 - 0.34 * smooth(-0.01, 0.03, wd)); c = mix(c, pal.soil, smooth(0.42, 0.7, hh) * 0.6);
        c = mix(c, pal.sand, smooth(0.016, 0.004, hh) * 0.9);
        d[o] = c[0] * q1; d[o + 1] = c[1] * q1; d[o + 2] = c[2] * q1; d[o + 3] = 255;
        if (si) {
          const f = smooth(0, -0.05, hh), rp = 0.94 + n2 * 0.12; si.data[o] = (98 - 48 * f) * rp; si.data[o + 1] = (116 - 42 * f) * rp;
          si.data[o + 2] = (106 - 24 * f) * rp; si.data[o + 3] = 255 * smooth(0.0012, -0.0012, hh);
        }
      }
      g.putImageData(im, 0, y0); if (sg) sg.putImageData(si, 0, y0); yield;
    }
    this.ground = pic; this.sea = sea; const rel = makeCanvas(GX, GY), rg = rel.getContext('2d'), im = rg.createImageData(GX, GY);
    for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
      const k = j * GX + i, H = this.H, dx = H[k + (i < GX - 1 ? 1 : 0)] - H[k - (i ? 1 : 0)],
        dy = H[k + (j < GY - 1 ? GX : 0)] - H[k - (j ? GX : 0)], s = H[k] < 0 ? 0 : clamp((dx * 0.72 + dy * 0.7) * 34, -1, 1), o = k * 4;
      im.data[o] = s < 0 ? 18 : 255; im.data[o + 1] = s < 0 ? 18 : 244; im.data[o + 2] = s < 0 ? 30 : 205;
      im.data[o + 3] = Math.abs(s) * (s < 0 ? 105 : 46);
    }
    rg.putImageData(im, 0, 0); this.relief = rel;
    // Shown for the few frames until the real thing is ready.
    this.preview = makeCanvas(w / 2, h / 2); const p = this.preview.getContext('2d'); p.drawImage(pic, 0, 0, w / 2, h / 2);
    if (sea) p.drawImage(sea, 0, 0, w / 2, h / 2); this.rim(p, OUTER, w / 2, h / 2, 9);
  }
  // Fades the edge of a painting out along a ragged line.
  rim(g, rect, w, h, width) {
    const n = 120, m = Math.round(n * (rect.y1 - rect.y0) / (rect.x1 - rect.x0)), c = makeCanvas(n, m), q = c.getContext('2d'),
      im = q.createImageData(n, m);
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      const x = lerp(rect.x0, rect.x1, (i + 0.5) / n), y = lerp(rect.y0, rect.y1, (j + 0.5) / m), R = width * 2,
        ax = Math.max(0, Math.abs(x) - rect.x1 + R), ay = Math.max(0, Math.abs(y) - rect.y1 + R),
        e = (ax && ay ? R - Math.hypot(ax, ay) : R - Math.max(ax, ay)) / width;
      const u = x / width, v = y / width, rag = fbm(u * 1.6 + v * 0.3 + 9, v * 1.6 - u * 0.3 + 9, 5, 3) - 0.5;
      im.data[(j * n + i) * 4 + 3] = 255 * smooth(0.04, 0.96, e - rag * 1.5 * smooth(0, 0.4, e));
    }
    q.putImageData(im, 0, 0); g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in';
    g.imageSmoothingEnabled = true; g.drawImage(c, 0, 0, w, h); g.restore();
  }

  // ---------- water ----------
  planWater() {
    const { t, world, seed } = this; this.rivers = [];
    for (const r of world.rivers || []) {
      let run = []; const push = () => { if (run.length > 1) this.rivers.push({ pts: run, width: 0.35 + r.width * 0.11 }); run = []; };
      for (const p of printedCurve(r.points))
        if (Math.abs(p[0] - t.x) < 46 && Math.abs(p[1] - t.y) < 36) run.push([p[0] - t.x, p[1] - t.y]);
      else push(); push();
    }
    const big = this.rivers.slice();
    // streams on the battlefield go on outside it
    for (const f of (this.map && this.map.features) || []) {
      if (!['river', 'canal', 'wadi'].includes(f.type)) continue;
      const P = p => [p[0] / M_PER_WU + this.F.x0, p[1] / M_PER_WU + this.F.y0], pts = f.pts;
      for (const [a, b, k] of [[pts[0], pts[1], 0], [pts[pts.length - 1], pts[pts.length - 2], 1]]) {
        const e = P(a), q = P(b); let ang = Math.atan2(e[1] - q[1], e[0] - q[0]), [x, y] = q; const home = ang, line = [q, e]; [x, y] = e;
        for (let i = 0; i < 90 && inRect(OUTER, x, y, 2); i++) {
          ang += (noise2(i / 5, k * 9 + 3, seed + 31) - 0.5) * (f.type === 'canal' ? 0.05 : 0.8) + (home - ang) * 0.12; let join = null;
          for (const r of big) for (const p of r.pts) if (dist(...p, x, y) < 1.6) join = p; if (join) { line.push(join); break; }
          x += Math.cos(ang) * 0.9; y += Math.sin(ang) * 0.9; line.push([x, y]);
        }
        this.rivers.push({ pts: curve(line, 0.3), width: f.width / M_PER_WU, wadi: f.type === 'wadi', canal: f.type === 'canal',
          small: true });
      }
    }
    for (const r of this.rivers) { r.box = boxOf(r.pts, r.width + 0.4); this.takeLine(r.pts, r.width / 2 + 0.12, WATER); }
    for (let j = 0; j < MY; j++)
      for (let i = 0; i < MX; i++)
        if (this.at(this.H, OUTER.x0 + (i + 0.5) * M, OUTER.y0 + (j + 0.5) * M) < 0.004) this.taken[j * MX + i] = WATER;
  }

  // ---------- roads ----------
  addRoad(pts, width, kind, extra = {}) {
    const r = { pts, width, kind, box: boxOf(pts, width + 0.3), ...extra }; this.roads.push(r); this.takeLine(pts, width / 2 + 0.04, ROAD);
    return r;
  }
  planRoads() {
    const { t, world, map, land } = this, town = this.kind === 'urban' || this.kind === 'industrial'; this.roads = []; this.signs = [];
    this.farms = []; this.rng = new RNG(hashSeed(this.seed, 'plan'));
    const exits = this.exits = map ? map.exits || [] : this.likelyExits(), used = new Set(), rng = this.rng, door = new Map();
    // Where two roads leave by the same side, the one that turns left takes the left gate, or they would cross outside.
    for (const side of ['west', 'east', 'north', 'south']) {
      const own = exits.filter(e => e.edge === side && e.territoryId !== undefined), k = side === 'north' || side === 'south' ? 'x' : 'y';
      const place = id => { const o = (world.territories || []).find(q => q.id === id); return o ? o[k] - t[k] : 0; };
      const ids = own.map(e => e.territoryId).sort((a, b) => place(a) - place(b));
      own.sort((a, b) => a.pos - b.pos).forEach((e, i) => door.set(ids[i], e));
    }
    for (const l of world.links || []) {
      if (l.a !== t.id && l.b !== t.id) continue;
      const other = l.a === t.id ? l.b : l.a, line = printedCurve(roadFrom(l, t.id)).map(p => [p[0] - t.x, p[1] - t.y]),
        exit = door.get(other);
      let start = [[0, 0]], reach = 7;
      if (exit) { // out of the battlefield square to its edge, through the town along its street, then into the bend of the real road
        used.add(exit);
        const e = edgePoint(this.F, exit, 0), out = town ? Math.max(1.4, land.townEdge(t, Math.atan2(e[1], e[0])) - Math.hypot(...e) + 0.6) : 1.4;
        start = [edgePoint(this.F, exit, -0.1), edgePoint(this.F, exit, out * 0.5), edgePoint(this.F, exit, out)];
        if (!map) {
          const p = edgePoint(this.F, exit, 0); start.unshift([0, 0], [p[0] * 0.5, p[1] * (Math.abs(p[0]) > 3 ? 0.9 : 0.5)]);
          if (Math.abs(p[0]) < 3) start[1][0] = p[0] * 0.9;
        }
        reach = Math.hypot(...start[start.length - 1]) + 6;
      }
      const far = []; for (const p of line) { if (Math.hypot(...p) < reach) continue; far.push(p); if (!inRect(OUTER, ...p, 6)) break; }
      if (!far.length) far.push(line[line.length - 1]);
      if (exit) { // no hairpins: join the real road only where it lies ahead, not beside
        const a = edgePoint(this.F, exit, 0), b = edgePoint(this.F, exit, 1), e = start[start.length - 1];
        while (far.length > 6 && (far[0][0] - e[0]) * (b[0] - a[0]) + (far[0][1] - e[1]) * (b[1] - a[1]) < 0.42 * dist(...far[0], ...e))
          far.shift();
      }
      let pts = curve([...(start.length > 1 ? bendTo(start, far) : start), ...far]);
      if (l.sea) {
        const k = pts.findIndex((p, i) => i > 3 && land.height(t.x + p[0], t.y + p[1]) < -0.002); if (k > 0) pts = pts.slice(0, k + 1);
      }
      if (town) pts = pts.map(p => this.sway(...p));
      this.addRoad(pts, exit ? Math.max(0.17, exit.width / M_PER_WU) : 0.19, 'road', { link: true });
      const o = (world.territories || []).find(q => q.id === other);
      if (o) this.signs.push({ pts, name: o.name, id: other, hours: l.hours || 0, sea: !!l.sea });
    }
    for (const e of exits) { // the other ways off the battlefield: farm lanes in the country, streets in a town
      if (used.has(e)) continue; const width = Math.max(0.1, e.width / M_PER_WU);
      if (town) {
        const p = edgePoint(this.F, e, 0), out = Math.max(0.8, land.townEdge(t, Math.atan2(p[1], p[0])) - Math.hypot(...p) - 0.4);
        this.addRoad(curve([edgePoint(this.F, e, -0.1), edgePoint(this.F, e, out / 2), edgePoint(this.F, e, out)]).map(q => this.sway(...q)), width, 'street');
        continue;
      }
      const a = edgePoint(this.F, e, 0), b = edgePoint(this.F, e, 1.4), dir = Math.atan2(b[1] - a[1], b[0] - a[0]), len = rng.range(5, 10),
        turn = rng.range(-0.7, 0.7), c = [b[0] + Math.cos(dir + turn * 0.5) * len * 0.5, b[1] + Math.sin(dir + turn * 0.5) * len * 0.5],
        d = [c[0] + Math.cos(dir + turn) * len * 0.5, c[1] + Math.sin(dir + turn) * len * 0.5];
      this.addRoad(curve([edgePoint(this.F, e, -0.1), a, b, c, d], 0.4), Math.min(width, 0.14), this.dirtAt(e) ? 'track' : 'lane');
      this.farms.push([d[0], d[1], dir + turn]);
    }
    if (!map && (this.kind === 'village' || this.kind === 'farmland')) for (const [x, y, a, l] of this.kind === 'village'
      ? [[0.3, 0, 0.12, 3.1], [0, 0.2, 2.9, 2.7], [1.6, 0.1, 1.5, 2.2], [-1.7, -0.1, -1.7, 2.4]] : [[0, 0, 2.5, 3], [0.4, 0, 0.9, 2.6]]) {
      const b = a + rng.range(-0.2, 0.2), k = rng.range(-0.5, 0.5);
      this.addRoad(curve([[x, y], [x + Math.cos(b) * l * 0.5, y + Math.sin(b) * l * 0.5],
        [x + Math.cos(b + k) * l, y + Math.sin(b + k) * l]], 0.3), 0.13, 'lane', { link: true });
    }
    const rails = ((map && map.features) || []).filter(f => f.type === 'rail');
    if (rails.length || this.kind === 'industrial') { // the railway runs on to both sides of the region
      const P = p => [p[0] / M_PER_WU + this.F.x0, p[1] / M_PER_WU + this.F.y0], mid = k => {
        const q = rails.map(f => P(f.pts[k ? f.pts.length - 1 : 0]));
        return [q.reduce((s, p) => s + p[0], 0) / q.length, q.reduce((s, p) => s + p[1], 0) / q.length];
      };
      const a = rails.length ? mid(0) : [this.F.x0, 1.15], b = rails.length ? mid(1) : [this.F.x1, 1.15];
      const run = (p, q) => {
        let ang = Math.atan2(p[1] - q[1], p[0] - q[0]); const line = [p]; let [x, y] = p; const bend = rng.range(-0.012, 0.012);
        for (let i = 0; i < 60 && inRect(OUTER, x, y, 2); i++) {
          ang += bend * smooth(6, 14, i); x += Math.cos(ang); y += Math.sin(ang); line.push([x, y]);
        }
        return line;
      };
      if (rails.length) {
        this.addRoad(run(a, b), 0.3, 'rail'); this.addRoad(run(b, a), 0.3, 'rail');
      } else this.addRoad([...run(a, b).reverse(), ...run(b, a)], 0.3, 'rail');
    }
    for (const { pts, hamlet } of land.tracks) { // tracks and hamlets of the paper map
      const p = pts.map(q => [q[0] - t.x, q[1] - t.y]); if (p.some(q => inRect(OUTER, ...q, 2))) this.addRoad(curve(p), 0.11, 'lane');
      if (inRect(OUTER, hamlet.x - t.x, hamlet.y - t.y, -2)) this.farms.push([hamlet.x - t.x, hamlet.y - t.y, 0, hamlet.size]);
    }
    this.bridges = [];
    for (const r of this.roads) for (const v of this.rivers) {
      if (!touches(r.box, v.box)) continue;
      for (let i = 0; i < r.pts.length - 1; i++) for (let j = 0; j < v.pts.length - 1; j++) {
        const p = crossing(r.pts[i], r.pts[i + 1], v.pts[j], v.pts[j + 1]);
        if (p)
          this.bridges.push({ x: p[0], y: p[1], a: Math.atan2(r.pts[i + 1][1] - r.pts[i][1], r.pts[i + 1][0] - r.pts[i][0]),
            l: v.width / 2 + 0.16, w: r.width / 2 + 0.03 });
      }
    }
  }

  dirtAt(e) { // is the way out of the battlefield bare earth
    const { map } = this, x = e.edge === 'west' ? 0 : e.edge === 'east' ? map.w - 1 : e.pos,
      y = e.edge === 'north' ? 0 : e.edge === 'south' ? map.h - 1 : e.pos;
    return this.tiles[clamp(Math.floor(y), 0, map.h - 1) * map.w + clamp(Math.floor(x), 0, map.w - 1)] !== T.ROAD;
  }
  // Without a battle map: gates on the sides the roads of the world map come from.
  likelyExits() {
    const { t, world } = this, seen = {}, out = [];
    for (const l of world.links || []) {
      if (l.a !== t.id && l.b !== t.id) continue;
      const pts = roadFrom(l, t.id), p = pts.find(q => dist(...q, t.x, t.y) > 30) || pts[pts.length - 1], dx = (p[0] - t.x) / MAP_W,
        dy = (p[1] - t.y) / MAP_H, flat = Math.abs(dx) >= Math.abs(dy);
      const edge = flat ? (dx > 0 ? 'east' : 'west') : dy > 0 ? 'south' : 'north', k = seen[edge] = (seen[edge] || 0) + 1;
      out.push({ edge, pos: (flat ? MAP_H : MAP_W) * [0.5, 0.25, 0.75, 0.12][Math.min(3, k - 1)], width: 7,
        territoryId: l.a === t.id ? l.b : l.a });
    }
    return out;
  }
  // Streets are straight on the battlefield and bend a little further out.
  sway(x, y) {
    const r = Math.hypot(x, y), near = this.F.x1 * 1.19, k = smooth(near, near + 6.2, r) * smooth(24, 15, r) * 3.4;
    return k ? [x + (noise2(x / 8 + 31, y / 8, this.seed) - 0.5) * k, y + (noise2(x / 8, y / 8 + 57, this.seed) - 0.5) * k] : [x, y];
  }

  // ---------- where people live ----------
  house(x, y, w, h, a, form, color, floors = 2) { this.houses.push({ x, y, w, h, a, form, color, floors }); }
  roof(k) { return this.pal.roof[Math.floor(k * this.pal.roof.length) % this.pal.roof.length]; }
  planTown() {
    this.houses = []; this.blocks = []; this.gardens = []; this.trees = []; const { t, land, kind, rng, map } = this;
    if (kind === 'urban' || kind === 'industrial') {
      this.planStreets(this.exits); for (const r of this.roads) if (r.link) this.ribbon(r.pts, 0, 19, 0.42);
    }
    else if (kind === 'village') {
      const R = land.townEdge(t, 0.5) * 1.35 + 1.6;
      for (const r of this.roads) if (r.kind !== 'rail') this.ribbon(r.pts, 0, r.link ? R : R * 0.7, 0.82); if (!map) this.planGreen();
    }
    else if (kind === 'airfield') this.planAirfield();
    else {
      for (const r of this.roads) if (r.link) this.ribbon(r.pts, 0, 5.5, 0.22);
      if (!map) { this.farm(0.9, -0.8, 0.1, 5); this.farm(-1.5, 1, 1.4, 4); this.farm(1.6, 1.5, 0.6, 3); }
    }
    if (!map && kind !== 'airfield')
      this.house(kind === 'village' ? -0.55 : -0.62, kind === 'village' ? -0.42 : 0.55, 0.5, 0.26, rng.range(-0.1, 0.1), 'church',
        '#5d6268', 3);
  }
  planGreen() {
    this.blocks.push({ x0: -0.42, y0: -0.3, x1: 0.42, y1: 0.3, fill: 'square' }); this.take(0, 0, 0.6, TOWN);
    for (let i = 0; i < 6; i++) this.trees.push([Math.cos(i * 1.05) * 0.36, Math.sin(i * 1.05) * 0.24, 0.07, i]);
  }
  // Houses along both sides of a road, with gardens behind.
  ribbon(pts, from, to, chance) {
    const { rng, biome } = this; let s = 0, next = from + 0.2;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], l = dist(ax, ay, bx, by), a = Math.atan2(by - ay, bx - ax);
      while (next < s + l) {
        const f = (next - s) / l, x = lerp(ax, bx, f), y = lerp(ay, by, f), r = Math.hypot(x, y); next += rng.range(0.3, 0.52);
        if (r > to) { if (s > to * 2) return; continue; }
        for (const k of [-1, 1]) {
          if (!rng.chance(chance * lerp(1, 0.35, r / to))) continue;
          const w = rng.range(0.19, 0.3), h = rng.range(0.15, 0.2), off = 0.24 + h / 2 + rng.range(0, 0.1), px = x - Math.sin(a) * off * k,
            py = y + Math.cos(a) * off * k;
          if (!this.site(px, py, 0.05)) continue;
          const deep = rng.range(0.3, 0.6), gx = x - Math.sin(a) * (off + h / 2 + deep / 2) * k,
            gy = y + Math.cos(a) * (off + h / 2 + deep / 2) * k;
          if (biome !== 'arid' && this.free(gx, gy)) {
            this.gardens.push([gx, gy, rng.range(0.28, 0.42), deep, a, rng.next()]);
            if (rng.chance(0.5))
              this.trees.push([gx + rng.range(-0.1, 0.1), gy + rng.range(-0.1, 0.1), rng.range(0.055, 0.1), rng.int(0, 9)]);
          }
          this.house(px, py, w, h, a + (rng.chance(0.2) ? Math.PI / 2 : 0) + rng.range(-0.05, 0.05),
            biome === 'arid' && rng.chance(0.7) ? 'flat' : 'gable', this.roof(rng.next()), rng.int(1, 2));
          this.take(px, py, 0.2, HOUSE); this.take(gx, gy, 0.22, TOWN);
        }
      }
      s += l;
    }
  }
  // room for a building
  site(x, y, r) {
    return inRect(OUTER, x, y, -1) && !(this.map && inRect(this.F, x, y, 0.24)) && this.free(x, y, r) && this.at(this.H, x, y) > 0.008;
  }
  // A town: blocks between the streets that leave the battlefield, thinning out towards the edge.
  planStreets(exits) {
    const { t, land, rng, map } = this, works = this.kind === 'industrial', wide = works ? [1.7, 2.6] : [1.05, 1.75], L = 17;
    const grow = (inner, from) => {
      const out = inner.length ? [...inner].sort((a, b) => a - b) : [from];
      while (out[out.length - 1] < L) out.push(out[out.length - 1] + rng.range(...wide));
      while (out[0] > -L) out.unshift(out[0] - rng.range(...wide)); return out;
    };
    const along = e => exits.filter(q => q.edge === e).map(q => (e === 'north' || e === 'south' ? edgePoint(this.F, q, 0)[0] : edgePoint(this.F, q, 0)[1]));
    // Streets closer together than a house is deep are one street.
    const thin = a => a.filter((v, i) => i === 0 || v - a[i - 1] > 0.45), steps = (from, way) => {
      const out = [from]; while (Math.abs(out[out.length - 1]) < L) out.push(out[out.length - 1] + way * rng.range(...wide));
      return way < 0 ? out.reverse() : out;
    };
    // Water that leaves the battlefield runs between two streets, never through a block.
    const banks = side => {
      const out = [];
      const wet = ((map && map.features) || []).filter(f => ['river', 'canal', 'wadi'].includes(f.type));
      for (const f of wet) for (const p of [f.pts[0], f.pts[f.pts.length - 1]]) {
        const v = side === 'west' || side === 'east', hit = side === 'west' ? p[0] <= 0 : side === 'east' ? p[0] >= map.w
          : side === 'north' ? p[1] <= 0 : p[1] >= map.h;
        if (hit) {
          const c = v ? p[1] / M_PER_WU + this.F.y0 : p[0] / M_PER_WU + this.F.x0, q = f.width / 2 / M_PER_WU + 0.3; out.push(c - q, c + q);
        }
      }
      return out;
    };
    const sorted = a => a.sort((p, q) => p - q), across = [this.F.x0, this.F.x1], down = [this.F.y0, this.F.y1];
    const split = a => a.flatMap((v, i) => { // more streets where two are far apart
      const gap = i < a.length - 1 ? a[i + 1] - v : 0, n = Math.max(1, Math.ceil(gap / (wide[1] * 1.15)));
      return Array.from({ length: n }, (_, k) => v + gap * k / n);
    });
    const bands = [
      { xs: thin(grow([...along('north'), ...banks('north')], 0.4)), ys: steps(this.F.y0 - 0.05, -1) },
        { xs: thin(grow([...along('south'), ...banks('south')], -0.3)), ys: steps(this.F.y1 + 0.05, 1) },
      { xs: steps(this.F.x0 - 0.05, -1), ys: split(thin(sorted([...down, ...along('west'), ...banks('west')]))) },
        { xs: steps(this.F.x1 + 0.05, 1), ys: split(thin(sorted([...down, ...along('east'), ...banks('east')]))) },
    ];
    if (!map)
      bands.push({ xs: split(thin(sorted([...across, ...along('north'), ...along('south'), 0]))),
        ys: split(thin(sorted([...down, ...along('west'), ...along('east'), 0]))) });
    for (const { xs, ys } of bands) for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
      const x = (xs[i] + xs[i + 1]) / 2, y = (ys[j] + ys[j + 1]) / 2, r = Math.hypot(x, y) / land.townEdge(t, Math.atan2(y, x)),
        type = works ? (r < 0.72 ? 'works' : 'suburb') : r < 0.62 ? 'core' : 'suburb', s = type === 'suburb' ? 0.062 : 0.085;
      const b = { x0: xs[i] + s, y0: ys[j] + s, x1: xs[i + 1] - s, y1: ys[j + 1] - s, s }, w = b.x1 - b.x0, h = b.y1 - b.y0;
      if (w < 0.25 || h < 0.25 || r > 1 || (r > 0.74 && rng.chance((r - 0.7) * 1.9))) continue;
      const outline = m => {
        const X0 = b.x0 - m, X1 = b.x1 + m, Y0 = b.y0 - m, Y1 = b.y1 + m;
        return [[X0, Y0], [x, Y0], [X1, Y0], [X1, y], [X1, Y1], [x, Y1], [X0, Y1], [X0, y]].map(p => this.sway(...p));
      };
      b.poly = outline(0); b.street = outline(s * 2); b.box = boxOf(b.street);
      if (!inRect(OUTER, ...this.sway(x, y), -2) || this.at(this.H, x, y) < 0.01
        || [...b.poly, this.sway(x, y)].some(p => this.what(...p) === WATER))
        continue;
      // a bend of the main road or the railway cuts through this block
      const main = this.roads.some(q => q.kind !== 'street' && touches(q.box, b.box)
        && q.pts.some(p => inside(b.poly, ...p) && !b.poly.some((o, k) => near(p, o, b.poly[(k + 1) % 8], 0.1))));
      if (main && Math.min(w, h) < 0.7) continue; b.fill = main ? 'suburb' : type; this.blocks.push(b);
      for (let q = b.y0; q <= b.y1 + 0.2; q += 0.25)
        for (let p = b.x0; p <= b.x1 + 0.2; p += 0.25) this.take(...this.sway(p, q), 0.1, TOWN);
      const h0 = this.houses.length, t0 = this.trees.length; this.fillBlock(b, b.fill, main);
      for (const o of this.houses.slice(h0)) {
        const [u, v] = this.sway(o.x, o.y), [a, c] = this.sway(o.x + 0.1, o.y); o.a += Math.atan2(c - v, a - u); o.x = u; o.y = v;
      }
      for (const o of this.trees.slice(t0)) [o[0], o[1]] = this.sway(o[0], o[1]);
    }
  }
  fillBlock(b, type, careful) {
    const { rng, biome } = this, w = b.x1 - b.x0, h = b.y1 - b.y0, clear = (x, y, r) => {
      if (!careful) return true; const c = this.sway(x, y);
      return !this.roads.some(q => q.kind !== 'street' && q.pts.some((p, i) => i && near(c, q.pts[i - 1], p, r + q.width / 2 + 0.05)));
    };
    const flat = biome === 'arid' ? 0.85 : 0.6, grey = ['#8c8980', '#7f7f79', '#97907f', '#85807a'],
      sheet = ['#8b9189', '#7d8a90', '#9a8f78', '#8a5f4c'];
    if (type === 'works') {
      let x = b.x0 + 0.1;
      while (x < b.x1 - 0.35) {
        const bw = Math.min(rng.range(0.5, 1.15), b.x1 - 0.08 - x), bh = Math.min(rng.range(0.4, 0.75), h - 0.2);
        if (rng.chance(0.78))
          this.house(x + bw / 2, rng.chance(0.5) ? b.y0 + 0.1 + bh / 2 : b.y1 - 0.1 - bh / 2, bw, bh, 0, 'hall', rng.pick(sheet), 2);
        else for (let k = 0; k < 3; k++) this.house(x + 0.14 + k * 0.24, b.y0 + h * 0.4, 0.2, 0.2, 0, 'tank', '#a8a698', 2);
        x += bw + rng.range(0.1, 0.3);
      }
      return;
    }
    if (type === 'core') { // closed rows round a courtyard
      const d = Math.min(0.32, h * 0.42, w * 0.42), side = (from, to, at) => {
        let p = from;
        while (p < to - 0.12) {
          const l = Math.min(rng.range(0.24, 0.52), to - p); if (rng.chance(0.9)) at(p + l / 2, l - 0.012, rng.range(0.82, 1) * d); p += l;
        }
      };
      const put = (x, y, bw, bh) => {
        const f = rng.chance(flat);
        this.house(x, y, bw, bh, 0, f ? 'flat' : 'gable', f && biome !== 'arid' ? rng.pick(grey) : this.roof(rng.next()), rng.int(2, 4));
      };
      side(b.x0 + 0.03, b.x1 - 0.03, (p, l, q) => put(p, b.y0 + 0.03 + q / 2, l, q));
      side(b.x0 + 0.03, b.x1 - 0.03, (p, l, q) => put(p, b.y1 - 0.03 - q / 2, l, q));
      if (h > 2.6 * d) {
        side(b.y0 + d + 0.05, b.y1 - d - 0.05, (p, l, q) => put(b.x0 + 0.03 + q / 2, p, q, l));
        side(b.y0 + d + 0.05, b.y1 - d - 0.05, (p, l, q) => put(b.x1 - 0.03 - q / 2, p, q, l));
      }
      if (w > 1.1 && h > 1.1)
        for (let k = rng.int(1, 4); k > 0; k--)
          this.trees.push([rng.range(b.x0 + 0.42, b.x1 - 0.42), rng.range(b.y0 + 0.42, b.y1 - 0.42), rng.range(0.07, 0.12), rng.int(0, 9)]);
      return;
    }
    // houses in gardens
    for (let y = b.y0 + 0.17; y < b.y1 - 0.1; y += rng.range(0.4, 0.52)) for (let x = b.x0 + 0.17; x < b.x1 - 0.1; x += rng.range(0.36, 0.5)) {
      if (!clear(x, y, 0.16)) continue;
      if (rng.chance(0.74))
        this.house(x, y, rng.range(0.19, 0.27), rng.range(0.15, 0.2), rng.chance(0.5) ? 0 : Math.PI / 2,
          biome === 'arid' && rng.chance(0.75) ? 'flat' : 'gable', this.roof(rng.next()), rng.int(1, 2));
      if (rng.chance(biome === 'arid' ? 0.2 : 0.55))
        this.trees.push([x + rng.range(0.14, 0.24), y + rng.range(-0.2, 0.2), rng.range(0.06, 0.11), rng.int(0, 9)]);
    }
  }
  planAirfield() {
    const runway = this.map && (this.map.features || []).find(f => f.type === 'runway'),
      up = runway && Math.abs(runway.pts[0][0] - runway.pts[runway.pts.length - 1][0]) < 20;
    const { x1, y1 } = this.F, more = x1 - 3.2; this.mown = { rx: up ? 5.4 : 7.4, ry: up ? 6.4 : 5, a: up ? Math.PI / 2 : 0 };
    // A larger battlefield has its own farmland on both sides of the runway: outside it the grass only goes on past the two ends.
    if (more > 0.1) { this.mown.rx = up ? x1 * 0.8 : x1 + 1.8; this.mown.ry = up ? y1 + 1.8 : y1 * 0.8; }
    const rim = (a, k) => {
      const q = k * (1 + (noise2(Math.cos(a) * 1.7 + 5, Math.sin(a) * 1.7 + 5, this.seed + 8) - 0.5) * 0.42);
      return [Math.cos(a) * this.mown.rx * q, Math.sin(a) * this.mown.ry * q];
    };
    const turn = k => Array.from({ length: 61 }, (_, i) => rim(i / 60 * TAU, k));
    this.mown.edge = turn(1);
    for (let j = 0; j < MY; j++)
      for (let i = 0; i < MX; i++)
        if (!this.taken[j * MX + i] && Math.abs(OUTER.x0 + i * M) < 10 && Math.abs(OUTER.y0 + j * M) < 9
          && inside(this.mown.edge, OUTER.x0 + (i + 0.5) * M, OUTER.y0 + (j + 0.5) * M))
          this.taken[j * MX + i] = TOWN;
    this.addRoad(turn(0.96), 0.09, 'track');
    if (this.map) return;
    this.addRoad([[-2.95, 1], [2.95, 1]], 0.55, 'runway'); this.addRoad([[-2.4, 0.12], [2.4, 0.12]], 0.22, 'taxi');
    for (const x of [-2.3, 0, 2.3]) this.addRoad([[x, 0.12], [x, 1]], 0.2, 'taxi');
    this.blocks.push({ x0: -1.9, y0: -0.9, x1: 1.6, y1: 0.02, fill: 'apron' });
    for (const x of [-1.5, -0.75, 0]) this.house(x, -0.62, 0.6, 0.44, 0, 'hall', '#8b9189', 2);
    this.house(0.85, -0.6, 0.8, 0.24, 0, 'flat', '#8f8d84', 2); this.house(1.45, -0.55, 0.2, 0.2, 0, 'flat', '#a09c8e', 4);
  }
  // A farm: house, barns round a yard, trees for shelter.
  farm(x, y, a, size = 4) {
    const { rng, biome } = this;
    if (!this.site(x, y, 0)) {
      const p = [[0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8], [1.2, 1.2],
        [-1.2, -1.2]].map(q => [x + q[0], y + q[1]]).find(q => this.site(q[0], q[1], 0.3));
      if (!p) return; [x, y] = p;
    }
    const c = Math.cos(a), s = Math.sin(a), P = (u, v) => [x + u * c - v * s, y + u * s + v * c];
    this.gardens.push([x, y, 0.72, 0.6, a, 2]); this.take(x, y, 0.75, TOWN);
    const spots = [[0, -0.34, 0.34, 0.2, 0], [-0.38, 0.05, 0.2, 0.44, 1], [0.38, 0.1, 0.22, 0.5, 1], [0.05, 0.42, 0.4, 0.2, 0],
      [0.72, -0.3, 0.24, 0.18, 1], [-0.75, -0.25, 0.2, 0.17, 0], [-0.7, 0.42, 0.26, 0.18, 0], [0.8, 0.44, 0.2, 0.2, 0]];
    for (let i = 0; i < Math.min(size, spots.length); i++) {
      const [u, v, w, h, barn] = spots[i], p = P(u + rng.range(-0.05, 0.05), v + rng.range(-0.05, 0.05));
      if (this.map && inRect(this.F, ...p, 0.3)) continue;
      this.house(p[0], p[1], w * rng.range(0.85, 1.15), h * rng.range(0.85, 1.1), a + rng.range(-0.06, 0.06),
        biome === 'arid' && !barn ? 'flat' : 'gable', barn ? (biome === 'arid' ? '#a08c68' : '#8a5140') : this.roof(rng.next()),
        barn ? 2 : 1);
    }
    for (let i = rng.int(3, 7); i > 0; i--) {
      const q = rng.range(0, TAU), d = rng.range(0.75, 1.05), p = [x + Math.cos(q) * d, y + Math.sin(q) * d];
      if (!this.map || !inRect(this.F, ...p, 0.1)) this.trees.push([...p, rng.range(0.09, 0.16), rng.int(0, 9)]);
    }
  }
  planFarms() {
    const { rng } = this; for (const [x, y, a, size] of this.farms) this.farm(x, y, a, size || rng.int(3, 5));
    const mains = this.roads.filter(r => r.link && r.kind === 'road'); if (!mains.length) return;
    // more farms, each a short lane away from a road
    for (let k = 0, made = 0; k < 60 && made < (this.biome === 'temperate' ? 10 : 6); k++) {
      const r = rng.pick(mains), i = rng.int(4, r.pts.length - 3); if (i >= r.pts.length - 1 || i < 1) continue;
      const p = r.pts[i], q = r.pts[i + 1], a = Math.atan2(q[1] - p[1], q[0] - p[0]) + (rng.chance(0.5) ? 1 : -1) * Math.PI / 2,
        d = rng.range(1.1, 3.2), x = p[0] + Math.cos(a) * d, y = p[1] + Math.sin(a) * d;
      if (Math.hypot(...p) < 6.5 || !this.site(x, y, 0.8) || this.at(this.W, x, y) > -0.02 || !inRect(OUTER, x, y, -3)) continue;
      this.addRoad([p, [lerp(p[0], x, 0.5) + rng.range(-0.15, 0.15), lerp(p[1], y, 0.5) + rng.range(-0.15, 0.15)], [x, y]], 0.09, 'track');
      this.farm(x, y, a, rng.int(3, 6)); made++;
    }
  }

  // ---------- fields ----------
  *planFields() {
    const { rng, seed, biome, t, land } = this, town = this.kind === 'urban' || this.kind === 'industrial', root = rng.range(-0.5, 0.5),
      crops = CROPS[biome], total = crops.reduce((s, c) => s + c[2], 0), big = biome === 'arid' ? 1.5 : biome === 'boreal' ? 1.25 : 1;
    this.fields = []; this.edges = [];
    // Everything is bent a little, so no line runs dead straight across the country.
    const bend = (x, y) => [x + (noise2(x / 15, y / 15, seed + 41) - 0.5) * 5 + (noise2(x / 4, y / 4, seed + 42) - 0.5) * 0.5,
      y + (noise2(x / 15, y / 15, seed + 43) - 0.5) * 5 + (noise2(x / 4, y / 4, seed + 44) - 0.5) * 0.5];
    const line = (p, q) => {
      const n = Math.max(1, Math.round(dist(...p, ...q) / 0.9)), out = [];
      for (let i = 0; i < n; i++) out.push(bend(lerp(p[0], q[0], i / n), lerp(p[1], q[1], i / n))); return out;
    };
    const c = Math.cos(root), s = Math.sin(root), corner = (x, y) => [x * c - y * s, x * s + y * c],
      stack = [{ p: [corner(-60, -52), corner(60, -52), corner(60, 52), corner(-60, 52)], depth: 0 }];
    let n = 0;
    while (stack.length) {
      const { p, depth } = stack.pop(), [mx, my] = centreOf(p);
      if (Math.abs(mx) > 44 + 60 / (depth + 1) || Math.abs(my) > 34 + 60 / (depth + 1)) continue; if (++n % 24 === 0) yield;
      const r = Math.hypot(mx, my), want = lerp(2.8, 13, smooth(4, 24, r)) * big * (rng.chance(0.16) ? 2.4 : rng.range(0.6, 1.5));
      if (areaOf(p) > want && depth < 16) {
        const a = root + (noise2(mx / 26, my / 26, seed + 45) - 0.5) * 0.9, u = [Math.cos(a), Math.sin(a)], v = [-u[1], u[0]];
        const span = d => { const k = p.map(q => q[0] * d[0] + q[1] * d[1]); return [Math.min(...k), Math.max(...k)]; };
        const [u0, u1] = span(u), [v0, v1] = span(v), alongU = u1 - u0 > (v1 - v0) * rng.range(0.75, 1.15);
        const d = alongU ? u : v, [lo, hi] = alongU ? [u0, u1] : [v0, v1], at = lerp(lo, hi, rng.range(0.36, 0.64)),
          j = rng.range(-0.09, 0.09), nx = d[0] * Math.cos(j) - d[1] * Math.sin(j), ny = d[0] * Math.sin(j) + d[1] * Math.cos(j),
          k = at - (mx * d[0] + my * d[1]);
        const [A, B, seg] = cut(p, mx + d[0] * k, my + d[1] * k, nx, ny);
        if (A.length > 2 && B.length > 2 && seg.length === 2) {
          this.edge(line(seg[0], seg[1]).concat([bend(...seg[1])]), depth);
          stack.push({ p: A, depth: depth + 1 }, { p: B, depth: depth + 1 }); continue;
        }
      }
      const pts = []; p.forEach((q, i) => pts.push(...line(q, p[(i + 1) % p.length]))); const [x, y] = centreOf(pts);
      if (!inRect(OUTER, x, y, 5)) continue; const w = this.what(x, y);
      if (w === TOWN || w === WATER || this.at(this.W, x, y) > -0.005 || this.at(this.H, x, y) < 0.012 || this.at(this.H, x, y) > 0.42)
        continue;
      if (this.barren(x, y) || (town && Math.hypot(x, y) < land.townEdge(t, Math.atan2(y, x)) * 0.92)) continue;
      if (biome === 'boreal' && rng.chance(0.24)) continue;
      let q = rng.next() * total, crop = crops[0]; for (const o of crops) { q -= o[2]; if (q <= 0) { crop = o; break; } }
      let long = 0, a = 0; // rows follow the longest side
      p.forEach((o, i) => {
        const b = p[(i + 1) % p.length], l = dist(...o, ...b); if (l > long) { long = l; a = Math.atan2(b[1] - o[1], b[0] - o[0]); }
      });
      const shrunk = pts.map(o => { // leaves a grassy margin
        const f = Math.max(0.5, 1 - 0.07 / (dist(...o, x, y) || 1)); return [x + (o[0] - x) * f, y + (o[1] - y) * f];
      });
      this.fields.push({ pts: shrunk, x, y, crop: crop[0], color: crop[1], tone: rng.range(0.92, 1.08), a, box: boxOf(pts) });
      if (crop[0] === 'orchard') {
        const ca = Math.cos(a), sa = Math.sin(a);
        for (let i = -14; i <= 14; i++) for (let k = -14; k <= 14; k++) {
          const ox = x + (i * ca - k * sa) * 0.24, oy = y + (i * sa + k * ca) * 0.24;
          if (inside(shrunk, ox, oy) && this.free(ox, oy)) this.trees.push([ox, oy, 0.075, 1]);
        }
      }
    }
  }
  // Dry country is only worked in places, most of all around a farming town.
  barren(x, y) {
    return this.biome === 'arid' && noise2(x / 9, y / 9, this.seed + 51) > (this.kind === 'farmland' ? 0.78 : 0.58) - 0.2 * smooth(9, 32,
      Math.hypot(x, y));
  }
  edge(pts, depth) {
    const { rng, biome } = this, r = rng.next(), kind = biome === 'temperate'
      ? (r < 0.6 ? 'hedge' : r < 0.74 ? 'trees' : r < 0.82 && depth > 2 ? 'track' : null) : biome === 'arid'
      ? (r < 0.34 ? 'wall' : r < 0.44 && depth > 2 ? 'track' : null) : r < 0.2 ? 'hedge' : r < 0.42 ? 'trees' : r < 0.5 && depth > 2
      ? 'track' : null;
    if (!kind) return;
    let run = []; const push = () => { if (run.length > 1) this.edges.push({ pts: run, kind, box: boxOf(run, 0.4) }); run = []; };
    for (let i = 0; i < pts.length - 1; i++) { // in short steps, so a hedge stops neatly at a road, a wood or a house
      const n = 3;
      for (let k = 0; k < n; k++) {
        const x = lerp(pts[i][0], pts[i + 1][0], k / n), y = lerp(pts[i][1], pts[i + 1][1], k / n),
          ok = inRect(OUTER, x, y, 1) && this.free(x, y, 0.06) && this.at(this.W, x, y) < 0.01 && this.at(this.H, x, y) > 0.012
          && this.at(this.H, x, y) < 0.44 && !this.barren(x, y);
        if (ok) run.push([x, y]); else push();
      }
      if (kind !== 'wall' && kind !== 'track' && run.length && rng.chance(kind === 'trees' ? 0.85 : 0.2))
        for (let k = kind === 'trees' ? 2 : 1; k > 0; k--)
          this.trees.push([run[run.length - 1][0] + rng.range(-0.25, 0.25), run[run.length - 1][1] + rng.range(-0.25, 0.25),
            rng.range(0.09, 0.17), rng.int(0, 9)]);
    }
    push();
  }

  // ---------- painting ----------
  *paint(rect, ppu, rimWidth) {
    const w = Math.round((rect.x1 - rect.x0) * ppu), h = Math.round((rect.y1 - rect.y0) * ppu), cv = makeCanvas(w, h),
      g = cv.getContext('2d'), fine = ppu > 60, { pal, biome, light } = this;
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    const soft = (pic, W, H) => g.drawImage(pic, (rect.x0 - OUTER.x0) / REGION_W * W, (rect.y0 - OUTER.y0) / REGION_H * H,
      (rect.x1 - rect.x0) / REGION_W * W, (rect.y1 - rect.y0) / REGION_H * H, 0, 0, w, h);
    soft(this.ground, this.ground.width, this.ground.height); g.lineJoin = 'round'; g.lineCap = 'round';
    const world = () => g.setTransform(ppu, 0, 0, ppu, -rect.x0 * ppu, -rect.y0 * ppu);
    const trace = (pts, close) => {
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); if (close) g.closePath();
    };
    const sx = light.x * light.len / M_PER_WU, sy = light.y * light.len / M_PER_WU; // shadow per metre of height
    world(); let n = 0;

    for (const f of this.fields) {
      if (!touches(f.box, rect)) continue; trace(f.pts, true); g.globalAlpha = f.crop === 'scrub' || f.crop === 'dry' ? 0.55 : 0.88;
      g.fillStyle = css(f.color, f.tone); g.fill(); g.globalAlpha = 1;
      if (ROWS[f.crop] !== undefined) {
        const p = g.createPattern && g.createPattern(rowTile(ROWS[f.crop]), 'repeat');
        if (p) { g.save(); g.translate(f.x, f.y); g.rotate(f.a); g.scale(1 / ppu, 1 / ppu); g.fillStyle = p; g.fill(); g.restore(); }
      }
      if (++n % 14 === 0) yield;
    }
    if (this.mown) { // the airfield is one big lawn, cut in strips
      const { a } = this.mown; trace(this.mown.edge, true); g.globalAlpha = 0.8;
      g.fillStyle = css(biome === 'arid' ? pal.dry : pal.mid, 1.04); g.fill(); g.globalAlpha = 0.07; g.save(); g.clip(); g.rotate(a);
      g.fillStyle = '#fff8d8'; for (let y = -8; y < 8; y += 0.7) g.fillRect(-9, y, 18, 0.35); g.restore(); g.globalAlpha = 1;
    }
    yield; this.paintBlocks(g, rect); yield;
    for (const [x, y, gw, gh, a, k] of this.gardens) {
      if (!inRect(rect, x, y, 1)) continue; g.save(); g.translate(x, y); g.rotate(a); g.globalAlpha = 0.75;
      g.fillStyle = k === 2 ? css(pal.soil, 1.12) : k < 0.3 ? css(pal.soil2, 1.15) : css(k < 0.65 ? pal.lush : pal.mid, 1.06);
      if (k === 2) {
        g.beginPath(); g.ellipse(0, 0, gw * 0.8, gh * 0.8, 0, 0, TAU); g.fill();
      } else {
        g.fillRect(-gw / 2, -gh / 2, gw, gh); g.globalAlpha = 0.5; g.strokeStyle = pal.hedge; g.lineWidth = 0.03;
        g.strokeRect(-gw / 2, -gh / 2, gw, gh);
      }
      g.restore(); if (++n % 60 === 0) yield;
    }
    if (this.sea) { g.setTransform(1, 0, 0, 1, 0, 0); soft(this.sea, this.sea.width, this.sea.height); world(); }
    for (const r of this.rivers) {
      if (!touches(r.box, rect)) continue; g.lineCap = 'butt'; trace(r.pts);
      if (r.wadi) {
        g.strokeStyle = css(pal.soil2, 1.05); g.lineWidth = r.width + 0.1; g.globalAlpha = 0.5; g.stroke(); g.globalAlpha = 1;
        g.strokeStyle = css(pal.sand, 1.02); g.lineWidth = r.width; g.stroke(); continue;
      }
      g.strokeStyle = r.canal ? '#96938a' : css(pal.soil2, 0.85); g.lineWidth = r.width + (r.canal ? 0.08 : 0.16); g.globalAlpha = 0.75;
      g.stroke(); g.globalAlpha = 1; g.strokeStyle = 'rgb(88,104,96)'; g.lineWidth = r.width; g.stroke(); g.strokeStyle = 'rgb(62,84,88)';
      g.lineWidth = r.width * 0.68; g.stroke(); g.strokeStyle = 'rgba(190,206,204,0.22)'; g.lineWidth = r.width * 0.12;
      g.setLineDash([0.6, 0.9]); g.stroke(); g.setLineDash([]);
    }
    yield; this.paintRoads(g, rect, trace, fine); yield;

    for (const e of this.edges) {
      if (!touches(e.box, rect)) continue; trace(e.pts); g.lineCap = 'round';
      if (e.kind === 'track') {
        g.strokeStyle = css(pal.soil, 1.1); g.globalAlpha = 0.6; g.lineWidth = 0.07; g.stroke();
      } else if (e.kind === 'wall') {
        g.globalAlpha = 0.5; g.strokeStyle = '#3c3322'; g.lineWidth = 0.05; g.stroke(); g.globalAlpha = 0.85; g.strokeStyle = pal.hedge;
        g.lineWidth = 0.03; g.stroke();
      }
      else {
        g.save(); g.translate(sx * 1.6, sy * 1.6); trace(e.pts); g.strokeStyle = 'rgba(16,18,8,0.36)'; g.lineWidth = 0.09; g.stroke();
        g.restore(); trace(e.pts); g.globalAlpha = 0.95; g.strokeStyle = tone(pal.hedge, 0.82); g.lineWidth = 0.075; g.stroke();
        if (fine) yield* this.bushes(g, e.pts, rect);
        else { g.strokeStyle = tone(pal.hedge, 1.22); g.lineWidth = 0.045; g.setLineDash([0.02, 0.085]); g.stroke(); g.setLineDash([]); }
      }
      g.globalAlpha = 1; if (++n % 40 === 0) yield;
    }
    yield* this.paintWoods(g, rect, fine, sx, sy); yield* this.paintHouses(g, rect, sx, sy, fine);
    const kinds = pal.leaf.map((c, i) => treeSprite(c, biome === 'boreal' && i < 3 ? 'pine' : 'tree', i));
    g.fillStyle = 'rgba(16,18,8,0.34)'; g.beginPath();
    for (const [x, y, r] of this.trees) if (inRect(rect, x, y, 0.4)) {
      g.moveTo(x + sx * 4 + r, y + sy * 4); g.arc(x + sx * 4, y + sy * 4, r * 0.92, 0, TAU);
    }
    g.fill(); yield;
    for (const [x, y, r, k] of this.trees) if (inRect(rect, x, y, 0.4)) {
      g.drawImage(kinds[k % kinds.length], x - r, y - r, r * 2, r * 2); if (++n % 300 === 0) yield;
    }
    if (this.map) { this.smear(g, rect); yield; }
    g.setTransform(1, 0, 0, 1, 0, 0); soft(this.relief, GX, GY); yield; this.texture(g, rect, w, h, ppu); this.rim(g, rect, w, h, rimWidth);
    yield;
    return yield* this.shrink(cv, rect);
  }
  // Half and quarter size copies: a big picture drawn small would flicker while the camera moves.
  *shrink(cv, rect) {
    const mips = [cv];
    for (let k = 0; k < 2; k++) {
      const s = mips[k], c = makeCanvas(s.width / 2, s.height / 2), q = c.getContext('2d'); q.imageSmoothingEnabled = true;
      q.imageSmoothingQuality = 'high'; q.drawImage(s, 0, 0, c.width, c.height); mips.push(c); yield;
    }
    return { rect, mips, ppu: cv.width / (rect.x1 - rect.x0) };
  }
  // The same grain at the same place on every painting, plus a finer one up close, so no painting stands out from the next.
  texture(g, rect, w, h, ppu) {
    const p = g.createPattern && g.createPattern(speckle(), 'repeat'); if (!p) return;
    for (const [size, a] of ppu > OUTER_PPU ? [[ppu / OUTER_PPU, 0.9], [1, 0.55]] : [[1, 1]]) {
      const ox = -rect.x0 * ppu, oy = -rect.y0 * ppu; g.save(); g.globalAlpha = a; g.translate(ox, oy); g.scale(size, size);
      g.fillStyle = p; g.fillRect(-ox / size, -oy / size, w / size, h / size); g.restore();
    }
  }
  paintBlocks(g, rect) {
    const { pal, biome } = this, road = biome === 'arid' ? [130, 122, 108] : [103, 101, 96],
      lane = biome === 'arid' ? [150, 134, 108] : [124, 119, 108], shown = this.blocks.filter(b => touches(b.box || b, rect));
    const area = (p, b) => {
      g.beginPath(); if (p) p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
      else g.rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); g.closePath(); g.fill();
    };
    for (const quiet of [true, false]) {
      g.fillStyle = css(quiet ? lane : road); for (const b of shown) if (b.street && (b.fill === 'suburb') === quiet) area(b.street, b);
    }
    for (const b of shown) {
      g.fillStyle = css(b.fill === 'suburb' ? (biome === 'arid' ? pal.soil : pal.mid) : b.fill === 'core' ? [146, 140, 128]
        : b.fill === 'square' ? [152, 146, 132] : [148, 145, 136]);
      area(b.poly, b);
      if (b.fill === 'core') { g.strokeStyle = 'rgba(176,171,158,0.8)'; g.lineWidth = 0.035; g.stroke(); }
    }
  }
  paintRoads(g, rect, trace, fine) {
    const { pal, biome } = this, tar = biome === 'arid' ? [130, 122, 108] : [103, 101, 96],
      shown = this.roads.filter(r => touches(r.box, rect));
    g.lineCap = 'butt';
    for (const r of shown) { // trodden verges first, so crossings stay clean
      trace(r.pts); if (r.kind === 'rail') { g.strokeStyle = '#7b7264'; g.lineWidth = r.width; g.stroke(); continue; }
      if (r.kind === 'runway' || r.kind === 'taxi' || r.kind === 'street') continue; g.strokeStyle = css(pal.soil, 1.18);
      g.globalAlpha = r.kind === 'track' ? 0.8 : 0.7; g.lineWidth = r.kind === 'track' ? r.width * 0.9 : r.width + 0.1; g.stroke();
      g.globalAlpha = 1;
      if (r.kind === 'track') {
        g.strokeStyle = css(pal.mid, 0.95); g.globalAlpha = 0.7; g.lineWidth = r.width * 0.22; g.stroke(); g.globalAlpha = 1;
      }
    }
    for (const r of shown) {
      if (r.kind === 'track' || r.kind === 'rail') continue; trace(r.pts);
      g.strokeStyle = r.kind === 'runway' || r.kind === 'taxi' ? 'rgb(146,143,133)' : r.kind === 'lane' ? css([126, 118, 102]) : css(tar);
      g.lineWidth = r.width; g.stroke();
    }
    for (const b of this.bridges) {
      if (!inRect(rect, b.x, b.y, 1)) continue; g.save(); g.translate(b.x, b.y); g.rotate(b.a); g.fillStyle = 'rgba(18,18,12,0.4)';
      g.fillRect(-b.l, b.w, b.l * 2, 0.09); g.fillStyle = '#a7a192'; g.fillRect(-b.l, -b.w, b.l * 2, b.w * 2); g.fillStyle = css(tar, 1.08);
      g.fillRect(-b.l, -b.w + 0.03, b.l * 2, b.w * 2 - 0.06); g.restore();
    }
    for (const r of shown) {
      trace(r.pts);
      if (r.kind === 'rail') {
        g.strokeStyle = 'rgba(52,42,32,0.7)'; g.lineWidth = r.width * 0.8; g.setLineDash(fine ? [0.012, 0.022] : [0.05, 0.07]); g.stroke();
        g.setLineDash([]); g.strokeStyle = 'rgba(178,174,164,0.75)';
        for (const o of [-0.062, 0.062]) {
          trace(r.pts.map((p, i) => {
            const q = r.pts[Math.min(r.pts.length - 1, i + 1)], a = q === p ? r.pts[i - 1] : p, b = q === p ? p : q,
              l = dist(...a, ...b) || 1;
            return [p[0] - (b[1] - a[1]) / l * o, p[1] + (b[0] - a[0]) / l * o];
          }));
          g.lineWidth = 0.016; g.stroke();
        }
      }
      else if (r.kind === 'runway') {
        g.strokeStyle = 'rgba(232,226,206,0.8)'; g.lineWidth = 0.02; g.setLineDash([0.24, 0.17]); g.stroke(); g.setLineDash([]);
      } else if (fine && r.kind === 'road') {
        g.strokeStyle = 'rgba(228,224,210,0.5)'; g.lineWidth = 0.007; g.setLineDash([0.05, 0.06]); g.stroke(); g.setLineDash([]);
      }
    }
  }
  *bushes(g, pts, rect) { // a hedge seen from close by: one bush after another
    const pic = this.pal.leaf.map((c, i) => treeSprite(c, 'tree', i)); let left = 0, n = 0; g.globalAlpha = 1;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], l = dist(ax, ay, bx, by);
      for (; left < l; left += 0.055) {
        const f = left / l, x = lerp(ax, bx, f), y = lerp(ay, by, f), k = ++n * 7919 + i * 31, r = 0.034 + (k % 13) * 0.0016;
        if (inRect(rect, x, y, 0.1))
          g.drawImage(pic[k % pic.length], x - r + (k % 5 - 2) * 0.005, y - r + (k % 7 - 3) * 0.004, r * 2, r * 2);
        if (n % 300 === 0) yield;
      }
      left -= l;
    }
  }
  // Woods: a carpet of crowns, with a shadow along the side away from the sun.
  *paintWoods(g, rect, fine, sx, sy) {
    const { pal, biome, seed } = this, step = fine ? 0.16 : 0.3, r0 = fine ? 0.115 : 0.2,
      kinds = pal.leaf.map((c, i) => treeSprite(c, biome === 'boreal' && i < 3 ? 'pine' : 'tree', i)), spots = [];
    let n = 0;
    for (let j = Math.floor(rect.y0 / step); j <= rect.y1 / step; j++) {
      for (let i = Math.floor(rect.x0 / step); i <= rect.x1 / step; i++) {
        const a = noise2(i * 5.71, j * 9.13, seed + 61), b = noise2(i * 8.17, j * 3.37, seed + 62), x = (i + a + (j & 1) * 0.5) * step,
          y = (j + b) * step;
        if (!inRect(OUTER, x, y)) continue; const v = this.at(this.W, x, y);
        if (v < 0.004 || this.what(x, y) || (biome === 'arid' && a > 0.6)) continue;
        spots.push(x, y, r0 * (0.8 + b * 0.5), Math.floor(a * 97) % kinds.length, v);
      }
      if (j % 8 === 0) yield;
    }
    g.fillStyle = 'rgba(14,17,8,0.42)'; g.beginPath();
    for (let k = 0; k < spots.length; k += 5) if (spots[k + 4] < 0.05) {
      const x = spots[k] + sx * 9, y = spots[k + 1] + sy * 9, r = spots[k + 2]; g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU);
    }
    g.fill(); yield;
    for (let k = 0; k < spots.length; k += 5) {
      const r = spots[k + 2]; g.drawImage(kinds[spots[k + 3]], spots[k] - r, spots[k + 1] - r, r * 2, r * 2); if (++n % 260 === 0) yield;
    }
  }
  *paintHouses(g, rect, sx, sy, fine) {
    const { light } = this, shown = this.houses.filter(b => inRect(rect, b.x, b.y, 0.8)); let n = 0;
    const box = (b, ox, oy, grow = 0) => {
      g.save(); g.translate(b.x + ox, b.y + oy); g.rotate(b.a);
      if (b.form === 'tank') {
        g.beginPath(); g.arc(0, 0, b.w / 2 + grow, 0, TAU); g.fill();
      } else g.fillRect(-b.w / 2 - grow, -b.h / 2 - grow, b.w + 2 * grow, b.h + 2 * grow);
      g.restore();
    };
    g.fillStyle = 'rgba(20,18,12,0.4)'; g.beginPath(); // Safari carries the last path along with every turn of the paper, and that was all the roads or woods: over a second for one town
    for (const b of shown) {
      for (const k of [1, 2]) box(b, sx * b.floors * 1.55 * k, sy * b.floors * 1.55 * k); if (++n % 90 === 0) yield;
    }
    for (const b of shown) {
      g.save(); g.translate(b.x, b.y); g.rotate(b.a); const w = b.w, h = b.h;
      if (b.form === 'tank') {
        g.fillStyle = b.color; g.beginPath(); g.arc(0, 0, w / 2, 0, TAU); g.fill(); g.fillStyle = 'rgba(255,255,245,0.22)'; g.beginPath();
        g.arc(-w * 0.09, -w * 0.1, w * 0.3, 0, TAU); g.fill(); g.strokeStyle = 'rgba(30,28,22,0.4)'; g.lineWidth = 0.012; g.beginPath();
        g.arc(0, 0, w / 2, 0, TAU); g.stroke();
      }
      else if (b.form === 'flat') {
        g.fillStyle = tone(b.color, 1.12); g.fillRect(-w / 2, -h / 2, w, h); g.fillStyle = tone(b.color, 0.96); const e = 0.018;
        g.fillRect(-w / 2 + e, -h / 2 + e, w - 2 * e, h - 2 * e);
        if (fine && w * h > 0.05) {
          g.fillStyle = 'rgba(40,38,32,0.35)'; g.fillRect(-w * 0.18, -h * 0.16, 0.05, 0.04); g.fillRect(w * 0.12, h * 0.08, 0.04, 0.04);
        }
      }
      else { // pitched: the side towards the sun is brighter
        const wide = w >= h, nx = wide ? -Math.sin(b.a) : Math.cos(b.a), ny = wide ? Math.cos(b.a) : Math.sin(b.a),
          lit = nx * light.x + ny * light.y, k = b.form === 'hall' ? 0.12 : 0.22;
        g.fillStyle = tone(b.color, 1 + lit * k); if (wide) g.fillRect(-w / 2, -h / 2, w, h / 2); else g.fillRect(-w / 2, -h / 2, w / 2, h);
        g.fillStyle = tone(b.color, 1 - lit * k); if (wide) g.fillRect(-w / 2, 0, w, h / 2); else g.fillRect(0, -h / 2, w / 2, h);
        if (b.form === 'hall') {
          g.strokeStyle = 'rgba(30,30,26,0.16)'; g.lineWidth = 0.01; g.beginPath();
          for (let q = 0.12; q < (wide ? w : h); q += 0.12) {
            if (wide) {
              g.moveTo(-w / 2 + q, -h / 2); g.lineTo(-w / 2 + q, h / 2);
            } else { g.moveTo(-w / 2, -h / 2 + q); g.lineTo(w / 2, -h / 2 + q); }
          }
          g.stroke();
        }
        g.strokeStyle = tone(b.color, 1.32, 0.8); g.lineWidth = 0.011; g.beginPath();
        if (wide) { g.moveTo(-w / 2, 0); g.lineTo(w / 2, 0); } else { g.moveTo(0, -h / 2); g.lineTo(0, h / 2); } g.stroke();
        if (b.form === 'church') {
          g.fillStyle = tone(b.color, 0.82); g.fillRect(-w / 2 - 0.13, -0.075, 0.15, 0.15); g.fillStyle = tone(b.color, 1.3);
          g.fillRect(-w / 2 - 0.13, -0.075, 0.075, 0.075);
        }
      }
      if (b.form !== 'tank') { g.strokeStyle = 'rgba(24,20,14,0.34)'; g.lineWidth = 0.01; g.strokeRect(-w / 2, -h / 2, w, h); } g.restore();
      if (++n % 50 === 0) yield;
    }
  }

  // ---------- the battlefield in small ----------
  tileColors() {
    const p = this.pal, k = (c, f) => c.map(v => v * f);
    return { [T.GRASS]: p.mid, [T.DIRT]: p.soil, [T.SAND]: p.sand, [T.ROAD]: this.biome === 'arid' ? [130, 122, 108] : [103, 101, 96],
      [T.PAVEMENT]: [146, 142, 131], [T.CONCRETE]: [147, 144, 134], [T.WATER]: [66, 86, 88], [T.BRIDGE]: [150, 144, 128],
      [T.CROPS]: this.biome === 'temperate' ? [150, 136, 82] : this.biome === 'arid' ? [166, 150, 98] : [104, 112, 66], [T.TREE]: k(p.lush,
      0.72), [T.BUSH]: k(p.lush, 0.9), [T.HEDGE]: k(p.lush, 0.68), [T.CRATER]: k(p.soil2, 0.85), [T.RUBBLE]: [140, 131, 116],
      [T.CONTAINER]: [104, 96, 84], [T.WRECK]: [66, 62, 56], [T.LOWWALL]: [160, 153, 136], [T.SANDBAG]: [160, 146, 112], [T.TEETH]: [168, 163, 150], [T.TRENCH]: k(p.soil2, 0.7), [T.FENCE]: p.mid,
      [T.FLOOR]: [124, 106, 88], [T.WALL]: [150, 142, 126], [T.WINDOW]: [150, 142, 126], [T.DOOR]: [130, 112, 90], [T.BREACH]: [132, 120,
      104] };
  }
  *paintCore() {
    const { map, tiles, pal, biome, light } = this, small = makeCanvas(map.w, map.h), sg = small.getContext('2d'),
      im = sg.createImageData(map.w, map.h), colors = this.tileColors();
    this.rows = new Uint8ClampedArray(map.w * map.h * 3);
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) {
      const i = y * map.w + x, c = colors[tiles[i]] || pal.mid, n = cloudNoise(x * 1.3 + 40, y * 1.3),
        q = 0.88 + n * 0.16 + cloudNoise(x * 7, y * 7 + 200) * 0.08;
      let [r, g, b] = c;
      if (tiles[i] === T.GRASS) {
        const f = clamp((n - 0.5) * 1.5, -0.8, 0.8), o = f > 0 ? pal.lush : pal.dry, a = Math.abs(f); r += (o[0] - r) * a;
        g += (o[1] - g) * a; b += (o[2] - b) * a;
      }
      im.data[i * 4] = this.rows[i * 3] = r * q; im.data[i * 4 + 1] = this.rows[i * 3 + 1] = g * q;
      im.data[i * 4 + 2] = this.rows[i * 3 + 2] = b * q; im.data[i * 4 + 3] = 255;
    }
    sg.putImageData(im, 0, 0); yield;
    const P = INNER_PPU, w = Math.round(map.w / M_PER_WU * P), h = Math.round(map.h / M_PER_WU * P), cv = makeCanvas(w, h), g = cv.getContext('2d');
    g.imageSmoothingEnabled = true; g.drawImage(small, 0, 0, w, h); small.width = small.height = 1;
    const s = P / M_PER_WU, sx = light.x * light.len, sy = light.y * light.len;
    g.setTransform(s, 0, 0, s, 0, 0); g.fillStyle = 'rgba(20,18,12,0.4)'; const houses = map.buildings || [], trees = [];
    for (const b of houses)
      for (const k of [0.5, 1]) g.fillRect(b.x + sx * (b.floors || 1) * 3 * k, b.y + sy * (b.floors || 1) * 3 * k, b.w, b.h);
    const kinds = pal.leaf.map((c, i) => treeSprite(c, biome === 'boreal' && i < 3 ? 'pine' : 'tree', i)), k0 = this.kind;
    for (const b of houses) { // roofs from the outline, courtyards and all
      const big = b.w * b.h > 150, flat = biome === 'arid' || (k0 === 'urban' && (b.floors || 1) > 1),
        color = b.style === 'church' ? '#5d6268' : k0 === 'industrial' || k0 === 'airfield' ? ['#8b9189', '#7d8a90', '#9a8f78'][b.id % 3]
        : b.style === 'barn' || b.style === 'shed' ? '#8a5140' : flat
        ? (biome === 'arid' ? '#b9a27c' : ['#8c8980', '#7f7f79', '#97907f'][b.id % 3]) : pal.roof[b.id % 4], wide = b.w >= b.h,
        lit = wide ? light.y : light.x;
      g.fillStyle = tone(color, flat && !big ? 1 : 1 + lit * 0.18); g.fillRect(b.x, b.y, b.w, b.h);
      if (!flat) {
        g.fillStyle = tone(color, 1 - lit * 0.18); if (wide) g.fillRect(b.x, b.y + b.h / 2, b.w, b.h / 2);
        else g.fillRect(b.x + b.w / 2, b.y, b.w / 2, b.h);
      }
      g.strokeStyle = 'rgba(24,20,14,0.4)'; g.lineWidth = 0.4; g.strokeRect(b.x, b.y, b.w, b.h);
    }
    yield; for (let i = 0; i < tiles.length; i++) if (tiles[i] === T.TREE) trees.push(i); g.fillStyle = 'rgba(16,18,8,0.32)';
    g.beginPath();
    for (const i of trees) {
      const x = i % map.w + 0.5 + sx * 3, y = (i / map.w | 0) + 0.5 + sy * 3; g.moveTo(x + 2, y); g.arc(x, y, 2, 0, TAU);
    }
    g.fill();
    for (let k = 0; k < trees.length; k++) {
      const i = trees[k], r = 1.9 + (i * 7 % 10) / 10;
      g.drawImage(kinds[i % kinds.length], i % map.w + 0.5 - r, (i / map.w | 0) + 0.5 - r, r * 2, r * 2); if (k % 250 === 249) yield;
    }
    g.setTransform(1, 0, 0, 1, 0, 0); this.texture(g, this.F, w, h, P);
    g.globalCompositeOperation = 'destination-out';
    for (const [x, y, a, b, u, v] of [[0, 0, 7, h, 7, 0], [w - 7, 0, 7, h, -7, 0], [0, 0, w, 7, 0, 7], [0, h - 7, w, 7, 0, -7]]) {
      const q = g.createLinearGradient(u < 0 ? w : 0, v < 0 ? h : 0, u < 0 ? w + u : u, v < 0 ? h + v : v);
      q.addColorStop(0, 'rgba(0,0,0,0.9)'); q.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = q; g.fillRect(x, y, a, b);
    }
    g.globalCompositeOperation = 'source-over';
    this.core = yield* this.shrink(cv, this.F);
  }
  // Lets the ground at the rim of the battlefield run on for a few metres, so fields and grass do not end on a line.
  smear(g, rect) {
    if (!this.rows) return;
    const { map, tiles } = this, ok = new Set([T.GRASS, T.DIRT, T.SAND, T.CROPS, T.BUSH, T.HEDGE, T.FENCE]), W = map.w, H = map.h,
      u = 1 / M_PER_WU;
    const strip = (tx, ty, x, y, dx, dy, k) => {
      const i = ty * W + tx;
      if (!ok.has(tiles[i]) || !inRect(rect, x, y, 0.5) || this.what(x + dx * 0.12, y + dy * 0.12) === ROAD) return;
      const l = 0.06 + noise2(k / 9, dx * 3 + dy * 7 + 20, this.seed) * 0.34, m = dx ? W : 1, sum = [0, 0, 0]; let n = 0;
      for (let q = -4; q <= 4; q++) {
        const j = i + q * m; if (j < 0 || j >= W * H || (!dx && ((j / W) | 0) !== ty) || !ok.has(tiles[j])) continue; n++;
        for (let c = 0; c < 3; c++) sum[c] += this.rows[j * 3 + c];
      }
      const c = css(sum.map(v => v / n)); g.fillStyle = c;
      for (let q = 0; q < 4; q++) {
        g.globalAlpha = 0.85 - q * 0.2; const a = l * q / 4, b = l / 4 + 0.004;
        if (dx) g.fillRect(dx > 0 ? x + a : x - a - b, y, b, u * 1.08); else g.fillRect(x, dy > 0 ? y + a : y - a - b, u * 1.08, b);
      }
    };
    for (let y = 0; y < H; y++) { strip(0, y, this.F.x0, this.F.y0 + y * u, -1, 0, y); strip(W - 1, y, this.F.x1, this.F.y0 + y * u, 1, 0, y); }
    for (let x = 0; x < W; x++) { strip(x, 0, this.F.x0 + x * u, this.F.y0, 0, -1, x); strip(x, H - 1, this.F.x0 + x * u, this.F.y1, 0, 1, x); }
    g.globalAlpha = 1;
  }
}
function near(p, a, b, r) { // is a point within r of a line piece
  const dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return dist(p[0], p[1], a[0] + dx * t, a[1] + dy * t) < r;
}
function inside(pts, x, y) {
  let r = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[j]; if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) r = !r;
  }
  return r;
}

// ===============================================================================================================

export class RegionView {
  // previewMap(world, territory) -> BattleMap may be given to show a real battlefield where no battle is running.
  // Without it the site gets a settlement of its own kind.
  constructor({ previewMap = null } = {}) {
    this.previewMap = previewMap; this.sites = []; this.forces = new ForceLayer(); this.last = null; this.current = null;
    cloudNoise(0, 0); // its table takes a moment, better now than in the middle of a flight
  }
  get ready() { return !!(this.current && this.current.ready); }
  dispose() { for (const s of this.sites) s.dispose(); this.sites = []; this.current = null; }

  // The painting of a site, newest first in the list. After a battle the place keeps the look it had.
  site(world, t, map) {
    const mine = this.sites.filter(s => s.world === world && s.id === t.id); let s = map ? mine.find(q => q.map === map) : mine[0];
    if (!s) {
      s = new Site(world, t, map || (this.previewMap && this.previewMap(world, t)) || null); const old = mine[0];
      if (old) { this.sites.splice(this.sites.indexOf(old), 1); if (old.ready) s.prev = old; else old.dispose(); }
    } else this.sites.splice(this.sites.indexOf(s), 1);
    this.sites.unshift(s);
    for (let i = this.sites.length - 1; i > 0; i--) if (i >= KEEP || this.sites[i].world !== world) {
      this.sites[i].dispose(); this.sites.splice(i, 1);
    }
    return s;
  }
  // Paints ahead of time, for a place the player is likely to visit next. True when it is ready.
  prepare(world, territory, battleMap = null, ms = WORK_MS) { return this.site(world, territory, battleMap).work(ms); }

  draw(ctx, camera, world, territory, battleMap = null, alpha = 1, view = {}) {
    if (!territory || !(alpha > 0.003)) return;
    const time = Number.isFinite(view.time) ? view.time : now() / 1000, dt = this.last === null ? 0.016 : clamp(time - this.last, 0, 0.1);
    this.last = time; const s = this.current = this.site(world, territory, battleMap); s.work(WORK_MS);
    const { zoom, w, h } = camera, base = ctx.globalAlpha, A = base * alpha, cx = (territory.x - camera.x) * zoom + w / 2,
      cy = (territory.y - camera.y) * zoom + h / 2, battle = layerAlphas(camera, battleMap || s.map).battle,
      dpr = view.dpr || (ctx.getTransform && ctx.getTransform() || {}).a || 1;
    ctx.save(); ctx.imageSmoothingEnabled = true;
    if (s.ready) s.fade = Math.min(1, s.fade + dt * 3.4);
    if (s.fade < 1) {
      if (s.prev) this.show(ctx, s.prev, cx, cy, camera, A, dpr);
      else if (s.preview) { ctx.globalAlpha = A; this.lay(ctx, s.preview, OUTER, cx, cy, camera); }
    }
    if (s.ready) this.show(ctx, s, cx, cy, camera, A * s.fade, dpr);
    if (s.fade >= 1) {
      if (s.prev) { s.prev.dispose(); s.prev = null; } if (s.preview) { s.preview.width = s.preview.height = 1; s.preview = null; }
    }
    // The paper stays visible in the land until the camera is close: the map comes to life.
    const paper = 1 - smooth(0.45, 1, alpha);
    if (paper > 0.01) {
      ctx.globalAlpha = A * paper * 0.3; ctx.fillStyle = PAPER; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = A * paper;
      drawGrain(ctx, camera, 1);
    }
    this.daylight(ctx, this.hour(world, territory, view), A * (1 - battle), w, h); const calm = calmMotion();
    if (!calm) this.clouds(ctx, s, cx, cy, camera, A, time);
    ctx.globalAlpha = base; const marks = smooth(0.05, 0.4, alpha) * (1 - smooth(0.02, 0.6, battle));
    if (marks > 0.01) {
      this.frame(ctx, territory, battleMap, s.F, cx, cy, zoom, base * marks); this.roadSigns(ctx, s, world, cx, cy, camera, base * marks);
      this.name(ctx, territory, s.F, cx, cy, zoom, base * marks * smooth(0.4, 0.8, alpha)); ctx.globalAlpha = base;
      this.forces.draw(ctx, camera, world, view, { ground: true, alpha: marks });
    }
    ctx.restore();
  }
  show(ctx, s, cx, cy, camera, alpha, dpr) {
    if (!s.outer) return;
    const want = camera.zoom * dpr, mip = p => p.mips[p.ppu / 4 >= want * 0.8 ? 2 : p.ppu / 2 >= want * 0.8 ? 1 : 0],
      near = smooth(13, 24, camera.zoom);
    ctx.globalAlpha = alpha; this.lay(ctx, mip(s.outer), OUTER, cx, cy, camera);
    if (near > 0.01) { ctx.globalAlpha = alpha * near; this.lay(ctx, mip(s.inner), INNER, cx, cy, camera); }
    if (s.core) { ctx.globalAlpha = alpha; this.lay(ctx, mip(s.core), s.F, cx, cy, camera); }
  }
  // Only the visible part, so the numbers on the canvas stay small at any zoom.
  lay(ctx, cv, rect, cx, cy, { zoom, w, h }) {
    const x0 = Math.max(rect.x0, (-2 - cx) / zoom), y0 = Math.max(rect.y0, (-2 - cy) / zoom), x1 = Math.min(rect.x1, (w + 2 - cx) / zoom),
      y1 = Math.min(rect.y1, (h + 2 - cy) / zoom);
    if (x1 <= x0 || y1 <= y0) return; const kx = cv.width / (rect.x1 - rect.x0), ky = cv.height / (rect.y1 - rect.y0);
    ctx.drawImage(cv, (x0 - rect.x0) * kx, (y0 - rect.y0) * ky, (x1 - x0) * kx, (y1 - y0) * ky, cx + x0 * zoom, cy + y0 * zoom,
      (x1 - x0) * zoom, (y1 - y0) * zoom);
  }
  // The clock of the world: dusk and night fall as you come down from the map. Over a battle it is the hour of that battle,
  // so nothing jumps when you zoom on into the field.
  hour(world, t, view) {
    for (const b of (view && view.battles) || []) if (b && b.spec && b.spec.territoryId === t.id && b.spec.hour !== undefined)
      return battleHour(b.spec, b.time || 0);
    return (world.time || 12) % 24;
  }
  daylight(ctx, hour, alpha, w, h) {
    const l = daylight(hour); if (alpha < 0.01 || Math.min(...l.tint) > 246) return; ctx.save();
    ctx.globalAlpha = alpha * 0.55; ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = l.css; ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }
  // Clouds hang between the camera and the ground: they pass faster than the land and thin out as you come down.
  clouds(ctx, s, cx, cy, { zoom, w, h }, alpha, time) {
    const show = smooth(5, 11, zoom) * (1 - smooth(26, 72, zoom)); if (show * alpha < 0.01) return; ctx.save();
    for (let k = 0; k < 5; k++) {
      const rng = new RNG(s.seed + k * 77), size = rng.range(15, 27), speed = rng.range(0.28, 0.5), span = 130,
        x = ((rng.range(0, span) + time * speed) % span) - span / 2, y = rng.range(-30, 30) + Math.sin(time * 0.02 + k) * 1.5,
        cv = cloudSprite(k % 3), edge = smooth(span / 2, span / 2 - 14, Math.abs(x)), W = size * zoom, H = W * 0.72;
      if (edge < 0.01) continue;
      const gx = cx + x * zoom, gy = cy + y * zoom;
      if (gx > -W && gx < w + W && gy > -H && gy < h + H) {
        ctx.globalAlpha = alpha * show * edge * 0.2; ctx.drawImage(cloudSprite(k % 3, true), gx - W / 2, gy - H / 2, W, H);
      }
      const up = 1.32, px = w / 2 + (cx + x * zoom - w / 2) * up, py = h / 2 + (cy + (y - 4) * zoom - h / 2) * up;
      if (px < -W || px > w + W || py < -H || py > h + H) continue; ctx.globalAlpha = alpha * show * edge * 0.3;
      ctx.drawImage(cv, px - W * up / 2, py - H * up / 2, W * up, H * up);
    }
    ctx.restore();
  }
  // Corner marks where the battlefield is, so you know where to go down.
  frame(ctx, t, map, F, cx, cy, zoom, alpha) {
    if (!t.battleId && !map) return;
    const x0 = cx + F.x0 * zoom, y0 = cy + F.y0 * zoom, x1 = cx + F.x1 * zoom, y1 = cy + F.y1 * zoom,
      l = clamp((x1 - x0) * 0.14, 6, 26);
    for (const [c, w] of [['rgba(20,24,18,0.6)', 4], [PAPER, 1.8]]) {
      ctx.globalAlpha = alpha; ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath();
      for (const [x, y, i, j] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x1, y1, -1, -1], [x0, y1, 1, -1]]) {
        ctx.moveTo(x + i * l, y); ctx.lineTo(x, y); ctx.lineTo(x, y + j * l);
      }
      ctx.stroke();
    }
  }
  // Where each road leads, on a small plate near the edge of the view.
  roadSigns(ctx, s, world, cx, cy, { zoom, w, h }, alpha) {
    const show = alpha * smooth(11, 17, zoom); if (show < 0.02 || !s.signs) return;
    const X0 = w * 0.25, X1 = w * 0.75, Y0 = Math.max(70, h * 0.13), Y1 = h * 0.84; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.font = `600 13px ${CAPS}`; const put = [];
    for (const g of s.signs) {
      let at = null, before = null;
      for (const p of g.pts) {
        const x = cx + p[0] * zoom, y = cy + p[1] * zoom;
        if (x < X0 || x > X1 || y < Y0 || y > Y1 || Math.abs(p[0]) > 33 || Math.abs(p[1]) > 24) { if (at) break; continue; } before = at;
        at = [x, y];
      }
      if (!at || !before || dist(...at, cx, cy) < 70) continue;
      const o = (world.territories || []).find(q => q.id === g.id), a = Math.atan2(at[1] - cy, at[0] - cx),
        text = `${g.name}${g.sea ? ', by ferry' : ''}${g.hours ? `, ${g.hours < 1.5 ? '1 hour' : `${Math.round(g.hours)} hours`}` : ''}`,
        W = ctx.measureText(text).width + 40, H = 21;
      let x = clamp(at[0] - W / 2, X0 - 60, X1 + 60 - W), y = at[1] - H / 2;
      const way = at[1] < cy ? 1 : -1, hits = q => q[0] < x + W + 4 && x < q[0] + q[2] + 4 && Math.abs(q[1] - y) < H + 4;
      for (let q = put.find(hits), k = 0; q && k < 8; q = put.find(hits), k++) y = q[1] + way * (H + 5); put.push([x, y, W]);
      ctx.globalAlpha = show * 0.94; ctx.fillStyle = PAPER; ctx.fillRect(x, y, W, H); ctx.strokeStyle = INK; ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, W - 1, H - 1); ctx.save(); ctx.translate(x + 13, y + H / 2); ctx.rotate(a);
      ctx.fillStyle = (o && PRINT[o.owner]) || INK; ctx.beginPath(); ctx.moveTo(7, 0); ctx.lineTo(-4, -5); ctx.lineTo(-1.5, 0);
      ctx.lineTo(-4, 5); ctx.closePath(); ctx.fill(); ctx.restore(); ctx.fillStyle = INK; ctx.fillText(text, x + 27, y + H / 2 + 1);
    }
  }
  name(ctx, t, F, cx, cy, zoom, alpha) {
    const a = alpha * (1 - smooth(34, 60, zoom)); if (a < 0.02 || t.battleId) return;
    const size = clamp(13 + zoom * 0.35, 15, 24), y = cy + F.y1 * zoom + size; ctx.globalAlpha = a; ctx.textAlign = 'center';
    ctx.textBaseline = 'middle'; ctx.font = `600 ${size}px ${CAPS}`; if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
    ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(20,24,18,0.7)'; ctx.lineWidth = 4; ctx.strokeText((t.name || '').toUpperCase(), cx, y);
    ctx.fillStyle = PAPER; ctx.fillText((t.name || '').toUpperCase(), cx, y); if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }
}
