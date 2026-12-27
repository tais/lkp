// Getting there: routes, cover, formations, and vehicles that need room to turn.
import { hurt } from './combat.js';
import { losTo, stairs, stopTo, upOf } from './height.js';
import { clamp, hyp, dist, dist2, angleTo, angleDiff, turnToward } from '../core/math.js';
import { T, TILES } from '../data/tiles.js';
import { findPath, nearestOpen, findCover, reachable, wayOut, FAR } from './path.js';
import { noteSound } from './intel.js';
import { onField, placeName, fireText, SHOT_AT, LANDS } from './morale.js';
import { pathEnd, grows, thicket } from './path.js';
import { WEAPONS } from '../data/weapons.js';

const RUN = 2.05, CRAWL = 0.3, BOUND = 1.55;      // multiples of the walking speed
const BOUND_TIME = 4;                             // seconds one half of a team moves while the other half shoots
const PLANS_PER_TICK = 2, PATHS_PER_TICK = 6, COVER_PER_TICK = 3; // keeps a tick short when everybody wants something
const HOUSE = 10;                                 // a team in a house uses the windows this far from the spot it was sent to
const LOOK = 10;                                  // seconds a squad keeps watching where the enemy went out of sight, before it turns back
const DEEP = 10, APART = 4, CROWDED = 0.2;         // metres a team spreads out in brush it was sent into, and how its men keep off each other in there
const SHOT_FOR = 4;                               // seconds after the last round that was more than a stray one
const ASIDE = 9;                                  // cover this close to a man's own spot is as good as the spot
const STAYS_PUT = 18;                             // seconds before a man who has just changed his place, and at whom nobody shoots, does it again because the danger is somewhere else now
export const EDGE_ANGLE = { west: 0, east: Math.PI, north: Math.PI / 2, south: -Math.PI / 2 }; // looking into the map

export const crewed = v => (v.state === 'ok' || v.state === 'immobile') && !v.gone;
export const menOf = (b, sq) => sq.soldierIds.map(id => b.soldier(id)).filter(onField);

// Easy going the whole way: no climbing over walls or through windows.
export function clearWalk(map, x0, y0, x1, y1, limit = 1.9) {
  return !map.trace(x0, y0, x1, y1, (tx, ty) => tx < 0 || ty < 0 || tx >= map.w || ty >= map.h || TILES[map.tiles[ty * map.w + tx]].inf > limit);
}

// ---- Where to stand ---------------------------------------------------------------------------

// To a vehicle not everybody is the same. A tank, a missile team or an autocannon that gets through its flank counts for more than a rifle squad at the next corner, and it turns its front to that one.
const BITES = { tank: WEAPONS.tankgun.pen, at: WEAPONS.rpg.pen, vehicle: WEAPONS.autocannon.pen }, GRAVE = 6, GRAVE_FAR = 200; // by what its own side takes them for; how much more; and metres within which it does
const armourNow = sq => (sq.vehicleId && !sq.dismounted ? sq.def.vehicle.armor : null), weighs = (A, pen) => (A && pen > A.side * 0.85 ? GRAVE : 1);
// Who shot at them last, when that is somewhere to look. Of a shell or a bomb they only know where it came down, and there is nobody there: whoever turned to the crater had his back to the enemy.
const shotFrom = (b, sq) => (sq.cause && b.time - sq.cause.time < 12 && !LANDS.has(sq.cause.weapon) ? sq.cause : null);
// Where does this squad expect trouble? Only what its own side believes, never the truth.
export function threatFor(b, sq, x = sq.x, y = sq.y, reach = 130) {
  const last = x === sq.x && y === sq.y && sq.threat ? sq.threat.id : null; let best = null, bs = 0, grave = 1; const A = armourNow(sq); // with two enemies equally near they stick to the one they were watching
  for (const c of b.sides[sq.side].contacts) {
    if (c.confidence < 0.2) continue;
    const w = weighs(A, BITES[c.kind]), d = dist(x, y, c.x, c.y); if (d > (w > 1 ? GRAVE_FAR : reach)) continue;
    const s = c.confidence * (c.visible ? 1.6 : 1) * (c.id === last ? 1.4 : 1) * w / (d + 12);
    if (s > bs) { bs = s; best = c; grave = w; }
  }
  const hit = shotFrom(b, sq) ? weighs(A, (WEAPONS[sq.cause.weapon] || {}).pen) : 0; // somebody whom nobody sees may be the worst of them
  if (hit && (!best || (bs < 0.02 && grave <= hit) || (hit > 1 && hit / (dist(x, y, sq.cause.x, sq.cause.y) + 12) > bs))) return { x: sq.cause.x, y: sq.cause.y, real: true };
  if (best) return { x: best.x, y: best.y, real: true, id: best.id };
  const e = b.enemyEdge(sq.side); // nothing known: face where they came from
  return { x: x + (e.x - x) * 0.5, y: y + (e.y - y) * 0.5, real: false };
}

// A squad that was told which way to look keeps looking there. A report is not enough to make it turn: it has to see
// somebody, or be shot at.
const told = sq => sq.settled && Number.isFinite(sq.order.facing) && (sq.order.type === 'hold' ? sq.told : sq.order.told);
const ahead = sq => ({ x: sq.x + Math.cos(sq.order.facing) * 60, y: sq.y + Math.sin(sq.order.facing) * 60, real: false });
function inSight(b, sq) {
  const men = menOf(b, sq), at = p => ({ x: p.x, y: p.y, real: true, until: b.time + LOOK });
  for (const s of men) { const e = s.targetId && (b.soldier(s.targetId) || b.vehicle(s.targetId)); if (e) return at(e); }
  // Nobody is shooting: does one of them see what the side sees? A different man looks each time, that is enough.
  const A = armourNow(sq), far = k => dist2(sq.x, sq.y, k.x, k.y) / weighs(A, BITES[k.kind]) ** 2, c = b.sides[sq.side].contacts.filter(k => k.visible && dist2(sq.x, sq.y, k.x, k.y) < (weighs(A, BITES[k.kind]) > 1 ? GRAVE_FAR : 130) ** 2).sort((p, q) => far(p) - far(q)).slice(0, 3);
  for (const k of c) for (const s of [men[0], men[(b.tick >> 3) % men.length]]) if (s && losTo(b.map, s, k.x, k.y) > 0.1) return at(k);
  const c0 = shotFrom(b, sq); return c0 ? at(c0) : null;
}
// What the squad as a whole looks at.
export const facingOf = sq => (Number.isFinite(sq.order.facing) && !sq.threat.real ? sq.order.facing : angleTo(sq.x, sq.y, sq.threat.x, sq.threat.y));

export const inZone = (z, p) => p.x >= z.x && p.y >= z.y && p.x <= z.x + z.w && p.y <= z.y + z.h;

// Who is where, as far as one side knows: null for an enemy it does not see. Whoever chooses a place with these eyes cannot give him away.
export class Eyes {
  constructor(b, side) { this.side = side; this.seen = b.visible[side]; }
  at(s) { return s.side === this.side ? s.goal || s : !this.seen.has(s.id) ? null : s.goal && !s.path && dist(s.x, s.y, s.goal.x, s.goal.y) < 1 ? s.goal : s; }
  hull(v) { return v.side === this.side || this.seen.has(v.id) ? v : null; }
}

// n different places around x,y, the best cover first. Always returns n spots as long as there is ground to stand on.
// zone: nobody stands outside it. thick: fill the brush, wood, field or hedge at x,y first. eyes: for the orders of a person, and for who asks beforehand
// (foresight.js). Without them nobody is put on top of an enemy, seen or not.
export function pickSpots(b, sq, x, y, n, { radius = 7, threat = null, conceal = false, zone = null, thick = false, eyes = null } = {}) {
  const map = b.map, taken = [], out = [], home = map.buildingAt(x, y); if (home >= 0) radius = Math.max(radius, HOUSE);
  const keep = radius + 5;
  const edge = zone && (x - keep < zone.x || y - keep < zone.y || x + keep > zone.x + zone.w || y + keep > zone.y + zone.h);
  for (const s of b.soldiers) {
    if (s.crew || (sq && s.squadId === sq.id) || !onField(s)) continue;
    const g = eyes ? eyes.at(s) : s.goal || s; if (g && Math.abs(g.x - x) < keep && Math.abs(g.y - y) < keep) taken.push({ x: g.x, y: g.y });
  }
  const free = (px, py, gap) => {
    if (edge && !inZone(zone, { x: px, y: py })) return false;
    for (const o of out) if (dist2(o.x, o.y, px, py) < gap * gap) return false;
    for (const o of taken) if (dist2(o.x, o.y, px, py) < gap * gap) return false;
    return !vehicleAt(b, px, py, 0.5, null, eyes);
  };
  // Into the brush, behind something hard where there is that. Only who finds no room in there looks around it.
  if (thick) for (const c of findCover(map, x, y, { radius: Math.max(radius, DEEP), threat, count: edge ? n * 4 : n + 4, taken, only: thicket(map, x, y, DEEP + 3), apart: APART, crowd: CROWDED })) if (out.length < n && free(c.x, c.y, 1)) out.push({ x: c.x, y: c.y, score: c.score });
  if (out.length >= n) return out;
  // Sent to a house, they go into the house: windows and doors that look at the enemy first, then the other rooms.
  if (out.length) taken.push(...out);
  let list = findCover(map, x, y, home >= 0 ? { radius, threat, count: edge ? n * 4 : n + 4, taken, home } : { radius, threat, count: conceal ? n * 3 : edge ? n * 4 : n + 2, taken }) || [];
  if (conceal && home < 0) list = list.map(c => ({ ...c, score: c.score + map.def(c.x, c.y).conceal * 1.1 + (map.buildingAt(c.x, c.y) >= 0 ? 0.35 : 0) })).sort((p, q) => q.score - p.score);
  for (const c of list) if (out.length < n && map.walkable(c.x, c.y) && free(c.x, c.y, 1)) out.push({ x: c.x, y: c.y, score: c.score });
  if (home >= 0 && out.length < n) leeWall(b, home, x, y, n, threat, free, out);
  // Nothing better left: stand around the point in a loose spiral.
  for (let k = 0; out.length < n && k < 260; k++) {
    const a = k * 2.399963, r = 1.15 * Math.sqrt(k), px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    if (!map.walkable(px, py) || map.def(px, py).inf > 3) continue;
    if (free(px, py, k < 160 ? 1.1 : 0.8) && (k > 90 || clearWalk(map, x, y, px, py, 3))) out.push({ x: px, y: py, score: 0 });
  }
  while (out.length < n) out.push({ x, y, score: 0 });
  return out;
}

// The house is full: the rest lines up along the outside, where the house itself stands between them and the enemy.
function leeWall(b, home, x, y, n, threat, free, out) {
  const map = b.map, h = map.buildings.find(k => k.id === home), list = []; if (!h) return;
  for (let ty = h.y - 1; ty <= h.y + h.h; ty++) for (let tx = h.x - 1; tx <= h.x + h.w; tx++) {
    const px = tx + 0.5, py = ty + 0.5; if (map.buildingAt(px, py) >= 0 || !map.walkable(px, py) || map.def(px, py).inf > 2) continue;
    if (![[1, 0], [0, 1], [-1, 0], [0, -1]].some(([dx, dy]) => map.tile(px + dx, py + dy) === T.WALL && map.buildingAt(px + dx, py + dy) === home)) continue;
    if (threat) { const d = dist(px, py, threat.x, threat.y) || 1, k = Math.min(1, 9 / d); if (map.los(px, py, px + (threat.x - px) * k, py + (threat.y - py) * k) > 0.1) continue; }
    if (reachable(map, x, y, px, py)) list.push({ x: px, y: py, d: dist2(px, py, x, y) });
  }
  list.sort((p, q) => p.d - q.d || p.y - q.y || p.x - q.x);
  for (const c of list) if (out.length < n && free(c.x, c.y, 1.4)) out.push({ x: c.x, y: c.y, score: 0 });
}

export function vehicleAt(b, x, y, pad = 0, except = null, eyes = null) {
  for (const v of b.vehicles) {
    if (v === except || v.gone || v.state === 'destroyed') continue;
    const at = eyes ? eyes.hull(v) : v; if (!at) continue;
    const D = b.squad(v.squadId).def.vehicle, dx = x - at.x, dy = y - at.y;
    if (Math.abs(dx) + Math.abs(dy) > D.len + D.wid + pad * 2) continue;
    const c = Math.cos(at.heading), s = Math.sin(at.heading);
    if (Math.abs(dx * c + dy * s) < D.len / 2 + pad && Math.abs(-dx * s + dy * c) < D.wid / 2 + pad) return v;
  }
  return null;
}

// ---- Planning ---------------------------------------------------------------------------------

// Turns squad.order into routes for its people. Fills order.path (for the plan drawn on the map).
// Returns false when there is no sensible way to do it.
export function planOrder(b, sq) {
  const o = sq.order, men = menOf(b, sq);
  sq.needPlan = false; sq.noShot = false; sq.planAt = b.time; sq.told = o.told = o.by !== undefined && Number.isFinite(o.facing); // somebody chose this direction, and it still counts after a move
  if (!men.length) return false;
  o.path = null;
  const v = sq.vehicleId && men[0].crew ? b.vehicle(sq.vehicleId) : null;
  return v ? planVehicle(b, sq, o, v) : planTeam(b, sq, o, men);
}

const RADIUS = { move: 7, fast: 6, sneak: 6, defend: 13, ambush: 12, hold: 5, fire: 7, smoke: 5, retreat: 5 };

function costOfFear(b, sq, o) {
  const map = b.map;
  if (o.type === 'sneak') return (x, y) => Math.max(0, 0.55 - map.def(x, y).conceal) * 1.5; // from bush to bush
  if (o.type !== 'retreat') return null;
  const bad = b.sides[sq.side].contacts.filter(c => c.confidence > 0.25).slice(0, 6).map(c => ({ x: c.x, y: c.y }));
  if (sq.cause && b.time - sq.cause.time < 30) bad.push({ x: sq.cause.x, y: sq.cause.y });
  if (!bad.length) return null;
  return (x, y) => { let c = 0; for (const t of bad) { const d = dist(x, y, t.x, t.y); if (d < 45) c += (45 - d) * 0.09; } return c; };
}

function planTeam(b, sq, o, men) {
  const map = b.map, lead = b.soldier(sq.leaderId);
  const from = lead && onField(lead) ? lead : men[0];
  for (const s of men) { s.dash = false; s.keep = false; s.stuckN = 0; }
  sq.route = null;

  // Jobs that are not "walk to that spot".
  if (breaches(map, o, men)) return planBreach(b, sq, o, men, from);
  const mortar = men.some(s => s.weapon.key === 'mortar');
  if ((o.type === 'fire' || o.type === 'smoke') && mortar) { stay(b, sq, men); return true; }
  if (o.type === 'fire' && sq.def.drone) { stay(b, sq, men); return true; }
  if (o.type === 'fire') return planFire(b, sq, o, men);

  let gx = o.x, gy = o.y;
  if (o.type === 'smoke') { // only as close as the arm reaches
    if (dist(from.x, from.y, gx, gy) <= 32) { stay(b, sq, men); return true; }
    const way = findPath(map, from.x, from.y, gx, gy, { mode: 'inf' }) || [];
    const stop = cutWithin(from, way, gx, gy, 29).pop(); gx = stop.x; gy = stop.y;
  }
  const { goal, near } = goalOf(map, from, gx, gy, o.type === 'retreat');
  const route = near ? [{ x: from.x, y: from.y }] : findPath(map, from.x, from.y, goal.x, goal.y, { mode: 'inf', avoid: costOfFear(b, sq, o) });
  if (!route || !route.length) {
    b.radio(sq, 'noway', [`we cannot find a way to ${placeName(b, o.x, o.y)}`, `no way through to ${placeName(b, o.x, o.y)}`], 'warn', { x: o.x, y: o.y, every: 8, force: true });
    stay(b, sq, men); return false;
  }
  const end = route[route.length - 1];
  if (dist(end.x, end.y, goal.x, goal.y) > 7) {
    b.radio(sq, 'noway', [`we cannot reach ${placeName(b, o.x, o.y)}, going as far as we can`], 'warn', { x: o.x, y: o.y, every: o.type === 'retreat' ? 40 : 12, force: true });
  }
  o.path = route.map(p => ({ x: p.x, y: p.y })); sq.route = legs(from, route);

  if (o.type === 'retreat') { // everybody for himself, the edge is wide
    men.forEach((s, i) => { s.goal = { x: end.x, y: end.y }; s.slot = i; s.path = buildRoute(b, s, sq.route, end, (i % 2 ? 1 : -1) * (0.7 + i * 0.6)); s.pi = 0; });
    return true;
  }
  const { threat, thick, spots } = postsFor(b, sq, o, goal, end, men.length, byHand(o) ? new Eyes(b, sq.side) : null);
  sq.threat = threat; if (thick) sq.lair = true;
  assignSpots(b, sq, men, sq.route, spots, end);
  return true;
}

function goalOf(map, from, x, y, exact = false) {
  const goal = exact ? { x, y } : nearestOpen(map, x, y, 'inf', 14) || { x: from.x, y: from.y }; return { goal, near: dist(from.x, from.y, goal.x, goal.y) < 1.5 };
}
// Where the men will stand at the end of their way, and where they expect the enemy from there. The order and the picture beforehand both ask it here.
// A person who points at brush means the brush, on Move, Fast, Sneak and Ambush. Defend looks for something hard, and so do the lieutenant and the enemy.
const INTO = new Set(['move', 'fast', 'sneak', 'ambush']);
export const byHand = o => !!o.by && o.by !== 'ai';
function postsFor(b, sq, o, goal, end, n, eyes = null) {
  const at = dist(end.x, end.y, goal.x, goal.y) < 1.5 ? goal : end, thick = byHand(o) && INTO.has(o.type) && grows(b.map, o.x, o.y) && grows(b.map, at.x, at.y), { x, y } = thick ? at : end;
  const threat = o.facing !== undefined && o.facing !== null
    ? { x: end.x + Math.cos(o.facing) * 60, y: end.y + Math.sin(o.facing) * 60 } : threatFor(b, sq, end.x, end.y);
  return { threat, thick, spots: pickSpots(b, sq, x, y, n, { radius: RADIUS[o.type] || 6, threat, conceal: o.type === 'ambush', thick, eyes }) };
}
const breaches = (map, o, men) => map.inside(o.x, o.y) && map.tile(o.x, o.y) === T.WALL && (o.type === 'move' || o.type === 'fire' || o.type === 'fast') && men.some(s => s.charges > 0);
// The same for an order nobody has given yet, without changing anything. null: no places.
export function wouldStand(b, sq, o, from, eyes) {
  const men = menOf(b, sq), map = b.map; if (!men.length || men[0].crew || !(INTO.has(o.type) || o.type === 'defend' || o.type === 'hold') || breaches(map, o, men)) return null;
  const lead = b.soldier(sq.leaderId), at = from || (lead && onField(lead) ? lead : men[0]), { goal, near } = goalOf(map, at, o.x, o.y), end = near ? { x: at.x, y: at.y } : pathEnd(map, at.x, at.y, goal.x, goal.y);
  return end && { ...postsFor(b, sq, o, goal, end, men.length, eyes), end, far: dist(end.x, end.y, goal.x, goal.y) > 7 };
}

// Long straight stretches get points in between, otherwise the wedge closes up into a single line.
function legs(from, route) {
  const out = []; let px = from.x, py = from.y;
  for (const w of route) {
    const d = dist(px, py, w.x, w.y), n = Math.floor(d / 14);
    for (let i = 1; i <= n; i++) { const t = i / (n + 1); if (d * t > 5) out.push({ x: px + (w.x - px) * t, y: py + (w.y - py) * t }); }
    out.push({ x: w.x, y: w.y }); px = w.x; py = w.y;
  }
  return out;
}

// Heavy weapons get the best spot, the rest take what is closest to their place in the file.
function assignSpots(b, sq, men, route, spots, end) {
  const heavy = s => (s.weapon.key === 'gpmg' || s.weapon.key === 'lmg' || s.weapon.key === 'atgm' || s.weapon.key === 'sniper' || s.weapon.key === 'rpg' ? 0 : s.id === sq.leaderId ? 1 : 2);
  const order = men.map((s, i) => ({ s, i, h: heavy(s) })).sort((p, q) => p.h - q.h || p.i - q.i);
  let slot = 0, walkers = 0;
  for (const { s, h } of order) {
    let best = 0, bs = -Infinity;
    for (let k = 0; k < spots.length; k++) {
      const c = spots[k], d = dist(s.x, s.y, c.x, c.y), v = h === 0 ? c.score - Math.min(d, 12) * 0.015 : c.score * 0.4 - Math.min(d, 12) * 0.08 - d * 0.02; // nobody crosses the house for a slightly better window
      if (v > bs) { bs = v; best = k; }
    }
    const spot = spots.splice(best, 1)[0] || { x: end.x, y: end.y };
    s.goal = { x: spot.x, y: spot.y }; s.slot = slot;
    const lat = slot === 0 ? 0 : (slot % 2 ? 1 : -1) * (2 + Math.floor((slot - 1) / 2) * 1.9);
    s.path = dist(s.x, s.y, spot.x, spot.y) < 0.4 ? null : buildRoute(b, s, route, spot, lat);
    s.pi = 0; s.startAt = b.time + walkers * (sq.order.type === 'fast' ? 0.25 : 0.55); if (s.path) walkers++;
    slot++;
  }
}

// The leader's route, moved a little to the side, ending at this man's own spot.
function buildRoute(b, s, route, spot, lat) {
  const map = b.map, out = [];
  let px = s.x, py = s.y, onLine = false;
  const go = (x, y) => { out.push({ x, y }); px = x; py = y; };
  const local = (x, y) => { const p = findPath(map, px, py, x, y, { mode: 'inf', maxNodes: 4000 }); if (p) for (const w of p) go(w.x, w.y); };
  let from = 0;
  const team = b.squad(s.squadId), lead = b.soldier(team.leaderId), wary = team.order.type === 'retreat' || team.order.type === 'sneak'; // their way goes round an enemy, or from bush to bush, and is longer for it
  if (lead && !wary) { // he is far ahead of the others, or off to the side: he does not go back to them first. Nor does anybody follow the leader out of the house and in again to a place two steps away
    const by = dist(s.x, s.y, lead.x, lead.y) > 3 ? [0.75, 7] : [0.5, 12];
    const long = l => l.reduce((n, w, k) => n + (k ? dist(l[k - 1].x, l[k - 1].y, w.x, w.y) : 0), 0), c = long([{ x: px, y: py }, ...route, spot]), better = a => a < c * by[0] && c - a > by[1];
    const own = better(dist(px, py, spot.x, spot.y)) && findPath(map, px, py, spot.x, spot.y, { mode: 'inf' }); if (own && own.length && better(long([{ x: px, y: py }, ...own]))) return own; // only asked for when it can be shorter
  }
  for (let k = Math.min(route.length - 1, 1); k > 0; k--) if (clearWalk(map, px, py, route[k].x, route[k].y)) { from = k; break; }
  for (let k = from; k < route.length - 1; k++) {
    const w = route[k], n = route[k + 1], p = k > 0 ? route[k - 1] : s, d = dist(p.x, p.y, n.x, n.y) || 1;
    let wide = null;
    for (const f of lat ? [1, 0.45] : []) { // wide in the open, close together at a gate
      const cx = w.x - (n.y - p.y) / d * lat * f, cy = w.y + (n.x - p.x) / d * lat * f;
      if (clearWalk(map, w.x, w.y, cx, cy) && clearWalk(map, px, py, cx, cy)) { wide = { x: cx, y: cy }; break; }
    }
    if (wide) { go(wide.x, wide.y); onLine = false; continue; }
    if (onLine || clearWalk(map, px, py, w.x, w.y)) go(w.x, w.y);
    else if (k > from && clearWalk(map, px, py, route[k - 1].x, route[k - 1].y)) { go(route[k - 1].x, route[k - 1].y); go(w.x, w.y); }
    else local(w.x, w.y);
    onLine = true;
  }
  if (clearWalk(map, px, py, spot.x, spot.y)) go(spot.x, spot.y); else local(spot.x, spot.y);
  return out.length ? out : null;
}

// The part of a route up to the first point within r of x,y.
function cutWithin(from, way, x, y, r) {
  const out = []; let px = from.x, py = from.y;
  for (const w of way) {
    const n = Math.max(1, Math.ceil(dist(px, py, w.x, w.y)));
    for (let i = 1; i <= n; i++) { const qx = px + (w.x - px) * i / n, qy = py + (w.y - py) * i / n; if (dist(qx, qy, x, y) <= r) { out.push({ x: qx, y: qy }); return out; } }
    out.push({ x: w.x, y: w.y }); px = w.x; py = w.y;
  }
  return out.length ? out : [{ x: px, y: py }];
}

function stay(b, sq, men) {
  for (const s of men) { s.path = null; s.goal = { x: s.x, y: s.y }; }
}

// Can fire from a reach b, or at least the wall right in front of it?
export function canBear(map, x0, y0, x1, y1) {
  const stop = map.bulletStop(x0, y0, x1, y1);
  return !stop || dist(stop.x, stop.y, x1, y1) < 4;
}

// The same for one man, who may be shooting from upstairs.
export const bears = (map, s, x, y) => { if (!s.up) return canBear(map, s.x, s.y, x, y); const stop = stopTo(map, s, x, y); return !stop || dist(stop.x, stop.y, x, y) < 4; };
const HEAVY = new Set(['gpmg', 'lmg', 'sniper', 'atgm', 'rpg']);
// Bullets into the wall next to him are useful, a missile is not: that gunner has to see the spot. Another window of the same house is on his own floor.
const hasLine = (map, s, x, y, o) => (s && s.up && ((s.x === x && s.y === y) || map.buildingAt(x, y) === map.buildingAt(s.x, s.y)) ? bears(map, { x, y, up: s.up }, o.x, o.y) : canBear(map, x, y, o.x, o.y)) && (!s || (s.weapon.key !== 'atgm' && s.weapon.key !== 'rpg') || map.los(x, y, o.x, o.y) > 0.1);
// The target is not where it was when the order came in, and the weapon that matters has lost it.
export function lostLine(b, men, o) {
  const s = men.find(m => HEAVY.has(m.weapon.key)); return !!s && s.state === 'ok' && !s.moving && !s.path && !hasLine(b.map, s, s.x, s.y, o);
}

const ROUND = 25; // metres on foot to a better spot
// Fire order: whoever has a line stays, the others look for one close by. Nobody runs across the map for it.
function planFire(b, sq, o, men) {
  const map = b.map, spots = [], threat = { x: o.x, y: o.y, real: true };
  sq.threat = threat;
  const line = (m, x, y) => hasLine(map, m, x, y, o), blind = men.filter(s => !line(s, s.x, s.y));
  stay(b, sq, men);
  if (!blind.length) return true;
  const gunner = men.find(s => HEAVY.has(s.weapon.key));
  if (blind.length < men.length && !blind.includes(gunner)) return true;
  const home = map.buildingAt(sq.x, sq.y), found = findCover(map, sq.x, sq.y, { radius: 15, threat, count: 14, taken: [] }) || [];
  if (home >= 0) found.unshift(...findCover(map, sq.x, sq.y, { radius: 15, threat, count: 14, taken: [], home })); // another window rather than the street
  for (const c of found) if (line(gunner, c.x, c.y) && !vehicleAt(b, c.x, c.y, 0.5)) spots.push(c);
  // No good cover with a view: then the heavy weapon, or whoever is first, takes a few steps to where there is one.
  for (let r = 1; r <= 10 && !spots.length && (blind.length === men.length || blind.includes(gunner)); r += 1.5) for (let k = 0; k < 10 && !spots.length; k++) {
    const x = sq.x + Math.cos(k * 0.628 + r) * r, y = sq.y + Math.sin(k * 0.628 + r) * r; if (map.walkable(x, y) && line(gunner, x, y) && !vehicleAt(b, x, y, 0.5)) spots.push({ x, y });
  }
  const none = () => {
    if (blind.length === men.length) {
      sq.noShot = true;
      b.radio(sq, 'noshot', [`we have no line on ${placeName(b, o.x, o.y)} from here`, `cannot see ${placeName(b, o.x, o.y)} from where we are`], 'warn', { x: o.x, y: o.y, every: o.by === 'ai' ? 90 : 8, force: o.by !== 'ai' });
    }
    return blind.length < men.length;
  };
  if (!spots.length) return none();
  blind.sort((p, q) => (q === gunner) - (p === gunner)); let going = 0;
  for (const s of blind) for (let c; (c = spots.shift());) {
    const way = clearWalk(map, s.x, s.y, c.x, c.y) ? [{ x: c.x, y: c.y }] : findPath(map, s.x, s.y, c.x, c.y, { mode: 'inf', maxNodes: 4000 }); let d = 0, p = s; for (const w of way || []) { d += dist(p.x, p.y, w.x, w.y); p = w; }
    if (!way || d > ROUND) continue; // near, but on the other side of the house
    s.goal = { x: c.x, y: c.y }; s.path = way; s.pi = 0; s.startAt = b.time; going++; break;
  }
  if (!going) return none();
  o.hunts = (o.hunts || 0) + 1; return true;
}

// Walls are doors that have not been opened yet. The charge goes on our side, the team stacks well clear of it.
function planBreach(b, sq, o, men, from) {
  const map = b.map, wx = Math.floor(o.x) + 0.5, wy = Math.floor(o.y) + 0.5;
  let side = null, bd = Infinity;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = wx + dx, y = wy + dy; if (!map.walkable(x, y)) continue;
    const way = findPath(map, from.x, from.y, x, y, { mode: 'inf' }); if (!way) continue;
    const e = way[way.length - 1]; if (dist(e.x, e.y, x, y) > 0.8) continue;
    let len = dist(from.x, from.y, way[0].x, way[0].y); for (let i = 1; i < way.length; i++) len += dist(way[i - 1].x, way[i - 1].y, way[i].x, way[i].y);
    if (len < bd) { bd = len; side = { dx, dy, x, y, way }; }
  }
  if (!side) {
    b.radio(sq, 'noway', [`we cannot get to that wall at ${placeName(b, o.x, o.y)}`], 'warn', { x: o.x, y: o.y });
    stay(b, sq, men); return false;
  }
  const planter = men.filter(s => s.charges > 0).sort((p, q) => dist2(p.x, p.y, side.x, side.y) - dist2(q.x, q.y, side.x, side.y))[0];
  // Along the wall on both sides, seven metres and more from the charge.
  const stack = [], tx = -side.dy, ty = side.dx;
  for (let k = 7; k < 13 && stack.length < men.length; k++) for (const sgn of [1, -1]) for (let out = 0; out < 3; out++) {
    const x = side.x + tx * k * sgn + side.dx * out, y = side.y + ty * k * sgn + side.dy * out;
    if (stack.length < men.length && map.walkable(x, y) && map.def(x, y).inf < 2.5 && !vehicleAt(b, x, y, 0.5) && !stack.some(q => dist2(q.x, q.y, x, y) < 1.2)) stack.push({ x, y });
  }
  const extra = pickSpots(b, sq, side.x + side.dx * 9, side.y + side.dy * 9, men.length, { radius: 5 }).filter(p => dist(p.x, p.y, side.x, side.y) > 6.5);
  while (stack.length < men.length && extra.length) stack.push(extra.shift());
  while (stack.length < men.length) stack.push({ x: from.x, y: from.y });
  sq.route = side.way; o.path = side.way.map(p => ({ x: p.x, y: p.y }));
  men.forEach((s, i) => {
    const back = stack[i]; s.slot = i; s.startAt = b.time + i * 0.3; s.pi = 0;
    const spot = s === planter ? { x: side.x, y: side.y } : back;
    s.goal = { x: spot.x, y: spot.y }; s.path = buildRoute(b, s, side.way, spot, 0);
  });
  sq.task = {
    kind: 'breach', phase: 'approach', t: 0, x: wx, y: wy, px: side.x, py: side.y, nx: -side.dx, ny: -side.dy,
    planterId: planter.id, back: { x: stack[men.indexOf(planter)].x, y: stack[men.indexOf(planter)].y }, enter: o.type !== 'fire',
    text: `Setting up to breach ${placeName(b, wx, wy)}`,
  };
  return true;
}

function planVehicle(b, sq, o, v) {
  const map = b.map, D = sq.def.vehicle;
  v.path = null; v.pi = 0; v.unstick = null; v.stuck = 0; v.stuckN = 0; v.final = null; v.advance = null; v.give = v.lets = null; v.beside = false; v.waited = 0; v.left = { x: v.x, y: v.y };
  if (v.state === 'immobile') {
    if (o.type === 'move' || o.type === 'fast' || o.type === 'sneak' || o.type === 'retreat') b.radio(sq, 'immobile', ['we cannot move, tracks are gone', 'this vehicle is not going anywhere'], 'warn', { every: 20 });
    return false;
  }
  if (o.type === 'hold') return true;
  if (o.type === 'smoke' && dist(v.x, v.y, o.x, o.y) < 55) return true;
  if (o.type === 'fire') {
    if (canBear(map, v.x, v.y, o.x, o.y)) return true;
    v.advance = { x: o.x, y: o.y, from: { x: v.x, y: v.y } }; // creep forward until there is a line, but not far
  }
  let way = vehiclePath(b, sq, v, o.x, o.y, o.type === 'retreat');
  if (way && o.type === 'smoke') way = cutWithin(v, way, o.x, o.y, 50); // only as close as the launchers reach
  if (!way) {
    b.radio(sq, 'noway', [`no way through to ${placeName(b, o.x, o.y)} for a vehicle`, `we cannot drive to ${placeName(b, o.x, o.y)}`], 'warn', { x: o.x, y: o.y, every: 8, force: true });
    return false;
  }
  v.path = way; v.final = way[way.length - 1];
  o.path = way.map(p => ({ x: p.x, y: p.y }));
  return true;
}

// Does this side know of that hull? An enemy with a crew only while they see him, an empty one or a wreck once they have found it.
const knows = (b, side, u) => u.side === side || (crewed(u) ? b.visible[side].has(u.id) : u.known);
// Roads are cheaper by the tile table already. Other hulls, and walls a wheeled car should not climb, cost extra.
function vehiclePath(b, sq, v, x, y, retreat = false, around = null, dear = false) {
  const map = b.map, D = sq.def.vehicle, blocks = [], blind = []; // the line of a person's order is there for him to read, so it knows no more than he does. What it does not know is looked at again on the way
  for (const u of b.vehicles) {
    const U = b.squad(u.squadId).def.vehicle; if (u === v || u.gone || Math.abs(u.speed) >= 0.3 || (u.state === 'destroyed' && !U.tracked)) continue; // a burnt out car is on the map already
    if (byHand(sq.order) && !knows(b, v.side, u)) { blind.push(u.id); continue; }
    blocks.push({ x: u.x, y: u.y, r: U.len / 2 + D.wid / 2 + 0.4, w: (U.wid + D.wid) / 2 + 0.4, cos: Math.cos(u.heading), sin: Math.sin(u.heading), c: u.state !== 'ok' && moves(D, U) ? (U.tracked ? 8 : 3) : !dear && u.side === v.side && parked(b, u) ? 4 : 25 }); // one of ours who has nothing to do there makes room, see askParked
  }
  v.blind = blind; if (around) v.shun = { ...around, until: b.time + 12 }; // remember it, or the next plan leads straight back here
  if (v.shun && v.shun.until > b.time) blocks.push(v.shun);
  const wheels = !D.tracked;
  const goal = retreat ? { x: clamp(x, 1, map.w - 1), y: clamp(y, 1, map.h - 1) } : nearestOpen(map, x, y, 'veh', 16, D.wid) || { x, y };
  const avoid = !wheels && !blocks.length ? null : (px, py) => {
    let c = 0;
    for (const k of blocks) {
      const dx = px - k.x, dy = py - k.y; if (Math.abs(dx) > k.r + 2 || Math.abs(dy) > k.r + 2) continue; if (!k.w) { if (dx * dx + dy * dy < k.r * k.r) c += 25; continue; }
      const l = Math.abs(dx * k.cos + dy * k.sin), q = Math.abs(dy * k.cos - dx * k.sin); if (l < k.r && q < k.w) c += k.c; else if (l < k.r + 1 && q < k.w + 1) c += k.c * 0.16; // the hull as it stands, and rather a metre more
    }
    if (wheels) { const t = map.tile(px, py); if (t === T.LOWWALL || t === T.SANDBAG) c += 40; }
    return c;
  };
  const way = findPath(map, v.x, v.y, goal.x, goal.y, { mode: 'veh', width: D.wid, plough: D.tracked, avoid });
  return way && way.length ? way : null;
}

// ---- Each step: orders -----------------------------------------------------------------------------

const ADVANCES = new Set(['move', 'fast', 'sneak', 'smoke', 'retreat']);

function stepOrder(b, sq) {
  const o = sq.order, now = b.time;
  if (sq.waiting || o.done || sq.delayUntil > now) return;
  if (sq.refuseUntil > now) return;
  if (sq.refuseUntil) { // they said no a moment ago. Ask again.
    sq.refuseUntil = 0;
    if (!b.nerve(sq, o)) return;
  }
  if (sq.needPlan) {
    if (b.budget.plans <= 0) return;
    b.budget.plans--; planOrder(b, sq);
  }
  if (sq.task) return;
  const men = menOf(b, sq); if (!men.length) return;
  const v = men[0].crew ? b.vehicle(sq.vehicleId) : null;
  let there;
  if (v) there = !v.path && !v.unstick && !v.give;
  else {
    // Men in cover, or still shaking, have not arrived: they come after the others as soon as it is safe.
    let walking = 0, even = 0, hiding = 0;
    for (const s of men) if (s.path && !s.dash) { walking++; if (!(s.slot & 1)) even++; } else if (!sq.settled && o.type !== 'fire' && (s.dash || s.rejoin || s.state === 'panicked')) hiding++;
    sq.halves = even > 0 && even < walking; // nobody waits for a half that is already there, or lies in cover
    walking += hiding; there = walking === 0;
    // Do not let one man behind a corner hold up the whole plan.
    if (!there && walking * 4 <= men.length) { if (!sq.almostAt) sq.almostAt = now; else if (now - sq.almostAt > 14) { for (const s of men) if (!s.dash) { s.path = null; s.goal = { x: s.x, y: s.y }; } there = true; } }
    if (there) sq.almostAt = 0;
  }
  // Keep the drawn plan short: forget what is behind us.
  if (o.path && o.path.length > 1 && b.tick % 5 === 0) {
    const [p, q] = o.path; if (dist(sq.x, sq.y, p.x, p.y) < 5 || dist(sq.x, sq.y, q.x, q.y) < dist(p.x, p.y, q.x, q.y)) o.path.shift();
  }
  if (!there) return;
  if (v) stoppedShort(b, sq, v, o); else if (teamShort(b, sq, men, o)) return;
  if (ADVANCES.has(o.type) && o.type !== 'smoke') b.finishOrder(sq);
  else if ((o.type === 'defend' || o.type === 'ambush' || o.type === 'hold') && !sq.settled) { sq.settled = true; o.path = null; if (o.type === 'hold') o.done = true; }
  if (sq.settled && sq.queue.length) b.finishOrder(sq);
}

// ---- Each step: soldiers ----------------------------------------------------------------------------

const RUN_NOISE = 1.3;

// Speed and stance for a man with somewhere to go, or null when he should stay put for now.
function gait(b, s, sq) {
  const o = sq.order, now = b.time, walk = sq.def.speed || 2;
  if (s.state === 'broken' || s.state === 'panicked') return { v: walk * RUN * 0.95, stance: 'stand', run: true };
  if (s.dash) return { v: walk * 1.7, stance: 'crouch', run: true };
  if (sq.waiting || sq.delayUntil > now || sq.refuseUntil > now || s.startAt > now) return null;
  if (o.type === 'fast' || o.type === 'retreat') return { v: walk * (o.type === 'fast' ? RUN : 1.8), stance: 'stand', run: true };
  if (o.type === 'sneak') return { v: walk * CRAWL, stance: 'prone', run: false };
  if (sq.contactUntil > now) {
    // Fire and movement: one half shoots while the other half goes.
    const mine = (Math.floor((now - sq.contactSince) / BOUND_TIME) & 1) === (s.slot & 1);
    if (!mine && sq.halves) return null;
    if (s.suppression > 45) return null;
    return { v: walk * BOUND, stance: 'crouch', run: true };
  }
  return { v: walk, stance: 'stand', run: false };
}

function moveSoldier(b, s, sq, dt) {
  const now = b.time;
  if (s.state === 'pinned') {
    s.stance = 'prone'; s.running = false;
    // Nobody stays in the open if there is a wall or a ditch he can crawl to.
    if (!s.crawl && now > s.nextSeek && b.budget.cover > 0) {
      s.cover = b.map.cover(s.x, s.y, sq.threat.x, sq.threat.y); s.nextSeek = now + 3;
      if (s.cover < 0.3) { b.budget.cover--; const at = findCover(b.map, s.x, s.y, { radius: 7, threat: sq.threat, count: 1, taken: near(b, s), home: b.map.buildingAt(s.x, s.y) })[0]; if (at && b.map.cover(at.x, at.y, sq.threat.x, sq.threat.y) > 0.4 && !vehicleAt(b, at.x, at.y, 0.4) && dashTo(b, s, at.x, at.y)) s.crawl = true; }
    }
    if (!s.crawl || !s.path) { s.crawl = false; s.moving = false; rest(s, dt, 0.5); return; }
    s.moving = true; walkPath(b, s, (sq.def.speed || 2) * CRAWL * 1.3, dt); if (!s.path) { s.crawl = false; s.rejoin = true; s.moving = false; }
    return;
  }
  s.crawl = false;
  if (s.state === 'panicked' && !s.path && now > s.nextSeek) flee(b, s, sq);
  const g = s.path ? gait(b, s, sq) : null;
  if (!g) { settle(b, s, sq, dt); return; }
  const lead = b.soldier(sq.leaderId);
  let v = g.v * (1 - 0.5 * Math.max(0, s.fatigue - 25) / 75) * (1 - s.suppression / 220) * (s.health < 60 ? 0.75 : 1);
  if (sq.def.role === 'mg' || sq.def.role === 'mortar') v *= g.run ? 0.85 : 1;
  // Loose file: do not run away from the others.
  if (!s.dash && lead && lead !== s && lead.path && onField(lead) && s.state === 'ok') {
    const ahead = pathLeft(s) < pathLeft(lead) - 1.5, gap = dist(s.x, s.y, lead.x, lead.y);
    if (ahead && gap > 4) v *= 0.6; else if (!ahead && gap > 7) v *= 1.18;
  } else if (!s.dash && s === lead && dist(s.x, s.y, sq.x, sq.y) > 9 && s.state === 'ok') v *= 0.65;
  s.stance = g.stance; s.moving = true; s.running = g.run;
  s.fatigue = clamp(s.fatigue + (g.run ? 2.3 - s.xp * 0.6 : g.stance === 'prone' ? 0.5 : 0.12) * dt, 0, 100);
  if (b.vehicles.length && (b.tick + s.beat) % 3 === 0 && s.skirtAt <= now) skirt(b, s);
  walkPath(b, s, v, dt);
  // Judge by ground gained in a second, not by steps taken: a comrade or a parked hull may push a man back every time. And little ground only counts when it brings him nearer: two men side by side behind a hull sway to and fro for ever.
  if (b.tick % 10 !== s.beat || !s.path) return;
  const gained = dist(s.markX, s.markY, s.x, s.y), w = s.path[s.pi], nearer = w ? dist(s.markX, s.markY, w.x, w.y) - dist(s.x, s.y, w.x, w.y) : gained; s.markX = s.x; s.markY = s.y;
  if (now - s.markAt > 1.5 || (gained > Math.min(0.5, v * 0.2) && (gained > 0.4 || nearer > gained * 0.5))) { s.stuck = 0; s.markAt = now; return; }
  s.markAt = now; s.stuck++; s.squeezeUntil = now + 1.3;
  const end = s.path[s.path.length - 1];
  if (dist(s.x, s.y, end.x, end.y) < 1.5) { const dash = s.dash; arrive(b, s); if (!dash) s.goal = { x: s.x, y: s.y }; } // somebody has my spot, this will do
  else if (s.stuck >= 2) unstickMan(b, s);
}
// A hull in the way: go round the nearest corner.
// The way round this hull may lead to the next one, and the way round that one back here. Who has gone round corners three times and is no nearer to where he goes takes a way that keeps clear of them all.
function skirt(b, s) {
  const w = s.path[s.pi], d = dist(s.x, s.y, w.x, w.y); if (d < 0.5) return;
  const k = Math.min(1.6, d) / d, v = vehicleAt(b, s.x + (w.x - s.x) * k, s.y + (w.y - s.y) * k, 0.3); if (!v || Math.abs(v.speed) > 3) return;
  const D = b.squad(v.squadId).def.vehicle, c = Math.cos(v.heading), n = Math.sin(v.heading), L = D.len / 2 + 0.8, W = D.wid / 2 + 0.8; let best = null, bd = Infinity;
  for (const [lx, ly] of [[L, W], [L, -W], [-L, W], [-L, -W]]) {
    const x = v.x + lx * c - ly * n, y = v.y + lx * n + ly * c; if (!b.map.walkable(x, y) || dist(s.x, s.y, x, y) < 0.7) continue;
    const through = vehicleAt(b, (s.x + x) / 2, (s.y + y) / 2, 0.1) ? 6 : 0, l = dist(s.x, s.y, x, y) + dist(x, y, w.x, w.y) + through; if (l < bd) { bd = l; best = { x, y }; }
  }
  if (!best) return;
  const end = s.path[s.path.length - 1], left = dist(s.x, s.y, end.x, end.y), k0 = s.rounds; if (!k0 || k0.x !== end.x || k0.y !== end.y || left < k0.left - 2) s.rounds = { x: end.x, y: end.y, left, n: 1 }; else if (++k0.n > 3 && b.budget.paths > 0) { s.rounds = null; const n = s.stuckN; unstickMan(b, s); s.stuckN = n; s.skirtAt = b.time + 2; return; }
  if (vehicleAt(b, w.x, w.y, 0.2) === v && s.pi < s.path.length - 1) s.path.splice(s.pi, 1, best); else s.path.splice(s.pi, 0, best);
  s.skirtAt = b.time + 0.8;
}
const pathLeft = s => { if (!s.path) return 0; const e = s.path[s.path.length - 1]; return dist(s.x, s.y, e.x, e.y); };

function walkPath(b, s, v, dt) {
  const map = b.map; let left = v * dt;
  for (let guard = 0; guard < 5 && left > 1e-4 && s.path; guard++) {
    const w = s.path[s.pi]; if (!w) { arrive(b, s); return; }
    const dx = w.x - s.x, dy = w.y - s.y, d = hyp(dx, dy);
    if (d < 0.12) { s.pi++; if (s.pi >= s.path.length) { arrive(b, s); return; } continue; }
    const c = map.walkable(s.x, s.y) ? map.def(s.x, s.y).inf : 1.5, step = Math.min(d, left / c);
    let nx = s.x + dx / d * step, ny = s.y + dy / d * step;
    s.facing = turnToward(s.facing, Math.atan2(dy, dx), 8 * dt);
    if (!map.walkable(nx, ny) && map.walkable(s.x, s.y)) { // slide along the wall instead of stopping dead
      if (map.walkable(nx, s.y) && Math.abs(dx) > 0.05) ny = s.y; else if (map.walkable(s.x, ny) && Math.abs(dy) > 0.05) nx = s.x; else return;
    }
    s.x = clamp(nx, 0.2, map.w - 0.2); s.y = clamp(ny, 0.2, map.h - 0.2); left -= step * c;
    // Close enough to a corner in the middle of the route: do not make everybody touch the same point.
    if (s.pi < s.path.length - 1 && dist(s.x, s.y, w.x, w.y) < 0.45) s.pi++;
  }
}
function arrive(b, s) {
  s.path = null; s.pi = 0; s.stuck = 0; s.stuckN = 0;
  if (!s.dash) return;
  s.dash = false;
  if (s.keep && s.state === 'ok') { s.goal = { x: s.x, y: s.y }; s.rejoin = false; } else if (s.state === 'ok') s.rejoin = true; // carry on with the order when it is safe
  s.keep = false;
}

function unstickMan(b, s) {
  if (b.budget.paths <= 0) return;
  b.budget.paths--; s.stuck = 0; s.stuckN++;
  const end = s.path[s.path.length - 1];
  if (s.stuckN > 4) { s.path = null; s.goal = { x: s.x, y: s.y }; s.dash = false; return; }
  const way = findPath(b.map, s.x, s.y, end.x, end.y, { mode: 'inf', maxNodes: 9000, avoid: (x, y) => (vehicleAt(b, x, y, 0.5) ? 30 : 0) });
  if (way && way.length) { s.path = way; s.pi = 0; } else s.path = null;
}

// After a dash to cover: back to the plan by the shortest sensible way.
function rejoin(b, s, sq) {
  s.rejoin = false;
  const g = s.goal, map = b.map; if (!g || dist(s.x, s.y, g.x, g.y) < 1) return;
  if (sq.settled || sq.order.done || sq.order.type === 'hold' || sq.order.type === 'fire') { // on the spot already: this cover will do, unless he ran out of the house, or far away
    const home = map.buildingAt(g.x, g.y); if (dist(s.x, s.y, g.x, g.y) < ASIDE && (home < 0 || map.buildingAt(s.x, s.y) === home)) { s.goal = { x: s.x, y: s.y }; return; }
  }
  if (b.budget.paths <= 0) { s.rejoin = true; return; }
  b.budget.paths--;
  const route = sq.route || [];
  let k = route.length - 1; while (k >= 0 && !clearWalk(b.map, s.x, s.y, route[k].x, route[k].y)) k--;
  if (k >= 0 && k < route.length - 1 && dist(route[k].x, route[k].y, g.x, g.y) > dist(s.x, s.y, g.x, g.y)) k = -1; // it lies behind him: his own way from here
  s.path = k >= 0 && !sq.settled ? buildRoute(b, s, route.slice(k), g, 0) : findPath(b.map, s.x, s.y, g.x, g.y, { mode: 'inf' });
  s.pi = 0;
}

const rest = (s, dt, k = 1) => { s.fatigue = Math.max(0, s.fatigue - 2.4 * k * dt); };

// Standing still: stance, facing, and better cover when this spot turns out to be a bad one.
function settle(b, s, sq, dt) {
  const now = b.time, map = b.map; s.moving = false; s.running = false; rest(s, dt);
  const had = s.path, wait = s.aside && !had && comeBack(b, s, sq); if (s.path !== had) return;
  if (s.rejoin && !wait && s.suppression < 28 && s.state === 'ok') rejoin(b, s, sq);
  if (b.tick % 5 !== s.beat % 5) return;
  const threat = sq.threat, hot = sq.contactUntil > now || s.suppression > 15, type = sq.order.type;
  s.cover = map.cover(s.x, s.y, threat.x, threat.y);
  const indoors = map.buildingAt(s.x, s.y) >= 0;
  if (hot && s.cover < (indoors ? 0.3 : 0.4) && now > s.nextSeek && !(s.calmAt > now && !s.path && s.suppression <= SHOT_AT) && s.state === 'ok' && type !== 'fast' && !sq.task && b.budget.cover > 0 && !(sq.lair && staysHid(b, s, sq))) seekCover(b, s, sq, threat);
  if (!s.path && !s.targetId && sq.settled && !(s.nextPost > now) && s.state === 'ok' && s.suppression < 20 && !s.rejoin && !sq.task && b.budget.cover > 0 && indoors) takePost(b, s, sq, threat);
  const a = angleTo(s.x, s.y, threat.x, threat.y);
  s.stance = stanceAt(map, s.x, s.y, a, type, hot, s.suppression);
  if (!s.targetId && !(s.eyesOn > now)) { // in ambush he keeps his eyes on the man he sees, and does not look away and back every second
    // Eyes to the front, with each man covering his own bit.
    const face = (threat.real ? a : facingOf(sq)) + fan(b, s, sq) * (hot ? 0.12 : 0.42);
    s.facing = turnToward(s.facing, indoors ? lookOut(map, s, face) : face, 2.2);
  }
}

// How a man holds himself on his spot when the danger is that way. type: the order he is on, hot: they are fighting, supp: how frightened he is.
export function stanceAt(map, x, y, a, type, hot = false, supp = 0) {
  const fx = x + Math.cos(a) * 1.1, fy = y + Math.sin(a) * 1.1, own = map.tile(x, y), front = map.tile(fx, fy);
  const behind = TILES[front].low || front === T.WINDOW || front === T.BREACH || own === T.WINDOW || own === T.BREACH;
  if (type === 'sneak' || supp > 48) return behind && supp < 48 ? 'crouch' : 'prone';
  if (behind) return 'crouch';
  if (map.buildingAt(x, y) >= 0) return hot ? 'crouch' : type === 'ambush' ? 'crouch' : 'stand';
  return hot || type === 'ambush' || type === 'defend' ? 'prone' : 'crouch';
}
// Sent into the brush to be out of sight: an enemy who is only seen is no reason to run out of it for a wall, being shot at is.
function staysHid(b, s, sq) {
  return !s.path && s.suppression <= SHOT_AT && !(sq.cause && b.time - sq.cause.time < SHOT_FOR && sq.cause.weight > SHOT_AT) && grows(b.map, s.x, s.y);
}

// His share of the arc, in steps to the left or right of the middle: the first man looks straight ahead, the others in
// turn to both sides. Counted over the men who are really there, or the whole squad looks past the enemy.
function fan(b, s, sq) {
  let n = 0, k = 0; for (const id of sq.soldierIds) { const m = b.soldier(id); if (!onField(m)) continue; n++; if (m.slot < s.slot || (m.slot === s.slot && m.id < s.id)) k++; }
  const side = i => (i & 1 ? 1 : -1) * ((i + 1) >> 1), mid = n & 1 ? 0 : 0.5; return (side(k) - mid) * Math.min(1, 4 / Math.max(1, n - 1));
}

// Nobody stares at a wall: a man at a window or a door looks out of it, as near to the ordered side as it lets him.
function lookOut(map, s, face) {
  const id = map.buildingAt(s.x, s.y); let best = face, bd = Infinity;
  for (let k = 0; k < 4; k++) {
    const dx = k === 0 ? 1 : k === 2 ? -1 : 0, dy = k === 1 ? 1 : k === 3 ? -1 : 0, t = map.tile(s.x + dx, s.y + dy);
    if ((t !== T.WINDOW && t !== T.DOOR && t !== T.BREACH) || map.buildingAt(s.x + dx * 2, s.y + dy * 2) === id) continue;
    const at = k * Math.PI / 2, off = angleDiff(at, face), d = Math.abs(off); if (d < bd) { bd = d; best = at + clamp(off, -0.7, 0.7); }
  }
  return best;
}

function near(b, s) { // spots somebody already has
  const taken = [];
  for (const m of b.soldiers) { if (m === s || m.crew || !onField(m)) continue; const g = m.path ? m.path[m.path.length - 1] : m; if (Math.abs(g.x - s.x) < 11 && Math.abs(g.y - s.y) < 11) taken.push({ x: g.x, y: g.y }); }
  return taken;
}
// The place on his way this many metres on: that is what 'forward' means, not the end of it as the crow flies.
function further(s, far) { let px = s.x, py = s.y, left = far; for (let k = s.pi; k < s.path.length; k++) { const w = s.path[k], d = dist(px, py, w.x, w.y); if (d >= left) return { x: px + (w.x - px) * left / d, y: py + (w.y - py) * left / d }; left -= d; px = w.x; py = w.y; } return { x: px, y: py }; }
function seekCover(b, s, sq, threat) {
  b.budget.cover--; s.nextSeek = b.time + (s.path ? 10 : 4.5) + (s.beat % 5) * 0.5; // on the way he does this once in a while, not at every shot
  const taken = near(b, s);
  // On the way somewhere: only cover that does not lead back. Otherwise a man under fire runs up and down all day.
  const to = s.path && !s.dash ? further(s, 14) : null, left = to ? dist(s.x, s.y, to.x, to.y) + 1 : 0;
  // Who has a roof over his head stays under it: a better place is another window, never the street outside.
  const home = b.map.buildingAt(s.x, s.y), better = c => b.map.cover(c.x, c.y, threat.x, threat.y) >= s.cover + 0.2;
  const best = findCover(b.map, s.x, s.y, { radius: to ? (s.suppression > SHOT_AT ? 7 : 3) : 8, threat, count: to || home >= 0 ? 6 : 1, taken, home }).find(c => (!to || dist(c.x, c.y, to.x, to.y) < left) && (home < 0 || better(c)));
  if (!best || !better(best) || vehicleAt(b, best.x, best.y, 0.4)) return;
  // On his own spot already: the new one is better, so that becomes his spot. Otherwise he runs to and fro.
  if (!dashTo(b, s, best.x, best.y)) return; s.keep = !to && !!s.goal && dist(best.x, best.y, s.goal.x, s.goal.y) < ASIDE; s.nextPost = s.calmAt = b.time + STAYS_PUT; // and not at once to another window for the view
}
// He stands in a room and sees nothing, while a window that looks at the enemy is empty.
function takePost(b, s, sq, threat) {
  const map = b.map; s.nextPost = b.time + 6 + s.beat * 0.4;
  const d = dist(s.x, s.y, threat.x, threat.y), k = Math.min(1, 25 / (d || 1));
  if (d < 6 || (s.cover >= 0.3 && losTo(map, s, s.x + (threat.x - s.x) * k, s.y + (threat.y - s.y) * k) > 0.2)) return;
  b.budget.cover--;
  const at = findCover(map, s.x, s.y, { radius: HOUSE, threat, count: 1, taken: near(b, s), home: map.buildingAt(s.x, s.y) })[0]; if (!at || !at.sees) { s.nextPost += 8; return; }
  const way = findPath(map, s.x, s.y, at.x, at.y, { mode: 'inf', maxNodes: 1500 }), end = way && way[way.length - 1]; if (!end || dist(end.x, end.y, at.x, at.y) > 0.5) return;
  s.path = way; s.pi = 0; s.stuck = 0; s.goal = { x: at.x, y: at.y }; s.nextPost = s.calmAt = b.time + STAYS_PUT;
}
function dashTo(b, s, x, y) {
  const way = clearWalk(b.map, s.x, s.y, x, y, 2.6) ? [{ x, y }] : findPath(b.map, s.x, s.y, x, y, { mode: 'inf', maxNodes: 1500 });
  if (!way || !way.length) return false;
  s.path = way; s.pi = 0; s.dash = true; s.stuck = 0; return true;
}
// Panic: anywhere that is not here.
function flee(b, s, sq) {
  s.nextSeek = b.time + 3; if (b.budget.cover <= 0) return; b.budget.cover--;
  const t = sq.threat, a = angleTo(t.x, t.y, s.x, s.y) + ((s.beat % 7) - 3) * 0.15;
  const x = clamp(s.x + Math.cos(a) * 14, 2, b.map.w - 2), y = clamp(s.y + Math.sin(a) * 14, 2, b.map.h - 2), at = nearestOpen(b.map, x, y, 'inf', 8);
  if (!at) return;
  const c = findCover(b.map, at.x, at.y, { radius: 7, threat: t, count: 1, taken: [] })[0] || at;
  const way = findPath(b.map, s.x, s.y, c.x, c.y, { mode: 'inf', maxNodes: 3000 }); if (way && way.length) { s.path = way; s.pi = 0; s.dash = true; }
}

// Off the map: out of the fight, but alive.
function leaving(b, s, sq) {
  if (s.state !== 'broken' && sq.order.type !== 'retreat') return false;
  const e = b.sides[s.side].edge, m = b.map, near = 1.8;
  const out = e === 'west' ? s.x < near : e === 'east' ? s.x > m.w - near : e === 'north' ? s.y < near : s.y > m.h - near;
  if (out) { s.state = 'gone'; s.moving = false; s.path = null; s.targetId = null; }
  return out;
}

// How many of our own stand within arm's reach of each other. Looked at once a second.
const CROWD = 3.5;
function crowds(b, list) {
  for (const s of list) {
    if ((b.tick + s.beat) % 10) continue;
    let n = 0; for (const m of list) if (m !== s && m.side === s.side && upOf(m) === upOf(s) && Math.abs(m.x - s.x) < CROWD && dist2(m.x, m.y, s.x, s.y) < CROWD * CROWD) n++;
    s.crowd = n;
  }
}

// People take up room.
const feet = []; // scratch, rebuilt every step
function separate(b, dt) {
  const map = b.map, list = feet; list.length = 0;
  for (const s of b.soldiers) if (!s.crew && onField(s)) list.push(s);
  crowds(b, list);
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    for (let j = i + 1; j < list.length; j++) {
      const q = list[j], dx = q.x - p.x; if (dx > 0.85 || dx < -0.85) continue;
      const dy = q.y - p.y; if (dy > 0.85 || dy < -0.85) continue;
      const still = !p.moving && !q.moving, min = still ? 0.85 : 0.6, d = hyp(dx, dy);
      if (d >= min) continue;
      if (p.squeezeUntil > b.time || q.squeezeUntil > b.time) continue; // passing in a doorway, or dragged against the wall
      const a = d > 0.01 ? Math.atan2(dy, dx) : (i * 1.7 + j) % 6.28, push = Math.min(min - d, still ? 3 * dt : 5 * dt);
      const pk = still ? 0.5 : p.moving ? (q.moving ? 0.5 : 1) : 0;
      nudge(map, p, -Math.cos(a) * push * pk, -Math.sin(a) * push * pk);
      nudge(map, q, Math.cos(a) * push * (1 - pk), Math.sin(a) * push * (1 - pk));
    }
  }
  // Hulls are solid. Step out sideways.
  for (const v of b.vehicles) {
    if (v.gone || v.state === 'destroyed') continue;
    const D = b.squad(v.squadId).def.vehicle, c = Math.cos(v.heading), sn = Math.sin(v.heading), L = D.len / 2 + 0.35, W = D.wid / 2 + 0.35;
    for (const s of list) {
      const dx = s.x - v.x, dy = s.y - v.y; if (Math.abs(dx) + Math.abs(dy) > L + W) continue;
      const lx = dx * c + dy * sn, ly = -dx * sn + dy * c; if (Math.abs(lx) >= L || Math.abs(ly) >= W) continue;
      const side = ly >= 0 ? 1 : -1, end = lx > 0 ? 1 : -1, tries = [[lx, side * W], [lx, -side * W], [end * L, ly], [-end * L, ly]]; if (L - Math.abs(lx) < W + Math.abs(ly)) tries.splice(1, 0, tries.splice(2, 1)[0]); // the near end of the hull rather than through under it
      for (const [tx, ty] of tries) {
        const x = v.x + tx * c - ty * sn, y = v.y + tx * sn + ty * c;
        if (!map.walkable(x, y)) continue; const k = Math.min(1, 6 * dt / Math.max(0.01, dist(s.x, s.y, x, y))); if (nudge(map, s, (x - s.x) * k, (y - s.y) * k) || !map.walkable(s.x, s.y)) break;
      }
    }
  }
}
function nudge(map, s, dx, dy) { if (!map.walkable(s.x + dx, s.y + dy)) return false; s.x += dx; s.y += dy; return true; }

// ---- Room for our own vehicles ----------------------------------------------------------------------------

const blocked = (map, m, dx, dy, far) => { for (let r = 0.4; r < far + 0.4; r += 0.4) { const k = Math.min(r, far); if (!map.walkable(m.x + dx * k, m.y + dy * k)) return true; } return false; };
// Where the hull goes in the next `far` metres, as a line for its middle: along his way, or straight on when he only backs off. A little further than the end, because the hull is longer than its middle.
function laneOf(v, D, dir, far, plan = false) { // plan: his way as it is meant, also while he backs off for a moment
  const out = [{ x: v.x, y: v.y }]; let a = v.heading + (dir < 0 ? Math.PI : 0), p = out[0], left = far;
  if (v.path && (plan || (!v.unstick && !v.evade))) for (let i = v.pi; i < v.path.length && left > 0; i++) { const w = v.path[i], d = dist(p.x, p.y, w.x, w.y); if (d < 0.05) continue; const k = Math.min(1, left / d); a = angleTo(p.x, p.y, w.x, w.y); out.push(p = { x: p.x + (w.x - p.x) * k, y: p.y + (w.y - p.y) * k }); left -= d; } else left = 1;
  if (left > 0) out.push({ x: p.x + Math.cos(a) * (D.len / 2 + 1), y: p.y + Math.sin(a) * (D.len / 2 + 1) }); return out;
}
// How far a place is from such a line, and the way the line runs there.
function offLane(lane, x, y) {
  let best = Infinity, a = 0; for (let i = 1; i < lane.length; i++) { const p = lane[i - 1], q = lane[i], dx = q.x - p.x, dy = q.y - p.y, k = clamp(((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy || 1), 0, 1), d = dist(x, y, p.x + dx * k, p.y + dy * k); if (d < best) { best = d; a = Math.atan2(dy, dx); } }
  return { d: best, a };
}
// A vehicle pushed him off his spot, or asked him to go. When it is past he goes back, see comeBack.
const shifted = (b, m) => { m.aside = { goal: m.goal, at: b.time }; };
// Nobody can shove a man through a wall. So he walks by himself, to the nearest place beside the lane: the other side, a doorway, before the hull or behind it. Under fire he looks for one with cover first.
const BESIDE = 0.38, ASK = 1; // metres between the hull and a man with a wall behind him; seconds before he is asked again
function stepAside(b, v, D, m, dir) {
  const sq = b.squad(m.squadId), now = b.time; if (m.state !== 'ok' || !sq.active || m.askAt > now || (m.aside && m.dash) || b.budget.paths <= 0 || (sq.task && sq.task.kind === 'breach')) return;
  b.budget.paths--; m.askAt = now + ASK; const map = b.map, lane = laneOf(v, D, dir, 24), c = Math.cos(v.heading), s = Math.sin(v.heading), L = D.len / 2 + 0.3, W = D.wid / 2 + 0.3, others = [];
  for (const o of b.soldiers) if (o !== m && !o.crew && onField(o)) { const g = o.path ? o.path[o.path.length - 1] : o; if (Math.abs(g.x - m.x) < 25 && Math.abs(g.y - m.y) < 25) others.push(g); }
  const under = (x, y, more = 0) => { const dx = x - v.x, dy = y - v.y, l = (dx * c + dy * s) * dir; return l > -L && l < L + more && Math.abs(dy * c - dx * s) < W + (more ? 0.1 : 0); }, avoid = (x, y) => (under(x, y) ? FAR : 0);
  const free = (x, y, beside = BESIDE) => !under(x, y, 3) && offLane(lane, x, y).d > D.wid / 2 + beside && !others.some(o => dist2(o.x, o.y, x, y) < 0.64) && !vehicleAt(b, x, y, 0.3), hot = sq.contactUntil > now || m.suppression > 15, t = sq.threat;
  const way = (hot && wayOut(map, m.x, m.y, (x, y) => map.cover(x, y, t.x, t.y) > 0.3 && free(x, y), { avoid, max: 9 })) || wayOut(map, m.x, m.y, (x, y) => free(x, y, BESIDE * 2.5), { avoid, max: 9 }) || wayOut(map, m.x, m.y, (x, y) => free(x, y), { avoid, max: 32 }); if (!way) return;
  shifted(b, m); m.path = way; m.pi = 0; m.dash = true; m.keep = false; m.rejoin = false; m.stuck = 0;
}
// The vehicle is past: back to his own spot. True as long as he still has to wait for that. Who is under fire does not give up cover for it, and who was on the march goes on with that.
function comeBack(b, s, sq) {
  const a = s.aside, g = s.goal, now = b.time; if (a.goal !== g || !g || s.state !== 'ok') { s.aside = null; return false; }
  if (now - a.at < 1 || (b.tick + s.beat) % 5) return true; // twice a second will do
  if (now - a.at < 60 && b.vehicles.some(v => { if (v.gone || v.state !== 'ok' || !(v.path || v.unstick) || v.side !== s.side || dist(v.x, v.y, g.x, g.y) > 30) return false; const D = b.squad(v.squadId).def.vehicle; return offLane(laneOf(v, D, 1, 30, true), g.x, g.y).d < D.wid / 2 + 0.7; })) return true; // it is still there, or there is another one behind it
  if (vehicleAt(b, g.x, g.y, 0.4)) { if (now - a.at < 6) return true; s.goal = { x: s.x, y: s.y }; s.aside = null; s.rejoin = false; return false; } // it stands on his place now
  if (!sq.settled) { s.aside = null; s.rejoin = dist(s.x, s.y, g.x, g.y) > 1; return false; }
  const far = dist(s.x, s.y, g.x, g.y); if (far < 0.6) { s.aside = null; s.rejoin = false; return false; }
  if (s.suppression >= 28) return true; const t = sq.threat, hot = sq.contactUntil > now || s.suppression > 15; if (hot && b.map.cover(g.x, g.y, t.x, t.y) < b.map.cover(s.x, s.y, t.x, t.y) + 0.1) { s.goal = { x: s.x, y: s.y }; s.aside = null; s.rejoin = false; return false; }
  if (b.budget.paths <= 0) return true; b.budget.paths--; s.aside = null; s.rejoin = false; const way = clearWalk(b.map, s.x, s.y, g.x, g.y) ? [{ x: g.x, y: g.y }] : findPath(b.map, s.x, s.y, g.x, g.y, { mode: 'inf', maxNodes: 3000 }); if (way) { s.path = way; s.pi = 0; s.stuck = 0; } return false;
}

// ---- Each step: vehicles -------------------------------------------------------------------------------

// Whoever drives on tracks is not held up by a car that was left behind: it goes aside, or under. A tank does that with any hull, the others with what has wheels.
const TANKS = 400, moves = (D, U) => D.tracked && (!U.tracked || D.hp >= TANKS), inHull = (u, U, x, y) => { const c = Math.cos(u.heading), s = Math.sin(u.heading), dx = x - u.x, dy = y - u.y; return Math.abs(dx * c + dy * s) < U.len / 2 + 0.5 && Math.abs(dy * c - dx * s) < U.wid / 2 + 0.5; };
const hulkAt = (b, x, y) => b.vehicles.some(u => { const U = b.squad(u.squadId).def.vehicle; return u.state === 'destroyed' && U.tracked && inHull(u, U, x, y); });
// A tree gives way to a tracked vehicle that is wedged in and gets impatient, and so does a hull that is really too heavy for it. On wheels it takes far longer: only who tried it time and again and does not get away from there breaks it.
const PINNED = 6, pinned = v => !!v.pin && v.pin.n >= PINNED && dist2(v.x, v.y, v.pin.x, v.pin.y) < 4;
const shoves = (b, v, D, t, x, y) => (!D.tracked ? t === T.TREE && v.squeeze >= 0.55 && pinned(v) : t === T.WRECK ? D.hp >= TANKS || v.squeeze >= 0.55 || !hulkAt(b, x, y) : t === T.TREE && v.squeeze >= 0.55);
// Does the hull fit here? Collects what it would flatten on the way.
function hullFits(b, v, D, x, y, h, crush, grow = 0) {
  const map = b.map, c = Math.cos(h), s = Math.sin(h), L = D.len / 2 - 0.35 - v.squeeze + grow, W = Math.max(0.5, D.wid / 2 - 0.3 - v.squeeze);
  const nl = Math.max(2, Math.ceil(L * 2 / 0.95)), nw = Math.max(2, Math.ceil(W * 2 / 0.95));
  for (let i = 0; i <= nl; i++) for (let j = 0; j <= nw; j++) {
    const lx = -L + 2 * L * i / nl, ly = -W + 2 * W * j / nw, px = x + lx * c - ly * s, py = y + lx * s + ly * c;
    if (px < 0 || py < 0 || px >= map.w || py >= map.h) continue; // hanging over the edge while driving in or out
    const t = map.tiles[(py | 0) * map.w + (px | 0)], d = TILES[t];
    const push = !d.crush && d.veh === Infinity && shoves(b, v, D, t, px, py); if (d.veh === Infinity && !d.crush && !push) return false;
    if ((d.crush || push) && crush) crush.push(px | 0, py | 0);
  }
  return true;
}
// Who does not fit where he stands may drive off whatever is in his way, over the corner of a wall as well, but his middle never goes into one.
const getsOff = (b, v, D, x, y) => !hullFits(b, v, D, v.x, v.y, v.heading, null) && (!b.map.inside(x, y) || b.map.drivable(x, y) || !b.map.drivable(v.x, v.y));
export const standsFree = (b, v, D, x, y, h) => hullFits(b, v, D, x, y, h, null); // for who puts vehicles on the map
// How far two hulls lie in each other, 0 when they do not touch.
function overlap(D, x, y, h, u, U) {
  let deep = Infinity; for (const a of [h, h + Math.PI / 2, u.heading, u.heading + Math.PI / 2]) {
    const c = Math.cos(a), s = Math.sin(a), r = (g, E) => (Math.abs(Math.cos(g - a)) * E.len + Math.abs(Math.sin(g - a)) * E.wid) / 2; deep = Math.min(deep, r(h, D) + r(u.heading, U) - Math.abs((u.x - x) * c + (u.y - y) * s)); if (deep <= 0) return 0;
  }
  return deep;
}
// Who backs away from danger does not look where the map ends. For him the edge is a wall: his hull may not stick out over it further than it does. Who follows a way, or needs room to turn, may let nose or tail hang over it, but no more.
// Between a wall and the edge there may be no other way to swing round: who is wedged there for good may back out over it by half his length.
const leaves = (b, v, D, x, y, h) => (!!v.evade || !(v.path || v.unstick) || !b.map.inside(x, y)) && beyond(b.map, D, x, y, h) > (!v.evade && v.path && pinned(v) ? D.len : beyond(b.map, D, v.x, v.y, v.heading));
function beyond(map, D, x, y, h) { const c = Math.abs(Math.cos(h)), s = Math.abs(Math.sin(h)), L = D.len / 2 - 0.35, W = D.wid / 2 - 0.3, ex = c * L + s * W, ey = s * L + c * W; return Math.max(0, ex - x, x + ex - map.w, ey - y, y + ey - map.h); }
// The corner of a wall in the flank used to hold a vehicle for good: it could not go on, not back, and not turn. Now the hull grinds along it and slides off to the other side, a few centimetres a tick and only
// to where it fits. fx, fy: the step he wanted to take, h: the heading. False when something is in the way on both sides or in front, for that he has to back off. The same when it goes on for longer than a corner
// takes: along a wall that does not end he would creep sideways for ever. He starts afresh when he is a few metres further on.
const SLIDE = 1.5;
function scrape(b, v, D, fx, fy, h, dt) {
  if (v.slid >= SLIDE) return false; const map = b.map, c = Math.cos(h), s = Math.sin(h), L = D.len / 2 - 0.35 - v.squeeze, W = Math.max(0.5, D.wid / 2 - 0.3 - v.squeeze), n = Math.max(2, Math.ceil(L * 2 / 0.95)); let left = false, right = false;
  for (let i = 0; i <= n; i++) for (const ly of [-W, W]) {
    const lx = -L + 2 * L * i / n, px = v.x + fx + lx * c - ly * s, py = v.y + fy + lx * s + ly * c; if (px < 0 || py < 0 || px >= map.w || py >= map.h) continue;
    const t = map.tiles[(py | 0) * map.w + (px | 0)], d = TILES[t]; if (d.veh === Infinity && !d.crush && !shoves(b, v, D, t, px, py)) { if (ly < 0) left = true; else right = true; }
  }
  if (left === right) return false;
  const k = (left ? 0.8 : -0.8) * dt;
  for (const f of fx || fy ? [1, 0] : [1]) {
    const x = v.x + fx * f - s * k, y = v.y + fy * f + c * k, crush = []; if (!hullFits(b, v, D, x, y, h, crush) || leaves(b, v, D, x, y, h) || against(b, v, D, x, y, h)) continue;
    v.x = x; v.y = y; v.heading = h; v.slid += Math.abs(k); v.slidAt = { x, y }; v.speed *= 0.9; if (crush.length) flatten(b, v, D, crush); if (!f) v.stuck += dt; return true; // only sideways is no way to get anywhere
  }
  return false;
}
// Hulls are solid for each other as well: whom would he touch there, or lie deeper in than he does now? Two that already lie in each other can always come apart: whatever takes their middles away from each other is allowed. push: an empty car that he may push is no obstacle.
function against(b, v, D, x, y, h, push = false) {
  for (const u of b.vehicles) {
    if (u === v || u.gone || u.state === 'destroyed' || Math.abs(u.x - x) + Math.abs(u.y - y) > 16) continue; const U = b.squad(u.squadId).def.vehicle; if (push && u.state === 'abandoned' && moves(D, U)) continue;
    const z = overlap(D, x, y, h, u, U); if (z <= 0) continue; const was = overlap(D, v.x, v.y, v.heading, u, U); if (z > was && !(was > 0.15 && dist2(x, y, u.x, u.y) >= dist2(v.x, v.y, u.x, u.y))) return u;
  }
  return null;
}
// Another squeeze puts the points that are looked at in other places, and then the corner beside him may lie under one of them. Whoever does not fit where he stands may drive off through anything, so he only takes a size that fits here.
const TIGHTER = [0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.8, 0.9, 0.25, 0.2, 0.15, 0.1]; // the usual step first
function resize(b, v, D, to) { const was = v.squeeze; v.squeeze = clamp(to, 0, 0.9); if (hullFits(b, v, D, v.x, v.y, v.heading, null)) return true; v.squeeze = was; return false; }
function flatten(b, v, D, tiles) {
  let slow = 1;
  for (let i = 0; i < tiles.length; i += 2) {
    const x = tiles[i], y = tiles[i + 1], t = b.map.tile(x, y), d = TILES[t]; if (!d.crush && !shoves(b, v, D, t, x + 0.5, y + 0.5)) continue;
    const hard = d.veh === Infinity; b.map.set(x, y, d.crush ? d.to : t === T.TREE ? T.BUSH : T.RUBBLE); b.emit({ t: 'tile', x: x + 0.5, y: y + 0.5, vis: b.visAt(x + 0.5, y + 0.5) });
    if (hard && !D.tracked) { slow = 0.2; if (v.hp > v.maxHp * 0.3) v.hp -= v.maxHp * 0.01; } else if (hard) slow = 0.6;
  }
  v.speed *= slow;
}

const BY = 0.2; // metres beside the hull that are enough to drive past a man
// Something of ours in the way? Returns the distance to it, and asks people to step aside. v.held: the vehicle he stands behind, v.calm: whatever it is will be gone in a moment.
function clearAhead(b, v, D, dir, dt) {
  const c = Math.cos(v.heading) * dir, s = Math.sin(v.heading) * dir, reach = D.len / 2 + 2 + Math.abs(v.speed) * 1.1;
  let near = Infinity; v.behind = v.push = v.held = null; v.calm = false; const E = { len: D.len, wid: D.wid + 0.3 };
  for (const m of b.soldiers) {
    if (m.crew || m.up || m.state === 'gone' || m.state === 'dead' || (m.side !== v.side && m.state !== 'surrendered')) continue;
    const dx = m.x - v.x, dy = m.y - v.y, lx = dx * c + dy * s; if (lx < 0 || lx > reach) continue;
    const ly = -dx * s + dy * c, out = Math.abs(ly) - D.wid / 2; if (out > 0.7) continue;
    // Whoever cannot walk is dragged out of the way, which takes longer. To the other side when a wall leaves no room on his, but only before the bow: beside the hull that is right through under it. He does not crawl back meanwhile.
    const slow = m.state === 'down' || m.state === 'pinned', led = slow || m.state === 'surrendered', goes = !led && m.dash && m.aside && m.path, hand = ly >= 0 ? 1 : -1;
    const k = (led && lx > D.len / 2 && blocked(b.map, m, -s * hand, c * hand, BY - out) && !blocked(b.map, m, s * hand, -c * hand, BY + D.wid / 2 + Math.abs(ly)) ? -hand : hand) * (slow ? 0.8 : 1.8) * dt, moved = !goes && (nudge(b.map, m, -s * k, c * k) || (led && nudge(b.map, m, -s * k / 5, c * k / 5))); // who is on his way out of here is left alone. Dragged men go the last bit to the wall in small steps
    if (led && moved) m.squeezeUntil = b.time + 0.3; // up against whoever lies there already
    if (moved && m.crawl) { m.crawl = m.dash = m.keep = false; m.path = null; m.rejoin = true; m.nextSeek = b.time + 3; }
    if (m.goal && !m.path) shifted(b, m);
    if (out < (lx > D.len / 2 - 0.4 ? BY - 0.05 : -0.3)) { // the others are only asked to step back, and past somebody who stands along the flank he can drive
      if (lx - D.len / 2 < near) { near = lx - D.len / 2; v.calm = moved || !!goes; }
      if (!led && (!moved || v.waited > 0.4)) stepAside(b, v, D, m, dir); // or he walks towards us, and is back in front of the bow every time
    }
    if (slow && lx < D.len / 2 + 2.5) v.behind = { x: m.x, y: m.y, r: 3 };
  }
  for (const u of b.vehicles) {
    if (u === v || u.gone || u.state === 'destroyed') continue;
    const U = b.squad(u.squadId).def.vehicle, dx = u.x - v.x, dy = u.y - v.y, lx = dx * c + dy * s, half = (Math.abs(Math.cos(u.heading - v.heading)) * U.len + Math.abs(Math.sin(u.heading - v.heading)) * U.wid) / 2;
    if (lx < 0 || lx > reach + half || (lx < 0.6 && overlap(D, v.x, v.y, v.heading, u, U) > 0.15)) continue; // he lies half in this one, side by side: out of it, whichever way
    const wide = (Math.abs(Math.sin(u.heading - v.heading)) * U.len + Math.abs(Math.cos(u.heading - v.heading)) * U.wid) / 2;
    const push = u.state === 'abandoned' && moves(D, U); if (Math.abs(-dx * s + dy * c) > D.wid / 2 + wide + (push ? -0.7 : 0.2)) continue; // an empty car is scraped past
    let gap = lx - D.len / 2 - half; if (push) { if (gap < 0.3 && !v.push) v.push = u.id; continue; } if (gap >= near) continue;
    if (Math.abs(Math.sin(2 * (u.heading - v.heading))) > 0.05) { let r = Math.max(0, gap); while (r < reach && overlap(E, v.x + c * r, v.y + s * r, v.heading, u, U) <= 0) r += 0.4; if (r >= reach) continue; gap = Math.max(gap, r - 0.4); } // he stands at an angle: what counts is his corner, and not the box round him
    if (u.path && !v.give && !v.unstick) gap -= ROOM; // who is on his way as well may have to back off
    if (gap < near) { near = gap; held(v, D, u, U); }
  }
  return near;
}
const ROOM = 2;
// He stands behind this one. Whoever drives, or waits in a queue himself, is not in the way for good.
function held(v, D, u, U) { v.behind = { x: u.x, y: u.y, r: U.len / 2 + D.wid / 2 + 1 }; v.held = u.id; v.calm = Math.abs(u.speed) > 0.3 || (!!u.path && u.held !== v.id && !(u.lets && u.lets.by === v.id)); }

// The empty car slides along in front of the bow and to the side where there is room, and turns until it stands along the way. A car of his that will not go away is driven flat, one of ours is only pushed. False when it cannot go anywhere.
function pushAside(b, v, D, u, dir, dt) {
  const U = b.squad(u.squadId).def.vehicle, c = Math.cos(v.heading) * dir, s = Math.sin(v.heading) * dir, ly = -(u.x - v.x) * s + (u.y - v.y) * c, on = Math.abs(v.speed) * dt * 1.02, out = 1.7 * dt;
  const along = Math.cos(u.heading - v.heading) < 0 ? v.heading + Math.PI : v.heading, h = turnToward(u.heading, u.heading + angleDiff(u.heading, along), 0.9 * dt), first = ly >= 0 ? 1 : -1;
  for (const [f, k, a] of [[on, first * out, h], [on, first * out, u.heading], [on, -first * out, h], [on, 0, h], [on, 0, u.heading], [0, first * out, u.heading], [0, -first * out, u.heading]]) {
    const x = u.x + c * f - s * k, y = u.y + s * f + c * k; if (x < 1 || y < 1 || x > b.map.w - 1 || y > b.map.h - 1 || !hullFits(b, u, U, x, y, a, null)) continue;
    u.x = x; u.y = y; u.heading = a; u.shoved = (u.shoved || 0) + f; if (u.shoved < 9 || U.tracked || u.side === v.side) return true; break;
  }
  if (U.tracked || u.side === v.side) return false; flattenCar(b, u, U); return true;
}
// Nowhere to go with it, so over it: what is left is a heap that a man can lie behind.
function flattenCar(b, u, U) {
  u.state = 'destroyed'; u.hp = 0; const c = Math.cos(u.heading), s = Math.sin(u.heading);
  for (let lx = 0.5 - U.len / 2; lx < U.len / 2; lx += 0.5) for (let ly = 0.5 - U.wid / 2; ly < U.wid / 2; ly += 0.5) {
    const x = (u.x + lx * c - ly * s) | 0, y = (u.y + lx * s + ly * c) | 0; if (!b.map.inside(x, y) || TILES[b.map.tile(x, y)].solid || b.map.def(x, y).veh === Infinity || b.map.tile(x, y) === T.RUBBLE) continue;
    b.map.set(x, y, T.RUBBLE); b.emit({ t: 'tile', x: x + 0.5, y: y + 0.5, vis: b.visAt(x + 0.5, y + 0.5) });
  }
}

function moveVehicle(b, v, sq, dt) {
  const D = sq.def.vehicle, now = b.time, o = sq.order;
  if (v.gone || v.state !== 'ok' || !sq.active) { v.speed = 0; return; }
  const idle = sq.waiting || sq.delayUntil > now || sq.refuseUntil > now;
  let want = null, dir = 1, top = 0;

  if (v.evade && now < v.evade.until) { // front to the danger, backwards out of it
    want = angleTo(v.x, v.y, v.evade.x, v.evade.y); dir = -1; top = D.speed * 0.6;
    if (Math.abs(angleDiff(v.heading, want)) > 2) { want += Math.PI; dir = 1; } // it came from behind: drive off forwards
  } else if (v.unstick && now < v.unstick.until) { want = v.heading; dir = v.unstick.dir; top = D.speed * 0.3;
    if (v.unstick.swing && v.path) { const w = v.path[v.pi], a = angleTo(v.x, v.y, w.x, w.y); if (Math.abs(angleDiff(v.heading, a)) < 1.8) want = a; } // away from a hull he turns his nose to where he goes next, or he stands before it again
  }
  else {
    if (v.evade) { v.evade = null; if (v.give && v.give.parked) v.path = v.give = v.final = null; else if (v.path) replan(b, sq, v); }
    if (v.unstick) { v.unstick = null; replan(b, sq, v); }
    if (v.advance && b.tick % 5 === 0 && (v.give ? !v.path : v.path)) { // who makes room for somebody first gets out of his way
      const line = canBear(b.map, v.x, v.y, v.advance.x, v.advance.y) && dist(v.x, v.y, v.advance.x, v.advance.y) < 200;
      if (line || (v.path && dist(v.x, v.y, v.advance.from.x, v.advance.from.y) > 45)) {
        v.path = null; v.advance = null; v.give = null;
        if (!line) { sq.noShot = true; b.radio(sq, 'noshot', [`no line on ${placeName(b, o.x, o.y)} from here`, `we still cannot see ${placeName(b, o.x, o.y)}`], 'warn', { every: o.by === 'ai' ? 90 : 8 }); }
      }
    }
    if (v.give && !v.path && !idle) madeWay(b, sq, v, D);
    if (v.path && !v.give && !idle && v.blind && v.blind.length && b.tick % 10 === 0) { // now they see it, and it stands on the way
      const found = v.blind.map(id => b.vehicle(id)).filter(u => knows(b, v.side, u)); if (found.length) { v.blind = v.blind.filter(id => !found.some(u => u.id === id)); if (found.some(u => through(D, v, v.path.slice(v.pi), u, b.squad(u.squadId).def.vehicle))) replan(b, sq, v); }
    }
    if (v.path && !v.give && !idle && v.final && b.tick % 10 === 0 && dist(v.x, v.y, v.final.x, v.final.y) < 18) stopBeside(b, sq, v, D);
    if (v.path && !idle && !(v.lets && letsGo(b, v))) {
      const last = v.pi >= v.path.length - 1; let w = v.path[v.pi], d = dist(v.x, v.y, w.x, w.y);
      if (last ? d < (v.give ? 0.9 : 1.6) || (v.give && d < 3 && now > v.give.until - 48 && Math.abs(Math.cos(angleTo(v.x, v.y, w.x, w.y) - v.heading)) < 0.35) : d < Math.max(3, Math.abs(v.speed) * 0.55) && mayTurn(b, v, D, w, d, v.path[v.pi + 1])) {
        if (last) { v.path = null; v.speed *= 0.5; } else { v.pi++; w = v.path[v.pi]; d = dist(v.x, v.y, w.x, w.y); }
      }
      if (v.path) {
        want = angleTo(v.x, v.y, w.x, w.y); let off = angleDiff(v.heading, want);
        let left = d; for (let i = v.pi + 1; i < v.path.length; i++) left += dist(v.path[i - 1].x, v.path[i - 1].y, v.path[i].x, v.path[i].y);
        v.backing = Math.abs(off) > (v.backing ? 1.4 : 2.1) && (left < 20 || v.give) && o.type !== 'retreat'; // short hop back: reverse, and finish it, or he rocks to and fro on the spot
        if (v.backing) { dir = -1; want += Math.PI; off = angleDiff(v.heading, want); }
        top = D.speed * (o.type === 'sneak' ? 0.3 : o.type === 'fast' || o.type === 'retreat' || sq.contactUntil > now ? 1 : 0.65);
        top /= clamp(b.map.inside(v.x, v.y) ? Math.min(3, b.map.def(v.x, v.y).veh) : 1, 1, 2.2);
        top *= clamp(1.15 - Math.abs(off) / (D.tracked ? 0.9 : 1.3), D.tracked ? 0 : 0.22, 1);
        top = Math.min(top, Math.sqrt(2 * D.accel * Math.max(0.2, left)) + 0.4);
        if (!last && v.path[v.pi + 1]) { const turn = Math.abs(angleDiff(want, angleTo(w.x, w.y, v.path[v.pi + 1].x, v.path[v.pi + 1].y))); top = Math.min(top, Math.max(1.6, D.speed * (1 - turn / 1.8)) + d * 0.35); }
      }
    } else if (!idle && (o.type === 'defend' || o.type === 'fire' || o.type === 'ambush' || (sq.contactUntil > now && sq.threat.real)) && D.tracked) {
      // Settled: turn the thick armour to the danger.
      want = o.type !== 'fire' && o.facing !== undefined && o.facing !== null && !sq.threat.real ? o.facing : angleTo(v.x, v.y, sq.threat.x, sq.threat.y);
      if (Math.abs(angleDiff(v.heading, want)) < 0.25) want = null;
    }
  }

  // Do not drive over friends.
  const hit = v.hit && (v.path || v.unstick || v.evade) ? b.vehicle(v.hit) : null; v.held = v.hit = null;
  if (top > 0 || hit) {
    const gap = top > 0 ? clearAhead(b, v, D, dir, dt) : Infinity; if (hit && !v.held) held(v, D, hit, b.squad(hit.squadId).def.vehicle);
    if (v.push) top = Math.min(top, b.squad(b.vehicle(v.push).squadId).def.vehicle.tracked ? 0.9 : 2.2);
    if (gap < 1.1 || hit) { if (gap < 1.1) top = 0; v.waited += dt * (v.calm ? 0.3 : hit && b.vehicles.indexOf(hit) < b.vehicles.indexOf(v) ? 2 : 1); } else { if (gap < 7) top = Math.min(top, 1 + gap * 0.45); v.waited = Math.max(0, v.waited - dt * 0.5); }
    const u = v.held && b.vehicle(v.held); if (u && v.waited > 0.4 && u.side === v.side && u.held === v.id && v.path && u.path && !v.evade && !u.evade) makeWay(b, v, u); else if (u && v.waited > 0.4 && v.path && !v.evade && !v.lets) { if (u.give && !u.give.parked && !u.path) moreAside(b, v, u); else if (!v.give) askParked(b, v, u); }
    if (v.waited > (u && !v.calm && stays(b, u) ? 1.2 : 3.5)) {
      v.waited = 0; v.stuckN++; if (u && u.give && u.give.to === v.id && !u.path && u.give.poor++) { u.give.until = 0; u.shun = { x: u.x, y: u.y, r: 8, until: now + 40 }; } // he stands aside for us, and twice we could not get past: this is no place to wait, he drives on
      if (v.stuckN > 1 && u && v.path && v.final && stays(b, u) && dist(v.x, v.y, v.final.x, v.final.y) < 12) { v.path = null; v.beside = u.side === v.side; } // somebody is parked right in front of it: close enough
      else if (v.stuckN > 6) giveUp(b, sq, v);
      else { if (v.evade) v.evade = null; replan(b, sq, v, v.behind); v.unstick = { until: now + 0.9 + (clamp(2 - gap, 0.5, 9) + v.stuckN * 0.7) / (D.speed * 0.3), dir: hit ? ((hit.x - v.x) * Math.cos(v.heading) + (hit.y - v.y) * Math.sin(v.heading) > 0 ? -1 : 1) : -dir, swing: !!u }; }
    }
  }

  const goal = top * dir, rate = Math.sign(goal) === Math.sign(v.speed) && Math.abs(goal) > Math.abs(v.speed) ? D.accel : D.accel * 2.4;
  v.speed += clamp(goal - v.speed, -rate * dt, rate * dt);
  const behind = want !== null && Math.cos(angleDiff(v.heading, want)) < 0, back = behind && v.stuckN < 4; let slid = false; // who has to turn round backs off or swings out, he does not slide. And once in a tick, for the turn or for the way on
  if (want !== null) {
    const grip = D.tracked ? 1 : clamp(Math.abs(v.speed) / 2.2, 0, 1), h = turnToward(v.heading, v.heading + angleDiff(v.heading, want), D.turn * grip * dt);
    if (h !== v.heading) { // who stands on a stump already may turn off it, just as he may drive off it
      const crush = [], u = against(b, v, D, v.x, v.y, h, true); if (u) { if (Math.abs(v.speed) < 0.2) v.hit = u.id; } else if (hullFits(b, v, D, v.x, v.y, h, crush) || !hullFits(b, v, D, v.x, v.y, v.heading, null)) { v.heading = h; if (crush.length) flatten(b, v, D, crush); } else if (!back && scrape(b, v, D, 0, 0, h, dt)) slid = true; else v.wedged = true;
    }
    if (v.heading > Math.PI) v.heading -= Math.PI * 2; else if (v.heading < -Math.PI) v.heading += Math.PI * 2;
  }
  let blocked = false;
  if (Math.abs(v.speed) > 0.03) {
    const nx = v.x + Math.cos(v.heading) * v.speed * dt, ny = v.y + Math.sin(v.heading) * v.speed * dt, crush = []; let hull;
    if (v.push && !pushAside(b, v, D, b.vehicle(v.push), dir, dt)) { blocked = true; v.speed = 0; }
    else if (leaves(b, v, D, nx, ny, v.heading)) { blocked = true; v.speed = 0; }
    else if ((hull = against(b, v, D, nx, ny, v.heading, true))) { v.hit = hull.id; v.speed = 0; }
    else if (hullFits(b, v, D, nx, ny, v.heading, crush) || getsOff(b, v, D, nx, ny)) { v.x = nx; v.y = ny; if (v.slid && dist(v.x, v.y, v.slidAt.x, v.slidAt.y) > 3) v.slid = 0; if (crush.length) flatten(b, v, D, crush); runOver(b, v, D); }
    else if (back || (!slid && !scrape(b, v, D, nx - v.x, ny - v.y, v.heading, dt))) { blocked = true; v.speed = 0; }
  }
  // Wedged against something: back off, look for another way, and in the end say so. Who cannot turn round beside a wall is wedged as well, although he still rolls: every metre takes him further away.
  if ((top > 0 && blocked) || (want !== null && v.path && v.wedged && (behind || Math.abs(v.speed) < 0.4))) v.stuck += dt * (blocked ? 3 : 1); else v.stuck = Math.max(0, v.stuck - dt * 0.4);
  v.wedged = false;
  if (v.stuck > 0.9) {
    v.stuck = 0; v.stuckN++; if (v.pin && dist2(v.x, v.y, v.pin.x, v.pin.y) < 4) v.pin.n++; else v.pin = { x: v.x, y: v.y, n: 1 }; if (v.stuckN > 3) v.slid = Math.min(v.slid, SLIDE - 0.7); if (!TIGHTER.some(k => resize(b, v, D, v.squeeze + k))) v.squeeze = Math.min(0.9, v.squeeze + 0.3); // no size fits: he stands on something, and may get off it
    const room = !blocked && want !== null ? roomToTurn(b, v, D, want) : null;
    const still = v.stuckN > 5 && v.stuckN < 10; if (still) replan(b, sq, v, { x: v.x + Math.cos(v.heading) * dir * 2, y: v.y + Math.sin(v.heading) * dir * 2, r: 5 }); // too tight for this hull, whatever the map says: if there is another way, he takes it
    if (v.evade) v.evade = null; else if (v.stuckN > 9) giveUp(b, sq, v);
    else if (still && v.unstick) v.unstick = null; // he cannot back off either, so he tries it from here
    else if (room) v.unstick = { until: now + 0.5 + room.far / (D.speed * 0.3), dir: room.dir };
    else v.unstick = { until: now + 0.7 + v.stuckN * 0.2, dir: v.unstick ? -v.unstick.dir : -dir };
  }
  if (v.stuckN === 0 && v.squeeze > 0) resize(b, v, D, v.squeeze - 0.05 * dt);

  if (o.type === 'retreat' && !idle) {
    const e = b.sides[v.side].edge, m = b.map, near = D.len / 2 + 1;
    if (e === 'west' ? v.x < near : e === 'east' ? v.x > m.w - near : e === 'north' ? v.y < near : v.y > m.h - near) driveOff(b, sq, v);
  }
}
// A waypoint need not be touched, but whoever turns off before it drives a line that nobody has looked at, and catches the corner of the house with his flank. So only when he is
// as good as there, or beside it, or his nose is against something, or when the hull can swing round here and the first bit of the new line is free.
function mayTurn(b, v, D, w, d, to) {
  const a = angleTo(v.x, v.y, w.x, w.y); if (d < 1 || Math.abs(Math.cos(a - v.heading)) < 0.35 || !hullFits(b, v, D, v.x + Math.cos(a) * 0.5, v.y + Math.sin(a) * 0.5, v.heading, null)) return true;
  const h = angleTo(v.x, v.y, to.x, to.y), off = angleDiff(v.heading, h), n = Math.ceil(Math.abs(off) / 0.4), c = Math.cos(h), s = Math.sin(h), far = Math.min(dist(v.x, v.y, to.x, to.y), D.len + 2);
  for (let i = 1; i <= n; i++) if (!hullFits(b, v, D, v.x, v.y, v.heading + off * i / n, null)) return false;
  for (let r = 1; r < far; r++) if (!hullFits(b, v, D, v.x + c * r, v.y + s * r, h, null)) return false;
  return true;
}
// Wedged between two walls: how far must we roll, and which way, before the hull can swing round?
function roomToTurn(b, v, D, want) {
  const c = Math.cos(v.heading), s = Math.sin(v.heading), off = angleDiff(v.heading, want), n = Math.ceil(Math.abs(off) / 0.3), open = { 1: true, '-1': true };
  for (let far = 1; far <= 10; far++) for (const dir of [-1, 1]) {
    if (!open[dir]) continue; const x = v.x + c * far * dir, y = v.y + s * far * dir;
    if (!hullFits(b, v, D, x, y, v.heading, null)) { open[dir] = false; continue; }
    let ok = true; for (let i = 1; i <= n && ok; i++) ok = hullFits(b, v, D, x, y, v.heading + off * i / n, null);
    if (ok) return { dir, far };
  }
  return null;
}
function replan(b, sq, v, around = null) {
  const e = v.final || sq.order; if (!v.path || b.budget.paths <= 0) return;
  b.budget.paths--; if (v.give && v.give.parked) { const r = roomFor(b, v, b.vehicle(v.give.to), false, (x, y) => !exposed(b, v, sq.def.vehicle, x, y)); if (r) { v.path = r.way; v.pi = 0; } return; } // he only makes room: another place, and not home yet
  const way = vehiclePath(b, sq, v, e.x, e.y, sq.order.type === 'retreat', around);
  if (way) { v.path = way; v.pi = 0; v.give = null; drawn(sq, way); }
}
// The line on the plan. Who only makes room, or goes back to his place after that, was not sent anywhere.
const drawn = (sq, way) => { if (!sq.order.done && !sq.settled) sq.order.path = way.map(p => ({ x: p.x, y: p.y })); };
// Does this one stand there for good, as far as anybody can tell? Not who is on his way, or gets ready to go.
const stays = (b, u) => { const q = b.squad(u.squadId); return u.state !== 'ok' || !(u.path || u.unstick || u.give || u.evade || Math.abs(u.speed) > 0.3 || (q.needPlan && !q.waiting)); };
// Somebody is parked on the place he was sent to: then he stops beside it, as near as there is room. Who only drives past does not count, nor an empty car that he pushes away, nor an enemy whom nobody has seen.
function stopBeside(b, sq, v, D) {
  const f = v.final, h = dist(v.x, v.y, f.x, f.y) > 4 ? angleTo(v.x, v.y, f.x, f.y) : v.heading, E = { len: D.len + 1, wid: D.wid + 0.7 }, near = b.vehicles.filter(u => u !== v && !u.gone && u.state !== 'destroyed' && dist(u.x, u.y, f.x, f.y) < 45 && stays(b, u) && !(u.state === 'abandoned' && moves(D, b.squad(u.squadId).def.vehicle)) && (u.side === v.side || b.visible[v.side].has(u.id)));
  const on = (x, y) => near.find(u => overlap(E, x, y, h, u, b.squad(u.squadId).def.vehicle) > 0), taken = (x, y) => !!on(x, y), who = on(f.x, f.y); if (!who || b.budget.paths <= 0) return;
  b.budget.paths--; const way = wayOut(b.map, f.x, f.y, (x, y) => !taken(x, y), { mode: 'veh', width: D.wid, max: 30 }), p = way && way[way.length - 1]; v.beside = who.side === v.side;
  if (!p || (dist(v.x, v.y, f.x, f.y) < dist(p.x, p.y, f.x, f.y) + 1 && !taken(v.x, v.y))) { v.path = null; return; }
  v.final = p; replan(b, sq, v);
}
// One of ours who stands there with nothing to do: his order is done, or he is on Defend or Ambush, he does not shoot, nobody shoots at him, and no enemy we know of can hurt him there.
const PARKED = new Set(['defend', 'ambush']), LIGHT = new Set(['infantry', 'mg', 'sniper']), FEW = 45; // metres he goes to get out of the way
function parked(b, u) {
  const q = b.squad(u.squadId), o = q.order, now = b.time; if (u.state !== 'ok' || !q.active || q.broken || q.dismounted || q.waiting || q.needPlan || q.queue.length || q.serving || q.filling > 0 || u.path || u.unstick || u.evade || (u.give && !u.give.parked) || Math.abs(u.speed) > 0.3 || u.fixed > now || !(o.done || (q.settled && PARKED.has(o.type)))) return false;
  if (u.targetId || u.firingUntil > now - 5 || q.contactUntil > now) return false; if (now - u.openAt >= 1) { u.openAt = now; u.open = exposed(b, u, q.def.vehicle, u.x, u.y); } return !u.open; // looked at once a second, sight lines are not cheap
}
// Does an enemy we know of look at this place who can hurt this hull? Whoever is close counts without a look.
const exposed = (b, v, D, x, y) => b.sides[v.side].contacts.some(c => { if (c.confidence < 0.2) return false; const d = dist(x, y, c.x, c.y); return d < 35 || (d < (D.tracked && LIGHT.has(c.kind) ? 60 : 170) && b.map.los(c.x, c.y, x, y) > 0.1); });
// He stands in the way of this one, who goes round him when that is hardly further. Otherwise he rolls a few metres aside, and further than that when there is no other way at all. Who was on Defend or
// Ambush goes back to his place after that. When more of them stand in a row the last one goes first. Twice in a short time, and then he stays where he is for a while. Who only goes back to his own place asks nobody who just did the same, or the two would dance round each other for ever.
function askParked(b, v, u) {
  if (v.askAt > b.time || b.budget.paths < 4 || u.side !== v.side || !parked(b, u) || (b.squad(v.squadId).settled && u.asked && b.time - u.asked.at < 90)) return; v.askAt = b.time + 3; const sq = b.squad(v.squadId), D = sq.def.vehicle, e = v.final || sq.order, hull = w => b.squad(w.squadId).def.vehicle;
  if (overlap(D, e.x, e.y, u.heading, u, hull(u)) > 0) return; b.budget.paths--; const left = v.path.slice(v.pi), way = vehiclePath(b, sq, v, e.x, e.y, sq.order.type === 'retreat', null, true), shut = !way || through(D, v, way, u, hull(u));
  if (!shut && wayLength(v, way) < wayLength(v, left) + 12 && !(v.went && v.went.id === u.id && b.time - v.went.at < 20)) { v.went = { id: u.id, at: b.time }; v.path = way; v.pi = 0; v.waited = 0; drawn(sq, way); return; } // once, and when he stands before him again there is no room after all
  const row = b.vehicles.filter(w => w === u || (w !== v && w.side === v.side && dist(w.x, w.y, v.x, v.y) < 70 && dist(w.x, w.y, e.x, e.y) > 4 && parked(b, w) && through(D, v, left, w, hull(w)))).sort((p, q) => dist2(q.x, q.y, v.x, v.y) - dist2(p.x, p.y, v.x, v.y)).slice(-3).filter((w, k, l) => !l.slice(k).some((z, i) => l[k + i + 1] && dist(z.x, z.y, l[k + i + 1].x, l[k + i + 1].y) > 24)); // a row, not somebody further on
  const old = row.map(w => [w.give, w.final]), busy = row.find(w => w.asked && b.time - w.asked.at < 40 && w.asked.n > 1); if (busy) { busy.fixed = b.time + 30; return; }
  const place = (w, k, deep) => { // where he goes, or false
    const W = hull(w), safe = (x, y) => !exposed(b, w, W, x, y); b.budget.paths--; let r = roomFor(b, w, v, false, safe, deep, true) || roomFor(b, w, v, false, safe); if (r && r.far < 1) r = roomFor(b, w, v, false, safe, 4, true); if (!r || r.far > (shut ? 100 : FEW) || r.way.some(p => exposed(b, w, W, p.x, p.y))) return false;
    w.path = r.way; w.pi = 0; if (!w.give) w.final = { x: w.x, y: w.y }; w.give = { to: v.id, until: b.time + 60, more: false, poor: 0, parked: true, post: !b.squad(w.squadId).order.done, after: k + 1 < row.length ? row[k + 1].id : null }; return true;
  }, undo = () => row.forEach((w, k) => { w.path = null; [w.give, w.final] = old[k]; });
  if (!row.every((w, k) => place(w, k, row.slice(k + 1).reduce((m, z) => m + hull(z).len + 1, 0)))) { undo(); u.fixed = b.time + 30; return; } // the last one drives in further, or the next one finds him in the only gap
  for (const w of row) { w.asked = { at: b.time, n: w.asked && b.time - w.asked.at < 40 ? w.asked.n + 1 : 1, left: wayLength(w, w.path), to: w.path[w.path.length - 1] }; w.unstick = null; w.waited = 0; w.stuckN = 0; }
  v.waited = 0; v.unstick = null; v.lets = { by: u.id, until: b.time + 20, asked: b.time };
}
// Whoever was asked may be wedged himself, or have my nose in his way. When nobody of them gets nearer to where he makes room, and rocking to and fro does not count, I back off once, and when that does not help either I ask no more: another way, or we say that this is as far as it goes.
const WEDGED = 4;
function noRoom(b, v) {
  const l = v.lets, sq = b.squad(v.squadId), D = sq.def.vehicle, row = b.vehicles.filter(w => w.give && w.give.parked && w.give.to === v.id && w.asked), left = w => (w.path ? wayLength(w, w.path, w.pi) : 0), on = row.filter(w => left(w) < w.asked.left - 1);
  if (on.length || !row.length) { for (const w of on) w.asked.left = left(w); l.asked = b.time; return true; }
  const w = b.vehicle(l.by), c = Math.cos(v.heading), s = Math.sin(v.heading), dir = (w.x - v.x) * c + (w.y - v.y) * s > 0 ? -1 : 1, x = v.x + c * dir * 2, y = v.y + s * dir * 2;
  if (!l.backed && !against(b, v, D, x, y, v.heading) && hullFits(b, v, D, x, y, v.heading, null)) { const t = 0.5 + 3.5 / (D.speed * 0.3); l.backed = true; l.asked = b.time + t; l.until = Math.max(l.until, l.asked + WEDGED + 1); v.unstick = { until: b.time + t, dir }; for (const z of row) if (z.path) { replan(b, b.squad(z.squadId), z); z.asked.left = left(z); z.asked.to = z.path[z.path.length - 1]; } return true; } // and they look for a place once more, somebody they did not know of may stand in that one
  noUse(b, sq, v, D, w, row); return true;
}
function noUse(b, sq, v, D, w, row) {
  for (const z of row) { z.path = null; z.unstick = null; z.fixed = b.time + 60; if (!z.final || dist(z.x, z.y, z.final.x, z.final.y) < 3) z.give = z.final = null; } // too little to go back for
  v.lets = null; if (sq.order.type === 'retreat') return; if (v.final && dist(v.x, v.y, v.final.x, v.final.y) < 12) { v.path = null; v.beside = true; return; }
  replan(b, sq, v); if (inWay(b, v, D, w)) giveUp(b, sq, v);
}
const inWay = (b, v, D, w) => !!v.path && through({ len: D.len, wid: D.wid - 0.5 }, v, v.path.slice(v.pi), w, b.squad(w.squadId).def.vehicle); // no matter how carefully he drives
// He stands aside already, for somebody else, and in the way of this one: a bit further then.
function moreAside(b, v, u) {
  if (v.askAt > b.time || b.budget.paths <= 0 || u.side !== v.side) return; v.askAt = b.time + 3; b.budget.paths--; const r = roomFor(b, u, v, u.give.more); if (!r || r.way.length < 1 || r.far < 1) return;
  u.path = r.way; u.pi = 0; u.unstick = null; u.waited = 0; u.give.to = v.id; u.give.told = false; u.give.until = b.time + 60; v.waited = 0; v.lets = { by: u.id, until: b.time + 20 };
}
const wayLength = (v, way, from = 0) => { let x = v.x, y = v.y, far = 0; for (let i = from; i < way.length; i++) { far += dist(x, y, way[i].x, way[i].y); x = way[i].x; y = way[i].y; } return far; };
function through(D, v, way, u, U) { const E = { len: D.len, wid: D.wid + 0.5 }; let x = v.x, y = v.y, gone = 0; for (const p of way) { const d = dist(x, y, p.x, p.y), h = angleTo(x, y, p.x, p.y); for (let r = 0; r < d; r += 1) if (gone + r > 3 && overlap(E, x + (p.x - x) * r / d, y + (p.y - y) * r / d, h, u, U) > 0) return true; gone += d; x = p.x; y = p.y; } return false; }
// Nobody drives there any more: back to his place, when he had one to keep. It may be taken by now, then he stops beside it.
function backHome(b, sq, v, D) {
  const g = v.give, f = v.final; if (!g.post) { v.give = v.final = null; return; } if ((b.tick + b.vehicles.indexOf(v)) % 10 || b.budget.paths <= 0) return;
  b.budget.paths--; const way = vehiclePath(b, sq, v, f.x, f.y), next = g.after && b.vehicle(g.after), line = way && [v, ...way], on = b.time < g.until ? b.vehicles.filter(z => z !== v && !z.gone && z.state === 'ok' && z.path && z.side === v.side && dist(z.x, z.y, v.x, v.y) < 80) : [];
  if (b.time < g.until && next && next.state === 'ok' && (next.path || next.give) && b.squad(next.squadId).settled) return; // his place lies behind mine, so he goes first
  if (line && on.some(z => { const Z = b.squad(z.squadId).def.vehicle, lane = laneOf(z, Z, 1, 70, true), r = (Z.wid + D.wid) / 2 + 0.8; return offLane(lane, f.x, f.y).d < (Z.wid + D.len) / 2 + 0.5 || line.some((p, i) => i && [0.25, 0.5, 0.75, 1].some(k => offLane(lane, line[i - 1].x + (p.x - line[i - 1].x) * k, line[i - 1].y + (p.y - line[i - 1].y) * k).d < r)); })) return;
  v.give = null; if (way) { v.path = way; v.pi = 0; }
}
// Two who want through the same street from both sides. One of them backs out of it, or goes to the side where the other can get past: whoever is there soonest. Who already does that for somebody goes first now.
function makeWay(b, v, u) {
  if (v.roomAt > b.time || b.budget.paths < 2 || (v.give && u.give) || v.lets || u.lets) return; b.budget.paths -= 2;
  const again = v.round && v.round.id === u.id && b.time - v.round.at < 40; const goes = first(b, v), comes = first(b, u), more = inStreet(b, v) && b.vehicles.some(w => w !== v && w !== u && w.path && w.side === v.side && dist(w.x, w.y, (v.x + u.x) / 2, (v.y + u.y) / 2) < 30); if (!v.give && !u.give && !again && !more) { v.round = { id: u.id, at: b.time }; u.round = { id: v.id, at: b.time }; if (!roundHim(b, v, u)) roundHim(b, u, v); return; } // once, and when that does not work one of them makes room. In the next step, these searches are not cheap
  const own = v.give ? null : roomFor(b, v, u, more), his = u.give ? null : roomFor(b, u, v, more); v.roomAt = u.roomAt = b.time + 5; if (!own && !his) return;
  const w = !his || (own && own.far + goes <= his.far + comes) ? v : u, r = w === v ? own : his; w.path = r.way; w.pi = 0; w.unstick = null; w.waited = 0; w.give = { to: w === v ? u.id : v.id, until: b.time + 60, more, poor: 0 };
  const o = w === v ? u : v; o.waited = 0; o.unstick = null; if (!o.give) o.lets = { by: w.id, until: b.time + 30 }; // he keeps his distance until the other stands where he wants to stand
}
// Does somebody close by make room already for one who drives the same way? Then this one goes first as well, or in a broad street two pairs each decide something else.
const first = (b, v) => (b.vehicles.some(w => { const z = w.give && b.vehicle(w.give.to); return z && z.side === v.side && dist(v.x, v.y, z.x, z.y) < 60 && Math.cos(v.heading - z.heading) > 0.5; }) ? 60 : 0);
// Is there room to drive round him? Then he backs off a little and swings out, and the other one waits until he is past.
function roundHim(b, v, u) {
  const sq = b.squad(v.squadId), D = sq.def.vehicle, U = b.squad(u.squadId).def.vehicle, e = v.final || sq.order, way = vehiclePath(b, sq, v, e.x, e.y, sq.order.type === 'retreat'); if (!way) return false;
  const E = { len: D.len, wid: D.wid + 0.5 }; let x = v.x, y = v.y, gone = 0, far = 0; for (const p of v.path) { far += dist(x, y, p.x, p.y); x = p.x; y = p.y; } x = v.x; y = v.y;
  for (const p of way) { const d = dist(x, y, p.x, p.y), h = angleTo(x, y, p.x, p.y); for (let r = 0; r < d; r += 1) if (gone + r > 3 && gone + r < 40 && overlap(E, x + (p.x - x) * r / d, y + (p.y - y) * r / d, h, u, U) > 0) return false; gone += d; x = p.x; y = p.y; }
  const dir = Math.abs(angleDiff(v.heading, angleTo(v.x, v.y, u.x, u.y))) < 1.57 ? -1 : 1, bx = v.x + Math.cos(v.heading) * dir * 1.5, by = v.y + Math.sin(v.heading) * dir * 1.5; if (gone > far + 25 || against(b, v, D, bx, by, v.heading)) return false; // with a third one right behind him he cannot back off and swing out
  v.path = way; v.pi = 0; v.waited = u.waited = 0; sq.order.path = way.map(p => ({ x: p.x, y: p.y })); u.unstick = null; u.lets = { by: v.id, until: b.time + 14, round: true };
  v.unstick = { until: b.time + (D.tracked ? 1.6 : 2.8), dir, swing: true }; v.roomAt = u.roomAt = b.time + 8; return true;
}
// Houses on both sides, and no room to swing out for three.
function inStreet(b, v) { const c = Math.cos(v.heading), s = Math.sin(v.heading); let free = 0; for (const e of [1, -1]) for (let r = 0.5; r < 8 && b.map.drivable(v.x - s * r * e, v.y + c * r * e); r += 1) free++; return free < 13; }
function roomFor(b, v, u, more, safe = null, deep = 0, wide = false) { // deep: that much further from the lane, and not beside it in the same street. more: in a street, and others are coming as well, so out of it altogether
  const sq = b.squad(v.squadId), D = sq.def.vehicle, U = b.squad(u.squadId).def.vehicle, map = b.map, rest = [], queue = [], lanes = [], keep = w => { const W = b.squad(w.squadId).def.vehicle, l = laneOf(w, W, 1, 90, true); lanes.push([l, W]); for (let i = 1; i < l.length - 1; i++) { const a = angleTo(l[i - 1].x, l[i - 1].y, l[i].x, l[i].y); if (Math.abs(angleDiff(a, angleTo(l[i].x, l[i].y, l[i + 1].x, l[i + 1].y))) > 0.4) lanes.push([[l[i], { x: l[i].x + Math.cos(a) * W.len, y: l[i].y + Math.sin(a) * W.len }], W]); } }; keep(u); // his lane, and at every corner a bit further straight on: a long hull comes out of a street before it turns
  const inHullOf = (w, x, y) => { const W = b.squad(w.squadId).def.vehicle, c = Math.cos(w.heading), s = Math.sin(w.heading), dx = x - w.x, dy = y - w.y; return Math.abs(dx * c + dy * s) < W.len / 2 + D.wid / 2 && Math.abs(dy * c - dx * s) < W.wid / 2 + D.wid / 2; };
  const hand = byHand(b.squad(u.squadId).order); for (const w of b.vehicles) if (w !== v && !w.gone && w.state !== 'destroyed' && dist(w.x, w.y, v.x, v.y) < 90 && (!hand || knows(b, v.side, w))) { // the place he picks gives nobody away
    const comes = more && w !== u && w.path && !w.give && w.side === v.side && Math.cos(w.heading - v.heading) < -0.3; if (comes) keep(w); (w === u || comes || stays(b, w) || (w.give && !w.path) ? rest : queue).push(w); // whoever comes behind him has to get past as well
  }
  if (u.give) keep(b.vehicle(u.give.to)); if (wide) for (const w of b.vehicles) if (w !== v && w !== u && w.path && !w.give && w.side === v.side && dist(w.x, w.y, v.x, v.y) < 50) keep(w); // not out of the way of one and into the way of the next
  const ends = b.vehicles.filter(w => w !== v && w.side === v.side && w.give && w.path).map(w => ({ ...w.path[w.path.length - 1], r: (b.squad(w.squadId).def.vehicle.len + D.len) / 2 }));
  const near = dist(v.x, v.y, u.x, u.y) - 0.5, solid = (x, y) => dist2(x, y, u.x, u.y) < near * near || rest.some(w => inHullOf(w, x, y)) || (wide && ends.some(p => dist2(p.x, p.y, x, y) < 9)) ? FAR : queue.some(w => inHullOf(w, x, y)) ? 5 : 0; // whoever stands in line behind him can go back as well
  const poor = v.shun && v.shun.until > b.time ? v.shun : null, free = (x, y) => !ends.some(p => dist2(p.x, p.y, x, y) < p.r * p.r) && !(poor && dist2(x, y, poor.x, poor.y) < poor.r * poor.r) && lanes.every(([l, W]) => { const { d, a } = offLane(l, x, y); return d > (D.len + W.wid) / 2 + 1.1 + deep || (!deep && !more && !u.give && passes(b, v, D, u, U, x, y, a)); }) && !rest.some(w => dist2(w.x, w.y, x, y) < 25 && vehicleAt(b, x, y, D.wid / 2, v)) && (!safe || safe(x, y)); // out of the lane with his whole length, however he stands, or beside it in a street that is wide enough for both
  const way = wayOut(map, v.x, v.y, free, { mode: 'veh', width: D.wid, plough: D.tracked, avoid: solid, max: 120 + (more ? 50 * queue.length : 0) }); if (!way) return null;
  const line = [v, ...way]; let far = sq.order.type === 'retreat' ? 30 : 0; for (let i = 1; i < line.length; i++) far += dist(line[i - 1].x, line[i - 1].y, line[i].x, line[i].y); return { way, far: far + 25 * queue.filter(w => offLane(line, w.x, w.y).d < 3).length }; // whoever has others behind him stays, they would all have to go back
}
// With him standing there at the side of the street, can the other one drive past?
function passes(b, v, D, u, U, x, y, h) {
  const c = Math.cos(h), s = Math.sin(h), dx = x - v.x, dy = y - v.y, map = b.map; if (dist(x, y, u.x, u.y) < (D.len + U.len) / 2 + 9 || Math.abs(dx * c + dy * s) < Math.abs(dy * c - dx * s) * 5) return false; // he needs a few metres to get to the side, and the other one to swing out
  const on = (u.x - x) * c + (u.y - y) * s > 0 ? 1 : -1, open = (e, wide, far = 8) => { for (let l = -8; l <= far; l += 2) for (let r = wide; r > 0; r -= 0.9) { const px = x + c * l * on - s * r * e, py = y + s * l * on + c * r * e; if (map.inside(px, py) && !map.drivable(px, py)) return false; } return true; };
  return open(1, D.wid / 2) && open(-1, D.wid / 2) && (open(1, D.wid / 2 + U.wid + 1.8, U.len + 10) || open(-1, D.wid / 2 + U.wid + 1.8, U.len + 10)); // and room to swing out on the side he comes from
}
// The other one is making room, or drives round him: true as long as he is still at it and near the way this one wants to go. Who drives round me and gets no nearer for a while is not coming, so I go on.
function letsGo(b, v) { const l = v.lets, w = b.vehicle(l.by); if (l.asked && b.time - l.asked > WEDGED) return noRoom(b, v); if (l.round) { const d = dist(v.x, v.y, w.x, w.y); if (!(d > l.d - 0.5)) { l.d = d; l.at = b.time; } else if (b.time - l.at > 5) { v.lets = null; return false; } } const near = w.path && b.time < l.until && dist(v.x, v.y, w.x, w.y) < 25; if (near && (l.round ? (w.x - v.x) * Math.cos(v.heading) + (w.y - v.y) * Math.sin(v.heading) > -3 && offLane(laneOf(v, b.squad(v.squadId).def.vehicle, 1, 30, true), w.x, w.y).d < 7 : w.give && w.give.to === v.id && !(w.give.parked && offLane(laneOf(v, b.squad(v.squadId).def.vehicle, 1, 30, true), w.x, w.y).d > (b.squad(v.squadId).def.vehicle.wid + b.squad(w.squadId).def.vehicle.len) / 2 + 0.6))) return true; const D = b.squad(v.squadId).def.vehicle; if (l.asked && w.give && w.give.parked && !w.path && w.final && dist(w.x, w.y, w.asked.to.x, w.asked.to.y) > 1.2 && inWay(b, v, D, w)) { noUse(b, b.squad(v.squadId), v, D, w, [w]); return !v.path; } v.lets = null; return false; } // a parked one is out of the way before he has finished
// He stands aside. When the other is past, and whoever comes behind that one, he goes on to where he was sent.
function madeWay(b, sq, v, D) {
  const g = v.give; if (!v.final) { v.give = null; return; } if (g.parked) return backHome(b, sq, v, D); const on = angleTo(v.x, v.y, v.final.x, v.final.y);
  const u = b.time < g.until && b.vehicles.find(z => { if (z === v || z.gone || z.state !== 'ok' || !z.path || z.side !== v.side || (z.give && z.id !== g.to) || dist(z.x, z.y, v.x, v.y) > 90) return false; const Z = b.squad(z.squadId).def.vehicle, { d, a } = offLane(laneOf(z, Z, 1, 90, true), v.x, v.y); return d < (Z.len + D.len) / 2 + 0.5 && (z.id === g.to || (g.more && Math.cos(a - on) < 0.3)); });
  if (u) { if (!g.told && !v.speed) { g.told = true; replan(b, b.squad(u.squadId), u); } return; } // he looks for the way past
  if (b.budget.paths <= 0) return; b.budget.paths--; v.give = null; const way = vehiclePath(b, sq, v, v.final.x, v.final.y, sq.order.type === 'retreat'); if (way) { v.path = way; v.pi = 0; sq.order.path = way.map(p => ({ x: p.x, y: p.y })); }
}
function giveUp(b, sq, v) {
  v.path = null; v.unstick = null; v.give = null; v.stuckN = 0; // he gets his full size back as soon as there is room for it
  if (!sq.order.done && sq.order.type !== 'retreat' && sq.order.type !== 'smoke') b.radio(sq, 'stuckveh', [`we cannot get the vehicle through to ${placeName(b, sq.order.x, sq.order.y)}`, 'this is too narrow for us, we are stopping here'], 'warn', seldom(b, sq, sq.order));
}
// The way ends well before the place he was sent to: a house, a wall, a gap that has been closed. Without a word that is a vehicle that stops for no reason. Whoever drives on in a moment says nothing.
const SHORT = 6; // metres, and twice that for a place in a line: nobody pointed at that one
const toldNoWay = (sq, o) => sq.said.noway >= (o.startedAt || 0); // they said so when they set off
// The same place again gets no second answer at once, another place does.
function seldom(b, sq, o) { if (o.by === 'ai') return { every: 90 }; const p = sq.shortOf; sq.shortOf = { x: o.x, y: o.y }; return { every: p && dist(p.x, p.y, o.x, o.y) > SHORT ? Math.min(20, b.time - (o.startedAt || 0)) : 20, force: true }; }
const stood = v => !!v.left && dist(v.x, v.y, v.left.x, v.left.y) < 1; // who has not moved at all says so again after 8 s, and also when it was only a few metres: nothing else shows that the click was heard
function stoppedShort(b, sq, v, o) {
  if (v.state !== 'ok' || sq.queue.length || sq.settled) return;
  if (o.type === 'retreat') { sq.shutAt = b.time; if (!toldNoWay(sq, o)) noWayOut(b, sq, o); return; }
  if (!v.final || !(ADVANCES.has(o.type) || o.type === 'defend' || o.type === 'ambush') || o.type === 'smoke' || dist(v.x, v.y, o.x, o.y) <= (stood(v) ? 4 : SHORT * (o.line ? 2 : 1))) return;
  const often = { ...seldom(b, sq, o), ...(stood(v) && byHand(o) ? { every: 8 } : null) }; v.final = null;
  if (v.beside) b.radio(sq, 'beside', [`there is a vehicle at ${placeName(b, o.x, o.y)} already, we stop beside it`, `no room left at ${placeName(b, o.x, o.y)}, we stop next to it`], 'info', often);
  else b.radio(sq, 'stuckveh', [`we cannot get the vehicle any closer to ${placeName(b, o.x, o.y)}`, `the way ends here, we cannot drive on to ${placeName(b, o.x, o.y)}`], 'warn', often);
}
// The same for people on foot: a wall that was not there when they set off, or a gap that is closed by now.
// True when they set off once more: there is a way, they only lost it. Once, and not when a parked hull fills the way.
function teamShort(b, sq, men, o) {
  const end = sq.route && sq.route[sq.route.length - 1], shut = !end || !reachable(b.map, men[0].x, men[0].y, end.x, end.y);
  if (o.type === 'retreat') { if (shut || dist(end.x, end.y, o.x, o.y) > 7) { sq.shutAt = b.time; if (!toldNoWay(sq, o)) noWayOut(b, sq, o); } return false; } // whoever gets out is gone by now
  if (!end || sq.queue.length || sq.settled || !(ADVANCES.has(o.type) || o.type === 'defend' || o.type === 'ambush') || o.type === 'smoke' || toldNoWay(sq, o) || men.some(m => dist(m.x, m.y, end.x, end.y) <= SHORT * 2 + (ADVANCES.has(o.type) ? 0 : 4))) return false; // the man who came nearest counts: some of them lie wounded far behind, and who takes up positions stands up to 13 m from the spot
  if (!shut && !o.again && o.by !== 'ai' && ADVANCES.has(o.type) && !men.some(m => { const u = vehicleAt(b, m.x, m.y, 3); return u && stays(b, u); })) { o.again = true; sq.needPlan = true; return true; }
  b.radio(sq, 'noway', [`we cannot get any closer to ${placeName(b, o.x, o.y)}, we are staying here`, `the way to ${placeName(b, o.x, o.y)} is closed, we are staying here`], 'warn', { x: o.x, y: o.y, ...seldom(b, sq, o) }); return false;
}
function noWayOut(b, sq, o) { b.radio(sq, 'noout', b.sides[sq.side].withdrawing && sq.vehicleId && !sq.dismounted ? ['there is no way out from here for the vehicle'] : ['our way out is closed, we are staying here', `we cannot get out from ${placeName(b, sq.x, sq.y)}, we are staying here`], 'warn', { every: 40, force: true }); }
function driveOff(b, sq, v) {
  for (const id of sq.soldierIds) { const s = b.soldier(id); if (onField(s) && s.crew) { s.state = 'gone'; s.targetId = null; } }
  v.gone = true; v.path = null; v.speed = 0; v.targetId = null; v.x = -60; v.y = -60; // parked off the map, nothing can see it there
}
// Enemies on foot get out of the way of a moving hull, or they do not.
function runOver(b, v, D) {
  if (Math.abs(v.speed) < 2.5) return;
  const c = Math.cos(v.heading), s = Math.sin(v.heading);
  for (const m of b.soldiers) {
    if (m.crew || m.side === v.side || !onField(m)) continue;
    const dx = m.x - v.x, dy = m.y - v.y, lx = dx * c + dy * s, ly = -dx * s + dy * c;
    if (Math.abs(lx) > D.len / 2 || Math.abs(ly) > D.wid / 2 || m.runAt > b.time) continue;
    m.runAt = b.time + 1.5;
    if (b.rng.chance(m.state === 'pinned' ? 0.5 : 0.2)) b.runDown.push({ id: m.id, by: v.id });
  }
}

// Has the other side seen this empty hull or wreck? It was in sight when it was hit, or one of their teams comes to where it can be seen. After that it is on their map for good.
function foundHull(b, v) {
  const foe = v.side === 'blue' ? 'red' : 'blue'; if (b.visible[foe].has(v.id)) return true;
  return b.squads.some(q => q.side === foe && q.active && dist2(q.x, q.y, v.x, v.y) < 150 * 150 && b.map.los(q.x, q.y, v.x, v.y) > 0.1);
}

// ---- The step -------------------------------------------------------------------------------------------

export function stepMovement(b, dt) {
  b.budget = { plans: PLANS_PER_TICK, paths: PATHS_PER_TICK, cover: COVER_PER_TICK };
  const n = b.squads.length;
  // Start with a different squad each tick, so that nobody always waits for the others.
  for (let i = 0; i < n; i++) {
    const k = (i + b.tick) % n, sq = b.squads[k]; if (!sq.active) continue;
    if (sq.contactUntil > b.time) { if (!sq.inContact) { sq.inContact = true; sq.contactSince = b.time; } } else sq.inContact = false;
    if (!sq.threat || (b.tick + k) % 8 === 0) { // by his own number and not by his turn: with an even number of squads half of them never looked again, and turned their backs to who came later
      if (told(sq)) { const t = inSight(b, sq); if (t) sq.threat = t; else if (!sq.threat || !(sq.threat.until > b.time)) sq.threat = ahead(sq); }
      else { const t = threatFor(b, sq); if (t.real || !sq.threat || sq.threat.real) sq.threat = t; }
    }
    stepOrder(b, sq);
  }
  for (const s of b.soldiers) {
    if (s.crew || !onField(s)) continue;
    const sq = b.squad(s.squadId); if (leaving(b, s, sq)) continue;
    if (stairs(b, s, sq, dt, (m, dmg) => hurt(b, m, dmg, { x: m.x, y: m.y, weapon: null, squadId: null, shooterId: null, side: null }))) { s.moving = false; s.running = false; s.stance = 'crouch'; continue; } // on the way down
    moveSoldier(b, s, sq, dt);
  }
  for (const v of b.vehicles) moveVehicle(b, v, b.squad(v.squadId), dt);
  if (b.tick % 10 === 0) for (const v of b.vehicles) if (!v.known && !v.gone && !crewed(v)) v.known = foundHull(b, v);
  separate(b, dt);
  for (const sq of b.squads) if (sq.active) centre(b, sq);
}

export function centre(b, sq) {
  const v = sq.vehicleId && b.vehicle(sq.vehicleId);
  if (v && crewed(v) && !sq.dismounted) {
    sq.x = v.x; sq.y = v.y; sq.facing = v.heading; sq.size = 1;
    for (const id of sq.soldierIds) { const s = b.soldier(id); if (s.crew) { s.x = v.x; s.y = v.y; s.facing = v.turret; s.cover = 0.9; } }
    return;
  }
  let x = 0, y = 0, n = 0, run = null;
  for (const id of sq.soldierIds) { const s = b.soldier(id); if (!onField(s)) continue; x += s.x; y += s.y; n++; if (s.moving && s.running) run = s; }
  if (!n) return;
  sq.x = x / n; sq.y = y / n; sq.size = n;
  // Settled, a squad faces what it covers, not whatever its leader happens to look at.
  const lead = b.soldier(sq.leaderId); if (sq.settled && sq.threat && b.phase === 'live') sq.facing = facingOf(sq); else if (lead && onField(lead)) sq.facing = lead.facing;
  // Boots on the ground can be heard.
  if (run && b.time >= sq.noiseAt) { sq.noiseAt = b.time + RUN_NOISE; noteSound(b, { x: run.x, y: run.y, side: sq.side, radius: 24 + n * 2, weapon: null }); }
}

// An anti-tank hit makes a crew back away from where it came from, unless somebody is already doing so.
export function backAway(b, v, from) {
  const sq = b.squad(v.squadId);
  if (v.state !== 'ok' || (v.evade && v.evade.until > b.time) || sq.order.type === 'retreat') return;
  v.evade = { x: from.x, y: from.y, until: b.time + 4.5 }; v.unstick = null;
  b.radio(sq, 'evade', [`taking hits, ${fireText(b, from)}, backing off`, `${fireText(b, from)}, reversing`], 'warn', { x: from.x, y: from.y, every: 12, force: true });
}
