// Streets are painted where they really run: straight where they are straight, and never bent into the mouth of a side street.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateMap } from '../src/tactical/mapgen.js';
import { Terrain } from '../src/render/terrain.js';
import { FIELDS } from '../src/core/constants.js';
import { T } from '../src/data/tiles.js';

const LINKS = ['west', 'east', 'north', 'south'].map((edge, i) => ({ edge, territoryId: `t${i}` }));
function lanesOf(kind, seed, field) { // only the part of the painter that finds the roads
  const m = generateMap({ seed, kind, biome: 'temperate', links: LINKS, field }), t = Object.create(Terrain.prototype), lanes = [], hard = new Uint8Array(m.w * m.h);
  for (let i = 0; i < hard.length; i++) hard[i] = m.tiles[i] === T.ROAD ? 1 : m.tiles[i] === T.BRIDGE ? 5 : 0; Object.assign(t, { map: m, w: m.w, h: m.h, hard }); for (const _ of t.knownRoads(lanes)); return { m, lanes };
}
test('the map knows its roads, and in a city every painted street is dead straight', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const { m, lanes } = lanesOf('urban', seed); assert.ok(m.roads.length > 5); assert.ok(lanes.length > 8, `seed ${seed}: ${lanes.length} streets`);
    for (const l of lanes) { const xs = l.pts.map(p => p[0]), ys = l.pts.map(p => p[1]), bend = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)); assert.ok(bend < 0.6, `seed ${seed}: a street wanders ${bend.toFixed(1)} m`); }
  }
});
test('also in a town on a large field, and with room to turn at every crossing', () => {
  for (const [field, seed] of [['normal', 3], ['normal', 4], ['large', 3], ['large', 4]]) {
    const { m, lanes } = lanesOf('urban', seed, FIELDS[field]); assert.equal(m.w, FIELDS[field].w); assert.ok(lanes.length > 16, `${field} ${seed}: ${lanes.length} streets`);
    for (const l of lanes) { const xs = l.pts.map(p => p[0]), ys = l.pts.map(p => p[1]), bend = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)); assert.ok(bend < 0.6, `${field} ${seed}: a street wanders ${bend.toFixed(1)} m`); }
    assert.ok(Math.max(...m.roads.map(r => r.width)) <= 10, 'streets are no wider than in a small town');
  }
});
test('paint stays on the road, crossings have zebra stripes, and country roads keep their curves', () => {
  let crossings = 0, bends = 0;
  for (const kind of ['urban', 'industrial', 'village', 'farmland']) for (let seed = 1; seed <= 4; seed++) {
    const { m, lanes } = lanesOf(kind, seed); for (const l of lanes) { crossings += l.ends.filter(e => e === 'junction').length; for (const [x, y] of l.pts) assert.ok([T.ROAD, T.BRIDGE].includes(m.tile(x, y)), `${kind} ${seed}: paint beside the road`); const xs = l.pts.map(p => p[0]), ys = l.pts.map(p => p[1]); if (kind === 'village' && Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) > 3) bends++; }
  }
  assert.ok(crossings > 40, `${crossings}`); assert.ok(bends > 2, `${bends}`);
});
