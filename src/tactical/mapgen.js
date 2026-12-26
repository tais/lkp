// Battlefield generator: turns a BattleSpec into a BattleMap that looks like a real place seen from above.
//
// spec.field says how large it is (FIELDS in constants.js): small, normal or large, with three, four or five objectives.
// Order of work for every kind: water, roads that join the exits, landmark sites near the objective slots,
// ordinary buildings along the streets, countryside, small cover, then a repair pass that guarantees that men and
// vehicles can get from every deployment zone to every objective.
//
// Extra data next to the contract, for anyone who can use it:
//   map.places    [{ name, x, y, r }]  every named spot, also those without a building ('the square', 'the bridge')
//   map.features  [{ type:'rail'|'runway'|'river'|'canal'|'wadi'|'ditch', pts:[[x,y]...], width }]
//   map.roads     [{ pts:[[x,y]...], width }]  every tarmac road along its centre line, also a little beyond the edge of the map
//   map.exits[i]  also has territoryId (roads that belong to a link) or minor:true (farm tracks and side streets)
//   map.buildings[i].style  'house'|'shop'|'corridor'|'hall'|'church'|'barn'|'cinema'|'shed'
import { BattleMap } from './map.js';
import { T, TILES } from '../data/tiles.js';
import { LANDMARKS } from '../data/names.js';
import { RNG, hashSeed, noise2, fbm } from '../core/rng.js';
import { clamp, lerp } from '../core/math.js';
import { FIELDS, fieldOf } from '../core/constants.js';
import { areaAt, findPath, nearestOpen, reachable } from './path.js';

const DEEP = 34; // depth of a deployment zone
// The field we are working on. One map is made at a time, from start to end, so these belong to the running generateMap.
// K is how much longer the edges are than those of a small field, BIG is false there: every map of the first version must come out exactly as it was.
let F, W, H, K, BIG, ZONES;
function setField(f) {
  F = fieldOf(f); W = F.w; H = F.h; K = W / FIELDS.small.w; BIG = K > 1;
  // Zones keep clear of the map corners, so that two sides coming in over neighbouring edges do not start on top of each other.
  const y = BIG ? 2 * round(H * 0.11) : 48, x = BIG ? 2 * round(W * 0.12) : 66;
  ZONES = {
    west: { x: 0, y, w: DEEP, h: H - 2 * y }, east: { x: W - DEEP, y, w: DEEP, h: H - 2 * y },
    north: { x, y: 0, w: W - 2 * x, h: DEEP }, south: { x, y: H - DEEP, w: W - 2 * x, h: DEEP },
  };
}
const big = (small, large) => (BIG ? large : small), scaled = n => (BIG ? round(n * K) : n), byArea = n => (BIG ? round(n * K * K) : n);
const EDGES = ['west', 'east', 'north', 'south'];
const OPPOSITE = { west: 'east', east: 'west', north: 'south', south: 'north' };
const TANK = 3.6; // the widest vehicle, used for every clearance check

// What a tile is taken for. Decoration may only touch FREE and YARD.
const FREE = 0, YARD = 1, KEEP = 2, WALK = 3, ROAD = 4, BUILD = 5, WATER = 6, WOOD = 7, WADI = 8;

const sqrt = Math.sqrt, floor = Math.floor, round = Math.round;
const far = (ax, ay, bx, by) => sqrt((bx - ax) ** 2 + (by - ay) ** 2);
const inRect = (r, x, y, m = 0) => x >= r.x - m && y >= r.y - m && x < r.x + r.w + m && y < r.y + r.h + m;
const rectDist = (r, x, y) => far(clamp(x, r.x, r.x + r.w), clamp(y, r.y, r.y + r.h), x, y);
const inset = (r, m) => ({ x: r.x + m, y: r.y + m, w: r.w - 2 * m, h: r.h - 2 * m });
const inZone = (x, y, m = 0) => EDGES.some(e => inRect(ZONES[e], x, y, m));
const hash2 = (x, y, s) => {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s | 0, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1) : 0;
  return far(ax + dx * t, ay + dy * t, px, py);
}
function chaikin(pts, times = 3) { // rounds the corners of a polyline, keeps its ends
  for (; times > 0; times--) {
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      if (i > 0) out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25]);
      if (i < pts.length - 2) out.push([ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    out.push(pts.at(-1)); pts = out;
  }
  return pts;
}

// A frame looks at a rectangle from its street side: u runs along the street, v away from it. All building code works
// in u and v, so a row of houses is written once and works for all four directions.
function frame(r, front) {
  const horiz = front === 'n' || front === 's', flip = front === 's' || front === 'e';
  const U = horiz ? r.w : r.h, V = horiz ? r.h : r.w;
  const at = horiz ? (u, v) => [r.x + u, flip ? r.y + r.h - 1 - v : r.y + v] : (u, v) => [flip ? r.x + r.w - 1 - v : r.x + v, r.y + u];
  const rect = (u, v, du, dv) => {
    const [ax, ay] = at(u, v), [bx, by] = at(u + du - 1, v + dv - 1);
    return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax) + 1, h: Math.abs(by - ay) + 1 };
  };
  return { U, V, at, rect, front, back: { n: 's', s: 'n', e: 'w', w: 'e' }[front], horiz };
}

// Landmarks: size of the plot (U along the street, V deep), the building in it, and how the plot is laid out.
const SITES = {
  'the church': { U: 34, V: 25, bu: 23, bv: 11, dv: 6, style: 'church', floors: 3, yard: 'churchyard' },
  'the school': { U: 34, V: 30, bu: 27, bv: 12, dv: 3, style: 'corridor', floors: 2, yard: 'playground' },
  'the bakery': { U: 20, V: 22, bu: 13, bv: 10, dv: 1, style: 'shop', floors: 2, yard: 'garden' },
  'the mill': { U: 24, V: 24, bu: 12, bv: 12, dv: 4, style: 'house', floors: 3, yard: 'garden' },
  'the farmhouse': { U: 40, V: 34, yard: 'farm' },
  'the barn': { U: 36, V: 32, yard: 'barn' },
  'the granary': { U: 32, V: 26, bu: 18, bv: 12, dv: 7, style: 'barn', floors: 2, yard: 'silos' },
  'the orchard': { U: 40, V: 34, yard: 'orchard' },
  'the warehouse': { U: 48, V: 36, bu: 36, bv: 20, dv: 9, style: 'hall', floors: 2, yard: 'works' },
  'the depot': { U: 44, V: 36, bu: 30, bv: 16, dv: 12, style: 'hall', floors: 1, yard: 'works' },
  'the workshop': { U: 34, V: 30, bu: 22, bv: 15, dv: 8, style: 'hall', floors: 1, yard: 'works' },
  'the silo': { U: 32, V: 28, bu: 11, bv: 11, dv: 9, style: 'house', floors: 4, yard: 'silos' },
  'the plant office': { U: 36, V: 28, bu: 26, bv: 12, dv: 7, style: 'corridor', floors: 3, yard: 'carpark' },
  'the cinema': { U: 34, V: 32, bu: 24, bv: 20, dv: 3, style: 'cinema', floors: 2, yard: 'carpark' },
  'the bank': { U: 30, V: 28, bu: 19, bv: 15, dv: 3, style: 'corridor', floors: 3, yard: 'plaza' },
  'the tower block': { U: 34, V: 30, bu: 24, bv: 14, dv: 5, style: 'corridor', floors: 8, yard: 'lawn' },
  'the market': { U: 36, V: 32, bu: 26, bv: 15, dv: 10, style: 'hall', floors: 1, yard: 'plaza' },
  'the station': { U: 44, V: 28, bu: 36, bv: 13, dv: 7, style: 'corridor', floors: 2, yard: 'plaza' },
  'the control tower': { U: 22, V: 20, bu: 10, bv: 10, dv: 4, style: 'house', floors: 5, yard: 'guard' },
  'the hangar': { U: 34, V: 28, bu: 26, bv: 19, dv: 6, style: 'hall', floors: 2, yard: 'guard' },
  'the terminal': { U: 42, V: 24, bu: 34, bv: 12, dv: 6, style: 'corridor', floors: 2, yard: 'carpark' },
  'the fuel dump': { U: 32, V: 26, yard: 'fuel' },
  'the radar hut': { U: 24, V: 22, bu: 9, bv: 8, dv: 8, style: 'house', floors: 1, yard: 'guard' },
  // Only on the larger fields, where three landmarks do not go round.
  'the hospital': { U: 46, V: 34, bu: 36, bv: 14, dv: 7, style: 'corridor', floors: 4, yard: 'carpark' },
  'the town hall': { U: 36, V: 30, bu: 24, bv: 14, dv: 7, style: 'corridor', floors: 3, yard: 'plaza' },
  'the police station': { U: 32, V: 28, bu: 20, bv: 13, dv: 5, style: 'corridor', floors: 3, yard: 'guard' },
  'the inn': { U: 26, V: 26, bu: 17, bv: 11, dv: 3, style: 'shop', floors: 2, yard: 'garden' },
  'the chapel': { U: 28, V: 22, bu: 17, bv: 9, dv: 5, style: 'church', floors: 2, yard: 'churchyard' },
  'the dairy': { U: 36, V: 30, bu: 24, bv: 13, dv: 8, style: 'hall', floors: 1, yard: 'works' },
  'the sawmill': { U: 40, V: 32, bu: 26, bv: 13, dv: 9, style: 'hall', floors: 1, yard: 'works' },
  'the power station': { U: 48, V: 38, bu: 32, bv: 18, dv: 9, style: 'hall', floors: 3, yard: 'silos' },
  'the foundry': { U: 46, V: 36, bu: 32, bv: 18, dv: 8, style: 'hall', floors: 2, yard: 'works' },
  'the brewery': { U: 38, V: 32, bu: 22, bv: 14, dv: 7, style: 'corridor', floors: 3, yard: 'silos' },
  'the barracks': { U: 40, V: 26, bu: 32, bv: 11, dv: 6, style: 'corridor', floors: 2, yard: 'lawn' },
  'the motor pool': { U: 42, V: 32, bu: 28, bv: 13, dv: 11, style: 'hall', floors: 1, yard: 'works' },
  'the fire station': { U: 30, V: 26, bu: 18, bv: 13, dv: 7, style: 'hall', floors: 2, yard: 'guard' },
};
const MORE = {
  urban: ['the hospital', 'the town hall', 'the police station', 'the school', 'the church'], village: ['the inn', 'the barn', 'the granary', 'the workshop'],
  industrial: ['the power station', 'the foundry', 'the brewery'], farmland: ['the mill', 'the chapel', 'the dairy', 'the sawmill'], airfield: ['the barracks', 'the motor pool', 'the fire station'],
};

const OPEN = new Set(['village', 'farmland', 'airfield']), LINES = { temperate: ['belt', 'lane'], arid: ['belt'], boreal: ['belt'] }; // where an attacker would come in over bare fields, and what grows there instead
const THEME = {
  temperate: { hedge: T.HEDGE, wall: T.LOWWALL, bush: 0.004, tree: 0.0016, rock: 0, woods: 3, gap: 3,
    fields: ['crops', 'crops', 'crops', 'pasture', 'pasture', 'plough', 'meadow', 'orchard'], cuts: ['hedge', 'hedge', 'hedge', 'hedge', 'track', 'ditch', 'trees', 'fence'] },
  arid: { hedge: T.LOWWALL, wall: T.LOWWALL, bush: 0.006, tree: 0.0008, rock: 0.003, woods: 1, gap: 5,
    fields: ['dry', 'dry', 'dry', 'scrub', 'scrub', 'crops', 'plough', 'orchard'], cuts: ['wall', 'wall', 'ditch', 'ditch', 'track', 'none', 'none', 'fence'] },
  boreal: { hedge: T.FENCE, wall: T.LOWWALL, bush: 0.006, tree: 0.006, rock: 0.002, woods: 5, gap: 3,
    fields: ['pasture', 'pasture', 'meadow', 'meadow', 'crops', 'plough', 'wood', 'wood'], cuts: ['trees', 'trees', 'fence', 'fence', 'wall', 'ditch', 'track', 'none'] },
};

class Gen {
  constructor(spec, attempt) {
    const kind = LANDMARKS[spec.kind] ? spec.kind : 'village', biome = THEME[spec.biome] ? spec.biome : 'temperate';
    const map = this.map = new BattleMap(W, H);
    map.kind = kind; map.biome = biome; map.seed = spec.seed ?? 1; map.name = spec.name || '';
    map.features = []; map.places = []; map.exits = [];
    this.kind = kind; this.biome = biome; this.theme = THEME[biome];
    this.rng = new RNG(hashSeed(map.seed, kind, biome, attempt ? `map${attempt}` : 'map'));
    this.t = map.tiles; this.use = new Uint8Array(W * H); this.salt = this.rng.int(1, 1e9);
    this.keyed = false; this.attacker = spec.attacker === 'red' ? 'red' : 'blue'; this.defender = this.attacker === 'blue' ? 'red' : 'blue';
    const entry = { blue: 'west', red: 'east', ...(spec.entry || {}) };
    if (entry.blue === entry.red) entry[this.defender] = OPPOSITE[entry.blue];
    this.from = entry[this.attacker]; this.to = entry[this.defender];
    this.links = (spec.links || []).filter(l => ZONES[l.edge]);
    this.roads = []; this.names = []; this.bridges = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) this.t[y * W + x] = this.earth(x, y);
  }

  // ------------------------------------------------------------ tiles
  earth(x, y) { // bare land before anyone built on it
    const n = noise2(x / 23, y / 23, this.salt) * 0.65 + noise2(x / 7, y / 7, this.salt + 1) * 0.35;
    if (this.biome === 'arid') return n < 0.36 ? T.DIRT : n > 0.72 ? T.GRASS : T.SAND;
    return n > (this.biome === 'boreal' ? 0.74 : 0.8) ? T.DIRT : T.GRASS;
  }
  in(x, y) { return x >= 0 && y >= 0 && x < W && y < H; }
  put(x, y, tile, use) { if (!this.in(x, y)) return; const i = y * W + x; this.t[i] = tile; if (use !== undefined) this.use[i] = use; }
  soft(x, y, tile) { // decoration: never on roads, paths, buildings or water
    if (!this.in(x, y)) return false; const i = y * W + x;
    if (this.use[i] > YARD) return false; this.t[i] = tile; return true;
  }
  fill(r, tile, use) { for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) this.put(x, y, tile, use); }
  softFill(r, tile, use) {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (this.soft(x, y, tile) && use !== undefined) this.use[y * W + x] = use;
  }
  ground(r, use = YARD) { // plain earth, as in a yard
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (this.soft(x, y, this.earth(x, y))) this.use[y * W + x] = use;
  }
  isFree(r, m = 0) {
    if (r.x - m < 1 || r.y - m < 1 || r.x + r.w + m > W - 1 || r.y + r.h + m > H - 1) return false;
    for (let y = r.y - m; y < r.y + r.h + m; y++) for (let x = r.x - m; x < r.x + r.w + m; x++) if (this.use[y * W + x] !== FREE) return false;
    return true;
  }
  sync() { this.map.version++; } // tell path.js that tiles were written directly
  // Metres to the nearest tile taken for one of these uses, for every tile.
  distance(...uses) { const near = new Uint8Array(256); for (const u of uses) near[u] = 1; return this.spread(this.use, near); }
  spread(src, near) { // near[v] = 1: tiles with value v are the sources
    const d = new Float32Array(W * H), D = 1.414, F32 = Math.fround;
    for (let i = 0; i < d.length; i++) d[i] = near[src[i]] ? 0 : 999;
    for (let y = 0, i = 0; y < H; y++) { // from the top left, then back from the bottom right; `beside` is the tile just done, p, q and r the three in the row before
      let beside = 999, p = 999, q = y ? d[i - W] : 999, r;
      for (let x = 0; x < W; x++, i++, p = q, q = r) {
        r = y && x < W - 1 ? d[i - W + 1] : 999; let v = d[i]; if (v === 0) { beside = 0; continue; }
        if (beside + 1 < v) v = beside + 1; if (q + 1 < v) v = q + 1; if (p + D < v) v = p + D; if (r + D < v) v = r + D;
        d[i] = beside = F32(v);
      }
    }
    for (let y = H - 1, i = W * H - 1; y >= 0; y--) {
      const under = y < H - 1; let beside = 999, p = 999, q = under ? d[i + W] : 999, r;
      for (let x = W - 1; x >= 0; x--, i--, p = q, q = r) {
        r = under && x > 0 ? d[i + W - 1] : 999; let v = d[i]; if (v === 0) { beside = 0; continue; }
        if (beside + 1 < v) v = beside + 1; if (q + 1 < v) v = q + 1; if (p + D < v) v = p + D; if (r + D < v) v = r + D;
        d[i] = beside = F32(v);
      }
    }
    return d;
  }

  // ------------------------------------------------------------ roads
  road(pts, width, { tile = T.ROAD, walk = 0, bend = true, flat = false, cls = 'street' } = {}) { // flat: square ends
    const line = bend ? chaikin(pts) : pts, r = width / 2, R = r + walk, { use, t } = this;
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < line.length - 1; i++) {
      const [ax, ay] = line[i], [bx, by] = line[i + 1], m = R + 2;
      for (let y = Math.max(0, floor(Math.min(ay, by) - m)); y <= Math.min(H - 1, Math.max(ay, by) + m); y++)
        for (let x = Math.max(0, floor(Math.min(ax, bx) - m)); x <= Math.min(W - 1, Math.max(ax, bx) + m); x++) {
          const d = segDist(x + 0.5, y + 0.5, ax, ay, bx, by); if (d > R + 1) continue;
          if (flat) { const q = (x + 0.5 - ax) * (bx - ax) + (y + 0.5 - ay) * (by - ay); if (q < 0 || q > (bx - ax) ** 2 + (by - ay) ** 2) continue; }
          const k = y * W + x, u = use[k];
          if (pass === 0) {
            if (u === WATER) { // bridge deck with a parapet on both sides
              if (d <= R) { t[k] = T.BRIDGE; use[k] = ROAD; } else { t[k] = T.LOWWALL; use[k] = BUILD; }
            } else if (d <= R && d > r && u !== ROAD && u !== BUILD) { t[k] = T.PAVEMENT; use[k] = WALK; }
          } else if (d <= r) {
            if (t[k] === T.BRIDGE || (u === BUILD && t[k] !== T.LOWWALL)) continue;
            if (u === ROAD && (tile === T.DIRT || t[k] === T.CONCRETE)) continue; // a track does not cover tarmac
            t[k] = tile; use[k] = ROAD;
          }
        }
    }
    this.roads.push({ line, width, walk, cls, tile }); return line;
  }
  exit(edge, pos, width, link) {
    const e = { edge, pos: round(pos), width };
    if (link?.territoryId !== undefined) e.territoryId = link.territoryId; else if (!link) e.minor = true;
    this.map.exits.push(e); return e;
  }
  edgePoint(edge, pos, depth = -3) {
    return edge === 'west' ? [depth, pos] : edge === 'east' ? [W - depth, pos] : edge === 'north' ? [pos, depth] : [pos, H - depth];
  }
  // The exits this map must have: one per link, one for each side's entry, and enough for a road right through.
  wantedExits() {
    const want = this.links.map(l => ({ edge: l.edge, link: l })), has = e => want.some(w => w.edge === e);
    for (const e of [this.from, this.to]) if (!has(e)) want.push({ edge: e, link: {} });
    if (!(has('west') && has('east')) && !(has('north') && has('south'))) want.push({ edge: OPPOSITE[this.from], link: {} });
    return want;
  }
  // Cuts a track along the cheapest way from a to b, going round buildings (and over water only when told to).
  carve(ax, ay, bx, by, width = 6, { tile = T.DIRT, bridge = false, cls = 'track' } = {}) {
    const scratch = this.scratch ||= new BattleMap(W, H); // the same one every time: path.js then only looks at what has changed
    for (let i = 0; i < this.t.length; i++) {
      const u = this.use[i];
      scratch.tiles[i] = u === ROAD ? T.ROAD : u === WATER ? (bridge ? T.HEDGE : T.WALL) : u === BUILD ? T.WALL : u === YARD || u === KEEP ? T.CROPS : T.GRASS;
    }
    scratch.version++; const path = findPath(scratch, ax, ay, bx, by, { mode: 'veh', width: Math.min(width, 5) }); if (!path) return false;
    const pts = [[ax, ay], ...path.map(p => [p.x, p.y])], r = width / 2;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      for (let y = floor(Math.min(y0, y1) - r); y <= Math.max(y0, y1) + r; y++) for (let x = floor(Math.min(x0, x1) - r); x <= Math.max(x0, x1) + r; x++) {
        if (!this.in(x, y) || segDist(x + 0.5, y + 0.5, x0, y0, x1, y1) > r) continue;
        const k = y * W + x, u = this.use[k];
        if (u === WATER) { this.t[k] = T.BRIDGE; this.use[k] = ROAD; }
        else if (u === ROAD || u === WALK) { if (!(TILES[this.t[k]].veh < Infinity)) this.t[k] = u === WALK ? T.PAVEMENT : tile; }
        else if (u !== BUILD) { this.t[k] = tile; this.use[k] = ROAD; }
      }
    }
    this.roads.push({ line: pts, width, walk: 0, cls });
    const end = path.at(-1); return far(end.x, end.y, bx, by) < 6;
  }
  // A lane from a spot to the nearest road, straight along one axis when that works.
  lane(x, y, width = 6, tile = T.ROAD) {
    let best = null;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (let k = 0; k < 130; k++) {
      const px = floor(x) + dx * k, py = floor(y) + dy * k; if (!this.in(px, py)) break;
      const u = this.use[py * W + px]; if (u === WATER || u === BUILD) break;
      if (u === ROAD) { if (!best || k < best.k) best = { k, px, py, dx, dy }; break; }
    }
    if (!best) return false;
    if (best.k > 3) this.road([[x, y], [best.px + best.dx * 5, best.py + best.dy * 5]], width, { tile, bend: false, flat: true, cls: 'lane' });
    return true;
  }

  // ------------------------------------------------------------ water
  // Rivers run between the zones, never through them. Returns the axis they run along.
  river(kind) {
    const rng = this.rng, wadi = kind === 'wadi', canal = kind === 'canal';
    const vert = this.water?.vert ?? rng.chance(0.55), low = rng.chance(0.5), L = vert ? H : W, B = vert ? W : H;
    const Z = vert ? ZONES.north.x : ZONES.west.y, base = BIG ? round((DEEP + Z) / 2) : vert ? 50 : 37; // between the corner of one zone and the start of the next
    const bulge = canal ? 0 : BIG ? rng.range(0.03, vert ? 0.24 : 0.2) * B : vert ? rng.range(4, 30) : rng.range(9, 24), width = canal ? big(10, 12) : rng.range(8, 11) * big(1, 1.15);
    const s1 = this.salt + 7, pts = [], mid = s => {
      if (canal) return BIG ? base : vert ? 50 : 41; // whole metres, the blocks are laid out from here
      const k = Math.sin(Math.PI * clamp(s / L, 0, 1)); return base + bulge * (BIG ? k * k : k) + (noise2(s / 34, 3, s1) - 0.5) * 22 * k * k; // out of the zones first, then into the field
    };
    for (let s = -6; s <= L + 6; s += 6) { const m = mid(s), b = low ? m : B - m; pts.push(vert ? [b, s] : [s, b]); }
    const near = new Map(), half = width / 2; // distance to the middle of the stream, for the tiles close to it
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], r = half + 2;
      for (let y = Math.max(0, floor(Math.min(ay, by) - r)); y <= Math.min(H - 1, Math.max(ay, by) + r); y++)
        for (let x = Math.max(0, floor(Math.min(ax, bx) - r)); x <= Math.min(W - 1, Math.max(ax, bx) + r); x++) {
          const k = y * W + x, d = segDist(x + 0.5, y + 0.5, ax, ay, bx, by); if (d < (near.get(k) ?? r) && !inZone(x, y, 1)) near.set(k, d);
        }
    }
    for (const [k, d] of near) {
      if (!wadi) { if (d <= half) { this.t[k] = T.WATER; this.use[k] = WATER; } continue; }
      if (d > half + 1.2) continue; // dry river bed: stony banks, sand and scrub in the middle
      const h = hash2(k % W, (k / W) | 0, this.salt); this.use[k] = WADI;
      this.t[k] = d > half ? (h < 0.5 ? T.RUBBLE : T.DIRT) : h < 0.035 ? T.BUSH : h < 0.05 ? T.RUBBLE : h < 0.12 ? T.DIRT : T.SAND;
    }
    this.water = { kind, vert, pts, width, wadi };
    this.map.features.push({ type: kind, pts, width });
    return this.water;
  }
  // Too few bridges make a map a queue. Adds tracks over the river until it can be crossed in three places, more on a larger field.
  crossings(tile = T.DIRT, total = F.goals) {
    const w = this.water; if (!w || w.wadi) return;
    const L = w.vert ? H : W, taken = [];
    for (let i = 0; i < w.pts.length; i++) {
      const [x, y] = w.pts[i], px = clamp(floor(x), 0, W - 1), py = clamp(floor(y), 0, H - 1);
      if (this.use[py * W + px] === ROAD) taken.push(w.vert ? y : x);
    }
    const groups = taken.filter((s, i) => !i || s - taken[i - 1] > 8); let have = groups.length;
    const all = [...groups], spots = []; for (let s = 30; s <= L - 30; s += 4) spots.push(s);
    // In a town only a street that already ends at the quay is worth a bridge.
    const c = w.vert ? w.pts[0][0] : w.pts[0][1], streets = (this.streets || []).filter(s => s.inner && s.vert !== w.vert && s.pos > 14 && s.pos < L - 14 && Math.min(Math.abs(s.a - c), Math.abs(s.b - c)) < w.width / 2 + 8).map(s => s.pos);
    for (let guard = 0; have < total && guard < 3 + total; guard++) {
      let best = 0, score = -Infinity; // the spot furthest from every other crossing
      for (const s of streets.length ? streets : spots) { const d = Math.min(60, ...all.map(a => Math.abs(a - s))) - Math.abs(s - L / 2) * 0.12 + this.rng.next() * 6; if (d > score) { score = d; best = s; } }
      if (all.some(a => Math.abs(a - best) < 14)) break;
      const p = [...w.pts[clamp(round((best + 6) / 6), 1, w.pts.length - 2)]], reach = w.width / 2 + 9; if (streets.length) p[w.vert ? 1 : 0] = best;
      this.road(w.vert ? [[p[0] - reach, p[1]], [p[0] + reach, p[1]]] : [[p[0], p[1] - reach], [p[0], p[1] + reach]], 6, { tile, bend: false, flat: true, cls: 'track' });
      all.push(best); have++;
    }
    const at = (x, y) => this.use[clamp(floor(y), 0, H - 1) * W + clamp(floor(x), 0, W - 1)] === ROAD;
    let run = null; // one name per bridge
    for (const [x, y] of w.pts) { if (at(x, y)) { if (!run) this.bridges.push(run = [x, y]); } else run = null; }
  }

  // ------------------------------------------------------------ objectives
  // Where the objectives should roughly be: spread out, from the middle of the field towards the defender.
  slots(avoid = () => false) {
    const A = ZONES[this.from], D = ZONES[this.to], out = [], clear = big(44, 76), wide = 95 * K;
    for (const want of F.goals === 5 ? [0.58, 0.4, 0.8, 0.5, 0.69] : F.goals === 4 ? [0.58, 0.42, 0.78, 0.62] : [0.6, 0.47, 0.76]) {
      let best = null, bs = -Infinity;
      for (let min = 54 * K; !best && min > 20; min -= 10) for (let y = 48; y <= H - 48; y += 6) for (let x = 48; x <= W - 48; x += 6) {
        if (avoid(x, y)) continue;
        const a = rectDist(A, x, y), d = rectDist(D, x, y); if (a < clear || d < 12) continue;
        let s = -3.4 * Math.abs(a / (a + d) - want) + this.rng.next() * 0.4, ok = true;
        for (const o of out) { const q = far(o.x, o.y, x, y); if (q < min) { ok = false; break; } s += Math.min(q, wide) / wide * 0.7; }
        if (ok && s > bs) { bs = s; best = { x, y }; }
      }
      out.push(best || { x: W / 2, y: H / 2 });
    }
    return out; // [middle, attacker's side, defender's side, and what a larger field has room for]
  }
  somewhere() { // a random spot on the defender's half of the field, for landmarks that are not tied to a slot
    const A = ZONES[this.from], D = ZONES[this.to]; let p = { x: W / 2, y: H / 2 };
    for (let k = 0; k < 40; k++) {
      p = { x: round(this.rng.range(58, W - 58)), y: round(this.rng.range(50, H - 50)) }; const a = rectDist(A, p.x, p.y), f = a / (a + rectDist(D, p.x, p.y));
      if (f > 0.45 && a > 44 && this.names.every(q => far(q.x, q.y, p.x, p.y) > 40)) break;
    }
    return p;
  }
  // The largest gap in what has been built so far. The next landmark goes there, so that no quarter of a larger field stays bare.
  emptiest() {
    const A = ZONES[this.from], built = [...this.names, ...this.map.buildings.map(b => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 }))]; let best = { x: W / 2, y: H / 2 }, bs = -Infinity;
    for (let y = 46; y <= H - 46; y += 8) for (let x = 50; x <= W - 50; x += 8) {
      if (this.use[y * W + x] !== FREE || inZone(x, y, 14) || rectDist(A, x, y) < 62) continue;
      let d = 110; for (const q of built) d = Math.min(d, far(q.x, q.y, x, y)); d += this.rng.next() * 10; if (d > bs) { bs = d; best = { x, y }; }
    }
    return best;
  }
  // Deals the kinds of plot like cards, so that a whole quarter never turns out the same by chance.
  deck(cards) { let left = []; return () => { if (!left.length) left = this.rng.shuffle([...cards]); return left.pop(); }; }
  place(name, x, y, r) { this.names.push({ name, x, y, r: clamp(r, 9, 14), key: this.keyed }); } // key: built on one of the slots
  // Picks the best landmarks, three on a small field. Returns false when even those are bunched up or too close to the attacker.
  chooseObjectives() {
    const n = F.goals, sum = l => l.reduce((v, q) => v + q, 0);
    for (const name of this.landmarks) if (this.names.length < n && !this.names.some(p => p.name === name)) { const p = this.somewhere(); this.place(name, p.x, p.y, 11); }
    const A = ZONES[this.from], D = ZONES[this.to], c = this.names, front = big(36, 74), deep = big(0.38, 0.33), apart = big(40, 58), enough = 75 * K; let best = null, bs = -Infinity, fair = false;
    const part = c.map(p => { const a = rectDist(A, p.x, p.y), d = rectDist(D, p.x, p.y); return { f: a / (a + d + 1e-6), a, d }; });
    const gap = c.map(p => c.map(q => far(p.x, p.y, q.x, q.y)));
    const judge = set => {
      let near = Infinity; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) near = Math.min(near, gap[set[i]][set[j]]);
      const f = set.map(q => part[q].f), mean = sum(f) / n; let s = Math.min(near, enough) / enough * 1.6 - Math.abs(mean - 0.62) * 4; if (near < apart) s -= 3;
      for (const q of set) { if (c[q].key) s += 0.35; if (Math.min(c[q].x, W - c[q].x, c[q].y, H - c[q].y) < 40) s -= 1.2; if (part[q].f < deep) s -= 1.5; if (part[q].a < front) s -= 2; if (part[q].d < 4) s -= 1; }
      if (BIG) s += Math.min(0.4, Math.max(...f) - Math.min(...f)) * 2; // spread over the depth, so that the fight moves on
      if (s > bs) { bs = s; best = [...set]; fair = near >= big(38, 50) && mean >= 0.44 && set.every(q => part[q].a >= big(28, 62)); }
    };
    const pick = (set, from) => { if (set.length === n) { judge(set); return; } for (let i = from; i < c.length; i++) pick([...set, i], i + 1); };
    pick([], 0);
    this.map.objectives = best.map(i => c[i]).sort((p, q) => rectDist(A, p.x, p.y) - rectDist(A, q.x, q.y))
      .map((p, i) => ({ id: `o${i + 1}`, name: p.name, x: p.x, y: p.y, r: p.r }));
    return fair;
  }
  get landmarks() { return BIG ? [...LANDMARKS[this.kind], ...MORE[this.kind]] : LANDMARKS[this.kind]; }

  // ------------------------------------------------------------ buildings
  build(r, { style = 'house', front = 's', name = null, floors = 1, back = true, path = T.PAVEMENT } = {}) {
    const { map, rng } = this, id = map.buildings.length;
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      const edge = x === r.x || y === r.y || x === r.x + r.w - 1 || y === r.y + r.h - 1;
      this.put(x, y, edge ? T.WALL : T.FLOOR, BUILD); map.building[y * W + x] = id;
    }
    const b = { id, x: r.x, y: r.y, w: r.w, h: r.h, name, floors, roof: rng.int(0, 9999), style }; map.buildings.push(b);
    const i = inset(r, 1), f = frame(i, front);
    if (style === 'house' || style === 'shop') this.rooms(i, style === 'shop' ? 46 : 30);
    else if (style === 'corridor') this.corridor(i);
    else if (style === 'hall') {
      for (let v = 4; v < f.V - 3; v += 7) for (let u = 4; u < f.U - 3; u += 8) this.put(...f.at(u, v), T.WALL); // pillars
      for (let k = rng.int(2, 4); k > 0; k--) { // machines and pallets to fight around
        const u = rng.int(2, f.U - 6), v = rng.int(3, f.V - 4), n = rng.int(2, 4);
        for (let q = 0; q < n; q++) { const [x, y] = f.at(u + q, v); if (this.t[y * W + x] === T.FLOOR) this.put(x, y, T.LOWWALL); }
      }
      if (f.U > 20 && f.V > 11) this.office(f);
    } else if (style === 'church' || style === 'cinema') this.pews(i, style === 'church');
    else if (style === 'barn') for (let v = 3; v < f.V - 2; v += 4) for (const u of [0, 1, 2, f.U - 3, f.U - 2, f.U - 1]) this.put(...f.at(u, v), T.LOWWALL); // stalls
    // Ways in and out.
    const big = style === 'hall' || style === 'barn', o = { path, width: big ? 4 : style === 'church' || style === 'cinema' || style === 'corridor' ? 2 : 1 };
    this.door(b, front, rng.range(0.35, 0.65), o);
    if (back && Math.min(r.w, r.h) > 5) this.door(b, frame(r, front).back, rng.range(0.25, 0.75), { path, width: big ? 2 : 1 });
    if (r.w * r.h > 330) for (const s of ['n', 'e', 's', 'w']) if (s !== front && s !== frame(r, front).back) this.door(b, s, rng.range(0.3, 0.7), { path, width: 1 });
    if (style !== 'shed') for (const s of ['n', 'e', 's', 'w']) this.windows(b, s, style === 'shop' && s === front ? 2 : big ? 5 : style === 'church' ? 4 : 3);
    return b;
  }
  // Splits a floor into rooms. A new wall never ends on a door, so every room stays reachable.
  rooms(r, max) {
    const rng = this.rng; if (r.w * r.h <= max) return;
    const vert = r.w === r.h ? rng.chance(0.5) : r.w > r.h, L = vert ? r.w : r.h, S = vert ? r.h : r.w; if (L < 7) return;
    const isDoor = (x, y) => this.t[y * W + x] === T.DOOR;
    for (let tries = 0; tries < 6; tries++) {
      const p = clamp(round(L * rng.range(0.35, 0.65)), 3, L - 4);
      if (vert ? isDoor(r.x + p, r.y - 1) || isDoor(r.x + p, r.y + S) : isDoor(r.x - 1, r.y + p) || isDoor(r.x + S, r.y + p)) continue;
      const q = rng.int(0, S - 1);
      for (let k = 0; k < S; k++) this.put(vert ? r.x + p : r.x + k, vert ? r.y + k : r.y + p, k === q ? T.DOOR : T.WALL);
      this.rooms(vert ? { x: r.x, y: r.y, w: p, h: S } : { x: r.x, y: r.y, w: S, h: p }, max);
      this.rooms(vert ? { x: r.x + p + 1, y: r.y, w: L - p - 1, h: S } : { x: r.x, y: r.y + p + 1, w: S, h: L - p - 1 }, max);
      return;
    }
  }
  corridor(r) { // offices, schools, flats: a passage down the middle with rooms on both sides
    const f = frame(r, r.w >= r.h ? 'n' : 'w'), rng = this.rng, c = floor(f.V / 2) - 1; if (c < 3) return this.rooms(r, 34);
    for (const [wall, v0, v1] of [[c - 1, 0, c - 2], [c + 2, c + 3, f.V - 1]]) {
      if (v1 - v0 < 1) continue;
      for (let u = 0; u < f.U; u++) this.put(...f.at(u, wall), T.WALL);
      for (let u = 0; u < f.U;) {
        let n = rng.int(4, 7); if (f.U - u - n < 5) n = f.U - u;
        this.put(...f.at(u + rng.int(0, n - 1 - (u + n < f.U ? 1 : 0)), wall), T.DOOR);
        if (u + n < f.U) for (let v = v0; v <= v1; v++) this.put(...f.at(u + n - 1, v), T.WALL);
        u += n;
      }
    }
  }
  office(f) { // a corner office inside a hall
    const u0 = this.rng.chance(0.5) ? 0 : f.U - 6, v0 = f.V - 5;
    for (let u = u0; u < u0 + 6; u++) for (let v = v0; v < f.V; v++) {
      const wall = v === v0 || (u0 ? u === u0 : u === u0 + 5); this.put(...f.at(u, v), wall ? T.WALL : T.FLOOR);
    }
    this.put(...f.at(u0 ? u0 + 3 : u0 + 2, v0), T.DOOR);
  }
  pews(r, church) { // a porch or lobby, then rows of seats with an aisle
    const f = frame(r, r.w >= r.h ? 'n' : 'w'), flip = this.rng.chance(0.5), at = (u, v) => f.at(flip ? f.U - 1 - u : u, v), mid = floor(f.V / 2);
    for (let v = 0; v < f.V; v++) this.put(...at(5, v), v === mid || v === mid - 1 ? T.DOOR : T.WALL);
    for (let u = 8; u < f.U - (church ? 5 : 3); u += church ? 2 : 3) for (let v = 1; v < f.V - 1; v++) if (Math.abs(v - mid + 0.5) > 1.2) this.put(...at(u, v), T.LOWWALL);
  }
  side(b, s) { // the outer wall on one side: position k along it, and the way out
    const h = s === 'n' || s === 's', out = { n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0] }[s];
    return { n: h ? b.w : b.h, out, at: k => (h ? [b.x + k, s === 'n' ? b.y : b.y + b.h - 1] : [s === 'w' ? b.x : b.x + b.w - 1, b.y + k]) };
  }
  canOpen(b, S, k) { // floor on the inside and open air on the outside
    const [x, y] = S.at(k), [ox, oy] = S.out, a = (y - oy) * W + x - ox;
    if (this.t[a] !== T.FLOOR || !this.in(x + ox, y + oy)) return false;
    const u = this.use[(y + oy) * W + x + ox]; return u !== BUILD && u !== WATER;
  }
  door(b, s, where, { width = 1, path = T.PAVEMENT } = {}) {
    const S = this.side(b, s), want = round(S.n * where - width / 2); let best = -1;
    for (; width > 0 && best < 0; width--) for (let k = 1; k + width < S.n; k++) {
      let ok = best < 0 || Math.abs(k - want) < Math.abs(best - want);
      for (let q = 0; ok && q < width; q++) ok = this.canOpen(b, S, k + q);
      if (ok) best = k;
    }
    if (best < 0) return false; width++; // the loop steps once past the width that fitted
    for (let q = 0; q < width; q++) {
      const [x, y] = S.at(best + q); this.put(x, y, T.DOOR);
      for (let d = 1; d <= 9; d++) { // a clear path out to the street, or two steps into the yard
        const px = x + S.out[0] * d, py = y + S.out[1] * d; if (!this.in(px, py)) break;
        const u = this.use[py * W + px]; if (u > KEEP) break;
        if (d > 2 && !this.streetWithin(px, py, S.out, 9 - d)) break;
        this.put(px, py, path, KEEP);
      }
    }
    return true;
  }
  streetWithin(x, y, [dx, dy], n) {
    for (let k = 0; k <= n; k++) { const px = x + dx * k, py = y + dy * k; if (!this.in(px, py)) return false; const u = this.use[py * W + px]; if (u === ROAD || u === WALK) return true; if (u > KEEP) return false; }
    return false;
  }
  windows(b, s, gap) {
    const S = this.side(b, s), start = 1 + ((S.n - 3) % gap >> 1);
    for (let k = Math.max(1, start), last = -9; k < S.n - 1; k++) {
      const [x, y] = S.at(k); if (this.t[y * W + x] !== T.WALL || k - last < gap) continue;
      const door = q => { const [a, c] = S.at(q); return this.t[c * W + a] === T.DOOR; };
      if (door(k - 1) || door(k + 1) || !this.canOpen(b, S, k)) continue;
      this.put(x, y, T.WINDOW); last = k;
    }
  }
  ruin(r) { // the shell of a building: open to the sky, so it is not a building any more
    const rng = this.rng, cx = r.x + rng.int(0, r.w), cy = r.y + rng.int(0, r.h), R = Math.max(r.w, r.h) * 0.75;
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      const edge = x === r.x || y === r.y || x === r.x + r.w - 1 || y === r.y + r.h - 1, near = far(x, y, cx, cy) < R * rng.range(0.7, 1.2);
      this.put(x, y, edge ? (near ? (rng.chance(0.7) ? T.RUBBLE : T.DIRT) : rng.chance(0.14) ? T.BREACH : T.WALL) : rng.chance(near ? 0.5 : 0.16) ? T.RUBBLE : T.DIRT, YARD);
    }
    for (let k = 0; k < 14; k++) this.soft(cx + rng.int(-4, 4), cy + rng.int(-4, 4), T.RUBBLE);
  }

  // ------------------------------------------------------------ small things
  ring(r, tile, { gates = [], skip = '' } = {}) { // a wall, hedge or fence round a plot. gates: [{ side, at 0..1, len }]
    for (const s of ['n', 'e', 's', 'w']) {
      if (skip.includes(s)) continue;
      const S = this.side(r, s), g = gates.filter(q => q.side === s).map(q => { const a = round(clamp(S.n * q.at - q.len / 2, 1, Math.max(1, S.n - q.len - 1))); return [a, a + q.len]; });
      for (let k = 0; k < S.n; k++) {
        const [x, y] = S.at(k);
        if (!g.some(([a, b]) => k >= a && k < b)) { this.soft(x, y, tile); continue; }
        for (let d = -2; d <= 2; d++) { const px = x + S.out[0] * d, py = y + S.out[1] * d; if (this.in(px, py) && this.use[py * W + px] <= YARD) this.put(px, py, this.yardPath, KEEP); }
      }
    }
  }
  get yardPath() { return this.kind === 'urban' || this.kind === 'industrial' || this.kind === 'airfield' ? T.CONCRETE : T.DIRT; }
  crater(x, y, r) {
    for (let j = floor(-r - 1); j <= r + 1; j++) for (let i = floor(-r - 1); i <= r + 1; i++) {
      const d = sqrt(i * i + j * j) + (hash2(x + i, y + j, this.salt) - 0.5) * 0.9, px = x + i, py = y + j;
      if (!this.in(px, py)) continue; const k = py * W + px;
      if (this.use[k] === BUILD || this.use[k] === WATER || TILES[this.t[k]].solid || this.t[k] === T.BRIDGE) continue;
      if (d <= r) this.t[k] = T.CRATER; else if (d <= r + 0.8 && this.use[k] <= YARD) this.t[k] = T.DIRT;
    }
  }
  disc(x, y, r, tile, use = BUILD) {
    for (let j = -Math.ceil(r); j <= r; j++) for (let i = -Math.ceil(r); i <= r; i++) if (i * i + j * j <= r * r + 0.5) this.put(x + i, y + j, tile, use);
  }
  box(x, y, w, h, tile) { // a solid object (container, wreck) on open ground, only when the whole spot is clear
    for (let j = -1; j <= h; j++) for (let i = -1; i <= w; i++) {
      if (!this.in(x + i, y + j)) return false; const k = (y + j) * W + x + i, body = i >= 0 && j >= 0 && i < w && j < h;
      if (body ? this.use[k] === BUILD || this.use[k] === WATER || this.use[k] === KEEP || TILES[this.t[k]].inf > 2 : this.t[k] === T.DOOR) return false;
    }
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.put(x + i, y + j, tile);
    return true;
  }
  nest(x, y, dx, dy) { // a sandbag position facing dx,dy
    const h = Math.abs(dy) >= Math.abs(dx), s = Math.sign(h ? dy : dx) || 1;
    for (let k = -2; k <= 2; k++) this.bag(h ? x + k : x + s, h ? y + s : y + k);
    for (const k of [-2, 2]) this.bag(h ? x + k : x, h ? y : y + k);
  }
  bag(x, y) {
    if (!this.in(x, y)) return; const i = y * W + x, u = this.use[i];
    if (u === FREE || u === YARD || u === WALK || u === WOOD || (u === ROAD && this.t[i] === T.CONCRETE)) if (TILES[this.t[i]].inf < 3) this.t[i] = T.SANDBAG;
  }
  tree(x, y) { return this.soft(x, y, T.TREE); }
  treeAt(x, y, gap, salt = 0) { // jittered grid: natural looking, never two trunks side by side
    const cx = floor(x / gap), cy = floor(y / gap), h = hash2(cx, cy, this.salt + salt);
    return h < 0.86 && x - cx * gap === floor(h * 1000) % (gap - 1) && y - cy * gap === floor(h * 100000) % (gap - 1);
  }
  scatter(r, n, tile) { for (; n > 0; n--) this.soft(this.rng.int(r.x, r.x + r.w - 1), this.rng.int(r.y, r.y + r.h - 1), tile); }
  car(x, y, horiz, long = 4) { return this.box(x, y, horiz ? long : 2, horiz ? 2 : long, T.WRECK); }
  // Parked and burnt out cars along the kerbs, trees along the avenues.
  streetLife(gapMin, gapMax) {
    const rng = this.rng, gate = (x, y) => { // does a gate or passage open onto this bit of pavement?
      for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (this.in(x + i, y + j) && this.use[(y + j) * W + x + i] === KEEP) return true; return false;
    };
    for (const rd of this.roads) {
      if (rd.walk < 2) continue;
      const [ax, ay] = rd.line[0], [bx, by] = rd.line.at(-1), L = far(ax, ay, bx, by), horiz = Math.abs(bx - ax) > Math.abs(by - ay);
      const step = k => [lerp(ax, bx, k / L), lerp(ay, by, k / L)], onRoad = rd.width >= 8;
      for (const s of [-1, 1]) {
        for (let k = rng.range(6, 24); k < L - 8; k += rng.range(gapMin, gapMax)) {
          const [x, y] = step(k), o = onRoad ? rd.width / 2 - 1 : rd.width / 2 + 1, q = floor((horiz ? y : x) + s * o - 1);
          const cx = horiz ? floor(x) : q, cy = horiz ? q : floor(y); let kerb = true;
          for (let i = 0; i < 4 && kerb; i++) { // skip junctions: the kerb must continue next to the car
            const px = horiz ? cx + i : floor(x + s * (rd.width / 2 + 1)), py = horiz ? floor(y + s * (rd.width / 2 + 1)) : cy + i;
            kerb = this.in(px, py) && this.use[py * W + px] === WALK && this.t[py * W + px] === T.PAVEMENT && !gate(px, py);
          }
          if (kerb) this.car(cx, cy, horiz);
        }
        if (rd.walk >= 3 && this.biome !== 'arid') for (let k = 5; k < L; k += 10) {
          const [x, y] = step(k), o = rd.width / 2 + 1, px = floor(horiz ? x : x + s * o), py = floor(horiz ? y + s * o : y);
          if (this.in(px, py) && this.use[py * W + px] === WALK && this.t[py * W + px] === T.PAVEMENT && !gate(px, py)) this.put(px, py, T.TREE);
        }
      }
    }
  }
  fortify() { // the defender had time to dig in: sandbags at each objective, facing where the attack comes from
    const [sx, sy] = [ZONES[this.from].x + ZONES[this.from].w / 2, ZONES[this.from].y + ZONES[this.from].h / 2];
    for (const o of this.map.objectives) {
      const a = Math.atan2(sy - o.y, sx - o.x);
      const line = this.rng.shuffle([-0.9, -0.3, 0.35, 0.95]).slice(0, 3).map(off => [off, o.r + 1, o.r + 12]); if (BIG && this.kind === 'farmland') line.push(...[-0.75, 0, 0.75].map(off => [off, o.r + 15, o.r + 30])); // soft earth and a long view: a second line at the edge of the yard
      for (const [off, near, end] of line) for (let d = near; d < end; d += 1.5) {
        const x = floor(o.x + Math.cos(a + off) * d), y = floor(o.y + Math.sin(a + off) * d); if (!this.in(x, y)) break;
        const u = this.use[y * W + x]; if ((u !== FREE && u !== YARD && u !== WALK) || TILES[this.t[y * W + x]].inf > 1.6) continue;
        this.nest(x, y, sx - x, sy - y); break;
      }
    }
  }

  // ------------------------------------------------------------ plots
  // A landmark on a plot r whose street side is `front`. Returns the place that can become an objective.
  landmark(name, r, front) {
    const s = SITES[name], f = frame(r, front), rng = this.rng, urban = this.kind === 'urban'; (this.homes ||= []).push({ r, front });
    const centre = b => this.place(name, b.x + b.w / 2, b.y + b.h / 2, Math.max(b.w, b.h) / 2);
    if (s.yard === 'farm' || s.yard === 'barn') return centre(this.farmyard(f, r, name));
    if (s.yard === 'orchard') { this.orchard(r, f); return this.place(name, r.x + r.w / 2, r.y + r.h / 2, 13); }
    if (s.yard === 'fuel') return centre(this.fuelDump(f, r, name));
    const paved = ['works', 'carpark', 'plaza', 'playground', 'silos', 'guard'].includes(s.yard) && this.kind !== 'farmland';
    if (paved) this.softFill(r, s.yard === 'plaza' || s.yard === 'playground' ? T.PAVEMENT : T.CONCRETE, YARD); else this.ground(r);
    const bu = Math.min(s.bu, f.U - 2), dv = Math.min(s.dv, Math.max(0, f.V - s.bv - 1)), bv = Math.min(s.bv, f.V - dv);
    const u0 = clamp(round((f.U - bu) / 2 + (f.U - bu > 14 ? rng.range(-0.3, 0.3) * (f.U - bu) : 0)), 0, f.U - bu);
    const b = this.build(f.rect(u0, dv, bu, bv), { style: s.style, front, name, floors: s.floors, path: paved ? T.PAVEMENT : T.DIRT });
    const left = { side: front, at: 0.12, len: 7 }, right = { side: front, at: 0.88, len: 7 }, rear = { side: f.back, at: rng.range(0.25, 0.75), len: 4 };
    const spot = (u, v) => f.at(clamp(round(u), 0, f.U - 1), clamp(round(v), 0, f.V - 1));
    if (s.yard === 'churchyard') {
      for (let v = dv + bv + 2; v < f.V - 1; v += 3) for (let u = 3; u < f.U - 2; u += 2) if (rng.chance(0.55)) this.soft(...f.at(u, v), T.LOWWALL); // gravestones
      this.ring(r, T.LOWWALL, { gates: [{ side: front, at: 0.5, len: 5 }, rear] });
      for (const [u, v] of [[2, 2], [f.U - 3, 2], [2, f.V - 3], [f.U - 3, f.V - 3]]) this.tree(...f.at(u, v));
    } else if (s.yard === 'playground') {
      this.ring(r, rng.chance(0.5) ? T.LOWWALL : T.FENCE, { gates: [left, right, rear] });
      for (let k = 0; k < 4; k++) this.tree(...spot(rng.range(2, f.U - 3), rng.range(dv + bv + 2, f.V - 3)));
      this.box(...spot(f.U * 0.3, f.V - 5), 3, 2, T.CONTAINER);
    } else if (s.yard === 'garden') {
      this.ring(r, this.theme.hedge, { gates: [{ side: front, at: 0.5, len: 5 }, rear], skip: dv < 2 ? front : '' });
      this.garden(f.rect(1, Math.min(f.V - 4, dv + bv + 1), f.U - 2, Math.max(2, f.V - dv - bv - 2)));
    } else if (s.yard === 'works' || s.yard === 'silos') {
      this.ring(r, T.FENCE, { gates: [left, right, rear] });
      if (s.yard === 'silos') { // three round tanks beside the building
        const side = u0 > f.U / 2 - bu / 2 ? 4 : f.U - 5;
        for (const [u, v] of [[side, 5], [side, 13], [side, f.V - 5]]) if (Math.abs(u - (u0 + bu / 2)) > bu / 2 + 4) this.disc(...spot(u, v), 3, T.CONTAINER);
      }
      for (let k = 0; k < 7; k++) { const h = rng.chance(0.5); this.box(...spot(rng.range(2, f.U - 8), rng.range(1, f.V - 4)), h ? 6 : 3, h ? 3 : 6, T.CONTAINER); }
      for (let k = 0; k < 3; k++) this.box(...spot(rng.range(2, f.U - 5), rng.range(1, f.V - 4)), 2, 2, T.LOWWALL);
    } else if (s.yard === 'carpark') {
      this.ring(r, T.LOWWALL, { gates: [left, right, rear, { side: f.horiz ? 'e' : 's', at: 0.5, len: 6 }] });
      for (let u = 3; u < f.U - 3; u += 5) if (rng.chance(0.5)) { const p = f.rect(u, dv + bv + 2, 2, 4); this.car(p.x, p.y, p.w > p.h); }
    } else if (s.yard === 'plaza') {
      for (let u = 2; u < f.U - 1; u += 6) { this.tree(...f.at(u, 1)); if (f.V - dv - bv > 5) this.tree(...f.at(u, f.V - 2)); }
      for (let k = 0; k < 6; k++) { const p = f.rect(rng.int(2, f.U - 5), rng.int(2, f.V - 3), 3, 1); this.box(p.x, p.y, p.w, p.h, T.LOWWALL); } // stalls and planters
    } else if (s.yard === 'lawn') {
      this.softFill(r, this.biome === 'arid' ? T.SAND : T.GRASS, YARD);
      for (let k = 0; k < 9; k++) this.tree(...spot(rng.range(1, f.U - 2), rng.range(0, f.V - 1)));
      this.ring(r, T.HEDGE, { gates: [left, { side: front, at: 0.5, len: 6 }, right, rear, { side: f.horiz ? 'w' : 'n', at: 0.5, len: 6 }, { side: f.horiz ? 'e' : 's', at: 0.5, len: 6 }] });
    } else if (s.yard === 'guard') {
      this.ring(r, urban ? T.LOWWALL : T.FENCE, { gates: [{ side: front, at: 0.5, len: 8 }, rear, { side: f.horiz ? 'e' : 's', at: 0.4, len: 6 }] });
      this.nest(...spot(3, 2), front === 'e' ? 1 : front === 'w' ? -1 : 0, front === 's' ? 1 : front === 'n' ? -1 : 0);
      this.box(...spot(f.U - 6, f.V - 5), 3, 3, T.CONTAINER);
    }
    return centre(b);
  }
  garden(r) { // vegetable beds, fruit trees, a shed
    if (r.w < 3 || r.h < 3) return; const rng = this.rng;
    if (r.w > 7 && r.h > 6 && rng.chance(0.4)) {
      const s = { x: rng.chance(0.5) ? r.x + 1 : r.x + r.w - 6, y: r.y + r.h - 6, w: 5, h: 5 };
      if (this.isOpenPlot(s)) this.build(s, { style: 'shed', front: rng.pick(['n', 'e', 'w']), back: false, path: T.DIRT });
    }
    if (this.biome !== 'arid' && rng.chance(0.6)) {
      const w = Math.min(rng.int(4, 7), r.w - 1), h = Math.min(rng.int(3, 5), r.h - 1), x = rng.int(r.x, r.x + r.w - w), y = rng.int(r.y, r.y + r.h - h);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.soft(x + i, y + j, j % 3 === 2 ? T.DIRT : T.CROPS);
    }
    for (let k = rng.int(1, 3); k > 0; k--) this.tree(rng.int(r.x, r.x + r.w - 1), rng.int(r.y, r.y + r.h - 1));
    this.scatter(r, rng.int(1, 4), T.BUSH);
  }
  isOpenPlot(r) { for (let y = r.y - 1; y <= r.y + r.h; y++) for (let x = r.x - 1; x <= r.x + r.w; x++) if (!this.in(x, y) || this.use[y * W + x] > YARD) return false; return true; }
  farmyard(f, r, name) { // buildings round a muddy yard, open towards the lane
    const rng = this.rng, barnFirst = name === 'the barn';
    this.ground(r); const mud = f.rect(5, 2, f.U - 10, f.V - 12);
    for (let y = mud.y; y < mud.y + mud.h; y++) for (let x = mud.x; x < mud.x + mud.w; x++) if (hash2(x, y, this.salt) < 0.93) this.soft(x, y, T.DIRT);
    const other = f.back, bw = barnFirst ? 22 : 14, bd = barnFirst ? 13 : 10, u0 = floor((f.U - bw) / 2) + rng.int(-2, 2);
    const main = this.build(f.rect(u0, f.V - bd - 2, bw, bd), { style: barnFirst ? 'barn' : 'house', front: f.front, name, floors: barnFirst ? 1 : 2, path: T.DIRT });
    const left = f.horiz ? 'e' : 's', right = f.horiz ? 'w' : 'n'; // sides that look into the yard
    const a = barnFirst ? 9 : 10, long = barnFirst ? 11 : 16;
    this.build(f.rect(1, 3, a, Math.min(long, f.V - bd - 7)), { style: barnFirst ? 'house' : 'barn', front: left, path: T.DIRT, name: null });
    if (rng.chance(0.75)) this.build(f.rect(f.U - 9, 4, 8, Math.min(9, f.V - bd - 8)), { style: rng.chance(0.5) ? 'house' : 'shed', front: right, path: T.DIRT });
    else for (let k = 0; k < 3; k++) this.box(...f.at(f.U - 7, 4 + k * 4), 3, 2, T.LOWWALL); // bales
    this.ring(r, rng.chance(0.6) ? T.LOWWALL : this.theme.hedge, { gates: [{ side: f.front, at: 0.5, len: 9 }, { side: other, at: rng.range(0.2, 0.8), len: 5 }, { side: left, at: 0.8, len: 5 }] });
    const car = f.rect(floor(f.U / 2) + 3, 6, 2, 3); this.box(car.x, car.y, car.w, car.h, T.WRECK); // a dead tractor
    for (const [u, v] of [[2, f.V - 3], [f.U - 3, f.V - 3], [f.U - 3, 1]]) this.tree(...f.at(u, v));
    return main;
  }
  orchard(r, f) {
    this.ground(r);
    for (let v = 3; v < f.V - 2; v += 5) for (let u = 3; u < f.U - 2; u += 5) if (this.rng.chance(0.92)) this.tree(...f.at(u, v));
    this.ring(r, this.theme.hedge, { gates: [{ side: f.front, at: 0.5, len: 6 }, { side: f.back, at: 0.3, len: 5 }, { side: f.horiz ? 'e' : 's', at: 0.6, len: 5 }] });
    const s = f.rect(f.U - 8, 2, 6, 6); this.fill(s, T.DIRT, YARD); this.build(s, { style: 'shed', front: f.front, back: false, path: T.DIRT });
    for (let k = 0; k < 3; k++) this.box(...f.at(5 + k * 9, f.V - 4), 3, 1, T.LOWWALL); // crates
  }
  fuelDump(f, r, name) {
    this.softFill(r, T.CONCRETE, YARD);
    for (const v of [10, 19]) for (let u = 6; u < f.U - 5; u += 9) if (v + 4 < f.V) this.disc(...f.at(u, v), 3, T.CONTAINER);
    this.ring(f.rect(1, 5, f.U - 2, f.V - 6), T.SANDBAG, { gates: [{ side: f.front, at: 0.5, len: 6 }, { side: f.back, at: 0.4, len: 5 }, { side: f.horiz ? 'e' : 's', at: 0.5, len: 5 }, { side: f.horiz ? 'w' : 'n', at: 0.5, len: 5 }] });
    this.ring(r, T.FENCE, { gates: [{ side: f.front, at: 0.5, len: 8 }, { side: f.back, at: 0.5, len: 6 }] });
    const h = f.rect(floor(f.U / 2) - 4, floor(f.V / 2) - 1, 8, 6);
    this.fill({ x: h.x - 1, y: h.y - 1, w: h.w + 2, h: h.h + 2 }, T.CONCRETE, YARD); // the pump house stands where a tank would
    return this.build(h, { style: 'shed', front: f.front, name });
  }
  // Finds room for a U x V plot near a wanted spot, preferably next to a road. Returns { r, front }.
  findSite(U, V, slot, reach = 48) {
    const rd = this.distance(ROAD, WALK), sum = new Int32Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + sum[(y + 1) * (W + 1) + x] - sum[y * (W + 1) + x] + (this.use[y * W + x] !== FREE ? 1 : 0);
    const A = ZONES[this.from]; let best = null, bs = Infinity;
    for (const horiz of [true, false]) {
      const w = horiz ? U : V, h = horiz ? V : U;
      for (let y = Math.max(4, round(slot.y - reach - h / 2)); y <= Math.min(H - h - 4, slot.y + reach - h / 2); y += 2) for (let x = Math.max(4, round(slot.x - reach - w / 2)); x <= Math.min(W - w - 4, slot.x + reach - w / 2); x += 2) {
        const a = y - 1, c = y + h + 1, l = x - 1, q = x + w + 1;
        if (sum[c * (W + 1) + q] - sum[a * (W + 1) + q] - sum[c * (W + 1) + l] + sum[a * (W + 1) + l]) continue;
        const cx = x + w / 2, cy = y + h / 2, z = EDGES.some(e => { const Z = ZONES[e]; return x < Z.x + Z.w + 2 && x + w > Z.x - 2 && y < Z.y + Z.h + 2 && y + h > Z.y - 2; }); if (z || rectDist(A, cx, cy) < 28) continue;
        const mx = floor(cx), my = floor(cy), sides = horiz ? [['n', mx, y], ['s', mx, y + h - 1]] : [['w', x, my], ['e', x + w - 1, my]];
        for (const [front, px, py] of sides) {
          const crowd = this.names.reduce((m, q) => Math.max(m, 44 - far(q.x, q.y, cx, cy)), 0), d = rd[py * W + px], s = crowd * 3 + far(cx, cy, slot.x, slot.y) + Math.max(0, d - 3) * 0.9 + (Math.min(cx, W - cx) < big(54, 74) && Math.min(cy, H - cy) < big(42, 58) ? big(30, 70) : 0) + Math.max(0, 40 - rectDist(A, cx, cy)) * 3 + this.rng.next() * 3; // corners are out of the way
          if (s < bs) { bs = s; best = { r: { x, y, w, h }, front, d }; }
        }
      }
    }
    return best;
  }
  // Puts a landmark near a slot in open country, with a lane to the nearest road.
  siteNear(name, slot, tile = T.ROAD, width = 6) {
    const s = SITES[name], site = this.findSite(s.U, s.V, slot); if (!site) return false;
    this.landmark(name, site.r, site.front);
    const f = frame(site.r, site.front), [x, y] = f.at(floor(f.U / 2), -1);
    if (site.d > 3) {
      const ahead = f.rect(-6, -60, f.U + 12, 60); let bx = 0, by = 0, bd = Infinity; // nearest bit of road, preferably straight out of the gate
      for (let j = 0; j < H; j += 2) for (let i = 0; i < W; i += 2) if (this.use[j * W + i] === ROAD) { const d = far(i, j, x, y) + (inRect(ahead, i, j) ? 0 : 14); if (d < bd) { bd = d; bx = i; by = j; } }
      if (bd < Infinity) this.carve(x + 0.5, y + 0.5, bx + 0.5, by + 0.5, width, { tile });
    }
    return true;
  }

  // The landmarks only a larger field has: one at each slot that is still free.
  outer(slots, names, tile = T.ROAD, width = 6) {
    const left = this.rng.shuffle([...names]); this.keyed = true;
    for (const s of slots) if (left.length) this.siteNear(left.pop(), s, tile, width);
    this.keyed = false; return left;
  }

  // ------------------------------------------------------------ countryside
  woods(n, avoid) {
    const rng = this.rng, cx = scaled(26), cy = scaled(20), spots = [[cx, cy], [W - cx, cy], [cx, H - cy], [W - cx, H - cy]]; n = byArea(n);
    for (let k = 0; k < byArea(14); k++) spots.push([rng.range(44, W - 44), rng.range(42, H - 42)]);
    const corners = rng.shuffle(spots.splice(0, 4)); let left = n;
    for (const [x, y] of [...corners, ...spots]) {
      if (left <= 0) break; const R = rng.range(17, big(30, 38));
      if (avoid.some(s => far(s.x, s.y, x, y) < R + 26)) continue;
      left--;
      for (let j = floor(y - R * 1.4); j < y + R * 1.4; j++) for (let i = floor(x - R * 1.4); i < x + R * 1.4; i++) {
        if (!this.in(i, j) || this.use[j * W + i] !== FREE || inZone(i, j, 1)) continue;
        if (far(i, j, x, y) / R + (fbm(i / 16, j / 16, this.salt + 5, 2) - 0.5) * 1.1 < 1) this.woodTile(i, j);
      }
    }
  }
  woodTile(x, y) {
    const h = hash2(x, y, this.salt + 9), k = y * W + x; this.use[k] = WOOD;
    this.t[k] = this.treeAt(x, y, this.theme.gap) ? T.TREE : h < 0.1 ? T.BUSH : h < 0.16 ? T.DIRT : this.earth(x, y);
  }
  // Fields in a slightly turned, slightly warped patchwork. The cuts between them run across several fields, which
  // gives the long hedgerows, ditches and sunken tracks that an attack can creep along.
  fields({ min = 34, max = 74, only = null } = {}) { // only(x, y): leave the rest alone
    const rng = this.rng, th = this.theme, ang = rng.range(0.07, 0.3) * (rng.chance(0.5) ? 1 : -1), c = Math.cos(ang), s = Math.sin(ang), leaves = [];
    const split = (a0, a1, b0, b1, cuts) => {
      const la = a1 - a0, lb = b1 - b0, big = Math.max(la, lb);
      if (big < max && (big < min * 1.6 || rng.chance(0.4))) { leaves.push({ a0, a1, b0, b1, cuts, type: rng.pick(th.fields), side: rng.next(), ph: rng.int(0, 20) }); return; }
      const A = la > lb, p = A ? lerp(a0, a1, rng.range(0.36, 0.64)) : lerp(b0, b1, rng.range(0.36, 0.64));
      const cut = { A, p, type: rng.pick(th.cuts), off: rng.int(0, 99), gap: rng.int(26, 40) };
      if (A) { split(a0, p, b0, b1, [...cuts, cut]); split(p, a1, b0, b1, [...cuts, cut]); }
      else { split(a0, a1, b0, p, [...cuts, cut]); split(a0, a1, p, b1, [...cuts, cut]); }
    };
    const R = big(170, 270); split(-R, R, -R, R, []);
    for (const l of leaves) l.cuts = l.cuts.filter(q => (q.A ? q.p === l.a0 || q.p === l.a1 : q.p === l.b0 || q.p === l.b1)); // only its own borders
    const rd = this.distance(ROAD), wd = this.water && !this.water.wadi ? this.distance(WATER) : null; let leaf = leaves[0];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x; if (this.use[k] !== FREE || (only && !only(x, y))) continue;
      const wx = x - W / 2 + (noise2(x / 55, y / 55, this.salt + 21) - 0.5) * 13, wy = y - H / 2 + (noise2(x / 55, y / 55, this.salt + 22) - 0.5) * 13;
      const a = wx * c + wy * s, b = wy * c - wx * s, h = hash2(x, y, this.salt + 3);
      if (wd && wd[k] < 3) { this.t[k] = h < 0.2 ? T.BUSH : h < 0.24 && wd[k] > 1.5 ? T.TREE : T.GRASS; continue; }
      if (!(a >= leaf.a0 && a < leaf.a1 && b >= leaf.b0 && b < leaf.b1)) leaf = leaves.find(l => a >= l.a0 && a < l.a1 && b >= l.b0 && b < l.b1) || leaf;
      const zone = inZone(x, y), type = zone && (leaf.type === 'orchard' || leaf.type === 'wood') ? 'pasture' : leaf.type;
      let t = this.fieldTile(type, x, y, a, b, h, leaf);
      if (rd[k] <= 1.5) t = this.earth(x, y); // verge
      else if (rd[k] <= 2.5 && leaf.side < 0.55) { // roadside planting, with gaps to drive through
        const open = (x + y + leaf.ph) % 33 < 8; t = open ? this.earth(x, y) : leaf.side < 0.3 ? th.hedge : (x + y) % 8 === 0 ? T.TREE : h < 0.1 ? T.BUSH : this.earth(x, y);
      } else for (const q of leaf.cuts) {
        const d = Math.abs((q.A ? a : b) - q.p); if (d > 4) continue;
        const along = floor(q.A ? b : a) + 400 + q.off, gate = along % q.gap < 6, v = this.cutTile(q, d, along, gate, h, x, y);
        if (v >= 0) { t = v; if (q.type === 'track' && d < 2.6) { this.use[k] = KEEP; } break; }
      }
      this.t[k] = t;
    }
  }
  fieldTile(type, x, y, a, b, h, leaf) {
    const E = this.earth(x, y), th = this.theme;
    switch (type) {
      case 'crops': { const m = ((floor(b + 400) + leaf.ph) % 15); return m === 0 || m === 3 ? T.DIRT : T.CROPS; } // tractor lines
      case 'plough': return h < 0.03 ? T.GRASS : T.DIRT;
      case 'orchard': return floor((a + 400) % 6) === 0 && floor((b + 400) % 6) === 0 ? T.TREE : E;
      case 'wood': return this.treeAt(x, y, th.gap) ? T.TREE : h < 0.09 ? T.BUSH : E;
      case 'meadow': case 'scrub': {
        const n = noise2(x / 6, y / 6, this.salt + 33); return n > 0.74 && h < 0.5 ? T.BUSH : h < th.tree * 3 ? T.TREE : h > 1 - th.rock * 2 ? T.RUBBLE : E;
      }
      default: return h < th.bush ? T.BUSH : h < th.bush + th.tree ? T.TREE : h > 1 - th.rock ? T.RUBBLE : E;
    }
  }
  cutTile(q, d, along, gate, h, x, y) {
    switch (q.type) {
      case 'hedge': return d >= 0.75 ? -1 : gate ? T.DIRT : along % 11 === 0 && d < 0.45 ? T.TREE : T.HEDGE;
      case 'wall': return d >= 0.7 ? -1 : gate ? this.earth(x, y) : along % 23 < 2 ? T.RUBBLE : T.LOWWALL;
      case 'fence': return d >= 0.6 ? -1 : gate ? T.DIRT : T.FENCE;
      case 'ditch': return d < 0.95 ? (gate ? T.DIRT : T.CRATER) : d < 2 && h < 0.16 ? T.BUSH : -1;
      case 'trees': return d >= 1.8 || gate ? -1 : this.treeAt(x, y, 3, 4) ? T.TREE : h < 0.2 ? T.BUSH : this.earth(x, y);
      case 'track': return d < 2.6 ? T.DIRT : d < 3.7 && !gate ? (h < 0.12 ? T.TREE : this.biome === 'arid' ? (h < 0.6 ? T.RUBBLE : T.LOWWALL) : h < 0.35 ? T.BUSH : T.HEDGE) : -1;
      default: return -1;
    }
  }
  shellHoles(n) { // the war has been here before
    for (let k = byArea(n); k > 0; k--) {
      const x = this.rng.int(20, W - 20), y = this.rng.int(20, H - 20), u = this.use[y * W + x];
      if (u === FREE || u === ROAD || u === YARD) this.crater(x, y, this.rng.range(1.2, 2.6));
    }
  }

  // Nobody forms up for an attack in plain view. In open country a line of trees, two hedges with a farm track between them or an old orchard
  // wall runs along the edge where he comes in, some 20 m deep: a start line. It bends, has slanting gaps of 8 m for vehicles, and stops for roads, water and yards.
  // Its own dice, so that everything else on the map stays as it was.
  startLine(edges, GAP = 8, SLANT = 0.8) {
    const rng = new RNG(hashSeed(this.map.seed, this.kind, this.biome, 'start line')), rd = this.distance(ROAD, KEEP), wd = this.water ? this.distance(WATER, WADI) : null, kinds = LINES[this.biome];
    for (const e of edges) {
      const z = ZONES[e], h = e === 'west' || e === 'east', lo = (h ? z.y : z.x) - 16, hi = lo + (h ? z.h : z.w) + 32, mid = (lo + hi) / 2, tilt = rng.range(-0.05, 0.05), row = rng.int(1, 999), more = this.kind === 'airfield' ? 6 : 0, parts = []; // an airfield is so open that every stretch is a little longer there
      for (let s = lo - rng.int(0, 12), last = rng.chance(0.5) ? 'wall' : null; s < hi;) { const kind = last === 'wall' ? rng.pick(kinds) : 'wall', L = kind === 'wall' ? rng.int(20, 30) + more : rng.int(14, 24) + more; rng.next(); parts.push({ a: s, b: s + L, kind }); s += L + GAP; last = kind; }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const deep = e === 'west' ? x : e === 'east' ? W - 1 - x : e === 'north' ? y : H - 1 - y, s = h ? y : x; if (deep < 14 || deep > 38 || s < lo || s > hi) continue;
        const k = y * W + x; if (this.use[k] !== FREE || rd[k] <= 2.5 || (wd && wd[k] < 3)) continue;
        const line = q => clamp(20 + tilt * (q - mid) + (noise2(q / 26, row, this.salt + 61) - 0.5) * 11, 16, 26), a = s + (deep - 20) * SLANT, p = parts.find(q => a >= q.a && a < q.b), c = p && (p.a + p.b) / 2;
        const d = deep - line(p && p.kind === 'wall' ? c : s); if (!p) { if (d > -4 && d < 11) this.t[k] = this.earth(x, y); continue; } // a gap is open from front to back
        const t = this.lineTile(p.kind, d, Math.min(a - p.a, p.b - a), hash2(x, y, this.salt + 62), x, y); if (t >= 0) { this.t[k] = t; if (t === T.WALL) this.use[k] = BUILD; }
      }
      this.map.lines = [...(this.map.lines || []), e];
    }
  }
  lineTile(kind, d, end, h, x, y) { // d: metres into the strip, end: metres to where this stretch stops
    if (kind === 'lane') return (d >= 0 && d < 2) || (d >= 5 && d < 7) ? (h < 0.05 ? T.TREE : T.HEDGE) : d >= 2 && d < 5 ? T.DIRT : -1;
    if (kind === 'wall') return d >= 0 && d < 1.2 ? T.WALL : d > 3 && d < 9 && end > 3 && this.treeAt(x, y, 5, 8) ? T.TREE : -1; // fruit trees along its far side, not in the gap beside it
    const ragged = end < 3 ? 1.5 : 0, wave = (h - 0.5) * 1.6; if (d + wave < ragged || d + wave > 7.5 - ragged) return -1;
    return this.treeAt(x, y, 3, 7) || (d > 2 && d < 6 && (x + y) % 2 === 0 && h < 0.35) ? T.TREE : h > 0.2 ? T.BUSH : this.earth(x, y);
  }

  // ------------------------------------------------------------ village and farmland
  // Roads that join every exit at a crossroads near `hub`. Returns the two roads that cross there.
  countryRoads(hub, w1, w2, walk) {
    const rng = this.rng, want = this.wantedExits(), by = Object.fromEntries(EDGES.map(e => [e, want.filter(w => w.edge === e)]));
    const H0 = [hub.x, hub.y], arms = [];
    const main = by.west.length && by.east.length && !(by.north.length && by.south.length && rng.chance(0.4)) ? 'h' : by.north.length && by.south.length ? 'v' : 'h';
    for (const e of EDGES) {
      const h = e === 'west' || e === 'east', z = ZONES[e], cross = h ? hub.y : hub.x, lo = (h ? z.y : z.x) + 9, hi = (h ? z.y + z.h : z.x + z.w) - 9;
      const isMain = (main === 'h') === h, width = isMain ? w1 : w2, L = h ? (e === 'west' ? hub.x : W - hub.x) : e === 'north' ? hub.y : H - hub.y;
      const n = Math.max(1, by[e].length), pos = [];
      for (let i = 0; i < n; i++) { // the first road aims for the crossroads, the others for a side street 34 m or more away
        let p = i === 0 ? clamp(cross + rng.range(-20, 20), lo, hi) : (i === 1 ? (cross > (lo + hi) / 2 ? -1 : 1) : (cross > (lo + hi) / 2 ? 1 : -1)) * rng.range(36, 48) + cross;
        for (let g = 0; g < 20 && pos.some(q => Math.abs(q - p) < 16); g++) p += p > (lo + hi) / 2 ? -5 : 5;
        p = clamp(p, 12, (h ? H : W) - 12); pos.push(p);
        const P = (k, c) => { const d = L * k; return h ? [e === 'west' ? d : W - d, c] : [c, e === 'north' ? d : H - d]; };
        const linked = !!by[e][i], target = i === 0 ? cross : clamp(cross + Math.sign(p - cross) * clamp(Math.abs(p - cross), 34, 46), 40, (h ? H : W) - 40);
        const pts = [this.edgePoint(e, p), P(0.16, p), P(0.6, target), i === 0 ? H0 : P(1, target)];
        const line = this.road(pts, i ? w2 : width, { tile: linked || isMain ? T.ROAD : T.DIRT, cls: i ? 'side' : 'street' });
        if (linked) this.exit(e, p, i ? w2 : width, by[e][i].link); else this.exit(e, p, width);
        arms.push({ line, h, edge: e, first: i === 0 });
      }
      if (n > 1) { // the side roads end on the street that crosses here: make sure that street reaches them
        const far1 = pos.slice(1).map(p => clamp(cross + Math.sign(p - cross) * clamp(Math.abs(p - cross), 34, 46), 40, (h ? H : W) - 40));
        for (const t of far1) this.road(h ? [[hub.x, hub.y], [hub.x, t]] : [[hub.x, hub.y], [t, hub.y]], w2, { bend: false });
      }
    }
    if (walk) for (const a of arms) { // pavements in the middle of the village only
      const near = a.line.filter(p => far(p[0], p[1], hub.x, hub.y) < 52); if (near.length < 2) continue;
      const w = (main === 'h') === a.h ? w1 : w2; for (let i = 0; i < near.length - 1; i++) this.road([near[i], near[i + 1]], w, { walk, bend: false, cls: 'pave' });
    }
    this.roads = this.roads.filter(r => r.cls !== 'pave');
    return arms;
  }
  // A larger field gets a second way round: a road that leaves one arm, turns in an empty quarter and joins the next arm.
  byways(arms, hub, n, wd, tile) {
    const rng = this.rng, out = [], arm = e => arms.find(a => a.edge === e && a.first), at = (a, v) => a.line.reduce((p, q) => (Math.abs(q[a.h ? 0 : 1] - v) < Math.abs(p[a.h ? 0 : 1] - v) ? q : p));
    const quarters = rng.shuffle([[-1, -1], [1, -1], [-1, 1], [1, 1]]).map(([sx, sy]) => ({ sx, sy, w: sx > 0 ? W - hub.x : hub.x, h: sy > 0 ? H - hub.y : hub.y })).sort((a, b) => b.w * b.h - a.w * a.h);
    for (const q of quarters) {
      if (out.length >= n) break; if (q.w < 120 || q.h < 96) continue;
      const x = round(hub.x + q.sx * q.w * rng.range(0.44, 0.6)), y = round(hub.y + q.sy * q.h * rng.range(0.48, 0.62)); if (wd && wd[y * W + x] < 26) continue;
      const a = at(arm(q.sx > 0 ? 'east' : 'west'), x), b = at(arm(q.sy > 0 ? 'south' : 'north'), y);
      out.push({ line: this.road([[x + rng.range(-10, 10), a[1]], [x, lerp(a[1], y, 0.6)], [x, y], [lerp(x, b[0], 0.4), y], [b[0], y + rng.range(-10, 10)]], 6, { tile, cls: 'side' }), x, y });
      // From the bend a farm track runs on to the edge of the map: one more way in.
      const e = rng.chance(0.5) ? (q.sx > 0 ? 'east' : 'west') : q.sy > 0 ? 'south' : 'north', flat = e === 'west' || e === 'east', pos = (flat ? y : x) + rng.int(-6, 6), end = this.edgePoint(e, pos);
      if (this.map.exits.some(o => o.edge === e && Math.abs(o.pos - pos) < 24) || (this.water && this.water.vert !== flat)) continue; // and never along the river
      this.road([[x, y], flat ? [lerp(x, end[0], 0.5), pos] : [pos, lerp(y, end[1], 0.5)], end], 5, { tile: T.DIRT, cls: 'track' }); this.exit(e, pos, 5);
    }
    return out;
  }
  fieldBarns(n) { // on their own between the fields: something to make for on the way across
    const rng = this.rng;
    for (let k = 0; k < n; k++) {
      const p = this.emptiest(), site = this.findSite(20, 16, p, 26); if (!site) continue; const f = frame(site.r, site.front); this.ground(site.r);
      if (rng.chance(0.2)) this.ruin(f.rect(4, 4, 12, 8)); else this.build(f.rect(4, 4, 12, 8), { style: 'barn', front: site.front, path: T.DIRT });
      this.scatter(site.r, 4, T.BUSH); this.tree(...f.at(1, 13)); this.tree(...f.at(18, 2)); this.box(...f.at(17, 8), 1, 3, T.LOWWALL);
    }
  }
  // The crossroads stays on one side of the river, so that no road runs along the water on stilts.
  ashore(hub) {
    const w = this.water; if (!w) return; const k = w.vert ? 'x' : 'y', v = w.pts.map(p => p[w.vert ? 0 : 1]);
    hub[k] = v[0] < (w.vert ? W : H) / 2 ? Math.max(hub[k], round(Math.max(...v)) + 38) : Math.min(hub[k], round(Math.min(...v)) - 38);
  }
  // House plots along a road, on both sides, within `reach` metres of the hub.
  lots(line, h, hub, reach, skipChance = 0.05) {
    const n = h ? W : H, mid = new Float32Array(n).fill(-1);
    for (let i = 0; i < line.length - 1; i++) {
      const [a0, b0] = h ? line[i] : [line[i][1], line[i][0]], [a1, b1] = h ? line[i + 1] : [line[i + 1][1], line[i + 1][0]];
      for (let u = Math.max(0, floor(Math.min(a0, a1))); u <= Math.min(n - 1, Math.max(a0, a1)); u++) mid[u] = a1 === a0 ? b0 : lerp(b0, b1, clamp((u + 0.5 - a0) / (a1 - a0), 0, 1));
    }
    const rng = this.rng, use = (u, v) => (h ? (this.in(u, v) ? this.use[v * W + u] : BUILD) : this.in(v, u) ? this.use[u * W + v] : BUILD), hu = h ? hub.x : hub.y;
    for (const s of [-1, 1]) for (let u = Math.max(5, round(hu - reach)); u < Math.min(n - 20, hu + reach);) {
      const lw = rng.int(15, 21); let edge = null; // the furthest the road reaches along this stretch
      for (let q = u; q < u + lw; q++) {
        if (mid[q] < 0) { edge = null; break; }
        let v = floor(mid[q]); while (use(q, v) === ROAD || use(q, v) === WALK) v += s;
        edge = edge === null ? v : s > 0 ? Math.max(edge, v) : Math.min(edge, v);
      }
      if (edge === null) { u += 3; continue; }
      let done = false;
      for (const ld of [30, 24, 18, 14]) {
        const v0 = s > 0 ? edge : edge - ld + 1, r = h ? { x: u, y: v0, w: lw, h: ld } : { x: v0, y: u, w: ld, h: lw };
        if (!this.isFree(r) || EDGES.some(e => { const Z = inset(ZONES[e], 12); return r.x < Z.x + Z.w && r.x + r.w > Z.x && r.y < Z.y + Z.h && r.y + r.h > Z.y; })) continue; // gardens may reach into a zone a little
        if (!rng.chance(skipChance)) this.houseLot(r, h ? (s > 0 ? 'n' : 's') : s > 0 ? 'w' : 'e', far(r.x + r.w / 2, r.y + r.h / 2, hub.x, hub.y) < 42);
        done = true; break;
      }
      u += done ? lw : 2;
    }
  }
  houseLot(r, front, central) {
    const rng = this.rng, f = frame(r, front), arid = this.biome === 'arid', set = central ? rng.int(0, 2) : rng.int(2, Math.min(5, f.V - 11));
    const hu = clamp(f.U - rng.int(4, 6), 8, 14), hv = Math.min(rng.int(8, 10), f.V - set - 1), side = rng.chance(0.5) ? 1 : f.U - hu - 2;
    this.ground(r);
    if (rng.chance(0.07)) { this.ruin(f.rect(side, set, hu, hv)); this.scatter(r, 6, T.BUSH); return; }
    this.build(f.rect(side, set, hu, hv), { style: central && rng.chance(0.4) ? 'shop' : 'house', front, floors: rng.chance(0.55) ? 2 : 1, path: central ? T.PAVEMENT : T.DIRT });
    // Boundary: neighbours share it, because the next plot starts exactly where this one ends.
    const tile = arid ? (rng.chance(0.45) ? T.WALL : T.LOWWALL) : this.biome === 'boreal' ? rng.pick([T.FENCE, T.FENCE, T.LOWWALL]) : rng.pick([T.LOWWALL, T.LOWWALL, T.HEDGE, T.HEDGE, T.FENCE]);
    const drive = side > 2 ? 0.12 : 0.88, box = f.rect(0, 0, f.U + 1, f.V);
    this.ring(box, tile, { gates: [{ side: front, at: drive, len: arid ? 4 : 3 }, { side: f.back, at: rng.range(0.25, 0.75), len: 3 }], skip: set < 2 ? front : '' });
    const v = set + hv + 1; if (f.V - v > 4) this.garden(f.rect(2, v + 1, f.U - 4, f.V - v - 3));
  }
  square(hub, name) { // the open middle of a village, next to the crossroads
    let best = null;
    for (const [sx, sy] of this.rng.shuffle([[-1, -1], [1, -1], [-1, 1], [1, 1]])) for (let d = 6; d < 16 && !best; d++) {
      const r = { x: sx > 0 ? hub.x + d : hub.x - d - 22, y: sy > 0 ? hub.y + d : hub.y - d - 18, w: 22, h: 18 }; if (this.isFree(r)) best = r;
    }
    if (!best) return; this.softFill(best, T.PAVEMENT, YARD);
    const cx = best.x + 11, cy = best.y + 9; this.softFill({ x: cx - 1, y: cy - 1, w: 2, h: 2 }, T.LOWWALL); // memorial
    for (let k = 1; k < 22; k += 5) { this.tree(best.x + k, best.y + 1); this.tree(best.x + k, best.y + 16); }
    for (const [x, y] of [[4, 5], [14, 5], [4, 12], [14, 12]]) this.box(best.x + x, best.y + y, 3, 1, T.LOWWALL);
    this.car(best.x + 9, best.y + 13, true); this.map.places.push({ name, x: cx, y: cy, r: 11 });
  }
  village() {
    const rng = this.rng;
    if (rng.chance(0.45)) this.river(this.biome === 'arid' ? 'wadi' : 'river');
    const wd = this.water ? this.distance(WATER, WADI) : null;
    const slots = this.slots((x, y) => wd && wd[y * W + x] < 20), hub = { x: clamp(slots[0].x, scaled(88), W - scaled(88)), y: clamp(slots[0].y, scaled(72), H - scaled(72)) };
    if (BIG) this.ashore(hub); else if (wd) while (wd[hub.y * W + hub.x] < 24 && hub.x < W - scaled(90)) hub.x += 4;
    const arms = this.countryRoads(hub, 8, 6, 2), round2 = BIG ? this.byways(arms, hub, F.goals - 3, wd, T.ROAD) : [];
    const lanes = []; // a lane to each of the outer landmarks, with houses along it
    for (const s of slots.slice(1)) {
      const rd = this.distance(ROAD); if (rd[s.y * W + s.x] < 20) continue;
      if (this.lane(s.x, s.y)) lanes.push(this.roads.at(-1));
    }
    for (const d of rng.shuffle([-1, 1])) for (const v of [1, -1]) { // a back street or two, where there is still room for houses
      const x = hub.x + d * scaled(rng.int(44, 58)), y = hub.y + v * scaled(rng.int(40, 50)), i = y * W + x;
      if (lanes.length < F.goals + 1 && x > 40 && x < W - 40 && y > 30 && y < H - 30 && this.use[i] === FREE && (!wd || wd[i] > 12) && this.distance(ROAD)[i] > 26 && this.lane(x, y)) lanes.push(this.roads.at(-1));
    }
    this.crossings();
    const pool = ['the school', 'the farmhouse', 'the bakery', 'the mill'];
    this.keyed = true; this.siteNear('the church', hub);
    this.siteNear(rng.pick(['the school', 'the mill']), slots[1]); this.siteNear('the farmhouse', slots[2]); this.keyed = false;
    this.square(hub, 'the square');
    if (BIG) this.outer(slots.slice(3), ['the inn', 'the barn', 'the granary', 'the workshop']);
    if (BIG) pool.push('the barn', 'the granary');
    for (const n of pool) if (!this.names.some(p => p.name === n)) this.siteNear(n, BIG && n !== 'the bakery' ? this.emptiest() : n === 'the bakery' ? { x: hub.x + rng.int(-20, 20), y: hub.y + rng.int(-20, 20) } : this.somewhere());
    for (const a of arms) if (a.first) this.lots(a.line, a.h, hub, a.h ? scaled(84) : scaled(62)); else this.lots(a.line, a.h, hub, scaled(60), 0.35);
    for (const l of lanes) this.lots(l.line, Math.abs(l.line[1][0] - l.line[0][0]) > Math.abs(l.line[1][1] - l.line[0][1]), hub, scaled(110), 0.08);
    for (const q of round2) for (const h of [true, false]) this.lots(q.line, h, q, 74, 0.2);
    if (BIG) this.fieldBarns(F.goals - 2);
    this.woods(this.theme.woods, slots); this.fields(); this.shellHoles(7);
  }
  // What makes a farm on a large field worth holding: a stone wall where a fence stood, small walled closes against its sides, and a ditch round it all. The wide
  // fields begin behind that. Men who come out of the farm have something to lie behind, whoever they belong to.
  closes() {
    const rng = this.rng, arid = this.biome === 'arid', stone = arid || this.biome === 'boreal';
    for (const { r, front } of this.homes || []) {
      for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if ((x === r.x || y === r.y || x === r.x + r.w - 1 || y === r.y + r.h - 1) && this.t[y * W + x] === T.FENCE) this.t[y * W + x] = T.LOWWALL;
      const box = { ...r }, f = frame(r, front), grow = q => { const x = Math.min(box.x, q.x), y = Math.min(box.y, q.y); box.w = Math.max(box.x + box.w, q.x + q.w) - x; box.h = Math.max(box.y + box.h, q.y + q.h) - y; box.x = x; box.y = y; };
      for (const s of rng.shuffle(['back', 'left', 'right'])) {
        const deep = rng.int(13, 18), long = Math.min(rng.int(18, 28), s === 'back' ? f.U : f.V), at = rng.int(0, (s === 'back' ? f.U : f.V) - long);
        const q = s === 'back' ? f.rect(at, f.V, long, deep) : s === 'left' ? f.rect(-deep, at, deep, long) : f.rect(f.U, at, deep, long); if (!this.isFree(q)) continue;
        this.ground(q); this.ring(q, stone || rng.chance(0.6) ? T.LOWWALL : T.HEDGE, { gates: ['n', 'e', 's', 'w'].map(side => ({ side, at: rng.range(0.25, 0.75), len: 4 })) }); grow(q);
        for (let k = rng.int(1, 3); k > 0; k--) this.tree(rng.int(q.x + 2, q.x + q.w - 3), rng.int(q.y + 2, q.y + q.h - 3));
        if (rng.chance(0.6)) this.box(q.x + rng.int(3, q.w - 7), q.y + rng.int(3, q.h - 5), 4, 2, T.LOWWALL); // a stack of bales
      }
      const b = inset(box, -rng.int(5, 8)), x1 = b.x + b.w, y1 = b.y + b.h, c = 7; // cut corners, or it looks like a fort
      this.dyke([[b.x + c, b.y], [x1 - c, b.y], [x1, b.y + c], [x1, y1 - c], [x1 - c, y1], [b.x + c, y1], [b.x, y1 - c], [b.x, b.y + c], [b.x + c, b.y]]);
    }
  }
  // A dry ditch two metres wide that wanders a little, with gaps to drive through, and in places a windbreak on the outside: from far away nobody looks into the yard.
  dyke(line) { // clockwise, only on land nobody uses
    const arid = this.biome === 'arid';
    for (let i = 0, run = this.rng.int(0, 20); i < line.length - 1; i++) {
      const [ax, ay] = line[i], [bx, by] = line[i + 1], n = Math.ceil(far(ax, ay, bx, by)), ox = (by - ay) / n, oy = (ax - bx) / n;
      for (let k = 0; k < n; k++, run++) {
        const u = lerp(ax, bx, k / n), v = lerp(ay, by, k / n), x = floor(u + (noise2(u / 13, v / 13, this.salt + 61) - 0.5) * 7), y = floor(v + (noise2(u / 13, v / 13, this.salt + 62) - 0.5) * 7); if (run % 24 < 6) continue;
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (this.wild(x + dx, y + dy)) this.put(x + dx, y + dy, T.CRATER, YARD);
        if (noise2(u / 26, v / 26, this.salt + 63) < 0.3) continue;
        for (const d of [3, 4, 5]) { const px = round(x + ox * d), py = round(y + oy * d), h = hash2(px, py, this.salt + 64); if (this.wild(px, py)) this.put(px, py, (run + d) % 3 === 0 ? T.TREE : h < (arid ? 0.6 : 0.75) ? T.BUSH : this.earth(px, py), YARD); }
      }
    }
  }
  wild(x, y) { return this.in(x, y) && this.use[y * W + x] === FREE && !inZone(x, y, 2); }
  farmland() {
    const rng = this.rng;
    if (rng.chance(0.5)) this.river(this.biome === 'arid' ? 'wadi' : 'river');
    const wd = this.water ? this.distance(WATER, WADI) : null;
    const slots = this.slots((x, y) => wd && wd[y * W + x] < 22), hub = { x: clamp(slots[0].x, scaled(84), W - scaled(84)), y: clamp(slots[0].y, scaled(70), H - scaled(70)) };
    if (BIG) this.ashore(hub); else if (wd) while (wd[hub.y * W + hub.x] < 24 && hub.x < W - scaled(90)) hub.x += 4;
    const arms = this.countryRoads(hub, 7, 6, 0), round2 = BIG ? this.byways(arms, hub, F.goals - 3, wd, rng.chance(0.5) ? T.ROAD : T.DIRT) : []; this.crossings();
    this.keyed = true; this.place('the crossroads', hub.x, hub.y, 12); this.map.places.push({ name: 'the crossroads', x: hub.x, y: hub.y, r: 12 });
    const outer = rng.shuffle(['the barn', 'the orchard', 'the granary']);
    this.siteNear('the farmhouse', slots[2], T.DIRT, 5); this.siteNear(outer[0], slots[1], T.DIRT, 5); this.keyed = false;
    if (BIG) this.outer(slots.slice(3), ['the mill', 'the chapel', 'the dairy', 'the sawmill'], T.DIRT, 5);
    this.siteNear(outer[1], BIG ? this.emptiest() : this.somewhere(), T.DIRT, 5);
    if (BIG || rng.chance(0.6)) this.siteNear(outer[2], BIG ? this.emptiest() : this.somewhere(), T.DIRT, 5);
    if (BIG) for (const n of rng.shuffle(MORE.farmland.filter(q => !this.names.some(p => p.name === q))).slice(0, F.goals - 3)) this.siteNear(n, this.emptiest(), T.DIRT, 5);
    // A few cottages near the crossroads, so that it is worth holding.
    for (const q of round2) for (const h of [true, false]) this.lots(q.line, h, q, 46, 0.45); // a hamlet at the bend
    if (BIG) this.fieldBarns(F.goals - 1);
    for (let k = 0; k < big(4, 3 + F.goals); k++) {
      const site = this.findSite(18, 24, { x: hub.x + rng.range(-22, 22), y: hub.y + rng.range(-22, 22) }, 34); if (site && site.d < 6) this.houseLot(site.r, site.front, false);
    }
    if (BIG) this.closes();
    this.woods(this.theme.woods + 1, slots); this.fields({ min: 38, max: 84 }); this.shellHoles(9);
  }

  // ------------------------------------------------------------ town and industry
  // Cuts the map into blocks with streets of falling width. Streets stop at the street they meet, so the result has
  // the T-junctions and uneven blocks of a grown town instead of a chessboard.
  blocks({ main, maxU, maxV, minU = 26, minV = 24, mainWidth = 10, mainWalk = 3, side = [8, 2], lane = [6, 2], alley = lane, whole = 0 }) { // whole: the chance that a large block is not cut any further
    const rng = this.rng, out = [], street = (vert, c, a, b, [w, walk], cls) => { // c = middle of the street, a..b along it
      this.streets.push({ inner: true, vert, pos: c, a, b, w });
      const e0 = a <= 0, e1 = b >= (vert ? H : W), lo = e0 ? -3 : a - 4, hi = e1 ? (vert ? H : W) + 3 : b + 4;
      this.road(vert ? [[c, lo], [c, hi]] : [[lo, c], [hi, c]], w, { walk, bend: false, flat: true, cls });
      if (e0) this.streets.push({ edge: vert ? 'north' : 'west', pos: c, width: w, cls }); if (e1) this.streets.push({ edge: vert ? 'south' : 'east', pos: c, width: w, cls });
    };
    this.streets = this.streets || []; this.street = street;
    const cut = (r, vert, c, spec, cls) => {
      const half = spec[0] / 2 + spec[1]; street(vert, c, vert ? r.y : r.x, vert ? r.y + r.h : r.x + r.w, spec, cls);
      return vert ? [{ x: r.x, y: r.y, w: c - half - r.x, h: r.h }, { x: c + half, y: r.y, w: r.x + r.w - c - half, h: r.h }]
        : [{ x: r.x, y: r.y, w: r.w, h: c - half - r.y }, { x: r.x, y: c + half, w: r.w, h: r.y + r.h - c - half }];
    };
    this.cutBlock = cut;
    const split = (r, depth) => {
      const wide = r.w / maxU, tall = r.h / maxV; if (r.w < 6 || r.h < 6) return;
      if (wide <= 1 && tall <= 1) { out.push(r); return; }
      if (whole && depth > 1 && wide < 1.9 && tall < 1.9 && !EDGES.some(e => { const Z = ZONES[e]; return r.x < Z.x + Z.w && r.x + r.w > Z.x && r.y < Z.y + Z.h && r.y + r.h > Z.y; }) && rng.chance(whole)) { out.push(r); return; }
      const vert = wide <= 1 ? false : tall <= 1 ? true : wide > tall * rng.range(0.6, 1.5), L = vert ? r.w : r.h, o = vert ? r.x : r.y;
      const spec = depth < big(1, 2) ? side : depth < big(3, 4) ? lane : alley, room = (vert ? minU : minV) + spec[0] / 2 + spec[1]; if (L < room * 2) { out.push(r); return; }
      let c = round(o + clamp(L * rng.range(0.3, 0.7), room, L - room));
      // A near miss with a street across the way looks like a mistake: line up with it, or stay well clear.
      const near = this.streets.find(s => s.inner && s.vert === vert && Math.abs(s.pos - c) < 11 && s.pos - o >= room && o + L - s.pos >= room); if (near) c = near.pos;
      for (const q of cut(r, vert, c, spec, depth === 0 ? 'street' : 'lane')) split(q, depth + 1);
    };
    // The main road first, then each half on its own, so that the side streets do not line up across it.
    this.mainAt = round((main === 'v' ? W : H) / 2 + rng.range(-14, 14) * K);
    if (this.water) { // the main road crosses the canal
      const w = this.water, m = w.vert ? w.pts[0][0] : w.pts[0][1], k = w.width / 2 + 8, c = this.mainAt;
      this.road(w.vert ? [[m - k, c], [m + k, c]] : [[c, m - k], [c, m + k]], mainWidth, { walk: mainWalk, bend: false, flat: true, cls: 'bridge' });
    }
    for (const r of this.regions) {
      const v = main === 'v'; if (!main || (v ? r.w < 90 : r.h < 90)) { split(r, 0); continue; }
      const c = this.mainAt;
      for (const q of cut(r, v, c, [mainWidth, mainWalk], 'main')) split(q, 0);
    }
    return out;
  }
  townExits() { // hand the streets that reach the edge to the links, add one where a link has none
    const taken = new Set(), mid = e => (e === 'west' || e === 'east' ? H : W) / 2, rank = { main: 0, street: 1, lane: 2 };
    for (const w of this.wantedExits()) {
      const c = this.streets.filter(s => s.edge === w.edge && !taken.has(s)).sort((a, b) => rank[a.cls] - rank[b.cls] || Math.abs(a.pos - mid(a.edge)) - Math.abs(b.pos - mid(b.edge)))[0];
      if (c) { taken.add(c); this.exit(c.edge, c.pos, c.width, w.link); }
    }
    for (const s of this.streets) if (s.edge && !taken.has(s)) this.exit(s.edge, s.pos, s.width);
  }
  // Every edge needs as many streets as it has links. Cuts the largest block on that edge until it does.
  enoughStreets(blocks) {
    const want = this.wantedExits();
    for (const e of EDGES) for (let guard = 0; guard < 4; guard++) {
      if (this.streets.filter(s => s.edge === e).length >= want.filter(w => w.edge === e).length) break;
      const v = e === 'north' || e === 'south', on = blocks.filter(b => (e === 'west' ? b.x <= 1 : e === 'east' ? b.x + b.w >= W - 1 : e === 'north' ? b.y <= 1 : b.y + b.h >= H - 1));
      const b = on.sort((p, q) => (v ? q.w - p.w : q.h - p.h))[0]; if (!b || (v ? b.w : b.h) < 26) break;
      blocks.splice(blocks.indexOf(b), 1); blocks.push(...this.cutBlock(b, v, round((v ? b.x + b.w / 2 : b.y + b.h / 2)), [6, 2], 'lane'));
    }
    return blocks;
  }
  // Gives the blocks that touch a zone some open ground: at least one per edge, more by chance. Returns what is left to build on.
  openGround(blocks, kinds) {
    const rng = this.rng, out = [], opened = Object.fromEntries(EDGES.map(e => [e, 0]));
    const overlap = (b, Z) => Math.max(0, Math.min(b.x + b.w, Z.x + Z.w) - Math.max(b.x, Z.x)) * Math.max(0, Math.min(b.y + b.h, Z.y + Z.h) - Math.max(b.y, Z.y));
    const list = blocks.map(b => { const o = EDGES.map(e => [e, overlap(b, ZONES[e])]).sort((p, q) => q[1] - p[1])[0]; return { b, edge: o[1] > 120 ? o[0] : null, a: o[1] }; }).sort((p, q) => q.a - p.a);
    for (const { b, edge } of list) {
      if (!edge || (opened[edge] >= big(1, 2) && !rng.chance(0.2))) { out.push(b); continue; }
      opened[edge]++; const Z = ZONES[edge], v = edge === 'north' || edge === 'south', deep = v ? b.h : b.w, keep = deep - (DEEP - (edge === 'west' ? b.x : edge === 'east' ? W - b.x - b.w : edge === 'north' ? b.y : H - b.y - b.h));
      let open = b;
      if (keep >= 15) { // only the outer part is open, the rest still gets houses
        const cutAt = deep - keep;
        open = edge === 'west' ? { ...b, w: cutAt } : edge === 'east' ? { ...b, x: Z.x, w: b.x + b.w - Z.x } : edge === 'north' ? { ...b, h: cutAt } : { ...b, y: Z.y, h: b.y + b.h - Z.y };
        out.push(edge === 'west' ? { ...b, x: b.x + cutAt, w: keep } : edge === 'east' ? { ...b, w: keep } : edge === 'north' ? { ...b, y: b.y + cutAt, h: keep } : { ...b, h: keep });
      }
      this.openLot(open, rng.pick(kinds));
    }
    return out;
  }
  openLot(r, kind) {
    const rng = this.rng, G = [{ side: 'n', at: 0.5, len: 8 }, { side: 's', at: 0.5, len: 8 }, { side: 'w', at: 0.5, len: 8 }, { side: 'e', at: 0.5, len: 8 }], f = frame(r, r.w >= r.h ? 'n' : 'w');
    if (kind === 'park') {
      this.softFill(r, this.biome === 'arid' ? T.SAND : T.GRASS, YARD);
      const p = f.rect(0, floor(f.V / 2) - 1, f.U, 3), q = f.rect(floor(f.U / 2) - 1, 0, 3, f.V); this.softFill(p, T.PAVEMENT, KEEP); this.softFill(q, T.PAVEMENT, KEEP);
      for (let v = 3; v < f.V - 2; v += 8) for (let u = 3; u < f.U - 2; u += 8) if (rng.chance(0.75)) this.tree(...f.at(u + rng.int(-1, 1), v + rng.int(-1, 1)));
      this.scatter(r, r.w * r.h / 130, T.BUSH); this.ring(r, rng.chance(0.5) ? T.HEDGE : T.LOWWALL, { gates: G });
    } else if (kind === 'parking') {
      this.softFill(r, T.CONCRETE, YARD); this.ring(r, T.LOWWALL, { gates: G });
      for (let v = 4; v < f.V - 6; v += 13) for (let u = 4; u < f.U - 4; u += 4) if (rng.chance(0.28)) { const c = f.rect(u, v, 2, 4); this.car(c.x, c.y, c.w > c.h); }
    } else if (kind === 'waste') { // cleared ground with what is left of a building
      this.ground(r); for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (hash2(x, y, this.salt + 5) < 0.3) this.soft(x, y, T.DIRT);
      if (r.w > 22 && r.h > 20) this.ruin({ x: r.x + rng.int(3, r.w - 17), y: r.y + rng.int(3, r.h - 14), w: 13, h: 10 });
      this.scatter(r, r.w * r.h / 70, T.BUSH); this.scatter(r, r.w * r.h / 130, T.RUBBLE);
      for (let k = 0; k < 3; k++) this.crater(rng.int(r.x + 3, r.x + r.w - 4), rng.int(r.y + 3, r.y + r.h - 4), rng.range(1.4, 2.4));
      this.ring(r, T.FENCE, { gates: G });
    } else { // 'yard': an industrial storage yard
      this.softFill(r, T.CONCRETE, YARD); this.ring(r, T.FENCE, { gates: G }); this.stacks(f, 0.42);
    }
  }
  // Houses shoulder to shoulder round a courtyard, with a passage or two leading in.
  housingBlock(r) {
    const x0 = Math.max(r.x, 2), y0 = Math.max(r.y, 2); r = { x: x0, y: y0, w: Math.min(r.x + r.w, W - 2) - x0, h: Math.min(r.y + r.h, H - 2) - y0 }; // blocks may run off the map
    const rng = this.rng; if (r.w < 9 || r.h < 9) { this.openLot(r, 'park'); return; }
    this.softFill(r, this.biome === 'arid' ? T.DIRT : rng.chance(0.5) ? T.GRASS : T.PAVEMENT, YARD);
    const thin = Math.min(r.w, r.h), f = frame(r, r.w >= r.h ? (rng.chance(0.5) ? 'n' : 's') : rng.chance(0.5) ? 'w' : 'e');
    if (thin < 27) { // one row, yards behind
      const d = thin < 17 ? thin : rng.int(10, 12); this.row(f, 0, f.U, d, true);
      if (thin >= 17) { const y = f.rect(0, d, f.U, f.V - d); this.yards(y, frame(y, f.front)); } return;
    }
    const d = rng.int(9, 11), a = frame(r, 'n'), b = frame(r, 's'), c = frame(r, 'w'), e = frame(r, 'e');
    let gaps = this.row(a, 0, a.U, d, false); gaps += this.row(b, 0, b.U, d, gaps === 0);
    if (r.h - 2 * d > 13) { this.row(c, d + 2, c.U - d - 2, d - 1, false); this.row(e, d + 2, e.U - d - 2, d - 1, false); }
    const inner = inset(r, d); this.yards(inner, frame(inner, 'n'));
  }
  row(f, u0, u1, depth, needGap) {
    const rng = this.rng; let gaps = 0, count = 0;
    for (let u = u0; u < u1;) {
      const left = u1 - u; if (left < 7) break;
      let w = rng.int(9, 15); if (left - w < 8) w = left <= 17 ? left : left - 9;
      const set = depth < 12 && rng.chance(0.2) ? 1 : 0, r = f.rect(u, set, w, depth - set);
      if (rng.chance(0.09)) this.ruin(r);
      else if (this.isBuildable(r)) this.build(r, { style: rng.chance(0.35) ? 'shop' : w * depth > 150 ? 'corridor' : 'house', front: f.front, floors: rng.int(2, 4) });
      u += w; count++;
      if (u1 - u > 11 && ((needGap && !gaps) || rng.chance(0.24))) { const g = rng.int(3, 4); this.softFill(f.rect(u, 0, g, depth), T.PAVEMENT, KEEP); u += g; gaps++; }
    }
    return gaps + (count ? 0 : 1);
  }
  isBuildable(r) { for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (!this.in(x, y) || this.use[y * W + x] > KEEP) return false; return r.x > 0 && r.y > 0 && r.x + r.w < W && r.y + r.h < H; }
  yards(r, f) { // courtyards: low walls between plots, sheds, trees, bins
    const rng = this.rng; if (f.V < 3) return;
    for (let u = rng.int(8, 13); u < f.U - 5; u += rng.int(9, 15)) {
      const gap = rng.int(1, Math.max(1, f.V - 4)); for (let v = 0; v < f.V; v++) if (v < gap || v > gap + 2) this.soft(...f.at(u, v), rng.chance(0.06) ? T.RUBBLE : T.LOWWALL);
    }
    for (let k = 0; k < r.w * r.h / 260; k++) { const s = { x: rng.int(r.x + 1, Math.max(r.x + 1, r.x + r.w - 7)), y: rng.int(r.y + 1, Math.max(r.y + 1, r.y + r.h - 7)), w: 6, h: 5 }; if (rng.chance(0.6) && this.isClear(s)) this.build(s, { style: 'shed', front: rng.pick(['n', 'e', 's', 'w']), back: false }); }
    for (let k = 0; k < r.w * r.h / 70; k++) this.tree(rng.int(r.x, r.x + r.w - 1), rng.int(r.y, r.y + r.h - 1));
    this.scatter(r, r.w * r.h / 90, T.BUSH); this.box(rng.int(r.x, r.x + r.w - 1), rng.int(r.y, r.y + r.h - 1), 2, 2, T.CONTAINER);
  }
  isClear(r) { for (let y = r.y - 2; y < r.y + r.h + 2; y++) for (let x = r.x - 2; x < r.x + r.w + 2; x++) if (!this.in(x, y) || this.use[y * W + x] !== YARD || TILES[this.t[y * W + x]].inf > 1.4) return false; return true; }
  // The side of a block that faces the widest street.
  bestFront(r) {
    let best = 'n', bw = -1;
    for (const s of ['n', 's', 'w', 'e']) {
      const S = this.side(r, s), [x, y] = S.at(floor(S.n / 2)); let w = 0;
      for (let k = 1; k < 18; k++) { const px = x + S.out[0] * k, py = y + S.out[1] * k; if (!this.in(px, py)) break; const u = this.use[py * W + px]; if (u !== ROAD && u !== WALK) break; w++; }
      w += Math.min(S.n, 40) * 0.1; if (w > bw) { bw = w; best = s; }
    }
    return best;
  }
  // Landmarks go to the blocks nearest to the slots, then to whatever large blocks remain.
  assign(blocks, slots, names) {
    const rng = this.rng, left = [...blocks], fits = (b, n) => { const s = SITES[n]; return (b.w >= s.bu + 2 && b.h >= s.bv + 3) || (b.h >= s.bu + 2 && b.w >= s.bv + 3); };
    const put = (n, x, y, limit) => {
      let best = null, bd = limit;
      for (const b of left) {
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2, d = far(cx, cy, x, y); if (d >= bd || !fits(b, n) || EDGES.some(e => inRect(ZONES[e], cx, cy)) || ((cx < 56 || cx > W - 56) && (cy < 42 || cy > H - 42))) continue;
        if (this.names.some(p => far(p.x, p.y, cx, cy) < 38)) continue; best = b; bd = d;
      }
      if (!best) return false; left.splice(left.indexOf(best), 1);
      const s = SITES[n], needH = s.bu + 2, front0 = this.bestFront(best), ok = q => frame(best, q).U >= needH && frame(best, q).V >= s.bv + 1;
      const front = ok(front0) ? front0 : ['n', 'w', 's', 'e'].find(ok) || front0, f = frame(best, front);
      // A large block keeps houses beside the landmark.
      const U = Math.min(f.U, s.U + 6); let u0 = rng.chance(0.5) ? 0 : f.U - U; const spare = f.U - U; if (spare < 11) u0 = 0;
      const V = f.V - s.V > 14 ? s.V : f.V, own = spare < 11 ? f.U : U;
      this.landmark(n, f.rect(u0, 0, own, V), front);
      if (V < f.V) left.push(f.rect(u0, V + 1, own, f.V - V - 1));
      if (spare >= 11) left.push(f.rect(u0 ? 0 : U + 1, 0, spare - 1, f.V));
      return true;
    };
    const order = [...names]; this.keyed = true;
    for (const s of slots) for (let tries = 0; tries < order.length; tries++) { const n = order[tries]; if (put(n, s.x, s.y, 70)) { order.splice(order.indexOf(n), 1); break; } }
    this.keyed = false; for (const n of [...order]) { const p = this.somewhere(); put(n, p.x, p.y, 90); }
    return left;
  }
  townLayout() { // which way the main road runs, and whether water or rail splits the map first
    const e = this.wantedExits().map(w => w.edge), h = e.includes('west') && e.includes('east'), v = e.includes('north') && e.includes('south');
    return h && v ? (this.rng.chance(0.6) ? 'h' : 'v') : v ? 'v' : 'h';
  }
  canalSplit(quay, tile) { // a straight canal with a drivable quay on both banks; the main road crosses it at a right angle
    const main = this.townLayout(); this.water = { vert: main === 'h' }; const w = this.river('canal'), c = w.vert ? w.pts[0][0] : w.pts[0][1], half = w.width / 2, out = [];
    for (const s of [-1, 1]) {
      const m = c + s * (half + quay / 2), bank = floor(c + s * (half + 0.5));
      this.road(w.vert ? [[m, -3], [m, H + 3]] : [[-3, m], [W + 3, m]], quay, { tile, bend: false, cls: 'quay' });
      for (let k = 0; k < (w.vert ? H : W); k++) if (k % 26 > 5) { const x = w.vert ? bank : k, y = w.vert ? k : bank; if (this.in(x, y) && this.use[y * W + x] === ROAD && !inZone(x, y)) this.put(x, y, T.LOWWALL); }
    }
    const a = c - half - quay, b = c + half + quay;
    out.push(w.vert ? { x: 0, y: 0, w: a, h: H } : { x: 0, y: 0, w: W, h: a }, w.vert ? { x: b, y: 0, w: W - b, h: H } : { x: 0, y: b, w: W, h: H - b });
    this.regions = out; return main;
  }
  urban() {
    const rng = this.rng, canal = this.biome !== 'arid' && rng.chance(0.3); this.regions = [{ x: 0, y: 0, w: W, h: H }];
    const main = canal ? this.canalSplit(6, T.PAVEMENT) : this.townLayout();
    let blocks = this.blocks({ main, maxU: 62, maxV: 54, alley: [4, 2], whole: big(0, 0.2) }).filter(b => b.w > 5 && b.h > 5); blocks = this.enoughStreets(blocks);
    if (canal) this.crossings(T.ROAD);
    const wd = canal ? this.distance(WATER) : null, slots = this.slots((x, y) => wd && wd[y * W + x] < 24);
    let rest = this.openGround(blocks, ['park', 'park', 'parking', 'waste']);
    rest = this.assign(rest, slots, ['the station', ...rng.shuffle(['the cinema', 'the bank', 'the tower block', 'the market', ...(BIG ? MORE.urban : [])])]);
    // One block near the middle stays open as the town square.
    const hub = slots[0], sq = rest.filter(b => b.w > 18 && b.h > 16 && !inZone(b.x + b.w / 2, b.y + b.h / 2)).sort((a, b) => far(a.x + a.w / 2, a.y + a.h / 2, hub.x, hub.y) - far(b.x + b.w / 2, b.y + b.h / 2, hub.x, hub.y))[0];
    if (sq && (!BIG || far(sq.x + sq.w / 2, sq.y + sq.h / 2, hub.x, hub.y) < 110)) { rest = rest.filter(b => b !== sq); this.townSquare(sq); }
    if (BIG) rest = this.quarters(rest);
    for (const b of rest) this.housingBlock(b);
    this.streetLife(16, 46); this.townExits(); this.shellHoles(9);
    for (const rd of this.roads) if (rd.width >= 8 && rng.chance(0.7)) this.barricade(rd);
  }
  // A larger town is not one kind of street all over: a park, flats on lawns, and houses with gardens where the town ends. Returns what is left for the ordinary blocks.
  quarters(blocks) {
    const rng = this.rng, rim = b => Math.max(Math.abs(b.x + b.w / 2 - W / 2) / (W / 2), Math.abs(b.y + b.h / 2 - H / 2) / (H / 2)); let flats = 0, parks = 0;
    return blocks.filter(b => {
      const at = rim(b), large = b.w > 60 && b.h > 44;
      if (at > 0.66 && b.w > 24 && b.h > 24 && rng.chance((at - 0.5) * 1.7)) { this.outskirts(b); return false; }
      if (large && parks < F.goals - 3 && at < 0.72 && rng.chance(0.5)) { parks++; this.park(b); return false; }
      if (b.w * b.h > 4600 || (b.w > 40 && b.h > 34 && flats < F.goals && rng.chance(large ? 0.75 : 0.14))) { flats++; this.estate(b); return false; } // the first: nobody wants a courtyard the size of a football field
      return true;
    });
  }
  clip(r, m = 2) { const x = Math.max(r.x, m), y = Math.max(r.y, m); return { x, y, w: Math.min(r.x + r.w, W - m) - x, h: Math.min(r.y + r.h, H - m) - y }; }
  outskirts(r) { // houses in their gardens, back to back
    r = this.clip(r); const rng = this.rng, f = frame(r, r.w >= r.h ? 'n' : 'w'), two = f.V >= 36, d = two ? floor(f.V / 2) : f.V; this.ground(r);
    for (const [front, v0] of two ? [[f.front, 0], [f.back, f.V - d]] : [[f.front, 0]]) for (let u = 0; u < f.U - 13;) {
      const left = f.U - u; let w = rng.int(15, 21); if (left - w < 14) w = left < 25 ? left : left >> 1;
      const lot = f.rect(u, v0, w, d); u += w; if (d > 30) { const g = frame(lot, front), low = g.rect(0, 30, w, d - 30); this.ground(low); this.scatter(low, 5, T.BUSH); this.houseLot(g.rect(0, 0, w, 30), front, false); } else this.houseLot(lot, front, false);
    }
  }
  estate(r) { // long blocks of flats side by side, with lawns and parked cars between them
    r = this.clip(r); const rng = this.rng, f = frame(r, r.w >= r.h ? 'n' : 'w'), n = Math.max(1, floor((f.V - 4) / 27)), gap = (f.V - n * 12) / (n + 1); this.softFill(r, this.biome === 'arid' ? T.SAND : T.GRASS, YARD);
    for (let k = 0; k < n; k++) for (let v = round(gap + k * (12 + gap)), u = 4; u < f.U - 20;) {
      const room = f.U - 4 - u, w = room < 36 ? room : Math.min(rng.int(26, 34), room); if (w < 16) break;
      this.build(f.rect(u, v, w, 12), { style: 'corridor', front: f.front, floors: rng.int(4, 6) }); u += w + rng.int(7, 11);
    }
    for (let k = 0; k <= n; k++) { const v = round(k * (12 + gap)), strip = f.rect(2, v + 2, f.U - 4, Math.max(2, round(gap) - 4)); for (let q = r.w * r.h / 900; q > 0; q--) { this.tree(rng.int(strip.x, strip.x + strip.w - 1), rng.int(strip.y, strip.y + strip.h - 1)); const c = f.rect(rng.int(4, f.U - 8), v + rng.int(3, Math.max(3, round(gap) - 6)), 2, 4); if (rng.chance(0.6)) this.car(c.x, c.y, c.w > c.h); } }
    this.scatter(r, r.w * r.h / 90, T.BUSH); this.map.places.push({ name: 'the flats', x: r.x + r.w / 2, y: r.y + r.h / 2, r: Math.min(r.w, r.h) / 2 });
  }
  park(r) { // paths, trees in groups, and a pond in the middle
    r = this.clip(r, 1); this.openLot(r, 'park'); const cx = r.x + r.w / 2, cy = r.y + r.h / 2, R = Math.min(r.w, r.h) * 0.19;
    if (this.biome !== 'arid') for (let y = floor(cy - R * 2); y < cy + R * 2; y++) for (let x = floor(cx - R * 2.4); x < cx + R * 2.4; x++) {
      const d = far((x - cx) / 1.5, y - cy, 0, 0) / R + (noise2(x / 7, y / 7, this.salt + 61) - 0.5) * 0.7; if (!this.in(x, y) || this.use[y * W + x] > KEEP) continue;
      if (d < 1) this.put(x, y, T.WATER, BUILD); else if (d < 1.25) this.put(x, y, T.PAVEMENT, KEEP); // a path round it
    }
    for (let k = 0; k < r.w * r.h / 420; k++) { const x = this.rng.int(r.x + 3, r.x + r.w - 4), y = this.rng.int(r.y + 3, r.y + r.h - 4); for (let q = 0; q < 6; q++) this.soft(x + this.rng.int(-3, 3), y + this.rng.int(-3, 3), q < 3 ? T.BUSH : T.TREE); }
    this.map.places.push({ name: 'the park', x: cx, y: cy, r: Math.min(r.w, r.h) / 2 });
  }
  townSquare(r) {
    const f = frame(r, 'n'), rng = this.rng, U = Math.min(f.U, 46), rest = f.U - U; this.softFill(r, T.PAVEMENT, YARD);
    if (rest > 10) this.row(frame(f.rect(U + 1, 0, rest - 1, f.V), 'w'), 0, f.V, Math.min(12, rest - 1), true);
    const cx = floor(U / 2), cy = floor(f.V / 2);
    this.disc(...f.at(cx, cy), 2, T.LOWWALL, YARD); this.put(...f.at(cx, cy), T.RUBBLE); // a broken fountain
    for (let u = 3; u < U - 2; u += 7) for (const v of [2, f.V - 3]) this.tree(...f.at(u, v));
    for (let v = 8; v < f.V - 7; v += 6) for (let u = 5; u < U - 6; u += 8) if (rng.chance(0.55) && Math.abs(u - cx) + Math.abs(v - cy) > 5) this.box(...f.at(u, v), 4, 1, rng.chance(0.8) ? T.LOWWALL : T.SANDBAG); // stalls
    this.map.places.push({ name: 'the square', x: f.at(cx, cy)[0], y: f.at(cx, cy)[1], r: Math.min(U, f.V) / 2 });
  }
  barricade(rd) { // concrete blocks that narrow a street without closing it
    const [ax, ay] = rd.line[0], [bx, by] = rd.line.at(-1), k = this.rng.range(0.3, 0.7), x = lerp(ax, bx, k), y = lerp(ay, by, k), h = Math.abs(bx - ax) > Math.abs(by - ay), s = this.rng.chance(0.5) ? 1 : -1;
    if (inZone(x, y, 4)) return; const half = rd.width / 2 + rd.walk;
    for (let d = 0.5; d < half; d++) { const px = floor(h ? x : x + s * d), py = floor(h ? y + s * d : y); if (d > half - (rd.width - 3) / 2 - rd.walk + 1 && this.in(px, py) && this.use[py * W + px] !== BUILD && this.use[py * W + px] !== KEEP && TILES[this.t[py * W + px]].inf < 2) this.put(px, py, T.LOWWALL); }
  }
  industrial() {
    const rng = this.rng, canal = this.biome !== 'arid' ? rng.chance(0.5) : rng.chance(0.25); this.regions = [{ x: 0, y: 0, w: W, h: H }];
    let main;
    if (canal) main = this.canalSplit(6, T.CONCRETE);
    else { // a railway beside the main road
      main = this.townLayout(); const v = main === 'v', L = v ? H : W, B = v ? W : H, half = big(7, 11), tracks = big([-3, 3], [-6, 0, 6]);
      const off = () => (BIG ? round((DEEP + (v ? ZONES.north.x : ZONES.west.y)) / 2) + rng.int(-3, 3) : rng.int(46, 54)), c = rng.chance(0.5) ? off() : B - off();
      const line = v ? [[c, -3], [c, L + 3]] : [[-3, c], [L + 3, c]]; this.road(line, half * 2, { tile: T.DIRT, bend: false, cls: 'rail' });
      for (const o of tracks) this.map.features.push({ type: 'rail', pts: v ? [[c + o, 0], [c + o, H]] : [[0, c + o], [W, c + o]], width: 3 });
      for (const o of tracks.map(q => q - 1)) for (let k = rng.int(36, 70); k < L - 48;) { // strings of goods wagons
        const n = rng.int(1, 3); for (let q = 0; q < n && k < L - 48; q++, k += 13) { const x = v ? c + o : k, y = v ? k : c + o; if (!inZone(x, y, 3)) this.box(x, y, v ? 3 : 12, v ? 12 : 3, T.CONTAINER); }
        k += rng.int(12, 46);
      }
      this.regions = v ? [{ x: 0, y: 0, w: c - half, h: H }, { x: c + half, y: 0, w: W - c - half, h: H }] : [{ x: 0, y: 0, w: W, h: c - half }, { x: 0, y: c + half, w: W, h: H - c - half }];
      this.map.places.push({ name: 'the railway', x: v ? c : W / 2, y: v ? H / 2 : c, r: 8 });
    }
    let blocks = this.blocks({ main, maxU: 86, maxV: 66, minU: 40, minV: 34, mainWidth: 10, mainWalk: 2, side: [8, 1], lane: [6, 1], whole: big(0, 0.22) }).filter(b => b.w > 5 && b.h > 5); blocks = this.enoughStreets(blocks);
    if (canal) this.crossings(T.CONCRETE);
    const wd = canal ? this.distance(WATER) : null, slots = this.slots((x, y) => wd && wd[y * W + x] < 24);
    let rest = this.openGround(blocks, ['yard', 'yard', 'waste', 'parking']);
    rest = this.assign(rest, slots, ['the warehouse', ...rng.shuffle(['the depot', 'the workshop', 'the silo', 'the plant office', ...(BIG ? MORE.industrial : [])])]);
    for (const b of rest) if (BIG && b.w * b.h > 5200) this.works(b); else this.plant(b);
    this.streetLife(30, 80); this.townExits(); this.shellHoles(12);
  }
  stacks(f, fill) { // rows of containers, two deep here and there, with lanes wide enough for a truck
    const rng = this.rng, long = rng.chance(0.5) ? 12 : 6;
    for (let v = 7; v < f.V - 6; v += 10) for (let u = 4; u < f.U - long - 3; u += long + 1 + (rng.chance(0.2) ? 6 : 0)) {
      if (!rng.chance(fill)) continue; const b = f.rect(u, v, long, 3); this.box(b.x, b.y, b.w, b.h, T.CONTAINER);
      if (rng.chance(0.3)) this.box(...Object.values(f.rect(u, v + 3, long, 1)), T.LOWWALL); // pallets against the stack
    }
  }
  works(r) { // a whole factory behind one fence: halls, tanks and stacks with lanes between them
    r = this.clip(r, 1); const rng = this.rng, nx = Math.max(1, round(r.w / 50)), ny = Math.max(1, round(r.h / 42)), cw = floor(r.w / nx), ch = floor(r.h / ny); this.softFill(r, T.CONCRETE, YARD);
    const kinds = rng.shuffle(['hall', 'hall', 'stacks', 'hall', 'tanks', 'stacks', 'hall', 'scrap']); let k = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const c = { x: r.x + i * cw + 5, y: r.y + j * ch + 5, w: cw - 10, h: ch - 10 }, f = frame(c, c.w >= c.h ? 'n' : 'w'), kind = kinds[k++ % kinds.length];
      if (kind === 'hall') { const bu = Math.min(f.U, rng.int(26, 46)), bv = Math.min(f.V, rng.int(15, 26)), u = rng.int(0, f.U - bu); this.build(f.rect(u, f.V - bv, bu, bv), { style: 'hall', front: f.front, floors: rng.int(1, 3) }); for (let q = 0; q < 3; q++) this.box(...f.at(rng.int(0, f.U - 7), rng.int(0, Math.max(0, f.V - bv - 4))), 3, 2, T.CONTAINER); }
      else if (kind === 'stacks') this.stacks(frame({ x: c.x - 4, y: c.y - 4, w: c.w + 8, h: c.h + 8 }, f.front), 0.8);
      else if (kind === 'tanks') { for (let v = 5; v < f.V - 4; v += 11) for (let u = 5; u < f.U - 4; u += 11) if (rng.chance(0.85)) this.disc(...f.at(u, v), rng.int(3, 4), T.CONTAINER); }
      else { this.softFill(c, T.DIRT, YARD); for (let q = 0; q < c.w * c.h / 70; q++) { const h = rng.chance(0.5); this.box(rng.int(c.x, c.x + c.w - 5), rng.int(c.y, c.y + c.h - 5), h ? 4 : 2, h ? 2 : 4, rng.chance(0.7) ? T.WRECK : T.RUBBLE); } }
    }
    const G = []; for (const side of ['n', 'e', 's', 'w']) for (const at of [0.22, 0.78]) G.push({ side, at, len: 8 }); this.ring(r, T.FENCE, { gates: G });
  }
  plant(r) { // an ordinary industrial plot
    const rng = this.rng, front = this.bestFront(r), f = frame(r, front), kind = r.w < 20 || r.h < 18 ? 'verge' : BIG ? (this.plots ||= this.deck(['hall', 'hall', 'hall', 'hall', 'containers', 'containers', 'containers', 'tanks', 'tanks', 'scrap']))() : rng.pick(['hall', 'hall', 'hall', 'containers', 'containers', 'tanks', 'scrap']);
    const G = [{ side: front, at: 0.2, len: 8 }, { side: front, at: 0.8, len: 8 }, { side: f.back, at: rng.range(0.3, 0.7), len: 7 }, { side: f.horiz ? 'e' : 's', at: 0.5, len: 6 }];
    if (kind === 'verge') { // a leftover strip: rough grass, trees, a transformer house
      this.ground(r); this.scatter(r, r.w * r.h / 22, T.BUSH); for (let k = 0; k < r.w * r.h / 45; k++) this.tree(rng.int(r.x, r.x + r.w - 1), rng.int(r.y, r.y + r.h - 1));
      const s = f.rect(floor(f.U / 2) - 3, 2, 6, 5); if (f.V > 9 && f.U > 9 && this.isOpenPlot(s)) this.build(s, { style: 'shed', front, back: false }); return;
    }
    this.softFill(r, kind === 'scrap' ? T.DIRT : T.CONCRETE, YARD);
    if (kind === 'hall') {
      const bu = Math.min(rng.int(26, big(46, 62)), f.U - 8), bv = Math.min(rng.int(15, big(24, 32)), f.V - 10);
      if (bu > 9 && bv > 8) {
        const u0 = rng.int(2, Math.max(2, f.U - bu - 3)); this.build(f.rect(u0, f.V - bv - 2, bu, bv), { style: 'hall', front, floors: rng.int(1, 2) });
        if (f.U - bu > 16) { const s = f.rect(u0 > f.U / 2 - bu / 2 ? 2 : f.U - 11, f.V - 12, 9, 9); if (this.isOpenPlot(s)) this.build(s, { style: 'house', front }); }
      }
      for (let k = 0; k < 6; k++) { const h = rng.chance(0.5); this.box(...f.at(rng.int(2, f.U - 4), rng.int(2, Math.max(3, f.V - bv - 5))), h ? 6 : 3, h ? 3 : 6, rng.chance(0.75) ? T.CONTAINER : T.WRECK); }
    } else if (kind === 'containers') { // straight stacks with lanes wide enough for a truck
      this.stacks(f, 0.8);
      const s = f.rect(2, 1, 7, 5); if (this.isOpenPlot(s)) this.build(s, { style: 'shed', front, back: false });
    } else if (kind === 'tanks') {
      for (let v = 8; v < f.V - 6; v += 11) for (let u = 8; u < f.U - 7; u += 11) if (rng.chance(0.85)) this.disc(...f.at(u, v), rng.int(3, 4), T.CONTAINER);
      this.ring(f.rect(2, 2, f.U - 4, f.V - 4), T.LOWWALL, { gates: [...G, { side: f.horiz ? 'w' : 'n', at: 0.4, len: 7 }] });
    } else {
      for (let k = 0; k < r.w * r.h / 65; k++) { const h = rng.chance(0.5); this.box(rng.int(r.x + 2, r.x + r.w - 5), rng.int(r.y + 2, r.y + r.h - 5), h ? 4 : 2, h ? 2 : 4, rng.chance(0.7) ? T.WRECK : T.RUBBLE); }
      this.scatter(r, r.w * r.h / 60, T.RUBBLE); this.scatter(r, r.w * r.h / 60, T.BUSH);
    }
    this.ring(r, rng.chance(0.75) ? T.FENCE : T.LOWWALL, { gates: G });
  }

  // ------------------------------------------------------------ airfield
  airfield() {
    const rng = this.rng, ns = this.from === 'north' || this.from === 'south', across = (this.from === 'west' || this.from === 'east') && this.to === OPPOSITE[this.from];
    const vert = across && rng.chance(0.35), L = vert ? H : W, B = vert ? W : H; // the runway runs along L
    // The runway lies towards the attacker when it crosses his way, otherwise to one side. Buildings go beyond it.
    const lowSide = vert ? this.from === 'west' : ns ? this.from === 'north' : rng.chance(0.5), c = scaled(vert ? rng.int(66, 84) : ns ? rng.int(52, 60) : rng.int(56, 66)), half = BIG ? 7 + F.goals : 11; // the runway grows with the field, but not as fast
    const at = b => (lowSide ? b : B - b), R = (a0, a1, b0, b1) => { const p = Math.min(at(b0), at(b1)), q = Math.abs(b1 - b0); return vert ? { x: p, y: a0, w: q, h: a1 - a0 } : { x: a0, y: p, w: a1 - a0, h: q }; };
    const pave = r => this.fill(r, T.CONCRETE, ROAD), taxi = c + half + 15, links = BIG ? [0.08, 0.36, 0.64, 0.91] : [0.09, 0.5, 0.9];
    pave(R(10, L - 10, c - half, c + half)); pave(R(18, L - 18, taxi, taxi + 9));
    this.map.features.push({ type: 'runway', pts: vert ? [[at(c), 10], [at(c), L - 10]] : [[10, at(c)], [L - 10, at(c)]], width: half * 2 });
    for (const k of links) { const a = round(L * k); pave(R(a - 5, a + 5, c + half - 1, taxi + 1)); }
    const slots = this.slots((x, y) => { const b = lowSide ? (vert ? x : y) : B - (vert ? x : y); return b > c - half - 19 && b < taxi + 22; });
    // Apron with a row of hangars behind it, centred on the middle objective.
    const front = vert ? (lowSide ? 'w' : 'e') : lowSide ? 'n' : 's', n = BIG ? F.goals : B - taxi > 92 ? 3 : 2, room = big(84, n * 15 + 24), mid = clamp(round(vert ? slots[0].y : slots[0].x), room, L - room), a0 = mid - round(n * 15);
    pave(R(a0 - 6, a0 + n * 30 + 2, taxi + 8, taxi + 26));
    for (let i = 0; i < n; i++) {
      const r = R(a0 + i * 30 - 2, a0 + i * 30 + 28, taxi + 26, taxi + 48); if (!this.isFree(r) || r.y < 2 || r.y + r.h > H - 2) continue;
      if (i === (n > 2 ? n >> 1 : 0)) this.landmark('the hangar', r, front);
      else { const f = frame(r, front); this.softFill(r, T.CONCRETE, YARD); if (rng.chance(0.2)) this.ruin(f.rect(3, 3, 24, 17)); else this.build(f.rect(3, 3, 24, 17), { style: 'hall', front, floors: 2 }); }
    }
    const camp = BIG ? this.camp(R(round(L * 0.15), round(L * 0.85), taxi + 60, Math.min(B - 42, taxi + 60 + round(118 * K / 1.625))), front, slots) : null;
    this.keyed = true; this.siteNear('the control tower', slots[1], T.CONCRETE, 7); if (BIG) { // the terminal looks out over the taxiway, and what the camp has no room for goes outside it
      const k = mid > L / 2 ? 0.24 : 0.76, q = R(round(L * k), round(L * k) + 1, taxi + 34, taxi + 35), rest = rng.shuffle(['the fuel dump', 'the radar hut']); this.siteNear('the terminal', q, T.CONCRETE, 7);
      for (const s of slots.slice(2)) if (rest.length && !inRect(camp, s.x, s.y, 20)) this.siteNear(rest.pop(), s, T.ROAD, 7);
    } else this.siteNear(rng.pick(['the terminal', 'the fuel dump']), slots[2], T.ROAD, 7);
    this.keyed = false;
    for (const q of ['the radar hut', 'the fuel dump', 'the terminal']) if (!this.names.some(p => p.name === q)) this.siteNear(q, BIG ? this.emptiest() : this.somewhere(), T.ROAD, 7);
    for (let k = 0; k < 3; k++) { // barracks and stores
      const site = this.findSite(20, 16, k ? { x: this.names.at(-1).x + rng.range(-30, 30), y: this.names.at(-1).y + rng.range(-30, 30) } : slots[1], 40); if (!site) continue;
      const f = frame(site.r, site.front); this.ground(site.r); this.build(f.rect(3, 4, 14, 8), { style: 'house', front: site.front });
    }
    // Roads in from every link.
    const seen = {}, ways = this.wantedExits(); if (BIG) for (const edge of EDGES) if (!ways.some(w => w.edge === edge)) ways.push({ edge });
    for (const w of ways) {
      const h = w.edge === 'west' || w.edge === 'east', z = ZONES[w.edge], i = seen[w.edge] = (seen[w.edge] || 0) + 1, lo = h ? z.y : z.x, len = h ? z.h : z.w;
      const pos = round(lo + len * [0.72, 0.28, 0.5][(i - 1) % 3] + rng.range(-6, 6)), [ex, ey] = this.edgePoint(w.edge, pos, 1), [ix, iy] = this.edgePoint(w.edge, pos, 26);
      let bx = W / 2, by = H / 2, bd = Infinity;
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (this.use[y * W + x] === ROAD) { const d = far(x, y, ix, iy); if (d < bd && d > 4) { bd = d; bx = x; by = y; } }
      this.road([this.edgePoint(w.edge, pos), [ix, iy]], 7, { bend: false }); this.carve(ix, iy, bx + 0.5, by + 0.5, 7, { tile: T.ROAD, cls: 'street' }); this.exit(w.edge, pos, 7, w.link);
      this.put(floor(ex), floor(ey), T.ROAD, ROAD);
    }
    for (const a of big([0.2, 0.74], [0.13, 0.24, 0.76, 0.87])) { // blast pens beside the taxiway, open towards it
      const r = R(round(L * a) - 9, round(L * a) + 9, taxi + 10, taxi + 26); if (!this.isFree(r)) continue;
      this.softFill(r, T.CONCRETE, YARD); const f = frame(r, front); for (const [u, v, du, dv] of [[0, 1, 2, f.V - 1], [f.U - 2, 1, 2, f.V - 1], [0, f.V - 2, f.U, 2]]) this.softFill(f.rect(u, v, du, dv), T.SANDBAG);
      if (rng.chance(0.75)) this.aircraft(...f.at(9, 7), vert);
    }
    // Aircraft: some on the apron, one that did not make it on the grass.
    for (let i = 0; i < n; i++) if (rng.chance(0.7)) { const r = R(a0 + i * 30 + 12, a0 + i * 30 + 13, taxi + 15, taxi + 16); this.aircraft(r.x, r.y, vert); }
    const lost = R(round(L * 0.3), round(L * 0.3) + 1, c + 18, c + 19); this.aircraft(lost.x, lost.y, !vert);
    this.woods(this.theme.woods - 1, [...slots, { x: W / 2, y: H / 2 }]);
    // Ditches along the runway and across the grass, sandbag posts, and the marks of an earlier air raid.
    if (BIG) { // farmland again where the mown grass ends: on the far side of the camp, and behind the runway
      const deep = (x, y) => (lowSide ? (vert ? x : y) : B - 1 - (vert ? x : y)), b1 = lowSide ? (vert ? camp.x + camp.w : camp.y + camp.h) : B - (vert ? camp.x : camp.y), wave = (x, y) => (noise2((vert ? y : x) / 40, 7, this.salt + 71) - 0.5) * 16;
      this.outside = (x, y) => { const d = deep(x, y) + wave(x, y); return d < c - half - 24 || d > b1 + 16; };
      this.fieldBarns(F.goals - 2); this.fields({ only: this.outside });
      for (const b of [c - half - 24, b1 + 16]) for (let k = 0; k < L; k++) if (k % 38 > 8) { const p = vert ? [at(b), k] : [k, at(b)], q = round((vert ? p[0] : p[1]) - (lowSide ? 1 : -1) * wave(...p)); this.soft(vert ? q : k, vert ? k : q, T.FENCE); }
    }
    const ditch = (a, b, p) => { const line = []; for (let k = a; k <= b; k += 8) { const q = p + (noise2(k / 30, p, this.salt) - 0.5) * 7, r = at(q); line.push(vert ? [r, k] : [k, r]); } this.ditch(line); };
    ditch(20, L - 20, c - half - 6); ditch(26, L * 0.44, c + half + 7); ditch(L * 0.56, L - 26, c + half + 8); ditch(8, L - 8, taxi + 56); if (c > 60) ditch(10, L - 10, c - half - 27);
    const d2 = (x0, y0, x1, y1) => this.ditch([[x0, y0], [(x0 + x1) / 2 + rng.range(-6, 6), (y0 + y1) / 2 + rng.range(-6, 6)], [x1, y1]]);
    for (const e of EDGES) { const z = ZONES[e], h = e === 'west' || e === 'east', o = (h ? z.y : z.x) + (h ? z.h : z.w) * rng.range(0.2, 0.8); const p = this.edgePoint(e, o, 30), q = this.edgePoint(e, o + rng.range(-24, 24), 86); d2(p[0], p[1], q[0], q[1]); }
    for (let k = 0; k < byArea(34); k++) { const x = rng.int(14, W - 14), y = rng.int(12, H - 12); if (this.use[y * W + x] <= YARD || rng.chance(0.35)) this.crater(x, y, rng.range(1.3, 3.1)); }
    for (let k = 0; k < byArea(9); k++) { const x = rng.int(44, W - 44), y = rng.int(42, H - 42); if (this.use[y * W + x] === FREE) this.nest(x, y, ...(vert || !ns ? [this.from === 'west' ? -1 : 1, 0] : [0, this.from === 'north' ? -1 : 1])); }
    this.grass();
  }
  // Behind the hangars: a small grid of streets with huts, stores and trucks. Returns the ground it takes.
  camp(r, front, slots) {
    const rng = this.rng, near = (p, m) => inRect(r, p.x, p.y, m); this.regions = [r];
    const v = front === 'n' || front === 's'; // the first street runs along the hangars, the others from there
    this.streets = []; const blocks = this.blocks({ main: '', maxU: 66, maxV: 50, minU: 26, minV: 22, side: [8, 1], lane: [6, 1] }).filter(b => b.w > 9 && b.h > 9);
    for (const [vert, c, a, b] of [[false, r.y - 3, r.x, r.x + r.w], [false, r.y + r.h + 3, r.x, r.x + r.w], [true, r.x - 3, r.y, r.y + r.h], [true, r.x + r.w + 3, r.y, r.y + r.h]]) this.road(vert ? [[c, a - 6], [c, b + 6]] : [[a - 6, c], [b + 6, c]], 6, { bend: false, flat: true, cls: 'lane' });
    const S = frame(r, front); for (const k of [0.2, 0.52, 0.84]) { const [x, y] = S.at(round(S.U * k), 0), [px, py] = S.at(round(S.U * k), -56); this.carve(x + 0.5, y + 0.5, px + 0.5, py + 0.5, 6, { tile: T.CONCRETE, cls: 'lane' }); }
    const rest = this.assign(blocks, slots.slice(2).filter(q => near(q, 20)), rng.shuffle([...MORE.airfield])), next = this.deck(['huts', 'huts', 'huts', 'huts', 'huts', 'stores', 'stores', 'trucks', 'parade', 'green']);
    for (const b of rest) {
      const f = frame(b, b.w >= b.h ? 'n' : 'w'), kind = f.U < 24 || f.V < 14 ? 'green' : next();
      if (kind === 'huts') {
        this.softFill(b, this.biome === 'arid' ? T.SAND : T.GRASS, YARD); const n = Math.max(1, floor((f.V + 4) / 15)), gap = f.V / n;
        for (let k = 0; k < n; k++) for (let u = 3, v = round(k * gap + (gap - 8) / 2); u < f.U - 15;) { const w = Math.min(rng.int(18, 26), f.U - 3 - u); if (!rng.chance(0.08)) this.build(f.rect(u, v, w, 8), { style: 'corridor', front: k % 2 ? f.back : f.front }); else this.ruin(f.rect(u, v, w, 8)); u += w + 5; }
        for (let k = 0; k < f.U * f.V / 160; k++) this.tree(...f.at(rng.int(1, f.U - 2), rng.int(0, f.V - 1))); this.scatter(b, f.U * f.V / 110, T.BUSH);
      } else if (kind === 'stores') { this.softFill(b, T.CONCRETE, YARD); this.stacks(f, 0.75); this.ring(b, T.FENCE, { gates: ['n', 'e', 's', 'w'].map(side => ({ side, at: 0.5, len: 8 })) }); }
      else if (kind === 'trucks') { this.softFill(b, T.CONCRETE, YARD); for (let v = 4; v < f.V - 6; v += 11) for (let u = 4; u < f.U - 4; u += 5) if (rng.chance(0.5)) { const q = f.rect(u, v, 2, 5); this.box(q.x, q.y, q.w, q.h, T.WRECK); } this.ring(b, T.LOWWALL, { gates: ['n', 'e', 's', 'w'].map(side => ({ side, at: 0.5, len: 9 })) }); }
      else if (kind === 'parade') { this.softFill(b, T.PAVEMENT, YARD); for (let u = 3; u < f.U - 2; u += 6) for (const v of [2, f.V - 3]) this.tree(...f.at(u, v)); this.box(...f.at(f.U >> 1, f.V >> 1), 2, 2, T.LOWWALL); for (const u of [0.3, 0.7]) this.box(...f.at(round(f.U * u), f.V >> 1), 4, 1, T.SANDBAG); }
      else { this.ground(b); this.scatter(b, b.w * b.h / 60, T.BUSH); for (let k = 0; k < b.w * b.h / 90; k++) this.tree(rng.int(b.x, b.x + b.w - 1), rng.int(b.y, b.y + b.h - 1)); }
    }
    return { x: r.x - 6, y: r.y - 6, w: r.w + 12, h: r.h + 12 };
  }
  ditch(line) {
    const pts = chaikin(line, 2); this.map.features.push({ type: 'ditch', pts, width: 2 });
    for (let i = 0, run = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], n = Math.ceil(far(ax, ay, bx, by) * 2);
      for (let k = 0; k < n; k++, run += 0.5) { if (run % 34 < 6) continue; const x = floor(lerp(ax, bx, k / n)), y = floor(lerp(ay, by, k / n)); for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (this.in(x + dx, y + dy) && this.use[(y + dy) * W + x + dx] === FREE) this.put(x + dx, y + dy, T.CRATER); }
    }
  }
  aircraft(x, y, alongX) { // seen from above: a fuselage, swept wings and a tail
    const cells = []; for (let k = -6; k <= 6; k++) cells.push([k, 0], [k, 1]);
    for (let k = 1; k <= 6; k++) for (const s of [-1, 1]) for (const o of [0, 1, 2]) cells.push([o + (k >> 1) - 1, s > 0 ? k + 1 : -k]);
    for (const s of [-2, -1, 2, 3]) cells.push([5, s], [6, s]);
    for (const [a, b] of cells) { const px = x + (alongX ? a : b), py = y + (alongX ? b : a); if (this.in(px, py) && this.use[py * W + px] !== BUILD) this.put(px, py, T.WRECK, this.use[py * W + px] === FREE ? KEEP : undefined); }
  }
  grass() { // mown field with scrub round the edges
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = y * W + x; if (this.use[k] !== FREE || this.t[k] === T.CRATER || this.t[k] === T.SANDBAG || this.t[k] === T.WRECK || (this.outside && this.outside(x, y))) continue;
      const h = hash2(x, y, this.salt + 3), n = noise2(x / 11, y / 11, this.salt + 41), rim = Math.min(x, y, W - x, H - y) < 40;
      if (n > 0.77 && h < (rim ? 0.4 : 0.25)) this.t[k] = T.BUSH; else if (n > 0.7 && h > 0.5 && this.biome !== 'arid' && h < 0.62) this.t[k] = T.CROPS; // long grass
      else if (h < this.theme.tree && rim) this.t[k] = T.TREE; else if (h > 1 - this.theme.rock) this.t[k] = T.RUBBLE;
    }
  }

  // ------------------------------------------------------------ finishing
  // Doors and windows were placed before the neighbours were built. Brick up those that now open onto a wall.
  fixOpenings() {
    const shut = (x, y) => !this.in(x, y) || !(TILES[this.t[y * W + x]].inf < Infinity);
    for (const b of this.map.buildings) {
      let doors = 0; const spare = [];
      for (const s of ['n', 'e', 's', 'w']) {
        const S = this.side(b, s);
        for (let k = 1; k < S.n - 1; k++) {
          const [x, y] = S.at(k), i = y * W + x, ox = x + S.out[0], oy = y + S.out[1], blocked = shut(ox, oy);
          if (this.t[i] === T.DOOR) { if (blocked) { if (this.use[oy * W + ox] === BUILD || this.t[oy * W + ox] === T.WATER || !this.in(ox, oy)) this.t[i] = T.WALL; else { this.t[oy * W + ox] = this.yardPath; doors++; } } else doors++; }
          else if (this.t[i] === T.WINDOW && blocked && this.t[oy * W + ox] !== T.WATER) this.t[i] = T.WALL;
          if (!blocked && this.t[(y - S.out[1]) * W + x - S.out[0]] === T.FLOOR && this.map.building[oy * W + ox] < 0) spare.push(i);
        }
      }
      if (!doors && spare.length) this.t[spare[spare.length >> 1]] = T.DOOR;
    }
  }
  // Areas nobody can walk to: open the thinnest wall round them. Tiny gaps between containers are filled instead.
  openPockets() {
    const home = this.centreOfZone(this.from); this.sync();
    const seen = new Uint8Array(W * H), pass = i => TILES[this.t[i]].inf < Infinity;
    for (let i = 0; i < seen.length; i++) {
      if (seen[i] || !pass(i) || reachable(this.map, i % W, (i / W) | 0, home.x, home.y, 'inf')) continue;
      const cells = [i]; seen[i] = 1;
      for (let k = 0; k < cells.length; k++) { const p = cells[k], x = p % W, y = (p / W) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const q = (y + dy) * W + x + dx; if (this.in(x + dx, y + dy) && !seen[q] && pass(q)) { seen[q] = 1; cells.push(q); } } }
      if (cells.length <= 5 && this.map.building[i] < 0) { for (const p of cells) this.t[p] = this.use[p] === WATER ? T.WATER : T.CONTAINER; continue; }
      const from = new Map(cells.map(p => [p, -1])), queue = [...cells];
      for (let k = 0; k < queue.length; k++) {
        const p = queue[k], x = p % W, y = (p / W) | 0;
        if (from.get(p) !== -1 && pass(p) && reachable(this.map, x, y, home.x, home.y, 'inf')) { for (let q = p; q !== -1; q = from.get(q)) if (!pass(q)) this.t[q] = this.map.building[q] >= 0 ? T.DOOR : this.t[q] === T.WATER ? T.BRIDGE : T.DIRT; break; }
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const q = (y + dy) * W + x + dx; if (this.in(x + dx, y + dy) && !from.has(q)) { from.set(q, p); queue.push(q); } }
      }
    }
    this.sync();
  }
  centreOfZone(e) { const z = ZONES[e]; return nearestOpen(this.map, z.x + z.w / 2, z.y + z.h / 2, 'veh', 40, TANK, false) || { x: z.x + z.w / 2, y: z.y + z.h / 2 }; }
  // Places in a zone where a tank can stand, at least 9 m apart, and from which it can drive away.
  parking(e) {
    const z = ZONES[e], out = [], home = this.centreOfZone(e);
    for (let y = z.y + 4; y < z.y + z.h - 3; y += 3) for (let x = z.x + 4; x < z.x + z.w - 3; x += 3) {
      if (out.some(p => (p[0] - x) ** 2 + (p[1] - y) ** 2 < 81)) continue;
      if (this.map.def(x, y).veh < 2.5 && reachable(this.map, x, y, home.x, home.y, 'veh', TANK, false)) out.push([x, y]);
    }
    return out.length;
  }
  clearZone(e) { // take away trees, fences and wrecks, never buildings
    const z = ZONES[e];
    for (let y = z.y; y < z.y + z.h; y++) for (let x = z.x; x < z.x + z.w; x++) {
      const i = y * W + x; if (this.use[i] === BUILD || this.use[i] === WATER || TILES[this.t[i]].veh <= 1.8) continue;
      this.t[i] = this.use[i] === WALK ? T.PAVEMENT : this.earth(x, y);
    }
  }
  // Nobody should have to cross 25 m of nothing. Follows the best covered way from each zone to each objective and
  // puts something to hide behind where the open stretches are too long.
  coverApproaches() {
    this.sync(); const rng = this.rng, hides = new Uint8Array(256); TILES.forEach((d, i) => { hides[i] = d.cover >= 0.4 || d.conceal >= 0.4 ? 1 : 0; });
    const cd = this.spread(this.t, hides), avoid = (x, y) => (cd[floor(y) * W + floor(x)] > 4 ? 1.3 : 0);
    for (const o of this.map.objectives) for (const e of EDGES) {
      const s = this.centreOfZone(e), path = findPath(this.map, s.x, s.y, o.x, o.y, { avoid }); if (!path) continue;
      let px = s.x, py = s.y, run = 0, placed = false;
      for (const q of path) {
        const L = far(px, py, q.x, q.y);
        for (let k = 1; k <= L; k++) {
          const x = lerp(px, q.x, k / L), y = lerp(py, q.y, k / L); if (cd[floor(y) * W + floor(x)] <= 5 || inZone(x, y)) { run = 0; continue; }
          if (++run < 11) continue; run = 0;
          const nx = -(q.y - py) / L, ny = (q.x - px) / L, side = rng.chance(0.5) ? 1 : -1;
          for (const off of [2.5, -2.5, 4, -4, 6, -6]) {
            const cx = floor(x + nx * off * side), cy = floor(y + ny * off * side); if (!this.clump(cx, cy)) continue;
            placed = true; // the next walk may count on it
            for (let j = -8; j <= 8; j++) for (let i = -8; i <= 8; i++) if (this.in(cx + i, cy + j)) { const c = (cy + j) * W + cx + i; cd[c] = Math.min(cd[c], sqrt(i * i + j * j)); }
            break;
          }
        }
        px = q.x; py = q.y;
      }
      if (placed) this.sync();
    }
  }
  clump(x, y) {
    if (!this.in(x, y)) return false; const u = this.use[y * W + x], t = this.t[y * W + x], rng = this.rng; if (u > WALK && t !== T.CONCRETE) return false;
    if (t === T.CONCRETE || t === T.PAVEMENT) { const h = rng.chance(0.5); return rng.chance(0.5) ? this.box(x, y, h ? 4 : 1, h ? 1 : 4, T.LOWWALL) : (this.crater(x, y, 1.8), true); }
    if (u > YARD) return false; const pick = rng.next();
    if (pick < 0.35) this.crater(x, y, rng.range(1.6, 2.4));
    else if (pick < 0.75 && this.biome !== 'arid') { this.soft(x, y, T.TREE); for (let k = 0; k < 5; k++) this.soft(x + rng.int(-2, 2), y + rng.int(-1, 1), T.BUSH); }
    else for (let k = 0; k < 7; k++) this.soft(x + rng.int(-2, 1), y + rng.int(-1, 1), k < 5 ? T.RUBBLE : T.BUSH);
    return true;
  }
  // Can a tank get from this zone to within shouting distance of the objective without pushing anything over?
  canReach(e, o) { const p = this.centreOfZone(e), q = nearestOpen(this.map, o.x, o.y, 'veh', 24, TANK, false); return !!q && reachable(this.map, p.x, p.y, q.x, q.y, 'veh', TANK, false); }
  standNear(x, y) { // nearest clear floor or ground, on the same side of the outer wall as x,y
    const home = this.map.buildingAt(x, y); let best = null, bd = 99;
    for (let j = floor(y) - 6; j <= y + 6; j++) for (let i = floor(x) - 6; i <= x + 6; i++) {
      const d = far(i + 0.5, j + 0.5, x, y); if (d >= bd || !this.in(i, j) || this.map.buildingAt(i, j) !== home || TILES[this.t[j * W + i]].inf > 1.3 || this.t[j * W + i] === T.DOOR) continue;
      bd = d; best = { x: i + 0.5, y: j + 0.5 };
    }
    return best;
  }
  finish(last) { // last: no more tries left, make the best of it
    const { map } = this; if ((!this.chooseObjectives() || map.buildings.length < 4) && !last) return false;
    this.fortify(); this.fixOpenings(); this.openPockets(); this.coverApproaches(); this.fixOpenings(); this.openPockets();
    for (const o of map.objectives) { const p = this.standNear(o.x, o.y); if (p) { o.x = p.x; o.y = p.y; } } // never in the middle of a partition wall
    let good = true;
    for (const e of EDGES) { if (this.parking(e) < F.squads + 2) { this.clearZone(e); this.sync(); } if (this.parking(e) < F.squads) good = false; }
    for (const e of EDGES) { // no corner of a zone may be a trap for whoever deploys there
      const z = ZONES[e], home = this.centreOfZone(e);
      for (let y = z.y + 3; y < z.y + z.h; y += 6) for (let x = z.x + 3; x < z.x + z.w; x += 6) {
        if (areaAt(map, x, y, 'veh', TANK, false) < 1500 || reachable(map, x, y, home.x, home.y, 'veh', TANK, false)) continue; // small walled yards are fine
        this.repairs = (this.repairs || 0) + 1; this.carve(x + 0.5, y + 0.5, home.x, home.y, 6, { tile: this.yardPath }); this.sync();
      }
    }
    for (const o of map.objectives) for (const e of EDGES) {
      for (let k = 0; k < 2 && !this.canReach(e, o); k++) { // a track through whatever is in the way, over water if need be
        const p = this.centreOfZone(e), q = nearestOpen(map, o.x, o.y, 'veh', 24, TANK) || o; this.repairs = (this.repairs || 0) + 1;
        this.carve(p.x, p.y, q.x, q.y, 6, { bridge: k > 0, tile: this.yardPath }); this.sync();
      }
      if (!this.canReach(e, o) || !reachable(map, this.centreOfZone(e).x, this.centreOfZone(e).y, o.x, o.y, 'inf')) good = false;
    }
    for (const p of this.names) if (!map.places.some(q => q.name === p.name)) map.places.push(p);
    for (const [x, y] of this.bridges) map.places.push({ name: 'the bridge', x, y, r: 9 });
    map.roads = this.roads.filter(r => r.tile === T.ROAD).map(r => ({ pts: r.line.map(p => [p[0], p[1]]), width: r.width })); // where every street really runs, for whoever paints it
    map.zones = Object.fromEntries(EDGES.map(e => [e, { ...ZONES[e] }])); map.dirty.length = 0; map.hp.fill(-1);
    return good;
  }
}

// The edges the attacker comes in by: the main one, and those of task forces that come from somewhere else.
function attackEdges(spec, main) {
  const men = (spec.forces && spec.forces[spec.attacker || 'blue']) || []; return [...new Set([main, ...men.map(r => r.edge).filter(e => ZONES[e])])];
}
export function generateMap(spec = {}) {
  setField(spec.field);
  for (let attempt = 0; ; attempt++) { // a layout that does not work out is thrown away; the same seed gives the same retries
    const g = new Gen(spec, attempt), last = attempt === 5; g[g.kind](); if (OPEN.has(g.kind) && !(g.kind === 'airfield' && F.size === 'large')) g.startLine(attackEdges(spec, g.from)); // a large airfield has its fields and hedges out there already, and more room in front of them
    if (g.finish(last) || last) { g.map.tries = attempt; return g.map; } // tries: how many layouts were thrown away, for the tests
  }
}
