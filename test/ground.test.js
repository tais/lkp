// Ground decides battles: who holds a place, when a force gives up, and whether the commander goes about it sensibly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { T } from '../src/data/tiles.js';
import { makeSquad, RNG } from '../src/world/roster.js';
import { onField, describeCause } from '../src/tactical/morale.js';
import { canBear } from '../src/tactical/movement.js';
import { makeSpec } from '../tools/lab.mjs';

const KINDS = ['village', 'urban', 'industrial', 'farmland', 'airfield'], dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const PLACES = [{ id: 'o1', name: 'the church', x: 90, y: 60, r: 10 }, { id: 'o2', name: 'the mill', x: 128, y: 96, r: 10 }, { id: 'o3', name: 'the farm', x: 166, y: 130, r: 10 }];
function field(objectives, build) {
  const m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } };
  m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = objectives.map(o => ({ ...o })); if (build) build(m); m.dirty.length = 0; return m;
}
// Two sides without commanders. Blue attacks.
function quiet(blue, red, { objectives = [PLACES[1]], build = null } = {}) {
  const rng = new RNG(5), map = field(objectives, build), forces = { blue: blue.map((t, i) => makeSquad(rng, 'blue', t, `Viper ${i + 1}`)), red: red.map((t, i) => makeSquad(rng, 'red', t, `Boar ${i + 1}`)) };
  const b = new Battle({ id: 'b1', seed: 5, territoryId: 't1', name: 'Karford', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 12, links: [] }, { map });
  b.command('red', { type: 'delegate', on: false }); b.sides.red.zone = map.zones.east; b._deploy('red'); for (const q of b.squads) { q.order.type = 'hold'; q.order.done = true; }
  b.command('blue', { type: 'begin' }); return b;
}
const run = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); if (each) each(); } };
const men = (b, sq) => sq.soldierIds.map(id => b.soldier(id)).filter(onField), kill = s => { s.state = 'dead'; s.health = 0; };
const ceasefire = b => { for (const s of [...b.soldiers, ...b.vehicles]) s.lookAt = 1e9; };
const own = (b, id, side) => { const o = b.objectives.find(k => k.id === id); o.owner = side; o.progress = side === 'blue' ? 1 : -1; };

test('a place goes to the side with clearly more fighting men inside, the last defender need not be found', () => {
  const b = quiet(['rifle', 'rifle'], ['regular']), o = b.objectives[0]; ceasefire(b); b._stand(b.squads[0], 124, 94, 0); b._stand(b.squads[1], 126, 101, 0); b._stand(b.squads[2], 134, 96, Math.PI);
  men(b, b.squads[2]).slice(3).forEach(kill); run(b, 40); assert.equal(o.owner, 'blue', 'ten against two');
  const c = quiet(['rifle', 'rifle'], ['regular', 'regular']); ceasefire(c); c._stand(c.squads[0], 124, 94, 0); c._stand(c.squads[2], 134, 96, Math.PI); c._stand(c.squads[3], 131, 101, Math.PI); men(c, c.squads[3]).slice(2).forEach(kill);
  run(c, 20); assert.equal(c.objectives[0].progress, -1, 'five against seven takes nothing');
});

test('men with their heads down hold nothing', () => {
  const b = quiet(['rifle'], ['regular']), o = b.objectives[0]; ceasefire(b); b._stand(b.squads[0], 124, 96, 0); b._stand(b.squads[1], 134, 96, Math.PI);
  run(b, 10); assert.equal(o.progress, -1, 'five against five'); run(b, 14, () => { for (const s of men(b, b.squads[1])) { s.suppression = 95; s.state = 'pinned'; } }); assert.ok(o.progress > -0.1, `only ${o.progress}`);
});

test('the last place is fought out: a beaten defence does not give up while the attacker is inside it or holds everything', () => {
  const b = quiet(['rifle', 'rifle', 'rifle'], ['regular', 'regular', 'regular'], { objectives: PLACES }); ceasefire(b); own(b, 'o1', 'blue'); own(b, 'o2', 'blue'); run(b, 16);
  for (const sq of b.squads.slice(4)) men(b, sq).forEach(kill); men(b, b.squads[3]).slice(1).forEach(kill); b._stand(b.squads[0], 166, 130, 0);
  run(b, 27); assert.equal(b.phase, 'live'); assert.ok(b.sides.red.forceMorale < 4, `${b.sides.red.forceMorale}`); run(b, 40); assert.equal(b.result.reason, 'objectives'); assert.equal(b.result.winner, 'blue');
  // The same losses with nobody at his last place: he is simply beaten.
  const c = quiet(['rifle', 'rifle', 'rifle'], ['regular', 'regular', 'regular'], { objectives: PLACES }); ceasefire(c); own(c, 'o1', 'blue'); own(c, 'o2', 'blue'); run(c, 16);
  for (const sq of c.squads.slice(4)) men(c, sq).forEach(kill); men(c, c.squads[3]).slice(1).forEach(kill); run(c, 40); assert.equal(c.result.reason, 'collapse');
});

test('lost ground weighs on the men who are left, and they can say so', () => {
  const calm = quiet(['rifle'], ['regular'], { objectives: PLACES }), b = quiet(['rifle'], ['regular'], { objectives: PLACES }); for (const k of [calm, b]) ceasefire(k); own(b, 'o1', 'blue'); own(b, 'o2', 'blue');
  run(calm, 100); run(b, 100); const q = b.squads[1]; assert.ok(q.morale < calm.squads[1].morale - 15, `${q.morale} against ${calm.squads[1].morale}`); assert.ok(b.squads[0].morale >= calm.squads[0].morale - 1, 'the attacker does not mind');
  assert.equal(describeCause(b, q, 'nerve'), 'the enemy has the church'); b.sides.red.forceMorale = 5; assert.equal(describeCause(b, q, 'nerve'), 'the whole force is falling apart');
});

test('a missile gunner whose target slips behind a corner looks for another spot', () => {
  const b = quiet(['at'], ['technical'], { build: m => { for (let y = 90; y <= 97; y++) m.set(70, y, T.WALL); } }), sq = b.squads[0], v = b.vehicles[0]; b._stand(sq, 60, 96, 0); b._stand(b.squads[1], 150, 96, Math.PI);
  const g = men(b, sq).find(s => s.weapon.key === 'atgm'); g.x = 66; g.y = 95; g.goal = { x: 66, y: 95 }; for (const s of [...b.soldiers, v]) if (s.side === 'red') s.lookAt = 1e9; assert.ok(!canBear(b.map, g.x, g.y, v.x, v.y));
  // When the order comes in he believes the car stands further south, and there he has a line.
  const c = { id: 'k1', side: 'blue', kind: 'vehicle', count: 3, x: 150, y: 170, error: 3, confidence: 0.9, firstSeen: 0, lastSeen: 0, visible: false, sourceSquadId: sq.id, heard: false, _truth: { squadId: b.squads[1].id } }; b.sides.blue.contacts = [c]; assert.ok(canBear(b.map, g.x, g.y, c.x, c.y));
  b.command('blue', { type: 'order', squadIds: [sq.id], order: 'fire', x: c.x, y: c.y, contactId: 'k1' }); let view = 0;
  run(b, 25, () => { b.sides.blue.contacts = [c]; c.lastSeen = b.time; if (b.time > 1) { c.x = v.x; c.y = v.y; } if (!g.moving && b.map.los(g.x, g.y, v.x, v.y) > 0.1) view += 0.1; }); assert.ok(view > 5, `he is still at ${g.x.toFixed(1)},${g.y.toFixed(1)}`);
});

test('a car that starts on top of a tree stump gets away, also when it has to turn first', () => {
  const b = quiet(['technical'], ['regular'], { build: m => m.set(59, 96, T.TREE) }), sq = b.squads[0], v = b.vehicles[0]; ceasefire(b); b._stand(sq, 60, 96, 0); v.x = 60.3; v.y = 96.5; v.heading = 0;
  b.command('blue', { type: 'order', squadIds: [sq.id], order: 'move', x: 74, y: 89 }); v.path = [{ x: 60.5, y: 96.5 }, { x: 58.5, y: 93.5 }, { x: 74, y: 89 }]; v.pi = 1; v.final = v.path[2];
  run(b, 25); assert.ok(dist(v, { x: 74, y: 89 }) < 4, `after 25 s it stands at ${v.x.toFixed(1)},${v.y.toFixed(1)}`);
});

// ---- the commander, in whole battles ----
function watched(kind, seed, attacker, each) {
  const b = new Battle(makeSpec({ kind, seed, attacker })); for (const side of ['blue', 'red']) b.command(side, { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); const C = b.commanders[attacker]; let effort = null, stage = null, n = 0;
  while (b.phase === 'live' && b.time < 420) { b.step(); b.drainEvents(); const e = C.effort; if (e && (e !== effort || e.stage !== stage)) { if (e !== effort) n++; each(b, C, e, n); } effort = e; stage = e && e.stage; } return b;
}
test('an attack is planned around what the enemy still holds, and goes in together', () => {
  let plans = 0, launches = 0, apart = 0;
  for (const [i, kind] of KINDS.entries()) for (const attacker of ['blue', 'red']) watched(kind, 71 + i, attacker, (b, C, e, n) => {
    const o = b.objectives.find(k => k.id === e.obj), others = b.objectives.filter(k => k !== o && k.owner === C.foe);
    if (e.stage === 'move') { plans++; for (const g of e.groups) for (const k of others) assert.ok(dist(g, k) >= k.r + 17, `${kind}: forms up inside ${k.name}, which he still holds`); }
    if (e.stage !== 'assault' || e.second) return; const team = e.groups.flatMap(g => g.ids).map(id => C.infoOf(id)).filter(s => s && !s.veh); if (team.length < 2) return; launches++; const d = team.map(s => dist(s, o)); if (Math.max(...d) - Math.min(...d) > 45) apart++;
  });
  assert.ok(plans >= 15, `${plans} plans`); assert.ok(launches >= 10, `${launches} launches`); assert.ok(apart <= launches * 0.2, `${apart} of ${launches} assaults went in piecemeal`);
});

test('the start: vehicles let the men go first, and nobody forms up in full view when there is a choice', () => {
  let seen = 0, n = 0;
  for (const [i, kind] of KINDS.entries()) for (const attacker of ['blue', 'red']) {
    const b = new Battle(makeSpec({ kind, seed: 81 + i, attacker })), C = b.commanders[attacker]; assert.ok(C.eyes, 'has looked at the map'); for (const q of b.squadsOf(attacker)) { n++; const c = Math.floor(q.y / 8) * 32 + Math.floor(q.x / 8); if (C.eyes[c] > 0.6) seen++; }
    for (const side of ['blue', 'red']) b.command(side, { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); run(b, 46); const orders = b.log.filter(l => l.side === attacker && l.cmd.type === 'order');
    const men = orders.find(l => b.squad(l.cmd.squadIds[0]).kind !== 'vehicle'); assert.ok(men, `${kind}: nobody goes`); for (const l of orders) if (b.squad(l.cmd.squadIds[0]).kind === 'vehicle' && !b.squad(l.cmd.squadIds[0]).def.stores /* a supply truck that is shot at gets out of there, that is no start */) assert.ok(l.tick >= men.tick, `${kind}: engines at ${l.tick / 10} s, men at ${men.tick / 10} s`);
  }
  assert.ok(seen < n * 0.25, `${seen} of ${n} teams in full view`);
});
