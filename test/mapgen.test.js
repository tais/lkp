import test from 'node:test';
import assert from 'node:assert/strict';
import { generateMap } from '../src/tactical/mapgen.js';
import { findPath, nearestOpen, reachable } from '../src/tactical/path.js';
import { T, TILES } from '../src/data/tiles.js';
import { LANDMARKS } from '../src/data/names.js';

const KINDS = ['urban', 'village', 'industrial', 'farmland', 'airfield'], BIOMES = ['temperate', 'arid', 'boreal'];
const ENTRIES = [['west', 'east'], ['north', 'south'], ['east', 'west'], ['south', 'west'], ['west', 'north'], ['south', 'north'], ['east', 'south']];
const EDGES = ['west', 'east', 'north', 'south'], TANK = 3.6;
const dist = (a, b) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
const specFor = (kind, biome, seed, n) => {
  const [a, d] = ENTRIES[n % ENTRIES.length], attacker = n % 2 ? 'red' : 'blue', entry = attacker === 'blue' ? { blue: a, red: d } : { red: a, blue: d };
  const links = [{ edge: a, territoryId: 't1' }, { edge: d, territoryId: 't2' }];
  if (n % 3) links.push({ edge: EDGES[n % 4], territoryId: 't3' }); if (n % 4 === 0) links.push({ edge: EDGES[(n >> 2) % 4], territoryId: 't4' }, { edge: a, territoryId: 't5' });
  return { id: `b${n}`, seed, name: 'Testford', kind, biome, attacker, entry, links };
};
const spent = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; }; // on the processor, not on the wall: other tests run at the same time
const cases = []; // 5 kinds x 3 biomes x 5 seeds = 75 maps, shared by the tests below
{
  let n = 0;
  for (let s = 0; s < 5; s++) for (const kind of KINDS) for (const biome of BIOMES) {
    const spec = specFor(kind, biome, 1000 + s * 7919 + n * 13, n++); let t = spent(); const map = generateMap(spec); let ms = spent() - t;
    for (let k = 0; k < 12 && ms > 200; k++) { t = spent(); generateMap(spec); ms = Math.min(ms, spent() - t); } // again, in case the machine was busy: about 70 at most on a quiet one
    cases.push({ spec, map, ms, tag: `${kind} ${biome} ${spec.seed}` });
  }
}
const from = c => c.spec.entry[c.spec.attacker], to = c => c.spec.entry[c.spec.attacker === 'blue' ? 'red' : 'blue'];
const rectDist = (z, p) => Math.sqrt(Math.max(z.x - p.x, 0, p.x - z.x - z.w) ** 2 + Math.max(z.y - p.y, 0, p.y - z.y - z.h) ** 2);
// Five spread out starting points in a zone, for infantry or a tank.
const starts = (m, z, mode) => [[0.5, 0.5], [0.4, 0.08], [0.4, 0.92], [0.08, 0.4], [0.92, 0.6]].map(([u, v]) => nearestOpen(m, z.x + z.w * u, z.y + z.h * v, mode, 20, TANK, false));

test('generation is fast', () => {
  const times = cases.map(c => c.ms).sort((a, b) => a - b); assert.ok(times.at(-1) < 250, `slowest ${times.at(-1).toFixed(0)} ms`);
});

test('the same spec gives the same map, another seed another one', () => {
  for (const c of cases.slice(0, 15)) {
    const again = generateMap(structuredClone(c.spec));
    assert.deepEqual(again.tiles, c.map.tiles, c.tag); assert.deepEqual(again.building, c.map.building);
    for (const k of ['buildings', 'objectives', 'exits', 'zones', 'places', 'features']) assert.deepEqual(again[k], c.map[k], `${c.tag} ${k}`);
    assert.notDeepEqual(generateMap({ ...c.spec, seed: c.spec.seed + 1 }).tiles, c.map.tiles);
  }
});

test('the map is complete and clean', () => {
  for (const { map: m, spec, tag } of cases) {
    assert.equal(m.kind, spec.kind); assert.equal(m.biome, spec.biome); assert.equal(m.name, 'Testford'); assert.equal(m.dirty.length, 0);
    assert.ok(m.tiles.every(t => t < TILES.length)); assert.ok(m.buildings.length >= 4, `${tag}: ${m.buildings.length} buildings`);
    m.buildings.forEach((b, i) => {
      assert.equal(b.id, i); assert.ok(b.x > 0 && b.y > 0 && b.x + b.w < m.w && b.y + b.h < m.h, tag);
      assert.equal(m.buildingAt(b.x + 1, b.y + 1), i, `${tag}: building ${i}`); assert.ok(b.floors >= 1);
    });
  }
});

test('every link has a road out on its own edge', () => {
  for (const { map: m, spec, tag } of cases) {
    const used = new Set();
    for (const l of spec.links) {
      const e = m.exits.find(q => q.edge === l.edge && q.territoryId === l.territoryId && !used.has(q)); assert.ok(e, `${tag}: no exit for ${l.edge}`); used.add(e);
    }
    for (const e of m.exits) {
      const h = e.edge === 'west' || e.edge === 'east', x = e.edge === 'west' ? 0 : e.edge === 'east' ? m.w - 1 : e.pos, y = e.edge === 'north' ? 0 : e.edge === 'south' ? m.h - 1 : e.pos;
      assert.ok(e.pos > 4 && e.pos < (h ? m.h : m.w) - 4 && e.width >= 4, tag); assert.ok(m.def(x, y).veh <= 1.8, `${tag}: exit ${e.edge} ${e.pos} is ${m.def(x, y).name}`);
      assert.ok(reachable(m, x, y, nearestOpen(m, 128, 96, 'veh', 40, TANK).x, nearestOpen(m, 128, 96, 'veh', 40, TANK).y, 'inf'), tag);
    }
  }
});

test('three named objectives, spread out, towards the defender', () => {
  let lean = 0;
  for (const c of cases) {
    const { map: m, tag } = c, A = m.zones[from(c)], D = m.zones[to(c)]; assert.equal(m.objectives.length, 3, tag);
    assert.equal(new Set(m.objectives.map(o => o.name)).size, 3);
    for (const o of m.objectives) {
      assert.ok(LANDMARKS[m.kind].includes(o.name), `${tag}: ${o.name}`); assert.ok(o.r >= 9 && o.r <= 14, tag); assert.ok(m.walkable(o.x, o.y), tag);
      if (!['the orchard', 'the crossroads'].includes(o.name)) assert.equal(m.buildings[m.buildingAt(o.x, o.y)]?.name, o.name, tag);
      for (const p of m.objectives) if (p !== o) assert.ok(dist(o, p) > 36, `${tag}: ${o.name} and ${p.name} only ${dist(o, p).toFixed(0)} m apart`);
      assert.ok(rectDist(A, o) > 26, `${tag}: ${o.name} is on the attacker's doorstep`);
    }
    const f = m.objectives.reduce((s, o) => s + rectDist(A, o) / (rectDist(A, o) + rectDist(D, o)), 0) / 3; lean += f; assert.ok(f > 0.42, `${tag}: ${f.toFixed(2)}`);
  }
  assert.ok(lean / cases.length > 0.52, `mean ${lean / cases.length}`);
});

test('zones: on every edge, dry, and roomy enough for ten squads with vehicles', () => {
  for (const { map: m, tag } of cases) for (const e of EDGES) {
    const z = m.zones[e]; assert.ok(z, tag); let water = 0, open = 0; const spots = [];
    for (let y = z.y; y < z.y + z.h; y++) for (let x = z.x; x < z.x + z.w; x++) {
      if (m.tile(x, y) === T.WATER) water++; if (m.def(x, y).inf <= 1.5) open++;
      const p = { x: x + 0.5, y: y + 0.5 }, q = nearestOpen(m, p.x, p.y, 'veh', 0.1, TANK, false); if (q && spots.every(s => dist(s, p) >= 9)) spots.push(p);
    }
    assert.equal(water, 0, `${tag} ${e}`); assert.ok(open > z.w * z.h * 0.4, `${tag} ${e}: open ${open}`); assert.ok(spots.length >= 10, `${tag} ${e}: ${spots.length} vehicle spots`);
  }
});

test('men and vehicles can get from every zone to every objective', () => {
  for (const { map: m, tag } of cases) for (const e of EDGES) for (const mode of ['inf', 'veh']) {
    const S = starts(m, m.zones[e], mode); assert.ok(S.every(Boolean), tag);
    for (const o of m.objectives) S.forEach((s, i) => {
      if (i && (m.seed + i) % 2) return; // the middle always, the rest by turns
      const p = findPath(m, s.x, s.y, o.x, o.y, { mode, width: TANK, crush: false }); assert.ok(p?.length, `${tag} ${e} ${mode}`); const d = dist(p.at(-1), o);
      if (mode === 'inf') assert.ok(d < 0.01, `${tag}: infantry from ${e} stops ${d.toFixed(0)} m from ${o.name}`);
      else assert.ok(d < 26, `${tag}: tank from ${e} stops ${d.toFixed(0)} m from ${o.name}`);
    });
  }
});

test('every room can be reached through doors, and no ground is cut off', () => {
  for (const { map: m, tag } of cases) {
    const seen = new Uint8Array(m.w * m.h), start = nearestOpen(m, m.zones.west.x + 17, m.zones.west.y + 48, 'inf'), stack = [m.idx(start.x, start.y)]; seen[stack[0]] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % m.w, y = (i / m.w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = i + dx + dy * m.w; if (m.walkable(x + dx, y + dy) && !seen[j] && m.tiles[j] !== T.WINDOW) { seen[j] = 1; stack.push(j); } }
    }
    for (let i = 0; i < seen.length; i++) if (!seen[i] && m.tiles[i] !== T.WINDOW) assert.ok(TILES[m.tiles[i]].inf === Infinity, `${tag}: ${TILES[m.tiles[i]].name} at ${i % m.w},${(i / m.w) | 0} cannot be reached`);
    for (const b of m.buildings) {
      let doors = 0, windows = 0;
      for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (x === b.x || y === b.y || x === b.x + b.w - 1 || y === b.y + b.h - 1) { const t = m.tile(x, y); if (t === T.DOOR) doors++; if (t === T.WINDOW) windows++; }
      assert.ok(doors, `${tag}: building ${b.id} has no door`); if (b.name && b.style !== 'shed') assert.ok(windows >= 3, `${tag}: ${b.name} has ${windows} windows`);
    }
  }
});

test('there is a covered way to every objective', () => {
  let long = 0, total = 0;
  for (const { map: m, tag } of cases) {
    const W = m.w, cd = new Float32Array(m.tiles.length).fill(99), q = []; // steps to the nearest cover or concealment
    m.tiles.forEach((t, i) => { if (TILES[t].cover >= 0.4 || TILES[t].conceal >= 0.4) { cd[i] = 0; q.push(i); } });
    for (let k = 0; k < q.length; k++) { const i = q[k], x = i % W; for (const j of [x ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (j >= 0 && j < cd.length && cd[j] > cd[i] + 1) { cd[j] = cd[i] + 1; q.push(j); } }
    for (const e of EDGES) for (const o of m.objectives) {
      const z = m.zones[e], s = nearestOpen(m, z.x + z.w / 2, z.y + z.h / 2, 'inf'), p = findPath(m, s.x, s.y, o.x, o.y, { avoid: (x, y) => (cd[m.idx(x, y)] > 4 ? 1.3 : 0) });
      let a = s, run = 0, worst = 0;
      for (const b of p) {
        const L = dist(a, b); for (let k = 0; k < L; k++) { const x = a.x + (b.x - a.x) * k / L, y = a.y + (b.y - a.y) * k / L, home = EDGES.some(g => rectDist(m.zones[g], { x, y }) === 0); run = home || cd[m.idx(x, y)] <= 7 ? 0 : run + 1; worst = Math.max(worst, run); }
        a = b;
      }
      total++; if (worst > 25) long++; assert.ok(worst < 40, `${tag}: ${worst} m of open ground from ${e} to ${o.name}`);
    }
  }
  assert.ok(long / total < 0.03, `${long} of ${total} approaches are bare`);
});

test('odd specs still give a playable map', () => {
  for (const spec of [{}, { seed: 'text', kind: 'moon', biome: 'lava' }, { seed: 3, kind: 'urban', entry: { blue: 'north', red: 'north' }, links: [] },
    { seed: 4, kind: 'village', biome: 'arid', links: [1, 2, 3].map(territoryId => ({ edge: 'north', territoryId })) }]) {
    const m = generateMap(spec); assert.equal(m.objectives.length, 3); assert.ok(m.zones.west && m.exits.length >= 2);
    if (spec.links?.length === 3) assert.equal(new Set(m.exits.filter(e => e.edge === 'north').map(e => e.pos)).size, 3);
  }
});
