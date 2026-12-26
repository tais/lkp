import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleMap } from '../src/tactical/map.js';
import { T, TILES } from '../src/data/tiles.js';
import { findPath, nearestOpen, findCover, reachable } from '../src/tactical/path.js';
import { RNG } from '../src/core/rng.js';

const rect = (m, x, y, w, h, t) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) m.set(i, j, t); };
const house = (m, x, y, w, h) => {
  rect(m, x, y, w, h, T.WALL); rect(m, x + 1, y + 1, w - 2, h - 2, T.FLOOR);
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) m.building[m.idx(i, j)] = 0;
  m.buildings.push({ id: 0, x, y, w, h, name: null, floors: 1, roof: 0 });
};
// Every tile the route touches must be passable for infantry.
function walk(m, x0, y0, path, test) {
  let x = x0, y = y0, len = 0;
  for (const p of path) {
    m.trace(x, y, p.x, p.y, (tx, ty, d) => { if (d > 1e-6) assert.ok(test(tx, ty, d), `blocked at ${tx},${ty}`); return false; });
    len += Math.sqrt((p.x - x) ** 2 + (p.y - y) ** 2); x = p.x; y = p.y;
  }
  return len;
}
const inf = m => (x, y) => m.walkable(x, y);

test('open ground gives one straight leg to the exact goal', () => {
  const m = new BattleMap();
  assert.deepEqual(findPath(m, 10.2, 10.7, 120.3, 60.9), [{ x: 120.3, y: 60.9 }]);
  assert.deepEqual(findPath(m, 10.2, 10.7, 10.4, 10.9), [{ x: 10.4, y: 10.9 }]);
});

test('goes round walls without cutting corners', () => {
  const m = new BattleMap(); rect(m, 50, 20, 1, 100, T.WALL);
  const p = findPath(m, 40.5, 70.5, 60.5, 70.5), len = walk(m, 40.5, 70.5, p, inf(m));
  assert.ok(p.length >= 2 && p.length <= 5); assert.ok(len > 90 && len < 115, `length ${len}`);
  assert.deepEqual(p.at(-1), { x: 60.5, y: 70.5 });
  // Two walls that only touch at a corner form a closed line.
  const c = new BattleMap(20, 20); rect(c, 0, 9, 10, 1, T.WALL); rect(c, 10, 10, 10, 1, T.WALL);
  assert.equal(reachable(c, 5, 5, 5, 15), false);
  assert.ok(findPath(c, 5.5, 5.5, 5.5, 15.5).at(-1).y < 10);
});

test('uses the door of a house, and a window when there is no door', () => {
  const m = new BattleMap(); house(m, 30, 30, 10, 8); m.set(35, 37, T.DOOR); m.set(35, 30, T.WINDOW);
  const p = findPath(m, 35.5, 50.5, 33.5, 33.5); let door = false;
  walk(m, 35.5, 50.5, p, (x, y) => { door ||= m.tile(x, y) === T.DOOR; assert.notEqual(m.tile(x, y), T.WINDOW); return m.walkable(x, y); });
  assert.ok(door);
  m.set(35, 37, T.WALL);
  assert.deepEqual(findPath(m, 35.5, 50.5, 33.5, 33.5).at(-1), { x: 33.5, y: 33.5 });
});

test('blocked and unreachable goals end at the nearest reachable tile', () => {
  const m = new BattleMap(); rect(m, 100, 80, 20, 20, T.WATER);
  const p = findPath(m, 90.5, 90.5, 102.5, 90.5).at(-1); assert.deepEqual(p, { x: 99.5, y: 90.5 });
  const island = new BattleMap(); rect(island, 100, 80, 20, 20, T.WATER); rect(island, 108, 88, 4, 4, T.GRASS);
  const q = findPath(island, 50.5, 90.5, 110.5, 90.5).at(-1);
  assert.ok(island.walkable(q.x, q.y) && Math.abs(q.x - 110) < 13);
  assert.ok(findPath(m, 50, 50, 400, 50).at(-1).x > 250, 'a goal off the map ends at the edge');
  const walled = new BattleMap(30, 30); rect(walled, 0, 0, 30, 30, T.WALL);
  assert.equal(findPath(walled, 5, 5, 20, 20), null);
  assert.equal(nearestOpen(walled, 5, 5, 'inf'), null);
});

test('someone standing in a wall can still get out', () => {
  const m = new BattleMap(); rect(m, 48, 48, 5, 5, T.WALL);
  const p = findPath(m, 48.5, 50.5, 20.5, 50.5);
  assert.ok(p.length >= 2 && m.walkable(p[0].x, p[0].y)); assert.deepEqual(p.at(-1), { x: 20.5, y: 50.5 });
});

test('vehicles need room for their width', () => {
  const m = new BattleMap(); rect(m, 100, 0, 2, 192, T.WALL); rect(m, 100, 40, 2, 2, T.GRASS); rect(m, 100, 150, 2, 6, T.GRASS);
  const y = p => p.reduce((s, q) => (Math.abs(q.x - 101) < 8 ? q.y : s), 0);
  assert.ok(y(findPath(m, 80.5, 41, 120.5, 41, { mode: 'inf' })) < 60);
  const v = findPath(m, 80.5, 41, 120.5, 41, { mode: 'veh', width: 3.6 });
  assert.ok(v.some(q => q.y > 145), 'takes the wide gap'); assert.deepEqual(v.at(-1), { x: 120.5, y: 41 });
  rect(m, 100, 150, 2, 6, T.WALL);
  assert.ok(findPath(m, 80.5, 41, 120.5, 41, { mode: 'veh', width: 3.6 }).at(-1).x < 100);
});

test('vehicles crush a hedge or low wall when the way round is long, not otherwise', () => {
  const m = new BattleMap(); rect(m, 100, 0, 1, 192, T.LOWWALL);
  assert.ok(findPath(m, 80.5, 90, 120.5, 90, { mode: 'veh' }).at(-1).x > 119);
  assert.ok(findPath(m, 80.5, 90, 120.5, 90, { mode: 'veh', crush: false }).at(-1).x < 100);
  rect(m, 100, 100, 1, 8, T.GRASS);
  const p = findPath(m, 80.5, 90, 120.5, 90, { mode: 'veh' }); let hit = 0;
  walk(m, 80.5, 90, p, (x, y) => { if (m.tile(x, y) === T.LOWWALL) hit++; return true; });
  assert.equal(hit, 0);
});

test('a winding road is followed, not smoothed into the field', () => {
  const m = new BattleMap(), mid = x => 90 + 18 * Math.sin(x / 25); rect(m, 0, 0, 256, 192, T.CROPS);
  for (let x = 0; x < 256; x++) rect(m, x, Math.round(mid(x)) - 4, 1, 8, T.ROAD);
  for (const mode of ['inf', 'veh']) {
    let off = 0; const p = findPath(m, 10.5, mid(10), 240.5, mid(240), { mode });
    walk(m, 10.5, mid(10), p, (x, y, d) => { if (m.tile(x, y) !== T.ROAD) off += d; return true; });
    assert.ok(off < 20, `${mode} left the road for ${off} m`); // only grazing the stepped edge assert.ok(p.length < 30, `${p.length} waypoints`);
  }
});

test('avoid adds cost, and the map can change under it', () => {
  const m = new BattleMap();
  const p = findPath(m, 20.5, 90.5, 120.5, 90.5, { avoid: (x, y) => (Math.abs(x - 70) < 10 && Math.abs(y - 90) < 12 ? 5 : 0) });
  assert.ok(p.some(q => Math.abs(q.y - 90) >= 11.5));
  assert.equal(findPath(m, 20.5, 90.5, 120.5, 90.5).length, 1);
  rect(m, 70, 60, 1, 60, T.WALL); assert.ok(findPath(m, 20.5, 90.5, 120.5, 90.5).length > 1);
  m.set(70, 90, T.BREACH); assert.equal(findPath(m, 20.5, 90.5, 120.5, 90.5).length, 1);
});

test('maxNodes stops early with a partial route', () => {
  const m = new BattleMap(); rect(m, 60, 10, 1, 170, T.WALL);
  const p = findPath(m, 20.5, 90.5, 100.5, 90.5, { maxNodes: 200 });
  assert.ok(p.length && p.at(-1).x < 60);
});

test('nearestOpen', () => {
  const m = new BattleMap(); rect(m, 40, 40, 9, 9, T.WATER); rect(m, 100, 100, 1, 20, T.LOWWALL);
  assert.deepEqual(nearestOpen(m, 12.3, 14.8, 'inf'), { x: 12.3, y: 14.8 });
  const p = nearestOpen(m, 41, 44.5, 'inf'); assert.ok(m.walkable(p.x, p.y) && p.x < 40);
  const v = nearestOpen(m, 41, 44.5, 'veh'); assert.ok(v.x < 39);
  const w = nearestOpen(m, 100.5, 110.5, 'veh'); assert.ok(Math.abs(w.x - 100.5) >= 2, 'does not park on a wall');
  assert.equal(nearestOpen(m, 44, 44, 'veh', 2), null);
});

test('findCover: distinct spots, behind something, on the right side of it', () => {
  const m = new BattleMap(); rect(m, 100, 80, 1, 12, T.LOWWALL);
  const spots = findCover(m, 95, 86, { count: 5, threat: { x: 150, y: 86 } });
  assert.equal(spots.length, 5);
  for (const s of spots) {
    assert.ok(m.walkable(s.x, s.y)); assert.ok(m.cover(s.x, s.y, 150, 86) >= 0.6); assert.ok(s.x < 100, 'on the safe side of the wall');
    for (const o of spots) if (o !== s) assert.ok(Math.sqrt((o.x - s.x) ** 2 + (o.y - s.y) ** 2) >= 1.2);
  }
  for (let i = 1; i < 5; i++) assert.ok(spots[i - 1].score >= spots[i].score);
  const more = findCover(m, 95, 86, { count: 3, threat: { x: 150, y: 86 }, taken: spots });
  for (const s of more) for (const o of spots) assert.ok(Math.sqrt((o.x - s.x) ** 2 + (o.y - s.y) ** 2) >= 1.2);
});

test('findCover: likes windows from the inside, stays reachable', () => {
  const m = new BattleMap(); house(m, 60, 60, 12, 10); m.set(60, 65, T.DOOR); m.set(71, 63, T.WINDOW); m.set(71, 66, T.WINDOW);
  const [a, b] = findCover(m, 66, 65, { count: 2, threat: { x: 130, y: 65 } });
  for (const s of [a, b]) { assert.equal(m.buildingAt(s.x, s.y), 0); assert.equal(s.x, 70.5); assert.ok(m.los(s.x, s.y, 130, 65) > 0.2); }
  const calm = findCover(m, 66, 65, { count: 3 }); assert.ok(calm.every(s => m.buildingAt(s.x, s.y) === 0));
  // Cover on the far side of a river does not count.
  const r = new BattleMap(); rect(r, 100, 0, 3, 192, T.WATER); rect(r, 104, 85, 1, 10, T.SANDBAG);
  assert.ok(findCover(r, 97, 90, { count: 4, threat: { x: 150, y: 90 } }).every(s => s.x < 100));
  assert.deepEqual(findCover(r, 97, 90, { count: 0 }), []);
});

test('fast enough, and repeatable', () => {
  const rng = new RNG(5), m = new BattleMap();
  for (let i = 0; i < 90; i++) { const x = rng.int(5, 235), y = rng.int(5, 175); house(m, x, y, rng.int(6, 14), rng.int(6, 14)); m.set(x + 3, y, T.DOOR); }
  for (let i = 0; i < 600; i++) m.set(rng.int(0, 255), rng.int(0, 191), rng.pick([T.TREE, T.BUSH, T.CROPS, T.LOWWALL]));
  const jobs = []; while (jobs.length < 200) { const j = [rng.range(1, 255), rng.range(1, 191), rng.range(1, 255), rng.range(1, 191)]; if (m.walkable(j[0], j[1])) jobs.push(j); }
  const run = mode => jobs.map(j => findPath(m, ...j, { mode }));
  const first = run('inf'); run('veh');
  // Time on the processor, not on the wall, and the best of a few goes: other tests run at the same time. About 0.5 on a quiet machine.
  const spent = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
  const quickest = fn => { let ms = Infinity; for (let i = 0; i < 6 && ms >= 3; i++) { const t = spent(); fn(); ms = Math.min(ms, (spent() - t) / jobs.length); } return ms; };
  for (const mode of ['inf', 'veh']) { const ms = quickest(() => run(mode)); assert.ok(ms < 3, `${mode} path ${ms.toFixed(2)} ms`); }
  assert.deepEqual(run('inf'), first);
  first.forEach((p, i) => { assert.ok(p.length); walk(m, jobs[i][0], jobs[i][1], p, inf(m)); });
  assert.ok(quickest(() => { for (const j of jobs) findCover(m, j[0], j[1], { count: 5, threat: { x: j[2], y: j[3] } }); }) < 3);
});
