// Fresh troops on their way: raising a task force, bringing an old one up to strength, and the planes, ships and trucks that carry them.
// A transport lands at a support sector and goes on by truck, over own ground in supply, to the task force it is meant for. It follows
// that task force when it moves and joins its battle at the edge it comes from.
import { thousands } from '../core/math.js';
import { MAX_GROUP_SQUADS, other } from '../core/constants.js';
import { UNIT_TYPES } from '../data/units.js';
import { makeRecruit, crewSize } from './roster.js';
import { TICKS_PER_HOUR, atDepot, blendSupply, copy, depot, extendPlan, hours, list, no, ok, own, pointOnLine, pointOnRoad, poor, short, stands, tally } from './rules.js';
import { polylineLength } from './worldgen.js';
import { closed, droneGroup, droneRule, shut } from './air.js';

export const FLIGHT = { air: 1, sea: 2, road: 0.5 };     // hours to an airfield, to a port, and to the capital, where they come from behind the lines
export const TRUCK = 0.6;                                // trucks against marching
const DETOUR = 0.5;                                      // hours to another landing place when the first one is lost
const RUN = { killed: 0.2, wounded: 0.2 };               // what it costs to fight your way out of a town that has just been taken
export const TREATMENT = { price: 0.4, hours: 2 };       // a wounded man against a new one; back at the first full hour after this
const BY = { base: 'road', air: 'air', sea: 'sea' };
const AUTO_FROM = 30;                                    // points in the purse before a group refills itself

// ---------- what is on its way ----------
export const incoming = (world, groupId) => world.transports.filter(t => t.groupId === groupId || (t.newGroup && t.newGroup.id === groupId));
const comingTypes = (world, groupId) => incoming(world, groupId).flatMap(t => t.squads.map(s => s.type));
// The hours a truck needs over own supplied roads. The last town may be somebody else's: that is where the group is fighting.
export function truckRoute(world, side, from, to) {
  if (from === to) return { path: [], hours: 0 };
  const best = new Map([[from, { h: 0, path: [] }]]), open = new Set([from]);
  while (open.size) {
    let id = null; for (const o of open) if (id === null || best.get(o).h < best.get(id).h) id = o;
    const here = best.get(id); if (id === to) return { path: here.path, hours: here.h }; open.delete(id);
    const t = world.territory(id); if (id !== from && (t.owner !== side || !t.supplied || t.battleId)) continue; // nobody drives trucks through this
    for (const n of t.neighbors) { const h = here.h + world.link(id, n).hours * TRUCK; if (!best.has(n) || h < best.get(n).h - 1e-9) { best.set(n, { h, path: [...here.path, n] }); open.add(n); } }
  }
  return null;
}
export const whereabouts = g => (g.move && g.move.progress ? g.move.to : g.territoryId); // where trucks can meet it
const flight = (world, siteId) => FLIGHT[BY[world.landing(siteId)]];

// The support sectors that get these squads to a place soonest. Vehicles may have to take another one than the infantry.
export function bestSites(world, side, units, to) {
  const sites = world.landingSites(side).map(t => { const way = truckRoute(world, side, t.id, to); return way && { siteId: t.id, hours: flight(world, t.id) + way.hours }; }).filter(Boolean).sort((a, b) => a.hours - b.hours);
  const first = types => sites.find(s => types.every(u => world.canLand(s.siteId, u))), out = [];
  for (const u of units) { const s = first([u]); if (!s) return null; const o = out.find(q => q.siteId === s.siteId); if (o) o.units.push(u); else out.push({ ...s, units: [u] }); }
  if (!units.length) return sites.length ? [{ ...sites[0], units: [] }] : null;
  const one = first(units), slowest = Math.max(...out.map(o => o.hours)); // one convoy when that costs no time
  return out.length > 1 && one && one.hours <= slowest + 1e-9 ? [{ ...one, units: [...units] }] : out;
}

// ---------- raising ----------
// The same answer for the question and for the order. Nothing is bought here.
export function canRaise(world, siteId, units, groupId = null, side = 'blue') {
  const cost = (units || []).reduce((n, u) => n + (UNIT_TYPES[u] ? world.recruitCost(siteId, u, side) : 0), 0), how = world.landing(siteId), by = BY[how] || null, out = { cost, by, hours: by ? FLIGHT[by] : 0 }, bad = reason => ({ ok: false, reason, ...out });
  if (!Array.isArray(units) || !units.length) return bad('Pick the units first');
  if (units.some(u => !Object.hasOwn(UNIT_TYPES, u) || !UNIT_TYPES[u].sides.includes(side) || (UNIT_TYPES[u].airWar && !world.air))) return bad('That unit is not available');
  const wrong = depot(world, side, siteId), rule = droneRule(world, side, units, groupId); if (wrong || rule) return bad(rule || wrong.reason); if (closed(world, siteId)) return bad(shut(world, siteId));
  if (!how) return bad('Nothing can land here. Use the capital, an airfield or a port');
  const heavy = units.find(u => !world.canLand(siteId, u)); if (heavy) return bad(UNIT_TYPES[heavy].air ? `${world.air ? 'Drones and helicopters' : 'Helicopters'} need an airfield or the capital` : 'Too heavy to fly in. Use a port or the capital');
  let has = 0, g = null;
  if (groupId) {
    g = world.group(groupId); const coming = incoming(world, groupId); if (g ? g.side !== side : !coming.some(t => t.side === side)) return bad('That is not your task force');
    has = (g ? g.squads.length : 0) + comingTypes(world, groupId).length;
    if (g) { const way = truckRoute(world, side, siteId, whereabouts(g)); if (!way) return bad(`No road is open from here to ${g.name}`); out.hours += way.hours; }
  }
  if (has + units.length > MAX_GROUP_SQUADS) { const room = MAX_GROUP_SQUADS - has; return bad(!groupId ? `A task force holds ${MAX_GROUP_SQUADS} squads at most` : room > 0 ? `There is room for ${room} more` : `${g ? g.name : 'That task force'} is full`); }
  const low = poor(world, side, cost); return low ? bad(low.reason) : { ok: true, reason: null, ...out };
}

function send(world, side, { siteId, group = null, newGroup = null, units = [], jobs = [], by }) {
  const how = BY[world.landing(siteId)], site = world.territory(siteId);
  const t = {
    id: `v${world.nextId++}`, side, owner: by || (side === 'blue' ? 'p1' : 'ai'), by: how, siteId, groupId: group ? group.id : null, newGroup, squads: [], men: jobs.filter(j => j.job === 'man').length, jobs,
    path: [siteId], from: null, at: null, progress: 0, flight: FLIGHT[how], left: 0, total: 0, x: site.x, y: site.y, way: world.lane(siteId, how), waiting: null, seen: side === 'blue',
  };
  world.transports.push(t); for (const type of units) { const sq = world.newSquad(side, type, group || newGroup); if (by) sq.owner = by; t.squads.push(sq); }
  aim(world, t); t.total = t.left; place(world, t); return t;
}
const load = t => { const n = tally(t.squads.map(s => UNIT_TYPES[s.type].name.toLowerCase())), what = Object.entries(n).map(([k, c]) => (c > 1 ? `${c} x ${k}` : k)); if (t.men) what.push(t.men === 1 ? 'one new man' : `${t.men} new men`); if (!what.length) what.push(t.jobs.some(j => j.job === 'treat') ? 'a field hospital' : 'spare parts'); return what; };
const meant = (world, t) => { const g = t.groupId && world.group(t.groupId); return g ? g.name : t.newGroup ? t.newGroup.name : 'a task force that is gone'; };

// ---------- bringing a group up to strength ----------
// Everything one refill order would do, what it costs, and when the last of it is there.
export function refillBill(world, groupId) {
  const g = world.group(groupId), none = { men: 0, wounded: 0, repairs: 0, squads: [], cost: 0, hours: 0, siteId: null, sites: [], treated: 0, coming: { men: 0, squads: 0 }, block: 'That is not your task force' }; if (!g) return none;
  const bill = world.replaceBill(groupId), on = incoming(world, groupId), have = tally([...g.squads.map(s => s.type), ...comingTypes(world, groupId)]), squads = [];
  for (const type of g.plan || []) if (have[type]) have[type]--; else squads.push(type);
  squads.length = Math.min(squads.length, Math.max(0, MAX_GROUP_SQUADS - g.squads.length - comingTypes(world, groupId).length));
  const jobs = bill.men + bill.wounded + bill.repairs, home = !atDepot(world, g.side, g), sites = squads.length || (jobs && !home) ? bestSites(world, g.side, squads, whereabouts(g)) : [];
  const cost = bill.cost + squads.reduce((n, u) => n + world.recruitCost(g.territoryId, u, g.side), 0), coming = { men: on.reduce((n, t) => n + t.men, 0), squads: on.reduce((n, t) => n + t.squads.length, 0) };
  const cut = sites === null, block = g.inBattle ? 'This task force is in a battle' : g.retreating ? 'This task force is falling back and takes no orders yet' : !jobs && !squads.length ? (coming.men || coming.squads ? 'Fresh troops are on their way already' : bill.treated ? 'The wounded are already being treated' : 'This task force is complete')
    : cut && !(jobs && home) ? 'No harbour or airfield of ours can reach it' : world.sides[g.side].points < cheapest(world, g, squads) ? `Needs ${thousands(Math.ceil(cheapest(world, g, squads) - world.sides[g.side].points))} more points` : null;
  return { ...bill, squads, cost, sites: sites || [], siteId: sites && sites.length ? sites.reduce((a, b) => (b.units.length > a.units.length ? b : a)).siteId : home ? g.territoryId : null, hours: sites && sites.length ? Math.max(...sites.map(s => s.hours)) : bill.wounded ? TREATMENT.hours : 0, coming, block };
}
const cheapest = (world, g, squads) => Math.min(...g.squads.flatMap(sq => world.repairs(sq)).map(j => j.cost), ...squads.map(u => world.recruitCost(g.territoryId, u, g.side)));
// What gives most for its price goes first: the wounded, then new men, then spare parts.
const inOrder = jobs => ['treat', 'man', 'repair'].flatMap(k => jobs.filter(j => j.job === k));

// One job at one squad. False when it is no use any more.
export function mend(world, sq, { job, soldierId }) {
  if (job === 'treat') { const m = sq.soldiers.find(s => s.id === soldierId); if (!m || m.status !== 'wounded' || m.due !== undefined) return false; m.due = world.time + TREATMENT.hours; return true; }
  if (job === 'man') { if (sq.soldiers.length >= crewSize(sq.type)) return false; sq.soldiers.push(makeRecruit(world.rng, sq)); return true; }
  if (!sq.vehicle || (sq.vehicle.hp >= 1 && !sq.vehicle.immobile)) return false; sq.vehicle = { hp: 1, immobile: false }; return true;
}
export const enRoute = (world, sq) => world.transports.flatMap(t => t.jobs.filter(j => j.squadId === sq.id));

export const transportCommands = {
  raise(world, side, { siteId, units, groupId = null, name, by }) {
    const can = canRaise(world, siteId, units, groupId, side); if (!can.ok) return no(can.reason);
    const g = groupId ? world.group(groupId) : null, first = groupId && !g ? incoming(world, groupId)[0].newGroup : null;
    const fresh = g ? null : first ? copy(first) : units[0] === 'uav' ? { ...droneGroup(world, side), plan: [] } : { id: `g${world.nextId++}`, ...world.newName(side, name), plan: [] };
    world.sides[side].points -= can.cost;
    const t = send(world, side, { siteId, group: g, newGroup: fresh, units, by });
    if (g) extendPlan(g, comingTypes(world, g.id)); else for (const o of incoming(world, fresh.id)) o.newGroup.plan = comingTypes(world, fresh.id);
    const place = world.territory(siteId).name;
    if (side === 'blue') world.emit('transport', `${g ? `Reinforcements for ${g.name}` : fresh.name}: ${load(t).join(', ')} ${t.by === 'air' ? `flying in to ${place}` : t.by === 'sea' ? `coming by ship to ${place}` : `gathering at ${place}`}, ${hours(t.left)}.`, { what: 'sent', id: t.id, side, territoryId: siteId, groupId: t.groupId, tone: 'info' });
    return ok({ transportId: t.id, cost: can.cost, hours: t.left, groupId: g ? g.id : null, newGroupId: fresh ? fresh.id : null, name: g ? g.name : fresh.name });
  },
  refill(world, side, { groupId, by }) {
    const { g, bad } = own(world, side, groupId); if (bad) return bad;
    const bill = refillBill(world, groupId); if (bill.block) return no(bill.block);
    const purse = world.sides[side], home = !atDepot(world, side, g), at = []; let spent = 0, missing = 0;
    const pay = cost => { if (purse.points < cost) { missing += cost; return false; } purse.points -= cost; spent += cost; return true; };
    for (const { sq, j } of inOrder(g.squads.flatMap(q => world.repairs(q).map(j => ({ ...j, sq: q, j }))))) if (pay(j.cost)) { if (home) mend(world, sq, j); else at.push({ ...j, squadId: sq.id }); }
    const sites = bill.sites.map(s => ({ ...s, units: s.units.filter(u => pay(world.recruitCost(s.siteId, u, side))) })); let first = null;
    // The men travel with the convoy that is there first.
    for (const s of sites.sort((a, b) => a.hours - b.hours)) { const jobs = at.splice(0); if (!s.units.length && !jobs.length) continue; const t = send(world, side, { siteId: s.siteId, group: g, units: s.units, jobs, by }); first ||= t; }
    if (!spent) return no('Not enough points'); delete g.beaten;
    if (side === 'blue') {
      const mended = home && (bill.men || bill.wounded || bill.repairs), here = mended ? `${g.name} takes on replacements.` : '', road = incoming(world, g.id), what = road.flatMap(load);
      world.emit(first ? 'transport' : 'recruit', [here, first ? `On the way to ${g.name}: ${what.join(', ')}, ${hours(Math.max(...road.map(t => t.left)))}.` : '', missing ? `${thousands(missing)} points short for the rest.` : ''].filter(Boolean).join(' '), { ...(first ? { what: 'sent', id: first.id } : {}), side, territoryId: g.territoryId, groupId: g.id, tone: 'good' });
    }
    return ok({ spent, short: missing, hours: bill.hours });
  },
  auto(world, side, { groupId, on }) {
    const g = world.group(groupId); if (!g || g.side !== side) return no('That is not your task force');
    g.autoRefill = !!on; if (on) autoRefill(world, [g]); return ok({ on: g.autoRefill }); // what can be done is done at once, so the switch is seen to work
  },
};
// Groups that look after themselves: as soon as they stand still, are in supply, and there is something in the purse.
export function autoRefill(world, groups = world.groups) {
  for (const g of groups) {
    if (!g.autoRefill || g.move || g.inBattle || world.sides[g.side].points < AUTO_FROM || !world.territory(g.territoryId).supplied || world.territory(g.territoryId).owner !== g.side) continue;
    const bill = refillBill(world, g.id); if (!bill.block && bill.cost >= Math.min(AUTO_FROM, 10)) transportCommands.refill(world, g.side, { groupId: g.id, by: g.owner });
  }
}

// ---------- under way ----------
const cap = s => s[0].toUpperCase() + s.slice(1);
const tell = (world, t, what, text, tone, territoryId = t.at || t.siteId) => { if (t.side === 'blue') world.emit('transport', text, { what, id: t.id, side: t.side, territoryId, groupId: t.groupId, tone }); };
const drop = (world, t) => { world.transports = world.transports.filter(o => o !== t); };
const convoy = (world, t) => (t.squads.length ? `${cap(t.squads.length === 1 ? 'one squad' : `${t.squads.length} squads`)} for ${meant(world, t)}` : `Replacements for ${meant(world, t)}`);

export function place(world, t) {
  let p;
  if (t.from) p = pointOnRoad(world.link(t.from, t.path[0]), t.from, t.progress);
  else if (!t.at && t.way) { const at = [0]; for (let i = 1; i < t.way.length; i++) at.push(at[i - 1] + polylineLength([t.way[i - 1], t.way[i]])); p = pointOnLine(t.way, at, t.progress); }
  else p = world.territory(t.at || t.siteId);
  t.x = Math.round(p.x * 10) / 10; t.y = Math.round(p.y * 10) / 10;
}
// The way ahead from the next town on, and the hours it takes. Returns false when no road is open.
function aim(world, t) {
  const g = t.groupId && world.group(t.groupId), next = t.from ? t.path[0] : t.at || t.siteId, leg = t.from ? world.link(t.from, next).hours * TRUCK * (1 - t.progress) : t.at ? 0 : t.flight * (1 - t.progress);
  const way = g ? truckRoute(world, t.side, next, whereabouts(g)) : { path: [], hours: 0 };
  t.path = t.at ? (way ? way.path : []) : [next, ...(way ? way.path : [])]; t.left = Math.round((leg + (way ? way.hours : 0)) * 1000) / 1000; if (t.left > t.total) t.total = t.left; return !!way;
}

// Every tick: a little further along the road. Decisions fall in towns, and a few times an hour.
export function stepTransports(world, tidy) {
  for (const t of [...world.transports]) {
    if (t.at) { if (tidy) decide(world, t); continue; }
    const time = t.from ? world.link(t.from, t.path[0]).hours * TRUCK : t.flight;
    t.progress += 1 / (time * TICKS_PER_HOUR); t.left = Math.max(0, t.left - 1 / TICKS_PER_HOUR);
    const g = t.groupId && t.from ? world.group(t.groupId) : null;
    if (g && g.move && g.move.from === t.from && g.move.to === t.path[0] && g.move.progress <= t.progress && g.move.progress > 0) { deliver(world, t, g, null); continue; } // caught up on the march
    if (t.progress >= 1) { if (t.from) { const from = t.from; t.at = t.path[0]; t.from = null; t.progress = 0; arrive(world, t, from); } else land(world, t); }
    else if (tidy) {
      if (t.from && world.territory(t.path[0]).owner !== t.side && !(g && whereabouts(g) === t.path[0] && !g.retreating)) turnBack(world, t); else aim(world, t);
    }
    if (world.transports.includes(t)) place(world, t);
  }
}
// The town ahead is lost and nobody of ours is there: back to where they came from, while that is still ours.
function turnBack(world, t) {
  if (world.territory(t.from).owner !== t.side) return; // both ends lost: whatever happens is decided on arrival
  const to = t.from; t.from = t.path[0]; t.path = [to]; t.progress = 1 - t.progress; tell(world, t, 'diverted', `${convoy(world, t)} turned back to ${world.territory(to).name}. The road is not safe.`, 'warn', to); aim(world, t);
}
function land(world, t) {
  const site = world.territory(t.siteId), enemy = world.groupsAt(site.id, other(t.side)).length > 0, shutNow = closed(world, site.id) > 0, busy = site.owner !== t.side || site.battleId || enemy || shutNow;
  if (busy && !(t.by === 'road' && site.owner === t.side)) { // no planes or ships into a fight: somewhere else, or wait outside
    const g = t.groupId && world.group(t.groupId), units = t.squads.map(s => s.type), near = world.landingSites(t.side).filter(q => units.every(u => world.canLand(q.id, u)))
      .map(q => ({ q, h: g ? (truckRoute(world, t.side, q.id, whereabouts(g)) || { hours: 50 }).hours + flight(world, q.id) * 0.1 : Math.hypot(q.x - site.x, q.y - site.y) })).sort((a, b) => a.h - b.h)[0];
    if (!near) {
      if (site.owner !== t.side && !world.territories.some(q => q.owner === t.side)) return drop(world, t);
      t.progress = 0.97; if (!t.waiting) { t.waiting = `Cannot land at ${site.name}`; tell(world, t, 'waiting', `${convoy(world, t)} cannot land at ${site.name}. They wait until the ${shutNow ? 'runway is open' : 'fighting is over'}.`, 'warn', site.id); } return place(world, t);
    }
    const how = BY[world.landing(near.q.id)]; t.siteId = near.q.id; t.by = how; t.flight = Math.max(DETOUR, 0.1); t.progress = 0; t.waiting = null; t.way = [[Math.round(t.x), Math.round(t.y)], [near.q.x, near.q.y]];
    tell(world, t, 'diverted', `${convoy(world, t)} cannot land at ${site.name} and will come in at ${near.q.name}.`, 'warn', near.q.id); aim(world, t); return;
  }
  t.at = site.id; t.way = null; t.progress = 0; t.path = []; t.by = 'road'; t.waiting = null; place(world, t); arrive(world, t, null);
}
// In a town, coming down the road from `from`, or just landed.
function arrive(world, t, from) {
  const town = world.territory(t.at), g = t.groupId && world.group(t.groupId);
  if (g && !g.retreating && g.territoryId === t.at && stands(world, g)) return deliver(world, t, g, from);
  if (town.owner !== t.side) return flee(world, t);
  decide(world, t);
}
// Standing in a town: hand over, drive on, or wait.
function decide(world, t) {
  const town = world.territory(t.at), foes = world.groupsAt(t.at, other(t.side)).length > 0;
  let g = t.groupId ? world.group(t.groupId) : t.newGroup ? world.group(t.newGroup.id) : null;
  if (g && !t.groupId) { t.groupId = g.id; t.newGroup = null; }
  if (g && !g.retreating && g.territoryId === t.at && stands(world, g)) return deliver(world, t, g, null);
  if (town.owner !== t.side) return flee(world, t);
  if (!g) { // the task force is gone, or it is a new one
    if (!t.squads.length) { const back = t.jobs.reduce((n, j) => n + j.cost, 0); world.pay(t.side, back); tell(world, t, 'lost', `${meant(world, t)} is gone. The replacements stay at ${town.name}, and ${thousands(back)} points come back.`, 'warn'); return drop(world, t); }
    return form(world, t, foes);
  }
  if (foes || town.battleId) { if (t.squads.length) { drop(world, t); return form(world, t, foes, g); } return; } // caught in the middle of it: whoever is here fights
  if (g.inBattle && !t.squads.length) return wait(world, t, `Waiting for ${short(g.name)}`, null); // recruits are no use in the middle of a battle
  if (!aim(world, t)) return wait(world, t, `No way through to ${short(g.name)}`, `${convoy(world, t)} cannot get through and wait at ${town.name}.`);
  if (!t.path.length) return; // it has just left, or is about to arrive
  if (g.retreating && world.territory(t.path[0]).owner !== t.side) return;
  t.waiting = null; t.from = t.at; t.at = null; t.progress = 0; t.by = 'road'; place(world, t);
}
function wait(world, t, text, say) { if (t.waiting !== text) { t.waiting = text; if (say) tell(world, t, 'waiting', say, 'warn'); } t.path = []; t.left = 0; }

// A task force of its own: newly raised, or because the one they were meant for is gone, full, or out of reach.
function form(world, t, foes, was = null) {
  const town = world.territory(t.at), made = !!t.newGroup && !was, g = world.newGroup(t.side, t.at, t.owner, made ? t.newGroup : null); drop(world, t);
  g.plan = made ? [...t.newGroup.plan] : t.squads.map(s => s.type); g.squads = t.squads; if (!made) world.renumber(g);
  if (t.side === 'blue') world.emit('recruit', made ? `${g.name} is ready at ${town.name}.` : `${g.name} has been formed at ${town.name} from ${t.squads.length === 1 ? 'a squad' : `${t.squads.length} squads`} meant for ${was ? was.name : 'a task force that is gone'}.`, { territoryId: town.id, side: t.side, groupId: g.id, tone: 'good' });
  if (t.jobs.length) world.pay(t.side, t.jobs.reduce((n, j) => n + j.cost, 0));
  if (town.battleId) world.join(g, null); else if (foes && world.fighters(g)) world.startBattle(town.id, other(t.side), world.groupsAt(town.id, other(t.side))[0].cameFrom || town.neighbors[0]);
  return g;
}
function deliver(world, t, g, from) {
  if (!t.groupId) { t.groupId = g.id; t.newGroup = null; }
  const room = Math.max(0, MAX_GROUP_SQUADS - g.squads.length), joining = t.squads.splice(0, room), town = world.territory(g.territoryId);
  if (joining.length) {
    blendSupply(g, 1, joining.length); g.squads.push(...joining); extendPlan(g);
    const names = joining.map(s => s.name); if (t.side === 'blue') world.emit('recruit', `${names.length > 3 ? `${names.length} squads` : list(names)} ${names.length === 1 ? 'has' : 'have'} joined ${g.name}.`, { territoryId: town.id, side: t.side, groupId: g.id, tone: 'good' });
    if (g.inBattle) { const b = world.battleAt(g.territoryId); world.reinforce(b, g, joining, from); }
  }
  if (t.squads.length) { // no room left for the others
    const rest = { ...t, jobs: [], men: 0, at: t.at || t.from }; world.transports.push(rest); if (town.owner === t.side || t.from) form(world, rest, false, g); else drop(world, rest);
  }
  t.squads = []; if (!t.jobs.length) return drop(world, t);
  if (g.inBattle) { t.at ||= t.from; t.from = null; t.progress = 0; return wait(world, t, `Waiting for ${short(g.name)}`, null); }
  let back = 0; for (const j of t.jobs) { const sq = g.squads.find(s => s.id === j.squadId); if (!sq || !mend(world, sq, j)) back += j.cost; }
  if (back) world.pay(t.side, back); delete g.beaten; drop(world, t);
  if (t.side === 'blue') world.emit('recruit', `${g.name}: ${load({ ...t, squads: [] }).join(', ')} arrived.`, { territoryId: town.id, side: t.side, groupId: g.id, tone: 'good' });
}
// The town was taken with them in it. They fight their way to the nearest own town, or are lost.
function flee(world, t) {
  const town = world.territory(t.at), { rng } = world, to = town.neighbors.filter(n => world.territory(n).owner === t.side).sort((a, b) => world.link(town.id, a).hours - world.link(town.id, b).hours)[0], all = t.squads.reduce((n, s) => n + s.soldiers.length, 0) + t.men; let lost = 0;
  for (const sq of t.squads) {
    const stay = []; for (const m of sq.soldiers) { if (!to || rng.chance(RUN.killed)) { lost++; world.mourn(t.side, m, sq, town); continue; } if (rng.chance(RUN.wounded)) m.status = 'wounded'; stay.push(m); }
    sq.soldiers = stay; if (stay.length) world.pickLeader(sq);
  }
  t.squads = t.squads.filter(s => s.soldiers.length); if (t.men) { const gone = to ? Math.round(t.men * RUN.killed) : t.men; lost += gone; for (let i = 0; i < gone; i++) t.jobs.splice(t.jobs.findIndex(j => j.job === 'man'), 1); t.men -= gone; }
  if (!to || (!t.squads.length && !t.jobs.length)) { tell(world, t, 'lost', `The troops on their way to ${meant(world, t)} were lost at ${town.name}, ${all === 1 ? 'one man' : `${all} men`}.`, 'bad'); return drop(world, t); }
  tell(world, t, 'diverted', `${convoy(world, t)} had to fight their way out of ${town.name}${lost ? ` and lost ${lost === 1 ? 'one man' : `${lost} men`}` : ''}.`, 'bad'); t.from = town.id; t.at = null; t.path = [to]; t.progress = 0; t.waiting = null; place(world, t);
}

// ---------- ways over sea and through the air ----------
// From the nearest edge of the map to the town: straight through the air, over water for ships.
export function findLane(world, siteId, how) {
  const t = world.territory(siteId), { w, h } = world, edges = [[0, t.y], [w, t.y], [t.x, 0], [t.x, h]].sort((a, b) => Math.hypot(a[0] - t.x, a[1] - t.y) - Math.hypot(b[0] - t.x, b[1] - t.y)), straight = [edges[0].map(Math.round), [t.x, t.y]];
  if (how === 'air') return straight; if (how !== 'sea') return null;
  const S = 40, nx = Math.ceil(w / S), ny = Math.ceil(h / S), id = (i, j) => j * nx + i, from = new Map(), cx = Math.floor(t.x / S), cy = Math.floor(t.y / S);
  const wet = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && !from.has(id(i, j)) && world.landAt((i + 0.5) * S, (j + 0.5) * S) < 0;
  // The nearest water that leads to open sea: a lake in front of the town does not, so the search goes on further out.
  for (let r = 0; r <= 8; r++) {
    const open = []; for (let j = cy - r; j <= cy + r; j++) for (let i = cx - r; i <= cx + r; i++) if (Math.max(Math.abs(i - cx), Math.abs(j - cy)) === r && wet(i, j)) { from.set(id(i, j), null); open.push([i, j]); }
    for (let k = 0; k < open.length; k++) {
      const [i, j] = open[k];
      if (!i || !j || i === nx - 1 || j === ny - 1) { const line = []; for (let c = id(i, j); c !== null; c = from.get(c)) line.push([Math.round((c % nx + 0.5) * S), Math.round((Math.floor(c / nx) + 0.5) * S)]); return [...line.filter((_, n) => n % 3 === 0 || n === line.length - 1), [t.x, t.y]]; }
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) if (wet(i + di, j + dj)) { from.set(id(i + di, j + dj), id(i, j)); open.push([i + di, j + dj]); }
    }
  }
  return straight;
}
