// One battle: who is there, what they were told, and when it is over. The details of moving, shooting and fear
// live in movement.js, combat.js and morale.js; this file owns the state, the commands and the rules.
//
// Everything in here is plain data, changes only through command(), reinforce() and step(), and is a pure function
// of the spec and the log: see Battle.replay().
import { losTo, takeFloors } from './height.js';
import * as C from '../core/constants.js';
import { clamp, dist, angleTo, angleDiff } from '../core/math.js';
import { RNG, hashSeed } from '../core/rng.js';
import { T } from '../data/tiles.js';
import { UNIT_TYPES, SUPPORT } from '../data/units.js';
import { WEAPONS } from '../data/weapons.js';
import { buildWorks } from './works.js';
import { stepAir, inbound, helicopterWaits, airThreat } from './air.js';
import { TUBES, tubeOf, makeTubes, retube, fill, missionsLeft, firedBy, reloadOf, spreadOf, eagerly } from './tubes.js';
import { stepStores } from './stores.js';
import { generateMap } from './mapgen.js';
import { findPath, nearestOpen, findCover, reachable } from './path.js';
import { initIntel, stepIntel } from './intel.js';
import { createCommander } from './ai.js';
import { Recorder } from './replay.js';
import { stepMovement, planOrder, pickSpots, clearWalk, inZone, menOf, crewed, centre, vehicleAt, threatFor, standsFree, EDGE_ANGLE } from './movement.js';
import { stepCombat, stepProjectiles, explode, addSmoke, abandon, newWeapon, weaponValue, vehicleAmmo, helpless, friendsNear } from './combat.js';
import { stepMorale, onField, placeName, describeCause, updateStatus, SHAKEN_BELOW } from './morale.js';
import { grows } from './path.js';

const { TICK, SIDES, other } = C;
// Without spec.field a battle is a small one: old saves, old tests, the lab without options.
export const SMALL = (C.FIELDS && C.FIELDS.small) || { w: C.MAP_W, h: C.MAP_H, squads: C.MAX_FIELDED, minutes: C.BATTLE_TIME_LIMIT / 60 };
const copy = o => JSON.parse(JSON.stringify(o));
const OK = { ok: true };
const no = reason => ({ ok: false, reason });
const weigh = def => def.cost * (def.kind === 'vehicle' ? 0.55 : 1);
const stop = text => (/[.!?]$/.test(text) ? text : `${text}.`);

const HOLD_TIME = 25;           // seconds the attacker must own every objective
const COLLAPSE_AT = 4;          // force morale at which a side gives up. Long before that its men have become hard to lead, see morale.js
const CLEARLY = 2;              // a place goes to whoever has at least this many times the fighting men of the other side inside it
const VEHICLE_HOLDS = 2;        // men a vehicle counts for
const AT_THE_DOOR = 20, LAST_STAND = 75; // metres and seconds: how long a beaten defender still fights for his last place when the attacker is this close to it
const WITHDRAW_LIMIT = 150;     // seconds before those still on the map are counted as they stand
const LEFT_ALONE = 20;          // seconds without a shot after which a force that leaves has got away, and the battle is over
const WOUNDED_BELOW = 60;       // health under which a man goes home wounded
const MAX_EVENTS = 6000;        // when nobody drains the queue
const START_DEPTH = 18;         // metres: the attacker starts at the very edge
const HELD_DEPTH = { x: 0.52, y: 0.46 }, NO_MANS_LAND = 90; // how deep a defender may dig in, and what stays between the two sides on a small field. A larger one has more, see `land`
const IN_HIS_FACE = 72;         // on a small field, and more on a larger one: a garrison this close to the attacker's edge would be seen in the first seconds, so the lieutenant lets it start further back
const ROUND_A_PLACE = 6;        // a defender may always stand on his own places, and this far around them
const WORKS_LAID = [0, 1, 2, 3], WORKS_CALM = [0, 3, 7, 13]; // seconds sooner that his guns fire, and morale a defender gets for his field works, by level
const WORKS_CLEAR = 61, IN_A_TRENCH = 7; // metres: field works this far from the attacker's edge may be manned before the battle, and how close to them a click has to be
const SHOCK = 34, SHOCK_BASE = 20, SHOCK_FADES = 600; // morale a bombarded garrison starts with less, how much of that it cannot shake off at first, and seconds until it has. For spec.shaken 1
const FLANK_LAND = [75, 50, 30]; // like NO_MANS_LAND, in front of a second column of the attacker. The widest that leaves the defender room to stand
const OPENING = [3.2, 7.9];     // seconds after Begin in which planned fire lands
const WARNING = 4.8;            // seconds between the first whistle and the shells that count
const ON_THE_WAY = 3;           // seconds shells and bombs are in the air, in battle.strikes
const DIRECTED = { sooner: 3, spread: 0.8 }, APART = 16; // what somebody with a radio to the guns is worth, and metres between two bombs or two helicopters called at once
const SALVO = 24, SALVO_TIME = 6; // rockets of one battery, and the seconds in which they come down
const RANGING = [{ after: 1.2, off: 17 }, { after: 2.6, off: 12 }]; // the first two of the ten shells: seconds after the whistle, metres off the mark
const SHELLS_WIDE = 7.5;        // metres, one battery with a green crew
const HEARD = 45;               // metres within which a team shouts that it is under fire from above
const RUN_FROM = 32, SPREAD = 10; // metres: teams this close to the mark run for cover, and how wide the shells fall as far as they can tell
const GRID = 16;                // what people under fire can tell about where it is going to land
const VIS = 8;                  // metres per square of the "can the player see this" cache
const HEAVY_FIRE = new Set(['artillery', 'airstrike', 'rockets']); // heard coming, by both sides
const ORDER_TYPES = new Set(['move', 'fast', 'sneak', 'fire', 'smoke', 'defend', 'ambush', 'hold']);
const GOING = new Set(['move', 'fast', 'sneak', 'smoke']);
const WATCH = 0.6;              // how far a defender may look away from where the enemy is expected, in radians
const SUPPORT_ROLES = { mortar: 0.18, mg: 0.45, sniper: 0.5, at: 0.45 }; // how far forward in the deployment zone, 0..1

// Several task forces share the first ten places: one team each in turn, so that nobody only watches the others. The world hands them over in
// that order already. A list that is not, is put in order here.
function shared(list, places) {
  const groups = new Map(); for (const r of list) { const k = r.groupId ?? ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  if (groups.size < 2 || new Set(list.slice(0, places).map(r => r.groupId ?? '')).size === groups.size) return list;
  const out = []; while (out.length < list.length) for (const g of groups.values()) if (g.length) out.push(g.shift()); return out;
}
const waysIn = new WeakMap(); // battle -> the ways the enemy can come, until a tile changes: _watch() is asked all the time
const away = (z, x, y) => Math.hypot(Math.max(z.x - x, 0, x - z.x - z.w), Math.max(z.y - y, 0, y - z.y - z.h)); // metres from a rectangle, 0 inside

export class Battle {
  constructor(spec, { map = null } = {}) {
    this.spec = spec; this.id = spec.id; this.field = { ...SMALL, ...(spec.field || {}) }; this.maxFielded = this.field.squads; this.timeLimit = this.field.minutes * 60;
    this.land = Math.round(NO_MANS_LAND * (1 + 0.85 * Math.max(0, this.field.h / SMALL.h - 1))); // metres between the two sides at the start: 90, 114 or 138
    this.map = map || generateMap(spec);
    if (spec.works && !this.map.works) buildWorks(this.map, { level: spec.works, from: (spec.entry && spec.entry[spec.attacker]) || (spec.attacker === 'red' ? 'east' : 'west'), seed: spec.seed });
    this.rng = new RNG(hashSeed(spec.seed ?? 1, spec.id ?? '', 'battle'));
    this.voice = new RNG(hashSeed(spec.seed ?? 1, 'voice')); // wording has its own dice, so talk never changes the fight
    this.phase = 'deploy'; this.tick = 0; this.time = 0; this.result = null;
    this.attacker = spec.attacker; this.defender = other(spec.attacker);
    this.squads = []; this.soldiers = []; this.vehicles = []; this.projectiles = []; this.drones = [];
    this.aircraft = []; this.crashes = []; this.fireLosses = []; this.flakSeen = {}; // see air.js. flakSeen: air defence squad -> when it last fired at the sky
    this.index = { squads: {}, soldiers: {}, vehicles: {} };
    this.smokes = []; this.smokeBox = null; this.fires = []; this.strikes = []; this.runDown = []; this.nextId = 1;
    this.budget = { plans: 2, paths: 6, cover: 3 };
    const wind = this.rng.range(0, Math.PI * 2), force = this.rng.range(0.12, 0.45);
    this.wind = { x: Math.cos(wind) * force, y: Math.sin(wind) * force };
    this.events = []; this.log = [];
    this.visible = { blue: new Set(), red: new Set() };
    this.stats = { blue: { killed: 0, wounded: 0, shots: 0, vehiclesLost: 0, captured: 0 }, red: { killed: 0, wounded: 0, shots: 0, vehiclesLost: 0, captured: 0 } };
    this.visW = Math.ceil(this.map.w / VIS); const cells = this.visW * Math.ceil(this.map.h / VIS);
    this.visAge = new Float32Array(cells).fill(-99); this.visHit = new Uint8Array(cells);

    this.fronts = this._columns(); // the edges the attacker comes in by, the main one first
    this.sides = {};
    for (const side of SIDES) {
      const edge = (spec.entry && spec.entry[side]) || (side === 'blue' ? 'west' : 'east'), zone = side === this.defender ? this._defended(edge) : this._zone(edge);
      this.sides[side] = {
        contacts: [], tubes: makeTubes(spec.fire && spec.fire[side], (spec.supportPoints && spec.supportPoints[side]) || 0), pendingSupport: [], forceMorale: 100,
        delegated: side === 'red', led: null, casualties: 0, holdTimer: 0,
        edge, zone, zones: [{ edge, ...zone }], supply: clamp((spec.supply && spec.supply[side]) ?? 1, 0, 1), reserves: [], unfit: [], committed: 0, first: 0, nextArrival: 0,
        fire: (spec.fire && copy(spec.fire[side] || null)) || null, // who can shoot for us: { guns:[{ place }], rockets, gunships, fields, airDefence }. null: no questions asked
        planned: [], fired: [], gone: {}, laid: 0, support: 0, air: {}, airLost: [], offers: {}, flakAt: -999, flakBy: null, // opening fire, a tube id for every mission, tubes that have left, seconds sooner behind field works, missions left, what became of our helicopters, what we ever could call, and who shoots at our aircraft
        shaken: clamp((spec.shaken && spec.shaken[side]) || 0, 0, 1), // shelled in the last hours
        endless: false, // a cheat: everything is always ready and full
        saw: { men: 0, vehicles: 0, worth: 0, arrived: 0 }, // what our men saw fall of the enemy, and how often fresh enemies came. Only for the bar that says who is winning, see src/ui/odds.js
        withdrawing: false, withdrawAt: 0, beatenAt: null, nextRadio: 0, nextAck: 0, saidAt: {}, lineOf: {},
      };
    }
    this.objectives = (this.map.objectives || []).map(o => ({ id: o.id, name: o.name, x: o.x, y: o.y, r: o.r || 10, owner: this.defender, progress: this.defender === 'blue' ? 1 : -1 }));

    for (const side of SIDES) {
      const S = this.sides[side], all = []; this._offer(S); S.support = missionsLeft(S);
      for (const r of (spec.forces && spec.forces[side]) || []) (this._fit(r) ? all : S.unfit).push(copy(r));
      const fit = shared(all, this.maxFielded); if (side === this.attacker) for (const e of this.fronts.slice(1)) S.zones.push({ edge: e, ...this._zone(e) });
      for (const r of fit.slice(0, this.maxFielded)) this._field(r, side);
      // The places on the field are shared in turn, the numbers run on per task force: key 4 is Castle 4 and not the second team of Harbour.
      const here = this.squadsOf(side); let n = 0; for (const id of new Set(here.map(q => q.groupId))) for (const q of here) if (q.groupId === id) q.number = ++n;
      S.reserves = fit.slice(this.maxFielded).map(roster => ({ roster, edge: this._edgeOf(roster, side) }));
      for (const r of fit) S.committed += this._worth(r);
      S.first = S.committed; // without whoever comes later
      this._deploy(side);
    }
    // Men behind their own works are calmer, and their guns were laid on the ways in beforehand.
    const dug = this.map.works ? this.map.works.level : 0; if (dug) { const calm = 1 - this.sides[this.defender].shaken; this.sides[this.defender].laid = Math.round(WORKS_LAID[dug] * (0.4 + 0.6 * calm)); for (const s of this.soldiers) if (s.side === this.defender) s.morale = Math.min(100, s.morale + WORKS_CALM[dug] * calm); }
    for (const s of this.soldiers) { const k = this.sides[s.side].shaken; if (k) s.morale = clamp(s.morale - SHOCK * k * (1.2 - 0.5 * s.xp) * (s.crew ? 0.5 : 1), 12, 100); }
    initIntel(this);
    this.recorder = new Recorder(this);
    this.commanders = { blue: createCommander(this, 'blue'), red: createCommander(this, 'red') };
    this._digIn(this.defender);
    for (const side of SIDES) this.sides[side].forceMorale = this._forceTarget(side);
    for (const sq of this.squads) { sq.threat = threatFor(this, sq); updateStatus(this, sq); }
  }

  squad(id) { return this.index.squads[id] || null; }
  soldier(id) { return this.index.soldiers[id] || null; }
  vehicle(id) { return this.index.vehicles[id] || null; }
  squadsOf(side) { return this.squads.filter(s => s.side === side); }

  // The same spec and the same log give the same battle. AI orders are in the log for the record, but the AI gives
  // them again by itself, so they are not fed back in, and a saved log may leave them out. Works in slices: run(n) plays at
  // most n ticks and returns how many are left. At 0 the battle stands where it stood, with the orders of that tick given.
  // The events of the past are still in the queue: drain them after every slice, or they are all heard at once.
  static rerun(spec, log, tick, { map = null } = {}) {
    const b = new Battle(spec, { map }), list = log.filter(e => e.by !== 'ai'); let i = 0;
    const orders = () => {
      while (i < list.length && list[i].tick <= b.tick) {
        const { side, by, cmd } = list[i++];
        if (cmd.type === 'reinforce') b.reinforce(side, cmd.squads, cmd.edge); else if (cmd.type === 'fire') b.setFire(side, cmd.fire); else b.command(side, { ...cmd, by });
      }
    };
    return {
      battle: b,
      run(maxTicks = Infinity) {
        for (orders(); b.phase === 'live' && b.tick < tick && maxTicks-- > 0; orders()) b.step();
        return b.phase === 'live' ? Math.max(0, tick - b.tick) : 0;
      },
    };
  }
  // The same in one go, until `until` seconds or to the end.
  static replay(spec, log, { map = null, until = 0 } = {}) {
    const end = until || ((spec.field && spec.field.minutes) || SMALL.minutes) * 60 + 60, r = Battle.rerun(spec, log, Math.ceil((end - 1e-6) / TICK), { map }); r.run(); return r.battle;
  }

  // ---- The step --------------------------------------------------------------------------------------

  step() {
    if (this.phase !== 'live') return;
    const dt = TICK;
    this.tick++; this.time = Math.round(this.tick * dt * 1000) / 1000;
    // Only headless runs get here. A new array, not a shortened one, so that the recorder notices.
    if (this.events.length > MAX_EVENTS) this.events = [];
    for (const side of SIDES) if ((side === 'blue' || this.sides[side].delegated || this.sides[side].led) && !this.sides[side].withdrawing) this.commanders[side].step(dt);
    stepMovement(this, dt);
    stepCombat(this, dt);
    stepProjectiles(this, dt);
    this._stepSupport(dt);
    this._stepDrones(dt);
    stepAir(this, dt);
    stepStores(this, dt);
    stepMorale(this, dt);
    for (const sq of this.squads) if (sq.note) this._noted(sq);
    stepIntel(this, dt);
    this._stepObjectives(dt);
    this._stepArrivals();
    if (this.tick % 10 === 0) this._stepWithdraw();
    if (this.tick % 5 === 0) this._stepForce(dt * 5);
    this._checkEnd(dt);
    this.recorder.capture();
  }

  // ---- Events and radio --------------------------------------------------------------------------------

  emit(e) { e.time = this.time; this.events.push(e); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  // Can the player see this spot? Checked about once a second per 8 m square. Never used by the simulation itself.
  visAt(x, y) {
    if (!this.map.inside(x, y)) return false;
    const c = (y / VIS | 0) * this.visW + (x / VIS | 0); if (this.time - this.visAge[c] < 1) return this.visHit[c] === 1;
    let hit = 0;
    for (const s of this.soldiers) {
      if (s.side !== 'blue' || s.crew || !onField(s)) continue;
      const d = dist(s.x, s.y, x, y); if (d < 5 || (d < 150 && losTo(this.map, s, x, y) > 0.1)) { hit = 1; break; }
    }
    if (!hit) for (const v of this.vehicles) if (v.side === 'blue' && crewed(v) && dist(v.x, v.y, x, y) < 150 && this.map.los(v.x, v.y, x, y) > 0.1) { hit = 1; break; }
    if (!hit) for (const d of this.drones) if (d.side === 'blue' && d.hp > 0 && dist(d.x, d.y, x, y) < d.r) { hit = 1; break; }
    if (!hit) for (const a of this.aircraft) if (a.side === 'blue' && a.state === 'on' && dist(a.tx, a.ty, x, y) < 50) { hit = 1; break; }
    this.visAge[c] = this.time; this.visHit[c] = hit; return hit === 1;
  }

  // A squad speaks. key: what about (each subject has its own cooldown). Returns false when the net stays quiet.
  radio(sq, key, lines, tone = 'info', { x, y, every = 25, force = false } = {}) {
    if (this.phase !== 'live' && !force) return false;
    const S = this.sides[sq.side], urgent = tone === 'bad' || tone === 'warn', now = this.time, last = sq.said[key];
    if (last !== undefined && now - last < every) return false;
    if (!force && (now < sq.nextRadio || (!urgent && now < S.nextRadio))) return false;
    sq.said[key] = now; sq.nextRadio = now + (urgent ? 4 : 7); S.nextRadio = now + (urgent ? 1.6 : 3.2);
    this.emit({ t: 'radio', side: sq.side, squadId: sq.id, text: `${sq.name}: ${stop(this._line(S, key, lines))}`, tone, x: x ?? sq.x, y: y ?? sq.y });
    return true;
  }
  // A broken squad answers back. The order is refused, so it is not in the log: this may not touch anything a replay
  // would miss. That is why it leaves the net and the dice for the wording alone.
  _deaf(sq) {
    const S = this.sides[sq.side], last = sq.said.deaf; if (last !== undefined && this.time - last < 8) return;
    const i = S.lineOf.deaf === 0 ? 1 : 0; S.lineOf.deaf = i; sq.said.deaf = this.time;
    this.emit({ t: 'radio', side: sq.side, squadId: sq.id, text: `${sq.name}: ${['no, we are getting out of here', 'forget it, we are not going back in there'][i]}.`, tone: 'bad', x: sq.x, y: sq.y });
  }
  // The commander's own net, not tied to one squad.
  net(side, key, lines, tone = 'info', at = null, every = 6) {
    const S = this.sides[side], last = S.saidAt[key]; if (last !== undefined && this.time - last < every) return;
    S.saidAt[key] = this.time; const text = this._line(S, key, lines);
    this.emit({ t: 'radio', side, squadId: null, text: stop(text[0].toUpperCase() + text.slice(1)), tone, ...(at ? { x: at.x, y: at.y } : {}) });
  }
  _line(S, key, lines) { // never the same words twice in a row
    let i = Math.floor(this.voice.next() * lines.length); if (lines.length > 1 && i === S.lineOf[key]) i = (i + 1) % lines.length;
    S.lineOf[key] = i; return lines[i];
  }

  // ---- Commands ----------------------------------------------------------------------------------------

  command(side, cmd) {
    if (!SIDES.includes(side) || !cmd || typeof cmd !== 'object') return no('Unknown command');
    if (this.phase === 'over') return no('The battle is over');
    const by = cmd.by || 'p1', was = this.tick, r = this._execute(side, cmd, by);
    if (r.ok) this.log.push({ tick: was, side, by, cmd: copy(cmd) });
    return r;
  }
  _execute(side, cmd, by) {
    const S = this.sides[side];
    switch (cmd.type) {
      case 'order': return this._order(side, cmd, by);
      case 'go': return this._go(side, cmd.code || 'A', by);
      case 'cancel': {
        const list = (cmd.squadIds || []).map(id => this.squad(id)).filter(q => q && q.side === side && q.active && !q.broken && q.order.type !== 'retreat');
        if (!list.length) return no('No squad to stop');
        for (const sq of list) this.holdHere(sq);
        return OK;
      }
      case 'support': return this._callSupport(side, cmd);
      case 'unplan': return this._unplan(side, cmd.index);
      case 'deploy': return this._place(side, cmd);
      case 'begin': {
        if (this.phase !== 'deploy') return no('The battle has already begun');
        // An enemy, or a lieutenant who was left to it, plans his opening fire now, and only now: until this moment there is nothing to give away.
        if (this.sides[this.attacker].delegated) this.commanders[this.attacker].openFire();
        this.phase = 'live'; this._openFire(this.attacker);
        for (const sq of this.squads) { sq.order.startedAt = 0; if (!sq.order.done && !sq.settled) sq.needPlan = true; }
        return OK;
      }
      case 'withdraw': {
        if (this.phase !== 'live') return no('The battle has not begun');
        if (S.withdrawing) return no('The force is already withdrawing');
        S.withdrawing = true; S.withdrawAt = this.time; this.emit({ t: 'withdraw', side });
        for (const sq of this.squadsOf(side)) if (sq.active) this._sendHome(sq);
        this.net(other(side), 'leaving', ['they are pulling out', 'the enemy is falling back, they are pulling out'], 'good', null, 0);
        this.net(side, 'withdraw', ['all teams, fall back and get off the field', 'we are leaving, everyone back to the start line'], 'warn', null, 0);
        return OK;
      }
      case 'delegate': return this._delegate(side, !!cmd.on, cmd.squadIds);
      case 'floor': { // stay by the door, or use the whole house again
        const list = (cmd.squadIds || []).map(id => this.squad(id)).filter(q => q && q.side === side && q.active && q.kind !== 'vehicle'); if (!list.length) return no('That squad can no longer take orders');
        for (const q of list) { q.keepDown = !cmd.up; if (this.phase === 'deploy') { takeFloors(this, q); updateStatus(this, q); } } return OK;
      }
      case 'cheat': { // in the log like everything else, or a saved battle would come out differently
        if (cmd.what !== 'support') return no('Unknown cheat');
        S.endless = !!cmd.on; if (S.endless) { fill(S); S.airLost = []; S.air = {}; } S.support = missionsLeft(S); return OK;
      }
      default: return no('Unknown command');
    }
  }

  // Who leads this squad: the lieutenant, or somebody who gives it orders? S.delegated: he leads everybody. S.led: he leads only these, a list of ids.
  leads(side, sq) { const S = this.sides[side]; return S.led ? S.led.includes(sq.id) : !!S.delegated; }
  _delegate(side, on, ids = null) {
    const S = this.sides[side], mine = this.squadsOf(side).filter(q => q.active); if (!Array.isArray(ids)) { S.delegated = on; S.led = null; return OK; }
    const list = mine.filter(q => ids.includes(q.id)); if (!list.length) return no('Nobody left there to lead');
    const led = mine.filter(q => (list.includes(q) ? on : this.leads(side, q))).map(q => q.id);
    S.delegated = led.length === mine.length; S.led = S.delegated || !led.length ? null : led; return OK;
  }
  _order(side, cmd, by) {
    const type = cmd.order, S = this.sides[side];
    if (!ORDER_TYPES.has(type)) return no('Unknown order');
    if (S.withdrawing) return no('The force is withdrawing');
    let list = [...new Set(cmd.squadIds || [])].map(id => this.squad(id)).filter(s => s && s.side === side && s.active);
    if (!list.length) return no('That squad can no longer take orders');
    const calm = list.filter(s => !s.broken);
    if (!calm.length) {
      for (const sq of list) this._deaf(sq);
      return no(`${list[0].name} is broken and will not listen`);
    }
    list = calm;
    if (type === 'fire' && list.every(s => s.def.stores && !s.dismounted)) return no('The trucks carry no guns');
    const contact = cmd.contactId ? S.contacts.find(c => c.id === cmd.contactId) : null;
    let x = Number.isFinite(cmd.x) ? cmd.x : contact ? contact.x : NaN, y = Number.isFinite(cmd.y) ? cmd.y : contact ? contact.y : NaN;
    if (!Number.isFinite(x) || !Number.isFinite(y)) { if (type !== 'hold' && type !== 'defend' && type !== 'ambush') return no('Where to?'); x = y = NaN; }
    const facing = Number.isFinite(cmd.facing) ? cmd.facing : null, goCode = cmd.goCode || null, hull = type === 'fire' ? this._hullAt(side, contact, x, y) : null;

    // Several squads sent to one spot line up next to each other instead of fighting over the same wall.
    const spread = list.length > 1 && Number.isFinite(x) && (GOING.has(type) || type === 'defend' || type === 'ambush') && type !== 'smoke' && (list.length > 3 || this.map.buildingAt(x, y) < 0); // up to three teams find their own rooms in a house
    const offset = new Map();
    if (spread) {
      let mx = 0, my = 0; for (const s of list) { mx += s.x / list.length; my += s.y / list.length; }
      const way = facing ?? angleTo(mx, my, x, y), a = way + Math.PI / 2, across = s => (s.x - mx) * Math.cos(a) + (s.y - my) * Math.sin(a), veh = s => s.kind === 'vehicle' && !s.dismounted, rear = s => veh(s) && !!(s.def.stores || s.def.aura || s.def.airDefence); let deep = 0;
      // A line across the way they go, a second one when there are many, the vehicles behind the men, and behind those whatever is not there to fight.
      for (const [part, gap, most, room] of [[list.filter(s => !veh(s)), 9, 6, 11], [list.filter(s => veh(s) && !rear(s)), 11, 5, 13], [list.filter(q => rear(q) && !q.def.stores), 12, 5, 14], [list.filter(q => rear(q) && q.def.stores), 12, 5, 26]]) { // trucks stay out of it: teams walk back to them
        part.sort((p, q) => across(p) - across(q)); const rows = Math.ceil(part.length / most), front = offset.size > 0;
        for (let r = 0; r < rows; r++) {
          const row = part.filter((_, i) => i % rows === r); if (front || r) deep += room;
          row.forEach((s, i) => { const k = (i - (row.length - 1) / 2) * gap; offset.set(s.id, { x: Math.cos(a) * k - Math.cos(way) * deep, y: Math.sin(a) * k - Math.sin(way) * deep }); });
        }
      }
    }
    for (const sq of list) {
      const o = offset.get(sq.id), tx = clamp((Number.isFinite(x) ? x : sq.x) + (o ? o.x : 0), 0.6, this.map.w - 0.6), ty = clamp((Number.isFinite(y) ? y : sq.y) + (o ? o.y : 0), 0.6, this.map.h - 0.6);
      const order = { type, by, x: tx, y: ty, contactId: contact ? contact.id : null, facing, path: null, goCode, issuedAt: this.time }; if (hull) order.hull = hull; if (o) order.line = true; // a place of his own beside the others, that nobody pointed at
      const last = sq.queue.length ? sq.queue[sq.queue.length - 1] : sq.order;
      if (cmd.queue && (!sq.order.done || sq.waiting) && !(sq.settled && !sq.waiting)) {
        if (by !== 'ai') this._sketch(sq, order, last);
        sq.queue.push(order);
      } else if (hull && this.phase === 'live' && helpless(this, sq, order)) continue; // they say so, and go on with what they were told before
      else { sq.queue.length = 0; this.startOrder(sq, order, by); }
      if (by !== 'ai') { updateStatus(this, sq); if (sq.note) this._noted(sq); } // the panel should not lag behind the click
    }
    return OK;
  }
  // Is this a fire order at armour? As far as this side knows: the report says so, or it stands there for all to see.
  _hullAt(side, contact, x, y) {
    if (contact) return contact.kind === 'tank' || contact.kind === 'vehicle' ? contact.kind : null;
    for (const id of this.visible[side]) { const v = this.vehicle(id); if (v && crewed(v) && dist(v.x, v.y, x, y) < 3.5) return v.type === 'tank' ? 'tank' : 'vehicle'; }
    let near = null, bd = 10; for (const c of this.sides[side].contacts) { const d = dist(c.x, c.y, x, y); if (d < bd) { bd = d; near = c; } } // a click just beside the mark
    return near && (near.kind === 'tank' || near.kind === 'vehicle') ? near.kind : null;
  }
  // Only a line on the plan: the real route is worked out when the squad sets off.
  _sketch(sq, o, from) {
    if (!GOING.has(o.type) && o.type !== 'defend' && o.type !== 'ambush') return;
    const at = from && !from.done ? from : sq, veh = sq.kind === 'vehicle' && !sq.dismounted;
    const to = nearestOpen(this.map, o.x, o.y, veh ? 'veh' : 'inf', 14) || o;
    const way = findPath(this.map, at.x, at.y, to.x, to.y, { mode: veh ? 'veh' : 'inf', ...(veh ? { width: sq.def.vehicle.wid } : {}) });
    o.path = way ? way.map(p => ({ x: p.x, y: p.y })) : null;
  }

  startOrder(sq, order, by = 'ai') {
    // The lieutenant does not send anybody back out into the shells. His order waits until they stop.
    const hide = by === 'ai' && order.type !== 'retreat' && sq.task && sq.task.kind === 'shelter' ? sq.task : null;
    if (sq.lair && !(order.by && order.by !== 'ai' && (order.type === 'fire' || order.type === 'smoke'))) sq.lair = false; // see staysHid() in movement.js. Shooting is done from where they are
    this._keepPost(sq, order); sq.order = order; order.startedAt = this.time; sq.waiting = !!order.goCode; sq.settled = false; sq.sprung = false; sq.rockets = 0; sq.shells = 0; sq.noShot = false; sq.gaveUp = false; sq.note = null; sq.task = null;
    if (sq.inContact) sq.contactSince = this.time; // under fire half of the team goes first, and that is now
    sq.almostAt = 0; sq.refuseUntil = 0; sq.delayUntil = 0; sq.needPlan = true;
    for (const id of sq.soldierIds) { const s = this.soldier(id); if (!s.dash) s.path = null; s.rejoin = false; }
    const v = sq.vehicleId && this.vehicle(sq.vehicleId); if (v) { v.path = null; v.advance = null; v.final = null; v.give = null; }
    if (hide) { hide.spots = null; sq.task = hide; sq.needPlan = false; return; }
    if (this.phase === 'deploy' || sq.waiting) { if (by !== 'ai') this._sketch(sq, order, null); return; }
    if (order.type === 'retreat') return;
    if (order.hull && helpless(this, sq, order)) { sq.needPlan = false; this.finishOrder(sq); return; }
    // The player wants to see the route now; the AI can wait a tick or two, which spreads the work.
    if (!this.nerve(sq, order) || by === 'ai') return;
    if (planOrder(this, sq) && !sq.noShot) this._acknowledge(sq, order);
  }
  _acknowledge(sq, o) {
    if (sq.morale < SHAKEN_BELOW + 4) return;
    const place = placeName(this, o.x, o.y), at = { x: o.x, y: o.y, every: 9 }, away = dist(sq.x, sq.y, o.x, o.y), S = this.sides[sq.side];
    if (sq.pinned && GOING.has(o.type)) { const why = describeCause(this, sq, 'fire'); this.radio(sq, 'stuck', [`cannot move yet, ${why}`, `we go as soon as we can, ${why}`], 'warn', { every: 9, force: true }); return; }
    if (this.time < S.nextAck) return; S.nextAck = this.time + 14; // one voice is enough to know that they heard you
    if (o.type === 'fire' && o.hull && sq.def.role !== 'mortar' && !sq.task) this.radio(sq, 'ack', [`watching for that ${o.hull} near ${place}`, `we fire as soon as the ${o.hull} shows itself`], 'info', at);
    else if (o.type === 'fire' && sq.def.drone) this.radio(sq, 'ack', [`sending the drone to ${place}`], 'info', at);
    else if (o.type === 'fire' && sq.def.role !== 'mortar' && !sq.task) this.radio(sq, 'ack', [`engaging ${place}`, `putting fire on ${place}`], 'info', at);
    if (o.type === 'move' && away > 12) this.radio(sq, 'ack', [`moving to ${place}`, `on our way to ${place}`, `copy, ${place}`], 'info', at);
    else if (o.type === 'fast' && away > 12) this.radio(sq, 'ack', [`running for ${place}`, `going fast, ${place}`], 'info', at);
    else if (o.type === 'sneak') this.radio(sq, 'ack', ['going quiet', `crawling up to ${place}`], 'info', at);
    else if (o.type === 'defend') this.radio(sq, 'ack', [`taking up positions near ${place}`, 'digging in here'], 'info', at);
    else if (o.type === 'ambush') this.radio(sq, 'ack', ['going to ground, holding fire', `we will wait for them near ${place}`], 'info', at);
  }
  _sendHome(sq) {
    const v = sq.vehicleId && !sq.dismounted ? this.vehicle(sq.vehicleId) : null;
    if (v && (v.state === 'immobile' || v.leaveTries++ > 1)) abandon(this, v, sq, v.lamedBy || { x: v.x + 1, y: v.y, weapon: null }); // the crew walks
    this.orderRetreat(sq, 'withdraw');
  }
  // A way out can come to nothing: blocked, bailed out, or left behind. As long as the force is leaving, they try again. On foot in front of a wall not at once: that only looks as if they were on their way.
  _stepWithdraw() {
    for (const side of SIDES) if (this.sides[side].withdrawing) for (const sq of this.squadsOf(side)) if (sq.active && sq.order.type !== 'retreat' && (this.time - sq.shutAt > 10 || (sq.vehicleId && !sq.dismounted))) this._sendHome(sq);
  }
  // Do they have the nerve? Sets a delay or a refusal, and returns true when they go right away or soon.
  nerve(sq, o) {
    const fear = clamp((SHAKEN_BELOW + 10 - sq.morale) / 30, 0, 1) + (sq.pinned ? 0.2 : 0); if (fear <= 0.04) return true;
    const t = sq.threat, toward = GOING.has(o.type) && t && t.real && dist(o.x, o.y, t.x, t.y) < dist(sq.x, sq.y, t.x, t.y) - 4;
    // A refusal belongs to the men, not to the order: the same order again, or after a cancel, gets the same answer.
    const B = sq.balk, now = this.time, still = B.until > now; if (now - B.until > 20) B.count = 0;
    if (toward && (still || (B.count < 3 && this.rng.chance(Math.min(0.8, fear * 0.75))))) {
      if (!still) { B.count++; B.until = now + this.rng.range(7, 12); }
      sq.refuseUntil = B.until; sq.needPlan = true;
      const why = describeCause(this, sq, 'nerve');
      this.radio(sq, 'refuse', [`we are not going out there, ${why}`, `negative, ${why}`, `no, not now, ${why}`], 'bad', { every: 6, force: true });
      return false;
    }
    if (toward) B.count = 0;
    if (!GOING.has(o.type) || fear < 0.22) return true;
    sq.delayUntil = this.time + 0.8 + fear * this.rng.range(1.5, 5); sq.needPlan = true;
    if (fear > 0.3) this.radio(sq, 'slow', ['give us a moment', 'wait, we need a minute here', 'going, but not yet'], 'warn', { every: 15 });
    return true;
  }
  // Shooting is done from a post. Who was told to defend or lie in wait goes back to doing that when a fire order ends.
  _keepPost(sq, next) {
    const o = sq.order;
    if (next.type !== 'fire' && next.type !== 'smoke') sq.post = null;
    else if (sq.settled && !sq.waiting && (o.type === 'defend' || o.type === 'ambush')) sq.post = { order: o, spots: (sq.task && sq.task.spots) || this._spots(sq), told: !!sq.told }; // task: they may be hiding from shells just now
  }
  _spots(sq) { return Object.fromEntries(menOf(this, sq).map(s => [s.id, { x: s.x, y: s.y }])); }
  // Everybody to his own spot again. Who still stands on it does not move.
  _toPost(sq, spots) {
    let away = false; sq.strayed = null;
    for (const s of menOf(this, sq)) {
      const at = spots[s.id]; if (s.crew) continue; if (s.dash && sq.inContact) { sq.strayed = { order: sq.order, spots }; continue; } // who is running for better cover under fire keeps that, and comes back when it is over
      s.dash = false; s.keep = false; s.rejoin = false; s.path = null; s.goal = { x: s.x, y: s.y }; if (!at || dist(s.x, s.y, at.x, at.y) < 0.8 || !this.map.walkable(at.x, at.y)) continue;
      const way = clearWalk(this.map, s.x, s.y, at.x, at.y) ? [{ x: at.x, y: at.y }] : findPath(this.map, s.x, s.y, at.x, at.y, { mode: 'inf', maxNodes: 4000 });
      if (way && way.length) { s.path = way; s.pi = 0; s.startAt = this.time; s.goal = { x: at.x, y: at.y }; away = true; }
    }
    return away;
  }
  finishOrder(sq) {
    sq.task = null; sq.note = null;
    if (sq.queue.length) { this.startOrder(sq, sq.queue.shift()); return; }
    const post = sq.post; sq.post = null;
    if (post && !sq.broken) {
      sq.order = post.order; sq.order.done = false; delete sq.order.lying; sq.order.startedAt = this.time; sq.waiting = false; sq.needPlan = false; sq.sprung = false; sq.noShot = false; sq.almostAt = 0; sq.told = post.told;
      const v = sq.vehicleId && !sq.dismounted ? this.vehicle(sq.vehicleId) : null;
      sq.needPlan = !!v && dist(v.x, v.y, sq.order.x, sq.order.y) > 4; sq.settled = v ? !sq.needPlan : !this._toPost(sq, post.spots); return;
    }
    sq.order = { type: 'hold', x: sq.x, y: sq.y, facing: sq.order.facing ?? null, contactId: null, path: null, goCode: null, issuedAt: this.time, startedAt: this.time, done: true };
    sq.waiting = false; sq.settled = true; sq.needPlan = false;
  }
  // What a team is waiting for, added to a status line that would only say that it is ready, or pinned.
  _noted(sq) {
    const s = sq.status; if (!sq.active || s.text.endsWith(sq.note)) return;
    if (s.key === 'ready') sq.status = { key: 'ready', text: sq.note }; else if (s.key === 'pinned') sq.status = { key: 'pinned', text: `${s.text}. ${sq.note}` };
  }
  // Down where they are, and not a shot until somebody comes close or finds them. Nobody has to walk for it. down = false: free to fire again.
  lieLow(sq, down = true) {
    const o = sq.order; if (sq.def.stores || !sq.settled || (down ? o.type !== 'hold' : !o.low)) return;
    sq.order = { ...o, type: down ? 'ambush' : 'hold', x: sq.x, y: sq.y, facing: sq.facing, issuedAt: this.time, startedAt: this.time, done: !down, low: down }; sq.sprung = false; updateStatus(this, sq);
  }
  // Drop everything and stay put.
  holdHere(sq) {
    sq.queue.length = 0; sq.post = null; sq.task = null; sq.refuseUntil = 0; sq.delayUntil = 0;
    for (const id of sq.soldierIds) { const s = this.soldier(id); s.path = null; s.dash = false; s.rejoin = false; s.goal = { x: s.x, y: s.y }; }
    const v = sq.vehicleId && this.vehicle(sq.vehicleId); if (v) { v.path = null; v.advance = null; v.evade = null; v.unstick = null; v.final = null; v.give = null; }
    sq.order.facing = null; this.finishOrder(sq);
  }
  orderRetreat(sq, why) {
    const m = this.map, e = sq.edge, veh = sq.kind === 'vehicle' && !sq.dismounted; sq.queue.length = 0;
    let along = e === 'west' || e === 'east' ? sq.y : sq.x;
    if (veh) { // vehicles need a road, or at least a gap
      const outs = m.exits.filter(x => x.edge === e).sort((p, q) => Math.abs(p.pos - along) - Math.abs(q.pos - along)); if (outs.length) along = outs[0].pos;
    }
    let x = e === 'west' ? 0.8 : e === 'east' ? m.w - 0.8 : clamp(along, 1, m.w - 1), y = e === 'north' ? 0.8 : e === 'south' ? m.h - 0.8 : clamp(along, 1, m.h - 1);
    let at = null;
    if (why === 'broken' && !veh && dist(sq.x, sq.y, x, y) > 30) { at = this._refuge(sq); if (at) ({ x, y } = at); } // out of the fire first. Who can be calmed down there, comes back
    at = at || nearestOpen(m, x, y, veh ? 'veh' : 'inf', 14) || { x, y };
    this.startOrder(sq, { type: 'retreat', x: veh ? x : at.x, y: veh ? y : at.y, contactId: null, facing: null, path: null, goCode: null, issuedAt: this.time, why });
  }
  // Somewhere behind us with a roof or a wall, where nobody we know of can see us.
  _refuge(sq) {
    const m = this.map, S = this.sides[sq.side], a = EDGE_ANGLE[sq.edge] + Math.PI, bad = S.contacts.filter(c => c.confidence > 0.3); let best = null, bs = -Infinity;
    if (sq.cause && this.time - sq.cause.time < 30) bad.push(sq.cause);
    for (const deep of [36, 50, 66]) for (const turn of [0, -0.5, 0.5, -1, 1]) {
      const x = sq.x + Math.cos(a + turn) * deep, y = sq.y + Math.sin(a + turn) * deep; if (x < 7 || y < 7 || x > m.w - 7 || y > m.h - 7) continue;
      const at = nearestOpen(m, x, y, 'inf', 8); if (!at) continue;
      let v = m.coverScore(at.x, at.y) * 8 + (m.buildingAt(at.x, at.y) >= 0 ? 7 : 0) - Math.abs(turn) * 4 - deep * 0.06;
      for (const c of bad) { const d = dist(c.x, c.y, at.x, at.y); if (d < 40) v -= (40 - d) * 0.8; else if (d < 140 && m.los(c.x, c.y, at.x, at.y) > 0.1) v -= 8; }
      if (v > bs) { bs = v; best = at; }
    }
    return best;
  }
  enemyEdge(side) {
    const e = this.sides[other(side)].edge, m = this.map;
    return { x: e === 'west' ? 0 : e === 'east' ? m.w : m.w / 2, y: e === 'north' ? 0 : e === 'south' ? m.h : m.h / 2 };
  }

  _go(side, code, by) {
    if (this.phase !== 'live') return no('The battle has not begun');
    const list = this.squadsOf(side).filter(s => s.active && s.waiting && s.order.goCode === code);
    if (!list.length) return no(`No squad is waiting for go-code ${code}`);
    for (const sq of list) {
      sq.waiting = false; sq.order.startedAt = this.time; sq.needPlan = true;
      if (this.nerve(sq, sq.order) && by !== 'ai') planOrder(this, sq);
    }
    this.radio(list[0], 'go', ['go, go, go', 'moving now', 'that is the signal, go'], 'info', { every: 3, force: true });
    return OK;
  }

  // ---- Support from off the map ----------------------------------------------------------------------------

  // Seconds until this tube can be called, 0 when it can now, Infinity when it never can again. Before the battle every battery takes one target.
  _waits(side, t) { return t.missions <= 0 ? Infinity : t.kind === 'gunship' ? helicopterWaits(this, side, t) : Math.max(0, t.readyAt - this.time); }
  // How the guns of a side stand for one kind of call, for the keys and for both commanders. next: seconds until one more is ready, null when nothing is on its way.
  // tubes: one entry for each, state 'ready' | 'reload' | 'empty', part: how far the reload is, 0..1.
  battery(side, kind) {
    const S = this.sides[side], k = tubeOf(kind), out = { ready: 0, total: 0, missions: 0, max: 0, next: null, tubes: [] };
    for (const t of S.tubes) {
      if (t.kind !== k) continue; const wait = this._waits(side, t), dead = wait === Infinity, left = dead ? 0 : t.missions; out.total++; out.missions += left; out.max += t.max; if (!wait) out.ready++; else if (!dead && (out.next === null || wait < out.next)) out.next = wait;
      out.tubes.push({ id: t.id, name: t.name, place: t.place, territoryId: t.territoryId, missions: left, max: t.max, state: dead ? 'empty' : wait ? 'reload' : 'ready', wait: dead ? null : wait, part: dead ? 0 : wait ? clamp(1 - wait / Math.max(wait, t.reload || TUBES[k].reload || 1), 0, 1) : 1 });
    }
    if (out.ready) out.next = 0; return out;
  }
  // Why a side cannot call something, or null when there is somebody to do it.
  cannotCall(side, kind) {
    const S = this.sides[side], k = tubeOf(kind), B = this.battery(side, kind); if (B.ready) return null;
    if (!B.total) return { gun: 'No battery in range', rocket: 'No rocket battery in range', gunship: 'No helicopters in range', jet: 'No airfield of ours to fly from', eye: 'No battery in range and no airfield to send a drone' }[k] || 'Unknown support';
    const some = B.tubes.filter(t => t.state === 'reload'), n = some.length, all = n === 1 ? (B.total > 1 ? 'The last one with shells' : 'The battery') : n === 2 ? 'Both batteries' : `All ${n} batteries`, are = n === 1 ? 'is' : 'are', s = Math.max(1, Math.ceil(B.next || 0));
    if (k === 'gunship') {
      if (n) return this.aircraft.some(a => a.side === side && a.kind === 'gunship') || S.pendingSupport.some(p => p.kind === 'gunship') ? 'The helicopters are in the air already' : `The helicopters are refuelling, back in ${s} s`;
      const lost = S.tubes.filter(t => t.kind === k && S.airLost.includes(t.id)).length; if (lost) return lost === B.total ? 'Our helicopters were shot down' : 'The helicopters that are left cannot fly any more';
      return S.tubes.some(t => t.kind === k && t.missions > 0) ? 'The helicopters are too badly hit to fly again' : 'The helicopters have flown all their missions';
    }
    if (!n) return k === 'gun' ? 'Out of shells' : k === 'rocket' ? (B.total > 1 ? 'The rocket batteries have fired their salvoes' : 'The rocket battery has fired its salvo') : k === 'jet' ? 'No more aircraft in this battle' : 'No drones left';
    if (this.phase === 'deploy') return n === 1 ? `${all} has a target already` : `${all} have a target already`;
    return k === 'jet' ? `The next aircraft is ready in ${s} s` : k === 'eye' ? `The next drone is ready in ${s} s` : `${all} ${are} reloading, ${s} s`;
  }
  // A command team or a command vehicle talks to the guns: their fire comes sooner and falls closer together, as long as somebody there has a clear head.
  directed(side) { return this.squads.some(q => q.side === side && q.active && !q.broken && q.def.aura && (!q.vehicleId || q.dismounted || crewed(this.vehicle(q.vehicleId)))); }
  supportDelay(side, kind) { return SUPPORT[kind].delay - (kind === 'artillery' || kind === 'rockets' ? (this.directed(side) ? DIRECTED.sooner : 0) + (kind === 'artillery' ? this.sides[side].laid : 0) : 0); }
  // Is there anybody in this battle who does this for us, now or a while ago? A salvo that has been fired keeps its place in the list.
  hasSupport(side, kind) { return !!this.sides[side].offers[kind]; }
  airThreat(side) { return airThreat(this, side); }
  _offer(S) { for (const kind in SUPPORT) if (S.tubes.some(t => t.kind === SUPPORT[kind].tube)) S.offers[kind] = true; }
  // The world tells us when guns come within reach or leave, and when shells reach one of them.
  setFire(side, fire) {
    if (this.phase === 'over' || !SIDES.includes(side)) return no('The battle is over');
    const S = this.sides[side], count = k => S.tubes.filter(t => t.kind === k).length, had = count('gun'), rockets = count('rocket'), helis = count('gunship'), shells = S.support; S.fire = copy(fire); retube(S, S.fire); if (S.endless) fill(S); this._offer(S);
    S.support = missionsLeft(S); this.log.push({ tick: this.tick, side, by: 'world', cmd: { type: 'fire', fire: copy(fire) } }); if (this.phase !== 'live') return OK;
    const n = count('gun'), last = k => S.tubes.filter(t => t.kind === k).pop(); if (n !== had) this.net(side, 'guns', n > had ? [`the guns at ${last('gun').place} can reach us now`] : n ? ['one battery has moved off'] : ['our guns have moved off, no more artillery'], n > had ? 'good' : 'warn', null, 0);
    else if (S.support > shells && count('rocket') === rockets && count('gunship') === helis) this.net(side, 'shells', ['fresh shells have reached the guns'], 'good', null, 0);
    if (count('rocket') > rockets) this.net(side, 'rocketsin', [`the rockets at ${last('rocket').place} can reach us now`], 'good', null, 0);
    if (count('gunship') !== helis) this.net(side, 'helisin', count('gunship') > helis ? ['helicopters are standing by for us'] : ['our helicopters cannot come any more'], count('gunship') > helis ? 'good' : 'warn', null, 0);
    return OK;
  }
  // One battery, or with cmd.all every one that is ready: the same spot in the same seconds, a little wider for each of them.
  _callSupport(side, cmd) {
    const S = this.sides[side], K = SUPPORT[cmd.kind], early = this.phase === 'deploy';
    if (!K) return no('Unknown support'); const delay = this.supportDelay(side, cmd.kind);
    if (early && side !== this.attacker) return no('Support is available once the battle begins');
    if (early && !K.opening) return no(`${K.name} is available once the battle begins`);
    if (S.withdrawing) return no('The force is withdrawing');
    const why = this.cannotCall(side, cmd.kind); if (why) return no(why);
    if (!Number.isFinite(cmd.x) || !Number.isFinite(cmd.y) || !this.map.inside(cmd.x, cmd.y)) return no('Pick a spot on the battlefield');
    const free = S.tubes.filter(t => t.kind === K.tube && !this._waits(side, t)).sort(eagerly), list = cmd.all && K.all ? free : free.slice(0, 1), n = list.length;
    for (const t of list) { t.reload = reloadOf(t, cmd.kind); if (S.endless) continue; t.missions--; t.readyAt = this.time + t.reload; S.fired.push(t.id); } S.support = missionsLeft(S);
    const shells = K.tube === 'gun' || K.tube === 'rocket', one = (k, dx = 0, dy = 0) => ({ kind: cmd.kind, x: clamp(cmd.x + dx, 1, this.map.w - 1), y: clamp(cmd.y + dy, 1, this.map.h - 1), n: k.length, tubes: k.map(t => t.id), squadId: k[0].id, spread: spreadOf(k), ...(S.endless ? { free: true } : {}) });
    const calls = shells ? [one(list)] : list.map((t, i) => { const r = i ? APART * Math.ceil(i / 2) * (i % 2 ? 1 : -1) : 0, a = EDGE_ANGLE[S.edge] + Math.PI / 2; return one([t], Math.cos(a) * r, Math.sin(a) * r); }); // aircraft go in side by side
    const ours = cmd.by !== 'ai' && ['artillery', 'rockets', 'airstrike'].includes(cmd.kind) && friendsNear(this, side, cmd.x, cmd.y, K.r * (shells ? Math.max(1, calls[0].spread) : 1) + 8), beware = () => ours && this.net(side, 'close', [`our own men are close to ${placeName(this, cmd.x, cmd.y)}, get them out of there first`], 'warn', cmd, 4);
    if (early) { S.planned.push(...calls); beware(); return OK; }
    calls.forEach((p, i) => { S.pendingSupport.push({ ...p, eta: delay + i * 1.4 }); this.emit({ t: 'support', side, kind: p.kind, x: p.x, y: p.y, eta: delay + i * 1.4, n: p.n, from: p.tubes }); });
    const place = placeName(this, cmd.x, cmd.y), far = list.find(t => t.place && t.territoryId !== this.spec.territoryId), from = n > 1 ? `${n === 2 ? 'both batteries fire' : `${n} batteries fire`} on ${place}` : far ? `the guns at ${far.place} fire on ${place}` : S.fire ? `our battery fires on ${place}` : `artillery on ${place}`;
    this.net(side, 'call', [{ artillery: `${from}, ${delay} seconds`, smoke: `smoke screen for ${place}, ${delay} seconds`, recon: `drone on its way to ${place}`, airstrike: `${n > 1 ? `${n} aircraft` : 'aircraft'} inbound on ${place}, ${delay} seconds`, rockets: `${n > 1 ? `${n} rocket salvoes` : 'rocket salvo'} on ${place}, ${delay} seconds. Stay clear of it`, gunship: `helicopters are taking off for ${place}, ${delay} seconds` }[cmd.kind]], 'info', cmd, 0); beware();
    if (cmd.by !== 'ai' && (cmd.kind === 'gunship' || cmd.kind === 'airstrike') && this.airThreat(side)) this.net(side, 'flak', [`${this.airThreat(side)}. They may not come through`], 'warn', cmd, 20);
    return OK;
  }
  // Opening fire: planned before the battle. The missions are gone at once, and back when it is taken off the plan.
  _unplan(side, i) {
    const S = this.sides[side], p = S.planned[i]; if (this.phase !== 'deploy') return no('The shells are on their way'); if (!p) return no('Nothing planned there');
    S.planned.splice(i, 1); this._giveBack(S, p); return OK;
  }
  _giveBack(S, p) { // nobody fired after all
    if (!p.free) for (const id of p.tubes) { const t = S.tubes.find(k => k.id === id) || S.gone[id], i = S.fired.lastIndexOf(id); if (t) { t.missions = Math.min(t.max, t.missions + 1); t.readyAt = 0; } if (i >= 0) S.fired.splice(i, 1); } S.support = missionsLeft(S);
  }
  _openFire(side) {
    const S = this.sides[side], list = S.planned; S.planned = []; if (!list.length) return;
    list.forEach((p, i) => { const eta = Math.min(OPENING[1], OPENING[0] + i * 1.1 + this.rng.range(0, 0.8)); S.pendingSupport.push({ ...p, eta }); this.emit({ t: 'support', side, kind: p.kind, x: p.x, y: p.y, eta, opening: true, n: p.n, from: p.tubes }); });
    this.net(side, 'opening', ['opening fire is on its way, stay back until it stops', 'the guns open up, wait for it to stop'], 'info', list[0], 0);
  }
  _stepSupport(dt) {
    for (const side of SIDES) {
      const S = this.sides[side]; if (!S.pendingSupport.length) continue;
      for (const p of S.pendingSupport) {
        p.eta -= dt;
        if (p.kind === 'gunship') { const way = inbound(this, side, p); if (way === null) { this._giveBack(S, p); this.net(side, 'nohelis', ['the helicopters cannot come, they have lost their field'], 'warn', null, 0); } if (!way) p.eta = 0; continue; }
        if (p.kind === 'airstrike') inbound(this, side, p); // the jet itself. Without it no bomb, see shootDown() in air.js
        if (HEAVY_FIRE.has(p.kind)) { if (p.eta <= WARNING && !p.heard) { p.heard = true; this._warn(side, p); } if (p.eta <= ON_THE_WAY && !p.fired) { p.fired = true; this._deliver(side, p); } }
        else if (p.eta <= 1e-6) this._deliver(side, p);
      }
      S.pendingSupport = S.pendingSupport.filter(p => p.eta > 1e-6);
    }
    this._stepShelter();
    if (!this.strikes.length) return;
    for (const s of this.strikes) {
      if (s.at > this.time) continue; s.done = true;
      if (s.kind === 'smoke') addSmoke(this, s.x, s.y, 7, 60);
      else if (s.kind === 'bomb') explode(this, { x: s.x, y: s.y, r: 13, dmg: 320, pen: 320, supp: 90, kind: 'bomb', side: s.side, weapon: 'bomb' });
      else if (s.kind === 'rocket') explode(this, { x: s.x, y: s.y, r: WEAPONS.rocket_heavy.blast, dmg: WEAPONS.rocket_heavy.dmg, pen: WEAPONS.rocket_heavy.pen, supp: WEAPONS.rocket_heavy.supp, kind: 'salvo', side: s.side, weapon: 'rocket_heavy' });
      else explode(this, { x: s.x, y: s.y, r: 7.6, dmg: 125, pen: 45, supp: 50, kind: 'he', side: s.side, weapon: 'artillery' }); // three loads a battery instead of one: a load kills less than it did, and keeps as many heads down
    }
    this.strikes = this.strikes.filter(s => !s.done);
  }
  // Everybody on the field hears it coming, and nobody can tell exactly where it goes: the event gives a square of 16 m.
  _warn(side, p) {
    const m = this.map, mid = (v, end) => Math.min(end - GRID / 2, (Math.floor(v / GRID) + 0.5) * GRID), x = mid(p.x, m.w), y = mid(p.y, m.h);
    this.emit({ t: 'incoming', side, kind: p.kind, x, y, eta: p.eta, n: p.n || 1, vis: true });
    if (p.kind === 'artillery') {
      let a = this.rng.range(0, Math.PI * 2);
      for (let k = 0; k < (p.n || 1); k++) for (const r of RANGING) { this.strikes.push({ kind: 'he', side, x: clamp(p.x + Math.cos(a) * r.off, 0.5, m.w - 0.5), y: clamp(p.y + Math.sin(a) * r.off, 0.5, m.h - 0.5), at: this.time + r.after }); a += this.rng.range(1.6, 4.6); }
    }
    // Teams with nothing else on their hands do not wait to be told. Who fights stays where he is, and who lies in ambush does not give himself away.
    const wide = p.kind === 'rockets', at = { x, y }, until = this.time + p.eta + (p.kind === 'artillery' ? 9 : wide ? SALVO_TIME + 1 : 1.5), run = wide ? SUPPORT.rockets.r : RUN_FROM; // from a salvo nobody runs away. They get into the nearest cover
    this._scatter(at, run, until, wide, 'Taking cover from the shells');
    for (const who of SIDES) {
      const near = this.squadsOf(who).filter(q => q.active && !q.broken && dist(q.x, q.y, x, y) < (wide ? HEARD + 15 : HEARD)).sort((q, r) => dist(q.x, q.y, x, y) - dist(r.x, r.y, x, y))[0]; if (!near) continue;
      const place = placeName(this, x, y);
      if (who === side) { this.radio(near, 'incoming', [`our own fire is coming in on ${place}, heads down`, `friendly fire on its way to ${place}, stay low`], 'warn', { x, y, every: 3, force: true }); continue; }
      this.radio(near, 'incoming', p.kind === 'airstrike' ? [`aircraft overhead, get away from ${place}`, `air strike coming in on ${place}, get down`] : wide ? [`rockets coming in around ${place}, everybody into cover`, `rocket salvo, get down, all of you`] : [`incoming, get out of ${place}`, `shells coming in on ${place}, into cover`, `incoming near ${place}, get down`], 'bad', { x, y, every: 3, force: true });
    }
  }
  _scatter(at, r, until, wide, text, side = null) { // side: only theirs
    for (const q of this.squads) {
      if (!q.active || q.broken || q.pinned || q.task || (side && q.side !== side) || q.order.type === 'ambush' || q.order.type === 'retreat' || q.contactUntil > this.time || dist(q.x, q.y, at.x, at.y) > r || (q.kind === 'vehicle' && !q.dismounted)) continue;
      q.task = { kind: 'shelter', text, at, wide, go: this.time + this.rng.range(0.7, 1.6), until, ran: false, spots: q.settled ? this._spots(q) : null };
    }
  }
  _stepShelter() {
    for (const sq of this.squads) {
      const k = sq.strayed; if (k && this.tick % 10 === 0 && !sq.inContact && !sq.task) { if (k.order !== sq.order || sq.broken || !sq.active) sq.strayed = null; else if (sq.settled) sq.settled = !this._toPost(sq, k.spots) || !!sq.order.done; }
      const t = sq.task; if (!t || t.kind !== 'shelter' || !sq.active) continue;
      if (!t.ran) { if (this.time >= t.go) { t.ran = true; this._runForCover(sq, t); } continue; }
      if (this.time < t.until || (sq.pinned && this.time < t.until + 20)) continue;
      sq.task = null; // over. Back to the post, or on with the order
      if (t.spots && sq.settled) sq.settled = !this._toPost(sq, t.spots) || !!sq.order.done; else if (!sq.order.done) sq.needPlan = true;
    }
  }
  _runForCover(sq, t) {
    const m = this.map, S = this.sides[sq.side], seen = S.contacts.filter(c => c.confidence > 0.35 && !c.heard);
    const risk = t.wide ? (x, y) => (m.buildingAt(x, y) >= 0 ? 0.25 : 1 - m.coverScore(x, y) * 0.8) : (x, y) => Math.exp(-((x - t.at.x) ** 2 + (y - t.at.y) ** 2) / (2 * SPREAD * SPREAD)) * (m.buildingAt(x, y) >= 0 ? 0.55 : 1 - m.coverScore(x, y) * 0.4);
    const here = risk(sq.x, sq.y); let best = null, bs = here * 60 + 4;
    for (const far of [9, 14, 19, 24]) for (let k = 0; k < 14; k++) {
      const a = k * Math.PI / 7 + far, at = nearestOpen(m, sq.x + Math.cos(a) * far, sq.y + Math.sin(a) * far, 'inf', 3); if (!at) continue;
      let v = risk(at.x, at.y) * 60 + (clearWalk(m, sq.x, sq.y, at.x, at.y) ? far : far * 1.6 + 5) * 0.55 - (m.buildingAt(at.x, at.y) >= 0 ? 6 : m.coverScore(at.x, at.y) * 7);
      for (const c of seen) if (dist(c.x, c.y, at.x, at.y) < 110 && m.los(c.x, c.y, at.x, at.y) > 0.15) { v += 8; break; }
      if (v < bs) { bs = v; best = at; }
    }
    const men = menOf(this, sq).filter(s => !s.crew && s.state === 'ok'); for (const s of men) { s.path = null; s.goal = { x: s.x, y: s.y }; s.rejoin = false; }
    if (!best) { t.text = t.text.replace('Taking cover from', 'Heads down,'); return; } // this is as good a place as any
    const spots = pickSpots(this, sq, best.x, best.y, men.length, { radius: 6, threat: t.at });
    men.forEach((s, i) => {
      const p = spots[i], way = clearWalk(m, s.x, s.y, p.x, p.y) ? [{ x: p.x, y: p.y }] : findPath(m, s.x, s.y, p.x, p.y, { mode: 'inf', maxNodes: 4000 });
      if (way && way.length) { s.path = way; s.pi = 0; s.dash = true; s.keep = false; s.crawl = false; s.goal = { x: p.x, y: p.y }; }
    });
  }
  _deliver(side, p) {
    const rng = this.rng, m = this.map, land = this.time + Math.max(0, p.eta), at = (x, y) => ({ x: clamp(x, 0.5, m.w - 0.5), y: clamp(y, 0.5, m.h - 0.5) });
    const close = (this.directed(side) ? DIRECTED.spread : 1) * (p.spread || 1), n = p.n || 1;
    if (p.kind === 'artillery') for (let i = 0; i < (10 - RANGING.length) * n; i++) this.strikes.push({ kind: 'he', side, ...at(p.x + rng.gauss(0, SHELLS_WIDE * close), p.y + rng.gauss(0, SHELLS_WIDE * close)), at: land + Math.floor(i / n) * 0.9 + rng.range(0, 0.7) });
    else if (p.kind === 'rockets') for (let i = 0; i < SALVO * n; i++) { const a = rng.range(0, Math.PI * 2), r = SUPPORT.rockets.r * close * rng.next() ** 0.6; this.strikes.push({ kind: 'rocket', side, ...at(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r), at: land + (i + rng.next()) * SALVO_TIME / (SALVO * n) }); }
    else if (p.kind === 'airstrike') this.strikes.push({ kind: 'bomb', side, jet: p.jet || null, ...at(p.x + rng.gauss(0, 2.5), p.y + rng.gauss(0, 2.5)), at: land });
    else if (p.kind === 'recon') this.drones.push({ id: `d${this.nextId++}`, squadId: null, side, x: p.x, y: p.y, tx: p.x, ty: p.y, hp: 1, r: 45, until: this.time + 25 });
    else if (p.kind === 'smoke') { // a wall of 40 m across the line between our people and the spot, from one battery, however many squads and guns there are
      let x = 0, y = 0, k = 0; for (const s of this.squadsOf(side)) if (s.active) { x += s.x; y += s.y; k++; }
      const a = (k ? angleTo(x / k, y / k, p.x, p.y) : EDGE_ANGLE[this.sides[side].edge]) + Math.PI / 2;
      for (let i = 0; i < 6; i++) { const r = (i - 2.5) * 7; this.strikes.push({ kind: 'smoke', side, ...at(p.x + Math.cos(a) * r + rng.gauss(0, 0.8), p.y + Math.sin(a) * r + rng.gauss(0, 0.8)), at: this.time + rng.range(0, 1.2) }); }
    }
  }

  // ---- Drones: a team flies its own, support sends one for a while ---------------------------------------------

  _stepDrones(dt) {
    const now = this.time;
    for (const sq of this.squads) {
      if (!sq.def.drone || !sq.active) continue;
      const K = sq.kit; if (this.drones.some(d => d.squadId === sq.id)) continue;
      if (K.left <= 0 || now < K.readyAt || sq.broken || sq.pinned || !menOf(this, sq).some(s => s.state === 'ok' && !s.moving)) continue;
      this.drones.push({ id: `d${this.nextId++}`, squadId: sq.id, side: sq.side, x: sq.x, y: sq.y, tx: sq.x, ty: sq.y, hp: 1, r: 38, until: now + 170, nextGoal: 0 });
    }
    if (!this.drones.length) return;
    for (const d of this.drones) {
      const sq = d.squadId && this.squad(d.squadId);
      if (sq) {
        if (!sq.active || sq.broken) d.hp = 0;
        else if (now >= d.nextGoal) { d.nextGoal = now + 4; this._sendDrone(d, sq); }
        const gone = d.until - now < dist(d.x, d.y, sq.x, sq.y) / 9 + 1; if (gone) { d.tx = sq.x; d.ty = sq.y; d.nextGoal = Infinity; if (dist(d.x, d.y, sq.x, sq.y) < 2) d.landed = true; }
      }
      const a = angleTo(d.x, d.y, d.tx, d.ty), l = dist(d.x, d.y, d.tx, d.ty), k = Math.min(l, 9 * dt); d.x += Math.cos(a) * k; d.y += Math.sin(a) * k;
    }
    for (const d of this.drones) {
      const sq = d.squadId && this.squad(d.squadId);
      if (d.hp <= 0) {
        this.emit({ t: 'impact', x: d.x, y: d.y, vis: d.side === 'blue' || this.visAt(d.x, d.y) });
        if (sq && sq.active) { sq.kit.left--; sq.kit.readyAt = now + 40; this.radio(sq, 'dronedown', [`drone is down near ${placeName(this, d.x, d.y)}`, 'we lost the drone', sq.kit.left > 0 ? 'drone is gone, getting the spare one ready' : 'that was our last drone'], 'warn', { x: d.x, y: d.y, force: true }); }
      } else if (d.landed && sq) sq.kit.readyAt = now + 22; // new battery
    }
    this.drones = this.drones.filter(d => d.hp > 0 && !d.landed && d.until > now);
  }
  // Where to look: where we were told, the shakiest report in reach, or the next objective.
  _sendDrone(d, sq) {
    const o = sq.order, reach = 130; let x = NaN, y = NaN;
    if (o.type === 'fire' && !o.done) { x = o.x; y = o.y; }
    else {
      let best = 0;
      for (const c of this.sides[sq.side].contacts) { const l = dist(sq.x, sq.y, c.x, c.y); if (l > reach) continue; const v = (c.visible ? 0.4 : 1) * (0.4 + c.error / 25 + Math.min(1, (this.time - c.lastSeen) / 40)) / (1 + dist(d.x, d.y, c.x, c.y) / 80); if (v > best) { best = v; x = c.x; y = c.y; } }
      if (!best) for (const g of [...this.objectives].sort((p, q) => dist(sq.x, sq.y, p.x, p.y) - dist(sq.x, sq.y, q.x, q.y))) if (dist(sq.x, sq.y, g.x, g.y) < reach) { x = g.x; y = g.y; if (g.owner !== sq.side) break; }
      if (!Number.isFinite(x)) { const e = this.enemyEdge(sq.side), a = angleTo(sq.x, sq.y, e.x, e.y); x = sq.x + Math.cos(a) * 60; y = sq.y + Math.sin(a) * 60; }
    }
    const l = dist(sq.x, sq.y, x, y), k = Math.min(1, reach / Math.max(1, l)), a = this.time * 0.5; // never quite still
    d.tx = clamp(sq.x + (x - sq.x) * k + Math.cos(a) * 5, 1, this.map.w - 1); d.ty = clamp(sq.y + (y - sq.y) * k + Math.sin(a) * 5, 1, this.map.h - 1);
  }

  // ---- Objectives and the end ------------------------------------------------------------------------------------

  _holds(s, o, near = 0) { return s.state === 'ok' && !s.crew && dist(s.x, s.y, o.x, o.y) <= o.r + near; }
  _stepObjectives(dt) {
    for (const o of this.objectives) {
      // Men count, not teams, and a man with his head down holds nothing. So pinning a garrison and walking in is enough: the last one in the cellar does not have to be found.
      const here = { blue: 0, red: 0 }, men = { blue: 0, red: 0 }, who = { blue: null, red: null };
      for (const sq of this.squads) {
        if (!sq.active || sq.broken || dist(sq.x, sq.y, o.x, o.y) > o.r + 28) continue;
        const v = sq.vehicleId && !sq.dismounted ? this.vehicle(sq.vehicleId) : null;
        const n = v ? (crewed(v) && !sq.def.stores && dist(v.x, v.y, o.x, o.y) <= o.r ? VEHICLE_HOLDS : 0) : sq.soldierIds.filter(id => this._holds(this.soldier(id), o)).length;
        if (n) { here[sq.side]++; men[sq.side] += n; who[sq.side] = who[sq.side] || sq; }
      }
      const was = o.owner, side = men.blue && men.blue >= men.red * CLEARLY ? 'blue' : men.red && men.red >= men.blue * CLEARLY ? 'red' : null;
      if (side) {
        const dir = side === 'blue' ? 1 : -1; o.progress = clamp(o.progress + dir * dt * Math.min(0.17, 0.085 * (1 + 0.35 * (here[side] - 1))), -1, 1);
        if (o.progress * dir >= 1) o.owner = side; else if (o.owner && o.owner !== side && o.progress * dir >= 0) o.owner = null;
      } else if (!here.blue && !here.red && o.owner) { const full = o.owner === 'blue' ? 1 : -1; o.progress = clamp(o.progress + full * dt * 0.03, -1, 1); }
      if (o.owner === was) continue;
      this.emit({ t: 'objective', id: o.id, owner: o.owner });
      if (o.owner) {
        const sq = who[o.owner]; if (sq) this.radio(sq, 'taken', [`we hold ${o.name}`, `${o.name} is ours`, `${o.name} is secure`], 'good', { x: o.x, y: o.y, force: true, every: 2 });
        for (const id of sq ? sq.soldierIds : []) { const s = this.soldier(id); if (onField(s)) s.morale = Math.min(100, s.morale + 6); }
      }
      if (was) this.net(was, 'lost' + o.id, [`we have lost ${o.name}`, `the enemy is in ${o.name}`], 'bad', o, 20);
    }
    const S = this.sides[this.attacker];
    if (this.objectives.length && this.objectives.every(o => o.owner === this.attacker)) S.holdTimer = Math.min(HOLD_TIME, S.holdTimer + dt); else S.holdTimer = 0;
  }

  // What a squad is worth in the count of who is still in the fight. A tank is dear, but losing it is not losing half the army.
  _worth(roster) {
    const def = UNIT_TYPES[roster.type], full = def.kind === 'vehicle' ? def.vehicle.crew : def.men.length, men = roster.soldiers.filter(s => s.status !== 'dead').length / full;
    return weigh(def) * (def.kind === 'vehicle' ? 0.4 * men + 0.6 * (roster.vehicle ? roster.vehicle.hp : 1) : men);
  }
  // Somebody of the other side falls in plain sight of this one.
  _sawFall(side, sq, vehicle = false) {
    const S = this.sides[side].saw, crew = sq.kind === 'vehicle' && !sq.dismounted; if (vehicle) S.vehicles++; else S.men++;
    S.worth += weigh(sq.def) * (vehicle ? 0.6 : (crew ? 0.4 : sq.kind === 'vehicle' ? 0.12 : 1) / Math.max(1, sq.soldierIds.length));
  }
  _strength(sq) {
    if (!sq.active) return 0;
    const men = menOf(this, sq), v = sq.vehicleId && !sq.dismounted ? this.vehicle(sq.vehicleId) : null, shaky = sq.broken ? 0.35 : 1;
    if (sq.kind === 'vehicle' && !v) return weigh(sq.def) * 0.12 * shaky * men.length / sq.soldierIds.length;
    if (v) return weigh(sq.def) * shaky * (0.4 * men.length / sq.soldierIds.length + 0.6 * v.hp / v.maxHp) * (v.state === 'immobile' ? 0.7 : 1);
    return weigh(sq.def) * shaky * men.length / sq.def.men.length;
  }
  // What this side can still put into the fight, whoever waits for room included.
  strengthLeft(side) {
    let left = 0; for (const sq of this.squads) if (sq.side === side && sq.active) left += this._strength(sq); for (const r of this.sides[side].reserves) left += this._worth(r.roster); return left;
  }
  _forceTarget(side) {
    const S = this.sides[side]; if (!S.committed) return 100;
    const left = this.strengthLeft(side); let mood = 0, n = 0;
    for (const sq of this.squads) if (sq.side === side && sq.active) { mood += sq.morale; n++; }
    const spirit = n ? clamp(mood / n / 62, 0, 1) : 0.6; let t = 100 * clamp((left / S.committed - 0.22) / 0.78, 0, 1) * (0.55 + 0.45 * spirit);
    // Ground won lifts the whole attack. What lost ground does to a defender is up to his men, see stepSquad in morale.js.
    if (side === this.attacker && this.objectives.length) t += 7 * this.objectives.filter(o => o.owner === side).length;
    const staff = this.squads.filter(q => q.side === side && q.def.aura && (!q.active || q.dismounted)); if (staff.length) t -= staff.some(q => q.def.kind === 'vehicle') ? 9 : 6; // the command team is gone
    return clamp(t, 0, 100);
  }
  // What is left of the shelling before the battle, in morale a team cannot get back yet.
  shock(side) { const k = this.sides[side].shaken; return k ? SHOCK_BASE * k * Math.max(0, 1 - this.time / SHOCK_FADES) : 0; }
  _stepForce(dt) {
    for (const side of SIDES) {
      const S = this.sides[side], t = this._forceTarget(side), d = t - S.forceMorale; S.forceMorale = clamp(S.forceMorale + clamp(d, -4 * dt, 1.5 * dt), 0, 100);
      if (S.forceMorale < 35 && !S.warned && !S.withdrawing) { S.warned = true; this.net(side, 'failing', ['we cannot take much more of this', 'the whole force is close to breaking'], 'bad'); }
    }
  }

  _checkEnd() {
    const alive = {}, coming = {};
    for (const side of SIDES) { const S = this.sides[side]; alive[side] = this.squads.some(q => q.side === side && q.active && !(q.def.stores && !q.dismounted)); coming[side] = !S.withdrawing && S.reserves.length > 0; } // trucks alone do not fight on
    const A = this.attacker, D = this.defender, finished = side => !alive[side] && !coming[side];
    // The defender keeps the ground when both sides fall apart in the same moment.
    for (const side of [A, D]) {
      const S = this.sides[side];
      if (S.withdrawing && (!alive[side] || this.time - S.withdrawAt > WITHDRAW_LIMIT * this.map.w / SMALL.w || this._gotAway(side))) return this._finish(other(side), 'withdraw');
      if (finished(side)) return this._finish(other(side), side === D && this._lastPlace() ? 'objectives' : this.squads.some(q => q.side === side && q.soldierIds.some(id => this.soldier(id).state === 'gone')) ? 'collapse' : 'destroyed');
      if (S.withdrawing || S.forceMorale > COLLAPSE_AT || this.time <= 15) { S.beatenAt = null; continue; }
      S.beatenAt ??= this.time;
      // The last place is fought out. Nobody gives up the field while the enemy is storming it, or while he holds everything and his clock runs.
      if (!(side === D && (this._lastPlace() || (this.time - S.beatenAt < LAST_STAND && this._lastPlace(true))))) return this._finish(other(side), 'collapse');
    }
    if (this.sides[A].holdTimer >= HOLD_TIME - 1e-6) return this._finish(A, 'objectives');
    if (this.time >= this.timeLimit) return this._finish(D, 'time');
  }

  // Whoever chases them keeps the battle going. contactUntil runs about 4 s on after the last round.
  _gotAway(side) {
    let since = this.sides[side].withdrawAt; for (const q of this.squads) if (q.side === side && q.active) since = Math.max(since, q.contactUntil - 4);
    return this.time - since >= LEFT_ALONE;
  }
  // Does the attacker own every objective? With `soon`: or all but one, and is he inside that one or at its door?
  _lastPlace(soon = false) {
    const left = this.objectives.filter(o => o.owner !== this.attacker); if (!this.objectives.length || left.length > (soon ? 1 : 0)) return false;
    return !left.length || this.soldiers.some(s => s.side === this.attacker && this._holds(s, left[0], AT_THE_DOOR));
  }

  _finish(winner, reason) {
    if (this.result) return;
    const survivors = { blue: [], red: [] }, lost = { blue: [], red: [] };
    for (const side of SIDES) {
      const S = this.sides[side]; Object.assign(this.stats[side], { killed: 0, wounded: 0, captured: 0 }); // counted again from the lists
      for (const sq of this.squads) if (sq.side === side) { const r = this._home(sq, winner); (r.soldiers.some(s => s.status !== 'dead') ? survivors : lost)[side].push(r); }
      for (const r of [...S.reserves.map(q => q.roster), ...S.unfit]) if (r.soldiers.some(s => s.status !== 'dead')) survivors[side].push(copy(r));
    }
    this.phase = 'over'; this.projectiles = []; this.drones = []; this.aircraft = [];
    this.result = { winner, reason, duration: this.time, territoryId: this.spec.territoryId, survivors, lost, fireLosses: [...this.fireLosses], fired: { ...firedBy(this.sides.blue), ...firedBy(this.sides.red) }, stats: copy(this.stats) };
    const loser = other(winner);
    this.net(winner, 'end', [{ objectives: 'all objectives are ours, the field is won', collapse: 'they are falling back everywhere, the field is ours', withdraw: 'they are gone, the field is ours', time: 'they have given up the attack, we hold', destroyed: 'nobody left to fight, the field is ours' }[reason]], 'good', null, 0);
    this.net(loser, 'end', [{ objectives: 'we have lost the ground, everyone out', collapse: 'we cannot hold, everyone out', withdraw: 'we are out, the field is theirs', time: 'we ran out of time, the attack is over', destroyed: 'no answer from any team' }[reason]], 'bad', null, 0);
    this.emit({ t: 'over', result: this.result });
  }
  // The roster after the battle: who fell, who learned something. The numbers in the result are those of the lists of names:
  // a man who died of his wounds was killed, and one who was left behind is captured.
  _home(sq, winner) {
    const r = copy(sq.roster), won = winner === sq.side, st = this.stats[sq.side], veh = sq.vehicleId && this.vehicle(sq.vehicleId);
    for (const m of r.soldiers) {
      if (m.status === 'dead') continue;
      const s = this.soldier(sq.men[m.id]); if (!s) continue;
      let status = s.health < WOUNDED_BELOW ? 'wounded' : 'ok'; const was = m.status;
      if (s.state === 'dead') status = 'dead';
      else if (s.state === 'down') { // the winner can look after his wounded, the loser has to leave some behind
        status = this.rng.chance(won ? 0.93 : 0.6) ? 'wounded' : 'dead';
        if (status === 'dead' && !won) m.captured = true;
      } else if (s.state === 'surrendered' && !won) { status = 'dead'; m.captured = true; }
      if (status === 'dead') st[m.captured ? 'captured' : 'killed']++; else if (status === 'wounded' && (was !== 'wounded' || s.state === 'down')) st.wounded++;
      m.status = status; m.kills += s.kills; m.battles++;
      m.xp = clamp(m.xp + (0.07 + Math.min(4, s.kills) * 0.03 + (won ? 0.03 : 0)) * (1 - m.xp * 0.6) * clamp(this.time / 120, 0.3, 1), 0, 1);
      m.rank = Math.max(m.rank, m.xp > 0.6 ? 2 : m.xp > 0.35 ? 1 : 0);
    }
    const left = r.soldiers.filter(m => m.status !== 'dead'); // somebody has to lead them
    if (left.length && !left.some(m => m.rank >= 3)) left.sort((p, q) => q.rank - p.rank || q.xp - p.xp || (p.id < q.id ? -1 : 1))[0].rank = 3;
    r.battles = (r.battles || 0) + 1; r.kills = (r.kills || 0) + sq.kills;
    if (r.vehicle && veh) {
      const saved = veh.gone || won || veh.state === 'ok', gone = veh.state === 'destroyed' || !saved; // a wreck, or left behind for the winner
      r.vehicle = { hp: gone ? 0 : clamp(veh.hp / veh.maxHp, 0.02, 1), immobile: !gone && veh.state !== 'ok' };
    }
    if (sq.stores) r.stores = r.vehicle && r.vehicle.hp > 0 ? sq.stores.left / sq.stores.max : 0;
    return r;
  }

  // ---- Arrivals --------------------------------------------------------------------------------------------------------

  reinforce(side, rosterSquads, edge) {
    if (this.phase === 'over' || !SIDES.includes(side)) return no('The battle is over');
    const S = this.sides[side], list = (rosterSquads || []).map(copy), at = EDGE_ANGLE[edge] !== undefined ? edge : S.edge, fit = list.filter(r => this._fit(r));
    S.unfit.push(...list.filter(r => !this._fit(r)));
    if (list.length) this.log.push({ tick: this.tick, side, by: 'world', cmd: { type: 'reinforce', squads: copy(list), edge: at } }); // also when nobody can fight: they are on the list of who comes home
    if (!fit.length) return no('Nobody fit to fight'); const n = fit.length;
    for (const roster of fit) S.committed += this._worth(roster); this.sides[other(side)].saw.arrived++;
    if (this.phase === 'deploy') {
      const room = Math.max(0, this.maxFielded - this.squadsOf(side).length);
      for (const r of fit.splice(0, at === S.edge || (room && this._opens(side, at)) ? room : 0)) { const sq = this._field(r, side, at); this._settle(sq); sq.threat = threatFor(this, sq); }
    }
    // Fresh troops go before the reserves that have been waiting: they are on the road already.
    S.reserves.unshift(...fit.map(roster => ({ roster, edge: at, fresh: true }))); S.warned = false;
    this.emit({ t: 'reinforce', side, count: n, edge: at });
    if (this.phase === 'live') this.net(side, 'relief', [`${n === 1 ? 'one more team is' : `${n} more teams are`} coming in from the ${at}`, `friends arriving from the ${at}`], 'good', null, 0);
    return OK;
  }
  // A column that turns up before the attack begins starts at its own edge, unless the defender stands there already.
  _opens(side, edge) {
    if (side !== this.attacker) return false; const S = this.sides[side], z = this._zone(edge); if (S.zones.some(k => k.edge === edge)) return true;
    if (this.squadsOf(this.defender).some(q => away(z, q.x, q.y) < FLANK_LAND[2])) return false;
    S.zones.push({ edge, ...z }); this.fronts.push(edge); return true;
  }
  _stepArrivals() {
    if (this.tick % 10) return;
    for (const side of SIDES) {
      const S = this.sides[side]; if (!S.reserves.length || S.withdrawing || this.time < S.nextArrival) continue;
      if (this.squads.filter(q => q.side === side && q.active).length >= this.maxFielded) continue;
      const r = S.reserves.shift(), sq = this._field(r.roster, side, r.edge); S.nextArrival = this.time + (r.fresh ? 3 : 7);
      this._enter(sq, r.edge); sq.threat = threatFor(this, sq);
      this.radio(sq, 'arrive', [`coming in from the ${r.edge}`, `we are here, on the ${r.edge} side`, `reporting in, entering from the ${r.edge}`], 'good', { force: true });
    }
  }
  // On foot near the road, vehicles on it. Then straight on, to make room for the next.
  _enter(sq, edge) {
    const m = this.map, S = this.sides[sq.side], outs = m.exits.filter(e => e.edge === edge), veh = sq.kind === 'vehicle';
    const exit = outs.length ? this.rng.pick(outs.filter(e => !e.minor).length ? outs.filter(e => !e.minor) : outs) : null, zone = m.zones[edge] || S.zone;
    const along = clamp((exit ? exit.pos : edge === 'west' || edge === 'east' ? zone.y + zone.h / 2 : zone.x + zone.w / 2) + (veh ? 0 : this.rng.range(-9, 9)), 4, (edge === 'west' || edge === 'east' ? m.h : m.w) - 4);
    const point = deep => (edge === 'west' ? { x: deep, y: along } : edge === 'east' ? { x: m.w - deep, y: along } : edge === 'north' ? { x: along, y: deep } : { x: along, y: m.h - deep });
    const at = point(veh ? 4 : 2.5); this._stand(sq, at.x, at.y, EDGE_ANGLE[edge]);
    const p = point(24), to = nearestOpen(m, p.x + this.rng.range(-5, 5), p.y + this.rng.range(-5, 5), veh ? 'veh' : 'inf', 16) || p;
    this.startOrder(sq, { type: 'move', x: to.x, y: to.y, contactId: null, facing: EDGE_ANGLE[edge], path: null, goCode: null, issuedAt: this.time });
  }

  // ---- Making and placing squads -------------------------------------------------------------------------------------------

  // Where a squad comes in. Most of them say nothing: then by the main road of their side.
  _edgeOf(r, side) { return EDGE_ANGLE[r.edge] !== undefined ? r.edge : this.sides[side].edge; }
  _columns() {
    const { spec } = this, A = this.attacker, out = [(spec.entry && spec.entry[A]) || (A === 'blue' ? 'west' : 'east')];
    for (const r of shared(((spec.forces && spec.forces[A]) || []).filter(q => this._fit(q)), this.maxFielded).slice(0, this.maxFielded)) if (EDGE_ANGLE[r.edge] !== undefined && !out.includes(r.edge)) out.push(r.edge);
    return out;
  }
  // The ground this squad may start on. Task forces that come from different places start at different edges.
  zoneOf(sq) { const S = this.sides[sq.side]; return sq.side === this.defender || sq.edge === S.edge ? S.zone : S.zones.find(z => z.edge === sq.edge) || S.zone; }
  // Metres to the nearest place where the attacker starts.
  _off(x, y) { return Math.min(...this.fronts.map(e => away(this._zone(e), x, y))); }
  _fit(r) { return !!UNIT_TYPES[r.type] && !UNIT_TYPES[r.type].offMap && r.soldiers.some(s => s.status !== 'dead') && !(r.vehicle && r.vehicle.hp <= 0); }
  _zone(edge) {
    const m = this.map, z = m.zones && m.zones[edge], d = START_DEPTH; if (z) return edge === 'west' ? { x: 0, y: z.y, w: d, h: z.h } : edge === 'east' ? { x: m.w - d, y: z.y, w: d, h: z.h } : edge === 'north' ? { x: z.x, y: 0, w: z.w, h: d } : { x: z.x, y: m.h - d, w: z.w, h: d };
    return edge === 'west' ? { x: 0, y: 0, w: d, h: m.h } : edge === 'east' ? { x: m.w - d, y: 0, w: d, h: m.h } : edge === 'north' ? { x: 0, y: 0, w: m.w, h: d } : { x: 0, y: m.h - d, w: m.w, h: d };
  }
  // The defender owns the objectives, so he may stand on them. Nobody may start on top of the attacker.
  // zone: a rectangle, plus `spots`: circles round those of his places and field works that lie outside it (`works` on the last).
  _defended(edge) {
    const z = this._heldGround(edge), over = o => Math.max(z.x - o.x, z.y - o.y, o.x - z.x - z.w, o.y - z.y - z.h) + o.r, out = (this.map.objectives || []).map(o => ({ x: o.x, y: o.y, r: (o.r || 10) + ROUND_A_PLACE })).filter(o => over(o) > 3);
    const dug = this.map.works ? this.map.works.posts.filter(p => !inZone(z, p) && this._clear(p)).map(p => ({ x: p.x, y: p.y, r: IN_A_TRENCH, works: true })) : [];
    return { ...z, spots: [...out, ...dug.filter(p => !out.some(o => dist(o.x, o.y, p.x, p.y) < o.r - 2))] };
  }
  // The part of the zone around a point, as a rectangle, or null when nobody may be placed there.
  _within(z, x, y) {
    if (inZone(z, { x, y })) return z; const s = (z.spots || []).find(k => dist(k.x, k.y, x, y) <= k.r); if (!s) return null;
    const x0 = Math.max(1, s.x - s.r), y0 = Math.max(1, s.y - s.r); return { x: x0, y: y0, w: Math.min(this.map.w - 1, s.x + s.r) - x0, h: Math.min(this.map.h - 1, s.y + s.r) - y0 };
  }
  _heldGround(edge) {
    const m = this.map, z = this._zone(edge); if (!m.objectives || !m.objectives.length) return z;
    const from = this._zone(this.fronts[0]), wide = edge === 'west' || edge === 'east';
    // Deep enough to reach every objective that is not under the attacker's nose.
    let deep = wide ? m.w * HELD_DEPTH.x : m.h * HELD_DEPTH.y;
    for (const o of m.objectives) {
      if (Math.hypot(Math.max(from.x - o.x, 0, o.x - from.x - from.w), Math.max(from.y - o.y, 0, o.y - from.y - from.h)) < this.land + 6) continue;
      deep = Math.max(deep, (edge === 'west' ? o.x : edge === 'east' ? m.w - o.x : edge === 'north' ? o.y : m.h - o.y) + (o.r || 10) + 5);
    }
    deep = Math.round(Math.min(deep, (wide ? m.w : m.h) - 6));
    let x0 = edge === 'east' ? m.w - deep : 0, x1 = edge === 'west' ? deep : m.w, y0 = edge === 'south' ? m.h - deep : 0, y1 = edge === 'north' ? deep : m.h;
    if (from.y + from.h <= m.h / 2) y0 = Math.max(y0, from.y + from.h + this.land); else if (from.y >= m.h / 2) y1 = Math.min(y1, from.y - this.land);
    if (from.x + from.w <= m.w / 2) x0 = Math.max(x0, from.x + from.w + this.land); else if (from.x >= m.w / 2) x1 = Math.min(x1, from.x - this.land);
    let box = x1 - x0 < 30 || y1 - y0 < 30 ? z : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    // A second column from another side takes its own strip off, as long as something is left to stand on.
    for (const e of this.fronts.slice(1)) for (const gap of FLANK_LAND) {
      const A = this._zone(e), b = { x: e === 'west' ? Math.max(box.x, A.w + gap) : box.x, y: e === 'north' ? Math.max(box.y, A.h + gap) : box.y }; b.w = (e === 'east' ? Math.min(box.x + box.w, A.x - gap) : box.x + box.w) - b.x; b.h = (e === 'south' ? Math.min(box.y + box.h, A.y - gap) : box.y + box.h) - b.y;
      if (b.w >= 30 && b.h >= 30) { box = b; break; }
    }
    return box;
  }
  // Men may start in whatever they dug themselves, also ahead of the rest, as long as it is not under the attacker's nose.
  _clear(p) { return this._off(p.x, p.y) > WORKS_CLEAR; }
  _ownWorks(side, x, y) {
    const w = this.map.works; if (!w || side !== this.defender) return null;
    let best = null, bd = IN_A_TRENCH + 1e-6; for (const p of w.posts) { const d = dist(p.x, p.y, x, y); if (d < bd && this._clear(p)) { bd = d; best = p; } } return best;
  }
  _dugout(p) { return { x: p.x - 9, y: p.y - 9, w: 18, h: 18 }; }
  // His lieutenant has already put everybody where he wants them. The player can still move his own people around.
  _digIn(side) {
    const room = (x, y) => this._off(x, y);
    for (const p of this.commanders[side].deploy()) {
      const sq = this.squad(p.id), post = sq.kind !== 'vehicle' && this._ownWorks(side, p.x, p.y);
      if (post) { this._stand(sq, p.x, p.y, post.facing, this._dugout(post)); sq.order.type = p.order; sq.order.done = false; sq.settled = true; continue; }
      const own = this.sides[side].zone, z = (room(p.x, p.y) > IN_HIS_FACE * this.land / NO_MANS_LAND && this._within(own, p.x, p.y)) || own; let x = clamp(p.x, z.x + 2, z.x + z.w - 2), y = clamp(p.y, z.y + 2, z.y + z.h - 2); const far = dist(x, y, p.x, p.y) > 1;
      if (far && sq.kind !== 'vehicle') { // wait for the start behind something solid
        const at = findCover(this.map, x, y, { radius: 24, threat: { x: x + (p.x - x) * 4, y: y + (p.y - y) * 4 }, count: 8 }).find(c => c.x > z.x && c.y > z.y && c.x < z.x + z.w && c.y < z.y + z.h); if (at) ({ x, y } = at);
      }
      this._stand(sq, x, y, this._watch(side, x, y, p.facing ?? EDGE_ANGLE[this.sides[side].edge]), z);
      if (far) { sq.order.type = 'defend'; sq.order.done = false; sq.settled = true; this.commanders[side].last[p.id] = undefined; } // his post is further out, he goes there when it starts
      else { sq.order.type = p.order; sq.order.done = false; sq.settled = true; }
    }
    const foe = other(side); this.commanders[foe].learn(this.commanders[side]);
    for (const e of this.fronts) { // every column in its own strip
      const list = this.squadsOf(foe).filter(q => q.edge === e), zone = list.length && this.zoneOf(list[0]); if (!zone) continue;
      for (const p of this.commanders[foe].formUp(zone, list)) this._stand(this.squad(p.id), p.x, p.y, EDGE_ANGLE[e], zone);
    }
  }
  // Nobody starts looking away from the enemy. A facing that is well off both the straight line to his side of the map
  // and the nearest way he can come is turned to that way.
  _watch(side, x, y, facing) {
    const m = this.map, e = this.sides[other(side)].edge, to = this.enemyEdge(side), off = a => Math.abs(angleDiff(facing, a)); if (off(angleTo(x, y, to.x, to.y)) < WATCH) return facing;
    const roads = m.exits.filter(k => k.edge === e && !k.minor), from = roads.length ? roads.map(k => (e === 'west' || e === 'east' ? { x: to.x, y: k.pos } : { x: k.pos, y: to.y })) : [to]; let best = null, near = Infinity;
    let known = waysIn.get(this); if (!known || known.version !== m.version || known.side !== side) waysIn.set(this, known = { version: m.version, side, ways: from.flatMap(s => this.objectives.map(o => {
      const way = [s]; for (const w of findPath(m, s.x, s.y, o.x, o.y, { mode: 'inf' }) || []) { const p = way[way.length - 1], n = Math.ceil(dist(p.x, p.y, w.x, w.y) / 4); for (let i = 1; i <= n; i++) way.push({ x: p.x + (w.x - p.x) * i / n, y: p.y + (w.y - p.y) * i / n }); } return way;
    })) });
    for (const way of known.ways) {
      let k = 0, d = Infinity; way.forEach((p, i) => { const l = dist(p.x, p.y, x, y); if (l < d) { d = l; k = i; } });
      while (k > 0 && dist(way[k].x, way[k].y, x, y) < 45) k--; // where he appears, not where he passes
      if (d < near) { near = d; best = angleTo(x, y, way[k].x, way[k].y); }
    }
    if (best === null || near > 60) { const s = from.reduce((p, q) => (dist(q.x, q.y, x, y) < dist(p.x, p.y, x, y) ? q : p)); best = angleTo(x, y, s.x, s.y); } // no way leads past him, so he looks to where they come in
    return off(best) < WATCH ? facing : best;
  }
  // 1, 2, 3 in order of arrival, for the keys and the list. When every place has been taken a newcomer takes over the number of a team that is gone.
  _number(side) {
    const mine = this.squadsOf(side), next = mine.length ? Math.max(...mine.map(q => q.number)) + 1 : 1; if (next <= this.maxFielded) return next;
    for (let n = 1; n <= this.maxFielded; n++) if (!mine.some(q => q.active && q.number === n)) return n;
    return next;
  }
  _free(table, id) { let k = id, n = 2; while (table[k]) k = `${id}_${n++}`; return k; }

  _field(roster, side, edge = side === this.attacker ? this._edgeOf(roster, side) : this.sides[side].edge) { // edge: where they came in, and where they go home
    const def = UNIT_TYPES[roster.type], S = this.sides[side], rng = this.rng, supply = roster.supply ?? S.supply, kits = roster.kits || [], veh = def.kind === 'vehicle';
    const id = this._free(this.index.squads, roster.id), people = roster.soldiers.filter(s => s.status !== 'dead');
    const sq = {
      id, number: this._number(side), rosterId: roster.id, roster, side, owner: roster.owner || (side === 'blue' ? 'p1' : 'ai'), edge, groupId: roster.groupId ?? null, type: roster.type, def, kind: def.kind, name: roster.name, soldierIds: [], vehicleId: null, leaderId: null, men: {}, x: 0, y: 0, facing: 0, size: 0,
      order: { type: 'hold', x: 0, y: 0, contactId: null, facing: null, path: null, goCode: null, issuedAt: 0, startedAt: 0, done: true }, queue: [], waiting: false,
      status: { key: 'ready', text: 'Ready' }, morale: def.morale, suppression: 0, ammo: supply < 1 ? 0.4 + 0.6 * supply : 1, ...(def.stores ? { stores: { left: Math.round(def.stores * clamp(roster.stores ?? 1, 0, 1)), max: def.stores } } : {}), fatigue: 0, active: true, kills: 0,
      // nerves
      broken: false, breaks: 0, brokenAt: 0, steadyUntil: 0, pinned: false, lost: 0, cause: null, blame: { fire: 0 }, blameAt: {}, moraleBase: def.morale, supply, aura: false, wired: false, leaderNear: true,
      delayUntil: 0, refuseUntil: 0, balk: { until: 0, count: 0 }, contactUntil: 0, contactSince: 0, inContact: false, halves: false, discoveredAt: -99, pressedAt: -99,
      // work in progress
      needPlan: false, planAt: 0, route: null, task: null, note: null, post: null, strayed: null, settled: true, sprung: false, sprungAt: -99, prey: [], noShot: false, gaveUp: false, almostAt: 0, rockets: 0, shells: 0, nadeAt: 0, dropped: null, firingAt: null, threat: null, dismounted: false, noiseAt: 0,
      said: {}, nextRadio: 0, shutAt: -99, shortOf: null, plates: kits.includes('plates'), radios: kits.includes('radios'), hasAT: false, kit: { left: def.drone ? 2 : 0, readyAt: 2 },
    };
    this.squads.push(sq); this.index.squads[id] = sq; if (S.led && sq.groupId && this.squads.some(q => q !== sq && q.side === side && q.groupId === sq.groupId && S.led.includes(q.id))) S.led.push(id); // he leads that task force already
    const keys = veh ? people.map(() => (side === 'blue' ? 'carbine' : 'rifle')) : [...def.men].sort((p, q) => weaponValue(q) - weaponValue(p) || 0).slice(0, people.length);
    // With men missing, the important weapons still come along. Everybody keeps his own when the team is complete.
    if (!veh && people.length >= def.men.length) keys.splice(0, keys.length, ...def.men, ...Array(people.length - def.men.length).fill(side === 'blue' ? 'carbine' : 'rifle'));
    const ammo = 0.35 + 0.65 * supply, extra = kits.includes('grenades');
    people.forEach((p, i) => {
      const key = keys[i], hurt = p.status === 'wounded', sid = this._free(this.index.soldiers, p.id), heavy = weaponValue(key) >= 9 && key !== 'gpmg';
      const s = {
        id: sid, rosterId: p.id, squadId: id, side, name: p.name, rank: p.rank, xp: clamp(p.xp, 0, 1), x: 0, y: 0, facing: 0, stance: 'crouch', state: 'ok', health: hurt ? 55 : 100, suppression: 0,
        morale: clamp(def.morale + p.xp * 14 - (hurt ? 12 : 0) - 20 * (1 - supply), 10, 100), fatigue: 0, weapon: veh ? newWeapon(key, 0.35) : newWeapon(key, ammo), backup: heavy ? newWeapon(side === 'blue' ? 'smg' : 'rifle', 0.4 * ammo) : null,
        shells: key === 'mortar' ? newWeapon('smokeshell', ammo) : null, frags: veh ? 0 : def.frag + (extra ? 2 : 0), smokes: veh ? 0 : def.smoke + (extra ? 1 : 0), charges: def.charges && i < def.charges ? 1 : 0,
        moving: false, running: false, firingUntil: -9, targetId: null, kills: 0, crew: veh,
        up: 0, climb: 0, foeIn: false, path: null, pi: 0, goal: null, slot: i, dash: false, crawl: false, rejoin: false, startAt: 0, stuck: 0, stuckN: 0, markX: 0, markY: 0, markAt: -9, squeezeUntil: 0, skirtAt: 0, rounds: null, eyesOn: 0, aside: null, askAt: 0, runAt: 0, beat: rng.int(0, 9), nextSeek: 0, panicUntil: 0,
        cover: 0, hitAt: -99, lookAt: 0, react: 0, since: 0, aim: null, lastAim: null, using: 0, killedBy: null, killedWith: null,
      };
      this.soldiers.push(s); this.index.soldiers[sid] = s; sq.soldierIds.push(sid); sq.men[p.id] = sid;
    });
    const crew = sq.soldierIds.map(k => this.soldier(k));
    sq.leaderId = [...crew].sort((p, q) => q.rank - p.rank || q.xp - p.xp || (p.id < q.id ? -1 : 1))[0].id;
    sq.hasAT = crew.some(s => s.weapon.key === 'atgm' || s.weapon.key === 'rpg'); sq.morale = crew.reduce((n, s) => n + s.morale, 0) / crew.length; sq.size = crew.length;
    if (veh) {
      const D = def.vehicle, state = roster.vehicle || { hp: 1, immobile: false }, vid = this._free(this.index.vehicles, `v${roster.id}`);
      const v = {
        id: vid, squadId: id, side, type: roster.type, x: 0, y: 0, heading: 0, turret: 0, speed: 0, hp: D.hp * clamp(state.hp, 0.05, 1), maxHp: D.hp, startHp: D.hp * clamp(state.hp, 0.05, 1), state: state.immobile ? 'immobile' : 'ok', weapons: D.weapons.map(k => newWeapon(k, ammo)),
        reactive: kits.includes('reactive'), firingUntil: -9, targetId: null, smokes: D.armor.side > 15 ? 2 : 0, gone: false,
        path: null, pi: 0, final: null, advance: null, evade: null, unstick: null, shun: null, stuck: 0, stuckN: 0, squeeze: 0, slid: 0, slidAt: null, waited: 0, wedged: false, backing: false, behind: null, held: null, hit: null, calm: false, give: null, lets: null, round: null, roomAt: 0, askAt: 0, asked: null, fixed: 0, went: null, left: null, pin: null, known: false, blind: null, open: false, openAt: -9, beside: false, lookAt: 0, react: 0, since: 0, aim: null, lastAim: null, lastHitBy: null, killedBy: null, killCause: null, lamedBy: null, leaveTries: 0,
      };
      this.vehicles.push(v); this.index.vehicles[vid] = v; sq.vehicleId = vid; sq.ammo = vehicleAmmo(v);
    }
    return sq;
  }

  // Puts a squad on the ground around a point, facing a way. Returns where men on foot expect the enemy from there.
  _stand(sq, x, y, facing, zone = null, thick = false) { // with a zone nobody ends up outside it, as long as there is room. thick: see pickSpots()
    const v = sq.vehicleId && this.vehicle(sq.vehicleId), m = this.map; let threat = null;
    if (v) {
      const at = this._parking(sq, v, x, y, facing, zone); v.x = at.x; v.y = at.y; v.heading = facing; v.turret = facing; v.speed = 0; v.path = null;
    } else {
      const men = menOf(this, sq), f = this._footing(sq, x, y, facing, zone, thick, men.length), { spots } = f; threat = f.threat;
      men.forEach((s, i) => { const p = spots[i]; s.x = p.x; s.y = p.y; s.facing = facing; s.goal = { x: p.x, y: p.y }; s.path = null; s.moving = false; s.cover = m.cover(p.x, p.y, p.x + Math.cos(facing) * 40, p.y + Math.sin(facing) * 40); });
    }
    if (!v) takeFloors(this, sq);
    centre(this, sq); sq.facing = facing;
    if (sq.order.done || sq.settled) { sq.order.x = sq.x; sq.order.y = sq.y; sq.order.facing = facing; }
    if (sq.post) { Object.assign(sq.post.order, { x: sq.x, y: sq.y, facing }); sq.post.spots = this._spots(sq); } return threat;
  }

  // Where a vehicle that is put down there really comes to stand. Changes nothing.
  _parking(sq, v, x, y, facing, zone, eyes = null) {
    const m = this.map, D = sq.def.vehicle, where = u => (eyes ? eyes.hull(u) : u); let at = null, out = null, tight = null;
    for (let k = 0; k < 60 && !at && (!tight || k * 0.7 < tight.r + 12); k++) { // step aside when somebody is parked there already, or when nose or tail would stand in a tree or a container and there is a free place close by
      const a = k * 2.4, r = k * 0.7, p = nearestOpen(m, clamp(x + Math.cos(a) * r, 1, m.w - 1), clamp(y + Math.sin(a) * r, 1, m.h - 1), 'veh', 10, D.wid);
      if (p && !this.vehicles.some(u => u !== v && where(u) && !u.gone && u.state !== 'destroyed' && this.squad(u.squadId).size && (where(u).x || where(u).y) && dist(where(u).x, where(u).y, p.x, p.y) < (D.len + this.squad(u.squadId).def.vehicle.len) / 2 + 0.8)) { if (zone && !inZone(zone, p)) out = out || p; else if (!standsFree(this, v, D, p.x, p.y, facing)) tight = tight || { ...p, r }; else if (!tight || (dist(p.x, p.y, tight.x, tight.y) < 12 && reachable(m, tight.x, tight.y, p.x, p.y, 'veh', D.wid))) at = p; }
    }
    return at || tight || out || { x, y };
  }
  // The places of a team on foot that is put down there: { spots, threat }. Changes nothing. eyes: see foresight.js.
  _footing(sq, x, y, facing, zone, thick, n, eyes = null) {
    const m = this.map; let at = nearestOpen(m, x, y, 'inf', 14) || { x, y };
    for (let k = 1; zone && k < 90 && !inZone(zone, at); k++) { const a = k * 2.4, r = Math.sqrt(k) * 2.2, q = nearestOpen(m, clamp(x + Math.cos(a) * r, zone.x, zone.x + zone.w), clamp(y + Math.sin(a) * r, zone.y, zone.y + zone.h), 'inf', 2); if (q && inZone(zone, q)) at = q; }
    const threat = { x: at.x + Math.cos(facing) * 70, y: at.y + Math.sin(facing) * 70 }; return { threat, spots: pickSpots(this, sq, at.x, at.y, n, { radius: 6, zone, threat, thick: thick && grows(m, at.x, at.y), eyes }) };
  }

  // Sensible places without being asked: vehicles on the road, rifles forward in cover, mortar and guns behind them.
  _deploy(side) { for (const e of new Set(this.squadsOf(side).map(q => q.edge))) this._deployAt(side, e, this.squadsOf(side).filter(q => q.edge === e)); }
  _deployAt(side, e, list) {
    const foot = list.filter(s => s.kind !== 'vehicle');
    for (const sq of list) if (sq.kind === 'vehicle') this._settle(sq);
    const front = foot.filter(s => SUPPORT_ROLES[s.def.role] === undefined && !s.def.aura && s.type !== 'drone'), back = foot.filter(s => !front.includes(s));
    const z = this.zoneOf(list[0]), a = EDGE_ANGLE[e], wide = e === 'west' || e === 'east' ? z.h : z.w;
    const put = (sq, u, depth) => {
      const deep = (e === 'west' || e === 'east' ? z.w : z.h) * depth, side = wide * u;
      const x = e === 'west' ? z.x + deep : e === 'east' ? z.x + z.w - deep : z.x + side, y = e === 'north' ? z.y + deep : e === 'south' ? z.y + z.h - deep : z.y + side;
      this._stand(sq, clamp(x, z.x + 1, z.x + z.w - 1), clamp(y, z.y + 1, z.y + z.h - 1), a, z);
    };
    front.forEach((sq, i) => put(sq, (i + 0.5) / front.length, side === this.attacker ? 0.55 : 0.72));
    back.forEach((sq, i) => put(sq, (i + 0.5) / back.length, sq.type === 'command' || sq.type === 'drone' ? 0.3 : SUPPORT_ROLES[sq.def.role]));
  }
  _settle(sq) { // one squad, wherever there is room in the zone
    const z = this.zoneOf(sq), m = this.map, a = EDGE_ANGLE[sq.edge], fx = Math.cos(a), fy = Math.sin(a), veh = sq.kind === 'vehicle';
    let best = null, bs = -Infinity;
    for (let y = z.y + 4; y < z.y + z.h - 3; y += 4) for (let x = z.x + 4; x < z.x + z.w - 3; x += 4) {
      if (veh ? !m.drivable(x, y) || m.def(x, y).veh > 2 : !m.walkable(x, y)) continue;
      let s = 0; const t = m.tile(x, y);
      if (veh) { for (const [dx, dy] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]]) { const k = m.tile(x + dx, y + dy); s += k === T.ROAD || k === T.BRIDGE ? 1 : m.def(x + dx, y + dy).veh === Infinity ? -3 : 0; } if (t === T.ROAD) s += 2; }
      else s += m.coverScore(x, y) * 4;
      s += ((x - z.x - z.w / 2) * fx / z.w + (y - z.y - z.h / 2) * fy / z.h) * (sq.def.stores ? -6 : 2.5); // trucks at the back
      let near = Infinity; for (const q of this.squads) if (q !== sq && q.active && (q.x || q.y)) near = Math.min(near, dist(q.x, q.y, x, y)); if (near < (veh ? 11 : 9)) s -= 9 - near * 0.5;
      if (s > bs) { bs = s; best = { x, y }; }
    }
    const p = best || { x: z.x + z.w / 2, y: z.y + z.h / 2 }; this._stand(sq, p.x, p.y, sq.side === this.defender ? this._watch(sq.side, p.x, p.y, a) : a, z);
  }
  // Two teams never share a spot: when one already stands there, the newcomer takes the nearest free ground beside it.
  _beside(sq, at, z, veh, eyes = null) {
    const gap = q => (veh || q.kind === 'vehicle' ? 8 : 4), where = q => (eyes ? eyes.where(q) : q), free = p => !this.squads.some(q => q !== sq && q.active && q.side === sq.side && dist(where(q).x, where(q).y, p.x, p.y) < gap(q));
    if (free(at)) return at;
    for (let r = 5; r <= 23; r += 3) for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6, x = at.x + Math.cos(a) * r, y = at.y + Math.sin(a) * r; if (x < z.x || y < z.y || x > z.x + z.w || y > z.y + z.h) continue;
      const p = nearestOpen(this.map, x, y, veh ? 'veh' : 'inf', 1.5, veh ? sq.def.vehicle.wid : undefined);
      if (p && dist(p.x, p.y, x, y) < 3 && p.x >= z.x && p.y >= z.y && p.x <= z.x + z.w && p.y <= z.y + z.h && free(p)) return p;
    }
    return at;
  }
  _place(side, cmd) {
    const p = this._placing(side, cmd); if (!p.ok) return p; const { sq } = p, thick = p.thick && cmd.by !== 'ai';
    const threat = this._stand(sq, p.x, p.y, p.facing, p.zone, thick); if (thick || sq.lair) sq.lair = thick;
    if (threat && cmd.by !== 'ai') sq.threat = { ...threat, real: false }; // what they looked at from where they stood before counts no more
    for (const o of [sq.order, ...sq.queue]) if (o.path) this._sketch(sq, o, null);
    updateStatus(this, sq); return OK;
  }
  // Where that is: { ok, sq, x, y, facing, zone, thick }, or why it cannot. Changes nothing. Whoever is put down in brush goes into it.
  _placing(side, cmd, eyes = null) {
    if (this.phase !== 'deploy') return no('The battle has already begun');
    const sq = this.squad(cmd.squadId), { x, y } = cmd; if (!sq || sq.side !== side) return no('Unknown squad');
    if (!Number.isFinite(x) || !Number.isFinite(y) || !this.map.inside(x, y)) return no('Pick a spot on the battlefield');
    const own = this.zoneOf(sq), post = sq.kind !== 'vehicle' && !inZone(own, { x, y }) && this._ownWorks(side, x, y);
    if (post) { // into the trench, facing the way it was dug
      const box = this._dugout(post), at = this._beside(sq, post, box, false, eyes); return { ok: true, sq, x: at.x, y: at.y, facing: post.facing, zone: at === post ? box : { x: at.x - 5, y: at.y - 5, w: 10, h: 10 }, thick: false };
    }
    const z = this._within(own, x, y);
    if (!z) {
      const near = this._off(x, y) <= this.land; if (sq.edge !== this.sides[side].edge) return no(`${sq.name} comes in from the ${sq.edge}. Send it there after Begin`);
      return no(`${side === this.attacker ? 'You start at your own edge of the map' : near ? 'Too close to where the enemy comes in' : 'That is outside the ground you hold'}. Send a squad there after Begin`);
    }
    const veh = sq.kind === 'vehicle'; let at = nearestOpen(this.map, x, y, veh ? 'veh' : 'inf', 10, veh ? sq.def.vehicle.wid : undefined);
    if (at) at = this._beside(sq, at, z, veh, eyes);
    if (!at || at.x < z.x - 1 || at.y < z.y - 1 || at.x > z.x + z.w + 1 || at.y > z.y + z.h + 1) return no(veh ? 'No room for a vehicle there' : 'Nobody can stand there');
    if (vehicleAt(this, at.x, at.y, veh ? 2 : 0.4, veh ? this.vehicle(sq.vehicleId) : null, eyes)) return no('There is a vehicle in the way');
    const a = EDGE_ANGLE[sq.edge]; return { ok: true, sq, x: at.x, y: at.y, facing: side === this.defender ? this._watch(side, at.x, at.y, a) : a, zone: z, thick: !veh && grows(this.map, x, y) };
  }
}
