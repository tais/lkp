// Getting there: routes, cover, formations, and vehicles that need room to turn.
import { hurt } from './combat.js';
import { losTo, stairs, stopTo, upOf } from './height.js';
import { clamp, hyp, dist, dist2, angleTo, angleDiff, turnToward } from '../core/math.js';
import { T, TILES } from '../data/tiles.js';
import { findPath, nearestOpen, findCover, reachable } from './path.js';
import { noteSound } from './intel.js';
import { onField, placeName, fireText } from './morale.js';

const RUN = 2.05, CRAWL = 0.3, BOUND = 1.55;      // multiples of the walking speed
const BOUND_TIME = 4;                             // seconds one half of a team moves while the other half shoots
const PLANS_PER_TICK = 2, PATHS_PER_TICK = 6, COVER_PER_TICK = 3; // keeps a tick short when everybody wants something
const HOUSE = 10;                                 // a team in a house uses the windows this far from the spot it was sent to
const LOOK = 10;                                  // seconds a squad keeps watching where the enemy went out of sight, before it turns back
const ASIDE = 9;                                  // cover this close to a man's own spot is as good as the spot
export const EDGE_ANGLE = { west: 0, east: Math.PI, north: Math.PI / 2, south: -Math.PI / 2 }; // looking into the map

export const crewed = v => (v.state === 'ok' || v.state === 'immobile') && !v.gone;
export const menOf = (b, sq) => sq.soldierIds.map(id => b.soldier(id)).filter(onField);

// Easy going the whole way: no climbing over walls or through windows.
export function clearWalk(map, x0, y0, x1, y1, limit = 1.9) {
  return !map.trace(x0, y0, x1, y1, (tx, ty) => tx < 0 || ty < 0 || tx >= map.w || ty >= map.h || TILES[map.tiles[ty * map.w + tx]].inf > limit);
}

// ---- Where to stand ---------------------------------------------------------------------------

// Where does this squad expect trouble? Only what its own side believes, never the truth.
export function threatFor(b, sq, x = sq.x, y = sq.y, reach = 130) {
  const last = x === sq.x && y === sq.y && sq.threat ? sq.threat.id : null; let best = null, bs = 0; // with two enemies equally near they stick to the one they were watching
  for (const c of b.sides[sq.side].contacts) {
    if (c.confidence < 0.2) continue;
    const d = dist(x, y, c.x, c.y); if (d > reach) continue;
    const s = c.confidence * (c.visible ? 1.6 : 1) * (c.id === last ? 1.4 : 1) / (d + 12);
    if (s > bs) { bs = s; best = c; }
  }
  if (sq.cause && b.time - sq.cause.time < 12 && (!best || bs < 0.02)) return { x: sq.cause.x, y: sq.cause.y, real: true };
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
  const c = b.sides[sq.side].contacts.filter(k => k.visible && dist2(sq.x, sq.y, k.x, k.y) < 130 * 130).sort((p, q) => dist2(sq.x, sq.y, p.x, p.y) - dist2(sq.x, sq.y, q.x, q.y)).slice(0, 3);
  for (const k of c) for (const s of [men[0], men[(b.tick >> 3) % men.length]]) if (s && losTo(b.map, s, k.x, k.y) > 0.1) return at(k);
  return sq.cause && b.time - sq.cause.time < 12 ? at(sq.cause) : null;
}
// What the squad as a whole looks at.
export const facingOf = sq => (Number.isFinite(sq.order.facing) && !sq.threat.real ? sq.order.facing : angleTo(sq.x, sq.y, sq.threat.x, sq.threat.y));

export const inZone = (z, p) => p.x >= z.x && p.y >= z.y && p.x <= z.x + z.w && p.y <= z.y + z.h;

// n different places around x,y, the best cover first. Always returns n spots as long as there is ground to stand on.
// zone: nobody stands outside it.
export function pickSpots(b, sq, x, y, n, { radius = 7, threat = null, conceal = false, zone = null } = {}) {
  const map = b.map, taken = [], out = [], home = map.buildingAt(x, y); if (home >= 0) radius = Math.max(radius, HOUSE);
  const keep = radius + 5;
  const edge = zone && (x - keep < zone.x || y - keep < zone.y || x + keep > zone.x + zone.w || y + keep > zone.y + zone.h);
  for (const s of b.soldiers) {
    if (s.crew || (sq && s.squadId === sq.id) || !onField(s)) continue;
    const g = s.goal || s; if (Math.abs(g.x - x) < keep && Math.abs(g.y - y) < keep) taken.push({ x: g.x, y: g.y });
  }
  const free = (px, py, gap) => {
    if (edge && !inZone(zone, { x: px, y: py })) return false;
    for (const o of out) if (dist2(o.x, o.y, px, py) < gap * gap) return false;
    for (const o of taken) if (dist2(o.x, o.y, px, py) < gap * gap) return false;
    return !vehicleAt(b, px, py, 0.5);
  };
  // Sent to a house, they go into the house: windows and doors that look at the enemy first, then the other rooms.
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

export function vehicleAt(b, x, y, pad = 0, except = null) {
  for (const v of b.vehicles) {
    if (v === except || v.gone || v.state === 'destroyed') continue;
    const D = b.squad(v.squadId).def.vehicle, dx = x - v.x, dy = y - v.y;
    if (Math.abs(dx) + Math.abs(dy) > D.len + D.wid + pad * 2) continue;
    const c = Math.cos(v.heading), s = Math.sin(v.heading);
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
  const wall = map.inside(o.x, o.y) && map.tile(o.x, o.y) === T.WALL && men.some(s => s.charges > 0);
  if (wall && (o.type === 'move' || o.type === 'fire' || o.type === 'fast')) return planBreach(b, sq, o, men, from);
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
  const goal = o.type === 'retreat' ? { x: gx, y: gy } : nearestOpen(map, gx, gy, 'inf', 14) || { x: from.x, y: from.y };
  const near = dist(from.x, from.y, goal.x, goal.y) < 1.5;
  const route = near ? [{ x: from.x, y: from.y }] : findPath(map, from.x, from.y, goal.x, goal.y, { mode: 'inf', avoid: costOfFear(b, sq, o) });
  if (!route || !route.length) {
    b.radio(sq, 'noway', [`we cannot find a way to ${placeName(b, o.x, o.y)}`, `no way through to ${placeName(b, o.x, o.y)}`], 'warn', { x: o.x, y: o.y, every: 8, force: true });
    stay(b, sq, men); return false;
  }
  const end = route[route.length - 1];
  if (dist(end.x, end.y, goal.x, goal.y) > 7) {
    b.radio(sq, 'noway', [`we cannot reach ${placeName(b, o.x, o.y)}, going as far as we can`], 'warn', { x: o.x, y: o.y, every: 12, force: true });
  }
  o.path = route.map(p => ({ x: p.x, y: p.y })); sq.route = legs(from, route);

  if (o.type === 'retreat') { // everybody for himself, the edge is wide
    men.forEach((s, i) => { s.goal = { x: end.x, y: end.y }; s.slot = i; s.path = buildRoute(b, s, sq.route, end, (i % 2 ? 1 : -1) * (0.7 + i * 0.6)); s.pi = 0; });
    return true;
  }
  const threat = o.facing !== undefined && o.facing !== null
    ? { x: end.x + Math.cos(o.facing) * 60, y: end.y + Math.sin(o.facing) * 60 } : threatFor(b, sq, end.x, end.y);
  sq.threat = threat;
  assignSpots(b, sq, men, sq.route, pickSpots(b, sq, end.x, end.y, men.length, { radius: RADIUS[o.type] || 6, threat, conceal: o.type === 'ambush' }), end);
  return true;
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
  if (!spots.length) {
    if (blind.length === men.length) {
      sq.noShot = true;
      b.radio(sq, 'noshot', [`we have no line on ${placeName(b, o.x, o.y)} from here`, `cannot see ${placeName(b, o.x, o.y)} from where we are`], 'warn', { x: o.x, y: o.y, every: o.by === 'ai' ? 90 : 8, force: o.by !== 'ai' });
    }
    return blind.length < men.length;
  }
  blind.sort((p, q) => (q === gunner) - (p === gunner));
  for (const s of blind) {
    const c = spots.shift(); if (!c) break;
    s.goal = { x: c.x, y: c.y }; s.path = clearWalk(map, s.x, s.y, c.x, c.y) ? [{ x: c.x, y: c.y }] : findPath(map, s.x, s.y, c.x, c.y, { mode: 'inf', maxNodes: 4000 });
    s.pi = 0; s.startAt = b.time;
  }
  return true;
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
  v.path = null; v.pi = 0; v.unstick = null; v.stuck = 0; v.stuckN = 0; v.final = null; v.advance = null;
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

// Roads are cheaper by the tile table already. Other hulls, and walls a wheeled car should not climb, cost extra.
function vehiclePath(b, sq, v, x, y, retreat = false, around = null) {
  const map = b.map, D = sq.def.vehicle, blocks = [];
  for (const u of b.vehicles) {
    const U = b.squad(u.squadId).def.vehicle; if (u === v || u.gone || Math.abs(u.speed) >= 0.3 || (u.state === 'destroyed' && !U.tracked)) continue; // a burnt out car is on the map already
    blocks.push({ x: u.x, y: u.y, r: U.len / 2 + D.wid / 2 + 0.4, c: u.state !== 'ok' && moves(D, U) ? (U.tracked ? 8 : 3) : 25 });
  }
  if (around) v.shun = { ...around, until: b.time + 12 }; // remember it, or the next plan leads straight back here
  if (v.shun && v.shun.until > b.time) blocks.push(v.shun);
  const wheels = !D.tracked;
  const goal = retreat ? { x: clamp(x, 1, map.w - 1), y: clamp(y, 1, map.h - 1) } : nearestOpen(map, x, y, 'veh', 16, D.wid) || { x, y };
  const avoid = !wheels && !blocks.length ? null : (px, py) => {
    let c = 0;
    for (const k of blocks) if (Math.abs(px - k.x) < k.r && Math.abs(py - k.y) < k.r && dist2(px, py, k.x, k.y) < k.r * k.r) c += k.c || 25;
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
  if (v) there = !v.path && !v.unstick;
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
  if (v) stoppedShort(b, sq, v, o);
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
  // Judge by ground gained in a second, not by steps taken: a comrade or a parked hull may push a man back every time.
  if (b.tick % 10 !== s.beat || !s.path) return;
  const gained = dist(s.markX, s.markY, s.x, s.y); s.markX = s.x; s.markY = s.y;
  if (now - s.markAt > 1.5 || gained > Math.min(0.5, v * 0.2)) { s.stuck = 0; s.markAt = now; return; }
  s.markAt = now; s.stuck++; s.squeezeUntil = now + 1.3;
  const end = s.path[s.path.length - 1];
  if (dist(s.x, s.y, end.x, end.y) < 1.5) { const dash = s.dash; arrive(b, s); if (!dash) s.goal = { x: s.x, y: s.y }; } // somebody has my spot, this will do
  else if (s.stuck >= 2) unstickMan(b, s);
}
// A hull in the way: go round the nearest corner.
function skirt(b, s) {
  const w = s.path[s.pi], d = dist(s.x, s.y, w.x, w.y); if (d < 0.5) return;
  const k = Math.min(1.6, d) / d, v = vehicleAt(b, s.x + (w.x - s.x) * k, s.y + (w.y - s.y) * k, 0.3); if (!v || Math.abs(v.speed) > 3) return;
  const D = b.squad(v.squadId).def.vehicle, c = Math.cos(v.heading), n = Math.sin(v.heading), L = D.len / 2 + 0.8, W = D.wid / 2 + 0.8; let best = null, bd = Infinity;
  for (const [lx, ly] of [[L, W], [L, -W], [-L, W], [-L, -W]]) {
    const x = v.x + lx * c - ly * n, y = v.y + lx * n + ly * c; if (!b.map.walkable(x, y) || dist(s.x, s.y, x, y) < 0.7) continue;
    const through = vehicleAt(b, (s.x + x) / 2, (s.y + y) / 2, 0.1) ? 6 : 0, l = dist(s.x, s.y, x, y) + dist(x, y, w.x, w.y) + through; if (l < bd) { bd = l; best = { x, y }; }
  }
  if (!best) return;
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
  s.path = k >= 0 && !sq.settled ? buildRoute(b, s, route.slice(k), g, 0) : findPath(b.map, s.x, s.y, g.x, g.y, { mode: 'inf' });
  s.pi = 0;
}

const rest = (s, dt, k = 1) => { s.fatigue = Math.max(0, s.fatigue - 2.4 * k * dt); };

// Standing still: stance, facing, and better cover when this spot turns out to be a bad one.
function settle(b, s, sq, dt) {
  const now = b.time, map = b.map; s.moving = false; s.running = false; rest(s, dt);
  if (s.rejoin && s.suppression < 28 && s.state === 'ok') rejoin(b, s, sq);
  if (b.tick % 5 !== s.beat % 5) return;
  const threat = sq.threat, hot = sq.contactUntil > now || s.suppression > 15, type = sq.order.type;
  s.cover = map.cover(s.x, s.y, threat.x, threat.y);
  const indoors = map.buildingAt(s.x, s.y) >= 0;
  if (hot && s.cover < (indoors ? 0.3 : 0.4) && now > s.nextSeek && s.state === 'ok' && type !== 'fast' && !sq.task && b.budget.cover > 0) seekCover(b, s, sq, threat);
  if (!s.path && !s.targetId && sq.settled && !(s.nextPost > now) && s.state === 'ok' && s.suppression < 20 && !s.rejoin && !sq.task && b.budget.cover > 0 && indoors) takePost(b, s, sq, threat);
  const a = angleTo(s.x, s.y, threat.x, threat.y), fx = s.x + Math.cos(a) * 1.1, fy = s.y + Math.sin(a) * 1.1;
  const own = map.tile(s.x, s.y), front = map.def(fx, fy);
  const behind = front.low || map.tile(fx, fy) === T.WINDOW || map.tile(fx, fy) === T.BREACH || own === T.WINDOW || own === T.BREACH;
  if (type === 'sneak' || s.suppression > 48) s.stance = behind && s.suppression < 48 ? 'crouch' : 'prone';
  else if (behind) s.stance = 'crouch';
  else if (indoors) s.stance = hot ? 'crouch' : type === 'ambush' ? 'crouch' : 'stand';
  else s.stance = hot || type === 'ambush' || type === 'defend' ? 'prone' : 'crouch';
  if (!s.targetId) {
    // Eyes to the front, with each man covering his own bit.
    const face = (threat.real ? a : facingOf(sq)) + fan(b, s, sq) * (hot ? 0.12 : 0.42);
    s.facing = turnToward(s.facing, indoors ? lookOut(map, s, face) : face, 2.2);
  }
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
function seekCover(b, s, sq, threat) {
  b.budget.cover--; s.nextSeek = b.time + (s.path ? 10 : 4.5) + (s.beat % 5) * 0.5; // on the way he does this once in a while, not at every shot
  const taken = near(b, s);
  // On the way somewhere: only cover that does not lead back. Otherwise a man under fire runs up and down all day.
  const to = s.path && !s.dash ? s.path[s.path.length - 1] : null, left = to ? dist(s.x, s.y, to.x, to.y) + 1 : 0;
  // Who has a roof over his head stays under it: a better place is another window, never the street outside.
  const home = b.map.buildingAt(s.x, s.y), better = c => b.map.cover(c.x, c.y, threat.x, threat.y) >= s.cover + 0.2;
  const best = findCover(b.map, s.x, s.y, { radius: to ? 7 : 8, threat, count: to || home >= 0 ? 6 : 1, taken, home }).find(c => (!to || dist(c.x, c.y, to.x, to.y) < left) && (home < 0 || better(c)));
  if (!best || !better(best) || vehicleAt(b, best.x, best.y, 0.4)) return;
  // On his own spot already: the new one is better, so that becomes his spot. Otherwise he runs to and fro.
  if (dashTo(b, s, best.x, best.y)) s.keep = !to && !!s.goal && dist(best.x, best.y, s.goal.x, s.goal.y) < ASIDE;
}
// He stands in a room and sees nothing, while a window that looks at the enemy is empty.
function takePost(b, s, sq, threat) {
  const map = b.map; s.nextPost = b.time + 6 + s.beat * 0.4;
  const d = dist(s.x, s.y, threat.x, threat.y), k = Math.min(1, 25 / (d || 1));
  if (d < 6 || (s.cover >= 0.3 && losTo(map, s, s.x + (threat.x - s.x) * k, s.y + (threat.y - s.y) * k) > 0.2)) return;
  b.budget.cover--;
  const at = findCover(map, s.x, s.y, { radius: HOUSE, threat, count: 1, taken: near(b, s), home: map.buildingAt(s.x, s.y) })[0]; if (!at || !at.sees) { s.nextPost += 8; return; }
  const way = findPath(map, s.x, s.y, at.x, at.y, { mode: 'inf', maxNodes: 1500 }), end = way && way[way.length - 1]; if (!end || dist(end.x, end.y, at.x, at.y) > 0.5) return;
  s.path = way; s.pi = 0; s.stuck = 0; s.goal = { x: at.x, y: at.y };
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
      if (!still && (p.squeezeUntil > b.time || q.squeezeUntil > b.time)) continue; // passing in a doorway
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
      const side = ly >= 0 ? 1 : -1, tries = [[lx, side * W], [lx, -side * W], [lx > 0 ? L : -L, ly], [lx > 0 ? -L : L, ly]];
      for (const [tx, ty] of tries) {
        const x = v.x + tx * c - ty * sn, y = v.y + tx * sn + ty * c;
        if (map.walkable(x, y)) { const k = Math.min(1, 6 * dt / Math.max(0.01, dist(s.x, s.y, x, y))); s.x += (x - s.x) * k; s.y += (y - s.y) * k; break; }
      }
    }
  }
}
function nudge(map, s, dx, dy) { if (map.walkable(s.x + dx, s.y + dy)) { s.x += dx; s.y += dy; } }

// ---- Each step: vehicles -------------------------------------------------------------------------------

// Whoever drives on tracks is not held up by a car that was left behind: it goes aside, or under. A tank does that with any hull, the others with what has wheels.
const TANKS = 400, moves = (D, U) => D.tracked && (!U.tracked || D.hp >= TANKS), inHull = (u, U, x, y) => { const c = Math.cos(u.heading), s = Math.sin(u.heading), dx = x - u.x, dy = y - u.y; return Math.abs(dx * c + dy * s) < U.len / 2 + 0.5 && Math.abs(dy * c - dx * s) < U.wid / 2 + 0.5; };
const hulkAt = (b, x, y) => b.vehicles.some(u => { const U = b.squad(u.squadId).def.vehicle; return u.state === 'destroyed' && U.tracked && inHull(u, U, x, y); });
// A tree gives way to a tracked vehicle that is wedged in and gets impatient, and so does a hull that is really too heavy for it.
const shoves = (b, v, D, t, x, y) => D.tracked && (t === T.WRECK ? D.hp >= TANKS || v.squeeze >= 0.55 || !hulkAt(b, x, y) : t === T.TREE && v.squeeze >= 0.55);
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
export const standsFree = (b, v, D, x, y, h) => hullFits(b, v, D, x, y, h, null); // for who puts vehicles on the map
// How far two hulls lie in each other, 0 when they do not touch.
function overlap(D, x, y, h, u, U) {
  let deep = Infinity; for (const a of [h, h + Math.PI / 2, u.heading, u.heading + Math.PI / 2]) {
    const c = Math.cos(a), s = Math.sin(a), r = (g, E) => (Math.abs(Math.cos(g - a)) * E.len + Math.abs(Math.sin(g - a)) * E.wid) / 2; deep = Math.min(deep, r(h, D) + r(u.heading, U) - Math.abs((u.x - x) * c + (u.y - y) * s)); if (deep <= 0) return 0;
  }
  return deep;
}
// Who backs away from danger does not look where the map ends. For him the edge is a wall: his hull may not stick out over it further than it does. Who follows a way, or needs room to turn, may let nose or tail hang over it, but no more.
const leaves = (b, v, D, x, y, h) => (!!v.evade || !(v.path || v.unstick) || !b.map.inside(x, y)) && beyond(b.map, D, x, y, h) > beyond(b.map, D, v.x, v.y, v.heading);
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
// Nobody is pushed aside with the flank: would he touch another vehicle there, or lie deeper in it than he does now?
const against = (b, v, D, x, y, h) => b.vehicles.some(u => { if (u === v || u.gone || u.state === 'destroyed' || Math.abs(u.x - x) + Math.abs(u.y - y) > 16) return false; const U = b.squad(u.squadId).def.vehicle, z = overlap(D, x, y, h, u, U); return z > 0 && z > overlap(D, v.x, v.y, v.heading, u, U); });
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

// Something of ours in the way? Returns the distance to it, and asks people to step aside.
function clearAhead(b, v, D, dir, dt) {
  const c = Math.cos(v.heading) * dir, s = Math.sin(v.heading) * dir, reach = D.len / 2 + 2 + Math.abs(v.speed) * 1.1;
  let near = Infinity; v.behind = v.push = null;
  for (const m of b.soldiers) {
    if (m.crew || m.state === 'gone' || m.state === 'dead' || (m.side !== v.side && m.state !== 'surrendered')) continue;
    const dx = m.x - v.x, dy = m.y - v.y, lx = dx * c + dy * s; if (lx < 0 || lx > reach) continue;
    const ly = -dx * s + dy * c; if (Math.abs(ly) > D.wid / 2 + 0.7) continue;
    if (Math.abs(ly) < D.wid / 2 + 0.15) near = Math.min(near, lx - D.len / 2); // the others are only asked to step back
    // Whoever cannot walk is dragged out of the way, which takes longer.
    const slow = m.state === 'down' || m.state === 'pinned', k = (ly >= 0 ? 1 : -1) * (slow ? 0.8 : 1.8) * dt; nudge(b.map, m, -s * k, c * k);
    if (slow && lx < D.len / 2 + 2.5) v.behind = { x: m.x, y: m.y, r: 3 };
  }
  for (const u of b.vehicles) {
    if (u === v || u.gone || u.state === 'destroyed') continue;
    const U = b.squad(u.squadId).def.vehicle, dx = u.x - v.x, dy = u.y - v.y, lx = dx * c + dy * s, half = (Math.abs(Math.cos(u.heading - v.heading)) * U.len + Math.abs(Math.sin(u.heading - v.heading)) * U.wid) / 2;
    if (lx < 0 || lx > reach + half) continue;
    const wide = (Math.abs(Math.sin(u.heading - v.heading)) * U.len + Math.abs(Math.cos(u.heading - v.heading)) * U.wid) / 2;
    const push = u.state === 'abandoned' && moves(D, U); if (Math.abs(-dx * s + dy * c) > D.wid / 2 + wide + (push ? -0.7 : 0.2)) continue; // an empty car is scraped past
    const gap = lx - D.len / 2 - half; if (push) { if (gap < 0.3 && !v.push) v.push = u.id; continue; } if (gap < near) { near = gap; v.behind = { x: u.x, y: u.y, r: U.len / 2 + D.wid / 2 + 1 }; }
  }
  return near;
}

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
  } else if (v.unstick && now < v.unstick.until) { want = v.heading; dir = v.unstick.dir; top = D.speed * 0.3; }
  else {
    if (v.evade) { v.evade = null; if (v.path) replan(b, sq, v); }
    if (v.unstick) { v.unstick = null; replan(b, sq, v); }
    if (v.advance && v.path && b.tick % 5 === 0) {
      const line = canBear(b.map, v.x, v.y, v.advance.x, v.advance.y) && dist(v.x, v.y, v.advance.x, v.advance.y) < 200;
      if (line || dist(v.x, v.y, v.advance.from.x, v.advance.from.y) > 45) {
        v.path = null; v.advance = null;
        if (!line) { sq.noShot = true; b.radio(sq, 'noshot', [`no line on ${placeName(b, o.x, o.y)} from here`, `we still cannot see ${placeName(b, o.x, o.y)}`], 'warn', { every: o.by === 'ai' ? 90 : 8 }); }
      }
    }
    if (v.path && !idle) {
      const last = v.pi >= v.path.length - 1; let w = v.path[v.pi], d = dist(v.x, v.y, w.x, w.y);
      if (last ? d < 1.6 : d < Math.max(3, Math.abs(v.speed) * 0.55) && mayTurn(b, v, D, w, d, v.path[v.pi + 1])) {
        if (last) { v.path = null; v.speed *= 0.5; } else { v.pi++; w = v.path[v.pi]; d = dist(v.x, v.y, w.x, w.y); }
      }
      if (v.path) {
        want = angleTo(v.x, v.y, w.x, w.y); let off = angleDiff(v.heading, want);
        let left = d; for (let i = v.pi + 1; i < v.path.length; i++) left += dist(v.path[i - 1].x, v.path[i - 1].y, v.path[i].x, v.path[i].y);
        v.backing = Math.abs(off) > (v.backing ? 1.4 : 2.1) && left < 20 && o.type !== 'retreat'; // short hop back: reverse, and finish it, or he rocks to and fro on the spot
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
  if (top > 0) {
    const gap = clearAhead(b, v, D, dir, dt);
    if (v.push) top = Math.min(top, b.squad(b.vehicle(v.push).squadId).def.vehicle.tracked ? 0.9 : 2.2);
    if (gap < 1.1) { top = 0; v.waited += dt; } else { if (gap < 7) top = Math.min(top, 1 + gap * 0.45); v.waited = Math.max(0, v.waited - dt * 0.5); }
    if (v.waited > 3.5) {
      v.waited = 0; v.stuckN++;
      if (v.path && v.final && dist(v.x, v.y, v.final.x, v.final.y) < 12) v.path = v.final = null; // close enough, somebody is parked on it
      else if (v.stuckN > 6) giveUp(b, sq, v);
      else { if (v.evade) v.evade = null; replan(b, sq, v, v.behind); v.unstick = { until: now + 1.1, dir: -dir }; }
    }
  }

  const goal = top * dir, rate = Math.sign(goal) === Math.sign(v.speed) && Math.abs(goal) > Math.abs(v.speed) ? D.accel : D.accel * 2.4;
  v.speed += clamp(goal - v.speed, -rate * dt, rate * dt);
  const behind = want !== null && Math.cos(angleDiff(v.heading, want)) < 0, back = behind && v.stuckN < 4; let slid = false; // who has to turn round backs off or swings out, he does not slide. And once in a tick, for the turn or for the way on
  if (want !== null) {
    const grip = D.tracked ? 1 : clamp(Math.abs(v.speed) / 2.2, 0, 1), h = turnToward(v.heading, v.heading + angleDiff(v.heading, want), D.turn * grip * dt);
    if (h !== v.heading) { // who stands on a stump already may turn off it, just as he may drive off it
      const crush = []; if (hullFits(b, v, D, v.x, v.y, h, crush) || !hullFits(b, v, D, v.x, v.y, v.heading, null)) { v.heading = h; if (crush.length) flatten(b, v, D, crush); } else if (!back && scrape(b, v, D, 0, 0, h, dt)) slid = true; else v.wedged = true;
    }
    if (v.heading > Math.PI) v.heading -= Math.PI * 2; else if (v.heading < -Math.PI) v.heading += Math.PI * 2;
  }
  let blocked = false;
  if (Math.abs(v.speed) > 0.03) {
    const nx = v.x + Math.cos(v.heading) * v.speed * dt, ny = v.y + Math.sin(v.heading) * v.speed * dt, crush = [];
    if (v.push && !pushAside(b, v, D, b.vehicle(v.push), dir, dt)) { blocked = true; v.speed = 0; }
    else if (leaves(b, v, D, nx, ny, v.heading)) { blocked = true; v.speed = 0; }
    else if (hullFits(b, v, D, nx, ny, v.heading, crush) || !hullFits(b, v, D, v.x, v.y, v.heading, null)) { v.x = nx; v.y = ny; if (v.slid && dist(v.x, v.y, v.slidAt.x, v.slidAt.y) > 3) v.slid = 0; if (crush.length) flatten(b, v, D, crush); runOver(b, v, D); }
    else if (back || (!slid && !scrape(b, v, D, nx - v.x, ny - v.y, v.heading, dt))) { blocked = true; v.speed = 0; }
  }
  // Wedged against something: back off, look for another way, and in the end say so. Who cannot turn round beside a wall is wedged as well, although he still rolls: every metre takes him further away.
  if ((top > 0 && blocked) || (want !== null && v.path && v.wedged && (behind || Math.abs(v.speed) < 0.4))) v.stuck += dt * (blocked ? 3 : 1); else v.stuck = Math.max(0, v.stuck - dt * 0.4);
  v.wedged = false;
  if (v.stuck > 0.9) {
    v.stuck = 0; v.stuckN++; if (v.stuckN > 3) v.slid = Math.min(v.slid, SLIDE - 0.7); if (!TIGHTER.some(k => resize(b, v, D, v.squeeze + k))) v.squeeze = Math.min(0.9, v.squeeze + 0.3); // no size fits: he stands on something, and may get off it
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
  b.budget.paths--;
  const way = vehiclePath(b, sq, v, e.x, e.y, sq.order.type === 'retreat', around);
  if (way) { v.path = way; v.pi = 0; sq.order.path = way.map(p => ({ x: p.x, y: p.y })); }
}
function giveUp(b, sq, v) {
  v.path = null; v.unstick = null; v.stuckN = 0; // he gets his full size back as soon as there is room for it
  b.radio(sq, 'stuckveh', [`we cannot get the vehicle through to ${placeName(b, sq.order.x, sq.order.y)}`, 'this is too narrow for us, we are stopping here'], 'warn', { every: 20 });
}
// The way ends well before the place he was sent to: a house, a wall, a gap that has been closed. Without a word that is a vehicle that stops for no reason. Whoever drives on in a moment, or stands behind somebody who is parked there, says nothing.
const SHORT = 6; // metres, and twice that for a place in a line: nobody pointed at that one
function stoppedShort(b, sq, v, o) {
  if (v.state !== 'ok' || !v.final || sq.queue.length || !(ADVANCES.has(o.type) || o.type === 'defend' || o.type === 'ambush') || o.type === 'smoke' || o.type === 'retreat' || sq.settled || dist(v.x, v.y, o.x, o.y) <= SHORT * (o.line ? 2 : 1)) return;
  v.final = null; b.radio(sq, 'stuckveh', [`we cannot get the vehicle any closer to ${placeName(b, o.x, o.y)}`, `the way ends here, we cannot drive on to ${placeName(b, o.x, o.y)}`], 'warn', o.by === 'ai' ? { every: 90 } : { every: 20, force: true });
}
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

// ---- The step -------------------------------------------------------------------------------------------

export function stepMovement(b, dt) {
  b.budget = { plans: PLANS_PER_TICK, paths: PATHS_PER_TICK, cover: COVER_PER_TICK };
  const n = b.squads.length;
  // Start with a different squad each tick, so that nobody always waits for the others.
  for (let i = 0; i < n; i++) {
    const sq = b.squads[(i + b.tick) % n]; if (!sq.active) continue;
    if (sq.contactUntil > b.time) { if (!sq.inContact) { sq.inContact = true; sq.contactSince = b.time; } } else sq.inContact = false;
    if (!sq.threat || (b.tick + i) % 8 === 0) {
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
