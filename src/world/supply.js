// Supplies: what a task force has with it, where more comes from, and the lorries that bring it.
//   g.supply 0..1       food, fuel and ammunition with the troops themselves. What a battle starts with
//   sq.shells           on howitzers, rockets and helicopters: how often they can fire before somebody brings more (sq.fill: part of the next one)
//   sq.stores 0..1      on supply trucks: what is on the lorries. g.stores is the sum of the group, for whoever wants to show it
//   world.convoys       lorries under way from the capital, a port or an airfield to one task force. Nobody orders them: whoever is short gets one
// Who stands where the supplies come in fills up by himself. All others live on convoys, which only drive over own ground.
import { clamp } from '../core/math.js';
import { TICKS_PER_HOUR, TIDY_HOURS, SETTLE_HOURS, isTruck, pointOnRoad, short, stands } from './rules.js';
import { TRUCK, truckRoute, whereabouts } from './transports.js';
import { closed } from './air.js';

export const LOADS = { battery: 3, rockets: 1, gunship: 2 };   // missions of a full stock
export const LOW_SUPPLY = 0.3;                                 // below this, men start to drop out
const FILL = 0.25;                                             // of everything, an hour, at the capital. Half of it at a port or an airfield
const SLOWER = 0.5, DRY = 0.11, NEAR = 0.12, NEAR_FLOOR = 0.45;
const SHELL = 0.12;                                            // of a truck: what one load of shells takes up
const FIGHT = { most: 0.15, seconds: 600, floor: 0.35 };       // what a battle uses up, all of it after ten minutes
// every: hours between two convoys for the same group, from the capital and from anywhere else. The rest is what one of them can carry.
export const CONVOY = { every: 3, slow: 6, supply: 0.6, shells: 4, stores: 0.6, longer: 1.5, patience: 5, near: 0.1 };
const round = (v, k = 1000) => Math.round(v * k) / k;

// ---------- stocks ----------
export const usesShells = sq => Object.hasOwn(LOADS, sq.type);
// The level decides how many shells stand beside an enemy howitzer: two loads, three or four. Everything else is alike for both sides.
export const maxLoads = (world, sq) => (!usesShells(sq) ? 0 : sq.type === 'battery' && sq.side === 'red' ? Math.max(1, Math.round(LOADS.battery * world.terms.guns)) : LOADS[sq.type]);
export const loads = (world, sq) => (usesShells(sq) ? clamp(sq.shells ?? maxLoads(world, sq), 0, maxLoads(world, sq)) : 0);
export function spend(world, sq, n) { sq.shells = Math.max(0, loads(world, sq) - Math.max(0, Math.round(n) || 0)); }
function load(world, sq, amount) {
  const max = maxLoads(world, sq); sq.shells = loads(world, sq); if (sq.shells >= max) { delete sq.fill; return; }
  sq.fill = round((sq.fill || 0) + amount); while (sq.fill >= 0.999 && sq.shells < max) { sq.shells++; sq.fill = round(sq.fill - 1); } if (sq.shells >= max || !(sq.fill > 0)) delete sq.fill;
}
export const trucks = g => g.squads.filter(isTruck);
export const storesOf = g => g.squads.reduce((n, sq) => n + (isTruck(sq) ? sq.stores ?? 1 : 0), 0);
const shells = (world, g) => g.squads.reduce((n, sq) => [n[0] + loads(world, sq), n[1] + maxLoads(world, sq)], [0, 0]);
export const count = g => { const n = round(storesOf(g)); if (g.stores !== n) g.stores = n; };
// A new squad comes with everything it can carry.
export function equip(world, sq) { if (usesShells(sq)) { sq.shells = maxLoads(world, sq); delete sq.fill; } if (isTruck(sq)) sq.stores = 1; return sq; }
export function restock(world, g) { g.supply = 1; for (const sq of g.squads) equip(world, sq); count(g); }
// Out of the lorries, evenly. Returns what was there.
function takeStores(g, want) { let got = 0; for (const sq of trucks(g)) { const n = Math.min(sq.stores ?? 1, want - got); if (n > 0) { sq.stores = round((sq.stores ?? 1) - n, 1e5); got += n; } } return got; }
function addStores(g, amount) { for (const sq of trucks(g)) { const n = Math.min(1 - (sq.stores ?? 1), amount); if (n > 0) { sq.stores = round((sq.stores ?? 1) + n, 1e5); amount -= n; } } }

// ---------- where it comes from ----------
// How well supplies come in at a town: 1 in the capital, half as well at a port or an airfield, 0 when nothing can land or somebody is fighting for it.
export function sourceAt(world, side, t) {
  if (t.owner !== side || !t.supplied || t.battleId || (t.capture && t.capture.side !== side) || closed(world, t.id)) return 0;
  const how = world.landing(t.id); return !how || world.time - (t.takenAt ?? -99) < SETTLE_HOURS ? 0 : how === 'base' ? 1 : SLOWER;
}
const open = (side, t) => t.owner === side && t.supplied && !t.battleId;
// The best way for lorries from any source to `to`: { path: [source, ..., to], hours, from, rate }, or null. The last town may be in other hands,
// that is where the troops are. One search, starting at the troops.
export function lineTo(world, side, to) {
  const best = new Map([[to, { h: 0, path: [to] }]]), todo = new Set([to]); let line = null;
  while (todo.size) {
    let id = null; for (const o of todo) if (id === null || best.get(o).h < best.get(id).h) id = o;
    const here = best.get(id), t = world.territory(id); todo.delete(id); if (id !== to && !open(side, t)) continue;
    const rate = sourceAt(world, side, t), v = here.h + (rate < 1 ? CONVOY.longer : 0); if (rate && (!line || v < line.v)) line = { path: here.path, hours: here.h, from: id, rate, v };
    if (line && here.h >= line.v) break;
    for (const n of t.neighbors) { const h = here.h + world.link(id, n).hours * TRUCK; if (!best.has(n) || h < best.get(n).h - 1e-9) { best.set(n, { h, path: [n, ...here.path] }); todo.add(n); } }
  }
  return line;
}

// ---------- using it up ----------
const place = (world, g) => world.territory(g.move && g.move.progress > 0.5 ? g.move.to : g.territoryId);
// What a group loses an hour where it is now, and how far down that goes. Null on own roads: nobody goes hungry there.
function drain(world, g) {
  const t = place(world, g); if (t.owner === g.side && t.supplied) return null;
  const near = t.neighbors.some(n => { const q = world.territory(n); return q.owner === g.side && q.supplied; }), farms = Math.min(3, world.held(g.side).filter(q => q.kind === 'farmland').length);
  // Just past the front line trucks still get through. Cut off for real, stores run dry; farms at home slow that down.
  return { rate: (near ? NEAR : DRY) * (1 - 0.2 * farms), floor: near ? NEAR_FLOOR : t.owner === g.side && t.kind === 'farmland' ? 0.4 : 0 };
}
export function feed(world) {
  for (const g of world.groups) {
    if (g.inBattle) continue; const t = place(world, g), still = stands(world, g), out = drain(world, g), rate = still && !out ? sourceAt(world, g.side, t) * FILL * TIDY_HOURS : 0;
    if (rate) { g.supply = Math.min(1, g.supply + rate); addStores(g, rate * trucks(g).length); for (const sq of g.squads) if (usesShells(sq)) load(world, sq, rate * maxLoads(world, sq)); }
    else if (out) { const need = out.rate * TIDY_HOURS, had = takeStores(g, need); if (g.supply > out.floor) g.supply = Math.max(out.floor, g.supply - need + had); } // the lorries first
    // Whoever has lorries fills up from them, on the road as well. Howitzers have to stand still for it.
    if (!rate && storesOf(g) > 0.01) {
      if (!out && g.supply < 1) g.supply = Math.min(1, g.supply + takeStores(g, Math.min(FILL * TIDY_HOURS, 1 - g.supply)));
      const empty = still && g.squads.filter(sq => usesShells(sq) && loads(world, sq) < maxLoads(world, sq)).sort((a, b) => loads(world, a) - loads(world, b))[0]; if (empty) load(world, empty, takeStores(g, SHELL * TIDY_HOURS) / SHELL);
    }
    count(g);
  }
}
// A battle is hard on the stocks of everybody who was in it.
export function wear(g, seconds) { if (g.supply > FIGHT.floor) g.supply = round(Math.max(FIGHT.floor, g.supply - FIGHT.most * clamp((seconds || 0) / FIGHT.seconds, 0, 1))); }

// ---------- convoys ----------
export const convoysFor = (world, side = 'blue') => world.convoys.filter(c => c.side === side || (side === 'blue' && c.seen));
const missing = (world, g) => { const [have, max] = shells(world, g), n = trucks(g).length; return { supply: 1 - g.supply, shells: max - have, stores: n - storesOf(g), trucks: n }; };
const wants = m => m.supply > 0.1 || m.shells > 0 || m.stores > m.trucks * 0.4;
// Once an hour. Every group that stands somewhere, is short of something and can be reached gets one, never two at the same time.
export function sendConvoys(world) {
  for (const g of world.groups) {
    if (g.retreating || !stands(world, g) || world.time - (g.fedAt ?? -99) < CONVOY.every - 0.01 || world.convoys.some(c => c.groupId === g.id)) continue;
    const m = missing(world, g); if (!wants(m)) continue; const t = world.territory(g.territoryId); if (sourceAt(world, g.side, t)) continue; // it helps itself
    const line = lineTo(world, g.side, t.id); if (!line || line.path.length < 2 || (line.rate < 1 && world.time - (g.fedAt ?? -99) < CONVOY.slow - 0.01)) continue;
    const from = world.territory(line.from), c = { id: `c${world.nextId++}`, side: g.side, from: line.from, groupId: g.id, path: line.path.slice(1), last: null, at: line.from, progress: 0, x: from.x, y: from.y, left: round(line.hours), total: round(line.hours), shells: Math.min(CONVOY.shells, m.shells), supply: round(Math.min(CONVOY.supply, m.supply), 100), stores: round(Math.min(CONVOY.stores * m.trucks, m.stores), 100), idle: 0, seen: g.side === 'blue' };
    g.fedAt = round(world.time); world.convoys.push(c); drive(world, c);
  }
}
const gone = (world, c) => { world.convoys = world.convoys.filter(o => o !== c); };
function lose(world, c, t) {
  gone(world, c); const g = world.group(c.groupId); if (c.side !== 'blue' || !g) return;
  world.say(`A supply convoy for ${short(g.name)} was lost ${c.at ? `at ${t.name}` : `on the road to ${t.name}`}.`, { tone: 'bad', territoryId: t.id, key: 'convoy', gap: 4 });
}
function deliver(world, c, g) {
  gone(world, c); g.supply = Math.min(1, round(g.supply + c.supply)); addStores(g, c.stores);
  for (let n = c.shells; n > 0; n--) { const sq = g.squads.filter(q => usesShells(q) && loads(world, q) < maxLoads(world, q)).sort((a, b) => loads(world, a) / maxLoads(world, a) - loads(world, b) / maxLoads(world, b))[0]; if (!sq) break; load(world, sq, 1); }
  count(g);
}
const drive = (world, c) => { c.last = c.at; c.at = null; c.progress = 0; c.idle = 0; put(world, c); };
function put(world, c) { const p = c.at ? world.territory(c.at) : pointOnRoad(world.link(c.last, c.path[0]), c.last, c.progress); c.x = round(p.x, 10); c.y = round(p.y, 10); }
// Somebody of the other side on the same stretch of road.
const ambushed = (world, c) => world.groups.some(g => g.side !== c.side && g.move && g.move.progress > 0 && ((g.move.from === c.last && g.move.to === c.path[0] && Math.abs(g.move.progress - c.progress) < CONVOY.near) || (g.move.to === c.last && g.move.from === c.path[0] && Math.abs(1 - g.move.progress - c.progress) < CONVOY.near)));
// The group it is meant for, on the same road: overtaken, or met on the way.
const meets = (c, g) => { const m = g.move; return !!m && m.progress > 0 && ((m.from === c.last && m.to === c.path[0] && m.progress <= c.progress) || (m.to === c.last && m.from === c.path[0] && 1 - m.progress <= c.progress)); };
export function stepConvoys(world, tidy) {
  for (const c of world.convoys.length ? [...world.convoys] : []) {
    const g = world.group(c.groupId); if (!g) { gone(world, c); continue; }
    if (c.at) { if (tidy) wait(world, c, g); continue; }
    const next = c.path[0]; c.progress += 1 / (world.link(c.last, next).hours * TRUCK * TICKS_PER_HOUR); c.left = Math.max(0, round(c.left - 1 / TICKS_PER_HOUR, 1e5));
    if (tidy && ambushed(world, c)) { lose(world, c, world.territory(next)); continue; }
    if (meets(c, g)) { deliver(world, c, g); continue; }
    if (c.progress >= 1) { c.at = next; c.last = null; c.path = c.path.slice(1); c.progress = 0; arrive(world, c, g); continue; }
    // The town ahead has been lost, and it is not where our own men are: turn round while there is somewhere to go.
    if (tidy) {
      const t = world.territory(next); if (t.owner !== c.side && whereabouts(g) !== next && world.territory(c.last).owner === c.side) { c.path = [c.last]; c.last = next; c.progress = 1 - c.progress; }
      const way = truckRoute(world, c.side, c.path[0], whereabouts(g)), leg = world.link(c.last, c.path[0]).hours * TRUCK * (1 - c.progress); if (way) { c.path = [c.path[0], ...way.path]; c.left = round(leg + way.hours); c.total = Math.max(c.total, c.left); }
    }
    put(world, c);
  }
}
const handOver = (world, c, g) => { const here = g.territoryId === c.at && stands(world, g); if (here) deliver(world, c, g); return here; };
function arrive(world, c, g) { if (handOver(world, c, g)) return; const t = world.territory(c.at); if (t.owner !== c.side) lose(world, c, t); else { put(world, c); wait(world, c, g); } }
// In a town: on with it when there is a way, else it waits a few hours and goes home without a word.
function wait(world, c, g) {
  if (handOver(world, c, g)) return; const t = world.territory(c.at); if (t.owner !== c.side) return lose(world, c, t);
  const way = g.retreating ? null : truckRoute(world, c.side, c.at, whereabouts(g));
  if (way && way.path.length) { c.path = way.path; c.left = round(way.hours); c.total = Math.max(c.total, c.left); return drive(world, c); }
  c.path = []; c.idle = round(c.idle + TIDY_HOURS); if (c.idle > CONVOY.patience) gone(world, c);
}

// ---------- what it looks like from outside ----------
// state: 'full' nothing is missing, 'open' lorries can come over own ground, 'thin' only the last bit of the way is through ground of others, so it loses more
// than it gets, 'cut' nothing gets through. path: the towns from the source to the group. cut: the first town on it where it stops, or null.
// hours: until the men start to drop out, null where nobody goes hungry. shells: [have, max]. stores: [have, trucks]. convoy: { id, left } or null.
export function supplyOf(world, groupId) {
  const g = world.group(groupId); if (!g) return null;
  const to = whereabouts(g), line = lineTo(world, g.side, to), out = drain(world, g), stock = shells(world, g), m = missing(world, g), c = world.convoys.find(q => q.groupId === g.id), t = world.territory(to); let path = line && line.path, cut = null;
  if (!line) { const home = world.sides[g.side].capitalId, way = world.route(g.side, home, to); path = way && [home, ...way.path]; cut = path ? path.find((id, i) => (i < path.length - 1 || !i) && !open(g.side, world.territory(id))) || to : null; }
  const state = !line ? 'cut' : !open(g.side, t) && !(t.owner === g.side && t.supplied) ? 'thin' : m.supply < 0.005 && !m.shells && m.stores < 0.005 ? 'full' : 'open';
  return { state, path, from: line ? line.from : null, cut, hours: out && out.floor < LOW_SUPPLY ? round(Math.max(0, storesOf(g) + g.supply - LOW_SUPPLY) / out.rate, 10) : null, shells: stock, supply: g.supply, stores: [round(storesOf(g), 100), m.trucks], convoy: c ? { id: c.id, left: c.left } : null };
}

// Saves from before all this, and whatever in a save makes no sense.
export function mendSupplies(world) {
  const towns = new Set(world.territories.map(t => t.id)), one = n => Number.isFinite(n);
  for (const sq of [...world.groups, ...world.transports].flatMap(o => o.squads)) { if (usesShells(sq) && !(Number.isInteger(sq.shells) && sq.shells >= 0)) equip(world, sq); if (isTruck(sq) && !(sq.stores >= 0 && sq.stores <= 1)) sq.stores = 1; }
  for (const g of world.groups) count(g);
  world.convoys = (Array.isArray(world.convoys) ? world.convoys : []).filter(c => c && world.group(c.groupId) && world.group(c.groupId).side === c.side && towns.has(c.from) && Array.isArray(c.path) && c.path.every(id => towns.has(id)) && (c.at ? towns.has(c.at) : c.last && c.path.length && world.link(c.last, c.path[0])) && [c.progress, c.left, c.total, c.shells, c.supply, c.stores].every(one));
}
