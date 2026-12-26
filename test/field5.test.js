// Three sizes of battlefield. The small one is frozen: saves of earlier versions build it again from the seed. Village, farmland and airfield have had a start line since w8, see start8.test.js.
// FIELD_MAPS=30 node --test test/field5.test.js looks at more maps than the ordinary run does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { FIELDS, MAP_W, MAP_H, MAX_FIELDED, M_PER_WU, fieldOf } from '../src/core/constants.js';
import { generateMap } from '../src/tactical/mapgen.js';
import { findPath, nearestOpen, reachable } from '../src/tactical/path.js';
import { buildWorks } from '../src/tactical/works.js';
import { T, TILES } from '../src/data/tiles.js';
import { Camera, battleTransform, layerAlphas } from '../src/render/camera.js';

const MANY = +process.env.FIELD_MAPS || 6, KINDS = ['urban', 'village', 'industrial', 'farmland', 'airfield'], BIOMES = ['temperate', 'arid', 'boreal'], EDGES = ['west', 'east', 'north', 'south'], TANK = 3.6;
const ENTRIES = [['west', 'east'], ['north', 'south'], ['east', 'west'], ['south', 'west'], ['west', 'north'], ['south', 'north'], ['east', 'south']];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), rectDist = (z, p) => Math.hypot(Math.max(z.x - p.x, 0, p.x - z.x - z.w), Math.max(z.y - p.y, 0, p.y - z.y - z.h));
const specFor = (kind, seed, n, field) => {
  const [a, d] = ENTRIES[n % 7], attacker = n % 2 ? 'red' : 'blue', entry = attacker === 'blue' ? { blue: a, red: d } : { red: a, blue: d }, links = [{ edge: a, territoryId: 't1' }, { edge: d, territoryId: 't2' }];
  if (n % 3) links.push({ edge: EDGES[n % 4], territoryId: 't3' }); if (n % 4 === 0) links.push({ edge: EDGES[(n >> 2) % 4], territoryId: 't4' }, { edge: a, territoryId: 't5' });
  return { seed, kind, biome: BIOMES[n % 3], attacker, entry, links, field };
};
const print = m => createHash('sha1').update(m.tiles).update(Buffer.from(m.building.buffer)).update(JSON.stringify([m.buildings, m.objectives, m.exits, m.zones, m.places, m.features, m.roads])).digest('hex').slice(0, 12);
const spent = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };

test('a small field stays the same field, tile for tile', () => {
  const was = ['831313349575', '6afbb7506966', '5c9873036a97', 'e37c986745a7', 'fd079d6f5442', 'ee0da9459944', '111b560ac73f', '1d02d64fce03', 'fab5e1f7cb79', '8783f1aa730b'];
  KINDS.forEach((kind, k) => [0, 1].forEach(q => { const n = k * 2 + q, spec = specFor(kind, 900 + n * 77, n, undefined); assert.equal(print(generateMap(spec)), was[n], `${kind} ${spec.seed}`); if (!q) assert.equal(print(generateMap({ ...spec, field: { ...FIELDS.small } })), was[n]); }));
  assert.deepEqual([FIELDS.small.w, FIELDS.small.h, FIELDS.small.squads], [MAP_W, MAP_H, MAX_FIELDED]);
});

test('whatever a save says about the field becomes one of the three', () => {
  for (const f of Object.values(FIELDS)) { assert.equal(fieldOf(JSON.parse(JSON.stringify(f))), f); assert.equal(fieldOf(f.size), f); }
  for (const odd of [undefined, null, 'huge', {}, 7, { w: 9999, h: 1 }, 'constructor']) assert.equal(fieldOf(odd), FIELDS.small);
});

for (const size of ['normal', 'large']) for (const kind of KINDS) test(`${size} ${kind}: ${MANY} fields that can be fought over`, () => {
  const F = FIELDS[size], times = []; let depth = 0;
  for (let n = 0; n < MANY; n++) {
    const spec = specFor(kind, 4000 + n * 613, n, F), t = spent(), m = generateMap(spec); times.push(spent() - t);
    const why = `${size} ${kind} ${spec.seed}:`, A = m.zones[spec.entry[spec.attacker]], D = m.zones[spec.entry[spec.attacker === 'blue' ? 'red' : 'blue']];
    assert.deepEqual([m.w, m.h, m.objectives.length, new Set(m.objectives.map(o => o.name)).size], [F.w, F.h, F.goals, F.goals], why);
    const parts = m.objectives.map(o => rectDist(A, o) / (rectDist(A, o) + rectDist(D, o))), mean = parts.reduce((a, b) => a + b, 0) / F.goals; depth += mean; assert.ok(mean > 0.44 && mean < 0.8, `${why} mean depth ${mean.toFixed(2)}`);
    assert.ok(Math.max(...parts) - Math.min(...parts) > 0.12, `${why} the places lie at one depth`);
    for (const o of m.objectives) {
      assert.ok(rectDist(A, o) > 58, `${why} ${o.name} is ${rectDist(A, o).toFixed(0)} m from the attacker`); assert.ok(m.walkable(o.x, o.y), why);
      for (const p of m.objectives) if (p !== o) assert.ok(dist(o, p) > 46, `${why} ${o.name} and ${p.name} are ${dist(o, p).toFixed(0)} m apart`);
    }
    for (const l of spec.links) assert.ok(m.exits.some(e => e.edge === l.edge && e.territoryId === l.territoryId), `${why} a road for ${l.territoryId}`);
    for (const e of EDGES) { // dry zones with room for everybody, and a way to every place on foot and with a tank that pushes nothing over
      const z = m.zones[e], spots = []; let water = 0;
      for (let y = z.y; y < z.y + z.h; y++) for (let x = z.x; x < z.x + z.w; x++) { if (m.tile(x, y) === T.WATER) water++; if (m.def(x, y).veh < 2.5 && spots.every(p => dist(p, { x, y }) >= 9) && nearestOpen(m, x + 0.5, y + 0.5, 'veh', 0.1, TANK, false)) spots.push({ x, y }); }
      assert.ok(!water && spots.length >= F.squads, `${why} zone ${e}: ${spots.length} spots, ${water} m2 of water`);
      for (const mode of ['inf', 'veh']) for (const v of [0.12, 0.5, 0.88]) {
        const wide = e === 'north' || e === 'south', s = nearestOpen(m, z.x + z.w * (wide ? v : 0.4), z.y + z.h * (wide ? 0.4 : v), mode, 24, TANK, false); assert.ok(s, `${why} ${e}`);
        for (const o of m.objectives) { const q = mode === 'inf' ? o : nearestOpen(m, o.x, o.y, 'veh', 24, TANK, false); assert.ok(q && reachable(m, s.x, s.y, q.x, q.y, mode, TANK, false), `${why} ${mode} from ${e} to ${o.name}`); }
      }
    }
    // No empty quarter: twelve pieces of the field, and in each of them something to hide behind and something somebody built or planted.
    for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) {
      let hide = 0, all = 0; for (let y = Math.floor(j * m.h / 3); y < (j + 1) * m.h / 3; y++) for (let x = Math.floor(i * m.w / 4); x < (i + 1) * m.w / 4; x++) { const d = TILES[m.tiles[y * m.w + x]]; all++; if (d.solid || d.cover >= 0.3 || d.conceal >= 0.3) hide++; }
      assert.ok(hide / all > 0.02, `${why} piece ${i},${j} is bare (${(100 * hide / all).toFixed(1)}%)`);
    }
  }
  assert.ok(depth / MANY > 0.54, `mean depth ${(depth / MANY).toFixed(2)}`);
  times.sort((a, b) => a - b); assert.ok(times[times.length >> 1] < 600, `half of them take more than ${times[times.length >> 1].toFixed(0)} ms`); // about 100 to 250 on a quiet machine
});

test('the same large field twice is the same field, also after a small one', () => {
  for (const kind of KINDS) { const spec = specFor(kind, 77, 4, FIELDS.large), a = print(generateMap(spec)); generateMap({ seed: 3, kind }); assert.equal(print(generateMap(JSON.parse(JSON.stringify(spec)))), a, kind); }
});

test('every room can be reached, and nothing on a large field is cut off', () => {
  KINDS.forEach((kind, n) => {
    const m = generateMap(specFor(kind, 8100 + n, n, n % 2 ? FIELDS.normal : FIELDS.large)), seen = new Uint8Array(m.w * m.h), s = nearestOpen(m, m.zones.west.x + 17, m.h / 2, 'inf'), stack = [m.idx(s.x, s.y)]; seen[stack[0]] = 1;
    while (stack.length) { const i = stack.pop(), x = i % m.w, y = (i / m.w) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = i + dx + dy * m.w; if (m.walkable(x + dx, y + dy) && !seen[j] && m.tiles[j] !== T.WINDOW) { seen[j] = 1; stack.push(j); } } }
    for (let i = 0; i < seen.length; i++) if (!seen[i] && m.tiles[i] !== T.WINDOW) assert.ok(TILES[m.tiles[i]].inf === Infinity, `${kind}: ${TILES[m.tiles[i]].name} at ${i % m.w},${(i / m.w) | 0} is cut off`);
    for (const b of m.buildings) { let doors = 0; for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (m.tile(x, y) === T.DOOR) doors++; assert.ok(doors, `${kind}: building ${b.id} has no door`); }
  });
});

test('nobody has to cross a wide open stretch to get to a place', () => {
  let bare = 0, all = 0;
  for (let n = 0; n < 10; n++) {
    const spec = specFor(KINDS[n % 5], 8200 + n, n, n < 5 ? FIELDS.normal : FIELDS.large), m = generateMap(spec), W = m.w, cd = new Float32Array(m.tiles.length).fill(99), q = [], z = m.zones[spec.entry[spec.attacker]];
    m.tiles.forEach((t, i) => { if (TILES[t].cover >= 0.4 || TILES[t].conceal >= 0.4) { cd[i] = 0; q.push(i); } });
    for (let k = 0; k < q.length; k++) { const i = q[k], x = i % W; for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < cd.length && cd[j] > cd[i] + 1) { cd[j] = cd[i] + 1; q.push(j); } }
    const s = nearestOpen(m, z.x + z.w / 2, z.y + z.h / 2, 'inf');
    for (const o of m.objectives) {
      let a = s, run = 0, worst = 0;
      for (const b of findPath(m, s.x, s.y, o.x, o.y, { avoid: (x, y) => (cd[m.idx(x, y)] > 4 ? 1.3 : 0) })) { const L = dist(a, b); for (let k = 0; k < L; k++) { const p = { x: a.x + (b.x - a.x) * k / L, y: a.y + (b.y - a.y) * k / L }; run = rectDist(z, p) === 0 || cd[m.idx(p.x, p.y)] <= 7 ? 0 : run + 1; worst = Math.max(worst, run); } a = b; }
      all++; if (worst > 25) bare++; assert.ok(worst < 45, `${spec.kind} ${spec.seed}: ${worst} m of open ground on the way to ${o.name}`);
    }
  }
  assert.ok(bare / all < 0.08, `${bare} of ${all}`);
});

test('field works fit a large field as well', () => {
  KINDS.forEach((kind, n) => {
    const spec = specFor(kind, 8300 + n, n, FIELDS.large), m = generateMap(spec), t = spent(), w = buildWorks(m, { level: 3, from: spec.entry[spec.attacker], seed: 5 }), ms = spent() - t;
    assert.equal(w.level, 3); assert.equal(w.safe.length, m.w * m.h); for (const o of m.objectives) assert.ok(w.posts.some(p => p.obj === o.id), `${kind}: nothing built at ${o.name}`);
    const z = m.zones[spec.entry[spec.attacker]], s = nearestOpen(m, z.x + z.w / 2, z.y + z.h / 2, 'veh', 40, TANK); for (const o of m.objectives) { const q = nearestOpen(m, o.x, o.y, 'veh', 24, TANK); assert.ok(q && reachable(m, s.x, s.y, q.x, q.y, 'veh', TANK), `${kind}: ${o.name} is walled off`); }
    assert.ok(ms < 900, `${kind}: ${ms.toFixed(0)} ms`);
  });
});

test('camera: a larger field covers more of the countryside, its middle stays on the town', () => {
  const c = new Camera(1440, 900), t = { x: 1200, y: 900 }; c.x = t.x + 1; c.y = t.y; c.zoom = 200;
  for (const f of Object.values(FIELDS)) { const xf = battleTransform(c, t, f), p = c.toScreen(t.x, t.y), corner = c.toScreen(t.x - f.w / 2 / M_PER_WU, t.y - f.h / 2 / M_PER_WU); assert.ok(Math.abs(xf.ox + f.w / 2 * xf.scale - p.x) < 1e-6 && Math.abs(xf.oy + f.h / 2 * xf.scale - p.y) < 1e-6); assert.ok(Math.abs(xf.ox - corner.x) < 1e-6 && Math.abs(xf.oy - corner.y) < 1e-6); }
  assert.deepEqual(battleTransform(c, t), battleTransform(c, t, FIELDS.small)); assert.deepEqual(layerAlphas(c), layerAlphas(c, FIELDS.small));
  c.zoom = 55; assert.ok(layerAlphas(c, FIELDS.large).battle > layerAlphas(c, FIELDS.normal).battle && layerAlphas(c, FIELDS.normal).battle > layerAlphas(c).battle, 'and shows sooner on the way down');
});
