// Units, reports, transports and battles: the layer that lives on top of the map. The countryside view has one of these too, so a column
// stays on its road while the paper around it turns into fields.
//
// Rules of this file: enemy groups are drawn from world.enemyReports and nowhere else, enemy transports and guns only as far as blue has seen them.
// The yellow of SELECTED means "this is what your orders go to" and nothing else. Nothing is laid over the name of a town.
import { TAU, clamp, lerp, smooth, dist } from '../core/math.js';
import { SELECTED, groupColor } from '../core/constants.js';
import { UNIT_TYPES } from '../data/units.js';
import { squadStrength } from '../world/roster.js';
import { REACH } from '../world/guns.js';
import { AIR, closed, hasPatriot, isDrone } from '../world/air.js';
import { calmMotion } from './camera.js';
import { paintLorry, drawDust, drawPlane, drawShip, LORRY_W, LORRY_H } from './lorry.js';
import { lorrySign } from './sprites.js';
import { drawSkyOver, drawSkyUnder, skyOf, undecided } from './skyLayer.js';
import { pencilLine, pencilCircle, pencilText, pencilArrowHead, RED_PENCIL, BLUE_PENCIL, HAND_FONT } from './pencil.js';
import { PAPER, INK, PRINT, DEEP, signScale, nameWidth, nameDrop, plateAt, worksRadius, placesOf, placeSpot, berth } from './places.js';

export const HALO = 'rgba(232,225,207,0.86)', AMBER = '#e0a030', AMBER_INK = '#8f5a06';
export const CAPS = '"DIN Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif', TEXT = '"Avenir Next", "Segoe UI", system-ui, sans-serif';
const DARK = 'rgba(28,31,26,0.92)', LOW_SUPPLY = 0.45; // a group below this gets a mark
export const JOINT = BLUE_PENCIL; // several task forces with one plan: one colour, whatever their own colours are
const called = g => (g.name || '').replace(/^Task Force /, ''); // Castle: a full name is wider than two counters
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()), list = v => v || [];
export const spaced = (ctx, px) => { if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`; };
export function inked(ctx, text, x, y, font, color, width = 3, halo = HALO) {
  ctx.font = font; ctx.lineJoin = 'round'; ctx.strokeStyle = halo; ctx.lineWidth = width; ctx.strokeText(text, x, y); ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}
// Size of a formation as on a staff map: dots for the small ones, bars for the larger ones.
export const sizeOf = squads => (squads <= 2 ? 2 : squads <= 5 ? 3 : squads <= 8 ? 4 : 5);
function sizeMark(ctx, size, x, y, s) {
  if (size <= 3) {
    ctx.beginPath();
    for (let i = 0; i < size; i++) { const q = x + (i - (size - 1) / 2) * 5 * s; ctx.moveTo(q + 1.5 * s, y); ctx.arc(q, y, 1.5 * s, 0, TAU); }
    ctx.fill(); return;
  }
  const bars = size - 3; ctx.lineWidth = 1.6 * s; ctx.beginPath();
  for (let i = 0; i < bars; i++) { const q = x + (i - (bars - 1) / 2) * 4 * s; ctx.moveTo(q, y - 2.8 * s); ctx.lineTo(q, y + 2.8 * s); }
  ctx.stroke();
}
export function reportAge(hours) {
  const h = Math.max(0, hours || 0);
  return h < 0.25 ? 'just now' : h < 1 ? `${Math.max(10, Math.round(h * 6) * 10)} min ago` : h < 36 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
}
// How long something still takes: 40 min, 1.5 h, 4 h.
export const short = h => (!(h > 0) ? 'now' : h < 0.75 ? `${Math.max(5, Math.round(h * 12) * 5)} min` : h < 3 ? `${Math.round(h * 2) / 2} h` : `${Math.round(h)} h`);
const GUESS = { light: 'light', medium: 'medium', heavy: 'heavy', unknown: 'size unknown' }, GUESS_SIZE = { light: 3, medium: 4, heavy: 5 };

// ---------- roads as geometry ----------
const lengths = new WeakMap();
function roadLength(link) {
  let at = lengths.get(link);
  if (!at) { at = [0]; for (let i = 1; i < link.points.length; i++) at.push(at[i - 1] + dist(...link.points[i - 1], ...link.points[i])); lengths.set(link, at); }
  return at;
}
export const linkOf = (world, a, b) => list(world.links).find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)) || null;
// The points of a road from one end, starting a share of the way along.
export function roadFrom(link, from, share = 0) {
  const at = roadLength(link), total = at[at.length - 1], back = link.a !== from, want = clamp(share, 0, 1) * total, n = link.points.length, out = [];
  for (let k = 0; k < n; k++) {
    const i = back ? n - 1 - k : k, d = back ? total - at[i] : at[i]; if (d < want) continue;
    if (!out.length && k > 0 && d > want) {
      const j = back ? i + 1 : i - 1, e = back ? total - at[j] : at[j], f = (want - e) / (d - e || 1), p = link.points[j], q = link.points[i];
      out.push([lerp(p[0], q[0], f), lerp(p[1], q[1], f)]);
    }
    out.push(link.points[i]);
  }
  return out;
}
// Along the roads through these towns, one after the other.
function roadThrough(world, stops) {
  const pts = []; for (let i = 1; i < stops.length; i++) { const l = linkOf(world, stops[i - 1], stops[i]); if (l) pts.push(...roadFrom(l, stops[i - 1]).slice(pts.length ? 1 : 0)); } return pts;
}
// Everything still ahead of somebody on the road, in world units. on: { from, to?, progress, path }.
function ahead(world, on) {
  const { from, progress, path } = on, stops = path && path.length ? path : [on.to], first = linkOf(world, from, stops[0]), pts = first ? roadFrom(first, from, progress) : [];
  return [...pts, ...roadThrough(world, stops).slice(pts.length ? 1 : 0)];
}
export const routeAhead = (world, g) => (g.move ? ahead(world, g.move) : []);
const goalOf = g => (g.move ? (g.move.path && g.move.path.length ? g.move.path[g.move.path.length - 1] : g.move.to) : null);
const trimEnd = (pts, px) => { // cuts the last px of a line on screen, so an arrow stops short of the town sign
  const out = pts.slice(); let left = px;
  while (out.length > 1) {
    const a = out[out.length - 2], b = out[out.length - 1], d = dist(a[0], a[1], b[0], b[1]);
    if (d > left) { const f = 1 - left / d; out[out.length - 1] = [lerp(a[0], b[0], f), lerp(a[1], b[1], f)]; break; } left -= d; out.pop();
  }
  return out;
};
// Moves a line sideways, so that two routes along one road lie beside each other.
const beside = (pts, px) => (!px ? pts : pts.map((p, i) => {
  const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = dist(...a, ...b) || 1; return [p[0] - (b[1] - a[1]) / l * px, p[1] + (b[0] - a[0]) / l * px];
}));

// ---------- finding room ----------
const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const boxAt = (x, y, w, h, k = 1) => ({ x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2, k }); // k: how bad it is to stand on this
// where a report, a counter on the road and a transport may stand, nearest first
const SPOTS = [[0, 0], [-58, -16], [58, -16], [-50, -42], [50, -42], [-72, 6], [72, 6], [-98, -8], [98, -8], [0, 66], [0, -84]];
const SIDE = { west: [-1, 0], east: [1, 0], north: [0, -1], south: [0, 1] };
const STEPS = [[0, 0], [0, -25], [0, 25], [30, -14], [-30, -14], [30, 16], [-30, 16], [0, -46], [0, 46], [46, 0], [-46, 0]];
// Lorries grow a little faster than the signs do: from close by there is room for one that you can look at.
const lorryScale = (S, zoom) => S * 1.08 * (1 + 0.5 * smooth(0.9, 5, zoom));
// The point on a line of points on the screen where a box of w x h stands clear of the same box at its start. Past the end it goes on the way it was going.
function clearOf(pts, w, h) {
  if (!pts.length) return null; const [x, y] = pts[0], out = p => Math.max(Math.abs(p[0] - x) / w, Math.abs(p[1] - y) / h);
  for (let i = 1; i < pts.length; i++) if (out(pts[i]) >= 1) { let a = 0, b = 1; const p = pts[i - 1], q = pts[i], at = k => [lerp(p[0], q[0], k), lerp(p[1], q[1], k)]; for (let n = 0; n < 12; n++) { const m = (a + b) / 2; if (out(at(m)) >= 1) b = m; else a = m; } return at(b); }
  const e = pts[pts.length - 1], k = out(e); return k > 0.12 ? [x + (e[0] - x) / k, y + (e[1] - y) / k] : null;
}
// Every task force the player has chosen: one, or several with Shift.
export const chosenOf = view => new Set([...(view.selectedGroups || []), ...(view.selectedGroup ? [view.selectedGroup] : [])]);

export class ForceLayer {
  constructor() { this.spots = new Map(); this.wheels = new Map(); this.items = []; this.last = null; this.view = {}; this.letter = 5; }
  // Places everything for this view. dt = 0 gives the same answer again, which is what pick() needs.
  layout(camera, world, dt, view = this.view) {
    const { zoom, w, h } = camera, S = this.S = signScale(zoom), items = [], taken = [], W = 34 * S, H = 23 * S, chosen = this.chosen = chosenOf(view);
    const X = x => (x - camera.x) * zoom + w / 2, Y = y => (y - camera.y) * zoom + h / 2, seen = new Set(), k = dt > 0 ? 1 - Math.exp(-dt * 9) : 0;
    const settle = (id, x, y, ox, oy) => { // counters slide to their place instead of jumping there
      let s = this.spots.get(id); if (!s) { s = { x, y, ox, oy, choice: 0 }; this.spots.set(id, s); }
      s.x += (x - s.x) * k; s.y += (y - s.y) * k; s.ox += (ox - s.ox) * k; s.oy += (oy - s.oy) * k; seen.add(id); return s;
    };
    const off = (x, y, m = 140) => x < -m || y < -m || x > w + m || y > h + m;
    // The best of a few places round a point, in sign units: near, and on top of as little as possible. Who has a good place keeps it.
    const room = (id, x, y, bw, bh, spots, { dy = 0, far = 1.4, from = null } = {}) => { // from: the direction it comes from, so it does not stand on the other side
      const old = this.spots.get(id); let best = 0, cost = Infinity;
      for (let i = 0; i < spots.length; i++) {
        const [a, b] = spots[i], q = boxAt(x + a * S, y + (b + dy) * S, bw, bh); let c = Math.hypot(a, b) * far * S + (i ? 7 : 0) - (old && old.choice === i ? 20 : 0) + (from && a * from[0] + b * from[1] < 0 ? 90 * S : 0);
        for (const o of taken) if (c < cost) c += overlap(q, o) * o.k; if (c < cost) { cost = c; best = i; }
      }
      return best;
    };
    const note = (id, x, y, text, spots, o = {}) => { // a line of handwriting
      const size = (o.size || 13) * S, bw = text.length * size * 0.45 + (o.icon ? 16 * S : 6), bh = size * 1.25, best = room(id, x, y, bw, bh, spots, { far: 0.8 }), s = settle(id, 0, 0, spots[best][0], spots[best][1]);
      s.choice = best; const nx = x + s.ox * S, ny = y + s.oy * S; taken.push(boxAt(nx, ny, bw, bh, 1.5)); items.push({ kind: 'note', id, text, x: nx, y: ny, w: bw, size, color: '#245a94', ...o, box: boxAt(nx, ny, bw, bh) });
    };
    const drop = new Map();
    for (const t of list(world.territories)) {
      const x = X(t.x), y = Y(t.y), low = nameDrop(t); drop.set(t.id, low); if (off(x, y)) continue; const wall = Math.max(13, worksRadius(t) + 2) * 2 * S;
      taken.push(boxAt(x, y, wall, wall, 5), boxAt(x, y + low * S, nameWidth(t) * S, 16 * S, 6)); const pl = plateAt(t) * S; if (pl) taken.push(boxAt(x + pl, y - pl, 14 * S, 15 * S, 4));
      if (t.battleId || (zoom > 1.1 && !list(world.shellings).some(s => s.territoryId === t.id))) taken.push(boxAt(x, y + (low + 14) * S, 110 * S, 16 * S, 3));
      if (t.battleId) items.push({ kind: 'battle', id: t.id, battleId: t.battleId, territory: t, x, y, r: 19 * S, box: boxAt(x, y, 38 * S, 38 * S) });
    }
    if (zoom < 9) for (const [id, place] of placesOf(world)) { const t = world.territories.find(q => q.id === id), s = placeSpot(place, zoom); taken.push(boxAt(X(t.x) + s.x, Y(t.y) + s.y, s.w, s.h, 1.2)); }

    const own = list(world.groups).filter(g => g.side === 'blue'), still = g => !g.move || !(g.move.progress > 0), town = id => world.territories.find(t => t.id === id), queue = new Map();
    for (const g of own) if (still(g)) { if (!queue.has(g.territoryId)) queue.set(g.territoryId, []); queue.get(g.territoryId).push(g.id); }
    // Its name stands above a counter from close by, or when it is chosen or pointed at. The room for it is always kept, and pointing changes nothing
    // here: a counter must not move away from under the mouse.
    const named = id => zoom > 0.85 || chosen.has(id), top = zoom > 0.85 ? 29 : 16, pitch = zoom > 0.85 ? 56 : 42; // pitch: from row to row in a block, with room for the names between them when there are any
    // Who stands in a town stands above it as one block, or beside it when there is something in the way.
    const block = new Map();
    for (const [id, row] of queue) {
      const t = town(id); if (!t || off(X(t.x), Y(t.y))) continue;
      const cols = Math.min(4, row.length), rows = Math.ceil(row.length / 4), bw = cols * (W + 8) - 2, bh = rows * pitch * S, high = -Math.max(41, worksRadius(t) * 1.16 + 29) - (rows - 1) * pitch / 2, side = bw / 2 / S + Math.max(18, worksRadius(t) + 6), low = drop.get(id) + 32 + (rows - 1) * pitch / 2;
      const spots = [[0, high], [side * 0.7, high], [-side * 0.7, high], [side, -14], [-side, -14], [0, high - 24], [0, low]], best = room(`row${id}`, X(t.x), Y(t.y), bw, bh + (top - 3) * S, spots, { dy: -1 - top / 2, far: 0.5 });
      const s = settle(`row${id}`, 0, 0, spots[best][0], spots[best][1]); s.choice = best; block.set(id, { row, rows, at: spots[best] }); taken.push(boxAt(X(t.x) + spots[best][0] * S, Y(t.y) + (spots[best][1] - 1 - top / 2) * S, bw, bh + (top - 3) * S, 2.5));
    }
    // Who marches side by side on one road stays together as a block too, small enough to see the road.
    const columns = []; for (const g of own) if (!still(g) && !off(X(g.x), Y(g.y))) { const c = columns.find(q => q.to === g.move.to && q.from === g.move.from && dist(X(q.x), Y(q.y), X(g.x), Y(g.y)) < 42 * S); if (c) c.row.push(g.id); else columns.push({ from: g.move.from, to: g.move.to, x: g.x, y: g.y, row: [g.id] }); }
    for (const c of columns) {
      const m = c.row.length, cols = m > 4 ? 3 : Math.min(2, m), rows = Math.ceil(m / cols), key = `col${c.row[0]}`, best = room(key, X(c.x), Y(c.y), Math.max(cols * (W + 6), 100 * S), (rows * 37 + top) * S, STEPS, { dy: -top / 2 }), s = settle(key, 0, 0, STEPS[best][0], STEPS[best][1]); s.choice = best; taken.push(boxAt(X(c.x) + STEPS[best][0] * S, Y(c.y) + (STEPS[best][1] - top / 2) * S, cols * (W + 6), (rows * 37 + top) * S, 2.5));
      c.row.forEach((id, i) => block.set(id, { x: STEPS[best][0] + (i % cols - (Math.min(cols, m - (i - i % cols)) - 1) / 2) * (W + 7) / S, y: STEPS[best][1] + ((i / cols | 0) - (rows - 1) / 2) * 40, above: i / cols | 0, key }));
    }
    for (const g of own) {
      const b = still(g) ? block.get(g.territoryId) : null, i = b ? b.row.indexOf(g.id) : 0, parked = still(g); if (parked && !b && off(X(g.x), Y(g.y))) continue;
      let ox = 0, oy = -40, lift = 0, column = null; // lift: rows of other counters above it. Its name stands on top of them, not on one of them
      if (b) { ox = b.at[0] + (i % 4 - (Math.min(4, b.row.length - (i - i % 4)) - 1) / 2) * (W + 8) / S; oy = b.at[1] + ((b.rows - 1) / 2 - (i / 4 | 0)) * pitch; lift = (b.rows - 1 - (i / 4 | 0)) * pitch; }
      else if (!parked) { const c = block.get(g.id); if (!c) continue; ox = c.x; oy = c.y; lift = c.above * 40; column = c.key; }
      const s = settle(g.id, g.x, g.y, ox, oy), ax = X(s.x), ay = Y(s.y), x = ax + s.ox * S, y = ay + s.oy * S; if (off(x, y)) continue;
      const box = boxAt(x, y, W + 6, H + 16 * S); if (zoom > 0.85) lift = 0; items.push({ kind: 'group', id: g.id, group: g, x, y, lift: lift * S, ax, ay, w: W, h: H, parked, column, box, on: chosen.has(g.id), wait: parked && !!(g.move && g.move.wait) }); if (parked && g.move && g.move.wait) taken.push(boxAt(x + W / 2 + 8 * S, y, 14 * S, 20 * S, 2));
      taken.push(boxAt(x, y, W + 4, H + 14 * S, 4));
    }
    this.nameplates(items.filter(i => i.kind === 'group'), named, taken, S, W, H);
    this.convoys(world, items, taken, { X, Y, S, off, town, zoom }); this.transports(world, camera, items, taken, { X, Y, S, off, room, settle }); // who can stand anywhere makes room for who is on the road
    for (const r of list(world.enemyReports)) {
      const ax = X(r.x), ay = Y(r.y); if (off(ax, ay)) continue;
      const D = 34 * S, bw = (`${GUESS[r.strength] || GUESS.unknown}, ${reportAge(r.age)}`.length * 5.3 + 8) * S, best = room(r.id, ax, ay, bw, D + 14 * S, SPOTS, { dy: 6, far: 2, from: SIDE[(list(world.battles).find(b => b.territoryId === r.territoryId) || { entry: {} }).entry.red] }), s = settle(r.id, r.x, r.y, SPOTS[best][0], SPOTS[best][1]); s.choice = best; // the sign and the note under it
      const px = X(s.x), py = Y(s.y), x = px + s.ox * S, y = py + s.oy * S, box = boxAt(x, y, D, D); taken.push(boxAt(x, y + 6 * S, bw, D + 14 * S, 2));
      items.push({ kind: 'report', id: r.id, report: r, x, y, ax: px, ay: py, r: D / 2, box, full: boxAt(x, y + 6 * S, bw, D + 14 * S) });
    }
    for (const g of own) if (g.move) for (const p of routeAhead(world, g)) taken.push(boxAt(X(p[0]), Y(p[1]), 10, 10, 2)); // notes keep off the routes too
    this.marches(world, own, items, { X, Y, S, off, note, drop, town, chosen });
    if (dt > 0) for (const id of this.spots.keys()) if (!seen.has(id)) this.spots.delete(id);
    this.items = items; this.taken = taken; return items;
  }

  // Names over the counters, the chosen ones first. One that does not fit beside its neighbour stands a line higher, and stays away when that is taken too.
  nameplates(counters, named, taken, S, W, H) {
    const placed = [];
    for (const i of counters.slice().sort((a, b) => b.on - a.on)) {
      const wide = (called(i.group).length * this.letter + 3) * S, at = rise => boxAt(i.x, i.y - (i.on ? 33 : 28) * S - i.lift - rise, wide, 12 * S, 3); i.name = at(0); i.rise = 0; i.named = false; if (!named(i.id)) continue;
      const rise = [0, 13 * S].find(r => { const q = at(r); return !placed.some(o => overlap(o, q) > 0) && !counters.some(o => o !== i && overlap(boxAt(o.x, o.y, W, H + 8 * S), q) > 0); });
      if (rise !== undefined) { i.rise = rise; i.name = at(rise); i.named = true; placed.push(i.name); taken.push(i.name); }
    }
  }
  // Attacks by several task forces on one town: { id of the town -> { ids, hours, waiting } }.
  joints(world, own) {
    const by = new Map(), out = new Map(); if (typeof world.joint !== 'function') return out;
    for (const g of own) { const to = g.move && !g.retreating && goalOf(g); if (to) by.set(to, (by.get(to) || 0) + 1); }
    for (const [id, n] of by) if (n > 1) { const j = world.joint(id, 'blue'); if (j && list(j.groupIds).length > 1) out.set(id, j); }
    return out;
  }
  // Hours: under every counter on the road, once at the target for all who arrive together, and why somebody stands and waits.
  marches(world, own, items, { X, Y, S, off, note, drop, town, chosen }) {
    const joints = this.joint = this.joints(world, own), eta = g => (typeof world.eta === 'function' ? world.eta(g.id) : 0), member = new Map(); for (const [to, j] of joints) for (const id of j.groupIds) member.set(id, to); this.member = member;
    const waits = new Map(), rides = new Map(), into = (map, key, i) => map.set(key, [...(map.get(key) || []), i]);
    for (const i of items) if (i.kind === 'group' && i.group.move) {
      if (i.group.move.wait && i.parked) into(waits, i.group.territoryId, i); else if (!i.parked && !member.has(i.id)) into(rides, `${i.column} ${short(eta(i.group))}`, i);
    }
    // The middle of the counters one line is about, and how far they reach from there, in sign units.
    const middle = row => { const xs = row.map(i => i.x), ys = row.map(i => i.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, wide: (x1 - x0) / 2 / S, tall: (y1 - y0) / 2 / S, mine: row.some(i => i.on) }; };
    for (const row of waits.values()) { // one line for a town. The first of withIds is the one that arrives last
      const { x, y, wide, tall, mine } = middle(row), size = mine ? 14 : 13, wait = row.map(i => i.group.move.wait).sort((a, b) => b.until - a.until)[0], last = list(world.groups).find(q => q.id === list(wait.withIds)[0]);
      const text = `${row.length > 1 ? `${row.length} wait` : 'waits'} for ${last ? called(last) : 'the others'}, ${short(wait.until - world.time)}`, aside = 24 + wide + text.length * size * 0.24;
      note(`w${row[0].id}`, x, y, text, [[0, -25 - tall], [0, -45 - tall], [0, (mine ? 29 : 25) + tall], [aside + 14, 0], [-aside, 0]], { size });
    }
    for (const row of rides.values()) { // and one for a column
      const { x, y, wide, tall, mine } = middle(row), text = short(eta(row[0].group)), aside = 22 + wide + text.length * 3.6 + (mine ? 8 : 0);
      note(`t${row[0].id}`, x, y, text, [[0, (mine ? 30 : 27) + tall], [aside, 0], [-aside, 0], [0, -24 - tall]], { size: (mine ? 14 : 13) + 0.5, color: mine ? INK : '#245a94' });
    }
    for (const [to, j] of joints) {
      const t = town(to); if (!t || off(X(t.x), Y(t.y))) continue; const text = `${j.groupIds.length} task forces, together in ${short(j.hours)}`, half = text.length * 3.6 + 26, up = -Math.max(32, worksRadius(t) + 15), low = drop.get(to);
      note(`j${to}`, X(t.x), Y(t.y), text, [[0, up], [0, low + (t.battleId ? 36 : 18)], [half, -8], [-half, -8], [half, 12], [-half, 12], [0, up - 22], [half * 0.8, up], [-half * 0.8, up]], { size: 14.5, icon: 'clock', color: '#1d5fae' });
    }
    for (const s of list(world.shellings)) {
      const t = town(s.territoryId); if (!t || off(X(t.x), Y(t.y))) continue; const low = drop.get(t.id);
      note(`s${s.id}`, X(t.x), Y(t.y), `under fire, ${short(s.left)}`, [[0, low + 16], [66, 10], [-66, 10], [66, -16], [-66, -16], [0, -44]], { color: s.side === 'blue' ? '#1d5fae' : '#b93522' });
    }
    for (const m of skyOf(world).missiles) { const t = town(m.to); if ((!m.end || undecided(world, m.to)) && t && !off(X(t.x), Y(t.y))) note(`m${m.id}`, X(t.x), Y(t.y), short(m.left), [[58, -10], [-58, -10], [62, 4], [-62, 4], [76, -14], [-76, -14], [0, drop.get(t.id) + 17], [0, -46]], { size: 14.5, icon: 'dart', color: m.side === 'blue' ? '#1d5fae' : '#b93522' }); }
  }
  transports(world, camera, items, taken, { X, Y, S, off, room, settle }) {
    const all = typeof world.transportsFor === 'function' ? world.transportsFor('blue') : list(world.transports).filter(t => t.side === 'blue' || t.seen);
    for (const t of all) {
      if (!Number.isFinite(t.x) || !Number.isFinite(t.y)) continue; const afar = t.way && !t.waiting && !t.at; let { x: wx, y: wy } = t, heading = 0, tied = false;
      const site = afar && t.by === 'sea' ? berth(world, t.siteId, camera.zoom) : null, home = site && world.territories.find(q => q.id === t.siteId);
      if (site && dist(wx, wy, home.x, home.y) < site.reach * 1.15) { wx = site.x; wy = site.y; tied = true; } // it ties up at the pier
      if (off(X(wx), Y(wy), 40)) { if (t.side === 'blue' && t.way) items.push({ kind: 'transport', id: t.id, transport: t, away: true, afar, site, wx, wy }); continue; }
      const next = this.wayOf(world, t, site, wx, wy).find(p => dist(p[0], p[1], wx, wy) > 4); if (next) heading = Math.atan2(next[1] - wy, next[0] - wx);
      const same = t.side === 'blue' && items.find(i => i.kind === 'transport' && !i.away && i.transport.side === 'blue' && i.transport.by === t.by && i.afar === afar && Math.abs(i.transport.left - t.left) < 0.2 && !i.transport.waiting === !t.waiting && Math.abs(X(i.wx) - X(wx)) < 12 * S && Math.abs(Y(i.wy) - Y(wy)) < 12 * S);
      if (same) { (same.more ||= []).push(t); continue; } // several that gather in one place, or travel side by side: one sign with their number
      const best = room(t.id, X(wx), Y(wy), 34 * S, 37 * S, STEPS, { dy: 7 }), s = settle(t.id, wx, wy, STEPS[best][0], STEPS[best][1]); s.choice = best; const ax = X(s.x), ay = Y(s.y), x = ax + s.ox * S, y = ay + s.oy * S, box = boxAt(x, y + 7 * S, 34 * S, 37 * S, 2);
      taken.push(box); items.push({ kind: 'transport', id: t.id, transport: t, x, y, ax, ay, wx: s.x, wy: s.y, heading, afar, site, tied, box });
    }
  }
  // Lorries with supplies: two close behind each other on the road where they are, one beside the town where they wait. Several convoys in one place are drawn once, with their number.
  convoys(world, items, taken, { X, Y, S, off, town, zoom }) {
    const all = typeof world.convoysFor === 'function' ? world.convoysFor('blue') : list(world.convoys).filter(c => c.side === 'blue' || c.seen), L = lorryScale(S, zoom), W = LORRY_W * L, H = LORRY_H * L;
    for (const c of all) {
      if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || off(X(c.x), Y(c.y), 60)) continue; const waits = !!c.at || !list(c.path).length, x = X(c.x) + (waits ? -W / 2 - 10 * S : 0), y = Y(c.y) + (waits ? 7 * S : 0), on = c.groupId && this.chosen.has(c.groupId);
      const same = items.find(i => i.kind === 'convoy' && i.convoy.side === c.side && Math.abs(i.x - x) < W * 0.6 && Math.abs(i.y - y) < H * 0.9); if (same) { same.more.push(c); same.on ||= on; continue; }
      const next = list(c.path)[0], link = !waits && c.last && linkOf(world, c.last, next), to = town(next) || c, screen = p => [X(p[0]), Y(p[1])];
      const ahead = link ? clearOf([[x, y], ...roadFrom(link, c.last, c.progress || 0).map(screen)], W * 0.4, H * 0.8) : null, tail = link ? clearOf([[x, y], ...roadFrom(link, next, 1 - (c.progress || 0)).map(screen)], W * 1.02, H * 1.02) : null;
      const box = boxAt(x, y, W, H, 1.2); taken.push(box); if (tail) taken.push(boxAt(...tail, W, H, 1.2)); items.push({ kind: 'convoy', id: c.id, convoy: c, more: [], x, y, L, tail, on: !!on, lean: (ahead ? ahead[0] : X(to.x)) - x, waits, box });
    }
  }
  // What a lorry has done since the last frame: which way its nose points, how far its wheels have rolled, and whether there is dust behind it (k, 0 to 1).
  drive(id, wx, wy, lean, zoom, S, time, dt) {
    let r = this.wheels.get(id); if (!r) this.wheels.set(id, r = { x: wx, y: wy, dir: lean < 0 ? -1 : 1, roll: 0, k: 0, still: 9 }); const d = dist(r.x, r.y, wx, wy); r.x = wx; r.y = wy; r.at = time;
    if (Math.abs(lean) > 3 * S) r.dir = lean < 0 ? -1 : 1;                                                              // on a road that runs straight up it keeps the side it had
    if (calmMotion()) { r.k = 0; return r; } r.still = d > 0 ? 0 : r.still + dt; if (d < 60) r.roll = (r.roll + d * zoom / S / 3) % 1000; r.k += ((r.still < 0.5 ? 1 : 0) - r.k) * (1 - Math.exp(-dt * 2.5)); return r;
  }
  edge() { return this.ground ? 'rgba(236,230,212,0.85)' : 'rgba(246,241,226,0.95)'; }
  convoy(ctx, i, world, view, time, dt, zoom) {
    const c = i.convoy, { x, y, L, tail } = i, all = [c, ...i.more], m = view.mouse, S = this.S, inside = p => p && Math.abs(m.sx - p[0]) < (LORRY_W / 2 + 1) * L && Math.abs(m.sy - p[1]) < (LORRY_H / 2 + 1) * L, own = c.side === 'blue', over = own && m && (inside([x, y]) || inside(tail));
    const r = this.drive(c.id, c.x, c.y, i.waits ? 9 * S : i.lean, zoom, S, time, dt), o = { dir: r.dir, side: c.side, roll: r.roll, dpr: view.dpr || 1, halo: this.edge(), ring: i.on ? SELECTED : null }; ctx.save(); ctx.globalAlpha = this.base;
    const row = [tail, [x, y]].filter(Boolean).sort((a, b) => a[1] - b[1]); for (const p of row) drawDust(ctx, p[0], p[1], L, r.dir, time + (p === tail ? 0.37 : 0), r.k); for (const p of row) paintLorry(ctx, p[0], p[1], L, o);
    if (all.length > 1) this.count(ctx, x + r.dir * LORRY_W * 0.44 * L, y - LORRY_H * 0.55 * L, all.length, S * 0.85);
    if (over) this.tip = { x, y, lines: all.slice(0, 3).flatMap(q => { const g = list(world.groups).find(k => k.id === q.groupId), load = [q.supply > 0.005 ? `${Math.round(q.supply * 100)}% supply` : '', q.shells ? `${q.shells} ${q.shells === 1 ? 'load' : 'loads'} of shells` : ''].filter(Boolean).join(', '); return [`Supplies for ${g ? g.name.replace(/^Task Force /, '') : 'a task force'}, ${q.at && q.last ? 'waiting' : short(q.left)}`, ...(load ? [load] : [])]; }) };
    ctx.restore();
  }
  // What is still ahead of a transport: the rest of its lane, then the roads to its task force.
  wayOf(world, t, site, x, y) {
    const pts = [];
    if (t.way && !t.waiting && !t.at && !t.from) {
      let way = t.way; if (site) { // it ends at the pier, and not in the last bay before the town
        let near = 1, nd = Infinity; for (let i = 1; i < way.length - 1; i++) { const d = dist(way[i][0], way[i][1], site.x, site.y); if (d < nd) { nd = d; near = i; } } way = [...way.slice(0, near), [site.x, site.y]];
      }
      let next = way.length - 1, bd = Infinity; // the piece of the lane it is on
      for (let i = 1; i < way.length; i++) { const [ax, ay] = way[i - 1], [bx, by] = way[i], l = dist(ax, ay, bx, by) || 1, k = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (l * l), 0, 1), d = dist(x, y, ax + (bx - ax) * k, ay + (by - ay) * k); if (d < bd - 1e-6) { bd = d; next = i; } }
      pts.push(...way.slice(next));
    }
    const stops = list(t.path); if (!stops.length) return pts; if (t.from) return ahead(world, { from: t.from, progress: t.progress || 0, path: stops });
    return [...pts, ...roadThrough(world, stops[0] === (t.at || t.siteId) ? stops : [t.at || t.siteId, ...stops])];
  }

  // What lies under a point: a battle first, then our own groups, then the ground an enemy report speaks of.
  pick(sx, sy, camera, world) {
    const items = this.layout(camera, world, 0), hit = (i, m) => sx >= i.box.x0 - m && sx <= i.box.x1 + m && sy >= i.box.y0 - m && sy <= i.box.y1 + m;
    const near = kind => items.filter(i => i.kind === kind && i.box && hit(i, 2)).sort((a, b) => dist(sx, sy, a.x, a.y) - dist(sx, sy, b.x, b.y))[0];
    const b = near('battle'); if (b) return { kind: 'battle', id: b.id, battleId: b.battleId };
    const g = near('group'); if (g) return { kind: 'group', id: g.id };
    const r = near('report'); return r ? { kind: 'territory', id: r.report.territoryId, reportId: r.id } : null;
  }
  // Our drone where it flies, as drawn last: { id, to }. It moves, so the town under it and the counters come first.
  droneAt(sx, sy) { return list(this.wings).find(q => dist(sx, sy, q.x, q.y) < q.r) || null; }
  // Our own groups whose counter touches a box on the screen, for choosing several at once.
  groupsIn(x0, y0, x1, y1, camera, world) {
    const q = { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) }; return this.layout(camera, world, 0).filter(i => i.kind === 'group' && overlap(q, i.box) > 0).map(i => i.id);
  }

  // signs, names: draw what must lie over the routes and under the counters, the signs of the towns and then their names.
  draw(ctx, camera, world, view = {}, { ground = false, alpha = 1, signs = null, names = null } = {}) {
    const time = Number.isFinite(view.time) ? view.time : now() / 1000, dt = this.last === null ? 1 : clamp(time - this.last, 0, 0.25); this.last = time; this.view = view;
    ctx.font = `600 12.5px ${CAPS}`; this.letter = ctx.measureText('Harbour Summit').width / 14 + 0.3; // how wide the names over the counters are here
    const items = this.layout(camera, world, dt || 1e-6, view), base = ctx.globalAlpha * alpha, hover = view.hover || null; if (base < 0.01) { if (signs) signs(); if (names) names(); return; }
    const X = x => (x - camera.x) * camera.zoom + camera.w / 2, Y = y => (y - camera.y) * camera.zoom + camera.h / 2, screen = pts => pts.map(p => [X(p[0]), Y(p[1])]), of = kind => items.filter(i => i.kind === kind);
    this.ground = ground; this.base = base; this.short = short; this.towns = new Map(list(world.territories).map(t => [t.id, { t, x: X(t.x), y: Y(t.y) }])); ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const sky = { world, view, time, camera, X, Y }; ctx.globalAlpha = base; drawSkyUnder(ctx, this, sky); if (!ground && camera.zoom < 4) this.reach(ctx, world, view, camera, X, Y, time);
    for (const i of of('transport')) this.lane(ctx, i, world, camera, screen);
    // Where our groups are going: everybody in his own colour, a joint attack in one, the chosen ones on top.
    const going = of('group').filter(i => i.group.move), over = i => hover && hover.kind === 'group' && hover.id === i.id;
    for (const i of going.sort((a, b) => a.on - b.on)) {
      const g = i.group, s = this.spots.get(i.id), to = goalOf(g), joint = this.member.has(g.id), pts = routeAhead(world, g); if (!pts.length) continue;
      const line = beside(screen(i.parked ? pts : [[s.x, s.y], ...pts]), joint ? 0 : ((g.color | 0) % 3 - 1) * 2.6);
      this.arrow(ctx, line, { color: i.on ? SELECTED : joint ? JOINT : groupColor(g), seed: joint ? to : i.id, width: i.on ? 4 : over(i) ? 3.8 : joint ? 3.6 : 3, alpha: i.on || over(i) ? 1 : 0.9, dash: g.retreating ? [8, 7] : null, camera, strong: i.on, to });
    }
    this.preview(ctx, camera, world, view, screen, X, Y);
    const print = draw => { if (!draw) return; ctx.restore(); draw(); ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; };
    for (const i of of('transport')) if (!i.away) this.leader(ctx, i, null); for (const i of of('group')) this.leader(ctx, i, groupColor(i.group));
    for (const i of of('convoy').sort((a, b) => a.on - b.on)) this.convoy(ctx, i, world, view, time, dt, camera.zoom); // under the signs and the names: a lorry drives through a town, it does not hide it
    print(signs); for (const s of list(world.shellings)) this.shelling(ctx, s, world, X, Y, time, camera); print(names);
    for (const i of of('report')) this.report(ctx, i, world, camera, screen, hover);
    for (const i of of('transport')) if (!i.away) this.transport(ctx, i, world, view, time, dt, camera.zoom);
    for (const [id, r] of this.wheels) if (time - r.at > 5 || time < r.at) this.wheels.delete(id);
    const pointed = hover && hover.kind === 'group' && items.find(i => i.kind === 'group' && i.id === hover.id); for (const i of of('group').sort((a, b) => a.on - b.on)) this.counter(ctx, i, view, hover, pointed);
    for (const i of of('battle')) this.battle(ctx, i, world, view, time, hover);
    for (const i of of('note')) this.note(ctx, i); ctx.globalAlpha = base; drawSkyOver(ctx, this, sky);
    if (this.tip) this.plate(ctx, this.tip, camera); this.tip = null;
    ctx.restore();
  }
  // Where an arrow at a town ends: at its sign or its works, and where it comes from below, under the name.
  stop(pts, id) {
    const S = this.S, q = this.towns.get(id); if (!q) return trimEnd(pts, 15 * S); const r = Math.max(15, worksRadius(q.t) * 1.16 + 3) * S, half = nameWidth(q.t) / 2 * S + 5, low = nameDrop(q.t) * S; let line = trimEnd(pts, r);
    for (let k = 1; k < 16 && line.length > 1; k++) { const [x, y] = line[line.length - 1]; if (Math.abs(x - q.x) > half || y < q.y + low - 13 * S || y > q.y + low + 11 * S) break; line = trimEnd(pts, r + k * 4 * S); }
    return line;
  }
  note(ctx, i) {
    const pale = this.ground, halo = pale ? 'rgba(20,24,18,0.72)' : HALO, color = pale ? (i.color === '#b93522' ? '#ff8d78' : '#b7d6f6') : i.color; ctx.globalAlpha = this.base; let x = i.x;
    if (i.icon === 'dart') { // a missile, and how long it still flies
      ctx.font = `${i.size}px ${HAND_FONT}`; const w = 7 * this.S, cx = i.x - ctx.measureText(i.text).width / 2 - 3 * this.S; x += 9 * this.S; ctx.lineJoin = 'round'; ctx.beginPath(); for (const [a, b] of [[1, -0.5], [0.42, -0.42], [-0.1, -0.9], [-0.28, -0.72], [0.02, -0.02], [-0.62, 0.34], [-0.95, 0.24], [-0.7, 0.62], [-0.62, 1], [-0.4, 0.62], [0.24, 0.26], [0.66, 0.8], [0.82, 0.62], [0.6, -0.02]]) ctx.lineTo(cx + a * w, i.y + b * w); ctx.closePath(); ctx.strokeStyle = halo; ctx.lineWidth = 3; ctx.stroke(); ctx.fillStyle = color; ctx.fill();
    } else if (i.icon) { // a clock face: they arrive together
      ctx.font = `${i.size}px ${HAND_FONT}`; const r = 5.6 * this.S, cx = i.x - ctx.measureText(i.text).width / 2 - 2 * this.S; x += 8 * this.S; ctx.fillStyle = pale ? 'rgba(20,24,18,0.8)' : '#f6f1e2'; ctx.strokeStyle = color; ctx.lineWidth = 1.7; ctx.beginPath(); ctx.arc(cx, i.y, r, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, i.y - r * 0.6); ctx.lineTo(cx, i.y); ctx.lineTo(cx + r * 0.5, i.y + r * 0.2); ctx.stroke();
    }
    pencilText(ctx, i.text, x, i.y, { color, size: i.size, halo, align: 'center', rot: 0 });
  }
  // How far the guns, rockets and helicopters of the chosen task force reach, and who can fire at the chosen town.
  reach(ctx, world, view, camera, X, Y, time) {
    const ink = '#2f5f96', halo = 'rgba(240,233,216,0.8)', S = this.S, town = id => { const q = this.towns.get(id); return q && q.t; }; ctx.globalAlpha = this.base; const rings = [], mine = list(world.groups).filter(g => this.chosen.has(g.id));
    if (mine.some(isDrone)) for (const p of skyOf(world).patriots) { const t = town(p.territoryId); rings.push({ t, far: AIR.ring, alpha: lerp(0.9, 0.5, smooth(1, 14, p.age)), text: `Patriot at ${t.name}${p.age >= 1 ? `, ${short(p.age)} ago` : ''}`, ink: RED_PENCIL }); } // what our drone had better stay out of, as far as we know it
    for (const g of mine) for (const [type, far, text] of [['battery', REACH.guns, 'guns'], ['rockets', REACH.rockets, 'rockets'], ['gunship', REACH.gunships, 'helicopters'], ['patriot', AIR.ring, 'Patriots']]) {
      if (!list(g.squads).some(s => s.type === type)) continue; const flies = t => type !== 'gunship' || t.capital || t.kind === 'airfield';
      // Pointing at another town shows what they would reach from there.
      const goal = view.hover && view.hover.kind === 'territory' && view.hover.id !== g.territoryId ? town(view.hover.id) : town(goalOf(g)), here = town(g.territoryId);
      if (!g.move && here && flies(here)) rings.push({ t: here, far, alpha: goal ? 0.45 : 1, text: `${text} reach this far` }); if (goal && flies(goal)) rings.push({ t: goal, far, alpha: 1, text: `${text} from ${goal.name}` });
    }
    const drawn = new Set(); for (const q of rings) {
      const key = `${q.t.id}${q.far}${q.ink || ''}`; if (drawn.has(key)) continue; drawn.add(key); const x = X(q.t.x), y = Y(q.t.y), r = q.far * camera.zoom; pencilCircle(ctx, x, y, r, { color: q.ink || ink, seed: 'guns', width: 2.2, wobble: 1.5, dash: [12, 9], halo, alpha: q.alpha });
      let best = null, cost = Infinity; const w = q.text.length * 6.6 * S; // the note stands on the ring where there is nothing else
      for (let i = 0; i < 16; i++) { const a = -Math.PI / 2 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * TAU / 16, nx = x + Math.cos(a) * r, ny = y + Math.sin(a) * r, b = boxAt(nx, ny, w, 16 * S); if (nx < w / 2 + 6 || ny < 16 || nx > camera.w - w / 2 - 6 || ny > camera.h - 16) continue; let c = i * 40; for (const o of this.taken) c += overlap(b, o) * o.k; for (const o of list(view.panels)) c += overlap(b, o) * 9; if (c < cost) { cost = c; best = [nx, ny]; } }
      if (best) { this.taken.push(boxAt(...best, w, 16 * S)); pencilText(ctx, q.text, best[0], best[1], { color: q.ink ? '#b93522' : ink, size: 14 * S, halo: HALO, align: 'center', rot: 0, alpha: q.alpha }); }
    }
    const to = town(view.selectedTerritory); if (!to || typeof world.fireSupport !== 'function') return;
    if (!this.fire || this.fire.id !== to.id || Math.abs(time - this.fire.at) > 0.5) { const f = world.fireSupport(to.id, 'blue') || {}; this.fire = { id: to.id, at: time, from: [...new Set([...list(f.guns), ...list(f.rockets), ...list(f.gunships)].filter(q => !q.resting).map(q => q.territoryId))] }; }
    for (const id of this.fire.from) { const from = town(id); if (from && from !== to) pencilLine(ctx, [[X(from.x), Y(from.y)], [X(to.x), Y(to.y)]], { color: ink, seed: id, width: 1.8, dash: [3, 7], halo, alpha: 0.9 }); }
  }
  arrow(ctx, pts, { color = BLUE_PENCIL, seed, width, alpha, dash, camera, strong = false, to = null }) {
    const line = to ? this.stop(pts, to) : trimEnd(pts, 2); if (line.length < 2) return;
    const n = line.length, a = line[Math.max(0, n - 3)], b = line[n - 1], halo = strong ? DARK : this.ground ? 'rgba(20,24,18,0.4)' : 'rgba(240,234,218,0.8)', edge = strong ? 3.2 : 2.6;
    ctx.globalAlpha = this.base;
    // Drawn from the far end, because the wobble starts counting there: the near end moves with the troops. When close by, only what can be seen is drawn.
    const near = camera.zoom < 5 ? line : line.filter((p, i) => [line[i - 1], p, line[i + 1]].some(q => q && q[0] > -200 && q[1] > -200 && q[0] < camera.w + 200 && q[1] < camera.h + 200));
    const o = { color, width, alpha, seed, halo, edge, grain: !strong }; pencilLine(ctx, near.reverse(), { ...o, dash, wobble: 1.1 });
    pencilArrowHead(ctx, b[0], b[1], Math.atan2(b[1] - a[1], b[0] - a[0]), { ...o, head: 9 + width * 1.6 });
  }
  // With task forces chosen, pointing at a territory shows the roads they would take and how long the last one needs.
  preview(ctx, camera, world, view, screen, X, Y) {
    const h = view.goal ? { id: view.goal } : view.hover; this.plans ||= new Map(); this.watched(ctx, camera, world, view, X, Y); if (!h || h.kind === 'group' || typeof world.route !== 'function' || !this.chosen.size) return; let slow = null;
    const lay = list(world.territories).map(t => (t.owner || '-')[0] + (t.battleId ? 1 : 0)).join('');
    for (const g of list(world.groups)) {
      if (!this.chosen.has(g.id) || g.side !== 'blue' || g.inBattle || g.retreating || isDrone(g)) continue; const from = g.move && g.move.progress > 0 ? g.move.to : g.territoryId, last = goalOf(g) || g.territoryId; if (h.id === last || h.id === from) continue;
      const key = `${from}>${h.id}|${lay}`; let plan = this.plans.get(key); if (plan === undefined) { if (this.plans.size > 40) this.plans.clear(); this.plans.set(key, plan = world.route('blue', from, h.id)); }
      if (!plan || !plan.path.length) continue; const pts = roadThrough(world, [from, ...plan.path]); if (pts.length < 2) continue;
      this.arrow(ctx, screen(pts), { color: SELECTED, seed: 77, width: 2.8, alpha: 0.9, dash: [9, 7], camera, strong: true, to: h.id }); if (!g.move && (!slow || plan.hours > slow.hours)) slow = { hours: plan.hours, pts };
    }
    if (!slow) return; // beside the road, clear of the town and of every name
    const S = this.S, names = list(world.territories).map(t => boxAt(X(t.x), Y(t.y) + nameDrop(t) * S, nameWidth(t) * S, 18 * S)), text = short(slow.hours), W = text.length * 7 * S; let best = null, cost = Infinity;
    for (const f of [0.72, 0.6, 0.5, 0.4, 0.3]) for (const [dx, dy] of [[22, -16], [22, 16], [-22, -16], [-22, 16]]) { const p = slow.pts[Math.floor((slow.pts.length - 1) * f)], q = boxAt(X(p[0]) + dx * S, Y(p[1]) + dy * S, W, 17 * S); let c = Math.abs(f - 0.72) * 50; for (const o of names) c += overlap(q, o); if (c < cost) { cost = c; best = [X(p[0]) + dx * S, Y(p[1]) + dy * S]; } }
    pencilText(ctx, text, best[0], best[1], { color: this.ground ? '#ffe9a3' : INK, size: 15 * S, align: 'center', rot: 0, halo: this.ground ? 'rgba(20,24,18,0.7)' : HALO });
  }

  // With a drone chosen, what it would see from the town under the mouse goes along with the mouse. No road: it flies there in an hour, wherever it is.
  watched(ctx, camera, world, view, X, Y) {
    const g = world.air && list(world.groups).find(q => this.chosen.has(q.id) && isDrone(q)), q = g && !this.ground && camera.zoom < 4 && this.towns.get(view.goal), S = this.S; if (!q || g.inBattle || (g.post && g.post.to === q.t.id)) { this.eye = null; return; }
    const e = this.eye ||= { x: q.t.x, y: q.t.y }, k = calmMotion() ? 1 : 0.3; e.x += (q.t.x - e.x) * k; e.y += (q.t.y - e.y) * k; ctx.globalAlpha = this.base; pencilCircle(ctx, X(e.x), Y(e.y), AIR.sight * camera.zoom, { color: '#2f5f96', seed: 'eye', width: 2.4, wobble: 1.4, dash: [12, 9], halo: 'rgba(240,233,216,0.8)' });
    for (const o of list(world.territories)) if (o.owner === 'red' && dist(o.x, o.y, q.t.x, q.t.y) <= AIR.sight) pencilCircle(ctx, X(o.x), Y(o.y), 24 * S, { color: '#2f5f96', seed: o.id, width: 2.2, wobble: 1.2, halo: 'rgba(240,233,216,0.8)' }); // the towns it would look into
    const wait = closed(world, g.territoryId), text = `Drone, ${wait ? short(wait + AIR.fly) : 'an hour'}`, W = text.length * 7.4 * S, H = 18 * S; let best = null, cost = Infinity; // beside the town, where nothing else is written
    for (const [i, [a, b]] of [[1, -14], [-1, -14], [1, 10], [-1, 10], [1, -34], [-1, -34], [0, 44], [0, 60]].entries()) { const x = q.x + a * (W / 2 + 22 * S), y = q.y + b * S, box = boxAt(x, y, W, H); let c = i * 25 + (x < W / 2 || x > camera.w - W / 2 ? 9e3 : 0); for (const o of this.taken) c += overlap(box, o) * o.k; for (const o of list(view.panels)) c += overlap(box, o) * 9; if (c < cost) { cost = c; best = [x, y]; } }
    pencilText(ctx, text, ...best, { color: '#1d5fae', size: 15.5 * S, align: 'center', rot: 0, halo: HALO });
  }

  // Red pencil: what we have been told about the enemy, fading as it ages.
  report(ctx, i, world, camera, screen, hover) {
    const r = i.report, S = this.S, { x, y } = i, age = r.age || 0, a = lerp(1, 0.38, smooth(0.5, 14, age)), D = 15 * S, halo = this.ground ? 'rgba(20,24,18,0.45)' : 'rgba(236,229,212,0.65)', seed = r.id;
    const o = { color: RED_PENCIL, seed, halo, alpha: a, width: 2.2 }; ctx.globalAlpha = this.base;
    const spread = ((r.clear ? 7 : 30) + Math.min(60, age * 5)) * camera.zoom; // how far off it may be by now
    if (spread > D * 1.25) pencilCircle(ctx, i.ax, i.ay, Math.min(spread, 190), { color: RED_PENCIL, seed, alpha: a * 0.6, width: 1.4, dash: [8, 6] });
    const off = Math.hypot(x - i.ax, y - i.ay);
    if (off > D * 2.2) { const q = Math.atan2(i.ay - y, i.ax - x), e = 1 - 13 * S / off; pencilLine(ctx, [[x + Math.cos(q) * D, y + Math.sin(q) * D], [lerp(x, i.ax, e), lerp(y, i.ay, e)]], { ...o, width: 1.2, alpha: a * 0.7 }); }
    if (r.to && r.to !== r.territoryId) { // seen marching
      const l = linkOf(world, r.territoryId, r.to), t = list(world.territories).find(q => q.id === r.to), way = l ? screen(roadFrom(l, r.territoryId)) : t ? screen([[r.x, r.y], [t.x, t.y]]) : [],
        on = way.filter(p => dist(p[0], p[1], x, y) > D * 1.35 && dist(p[0], p[1], x, y) < D * 1.35 + 58 * S);
      if (on.length) { const e = on[on.length - 1], q = Math.atan2(e[1] - y, e[0] - x); pencilLine(ctx, [[x + Math.cos(q) * D * 1.35, y + Math.sin(q) * D * 1.35], e], { ...o, width: 2, dash: r.clear ? null : [6, 5], arrow: true }); }
    }
    ctx.globalAlpha = this.base * a * 0.16; ctx.fillStyle = RED_PENCIL; ctx.beginPath(); ctx.moveTo(x, y - D); ctx.lineTo(x + D, y); ctx.lineTo(x, y + D); ctx.lineTo(x - D, y); ctx.closePath(); ctx.fill(); ctx.globalAlpha = this.base;
    pencilLine(ctx, [[x, y - D], [x + D, y], [x, y + D], [x - D, y]], { ...o, closed: true, wobble: 1.3 });
    const n = GUESS_SIZE[r.strength];
    if (n) { ctx.globalAlpha = this.base * a; ctx.fillStyle = ctx.strokeStyle = RED_PENCIL; sizeMark(ctx, n, x, y, 1.25 * S); ctx.globalAlpha = this.base; }
    else pencilText(ctx, '?', x, y + 1, { color: RED_PENCIL, size: 17 * S, align: 'center', alpha: a, seed });
    const on = hover && hover.reportId === r.id; if (camera.zoom < 0.24 && !on) return;
    pencilText(ctx, `${GUESS[r.strength] || GUESS.unknown}, ${reportAge(age)}`, x, y + D + 9 * S, { color: this.ground ? '#ff8d78' : '#b93522', size: (on ? 13.5 : 12) * S, align: 'center', alpha: Math.max(a, 0.62), seed, halo: this.ground ? 'rgba(20,24,18,0.7)' : HALO });
  }

  // A line from a counter that had to step aside to the place where it really stands. Under the names, like the roads.
  leader(ctx, i, color) {
    const S = this.S, { x, y, ax, ay } = i, far = dist(x, y, ax, ay); if (far < (i.kind === 'group' ? 14 : 12) * S) return; const d = i.parked ? 12 * S / far : 0; ctx.globalAlpha = this.base;
    ctx.strokeStyle = this.ground ? 'rgba(236,230,214,0.85)' : '#2b2f28'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(lerp(ax, x, d), lerp(ay, y, d)); ctx.stroke(); if (!i.parked && color) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(ax, ay, 3.2 * S, 0, TAU); ctx.fill(); ctx.stroke(); }
  }
  // Our own groups: a printed counter with the usual signs, in the colour of the task force.
  counter(ctx, i, view, hover, pointed) {
    const g = i.group, S = this.S, { x, y, w, h, on } = i, over = hover && hover.kind === 'group' && hover.id === g.id, squads = list(g.squads), color = groupColor(g), l = x - w / 2, t = y - h / 2; ctx.globalAlpha = this.base * (!on && !over && list(this.wings).some(q => q.id === g.id) ? 0.55 : 1); // pale: this drone is in the air
    const frame = (m, c) => { ctx.fillStyle = c; ctx.fillRect(l - m, t - m, w + 2 * m, h + 2 * m + 6.4 * S); };
    ctx.fillStyle = 'rgba(28,31,26,0.28)'; ctx.fillRect(l + 1.5, t + 2, w, h + 7 * S);
    if (on) { frame(6.2, INK); frame(5, SELECTED); frame(1.8, INK); } else if (over) { frame(4.4, INK); frame(3.2, PAPER); frame(1.4, INK); } else { frame(2.4, 'rgba(240,233,216,0.9)'); frame(1.3, INK); }
    ctx.fillStyle = color; ctx.fillRect(l, t, w, h); ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 1; ctx.strokeRect(l + 0.8, t + 0.8, w - 1.6, h - 1.6);
    // crossed belts for people on foot, a track for armour, a dot for guns that stand alone, a lorry for those who only carry, a helicopter for those who only fly
    const lorries = squads.filter(s => s.type === 'truck').length, armour = squads.filter(s => (UNIT_TYPES[s.type] || {}).kind === 'vehicle').length - lorries, guns = squads.filter(s => (UNIT_TYPES[s.type] || {}).offMap).length, wings = squads.filter(s => (UNIT_TYPES[s.type] || {}).air).length, foot = squads.length - armour - guns - lorries; ctx.strokeStyle = ctx.fillStyle = '#fbf7ea'; ctx.lineWidth = 1.7 * S;
    if (lorries === squads.length && lorries) lorrySign(ctx, x, y + 0.6 * S, 11.4 * S, '#fbf7ea');
    const shield = hasPatriot(g), dome = shield && squads.filter(s => !(UNIT_TYPES[s.type] || {}).offMap && s.type !== 'truck').length < 3; if (dome) this.dome(ctx, x, y, w, h, S); else if (foot || !squads.length) { ctx.beginPath(); ctx.moveTo(l + 1, t + 1); ctx.lineTo(l + w - 1, t + h - 1); ctx.moveTo(l + w - 1, t + 1); ctx.lineTo(l + 1, t + h - 1); ctx.stroke(); }
    if (dome) { /* that says enough */ } else if (isDrone(g)) this.glider(ctx, x, y, S); else if (armour) { ctx.beginPath(); ctx.ellipse(x, y, w * 0.28, h * 0.27, 0, 0, TAU); if (foot) { ctx.fillStyle = color; ctx.fill(); } ctx.stroke(); } else if (wings && wings === squads.length) this.helicopter(ctx, x, y, S); else if (guns && !foot) { ctx.beginPath(); ctx.arc(x, y, 4 * S, 0, TAU); ctx.fill(); }
    if (shield && !dome) { const r = 7.6 * S, a = l + 1.5 * S, b = t + 2 * S; ctx.save(); ctx.beginPath(); ctx.arc(a, b, r, 0, TAU); ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = 'rgba(240,233,216,0.95)'; ctx.lineWidth = 3.4 * S; ctx.stroke(); ctx.strokeStyle = INK; ctx.lineWidth = 1.4; ctx.stroke(); ctx.strokeStyle = '#fbf7ea'; ctx.lineWidth = 1.5 * S; ctx.beginPath(); ctx.ellipse(a, b + 3.6 * S, 4.8 * S, 7.6 * S, 0, Math.PI, TAU); ctx.moveTo(a, b + 3.6 * S); ctx.lineTo(a, b - 0.8 * S); ctx.stroke(); ctx.restore(); } // a small dome in the corner: a Patriot is with them
    const strength = squads.length ? squads.reduce((n, s) => n + squadStrength(s), 0) / squads.length : 0, by = t + h + 2 * S, bh = 3.2 * S;
    ctx.fillStyle = '#23302f'; ctx.fillRect(l, by, w, bh); ctx.fillStyle = strength < 0.45 ? '#e07a5a' : strength < 0.7 ? AMBER : '#efe9d9'; ctx.fillRect(l, by + 0.7, w * strength, bh - 1.4);
    ctx.fillStyle = ctx.strokeStyle = this.ground ? '#eef3f6' : INK; sizeMark(ctx, sizeOf(squads.length), x, t - (on ? 10.4 : 6.6) * S, S);
    if (g.supply < LOW_SUPPLY) this.drum(ctx, l + w + 1, t, S); if (i.wait) this.hourglass(ctx, l + w + 7 * S, y + 2 * S, S, view);
    if (over || (i.named && !(pointed && overlap(pointed.name, i.name) > 0))) { // the name you point at is always there
      const ink = this.ground ? '#f1efe4' : INK, halo = this.ground ? 'rgba(20,24,18,0.72)' : HALO, note = g.inBattle ? '' : g.retreating ? 'falling back' : g.supply < LOW_SUPPLY ? 'short of supplies' : g.training ? `training, ${short(g.training.left)}` : '', up = t - i.lift - i.rise - (on ? 22 : over ? 19 : 16) * S; ctx.textAlign = 'center';
      { spaced(ctx, 0.3); inked(ctx, called(g), x, up, `600 ${12.5 * S}px ${CAPS}`, ink, 3, halo); spaced(ctx, 0); }
      if (note && (on || over)) inked(ctx, note, x, up - 13 * S, `600 ${11 * S}px ${TEXT}`, g.training ? ink : this.ground ? AMBER : AMBER_INK, 3, halo);
    }
  }
  glider(ctx, x, y, S) { // a drone from above, nose up
    ctx.lineWidth = 2 * S; ctx.beginPath(); for (const [a, b, c, d] of [[-13, -1.4, 13, -1.4], [0, -6.4, 0, 6.6], [-4, 6.6, 4, 6.6]]) { ctx.moveTo(x + a * S, y + b * S); ctx.lineTo(x + c * S, y + d * S); } ctx.stroke();
  }
  dome(ctx, x, y, w, h, S) { // the sign for air defence: a dome over whoever stands there, with the missile in it
    ctx.beginPath(); ctx.ellipse(x, y + h * 0.46, w * 0.42, h * 0.78, 0, Math.PI, TAU); ctx.moveTo(x, y + h * 0.4); ctx.lineTo(x, y - h * 0.12); ctx.moveTo(x - 3 * S, y + 1.4 * S); ctx.lineTo(x, y - h * 0.14); ctx.lineTo(x + 3 * S, y + 1.4 * S); ctx.stroke();
  }
  helicopter(ctx, x, y, S) { // from the side, nose to the left
    const L = (...p) => { ctx.beginPath(); p.forEach(([a, b], k) => (k ? ctx.lineTo(x + a * S, y + b * S) : ctx.moveTo(x + a * S, y + b * S))); ctx.stroke(); };
    ctx.beginPath(); ctx.ellipse(x - 3.4 * S, y + 1.4 * S, 5.6 * S, 3.7 * S, 0, 0, TAU); ctx.fill(); L([-11.5, -5.6], [5, -5.6]); L([-3.4, -5.6], [-3.4, -2]); L([1.4, 0.6], [11, -0.8], [12.4, -4]); L([-8, 7.4], [1.6, 7.4]);
  }
  drum(ctx, x, y, S) { // an empty barrel: out of supply
    const r = 5 * S; ctx.fillStyle = AMBER; ctx.strokeStyle = INK; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.rect(x - r * 0.8, y - r, r * 1.6, r * 2); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - r * 0.8, y - r * 0.3); ctx.lineTo(x + r * 0.8, y - r * 0.3); ctx.moveTo(x - r * 1.25, y + r * 1.1); ctx.lineTo(x + r * 1.25, y - r * 1.1); ctx.stroke();
  }
  hourglass(ctx, x, y, S, view) { // it stands and waits for the others, on purpose
    const r = 7.4 * S, q = r * 0.66, f = calmMotion() ? 0.5 : ((view.time || 0) / 6) % 1; ctx.lineJoin = 'round'; const glass = () => { ctx.beginPath(); ctx.moveTo(x - q, y - r); ctx.lineTo(x + q, y - r); ctx.lineTo(x + 0.8, y); ctx.lineTo(x + q, y + r); ctx.lineTo(x - q, y + r); ctx.lineTo(x - 0.8, y); ctx.closePath(); };
    glass(); ctx.strokeStyle = 'rgba(240,233,216,0.95)'; ctx.lineWidth = 5; ctx.stroke(); ctx.fillStyle = '#fbf7ea'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 1.3; ctx.stroke(); ctx.fillStyle = '#1d5fae';
    const a = 1 - f * 0.9; ctx.beginPath(); ctx.moveTo(x - q * 0.78 * a, y - r * 0.86 * a); ctx.lineTo(x + q * 0.78 * a, y - r * 0.86 * a); ctx.lineTo(x, y - 0.6); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.moveTo(x - q * 0.8, y + r * 0.88); ctx.lineTo(x + q * 0.8, y + r * 0.88); ctx.lineTo(x, y + r * (0.88 - 0.7 * f)); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - q - 1.4, y - r); ctx.lineTo(x + q + 1.4, y - r); ctx.moveTo(x - q - 1.4, y + r); ctx.lineTo(x + q + 1.4, y + r); ctx.stroke();
  }

  // ---------- troops on their way in ----------
  colorOf(world, t) { const g = t.groupId ? list(world.groups).find(q => q.id === t.groupId) : t.newGroup; return t.side === 'red' ? RED_PENCIL : g ? groupColor(g) : PRINT.blue; }
  lane(ctx, i, world, camera, screen) { // the way it still has to go
    const t = i.transport; if (t.side !== 'blue') return; const pts = screen([[i.wx, i.wy], ...this.wayOf(world, t, i.site, i.wx, i.wy)]); if (pts.length < 2) return; const on = t.groupId && this.chosen.has(t.groupId), last = list(t.path)[list(t.path).length - 1] || t.siteId;
    this.arrow(ctx, pts, { color: on ? SELECTED : this.colorOf(world, t), seed: t.id, width: 2, alpha: 0.9, dash: [2.5, 6.5], camera, strong: !!on, to: last === t.siteId && i.site ? null : last });
  }
  transport(ctx, i, world, view, time, dt, zoom) {
    const t = i.transport, S = this.S, { x, y } = i, color = this.colorOf(world, t), own = t.side === 'blue', all = [t, ...(i.more || [])], on = own && all.some(q => q.groupId && this.chosen.has(q.groupId)), dir = Math.cos(i.heading) < -0.05 ? -1 : 1, m = view.mouse, over = own && m && Math.abs(m.sx - x) < 17 * S && Math.abs(m.sy - y - 4) < 17 * S; ctx.save(); ctx.globalAlpha = this.base; ctx.lineJoin = 'round';
    if (i.afar && (t.by === 'air' || t.by === 'sea')) {
      const o = { dir, side: t.side, halo: this.edge(), ring: on ? SELECTED : null, patch: color, t: calmMotion() ? 0 : time, dpr: view.dpr || 1, tied: i.tied }, L = lorryScale(S, zoom); if (t.by === 'air') drawPlane(ctx, x, y - S, L * 1.12, i.heading, o); else drawShip(ctx, x, y + S, L, o);
    } else { // the same lorry as the supplies come in, with the colour of its task force on the cloth
      const L = lorryScale(S, zoom) * 1.06, r = this.drive(t.id, t.x, t.y, Math.cos(i.heading) * 20 * S, zoom, S, time, dt); drawDust(ctx, x, y, L, r.dir, time, r.k); paintLorry(ctx, x, y, L, { dir: r.dir, side: t.side, roll: r.roll, dpr: view.dpr || 1, halo: this.edge(), ring: on ? SELECTED : null, patch: own ? color : null });
    }
    if (own) {
      const waits = !!t.waiting, halo = this.ground ? 'rgba(20,24,18,0.72)' : HALO; if (waits) this.hourglass(ctx, x + 17 * S, y - 3 * S, S * 0.72, view);
      if (over) this.tip = { x, y, lines: all.length > 1 ? all.flatMap(q => this.cargo(world, q, waits).join('. ')) : this.cargo(world, t, waits) }; if (all.length > 1) this.count(ctx, x + 14 * S, y - 10 * S, all.length, S); const text = waits ? 'waits' : short(t.left);
      pencilText(ctx, text, x, y + 17.5 * S, { color: this.ground ? '#e8f1fa' : INK, size: 13 * S, halo, align: 'center', rot: 0 });
    }
    ctx.restore();
  }
  count(ctx, x, y, n, S) { ctx.fillStyle = INK; ctx.fillRect(x - 6 * S, y - 7 * S, 12 * S, 13 * S); ctx.font = `700 ${11 * S}px ${CAPS}`; ctx.fillStyle = PAPER; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(n), x, y); }
  cargo(world, t, waits) { // who and what is in it, for whom, and what keeps it
    const n = new Map(); for (const q of list(t.squads)) { const k = (UNIT_TYPES[q.type] || {}).name || q.type; n.set(k, (n.get(k) || 0) + 1); }
    const what = [...n].map(([k, v]) => (v > 1 ? `${v} x ${k}` : k)); if (t.men) what.push(`${t.men} ${t.men === 1 ? 'man' : 'men'}`); const g = t.groupId ? list(world.groups).find(q => q.id === t.groupId) : t.newGroup, rows = [];
    for (let i = 0; i < what.length; i += 3) rows.push(what.slice(i, i + 3).join(', ')); return [...rows, `${g ? `For ${g.name}, ` : ''}${waits ? t.waiting : short(t.left)}`.replace(/^./, c => c.toUpperCase())];
  }
  plate(ctx, { x, y, lines }, camera) { // a small sign beside the mouse, on top of everything
    const S = this.S, row = 17 * S, h = lines.length * row + 8; ctx.globalAlpha = this.base; ctx.font = `600 ${12 * S}px ${TEXT}`; const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 18, px = clamp(x - w / 2, 6, Math.max(6, camera.w - w - 6)), py = y - 16 * S - h > 50 ? y - 16 * S - h : y + 28 * S;
    ctx.fillStyle = 'rgba(38,42,35,0.95)'; ctx.fillRect(px, py, w, h); ctx.fillStyle = '#e9e6da'; ctx.textAlign = 'left'; lines.forEach((l, i) => ctx.fillText(l, px + 9, py + 4 + row * (i + 0.5) + 0.5)); ctx.textAlign = 'center';
  }

  // ---------- guns that shell a town ----------
  shelling(ctx, s, world, X, Y, time, camera) {
    const t = list(world.territories).find(q => q.id === s.territoryId); if (!t) return; const x = X(t.x), y = Y(t.y), S = this.S; if (x < -200 || y < -200 || x > camera.w + 200 || y > camera.h + 200) return;
    const calm = calmMotion(), T = calm ? 3.3 : time, own = s.side === 'blue', ink = own ? JOINT : RED_PENCIL; ctx.save(); ctx.globalAlpha = this.base;
    const from = own ? [...new Set(list(s.from))].map(id => list(world.territories).find(q => q.id === id)).filter(q => q && q !== t) : []; // where his guns stand is for blue to find out
    // Twenty-five batteries look like twenty-five and not like one: more in the air, further apart, more smoke over a larger piece of the town. Up to a limit, the map must stay a map.
    const guns = Math.max(1, s.guns || 1), full = clamp((guns - 1) / 24, 0, 1), salvo = clamp((s.rockets || 0) / guns, 0, 1), per = from.length ? clamp(Math.round(guns / from.length * 0.8) + 2, 3, Math.max(3, Math.floor(30 / from.length))) : 0, wide = 3 + 17 * full;
    const shell = (px, py, a) => { ctx.fillStyle = INK; ctx.strokeStyle = 'rgba(240,233,216,0.9)'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.ellipse(px, py, 4.6 * S, 2 * S, a, 0, TAU); ctx.stroke(); ctx.fill(); };
    for (const [n, q] of from.entries()) {
      const ax = X(q.x), ay = Y(q.y), dx = x - ax, dy = y - ay, l = Math.hypot(dx, dy), lift = Math.min(90, l * 0.28), pos = (k, side = 0) => [ax + dx * k - dy / (l || 1) * side * S * Math.min(1, k * 2.5), ay + dy * k + dx / (l || 1) * side * S * Math.min(1, k * 2.5) - Math.sin(k * Math.PI) * lift];
      pencilLine(ctx, Array.from({ length: 15 }, (_, i) => pos(0.06 + i / 14 * 0.88)), { color: ink, seed: s.id + n, width: 1.8, dash: [6, 7], halo: 'rgba(240,233,216,0.7)', alpha: 0.75, wobble: 0.6 });
      for (let i = 0; i < per; i++) {
        const rocket = (i + 0.5) / per > 1 - salvo, turn = T * (rocket ? 0.6 : 0.42) + (per > 3 ? (i * 0.618) % 1 : i / 3) + n * 0.17, k = turn % 1, side = per > 3 ? Math.sin((Math.floor(turn) * 5 + i) * 12.9) * wide : 0; if (k < 0.05 || k > 0.96) continue;
        const [px, py] = pos(k, side), [bx, by] = pos(k + 0.02, side); if (!rocket) { shell(px, py, Math.atan2(by - py, bx - px)); continue; }
        const [qx, qy] = pos(Math.max(0.03, k - 26 * S / Math.max(60, l)), side); // a rocket is a spark on a rope of smoke
        ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(92,88,78,0.55)'; ctx.lineWidth = 3.2 * S; ctx.beginPath(); ctx.moveTo(qx, qy); ctx.lineTo(px, py); ctx.stroke(); ctx.fillStyle = '#d9541e'; ctx.beginPath(); ctx.arc(px, py, 2.6 * S, 0, TAU); ctx.fill();
      }
    }
    const drop = 3 + Math.round(6 * full); if (!from.length) for (let i = 0; i < drop; i++) { const k = (T * 0.8 + (drop > 3 ? (i * 0.618) % 1 : i / 3)) % 1, px = x + (i - (drop - 1) / 2) * 9 * S; shell(px, y - (70 - 62 * k) * S, Math.PI / 2); }
    // smoke that grows, drifts off to the right and thins out, and a flash wherever one has just come down. It stays above the town, the name is below.
    const many = 7 + Math.round(19 * full), reach = 1 + 1.1 * full; for (let i = 0; i < many; i++) {
      const turn = T * 0.16 + (i * (many > 7 ? 0.618 : 1 / 7)) % 1, age = turn % 1, seed = Math.floor(turn) * many + i, ox = Math.sin(seed * 12.9) * 11 * reach, oy = (Math.cos(seed * 7.7) * 7 - 3) * reach - 4 * full, r = (4 + (9 + 4 * full) * age) * S; ctx.globalAlpha = this.base * 0.62 * smooth(0, 0.08, age) * (1 - smooth(0.55, 1, age));
      ctx.fillStyle = i % 2 ? '#5a564c' : '#7b766a'; ctx.beginPath(); ctx.arc(x + (ox + age * 16) * S, y + (oy - age * 26) * S, r, 0, TAU); ctx.fill();
      if (age < 0.05) { ctx.globalAlpha = this.base; ctx.fillStyle = '#ffb347'; ctx.beginPath(); for (let q = 0; q < 12; q++) { const a = q / 12 * TAU, d = (q % 2 ? 3 : 8) * S; ctx.lineTo(x + ox * S + Math.cos(a) * d, y + oy * S + Math.sin(a) * d); } ctx.closePath(); ctx.fill(); }
    }
    ctx.restore();
  }

  battle(ctx, i, world, view, time, hover) {
    const look = lookOf(i.territory, view), S = this.S, { x, y } = i, t = i.territory, on = hover && hover.kind === 'battle' && hover.id === t.id, calm = calmMotion(); ctx.globalAlpha = this.base; ctx.strokeStyle = this.ground ? '#ffb347' : '#b5530f';
    for (const k of calm ? [0.35] : [0, 0.5]) { // two slow rings, half a beat apart
      const p = calm ? k : (time / 3.2 + k) % 1; ctx.globalAlpha = this.base * 0.75 * (1 - p) * smooth(0, 0.12, p); ctx.lineWidth = 2.4 - p; ctx.beginPath(); ctx.arc(x, y, (15 + 21 * p) * S, 0, TAU); ctx.stroke();
    }
    ctx.globalAlpha = this.base; const r = (on ? 15.5 : 14) * S; ctx.fillStyle = look === 'fight' && !calm ? mix(BATTLE.fight, BATTLE.beat, 0.5 - 0.5 * Math.cos(time / 2.4 * TAU)) : BATTLE[look]; ctx.strokeStyle = INK; ctx.lineWidth = 1.5; ctx.beginPath();
    for (let k = 0; k < 16; k++) { const a = k / 16 * TAU + 0.2, q = r * (k % 2 ? 0.66 : 1.04 + 0.12 * ((k * 5) % 3 - 1)); if (k) ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); else ctx.moveTo(x + Math.cos(a) * q, y + Math.sin(a) * q); }
    ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.lineWidth = 2 * S; if (look !== 'plan') ctx.strokeStyle = '#fff'; ctx.beginPath();
    if (look === 'plan') { for (const s of [-1, 1]) { ctx.moveTo(x - 4.2 * S, y + 6 * S * s); ctx.lineTo(x + 4.2 * S, y + 6 * S * s); ctx.lineTo(x, y); ctx.closePath(); } ctx.stroke(); } // the glass and the helmet of the tabs in the top bar
    else if (look === 'led') { ctx.fillStyle = '#fff'; ctx.arc(x, y + 1.6 * S, 5.4 * S, Math.PI, TAU); ctx.closePath(); ctx.fill(); ctx.moveTo(x - 7.4 * S, y + 2.2 * S); ctx.lineTo(x + 7.4 * S, y + 2.2 * S); ctx.stroke(); }
    else { for (const s of [-1, 1]) { ctx.moveTo(x - 5 * S * s, y + 5 * S); ctx.lineTo(x + 5 * S * s, y - 5 * S); ctx.moveTo(x - 5.6 * S * s, y + 1.8 * S); ctx.lineTo(x - 2 * S * s, y + 5.4 * S); } ctx.stroke(); }
    // A battle that waits needs no words: its sign says it, and the seconds stand below it once your lieutenant counts. In full under the mouse.
    const left = (view.planLeft || {})[t.id], text = look !== 'plan' || on ? battleStatus(world, t, view) : left >= 0 ? clock(left) : ''; if (!text) return; ctx.font = `600 ${12 * S}px ${TEXT}`; const w = ctx.measureText(text).width + 14, h = 18 * S, px = x - w / 2, py = y + (nameDrop(t) + 10) * S;
    ctx.fillStyle = 'rgba(38,42,35,0.94)'; ctx.fillRect(px, py, w, h); if (on) { ctx.strokeStyle = AMBER; ctx.lineWidth = 1.2; ctx.strokeRect(px, py, w, h); } ctx.fillStyle = '#e9e6da'; ctx.textAlign = 'center'; ctx.fillText(text, x, py + h / 2 + 0.5);
    i.box = { x0: Math.min(i.box.x0, px), y0: i.box.y0, x1: Math.max(i.box.x1, px + w), y1: py + h };
  }
}
const clock = left => { const s = Math.ceil(left); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// The colours of the tabs in the top bar. view.fightState: territory id -> 'plan', 'fight', 'led', 'won' or 'lost', filled by the game.
const BATTLE = { plan: AMBER, fight: '#b93a26', beat: '#dd4a31', led: '#5f6758', won: '#4f7038', lost: '#6b2a1f' };
const mix = (a, b, k) => `rgb(${[1, 3, 5].map(i => Math.round(lerp(parseInt(a.slice(i, i + 2), 16), parseInt(b.slice(i, i + 2), 16), k))).join(',')})`;
const lookOf = (t, view) => { const known = (view.fightState || {})[t.id]; if (known in BATTLE) return known; for (const b of view.battles || []) if (b && b.spec && b.spec.territoryId === t.id && b.phase === 'deploy') return 'plan'; return 'fight'; };
// A few words on a fight. view.battles (an iterable of running Battle objects) gives live figures when it is set.
export function battleStatus(world, t, view = {}) {
  for (const b of view.battles || []) {
    if (!b || !b.spec || b.spec.territoryId !== t.id) continue;
    if (b.phase === 'deploy') {                                        // your lieutenant starts it when the time is up
      if ((view.fightState || {})[t.id] === 'led') return 'Your lieutenant plans';
      const left = (view.planLeft || {})[t.id]; if (!(left >= 0)) return 'Waiting for your plan'; return `Your plan, ${clock(left)} left`;
    }
    const all = list(b.objectives), held = all.filter(o => o.owner === 'blue').length, m = Math.floor((b.time || 0) / 60), s = String(Math.floor((b.time || 0) % 60)).padStart(2, '0');
    if (b.phase === 'live') return all.length ? `${held} of ${all.length} held, ${m}:${s}` : `Fighting, ${m}:${s}`;
  }
  const b = list(world.battles).find(q => q.territoryId === t.id); if (!b) return 'Fighting';
  const h = Math.max(0, (world.time || 0) - (b.since ?? world.time ?? 0)), long = h < 0.75 ? '' : `, ${Math.round(h)} h`; return `${b.attacker === 'blue' ? 'Attacking' : 'Under attack'}${long}`;
}
