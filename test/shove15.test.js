// A car that was left in a narrow street does not stop a tank. Whoever drives on tracks pushes it aside, and drives over it when it cannot go anywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { explode } from '../src/tactical/combat.js';
import { leftEmpty } from '../src/tactical/morale.js';
import { makeSquad } from '../src/world/roster.js';
import { RNG } from '../src/core/rng.js';
import { T } from '../src/data/tiles.js';

const Y = 96; // the middle of a street of `wide` metres between two rows of houses, from x = 60 to 200. There is no other way.
function street({ mine = 'tank', wreck = 'technical', side = 'red', burnt = false, angle = 0.4, wide = 7, off = 0 } = {}) {
  const rng = new RNG(7), map = new BattleMap(), half = wide / 2; for (let x = 60; x < 200; x++) for (let y = 0; y < map.h; y++) map.set(x, y, Math.abs(y + 0.5 - Y) < half ? T.ROAD : T.WALL);
  map.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 }, north: { x: 66, y: 0, w: 124, h: 34 }, south: { x: 66, y: 158, w: 124, h: 34 } }; map.exits = [{ edge: 'west', pos: Y, width: 6 }, { edge: 'east', pos: Y, width: 6 }]; map.objectives = [{ id: 'o1', name: 'the church', x: 230, y: 30, r: 10 }]; map.dirty.length = 0;
  const forces = { blue: [makeSquad(rng, 'blue', mine, 'One')], red: [makeSquad(rng, 'red', 'regular', 'Two')] }; forces[side].push(makeSquad(rng, side, wreck, 'Three'));
  const b = new Battle({ id: 'b1', seed: 5, territoryId: 't1', name: 'X', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 12, links: ['west', 'east', 'north', 'south'].map((edge, i) => ({ edge, territoryId: `n${i}` })) }, { map });
  b.command('red', { type: 'delegate', on: false }); for (const s of b.soldiers) s.lookAt = 1e9; const us = b.squadsOf('blue').find(q => q.type === mine), it = b.squads.find(q => q !== us && q.vehicleId), v = b.vehicle(us.vehicleId), car = b.vehicle(it.vehicleId);
  b._stand(us, 46, Y, 0); b._stand(it, 110, Y + off, angle); b._stand(b.squadsOf('red')[0], 236, 160, 0); b.command('blue', { type: 'begin' });
  for (const id of it.soldierIds) { const m = b.soldier(id); m.state = 'gone'; m.crew = false; } if (burnt) explode(b, { x: car.x, y: car.y, r: 3, dmg: 9000, pen: 9000, direct: car.id, kind: 'rocket', side: 'blue', weapon: 'rpg' }); else leftEmpty(b, car, { x: 0, y: 0, weapon: null });
  assert.equal(car.state, burnt ? 'destroyed' : 'abandoned'); b.command('blue', { type: 'order', squadIds: [us.id], order: 'move', x: 216, y: Y }); return { b, us, v, car, map };
}
function drive(s, seconds = 90) { let past = null, far = 0; const { b, v } = s; while (b.time < seconds && b.phase === 'live') { b.step(); far = Math.max(far, v.x); if (past === null && v.x > 135) past = b.time; } return { past, far }; }
const over = (o, limit) => { const s = street(o), { past } = drive(s); assert.ok(past !== null && past < limit, `${JSON.stringify(o)}: ${past === null ? 'never past it' : past.toFixed(0) + ' s'}`); return s; };

test('a tank and an infantry fighting vehicle push an empty car aside in a narrow street and go on', () => {
  for (const mine of ['tank', 'ifv']) for (const angle of [0.4, 1.4]) { const { car } = over({ mine, angle }, 35); assert.equal(car.state, 'abandoned'); const far = Math.hypot(car.x - 110, car.y - Y); assert.ok(far > 1 && far < 12, `it went ${far.toFixed(1)} m`); }
});
test('burnt out it is no wall either, and what is left behind them is a heap to lie behind', () => {
  for (const mine of ['tank', 'ifv']) { const { map } = over({ mine, burnt: true, angle: 1.4 }, 35); let heap = 0; for (let x = 105; x < 116; x++) for (let y = 92; y < 100; y++) if (map.tile(x, y) === T.RUBBLE) heap++; assert.ok(heap > 3, `${heap} m2`); }
});
test('a truck that is stuck across the street is driven flat, one of ours is pushed and not broken', () => {
  assert.equal(over({ wreck: 'truck', angle: 1.5 }, 35).car.state, 'destroyed'); assert.equal(over({ wreck: 'mrap', side: 'blue', angle: 0.8 }, 90).car.state, 'abandoned');
});
test('a tank moves another tank out of the way, slowly. On wheels nobody pushes anything', () => {
  assert.ok(drive(street({ wreck: 'tank' })).past > 28); assert.equal(drive(street({ mine: 'mrap', angle: 1.3 })).past, null); assert.equal(drive(street({ mine: 'ifv', wreck: 'tank' }), 60).past, null);
});
test('with room beside it he drives round, and a car with its crew in it is not touched', () => {
  const s = over({ wide: 40 }, 35); assert.ok(Math.hypot(s.car.x - 110, s.car.y - Y) < 1.5); const c = street(); c.car.state = 'ok'; c.car.speed = 0; for (const id of c.b.squad(c.car.squadId).soldierIds) { const m = c.b.soldier(id); m.state = 'ok'; m.crew = true; } drive(c, 40); assert.ok(Math.hypot(c.car.x - 110, c.car.y - Y) < 0.5, 'somebody sits in it');
});
