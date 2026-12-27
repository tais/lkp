// Vehicles that stand in the way of each other. Who is parked makes room and goes back to his place, three against three get through one street, a truck gets out from between the trees, and the line of an order gives no unseen vehicle away.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { makeSquad } from '../src/world/roster.js';
import { RNG } from '../src/core/rng.js';
import { T } from '../src/data/tiles.js';

const Y = 96;
// An open field of asphalt with whatever `build` puts on it. The enemy is far away and nobody looks for him.
function field(types, build = () => {}, foes = ['regular']) {
  const rng = new RNG(7), map = new BattleMap(); for (let x = 0; x < map.w; x++) for (let y = 0; y < map.h; y++) map.set(x, y, T.ROAD); build(map);
  map.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 }, north: { x: 66, y: 0, w: 124, h: 34 }, south: { x: 66, y: 158, w: 124, h: 34 } }; map.exits = [{ edge: 'west', pos: Y, width: 6 }, { edge: 'east', pos: Y, width: 6 }]; map.objectives = [{ id: 'o1', name: 'the church', x: 230, y: 30, r: 10 }]; map.dirty.length = 0;
  const b = new Battle({ id: 'b1', seed: 5, territoryId: 't1', name: 'X', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces: { blue: types.map((t, i) => makeSquad(rng, 'blue', t, `Our ${i}`)), red: foes.map((t, i) => makeSquad(rng, 'red', t, `Foe ${i}`)) }, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 12, links: ['west', 'east', 'north', 'south'].map((edge, i) => ({ edge, territoryId: `n${i}` })) }, { map });
  b.command('red', { type: 'delegate', on: false }); for (const s of b.soldiers) s.lookAt = 1e9; const us = b.squadsOf('blue'), them = b.squadsOf('red'), v = us.map(q => b.vehicle(q.vehicleId)); us.forEach((q, i) => b._stand(q, 20, 20 + i * 14, 0)); them.forEach((q, i) => b._stand(q, 250, 186 - i * 12, 0)); b.command('blue', { type: 'begin' });
  const said = []; return { b, us, them, v, map, said, go: (q, order, x, y) => b.command('blue', { type: 'order', squadIds: [q.id], order, x, y }), run: (seconds, each = () => {}) => { const t0 = b.time; while (b.time - t0 < seconds && b.phase === 'live') { b.step(); for (const e of b.drainEvents()) if (e.t === 'radio' && e.side === 'blue') said.push(e.text); if (each() === true) return b.time - t0; } return null; } };
}
const wall = (map, x0, x1, y0 = 0, y1 = 999) => { for (let x = x0; x < x1; x++) for (let y = Math.max(0, y0); y < Math.min(map.h, y1); y++) map.set(x, y, T.WALL); };
const street = (lo, hi, x0 = 90, x1 = 150) => map => { wall(map, x0, x1, 0, lo); wall(map, x0, x1, hi); };
const alley = map => { street(93, 99)(map); for (let x = 126; x < 133; x++) for (let y = 99; y < map.h; y++) map.set(x, y, T.ROAD); }; // the same with a side street
const far = (v, p) => Math.hypot(v.x - p.x, v.y - p.y), NO = /cannot|too narrow|way ends/;
const deep = (v, D, u, U) => { let m = 9; for (const a of [v.heading, v.heading + Math.PI / 2, u.heading, u.heading + Math.PI / 2]) { const c = Math.cos(a), s = Math.sin(a), r = (h, E) => (Math.abs(Math.cos(h - a)) * E.len + Math.abs(Math.sin(h - a)) * E.wid) / 2; m = Math.min(m, r(v.heading, D) + r(u.heading, U) - Math.abs((u.x - v.x) * c + (u.y - v.y) * s)); } return Math.max(0, m); };
// He stands there: his order is done, or he is on Defend or Ambush.
function park(f, i, x, y, h, type) { const q = f.us[i], v = f.v[i]; f.b._stand(q, x, y, h); q.order = { type, x: v.x, y: v.y, facing: h, contactId: null, path: null, goCode: null, issuedAt: 0, startedAt: 0, done: type === 'hold', by: 'p1' }; q.settled = true; q.needPlan = false; return { x: v.x, y: v.y }; }
// The first one drives through the street from the west to the east. When was he through, how deep were hulls in each other, and how far did the others drive?
function past(f, seconds = 60) {
  let max = 0; const metres = f.us.map(() => 0), was = f.v.map(v => ({ x: v.x, y: v.y })), texts = new Set(), t = f.run(seconds, () => { f.v.forEach((v, i) => { metres[i] += far(v, was[i]); was[i] = { x: v.x, y: v.y }; for (let k = 0; k < i; k++) max = Math.max(max, deep(v, f.us[i].def.vehicle, f.v[k], f.us[k].def.vehicle)); if (/past/.test(f.us[i].status.text)) texts.add(`${i} ${f.us[i].status.text}`); }); return f.v[0].x > 153; });
  return { t, max, metres, texts };
}

test('who has nothing to do and stands in the only way makes room, says so, and stays where he is then', () => {
  for (const build of [street(93, 99), alley]) {
    const f = field(['truck', 'mrap'], build); f.b._stand(f.us[0], 74, Y, 0); const at = park(f, 1, 104, Y, 0, 'hold'); f.go(f.us[0], 'move', 172, Y); const r = past(f);
    assert.ok(r.t, 'he is through'); assert.ok(r.max < 0.1, `hulls ${r.max.toFixed(2)} m in each other`); assert.ok(r.texts.has('1 Letting Our 0 past'), [...r.texts].join()); assert.ok(!f.said.some(t => NO.test(t)), f.said.join()); assert.ok(far(f.v[1], at) > 5);
    assert.equal(f.us[1].order.type, 'hold'); assert.ok(!f.us[1].order.path, 'nobody sent him, so there is no line'); const there = { x: f.v[1].x, y: f.v[1].y }; f.run(30); assert.ok(far(f.v[1], there) < 12 && !f.v[1].path && !f.v[1].give);
  }
});

test('who is on Defend or Ambush goes back to his place when the other one is past, also two in a row, and they do not dance round each other', () => {
  for (const [types, order] of [[['tank', 'truck'], 'defend'], [['mrap', 'tank'], 'ambush'], [['ifv', 'truck', 'mrap'], 'defend']]) for (const build of [street(93, 99), alley]) {
    const f = field(types, build); f.b._stand(f.us[0], 74, Y, 0); const at = types.slice(1).map((_, i) => park(f, i + 1, 104 + i * 14, Y, i % 2 ? Math.PI : 0, order)); f.go(f.us[0], 'move', 172, Y); const r = past(f); assert.ok(r.t, `${types} ${order}: he is through`);
    const m = f.v.map(v => ({ x: v.x, y: v.y, n: 0 })); f.run(90, () => { f.v.forEach((v, i) => { m[i].n += far(v, m[i]); m[i].x = v.x; m[i].y = v.y; }); });
    at.forEach((p, i) => { const v = f.v[i + 1]; assert.ok(far(v, p) < 2.5, `${types[i + 1]} stands ${far(v, p).toFixed(1)} m from his place`); assert.ok(m[i + 1].n + r.metres[i + 1] < 170, 'there and back once'); assert.equal(f.us[i + 1].order.type, order); assert.ok(f.us[i + 1].settled && !f.us[i + 1].order.path); }); assert.ok(!f.said.some(t => NO.test(t)), f.said.join());
  }
});

test('where there is room beside him nobody asks him, and an enemy who looks at him keeps him where he is', () => {
  const open = field(['truck', 'mrap']); open.b._stand(open.us[0], 74, Y, 0); const a = park(open, 1, 104, Y, 0, 'hold'); open.go(open.us[0], 'move', 172, Y); assert.ok(open.run(40, () => open.v[0].x > 153)); assert.ok(far(open.v[1], a) < 0.1);
  const go = known => { const f = field(['truck', 'mrap'], street(93, 99)); f.b._stand(f.us[0], 74, Y, 0); const at = park(f, 1, 104, Y, 0, 'hold'); f.go(f.us[0], 'move', 172, Y); let most = 0; f.run(25, () => { if (known) f.b.sides.blue.contacts.splice(0, 9, { id: 'c1', kind: 'at', count: 1, x: 200, y: Y, error: 2, confidence: 0.9, visible: false, firstSeen: 0, lastSeen: f.b.time, _truth: {} }); most = Math.max(most, far(f.v[1], at)); }); return most; };
  assert.ok(go(false) > 5); assert.ok(go(true) < 0.1, 'he does not roll out in front of a missile team');
});

test('three against three in a street too narrow to pass in: all six get through, whoever they are', () => {
  for (const [wide, A, B] of [[5, ['mrap', 'mrap', 'truck'], ['mrap', 'mrap', 'truck']], [6, ['ifv', 'ifv', 'mrap'], ['truck', 'mrap', 'ifv']], [7, ['ifv', 'ifv', 'mrap'], ['truck', 'mrap', 'ifv']]]) {
    const lo = Y - (wide >> 1), f = field([...A, ...B], street(lo, lo + wide)); f.us.forEach((q, i) => (i < 3 ? f.b._stand(q, 76 - i * 11, Y, 0) : f.b._stand(q, 164 + (i - 3) * 11, Y, Math.PI)));
    f.us.forEach((q, i) => f.go(q, 'move', i < 3 ? 172 + i * 12 : 68 - (i - 3) * 12, Y + (i % 2 ? 14 : -14))); const end = f.us.map(() => false);
    const t = f.run(150, () => { f.v.forEach((v, i) => { if (i < 3 ? v.x > 153 : v.x < 87) end[i] = true; }); return end.every(Boolean); }); assert.ok(t, `${wide} m: ${end}`); assert.ok(!f.said.some(s => NO.test(s)), f.said.join());
  }
});

test('the line of an order gives no unseen vehicle away, and goes round one that we see', () => {
  const line = (seen, there = true) => { const f = field(['tank'], undefined, ['regular', 'tank']); f.b._stand(f.us[0], 60, Y, 0); f.b._stand(f.them[1], there ? 100 : 240, there ? Y : 20, Math.PI / 2); f.b.visible.blue.clear(); if (seen) f.b.visible.blue.add(f.them[1].vehicleId); f.go(f.us[0], 'move', 140, Y); return JSON.stringify(f.us[0].order.path); };
  assert.equal(line(false), line(false, false), 'the same line as with nobody there'); assert.notEqual(line(true), line(false));
});

test('a hull that he first sees on the way makes him look for another way then, and not when it stands in front of his bow', () => {
  const f = field(['mrap', 'rifle'], undefined, ['regular', 'tank']); f.b._stand(f.us[0], 20, Y, 0); f.b._stand(f.them[1], 200, Y, Math.PI / 2); f.b.vehicle(f.them[1].vehicleId).state = 'abandoned'; for (const id of f.them[1].soldierIds) f.b.soldier(id).state = 'gone'; f.b.visible.blue.clear(); f.go(f.us[0], 'move', 235, Y);
  const flat = () => !f.us[0].order.path || f.us[0].order.path.every(p => Math.abs(p.y - Y) < 1); assert.ok(flat(), 'he does not know of it'); f.run(4); assert.ok(flat()); assert.ok(f.run(15, () => !flat()), 'round it now'); assert.ok(f.v[0].x < 100); assert.ok(f.run(60, () => f.v[0].x > 230));
});

test('a wreck that we have found stays on our map, one that nobody has seen yet does not bend the line', () => {
  const line = found => { const f = field(['tank'], map => { if (!found) wall(map, 80, 82, 60, 130); }, ['regular', 'tank']); f.b._stand(f.us[0], 60, 40, 0); f.b._stand(f.them[1], 100, Y, Math.PI / 2); const w = f.b.vehicle(f.them[1].vehicleId); w.state = 'abandoned'; f.b.visible.blue.clear(); for (const id of f.them[1].soldierIds) f.b.soldier(id).state = 'dead'; if (found) f.b._stand(f.us[0], 60, Y, 0); for (let i = 0; i < 12; i++) f.b.step(); return { known: !!w.known }; };
  assert.equal(line(true).known, true); assert.equal(line(false).known, false);
});

test('a truck that is wedged between two trees breaks one of them after a while and drives off', () => {
  const trees = [[45, 33], [48, 33], [43, 30], [43, 34], [43, 37], [46, 39], [49, 37], [40, 33], [46, 28]], f = field(['truck', 'rifle'], map => { for (const [x, y] of trees) map.set(x, y, T.TREE); }), v = f.v[0]; Object.assign(v, { x: 46.976103, y: 33.496329, heading: 0.624596, squeeze: 0.825 });
  let best = 0; for (const [x, y] of [[117, 40], [120, 70], [100, 20]]) { f.go(f.us[0], 'move', x, y); f.run(30, () => { best = Math.max(best, far(v, { x: 46.976103, y: 33.496329 })); }); } assert.ok(best > 40, `he got ${best.toFixed(1)} m away`); assert.ok(trees.filter(([x, y]) => f.map.tile(x, y) !== T.TREE).length <= 2, 'and not the whole wood');
});
