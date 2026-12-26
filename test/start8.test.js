// The first minute of a battle: a start line to stand behind, nobody placed in plain view, and no walking about or shooting before the attack begins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSpec } from '../tools/lab.mjs';
import { Battle } from '../src/tactical/battle.js';
import { generateMap } from '../src/tactical/mapgen.js';
import { findPath } from '../src/tactical/path.js';
import { losBetween } from '../src/tactical/height.js';
import { T } from '../src/data/tiles.js';

const OPP = { west: 'east', east: 'west', north: 'south', south: 'north' }, flat = m => Buffer.from(m.tiles).toString('base64'), BIOMES = ['temperate', 'arid', 'boreal'];
const land = (kind, seed, from, biome = 'temperate', field = 'small') => generateMap({ kind, seed, biome, field, attacker: 'blue', entry: { blue: from, red: OPP[from] } });
const deepOf = (m, e, x, y) => (e === 'west' ? x : e === 'east' ? m.w - 1 - x : e === 'north' ? y : m.h - 1 - y);
const begin = (j, lead = true) => { const b = new Battle(makeSpec(j)); if (lead) b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); return b; };
const run = (b, secs, each = () => {}) => { while (b.phase === 'live' && b.time < secs) { b.step(); each(b, b.drainEvents()); } return b; };

test('open country has a start line at the edge where the attacker comes in, towns do not', () => {
  for (const kind of ['farmland', 'village', 'airfield']) for (const [i, e] of Object.keys(OPP).entries()) {
    const m = land(kind, 40 + i, e, BIOMES[i % 3]), z = m.zones[e], h = e === 'west' || e === 'east'; assert.deepEqual(m.lines, [e]); let tall = 0, len = 0;
    for (let s = h ? z.y : z.x; s < (h ? z.y + z.h : z.x + z.w); s++) { len++; for (let d = 14; d < 34; d++) { const [x, y] = h ? [e === 'west' ? d : m.w - 1 - d, s] : [s, e === 'north' ? d : m.h - 1 - d]; if ([T.WALL, T.TREE, T.HEDGE, T.BUSH].includes(m.tile(x, y))) { tall++; break; } } }
    assert.ok(tall / len > 0.5, `${kind} ${e}: something to stand behind along ${tall} of ${len} m`);
  }
  for (const kind of ['urban', 'industrial']) assert.equal(land(kind, 3, 'west').lines, undefined); assert.equal(land('airfield', 3, 'west', 'temperate', 'large').lines, undefined, 'a large airfield has its own fields there'); assert.deepEqual(land('village', 3, 'west', 'temperate', 'large').lines, ['west']);
  assert.equal(flat(land('farmland', 9, 'west')), flat(land('farmland', 9, 'west')), 'the same seed gives the same ground');
});
test('it never blocks a road, an exit or a vehicle', () => {
  for (const field of ['small', 'normal']) for (const kind of ['farmland', 'village', 'airfield']) for (const [i, e] of Object.keys(OPP).entries()) {
    const m = land(kind, 60 + i, e, BIOMES[i % 3], field), z = m.zones[e];
    for (const k of m.exits.filter(k => k.edge === e)) for (let d = 1; d < 30; d++) { const [x, y] = e === 'west' ? [d, k.pos] : e === 'east' ? [m.w - 1 - d, k.pos] : e === 'north' ? [k.pos, d] : [k.pos, m.h - 1 - d]; if (d < 6) assert.ok(m.def(x, y).veh < Infinity, `${kind} ${e}: exit at ${k.pos}`); }
    for (const r of m.roads) for (const [x, y] of r.pts) if (m.inside(x, y) && deepOf(m, e, x, y) < 36) assert.notEqual(m.tile(x, y), T.WALL, `${kind} ${e}: a wall on the road at ${x | 0}, ${y | 0}`);
    const from = [z.x + z.w * 0.5, z.y + z.h * 0.5], o = m.objectives[0]; assert.ok(findPath(m, ...from, o.x, o.y, { mode: 'veh', width: 3.6 }), `${kind} ${e}: a tank gets out`);
  }
});
test('a task force that comes in from another side has a start line there too', () => {
  const spec = makeSpec({ kind: 'farmland', seed: 1400, attacker: 'blue', size: 'small', columns: 2 }), b = new Battle(spec), one = new Battle(makeSpec({ kind: 'farmland', seed: 1400, attacker: 'blue', size: 'small' }));
  assert.equal(b.fronts.length, 2); assert.deepEqual([...b.map.lines].sort(), [...b.fronts].sort()); assert.equal(one.map.lines.length, 1);
  assert.equal(flat(generateMap(spec)), flat(b.map), 'the same forces give the same ground');
});
test('a tank seldom drives a long way round the start line', () => {
  let n = 0, long = 0;
  for (const kind of ['farmland', 'village', 'airfield']) for (let seed = 920; seed < 928; seed++) {
    const e = Object.keys(OPP)[seed % 4], m = land(kind, seed, e, BIOMES[seed % 3]), z = m.zones[e], h = e === 'west' || e === 'east';
    for (let s = (h ? z.y : z.x) + 6; s < (h ? z.y + z.h : z.x + z.w) - 4; s += 6) {
      const p = d => (h ? [e === 'west' ? d : m.w - d, s] : [s, e === 'north' ? d : m.h - d]), a = p(12), c = p(44); if (!(m.def(a[0] | 0, a[1] | 0).veh < Infinity) || !(m.def(c[0] | 0, c[1] | 0).veh < Infinity)) continue;
      const r = findPath(m, ...a, ...c, { mode: 'veh', width: 3.6 }); n++; assert.ok(r, `${kind} ${seed}: no way out`); let L = 0, q = a; for (const w of r.path || r) { const x = w.x ?? w[0], y = w.y ?? w[1]; L += Math.hypot(x - q[0], y - q[1]); q = [x, y]; } if (L > 48) long++;
    }
  }
  assert.ok(long / n < 0.16, `${long} of ${n} drives are more than half longer than straight on, it was one in five`);
});
test('whoever attacks is formed up out of sight', () => {
  let men = 0, open = 0;
  for (const kind of ['farmland', 'village', 'airfield']) for (let seed = 201; seed < 209; seed++) for (const attacker of ['blue', 'red']) {
    const b = new Battle(makeSpec({ kind, seed, attacker, size: 'small' })), his = b.soldiers.filter(s => s.side !== attacker);
    for (const s of b.soldiers) if (s.side === attacker && !s.crew) { men++; if (his.some(d => Math.hypot(d.x - s.x, d.y - s.y) < 125 && losBetween(b.map, d, s) > 0.35)) open++; }
  }
  assert.ok(open / men < 0.3, `${Math.round(100 * open / men)}% of the men in clear view, it was 40 to 55%`);
});
test('at the start line nobody gets up and nobody fires on his own before the attack begins', () => {
  for (const j of [{ kind: 'farmland', seed: 202, attacker: 'red' }, { kind: 'village', seed: 203, attacker: 'blue' }, { kind: 'airfield', seed: 201, attacker: 'red' }]) {
    const b = begin({ ...j, size: 'small' }), mine = b.squadsOf(j.attacker).filter(q => q.kind !== 'vehicle'), at = Object.fromEntries(mine.map(q => [q.id, [q.x, q.y]])); let shots = 0;
    run(b, 8, (_, ev) => { shots += ev.filter(e => e.t === 'shot' && e.side === j.attacker && e.weapon !== 'aagun').length; });
    const up = mine.filter(q => Math.hypot(q.x - at[q.id][0], q.y - at[q.id][1]) > 6 && q.suppression < 20 && !q.task); assert.deepEqual(up.map(q => q.name), [], `${j.kind}: walking about`);
    assert.ok(mine.filter(q => q.order.type === 'ambush').length >= mine.length * 0.6, `${j.kind}: they lie low`); assert.ok(shots < 12, `${j.kind}: ${shots} shots`);
  }
});
test('the attack does begin, and a player who leads his own men keeps them as he put them', () => {
  const b = run(begin({ kind: 'farmland', seed: 202, attacker: 'red', size: 'small' }), 75), far = b.squadsOf('red').filter(q => q.active && b._off(q.x, q.y) > 12); assert.ok(far.length >= 2, `${far.length} teams on their way after 75 s`);
  const p = run(begin({ kind: 'village', seed: 203, attacker: 'blue', size: 'small' }, false), 5); for (const q of p.squadsOf('blue')) assert.equal(q.order.type, 'hold', q.name);
  const t = run(begin({ kind: 'village', seed: 203, attacker: 'blue', size: 'small' }), 5); assert.ok(t.squadsOf('blue').some(q => q.order.low)); t.command('blue', { type: 'delegate', on: false }); run(t, 5.5); for (const q of t.squadsOf('blue')) assert.ok(!q.order.low && q.order.type !== 'ambush', `${q.name} still holds fire after the player took over`);
});
test('the first minute is quiet on average, and a battle rebuilt from its log is the same', () => {
  let hits = 0, n = 0; for (const kind of ['village', 'farmland', 'airfield']) for (const seed of [201, 202, 203]) for (const attacker of ['blue', 'red']) { n++; run(begin({ kind, seed, attacker, size: 'small' }), 60, (_, ev) => { hits += ev.filter(e => e.t === 'casualty').length; }); }
  assert.ok(hits / n < 3, `${(hits / n).toFixed(1)} men hit in the first minute`);
  const j = { kind: 'farmland', seed: 205, attacker: 'red', size: 'small' }, sum = b => b.soldiers.map(s => [s.x, s.y, s.health].map(v => v.toFixed(3)).join()).join(' '), a = run(begin(j), 40), r = Battle.rerun(a.spec, a.log, a.tick); r.run(); assert.equal(sum(r.battle), sum(a));
});
