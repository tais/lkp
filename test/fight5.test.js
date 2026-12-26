// Bigger battles, guns that count and supply trucks: tubes instead of support points, all guns at once, what comes home, field sizes, a lieutenant for one task
// force, ten squads sent to one place, and thinking that is spread so that no step takes long.
import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { Battle } from '../src/tactical/battle.js';
import { makeTubes, retube, reloadOf, spreadOf } from '../src/tactical/tubes.js';
import { wants } from '../src/tactical/stores.js';
import { BattleMap } from '../src/tactical/map.js';
import { makeSquad } from '../src/world/roster.js';
import { RNG } from '../src/core/rng.js';
import { FIELDS } from '../src/core/constants.js';
import { SUPPORT, UNIT_TYPES } from '../src/data/units.js';
import { WEAPONS } from '../src/data/weapons.js';
import { hitVehicle } from '../src/tactical/combat.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), clone = v => JSON.parse(JSON.stringify(v));
const gun = (squadId, o = {}) => ({ squadId, groupId: 'g1', name: 'Castle', territoryId: 'x', place: 'Ashby', missions: 3, skill: 0, ...o });
const FIRE = (o = {}) => ({ guns: [gun('b1'), gun('b2')], rockets: [], gunships: [], fields: 1, airDefence: 0, ...o });
function field(w = 256, h = 192) { // open ground, a town in name only
  const m = new BattleMap(w, h); m.objectives = [{ id: 'o1', name: 'the barn', x: w * 0.6, y: h / 2, r: 10 }]; m.exits = ['west', 'east'].map(edge => ({ edge, pos: h / 2 })).concat(['north', 'south'].map(edge => ({ edge, pos: w / 2 })));
  m.zones = { west: { x: 0, y: 0, w: 30, h }, east: { x: w - 30, y: 0, w: 30, h }, north: { x: 0, y: 0, w, h: 30 }, south: { x: 0, y: h - 30, w, h: 30 } }; return m;
}
function spec(blue, red, o = {}) {
  const rng = new RNG(o.seed || 5), side = (s, l) => l.map((t, i) => ({ ...makeSquad(rng, s, t.type || t, `${s === 'blue' ? 'Castle' : 'Boar'} ${i + 1}`), ...(typeof t === 'object' ? t : {}) }));
  return { id: 'f5', seed: o.seed || 5, territoryId: 't', name: 'Karford', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces: { blue: side('blue', blue), red: side('red', red) }, supply: { blue: 1, red: 1 }, hour: 12, links: [], fire: { blue: FIRE(o.blueFire), red: FIRE(o.redFire) }, ...(o.field ? { field: o.field } : {}), ...(o.supply ? { supply: o.supply } : {}) };
}
// Two sides without commanders, each at its own end of an empty field.
function quiet(blue, red, o = {}) {
  const b = new Battle(spec(blue, red, o), { map: o.map || field() }); b.command('red', { type: 'delegate', on: false }); for (const q of b.squads) { q.order.type = 'hold'; q.order.done = true; }
  if (o.begin !== false) b.command('blue', { type: 'begin' }); for (const s of [...b.soldiers, ...b.vehicles]) s.lookAt = 1e9; return b;
}
const run = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); if (each) each(); } };
const call = (b, kind, x, y, o = {}, side = 'blue') => b.command(side, { type: 'support', kind, x, y, ...o });
const he = b => b.drainEvents().filter(e => e.t === 'explosion' && e.kind === 'he').length;

test('a battery has three missions and reloads, and the next battery can fire at once', () => {
  const b = quiet(['rifle'], ['regular']); let B = b.battery('blue', 'artillery'); assert.deepEqual([B.ready, B.total, B.missions, B.next], [2, 2, 6, 0]); assert.equal(b.battery('blue', 'smoke').total, 2);
  assert.ok(call(b, 'artillery', 180, 60).ok); assert.ok(call(b, 'artillery', 180, 130).ok); assert.equal(call(b, 'artillery', 150, 96).reason, 'Both batteries are reloading, 40 s');
  B = b.battery('blue', 'artillery'); assert.deepEqual([B.ready, B.missions, B.next], [0, 4, 40]); assert.ok(B.tubes.every(t => t.state === 'reload' && t.missions === 2 && t.part === 0)); run(b, 20); B = b.battery('blue', 'artillery'); assert.ok(Math.abs(B.tubes[0].part - 0.5) < 0.02); assert.match(b.cannotCall('blue', 'smoke'), /reloading, 20 s/);
  run(b, 20.1); assert.equal(b.cannotCall('blue', 'artillery'), null); for (let i = 0; i < 2; i++) { assert.ok(call(b, 'artillery', 180, 60, { all: true }).ok); run(b, 40.2); }
  assert.equal(b.cannotCall('blue', 'artillery'), 'Out of shells'); assert.equal(b.battery('blue', 'artillery').tubes[0].state, 'empty'); assert.deepEqual(b.battery('red', 'artillery').missions, 6);
  b.command('blue', { type: 'withdraw' }); run(b, 300); assert.deepEqual(b.result.fired, { b1: 3, b2: 3 }, 'what was fired comes home');
});
test('all guns on one spot: twenty shells in the same seconds, a little wider', () => {
  const wide = all => { let n = 0, sum = 0, first = 99, last = 0; for (let seed = 1; seed <= 12; seed++) { const b = quiet(['rifle'], ['regular'], { seed }); b._stand(b.squads[1], 240, 20, Math.PI); assert.ok(call(b, 'artillery', 160, 96, all ? { all } : {}).ok); assert.equal(b.sides.blue.pendingSupport.length, 1); assert.equal(b.sides.blue.pendingSupport[0].n, all ? 2 : 1); run(b, 26, () => { for (const e of b.drainEvents()) if (e.t === 'explosion' && e.kind === 'he') { n++; sum += dist(e, { x: 160, y: 96 }); first = Math.min(first, b.time); last = Math.max(last, b.time); } }); } return { n: n / 12, off: sum / n, first, last }; };
  const one = wide(false), two = wide(true); assert.equal(one.n, 10); assert.equal(two.n, 20); assert.ok(Math.abs(one.last - two.last) < 2 && two.last < 26); assert.ok(two.off > one.off, `${one.off.toFixed(1)} and ${two.off.toFixed(1)} m`); assert.ok(two.off < one.off * 1.35);
});
test('smoke takes a mission but only twenty seconds, rockets one salvo each, a jet comes back after four minutes', () => {
  const b = quiet(['rifle'], ['regular'], { blueFire: { guns: [gun('b1')], rockets: [gun('r1'), gun('r2')] } }); assert.ok(call(b, 'smoke', 90, 96).ok); assert.equal(b.battery('blue', 'artillery').missions, 2); assert.equal(call(b, 'artillery', 150, 96).reason, 'The battery is reloading, 20 s'); run(b, 20.1); assert.ok(call(b, 'artillery', 150, 96).ok);
  assert.equal(b.battery('blue', 'rockets').ready, 2); assert.ok(call(b, 'rockets', 200, 60, { all: true }).ok); let n = 0; run(b, 26, () => { n += b.drainEvents().filter(e => e.t === 'explosion' && e.kind === 'salvo').length; }); assert.equal(n, 48); assert.match(b.cannotCall('blue', 'rockets'), /have fired their salvoes/);
  assert.ok(call(b, 'airstrike', 200, 150).ok); assert.match(b.cannotCall('blue', 'airstrike'), /next aircraft is ready in \d+ s/); run(b, 240); assert.equal(b.cannotCall('blue', 'airstrike'), null); assert.ok(call(b, 'airstrike', 200, 150).ok); assert.equal(b.cannotCall('blue', 'airstrike'), 'No more aircraft in this battle');
  assert.ok(call(b, 'recon', 200, 150).ok); assert.match(b.cannotCall('blue', 'recon') || '', /^$/, 'the airfield has a drone of its own'); assert.deepEqual(b.sides.blue.fired.filter(id => id.startsWith('field')), ['field:1', 'field:1']);
});
test('a good crew is quicker and closer, and a command team on the field saves three seconds', () => {
  const [green, best] = makeTubes({ guns: [gun('a'), gun('b', { skill: 1 })], fields: 0 }); assert.equal(reloadOf(green, 'artillery'), 40); assert.equal(reloadOf(best, 'artillery'), 30); assert.ok(Math.abs(spreadOf([best]) - 0.8) < 1e-9); assert.ok(spreadOf([green, green]) > 1);
  const b = quiet(['command', 'rifle'], ['regular']); assert.equal(b.supportDelay('blue', 'artillery'), SUPPORT.artillery.delay - 3); assert.equal(b.supportDelay('red', 'artillery'), SUPPORT.artillery.delay);
});
test('guns that come and go keep their count, a convoy adds shells, and nothing is handed out twice', () => {
  const b = quiet(['rifle'], ['regular'], { blueFire: { guns: [gun('b1', { missions: 1 })] } }); assert.ok(call(b, 'artillery', 180, 60).ok); assert.equal(b.cannotCall('blue', 'artillery'), 'Out of shells');
  b.setFire('blue', FIRE({ guns: [gun('b1', { missions: 1 })] })); assert.equal(b.battery('blue', 'artillery').missions, 0, 'the world does not know yet what was fired here');
  b.setFire('blue', FIRE({ guns: [] })); assert.equal(b.cannotCall('blue', 'artillery'), 'No battery in range'); b.setFire('blue', FIRE({ guns: [gun('b1', { missions: 1 })] })); assert.equal(b.battery('blue', 'artillery').missions, 0, 'nor when it has been away');
  b.setFire('blue', FIRE({ guns: [gun('b1', { missions: 3 }), gun('b9')] })); assert.equal(b.battery('blue', 'artillery').missions, 2 + 3); assert.ok(b.drainEvents().some(e => e.t === 'radio' && /can reach us now/.test(e.text)));
  const S = { tubes: makeTubes(FIRE()), endless: false }; assert.equal(retube(S, FIRE()), false); assert.equal(retube(S, FIRE({ guns: [gun('new')] })), true);
  const again = Battle.replay(b.spec, clone(b.log), { map: field(), until: b.time }); assert.deepEqual(again.sides.blue.tubes, b.sides.blue.tubes);
});
test('orders to the guns are in the log: the same battle again, to the shell', () => {
  const b = new Battle(spec(['rifle', 'mg', 'rifle', 'truck'], ['regular', 'mg', 'militia', 'truck'])); b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); run(b, 60); if (b.phase === 'live' && !b.cannotCall('blue', 'artillery')) call(b, 'artillery', 180, 90, { all: true }); run(b, 60);
  const c = Battle.replay(clone(b.spec), clone(b.log.filter(e => e.by !== 'ai')), { until: b.time }); assert.equal(c.rng.s, b.rng.s); assert.deepEqual(c.sides.red.tubes, b.sides.red.tubes); assert.deepEqual(c.squads.map(q => [q.x, q.y, q.ammo, q.stores]), b.squads.map(q => [q.x, q.y, q.ammo, q.stores]));
});

test('a truck fills teams that stand by it and are left alone, six of them, and never fires', () => {
  const b = quiet(['truck', 'rifle', 'at', 'rifle'], ['regular']), [t, near, at, far] = b.squads, dry = q => { for (const id of q.soldierIds) { const s = b.soldier(id); s.weapon.ammo = 0; s.smokes = 0; s.frags = 0; } q.ammo = 0.1; };
  b._stand(t, 60, 96, 0); b._stand(near, 70, 100, 0); b._stand(at, 60, 84, 0); b._stand(far, 60, 140, 0); for (const q of [near, at, far]) dry(q); assert.ok(wants(b, near) > 1.5); assert.equal(wants(b, t), 0); assert.equal(t.stores.left, 6); assert.match(t.status.text, /^Ammunition for 6 teams$|Ready/);
  run(b, 6); assert.match(near.status.text, /Taking on ammunition/); assert.match(t.status.text, /Handing out ammunition/); run(b, 12); const shots = q => q.soldierIds.reduce((n, id) => n + b.soldier(id).weapon.ammo, 0); assert.ok(shots(near) > 500, `${shots(near)} rounds`); assert.ok(b.soldier(at.soldierIds[0]).weapon.ammo >= WEAPONS.atgm.ammo - 1); assert.ok(b.soldier(near.soldierIds[0]).smokes > 0); assert.equal(shots(far), 0, 'too far away');
  assert.equal(t.stores.left, 4); assert.ok(b.drainEvents().filter(e => e.t === 'refill').length === 2); assert.equal(b.command('blue', { type: 'order', squadIds: [t.id], order: 'fire', x: 200, y: 96 }).reason, 'The trucks carry no guns');
  dry(near); near.contactUntil = b.time + 10; run(b, 9); assert.equal(near.filling || 0, 0, 'not under fire'); run(b, 18); assert.equal(t.stores.left, 3);
  b.command('blue', { type: 'withdraw' }); run(b, 300); assert.equal(b.result.survivors.blue.find(r => r.type === 'truck').stores, 0.5);
});
test('a loaded truck burns for minutes, and whoever sees one knows what it is', () => {
  const b = quiet(['truck', 'rifle'], ['regular', 'mg']), [t, , foe] = b.squads, v = b.vehicle(t.vehicleId); b._stand(t, 120, 96, 0); b._stand(foe, 170, 96, Math.PI); for (const s of b.soldiers) s.weapon.mag = s.weapon.ammo = 0; run(b, 14); assert.ok(b.sides.red.contacts.some(c => c.supply), 'on their map as trucks');
  for (let i = 0; i < 6 && v.state !== 'destroyed'; i++) hitVehicle(b, v, 'rpg', { x: 160, y: 96, side: 'red', weapon: 'rpg' }); assert.equal(v.state, 'destroyed'); assert.ok(b.fires.some(f => f.until > b.time + 200)); assert.equal(t.stores.left, 0);
});
test('trucks for both sides, cheap and harmless', () => {
  const T = UNIT_TYPES.truck; assert.equal(T.cost, 50); assert.deepEqual(T.sides, ['blue', 'red']); assert.equal(T.vehicle.weapons.length, 0); assert.ok(T.vehicle.armor.front < 5 && !/[\u2013\u2014!]/.test(T.desc));
});

test('the field decides how many fight at once, how long, and how far apart they start', () => {
  const lots = Array(24).fill('rifle'), foes = Array(24).fill('regular');
  for (const [name, n, land] of [['small', 10, 85], ['normal', 16, 105], ['large', 20, 125]]) {
    const b = new Battle(spec(lots, foes, { field: FIELDS[name] })); assert.equal(b.maxFielded, n); assert.equal(b.timeLimit, FIELDS[name].minutes * 60); assert.deepEqual([b.map.w, b.map.h], [FIELDS[name].w, FIELDS[name].h]); assert.equal(b.squadsOf('blue').length, n); assert.equal(b.sides.blue.reserves.length, 24 - n); assert.ok(b.land > land, `${name}: ${b.land} m`);
    assert.deepEqual(b.squadsOf('blue').map(q => q.number), Array.from({ length: n }, (_, i) => i + 1)); for (const q of b.squadsOf('red')) assert.ok(b._off(q.x, q.y) > land * 0.75, `${name}: a team ${b._off(q.x, q.y) | 0} m from his edge`);
  }
  const old = new Battle(spec(['rifle'], ['regular'])); assert.equal(old.maxFielded, 10); assert.equal(old.timeLimit, 900);
});
test('ten squads sent to one place form up in lines, with the vehicles behind', () => {
  const b = quiet(['rifle', 'rifle', 'rifle', 'mg', 'rifle', 'assault', 'at', 'ifv', 'tank', 'truck'], ['regular']), all = b.squadsOf('blue'), mid = { x: 150, y: 96 }; b.command('blue', { type: 'order', squadIds: all.map(q => q.id), order: 'move', ...mid });
  const at = all.map(q => q.order); for (let i = 0; i < 10; i++) for (let k = 0; k < i; k++) assert.ok(dist(at[i], at[k]) > 7, `${i} and ${k} only ${dist(at[i], at[k]).toFixed(1)} m apart`); assert.ok(at.every(o => dist(o, mid) < 55));
  const deep = q => q.order.x; assert.ok(Math.max(...all.filter(q => q.kind === 'vehicle').map(deep)) < Math.max(...all.filter(q => q.kind !== 'vehicle').map(deep)) - 5); assert.ok(deep(all[9]) < Math.min(...all.slice(0, 9).map(deep)), 'the truck comes last');
});
test('a lieutenant for one task force: the other one, and the guns, stay in your hand', () => {
  const two = [...Array(4).fill('rifle').map(type => ({ type, groupId: 'a' })), ...Array(4).fill('rifle').map(type => ({ type, groupId: 'b' }))], b = new Battle(spec(two, ['regular', 'regular', 'mg'])), of = g => b.squadsOf('blue').filter(q => q.groupId === g).map(q => q.id);
  assert.ok(b.command('blue', { type: 'delegate', on: true, squadIds: of('a') }).ok); assert.equal(b.sides.blue.delegated, false); assert.equal(b.sides.blue.led.length, 4); assert.ok(b.leads('blue', b.squad(of('a')[0]))); assert.ok(!b.leads('blue', b.squad(of('b')[0]))); b.command('blue', { type: 'begin' });
  run(b, 90); const told = b.log.filter(e => e.side === 'blue' && e.by === 'ai' && e.cmd.type === 'order').flatMap(e => e.cmd.squadIds); assert.ok(told.length > 3); assert.ok(told.every(id => of('a').includes(id)), 'he leaves the others alone'); assert.ok(!b.log.some(e => e.side === 'blue' && e.by === 'ai' && ['support', 'withdraw'].includes(e.cmd.type)));
  assert.ok(b.command('blue', { type: 'delegate', on: true, squadIds: of('b') }).ok); assert.equal(b.sides.blue.delegated, true); assert.equal(b.sides.blue.led, null); assert.ok(b.command('blue', { type: 'delegate', on: false, squadIds: of('a') }).ok); assert.equal(b.leads('blue', b.squad(of('b')[0])), true); assert.ok(b.command('blue', { type: 'delegate', on: false }).ok); assert.equal(b.sides.blue.led, null);
  assert.equal(b.command('blue', { type: 'delegate', on: true, squadIds: ['nobody'] }).ok, false);
});
test('commanders of twenty squads a side think in small steps', () => {
  const blue = ['rifle', 'rifle', 'mg', 'assault', 'at', 'rifle', 'tank', 'ifv', 'mortar', 'sniper', 'engineer', 'rifle', 'command', 'mrap', 'drone', 'rifle', 'mg', 'at', 'rifle', 'truck'], red = ['regular', 'militia', 'mg', 'rpg', 'regular', 'technical', 'ifv', 'mortar', 'regular', 'sniper', 'militia', 'rpg', 'tank', 'regular', 'mg', 'command', 'militia', 'technical', 'regular', 'truck'];
  const play = () => { const b = new Battle(spec(blue, red, { field: FIELDS.large, seed: 7 })), out = []; b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); while (b.phase === 'live' && b.time < 120) { const t = performance.now(); b.step(); out.push(performance.now() - t); b.drainEvents(); for (const s of ['blue', 'red']) { const c = b.commanders[s]; tired = Math.max(tired, c.tired || 0); if (c.thought) more++; } } return out; };
  let tired = 0, more = 0;
  const p = play(), q = play(), t = p.map((v, i) => Math.min(v, q[i])); // twice, because the machine does other things as well
  const mean = t.reduce((a, v) => a + v, 0) / t.length, slow = t.filter(v => v > 15).length; assert.ok(more > 20, 'plans go on in the next step'); assert.ok(tired < 5500, `${tired} squares in one step`); assert.ok(mean < 5, `${mean.toFixed(2)} ms on average`); assert.ok(slow <= t.length * 0.02, `${slow} steps over 15 ms, worst ${Math.max(...t).toFixed(0)}`); // on a quiet machine: 1.1 ms, and none
});
