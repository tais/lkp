// The battle lab: plays many battles between the two commanders without a screen, and measures how they went.
//
//   node tools/lab.mjs                          all five map kinds, both attackers, 6 seeds: 60 battles with forces of equal value
//   node tools/lab.mjs --seeds 12 --from 100    other or more battles
//   node tools/lab.mjs --kinds village,urban    only these maps
//   node tools/lab.mjs --opening 12             the first battle of 12 campaigns, exactly as the world starts it
//   node tools/lab.mjs --ratio 1.5              the attacker brings half as much again
//   node tools/lab.mjs --level hard             how the red commander plays: easy, normal or hard. Several: --level easy,normal,hard gives a line for each
//   node tools/lab.mjs --set ../other           the same battles in another copy of the game as well, one line for each copy
//   node tools/lab.mjs --works 2                the defender has dug in: 1 sandbags, 2 trenches, 3 strongpoint
//   node tools/lab.mjs --shaken 0.6             the defender was shelled before the battle
//   node tools/lab.mjs --unit aa,gunship        what a unit is worth: one side pays for it out of the same purse, each side and each role in turn. Without a name: nobody has one
//       --free          it comes on top instead         --flak 2     the other side has two air defence vehicles, on top
//       --foe gunship   the other side has one of these, on top
//   node tools/lab.mjs --armed                  everybody has a battery and an airfield in range, as in most battles of a campaign
//   node tools/lab.mjs --size large              the battlefield: small, normal or large, with as many troops as belong on it and two batteries each
//       --guns 3        batteries on each side
//   node tools/lab.mjs --plain                  no opening fire
//   node tools/lab.mjs --columns 2              half of the attackers come in from another side
//   node tools/lab.mjs --watch village:3:blue   one battle as a text timeline (kind:seed:attacker, or opening:seed)
//   node tools/lab.mjs --list                   one line per battle as well    --json file   everything as JSON
//   node tools/lab.mjs --workers 4              how many battles run at the same time
//
// The same arguments always play the same battles, so two versions of the game can be compared fairly.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Battle } from '../src/tactical/battle.js';
import { createWorld } from '../src/world/world.js';
import { makeSquad, squadValue, makeCallsign } from '../src/world/roster.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { RNG, hashSeed } from '../src/core/rng.js';
import { SIDES, FIELDS, other } from '../src/core/constants.js';
import { describePlace } from '../src/tactical/intel.js';

const KINDS = ['village', 'urban', 'industrial', 'farmland', 'airfield'], BIOMES = ['temperate', 'arid', 'boreal'];

// ---------- forces ----------
// What a side tends to buy during a campaign. Red follows the enemy command in strategicAI.js, blue a sensible player.
const BUYS = {
  blue: { rifle: 4, assault: 2, mg: 1.9, at: 1.2, engineer: 1, sniper: 0.8, mortar: 0.8, drone: 0.5, command: 0.7, mrap: 0.8, ifv: 0.8, tank: 0.35 },
  red: { militia: 2.4, regular: 4, rpg: 2, mg: 1.7, technical: 1.4, mortar: 0.8, sniper: 0.7, command: 0.6, ifv: 0.6, tank: 0.3 },
};
const value = list => list.reduce((n, s) => n + squadValue(s), 0);

// A real battlegroup from the start of a campaign, then trimmed and topped up to a value in points.
function force(rng, side, group, points, places = 10) {
  const list = JSON.parse(JSON.stringify(group.filter(s => !UNIT_TYPES[s.type].offMap))), used = new Set(list.map(s => s.name));
  while (list.length > 2 && value(list) > points * 1.03) { // too dear: somebody stays at home, and in a small group that is the tank
    const dear = list.reduce((m, s, i) => (squadValue(s) > squadValue(list[m]) ? i : m), 0); list.splice(list.length > 5 ? rng.int(0, list.length - 1) : dear, 1);
  }
  for (let k = 0; k < 40 && list.length < places && value(list) < points * 0.96; k++) {
    const room = points * 1.04 - value(list), have = {}; for (const s of list) have[s.type] = (have[s.type] || 0) + 1;
    let best = null, bs = 0;
    for (const type in BUYS[side]) {
      if (UNIT_TYPES[type].cost * 1.08 > room) continue;
      const s = BUYS[side][type] / ((have[type] || 0) + 0.7) * rng.range(0.6, 1.5); if (s > bs) { bs = s; best = type; }
    }
    if (!best) break;
    list.push(makeSquad(rng, side, best, makeCallsign(rng, side, used)));
  }
  return list;
}

const worlds = new Map();
const worldOf = seed => { if (!worlds.has(seed)) worlds.set(seed, createWorld(seed, { size: 'small' })); return worlds.get(seed); };
// Everybody has a battery and an airfield in range, as in most battles of a campaign. What the others bring is what they bring in src/world/guns.js.
const BRINGS = { rockets: 45, gunship: 40, battery: 55 }, entry_ = (squadId, place) => ({ squadId, groupId: squadId, name: place, territoryId: place, place });
const guns = (side, n = 1) => ({ guns: Array.from({ length: n }, (_, i) => entry_(`${side}-guns${i || ''}`, i ? 'Dunford' : 'Ashby')), rockets: [], gunships: [], fields: 1, airDefence: 0 });
const EDGES = [['west', 'east'], ['east', 'west'], ['north', 'south'], ['south', 'north'], ['west', 'north'], ['south', 'east']];

const PURSE = { small: 1, normal: 1.7, large: 2.2 }; // troops in points, against a small battle
export function makeSpec({ kind, seed, attacker, ratio = 1, difficulty, hour, works, shaken, unit, owner, free, flak, foe, columns, size, batteries, armed = unit !== undefined || !!size || batteries > 0 }) {
  // Both attackers get the same ground and the same forces, so that only the roles change.
  const rng = new RNG(hashSeed('lab', kind, seed)), world = worldOf(1 + seed % 12), field = FIELDS[size || 'small'], points = rng.range(470, 760) * PURSE[field.size];
  const pick = side => rng.pick(world.groups.filter(g => g.side === side)).squads, blueGroup = pick('blue'), redGroup = pick('red');
  const small = Math.min(1, 2 / (1 + ratio)), of = side => points * small * (side === attacker ? ratio : 1) - (unit && side === owner && !free ? UNIT_TYPES[unit].cost : 0);
  const [mine, his] = rng.pick(EDGES), entry = { blue: mine, red: his };
  const forces = { blue: force(new RNG(hashSeed('blue', kind, seed)), 'blue', blueGroup, of('blue'), field.squads), red: force(new RNG(hashSeed('red', kind, seed)), 'red', redGroup, of('red'), field.squads) };
  const fire = armed ? { blue: guns('blue', batteries || (size && size !== 'small' ? 2 : 1)), red: guns('red', batteries || (size && size !== 'small' ? 2 : 1)) } : null, bonus = { blue: 0, red: 0 }, ur = new RNG(hashSeed('unit', kind, seed));
  if (unit) {
    const list = { rockets: 'rockets', gunship: 'gunships', battery: 'guns' }[unit];
    if (list) { fire[owner][list].push(entry_(`${owner}-${unit}`, 'Bron')); bonus[owner] = BRINGS[unit]; } else { if (forces[owner].length > 9) forces[owner].length = 9; forces[owner].push(makeSquad(ur, owner, unit, `Lab ${owner}`)); }
  }
  if (foe && owner) { const list = { rockets: 'rockets', gunship: 'gunships', battery: 'guns' }[foe]; fire[other(owner)][list].push(entry_(`${other(owner)}-${foe}`, 'Bron')); bonus[other(owner)] += BRINGS[foe]; }
  if (columns > 1) { const far = ['west', 'east', 'north', 'south'].find(e => e !== mine && e !== his); forces[attacker].forEach((r, i) => { r.groupId = i % 2 ? 'two' : 'one'; if (i % 2) r.edge = far; }); }
  for (let i = 0; i < (flak || 0); i++) { const f = owner ? other(owner) : 'red'; if (forces[f].length > 9) forces[f].length = 9; forces[f].unshift(makeSquad(ur, f, 'aa', `Flak ${i}`)); }
  return { // support points as in world.js
    id: `lab-${kind}-${seed}`, seed: hashSeed('ground', kind, seed), territoryId: 'lab', name: 'Karford', kind, biome: BIOMES[seed % 3], attacker, entry, forces, difficulty, ...(size ? { field } : {}),
    supportPoints: { blue: 70 + (attacker === 'blue' ? 20 : 0) + bonus.blue, red: (armed ? (rng.int(0, 7), 70) : 40 + 5 * rng.int(0, 7)) + (attacker === 'red' ? 20 : 0) + bonus.red }, supply: { blue: 1, red: 1 }, hour: hour ?? (rng.chance(0.2) ? rng.range(20, 29) % 24 : rng.range(6, 19)),
    links: [{ edge: mine, territoryId: 'a' }, { edge: his, territoryId: 'b' }, ...(columns > 1 ? [{ edge: ['west', 'east', 'north', 'south'].find(e => e !== mine && e !== his), territoryId: 'c' }] : [])], ...(works ? { works } : {}), ...(fire ? { fire } : {}), ...(shaken ? { shaken: { [other(attacker)]: shaken } } : {}), ...(unit !== undefined ? { lab: { unit, owner } } : {}),
  };
}
// The first battle of a campaign in which the player just watches.
export function openingSpec(seed, difficulty) {
  const w = createWorld(seed, { size: 'small' }); // the small map has the opening forces all earlier measurements were made with
  for (let i = 0; i < 90 * 30; i++) { w.step(1 / 30); for (const e of w.drainEvents()) if (e.t === 'battle') return { ...e.spec, difficulty }; }
  throw new Error(`no opening battle in world ${seed}`);
}

// ---------- measuring one battle ----------
const alive = s => s.state === 'ok' || s.state === 'pinned' || s.state === 'panicked' || s.state === 'broken';
const roleOf = sq => (sq.kind === 'vehicle' && sq.dismounted ? 'infantry' : sq.def.role);

export function measure(spec, { each = null, limit = 2000, plain = false } = {}) {
  const t0 = performance.now(), b = new Battle(spec), built = performance.now() - t0; if (plain) for (const side of SIDES) b.commanders[side].openFire = () => {};
  for (const side of SIDES) b.command(side, { type: 'delegate', on: true });
  b.command('blue', { type: 'begin' });
  const m = {
    id: spec.id, kind: spec.kind, attacker: spec.attacker, built, steps: 0, ms: 0, worst: 0, slow: 0, seen: null, shot: null, hurt: null, radio: { blue: 0, red: 0 }, tones: {}, lieutenant: 0,
    casualties: { blue: {}, red: {} }, wrecks: { blue: {}, red: {} }, moving: 0, open: 0, down: 0, launches: {}, orders: { blue: 0, red: 0 }, support: { blue: {}, red: {} }, stuckMen: 0, stuckVehicles: 0, stuckList: [],
    contacts: { n: 0, ghost: 0, seenOnly: 0, wrong: 0, typed: 0, unknown: 0, error: 0, placed: 0, outside: 0, heard: 0 }, made: { n: 0, ghost: 0, heard: 0 }, flips: 0, pinnedSec: 0, squadSec: 0, taken: 0, quiet: 0,
    air: {}, lab: spec.lab || null, calls: {}, goals: b.objectives.length, held: 0, allAt: null, allFor: 0, // how many objectives the attacker owned at one time, when he first had them all, and for how long
  };
  const track = {}, spots = new Map(), dead = new Set(), wrecked = new Set(); let logAt = 0, lastShot = 0;
  for (const sq of b.squads) follow(sq);
  function follow(sq) { track[sq.id] = { sq, x0: sq.x, y0: sq.y, far: 0, fired: false, pinned: false, broke: false, refused: false, shaken: false, near: Infinity, texts: 0 }; }

  while (b.phase === 'live' && b.time < limit) {
    const a = performance.now(); b.step(); const d = performance.now() - a;
    m.steps++; m.ms += d; if (d > m.worst) m.worst = d; if (d > 8) m.slow++;
    const events = b.drainEvents();
    for (const e of events) {
      if (e.t === 'radio') { m.radio[e.side]++; if (e.side === 'blue') { m.tones[e.tone] = (m.tones[e.tone] || 0) + 1; if (e.text.startsWith('Lieutenant')) m.lieutenant++; } }
      else if (e.t === 'shot' || e.t === 'launch') { m.shot ??= b.time; m.quiet = Math.max(m.quiet, b.time - lastShot); lastShot = b.time; if (e.t === 'launch') m.launches[e.weapon] = (m.launches[e.weapon] || 0) + 1; }
      else if (e.t === 'objective' && e.owner === b.attacker) m.taken++;
      else if (e.t === 'air') { const k = `${e.side} ${e.kind} ${e.what}`; m.air[k] = (m.air[k] || 0) + 1; if (e.what === 'in' && e.kind === 'gunship') m.air[`${e.side} sorties`] = (m.air[`${e.side} sorties`] || 0) + 1; }
      else if (e.t === 'support') { const k = `${e.side} ${e.kind}`; m.calls[k] = (m.calls[k] || 0) + 1; if (e.opening) m.calls[`${k} opening`] = (m.calls[`${k} opening`] || 0) + 1; }
    }
    if (m.seen === null && (b.visible.blue.size || b.visible.red.size)) m.seen = b.time;
    const own = b.objectives.filter(o => o.owner === b.attacker).length; m.held = Math.max(m.held, own); if (own === m.goals) m.allAt ??= b.time; m.allFor = Math.max(m.allFor, b.sides[b.attacker].holdTimer);
    for (; logAt < b.log.length; logAt++) { const l = b.log[logAt]; if (l.cmd.type === 'order') m.orders[l.side]++; else if (l.cmd.type === 'support') m.support[l.side][l.cmd.kind] = (m.support[l.side][l.cmd.kind] || 0) + 1; }
    for (const s of b.soldiers) {
      if ((s.state !== 'dead' && s.state !== 'down') || dead.has(s.id)) continue;
      dead.add(s.id); m.hurt ??= b.time; const w = s.killedWith || 'other'; m.casualties[s.side][w] = (m.casualties[s.side][w] || 0) + 1;
      if (!s.crew) { m.down++; const was = spots.get(s.id); if (was && was.moving) m.moving++; if (was && was.cover < 0.3) m.open++; }
    }
    for (const v of b.vehicles) if ((v.state === 'destroyed' || v.state === 'abandoned') && !wrecked.has(v.id)) { wrecked.add(v.id); const w = (v.killCause && v.killCause.weapon) || 'other'; m.wrecks[v.side][w] = (m.wrecks[v.side][w] || 0) + 1; }
    if (b.tick % 5 === 0) for (const s of b.soldiers) if (alive(s) && !s.crew) {
      const was = spots.get(s.id) || {}; was.moving = s.moving; was.cover = s.cover; spots.set(s.id, was);
    }
    if (b.tick % 10 === 0) second(b, m, track, follow);
    if (b.tick % 80 === 0) lookForStuck(b, m, spots);
    if (each) each(b, events);
  }
  // What each side was told, from the notes the intelligence keeps for the debrief.
  for (const l of b.intel.log) if (l.k === 'new') { m.made.n++; if (l.heard) m.made.heard++; else if (!l.ts) m.made.ghost++; }
  const list = Object.values(track), foot = list.filter(t => t.sq.kind === 'infantry');
  m.squads = foot.length; m.pinned = foot.filter(t => t.pinned).length; m.broke = foot.filter(t => t.broke).length; m.refused = foot.filter(t => t.refused).length; m.shaken = foot.filter(t => t.shaken).length;
  m.idle = list.filter(t => !t.fired && t.far < 15 && t.sq.type !== 'drone' && t.sq.type !== 'mortar').map(t => `${t.sq.side} ${t.sq.type}`);
  m.silent = list.filter(t => !t.fired && t.sq.type !== 'drone').length; m.fielded = list.length;
  m.vehicles = list.filter(t => t.sq.kind === 'vehicle').length; m.silentVehicles = list.filter(t => t.sq.kind === 'vehicle' && !t.fired).length;
  m.absent = list.filter(t => t.sq.side === b.attacker && t.near > 100 && t.sq.type !== 'mortar').length;
  m.rallied = foot.filter(t => t.broke && t.back).length;
  const r = b.result || { winner: 'none', reason: 'unfinished', duration: b.time };
  Object.assign(m, { winner: r.winner, reason: r.reason, duration: r.duration, map: b.map.name, field: `${b.map.w}x${b.map.h}`, value: { blue: Math.round(value(spec.forces.blue)), red: Math.round(value(spec.forces.red)) }, size: { blue: spec.forces.blue.length, red: spec.forces.red.length } });
  m.forces = {}; for (const side of SIDES) m.forces[side] = spec.forces[side].map(s => s.type); // for finding out what a unit is worth
  m.lossShare = {}; for (const side of SIDES) { const men = b.soldiers.filter(s => s.side === side); m.lossShare[side] = men.filter(s => s.state === 'dead' || s.state === 'down' || s.state === 'surrendered').length / Math.max(1, men.length); }
  const plan = side => (b.commanders && b.commanders[side]) || {}; // how each side went about it, see ai.js
  m.style = plan(b.defender).style; m.tempo = plan(b.attacker).opening && (plan(b.attacker).opening.mass ? 'mass' : plan(b.attacker).opening.tempo); m.patrols = plan(b.defender).trips || 0;
  m.minutes = b.time / 60; return { m, b };
}

function second(b, m, track, follow) {
  for (const sq of b.squads) {
    const t = track[sq.id] || (follow(sq), track[sq.id]); if (!sq.active) continue;
    t.far = Math.max(t.far, Math.hypot(sq.x - t.x0, sq.y - t.y0));
    if (sq.kind === 'infantry') { m.squadSec++; if (sq.pinned) m.pinnedSec++; }
    if (sq.pinned) t.pinned = true; if (sq.broken) t.broke = true; else if (t.broke) t.back = true;
    if (sq.status.key === 'refusing') t.refused = true; if (sq.status.key === 'shaken') t.shaken = true;
    const v = sq.vehicleId && b.vehicle(sq.vehicleId);
    if ((v && v.firingUntil > b.time - 1) || sq.soldierIds.some(id => b.soldier(id).firingUntil > b.time - 1)) t.fired = true;
    for (const o of b.objectives) t.near = Math.min(t.near, Math.hypot(sq.x - o.x, sq.y - o.y));
    if (t.text !== sq.status.key) { t.texts++; m.flips++; t.text = sq.status.key; }
  }
  if (b.tick % 50) return;
  const c = m.contacts;
  for (const side of SIDES) for (const k of b.sides[side].contacts) {
    c.n++; if (k.heard) { c.heard++; continue; }
    c.seenOnly++;
    const truth = k._truth.squadId && b.squad(k._truth.squadId);
    if (!k._truth.squadId) { c.ghost++; continue; }
    if (!truth || !truth.active) continue;
    if (k.kind === 'unknown') c.unknown++; else { c.typed++; if (k.kind !== roleOf(truth)) c.wrong++; }
    const d = Math.hypot(truth.x - k.x, truth.y - k.y); c.error += d; c.placed++; if (d > k.error + 6) c.outside++;
  }
}

// Somebody who wants to go somewhere, may go, and has not gained a metre in eight seconds.
function lookForStuck(b, m, spots) {
  for (const s of b.soldiers) {
    if (s.crew || !alive(s)) continue;
    const was = spots.get(s.id) || {}, sq = b.squad(s.squadId), free = s.path && s.state === 'ok' && s.moving && !sq.waiting && sq.refuseUntil <= b.time;
    if (free && was.wx !== undefined && Math.hypot(s.x - was.wx, s.y - was.wy) < 1 && was.walking) { m.stuckMen++; if (m.stuckList.length < 6) m.stuckList.push(`${b.time | 0}s ${sq.name} (${sq.type}) man at ${s.x | 0},${s.y | 0}`); }
    was.walking = free; was.wx = s.x; was.wy = s.y; spots.set(s.id, was);
  }
  for (const v of b.vehicles) {
    if (v.state !== 'ok' || v.gone) continue;
    const was = spots.get(v.id) || {}, sq = b.squad(v.squadId), free = !!v.path && !sq.waiting && sq.delayUntil <= b.time && sq.refuseUntil <= b.time;
    if (free && was.walking && Math.hypot(v.x - was.wx, v.y - was.wy) < 1.5) { m.stuckVehicles++; if (m.stuckList.length < 6) m.stuckList.push(`${b.time | 0}s ${sq.name} (${sq.type}) vehicle at ${v.x | 0},${v.y | 0}`); }
    was.walking = free; was.wx = v.x; was.wy = v.y; spots.set(v.id, was);
  }
}

// ---------- one battle as text ----------
export function watch(spec, print = console.log, { every = 20, from = 0, to = 1e9 } = {}) {
  const name = sq => `${sq.name} ${sq.def.short}`, clock = t => `${String(t / 60 | 0).padStart(2, ' ')}:${String(Math.floor(t % 60)).padStart(2, '0')}`; let next = 0, logAt = 0;
  const { m, b } = measure(spec, { each: (b, events) => {
    const on = b.time >= from && b.time <= to;
    if (logAt === 0) {
      print(`${spec.name}: ${spec.kind}, ${spec.biome}, ${spec.hour.toFixed(1)} h. ${spec.attacker} attacks. blue from the ${spec.entry.blue}, red from the ${spec.entry.red}.`);
      for (const o of b.objectives) print(`  objective ${o.name} at ${o.x | 0},${o.y | 0} r ${o.r}`);
      for (const side of SIDES) print(`  ${side} (${Math.round(value(spec.forces[side]))} points, support ${spec.supportPoints[side]}): ${spec.forces[side].map(s => `${s.name} ${s.type}`).join(', ')}`);
    }
    for (; logAt < b.log.length; logAt++) {
      const { side, cmd } = b.log[logAt]; if (!on) continue;
      if (cmd.type === 'order') print(`${clock(b.time)}  ${side.padEnd(4)} order ${cmd.squadIds.map(id => name(b.squad(id))).join(', ')}: ${cmd.queue ? 'then ' : ''}${cmd.order} ${cmd.x | 0},${cmd.y | 0} (${describePlace(b, cmd.x, cmd.y)})`);
      else if (cmd.type !== 'delegate' && cmd.type !== 'begin') print(`${clock(b.time)}  ${side.padEnd(4)} ${cmd.type} ${cmd.kind || ''} ${cmd.x !== undefined ? `${cmd.x | 0},${cmd.y | 0}` : ''}`);
    }
    for (const e of events) {
      if (!on) continue;
      if (e.t === 'radio') print(`${clock(b.time)}  ${e.side.padEnd(4)} radio [${e.tone}] ${e.text}`);
      else if (e.t === 'casualty') { const s = b.soldier(e.soldierId), q = b.squad(s.squadId), by = s.killedBy && (b.soldier(s.killedBy) || b.vehicle(s.killedBy)), bs = by && b.squad(by.squadId); print(`${clock(b.time)}  ${e.side.padEnd(4)} ${e.fatal ? 'KILLED' : 'WOUNDED'} ${name(q)} at ${e.x | 0},${e.y | 0} by ${s.killedWith}${bs ? ` of ${name(bs)}, ${Math.hypot(by.x - s.x, by.y - s.y) | 0} m` : ''}`); }
      else if (e.t === 'air' && e.what !== 'hit') print(`${clock(b.time)}  AIR  ${e.side} ${e.kind} ${e.what}`);
      else if (e.t === 'wreck') print(`${clock(b.time)}  WRECK ${name(b.squad(b.vehicle(e.vehicleId).squadId))}`);
      else if (e.t === 'objective') print(`${clock(b.time)}  OBJECTIVE ${b.objectives.find(o => o.id === e.id).name} -> ${e.owner}`);
    }
    if (on && b.time >= next) {
      next = b.time + every; print(`${clock(b.time)}  ---- ${SIDES.map(s => `${s} morale ${b.sides[s].forceMorale.toFixed(0)}, contacts ${b.sides[s].contacts.map(c => `${c.kind}${c.visible ? '!' : ''}${c._truth.squadId ? '' : '?'}@${c.x | 0},${c.y | 0}`).join(' ') || 'none'}`).join(' | ')}`);
      for (const q of b.squads) if (q.active) print(`       ${q.side.padEnd(4)} ${name(q).padEnd(14)} ${String(q.x | 0).padStart(3)},${String(q.y | 0).padStart(3)} men ${q.soldierIds.filter(id => alive(b.soldier(id))).length} mor ${q.morale | 0} sup ${q.suppression | 0} ammo ${(q.ammo * 100) | 0} ${q.order.type}${q.order.done ? '.' : ''} ${q.status.text}`);
    }
  } });
  print(`Result: ${m.winner} wins by ${m.reason} after ${clock(m.duration)}. Losses blue ${(m.lossShare.blue * 100) | 0}%, red ${(m.lossShare.red * 100) | 0}%.`); return { m, b };
}

// ---------- the report ----------
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0), mean = (list, f) => (list.length ? sum(list, f) / list.length : 0);
const at = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
const pct = (a, b) => (b ? `${Math.round(100 * a / b)}%` : 'n/a'), min = s => `${(s / 60).toFixed(1)}`;
const tally = (list, f) => { const o = {}; for (const x of list) for (const [k, v] of Object.entries(f(x))) o[k] = (o[k] || 0) + v; return Object.entries(o).sort((a, b) => b[1] - a[1]); };
const words = (entries, total) => entries.map(([k, v]) => `${k} ${total ? pct(v, total) : v}`).join(', ');

export function report(all, print = console.log) {
  const ok = all.filter(m => !m.error), n = ok.length, def = ok.filter(m => m.winner !== m.attacker), dur = ok.map(m => m.duration);
  for (const m of all) if (m.error) print(`FAILED ${m.id}: ${m.error}`);
  if (!n) return;
  const goal = (good, text) => print(`${good ? '  ok ' : ' off '} ${text}`), median = at(dur, 0.5), inside = dur.filter(d => d >= 240 && d <= 720).length;
  print(`\n${n} battles`);
  const share = def.length / n; goal(share >= 0.48 && share <= 0.58, `defender wins ${pct(def.length, n)} (target 48 to 58%, give or take ${Math.round(100 * Math.sqrt(share * (1 - share) / n))}). Blue wins ${pct(ok.filter(m => m.winner === 'blue').length, n)}.`);
  goal(median >= 360 && median <= 480 && inside >= n * 0.8, `length: median ${min(median)} min, ${pct(inside, n)} between 4 and 12 min, shortest ${min(Math.min(...dur))}, longest ${min(Math.max(...dur))}, tenth to ninetieth ${min(at(dur, 0.1))} to ${min(at(dur, 0.9))}`);
  const seen = ok.map(m => m.seen ?? 999), usual = seen.filter(s => s >= 8 && s <= 60).length; goal(usual > n / 2, `first contact: median ${at(seen, 0.5).toFixed(0)} s, between 8 and 60 s in ${pct(usual, n)} (target more than half), sooner in ${pct(seen.filter(s => s < 8).length, n)}. First shot ${at(ok.map(m => m.shot ?? 999), 0.5).toFixed(0)} s, first casualty ${at(ok.map(m => m.hurt ?? 999), 0.5).toFixed(0)} s, longest silence ${at(ok.map(m => m.quiet), 0.5).toFixed(0)} s.`);
  const c = {}; for (const m of ok) for (const k in m.contacts) c[k] = (c[k] || 0) + m.contacts[k]; const made = { n: sum(ok, m => m.made.n), ghost: sum(ok, m => m.made.ghost), heard: sum(ok, m => m.made.heard) };
  const g = made.ghost / Math.max(1, made.n - made.heard); goal(g >= 0.05 && g <= 0.15, `ghosts: ${pct(made.ghost, made.n - made.heard)} of reported sightings (target 5 to 15%), ${pct(c.ghost, c.seenOnly)} of what stands on the map at any moment. ${pct(made.heard, made.n)} of all contacts are only heard.`);
  const talk = sum(ok, m => m.radio.blue) / sum(ok, m => m.minutes); goal(talk >= 5 && talk <= 14, `radio: ${talk.toFixed(1)} blue messages a minute (target 5 to 14), busiest battle ${Math.max(...ok.map(m => m.radio.blue / m.minutes)).toFixed(1)}. ${words(tally(ok, m => m.tones), sum(ok, m => m.radio.blue))}. Lieutenant ${pct(sum(ok, m => m.lieutenant), sum(ok, m => m.radio.blue))}.`);
  const ms = sum(ok, m => m.ms) / sum(ok, m => m.steps); goal(ms < 2, `step: ${ms.toFixed(2)} ms on average with ${mean(ok, m => m.fielded).toFixed(1)} squads (all battles at once), worst ${Math.max(...ok.map(m => m.worst)).toFixed(0)} ms, over 8 ms in ${(100 * sum(ok, m => m.slow) / sum(ok, m => m.steps)).toFixed(2)}% of steps. Setting up ${mean(ok, m => m.built).toFixed(0)} ms.`);

  const whole = ok.filter(m => m.allAt !== null), won = ok.filter(m => m.reason === 'objectives').length; goal(won >= n * 0.1, `won by holding every objective: ${pct(won, n)} (target 10% or more). The attacker had them all at some point in ${pct(whole.length, n)}, for ${at(whole.map(m => m.allFor), 0.5).toFixed(0)} s at best in the usual case. Most held at once: ${tally(ok, m => ({ [`${m.held} of ${m.goals}`]: 1 })).map(([k, v]) => `${k} in ${pct(v, n)}`).join(', ')}.`);

  print('\nWho wins');
  for (const [title, key] of [['kind', m => m.kind], ['attacker', m => `${m.attacker} attacks`], ['defence', m => m.style], ['opening', m => m.tempo]]) {
    for (const k of [...new Set(ok.map(key))].filter(Boolean)) { const l = ok.filter(m => key(m) === k); print(`  ${title.padEnd(9)} ${k.padEnd(13)} defender ${pct(l.filter(m => m.winner !== m.attacker).length, l.length).padStart(4)}  blue ${pct(l.filter(m => m.winner === 'blue').length, l.length).padStart(4)}  median ${min(at(l.map(m => m.duration), 0.5))} min  objectives taken ${mean(l, m => m.taken).toFixed(1)}`); }
  }
  print(`  ended by  ${words(tally(ok, m => ({ [m.reason]: 1 })), n)}`);
  print(`  losses    blue ${(100 * mean(ok, m => m.lossShare.blue)).toFixed(0)}%, red ${(100 * mean(ok, m => m.lossShare.red)).toFixed(0)}% of all men; winner ${(100 * mean(ok, m => m.lossShare[m.winner] ?? 0)).toFixed(0)}%, loser ${(100 * mean(ok, m => m.lossShare[other(m.winner)] ?? 0)).toFixed(0)}%`);

  print('\nWhat kills');
  for (const side of SIDES) { const t = tally(ok, m => m.casualties[side]), all_ = t.reduce((k, e) => k + e[1], 0); print(`  ${side.padEnd(5)} men      ${words(t, all_)}`); }
  for (const side of SIDES) print(`  ${side.padEnd(5)} vehicles ${words(tally(ok, m => m.wrecks[side])) || 'none'}  (of ${sum(ok, m => m.vehicles)} on both sides)`);
  print(`  hit while moving ${pct(sum(ok, m => m.moving), sum(ok, m => m.down))}, with little or no cover ${pct(sum(ok, m => m.open), sum(ok, m => m.down))}`);
  print(`  fired per battle ${tally(ok, m => m.launches).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join(', ')}`);
  for (const side of SIDES) print(`  ${side.padEnd(5)} support  ${tally(ok, m => m.support[side]).map(([k, v]) => `${k} ${(v / n).toFixed(1)}`).join(', ') || 'none'} per battle`);

  const sq = sum(ok, m => m.squads);
  print('\nNerves');
  print(`  infantry teams ever pinned ${pct(sum(ok, m => m.pinned), sq)}, shaken ${pct(sum(ok, m => m.shaken), sq)}, refused ${pct(sum(ok, m => m.refused), sq)}, broke ${pct(sum(ok, m => m.broke), sq)} (came back ${pct(sum(ok, m => m.rallied), sum(ok, m => m.broke))}). Pinned ${pct(sum(ok, m => m.pinnedSec), sum(ok, m => m.squadSec))} of the time.`);
  print('\nWhat they believed');
  print(`  wrong type ${pct(c.wrong, c.typed)}, type unknown ${pct(c.unknown, c.unknown + c.typed)}, off by ${(c.error / Math.max(1, c.placed)).toFixed(1)} m on average, outside their own circle ${pct(c.outside, c.placed)}`);
  print('\nTrouble');
  print(`  never moved or fired ${pct(sum(ok, m => m.idle.length), sum(ok, m => m.fielded))} (${words(tally(ok, m => tallyList(m.idle)))}), never fired ${pct(sum(ok, m => m.silent), sum(ok, m => m.fielded))}, vehicles that never fired ${pct(sum(ok, m => m.silentVehicles), sum(ok, m => m.vehicles))}, attackers never within 100 m of an objective ${(sum(ok, m => m.absent) / n).toFixed(1)} a battle`);
  print(`  stuck soldiers ${(sum(ok, m => m.stuckMen) / n).toFixed(2)} and vehicles ${(sum(ok, m => m.stuckVehicles) / n).toFixed(2)} a battle. Orders a minute: blue ${(sum(ok, m => m.orders.blue) / sum(ok, m => m.minutes)).toFixed(0)}, red ${(sum(ok, m => m.orders.red) / sum(ok, m => m.minutes)).toFixed(0)}. Status changes a team a minute ${(sum(ok, m => m.flips) / sum(ok, m => m.squadSec) * 60).toFixed(1)}`);
  for (const m of ok.filter(k => k.stuckList.length).slice(0, 6)) print(`    ${m.id} ${m.attacker}: ${m.stuckList.slice(0, 3).join('; ')}`);
}
// One line for a whole set of battles, to hold two sets next to each other.
export function brief(all, name, print = console.log) {
  const ok = all.filter(m => !m.error), of = (list, f) => (list.length ? `${pct(list.filter(f).length, list.length).padStart(4)}` : ' n/a'), won = side => m => m.winner === side, att = side => ok.filter(m => m.attacker === side), wide = Math.round(100 * Math.sqrt(0.25 / Math.max(1, ok.length)));
  const by = key => [...new Set(ok.map(m => m[key]))].filter(Boolean).sort().map(k => `${k} ${of(ok.filter(m => m[key] === k), m => m.winner !== m.attacker).trim()}`).join(' ');
  print(`${name.padEnd(16)} ${ok.length} battles  blue wins ${of(ok, won('blue'))} (+-${wide})  blue attacks ${of(att('blue'), won('blue'))}  red attacks ${of(att('red'), won('red'))}  defender ${of(ok, m => m.winner !== m.attacker)}  ${min(at(ok.map(m => m.duration), 0.5))} min  men lost ${(100 * mean(ok, m => m.lossShare.blue)).toFixed(0)}/${(100 * mean(ok, m => m.lossShare.red)).toFixed(0)}%${by('style') ? `  defender by style: ${by('style')}` : ''}${all.length > ok.length ? `  FAILED ${all.length - ok.length}` : ''}`);
}
// What one unit does for whoever has it. men, hulls: what its own weapons did to the other side.
const ARMS_OF = { aa: ['aagun'], gunship: ['heli_cannon', 'heli_rocket'], rockets: ['rocket_heavy'], battery: ['artillery'], tank: ['tankgun'], ifv: ['autocannon'], mrap: ['hmg'], technical: ['hmg'] };
export function worthOf(all, name, print = console.log) {
  const ok = all.filter(m => !m.error && m.lab), n = ok.length, won = l => l.filter(m => m.winner === m.lab.owner).length, att = ok.filter(m => m.attacker === m.lab.owner), def = ok.filter(m => m.attacker !== m.lab.owner), foe = m => other(m.lab.owner), arms = ARMS_OF[name] || [];
  const got = (m, table) => sum(arms, w => m[table][foe(m)][w] || 0), men = sum(ok, m => got(m, 'casualties')), hulls = sum(ok, m => got(m, 'wrecks')), of = k => sum(ok, m => m.air[`${m.lab.owner} ${k}`] || 0), theirs = k => sum(ok, m => m.air[`${foe(m)} ${k}`] || 0), kind = { gunship: 'gunship', rockets: 'rockets', battery: 'artillery' }[name], calls = kind ? sum(ok, m => m.calls[`${m.lab.owner} ${kind}`] || 0) : 0, opened = kind ? sum(ok, m => m.calls[`${m.lab.owner} ${kind} opening`] || 0) : 0;
  print(`${(name || 'nothing').padEnd(9)} ${n} battles  owner wins ${pct(won(ok), n).padStart(4)} (+-${Math.round(50 / Math.sqrt(Math.max(1, n)))})  attacking ${pct(won(att), att.length).padStart(4)}  defending ${pct(won(def), def.length).padStart(4)}  as blue ${pct(won(ok.filter(m => m.lab.owner === 'blue')), ok.filter(m => m.lab.owner === 'blue').length)}  men lost own ${(100 * mean(ok, m => m.lossShare[m.lab.owner])).toFixed(0)}% theirs ${(100 * mean(ok, m => m.lossShare[foe(m)])).toFixed(0)}%${arms.length ? `  it hits ${(men / n).toFixed(1)} men and ${(hulls / n).toFixed(2)} vehicles a battle` : ''}${calls ? `, called ${(calls / n).toFixed(2)} times (${opened} of ${calls} as opening fire)` : ''}${calls ? `, ${(men / calls).toFixed(1)} men and ${(hulls / calls).toFixed(2)} vehicles a call` : ''}${of('sorties') ? `  sorties ${of('sorties')}: shot down ${pct(of('gunship down'), of('sorties'))}` : ''}${of('jet in') ? `  own jets ${of('jet in')}, lost ${pct(of('jet down'), of('jet in'))}` : ''}${theirs('jet in') ? `  their jets ${theirs('jet in')}, lost ${pct(theirs('jet down'), theirs('jet in'))}` : ''}`);
}
const tallyList = list => { const o = {}; for (const k of list) o[k] = (o[k] || 0) + 1; return o; };

// ---------- running many at once ----------
export async function runAll(jobs, workers, file = fileURLToPath(import.meta.url)) { // file: the lab of another copy plays with the code of that copy
  const out = new Array(jobs.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(workers, jobs.length) }, () => new Promise((done, fail) => {
    const w = new Worker(file, { workerData: 'lab' }); let at_ = -1;
    const more = () => { if (next >= jobs.length) { w.terminate(); done(); return; } at_ = next++; w.postMessage(jobs[at_]); };
    w.on('message', m => { out[at_] = m; if (process.stderr.isTTY) process.stderr.write(`\r${out.filter(Boolean).length} of ${jobs.length} `); more(); }); w.on('error', fail); more();
  })));
  if (process.stderr.isTTY) process.stderr.write('\r              \r'); return out;
}
const specOf = job => (job.opening ? openingSpec(job.seed, job.difficulty) : makeSpec(job));

if (!isMainThread && workerData === 'lab') {
  parentPort.on('message', job => { let m; try { m = measure(specOf(job), { plain: job.plain }).m; } catch (err) { m = { id: `${job.kind || 'opening'}-${job.seed}-${job.attacker || ''}`, error: err.stack }; } parentPort.postMessage(m); });
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; }, has = name => process.argv.includes(`--${name}`);
  const levels = (arg('level') ?? arg('difficulty') ?? '').split(','), difficulty = levels[0] || undefined, hour = arg('hour') === undefined ? undefined : Number(arg('hour')), works = Number(arg('works', 0)), shaken = Number(arg('shaken', 0)), plain = has('plain'), more = { hour, works, shaken, plain, flak: Number(arg('flak', 0)), free: has('free'), foe: arg('foe'), columns: Number(arg('columns', 1)), size: arg('size'), batteries: Number(arg('guns', 0)), ...(has('armed') ? { armed: true } : {}) };
  if (has('watch')) {
    const [kind, seed, attacker = 'blue'] = arg('watch').split(':');
    watch(specOf(kind === 'opening' ? { opening: true, seed: Number(seed), difficulty } : { kind, seed: Number(seed), attacker, difficulty, ...more, ratio: Number(arg('ratio', 1)), ...(has('unit') ? { unit: arg('unit'), owner: arg('owner', 'blue') } : {}) }), console.log, { every: Number(arg('every', 20)), from: Number(arg('after', 0)), to: Number(arg('until', 1e9)) });
  } else {
    const jobs = [], from = Number(arg('from', 1)), seeds = Number(arg('seeds', 6)), workers = Number(arg('workers', Math.max(1, availableParallelism() - 2)));
    if (has('opening')) for (let i = 0; i < Number(arg('opening', 12)); i++) jobs.push({ opening: true, seed: from + i, difficulty });
    else for (let i = 0; i < seeds; i++) for (const kind of arg('kinds', KINDS.join(',')).split(',')) for (const attacker of arg('attacker', 'blue,red').split(',')) jobs.push({ kind, seed: from + i, attacker, ratio: Number(arg('ratio', 1)), difficulty, ...more });
    if (has('unit')) { // each side and each role in turn, on the same ground
      const names = (arg('unit') && !arg('unit').startsWith('--') ? arg('unit') : '').split(',');
      for (const unit of names) { const list = []; for (const j of jobs) for (const owner of SIDES) list.push({ ...j, ...more, unit: unit || null, owner }); worthOf(await runAll(list, workers), unit); }
      process.exit(0);
    }
    if (has('set') || levels.length > 1) {
      for (const level of levels) for (const dir of ['', ...(has('set') ? arg('set').split(',') : [])]) {
        brief(await runAll(jobs.map(j => ({ ...j, difficulty: level || undefined })), workers, dir ? join(resolve(dir), 'tools', 'lab.mjs') : undefined), `${level}${dir ? ` ${dir.split('/').filter(Boolean).pop()}` : has('set') ? ' this copy' : ''}`.trim());
      }
      process.exit(0);
    }
    const all = await runAll(jobs, workers);
    if (has('list')) for (const m of all) if (!m.error) console.log(`${m.id.padEnd(20)} ${m.attacker.padEnd(4)} attacks, ${m.winner.padEnd(4)} wins by ${m.reason.padEnd(10)} ${min(m.duration).padStart(4)} min  points ${m.value.blue}/${m.value.red}  losses ${(m.lossShare.blue * 100) | 0}/${(m.lossShare.red * 100) | 0}%  taken ${m.taken}  contact ${m.seen?.toFixed(0)} s  radio ${(m.radio.blue / m.minutes).toFixed(1)}/min`);
    report(all);
    if (has('json')) writeFileSync(arg('json'), JSON.stringify(all, null, 1));
  }
}
