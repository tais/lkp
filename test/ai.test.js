import test from 'node:test';
import assert from 'node:assert/strict';
import { generateMap } from '../src/tactical/mapgen.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { TICK } from '../src/core/constants.js';
import { RNG } from '../src/core/rng.js';
import { makeSquad } from '../src/world/roster.js';
import { createCommander } from '../src/tactical/ai.js';
import { Battle } from '../src/tactical/battle.js';
import { debrief, sampleReplay } from '../src/tactical/replay.js';

// A battle without shooting: squads walk in straight lines, contacts are put on the map by hand.
// Enemy soldiers, squads and hidden parts of contacts throw when the commander looks at them without the right to.
const maps = new Map();
function mapOf(kind, seed) { const k = kind + seed; if (!maps.has(k)) maps.set(k, generateMap({ id: 'm', seed, kind, biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, links: [{ edge: 'west' }, { edge: 'east' }], hour: 12 })); return maps.get(k); }
class Fake {
  constructor({ kind = 'village', seed = 11, attacker = 'blue', difficulty, blue = [], red = [] } = {}) {
    Object.assign(this, { map: mapOf(kind, seed), time: 0, tick: 0, phase: 'live', squads: [], soldiers: [], vehicles: [], drones: [], events: [], cmds: [], n: 0 });
    this.spec = { id: 'b', seed, attacker, entry: { blue: 'west', red: 'east' }, difficulty }; this.rng = new RNG(seed);
    this.objectives = this.map.objectives.map(o => ({ ...o, owner: attacker === 'blue' ? 'red' : 'blue', progress: 0 }));
    const side = () => ({ contacts: [], support: 0, pendingSupport: [], forceMorale: 90, delegated: true }); this.sides = { blue: side(), red: side() };
    this.visible = { blue: new Set(), red: new Set() };
    blue.forEach((t, i) => this.add('blue', t, 20, 55 + i * 9)); red.forEach((t, i) => this.add('red', t, 236, 55 + i * 9));
  }
  add(side, type, x, y) {
    const r = makeSquad(this.rng, side, type), def = UNIT_TYPES[type], id = 'q' + this.n++;
    const sq = { id, roster: r, side, type, def, kind: def.kind, name: r.name, soldierIds: [], vehicleId: null, x, y, facing: 0, order: { type: 'hold', x, y }, queue: [], status: { key: 'ready', text: '' }, morale: 75, suppression: 0, ammo: 1, active: true };
    r.soldiers.forEach(m => { const s = { id: m.id, squadId: id, side, x, y, state: 'ok', smokes: def.smoke || 0, weapon: { key: 'carbine' }, crew: def.kind === 'vehicle', xp: 0.5 }; sq.soldierIds.push(s.id); this.soldiers.push(s); });
    if (def.kind === 'vehicle') { sq.vehicleId = 'v' + id; this.vehicles.push({ id: sq.vehicleId, squadId: id, side, type, x, y, heading: 0, turret: 0, speed: 0, hp: def.vehicle.hp, maxHp: def.vehicle.hp, state: 'ok' }); }
    this.squads.push(sq); return sq;
  }
  get(list, id) { return list.find(e => e.id === id) || null; }
  squad(id) { return this.guard(this.get(this.squads, id)); } soldier(id) { return this.guard(this.get(this.soldiers, id)); } vehicle(id) { return this.guard(this.get(this.vehicles, id)); }
  squadsOf(side) { assert.equal(side, this.eyes || side, 'asked for the other side'); return this.squads.filter(s => s.side === side); } emit(e) { this.events.push(e); }
  guard(e) { if (this.eyes && e) assert.ok(e.side === this.eyes || this.visible[this.eyes].has(e.id), 'looked at a hidden enemy'); return e; }
  contact(side, kind, x, y, o = {}) {
    const c = { id: 'c' + this.n++, side, kind, count: 4, x, y, error: 4, confidence: 0.85, firstSeen: this.time, lastSeen: this.time, visible: false, sourceSquadId: null, heard: false, ...o };
    Object.defineProperty(c, '_truth', { get() { throw new Error('read the truth behind a contact'); } }); this.sides[side].contacts.push(c); return c;
  }
  command(side, cmd) {
    assert.equal(cmd.by, 'ai'); this.cmds.push({ t: this.time, side, ...cmd });
    if (cmd.type === 'order') for (const id of cmd.squadIds) { const s = this.get(this.squads, id), o = { type: cmd.order, x: cmd.x, y: cmd.y, contactId: cmd.contactId, facing: cmd.facing }; assert.equal(s.side, side); assert.ok(o.x > 0 && o.x < 256 && o.y > 0 && o.y < 192); if (cmd.queue) s.queue.push(o); else { s.order = o; s.queue = []; } }
    if (cmd.type === 'support') { this.sides[side].support -= 20; this.sides[side].pendingSupport.push({ kind: cmd.kind, x: cmd.x, y: cmd.y, eta: 10 }); }
    return { ok: true };
  }
  walk() {
    for (const s of this.squads) {
      if (!s.active) continue; const o = s.order, d = Math.hypot(o.x - s.x, o.y - s.y), v = (s.def.kind === 'vehicle' ? 6 : 2) * (o.type === 'fast' ? 1.8 : 1) * TICK; let moving = false;
      if (o.type !== 'hold' && o.type !== 'fire' && o.type !== 'smoke' && d > 1) { moving = true; const k = Math.min(1, v / d), dx = (o.x - s.x) * k, dy = (o.y - s.y) * k; s.x += dx; s.y += dy; for (const id of s.soldierIds) { const m = this.get(this.soldiers, id); m.x += dx; m.y += dy; } if (s.vehicleId) { const m = this.get(this.vehicles, s.vehicleId); m.x += dx; m.y += dy; } }
      else if (s.queue.length) s.order = s.queue.shift(); else if (o.type === 'move' || o.type === 'fast') s.order = { type: 'hold', x: s.x, y: s.y };
      if (!['pinned', 'broken'].includes(s.status.key)) s.status.key = moving ? 'moving' : 'ready';
    }
    for (const o of this.objectives) { const near = side => this.squads.some(s => s.active && s.side === side && Math.hypot(s.x - o.x, s.y - o.y) < o.r); const b = near('blue'), r = near('red'); if (b && !r) o.owner = 'blue'; else if (r && !b) o.owner = 'red'; }
  }
  run(seconds, commanders, each) { for (let i = 0; i < seconds / TICK; i++) { this.tick++; this.time = this.tick * TICK; if (each) each(this); for (const c of commanders) { this.eyes = c.side; c.step(TICK); this.eyes = null; } this.walk(); } return this; }
  orders(side) { return this.cmds.filter(c => c.side === side && c.type === 'order'); }
}
const FULL = ['rifle', 'rifle', 'assault', 'engineer', 'rifle', 'mg', 'sniper', 'at', 'mortar', 'ifv'], REDS = ['militia', 'regular', 'regular', 'mg', 'mg', 'rpg', 'sniper', 'mortar', 'technical', 'militia'];

for (const kind of ['village', 'urban', 'farmland', 'industrial', 'airfield']) test(`attack: takes every objective of an undefended ${kind}`, () => {
  const b = new Fake({ kind, blue: FULL }), c = createCommander(b, 'blue'); b.run(480, [c], k => { for (const o of k.objectives) if (o.owner === 'blue') o.held = true; });
  assert.ok(b.objectives.every(o => o.owner === 'blue'), b.objectives.map(o => `${o.name}:${o.owner}`).join(' ') + ' stage ' + (c.effort && c.effort.stage));
  assert.ok(b.orders('blue').length < 420, `${b.orders('blue').length} orders in eight minutes`);
});

test('attack: fire group, manoeuvre from another direction, and smoke over open ground', () => {
  const b = new Fake({ kind: 'village', blue: FULL }), c = createCommander(b, 'blue'); let effort = null; b.run(140, [c], k => { if (!effort && c.effort && c.effort.stage === 'move') effort = JSON.parse(JSON.stringify(c.effort)); });
  assert.ok(effort); assert.ok(effort.base.length >= 1, 'a base of fire'); assert.equal(effort.groups.length, 2); const [p, q] = effort.groups, diff = Math.abs(Math.atan2(Math.sin(p.bearing - q.bearing), Math.cos(p.bearing - q.bearing)));
  assert.ok(diff > 0.5, `approaches ${(diff * 57).toFixed(0)} degrees apart`); assert.ok(effort.reserve.length >= 1);
  b.run(200, [c]); const smokes = b.orders('blue').filter(o => o.order === 'smoke'); assert.ok(smokes.length >= 1, 'no smoke at all'); assert.ok(smokes.length < 30);
});

test('attack: suppresses believed positions and never calls shells on its own men', () => {
  const b = new Fake({ kind: 'village', blue: FULL }), c = createCommander(b, 'blue'); b.sides.blue.support = 200; const near = [];
  const target = b.objectives.reduce((p, q) => (p.x < q.x ? p : q)); const mg = b.contact('blue', 'mg', target.x + 3, target.y + 2);
  b.run(260, [c], k => { mg.lastSeen = k.time; mg.confidence = 0.9; mg.error = 4; for (const d of k.cmds.filter(e => e.type === 'support' && (e.kind === 'artillery' || e.kind === 'airstrike') && !e.seen)) { d.seen = true; near.push(Math.min(...k.squads.map(s => Math.hypot(s.x - d.x, s.y - d.y)))); } });
  assert.ok(b.orders('blue').some(o => o.order === 'fire' && o.contactId === mg.id), 'shot at the contact'); for (const d of near) assert.ok(d > 25, `friends ${d.toFixed(0)} m from the shells`);
  assert.ok(near.length >= 1, 'used its support');
});

test('attack: pulls back a spent team and tries another way when a flank fails', () => {
  const b = new Fake({ kind: 'village', blue: ['rifle', 'rifle', 'rifle', 'rifle', 'mg', 'rifle'] }), c = createCommander(b, 'blue'); const o0 = b.objectives.reduce((p, q) => (p.x < q.x ? p : q)); b.contact('blue', 'mg', o0.x, o0.y); let hit = null, bearing = null; const spent = new Set();
  b.run(400, [c], k => { for (const id in c.role) if (c.role[id].job === 'spent') spent.add(id); for (const x of k.sides.blue.contacts) x.lastSeen = k.time; if (!hit && c.effort && c.effort.stage === 'assault' && c.effort.groups[0].tick) { const g = c.effort.groups[0]; bearing = g.bearing; hit = g.ids.slice(); for (const id of hit) { const s = k.get(k.squads, id); s.soldierIds.slice(0, 3).forEach(m => { k.get(k.soldiers, m).state = 'dead'; }); } } if (hit) for (const o of k.objectives) o.owner = 'red'; });
  assert.ok(hit, 'an assault went in'); assert.ok(c.bad.some(x => x.bearing === bearing), 'remembers the approach that failed'); for (const id of hit) { const s = b.get(b.squads, id); assert.ok(spent.has(id), 'taken out of the line'); assert.ok(s); }
});

test('defence: objectives covered in depth, machine guns cross fire, a reserve', () => {
  for (const kind of ['village', 'urban', 'farmland']) {
    const b = new Fake({ kind, red: REDS }), c = createCommander(b, 'red'); b.run(200, [c]);
    for (const o of b.objectives) assert.ok(b.squads.some(s => Math.hypot(s.x - o.x, s.y - o.y) < o.r + 8), `${kind}: nobody at ${o.name}`);
    assert.ok(b.orders('red').some(o => o.order === 'ambush'), 'somebody lies in wait'); assert.ok(Object.values(c.role).some(r => r.job === 'reserve'), 'keeps a reserve');
    const late = b.orders('red').filter(o => o.t > 150).length; assert.ok(late < 12, `${kind}: still shuffling, ${late} orders`);
  }
});

test('defence: retakes a lost objective', () => {
  const b = new Fake({ kind: 'village', red: REDS }), c = createCommander(b, 'red'); b.run(150, [c]); const o = b.objectives[0];
  for (const s of b.squads) if (Math.hypot(s.x - o.x, s.y - o.y) < o.r + 15) { s.active = false; } o.owner = 'blue'; b.run(150, [c]);
  assert.equal(o.owner, 'red'); assert.ok(b.cmds.length < 500);
});

test('missiles go for armour, vehicles back away from it', () => {
  const b = new Fake({ kind: 'farmland', blue: ['at', 'rifle', 'rifle', 'mrap'] }), c = createCommander(b, 'blue'); b.run(30, [c]); const at = b.squads[0];
  let spot = null; for (let d = 40; d < 120 && !spot; d += 5) for (let a = -3; a <= 3; a += 0.2) { const x = at.x + Math.cos(a) * d, y = at.y + Math.sin(a) * d; if (b.map.inside(x, y) && b.map.los(at.x, at.y, x, y) > 0.5) { spot = { x, y }; break; } }
  assert.ok(spot); const k = b.contact('blue', 'tank', spot.x, spot.y, { visible: true }); b.run(12, [c]); assert.ok(b.orders('blue').some(o => o.contactId === k.id && o.squadIds[0] === at.id && o.order === 'fire'));
  b.sides.blue.contacts.length = 0; const car = b.squads.find(s => s.type === 'mrap'); let near = null; for (const d of [45, 35, 55, 65, 28]) for (let a = 0; a < 6.2 && !near; a += 0.1) { const x = car.x + Math.cos(a) * d, y = car.y + Math.sin(a) * d; if (b.map.inside(x, y) && b.map.los(car.x, car.y, x, y) > 0.5) near = { x, y }; }
  assert.ok(near); b.contact('blue', 'at', near.x, near.y, { visible: false }); b.run(30, [c], k => { for (const x of k.sides.blue.contacts) x.lastSeen = k.time; });
  assert.ok(b.map.los(car.x, car.y, near.x, near.y) < 0.2 || Math.hypot(car.x - near.x, car.y - near.y) > 105 || b.orders('blue').some(o => o.squadIds[0] === car.id && o.order === 'fast' && o.t > 44), 'drives out of sight, or as far as the square it picked');
});

test('acts on men it can see even before anybody has reported them', () => {
  const b = new Fake({ kind: 'farmland', blue: ['rifle', 'mg', 'rifle'], red: ['regular'] }), c = createCommander(b, 'blue'), foe = b.squads.find(s => s.side === 'red');
  b.run(20, [c]); assert.equal(c.foes.length, 0, 'knows nothing yet'); for (const id of foe.soldierIds.slice(0, 2)) b.visible.blue.add(id); b.run(5, [c]); assert.equal(c.foes.length, 1); assert.equal(c.foes[0].kind, 'infantry');
});

test('the lieutenant stays out of it until he is asked, then takes over cleanly', () => {
  const b = new Fake({ blue: ['rifle', 'rifle', 'mg'] }), c = createCommander(b, 'blue'); b.sides.blue.delegated = false; b.run(20, [c]); assert.equal(b.cmds.length, 0); b.sides.blue.delegated = true; b.run(40, [c]); assert.ok(b.cmds.length > 0); assert.ok(b.events.some(e => e.t === 'radio' && e.side === 'blue'), 'explains himself');
  const n = b.cmds.length; b.sides.blue.delegated = false; b.run(20, [c]); assert.equal(b.cmds.length, n); b.sides.blue.delegated = true; b.run(30, [c]); assert.ok(b.cmds.length > n);
});

test('difficulty changes the pace, not the knowledge', () => {
  const first = {}; for (const d of ['easy', 'normal', 'hard']) { const b = new Fake({ red: REDS, attacker: 'red', difficulty: d }), c = createCommander(b, 'red'); let at = 0; b.run(400, [c], k => { if (!at && c.effort && ['assault', 'mass'].includes(c.effort.stage)) at = k.time; }); first[d] = { at, groups: c.level.groups }; assert.ok(at > 0, d); } assert.ok(first.easy.groups < first.hard.groups);
});

test('the same battle gives the same orders, and thinking is cheap', () => {
  const run = () => { const b = new Fake({ blue: FULL, red: REDS }), cs = [createCommander(b, 'blue'), createCommander(b, 'red')]; b.contact('blue', 'mg', 150, 90); b.run(120, cs); return b; };
  const strip = b => JSON.stringify(b.cmds); assert.equal(strip(run()), strip(run()));
  const b = new Fake({ blue: FULL, red: REDS }), cs = [createCommander(b, 'blue'), createCommander(b, 'red')]; for (let i = 0; i < 10; i++) { b.contact('blue', 'infantry', 120 + i * 9, 40 + i * 11); b.contact('red', 'infantry', 60 + i * 9, 40 + i * 11); } b.run(20, cs);
  let ms = 0, worst = 0, n = 0; for (let i = 0; i < 1500; i++) { b.tick++; b.time = b.tick * TICK; for (const c of b.sides.blue.contacts) { c.lastSeen = b.time; if (i % 50 === 0) c.x = 60 + (c.x * 7 + i) % 150; } const t = performance.now(); for (const c of cs) c.step(TICK); const d = performance.now() - t; ms += d; worst = Math.max(worst, d); n++; b.walk(); }
  assert.ok(ms / n < 0.8, `${(ms / n).toFixed(3)} ms a step`); console.log(`   commanders: ${(ms / n).toFixed(3)} ms a step, worst ${worst.toFixed(1)} ms`);
});

// ---------- the real thing ----------
function realBattle(seed, kind, attacker, hour = 12) {
  const r = new RNG(seed), mk = (side, list) => list.map(t => makeSquad(r, side, t));
  return { id: 'r' + seed, seed, territoryId: 't1', name: 'Karford', kind, biome: 'temperate', attacker, entry: { blue: 'west', red: 'east' }, forces: { blue: mk('blue', ['rifle', 'rifle', 'assault', 'mg', 'sniper', 'at', 'mortar', 'ifv']), red: mk('red', ['militia', 'regular', 'regular', 'mg', 'mg', 'rpg', 'sniper', 'technical', 'mortar']) }, supportPoints: { blue: 100, red: 80 }, supply: { blue: 1, red: 1 }, hour, links: [{ edge: 'west' }, { edge: 'east' }] };
}
function fight(spec, until = 960) { const b = new Battle(spec), seen = { blue: 0, red: 0 }, talk = []; b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); let ms = 0; while (b.phase === 'live' && b.time < until) { const t = performance.now(); b.step(); ms += performance.now() - t; for (const s of ['blue', 'red']) seen[s] = Math.max(seen[s], b.sides[s].contacts.length); for (const e of b.drainEvents()) if (e.t === 'radio' && e.side === 'blue') talk.push(e.text); } return { b, seen, talk, step: ms / b.tick }; }

test('two commanders fight real battles to the end, quickly, and leave a story behind', () => {
  let slowest = 0;
  for (const [seed, kind, attacker, hour] of [[31, 'village', 'blue', 12], [32, 'urban', 'red', 1], [33, 'farmland', 'blue', 6], [34, 'industrial', 'red', 15], [35, 'airfield', 'blue', 20]]) {
    const { b, seen, talk, step } = fight(realBattle(seed, kind, attacker, hour)); assert.equal(b.phase, 'over', kind); slowest = Math.max(slowest, step);
    assert.ok(seen.blue <= 15 && seen.red <= 15); assert.ok(talk.length / b.time < 0.6, `${kind}: ${talk.length} messages in ${b.time.toFixed(0)} s`); for (const t of talk) assert.ok(!/undefined|null|NaN|[\u2013\u2014]/.test(t), t);
    const m = debrief(b); assert.ok(m.length >= 3 && m.length <= 7, `${kind}: ${m.length} moments`); for (const k of m) { assert.ok(!/undefined|null|NaN|Infinity|[\u2013\u2014]/.test(k.title + k.detail), k.detail); assert.ok(k.time >= 0 && k.time <= b.recorder.duration + 1); }
    assert.ok(b.recorder.bytes < 6e6); const s = sampleReplay(b.recorder, b.recorder.duration / 2); assert.equal(s.soldiers.length > 60, true); assert.ok(s.soldiers.every(k => Number.isFinite(k.x) && Number.isFinite(k.facing)));
  }
  console.log(`   real battles: ${slowest.toFixed(2)} ms a step at most on average`);
});

test('a real battle replays exactly from its log', () => {
  const spec = realBattle(77, 'village', 'red'), { b } = fight(spec, 150), c = Battle.replay(spec, b.log, { until: b.time });
  const state = k => JSON.stringify([k.tick, k.soldiers.map(s => [s.id, s.x, s.y, s.state]), k.sides.blue.contacts, k.sides.red.contacts, k.intel.log.length]); assert.equal(state(c), state(b));
});

test('who ran twice rests before he is sent anywhere, and never on the side of the men he ran from', () => {
  const b = new Fake({ kind: 'village', blue: ['rifle', 'rifle', 'rifle', 'rifle', 'mg', 'rifle'] }), c = createCommander(b, 'blue'), o = b.objectives.reduce((p, q) => (p.x < q.x ? p : q)); b.run(40, [c]);
  const s = b.squadsOf('blue')[0], foe = b.contact('blue', 'infantry', Math.min(200, s.x + 60), s.y), from = b.time; s.breaks = 2; s.broken = true; s.status.key = 'broken'; b.run(2, [c], k => { for (const x of k.sides.blue.contacts) x.lastSeen = k.time; });
  s.broken = false; s.status.key = 'ready'; s.morale = 50; const away = Math.hypot(foe.x - s.x, foe.y - s.y), rallied = b.time;
  b.run(24, [c], k => { for (const x of k.sides.blue.contacts) x.lastSeen = k.time; }); const told = b.cmds.filter(k => k.type === 'order' && k.squadIds[0] === s.id && k.t > rallied); assert.ok(from < rallied && o); assert.equal(c.role[s.id].job, 'spent');
  for (const k of told) if (k.order !== 'smoke') assert.ok(Math.hypot(foe.x - k.x, foe.y - k.y) > away - 12, `sent ${k.order} to ${k.x},${k.y}, ${Math.hypot(foe.x - k.x, foe.y - k.y).toFixed(0)} m from them, was ${away.toFixed(0)}`);
});

test('air defence keeps the place it backed off to, and alone it does not wait for infantry', () => {
  const b = new Fake({ kind: 'farmland', seed: 5, attacker: 'blue', red: ['regular', 'regular', 'regular', 'mg', 'aa'] }), c = createCommander(b, 'red'); b.run(60, [c]); const aa = b.squadsOf('red').find(q => q.type === 'aa');
  for (const q of b.squadsOf('red')) if (q !== aa && Math.hypot(q.x - aa.x, q.y - aa.y) < 60) { q.active = false; } const t0 = b.time; let spot = null;
  const at = [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ x: aa.x + Math.cos(i * Math.PI / 4) * 32, y: aa.y + Math.sin(i * Math.PI / 4) * 32 })).find(p => b.map.los(aa.x, aa.y, p.x, p.y) > 0.4); assert.ok(at, 'no open ground around it'); b.contact('red', 'infantry', at.x, at.y, { visible: true, error: 1 });
  b.run(28, [c], k => { for (const x of k.sides.red.contacts) x.lastSeen = k.time; }); const told = b.cmds.filter(k => k.type === 'order' && k.squadIds[0] === aa.id && k.t > t0), first = told.find(k => k.order === 'fast'); assert.ok(first, 'it drives away'); spot = first;
  for (const k of told.filter(q => q.t > first.t)) assert.ok(Math.hypot(k.x - spot.x, k.y - spot.y) < 14, `called back to ${k.x},${k.y} at ${k.t.toFixed(0)} s, it had gone to ${spot.x},${spot.y}`);
});
