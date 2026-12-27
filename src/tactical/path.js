// Path finding and cover search on the battlefield grid. No DOM, no randomness.
//
//   findPath(map, x0,y0, x1,y1, { mode:'inf'|'veh', width?, crush?, avoid?, maxNodes? }) -> [{x,y}] | null
//     Waypoints to walk to, in order. The start is NOT in the list, the last one is the goal, or the nearest
//     reachable spot when the goal is blocked or cut off. null only when the start itself is hopelessly stuck.
//     width: vehicle width in metres (default 3.6, a tank). crush:false = never flatten low walls and sandbags.
//     avoid(x, y): extra cost per metre at that tile (>= 0, Infinity = never go there).
//   pathEnd(map, x0,y0, x1,y1, { mode, width? }) -> {x,y} | null    // the last point findPath would give, without looking for the way
//   nearestOpen(map, x, y, mode, r = 12, width?, crush?) -> {x,y} | null   // a vehicle in a sealed yard may be sent up to 3r away
//     On foot the wall of a house means the house: the nearest floor inside, not the pavement on this side of it.
//   areaAt(map, x, y, mode, width?, crush?) -> tiles in the connected area there
//   findCover(map, x, y, { radius, threat, count, taken, home?, only?, apart?, crowd? }) -> [{x,y,score}]
//     home: a building id. Then only places inside that house, the windows and doors that look at the threat first.
//     Those that really see that way have `sees: true`.
//     only: a set of tiles, nothing else counts. apart, crowd: from how near they get in each other's way, and how much.
//   thicket(map, x, y, r) -> set of tiles    // the brush, wood, field or hedge that this spot belongs to
//   reachable(map, x0,y0, x1,y1, mode, width?, crush?) -> bool    // cheap, cached
//   wayOut(map, x, y, test, { mode, width?, plough?, avoid?, max }) -> [{x,y}] | null
//     For whoever has to make room: the way to the nearest place, by the ground he has to cover, where test(x, y) is true. null when there is none within `max`.
import { hyp as root } from '../core/math.js';
import { T, TILES } from '../data/tiles.js';

const SQ2 = Math.SQRT2;
const DEFAULT_WIDTH = 3.6;    // the widest vehicle, so that a caller who gives no width is on the safe side
const CRUSH_COST = 10;         // per metre, for things a vehicle can only pass by flattening them
const PLOUGH_COST = 9;         // per metre, for a wreck that somebody on tracks drives over or pushes aside
const POCKET = 30;             // connected areas smaller than this many tiles count as "stuck in a corner"

// ---------------------------------------------------------------- cost layers
// One padded grid (w+2 x h+2, border impassable) per way of moving. Kept outside the map so that battle state stays
// plain data, and refreshed by comparing tiles whenever map.version has moved on.
const layersOf = new WeakMap();

const infCost = TILES.map(d => d.inf);
const vehCost = TILES.map(d => (d.veh < Infinity ? (d.crush ? d.veh + 1 : d.veh) : d.crush ? CRUSH_COST : Infinity));
const vehNoCrush = TILES.map(d => d.veh);
const vehPlough = vehCost.map((c, t) => (t === T.WRECK ? PLOUGH_COST : c)); // on tracks: a car in the way is no wall

function footprint(width) {
  // Tiles a vehicle touches when its middle is in the middle of a tile. A little overlap at the sides is forgiven.
  const r = width / 2 - 0.15, out = [];
  for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const ex = Math.max(0, Math.abs(dx) - 0.5), ey = Math.max(0, Math.abs(dy) - 0.5);
    if ((dx || dy) && ex * ex + ey * ey < r * r) out.push([dx, dy]);
  }
  return out;
}

function getLayer(map, mode, width = DEFAULT_WIDTH, crush = true, plough = false) {
  let set = layersOf.get(map);
  if (!set) layersOf.set(map, set = new Map());
  const foot = mode === 'veh' ? footprint(width) : null;
  const key = foot ? foot.length * 4 + (plough ? 2 : 0) + (crush ? 1 : 0) : -1;
  let L = set.get(key);
  if (!L) {
    const W = map.w + 2, H = map.h + 2;
    L = {
      W, H, foot, offs: foot && Int32Array.from(foot, ([dx, dy]) => dx + dy * W), table: foot ? (plough ? vehPlough : crush ? vehCost : vehNoCrush) : infCost,
      tiles: new Uint8Array(map.w * map.h).fill(255), cost: new Float32Array(W * H).fill(Infinity),
      base: foot ? new Float32Array(W * H).fill(Infinity) : null,
      comp: null, sizes: null, roomy: 0, version: -1,
    };
    set.set(key, L);
  }
  if (L.version !== map.version) refresh(L, map);
  return L;
}

function refresh(L, map) {
  const { W, cost, table, tiles, base } = L, src = map.tiles, w = map.w, h = map.h, target = base || cost;
  let changed = 0, passability = false; const list = [];
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (tiles[i] === src[i]) continue;
    const p = x + 1 + (y + 1) * W, c = table[src[i]];
    if ((c < Infinity) !== (target[p] < Infinity)) passability = true;
    tiles[i] = src[i]; target[p] = c; changed++;
    if (base && list.length < 4000) list.push(x + 1, y + 1);
  }
  if (base && changed) {
    if (list.length >= 4000) { for (let y = 1; y <= h; y++) for (let x = 1; x <= w; x++) inflate(L, x, y); }
    else for (let k = 0; k < list.length; k += 2) {
      inflate(L, list[k], list[k + 1]); for (const [dx, dy] of L.foot) inflate(L, list[k] + dx, list[k + 1] + dy);
    }
  }
  if (passability) L.comp = null;
  L.version = map.version;
}

// Vehicle cost of a tile: blocked when anything under the hull is blocked, dearer when it has to push something over.
function inflate(L, x, y) {
  const { base, cost, foot, offs, W, H } = L; if (x < 1 || y < 1 || x > W - 2 || y > H - 2) return;
  const p = x + y * W, own = base[p]; let worst = own; if (own === Infinity) { cost[p] = own; return; }
  if (x > 4 && y > 4 && x < W - 5 && y < H - 5) { for (let k = 0; k < offs.length; k++) { const c = base[p + offs[k]]; if (c > worst && (worst = c) === Infinity) break; } }
  else for (const [dx, dy] of foot) { // hanging over the map edge is fine, that is how vehicles drive in
    const qx = x + dx, qy = y + dy; if (qx < 1 || qy < 1 || qx > W - 2 || qy > H - 2) continue;
    if (base[qx + qy * W] > worst) worst = base[qx + qy * W];
  }
  cost[p] = worst === Infinity ? Infinity : own + (worst - own) * 0.5;
}

// Connected areas. Diagonal steps never cut corners, so 4-way connection is exactly what a walker can reach.
function components(L) {
  if (L.comp) return L.comp;
  const { W, cost } = L, n = cost.length, comp = new Int32Array(n), stack = space(n).heap, sizes = [0];
  for (let s = 0; s < n; s++) {
    if (comp[s] || cost[s] === Infinity) continue;
    const id = sizes.length; let top = 0, size = 0;
    stack[top++] = s; comp[s] = id;
    while (top) {
      const p = stack[--top]; size++;
      if (!comp[p + 1] && cost[p + 1] < Infinity) { comp[p + 1] = id; stack[top++] = p + 1; }
      if (!comp[p - 1] && cost[p - 1] < Infinity) { comp[p - 1] = id; stack[top++] = p - 1; }
      if (!comp[p + W] && cost[p + W] < Infinity) { comp[p + W] = id; stack[top++] = p + W; }
      if (!comp[p - W] && cost[p - W] < Infinity) { comp[p - W] = id; stack[top++] = p - W; }
    }
    sizes.push(size);
  }
  // Vehicles should not be parked in a courtyard they can never leave, so for them only large areas are "open".
  L.roomy = Math.max(POCKET, L.foot ? 0.15 * Math.max(...sizes) : 0);
  L.sizes = sizes; return (L.comp = comp);
}

// ---------------------------------------------------------------- search workspace, shared by all calls
let ws = null;
function space(n) {
  if (!ws || ws.n < n) ws = {
    n, gen: 0, g: new Float64Array(n), f: new Float64Array(n), from: new Int32Array(n), pos: new Int32Array(n),
    seen: new Uint32Array(n), done: new Uint32Array(n), heap: new Int32Array(n), size: 0,
    extra: new Float64Array(n), extraSeen: new Uint32Array(n),
  };
  return ws;
}
function heapUp(S, i) {
  const { heap, f, pos } = S, p = heap[i], v = f[p];
  while (i > 0) { const q = (i - 1) >> 1, o = heap[q]; if (f[o] <= v) break; heap[i] = o; pos[o] = i; i = q; }
  heap[i] = p; pos[p] = i;
}
function heapPop(S) {
  const { heap, f, pos } = S, top = heap[0], n = --S.size;
  if (n > 0) {
    const p = heap[n], v = f[p]; let i = 0;
    for (;;) {
      let c = 2 * i + 1; if (c >= n) break;
      if (c + 1 < n && f[heap[c + 1]] < f[heap[c]]) c++;
      const o = heap[c]; if (f[o] >= v) break;
      heap[i] = o; pos[o] = i; i = c;
    }
    heap[i] = p; pos[p] = i;
  }
  return top;
}

// ---------------------------------------------------------------- helpers
const cellOf = (map, W, x, y) => {
  const tx = Math.min(map.w - 1, Math.max(0, Math.floor(x))), ty = Math.min(map.h - 1, Math.max(0, Math.floor(y)));
  return tx + 1 + (ty + 1) * W;
};
const tileOf = (map, W, p) => ((p / W) | 0) * map.w - map.w + (p % W) - 1; // the same cell as an index into map.tiles
const cx = (p, W) => (p % W) - 0.5, cy = (p, W) => ((p / W) | 0) - 0.5; // middle of a padded cell, in metres

// Nearest cell to a point that passes test(p), searched in growing squares. Ties go to the lowest index.
function nearestCell(map, W, x, y, r, test) {
  const bx = Math.min(map.w - 1, Math.max(0, Math.floor(x))), by = Math.min(map.h - 1, Math.max(0, Math.floor(y)));
  let best = -1, bd = Infinity;
  for (let k = 0; k <= r + 1; k++) {
    if (k - 1 > bd) break; // nothing further out can be closer
    for (let ty = Math.max(0, by - k); ty <= Math.min(map.h - 1, by + k); ty++) {
      const edge = ty === by - k || ty === by + k, step = edge || k === 0 ? 1 : 2 * k;
      for (let tx = bx - k; tx <= bx + k; tx += step) {
        if (tx < 0 || tx >= map.w) continue;
        const d = root(tx + 0.5 - x, ty + 0.5 - y); if (d >= bd || d > r) continue;
        const p = tx + 1 + (ty + 1) * W; if (test(p)) { best = p; bd = d; }
      }
    }
  }
  return best;
}

// Cost of the straight line between two points, or Infinity when it hits something. `slack` metres at both ends may
// touch blocked tiles (used for the shoulder lines, so that a man standing against a wall can still leave it).
function lineCost(L, S, x0, y0, x1, y1, avoid, slack = 0) {
  const { W, cost } = L, dx = x1 - x0, dy = y1 - y0, len = root(dx, dy);
  let tx = Math.floor(x0), ty = Math.floor(y0); const ex = Math.floor(x1), ey = Math.floor(y1);
  if (len < 1e-9) return cost[tx + 1 + (ty + 1) * W] < Infinity ? 0 : Infinity;
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, ix = dx ? Math.abs(1 / dx) : Infinity, iy = dy ? Math.abs(1 / dy) : Infinity;
  let mx = dx ? (dx > 0 ? tx + 1 - x0 : x0 - tx) * ix : Infinity, my = dy ? (dy > 0 ? ty + 1 - y0 : y0 - ty) * iy : Infinity;
  let t = 0, sum = 0;
  for (let guard = 0; guard < 2000; guard++) {
    const nt = Math.min(mx, my, 1), p = tx + 1 + (ty + 1) * W;
    let c = cost[p];
    if (c === Infinity) { if (nt * len > slack && t * len < len - slack) return Infinity; c = 1; }
    if (avoid) c += extraAt(S, p, W, avoid);
    sum += (nt - t) * len * c;
    if ((tx === ex && ty === ey) || nt >= 1) return sum;
    // Exactly through a corner: both neighbours must be free, the same rule as the search itself.
    if (Math.abs(mx - my) < 1e-9 && !slack && (cost[p + sx] === Infinity || cost[p + sy * W] === Infinity)) return Infinity;
    t = nt;
    if (mx < my) { tx += sx; mx += ix; } else { ty += sy; my += iy; }
  }
  return sum;
}
function extraAt(S, p, W, avoid) {
  if (S.extraSeen[p] !== S.gen) { S.extraSeen[p] = S.gen; S.extra[p] = Math.max(0, avoid(cx(p, W), cy(p, W)) || 0); }
  return S.extra[p];
}

// ---------------------------------------------------------------- A*
// Where a way begins and where it ends: { start, own, goal, last }, or null when the start is hopelessly stuck.
function endsOf(map, L, mode, x0, y0, x1, y1) {
  if (!(Number.isFinite(x0) && Number.isFinite(y0) && Number.isFinite(x1) && Number.isFinite(y1))) return null;
  const { W, cost } = L, comp = components(L), sizes = L.sizes;

  // Start: normally the tile we are on. When that is blocked (or, for a vehicle, a tight pocket) step out of it first.
  let start = cellOf(map, W, x0, y0); const own = start;
  if (cost[start] === Infinity || (mode === 'veh' && sizes[comp[start]] < POCKET)) {
    let s = nearestCell(map, W, x0, y0, 12, p => cost[p] < Infinity && sizes[comp[p]] >= POCKET);
    if (s < 0) s = nearestCell(map, W, x0, y0, 12, p => cost[p] < Infinity);
    if (s < 0) return null;
    start = s;
  }
  // Goal: the exact point when we can get there, otherwise the nearest tile in our own connected area.
  let goal = cellOf(map, W, x1, y1), exact = map.inside(x1, y1);
  if (comp[goal] !== comp[start]) {
    exact = false; const mine = comp[start];
    goal = nearestCell(map, W, x1, y1, 24, p => comp[p] === mine);
    if (goal < 0) {
      let bd = Infinity;
      for (let p = 0; p < comp.length; p++) if (comp[p] === mine) {
        const d = (cx(p, W) - x1) ** 2 + (cy(p, W) - y1) ** 2; if (d < bd) { bd = d; goal = p; }
      }
    }
  }
  return { start, own, goal, last: exact ? { x: x1, y: y1 } : { x: cx(goal, W), y: cy(goal, W) } };
}
export function pathEnd(map, x0, y0, x1, y1, { mode = 'inf', width, crush = true, plough = false } = {}) {
  const E = endsOf(map, getLayer(map, mode, width, crush, plough), mode, x0, y0, x1, y1); return E && E.last;
}
export function findPath(map, x0, y0, x1, y1, opts = {}) {
  const { mode = 'inf', width, crush = true, plough = false, avoid = null, maxNodes = Infinity } = opts;
  const L = getLayer(map, mode, width, crush, plough), { W, cost } = L, E = endsOf(map, L, mode, x0, y0, x1, y1); if (!E) return null;
  const { start, own, goal, last } = E, S = space(cost.length);
  const lead = start !== own ? { x: cx(start, W), y: cy(start, W) } : null; // first waypoint when stepping out of a wall
  S.gen++;
  if (start === goal) return lead ? [lead, last] : [last];

  const { g, f, from, pos, seen, done, heap, gen } = S, gx = goal % W, gy = (goal / W) | 0;
  const h = p => { const dx = Math.abs((p % W) - gx), dy = Math.abs(((p / W) | 0) - gy); return (dx > dy ? dx + dy * (SQ2 - 1) : dy + dx * (SQ2 - 1)) * 1.06; }; // slightly greedy: far fewer tiles visited, routes under 1% dearer
  g[start] = 0; f[start] = h(start); from[start] = -1; seen[start] = gen; heap[0] = start; pos[start] = 0; S.size = 1;
  let best = start, bestH = Infinity, nodes = 0, found = false;
  while (S.size) {
    const p = heapPop(S); done[p] = gen;
    if (p === goal) { found = true; best = p; break; }
    const hp = f[p] - g[p]; if (hp < bestH) { bestH = hp; best = p; }
    if (++nodes > maxNodes) break;
    const c = cost[p] + (avoid ? extraAt(S, p, W, avoid) : 0), gp = g[p];
    const e = cost[p + 1] < Infinity, w = cost[p - 1] < Infinity, s = cost[p + W] < Infinity, n = cost[p - W] < Infinity;
    for (let k = 0; k < 8; k++) {
      let q, len = 1;
      if (k === 0) { if (!e) continue; q = p + 1; } else if (k === 1) { if (!w) continue; q = p - 1; }
      else if (k === 2) { if (!s) continue; q = p + W; } else if (k === 3) { if (!n) continue; q = p - W; }
      else {
        len = SQ2;
        if (k === 4) { if (!e || !s) continue; q = p + 1 + W; } else if (k === 5) { if (!w || !s) continue; q = p - 1 + W; }
        else if (k === 6) { if (!e || !n) continue; q = p + 1 - W; } else { if (!w || !n) continue; q = p - 1 - W; }
        if (cost[q] === Infinity) continue;
      }
      if (done[q] === gen) continue;
      const cq = cost[q] + (avoid ? extraAt(S, q, W, avoid) : 0); if (cq === Infinity) continue;
      const ng = gp + len * (c === Infinity ? cq : (c + cq) * 0.5);
      if (seen[q] === gen) { if (ng >= g[q]) continue; f[q] = ng + (f[q] - g[q]); g[q] = ng; from[q] = p; heapUp(S, pos[q]); }
      else { seen[q] = gen; g[q] = ng; f[q] = ng + h(q); from[q] = p; heap[S.size] = q; heapUp(S, S.size++); }
    }
  }
  const cells = []; for (let p = best; p >= 0; p = from[p]) cells.push(p);
  cells.reverse();
  const pts = cells.map(p => ({ x: cx(p, W), y: cy(p, W) }));
  if (!lead) pts[0] = { x: x0, y: y0 };
  if (found) pts[pts.length - 1] = last;
  const out = pull(L, S, pts, cells, avoid, mode === 'inf');
  if (lead) out.unshift(lead);
  return out;
}

// The same search without a place to go to: it stops at the first tile that will do. What may not be crossed at all costs FAR in avoid().
export const FAR = 1e4;
export function wayOut(map, x0, y0, test, { mode = 'inf', width, plough = false, avoid = null, max = 20 } = {}) {
  const L = getLayer(map, mode, width, true, plough), { W, cost } = L, S = space(cost.length), { g, f, from, pos, seen, done, heap } = S, gen = ++S.gen, start = cellOf(map, W, x0, y0);
  const at = p => cost[p] + (avoid ? extraAt(S, p, W, avoid) : 0); g[start] = f[start] = 0; from[start] = -1; seen[start] = gen; heap[0] = start; pos[start] = 0; S.size = 1;
  while (S.size) {
    const p = heapPop(S); done[p] = gen; if (g[p] > max) return null;
    if (cost[p] < Infinity && test(cx(p, W), cy(p, W))) {
      const cells = []; for (let q = p; q >= 0; q = from[q]) cells.push(q); cells.reverse(); const pts = cells.map(q => ({ x: cx(q, W), y: cy(q, W) })); if (pts.length > 1) pts[0] = { x: x0, y: y0 }; return pull(L, S, pts, cells, avoid, mode === 'inf');
    }
    const here = cost[p] < Infinity ? Math.min(at(p), FAR) : 1; // whoever stands in a hull, or on a stump, may walk out of it
    for (let k = 0; k < 8; k++) {
      const dx = k < 4 ? [1, -1, 0, 0][k] : k & 1 ? -1 : 1, dy = k < 4 ? [0, 0, 1, -1][k] : k < 6 ? 1 : -1, q = p + dx + dy * W; if (cost[q] === Infinity || done[q] === gen || (dx && dy && (cost[p + dx] === Infinity || cost[p + dy * W] === Infinity))) continue;
      const ng = g[p] + (dx && dy ? SQ2 : 1) * ((p === start ? 1 : here) + at(q)) * 0.5;
      if (seen[q] === gen) { if (ng >= g[q]) continue; g[q] = f[q] = ng; from[q] = p; heapUp(S, pos[q]); } else { seen[q] = gen; g[q] = f[q] = ng; from[q] = p; heap[S.size] = q; heapUp(S, S.size++); }
    }
  }
  return null;
}

// String pulling: replace runs of tiles by straight lines, but only when the line is free and does not leave good
// ground for bad (a road route stays on the road, a route behind a hedge stays behind it).
function pull(L, S, pts, cells, avoid, shoulders) {
  const n = pts.length, W = L.W, cum = new Float64Array(n), len = new Float64Array(n);
  if (n < 2) return [pts[0]];
  const at = i => L.cost[cells[i]] + (avoid ? extraAt(S, cells[i], W, avoid) : 0);
  for (let i = 1; i < n; i++) {
    const d = root(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    len[i] = len[i - 1] + d; cum[i] = cum[i - 1] + d * (at(i) + at(i - 1)) / 2;
  }
  const ok = (a, b) => {
    const A = pts[a], B = pts[b], d = root(B.x - A.x, B.y - A.y); if (d < 1e-6) return true;
    const c = lineCost(L, S, A.x, A.y, B.x, B.y, avoid), pc = cum[b] - cum[a], pl = len[b] - len[a] || 1e-6;
    if (c > pc + 0.05 || c / d > pc / pl + 0.04) return false;
    if (!shoulders) return true;
    const nx = -(B.y - A.y) / d * 0.24, ny = (B.x - A.x) / d * 0.24;
    return lineCost(L, S, A.x + nx, A.y + ny, B.x + nx, B.y + ny, null, 0.8) < Infinity
      && lineCost(L, S, A.x - nx, A.y - ny, B.x - nx, B.y - ny, null, 0.8) < Infinity;
  };
  const out = []; let a = 0;
  while (a < n - 1) {
    let best = a + 1, misses = 0;
    for (let j = a + 2; j < n && misses < 7; j++) { if (ok(a, j)) { best = j; misses = 0; } else misses++; }
    out.push(pts[best]); a = best;
  }
  return out;
}

export function reachable(map, x0, y0, x1, y1, mode = 'inf', width, crush = true) {
  const L = getLayer(map, mode, width, crush), comp = components(L);
  const a = comp[cellOf(map, L.W, x0, y0)]; return a > 0 && a === comp[cellOf(map, L.W, x1, y1)];
}

// Size in tiles of the connected area around a point, 0 when the point itself is blocked.
export function areaAt(map, x, y, mode = 'inf', width, crush = true) {
  const L = getLayer(map, mode, width, crush), id = map.inside(x, y) ? components(L)[cellOf(map, L.W, x, y)] : 0; return id ? L.sizes[id] : 0;
}

// ---------------------------------------------------------------- open ground
export function nearestOpen(map, x, y, mode = 'inf', r = 12, width, crush = true) {
  const L = getLayer(map, mode, width, crush), { W, cost } = L, comp = components(L), sizes = L.sizes, roomy = L.roomy;
  const own = map.inside(x, y) ? cellOf(map, W, x, y) : -1, easy = mode === 'veh' ? 2.7 : 2.9;
  if (own >= 0 && cost[own] < (mode === 'veh' ? easy : Infinity) && sizes[comp[own]] >= roomy) return { x, y };
  const id = mode === 'veh' ? -1 : map.buildingAt(x, y); let p = -1;
  if (id >= 0) p = nearestCell(map, W, x, y, Math.min(r, 4), q => { const i = tileOf(map, W, q); return cost[q] < 2 && map.building[i] === id && map.tiles[i] !== T.DOOR && sizes[comp[q]] >= roomy; });
  if (p >= 0) return { x: cx(p, W), y: cy(p, W) };
  // First choice: easy ground that is not a sealed pocket. Then anything passable.
  const best = q => cost[q] <= easy && sizes[comp[q]] >= roomy;
  p = nearestCell(map, W, x, y, r, best); if (p >= 0) return { x: cx(p, W), y: cy(p, W) };
  p = nearestCell(map, W, x, y, r, q => cost[q] <= easy);
  if (p < 0) p = nearestCell(map, W, x, y, r, q => cost[q] < Infinity);
  if (p >= 0 && mode === 'veh') { // only a walled yard within reach: rather look a bit further for a way out
    const q = nearestCell(map, W, x, y, r * 3, best); if (q >= 0) p = q;
  }
  return p < 0 ? null : { x: cx(p, W), y: cy(p, W) };
}

// ---------------------------------------------------------------- cover
// Walks outward from x,y so that only spots a soldier can really get to are considered, scores each one, and picks
// them one at a time so that a team spreads out instead of bunching behind the same corner.
export function findCover(map, x, y, opts = {}) {
  const { radius = 12, threat = null, count = 1, taken = [], home = -1, only = null, apart = 3, crowd = 0.10 } = opts;
  const L = getLayer(map, 'inf'), { W, cost } = L, S = space(cost.length), { g, f, seen, done, heap } = S;
  let start = cellOf(map, W, x, y);
  if (cost[start] === Infinity) start = nearestCell(map, W, x, y, 12, p => cost[p] < Infinity);
  if (start < 0 || count < 1) return [];
  const gen = ++S.gen, budget = radius * 1.8 + 6, r2 = radius * radius, cand = [];
  g[start] = f[start] = 0; seen[start] = gen; heap[0] = start; S.pos[start] = 0; S.size = 1;
  while (S.size) {
    const p = heapPop(S); done[p] = gen;
    const px = cx(p, W), py = cy(p, W);
    if (home >= 0) { if ((px - x) ** 2 + (py - y) ** 2 <= r2 && map.building[tileOf(map, W, p)] === home) cand.push(postAt(map, p, px, py, threat, g[p], radius, home)); }
    else if (((px - x) ** 2 + (py - y) ** 2 <= r2 || p === start) && (!only || only.has(tileOf(map, W, p)))) cand.push({ p, x: px, y: py, score: spotScore(map, px, py, threat, g[p], radius) });
    for (let k = 0; k < 4; k++) {
      const q = p + (k === 0 ? 1 : k === 1 ? -1 : k === 2 ? W : -W);
      if (cost[q] === Infinity || done[q] === gen) continue;
      const ng = g[p] + (cost[p] + cost[q]) * 0.5; if (ng > budget) continue;
      if (seen[q] === gen) { if (ng < g[q]) { g[q] = f[q] = ng; heapUp(S, S.pos[q]); } }
      else { seen[q] = gen; g[q] = f[q] = ng; heap[S.size] = q; heapUp(S, S.size++); }
    }
  }
  const order = (a, b) => b.score - a.score || a.p - b.p;
  cand.sort(order);
  if (threat && home < 0) { // sight lines cost more to check, so only for the promising ones
    const top = cand.slice(0, 40 + count * 8);
    for (const c of top) c.score += fireLine(map, c, threat);
    top.sort(order); cand.splice(0, top.length, ...top);
  }
  const out = [], used = taken.map(t => ({ x: t.x, y: t.y }));
  while (out.length < count) {
    let best = null, bs = -Infinity;
    for (const c of cand) {
      if (c.used || c.score <= bs) continue; // crowding only ever lowers a score
      let s = c.score, clash = false;
      for (const u of used) {
        const d2 = (u.x - c.x) ** 2 + (u.y - c.y) ** 2;
        if (d2 < (home < 0 || c.open ? 1.44 : 3.6)) { clash = true; break; } // elbow room: a small house is full at some point
        if (d2 < apart * apart) s -= crowd * (1 - Math.sqrt(d2) / apart);
      }
      if (clash) { c.used = true; continue; }
      if (s > bs) { bs = s; best = c; }
    }
    if (!best) break;
    best.used = true; used.push(best); out.push(home < 0 ? { x: best.x, y: best.y, score: bs } : { x: best.x, y: best.y, score: bs, sees: best.sees });
  }
  return out;
}

const AROUND = [[1, 0], [0, 1], [-1, 0], [0, -1]];
// What grows high enough to hide in, out of doors.
const GROWS = new Set([T.CROPS, T.BUSH, T.TREE, T.HEDGE]), PAVED = new Set([T.ROAD, T.PAVEMENT, T.BRIDGE, T.CONCRETE]), LOOSE = 5; // metres between two bushes that still belong together, but never across a road
export const grows = (map, x, y) => GROWS.has(map.tile(x, y)) && map.buildingAt(x, y) < 0;
export function thicket(map, x, y, r) {
  const out = new Set(), seen = new Map(); if (!grows(map, x, y)) return out;
  const w = map.w, first = map.idx(x, y), list = [first], fx = first % w, fy = (first / w) | 0; seen.set(first, 0); out.add(first);
  for (let i = 0; i < list.length; i++) { // seen: metres walked since the last thing that grows
    const p = list[i], px = p % w, py = (p / w) | 0, far = seen.get(p) + 1;
    for (const [dx, dy] of AROUND) {
      const tx = px + dx, ty = py + dy; if (tx < 0 || ty < 0 || tx >= w || ty >= map.h || (tx - fx) ** 2 + (ty - fy) ** 2 > r * r) continue;
      const q = ty * w + tx, was = seen.get(q); if (was === 0 || map.building[q] >= 0 || PAVED.has(map.tiles[q]) || TILES[map.tiles[q]].inf === Infinity) continue;
      const g = GROWS.has(map.tiles[q]), gap = g ? 0 : far; if (gap > LOOSE || was <= gap) continue;
      seen.set(q, gap); list.push(q); if (g) out.add(q);
    }
  }
  return out;
}
function spotScore(map, x, y, threat, walk, radius) {
  const tile = map.tile(x, y), inside = map.buildingAt(x, y) >= 0;
  let s = map.coverScore(x, y, threat) * (threat ? 1 : 1.25);
  let window = 0, low = 0, wall = 0;
  for (const [dx, dy] of AROUND) {
    const n = map.tile(x + dx, y + dy), d = TILES[n];
    // With a known threat only the sides facing it count.
    const facing = !threat || dx * (threat.x - x) + dy * (threat.y - y) > 0;
    if (!facing) continue;
    if (n === T.WINDOW || n === T.BREACH) window = 1; else if (d.low) low = 1; else if (d.solid) wall = 1;
  }
  if (inside) s += window ? 0.34 : 0.10;
  else if (low) s += 0.14;
  else if (wall) s += 0.04;
  s += TILES[tile].conceal * 0.12;
  if (tile === T.ROAD || tile === T.BRIDGE || tile === T.CONCRETE) s -= 0.06;
  if (tile === T.DOOR || tile === T.WINDOW || tile === T.FENCE) s -= 0.55; // do not block the way in, or perch on a sill
  if (tile === T.LOWWALL || tile === T.HEDGE || tile === T.SANDBAG) s -= 0.25; // behind it, not on top of it
  return s - 0.3 * walk / Math.max(8, radius);
}
// A place in a house. The windows and doors that look at the threat are what a house is for. Then the other windows,
// so that somebody watches the back, then the walls, and only then the middle of the room.
function postAt(map, p, x, y, threat, walk, radius, home) {
  const tx = threat ? threat.x - x : 0, ty = threat ? threat.y - y : 0, d = root(tx, ty) || 1; let front = 0, side = 0, wall = 0, low = 0, sees = false;
  for (const [dx, dy] of AROUND) {
    const n = map.tile(x + dx, y + dy), ahead = threat ? (dx * tx + dy * ty) / d : 0.6;
    if (n === T.WINDOW || n === T.BREACH || n === T.DOOR) {
      if (map.buildingAt(x + dx * 2, y + dy * 2) === home) continue; // only the next room
      const k = n === T.DOOR ? 0.75 : 1; if (ahead > 0.3) front = Math.max(front, k * (0.4 + 0.4 * ahead)); else side = Math.max(side, k * 0.22);
    } else if (TILES[n].low && ahead > 0.3) low = 0.14; else if (TILES[n].solid) wall = 0.05;
  }
  if (front && threat) { const k = Math.min(1, 25 / d); sees = map.los(x, y, x + tx * k, y + ty * k) > 0.2; }
  let s = 0.1 + map.coverScore(x, y, threat) * 0.3 + Math.max(front, side) + (sees ? 0.3 : 0) + low + wall;
  const t = map.tile(x, y); if (t === T.DOOR || t === T.WINDOW || t === T.BREACH) s -= 0.55; // do not block the way in, or perch on a sill
  return { p, x, y, score: s - 0.3 * walk / Math.max(8, radius), sees, open: front > 0 || side > 0 };
}
// Cover you can shoot from beats cover you cannot. Looks towards the threat, at most 45 m out.
function fireLine(map, c, threat) {
  const dx = threat.x - c.x, dy = threat.y - c.y, d = root(dx, dy); if (d < 1.5) return 0;
  const k = Math.min(1, 45 / d);
  return map.los(c.x, c.y, c.x + dx * k, c.y + dy * k) > 0.25 ? 0.22 : 0;
}
