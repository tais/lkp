// What the single fights on the merged version showed: shells that turn whole teams round, vehicles that are asked to make room and cannot, a tank that does not say why it holds its fire, a wall that nobody
// blows any more, men who walk round and round parked vehicles, and crews that are called back out of their run for cover.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { explode } from '../src/tactical/combat.js';
import { menOf, threatFor } from '../src/tactical/movement.js';
import { T } from '../src/data/tiles.js';
import { makeSquad, RNG } from '../src/world/roster.js';

// An open field with whatever `build` puts on it. Nobody commands, and everybody stands where he is put.
function field(blue, red = ['regular'], build = () => {}, more = {}) {
  const rng = new RNG(7), m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } }; m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = [{ id: 'o1', name: 'the yard', x: 128, y: 12, r: 6 }];
  build(m); m.dirty.length = 0; const list = (side, l) => l.map((t, i) => makeSquad(rng, side, t, `${side === 'blue' ? 'Viper' : 'Wolf'} ${i + 1}`));
  const b = new Battle({ id: 'g20', seed: 5, territoryId: 't', name: 'X', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, hour: 12, forces: { blue: list('blue', blue), red: list('red', red) }, ...more }, { map: m });
  for (const c of Object.values(b.commanders)) c.step = () => {}; b.command('blue', { type: 'begin' }); const us = b.squadsOf('blue'), them = b.squadsOf('red'); us.forEach((q, i) => b._stand(q, 60, 96 + i * 14, 0)); them.forEach((q, i) => b._stand(q, 240, 170 - i * 14, Math.PI));
  const said = []; return { b, m, us, them, said, car: q => b.vehicle(q.vehicleId), go: (q, order, x, y, extra = {}) => b.command(q.side, { type: 'order', squadIds: [q.id], order, x, y, by: 'p1', ...extra }),
    run: (s, each = () => {}) => { const t = b.time; while (b.time - t < s && b.phase === 'live') { b.step(); for (const e of b.drainEvents()) if (e.t === 'radio' && e.side === 'blue') said.push(e.text); if (each() === true) return b.time - t; } return null; } };
}
const far = (p, q) => Math.hypot(p.x - q.x, p.y - q.y), hush = b => { for (const s of [...b.soldiers, ...b.vehicles]) s.lookAt = 1e9; }, off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const know = (b, e, kind) => ({ id: `x${e.id}`, side: 'blue', kind, count: 3, x: e.x, y: e.y, error: 3, confidence: 0.9, firstSeen: b.time, lastSeen: b.time, visible: true, heard: false, _truth: { squadId: e.id }, _q: 1, _kq: 1, _fear: 0, _said: true, _clear: 0, _fixAt: -99, _was: null });
const wall = (m, x0, x1, y0, y1) => { for (let x = x0; x < x1; x++) for (let y = Math.max(0, y0); y < Math.min(m.h, y1); y++) m.set(x, y, T.WALL); }, street = m => { wall(m, 90, 150, 0, 93); wall(m, 90, 150, 99, 999); };
const park = (f, q, x, y, h, type = 'hold') => { f.b._stand(q, x, y, h); q.order = { type, x, y, facing: h, contactId: null, path: null, goCode: null, issuedAt: 0, startedAt: 0, done: type === 'hold', by: 'p1' }; q.settled = true; q.needPlan = false; return f.car(q); };

test('where a shell came down there is nobody to look at: they keep their eyes on the enemy they know of', () => {
  for (const type of ['rifle', 'tank']) for (const weapon of ['mortar', 'artillery', 'bomb', 'rocket_heavy', 'frag']) {
    const { b, us: [q], them: [e] } = field([type]); b._stand(e, 140, 96, Math.PI); q.cause = { x: 48, y: 96, weapon, time: b.time, weight: 60, squadId: null }; b.sides.blue.contacts = [];
    const alone = threatFor(b, q); assert.equal(alone.real, false, `${type} ${weapon}: nobody known, so they look where he comes from`); assert.ok(alone.x > q.x); b.sides.blue.contacts = [{ ...know(b, e, 'infantry'), confidence: 0.21, visible: false }]; assert.equal(threatFor(b, q).x, e.x);
  }
  const { b, us: [q] } = field(['rifle']); b.sides.blue.contacts = []; q.cause = { x: 48, y: 96, weapon: 'lmg', time: b.time, weight: 60, squadId: null }; assert.equal(threatFor(b, q).x, 48, 'somebody who shoots at them is another matter');
});
test('a team that was told which way to look does not turn its back to that side when shells fall behind it', () => {
  for (const type of ['rifle', 'tank']) {
    const { b, us: [q], run, go } = field([type]); hush(b); go(q, 'defend', 60, 96, { facing: 0 }); assert.ok(run(30, () => q.settled)); run(2); let worst = 0;
    for (let k = 0; k < 4; k++) { explode(b, { x: q.x - 15, y: q.y + (k % 2 ? 6 : -6), r: 5, dmg: 1, pen: 0, supp: 60, side: 'red', weapon: 'artillery' }); run(5, () => { worst = Math.max(worst, off(Math.atan2(q.threat.y - q.y, q.threat.x - q.x), 0)); }); } assert.ok(worst < 0.8, `${type}: ${(worst * 57.3).toFixed(0)} degrees off`);
  }
});

test('who is asked to make room and is held by the nose of the other one gets it: that one backs off once', () => {
  const f = field(['truck', 'mrap'], undefined, m => { street(m); for (let x = 126; x < 133; x++) for (let y = 99; y < m.h; y++) m.set(x, y, T.ROAD); }), [q, p] = f.us, v = f.car(q), u = (hush(f.b), park(f, p, 104, 96, 0)); f.b._stand(q, 74, 96, 0); f.go(q, 'move', 172, 96); let at = null, back = 0, most = 0, t0 = 0, soon = null;
  assert.ok(f.run(70, () => { if (u.give && !at && far(v, u) < 9.5) { at = { x: u.x, y: u.y, heading: u.heading }; t0 = f.b.time; } if (at && far(v, at) < 10.2 && u.x < 106) { Object.assign(u, at); u.speed = 0; } if (at) { most = Math.max(most, v.x); back = Math.max(back, most - v.x); if (back > 1.5 && soon === null) soon = f.b.time - t0; } return v.x > 153; }), 'he gets through'); // as long as he stands close the other one cannot turn out
  assert.ok(soon !== null && soon < 8, `he backed off after ${soon} s`); assert.ok(!f.said.some(t => /cannot|too narrow/.test(t)), f.said.join());
});
test('and when he cannot get away at all they do not stand there for half a minute: he says at once that it is no use', () => {
  for (const x of [172, 200]) {
    const words = /cannot get the vehicle through|too narrow/, f = field(['truck', 'mrap'], undefined, street), [q, p] = f.us, v = f.car(q), u = (hush(f.b), park(f, p, 104, 96, 0)); f.b._stand(q, 74, 96, 0); f.go(q, 'move', x, 96); let asked = null; const at = { x: u.x, y: u.y, heading: u.heading };
    const t = f.run(60, () => { if (u.give && asked === null) asked = f.b.time; Object.assign(u, at); u.speed = 0; return f.said.some(s => words.test(s)); }); assert.ok(asked !== null && t, `${x}: ${f.said.join()}`); assert.ok(f.b.time - asked < 14, `${x}: ${(f.b.time - asked).toFixed(1)} s after he asked`);
    assert.ok(!v.path && !v.lets && !u.give && !u.path, 'and both are done with it'); f.run(20); assert.ok(far(u, at) < 0.1); assert.equal(f.said.filter(s => words.test(s)).length, 1);
  }
});
test('who lets another one drive round him goes on when that one does not come', () => {
  const f = field(['truck', 'mrap']), [q, p] = f.us, v = f.car(q), u = f.car(p); hush(f.b); f.b._stand(q, 60, 96, 0); f.b._stand(p, 80, 98, Math.PI); f.go(q, 'move', 60, 60); f.go(p, 'move', 40, 98); f.run(0.5); f.b._stand(q, 60, 96, 0); f.go(q, 'move', 120, 96); f.b.step();
  v.lets = { by: u.id, until: f.b.time + 14, round: true }; const at = { x: 80, y: 98, heading: Math.PI }; const t = f.run(14, () => { Object.assign(u, at); u.speed = 0; return !v.lets; }); assert.ok(t > 3 && t < 7, `${t} s`);
});
test('the place where a parked one makes room does not depend on an enemy vehicle that nobody has seen', () => {
  const way = there => { const f = field(['truck', 'mrap'], ['regular', 'truck'], m => { street(m); for (let x = 126; x < 133; x++) for (let y = 99; y < m.h; y++) m.set(x, y, T.ROAD); }), [q, p] = f.us, u = (hush(f.b), park(f, p, 112, 96, 0)); f.b._stand(f.them[1], there ? 129 : 240, there ? 104 : 20, Math.PI / 2); f.b._stand(q, 74, 96, 0); f.go(q, 'move', 172, 96); let to = null; f.run(40, () => { f.b.visible.blue.clear(); if (u.give && u.path) to = JSON.stringify(u.path.map(k => [k.x.toFixed(1), k.y.toFixed(1)])); return !!to; }); return to; };
  assert.ok(way(false)); assert.equal(way(true), way(false));
});
test('sent to a spot right beside him that he cannot reach, he says so and does not just stand there', () => {
  const f = field(['ifv'], undefined, m => wall(m, 64, 80, 84, 108)), [q] = f.us; hush(f.b); f.b._stand(q, 61, 96, Math.PI / 2); f.go(q, 'move', 69, 96, {}); f.us[0].order.line = true; const x0 = q.x; f.run(8, () => q.order.done); assert.ok(Math.abs(q.x - x0) < 1.5); assert.ok(f.said.some(t => /any closer|way ends|no way through|cannot drive/.test(t)), f.said.join() || 'not a word');
});

test('one of ours who lies eleven steps from an enemy tank does not keep our gun silent, right beside it he does, and then they say why', () => {
  for (const [metres, fires] of [[9.5, true], [5, false]]) {
    const { b, us: [q, men], them: [e], car, run, go, said } = field(['tank', 'rifle'], ['tank']), v = car(q), u = car(e); b._stand(q, 60, 96, 0); b._stand(e, 110, 96, Math.PI / 2); b._stand(men, 20, 20, 0); hush(b); for (const w of u.weapons) w.mag = w.ammo = 0; const s = b.soldier(men.soldierIds[0]); Object.assign(s, { x: 110, y: 96 + metres, state: 'down' });
    b.visible.blue.add(u.id); assert.ok(run(20, () => b.visible.blue.has(u.id))); v.lookAt = 0; go(q, 'fire', u.x, u.y); const before = v.weapons[0].mag + v.weapons[0].ammo, shot = run(15, () => { Object.assign(s, { x: u.x, y: u.y + metres }); return v.weapons[0].mag + v.weapons[0].ammo < before; });
    assert.equal(!!shot, fires, `${metres} m`); assert.equal(said.filter(t => /our own men/.test(t)).length, fires ? 0 : 1, said.join());
  }
});

test('when the man with the charge falls and the others lie pinned, the order to blow the wall stands, and without a charge they say so', () => {
  const start = () => { const f = field(['engineer'], ['regular'], m => { for (let x = 90; x < 106; x++) for (let y = 86; y < 106; y++) if (x === 90 || x === 105 || y === 86 || y === 105) m.set(x, y, T.WALL); }), [q] = f.us; hush(f.b); q.steadyUntil = 1e9; f.go(q, 'move', 90.5, 96.5); assert.ok(f.run(10, () => !!q.task)); f.run(3); return { ...f, q, men: menOf(f.b, q) }; };
  const pin = l => { for (const s of l) { s.suppression = 80; s.state = 'pinned'; } };
  { const { b, q, men, run, said } = start(), p = b.soldier(q.task.planterId); p.state = 'dead'; p.path = null; assert.ok(men.filter(s => s !== p).some(s => s.charges > 0)); run(6, () => pin(men.filter(s => s !== p))); assert.ok(q.task && !q.order.done, 'they still mean to do it'); for (const s of men) s.suppression = 0; assert.ok(run(90, () => b.map.walkable(90.5, 96.5)), said.join()); assert.ok(!said.some(t => /any more/.test(t))); }
  { const { b, q, men, run, said } = start(), p = b.soldier(q.task.planterId); p.state = 'dead'; p.path = null; for (const s of men) s.charges = 0; run(3); assert.ok(q.order.done); assert.equal(said.filter(t => /cannot blow that wall any more/.test(t)).length, 1, said.join()); }
});

test('nobody walks up and down between two parked vehicles for ever', () => {
  const { b, us: [q, ...cars], run, go } = field(['rifle', 'ifv', 'ifv'], ['regular'], m => { for (let x = 70; x < 130; x++) { m.set(x, 88, T.WALL); m.set(x, 104, T.WALL); } }, { id: 'sk', seed: 67 }); b._stand(q, 80, 96, 0);
  b._stand(cars[0], 99.28034857, 92.59775113, -1.45277715); b._stand(cars[1], 96.79869416, 99.35667987, 1.58200734); go(q, 'move', 116, 96.240995); assert.ok(run(75, () => q.order.done), menOf(b, q).filter(s => s.path).map(s => `${s.x.toFixed(0)},${s.y.toFixed(0)}`).join(' '));
});

test('men in ambush keep their eyes on the enemy they see, and do not look away and back', () => {
  const { b, us: [q], them: [e], run, go } = field(['rifle'], ['regular'], m => { for (let y = 90; y < 103; y++) for (let x = 57; x < 63; x++) m.set(x, y, T.BUSH); }); b._stand(e, 100, 170, -Math.PI / 2); go(q, 'ambush', 60, 96, { facing: 0 }); assert.ok(run(30, () => q.settled)); run(2); b._stand(e, 66, 166, -Math.PI / 2);
  for (const s of menOf(b, e)) { s.lookAt = 1e9; } const turned = new Map(), was = new Map(), men = menOf(b, q); run(20, () => { b.visible.blue = new Set(e.soldierIds); for (const s of men) { turned.set(s.id, (turned.get(s.id) || 0) + off(s.facing, was.get(s.id) ?? s.facing)); was.set(s.id, s.facing); } }); assert.ok(!q.sprung, 'they still lie in wait');
  assert.ok(Math.max(...turned.values()) < 6, [...turned.values()].map(k => (k * 57.3).toFixed(0)).join(' '));
});

test('a commander leaves a crew alone until it is out of the way of its burning vehicle', () => {
  const { b, them: [q] } = field(['rifle'], ['regular']), C = b.commanders.red, s = { id: q.id, sq: q, x: q.x, y: q.y, key: 'moving' }; q.order = { type: 'fast', x: q.x + 15, y: q.y, issuedAt: b.time, startedAt: b.time, done: false, why: 'crew' };
  assert.equal(C.give(s, [{ order: 'defend', x: 100, y: 96, facing: 0 }]), false); q.order.issuedAt = b.time - 21; assert.equal(C.give(s, [{ order: 'defend', x: 100, y: 96, facing: 0 }]), true);
});
