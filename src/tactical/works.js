// Field works: what engineers have built in a town before the battle. The player only decides how strong a place gets;
// where every sandbag goes is worked out here, from the objectives and from the roads the attacker can come by.
//   1 sandbags     firing positions in front of every objective, and bags in the windows and doorways there
//   2 trenches     a trench with a parapet further out, and wire in front of it
//   3 strongpoint  a bunker at every objective, and tank obstacles across the way in
// Everything is ordinary ground: it can be seen, shot over, blown up and driven flat like the rest of the map.
import { T } from '../data/tiles.js';
import { RNG, hashSeed } from '../core/rng.js';
import { dist, angleTo, angleDiff } from '../core/math.js';
import { findPath, nearestOpen } from './path.js';

const OPEN = new Set([T.GRASS, T.DIRT, T.SAND, T.CROPS, T.PAVEMENT, T.CONCRETE, T.BUSH]);
const SOFT = new Set([T.GRASS, T.DIRT, T.SAND, T.CROPS, T.BUSH]); // no trench through a pavement
const TANK = 3.6, BUNKER_WALL = 800;
export const WORKS_MAX = 3;

export function buildWorks(map, { level = 0, from = 'west', seed = 1 } = {}) {
  map.works = { level: 0, posts: [] }; level = Math.min(WORKS_MAX, level | 0); if (level < 1 || !map.objectives.length) return map.works;
  const w = new Works(map, from, new RNG(hashSeed(seed, 'works')));
  for (const o of map.objectives) w.dig(o, level);
  if (level > 2) w.obstacles();
  map.works = { level, posts: w.posts, safe: shelter(map, w.posts, level) }; map.dirty.length = 0; return map.works;
}

// How exposed a man still is in a prepared position, per tile: 1 in the open, less behind what was built for him.
const EXPOSED = { sandbags: 0.55, trench: 0.7, bunker: 0.4 }, REACH = { sandbags: 3.2, trench: 5, bunker: 3.6 };
const WINDOWS = [1, 0.74, 0.76, 0.6]; // the houses at an objective get their windows and doorways bagged up as well
// Measured with equal forces, 160 to 300 lab battles a level: the defender wins 59, 70, 75 and 81 in a hundred at level 0, 1, 2 and 3.
function shelter(map, posts, level) {
  const out = new Float32Array(map.w * map.h).fill(1);
  for (const o of map.objectives) for (let y = Math.floor(o.y - o.r - 3); y <= o.y + o.r + 3; y++) for (let x = Math.floor(o.x - o.r - 3); x <= o.x + o.r + 3; x++) if (map.inside(x, y) && dist(x + 0.5, y + 0.5, o.x, o.y) <= o.r + 3) out[y * map.w + x] = WINDOWS[level];
  for (const p of posts) { const r = REACH[p.kind]; for (let y = Math.floor(p.y - r); y <= p.y + r; y++) for (let x = Math.floor(p.x - r); x <= p.x + r; x++) if (map.inside(x, y) && dist(x + 0.5, y + 0.5, p.x, p.y) <= r) out[y * map.w + x] = Math.min(out[y * map.w + x], EXPOSED[p.kind] * (level > 2 ? 0.7 : 1)); }
  return out;
}
// Only for whoever dug them: they know every corner. Somebody who has just taken a trench is behind cover like any other.
// After a bombardment part of it is caved in: spec.shaken takes away up to six tenths of what it is worth.
export const exposure = (b, s) => { const w = b.map.works; if (!w || !w.safe || s.side !== b.defender || s.moving) return 1; const e = w.safe[b.map.idx(s.x, s.y)] ?? 1, k = b.sides[s.side].shaken || 0; return e + (1 - e) * 0.6 * k; };

class Works {
  constructor(map, from, rng) {
    this.map = map; this.from = from; this.rng = rng; this.posts = [];
    const wide = from === 'west' || from === 'east', outs = map.exits.filter(e => e.edge === from), z = map.zones[from];
    const spot = pos => (from === 'west' ? { x: 6, y: pos } : from === 'east' ? { x: map.w - 6, y: pos } : from === 'north' ? { x: pos, y: 6 } : { x: pos, y: map.h - 6 });
    const list = outs.filter(e => !e.minor).concat(outs.filter(e => e.minor)).map(e => spot(e.pos));
    this.gates = list.length ? list.slice(0, 3) : [spot(z ? (wide ? z.y + z.h / 2 : z.x + z.w / 2) : (wide ? map.h : map.w) / 2)];
  }
  // The ways in: where the enemy steps out in front of this objective, coming from each of his roads.
  ways(o) {
    const out = [];
    for (const g of this.gates) {
      const a = nearestOpen(this.map, g.x, g.y, 'inf', 16) || g, way = findPath(this.map, a.x, a.y, o.x, o.y, { mode: 'inf' }); if (!way) continue;
      let p = way[0] || a; for (const q of [a, ...way]) if (dist(q.x, q.y, o.x, o.y) > o.r + 14) p = q;
      const dir = angleTo(o.x, o.y, p.x, p.y); if (out.every(d => Math.abs(angleDiff(d, dir)) > 0.75)) out.push(dir);
    }
    return out.length ? out.slice(0, 2) : [angleTo(o.x, o.y, this.gates[0].x, this.gates[0].y)];
  }
  dig(o, level) {
    const ways = this.ways(o);
    ways.forEach((dir, i) => {
      for (const side of [-1, 1]) this.nest(o, dir, side * (level > 1 ? 9 : 7));
      if (level > 1) this.trench(o, dir, i ? 11 : 17);
    });
    if (level > 2) this.bunker(o, ways[0]);
  }
  // Free ground, away from doors: nobody walls up a house he has to get into.
  free(x, y, set = OPEN) {
    const m = this.map; if (x < 5 || y < 5 || x >= m.w - 5 || y >= m.h - 5 || !set.has(m.tile(x, y)) || m.buildingAt(x, y) >= 0) return false;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (m.tile(x + dx, y + dy) === T.DOOR) return false;
    return true;
  }
  // A line of tiles across `dir`, `out` metres in front of the objective and shifted sideways by `slide`. bow bends the ends back.
  line(o, dir, out, slide, half, bow = 0) {
    const nx = Math.cos(dir), ny = Math.sin(dir), seen = new Set(), list = [];
    for (let s = -half; s <= half; s += 0.5) {
      const d = out - bow * (s / half) ** 2, x = Math.floor(o.x + nx * d - ny * (slide + s)), y = Math.floor(o.y + ny * d + nx * (slide + s)), k = y * this.map.w + x;
      if (!seen.has(k)) { seen.add(k); list.push({ x, y, s }); }
    }
    return list;
  }
  // The distance at which most of the line falls on usable ground, and nothing we built earlier lies in the way.
  place(o, dir, slide, half, bow, [near, far], set, need) {
    let best = null, bs = need;
    for (let out = near; out <= far; out += 1.5) for (const shift of [0, 3, -3]) {
      const line = this.line(o, dir, out, slide + shift, half, bow), good = line.filter(t => this.free(t.x + 0.5, t.y + 0.5, set)); const v = good.length / line.length - Math.abs(shift) * 0.02 - (out - near) * 0.004;
      if (v > bs) { bs = v; best = { out, slide: slide + shift, line, good }; }
    }
    return best;
  }
  put(x, y, id) { this.map.set(x + 0.5, y + 0.5, id); }
  nest(o, dir, slide) {
    const p = this.place(o, dir, slide, 2.5, 1.6, [o.r - 1, o.r + 12], OPEN, 0.7); if (!p) return;
    for (const t of p.good) this.put(t.x, t.y, T.SANDBAG);
    this.post(o, dir, p.out - 1.7, p.slide, 'sandbags');
  }
  trench(o, dir, half) {
    const p = this.place(o, dir, 0, half, 3, [o.r + 9, o.r + 26], SOFT, 0.5); if (!p) return;
    const nx = Math.cos(dir), ny = Math.sin(dir);
    for (const t of p.good) this.put(t.x, t.y, T.TRENCH);
    // Sandbags on the enemy's side, with gaps to climb out through.
    for (const t of p.good) { const x = Math.floor(t.x + 0.5 + nx * 1.1), y = Math.floor(t.y + 0.5 + ny * 1.1); if (Math.abs(t.s) % 6 < 4.4 && this.free(x + 0.5, y + 0.5)) this.put(x, y, T.SANDBAG); }
    // A post is in the trench itself: where a road or a yard cuts through the line, the nearest stretch that was really dug.
    for (const s of [-half * 0.55, half * 0.55]) {
      const x = o.x + nx * p.out - ny * s, y = o.y + ny * p.out + nx * s, t = p.good.reduce((a, b) => (a && dist(a.x + 0.5, a.y + 0.5, x, y) <= dist(b.x + 0.5, b.y + 0.5, x, y) ? a : b), null);
      if (dist(t.x + 0.5, t.y + 0.5, x, y) < 8 && !this.posts.some(q => q.kind === 'trench' && dist(q.x, q.y, t.x, t.y) < 6)) this.posts.push({ x: t.x + 0.5, y: t.y + 0.5, facing: dir, kind: 'trench', obj: o.id });
    }
    this.map.places.push({ name: 'the trench', x: o.x + nx * p.out, y: o.y + ny * p.out, r: 5 });
    const wire = this.place(o, dir, 0, half + 2, 2, [p.out + 9, p.out + 15], SOFT, 0.4); if (!wire) return;
    for (const t of wire.good) if (Math.abs(t.s + 3) % 11 > 2.2) this.put(t.x, t.y, T.FENCE);
  }
  // Four by five metres of concrete: slits to the front and the sides, a door at the back.
  bunker(o, dir) {
    const m = this.map, nx = Math.cos(dir), ny = Math.sin(dir), flat = Math.abs(nx) > Math.abs(ny), w = flat ? 4 : 6, h = flat ? 6 : 4; let best = null, bs = -Infinity;
    for (let out = o.r + 3; out <= o.r + 24; out += 1.5) for (let slide = -16; slide <= 16; slide += 2) {
      const x = Math.round(o.x + nx * out - ny * slide - w / 2), y = Math.round(o.y + ny * out + nx * slide - h / 2); let ok = true;
      for (let j = -1; j <= h && ok; j++) for (let i = -1; i <= w && ok; i++) { const t = m.tile(x + i, y + j); ok = this.free(x + i + 0.5, y + j + 0.5) || (t === T.SANDBAG && (i < 0 || j < 0 || i === w || j === h)); }
      if (!ok) continue; const cx = x + w / 2, cy = y + h / 2; let far = 0;
      for (const r of [25, 45, 65]) if (m.los(cx, cy, cx + nx * r, cy + ny * r) > 0.3) far++;
      const v = far * 8 - Math.abs(slide) * 0.5 - Math.abs(out - o.r - 9) * 0.3; if (v > bs) { bs = v; best = { x, y }; }
    }
    if (!best) return;
    const id = m.buildings.reduce((n, b) => Math.max(n, b.id), -1) + 1, { x, y } = best, face = flat ? (nx > 0 ? 'e' : 'w') : ny > 0 ? 's' : 'n', back = { e: 'w', w: 'e', n: 's', s: 'n' }[face];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const on = { w: i === 0, e: i === w - 1, n: j === 0, s: j === h - 1 }, corner = (on.w || on.e) && (on.n || on.s), edge = on.w || on.e || on.n || on.s, mid = on.w || on.e ? j : i, len = on.w || on.e ? h : w;
      const side = Object.keys(on).find(k => on[k]), id0 = !edge ? T.FLOOR : corner ? T.WALL : side === back ? (mid === (len >> 1) ? T.DOOR : T.WALL) : side === face ? (mid % 2 ? T.WINDOW : T.WALL) : mid === (len >> 1) ? T.WINDOW : T.WALL;
      const k = (y + j) * m.w + x + i; this.put(x + i, y + j, id0); m.building[k] = id; if (id0 === T.WALL) m.hp[k] = BUNKER_WALL;
    }
    m.buildings.push({ id, x, y, w, h, name: 'the bunker', floors: 1, roof: 7, style: 'bunker' }); m.places.push({ name: 'the bunker', x: x + w / 2, y: y + h / 2, r: 4 });
    this.posts.push({ x: x + w / 2 + (flat ? nx * 0.6 : 0), y: y + h / 2 + (flat ? 0 : ny * 0.6), facing: dir, kind: 'bunker', obj: o.id });
  }
  post(o, dir, out, slide, kind) {
    const nx = Math.cos(dir), ny = Math.sin(dir), at = nearestOpen(this.map, o.x + nx * out - ny * slide, o.y + ny * out + nx * slide, 'inf', 4);
    if (at) this.posts.push({ x: at.x, y: at.y, facing: dir, kind, obj: o.id });
  }
  // Rows of concrete teeth across the attacker's side, out in front of everything. One lane at each road stays open, narrow
  // and in plain sight, so our own vehicles get out and his have to come one by one.
  obstacles() {
    const m = this.map, wide = this.from === 'west' || this.from === 'east', sign = this.from === 'west' || this.from === 'north' ? 1 : -1, first = m.objectives.reduce((v, o) => Math.min(v, sign * (wide ? o.x : o.y) - o.r), Infinity) * sign;
    const at = Math.round(first - sign * 40), span = wide ? m.h : m.w; if (at < 44 || at > (wide ? m.w : m.h) - 44) return;
    const before = this.drives(), was = [];
    for (let row = 0; row < 2; row++) for (let u = 6 + row; u < span - 6; u += 2) {
      const x = wide ? at + row * 2 : u, y = wide ? u : at + row * 2, road = (d => { for (let k = -d; k <= d; k++) if (m.tile(wide ? x : x + k, wide ? y + k : y) === T.ROAD) return true; return false; })(2);
      if (road || !this.free(x + 0.5, y + 0.5)) continue; was.push([x, y, m.tile(x, y)]); this.put(x, y, T.TEETH);
    }
    this.drives().forEach((ok, i) => { if (before[i] && !ok) while (was.length) { const [x, y, t] = was.pop(); this.put(x, y, t); } });
  }
  drives() {
    const m = this.map;
    return this.gates.map(g => m.objectives.every(o => { const a = nearestOpen(m, g.x, g.y, 'veh', 16, TANK), b = nearestOpen(m, o.x, o.y, 'veh', 24, TANK); return !!a && !!b && !!findPath(m, a.x, a.y, b.x, b.y, { mode: 'veh', width: TANK }); }));
  }
}
// What it adds, in a word. Used by the radio and the interface.
export const WORKS_NAME = ['none', 'sandbags', 'trenches', 'strongpoint'];
