// What a tank leaves of a car is sheet metal, and what it leaves of a wall is stone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Terrain } from '../src/render/terrain.js';
import { T } from '../src/data/tiles.js';

test('rubble is stone where a wall stood and scrap where a car stood', () => {
  const map = { building: new Int16Array(8).fill(-1) }, of = (was, inside = false) => { const m = { ...map, building: map.building.slice() }; if (inside) m.building[3] = 0; return Terrain.prototype.scrap.call({ first: Uint8Array.from({ length: 8 }, () => was), map: m }, 3); };
  for (const was of [T.WRECK, T.CONTAINER, T.ROAD, T.GRASS]) assert.equal(of(was), true, `car on ${was}`);
  for (const was of [T.WALL, T.LOWWALL, T.TEETH, T.RUBBLE]) assert.equal(of(was), false, `wall ${was}`); assert.equal(of(T.FLOOR, true), false, 'inside a house');
});
