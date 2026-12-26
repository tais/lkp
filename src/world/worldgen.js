// Builds the continent: coastline, rivers, territories, roads, and who holds what on day one.
// Everything here is a pure function of the seed and the size, so the client, a server and a save game all agree.
import { WORLD_W, WORLD_H, MAP_W, MAP_H } from '../core/constants.js';
import { clamp, smooth } from '../core/math.js';
import { RNG, hashSeed, noise2 } from '../core/rng.js';
import { PLACE_A, PLACE_B } from '../data/names.js';

// Three sizes. The small one is the first released map: for a seed it must never change by a single number, old saves depend on it.
//   spine, isles, islets, ranges  how many soft blobs the mainland has, islands with a town, small islands, and where the mountains cross it
//   kinds                         what the towns of each side are, capital and opening town not counted, the most important first
export const MAP_SIZES = {
  small: { w: WORLD_W, h: WORLD_H, towns: 14, start: { blue: 5, red: 6, neutral: 3 }, spine: 6, isles: 2, islets: [4, 6], ranges: [[0.24, 0.38], [0.6, 0.76]] },
  normal: { w: 4700, h: 2820, towns: 20, start: { blue: 7, red: 9, neutral: 4 }, spine: 6, isles: 2, islets: [5, 8], ranges: [[0.2, 0.34], [0.62, 0.78]],
    kinds: { blue: ['industrial', 'airfield', 'farmland', 'village', 'urban', 'farmland'], red: ['industrial', 'airfield', 'farmland', 'village', 'urban', 'village', 'industrial', 'farmland'], neutral: ['farmland', 'industrial'] } },
  large: { w: 5300, h: 3180, towns: 26, start: { blue: 9, red: 11, neutral: 6 }, spine: 7, isles: 3, islets: [6, 9], ranges: [[0.16, 0.28], [0.43, 0.56], [0.7, 0.84]],
    kinds: { blue: ['industrial', 'airfield', 'farmland', 'village', 'urban', 'airfield', 'industrial', 'farmland'], red: ['industrial', 'airfield', 'farmland', 'village', 'urban', 'airfield', 'industrial', 'farmland', 'village', 'urban'], neutral: ['farmland', 'industrial', 'village', 'urban'] } },
};
export const mapSize = size => (Object.hasOwn(MAP_SIZES, size) ? size : 'small');
export const TERRITORY_COUNT = MAP_SIZES.small.towns, START_SPLIT = MAP_SIZES.small.start;

// Points per world hour. The capital counts double.
export const KIND_INCOME = { urban: 4, industrial: 3, airfield: 3, village: 2, farmland: 2 };

export const seedNumber = seed => (typeof seed === 'number' && Number.isFinite(seed) ? seed >>> 0 : hashSeed(seed));

// ---------------------------------------------------------------------------------------------------------------
// Land shape

// Gradient noise on lookup tables: about ten times cheaper than hashing every corner.
function makeNoise(rng) {
  const perm = new Uint8Array(512), gx = new Float64Array(256), gy = new Float64Array(256);
  const order = Array.from({ length: 256 }, (_, i) => i);
  rng.shuffle(order);
  for (let i = 0; i < 256; i++) {
    perm[i] = perm[i + 256] = order[i];
    const a = rng.next() * Math.PI * 2; gx[i] = Math.cos(a) * 1.5; gy[i] = Math.sin(a) * 1.5;
  }
  return (x, y) => { // about -1..1
    const fx = Math.floor(x), fy = Math.floor(y), dx = x - fx, dy = y - fy, X = fx & 255, Y = fy & 255;
    const a = perm[X] + Y, b = perm[X + 1] + Y;
    const g00 = perm[a & 511], g01 = perm[(a + 1) & 511], g10 = perm[b & 511], g11 = perm[(b + 1) & 511];
    const u = dx * dx * dx * (dx * (dx * 6 - 15) + 10), v = dy * dy * dy * (dy * (dy * 6 - 15) + 10);
    const n00 = gx[g00] * dx + gy[g00] * dy, n10 = gx[g10] * (dx - 1) + gy[g10] * dy;
    const n01 = gx[g01] * dx + gy[g01] * (dy - 1), n11 = gx[g11] * (dx - 1) + gy[g11] * (dy - 1);
    const top = n00 + (n10 - n00) * u, bot = n01 + (n11 - n01) * u;
    return top + (bot - top) * v;
  };
}

const COAST = 0.25; // height of the blob field where land begins

// The continent is a chain of soft blobs from west to east, with bays bitten out of it, peninsulas
// added to it and islands around it. Noise then roughens the coast.
function layoutBlobs(rng, { w: W, h: H, spine: n, isles: homes, islets, ranges: passes }) {
  const blobs = [], add = (x, y, r, w) => blobs.push({ x, y, r2: r * r, w });
  const field = (x, y) => blobs.reduce((s, b) => { const q = 1 - ((x - b.x) ** 2 + (y - b.y) ** 2) / b.r2; return q > 0 ? s + b.w * q * q : s; }, -COAST);

  // Everything grows with the map, so a larger continent has room for more towns, not just more sea. For the small map k is exactly 1.
  const k = W / WORLD_W, sway = rng.range(110, 210) * k * (rng.chance(0.5) ? 1 : -1), phase = rng.range(-0.5, 0.5), spine = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const x = 640 * k + t * 2720 * k + rng.range(-50, 50), y = H / 2 + Math.sin(phase + t * Math.PI * 1.7) * sway + rng.range(-70, 70);
    spine.push({ x, y }); add(x, y, rng.range(610, 760) * k, rng.range(0.85, 1.05));
  }
  // Bays: one deep gulf that leaves an isthmus, and two or three wider bites.
  const between = i => ({ x: (spine[i].x + spine[i + 1].x) / 2, y: (spine[i].y + spine[i + 1].y) / 2 });
  const upTo = m => Array.from({ length: m }, (_, i) => i), gulf = rng.int(1, n - 3), side = rng.chance(0.5) ? 1 : -1, g = between(gulf);
  add(g.x + rng.range(-60, 60), g.y + side * 560 * k, 360 * k, -1.1);
  add(g.x + rng.range(-70, 70), g.y + side * 330 * k, 270 * k, -0.95);
  for (const i of rng.shuffle(upTo(n - 1)).filter(i => i !== gulf).slice(0, rng.int(2, 3) + n - 6)) {
    const m = between(i), s = Math.abs(i - gulf) === 1 ? -side : rng.chance(0.5) ? 1 : -1;
    add(m.x + rng.range(-90, 90), m.y + s * rng.range(480, 560) * k, rng.range(300, 400) * k, -rng.range(0.7, 1));
  }
  // Peninsulas: short tapering arms.
  for (const i of rng.shuffle(upTo(n)).slice(0, n - 3)) {
    const c = spine[i], up = rng.chance(0.5) ? -1 : 1, a = up * Math.PI / 2 + rng.range(-0.6, 0.6);
    for (let s = 0; s < 3; s++) {
      const d = (430 + s * 125) * k, bend = a + s * rng.range(-0.12, 0.12);
      add(c.x + Math.cos(bend) * d, clamp(c.y + Math.sin(bend) * d, 260, H - 260), (250 - s * 32) * k, 0.62);
    }
  }
  // Islands: two big enough for a territory, a handful of small ones. Each goes where the sea is widest.
  const isles = [];
  const settle = (r, margin, tries, want) => {
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < tries; i++) {
      const x = rng.range(margin, W - margin), y = rng.chance(0.5) ? rng.range(margin, 620 * k) : rng.range(H - 620 * k, H - margin);
      let near = 0; for (let a = 0; a < 8; a++) near = Math.max(near, field(x + Math.cos(a * 0.785) * r, y + Math.sin(a * 0.785) * r) + COAST);
      const gap = isles.reduce((m, s) => Math.min(m, Math.hypot(s.x - x, s.y - y) - s.r - r), 900);
      const score = -Math.abs(near - want) * 6 + Math.min(gap, 500) / 500 + rng.range(0, 0.25) - (gap < 90 ? 5 : 0);
      if (score > bestScore) { bestScore = score; best = { x, y, r }; }
    }
    isles.push(best); return best;
  };
  for (let i = 0; i < homes; i++) { const p = settle(260, 330, 70, 0.02); add(p.x, p.y, rng.range(345, 385), 0.95); add(p.x + rng.range(-110, 110), p.y + rng.range(-70, 70), 210, 0.45); }
  for (let i = rng.int(...islets); i > 0; i--) { const p = settle(110, 170, 24, 0.06); add(p.x, p.y, rng.range(125, 185), rng.range(0.6, 0.85)); }

  // Mountain ranges running across the grain of the continent, so they make passes and choke points.
  const ranges = [];
  for (const at of passes.map(([a, b]) => rng.range(a, b))) {
    const i = Math.min(n - 2, Math.floor(at * (n - 1))), f = at * (n - 1) - i;
    const x = spine[i].x + (spine[i + 1].x - spine[i].x) * f, y = spine[i].y + (spine[i + 1].y - spine[i].y) * f;
    const lean = rng.range(-0.55, 0.55), len = rng.range(300, 460) * k;
    ranges.push({ x0: x - Math.sin(lean) * len, y0: y - Math.cos(lean) * len, x1: x + Math.sin(lean) * len, y1: y + Math.cos(lean) * len, w: rng.range(150, 220) });
  }
  return { blobs, ranges };
}

// -> { landAt(x, y) -> -1..1 (below 0 is sea), biomeAt(x, y) -> string }. Around 0.2 µs a sample.
export function makeLandSampler(seed, size = 'small') {
  const shape = MAP_SIZES[size = mapSize(size)], { w: W, h: H } = shape, rng = new RNG(hashSeed('land', seedNumber(seed)));
  const { blobs, ranges } = layoutBlobs(rng, shape), noise = makeNoise(rng), n = blobs.length;
  const bx = Float64Array.from(blobs, b => b.x), by = Float64Array.from(blobs, b => b.y), br = Float64Array.from(blobs, b => 1 / b.r2), bw = Float64Array.from(blobs, b => b.w);
  const biomeShift = rng.range(-0.05, 0.05);

  function landAt(x, y) {
    // Bend space first: it turns round blobs into headlands and inlets.
    const wx = x + noise(x * 0.0021 + 11.3, y * 0.0021 + 4.7) * 120 + noise(x * 0.0069 + 3.1, y * 0.0069 + 71.9) * 34;
    const wy = y + noise(x * 0.0021 + 57.2, y * 0.0021 + 31.8) * 120 + noise(x * 0.0069 + 91.4, y * 0.0069 + 17.3) * 34;
    let f = -COAST;
    for (let i = 0; i < n; i++) {
      const dx = wx - bx[i], dy = wy - by[i], q = 1 - (dx * dx + dy * dy) * br[i];
      if (q > 0) f += bw[i] * q * q;
    }
    // Seven octaves, turned a little each time so the grid never shows.
    let px = x * 0.0026, py = y * 0.0026, a = 0.33;
    for (let o = 0; o < 7; o++) {
      f += a * noise(px, py);
      const tx = px * 1.638 - py * 1.147 + 5.31; py = px * 1.147 + py * 1.638 + 9.17; px = tx; a *= 0.56;
    }
    // The map edge is always open sea. Only land and shallows are pushed down, so the sea floor shows no frame.
    const edge = Math.min(x, W - x, y, H - y);
    if (edge < 250 && f > -0.35) { const e = Math.min(1, (250 - edge) / 250); f -= (e * e * 1.9 + e * 0.1) * smooth(-0.35, 0.1, f); }
    if (f <= 0) return Math.max(-1, Math.exp(f * 1.7) - 1);

    let h = 0.5 * (1 - Math.exp(-f * 1.5));
    for (const r of ranges) {
      const ex = r.x1 - r.x0, ey = r.y1 - r.y0, t = clamp(((x - r.x0) * ex + (y - r.y0) * ey) / (ex * ex + ey * ey), 0, 1);
      const d = Math.hypot(x - r.x0 - ex * t, y - r.y0 - ey * t) / r.w;
      if (d < 1) { const ridge = 1 - Math.min(1, Math.abs(noise(x * 0.0052, y * 0.0052)) * 1.9); h += (1 - d * d) * (0.12 + 0.5 * ridge * ridge) * Math.min(1, f * 2.2); }
    }
    return Math.min(1, h);
  }
  // Cold north, dry south, with a wandering border between them.
  function biomeAt(x, y) {
    const lat = y / H + biomeShift + noise(x * 0.0016 + 40.5, y * 0.0016 + 8.25) * 0.13 + noise(x * 0.011, y * 0.011 + 60) * 0.015;
    return lat < 0.33 ? 'boreal' : lat > 0.66 ? 'arid' : 'temperate';
  }
  return { landAt, biomeAt, size };
}

// ---------------------------------------------------------------------------------------------------------------
// Working grid

const CELL = 12.5;
function makeGrid(w, h) {
  const GW = Math.round(w / CELL), GH = Math.round(h / CELL), GN = GW * GH;
  return {
    GW, GH, GN, N4: [1, -1, GW, -GW], cx: i => ((i % GW) + 0.5) * CELL, cy: i => ((i / GW | 0) + 0.5) * CELL,
    cellAt: (x, y) => clamp(Math.floor(y / CELL), 0, GH - 1) * GW + clamp(Math.floor(x / CELL), 0, GW - 1),
    eachNeighbor8(i, fn) {
      const x = i % GW, y = i / GW | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || x + dx < 0 || y + dy < 0 || x + dx >= GW || y + dy >= GH) continue;
        fn(i + dy * GW + dx, dx && dy ? Math.SQRT2 : 1);
      }
    },
  };
}
const round1 = v => Math.round(v * 10) / 10;

class Heap { // smallest key first; ties break on insertion order so results never depend on the engine
  constructor() { this.k = []; this.v = []; this.n = []; this.c = 0; }
  get size() { return this.k.length; }
  less(a, b) { return this.k[a] < this.k[b] || (this.k[a] === this.k[b] && this.n[a] < this.n[b]); }
  swap(a, b) { for (const s of [this.k, this.v, this.n]) { const t = s[a]; s[a] = s[b]; s[b] = t; } }
  push(key, val) {
    let i = this.k.length; this.k.push(key); this.v.push(val); this.n.push(this.c++);
    while (i > 0) { const p = (i - 1) >> 1; if (!this.less(i, p)) break; this.swap(i, p); i = p; }
  }
  pop() {
    const top = this.v[0], last = this.k.length - 1; this.swap(0, last); this.k.pop(); this.v.pop(); this.n.pop();
    for (let i = 0; ;) { let m = i; const l = 2 * i + 1, r = l + 1; if (l < last && this.less(l, m)) m = l; if (r < last && this.less(r, m)) m = r; if (m === i) break; this.swap(i, m); i = m; }
    return top;
  }
}

function surveyLand(landAt, grid) {
  const { GW, GH, GN, N4, cx, cy, eachNeighbor8 } = grid;
  const elev = new Float32Array(GN); for (let i = 0; i < GN; i++) elev[i] = landAt(cx(i), cy(i));
  // Water that reaches the map edge is ocean; the rest is lakes, which count as land for borders.
  const ocean = new Uint8Array(GN), stack = [];
  for (let i = 0; i < GN; i++) { const x = i % GW, y = i / GW | 0; if ((x === 0 || y === 0 || x === GW - 1 || y === GH - 1)) { ocean[i] = 1; stack.push(i); } }
  while (stack.length) { const i = stack.pop(); eachNeighbor8(i, j => { if (!ocean[j] && elev[j] < 0) { ocean[j] = 1; stack.push(j); } }); }
  const part = new Int16Array(GN).fill(-1), sizes = [];
  for (let s = 0; s < GN; s++) {
    if (ocean[s] || part[s] >= 0) continue;
    let size = 0; part[s] = sizes.length; stack.push(s);
    while (stack.length) { const i = stack.pop(); size++; for (const d of N4) { const j = i + d; if (!ocean[j] && part[j] < 0) { part[j] = sizes.length; stack.push(j); } } }
    sizes.push(size);
  }
  return { grid, elev, ocean, part, sizes };
}

// Priority flood: every land cell learns which neighbour drains it to the sea. Big catchments become rivers.
function carveRivers(land) {
  const { GN, N4, cx, cy, eachNeighbor8 } = land.grid, { elev, ocean } = land, down = new Int32Array(GN).fill(-1), seen = new Uint8Array(GN), order = [], heap = new Heap();
  for (let i = 0; i < GN; i++) if (ocean[i]) { seen[i] = 1; for (const d of N4) if (i + d >= 0 && i + d < GN && !ocean[i + d]) { heap.push(elev[i], i); break; } }
  const level = Float32Array.from(elev);
  while (heap.size) {
    const i = heap.pop(); if (!ocean[i]) order.push(i);
    eachNeighbor8(i, j => { if (seen[j]) return; seen[j] = 1; down[j] = i; level[j] = Math.max(elev[j], level[i] + 1e-5); heap.push(level[j], j); });
  }
  const flow = new Float32Array(GN);
  for (let k = order.length - 1; k >= 0; k--) { const i = order[k]; flow[i] += 1; if (down[i] >= 0) flow[down[i]] += flow[i]; }

  const mouths = order.filter(i => down[i] >= 0 && ocean[down[i]] && flow[i] > 420).sort((a, b) => flow[b] - flow[a]).slice(0, 8);
  const up = new Map(); for (const i of order) { const d = down[i]; if (d >= 0) { if (!up.has(d)) up.set(d, []); up.get(d).push(i); } }
  const rivers = [];
  for (const mouth of mouths) {
    const line = [down[mouth], mouth];
    for (let i = mouth; ;) { const next = (up.get(i) || []).reduce((m, j) => (m < 0 || flow[j] > flow[m] ? j : m), -1); if (next < 0 || flow[next] < 60) break; line.push(next); i = next; }
    if (line.length < 16) continue;
    const pts = relax(line.reverse().map(i => [cx(i), cy(i)]), 5);
    rivers.push({ points: resample(pts, 22).map(p => [round1(p[0]), round1(p[1])]), width: round1(clamp(Math.sqrt(flow[mouth]) / 9, 2.5, 7)) });
  }
  return rivers;
}

// Evens out a grid path without moving its ends. `ok` can veto a new position.
function relax(pts, rounds, ok = null) {
  let a = pts;
  for (let r = 0; r < rounds; r++) {
    a = a.map((p, i) => {
      if (i === 0 || i === a.length - 1) return p;
      const q = [(a[i - 1][0] + p[0] * 2 + a[i + 1][0]) / 4, (a[i - 1][1] + p[1] * 2 + a[i + 1][1]) / 4];
      return ok && !ok(q) ? p : q;
    });
  }
  return a;
}
export function polylineLength(pts) { let l = 0; for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return l; }
function resample(pts, step) {
  const len = polylineLength(pts), n = Math.max(2, Math.round(len / step)), out = [pts[0]]; let seg = 1, before = 0;
  for (let k = 1; k < n; k++) {
    const want = len * k / n;
    for (; ;) {
      const a = pts[seg - 1], b = pts[seg], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (before + l >= want || seg === pts.length - 1) { const t = l ? (want - before) / l : 0; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); break; }
      before += l; seg++;
    }
  }
  out.push(pts[pts.length - 1]); return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Sites: evenly spread towns, each with solid ground around it

const COASTAL = 80; // a town this close to open water is a harbour town
function placeSites(rng, land, rivers, landAt, { w: W, h: H, towns, kinds: coastal }) {
  const { GW, GH, GN, cx, cy, cellAt } = land.grid, { elev, ocean, part, sizes } = land;
  const wet = new Uint8Array(GN);
  for (const r of rivers) for (const [x, y] of resample(r.points, 8)) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) wet[cellAt(x + dx * CELL, y + dy * CELL)] = 1;
  const spots = [];
  for (let y = 0; y < GH; y += 2) for (let x = 0; x < GW; x += 2) {
    const i = y * GW + x; if (ocean[i] || elev[i] < 0.045 || elev[i] > 0.58 || wet[i]) continue;
    const px = cx(i), py = cy(i); if (px < 150 || py < 150 || px > W - 150 || py > H - 150) continue;
    let ok = true;
    for (let a = 0; a < 8 && ok; a++) ok = landAt(px + Math.cos(a * 0.785) * 42, py + Math.sin(a * 0.785) * 42) > 0.012;
    if (ok) spots.push(coastal ? { x: px, y: py, part: part[i], sea: seaFrom(land, { x: px, y: py }, COASTAL) } : { x: px, y: py, part: part[i] });
  }
  // Share the sites out by area. An island needs real room to earn one.
  const usable = sizes.map((size, id) => ({ id, size, spots: spots.filter(s => s.part === id) })).filter(p => p.spots.length >= 14 && p.size >= 420).sort((a, b) => b.size - a.size).slice(0, 4);
  const total = usable.reduce((s, p) => s + p.size, 0);
  let left = towns;
  for (const p of usable.slice(1)) { p.count = clamp(Math.round(p.size / total * towns), 1, 5); left -= p.count; }
  usable[0].count = left;

  const sites = [];
  for (const p of usable) {
    // k-means: centres drift to the middle of their share of the land.
    let c = [p.spots[Math.floor(rng.next() * p.spots.length)]];
    while (c.length < p.count) c.push(p.spots.reduce((m, s) => { const d = Math.min(...c.map(q => (q.x - s.x) ** 2 + (q.y - s.y) ** 2)); return d > m.d ? { d, s } : m; }, { d: -1, s: null }).s);
    for (let round = 0; round < 14; round++) {
      const sum = c.map(() => [0, 0, 0]);
      for (const s of p.spots) { let b = 0, bd = Infinity; for (let k = 0; k < c.length; k++) { const d = (c[k].x - s.x) ** 2 + (c[k].y - s.y) ** 2; if (d < bd) { bd = d; b = k; } } sum[b][0] += s.x; sum[b][1] += s.y; sum[b][2]++; }
      c = c.map((q, k) => (sum[k][2] ? { x: sum[k][0] / sum[k][2], y: sum[k][1] / sum[k][2] } : q));
    }
    // Nudge each off the perfect centre so the map does not look like a honeycomb, then stand it on good ground.
    const jitter = p.count > 1 ? 55 : 20;
    for (const q of c) {
      const tx = q.x + rng.range(-jitter, jitter), ty = q.y + rng.range(-jitter, jitter); let best = null, bd = Infinity;
      // On the larger maps most towns that could see the sea are built by the sea. That makes harbours of them.
      const shore = coastal && p.spots.some(s => s.sea <= COASTAL && Math.hypot(s.x - tx, s.y - ty) < 170) && rng.chance(0.6);
      for (const s of p.spots) {
        const gap = sites.reduce((m, o) => Math.min(m, Math.hypot(o.x - s.x, o.y - s.y)), 1e9);
        const d = Math.hypot(s.x - tx, s.y - ty) + Math.max(0, 290 - gap) * 4 + (shore && s.sea > COASTAL ? 260 : 0);
        if (d < bd) { bd = d; best = s; }
      }
      sites.push({ x: best.x, y: best.y, part: p.id });
    }
  }
  return sites;
}

// ---------------------------------------------------------------------------------------------------------------
// Borders

// Which town each patch of land belongs to: the nearest by travel, not by ruler, so mountains and bays make borders.
function claimLand(land, sites, seed) {
  const { GN, N4, cx, cy, cellAt, eachNeighbor8 } = land.grid, { elev, ocean } = land, owner = new Int8Array(GN).fill(-1), cost = new Float64Array(GN).fill(Infinity), heap = new Heap();
  sites.forEach((s, k) => { const i = cellAt(s.x, s.y); cost[i] = 0; owner[i] = k; heap.push(0, i); });
  const step = new Float32Array(GN);
  for (let i = 0; i < GN; i++) {
    const rough = 0.55 + noise2(cx(i) / 95, cy(i) / 95, seed) * 0.75 + noise2(cx(i) / 34, cy(i) / 34, seed + 9) * 0.35;
    step[i] = ocean[i] ? 4.5 : rough + Math.max(0, elev[i] - 0.3) * 2.2;
  }
  const done = new Uint8Array(GN);
  while (heap.size) {
    const i = heap.pop(); if (done[i]) continue; done[i] = 1;
    eachNeighbor8(i, (j, len) => { const c = cost[i] + len * (step[i] + step[j]) / 2; if (c < cost[j]) { cost[j] = c; owner[j] = owner[i]; heap.push(c, j); } });
  }
  // Scraps that lost touch with their town go to whoever surrounds them. Real islands stay with the nearest town.
  const main = new Uint8Array(GN), mark = () => {
    main.fill(0);
    sites.forEach((s, k) => { const stack = [cellAt(s.x, s.y)]; main[stack[0]] = 1; while (stack.length) { const i = stack.pop(); for (const d of N4) { const j = i + d; if (!main[j] && !ocean[j] && owner[j] === k) { main[j] = 1; stack.push(j); } } } });
  };
  mark();
  for (let changed = true, guard = 0; changed && guard < 400; guard++) {
    changed = false;
    for (let i = 0; i < GN; i++) if (!ocean[i] && !main[i]) for (const d of N4) if (main[i + d]) { owner[i] = owner[i + d]; main[i] = 1; changed = true; break; }
  }
  mark();
  return { owner, main };
}

// Turns the claimed cells into polygons. All borders live in one shared graph of corner points: smoothing and
// thinning happen there once, so two neighbours always get exactly the same line.
function traceBorders(land, claim, sites, landAt) {
  const { GW, GH, GN, N4 } = land.grid, { ocean } = land, { owner, main } = claim, W1 = GW + 1;
  const label = i => (i < 0 || i >= GN || ocean[i] ? -1 : owner[i] * 2 + (main[i] ? 0 : 1)); // islands count apart from the main part
  const at = (x, y) => (x < 0 || y < 0 || x >= GW || y >= GH ? -1 : label(y * GW + x));
  const near = new Map(), pos = new Map();
  const join = (a, b) => { for (const [p, q] of [[a, b], [b, a]]) { if (!near.has(p)) { near.set(p, new Set()); pos.set(p, [(p % W1) * CELL, (p / W1 | 0) * CELL]); } near.get(p).add(q); } };
  for (let y = 0; y <= GH; y++) for (let x = 0; x <= GW; x++) {
    const here = at(x, y);
    if (x < GW && here !== at(x, y - 1)) join(y * W1 + x, y * W1 + x + 1);
    if (y < GH && here !== at(x - 1, y)) join(y * W1 + x, (y + 1) * W1 + x);
  }
  const coastal = new Set();
  for (const k of near.keys()) { const x = k % W1, y = k / W1 | 0; if (at(x, y) < 0 || at(x - 1, y) < 0 || at(x, y - 1) < 0 || at(x - 1, y - 1) < 0) coastal.add(k); }

  // Rings are read off the raw corners first, keeping the territory on the right hand.
  const ringOf = (start, want) => {
    let x = start % GW, y = start / GW | 0; while (at(x, y - 1) === want) y--; // top edge of some cell on the outer rim
    const sx = x, sy = y; let dir = 0, px = x, py = y; const ring = [];
    for (let guard = 0; guard < 40000; guard++) {
      ring.push(py * W1 + px);
      px += [1, 0, -1, 0][dir]; py += [0, 1, 0, -1][dir];
      // Cells ahead-left and ahead-right of the corner we just reached, seen along `dir`.
      const l = [[0, -1], [0, 0], [-1, 0], [-1, -1]][dir], r = [[0, 0], [-1, 0], [-1, -1], [0, -1]][dir];
      if (at(px + r[0], py + r[1]) !== want) dir = (dir + 1) % 4; else if (at(px + l[0], py + l[1]) === want) dir = (dir + 3) % 4;
      if (px === sx && py === sy && dir === 0) return ring;
    }
    return ring;
  };
  const rings = sites.map((s, k) => {
    // Start from the topmost cell so the walk is around the outside, never around a hole.
    let top = -1; for (let i = 0; i < GN && top < 0; i++) if (label(i) === k * 2) top = i;
    return { main: ringOf(top, k * 2), islands: [] };
  });
  const seen = new Uint8Array(GN);
  for (let i = 0; i < GN; i++) {
    if (seen[i] || ocean[i] || main[i]) continue;
    let size = 0; const stack = [i]; seen[i] = 1;
    while (stack.length) { const c = stack.pop(); size++; for (const d of N4) if (!seen[c + d] && label(c + d) === label(i)) { seen[c + d] = 1; stack.push(c + d); } }
    if (size >= 10) rings[owner[i]].islands.push(ringOf(i, label(i)));
  }

  for (let round = 0; round < 5; round++) {
    const next = new Map();
    for (const [k, set] of near) { const p = pos.get(k); let sx = 0, sy = 0; for (const q of set) { const o = pos.get(q); sx += o[0]; sy += o[1]; } next.set(k, [(p[0] + sx / set.size) / 2, (p[1] + sy / set.size) / 2]); }
    for (const [k, p] of next) pos.set(k, p);
  }
  // Pull coastal corners onto the real shoreline.
  for (const k of coastal) {
    let [x, y] = pos.get(k); const ox = x, oy = y;
    for (let s = 0; s < 4; s++) {
      const f = landAt(x, y) - 0.004, gx = (landAt(x + 2, y) - landAt(x - 2, y)) / 4, gy = (landAt(x, y + 2) - landAt(x, y - 2)) / 4, g = gx * gx + gy * gy;
      if (g < 1e-9) break;
      const mx = clamp(f * gx / g, -5, 5), my = clamp(f * gy / g, -5, 5); x -= mx; y -= my;
    }
    if (Math.hypot(x - ox, y - oy) < 14) pos.set(k, [x, y]);
  }
  // Thin out: drop corners that barely bend the line. Junctions always stay.
  const dropped = new Set();
  for (const limit of [6, 14, 24, 34]) for (let changed = true; changed;) {
    changed = false;
    for (const [k, set] of near) {
      if (set.size !== 2) continue;
      const [a, b] = set, na = near.get(a), nb = near.get(b); if (na.has(b)) continue;
      const p = pos.get(k), A = pos.get(a), B = pos.get(b);
      if (Math.abs((A[0] - p[0]) * (B[1] - p[1]) - (B[0] - p[0]) * (A[1] - p[1])) / 2 > limit) continue;
      if (Math.hypot(A[0] - B[0], A[1] - B[1]) > 70) continue;
      na.delete(k); nb.delete(k); na.add(b); nb.add(a); near.delete(k); dropped.add(k); changed = true;
    }
  }
  const clean = ring => ring.filter(k => !dropped.has(k)).map(k => pos.get(k).map(round1));
  return rings.map(r => ({ polygon: clean(r.main), islands: r.islands.map(clean).filter(q => q.length >= 3) }));
}

// ---------------------------------------------------------------------------------------------------------------
// Roads

function buildLinks(land, claim, sites, landAt, many) {
  const { GW, GN, cx, cy, cellAt, eachNeighbor8 } = land.grid, { elev, ocean } = land, { owner } = claim, n = sites.length;
  // Who touches whom, over land or across water.
  const touch = new Map(), key = (a, b) => (a < b ? a * 100 + b : b * 100 + a);
  for (let i = 0; i < GN; i++) for (const d of [1, GW]) {
    const j = i + d; if (j >= GN || (d === 1 && j % GW === 0) || owner[i] === owner[j]) continue;
    const k = key(owner[i], owner[j]), t = touch.get(k) || { a: Math.min(owner[i], owner[j]), b: Math.max(owner[i], owner[j]), dry: 0, wet: 0 };
    if (ocean[i] || ocean[j]) t.wet++; else t.dry++; touch.set(k, t);
  }
  const roadCache = new Map();
  const road = (a, b, anywhere = false, avoid = null) => {
    const k = key(a, b); if (!anywhere && roadCache.has(k)) return roadCache.get(k);
    const start = cellAt(sites[a].x, sites[a].y), goal = cellAt(sites[b].x, sites[b].y), g = new Map([[start, 0]]), from = new Map(), heap = new Heap(), closed = new Set();
    heap.push(0, start); let found = false;
    while (heap.size) {
      const i = heap.pop(); if (closed.has(i)) continue; closed.add(i); if (i === goal) { found = true; break; }
      eachNeighbor8(i, (j, len) => {
        if (closed.has(j) || (!anywhere && !ocean[j] && owner[j] !== a && owner[j] !== b)) return;
        const e = elev[j], ground = ocean[j] ? 2.6 : e < 0 ? 7 : 1 + Math.max(0, e - 0.25) * 3.5 + Math.abs(e - elev[i]) * 9 + (e < 0.03 ? 0.6 : 0);
        if (avoid && Math.hypot(cx(j) - avoid.x, cy(j) - avoid.y) < 190) return; // a bypass must not run through the town it bypasses
        const c = g.get(i) + len * ground + (ocean[i] !== ocean[j] ? 9 : 0); // boarding a ferry costs time
        if (c < (g.get(j) ?? Infinity)) { g.set(j, c); from.set(j, i); heap.push(c + Math.hypot(cx(j) - cx(goal), cy(j) - cy(goal)) / CELL, j); }
      });
    }
    if (!found) { roadCache.set(k, null); return null; }
    const cells = [goal]; while (cells[0] !== start) cells.unshift(from.get(cells[0]));
    const wetLen = cells.filter(i => ocean[i]).length * CELL, raw = cells.map(i => [cx(i), cy(i)]);
    raw[0] = [sites[a].x, sites[a].y]; raw[raw.length - 1] = [sites[b].x, sites[b].y];
    const dry = new Set(cells.filter(i => elev[i] > 0)), sea = wetLen > 30;
    const line = relax(raw, sea ? 40 : 16, p => sea || landAt(p[0], p[1]) > 0.004 || !dry.has(cellAt(p[0], p[1])));
    const points = resample(line, 24).map(p => [round1(p[0]), round1(p[1])]);
    points[0] = [sites[a].x, sites[a].y]; points[points.length - 1] = [sites[b].x, sites[b].y];
    const length = polylineLength(points), r = { a, b, points, sea, length, weight: length + (sea ? 260 : 0) };
    roadCache.set(k, r); return r;
  };

  const options = [...touch.values()].filter(t => t.dry >= 4 || t.wet >= 3).map(t => road(t.a, t.b)).filter(r => r && r.length < 1500).sort((p, q) => p.weight - q.weight || p.a - q.a || p.b - q.b);
  const links = [], deg = Array(n).fill(0), has = (a, b) => links.some(l => key(l.a, l.b) === key(a, b));
  const add = r => { links.push(r); deg[r.a]++; deg[r.b]++; };
  // Backbone first: the cheapest set of roads that reaches everyone.
  const root = Array.from({ length: n }, (_, i) => i), find = i => (root[i] === i ? i : (root[i] = find(root[i])));
  const span = list => { for (const r of list) { const a = find(r.a), b = find(r.b); if (a !== b && deg[r.a] < 5 && deg[r.b] < 5) { root[a] = b; add(r); } } };
  span(options);
  // Looking for a way across the whole map is slow, so where there are many towns only the closest pairs are tried, a few at a time.
  const apart = (a, b) => Math.hypot(sites[a].x - sites[b].x, sites[a].y - sites[b].y), closest = (list, m) => list.sort((p, q) => apart(...p) - apart(...q) || p[0] - q[0] || p[1] - q[1]).slice(0, m);
  if (many) for (let tries = 0; links.length < n - 1 && tries < n; tries++) {
    const loose = []; for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (find(a) !== find(b) && deg[a] < 5 && deg[b] < 5) loose.push([a, b]);
    span(closest(loose, 5).map(([a, b]) => road(a, b, true)).filter(Boolean).sort((p, q) => p.weight - q.weight));
  } else if (links.length < n - 1) { const extra = []; for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (find(a) !== find(b)) extra.push(road(a, b, true)); span(extra.filter(Boolean).sort((p, q) => p.weight - q.weight)); }
  // Then shortcuts, but only where they save a real detour. What stays missing is what makes choke points.
  const detour = (a, b) => { const d = Array(n).fill(Infinity), open = new Set(Array(n).keys()); d[a] = 0; while (open.size) { let u = -1; for (const i of open) if (u < 0 || d[i] < d[u]) u = i; open.delete(u); if (u === b) break; for (const l of links) { const v = l.a === u ? l.b : l.b === u ? l.a : -1; if (v >= 0 && d[u] + l.weight < d[v]) d[v] = d[u] + l.weight; } } return d[b]; };
  for (const r of options) if (!has(r.a, r.b) && deg[r.a] < 4 && deg[r.b] < 4 && links.length < n * 22 / 14 && detour(r.a, r.b) > r.weight * (r.sea ? 1.9 : 1.45)) add(r);
  for (let k = 0; k < n; k++) while (deg[k] < 2) { // nobody hangs on a single road
    let r = options.find(o => (o.a === k || o.b === k) && !has(o.a, o.b) && deg[o.a] < 5 && deg[o.b] < 5);
    const others = r ? [] : Array.from({ length: n }, (_, b) => [k, b]).filter(([, b]) => b !== k && !has(k, b) && deg[b] < 5);
    for (const [, b] of many ? closest(others, 5) : others) { const o = road(Math.min(k, b), Math.max(k, b), true); if (o && (!r || o.weight < r.weight)) r = o; }
    if (!r) break;
    add(r);
  }
  // A choke point is good, a cork is not: if losing one town would cut the continent in two, open a way around it.
  const parts = gone => { // connected groups of towns when `gone` is taken away
    const seen = new Set([gone]), out = [];
    for (let i = 0; i < n; i++) {
      if (seen.has(i)) continue;
      const group = [i]; seen.add(i);
      for (let q = 0; q < group.length; q++) for (const l of links) { const v = l.a === group[q] ? l.b : l.b === group[q] ? l.a : -1; if (v >= 0 && !seen.has(v)) { seen.add(v); group.push(v); } }
      out.push(group);
    }
    return out.sort((p, q) => p.length - q.length);
  };
  for (let k = 0; k < n; k++) for (let guard = 0; guard < 3; guard++) {
    const split = parts(k); if (split.length < 2 || split[split.length - 2].length < 3) break;
    const small = split[split.length - 2], rest = split[split.length - 1], pairs = [];
    for (const a of small) for (const b of rest) if (deg[a] < 5 && deg[b] < 5) pairs.push([a, b, Math.hypot(sites[a].x - sites[b].x, sites[a].y - sites[b].y)]);
    const known = options.filter(r => pairs.some(([a, b]) => key(a, b) === key(r.a, r.b)));
    const r = known[0] || pairs.sort((p, q) => p[2] - q[2]).slice(0, 4).map(([a, b]) => road(Math.min(a, b), Math.max(a, b), true, sites[k])).filter(Boolean).sort((p, q) => p.weight - q.weight)[0];
    if (!r) break;
    add(r);
  }
  return links;
}
// 25 to 60 seconds of play at normal speed.
const linkHours = l => clamp(1.25 + (l.length - 260) / 700 * 1.6 + (l.sea ? 0.35 : 0), 1.25, 3);

// Which side of the battlefield a road leaves by. Read a little way down the road, where it has picked its direction.
export function roadEdge(link, territoryId) {
  const pts = link.a === territoryId ? link.points : [...link.points].reverse(), [x0, y0] = pts[0];
  let p = pts[1]; for (const q of pts) { p = q; if (Math.hypot(q[0] - x0, q[1] - y0) > 30) break; }
  const dx = (p[0] - x0) / MAP_W, dy = (p[1] - y0) / MAP_H;
  return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : dy > 0 ? 'south' : 'north';
}

// ---------------------------------------------------------------------------------------------------------------
// Names, sides and kinds

const REAL_PLACES = new Set(['Belgrad', 'Marburg', 'Orford', 'Alderton', 'Halstead', 'Corwick', 'Norwick', 'Tarfell']);
export function placeName(rng, usedA, usedB) {
  const vowel = c => 'aeiouy'.includes(c.toLowerCase());
  for (let i = 0; ; i++) {
    const a = rng.pick(PLACE_A), b = rng.pick(PLACE_B), name = a + b;
    if (usedA.has(a) || (i < 200 && usedB.has(b)) || REAL_PLACES.has(name)) continue;
    if (a[a.length - 1].toLowerCase() === b[0]) continue;                 // Fen + nes
    let run = 0, worst = 0; for (const c of name) { run = vowel(c) ? 0 : run + 1; worst = Math.max(worst, run); }
    if (worst > (i < 300 ? 3 : 4) || name.length < 5) continue;           // Ist + brook is a tongue twister
    usedA.add(a); usedB.add(b); return name;
  }
}

function travelFrom(start, n, links) {
  const d = Array(n).fill(Infinity), open = new Set(Array(n).keys()); d[start] = 0;
  while (open.size) { let u = -1; for (const i of open) if (u < 0 || d[i] < d[u]) u = i; open.delete(u); for (const l of links) { const v = l.a === u ? l.b : l.b === u ? l.a : -1; if (v >= 0) d[v] = Math.min(d[v], d[u] + l.hours); } }
  return d;
}

// How far a town is from open sea, in world units, or Infinity beyond `far`. Lakes do not count.
function seaFrom(land, s, far = 150) {
  const { cellAt } = land.grid;
  for (let r = 20; r <= far; r += 10) for (let a = 0; a < 24; a++) if (land.ocean[cellAt(s.x + Math.cos(a * Math.PI / 12) * r, s.y + Math.sin(a * Math.PI / 12) * r)]) return r;
  return Infinity;
}
// Where ships can land on the larger maps: two or three towns a side, as many for one as for the other, and one or two that nobody holds yet.
// The result is territory.port, true or false. On the small map it is missing: there world.ports() works them out from the finished map, as it
// always did.
function pickPorts(land, sites, roads, owner, barred, spare) {
  const FAR = 360, score = i => { const sea = seaFrom(land, sites[i], FAR); return sea > FAR ? 0 : roads.filter(r => r.sea && (r.a === i || r.b === i)).length * 50 + FAR + 20 - sea; };
  const joined = (a, b) => roads.some(r => !r.sea && ((r.a === a && r.b === b) || (r.a === b && r.b === a)));
  const list = side => {
    const all = sites.map((_, i) => i).filter(i => owner[i] === side && !barred.has(i) && score(i) > 0).sort((a, b) => score(b) - score(a) || a - b), out = [];
    for (const i of all) if (!out.some(o => joined(o, i))) out.push(i);  // never next door to one another, unless there is no other way
    for (const i of all) if (out.length < 2 && !out.includes(i)) out.push(i);
    return out;
  };
  const blue = list('blue'), red = list('red'), n = Math.min(3, Math.max(2, Math.min(blue.length, red.length)));
  return new Set([...blue.slice(0, n), ...red.slice(0, n), ...list(null).slice(0, spare)]);
}

// A larger map has a wide strip of free towns between the two sides, so hardly ever one that both can reach on the first day, and the war
// would open with blue on the defence. Along the shortest way across the strip each side therefore moves up, until one free town is left
// between them, and gives up a town elsewhere on its front for every one it got. Everybody stays connected to his capital.
function meetHalfway(owner, order, linked, blueCap, redCap) {
  const n = owner.length, from = Array(n).fill(-1), queue = order.filter(i => owner[i] === 'blue'), seen = new Set(queue); let end = -1;
  for (let q = 0; q < queue.length && end < 0; q++) for (const v of linked(queue[q])) {
    if (seen.has(v)) continue; seen.add(v); from[v] = queue[q]; if (owner[v] === 'red') { end = v; break; } queue.push(v);
  }
  const strip = []; for (let v = end < 0 ? -1 : from[end]; v >= 0 && !owner[v]; v = from[v]) strip.unshift(v);
  if (strip.length < 2) return;
  const middle = strip.length >> 1, held = (side, without) => {
    const cap = side === 'blue' ? blueCap : redCap, got = new Set([cap]), list = [cap];
    for (const u of list) for (const v of linked(u)) if (owner[v] === side && v !== without && !got.has(v)) { got.add(v); list.push(v); } return got.size;
  };
  strip.forEach((v, k) => { if (k !== middle) owner[v] = k < middle ? 'blue' : 'red'; });
  for (const side of ['blue', 'red']) for (let k = side === 'blue' ? middle : strip.length - 1 - middle; k > 0; k--) {
    const mine = order.filter(i => owner[i] === side), front = side === 'blue' ? mine.reverse() : mine;
    const spare = front.find(i => i !== blueCap && i !== redCap && !strip.includes(i) && held(side, i) === mine.length - 1); if (spare !== undefined) owner[spare] = null;
  }
}

// -> { size, w, h, territories, links, rivers, opening:{ at, blueFrom, redFrom } }, all plain data. A sampler that was made
// already may be handed in, in place of the size as well.
export function generateWorld(seed, size = 'small', sampler = typeof size === 'object' ? size : makeLandSampler(seed, size)) {
  const num = seedNumber(seed), rng = new RNG(hashSeed('world', num)), { landAt, biomeAt } = sampler; size = mapSize(sampler.size);
  const shape = MAP_SIZES[size], { w, h, start, kinds: plan } = shape;
  const land = surveyLand(landAt, makeGrid(w, h)), rivers = carveRivers(land);
  const sites = placeSites(rng, land, rivers, landAt, shape), claim = claimLand(land, sites, num % 100000);
  const shapes = traceBorders(land, claim, sites, landAt);
  const roads = buildLinks(land, claim, sites, landAt, !!plan); for (const r of roads) r.hours = Math.round(linkHours(r) * 100) / 100;
  const n = sites.length;

  // Capitals: as far apart as the map allows, blue in the west. Prefer mainland towns a player can defend.
  let blueCap = 0, redCap = 1, best = -1;
  for (let a = 0; a < n; a++) { const d = travelFrom(a, n, roads); for (let b = 0; b < n; b++) { const s = (sites[b].x - sites[a].x) / 400 + d[b] * 0.35 - (sites[a].part !== sites[b].part ? 1.5 : 0); if (a !== b && s > best) { best = s; blueCap = a; redCap = b; } } }

  // Sort by "closer to blue than to red". Any prefix of that order is connected to its capital, so both sides start in supply.
  const dB = travelFrom(blueCap, n, roads), dR = travelFrom(redCap, n, roads);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => (dB[a] - dR[a]) - (dB[b] - dR[b]) || dB[a] - dB[b] || a - b);
  const owner = Array(n).fill(null); order.slice(0, start.blue).forEach(i => { owner[i] = 'blue'; }); order.slice(-start.red).forEach(i => { owner[i] = 'red'; });
  const linked = i => roads.filter(r => r.a === i || r.b === i).map(r => (r.a === i ? r.b : r.a));
  if (plan) meetHalfway(owner, order, linked, blueCap, redCap);
  const roadOf = (a, b) => roads.find(r => (r.a === a && r.b === b) || (r.a === b && r.b === a));

  // The first fight: a neutral town both sides can reach. If the map has none, a red column goes for a blue front town.
  const pickOpening = () => {
    const both = []; for (let i = 0; i < n; i++) if (!owner[i]) for (const b of linked(i)) for (const r of linked(i)) if (owner[b] === 'blue' && owner[r] === 'red') both.push({ at: i, blueFrom: b, redFrom: r, s: roadOf(i, b).hours + roadOf(i, r).hours + (roadOf(i, b).sea ? 2 : 0) + (roadOf(i, r).sea ? 2 : 0) });
    if (both.length) return both.sort((p, q) => p.s - q.s)[0];
    const front = []; for (let i = 0; i < n; i++) if (owner[i] === 'blue') for (const r of linked(i)) if (owner[r] !== 'blue') front.push({ at: i, blueFrom: i, redFrom: r, s: roadOf(i, r).hours + (owner[r] === 'red' ? 0 : 5) + (i === blueCap ? 9 : 0) });
    return front.sort((p, q) => p.s - q.s)[0];
  };
  const opening = pickOpening();

  const kind = Array(n).fill(null); kind[blueCap] = kind[redCap] = 'urban';
  const openKind = rng.chance(0.65) ? 'village' : 'urban', ports = plan ? pickPorts(land, sites, roads, owner, new Set([blueCap, redCap]), n > 20 ? 2 : 1) : new Set();
  const deal = (ids, kinds) => {
    // An airfield wants flat ground behind the front, away from the harbours and from another airfield of the same side; the rest is dealt at random.
    ids = ids.filter(i => !kind[i]); kinds = ids.map((_, k) => kinds[k] || 'village');
    const crowd = i => linked(i).filter(j => kind[j] === 'airfield' && owner[j] === owner[i]).length * 2, at = i => landAt(sites[i].x, sites[i].y) - Math.min(dB[i], dR[i]) * 0.03 + crowd(i);
    while (kinds.includes('airfield') && ids.length > 1) {
      const dry = ids.filter(i => !ports.has(i)), i = (dry.length ? dry : ids).sort((a, b) => at(a) - at(b))[0];
      kind[i] = 'airfield'; ids.splice(ids.indexOf(i), 1); kinds.splice(kinds.indexOf('airfield'), 1); ports.delete(i);
    }
    rng.shuffle(kinds); ids.forEach((i, k) => { kind[i] = kinds[k]; });
  };
  kind[opening.at] = openKind;
  const of = side => order.filter(i => owner[i] === side), rest = openKind === 'village' ? 'urban' : 'village';
  if (plan) { deal(of('blue'), plan.blue); deal(of(null), [...(owner[opening.at] ? ['village'] : []), rest, ...plan.neutral]); }
  else if (owner[opening.at]) { deal(of('blue'), ['industrial', 'airfield', 'farmland']); deal(of(null), ['village', rest, 'farmland']); } else { deal(of('blue'), ['industrial', 'airfield', 'farmland', 'village']); deal(of(null), [rest, 'farmland']); }
  deal(of('red'), plan ? plan.red : ['industrial', 'airfield', 'farmland', 'village', 'urban']);

  const usedA = new Set(), usedB = new Set(), id = i => `t${i + 1}`;
  const territories = sites.map((s, i) => {
    const capital = i === blueCap || i === redCap;
    return {
      id: id(i), name: placeName(rng, usedA, usedB), x: s.x, y: s.y, kind: kind[i], biome: biomeAt(s.x, s.y), owner: owner[i], income: KIND_INCOME[kind[i]] * (capital ? 2 : 1),
      neighbors: linked(i).map(id), capital, supplied: owner[i] !== null, battleId: null, seed: hashSeed(num, 'territory', i), capture: null, polygon: shapes[i].polygon, islands: shapes[i].islands,
      ...(plan ? { port: ports.has(i) } : {}),
    };
  });
  const links = roads.map(r => ({ a: id(r.a), b: id(r.b), points: r.points, sea: r.sea, hours: r.hours }));
  return { size, w, h, territories, links, rivers, opening: { at: id(opening.at), blueFrom: id(opening.blueFrom), redFrom: id(opening.redFrom) } };
}
