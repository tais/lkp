// The air war, only in a campaign that was started with it: drones that circle over a town, cruise missiles, and the Patriots that stop both.
// Nothing here moves tick by tick: where a drone or a missile is follows from the clock. The dice of the air war are thrown in stepAir() and nowhere else.
//   world.air.missiles  [{ id, side, from, to, aim: 'guns'|'runway', squadId, at, eta, met, shots: [{ from, hit }], end: null|'down'|'hit'|'empty', endAt, seen }]
//                       squadId: the battery it follows, null when that had left before it was fired. seen: its own side knows how it ended
//   world.air.ready     { townId: hour }  when a launch site can fire again
//   world.air.closed    { townId: hour }  when a runway opens
//   world.air.seen      { side: { townId: { since, at, guns: [{ squadId, type }], closed, busy, stood: { squadId: hour }, last } } }  what drones found there. since: null when nobody looks now, at: the last look, null before the first find.
//                       busy: something flies from that runway or lands there. stood: since when a battery stands in the circle, it takes an hour before it is found. last: the last look that is too old to be of use
//   world.air.warned    { what: hour }  the guns and runways of ours that a warning named lately: the same ones are not named again for a day
//   world.air.fired     { side: { townId: hour } }  where that side saw a Patriot of the other one fire
//   g.post              { to, x, y, at, shotAt, told }  on the group of a drone, which itself stays at its base: the town it circles, where it came from, when it gets there, when it can be shot at next, null before we saw it, [] when we did, [true] once we were warned
import { SIDES, other } from '../core/constants.js';
import { clamp } from '../core/math.js';
import { UNIT_TYPES } from '../data/units.js';
import { COUNT, SETTLE_HOURS, TICKS_PER_HOUR, crewed, hours, list, no, ok, poor, stands } from './rules.js';

export const AIR = { sight: 600, fly: 1, find: 2, stood: 1, fresh: 6, count: 70, price: 110, flight: 1, load: 12, from: 20, closed: 8, ring: 700, meet: 0.2, stop: 0.7, gepard: 0.35, shot: 0.3, told: 24, again: 24 };
export const SEEN = { road: 0.85, still: 0.45 };      // how well a drone watches a group, in the measure of world.watch()
const GUN = { rockets: 'rocket battery', patriot: 'Patriot', battery: 'howitzer battery' };
const BATTERIES = ['rockets', 'patriot', 'battery'];  // what a missile can hit, the dearest first
const ALONE = 'A drone flies alone', // MARCH: world units a column drives in an hour. WARN: so many hours before he can fire we are told in words
  PICTURE = 0.1, WARN = 3.05, MARCH = 270, EPS = 1e-6;
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), near = (p, q) => gap(p, q) <= AIR.sight, byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const due = h => Math.ceil(h * 10 - EPS) / 10;        // the slower jobs are done ten times an hour, so things in the air arrive on such a moment
const past = (world, h) => world.time >= h - EPS;

export const isDrone = o => o.squads.some(sq => sq.type === 'uav');
export const hasPatriot = o => o.squads.some(sq => sq.type === 'patriot');
// Hours until the runway opens, 0 when it is open and always 0 without an air war.
const rest = (world, h) => (h - world.time > EPS ? h - world.time : 0);
export const closed = (world, id) => (world.air ? rest(world, world.air.closed[id] || 0) : 0);
export const shut = (world, id) => `The runway is closed for ${hours(closed(world, id))}`;
const pad = (world, side, t) => t.owner === side && ['base', 'air'].includes(world.landing(t.id));
const base = (world, side, t) => pad(world, side, t) && !t.battleId && !closed(world, t.id);
const room = (world, side) => world.held(side).filter(t => pad(world, side, t)).length, posted = (world, side) => world.groups.filter(o => o.side === side && o.post); // so many drones can be in the air, and those that are sent out
const batteries = (world, id, side) => world.groupsAt(id, side).flatMap(g => g.squads.filter(q => BATTERIES.includes(q.type)).map(q => ({ squadId: q.id, type: q.type })));

// ---------- the start ----------
export function droneName(world, side) { const names = [...world.groups, ...world.transports].filter(o => o.side === side).map(o => (o.newGroup || o).name); let n = 1; while (names.includes(`Drone ${n}`)) n++; return `Drone ${n}`; }
export const droneGroup = (world, side) => ({ id: `g${world.nextId++}`, name: droneName(world, side), color: world.newColour(side) });
export function startAir(world) {
  world.air = { missiles: [], ready: {}, closed: {}, warned: {}, seen: { blue: {}, red: {} }, fired: { blue: {}, red: {} } };
  for (const side of SIDES) {
    const home = world.territory(world.sides[side].capitalId), field = world.held(side).filter(t => world.landing(t.id) === 'air').sort((a, b) => gap(a, home) - gap(b, home) || byId(a.id, b.id))[0] || home;
    for (const [g, types] of [[world.newGroup(side, home.id), ['patriot', side === 'blue' ? 'rifle' : 'regular']], [world.newGroup(side, field.id, null, droneGroup(world, side)), ['uav']]]) { for (const type of types) { const q = world.newSquad(side, type, g); if (type !== types[1]) q.given = true; g.squads.push(q); } g.plan = types; }
  }
}
// Why these units cannot be raised like this, or null. A drone is a task force of its own, and every base keeps one.
export function droneRule(world, side, units, groupId) {
  const one = units.includes('uav'), to = groupId && (world.group(groupId) || world.transports.find(t => t.newGroup && t.newGroup.id === groupId)); if ((one && (units.length > 1 || groupId)) || (to && isDrone(to))) return ALONE;
  const have = one ? [...world.groups, ...world.transports].filter(o => o.side === side && isDrone(o)).length : 0;
  return one && have >= room(world, side) ? `Every airfield and the capital keep one drone in the air. You have ${have} already` : null;
}
export const aimed = (world, g, sq) => !!world.air && BATTERIES.includes(sq.type) && world.air.missiles.some(m => !m.end && m.side !== g.side && m.to === g.territoryId); // then no battery there is sent home: what the missile is meant for nobody knows
export const apart = (...groups) => (groups.some(g => g && isDrone(g)) ? no(ALONE) : null);

// ---------- drones ----------
export function launch(world, g, to, from = g) { const at = due(world.time + AIR.fly); g.post = { to, x: from.x, y: from.y, at, shotAt: due(at + 1), told: null }; }
// Where a drone is now: { to, x, y, over, left }, or null when it is on the ground.
export function flying(world, g) {
  const p = g.post; if (!p || g.move || g.inBattle || !base(world, g.side, world.territory(g.territoryId))) return null;
  const t = world.territory(p.to), left = Math.max(0, p.at - world.time), k = clamp(1 - left / AIR.fly, 0, 1); return { to: p.to, x: p.x + (t.x - p.x) * k, y: p.y + (t.y - p.y) * k, over: past(world, p.at), left };
}
const above = (world, g) => { const f = g.post && past(world, g.post.at) ? flying(world, g) : null; return f && world.territory(f.to); }; // the town under it, once it is there
export const sees = (world, side, p) => world.groups.some(g => { const t = g.side === side && above(world, g); return !!t && near(t, p); });
export const spot = (world, side, g) => (sees(world, side, g) ? (stands(world, g) ? SEEN.still : SEEN.road) : 0);
export function watch(world, g, town) {
  const f = flying(world, g), t = world.territory(g.territoryId); if (f && f.to === town.id) return f.over ? no(`${g.name} is already there`) : ok();
  if (!pad(world, g.side, t)) return no('Drones and helicopters need an airfield or the capital'); if (posted(world, g.side).filter(o => o !== g).length >= room(world, g.side)) return no(`No airfield is free for ${g.name}`);
  launch(world, g, town.id, f || g); const left = closed(world, t.id);
  tell(world, left ? 'ground' : 'sent', g.side, left ? t : town, g.side === 'blue' && (left ? grounded(g, t) : `${g.name}, an hour`), left ? 'warn' : 'info'); return ok();
}
export function home(world, g) { if (!g.post) return no(`${g.name} is on the ground already`); g.post = null; return ok(); }
const grounded = (g, t) => `${g.name} is on the ground, the runway at ${t.name} is closed.`;
const tell = (world, what, side, t, text, tone, unit) => { if (text) world.emit('air', text, { what, territoryId: t.id, side, tone, ...(unit ? { unit } : {}) }); };
// Of an enemy drone we know as soon as one of our towns or task forces is in its circle.
const noticed = (world, t) => world.held('blue').some(q => near(q, t)) || world.groups.some(o => o.side === 'blue' && near(o, t));

function stepDrone(world, g) {
  const t = world.territory(g.territoryId), side = g.side; if (stands(world, g) && !g.inBattle && !pad(world, side, t)) world.flyOff(g, t);
  if (!g.post) return; if (posted(world, side).indexOf(g) >= room(world, side)) { g.post = null; return tell(world, 'ground', side, t, side === 'blue' && `${g.name} is on the ground. No airfield is free for it.`, 'warn'); }
  if (!flying(world, g)) return launch(world, g, g.post.to); const town = above(world, g); if (!town) return;
  if (past(world, g.post.shotAt) && !town.battleId) for (const p of cover(world, town.id, other(side))) {
    const hit = world.rng.chance(AIR.shot), place = world.territory(p.territoryId).name, from = `The Patriot at ${place}`; g.post.shotAt = due(world.time + 1); world.air.fired[side][p.territoryId] = world.time;
    if (hit) { g.squads = []; world.dropEmptyGroups(); }
    if (side === 'red') tell(world, hit ? 'lost' : 'shot', side, town, hit ? `${from} shot down his drone over ${town.name}.` : `${from} missed the drone over ${town.name}.`, hit ? 'good' : 'info');
    else tell(world, hit ? 'lost' : 'shot', side, town, hit ? `${g.name} was shot down over ${town.name}. There is a Patriot at ${place}.` : `${from} fired at ${g.name} and missed. It fires again in an hour.`, hit ? 'bad' : 'warn');
    if (hit) return;
  }
}
// Once when we first see it, and once in loud words for every town it circles: as soon as something stands in its circle that he can hit within WARN hours. Before that, and for guns that come in later, only the map and the radio have it.
function warn(world, g) {
  const town = above(world, g), { told } = g.post; if (!town || !noticed(world, town)) return; const all = world.held('blue').filter(q => near(q, town)).flatMap(q => {
    const k = known(world, 'red', q.id), { stood = {} } = world.air.seen.red[q.id] || {}, wait = (seen, h = 0) => Math.max(seen ? 0 : Math.max(k.wait, h), AIR.from - world.ticks / TICKS_PER_HOUR), guns = batteries(world, q.id, 'blue').map(b => ({ key: `${b.squadId} ${q.id}`, wait: wait(k.guns.some(o => o.squadId === b.squadId), (stood[b.squadId] ?? world.time) + AIR.stood - world.time) }));
    return world.landing(q.id) === 'air' && !closed(world, q.id) ? [...guns, { key: q.id, field: q.name, wait: wait(k.runway) }] : guns;
  });
  const fields = all.filter(o => o.field).map(o => o.field), n = all.length - fields.length, soon = Math.min(...all.map(o => o.wait)), it = all.length === 1 ? 'it' : all.every(o => o.wait < soon + 0.25) ? 'them' : 'some of them', { warned } = world.air, fresh = all.some(o => o.wait <= WARN && !warned[o.key]), loud = fresh && !(told && told.length);
  if (told && !fresh) return; g.post.told = loud || (told && told.length) ? [true] : []; if (fresh) for (const o of all) warned[o.key] = world.time;
  const what = [n && (n === 1 ? 'one battery' : `${n} batteries`), fields.length && `the runway${fields.length > 1 ? 's' : ''} at ${list(fields)}`].filter(Boolean), when = soon < 0.25 ? `He can fire at ${it} now.` : `In ${Math.round(soon) === 2 ? 'two hours' : hours(soon)} he can fire at ${it}.`;
  world.emit('air', what.length ? `Enemy drone over ${town.name}. It can see ${list(what)}. ${when}` : '', { what: 'drone', territoryId: town.id, side: 'red', tone: loud ? 'warn' : 'info', quiet: !loud });
}

// ---------- what they find ----------
// A closed runway only hurts when something flies from it or is about to land: a drone that is out, helicopters, a transport.
const inUse = (world, t) => world.landing(t.id) === 'air' && (world.groups.some(g => g.side === t.owner && g.territoryId === t.id && !g.move && (g.post || g.squads.some(q => q.type === 'gunship'))) || world.transports.some(o => o.side === t.owner && o.by === 'air' && (o.at || o.siteId) === t.id));
function lookDown(world) {
  for (const side of SIDES) for (const t of world.territories) {
    const book = world.air.seen[side], fired = world.air.fired[side], old = book[t.id]; if (t.owner === side && !world.groupsAt(t.id, other(side)).length) delete fired[t.id]; if (t.owner !== other(side)) { delete book[t.id]; continue; }
    if (old && old.at !== null && past(world, old.at + AIR.fresh)) Object.assign(old, { at: null, guns: [], closed: 0, busy: false, last: old.at });
    const eyes = world.groups.filter(g => { const u = g.side === side && above(world, g); return !!u && near(u, t); }).map(g => g.post.at); if (!eyes.length) { if (old) { Object.assign(old, { since: null, stood: {} }); if (old.at === null && old.last === undefined) delete book[t.id]; } continue; }
    const e = old || (book[t.id] = { since: null, at: null, guns: [], closed: 0, busy: false, stood: {} }), all = batteries(world, t.id, t.owner); e.since = Math.max(e.since ?? world.time, Math.min(...eyes)); // two drones that take turns do not add up
    e.stood = Object.fromEntries(all.map(q => [q.squadId, (e.stood || {})[q.squadId] ?? world.time])); if (!past(world, e.since + AIR.find)) continue;
    Object.assign(e, { at: world.time, guns: all.filter(q => e.guns.some(o => o.squadId === q.squadId) || past(world, e.stood[q.squadId] + AIR.stood)), closed: world.air.closed[t.id] || 0, busy: inUse(world, t) }); if (!all.some(q => q.type === 'patriot')) delete fired[t.id];
  }
}
// What a side knows about an enemy town, or null. guns: the batteries. runway: it has a clear picture of one, closed: for so many hours as far as it knows.
// age: hours since the last look, null before the first find. wait: hours until the drone that is there has found everything, null when none is there.
export function known(world, side, id) {
  const e = world.air && world.air.seen[side][id]; if (!e || (e.since === null && e.at === null)) return null; const found = e.at !== null;
  return { guns: found ? e.guns : [], runway: found && world.landing(id) === 'air', busy: found && !!e.busy, closed: rest(world, e.closed), age: found ? world.time - e.at : null, wait: e.since === null ? null : Math.max(0, e.since + AIR.find - world.time) };
}
// A drone of ours has looked here, but too long ago for a missile.
export const stale = (world, id) => { const e = world.air && world.air.seen.blue[id]; return !!e && e.last !== undefined && e.at === null; };
// The Patriots of `side` that can fire over this town now, the nearest first.
export function cover(world, id, side) {
  const t = world.territory(id);
  return world.groups.filter(g => g.side === side && !g.inBattle && stands(world, g)).flatMap(g => g.squads.filter(q => q.type === 'patriot' && crewed(q)).map(q => ({ squadId: q.id, groupId: g.id, territoryId: g.territoryId, far: gap(world.territory(g.territoryId), t) }))).filter(p => p.far <= AIR.ring).sort((a, b) => a.far - b.far || byId(a.squadId, b.squadId));
}
// The towns where `side` knows of a Patriot of the other one: a drone found it, or it has fired. age: hours since then. When one shows itself so much later that the one of an older place can have driven there, it is taken for the same one.
// coverKnown: those that reach this town.
export function patriots(world, side) {
  const all = world.territories.filter(t => t.owner !== side).flatMap(t => {
    const fired = world.air.fired[side][t.id], k = known(world, side, t.id), q = k && k.guns.find(o => o.type === 'patriot'), seen = q ? world.time - k.age : -99, since = q ? world.air.seen[side][t.id].stood?.[q.squadId] ?? seen : -99;
    return fired === undefined && !q ? [] : [{ t, at: Math.max(fired ?? -99, seen), from: Math.min(fired ?? 1e9, q ? since : 1e9) }];
  });
  return all.filter(e => !all.some(o => o.from - e.at > EPS && gap(o.t, e.t) <= (o.from - e.at) * MARCH)).map(e => ({ id: e.t.id, age: Math.max(0, world.time - e.at) }));
}
export const coverKnown = (world, id, side = 'blue') => (world.air ? patriots(world, side).map(p => p.id).filter(k => gap(world.territory(k), world.territory(id)) <= AIR.ring) : []);

// ---------- missiles ----------
// When a launch site can fire: nobody before hour 20 of the war, and a base that was taken needs some hours first.
function readyAt(world, t) { const taken = t.takenAt ?? -99, r = world.air.ready[t.id] || 0; return Math.max(world.time - world.ticks / TICKS_PER_HOUR + AIR.from, r - AIR.load < taken ? 0 : r, taken + SETTLE_HOURS); }
export function canStrike(world, id, aim, side = 'blue') {
  const t = world.territory(id), k = t && known(world, side, id), sites = !world.air || !t ? [] : world.held(side).filter(q => base(world, side, q)).map(q => ({ id: q.id, at: readyAt(world, q), far: gap(q, t) })).sort((a, b) => a.far - b.far || byId(a.id, b.id)), first = sites.find(q => past(world, q.at)), wait = first || !sites.length ? 0 : Math.min(...sites.map(q => q.at)) - world.time, out = { cost: AIR.price, hours: AIR.flight, from: null, n: k ? k.guns.length : 0, wait }, bad = reason => ({ ok: false, reason, ...out });
  if (!world.air) return bad('Unknown order'); if (!t) return bad('No such territory'); if (aim !== 'guns' && aim !== 'runway') return bad('Pick the guns or the runway');
  if (t.owner === side) return bad('This is our own town'); if (!t.owner) return bad('Nobody holds this town');
  if (t.battleId) return bad('There is fighting here'); if (world.groupsAt(id, side).length) return bad('Our own men are in the town');
  if (aim === 'runway' && world.landing(id) !== 'air') return bad('There is no runway here');
  if (world.air.missiles.some(m => !m.end && m.side === side && m.to === id && m.aim === aim)) return bad('A missile is on its way there already');
  if (aim === 'guns' && !out.n) return bad('No guns known here. Keep it inside the circle of a drone for two hours');
  if (aim === 'runway' && !(k && k.runway)) return bad('Nobody has a clear picture of this runway. Keep it inside the circle of a drone for two hours');
  if (aim === 'runway' && k.closed) return bad('The runway is closed already');
  if (!sites.length) return bad('We have no launch site. It takes the capital or an airfield with an open runway');
  if (!first) { const left = hours(wait); return bad(world.ticks / TICKS_PER_HOUR < AIR.from ? `The first missile can go in ${left}` : `The launch sites are loading, the first is ready in ${left}`); }
  out.from = first.id; const low = poor(world, side, AIR.price); return low ? bad(low.reason) : { ok: true, reason: null, ...out };
}
export const airCommands = {
  strike(world, side, { territoryId, aim }) {
    const can = canStrike(world, territoryId, aim, side); if (!can.ok) return no(can.reason);
    const t = world.territory(territoryId), [best] = aim === 'guns' ? [...known(world, side, t.id).guns].sort((a, b) => BATTERIES.indexOf(a.type) - BATTERIES.indexOf(b.type) || byId(a.squadId, b.squadId)) : [];
    const there = best && batteries(world, t.id, t.owner).some(q => q.squadId === best.squadId), id = `k${world.nextId++}`; world.sides[side].points -= can.cost; world.air.ready[can.from] = world.time + AIR.load;
    world.air.missiles.push({ id, side, from: can.from, to: t.id, aim, squadId: there ? best.squadId : null, at: world.time, eta: due(world.time + AIR.flight), met: false, shots: [], end: null, endAt: null, seen: side === 'red' });
    tell(world, 'missile', side, t, side === 'blue' ? 'Missile, an hour' : `Enemy missile on its way to ${t.name}. It lands in an hour.`, side === 'blue' ? 'info' : 'bad'); return ok({ id, cost: can.cost, hours: can.hours, from: can.from });
  },
};
// Every Patriot in reach fires once, until one hits. In or above a battle they do nothing.
function meet(world, m) {
  const t = world.territory(m.to), foe = other(m.side); m.met = true; if (t.battleId || t.owner !== foe) return;
  for (const p of cover(world, t.id, foe)) {
    const hit = world.rng.chance(AIR.stop), place = world.territory(p.territoryId).name; m.shots.push({ from: p.territoryId, hit }); world.air.fired[m.side][p.territoryId] = world.time; if (!hit) continue;
    Object.assign(m, { end: 'down', endAt: world.time, seen: true }); return tell(world, 'down', m.side, t, m.side === 'red' ? `The Patriot at ${place} stopped the missile for ${t.name}.` : `Our missile for ${t.name} was shot down. There is a Patriot at ${place}.`, m.side === 'red' ? 'good' : 'bad');
  }
}
function land(world, m) {
  const t = world.territory(m.to), { side } = m, ours = side === 'blue', foe = other(side), g = m.squadId && world.groupOfSquad(m.squadId), place = g && world.territory(g.territoryId).name, e = world.air.seen[side][t.id];
  const looked = sees(world, side, t) || [t.id, ...t.neighbors].some(n => world.groupsAt(n, side).some(o => !isDrone(o))), end = (how, what, text, tone, unit) => { m.end = how; m.endAt = world.time; tell(world, what, side, t, text, tone, unit); };
  if (t.battleId || t.owner !== foe) { m.seen = true; return end('empty', 'empty', `${t.battleId ? `There is fighting at ${t.name}` : `${t.name} has changed hands`}. The missile came down in open country.`, 'info'); }
  m.seen ||= looked; // our side only hears what somebody of ours can see, and so does he
  const say = (how, what, own, his, good, unit) => (ours && !looked ? end(how, 'empty', `The missile came down at ${t.name}. Nobody saw what it hit.`, 'info') : end(how, what, ours ? own : his, how === 'empty' ? 'info' : good === ours ? 'good' : 'bad', unit));
  if (g && g.inBattle) return say('empty', 'empty', `The missile for ${t.name} came down in open country.`, `There is fighting at ${place}. The missile came down in open country.`); // it never empties a battle, and does not tell where his battery went
  const gepard = world.groupsAt(t.id, foe).some(o => !o.inBattle && o.squads.some(q => q.type === 'aa' && q.vehicle && q.vehicle.hp > 0.2));
  if (gepard && world.rng.chance(AIR.gepard)) return say('down', 'down', `Our missile for ${t.name} was shot down. There is an air defence tank at ${t.name}.`, `The air defence tank at ${t.name} got the missile.`, false);
  const n = m.shots.length, why = `${!n ? 'No Patriot was in reach' : n > 1 ? `${COUNT[n] || n} Patriots missed` : `The Patriot at ${world.territory(m.shots[0].from).name} missed`}.${gepard ? ' The air defence tank missed too.'.replace(n ? '' : ' too', '') : ''}`;
  if (m.aim === 'runway') {
    world.air.closed[t.id] = world.time + AIR.closed; if (looked && e) e.closed = world.air.closed[t.id];
    say('hit', 'closed', `The runway at ${t.name} is closed for ${AIR.closed} hours.`, `The runway at ${t.name} is closed for ${AIR.closed} hours. ${why}`, true);
    if (!ours) for (const d of world.groupsAt(t.id, foe)) if (d.post) tell(world, 'ground', foe, t, grounded(d, t), 'warn'); return;
  }
  if (!g) return say('empty', 'empty', `The missile hit an empty field at ${t.name}.`, `The missile for ${t.name} hit an empty field.`);
  const sq = g.squads.find(q => q.id === m.squadId); for (const s of sq.soldiers) world.mourn(foe, s, sq, world.territory(g.territoryId)); g.squads = g.squads.filter(q => q !== sq); world.dropEmptyGroups();
  if (looked && e) e.guns = e.guns.filter(q => q.squadId !== sq.id); if (looked && sq.type === 'patriot' && !(e && e.guns.some(q => q.type === 'patriot'))) delete world.air.fired[side][t.id];
  say('hit', 'hit', `${sq.type === 'patriot' ? 'The' : 'A'} ${GUN[sq.type]} at ${t.name} is destroyed.`, `${g.name} lost ${sq.type === 'patriot' ? 'its' : 'a'} ${GUN[sq.type]} at ${place}. ${why}`, true, sq.type);
}

// ---------- the clock ----------
export function stepAir(world) {
  const { air } = world, clean = (book, h = 0) => { for (const id of Object.keys(book)) if (past(world, book[id] + h)) delete book[id]; };
  clean(air.closed); clean(air.ready); clean(air.warned, AIR.again); for (const side of SIDES) clean(air.fired[side], AIR.told);
  for (const g of [...world.groups]) if (isDrone(g)) stepDrone(world, g);
  lookDown(world); for (const g of world.groups) if (g.side === 'red' && g.post) warn(world, g);
  for (const m of [...air.missiles]) {
    if (m.end) { if (past(world, m.endAt + PICTURE)) air.missiles = air.missiles.filter(o => o !== m); continue; } // it stays a moment, for the picture
    if (!m.met && past(world, m.eta - AIR.meet)) meet(world, m); if (!m.end && past(world, m.eta)) land(world, m);
  }
}

// ---------- the picture ----------
// All that the screen may draw of the air war, and it draws from nothing else: what we cannot see is not in it. k: how far a missile has flown, 0 to 1.
export function skies(world) {
  const out = { missiles: [], drones: [], runways: [], patriots: [] }; if (!world.air) return out;
  for (const m of world.air.missiles) {
    const a = world.territory(m.from), b = world.territory(m.to), ours = m.side === 'blue', k = clamp(((m.end ? m.endAt : world.time) - m.at) / (m.eta - m.at), 0, 1);
    out.missiles.push({ id: m.id, side: m.side, from: m.from, to: m.to, aim: ours ? m.aim : null, k, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, left: Math.max(0, m.eta - world.time), shots: m.shots.map(s => ({ ...s })), end: m.end && !m.seen ? 'unseen' : m.end, endAt: m.endAt });
  }
  for (const g of world.groups) { const f = g.post && flying(world, g); if (f && (g.side === 'blue' || (f.over && noticed(world, world.territory(f.to))))) out.drones.push({ id: g.id, side: g.side, ...f }); }
  for (const t of world.territories) { const left = t.owner === 'blue' ? closed(world, t.id) : (known(world, 'blue', t.id) || { closed: 0 }).closed; if (left) out.runways.push({ territoryId: t.id, side: t.owner, left }); }
  out.patriots = patriots(world, 'blue').map(p => ({ territoryId: p.id, age: p.age })); return out;
}

// What in a save makes no sense is dropped. A campaign without an air war stays without it.
export function mendAir(world) {
  if (!world.air) { delete world.air; return; }
  const a = world.air, towns = new Set(world.territories.map(t => t.id)), num = Number.isFinite, book = (o, good) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([id, v]) => towns.has(id) && good(v))), each = f => Object.fromEntries(SIDES.map(side => [side, f(side)]));
  world.air = {
    missiles: (Array.isArray(a.missiles) ? a.missiles : []).filter(m => m && SIDES.includes(m.side) && towns.has(m.from) && towns.has(m.to) && ['guns', 'runway'].includes(m.aim) && num(m.at) && m.eta > m.at && Array.isArray(m.shots) && m.shots.every(s => s && towns.has(s.from)) && (!m.end || num(m.endAt))),
    ready: book(a.ready, num), closed: book(a.closed, num), warned: Object.fromEntries(Object.entries(a.warned || {}).filter(([, h]) => num(h))),
    seen: each(side => book(a.seen?.[side], e => e && [e.since, e.at].every(h => h === null || num(h)) && num(e.closed) && (!e.stood || Object.values(e.stood).every(num)) && Array.isArray(e.guns) && e.guns.every(q => q && BATTERIES.includes(q.type)))), fired: each(side => book(a.fired?.[side], num)),
  };
  for (const g of world.groups) if (g.post) { if (!Array.isArray(g.post.told)) g.post.told = null; if (!(isDrone(g) && towns.has(g.post.to) && ['x', 'y', 'at', 'shotAt'].every(k => num(g.post[k])))) g.post = null; }
}
