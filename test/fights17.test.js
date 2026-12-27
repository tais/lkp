// What a hundred and more single fights brought up: men who walked back before they went on, a vehicle that waited for one long gone, and an ambush given away by a stray round.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { suppress, updateStatus } from '../src/tactical/morale.js';
import { menOf } from '../src/tactical/movement.js';
import { T } from '../src/data/tiles.js';
import { makeSquad, RNG } from '../src/world/roster.js';

// An open field with whatever `build` puts on it. Nobody commands, and the enemy stands where he is put.
function field(blue, red = ['regular'], build = () => {}, foe = 240) {
  const rng = new RNG(7), m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } }; m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = [{ id: 'o1', name: 'the church', x: 200, y: 20, r: 10 }];
  build(m); m.dirty.length = 0; const list = (side, l) => l.map((t, i) => makeSquad(rng, side, t, `${side === 'blue' ? 'Viper' : 'Wolf'} ${i + 1}`));
  const b = new Battle({ id: 'f17', seed: 5, territoryId: 't', name: 'X', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, hour: 12, forces: { blue: list('blue', blue), red: list('red', red) } }, { map: m });
  for (const c of Object.values(b.commanders)) c.step = () => {}; b.command('blue', { type: 'begin' }); const us = b.squadsOf('blue'), them = b.squadsOf('red'); us.forEach((q, i) => b._stand(q, 60, 96 + i * 14, 0)); them.forEach((q, i) => b._stand(q, foe, 96 + i * 12, Math.PI));
  return { b, m, us, them, go: (q, order, x, y) => b.command('blue', { type: 'order', squadIds: [q.id], order, x, y, by: 'p1' }), run: (s, each = () => {}) => { const t = b.time; while (b.time - t < s && b.phase === 'live') { b.step(); if (each() === true) return true; } return false; } };
}
const long = (s, l) => l.reduce((n, w, k) => n + Math.hypot(w.x - (k ? l[k - 1].x : s.x), w.y - (k ? l[k - 1].y : s.y)), 0), line = (m, x, y0, y1, t) => { for (let y = y0; y < y1; y++) m.set(x, y, t); };

test('a man who is ahead of his leader does not go back to him before he goes on', () => {
  const { b, us: [q], go } = field(['rifle'], ['regular'], m => { line(m, 90, 0, 120, T.WALL); line(m, 90, 124, m.h, T.WALL); }); b._stand(q, 80, 96, 0);
  const men = menOf(b, q), ahead = men.find(s => s.id !== q.leaderId); ahead.x = 112; ahead.y = 96; go(q, 'move', 145, 96); b.step(); assert.ok(ahead.path); assert.ok(long(ahead, ahead.path) < 45, `he walks ${long(ahead, ahead.path).toFixed(0)} m for 33`);
  const with_ = men.filter(s => s !== ahead && s.path); assert.ok(with_.length > 2 && with_.every(s => s.path.some(p => p.y > 119 && Math.abs(p.x - 90) < 4)), 'the others go through the gate together');
});
test('after a dash to cover he goes on from there, not first back to a point of the way behind him', () => {
  for (const t of [T.LOWWALL, T.HEDGE]) { const { b, us: [q], go } = field(['rifle'], ['regular'], m => line(m, 100, 40, 150, t)); go(q, 'move', 145, 96); b.step(); const s = menOf(b, q).find(k => k.id !== q.leaderId); s.x = 99.4; s.y = 104; s.path = null; s.dash = false; s.rejoin = true; b.step(); b.step();
    assert.ok(s.path, 'he goes on'); const left = Math.hypot(s.goal.x - s.x, s.goal.y - s.y); assert.ok(long(s, s.path) < left + 8, `${long(s, s.path).toFixed(0)} m for ${left.toFixed(0)}`); }
});
test('a vehicle does not wait for another one that has gone a different way, and says so while it waits', () => {
  const { b, us: [p, q], go, run } = field(['ifv', 'tank']), v = b.vehicle(p.vehicleId), w = b.vehicle(q.vehicleId), put = (u, x, y, h) => { u.x = x; u.y = y; u.heading = h; u.speed = 0; }; put(v, 60, 60, 0); put(w, 72, 80, 0); go(p, 'move', 150, 60); go(q, 'move', 72, 140); run(0.3);
  v.lets = { by: w.id, until: b.time + 14, round: true }; w.x = 72; w.y = 70; run(1); assert.equal(v.lets, null, 'he drives off to the side, so on we go');
  put(v, 60, 60, 0); put(w, 72, 61, Math.PI); v.lets = { by: w.id, until: b.time + 14, round: true }; assert.ok(w.path); updateStatus(b, p); assert.equal(p.status.text, 'Letting Viper 2 past');
});
test('a stray round does not give an ambush away, being shot at does', () => {
  for (const [fright, fires] of [[4, false], [40, true]]) {
    const { b, us: [q], them: [e], go, run } = field(['rifle'], ['militia'], m => { for (let x = 57; x < 64; x++) for (let y = 90; y < 103; y++) m.set(x, y, T.BUSH); }, 200); go(q, 'ambush', 60, 96); run(12);
    b._stand(e, 112, 80, Math.PI / 2); for (const s of menOf(b, e)) { s.weapons = []; s.lookAt = 1e9; } b.command('red', { type: 'order', squadIds: [e.id], order: 'move', x: 112, y: 150 }); assert.ok(run(20, () => menOf(b, e).filter(s => b.visible.blue.has(s.id)).length > 1), 'they are seen'); run(2); assert.equal(b.stats.blue.shots, 0, 'and may come closer');
    for (const s of menOf(b, q)) suppress(b, s, fright, { x: 114, y: 96, weapon: 'ak', squadId: e.id, side: 'red' }); run(5); assert.equal(b.stats.blue.shots > 0, fires, `fright ${fright}: ${b.stats.blue.shots} shots`);
  }
});
test('who gets out or crawls keeps to the way of his team, which goes round an enemy they know of', () => {
  for (const [order, own] of [['move', true], ['sneak', false]]) { const { b, us: [q], go } = field(['rifle'], ['regular'], m => { line(m, 90, 0, 120, T.WALL); line(m, 90, 124, m.h, T.WALL); }); b._stand(q, 80, 96, 0); const ahead = menOf(b, q).find(s => s.id !== q.leaderId); ahead.x = 112; ahead.y = 96; go(q, order, 145, 96); b.step(); assert.equal(long(ahead, ahead.path) < 45, own, order); }
});
