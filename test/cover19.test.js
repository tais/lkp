// Men go where you point: into the brush, and they stay there. And what the game can say about a place before the order is given
// is what the order then does, no more than our own side knows, and without touching the battle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { T, TILES } from '../src/data/tiles.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { foresee, foreseeing, firstNoticed, judge } from '../src/tactical/foresight.js';
import { settledSign, spotChance, wellHidden } from '../src/tactical/intel.js';
import { menOf, pickSpots } from '../src/tactical/movement.js';
import { findPath, nearestOpen, pathEnd, reachable, thicket } from '../src/tactical/path.js';
import { suppress } from '../src/tactical/morale.js';
import { fingerprint, pack } from '../src/save.js';
import { roomFor, spread } from '../src/ui/hand.js';
import { createWorld } from '../src/world/world.js';
import { makeSquad, RNG } from '../src/world/roster.js';

const PLAIN = ['move', 'fast', 'sneak', 'ambush'], ALL = [...PLAIN, 'defend'], GROWN = [T.BUSH, T.TREE, T.CROPS, T.HEDGE];
const inGrowth = (b, p) => GROWN.includes(b.map.tile(p.x, p.y)) && b.map.buildingAt(p.x, p.y) < 0;
const names = list => list.map(p => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).sort(), goals = (b, sq) => menOf(b, sq).map(s => s.goal);
const battle = (seed, o = {}, map = null) => {
  const rng = new RNG(seed), list = (side, l) => l.map((t, i) => makeSquad(rng, side, t, `${side === 'blue' ? 'Viper' : 'Wolf'} ${i + 1}`)), { blue = ['rifle'], red = ['regular'], ...rest } = o;
  return new Battle({ id: 'c19', seed, territoryId: 't', name: 'X', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, hour: 12, forces: { blue: list('blue', blue), red: list('red', red) }, ...rest }, map ? { map } : {});
};
// A bare field with whatever the test puts on it. Nobody commands, the enemy waits far away.
function field(build, o = {}) {
  const m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } }; m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = [{ id: 'o1', name: 'the church', x: 200, y: 96, r: 10 }];
  build(m); m.dirty.length = 0; const b = battle(o.seed || 5, o, m); for (const c of Object.values(b.commanders)) c.step = () => {}; b.command('blue', { type: 'begin' });
  const us = b.squadsOf('blue'), them = b.squadsOf('red'); us.forEach((q, i) => b._stand(q, 60, 80 + i * 12, 0)); them.forEach((q, i) => b._stand(q, 240, 80 + i * 12, Math.PI)); return { b, m, us, them };
}
const box = (m, x, y, w, h, t) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) m.set(x + i, y + j, t); };
const tell = (b, sq, order, x, y, o = {}) => b.command('blue', { type: 'order', squadIds: [sq.id], order, x, y, ...o });
const run = (b, seconds, each = () => {}) => { for (let i = 0; i < seconds * 10; i++) { each(); b.step(); } };
const arrive = (b, sq) => { for (let i = 0; i < 2400 && !(sq.settled && !menOf(b, sq).some(s => s.path)); i++) b.step(); assert.ok(sq.settled, 'they got there'); };
const report = (b, x, y) => { const c = b.sides.blue.contacts; c.length = 0; c.push({ id: 'k', side: 'blue', kind: 'infantry', count: 5, x, y, error: 2, confidence: 0.9, visible: true, firstSeen: b.time, lastSeen: b.time, _truth: { squadId: null }, _q: 0.9, _kq: 0.9, _fear: 0, _said: true, _clear: 0, _fixAt: -99, _was: null }); };
// Everything there is to a battle, as text.
const state = b => JSON.stringify([b.tick, b.rng.s, b.voice.s, b.intel, b.budget, b.squads, b.soldiers, b.vehicles, b.projectiles, b.strikes, b.sides, b.log, b.events, b.objectives, [...b.visible.blue], [...b.visible.red], b.map.version]);

test('a click on brush, trees, crops or a hedge brings every man into it, on Move, Fast, Sneak and Ambush', () => {
  for (const [name, t, w, h] of [['brush', T.BUSH, 9, 9], ['trees', T.TREE, 9, 9], ['crops', T.CROPS, 12, 12], ['hedge', T.HEDGE, 1, 20]]) for (const order of PLAIN) {
    const { b, us: [sq] } = field(m => { box(m, 100, 90, w, h, t); for (let y = 86; y < 108; y += 3) m.set(116, y, T.LOWWALL); box(m, 96, 88, 1, 12, T.SANDBAG); });
    assert.ok(tell(b, sq, order, 100 + w / 2, 90 + h / 2).ok); const at = goals(b, sq); assert.ok(at.every(p => inGrowth(b, p)), `${name}, ${order}: ${at.filter(p => !inGrowth(b, p)).length} outside`);
    for (const p of at) for (const q of at) assert.ok(p === q || Math.hypot(p.x - q.x, p.y - q.y) > 1.1, 'nobody on top of another');
    const near = at.map(p => Math.min(...at.filter(q => q !== p).map(q => Math.hypot(p.x - q.x, p.y - q.y)))); assert.ok(near.reduce((n, d) => n + d, 0) / near.length >= 2, 'they spread out');
  }
});
test('who has something hard in front of him comes first', () => {
  const { b, us: [sq] } = field(m => { box(m, 100, 90, 8, 8, T.BUSH); for (const y of [90, 93, 96]) m.set(108, y, T.LOWWALL); }); tell(b, sq, 'move', 104, 94, { facing: 0 });
  assert.equal(goals(b, sq).filter(p => b.map.cover(p.x, p.y, p.x + 60, p.y) >= 0.6).length, 3, 'all three places behind the wall are taken'); assert.ok(goals(b, sq).every(p => inGrowth(b, p)));
});
test('something hard counts only when it stands on the side of the enemy', () => {
  for (const [facing, n] of [[Math.PI, 3], [0, 0]]) { const { b, us: [sq] } = field(m => { box(m, 100, 90, 8, 8, T.BUSH); for (const y of [91, 94, 97]) m.set(99, y, T.LOWWALL); }); tell(b, sq, 'move', 104, 94, { facing }); assert.equal(goals(b, sq).filter(p => b.map.cover(p.x, p.y, p.x - 60, p.y) >= 0.6).length, n); }
});
test('in a large bush they keep well apart', () => {
  const { b, us: [sq] } = field(m => box(m, 100, 90, 14, 14, T.BUSH)); tell(b, sq, 'ambush', 107, 97, { facing: 0 }); const at = goals(b, sq); for (const p of at) for (const q of at) assert.ok(p === q || Math.hypot(p.x - q.x, p.y - q.y) >= 3, 'one burst does not catch two of them');
});
test('when it is too small for all of them, the rest finds the best places around it', () => {
  const { b, us: [sq] } = field(m => { m.set(100, 90, T.BUSH); m.set(101, 92, T.BUSH); box(m, 106, 86, 1, 8, T.LOWWALL); }); tell(b, sq, 'move', 100.5, 90.5, { facing: 0 }); const at = goals(b, sq);
  assert.equal(at.filter(p => inGrowth(b, p)).length, 2); assert.ok(at.filter(p => !inGrowth(b, p)).every(p => b.map.cover(p.x, p.y, p.x + 60, p.y) >= 0.6), 'the others are behind the wall next to it');
});
test('a bush across the road is another bush', () => {
  const m = new BattleMap(); box(m, 100, 90, 3, 3, T.BUSH); box(m, 103, 80, 2, 30, T.ROAD); box(m, 105, 90, 3, 3, T.BUSH); assert.equal(thicket(m, 101, 91, 12).size, 9); box(m, 103, 80, 2, 30, T.GRASS); assert.equal(thicket(m, 101, 91, 12).size, 18); assert.equal(thicket(m, 90, 91, 12).size, 0);
});
test('Defend looks for something hard, and a click on open ground works as before', () => {
  const build = m => { box(m, 100, 90, 9, 9, T.BUSH); box(m, 112, 88, 1, 12, T.LOWWALL); };
  { const { b, us: [sq] } = field(build), plain = names(pickSpots(b, sq, 104.5, 94.5, 5, { radius: 13, threat: { x: 164.5, y: 94.5 } })); tell(b, sq, 'defend', 104.5, 94.5, { facing: 0 }); assert.deepEqual(names(goals(b, sq)), plain); assert.ok(goals(b, sq).filter(p => !inGrowth(b, p)).length >= 3); }
  for (const [order, radius] of [['move', 7], ['fast', 6], ['sneak', 6], ['ambush', 12]]) { const { b, us: [sq] } = field(build), plain = names(pickSpots(b, sq, 97.5, 94.5, 5, { radius, threat: { x: 157.5, y: 94.5 }, conceal: order === 'ambush' })); tell(b, sq, order, 97.5, 94.5, { facing: 0 }); assert.deepEqual(names(goals(b, sq)), plain, order); }
});
test('orders of the lieutenant and of the enemy stay what they were', () => {
  for (const by of ['ai', undefined]) { const { b, us: [sq] } = field(m => { box(m, 100, 90, 9, 9, T.BUSH); box(m, 106, 88, 1, 12, T.LOWWALL); }), plain = names(pickSpots(b, sq, 104.5, 94.5, 5, { radius: 7, threat: { x: 164.5, y: 94.5 } }));
    b.startOrder(sq, { type: 'move', ...(by ? { by } : {}), x: 104.5, y: 94.5, facing: 0, path: null, goCode: null, contactId: null, issuedAt: 0 }); b.step(); assert.deepEqual(names(goals(b, sq)), plain); assert.ok(!sq.lair); }
});
test('whoever is put down in brush before the battle stands in it, unless the computer does it', () => {
  const build = m => { box(m, 4, 90, 9, 9, T.BUSH); box(m, 14, 86, 1, 16, T.LOWWALL); }, put = by => { const m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } }; m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = [{ id: 'o1', name: 'the church', x: 200, y: 96, r: 10 }]; build(m); const b = battle(5, {}, m), [sq] = b.squadsOf('blue'); assert.ok(b.command('blue', { type: 'deploy', squadId: sq.id, x: 9, y: 94, by }).ok); return menOf(b, sq).filter(s => inGrowth(b, s)).length; };
  assert.equal(put(undefined), 5); assert.ok(put('ai') < 5);
});
test('the ways of the enemy are looked up again when the ground has changed', () => {
  const make = () => battle(27, { attacker: 'red', kind: 'village' }), ask = b => { const z = b.sides.blue.zone, out = []; for (let y = z.y + 4; y < z.y + z.h; y += 12) for (let x = z.x + 4; x < z.x + z.w; x += 12) out.push(b._watch('blue', x, y, Math.PI / 2).toFixed(3)); return out.join(); };
  const block = ({ map: m }) => { for (let y = 0; y < m.h - 4; y++) m.set(m.w / 2 + 20, y, T.WALL); }, a = make(), b = make(), was = ask(a); block(a); block(b); assert.equal(ask(a), ask(b)); assert.notEqual(ask(a), was);
});
test('they stay in the brush while an enemy is only seen, and save themselves under fire', () => {
  const wall = m => { box(m, 100, 90, 8, 8, T.BUSH); box(m, 109, 86, 1, 16, T.LOWWALL); };
  const inside = (b, sq) => menOf(b, sq).filter(s => inGrowth(b, s)).length;
  for (const order of ['move', 'sneak', 'fast', 'ambush']) {
    const { b, us: [sq] } = field(wall); tell(b, sq, order, 104, 94, { facing: 0 }); arrive(b, sq); assert.equal(inside(b, sq), 5, order);
    run(b, 40, () => { report(b, 160, 94); sq.contactUntil = b.time + 3; for (const s of menOf(b, sq)) s.lookAt = 1e9; }); assert.equal(inside(b, sq), 5, `${order}: nobody ran`); assert.ok(menOf(b, sq).every(s => settledSign(b, s.x, s.y, s.stance, sq.order.type).hid));
    if (order === 'ambush') continue; for (const s of menOf(b, sq)) s.lookAt = 1e9;
    run(b, 12, () => { report(b, 160, 94); if (b.tick % 5 === 0) for (const s of menOf(b, sq)) if (s.suppression < 24) suppress(b, s, 8, { x: 160, y: 94, weapon: 'lmg', squadId: 'x', shooterId: 'y', side: 'red' }); }); assert.ok(inside(b, sq) < 5, `${order}: under fire they go for the wall`);
  }
});
test('who was sent somewhere else, or taken over by the lieutenant, is not held in the brush any more', () => {
  const { b, us: [sq] } = field(m => box(m, 100, 90, 8, 8, T.BUSH)); tell(b, sq, 'move', 104, 94); assert.equal(sq.lair, true); tell(b, sq, 'fire', 150, 94); assert.equal(sq.lair, true, 'they shoot from where they are'); tell(b, sq, 'move', 80, 94); assert.equal(sq.lair, false);
  tell(b, sq, 'move', 104, 94); assert.equal(sq.lair, true); b.startOrder(sq, { type: 'fire', by: 'ai', x: 150, y: 94, path: null }); assert.equal(sq.lair, false);
});

// ---------- before the order ----------
test('where a way ends is known without looking for the way', () => {
  for (const seed of [3, 8]) { const m = battle(seed, { kind: seed === 3 ? 'urban' : 'village' }).map, rng = new RNG(seed); let n = 0; for (let i = 0; i < 250; i++) { const [x0, y0, x1, y1] = [m.w, m.h, m.w, m.h].map(k => rng.next() * k), way = findPath(m, x0, y0, x1, y1), end = pathEnd(m, x0, y0, x1, y1); if (!way) { assert.equal(end, null); continue; } n++; assert.deepEqual(end, way[way.length - 1]); } assert.ok(n > 200); }
});
test('the order puts the men where the preview said: many maps, every order, one team and several, with and without a direction', () => {
  let asked = 0, men = 0; const kinds = ['village', 'farmland', 'urban', 'industrial', 'airfield', 'port'], where = { house: 0, growth: 0, edge: 0 };
  for (const [i, kind] of kinds.entries()) for (const several of [false, true]) {
    const b = battle(20 + i, { kind, blue: ['rifle', 'mg', 'assault', 'command', 'at', 'ifv'], red: ['regular'], biome: ['temperate', 'arid', 'boreal'][i % 3] }), m = b.map, rng = new RNG(i * 2 + several); for (const c of Object.values(b.commanders)) c.step = () => {}; b.command('blue', { type: 'begin' });
    for (let k = 0; k < 20; k++) {
      run(b, 2); const foes = b.soldiers.filter(s => s.side === 'red'), sq = several ? b.squadsOf('blue').slice(0, 2 + k % 5) : [b.squadsOf('blue')[k % 6]], order = ALL[k % 5], facing = k % 3 ? null : rng.next() * 6; let at = null;
      for (let j = 0; j < 5000 && !at; j++) { const x = k % 4 === 3 ? 1 + rng.next() : 1 + rng.next() * (m.w * 0.7), y = 1 + rng.next() * (m.h - 2), t = m.def(x, y), want = k % 4 === 0 ? m.buildingAt(x, y) >= 0 : k % 4 === 1 ? inGrowth(b, { x, y }) : t.inf < Infinity; if (want) at = { x, y }; }
      if (!at || foes.some(e => Math.hypot(e.x - at.x, e.y - at.y) < 60)) continue; const id = m.buildingAt(at.x, at.y), house = id >= 0 ? { room: roomFor(m, id), inside: (x, y) => m.buildingAt(x, y) === id } : null; where[id >= 0 ? 'house' : inGrowth(b, at) ? 'growth' : at.x < 3 ? 'edge' : 'open'] += 1;
      const jobs = spread(sq, at, { w: m.w, h: m.h, facing, house }), said = foresee(b, jobs, order, { facing }); assert.equal(said.length, jobs.length);
      for (const [j, { squad, x, y }] of jobs.entries()) {
        assert.ok(tell(b, squad, order, x, y, facing === null ? {} : { facing }).ok); assert.equal(said[j].squad, squad); if (squad.kind === 'vehicle') { assert.equal(said[j].places, null); continue; }
        asked++; men += said[j].places.length; assert.deepEqual(names(said[j].places), names(goals(b, squad)), `${kind} ${k} ${order}`); const { threat } = said[j];
        for (const p of said[j].places) assert.equal(p.cover, m.cover(p.x, p.y, squad.threat.x, squad.threat.y)); assert.ok(Math.abs(threat.x - squad.threat.x) < 1e-9);
      }
    }
  }
  assert.ok(asked > 300 && men > 1200, `${asked} orders, ${men} men`); assert.ok(where.house > 20 && where.growth > 20 && where.edge > 10, JSON.stringify(where));
});
test('and so it is when they are put down before the battle, and for orders that wait for Begin', () => {
  let put = 0, no = 0, grown = 0;
  for (const attacker of ['blue', 'red']) for (let seed = 1; seed <= 4; seed++) {
    const b = battle(seed * 9, { attacker, kind: seed % 2 ? 'village' : 'farmland', blue: ['rifle', 'mg', 'ifv', 'assault', 'rifle'], works: attacker === 'red' ? seed % 3 : 0 }), rng = new RNG(seed), z = b.sides.blue.zone;
    for (let k = 0; k < 30; k++) {
      const at = { x: z.x - 6 + rng.next() * (z.w + 12), y: z.y + rng.next() * z.h }, jobs = b.squadsOf('blue').slice(k % 3, k % 3 + 1 + k % 4).map((squad, i) => ({ squad, x: at.x, y: at.y + i * 8 })).filter(j => b.map.inside(j.x, j.y)), before = state(b), said = foresee(b, jobs, 'deploy'); assert.equal(state(b), before);
      for (const [i, { squad, x, y }] of jobs.entries()) { const r = b.command('blue', { type: 'deploy', squadId: squad.id, x, y }); if (!r.ok) { no++; assert.equal(said[i].reason, r.reason); assert.equal(said[i].places, null); continue; } if (squad.kind === 'vehicle') { assert.equal(said[i].places, null); continue; } put++; assert.deepEqual(names(said[i].places), names(menOf(b, squad))); if (inGrowth(b, { x, y })) { grown++; assert.equal(squad.lair, true); } }
    }
    const foot = b.squadsOf('blue').filter(q => q.kind !== 'vehicle'), jobs = spread(foot, { x: 60, y: 90 }, { w: b.map.w, h: b.map.h }); tell(b, jobs[0].squad, 'move', jobs[0].x, jobs[0].y); // one has its order already, the others are being asked about
    const said = foresee(b, jobs.slice(1), 'move'); for (const { squad, x, y } of jobs.slice(1)) tell(b, squad, 'move', x, y); b.command('blue', { type: 'begin' }); for (let i = 0; i < 8; i++) b.step(); if (attacker === 'red') continue; // his men are somewhere near then
    for (const a of said) assert.deepEqual(names(a.places), names(goals(b, a.squad)), `${attacker} ${seed}`);
  }
  assert.ok(put > 200 && no > 5 && grown > 5, `${put} put down, ${no} refused, ${grown} in growth`);
});
test('asking changes nothing: a battle with thousands of questions in between comes out the same', () => {
  const play = ask => {
    const b = battle(31, { blue: ['rifle', 'mg', 'assault', 'ifv'], red: ['regular', 'mg', 'militia'], kind: 'farmland' }), m = b.map, rng = new RNG(4); let n = 0; b.command('blue', { type: 'delegate', on: true, by: 'ai' });
    const questions = () => { for (const order of [...ALL, 'fire', 'deploy']) { const x = rng.next() * m.w, y = rng.next() * m.h; n += foresee(b, spread(b.squadsOf('blue'), { x, y }, { w: m.w, h: m.h }), order, { facing: rng.next() < 0.5 ? null : 1 }).length; for (const q of b.squadsOf('blue')) wellHidden(b, q); } };
    if (ask) for (let i = 0; i < 20; i++) questions(); b.command('blue', { type: 'begin' }); for (let i = 0; i < 1500 && b.phase === 'live'; i++) { b.step(); if (ask) { const was = i % 100 ? null : state(b); questions(); if (was) assert.equal(state(b), was); } } return { text: state(b), n };
  };
  const quiet = play(false), asked = play(true); assert.ok(asked.n > 5000, `${asked.n} questions`); assert.equal(asked.text, quiet.text);
});
test('an enemy nobody has seen, lying in that very bush, does not change the answer', () => {
  const build = m => { box(m, 100, 90, 9, 9, T.BUSH); }, ask = b => ALL.map(o => JSON.stringify(foresee(b, [{ squad: b.squadsOf('blue')[0], x: 104.5, y: 94.5 }], o).map(a => [a.places, a.noticed, a.threat])));
  const { b, them } = field(build, { red: ['regular', 'tank'] }), alone = ask(b); b._stand(them[0], 104.5, 94.5, Math.PI); const tank = b.vehicle(them[1].vehicleId); tank.x = 107; tank.y = 92; assert.ok(menOf(b, them[0]).filter(s => inGrowth(b, s)).length >= 3); assert.deepEqual(ask(b), alone);
  for (const s of menOf(b, them[0])) b.visible.blue.add(s.id); b.visible.blue.add(tank.id); assert.notDeepEqual(ask(b), alone, 'one that is in sight does');
});
const said = (b, sq, x, y, o = {}) => foresee(b, [{ squad: sq, x, y }], 'move', o)[0].places, shared = (p, q) => p.filter(a => q.some(c => Math.hypot(a.x - c.x, a.y - c.y) < 0.9)).length;
test('and nobody finds him by asking for a second team where the first one was sent', () => {
  for (const by of [undefined, 'ai']) for (const [name, build] of [['brush', m => box(m, 100, 90, 9, 9, T.BUSH)], ['open ground', () => {}]]) {
    if (by && name === 'brush') continue; // the lieutenant does not send them into it
    const { b, us: [one, two], them } = field(build, { blue: ['rifle', 'rifle'], red: ['regular', 'tank'] }); b._stand(them[0], 104.5, 94.5, Math.PI); const tank = b.vehicle(them[1].vehicleId); tank.x = 100; tank.y = 97;
    const first = said(b, one, 104.5, 94.5); assert.ok(shared(first, menOf(b, them[0])) >= 2, 'he lies on places of theirs'); tell(b, one, 'move', 104.5, 94.5, { by }); if (one.needPlan) b.step(); assert.ok(!one.needPlan && menOf(b, one).every(s => s.path));
    if (by) assert.ok(shared(first, goals(b, one)) < 5, 'the lieutenant keeps his men off him'); else assert.deepEqual(names(goals(b, one)), names(first), 'they go where the marks were');
    assert.equal(shared(said(b, two, 104.5, 94.5), first), 0, `${name}, ${by || 'a person'}: the places of the first team are taken, whoever lies there`);
  }
});
// The map as it is drawn: what changed where nobody of ours can see it is still the old in there. See Terrain.ground.
const drawn = m => Object.assign(Object.create(m), { tiles: m.tiles.slice(), version: 1 });
test('the answer is about the ground as it is drawn, and a second team does not give away what changed there', () => {
  const { b, m, us: [one, two] } = field(m => { box(m, 100, 90, 9, 9, T.BUSH); box(m, 110, 86, 1, 16, T.LOWWALL); }, { blue: ['rifle', 'rifle', 'engineer'] }), ask = (o = {}) => ALL.map(type => JSON.stringify(foresee(b, [{ squad: one, x: 104.5, y: 94.5 }], type, o).map(a => [a.places, a.noticed, a.end]))), was = ask(), ground = drawn(m);
  box(m, 102, 90, 5, 9, T.GRASS); box(m, 103, 92, 3, 5, T.WRECK); for (let y = 86; y < 102; y += 2) m.set(110, y, T.RUBBLE); assert.notDeepEqual(ask(), was, 'it does make a difference'); assert.deepEqual(ask({ ground }), was); assert.deepEqual(ask({ ground: m }), ask());
  const first = said(b, one, 104.5, 94.5, { ground }); tell(b, one, 'move', 104.5, 94.5); assert.ok(shared(first, goals(b, one)) < 5, 'the order takes the ground as it is'); assert.equal(shared(said(b, two, 104.5, 94.5, { ground }), first), 0);
  box(m, 80, 120, 1, 5, T.WALL); const wall = drawn(m); box(m, 80, 120, 1, 5, T.BREACH); const sapper = b.squadsOf('blue')[2]; assert.equal(foresee(b, [{ squad: sapper, x: 80.5, y: 122.5 }], 'move', { ground: wall })[0].places, null, 'they would still blow a hole in it');
});
test('several teams told at once are remembered in the order they were told', () => {
  const { b, m, us } = field(m => box(m, 100, 80, 12, 26, T.BUSH), { blue: ['rifle', 'rifle', 'rifle', 'rifle'] }), ground = drawn(m), jobs = [[us[2], 95], [us[0], 92], [us[1], 90]].map(([squad, y]) => ({ squad, x: 106, y })), first = foresee(b, jobs, 'move', { ground }).flatMap(a => a.places);
  box(m, 104, 86, 4, 12, T.WRECK); for (const { squad, x, y } of jobs) tell(b, squad, 'move', x, y); for (const y of [90, 92, 95]) assert.equal(shared(said(b, us[3], 106, y, { ground }), first), 0);
});
test('put down in a defence they lie down, and the metres say so', () => {
  let n = 0; for (const attacker of ['red', 'blue']) for (let seed = 1; seed <= 4; seed++) {
    const b = battle(seed * 7, { attacker, kind: seed % 2 ? 'village' : 'farmland', biome: 'boreal', blue: ['rifle', 'mg', 'assault', 'rifle'], works: 0 }), rng = new RNG(seed), z = b.sides.blue.zone, told = new Map(); b._checkEnd = () => {}; for (const c of Object.values(b.commanders)) c.step = () => {};
    for (let k = 0; k < 16; k++) { const squad = b.squadsOf('blue')[k % 4], x = z.x + rng.next() * z.w, y = z.y + rng.next() * z.h; if (b.map.buildingAt(x, y) >= 0) continue; const [a] = foresee(b, [{ squad, x, y }], 'deploy'); if (b.command('blue', { type: 'deploy', squadId: squad.id, x, y }).ok) told.set(squad, a); }
    b.command('blue', { type: 'begin' }); for (const q of b.squadsOf('red')) { q.active = false; for (const id of q.soldierIds) Object.assign(b.soldier(id), { state: 'gone', x: -50, y: -50, goal: null }); } run(b, 8);
    for (const [q, a] of told) for (const s of menOf(b, q)) { if (b.map.buildingAt(s.x, s.y) >= 0) continue; n++; const p = a.places.reduce((p, k) => (Math.hypot(k.x - s.x, k.y - s.y) < Math.hypot(p.x - s.x, p.y - s.y) ? k : p)); assert.equal(s.stance, p.stance, `${attacker} attacks, ${seed}, ${q.name}, ${q.order.type}`); assert.equal(p.noticed, judge(b, p.x, p.y, a.threat, q.order.type).noticed); }
  }
  assert.ok(n > 80, `${n} men`);
});
test('no answer for vehicles, for who will not listen, and for orders that send nobody anywhere', () => {
  const { b, us } = field(m => { box(m, 100, 90, 3, 1, T.WALL); }, { blue: ['rifle', 'ifv', 'engineer'] }), one = (sq, order, x = 90, y = 90) => foresee(b, [{ squad: sq, x, y }], order)[0].places;
  assert.equal(one(us[1], 'move'), null); for (const o of ['fire', 'smoke', 'retreat']) assert.equal(one(us[0], o), null, o); assert.ok(one(us[0], 'move')); us[0].broken = true; assert.equal(one(us[0], 'move'), null); us[0].broken = false;
  assert.ok(menOf(b, us[2]).some(s => s.charges)); assert.equal(one(us[2], 'move', 101.5, 90.5), null, 'they blow a hole in it first'); assert.ok(one(us[2], 'defend', 101.5, 90.5));
  assert.deepEqual(foresee(b, [], 'move'), []); b.sides.blue.withdrawing = true; assert.equal(one(us[0], 'move'), null);
});
test('the answers come one squad at a time', () => {
  const { b, us } = field(m => box(m, 100, 80, 20, 30, T.CROPS), { blue: ['rifle', 'rifle', 'rifle'] }), jobs = spread(us, { x: 110, y: 95 }, { w: b.map.w, h: b.map.h }), it = foreseeing(b, jobs, 'ambush'), list = []; for (let r = it.next(); !r.done; r = it.next()) list.push(r.value);
  assert.deepEqual(list.map(a => a.squad), jobs.map(j => j.squad)); const all = list.flatMap(a => names(a.places)); assert.equal(new Set(all).size, 15, 'nobody gets a place twice'); assert.equal(firstNoticed(list), Math.max(...list.map(a => a.noticed)));
});
test('what is said of a place is what a man there gets: stance, hiding, and the distance at which he is noticed', () => {
  const rows = {};
  for (const [name, t] of [['grass', T.GRASS], ['road', T.ROAD], ['crops', T.CROPS], ['brush', T.BUSH], ['trees', T.TREE]]) for (const hour of [12, 23]) for (const order of ['move', 'sneak', 'ambush', 'defend']) {
    const { b, us: [sq], them: [foe] } = field(m => { box(m, 80, 80, 40, 30, T.ROAD); box(m, 100, 88, 9, 9, t); }, { hour }), [a] = foresee(b, [{ squad: sq, x: 104.5, y: 92.5 }], order, { facing: 0 }); tell(b, sq, order, 104.5, 92.5, { facing: 0 }); arrive(b, sq); run(b, 3);
    const eye = b.soldier(foe.soldierIds[0]), [lo, hi] = UNIT_TYPES.rifle.xp; Object.assign(eye, { xp: (lo + hi) / 2, moving: false, suppression: 0, stance: 'crouch', state: 'ok', up: 0 }); foe.roster.kits = [];
    for (const s of menOf(b, sq)) {
      const p = a.places.find(q => Math.hypot(q.x - s.x, q.y - s.y) < 0.6); assert.ok(p, 'he stands on his place'); assert.equal(s.stance, p.stance, `${name} ${order}`); assert.equal(settledSign(b, s.x, s.y, s.stance, sq.order.type).hid, p.hidden);
      // An enemy that far off on open ground: just near enough, and a metre further not.
      const clean = b.map.tiles.slice(), chance = d => { eye.x = p.x + d; eye.y = p.y; eye.facing = Math.PI; const [x, y] = [s.x, s.y]; s.x = p.x; s.y = p.y; for (let i = Math.floor(p.x) + 1; i < b.map.w; i++) if (!TILES[b.map.tile(i, p.y)].low) b.map.set(i, Math.floor(p.y), T.ROAD); const c = 1 - Math.pow(1 - spotChance(b, eye, s), 20); s.x = x; s.y = y; return c; };
      assert.ok(chance(p.noticed) > 0.5, `${name} ${order} at ${p.noticed} m`); assert.ok(chance(p.noticed + 1) <= 0.5, `${name} ${order} at ${p.noticed + 1} m`); b.map.tiles.set(clean); b.map.version++;
    }
    assert.equal(a.noticed, Math.max(...a.places.map(p => p.noticed))); rows[`${name} ${order} ${hour}`] = a;
  }
  assert.ok(rows['brush move 12'].places.every(p => p.hidden) && rows['brush move 12'].noticed < 25 && rows['grass move 12'].places.every(p => !p.hidden) && rows['grass move 12'].noticed > 45); assert.ok(rows['brush ambush 12'].noticed < rows['brush move 12'].noticed); assert.ok(rows['grass move 23'].noticed < rows['grass move 12'].noticed);
  assert.ok(rows['road ambush 12'].places.every(p => p.hidden && !p.hides), 'in ambush they are hidden on a bare road as well, but it is not the road that hides them'); for (const o of ['move', 'sneak', 'ambush', 'defend']) assert.ok(rows[`brush ${o} 12`].places.every(p => p.hides), o);
});
test('a team is hidden as long as its own men have reason to think so', () => {
  const { b, us: [sq], them } = field(m => box(m, 100, 90, 9, 9, T.BUSH)); assert.equal(wellHidden(b, sq), false, 'in the open'); tell(b, sq, 'move', 104.5, 94.5); run(b, 2); assert.equal(wellHidden(b, sq), false, 'on the way'); arrive(b, sq); run(b, 2); assert.equal(wellHidden(b, sq), true);
  for (const s of menOf(b, sq)) b.visible.red.add(s.id); assert.equal(wellHidden(b, sq), true, 'what the enemy sees is not ours to know');
  const s = menOf(b, sq)[2]; s.firingUntil = b.time; assert.equal(wellHidden(b, sq), false, 'one of them fired'); s.firingUntil = -99; assert.equal(wellHidden(b, sq), true); suppress(b, s, 5, { x: 160, y: 94, weapon: 'rifle', squadId: them[0].id, side: 'red' }); assert.equal(wellHidden(b, sq), false, 'somebody shot at them');
  const { b: c, us: [road, car] } = field(() => {}, { blue: ['rifle', 'ifv'] }); tell(c, road, 'ambush', 110, 80); run(c, 3); assert.ok(menOf(c, road).some(q => q.moving)); assert.equal(wellHidden(c, road), false, 'nobody who walks upright is hidden'); arrive(c, road); run(c, 1); assert.equal(wellHidden(c, road), true, 'an ambush is'); assert.equal(wellHidden(c, car), false);
});
test('an order for later is asked from where the one before it ends', () => {
  const { b, us: [sq] } = field(m => { box(m, 100, 90, 9, 9, T.BUSH); }); const here = foresee(b, [{ squad: sq, x: 104.5, y: 94.5 }], 'move')[0], later = foresee(b, [{ squad: sq, x: 104.5, y: 94.5, from: { x: 104, y: 95 } }], 'move')[0]; assert.equal(here.places.length, 5); assert.equal(later.places.length, 5); assert.deepEqual(later.end, { x: 104, y: 95 }); assert.ok(later.places.every(p => p.grows));
});
test('a battle with such orders comes back from its log', () => {
  const o = { kind: 'farmland', blue: ['rifle', 'mg'], red: ['regular', 'mg'] }, b = battle(12, o), m = b.map, [p, q] = b.squadsOf('blue'), spots = []; for (let i = 0; i < m.tiles.length && spots.length < 3; i += 7) { const at = { x: i % m.w + 0.5, y: Math.floor(i / m.w) + 0.5 }; if (inGrowth(b, at) && at.x > 8 && at.x < 80 && Math.abs(at.y - 96) < 40 && !spots.some(s => Math.hypot(s.x - at.x, s.y - at.y) < 15)) spots.push(at); }
  assert.equal(spots.length, 3); b.command('blue', { type: 'deploy', squadId: p.id, x: b.sides.blue.zone.x + 6, y: 96 }); b.command('blue', { type: 'begin' }); tell(b, p, 'move', spots[0].x, spots[0].y); tell(b, q, 'ambush', spots[1].x, spots[1].y); run(b, 30); tell(b, p, 'sneak', spots[2].x, spots[2].y, { queue: true }); run(b, 60);
  const back = Battle.replay(b.spec, b.log.filter(e => e.by !== 'ai'), { until: b.time }); assert.equal(fingerprint(back), fingerprint(b));
});
test('old battles are not run again by the new rules', () => { assert.equal(pack({ world: createWorld(3, { size: 'small' }) }).rules, 12); assert.ok(reachable(new BattleMap(), 1, 1, 5, 5) && nearestOpen(new BattleMap(), 3, 3)); });
