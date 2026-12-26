// Field works, support sectors and who may dig: the rules behind "Upgrade defenses" and "Raise troops".
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { generateMap } from '../src/tactical/mapgen.js';
import { buildWorks, exposure } from '../src/tactical/works.js';
import { findPath, nearestOpen } from '../src/tactical/path.js';
import { createWorld, World } from '../src/world/world.js';
import { makeSquad } from '../src/world/roster.js';
import { RNG } from '../src/core/rng.js';
import { T } from '../src/data/tiles.js';
import { WORKS } from '../src/data/units.js';

const spec = (o = {}) => { const rng = new RNG(5), f = s => (s === 'blue' ? ['rifle', 'rifle', 'mg', 'at', 'engineer'] : ['regular', 'regular', 'mg', 'rpg']).map(t => makeSquad(rng, s, t)); return { id: 'w', seed: 12, territoryId: 't', name: 'X', kind: 'village', biome: 'temperate', attacker: 'red', entry: { red: 'west', blue: 'east' }, forces: { blue: f('blue'), red: f('red') }, supportPoints: { blue: 50, red: 50 }, supply: { blue: 1, red: 1 }, hour: 12, links: [], ...o }; };
const count = (m, id) => m.tiles.reduce((n, t) => n + (t === id), 0);

test('every level adds to the one before, and the same town is always dug in the same way', () => {
  for (const kind of ['village', 'farmland']) {
    const maps = [0, 1, 2, 3].map(level => { const m = generateMap({ seed: 9, kind, biome: 'temperate', links: [] }); buildWorks(m, { level, from: 'west', seed: 9 }); return m; }), n = id => maps.map(m => count(m, id));
    const bags = n(T.SANDBAG), trench = n(T.TRENCH), teeth = n(T.TEETH), bunkers = maps.map(m => m.buildings.filter(b => b.style === 'bunker').length);
    assert.ok(bags[1] > bags[0] + 15 && bags[2] > bags[1], `${kind} sandbags ${bags}`); assert.ok(!trench[0] && !trench[1] && trench[2] > 15, `${kind} trenches ${trench}`); assert.ok(!teeth[2] && teeth[3] > 10, `${kind} obstacles ${teeth}`); assert.ok(!bunkers[2] && bunkers[3] >= 1, `${kind} bunkers ${bunkers}`);
    const again = generateMap({ seed: 9, kind, biome: 'temperate', links: [] }); buildWorks(again, { level: 3, from: 'west', seed: 9 }); assert.deepEqual(again.tiles, maps[3].tiles);
  }
});
test('works never lock anybody in: every objective can be reached on foot and by tank, from every side', () => {
  for (const [seed, kind] of [[3, 'urban'], [4, 'village'], [5, 'industrial'], [6, 'farmland'], [7, 'airfield']]) {
    const m = generateMap({ seed, kind, biome: 'arid', links: [{ edge: 'west', territoryId: 'a' }, { edge: 'east', territoryId: 'b' }] }); buildWorks(m, { level: 3, from: 'west', seed });
    for (const o of m.objectives) for (const e of ['west', 'east']) for (const [mode, wid] of [['inf', undefined], ['veh', 3.6]]) { const z = m.zones[e], a = nearestOpen(m, z.x + z.w / 2, z.y + z.h / 2, mode, 24, wid), b = nearestOpen(m, o.x, o.y, mode, 24, wid); assert.ok(a && b && findPath(m, a.x, a.y, b.x, b.y, { mode, width: wid }), `${kind}: ${o.name} from the ${e} (${mode})`); }
  }
});
test('defenders start in their works and are harder to hit there, attackers get nothing from them', () => {
  const b = new Battle(spec({ works: 3 })), near = q => b.map.works.posts.some(p => Math.hypot(p.x - q.x, p.y - q.y) < 8); assert.ok(b.squadsOf('blue').filter(near).length >= 2, 'nobody mans the works');
  const post = b.map.works.posts.find(p => p.kind === 'bunker') || b.map.works.posts[0], ours = { side: 'blue', x: post.x, y: post.y, moving: false }; assert.ok(exposure(b, ours) < 0.6); assert.equal(exposure(b, { ...ours, side: 'red' }), 1); assert.equal(exposure(b, { ...ours, moving: true }), 1);
  assert.equal(new Battle(spec()).map.works, undefined); const s = b.squadsOf('blue')[0], out = b.map.works.posts.map(p => b.command('blue', { type: 'deploy', squadId: s.id, x: p.x, y: p.y })); assert.ok(out.some(r => r.ok));
});
test('a battle with works replays exactly', () => {
  const run = () => { const b = new Battle(spec({ works: 2 })); b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); for (let i = 0; i < 600; i++) b.step(); return b; }, a = run(), c = run(); assert.equal(a.rng.s, c.rng.s); assert.deepEqual(a.soldiers.map(s => [s.x, s.y, s.state]), c.soldiers.map(s => [s.x, s.y, s.state]));
});

const calm = seed => { const w = createWorld(seed); w.ai.red = null; for (const g of w.groups) g.move = null; w.sides.blue.points = 1000; return w; };
test('upgrade defenses needs engineers who stay, costs points and time, and stops when they leave', () => {
  const w = calm(4242), g = w.groups.find(q => q.side === 'blue' && w.territory(q.territoryId).owner === 'blue' && q.squads.some(s => s.type === 'engineer')), t = w.territory(g.territoryId), bare = w.territories.find(q => q.owner === 'blue' && !w.engineersAt(q.id, 'blue'));
  assert.match(w.command('blue', { type: 'fortify', territoryId: bare.id }).reason, /engineer/); assert.equal(w.command('blue', { type: 'fortify', territoryId: w.sides.red.capitalId }).ok, false);
  const r = w.command('blue', { type: 'fortify', territoryId: t.id }); assert.ok(r.ok); assert.equal(w.sides.blue.points, 1000 - WORKS[1].cost); assert.equal(w.command('blue', { type: 'fortify', territoryId: t.id }).ok, false, 'one job at a time');
  w.step(20); const left = t.works.job.left; assert.ok(left < WORKS[1].hours - 0.8); const team = g.squads.splice(g.squads.findIndex(s => s.type === 'engineer'), 1)[0]; w.step(30); assert.ok(Math.abs(t.works.job.left - left) < 0.2, 'nobody digs'); assert.ok(w.drainEvents().some(e => /has stopped/.test(e.text)));
  const saved = World.fromJSON(JSON.parse(JSON.stringify(w))); assert.deepEqual(saved.territory(t.id).works, t.works); g.squads.push(team); w.step(60); assert.equal(t.works.level, 1); assert.equal(t.works.job, null);
  assert.equal(w.battleSpec(t.id), null); w.setOwner(t, 'red'); assert.equal(t.works.level, 0, 'a lost town loses a level');
});
test('up to ten engineer teams dig together, an eleventh changes nothing, and nobody digs for free', () => {
  const w = calm(4242), g = w.groups.find(q => q.side === 'blue' && w.territory(q.territoryId).owner === 'blue' && q.squads.some(s => s.type === 'engineer')), t = w.territory(g.territoryId), one = g.squads.find(s => s.type === 'engineer');
  const teams = n => { for (const q of w.groupsAt(t.id, 'blue')) q.squads = q.squads.filter(s => s.type !== 'engineer'); for (let i = 0; i < n; i++) g.squads.push(JSON.parse(JSON.stringify({ ...one, id: `dig${i}` }))); return w.engineersAt(t.id, 'blue'); };
  assert.deepEqual([0, 1, 2, 3, 10, 11].map(n => { assert.equal(teams(n), n); return w.diggers(t); }), [0, 1, 1.5, 2, 5.5, 5.5]);
  teams(10); const purse = w.sides.blue.points; assert.ok(w.command('blue', { type: 'fortify', territoryId: t.id }).ok); assert.equal(w.sides.blue.points, purse - WORKS[1].cost, 'the price stays the same'); assert.ok(Math.abs(w.worksLeft(t.id) - WORKS[1].hours / 5.5) < 1e-9);
  const from = w.time; while (t.works.level < 1 && w.time < from + 3) w.step(0.1); assert.ok(w.time - from < 0.8, `${(w.time - from).toFixed(2)} hours`);
});
test('new squads only come in where they can land', () => {
  for (const seed of [97, 582, 776, 4242]) {
    const w = calm(seed), kinds = { base: 0, air: 0, sea: 0 }; for (const t of w.territories) { const how = w.landing(t.id); if (how) kinds[how]++; } assert.equal(kinds.base, 2); assert.equal(kinds.air, 2); assert.ok(kinds.sea >= 1 && kinds.sea <= 8, `seed ${seed}: ${kinds.sea} ports`);
    for (const t of w.held('blue')) { const how = w.landing(t.id), rifle = w.command('blue', { type: 'recruit', territoryId: t.id, unit: 'rifle' }), tank = w.command('blue', { type: 'recruit', territoryId: t.id, unit: 'mrap' }); assert.equal(rifle.ok, !!how, `${t.name} ${how}`); assert.equal(tank.ok, how === 'base' || how === 'sea'); if (!how) assert.match(rifle.reason, /land/); if (how === 'air') assert.match(tank.reason, /Too heavy/); }
    assert.deepEqual([...World.fromJSON(w.toJSON()).ports()], [...w.ports()]);
  }
});
test('the enemy digs in as well, and blue only knows what it could have seen', () => {
  const w = createWorld(31); w.sides.red.points = 900; const cap = w.territory(w.sides.red.capitalId); assert.equal(cap.works.level, 1); assert.equal(cap.works.seen, 0);
  for (let i = 0; i < 500 && !w.over; i++) { w.step(2); w.drainEvents(); } assert.ok(w.territories.some(t => t.owner === 'red' && t.works && (t.works.job || t.works.level > 1 || t.id !== cap.id)), 'he never dug');
});
