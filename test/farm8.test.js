// Farms on the larger fields are worth holding: stone walls, closes and a ditch near the buildings, wide fields everywhere else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FIELDS } from '../src/core/constants.js';
import { generateMap } from '../src/tactical/mapgen.js';
import { Battle } from '../src/tactical/battle.js';
import { T, TILES } from '../src/data/tiles.js';
import { makeSpec } from '../tools/lab.mjs';

const ENTRIES = [['west', 'east'], ['north', 'south'], ['east', 'west'], ['south', 'west'], ['west', 'north'], ['south', 'north'], ['east', 'south']], BIOMES = ['temperate', 'arid', 'boreal'];
const specFor = (kind, n, size) => { const [a, d] = ENTRIES[n % 7], attacker = n % 2 ? 'red' : 'blue'; return { seed: 500 + n * 37, kind, biome: BIOMES[n % 3], attacker, entry: attacker === 'blue' ? { blue: a, red: d } : { red: a, blue: d }, links: [{ edge: a, territoryId: 't1' }, { edge: d, territoryId: 't2' }], field: FIELDS[size] }; };
const print = m => createHash('sha1').update(m.tiles).update(JSON.stringify(m.objectives)).digest('hex').slice(0, 12), mean = l => l.reduce((p, q) => p + q, 0) / l.length;
const firm = (m, i) => m.building[i] < 0 && !TILES[m.tiles[i]].solid && TILES[m.tiles[i]].cover >= 0.5; // a wall, a ditch or a heap of stones out of doors
const near = (m, o, r) => { let k = 0, n = 0; for (let y = Math.floor(o.y - r); y < o.y + r; y++) for (let x = Math.floor(o.x - r); x < o.x + r; x++) if (m.inside(x, y) && Math.hypot(x - o.x, y - o.y) < r) { n++; if (firm(m, m.idx(x, y))) k++; } return k / n; };
const farms = ['normal', 'large'].flatMap(size => [0, 1, 2, 3, 4, 5].map(n => ({ size, n, m: generateMap(specFor('farmland', n, size)) })));

test('every farm has walls and ditches close by, on both larger fields and in every climate', () => {
  for (const size of ['normal', 'large']) {
    const list = farms.filter(f => f.size === size).flatMap(({ m, n }) => m.objectives.filter(o => o.name !== 'the crossroads').map(o => { const v = near(m, o, 45); assert.ok(v > 0.02, `${size} ${n}: only ${(100 * v).toFixed(1)}% round ${o.name}`); return v; }));
    assert.ok(mean(list) > 0.06, `${size}: ${(100 * mean(list)).toFixed(1)}% of the ground round a farm is cover`); // it was 3.3
  }
});

test('from far away hardly anybody looks into a yard, least of all in the desert, where nothing else grows', () => {
  const seen = [[], [], []]; for (const { m, n } of farms) for (const o of m.objectives) if (o.name !== 'the crossroads') { let k = 0, q = 0;
    for (let i = 0; i < 48; i++) for (const r of [15, 19]) for (const R of [80, 100]) { const c = Math.cos(i * Math.PI / 24), s = Math.sin(i * Math.PI / 24), x = o.x + c * r, y = o.y + s * r, X = o.x + c * R, Y = o.y + s * R; if (!m.inside(X, Y) || m.buildingAt(x, y) >= 0) continue; q++; if (m.los(X, Y, x, y) > 0.25) k++; }
    if (q) seen[n % 3].push(k / q); }
  const [green, sand, north] = seen.map(mean), why = [green, sand, north].map(v => (100 * v).toFixed(0) + '%').join(' '); assert.ok(green < 0.25 && north < 0.35 && sand < 0.5, why); // without windbreaks the desert had 55
});

test('sandbags at the edge of the yard as well, on the side the attack comes from', () => {
  let have = 0, all = 0, wrong = 0; for (const { m, n, size } of farms) { const spec = specFor('farmland', n, size), z = m.zones[spec.entry[spec.attacker]], from = { x: z.x + z.w / 2, y: z.y + z.h / 2 };
    for (const o of m.objectives) { let bags = 0; all++; for (let y = Math.floor(o.y - 45); y < o.y + 45; y++) for (let x = Math.floor(o.x - 45); x < o.x + 45; x++) { const d = Math.hypot(x - o.x, y - o.y); if (!m.inside(x, y) || m.tile(x, y) !== T.SANDBAG || d < o.r + 13 || d > o.r + 31) continue; bags++; if ((x - o.x) * (from.x - o.x) + (y - o.y) * (from.y - o.y) < 0) wrong++; } if (bags > 6) have++; } }
  assert.ok(have / all > 0.8, `${have} of ${all} places`); assert.ok(wrong < all, `${wrong} bags behind the farms`);
});

test('it is still farmland: few buildings, and most of it wide open fields', () => {
  for (const { m, size, n } of farms) {
    let house = 0, cover = 0, field = 0; for (let i = 0; i < m.tiles.length; i++) { if (m.building[i] >= 0) house++; if (firm(m, i)) cover++; if (m.building[i] < 0 && [T.GRASS, T.DIRT, T.SAND, T.CROPS].includes(m.tiles[i])) field++; }
    const k = m.tiles.length, why = `${size} ${n}: built ${(100 * house / k).toFixed(1)}%, cover ${(100 * cover / k).toFixed(1)}%, open ${(100 * field / k).toFixed(1)}%`; assert.ok(house / k < 0.06 && cover / k < 0.075 && field / k > 0.65, why);
  }
});

test('a ditch keeps out of the zones, the roads and the houses, and leaves gaps to drive through', () => {
  for (const { m, size, n } of farms) for (const o of m.objectives) { // men and tanks still get in from every side, see field5 for the zones
    let gap = 0; for (let a = 0; a < 72; a++) { let ok = true; for (let d = o.r + 2; d < 45 && ok; d += 0.5) { const x = o.x + Math.cos(a * Math.PI / 36) * d, y = o.y + Math.sin(a * Math.PI / 36) * d; ok = !m.inside(x, y) || TILES[m.tile(x, y)].inf < 4; } if (ok) gap++; }
    assert.ok(gap > 8, `${size} ${n}: ${o.name} is shut in, ${gap} of 72 ways are open`);
  }
});

test('the same field twice, and small farms and villages of any size have the start line and none of this', () => {
  for (const { m, size, n } of farms.slice(4, 8)) assert.equal(print(generateMap(specFor('farmland', n, size))), print(m));
  const was = { 'farmland small': '2881e3d21e0f ec7ddf7df8e5 6311dde94d84', 'village small': '86f59a8a1273 634e69eb16ee 288dfe985821', 'village normal': '2af2b8e88981 205a62bd444a d83df9d95752', 'village large': 'e11820cfe2d5 69113cab0511 7ff38ee5d88b' };
  for (const [key, list] of Object.entries(was)) { const [kind, size] = key.split(' '); list.split(' ').forEach((h, n) => assert.equal(print(generateMap(specFor(kind, n, size))), h, `${key} ${n}`)); }
});

test('few defenders on farmland lie in the open once they have settled', () => {
  let men = 0, bare = 0; // from 2.5 s on they lie where their commander wants them
  for (const attacker of ['blue', 'red']) for (let seed = 201; seed < 204; seed++) {
    const b = new Battle(makeSpec({ kind: 'farmland', seed, attacker, size: 'large' })); for (const side of ['blue', 'red']) b.command(side, { type: 'delegate', on: true }); b.command('blue', { type: 'begin' });
    while (b.time < 15) b.step(); for (const s of b.soldiers) if (s.side !== attacker && !s.crew && s.state === 'ok') { men++; if (s.cover < 0.3) bare++; }
  }
  assert.ok(bare / men < 0.3, `${bare} of ${men} lie in the open`);
});
