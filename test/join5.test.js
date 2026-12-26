// Where the parts of round five meet: who has command after which click, what the refill cheat fills, what a town asks for when it is shelled.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, start, second, enter, frames, until, toasts, errors } from './game.harness.js';
const { makeSquad } = await import('../src/world/roster.js');

const F = start(11), act = game.actionsRef;
test('going to a battle only looks, "Take command" takes command', () => {
  enter(F); assert.equal(F.battle.sides.blue.delegated, true, 'the lieutenant keeps it until you give an order');
  const n = toasts.length; game.zoomOut(); until(() => !game.fight); act.takeBattle(F.territory.id); frames(25); assert.equal(game.fight, F); assert.equal(F.battle.sides.blue.delegated, false); assert.equal(F.commanded, true); assert.ok(toasts.slice(n).includes('You have command.'));
});
test('help says what a task force stops doing for this battle when it marches', () => {
  const w = game.world, G = second(F.territory.id), g = w.groups.find(q => q.side === 'blue' && !q.inBattle && !q.move && w.route('blue', q.territoryId, G.territory.id)); if (!g) return;
  const sq = makeSquad(w.rng, 'blue', 'battery'); g.squads.push(sq); G.battle.sides.blue.tubes.push({ id: sq.id, kind: 'gun', name: 'test', place: 'x', territoryId: g.territoryId, missions: 3, max: 3, readyAt: 0, skill: 0.5 });
  assert.deepEqual(game.helpers(G).find(q => q.id === g.id)?.covers, ['guns']);
});
test('the refill cheat fills shells and trucks as well', () => {
  const w = game.world, g = w.groups.find(q => q.side === 'blue' && !q.inBattle), gun = makeSquad(w.rng, 'blue', 'battery'), truck = makeSquad(w.rng, 'blue', 'truck'); g.squads.push(gun, truck); gun.shells = 0; truck.stores = 0.1; g.supply = 0.2;
  game.cheats.off = false; game.cheat('heal'); assert.equal(g.supply, 1); assert.equal(gun.shells, 3); assert.equal(truck.stores, 1);
});
test('the replay knows the whole of a large field, and all of a long battle', async () => {
  const { Recorder, sampleReplay } = await import('../src/tactical/replay.js'), { FIELDS } = await import('../src/core/constants.js'), { w, h, minutes } = FIELDS.large;
  const man = { id: 's1', squadId: 'q', side: 'blue', name: 'x', x: w - 3, y: h - 3, facing: 0, state: 'ok', stance: 'stand' }, jet = { id: 'a1', side: 'blue', kind: 'jet', x: w + 100, y: 10, heading: 0, z: 30, state: 'in' };
  const b = { timeLimit: minutes * 60, time: 0, phase: 'live', soldiers: [man], vehicles: [], squads: [{ id: 'q', side: 'blue', name: 'q', type: 'rifle' }], aircraft: [jet], objectives: [], events: [], sides: { blue: { contacts: [] }, red: { contacts: [] } }, map: { w, h, version: 0 }, squad: () => b.squads[0] }, rec = new Recorder(b);
  for (; b.time < minutes * 60; b.time += 0.5) { man.y = h - 3 - b.time / 10; rec.capture(); } const s = sampleReplay(rec, minutes * 60 - 10), p = s.soldiers[0];
  assert.ok(Math.abs(p.x - man.x) < 0.02, `at ${p.x} instead of ${man.x}`); assert.ok(Math.abs(p.y - (h - 3 - (minutes * 60 - 10) / 10)) < 0.1, 'still moving in the last minute'); assert.ok(Math.abs(s.aircraft[0].x - jet.x) < 0.02);
});
test('nothing threw along the way', () => assert.deepEqual(errors, []));
