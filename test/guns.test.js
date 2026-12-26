// Artillery comes from somewhere: batteries on the world map, their reach, and what a battle may call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, World, GUN_RANGE } from '../src/world/world.js';
import { Battle } from '../src/tactical/battle.js';
import { UNIT_TYPES } from '../src/data/units.js';

const calm = seed => { const w = createWorld(seed, { size: 'small' }); w.ai.red = null; for (const g of w.groups) { g.move = null; g.squads = g.squads.filter(s => s.type !== 'battery'); w.place(g); } w.sides.blue.points = 3000; w.drainEvents(); return w; };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// blue holds `at`, red attacks it from next door; returns the running battle's spec
const attack = (w, t, from) => { const g = w.groups.find(q => q.side === 'blue'), r = w.groups.find(q => q.side === 'red'); t.owner = 'blue'; g.territoryId = r.territoryId = t.id; w.place(g); w.place(r); w.startBattle(t.id, 'red', from || t.neighbors[0]); return { g, r, spec: w.battleSpec(t.id) }; };
const guns = (w, side, territoryId) => { const g = w.newGroup(side, territoryId); g.squads.push(w.newSquad(side, side === 'blue' ? 'rifle' : 'regular'), w.newSquad(side, 'battery')); return g; };
const near = w => { for (const t of w.territories) for (const q of w.territories) if (q !== t && !t.capital && !q.capital && gap(t, q) < GUN_RANGE) { const far = w.territories.find(z => gap(z, t) > GUN_RANGE + 50 && !z.capital); if (far) return [t, q, far]; } };

test('no battery in range, no artillery; air strikes need an airfield', () => {
  const w = calm(4242), [t] = near(w), { spec } = attack(w, t); assert.equal(spec.fire.blue.guns.length, 0); assert.ok(spec.fire.blue.fields >= 1);
  const b = new Battle(spec); b.command('blue', { type: 'begin' }); const call = kind => b.command('blue', { type: 'support', kind, x: 100, y: 100 });
  assert.match(call('artillery').reason, /battery/); assert.match(call('smoke').reason, /battery/); assert.ok(call('airstrike').ok); assert.ok(call('recon').ok);
  b.setFire('blue', { guns: [], fields: 0 }); assert.match(call('airstrike').reason, /airfield/); assert.match(call('recon').reason, /drone/);
});
test('a battery next door can fire, one too far away or on the road cannot', () => {
  const w = calm(4242), [t, next, far] = near(w), a = guns(w, 'blue', next.id), c = guns(w, 'blue', far.id); for (const q of [next, far]) q.owner = 'blue';
  assert.deepEqual(w.gunsFor(t.id, 'blue').map(g => g.groupId), [a.id]); a.move = { from: next.id, to: t.id, progress: 0.2, path: [t.id] }; assert.equal(w.gunsFor(t.id, 'blue').length, 0); a.move = null; void c;
  const { spec } = attack(w, t); assert.equal(spec.fire.blue.guns[0].place, next.name); assert.equal(spec.fire.blue.guns[0].missions, 3); assert.equal(spec.supportPoints, undefined); const b = new Battle(spec); b.command('blue', { type: 'begin' }); assert.ok(b.command('blue', { type: 'support', kind: 'artillery', x: 90, y: 90 }).ok);
  assert.ok(b.drainEvents().some(e => e.t === 'radio' && e.text.includes(next.name)), 'you hear who is firing');
});
test('guns can be marched into range during a battle, bring what they have, and the replay stays exact', () => {
  const w = calm(4242), [t, next, far] = near(w); next.owner = far.owner = 'blue'; const g = guns(w, 'blue', far.id), { spec } = attack(w, t), b = new Battle(spec); b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); for (let i = 0; i < 100; i++) b.step();
  w.drainEvents(); const pass = () => { w.step(3); for (const e of w.drainEvents()) if (e.t === 'fire') { assert.equal(e.text, ''); b.setFire(e.side, e.fire); } }; pass(); assert.equal(b.sides.blue.fire.guns.length, 0);
  g.squads[1].shells = 2; g.territoryId = next.id; pass(); assert.equal(b.sides.blue.fire.guns.length, 1); assert.equal(b.battery('blue', 'artillery').missions, 2); assert.ok(b.command('blue', { type: 'support', kind: 'artillery', x: 100, y: 100 }).ok);
  g.territoryId = far.id; pass(); g.territoryId = next.id; pass(); assert.equal(b.battery('blue', 'artillery').missions, 1, 'no second load'); for (let i = 0; i < 200; i++) b.step();
  const again = Battle.replay(spec, b.log, { until: b.time }); assert.equal(again.rng.s, b.rng.s); assert.deepEqual(again.sides.blue.tubes, b.sides.blue.tubes);
});
test('a battery stays off the field, survives a won battle, and is taken when it stands alone', () => {
  const w = calm(97), [t] = near(w), { g, spec } = attack(w, t); assert.ok(!spec.forces.blue.some(s => s.type === 'battery')); void g;
  const v = calm(97), home = v.held('blue').find(q => !q.capital), lone = v.newGroup('blue', home.id); for (const q of v.groups) if (q !== lone && q.territoryId === home.id) q.territoryId = v.sides[q.side].capitalId; lone.squads.push(v.newSquad('blue', 'battery'));
  const foe = v.territories.find(q => q.owner !== 'blue'); assert.match(v.command('blue', { type: 'move', groupId: lone.id, to: foe.id }).reason, /alone/);
  const r = v.groups.find(q => q.side === 'red'); r.territoryId = home.neighbors[0]; r.move = { from: home.neighbors[0], to: home.id, progress: 0.99, path: [home.id] }; v.step(20); assert.ok(!v.group(lone.id), 'the guns were overrun'); assert.equal(v.battleAt(home.id), null); assert.ok(v.drainEvents().some(e => /overrun/.test(e.text)));
});
test('both sides start with guns, the enemy buys more, and it all survives saving', () => {
  const w = createWorld(31, { size: 'small' }), n = side => w.groups.filter(g => g.side === side).flatMap(g => g.squads).filter(s => UNIT_TYPES[s.type].offMap).length; assert.equal(n('blue'), 1); assert.equal(n('red'), 3);
  for (let i = 0; i < 400 && !w.battles.length; i++) w.step(0.5); assert.ok(w.battles[0].fire.blue.guns.length >= 1, 'the opening battle has its own battery'); const back = World.fromJSON(JSON.parse(JSON.stringify(w))); assert.deepEqual(back.battleSpec(w.battles[0].territoryId), w.battleSpec(w.battles[0].territoryId));
});
