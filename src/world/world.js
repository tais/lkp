// The campaign: who holds what, where the battlegroups are, what each side knows, and what it all costs.
// All state is plain data. It changes only through command(), step() and applyResult(), in fixed ticks, so the
// same seed with the same commands always gives the same war, whatever the frame rate.
//
// The rules are spread over: world.js (time, towns, battles, reports), transports.js (raising, refilling, planes, ships and trucks),
// together.js (attacks that arrive in the same moment), guns.js (whatever fires from a distance), supply.js (stocks and convoys),
// air.js (drones, missiles and Patriots, only in a campaign with an air war), rules.js (small shared things).
import { WORLD_HOURS_PER_SEC, WORLD_W, WORLD_H, MAX_GROUP_SQUADS, FIELDS, SIDES, other } from '../core/constants.js';
import { clamp, thousands } from '../core/math.js';
import { RNG, hashSeed } from '../core/rng.js';
import { UNIT_TYPES, KITS, WORKS } from '../data/units.js';
import { TASK_FORCES } from '../data/names.js';
import { makeSquad, makeCallsign, crewSize, squadValue, squadXp, rankFor, xpStep, XP_WORDS } from './roster.js';
import { generateWorld, makeLandSampler, roadEdge, seedNumber } from './worldgen.js';
import { DAWN, newMind, runStrategy, groupPower } from './strategicAI.js';
import { TICKS_PER_HOUR, TIDY_EVERY, TIDY_HOURS, CAPTURE_HOURS, COUNT, atDepot, blendSupply, copy, depot, dropFromPlan, extendPlan, fields, fights, hours, isTruck, last, list, men, no, ok, own, pointOnRoad, poor, short, stands, waiting, MOST_DIGGERS } from './rules.js';
import * as transports from './transports.js';
import * as together from './together.js';
import * as guns from './guns.js';
import * as supply from './supply.js';
import { AIR, SEEN, aimed, airCommands, apart, closed, droneGroup, droneRule, hasPatriot, home, isDrone, launch, mendAir, sees, shut, spot, startAir, stepAir, watch as flyTo } from './air.js';

export const START_HOUR = DAWN;        // the war starts at dawn on day one
export { TICKS_PER_HOUR };
export const HOLD_TO_WIN = 11;       // on the small map, see SIZES
export const HOLD_HOURS = 6;         // and keep them this long, so nobody loses the war while looking elsewhere
export const POINTS_CAP = 1500;
const STORY_GAP = 3;                 // hours between two lines about what the enemy is up to
export const GUN_RANGE = guns.REACH.guns;
export const REACH = guns.REACH, SHELLING = guns.SHELLING;
export const TRAINING = { hours: 8, price: 10, gain: 0.15, top: 0.6 }; // price a squad, gain a man in one course (more when others teach him, see taught()). Nobody gets above the top without a battle
const { TREATMENT } = transports;
const UNSURE = 300; // the power we count for a column of unknown size
const SIZE = { light: 'light', medium: 'company-sized', heavy: 'heavy' };
const { LOW_SUPPLY } = supply;
const OPPOSITE = { west: 'east', east: 'west', north: 'south', south: 'north' };
const ORDINAL = n => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const COLOURS = 8;

// How hard the war is. Every lever is a number in this table, and the terms on the title screen are written from the
// same numbers, so what the player reads is what he gets. No level gives the enemy knowledge he could not have.
//   blue      our points at the start (his are in `points`)      groups    battlegroups he starts with, for every three of ours
//   income    factor on what his towns pay him                   gap       hours between his attacks, at first and at full pressure
//   probes    hours in which he attacks with one column only     pressure  hours until he fights at full stretch
//   nerve     how much less strength than usual he wants before he attacks
//   guns      factor on the shells that stand beside each of his howitzer batteries, in whole loads: two, three or four
//   air       the share of his income he may spend on the air war, when there is one
// The battlefield commander reads the level from spec.difficulty (LEVELS in tactical/ai.js): how fast and how well he works together.
const PURSE = 260;
const more = (k, what) => `${Math.round(Math.abs(k - 1) * 100)}% ${k > 1 ? 'more' : what}`;
const terms = (name, l) => ({ ...l, name, desc: `The enemy starts with ${COUNT[l.groups].toLowerCase()} groups for every three of yours${l.income === 1 ? '' : ` and earns ${more(l.income, 'less')}`}. ${l.say}${l.guns === 1 ? '' : ` His guns have a third ${l.guns > 1 ? 'more' : 'fewer'} shells.`}${l.blue === PURSE ? '' : ` You start with ${l.blue} points instead of ${PURSE}.`}` });
export const LEVELS = {
  easy: terms('Easy', { blue: 420, points: PURSE, groups: 4, income: 1, gap: [26, 9], probes: 40, pressure: 150, nerve: -0.1, guns: 0.7, air: 0.12, say: 'His officers are slow.' }),
  normal: terms('Normal', { blue: PURSE, points: PURSE, groups: 5, income: 1, gap: [22, 6], probes: 34, pressure: 130, nerve: 0, guns: 1, air: 0.2, say: 'A town pays him what it pays you.' }),
  hard: terms('Hard', { blue: PURSE, points: PURSE, groups: 6, income: 1, gap: [12, 5], probes: 20, pressure: 70, nerve: 0.1, guns: 1.2, air: 0.26, say: 'He attacks early and often. His officers react fast.' }),
};
// How big the war is. `groups` is what we start with; the enemy has as many more as his level says. The hours are measured: whole wars with
// real battles at normal speed took 40, 62 and 96 minutes in the middle, 110 to 230 at most, and a player who stops to think needs half as much again.
const NEED = 0.78; // the share of the towns that wins
const size = (name, towns, groups, length) => ({ name, towns, groups, need: Math.round(towns * NEED), desc: `${towns} towns, ${Math.round(towns * NEED)} to win. ${length}` });
export const SIZES = {
  small: size('Small', 14, 3, 'You start with three task forces. About an hour.'),
  normal: size('Normal', 20, 4, 'You start with four task forces. One to three hours.'),
  large: size('Large', 26, 6, 'You start with six task forces. Two hours or more.'),
};
// Why a task force without anybody who fights on the ground cannot march on a town, and what it is good for instead.
const loneReason = g => {
  const air = g.squads.some(sq => sq.type === 'gunship'), guns = g.squads.some(sq => !fields(sq) && sq.type !== 'gunship');
  return air && !guns ? 'Helicopters cannot take a town alone. Leave them at their airfield and send ground troops: they fly to every battle in reach' : `${guns ? (air ? 'Guns and helicopters' : 'Guns') : 'Trucks'} cannot take a town alone. Send ground troops with them`;
};
const OUR_EXTRA = [['rifle', 'rifle', 'mg', 'at', 'assault', 'mrap'], ['rifle', 'rifle', 'at', 'mg', 'sniper', 'engineer'], ['rifle', 'assault', 'mg', 'ifv', 'rifle', 'at']];
const HIS_EXTRA = [['regular', 'regular', 'mg', 'rpg', 'ifv', 'militia'], ['regular', 'regular', 'mg', 'rpg', 'ifv', 'militia'], ['regular', 'militia', 'militia', 'rpg', 'technical', 'mg'], ['regular', 'regular', 'rpg', 'mg', 'sniper', 'battery'], ['regular', 'militia', 'mg', 'rpg', 'technical', 'mortar']];

export function createWorld(seed, { level, size: extent, air = false } = {}) {
  if (!Object.hasOwn(LEVELS, level)) level = 'normal'; if (!Object.hasOwn(SIZES, extent)) extent = 'normal';
  const gen = generateWorld(seed, extent), capital = side => gen.territories.find(t => t.capital && t.owner === side).id;
  const world = new World({
    version: 1, seed, level, size: extent, w: gen.w, h: gen.h, ticks: 0, carry: 0, time: START_HOUR, over: null, dominance: null, rng: hashSeed('campaign', seedNumber(seed)), nextId: 1,
    sides: { blue: { points: LEVELS[level].blue, income: 0, capitalId: capital('blue'), raised: 0, crews: [] }, red: { points: LEVELS[level].points, income: 0, capitalId: capital('red'), raised: 0, crews: [] } },
    territories: gen.territories, links: gen.links, rivers: gen.rivers, groups: [], transports: [], convoys: [], shellings: [], battles: [], reports: { blue: [], red: [] },
    ai: { red: newMind() }, said: {}, fallen: [], log: [], events: [],
  });
  deployForces(world, gen.opening);
  world.territory(world.sides.red.capitalId).works = { level: 1, job: null, seen: 0 }; // he has had time to prepare
  if (air) { startAir(world); for (const g of world.groups) supply.count(g); }
  return world;
}

// Three groups for blue on a small map, five or more for red, and two of them already on a collision course.
function deployForces(world, opening) {
  const { rng } = world, at = id => world.territory(id), road = (a, b) => world.link(a, b).hours;
  const raise = (side, tid, types) => { const g = world.newGroup(side, tid); types = types.filter(type => UNIT_TYPES[type]); for (const type of types) g.squads.push(world.newSquad(side, type, g)); g.plan = [...types]; return g; };
  const bySide = side => world.territories.filter(t => t.owner === side && t.id !== opening.at);
  // Front towns first, the most exposed on top.
  const front = side => bySide(side).filter(t => !t.capital).map(t => ({ t, s: t.neighbors.filter(n => at(n).owner !== side).length * 2 + t.neighbors.filter(n => at(n).owner === other(side)).length + rng.next() * 0.5 })).sort((a, b) => b.s - a.s).map(e => e.t.id);

  const redHours = road(opening.redFrom, opening.at), redEta = Math.min(redHours, 1.65);
  const lead = raise('blue', opening.blueFrom, ['command', 'rifle', 'rifle', 'assault', 'mg', 'at', 'sniper', 'battery']);
  if (opening.blueFrom !== opening.at) {
    const hours = road(opening.blueFrom, opening.at), eta = Math.min(hours, redEta - 0.5); // first in, so our men are the ones dug in
    lead.move = { from: opening.blueFrom, to: opening.at, progress: 1 - eta / hours, path: [opening.at] }; lead.alone = true; // it is a race: nobody who is sent after it holds it up
  }
  const blueSpots = front('blue').filter(id => id !== opening.blueFrom), blueCap = world.sides.blue.capitalId;
  raise('blue', blueSpots[0] || blueCap, ['tank', 'ifv', 'rifle', 'rifle', 'engineer', 'mg']);
  raise('blue', blueCap, ['rifle', 'rifle', 'assault', 'mortar', 'drone', 'mrap', 'mg', 'truck']);
  const extra = SIZES[world.size].groups - 3; for (let i = 0; i < extra; i++) raise('blue', blueSpots[i + 1] || blueCap, OUR_EXTRA[i % OUR_EXTRA.length]);

  const column = raise('red', opening.redFrom, ['militia', 'regular', 'regular', 'militia', 'rpg', 'mg', 'technical', 'battery']);
  column.move = { from: opening.redFrom, to: opening.at, progress: 1 - redEta / redHours, path: [opening.at] }; column.alone = true;
  const redSpots = front('red').filter(id => id !== opening.redFrom), redCap = world.sides.red.capitalId, spot = i => redSpots[i] || redCap;
  raise('red', spot(0), ['regular', 'regular', 'rpg', 'mg', rng.pick(['mortar', 'sniper']), 'technical', 'militia', 'battery']);
  raise('red', spot(1), ['tank', 'ifv', 'regular', 'rpg', 'regular', 'militia']);
  raise('red', redCap, ['command', 'regular', 'regular', 'sniper', 'rpg', 'mg', 'technical', 'battery', 'truck']);
  const groups = Math.round(world.terms.groups * SIZES[world.size].groups / 3), rabble = ['militia', 'militia', 'militia', 'rpg', rng.pick(['technical', 'mg'])];
  if (groups > 4) raise('red', spot(2), rabble);
  for (let i = 5; i < groups; i++) raise('red', i < 7 && !extra ? redCap : i % 3 === 1 ? redCap : spot(i - 2), HIS_EXTRA[(i - 5) % HIS_EXTRA.length]);

  for (const g of world.groups) { world.place(g); supply.count(g); }
  world.resupply();
  const name = at(opening.at).name;
  world.say(lead.move ? `${lead.name}, this is command. Secure ${name} before the enemy column gets there.` : `${lead.name}, this is command. Enemy column on the road to ${name}. Hold the town.`, { tone: 'contact', territoryId: opening.at });
  for (const side of SIDES) { world.look(side); world.look(side); }
}

export class World {
  #ports = null; // worked out once from the map
  #lanes = new Map(); // the way ships and planes take to a town
  #land; // elevation and biome lookup, rebuilt from the seed

  constructor(data) {
    Object.assign(this, data);
    this.rng = new RNG(data.rng);
    this.#land = makeLandSampler(data.seed, data.size);
  }
  static fromJSON(obj) {
    if (!obj || obj.version !== 1) throw new Error('This save belongs to another version of the game');
    const data = copy({ level: 'normal', size: 'small', w: WORLD_W, h: WORLD_H, transports: [], convoys: [], shellings: [], said: {}, fallen: [], log: [], events: [], rivers: [], dominance: null, over: null, ...obj });
    const broken = damage(data); if (broken) throw new Error(`This save is damaged: ${broken}`);
    const world = new World(data); modernise(world); return world;
  }
  toJSON() {
    const { version, seed, level, size: extent, w, h, ticks, carry, time, over, dominance, nextId, sides, territories, links, rivers, groups, transports: road, convoys, shellings, battles, reports, ai, said, fallen, log, events } = this;
    return copy({ version, seed, level, size: extent, w, h, ticks, carry, time, over, dominance, rng: this.rng.s, nextId, sides, territories, links, rivers, groups, transports: road, convoys, shellings, battles, reports, ai, said, fallen, log, events, ...(this.air ? { air: this.air } : {}), ...(this.mission ? { mission: this.mission } : {}) });
  }

  // ---------- looking things up ----------
  get terms() { return LEVELS[this.level] || LEVELS.normal; }
  get need() { return Math.round(this.territories.length * NEED); } // towns to hold for victory
  landAt(x, y) { return this.#land.landAt(x, y); }
  biomeAt(x, y) { return this.#land.biomeAt(x, y); }
  get enemyReports() { return this.reports.blue; }
  territory(id) { return this.territories.find(t => t.id === id) || null; }
  group(id) { return this.groups.find(g => g.id === id) || null; }
  link(a, b) { return this.links.find(l => (l.a === a && l.b === b) || (l.a === b && l.b === a)) || null; }
  battleAt(territoryId) { return this.battles.find(b => b.territoryId === territoryId) || null; }
  edge(territoryId, neighborId) { return roadEdge(this.link(territoryId, neighborId), territoryId); }
  groupsAt(territoryId, side = null) { return this.groups.filter(g => (!side || g.side === side) && g.territoryId === territoryId && stands(this, g)); }
  squad(id) { for (const g of this.groups) for (const s of g.squads) if (s.id === id) return s; return null; }
  isWaiting(g) { return waiting(this, g); }
  groupOfSquad(squadId) { return this.groups.find(g => g.squads.some(s => s.id === squadId)) || null; }
  held(side) { return this.territories.filter(t => t.owner === side); }

  // Best way from one territory to another: { path:[ids after `from`], hours }. Avoids ground others hold where it can.
  route(side, from, to) {
    if (from === to) return { path: [], hours: 0 };
    const best = new Map([[from, { cost: 0, hours: 0, path: [] }]]), open = new Set([from]), done = new Set();
    while (open.size) {
      let id = null; for (const o of open) if (id === null || best.get(o).cost < best.get(id).cost) id = o;
      if (id === to) return { path: best.get(id).path, hours: best.get(id).hours };
      open.delete(id); done.add(id); const here = best.get(id);
      for (const n of this.territory(id).neighbors) {
        if (done.has(n)) continue;
        const t = this.territory(n), h = this.link(id, n).hours, cost = here.cost + h + (n === to ? 0 : t.battleId ? 12 : t.owner === side ? 0 : 2.5);
        if (!best.has(n) || cost < best.get(n).cost) { best.set(n, { cost, hours: here.hours + h, path: [...here.path, n] }); open.add(n); }
      }
    }
    return null;
  }
  // Hours until a moving group reaches the end of its orders, with the time it waits for others.
  eta(groupId) { const g = this.group(groupId); return g ? together.eta(this, g) : 0; }
  // A coordinated attack on this town: { territoryId, groupIds, hours, waiting } or null.
  joint(territoryId, side = 'blue') { return together.joint(this, territoryId, side); }

  // Who is ahead, and how long the war can still last. Holding `need` towns for `hours` wins it.
  standing() {
    const d = this.dominance, blue = this.held('blue').length, red = this.held('red').length;
    return { blue, red, free: this.territories.length - blue - red, need: this.need, hours: HOLD_HOURS, countdown: d ? { side: d.side, left: clamp(HOLD_HOURS - (this.time - d.since), 0, HOLD_HOURS), paused: this.contested(d.side).length > 0 } : null };
  }
  // The towns the leading side may be about to lose, when losing them would break its hold. While there are any, the countdown waits.
  contested(side) {
    const held = this.held(side), shaky = held.filter(t => t.battleId || (t.capture && t.capture.side !== side));
    return held.length - shaky.length < this.need ? shaky : [];
  }
  // Blue towns the enemy is taking at this moment, because nobody stands in his way.
  threats() { return this.held('blue').filter(t => t.capture && t.capture.side === 'red').map(t => ({ territoryId: t.id, name: t.name, capital: !!t.capital, progress: clamp(t.capture.progress, 0, 1), defended: false })); }
  // The group of ours that can be in a town first, or null. Guns alone are no help there.
  relief(territoryId) {
    let best = null;
    for (const g of this.groups) {
      if (g.side !== 'blue' || g.inBattle || g.retreating || !this.fighters(g) || (this.air && hasPatriot(g)) || (g.territoryId === territoryId && !g.move)) continue;
      const way = this.route('blue', g.move ? g.move.to : g.territoryId, territoryId), h = way && way.hours + (g.move ? this.link(g.move.from, g.move.to).hours * (1 - g.move.progress) : 0);
      if (way && (!best || h < best.hours)) best = { group: g, hours: h };
    }
    return best;
  }

  // ---------- prices ----------
  recruitCost(territoryId, unit, side = 'blue') {
    const def = UNIT_TYPES[unit], plants = this.held(side).filter(t => t.kind === 'industrial' && t.supplied).length;
    return def.kind === 'vehicle' ? Math.round(def.cost * (1 - 0.1 * Math.min(plants, 3)) / 5) * 5 : def.cost;
  }
  // What it takes to make one squad whole again, as separate jobs so half a budget still helps. Farms at home feed the
  // recruits, so each of the first three makes a man 10% cheaper.
  repairs(sq) {
    const def = UNIT_TYPES[sq.type], jobs = [], coming = transports.enRoute(this, sq), farms = this.held(sq.side).filter(t => t.kind === 'farmland' && t.supplied).length;
    const per = Math.max(4, def.kind === 'vehicle' ? 12 : def.cost * 0.75 / def.men.length) * (1 - 0.1 * Math.min(farms, 3));
    for (const s of sq.soldiers) if (s.status === 'wounded' && s.due === undefined && !coming.some(j => j.soldierId === s.id)) jobs.push({ job: 'treat', cost: Math.max(1, Math.round(per * TREATMENT.price)), soldierId: s.id });
    for (let i = sq.soldiers.length + coming.filter(j => j.job === 'man').length; i < crewSize(sq.type); i++) jobs.push({ job: 'man', cost: Math.round(per) });
    if (sq.vehicle && (sq.vehicle.hp < 1 || sq.vehicle.immobile) && !coming.some(j => j.job === 'repair')) jobs.push({ job: 'repair', cost: Math.max(5, Math.round((1 - sq.vehicle.hp) * def.cost * 0.5)) });
    return jobs;
  }
  replaceCost(groupId) { return this.replaceBill(groupId).cost; }
  // The same as a bill: places to fill, wounded to treat, vehicles to repair. `treated` are already paid for and on their way back.
  replaceBill(groupId) {
    const g = this.group(groupId), jobs = g ? g.squads.flatMap(sq => this.repairs(sq)) : [], count = job => jobs.filter(j => j.job === job).length;
    return { men: count('man'), wounded: count('treat'), repairs: count('repair'), cost: jobs.reduce((n, j) => n + j.cost, 0), treated: g ? g.squads.reduce((n, sq) => n + sq.soldiers.filter(s => s.status === 'wounded' && s.due !== undefined).length, 0) : 0, hours: TREATMENT.hours + 1 };
  }
  // Everything one refill order does: men, wounded, vehicles, and the squads that are missing from the plan. See transports.js.
  refillBill(groupId) { return transports.refillBill(this, groupId); }
  canRaise(siteId, units, groupId = null, side = 'blue') { return transports.canRaise(this, siteId, units, groupId, side); }
  incoming(groupId) { return transports.incoming(this, groupId); }
  transportsFor(side = 'blue') { return this.transports.filter(t => t.side === side || (side === 'blue' && t.seen)); }
  // How a task force lives: { state, path, from, cut, hours, shells: [have, max], supply, stores, convoy }. See supply.js.
  supplyOf(groupId) { return supply.supplyOf(this, groupId); }
  convoysFor(side = 'blue') { return supply.convoysFor(this, side); }
  restock(g) { supply.restock(this, g); }
  trainBill(groupId) {
    const g = this.group(groupId), pupils = g ? g.squads.filter(raw) : [], cost = pupils.reduce((n, q) => n + tuition(q), 0), where = g && atDepot(this, g.side, g);
    const block = !g ? 'That is not your task force' : where ? where.reason : g.training ? 'This task force is training already' : !pupils.length ? 'Only battle can teach them more' : (poor(this, g.side, cost) || {}).reason || null;
    return { squads: pupils.length, cost, hours: TRAINING.hours, block };
  }
  // What a course brings, or what is left of the one that runs: { squads, up: [words], more: [words] }. up: squads that go up a step, more: those that would with another course.
  trainPlan(groupId) {
    const g = this.group(groupId), d = g && g.training, pupils = !g ? [] : d ? pupilsOf(g) : g.squads.filter(raw), first = d ? d.left : TRAINING.hours, up = [], more = [];
    for (const sq of pupils) { const now = d ? d.from[d.squadIds.indexOf(sq.id)] : xpStep(squadXp(sq)), then = stepAfter(sq, first), later = stepAfter(sq, first + TRAINING.hours); if (then > now) up.push(XP_WORDS[then - 1]); if (later > then) more.push(XP_WORDS[later - 1]); }
    return { squads: pupils.length, up, more };
  }
  // Fitting a kit to every squad in a group that can carry it and has not got it yet.
  kitCost(groupId, kit) { const g = this.group(groupId), k = KITS[kit], squads = g && k ? g.squads.filter(sq => carries(sq, k) && !sq.kits.includes(kit)).length : 0; return { squads, cost: k ? squads * k.cost : 0 }; }

  // ---------- support sectors: where new squads can come in ----------
  // Harbours lie where the ferries leave, else in the towns closest to the sea, and never next door to one another.
  ports() {
    if (this.#ports) return this.#ports;
    if (this.territories.some(t => t.port !== undefined)) return this.#ports = new Set(this.territories.filter(t => t.port).map(t => t.id)); // the larger maps are drawn with their harbours
    const list = this.territories.filter(t => !t.capital && t.kind !== 'airfield').map(t => {
      const ferries = this.links.filter(l => l.sea && (l.a === t.id || l.b === t.id)).length; let sea = 999;
      for (let r = 20; r <= 150 && sea === 999; r += 10) for (let a = 0; a < 24; a++) if (this.landAt(t.x + Math.cos(a * Math.PI / 12) * r, t.y + Math.sin(a * Math.PI / 12) * r) < 0) { sea = r; break; }
      return { t, v: ferries * 200 + (sea < 999 ? 160 - sea : 0) };
    }).filter(e => e.v > 0).sort((a, b) => b.v - a.v || a.t.id.localeCompare(b.t.id)), out = new Set();
    for (const { t } of list) if (out.size < 5 && !t.neighbors.some(n => out.has(n) && !this.link(t.id, n).sea)) out.add(t.id);
    return this.#ports = out;
  }
  // 'base' the capital, 'air' an airfield, 'sea' a harbour, or null: nothing can land here.
  landing(territoryId) { const t = this.territory(territoryId); return !t ? null : t.capital ? 'base' : t.kind === 'airfield' ? 'air' : this.ports().has(t.id) ? 'sea' : null; }
  // Planes carry people. Whatever has an engine comes by ship, or from the capital. Helicopters fly themselves, and only live on an airfield.
  canLand(territoryId, unit) { const how = this.landing(territoryId), d = UNIT_TYPES[unit]; return !!how && !!d && (d.air ? how !== 'sea' : how !== 'air' || (d.kind === 'infantry' && !d.offMap)); }
  // The line planes and ships follow on the map, from its edge to the town. Trucks have none.
  lane(territoryId, how) { const key = `${territoryId} ${how}`; if (!this.#lanes.has(key)) this.#lanes.set(key, transports.findLane(this, territoryId, how)); const way = this.#lanes.get(key); return way && copy(way); }

  // ---------- fire support ----------
  // Who can fire into a battle at a town. See guns.js.
  gunsFor(territoryId, side, kinds) { return guns.shooters(this, territoryId, side, kinds); }
  fireSupport(territoryId, side) { return guns.fireSupport(this, territoryId, side); }
  canBombard(territoryId, side = 'blue', all = false) { return guns.canBombard(this, territoryId, side, all); }
  fighters(g) { return g.squads.filter(fights).length; }
  // Guns without anybody to protect them do not make a battle. Whoever walks in takes them.
  overrun(territoryId, side) {
    const t = this.territory(territoryId);
    for (const g of this.groupsAt(territoryId, side)) if (!this.fighters(g)) {
      if (g.squads.every(sq => UNIT_TYPES[sq.type].air) && this.flyOff(g, t)) continue; if (isDrone(g) && this.groupsAt(territoryId, side).some(o => this.fighters(o))) continue; // it waits on the ground for the end of the fight
      const lost = g.squads.some(sq => !fields(sq)); if (isDrone(g)) { this.loseDrone(g, t); continue; } for (const sq of g.squads) for (const s of sq.soldiers) this.mourn(side, s, sq, t); g.squads = [];
      const what = lost ? 'guns' : 'supply trucks'; this.say(side === 'blue' ? `Our ${what} at ${t.name} stood alone and were overrun.` : `Enemy ${what} at ${t.name} have been overrun.`, { tone: side === 'blue' ? 'bad' : 'good', territoryId: t.id });
    }
    this.dropEmptyGroups();
  }
  loseDrone(g, t) { for (const sq of g.squads) for (const s of sq.soldiers) this.mourn(g.side, s, sq, t); g.squads = []; this.say(g.side === 'blue' ? `${g.name} is lost with ${t.name}. It had no other airfield.` : `An enemy drone is lost with ${t.name}.`, { tone: g.side === 'blue' ? 'bad' : 'good', territoryId: t.id }); }
  // Helicopters and drones do not wait to be overrun: they leave for the nearest airfield of their own, or for the capital.
  flyOff(g, t) {
    const to = this.held(g.side).filter(q => q.id !== t.id && ['base', 'air'].includes(this.landing(q.id)) && !q.battleId && !closed(this, q.id) && !this.groupsAt(q.id, other(g.side)).length).sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y))[0]; if (!to) return false;
    g.territoryId = to.id; g.move = null; g.next = null; this.place(g); if (g.post) launch(this, g, g.post.to); if (g.side === 'blue') this.emit('move', `${isDrone(g) ? `${g.name} has` : `The helicopters of ${g.name} have`} left ${t.name} for ${to.name}.`, { territoryId: to.id, side: 'blue', groupId: g.id, tone: 'warn' }); return true;
  }
  // Own support sectors that work right now: held, connected, and nobody fighting there.
  landingSites(side) { return this.held(side).filter(t => this.landing(t.id) && t.supplied && !t.battleId && !closed(this, t.id) && !(t.capture && t.capture.side !== side)); }

  // ---------- field works ----------
  works(territoryId) { const t = this.territory(territoryId); return (t && t.works) || { level: 0, job: null, seen: 0 }; }
  // Engineers who can dig here: fit teams in groups that stand in the town and are not fighting.
  engineersAt(territoryId, side) { return this.groupsAt(territoryId, side).filter(g => !g.inBattle).reduce((n, g) => n + g.squads.filter(s => UNIT_TYPES[s.type].charges && s.soldiers.filter(m => m.status === 'ok').length > 1).length, 0); }
  // Hours of digging left, as fast as it goes now. Infinity when nobody is at it.
  worksLeft(territoryId) { const { job } = this.works(territoryId), n = job ? this.diggers(this.territory(territoryId)) : 0; return job ? (n ? job.left / n : Infinity) : 0; }
  // Every further team, up to ten, adds half the pace of the first. The enemy has no engineer teams: his garrisons dig themselves in, at the pace of one.
  digPace(n) { return n ? 1 + 0.5 * (Math.min(n, MOST_DIGGERS) - 1) : 0; }
  diggers(t) { const n = t.owner === 'red' ? (this.groupsAt(t.id, 'red').some(g => !g.inBattle) ? 1 : 0) : this.engineersAt(t.id, t.owner); return this.digPace(n); }
  digIn() {
    const step = TIDY_HOURS;
    for (const t of this.territories) {
      const w = t.works, job = w && w.job; if (!job || t.battleId || t.owner !== job.side) continue;
      const pace = this.diggers(t); if (!pace) { if (!job.idle && job.side === 'blue') this.say(`Work at ${t.name} has stopped. It needs an engineer team in the town.`, { tone: 'warn', territoryId: t.id }); job.idle = true; continue; }
      job.idle = false; job.left -= step * pace; if (job.left > 1e-6) continue;
      w.level = job.level; w.job = null; if (t.owner === 'blue') { w.seen = w.level; this.emit('works', `${t.name} is dug in: ${WORKS[w.level].name.toLowerCase()} finished.`, { territoryId: t.id, side: 'blue', tone: 'good' }); }
    }
  }
  // What blue knows about the works of others: whatever could be seen from the next town, or was there in the last battle.
  scoutWorks() {
    for (const t of this.territories) {
      if (!t.works) continue; if (t.owner === 'blue') { t.works.seen = t.works.level; continue; }
      if (t.neighbors.some(n => this.territory(n).owner === 'blue' || this.groupsAt(n, 'blue').length) || (this.air && sees(this, 'blue', t))) t.works.seen = t.works.level;
    }
  }

  // ---------- telling the player ----------
  // Only things blue would hear about become events: every text here is safe to show.
  emit(t, text, extra = {}) { this.events.push({ t, text, ...extra }); if (this.events.length > 400) this.events.splice(0, this.events.length - 400); }
  drainEvents() { const e = this.events; this.events = []; return e; }
  // Headlines share one radio: `key` with `gap` hours stops repeats, `soft` ones also wait for a quiet moment.
  say(text, { tone = 'info', territoryId = null, key = null, gap = 6, soft = false } = {}) {
    if (key && this.said[key] !== undefined && this.time - this.said[key] < gap) return false;
    if (soft && this.said._last !== undefined && this.time - this.said._last < 1.5) return false;
    if (key) this.said[key] = this.time;
    this.said._last = this.time;
    this.emit('headline', text, { tone, territoryId }); return true;
  }
  // The capital or an empty town is about to fall. Louder than a headline: the player may be busy in a battle.
  danger(t, text) { this.said._last = this.time; this.emit('danger', text, { territoryId: t.id, capital: !!t.capital, tone: 'bad' }); }
  // "Task Force Castle can be there in 2 hours." Empty when nobody can.
  whoCanHelp(t) { const r = this.relief(t.id); return r ? ` ${r.group.name} can be there in ${hours(r.hours)}.` : ''; }

  // ---------- groups ----------
  // Names are never handed out twice: a lost task force stays lost. A name of the player's own is used when nobody has it.
  newName(side, wish = null) {
    const taken = name => this.groups.some(g => g.name === name) || this.transports.some(t => t.newGroup && t.newGroup.name === name), own = typeof wish === 'string' ? wish.replace(/[^\p{L}\p{N} '-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 18).trim() : '';
    let name = own && (side === 'red' ? own : `Task Force ${short(own)}`); if (!name || taken(name)) do { const n = ++this.sides[side].raised; name = side === 'red' ? `${ORDINAL(n)} Column` : TASK_FORCES[n - 1] ? `Task Force ${TASK_FORCES[n - 1]}` : `${ORDINAL(n)} Reserve`; } while (taken(name));
    return { name, color: this.newColour(side) };
  }
  // The colour that is longest ago in the list: with eight groups or fewer they are all different, with more no neighbours look alike.
  newColour(side) {
    const used = [...this.groups.filter(g => g.side === side), ...this.transports.filter(t => t.side === side && t.newGroup).map(t => t.newGroup)].map(g => g.color); let best = 0, far = -1;
    for (let c = 0; c < COLOURS; c++) { const i = used.lastIndexOf(c), d = i < 0 ? 99 : used.length - i; if (d > far) { far = d; best = c; } }
    return best;
  }
  newGroup(side, territoryId, owner = side === 'blue' ? 'p1' : 'ai', known = null) {
    const t = this.territory(territoryId), { id, name, color } = known || { id: `g${this.nextId++}`, ...this.newName(side) };
    const g = { id, side, owner: owner || (side === 'blue' ? 'p1' : 'ai'), name, color, territoryId, cameFrom: null, move: null, next: null, retreating: false, squads: [], plan: [], training: null, autoRefill: false, supply: 1, inBattle: false, x: t.x, y: t.y };
    this.groups.push(g); return g;
  }
  // "Castle 4": squads are called after their task force, with the lowest number that is free. The enemy keeps his callsigns.
  squadName(side, g, not = null) {
    const all = [...this.groups.filter(o => o.side === side).flatMap(o => o.squads), ...this.transports.filter(o => o.side === side).flatMap(o => o.squads)].filter(s => s !== not), used = new Set(all.map(s => s.name));
    if (side === 'red' || !g) return makeCallsign(this.rng, side, used);
    let n = 1; while (used.has(`${short(g.name)} ${n}`)) n++; return `${short(g.name)} ${n}`;
  }
  renumber(g, squads = g.squads) { if (g.side === 'blue') for (const sq of squads) if (!sq.name.startsWith(`${short(g.name)} `)) sq.name = this.squadName(g.side, g, sq); }
  newSquad(side, type, g = null) {
    const sq = makeSquad(this.rng, side, type, type === 'uav' && g ? g.name : this.squadName(side, g));
    // A crew that walked away from a lost vehicle gets the next one.
    const pool = this.sides[side].crews, i = pool.findIndex(c => c.type === type);
    if (i >= 0) { const crew = pool.splice(i, 1)[0].soldiers; sq.soldiers.splice(0, crew.length, ...crew); }
    return supply.equip(this, sq);
  }
  place(g) {
    const p = g.move ? pointOnRoad(this.link(g.move.from, g.move.to), g.move.from, g.move.progress) : this.territory(g.territoryId);
    g.x = p.x; g.y = p.y;
  }
  dropEmptyGroups() { this.groups = this.groups.filter(g => g.squads.length > 0); }

  // ---------- commands ----------
  command(side, cmd) {
    const run = cmd && COMMANDS[cmd.type];
    if (!SIDES.includes(side) || !run) return no('Unknown order');
    if (this.over) return no('The war is over');
    const r = run(this, side, cmd);
    if (r.ok) { together.sync(this); for (const g of this.groups) supply.count(g); } // whoever waits for this group, or it for them, hears about it at once
    if (r.ok && cmd.by !== 'ai') { this.log.push({ tick: this.ticks, side, by: cmd.by || 'p1', cmd: copy(cmd) }); if (this.log.length > 3000) this.log.shift(); }
    return r;
  }

  // ---------- time ----------
  step(dtSeconds) {
    if (this.over || !(dtSeconds > 0)) return;
    this.carry += dtSeconds * WORLD_HOURS_PER_SEC * TICKS_PER_HOUR;
    while (this.carry >= 1 - 1e-9 && !this.over) { this.carry = Math.max(0, this.carry - 1); this.tick(); }
  }
  tick() {
    this.ticks++; this.time = START_HOUR + this.ticks / TICKS_PER_HOUR;
    this.march(); transports.stepTransports(this, this.ticks % TIDY_EVERY === 0); supply.stepConvoys(this, this.ticks % TIDY_EVERY === 0);
    this.meetOnRoads();
    this.takeGround();
    if (this.over) return;
    if (this.ticks % TIDY_EVERY === 0) {
      supply.feed(this); this.digIn(); this.teach(); if (this.shellings.length) guns.stepShellings(this); if (this.air) stepAir(this); guns.watchGuns(this); together.sync(this); this.holdClock(); this.checkWin(); if (this.over) return;
      if (this.ticks % (TIDY_EVERY * 2) === 0) { for (const side of SIDES) this.look(side); this.scoutWorks(); this.spotTransports(); }
      for (const side of SIDES) if (this.ai[side] && !this.ai[side].asleep) runStrategy(this, side);
    }
    if (this.ticks % TICKS_PER_HOUR === 0) { this.hourly(); transports.autoRefill(this); supply.sendConvoys(this); }
  }
  // Everybody on the road goes a little further. Those who reach the same town in the same moment arrive as one.
  march() {
    const there = [];
    for (const g of this.groups) if (g.move && !waiting(this, g)) { if (g.training) this.stopTraining(g); if (this.stepOn(g)) there.push(g); else this.place(g); }
    if (!there.length) return; const all = new Set(there);
    for (const g of there) {
      if (!all.has(g)) continue; const { to } = g.move, side = g.side, same = there.filter(o => all.has(o) && o.side === side && o.move.to === to);
      const early = same.filter(o => together.atTheDoor(this, o, all)); for (const o of early) { all.delete(o); o.move.progress = 0.99999; this.place(o); }
      const now = same.filter(o => !early.includes(o)); for (const o of now) all.delete(o); if (now.length) this.arrive(now);
    }
  }
  // One tick of marching. True at the end of the road.
  stepOn(g) { const m = g.move; if (m.progress < 1) m.progress += (m.pace || 1) / (this.link(m.from, m.to).hours * TICKS_PER_HOUR); return m.progress >= 1; }
  advance(g) { if (this.stepOn(g)) this.arrive([g]); else this.place(g); }
  arrive(groups) {
    const t = this.territory(groups[0].move.to), { side } = groups[0], from = {};
    // An attack by several task forces is one battle from its first second. All others come in one by one.
    if (groups.length > 1 && t.owner !== side && !t.battleId && groups.every(g => !g.retreating && this.fighters(g)) && this.groupsAt(t.id, other(side)).some(g => this.fighters(g))) {
      for (const g of groups) { from[g.id] = g.move.from; this.enter(g, t); }
      return this.startBattle(t.id, side, from);
    }
    for (const g of groups) if (this.groups.includes(g)) this.arriveAlone(g);
  }
  enter(g, t) { g.cameFrom = g.move ? g.move.from : g.cameFrom; g.territoryId = t.id; g.move = null; g.next = null; g.retreating = false; this.place(g); }
  arriveAlone(g) {
    const { from, to, path } = g.move, rest = path.slice(1), t = this.territory(to), wasRetreating = g.retreating;
    this.enter(g, t);
    if (t.battleId) return this.join(g, from);
    // A beaten group that finds the enemy at its refuge falls back again instead of attacking.
    if (this.fighters(g)) this.overrun(to, other(g.side));
    if ((wasRetreating || !this.fighters(g)) && this.groupsAt(to, other(g.side)).length) { this.fallBack(g, t); this.dropEmptyGroups(); return; }
    if (this.groupsAt(to, other(g.side)).length) return this.startBattle(to, g.side, from);
    if (t.owner !== g.side && (this.fighters(g) || !rest.length)) { g.next = rest.length ? rest : null; return; } // take it first, then carry on. Guns alone only drive through
    if (rest.length) { g.move = { from: to, to: rest[0], progress: 0, path: rest }; return; }
    delete g.alone;
    if (g.side === 'blue') this.emit('arrive', wasRetreating ? `${g.name} has fallen back to ${t.name}.` : `${g.name} has reached ${t.name}.${g.squads.some(q => UNIT_TYPES[q.type].air) && !['base', 'air'].includes(this.landing(to)) ? ' Its helicopters cannot fly from here: they need an airfield or the capital.' : ''}`, { territoryId: to, side: g.side, groupId: g.id, tone: 'info' });
  }
  // Enemies who meet on the same road fight at the nearer town. A column stays together.
  meetOnRoads() {
    for (const a of this.groups) {
      if (a.side !== 'blue' || !a.move || a.retreating) continue;
      const b = this.groups.find(g => g.side === 'red' && g.move && !g.retreating && g.move.from === a.move.to && g.move.to === a.move.from && g.move.progress + a.move.progress >= 1);
      if (!b) continue;
      const [near, far] = a.move.progress <= b.move.progress ? [a, b] : [b, a], town = near.move.from, side = near.side;
      const column = g => this.groups.filter(o => o === g || (o.side === g.side && o.move && !o.retreating && o.move.from === g.move.from && o.move.to === g.move.to && Math.abs(o.move.progress - g.move.progress) < 0.05)), back = column(near), front = column(far);
      for (const g of back) { g.move = null; g.next = null; g.territoryId = town; this.place(g); }
      for (const g of front) { g.move.progress = 1; g.move.path = [town]; }
      this.say(`${this.territory(town).name}: columns have run into each other on the road.`, { tone: 'contact', territoryId: town });
      if (this.territory(town).battleId) for (const g of back) this.join(g, this.homeRoad(town, side, null));
      this.arrive(front); return; // the list has changed: the next meeting is a tick later
    }
  }
  takeGround() {
    for (const t of this.territories) {
      if (t.battleId) { t.capture = null; continue; }
      const g = this.groups.find(o => o.territoryId === t.id && !o.move && o.side !== t.owner && this.fighters(o));
      if (!g) { if (t.capture) t.capture = null; continue; }
      if (!t.capture || t.capture.side !== g.side) {
        t.capture = { side: g.side, progress: 0 };
        if (t.owner === 'blue') this.danger(t, t.capital ? `The enemy is in our capital, ${t.name}. It falls in ${hours(CAPTURE_HOURS.capital)}.${this.whoCanHelp(t)}` : `The enemy is in ${t.name}. Nobody is defending it.`);
      }
      t.capture.progress += 1 / (TICKS_PER_HOUR * (t.capital ? CAPTURE_HOURS.capital : t.owner ? CAPTURE_HOURS.enemy : CAPTURE_HOURS.neutral));
      if (t.capture.progress < 1) continue;
      this.setOwner(t, g.side);
      if (this.over) return;
      for (const o of this.groupsAt(t.id, g.side)) if (o.next) { o.move = { from: t.id, to: o.next[0], progress: 0, path: o.next }; o.next = null; together.sync(this); }
    }
  }
  setOwner(t, side) {
    if (t.owner === side) return;
    const before = t.owner, cutBefore = new Set(this.held('blue').filter(q => !q.supplied).map(q => q.id));
    t.owner = side; t.capture = null; t.takenAt = this.time; this.resupply();
    if (t.works) t.works = { level: Math.max(0, t.works.level - 1), job: null, seen: Math.max(0, t.works.level - 1) }; // half of it faces the wrong way now
    const text = side === 'blue' ? (before === 'red' ? `${t.name} is ours. The enemy is out.` : `${t.name} is ours.`) : before === 'blue' ? `We have lost ${t.name}.` : `The enemy has taken ${t.name}.`;
    this.emit('capture', text, { territoryId: t.id, side, tone: side === 'blue' ? 'good' : before === 'blue' ? 'bad' : 'warn' });
    const cut = this.held('blue').filter(q => !q.supplied && !cutBefore.has(q.id));
    if (cut.length) this.say(`${cut.length > 2 ? `${cut.length} territories are` : `${cut.map(q => q.name).join(' and ')} ${cut.length > 1 ? 'are' : 'is'}`} cut off from the capital.`, { tone: 'warn', territoryId: cut[0].id });
    else if (cutBefore.size && side === 'blue' && this.held('blue').every(q => q.supplied)) this.say('Supply lines are open again.', { tone: 'good' });
    this.checkWin();
  }
  // The countdown to victory stands still while the side that is losing fights for a town that would break the hold.
  holdClock() {
    const d = this.dominance, shaky = d ? this.contested(d.side) : []; if (!shaky.length) return;
    d.since += TIDY_HOURS;
    this.say(d.side === 'blue' ? `The enemy is fighting for ${shaky[0].name}. Until that is decided the war goes on.` : `As long as we fight for ${shaky[0].name} the war is not lost.`, { key: 'paused', gap: 12, tone: 'warn', territoryId: shaky[0].id });
  }
  checkWin() {
    if (this.over) return;
    for (const side of SIDES) if (this.territory(this.sides[other(side)].capitalId).owner === side) return this.finish(side, 'capital');
    const side = SIDES.find(s => this.held(s).length >= this.need) || null;
    if (!side) {
      if (this.dominance) this.say(this.dominance.side === 'blue' ? 'They have broken our hold. The war goes on.' : 'Their grip is broken. The war goes on.', { tone: this.dominance.side === 'blue' ? 'warn' : 'good' });
      this.dominance = null;
    } else if (!this.dominance || this.dominance.side !== side) {
      this.dominance = { side, since: this.time };
      const n = this.held(side).length;
      this.say(side === 'blue' ? `We hold ${n} territories. Keep ${this.need} for ${HOLD_HOURS} hours and they will ask for terms.` : `The enemy holds ${n} territories. Take one back within ${HOLD_HOURS} hours or the war is lost.`, { tone: side === 'blue' ? 'good' : 'bad' });
    } else if (this.time - this.dominance.since >= HOLD_HOURS && !this.contested(side).length) this.finish(side, 'territories');
  }
  finish(side, reason) {
    this.over = { winner: side, reason, time: this.time };
    const text = side === 'blue' ? (reason === 'capital' ? 'The enemy capital has fallen. The war is over.' : 'The enemy has asked for terms. The war is over.') : reason === 'capital' ? 'Our capital has fallen. The war is lost.' : 'The enemy holds too much ground. The war is lost.';
    this.emit('win', text, { side, tone: side === 'blue' ? 'good' : 'bad' });
  }
  // Supply runs from the capital through owned ground. Also refreshes income.
  resupply() {
    for (const t of this.territories) t.supplied = false;
    for (const side of SIDES) {
      const cap = this.territory(this.sides[side].capitalId);
      if (cap.owner === side) { cap.supplied = true; for (const queue = [cap]; queue.length;) for (const n of queue.pop().neighbors) { const t = this.territory(n); if (t.owner === side && !t.supplied) { t.supplied = true; queue.push(t); } } }
      this.sides[side].income = Math.round(this.held(side).reduce((n, t) => n + (t.supplied ? t.income : Math.floor(t.income / 2)), 0) * (side === 'red' ? this.terms.income : 1));
    }
  }

  // ---------- battles ----------
  // The neighbour a defender would come from: own supplied ground nearest the capital, not on the attacker's edge.
  homeRoad(territoryId, side, avoidEdge = null) {
    const capital = this.sides[side].capitalId; let best = null, bestScore = Infinity;
    for (const n of this.territory(territoryId).neighbors) {
      const t = this.territory(n); if (t.owner !== side || (avoidEdge && avoidEdge.includes(this.edge(territoryId, n)))) continue;
      const s = (n === capital ? 0 : this.route(side, n, capital).hours) + (t.supplied ? 0 : 20); if (s < bestScore) { bestScore = s; best = n; }
    }
    return best;
  }
  // `from` is the town the attackers come from, or { groupId: town } when several task forces arrive in the same moment, each by its own road.
  startBattle(territoryId, attacker, from) {
    guns.endShelling(this, territoryId);
    const t = this.territory(territoryId), defender = other(attacker), entry = {}, roads = typeof from === 'string' ? {} : from, came = {};
    const weight = {}, attackers = this.groupsAt(territoryId, attacker); for (const g of attackers) { const e = this.edge(territoryId, roads[g.id] || (typeof from === 'string' ? from : Object.values(roads)[0])); came[g.id] = e; weight[e] = (weight[e] || 0) + groupPower(g) + 1; }
    entry[attacker] = Object.keys(weight).sort((a, b) => weight[b] - weight[a])[0] || this.edge(territoryId, from); // the strongest column gives the main direction
    const edges = Object.keys(weight), home = this.homeRoad(territoryId, defender, edges) || (edges.length > 1 && this.homeRoad(territoryId, defender, [entry[attacker]]));
    entry[defender] = home ? this.edge(territoryId, home) : ['west', 'east', 'north', 'south'].filter(e => !edges.includes(e)).sort((a, b) => (b === OPPOSITE[entry[attacker]]) - (a === OPPOSITE[entry[attacker]]))[0] || OPPOSITE[entry[attacker]];
    const b = { id: `b${this.nextId++}`, territoryId, attacker, entry, since: this.time, hour: this.time % 24, groupIds: { blue: [], red: [] }, field: 'small', supply: {}, fire: {}, edges: {}, shaken: {} };
    for (const side of SIDES) {
      const here = this.groupsAt(territoryId, side).sort((p, q) => !this.fighters(p) - !this.fighters(q) || (came[q.id] === entry[side]) - (came[p.id] === entry[side])); // whoever fights gives the battle its name
      for (const g of here) { g.inBattle = true; g.move = null; g.next = null; delete g.alone; if (g.training) this.stopTraining(g); b.groupIds[side].push(g.id); if (came[g.id] && came[g.id] !== entry[side]) b.edges[g.id] = came[g.id]; }
      const n = here.reduce((k, g) => k + g.squads.length, 0), shock = here.reduce((k, g) => k + guns.shock(this, g) * this.fighters(g), 0) / Math.max(1, here.reduce((k, g) => k + this.fighters(g), 0));
      b.supply[side] = Math.round(here.reduce((k, g) => k + g.supply * g.squads.length, 0) / n * 100) / 100; if (shock > 0.05) b.shaken[side] = Math.round(shock * 100) / 100;
      b.fire[side] = this.fireSupport(territoryId, side);
    }
    b.field = this.fieldFor(t, SIDES.map(side => this.groupsAt(territoryId, side))); b.reported = this.reportedOdds(b);
    t.battleId = b.id; t.capture = null; this.battles.push(b);
    const spec = this.battleSpec(territoryId), blue = this.group(b.groupIds.blue[0]), all = b.groupIds.blue.map(id => this.group(id)).filter(g => this.fighters(g)), who = attacker === 'blue' && all.length > 1 ? list(all.map((g, i) => (i ? short(g.name) : g.name))) : blue.name;
    this.emit('battle', attacker === 'blue' ? `${who} ${all.length > 1 ? 'are attacking' : 'is attacking'} ${t.name}${all.length > 1 ? ' together' : ''}.` : `${t.name} is under attack${b.groupIds.red.filter(id => this.fighters(this.group(id))).length > 1 ? ` by ${COUNT[Math.min(10, b.groupIds.red.length)].toLowerCase()} columns at once` : ''}. ${blue.name} is in contact.`, { territoryId, side: attacker, spec, tone: 'contact' });
    together.sync(this);
  }
  // How strong the enemy in this battle is against us, by our own reports and never by the truth. 1 when nobody knows.
  reportedOdds(b) {
    const told = b.groupIds.red.filter(id => !isDrone(this.group(id))).map(id => this.reports.blue.find(r => r.groupId === id && r.strength !== 'unknown')), ours = b.groupIds.blue.reduce((n, id) => n + groupPower(this.group(id)), 0);
    if (!ours || !told.some(Boolean)) return 1; return Math.round(100 * clamp(told.reduce((n, r) => n + (r ? r.power || UNSURE : UNSURE), 0) / ours, 0.33, 3)) / 100;
  }
  // The battlefield grows with the troops: whoever brings most decides, everybody who arrives together counted. A capital is never small.
  fieldFor(t, sides) { const n = Math.max(...sides.map(here => here.reduce((k, g) => k + (this.fighters(g) ? g.squads.filter(fit).length : 0), 0))); return n > FIELD_FROM.large ? 'large' : n > FIELD_FROM.normal || t.capital ? 'normal' : 'small'; }
  // The battle as it stands on paper, everyone included: the battlefield fields as many squads a side as it has room for and holds the
  // rest back as reserves. Also lets a loaded game start its battles again.
  battleSpec(territoryId) {
    const b = this.battleAt(territoryId), t = this.territory(territoryId); if (!b) return null; const field = Object.hasOwn(FIELDS, b.field || '') ? FIELDS[b.field] : null;
    const forces = {}, columns = {}, edges = b.edges || {};
    for (const side of SIDES) {
      const groups = b.groupIds[side].map(id => this.group(id)).filter(g => g && this.fighters(g)); columns[side] = groups.map(g => ({ groupId: g.id, name: g.name, edge: edges[g.id] || b.entry[side] }));
      // Task forces that attack together share the first places on the field, one squad each in turn. A garrison fields its groups one after the other, as it always did.
      const rows = groups.map(g => this.squadsFor(g.id).map(sq => ({ ...sq, groupId: g.id, ...(edges[g.id] ? { edge: edges[g.id] } : {}) })));
      if (side === b.attacker) { forces[side] = []; for (let i = 0; rows.some(r => i < r.length); i++) for (const r of rows) if (r[i]) forces[side].push(r[i]); } else forces[side] = rows.flat();
      trucksLast(forces[side], field ? field.squads : FIELDS.small.squads);
    }
    return {
      id: b.id, seed: t.seed, territoryId, name: t.name, kind: t.kind, biome: t.biome, attacker: b.attacker, entry: { ...b.entry }, forces, columns, ...(b.shaken && Object.keys(b.shaken).length ? { shaken: { ...b.shaken } } : {}),
      ...(field ? { field: { ...field } } : {}), ...(b.fire ? { fire: copy(b.fire) } : {}), supply: { ...b.supply }, hour: b.hour, ...(this.mission ? { minutes: true } : {}), difficulty: this.level, ...(b.reported ? { reported: b.reported } : {}), links: t.neighbors.map(n => ({ edge: this.edge(territoryId, n), territoryId: n })),
      works: t.owner && t.owner !== b.attacker ? this.works(territoryId).level : 0, // only whoever has dug in fights from it
    };
  }
  join(g, from) {
    const b = this.battleAt(g.territoryId); if (b.groupIds[g.side].includes(g.id)) return;
    g.inBattle = true; g.move = null; g.next = null; delete g.alone; b.groupIds[g.side].push(g.id); if (g.training) this.stopTraining(g); this.reinforce(b, g, null, from);
  }
  // A group, or fresh squads for one that is fighting already, come into a running battle at the edge of their road.
  reinforce(b, g, fresh, from) {
    const name = this.territory(b.territoryId).name, edge = from ? this.edge(g.territoryId, from) : b.entry[g.side], squads = fresh ? copy(fresh.filter(fields)).map(s => ({ ...s, supply: 1, groupId: g.id })) : this.squadsFor(g.id).map(s => ({ ...s, groupId: g.id })); if (!squads.length) return;
    this.emit('reinforce', g.side === 'blue' ? `${fresh ? `Fresh troops for ${g.name} are` : `${g.name} is`} arriving at ${name} from the ${edge}.` : `Enemy reinforcements are reaching ${name} from the ${edge}.`, { territoryId: b.territoryId, side: g.side, squads, edge, groupId: g.id, tone: g.side === 'blue' ? 'good' : 'warn' });
  }
  // What a battle gets: copies, each with the supply its own group arrived with.
  squadsFor(groupId) { const g = this.group(groupId); return g ? copy(g.squads.filter(fields)).map(s => ({ ...s, supply: g.supply })) : []; }

  // After a battle. `change` is what the debrief can show about the campaign: plain data, seen from blue.
  applyResult(result) {
    const b = result && this.battleAt(result.territoryId); if (!b) return no('No battle there');
    const t = this.territory(b.territoryId), winner = result.winner, loser = other(winner), losses = {}, ownerBefore = t.owner, before = this.sides.blue.income;
    const ours = b.groupIds.blue.map(id => this.group(id)).filter(Boolean).map(g => ({ g, groupId: g.id, name: g.name })), strength = new Map(b.groupIds.red.map(id => [id, headcount(this.group(id))]));
    this.battles = this.battles.filter(q => q !== b); t.battleId = null;
    for (const side of SIDES) {
      losses[side] = { men: 0, captured: 0, wounded: 0, vehicles: 0, squads: 0, guns: 0, aircraft: 0, promoted: [], teams: [] };
      const list = q => new Map(((q && q[side]) || []).map(s => [s.id, s])), back = result.survivors && result.survivors[side] ? list(result.survivors) : null, gone = result.lost ? list(result.lost) : null;
      for (const id of b.groupIds[side]) {
        const g = this.group(id); if (!g) continue;
        g.inBattle = false; supply.wear(g, result.duration);
        if (!back || !this.fighters(g)) continue; // guns and trucks without anybody to protect them were not on the field
        // A squad on neither list came too late to fight and is simply still there.
        g.squads = g.squads.filter(sq => !fields(sq) || (gone && !back.has(sq.id) && !gone.has(sq.id)) || this.bringHome(sq, back.get(sq.id), side, t, losses[side]));
      }
    }
    guns.takeShells(this, result.fired);
    const field = losses.blue.men; // whoever is lost after this was not on the field: the crews of guns and helicopters
    if (result.fireLosses) guns.takeLosses(this, result.fireLosses, t, losses);
    // Spend what you earned: hurting the enemy pays, holding the ground pays a little more.
    for (const side of SIDES) { const hit = losses[other(side)]; this.pay(side, hit.men * 2 + hit.vehicles * 20 + (side === winner ? 25 : 0)); }
    const earned = losses.red.men * 2 + losses.red.vehicles * 20 + (winner === 'blue' ? 25 : 0);
    if (earned) this.emit('income', `${thousands(earned)} points earned at ${t.name}.`, { side: 'blue', territoryId: t.id, amount: earned, tone: 'info' });
    this.dropEmptyGroups();

    const beaten = b.groupIds[loser].map(id => this.group(id)).filter(Boolean);
    // Guns are slow to pack up. When the ground is lost they often stay behind, after a failed attack rarely.
    for (const g of beaten) for (const sq of g.squads.filter(q => !fields(q) && !UNIT_TYPES[q.type].air)) if (!this.fighters(g) || this.rng.chance(t.owner === loser ? 0.5 : 0.15)) {
      for (const s of sq.soldiers) this.mourn(loser, s, sq, t); g.squads.splice(g.squads.indexOf(sq), 1); losses[loser].men += sq.soldiers.length; losses[loser].squads++; losses[loser].guns++;
      this.say(loser === 'blue' ? `${g.name} has lost a battery at ${t.name}.` : `We have taken an enemy battery at ${t.name}.`, { tone: loser === 'blue' ? 'bad' : 'good', territoryId: t.id });
    }
    this.dropEmptyGroups();
    for (const g of b.groupIds[winner].map(id => this.group(id)).filter(Boolean)) this.place(g);
    if (t.owner === winner) this.say(winner === 'blue' ? `${t.name} has held.` : `The attack on ${t.name} has failed.`, { tone: winner === 'blue' ? 'good' : 'bad', territoryId: t.id });
    // The losers go first, so the ground is clear before it changes hands. Whoever saw them leave knows what shape they are in.
    for (const g of beaten.filter(q => q.squads.length)) { this.fallBack(g, t); if (g.side === 'red') g.beaten = { at: this.time, place: t.name, left: headcount(g) / Math.max(1, strength.get(g.id)) }; }
    this.setOwner(t, winner);
    this.dropEmptyGroups(); together.sync(this);
    const lost = losses.blue, here = new Set(this.groups);
    return ok({ change: {
      territoryId: t.id, name: t.name, winner, held: t.owner === 'blue', ownerBefore, ownerAfter: t.owner, earned, income: { before, after: this.sides.blue.income },
      retreats: ours.filter(o => !here.has(o.g) || (winner === 'red' && o.g.retreating)).map(({ g, groupId, name }) => ({ groupId, name, to: here.has(g) ? this.territory(g.move.to).name : null })),
      veterans: lost.promoted.filter(p => p.rank > 1).sort((p, q) => q.rank - p.rank), promoted: lost.promoted.length, promotions: lost.promoted, teams: lost.teams, // veterans: corporals and up. promotions: everybody, for the squads in the debrief
      losses: { men: lost.men, crew: lost.men - field, captured: lost.captured, wounded: lost.wounded, squads: lost.squads, vehicles: lost.vehicles, guns: lost.guns, aircraft: lost.aircraft }, // guns: batteries left behind, aircraft: helicopters shot down, both counted in men and squads as well. crew: how many of the men that is
      replaceCost: ours.reduce((n, o) => n + (here.has(o.g) ? this.replaceCost(o.groupId) : 0), 0),
    } });
  }
  // Writes a battle's outcome back into one persistent squad. False when nothing is left of it.
  bringHome(sq, after, side, t, loss) {
    if (!after) { // the battle no longer knows this squad: everyone in it was lost
      loss.men += sq.soldiers.length; loss.squads++; if (sq.vehicle) loss.vehicles++;
      for (const s of sq.soldiers) this.mourn(side, s, sq, t);
      return false;
    }
    const known = new Map(sq.soldiers.map(s => [s.id, { ...s }])), left = [], xpBefore = squadXp(sq);
    for (const s of after.soldiers) {
      if (s.status === 'dead') { loss.men++; if (s.captured) loss.captured++; this.mourn(side, s, sq, t); continue; }
      const old = known.get(s.id) || {}, xp = clamp(s.xp, 0, 1), man = { ...old, ...copy(s), xp, battles: Math.max(s.battles || 0, (old.battles || 0) + 1), rank: Math.max(s.rank || 0, rankFor(xp)) };
      if (man.status !== 'wounded') delete man.due; else if (old.status === 'ok') loss.wounded++;
      left.push(man);
    }
    if (isTruck(sq) && Number.isFinite(after.stores)) sq.stores = clamp(after.stores, 0, 1);
    sq.soldiers = left; sq.kills = after.kills || 0; sq.battles = Math.max(after.battles || 0, sq.battles + 1); sq.kits = [...(after.kits || sq.kits)];
    if (sq.vehicle && after.vehicle) sq.vehicle = { hp: clamp(after.vehicle.hp, 0, 1), immobile: !!after.vehicle.immobile };
    if (sq.vehicle && sq.vehicle.hp <= 0) { loss.vehicles++; if (left.length) this.sides[side].crews.push({ type: sq.type, soldiers: left }); return false; }
    if (!left.length) { loss.squads++; return false; }
    this.pickLeader(sq);
    for (const s of sq.soldiers) if (known.has(s.id) && s.rank > known.get(s.id).rank) loss.promoted.push({ squad: sq.name, name: s.name, rank: s.rank });
    const step = xpStep(squadXp(sq)); if (step > 2 && step > xpStep(xpBefore)) loss.teams.push({ squad: sq.name, level: XP_WORDS[step - 1] });
    return true;
  }
  mourn(side, s, sq, t) {
    if (side !== 'blue') return;
    this.fallen.push({ name: s.name, rank: s.rank, squad: sq.name, place: t ? t.name : null, time: this.time, kills: s.kills || 0 });
    if (this.fallen.length > 200) this.fallen.shift();
  }
  // The best man left takes over and stands at the front of the list.
  pickLeader(sq) {
    const best = sq.soldiers.reduce((m, s) => { const v = s.rank + s.xp + (s.status === 'ok' ? 2 : 0); return !m || v > m.v ? { v, s } : m; }, null); if (!best) return;
    best.s.rank = Math.max(best.s.rank, 3); sq.soldiers = [best.s, ...sq.soldiers.filter(s => s !== best.s)];
  }
  // Beaten troops march to a neighbouring own territory, or are lost when there is none.
  fallBack(g, t) {
    if (this.air && isDrone(g)) { if (!this.flyOff(g, t)) this.loseDrone(g, t); return; }
    let best = null, bestScore = Infinity;
    for (const n of t.neighbors) {
      const q = this.territory(n); if (q.owner !== g.side) continue;
      const s = this.link(t.id, n).hours + (q.battleId ? 20 : 0) + (q.supplied ? 0 : 6) - (n === g.cameFrom ? 1.5 : 0) + this.reports[g.side].filter(r => r.to === n).length;
      if (s < bestScore) { bestScore = s; best = n; }
    }
    if (best) { g.move = { from: t.id, to: best, progress: 0, path: [best] }; g.retreating = true; this.place(g); if (g.side === 'blue') this.emit('move', `${g.name} is falling back to ${this.territory(best).name}.`, { territoryId: best, side: g.side, groupId: g.id, tone: 'warn' }); return; }
    for (const sq of g.squads) for (const s of sq.soldiers) this.mourn(g.side, s, sq, t);
    g.squads = [];
    this.say(g.side === 'blue' ? `${g.name} had nowhere to go. The survivors were captured at ${t.name}.` : `The enemy force at ${t.name} had no way out and has surrendered.`, { tone: g.side === 'blue' ? 'bad' : 'good', territoryId: t.id });
  }

  // ---------- supply, money, recovery ----------
  pay(side, amount) { const s = this.sides[side]; s.points = Math.max(s.points, Math.min(POINTS_CAP, s.points + amount)); }
  hourly() {
    for (const side of SIDES) {
      const s = this.sides[side], before = s.points; this.pay(side, s.income);
      if (side !== 'blue') continue;
      this.emit('income', '', { side, amount: s.points - before }); // no text: a line every hour would drown the radio
      if (s.points >= POINTS_CAP) this.say(`The stores are full at ${thousands(POINTS_CAP)} points. Recruit or refit.`, { key: 'full', gap: 24, tone: 'warn' });
    }
    for (const g of [...this.groups]) { if (g.inBattle) continue; this.discharge(g); if (g.supply < LOW_SUPPLY) this.starve(g); else this.recover(g); }
    this.dropEmptyGroups();
    this.gossip();
  }
  // The wounded that were paid for come back, wherever their group is by then.
  discharge(g) { for (const sq of g.squads) for (const s of sq.soldiers) if (s.due !== undefined && s.due <= this.time) { delete s.due; if (s.status === 'wounded') s.status = 'ok'; } }
  recover(g) {
    const t = this.territory(g.territoryId); if (t.owner !== g.side || !t.supplied) return;
    const still = stands(this, g), p = (still ? 0.035 : 0.015) * (t.kind === 'village' ? 2.5 : 1);
    for (const sq of g.squads) {
      for (const s of sq.soldiers) if (s.status === 'wounded' && this.rng.chance(p)) { s.status = 'ok'; delete s.due; }
      if (sq.vehicle && still) { sq.vehicle.hp = Math.min(1, sq.vehicle.hp + 0.012); if (sq.vehicle.immobile && this.rng.chance(0.08)) sq.vehicle.immobile = false; }
    }
  }
  // Drill, ranges, night marches: a little better with every step, up to a point. Leaving or fighting ends it early, and what they have learned stays.
  teach() {
    for (const g of this.groups) {
      const d = g.training; if (!d) continue; const t = this.territory(g.territoryId), pupils = pupilsOf(g); if (!pupils.length || !stands(this, g) || g.inBattle || t.owner !== g.side || !t.supplied) { this.stopTraining(g); continue; }
      const left = Math.max(0, Math.round((d.left - TIDY_HOURS) * 1000) / 1000); drill(pupils, d.left - left); d.left = left; if (left > 0) continue;
      const up = risen(g), what = risenText(g, up) || ` ${pupils.length === 1 ? 'One squad has' : `${pupils.length} squads have`} learned something, but no squad went up a step yet.`; g.training = null;
      if (g.side === 'blue') this.emit('train', `${g.name} has finished training at ${t.name}.${what}`, { territoryId: t.id, side: g.side, groupId: g.id, up, tone: 'good' });
    }
  }
  stopTraining(g) { const up = risen(g), what = risenText(g, up); g.training = null; if (g.side === 'blue') this.emit('train', `${g.name} has broken off its training. What they learned stays.${what}`, { territoryId: g.territoryId, side: g.side, groupId: g.id, up, tone: 'warn' }); }
  starve(g) {
    let lost = 0; const p = 0.035 * (1 - g.supply / LOW_SUPPLY * 0.6), t = this.territory(g.territoryId);
    for (const sq of g.squads) {
      const stay = [];
      for (const s of sq.soldiers) {
        if (s.status === 'wounded' ? this.rng.chance(p * 1.6) : this.rng.chance(p * 0.6)) { lost++; this.mourn(g.side, s, sq, t); continue; }
        if (s.status === 'ok' && this.rng.chance(p * 0.5)) s.status = 'wounded';
        stay.push(s);
      }
      if (stay.length < sq.soldiers.length) { sq.soldiers = stay; this.pickLeader(sq); }
      if (sq.vehicle) sq.vehicle.hp = Math.max(0.15, sq.vehicle.hp - 0.02);
    }
    g.squads = g.squads.filter(sq => sq.soldiers.length);
    if (g.side !== 'blue') return;
    if (!g.squads.length) this.emit('attrition', `${g.name} has melted away without supply.`, { territoryId: t.id, side: g.side, groupId: g.id, tone: 'bad' });
    else if (lost) this.emit('attrition', `${g.name} is out of supply and has lost ${men(lost)}.`, { territoryId: t.id, side: g.side, groupId: g.id, tone: 'warn' });
    else this.say(`${g.name} is out of supply. Reopen the road or pull back.`, { key: `dry${g.id}`, gap: 6, tone: 'warn', territoryId: t.id });
  }

  // ---------- what each side knows ----------
  // How well `side` can watch group g: 1 = plain sight, 0 = no idea.
  watch(side, g) {
    if (g.inBattle) return 1;
    const near = id => { const t = this.territory(id); return t.owner === side ? 0.9 : t.neighbors.some(n => this.territory(n).owner === side) || this.groups.some(o => o.side === side && (o.territoryId === id || (o.move && o.move.to === id))) ? 0.45 : 0; };
    return Math.max(this.air ? spot(this, side, g) : 0, stands(this, g) ? near(g.territoryId) : Math.max(near(g.move.from), near(g.move.to))); // who waits in a town looks like anybody else who stands there
  }
  // Ships, planes and trucks of the enemy are only noticed where somebody of ours is near enough.
  spotTransports() {
    const near = id => { const t = this.territory(id); return t.owner === 'blue' || t.neighbors.some(n => this.territory(n).owner === 'blue') || this.groups.some(o => o.side === 'blue' && o.territoryId === id); }, above = o => !!this.air && sees(this, 'blue', o);
    for (const c of this.convoys) if (c.side === 'red') c.seen = near(c.path[0] || c.at) || above(c); // drawn when somebody could see them, and never talked about
    for (const t of this.transports) {
      if (t.side === 'blue') continue; const id = t.from ? t.path[0] : t.at || t.siteId; const eye = above(t); if (!eye && !near(id)) { t.seen = false; continue; }
      if (t.seen || !(eye || this.rng.chance(0.25))) continue; t.seen = true; const name = this.territory(id).name;
      this.say(t.from ? `Enemy trucks on the road to ${name}. Fresh troops, by the look of it.` : t.by === 'air' ? `Enemy transport planes are heading for ${name}.` : t.by === 'sea' ? `Enemy ships are making for the harbour of ${name}.` : `Fresh enemy troops are gathering at ${name}.`, { territoryId: id, key: `fresh${id}`, gap: 8, soft: true, tone: 'warn' });
    }
  }
  look(side) {
    const list = this.reports[side], marches = new Map(), { rng } = this, dt = TIDY_HOURS * 2, dark = this.time % 24 >= 21 || this.time % 24 < 5;
    for (const r of list) r.age = Math.round((r.age + dt) * 10) / 10;
    for (const g of this.groups) {
      if (g.side === side || isDrone(g)) continue;
      const q = this.watch(side, g); let r = list.find(o => o.groupId === g.id);
      if (!q || !(q > 0.8 || rng.chance(dark ? 0.1 : 0.2))) continue;
      const clear = q > 0.8, counted = q === SEEN.road, fresh = !r, still = stands(this, g), where = !still && g.move.progress > 0.5 ? g.move.to : g.territoryId, stood = !fresh && r.territoryId === where && still && !r.to && r.age < 6;
      if (fresh) { r = { id: `r${this.nextId++}`, groupId: g.id, territoryId: where, x: 0, y: 0, strength: 'unknown', age: 0, power: 0, to: null, clear: false }; list.push(r); }
      // Clear sightings are close to the truth. Rumours from the next valley can be off by half, both ways.
      // An estimate is only redone now and then, or when the view improves, so it does not flicker.
      // From a drone a column is counted and not weighed, so lorries look like tanks. Our own eyes know better as soon as they are there.
      const better = fresh || (clear && (!r.clear || (!!r.counted && !counted))), recount = better || rng.chance(clear ? 0.12 : 0.4);
      if (recount) {
        const guess = counted ? g.squads.length * AIR.count : groupPower(g) * Math.exp(rng.gauss(0, clear ? 0.12 : 0.42));
        r.power = Math.round(better ? guess : r.power + (guess - r.power) * 0.6);
        r.strength = !clear && rng.chance(fresh ? 0.35 : 0.1) ? 'unknown' : r.power < 300 ? 'light' : r.power < 560 ? 'medium' : 'heavy';
      }
      r.clear = clear;
      if (!stood) { const off = clear ? 6 : 38, a = rng.range(0, Math.PI * 2), d = off * Math.sqrt(rng.next()); r.x = Math.round(g.x + Math.cos(a) * d); r.y = Math.round(g.y + Math.sin(a) * d); }
      if (counted) r.counted = true; else if (clear) { r.known = true; delete r.counted; } // close enough to read the signs on the trucks
      const heading = !still && (clear || rng.chance(0.6)) ? g.move.to : null;
      if (heading && heading !== r.to && !g.retreating && this.territory(heading).owner === side) { const road = `${heading} ${g.move.from}`; marches.set(road, [...(marches.get(road) || []), r]); }
      else if (fresh && !clear && !g.inBattle && side === 'blue') this.say(`Movement reported near ${this.territory(where).name}. ${SIZE[r.strength] ? `Probably a ${SIZE[r.strength]} force.` : 'Size unknown.'}`, { territoryId: where, key: `seen${where}`, gap: 8, soft: true });
      r.territoryId = where; r.to = heading; r.from = heading ? g.move.from : null; r.age = 0;
    }
    if (side === 'blue') for (const [road, columns] of marches) {
      const [to, from] = road.split(' '), n = columns.length, size = n === 1 && SIZE[columns[0].strength], t = this.territory(to), empty = !this.groupsAt(to, 'blue').some(g => this.fighters(g)), fresh = columns.filter(r => !this.said[`danger${r.groupId}>${to}`]);
      if ((t.capital || empty) && fresh.length) {
        for (const r of fresh) this.said[`danger${r.groupId}>${to}`] = this.time;
        this.said[`march${road}`] = this.time;
        this.danger(t, `${n > 1 ? `${COUNT[n] || n} enemy columns are` : `${this.nameOf(columns[0])} is`} marching on ${t.name}${t.capital ? ', our capital' : ''}.${empty ? ` Nobody is defending it.${this.whoCanHelp(t)}` : ''}`);
        continue;
      }
      this.say(`${this.territory(to).name}: ${n > 1 ? `${n} enemy columns` : columns[0].known ? this.group(columns[0].groupId).name : 'enemy column'} on the ${this.edge(to, from)} road, heading our way.${size ? ` Looks ${size}.` : ''}`, { tone: 'warn', territoryId: to, key: `march${road}`, gap: 2 });
    }
    // Old news dies when somebody looks and finds nothing, or simply of old age.
    this.reports[side] = list.filter(r => {
      if (r.age < 0.5) return true;
      const t = this.territory(r.territoryId), eyes = t.owner === side || this.groupsAt(t.id, side).length > 0 || (!!this.air && sees(this, side, t)), g = r.groupId && this.group(r.groupId);
      if (!(g && g.territoryId === t.id) && rng.chance(eyes ? 0.8 : t.neighbors.some(n => this.territory(n).owner === side) ? 0.06 : 0)) return false;
      return r.age < (r.groupId ? 20 : 7);
    });
  }
  nameOf(r) { const g = r.known && this.group(r.groupId); return g ? `The ${g.name}` : 'An enemy column'; }
  // What the enemy is up to, in words. It uses only what blue has seen, errors included, and speaks at most once in three hours.
  story() {
    if (this.time - (this.said.story ?? -99) < STORY_GAP) return false;
    const seen = this.reports.blue.filter(r => r.groupId && this.group(r.groupId) && r.age < 3), lines = [], name = id => this.territory(id).name, add = (key, gap, territoryId, tone, text) => lines.push({ key, gap, territoryId, tone, text });
    const guard = id => this.groupsAt(id, 'blue').reduce((n, g) => n + groupPower(g), 0), sum = list => list.reduce((n, r) => n + (r.power || 300), 0);
    // A battle that starts badly asks for help, and hears who is nearest.
    for (const b of this.battles) {
      const t = this.territory(b.territoryId), own = b.groupIds.blue.reduce((n, id) => n + groupPower(this.group(id)), 0), foe = sum(seen.filter(r => r.territoryId === t.id));
      if (own < foe * 0.75) add(`help${t.id}`, 14, t.id, 'warn', `${b.attacker === 'blue' ? `${this.group(b.groupIds.blue[0]).name} is outnumbered at ${t.name}` : `${t.name} is outnumbered`} and asks for help.${this.whoCanHelp(t) || ' Nobody is free to go.'}`);
    }
    // A beaten column that has not been brought up to strength yet is worth following.
    for (const r of seen) {
      const { beaten } = this.group(r.groupId); if (!beaten || this.time - beaten.at > 10 || beaten.left > 0.7) continue;
      add(`beaten${r.groupId}`, 12, r.territoryId, 'good', `${this.nameOf(r)} left ${beaten.place} with ${beaten.left < 0.4 ? 'a third' : beaten.left < 0.6 ? 'half' : 'two thirds'} of its men. ${r.to ? `It is falling back to ${name(r.to)}.` : `It is recovering at ${name(r.territoryId)}.`}`);
    }
    // Who stands next to our front towns, and how many of them.
    for (const t of this.held('blue')) {
      if (t.battleId) continue;
      for (const n of t.neighbors) {
        if (this.territory(n).owner === 'blue') continue;
        const camp = seen.filter(r => (r.to || r.territoryId) === n && !this.group(r.groupId).inBattle), power = sum(camp); if (!camp.length) continue;
        if (!guard(t.id) && !this.groups.some(g => g.side === 'blue' && g.move && g.move.path.includes(t.id) && this.fighters(g))) add(`ask${t.id}`, 18, t.id, 'warn', `${t.name} asks for soldiers. ${this.nameOf(camp[0])} is next door at ${name(n)} and nobody guards the town.`);
        else if (camp.length > 1 && power > 650) add(`mass${n}`, 18, n, 'warn', `The enemy is massing at ${name(n)}, opposite ${t.name}. ${COUNT[camp.length] || camp.length} columns so far.`);
      }
    }
    // Where the others are going.
    for (const r of seen) {
      if (!r.to || !r.from || this.territory(r.to).owner === 'blue' || this.group(r.groupId).retreating) continue;
      const next = this.territory(r.to).neighbors.map(n => this.territory(n)).find(q => q.owner === 'blue'), was = this.territory(r.from).neighbors.some(n => this.territory(n).owner === 'blue');
      add(`goes${r.groupId}`, 9, r.to, 'info', this.territory(r.to).owner === null ? `${this.nameOf(r)} is marching on ${name(r.to)}. Nobody holds that town yet.` : next ? `${this.nameOf(r)} is moving from ${name(r.from)} to ${name(r.to)}, closer to ${next.name}.` : was ? `${this.nameOf(r)} is leaving ${name(r.from)} for ${name(r.to)}, away from the front.` : `${this.nameOf(r)} is moving from ${name(r.from)} to ${name(r.to)}.`);
    }
    for (const { text, ...how } of lines) if (this.say(text, { ...how, soft: true })) { this.said.story = this.time; return true; }
    return false;
  }
  // Small news between the fighting. At most one line an hour, usually none.
  gossip() {
    const { rng } = this, h = Math.round(this.time) % 24, day = Math.floor(this.time / 24) + 1, mine = this.held('blue');
    if (h === 6 && this.time > START_HOUR + 1) { this.say(`Day ${day}. We hold ${mine.length} of ${this.territories.length} territories, worth ${this.sides.blue.income} points an hour.`, { key: 'day', gap: 12 }); return; }
    if (h === 21) { this.say('Night is falling. Expect less from your scouts.', { key: 'night', gap: 40, soft: true }); return; }
    if (this.story()) return;
    const front = this.territories.filter(t => t.owner !== 'blue' && t.neighbors.some(n => this.territory(n).owner === 'blue'));
    // Sometimes the rumour is simply wrong, and it goes on the map all the same.
    if (front.length && rng.chance(0.05) && this.reports.blue.filter(r => !r.groupId).length < 2) {
      const t = rng.pick(front);
      this.reports.blue.push({ id: `r${this.nextId++}`, territoryId: t.id, x: Math.round(t.x + rng.range(-40, 40)), y: Math.round(t.y + rng.range(-40, 40)), strength: rng.pick(['unknown', 'light', 'medium']), age: 0, power: 250, to: null, clear: false });
      this.say(`Civilians speak of vehicles near ${t.name}. Not confirmed.`, { territoryId: t.id, key: `seen${t.id}`, gap: 8, soft: true }); return;
    }
    if (!rng.chance(0.16) || !mine.length) return;
    const t = rng.pick(mine), quiet = !t.battleId && !t.neighbors.some(n => this.territory(n).battleId), ferry = this.links.find(l => l.sea && this.territory(l.a).owner === 'blue' && this.territory(l.b).owner === 'blue');
    const lines = [];
    if (!quiet) lines.push(`${t.name} can hear the guns.`, `Refugees on the roads into ${t.name}.`);
    else {
      lines.push(`Fog over ${t.name} this ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}.`, `Power is out in ${t.name}. Engineers are on it.`, `All quiet at ${t.name}.`);
      if (!t.supplied) lines.push(`${t.name} is on half rations.`);
      if (t.kind === 'industrial') lines.push(`The works at ${t.name} are running through the night.`);
      if (t.kind === 'airfield') lines.push(`Transport planes are landing at ${t.name}.`);
      if (t.kind === 'farmland') lines.push(`Food trucks are leaving ${t.name} for the front.`);
      if (ferry) lines.push(`The ferry from ${this.territory(ferry.a).name} to ${this.territory(ferry.b).name} is running again.`);
      if (!this.groupsAt(t.id, 'blue').some(g => this.fighters(g))) lines.push(`${t.name} asks who is defending the town.`);
    }
    this.say(rng.pick(lines), { territoryId: t.id, key: 'gossip', gap: 4, soft: true });
  }
}

const FIELD_FROM = { normal: 5, large: 12 }; // more squads than this on one side
const fit = sq => fields(sq) && sq.soldiers.some(m => m.status === 'ok') && (!sq.vehicle || sq.vehicle.hp > 0);
// Lorries are no use in the first line: they come after everybody who fights, but the first of them is on the field from the start.
function trucksLast(force, room) {
  const lorries = force.filter(isTruck); if (!lorries.length) return; const others = force.filter(sq => !isTruck(sq)), [first, ...rest] = lorries;
  others.splice(Math.min(others.length, room - 1), 0, first); force.splice(0, force.length, ...others, ...rest);
}
const headcount = g => (g ? g.squads.filter(fights).reduce((n, sq) => n + sq.soldiers.length, 0) : 0);
// Training: who can still learn, and what a squad pays, only for those men.
const green = xp => xp < TRAINING.top - 0.005, raw = sq => sq.soldiers.some(m => green(m.xp)), tuition = sq => Math.ceil(TRAINING.price * sq.soldiers.filter(m => green(m.xp)).length / sq.soldiers.length);
// What so many hours make of the men of one squad. Whoever is at the top teaches the others, so those learn faster, twice as fast at most.
// Without that one slow man would keep nearly every squad a hair below the next step.
function taught(xps, hours) {
  for (let i = Math.round(hours / TIDY_HOURS); i > 0; i--) {
    const n = xps.filter(green).length, more = TRAINING.gain * TIDY_HOURS / TRAINING.hours * Math.min(2, xps.length / n);
    xps = xps.map(x => (x >= TRAINING.top ? x : n && green(x + more) ? Math.round((x + more) * 1e9) / 1e9 : TRAINING.top));
  }
  return xps;
}
const stepAfter = (sq, hours) => { const xps = taught(sq.soldiers.map(m => m.xp), hours); return xpStep(xps.reduce((n, x) => n + x, 0) / xps.length); };
const drill = (squads, hours) => { for (const { soldiers } of squads) taught(soldiers.map(m => m.xp), hours).forEach((xp, i) => { const m = soldiers[i]; m.xp = xp; m.rank = Math.max(m.rank, rankFor(xp)); }); };
const stepsOf = (g, ids) => ids.map(id => { const q = g.squads.find(s => s.id === id); return q ? xpStep(squadXp(q)) : 4; });
const pupilsOf = g => g.squads.filter(q => g.training.squadIds.includes(q.id));
// [{ squad, level }]: the pupils that are a step further than when they began. And in words: "Now veteran: Castle 1, 2 and 4."
const risen = g => pupilsOf(g).filter(q => xpStep(squadXp(q)) > g.training.from[g.training.squadIds.indexOf(q.id)]).map(q => ({ squad: q.name, level: XP_WORDS[xpStep(squadXp(q)) - 1] }));
function risenText(g, up) {
  const own = `${short(g.name)} `, names = level => up.filter(u => u.level === level).map(u => u.squad), brief = l => l.map((n, i) => (i && n.startsWith(own) && l[i - 1].startsWith(own) ? n.slice(own.length) : n));
  return XP_WORDS.filter(w => names(w).length).map(w => ` Now ${w}: ${list(brief(names(w)))}.`).join('');
}
const carries = (sq, k) => fights(sq) && (k.for === 'any' || k.for === UNIT_TYPES[sq.type].kind);

// What is wrong with a saved world, in words, or null. A save from an older game must fail here and not halfway through a battle.
function damage(d) {
  const lists = { territories: d.territories, links: d.links, groups: d.groups, battles: d.battles, 'reports of our side': d.reports?.blue, 'reports of the enemy': d.reports?.red };
  for (const [name, list] of Object.entries(lists)) if (!Array.isArray(list)) return `the ${name} are missing`;
  for (const [name, list] of Object.entries(lists)) if (list.some(x => !x || typeof x !== 'object')) return `the ${name} are incomplete`;
  if (![d.ticks, d.carry, d.time, d.rng, d.nextId].every(Number.isFinite)) return 'the clock is missing';
  const towns = new Set(d.territories.map(t => t && t.id)), groups = new Set(d.groups.map(g => g && g.id));
  for (const side of SIDES) if (!d.sides?.[side] || !Number.isFinite(d.sides[side].points) || !towns.has(d.sides[side].capitalId) || !Array.isArray(d.sides[side].crews)) return 'one of the sides is missing';
  if (!d.territories.length || d.territories.some(t => !t.id || !Number.isFinite(t.x) || !Number.isFinite(t.y) || !Array.isArray(t.neighbors) || t.neighbors.some(n => !towns.has(n) || !d.links.some(l => (l.a === t.id && l.b === n) || (l.b === t.id && l.a === n))))) return 'the map does not fit together';
  for (const g of d.groups) {
    if (!SIDES.includes(g.side) || !towns.has(g.territoryId) || !Array.isArray(g.squads) || !g.squads.length) return `${g.name || 'a group'} is incomplete`;
    for (const sq of g.squads) {
      if (!sq || !Object.hasOwn(UNIT_TYPES, sq.type)) return `${sq?.name || 'a squad'} is of an unknown kind`;
      if (!sq.id || sq.side !== g.side || !Array.isArray(sq.soldiers) || !sq.soldiers.length || sq.soldiers.some(m => !m || !m.id || !Number.isFinite(m.xp)) || !Array.isArray(sq.kits) || (UNIT_TYPES[sq.type].kind === 'vehicle') !== !!sq.vehicle) return `${sq.name || 'a squad'} is incomplete`;
      sq.kits = sq.kits.filter(k => Object.hasOwn(KITS, k)); // a kit that no longer exists is no reason to lose a campaign
    }
  }
  if (d.territories.some(t => t.battleId && !d.battles.some(b => b.id === t.battleId && b.territoryId === t.id)) || d.battles.some(b => !towns.has(b.territoryId) || SIDES.some(side => !b.groupIds?.[side]?.length || b.groupIds[side].some(id => !groups.has(id))))) return 'a battle has no soldiers';
  if (!d.ai || typeof d.ai !== 'object') return 'the enemy command is missing';
  // Field works and batteries came later. A save without them is complete; one with nonsense in them goes on without.
  for (const t of d.territories) if (t.works && !(Number.isInteger(t.works.level) && t.works.level >= 0 && WORKS[t.works.level] && (!t.works.job || (WORKS[t.works.job.level] && Number.isFinite(t.works.job.left))))) delete t.works;
  for (const b of d.battles) if (b.fire && SIDES.some(side => !Array.isArray(b.fire[side]?.guns))) delete b.fire;
  if (!Object.hasOwn(LEVELS, d.level)) d.level = 'normal';
  if (!Object.hasOwn(SIZES, d.size)) d.size = 'small'; if (!(d.w > 0 && d.h > 0)) { d.w = WORLD_W; d.h = WORLD_H; }
  // What is on the road came later still. A transport or a shelling that makes no sense is dropped.
  const squad = (sq, side) => sq && Object.hasOwn(UNIT_TYPES, sq.type) && sq.side === side && Array.isArray(sq.soldiers) && sq.soldiers.length && Array.isArray(sq.kits), road = (a, b) => d.links.some(l => (l.a === a && l.b === b) || (l.b === a && l.a === b));
  d.transports = Array.isArray(d.transports) ? d.transports.filter(t => t && SIDES.includes(t.side) && towns.has(t.siteId) && (!t.at || towns.has(t.at)) && Array.isArray(t.path) && t.path.every(id => towns.has(id)) && (!t.from || road(t.from, t.path[0])) && Array.isArray(t.squads) && t.squads.every(q => squad(q, t.side)) && Array.isArray(t.jobs) && (t.groupId || t.newGroup) && Number.isFinite(t.progress) && t.flight > 0) : [];
  d.shellings = Array.isArray(d.shellings) ? d.shellings.filter(s => s && SIDES.includes(s.side) && towns.has(s.territoryId) && Array.isArray(s.squadIds) && Array.isArray(s.from) && s.left >= 0 && s.total > 0) : [];
  return null;
}
// Saves from before colours, plans and training get them: the plan is what is there now, and names stay as they are.
function modernise(world) {
  for (const g of world.groups) {
    if (!(g.color >= 0 && g.color < COLOURS)) { delete g.color; g.color = world.newColour(g.side); }
    if (!Array.isArray(g.plan)) g.plan = []; g.plan = g.plan.filter(t => Object.hasOwn(UNIT_TYPES, t)); if (!g.plan.length) extendPlan(g);
    const d = g.training; g.autoRefill = !!g.autoRefill; if (!d || !Array.isArray(d.squadIds) || !(d.left >= 0 && d.total > 0)) g.training = null;
    else if (!Array.isArray(d.from)) { d.from = stepsOf(g, d.squadIds); drill(pupilsOf(g), clamp(d.total - d.left, 0, TRAINING.hours)); } // from when all of it came at the very end: they get what they have worked for so far
  }
  supply.mendSupplies(world); mendAir(world);
  // A battle from before the shells were counted gets what the batteries have now. How big its field is stays as it was: small.
  for (const b of world.battles) { b.edges ||= {}; b.shaken ||= {}; if (!b.fire || b.supportPoints) b.fire = Object.fromEntries(SIDES.map(side => [side, world.fireSupport(b.territoryId, side)])); for (const k of ['supportPoints', 'shells', 'brought']) delete b[k]; }
}

// ---------------------------------------------------------------------------------------------------------------
// Orders. Each returns { ok } or { ok:false, reason } in words a player can act on.

// One group on its way. The orders for several, and what they mean together, are in COMMANDS.move.
function march(world, side, groupId, to) {
  const { g, bad } = own(world, side, groupId); if (bad) return bad;
  const target = world.territory(to); if (!target) return no('No such territory');
  if (g.retreating) return no('This task force is falling back and takes no orders yet');
  if (isDrone(g)) return flyTo(world, g, target);
  if (!world.fighters(g) && target.owner !== side) return no(loneReason(g));
  if (g.move && !g.move.progress) { g.move = null; if (g.territoryId === to) return ok(); } // not a step taken yet
  if (!g.move) {
    if (g.territoryId === to) return no(`${g.name} is already there`);
    const way = world.route(side, g.territoryId, to); if (!way) return no('No road leads there');
    g.move = { from: g.territoryId, to: way.path[0], progress: 0, path: way.path }; g.next = null;
  } else {
    // On the road: carry on or turn around, whichever gets there sooner. Never back to take the same road once more.
    const { from, to: next, progress } = g.move, h = world.link(from, next).hours, on = world.route(side, next, to), back = world.route(side, from, to);
    const through = next === to || world.territory(next).owner === side ? 0 : 2.5;
    if (to !== next && !back.path.includes(next) && back.hours + progress * h < on.hours + (1 - progress) * h + through) g.move = { from: next, to: from, progress: 1 - progress, path: [from, ...back.path] };
    else g.move.path = [next, ...on.path];
  }
  return ok();
}

const COMMANDS = {
  // One task force or several. Those that go for the same enemy town arrive together, see together.js; `together: false` lets them go ahead.
  move(world, side, { groupId, groupIds, to, together: sync }) {
    const moved = [], failed = [], ids = groupIds ? [...new Set(groupIds)] : [groupId]; if (!ids.length) return no('Pick a task force first');
    for (const id of ids) { const r = march(world, side, id, to), g = world.group(id); if (r.ok) { moved.push(g); if (sync === false) g.alone = true; else delete g.alone; } else failed.push({ groupId: id, name: g ? g.name : '', reason: r.reason }); }
    if (!moved.length) return no(failed[0].reason);
    together.sync(world);
    const target = world.territory(to), going = moved.filter(g => g.move), h = Math.max(0, ...going.map(g => together.eta(world, g)), ...moved.filter(g => g.post).map(g => closed(world, g.territoryId) + g.post.at - world.time)), j = going.length ? world.joint(to, side) : null, all = j ? j.groupIds.map(id => world.group(id)) : [], late = all.filter(g => g.move && g.move.wait);
    if (side === 'blue' && going.length) {
      const names = l => (l.length > 3 ? `${COUNT[l.length] || l.length} task forces` : list(l.map((g, i) => (i ? short(g.name) : g.name)))), others = all.filter(g => !moved.includes(g)), about = h < 1.5 ? 'about an hour' : `about ${Math.round(h)} hours`, w = late[0];
      world.emit('move', `${names(going)} ${going.length > 1 ? 'are' : 'is'} moving to ${target.name}${others.length ? ` with ${others.length > 3 ? `${others.length} others` : list(others.map(g => short(g.name)))}` : ''}, ${j ? 'together in ' : ''}${about}.${!w ? '' : late.length > 1 ? ` ${short(world.group(w.move.wait.withIds[0]).name)} has the longest way, the others wait for it.` : ` ${short(w.name)} waits at ${world.territory(w.move.wait.at).name} for ${short(world.group(w.move.wait.withIds[0]).name)}.`}`, { territoryId: to, side, groupId: going[0].id, groupIds: going.map(g => g.id), tone: 'info' });
    }
    return ok({ hours: h, moved: moved.map(g => g.id), failed, waiting: late.map(g => g.id) });
  },
  halt(world, side, { groupId }) {
    const { g, bad } = own(world, side, groupId); if (bad) return bad;
    if (g.retreating) return no('This task force is falling back and takes no orders yet');
    if (isDrone(g)) return home(world, g);
    if (!g.move) { if (!g.next) return no('This task force is not moving'); g.next = null; return ok(); }
    if (!g.move.progress) { g.move = null; return ok(); }
    // Nobody camps on the road: go to the quieter end, or to the nearer one when they are alike.
    const { from, to, progress } = g.move, rank = id => { const q = world.territory(id); return q.owner !== side ? 2 : q.battleId ? 1 : 0; }, gap = rank(to) - rank(from);
    const onward = gap < 0 || (gap === 0 && progress > 0.5); // the safer end wins, so pressing Halt twice never changes the answer
    g.move = onward ? { from, to, progress, path: [to] } : { from: to, to: from, progress: 1 - progress, path: [from] };
    if (side === 'blue') world.emit('move', `${g.name} is halting at ${world.territory(g.move.to).name}.`, { territoryId: g.move.to, side, groupId: g.id, tone: 'info' });
    return ok();
  },
  recruit(world, side, { territoryId, unit, groupId, newGroup, by }) {
    const def = UNIT_TYPES[unit]; if (!def || !def.sides.includes(side) || (def.airWar && !world.air)) return no('That unit is not available');
    const bad = depot(world, side, territoryId); if (bad) return bad; const rule = droneRule(world, side, [unit], groupId); if (rule) return no(rule); if (closed(world, territoryId)) return no(shut(world, territoryId));
    if (!world.landing(territoryId)) return no('Nothing can land here. Use the capital, an airfield or a port');
    if (!world.canLand(territoryId, unit)) return no(def.air ? `${world.air ? 'Drones and helicopters' : 'Helicopters'} need an airfield or the capital` : 'Too heavy to fly in. Use a port or the capital');
    const cost = world.recruitCost(territoryId, unit, side), low = poor(world, side, cost); if (low) return low;
    const here = world.groupsAt(territoryId, side); let g = null;
    if (groupId) {
      g = here.find(o => o.id === groupId); if (!g) return no('That task force is not here');
      if (g.squads.length >= MAX_GROUP_SQUADS) return no(`${g.name} is full`);
    } else if (!newGroup && unit !== 'uav') g = here.find(o => o.squads.length < MAX_GROUP_SQUADS && !isDrone(o)) || null;
    world.sides[side].points -= cost;
    if (!g) g = world.newGroup(side, territoryId, by, unit === 'uav' ? droneGroup(world, side) : null);
    const sq = world.newSquad(side, unit, g); if (by) sq.owner = by;
    g.squads.push(sq); extendPlan(g, world.incoming(g.id).flatMap(t => t.squads.map(q => q.type)));
    if (side === 'blue') world.emit('recruit', `${sq.name} has joined ${g.name}.`, { territoryId, side, groupId: g.id, tone: 'good' });
    return ok({ groupId: g.id, squadId: sq.id });
  },
  fortify(world, side, { territoryId }) {
    const bad = depot(world, side, territoryId); if (bad) return bad;
    const t = world.territory(territoryId), w = world.works(territoryId), next = WORKS[w.level + 1];
    if (w.job) return no('They are already digging here'); if (!next) return no('Nothing left to build here');
    if (side === 'blue' && !world.engineersAt(territoryId, side)) return no('Needs an engineer team in this town');
    const low = poor(world, side, next.cost); if (low) return low;
    world.sides[side].points -= next.cost; t.works = { level: w.level, seen: w.seen || 0, job: { level: w.level + 1, left: next.hours, total: next.hours, side, idle: false } };
    if (side === 'blue') world.emit('works', `Engineers are digging in at ${t.name}: ${next.name.toLowerCase()}, ${hours(world.worksLeft(territoryId))}.`, { territoryId, side, tone: 'info' });
    return ok({ hours: world.worksLeft(territoryId) });
  },
  // New men for the empty places, a field hospital for the wounded, spare parts for the vehicles.
  replace(world, side, { groupId }) {
    const { g, bad } = own(world, side, groupId); if (bad) return bad;
    const where = atDepot(world, side, g); if (where) return where;
    const purse = world.sides[side], jobs = g.squads.flatMap(sq => world.repairs(sq).map(j => ({ ...j, sq }))), done = { treat: 0, man: 0, repair: 0 }; let spent = 0;
    if (!jobs.length) return no(world.replaceBill(g.id).treated ? 'The wounded are already being treated' : 'No losses to replace');
    for (const kind of ['treat', 'man', 'repair']) for (const { job, cost, sq, soldierId } of jobs) { // what gives most for its price goes first
      if (job !== kind || purse.points < cost) continue;
      purse.points -= cost; spent += cost; done[job]++; transports.mend(world, sq, { job, soldierId });
    }
    if (!spent) return no('Not enough points');
    delete g.beaten;
    if (side === 'blue') {
      const what = [done.man && `${done.man === 1 ? 'one new man' : `${done.man} new men`}`, done.treat && `${done.treat} wounded in treatment`, done.repair && (done.repair === 1 ? 'one vehicle repaired' : `${done.repair} vehicles repaired`)].filter(Boolean).join(', ');
      world.emit('recruit', `${g.name}: ${what}, for ${thousands(spent)} points.`, { territoryId: g.territoryId, side, groupId: g.id, tone: 'good' });
    }
    return ok({ spent, men: done.man, treated: done.treat, repaired: done.repair });
  },
  // One squad, or every squad in a group that can carry it.
  kit(world, side, { squadId, groupId, kit }) {
    const g = squadId ? world.groupOfSquad(squadId) : world.group(groupId), k = Object.hasOwn(KITS, kit) ? KITS[kit] : null;
    if (!g || g.side !== side) return no(squadId ? 'That is not your squad' : 'That is not your task force');
    if (!k) return no('No such kit');
    const able = g.squads.filter(sq => (!squadId || sq.id === squadId) && carries(sq, k)), list = able.filter(sq => !sq.kits.includes(kit));
    if (!able.length) return no(g.squads.some(sq => sq.id === squadId && !fights(sq)) ? (g.squads.find(sq => sq.id === squadId).vehicle ? 'Supply trucks have no use for it' : 'A battery has no use for it') : k.for === 'vehicle' ? 'Only for vehicles' : 'Only for infantry');
    if (!list.length) return no(squadId ? 'Already fitted' : 'Every squad already has it');
    const cost = k.cost * list.length, bad = atDepot(world, side, g) || poor(world, side, cost); if (bad) return bad;
    world.sides[side].points -= cost; for (const sq of list) sq.kits.push(kit); return ok({ spent: cost, squads: list.length });
  },
  // Eight hours of drill for everybody who can still learn from it. `from` is what every squad was when it began.
  train(world, side, { groupId }) {
    const { g, bad } = own(world, side, groupId); if (bad) return bad;
    const bill = world.trainBill(groupId); if (bill.block) return no(bill.block);
    const squadIds = g.squads.filter(raw).map(q => q.id); world.sides[side].points -= bill.cost; g.training = { left: bill.hours, total: bill.hours, squadIds, from: stepsOf(g, squadIds) };
    if (side === 'blue') world.emit('train', `${g.name} is training at ${world.territory(g.territoryId).name}, ${bill.hours} hours.`, { territoryId: g.territoryId, side, groupId: g.id, tone: 'info' });
    return ok({ spent: bill.cost, hours: bill.hours });
  },
  transfer(world, side, { squadId, toGroupId = null }) {
    const g = world.groupOfSquad(squadId); if (!g || g.side !== side) return no('That is not your squad');
    if (g.inBattle || !stands(world, g)) return no(g.inBattle ? 'This task force is in a battle' : 'This task force is on the move');
    let to = null;
    if (toGroupId) {
      to = world.group(toGroupId);
      if (!to || to.side !== side || to === g) return no('No such group');
      if (to.territoryId !== g.territoryId || !stands(world, to)) return no('Both groups must be in the same place');
      if (to.inBattle) return no('That task force is in a battle'); const bad = apart(g, to); if (bad) return bad;
      if (to.squads.length >= MAX_GROUP_SQUADS) return no(`${to.name} is full`);
    } else if (g.squads.length < 2) return no('This is the only squad in the group');
    if (!to) { to = world.newGroup(side, g.territoryId, g.owner); to.supply = g.supply; to.cameFrom = g.cameFrom; }
    blendSupply(to, g.supply, 1);
    const [sq] = g.squads.splice(g.squads.findIndex(s => s.id === squadId), 1); to.squads.push(sq); dropFromPlan(g, sq.type); extendPlan(to); world.renumber(to, [sq]);
    world.dropEmptyGroups(); return ok({ groupId: to.id });
  },
  merge(world, side, { groupId, toGroupId }) {
    const { g, bad } = own(world, side, groupId); if (bad) return bad;
    const { g: to, bad: worse } = own(world, side, toGroupId); if (worse) return worse;
    if (g === to || !stands(world, g) || !stands(world, to) || g.territoryId !== to.territoryId) return no('Both groups must be in the same place'); const never = apart(g, to); if (never) return never;
    if (g.squads.length + to.squads.length > MAX_GROUP_SQUADS) return no(`A group holds ${MAX_GROUP_SQUADS} squads at most`);
    blendSupply(to, g.supply, g.squads.length); to.squads.push(...g.squads); extendPlan(to); world.renumber(to, g.squads); g.squads = []; world.dropEmptyGroups(); return ok({ groupId: to.id });
  },
  split(world, side, { groupId, squadIds }) {
    const { g, bad } = own(world, side, groupId); if (bad) return bad;
    if (!stands(world, g)) return no('This task force is on the move');
    const ids = new Set(squadIds || []), part = g.squads.filter(s => ids.has(s.id));
    if (!part.length) return no('Pick the squads that leave');
    if (part.length === g.squads.length) return no('Leave at least one squad behind');
    const to = world.newGroup(side, g.territoryId, g.owner); to.supply = g.supply; to.cameFrom = g.cameFrom;
    to.squads = part; g.squads = g.squads.filter(s => !ids.has(s.id)); for (const sq of part) dropFromPlan(g, sq.type); extendPlan(to); world.renumber(to); return ok({ groupId: to.id });
  },
  disband(world, side, { squadId }) {
    const g = world.groupOfSquad(squadId); if (!g || g.side !== side) return no('That is not your squad');
    if (g.inBattle || !stands(world, g)) return no(g.inBattle ? 'This task force is in a battle' : 'This task force is on the move');
    const i = g.squads.findIndex(s => s.id === squadId), sq = g.squads[i]; if (aimed(world, g, sq)) return no('A missile is on its way here. No battery can be sent home now');
    // Kit and vehicles go back into the depot when there is one to go to.
    const refund = sq.given || depot(world, side, g.territoryId) ? 0 : Math.round(squadValue(sq) * 0.3); // what came free at the start is not for sale
    g.squads.splice(i, 1); dropFromPlan(g, sq.type); world.pay(side, refund); world.dropEmptyGroups();
    return ok({ refund });
  },
};
Object.assign(COMMANDS, transports.transportCommands, guns.gunCommands, airCommands);
