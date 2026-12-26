// Coordinated attacks: task forces with orders for the same enemy town arrive in the same moment and start one battle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, World } from '../src/world/world.js';
import { Battle } from '../src/tactical/battle.js';

const HOUR = 20, clone = v => JSON.parse(JSON.stringify(v));
// A quiet world with no enemy command and nobody in it.
function sandbox(seed = 2, size = 'small') { const w = createWorld(seed, { size }); w.ai = {}; w.groups = []; w.reports = { blue: [], red: [] }; w.drainEvents(); return w; }
function put(w, side, tid, types = ['rifle', 'mg']) { const g = w.newGroup(side, tid); for (const t of types) g.squads.push(w.newSquad(side, t, g)); g.plan = [...types]; return g; }
const wait = (w, hours) => w.step(hours * HOUR);
const send = (w, ids, to, more = {}) => w.command('blue', Array.isArray(ids) ? { type: 'move', groupIds: ids.map(g => g.id), to, ...more } : { type: 'move', groupId: ids.id, to, ...more });
// An enemy town with two of our towns next to it on different roads, and our capital further away.
function front(w) {
  const mine = id => w.territory(id).owner === 'blue', t = w.territories.find(q => q.owner !== 'blue' && !q.capital && q.neighbors.filter(mine).length > 1 && new Set(q.neighbors.filter(mine).map(n => w.edge(q.id, n))).size > 1);
  t.owner = 'red'; w.resupply(); const [a, b] = t.neighbors.filter(mine).sort((p, q) => w.link(p, t.id).hours - w.link(q, t.id).hours); return { t, a, b, cap: w.sides.blue.capitalId };
}
const battle = w => w.drainEvents().find(e => e.t === 'battle');
function until(w, hours, stop) { for (let i = 0; i < hours * 20; i++) { wait(w, 0.05); if (stop()) return true; } return false; }

test('from the same place they march as one column, however far apart the orders come', () => {
  const w = sandbox(), { t, a } = front(w), A = put(w, 'blue', a), B = put(w, 'blue', a), R = put(w, 'red', t.id, ['regular']);
  send(w, A, t.id); wait(w, 0.4); assert.ok(A.move.progress > 0.1); assert.equal(A.move.wait, undefined);
  send(w, B, t.id); assert.ok(A.move.pace < 1 && A.move.pace > 0.5, 'the first one slows down'); assert.ok(Math.abs(w.eta(A.id) - w.eta(B.id)) < 0.02);
  assert.ok(until(w, 4, () => w.battles.length)); const { spec } = battle(w); assert.deepEqual(new Set(w.battles[0].groupIds.blue), new Set([A.id, B.id])); assert.ok(A.inBattle && B.inBattle && R.inBattle); assert.equal(spec.columns.blue.length, 2);
});
test('from different places the quick one waits in the last town of ours and both arrive in the same tick, by their own roads', () => {
  const w = sandbox(), { t, a, b } = front(w), A = put(w, 'blue', a), B = put(w, 'blue', b), h = [a, b].map(n => w.link(n, t.id).hours); put(w, 'red', t.id, Array(6).fill('regular')); assert.ok(h[1] - h[0] > 0.1, 'different distances');
  const r = send(w, [A, B], t.id); assert.ok(r.ok); assert.deepEqual(r.moved, [A.id, B.id]); assert.deepEqual(r.waiting, [A.id]); assert.ok(Math.abs(r.hours - h[1]) < 0.01);
  assert.equal(A.move.wait.at, a); assert.deepEqual(A.move.wait.withIds, [B.id]); assert.ok(Math.abs(A.move.wait.until - (w.time + h[1] - h[0])) < 0.01); assert.ok(w.isWaiting(A)); assert.equal(w.groupsAt(a, 'blue')[0], A, 'it stands in the town and defends it');
  const j = w.joint(t.id); assert.deepEqual(new Set(j.groupIds), new Set([A.id, B.id])); assert.deepEqual(j.waiting, [A.id]); assert.ok(Math.abs(j.hours - h[1]) < 0.01);
  assert.match(w.drainEvents().find(e => e.t === 'move').text, new RegExp(`together in .*waits at ${w.territory(a).name} for`));
  assert.ok(until(w, 5, () => w.battles.length)); const { spec } = battle(w); assert.deepEqual(new Set(w.battles[0].groupIds.blue), new Set([A.id, B.id])); assert.equal(w.battles.length, 1);
  const edges = new Map(spec.columns.blue.map(c => [c.groupId, c.edge])); assert.equal(edges.get(A.id), w.edge(t.id, a)); assert.equal(edges.get(B.id), w.edge(t.id, b)); assert.ok([...edges.values()].includes(spec.entry.blue)); assert.ok(![...edges.values()].includes(spec.entry.red), 'the garrison is not in the way of either');
  for (const s of spec.forces.blue) { const g = w.groupOfSquad(s.id); assert.equal(s.groupId, g.id); assert.equal(s.edge ?? spec.entry.blue, edges.get(g.id)); }
  assert.deepEqual(w.battleSpec(t.id).forces.blue.map(s => s.id), spec.forces.blue.map(s => s.id));
});
test('a long way through a town of the enemy: they are together there as well, not only at the end', () => {
  const w = sandbox(), { t, a } = front(w), beyond = t.neighbors.find(n => w.territory(n).owner !== 'blue' && w.route('blue', a, n).path[0] === t.id); assert.ok(beyond, 'the map has such a road'); w.territory(beyond).owner = 'red';
  const A = put(w, 'blue', a), B = put(w, 'blue', a); put(w, 'red', t.id, ['regular']); send(w, A, beyond); wait(w, 0.4); send(w, B, beyond); assert.deepEqual(A.move.path, [t.id, beyond]); assert.ok(A.move.pace < 1);
  assert.ok(until(w, 4, () => w.battles.length)); assert.equal(w.battles[0].territoryId, t.id); assert.equal(w.battles[0].groupIds.blue.length, 2);
  // The same when only one of them goes further.
  const v = sandbox(), f = front(v), C = put(v, 'blue', f.a), D = put(v, 'blue', f.b); v.territory(beyond).owner = 'red'; put(v, 'red', f.t.id, ['regular']); send(v, C, beyond); send(v, D, f.t.id); assert.ok(C.move.wait || D.move.wait); assert.ok(until(v, 5, () => v.battles.length)); assert.ok(C.inBattle && D.inBattle); assert.equal(v.battles[0].groupIds.blue.length, 2);
});
test('nobody in the first town on the way: they take it, and wait there for the others', () => {
  const w = sandbox(), { t, a, cap } = front(w), beyond = t.neighbors.find(n => w.territory(n).owner !== 'blue' && w.route('blue', a, n).path[0] === t.id); w.territory(beyond).owner = 'red'; const A = put(w, 'blue', a), C = put(w, 'blue', cap); put(w, 'red', beyond, ['regular']);
  send(w, A, beyond); wait(w, w.link(a, t.id).hours + 0.2); assert.equal(A.territoryId, t.id); assert.ok(A.next); send(w, C, beyond); wait(w, 1); assert.equal(t.owner, 'blue'); assert.ok(w.isWaiting(A)); assert.equal(A.move.wait.at, t.id);
  assert.ok(until(w, 9, () => w.battles.length)); assert.equal(w.battles[0].territoryId, beyond); assert.ok(A.inBattle && C.inBattle);
});
test('the first places on the field are shared', () => {
  const w = sandbox(), { t, a } = front(w), A = put(w, 'blue', a, Array(9).fill('rifle')), B = put(w, 'blue', a, Array(8).fill('mg')), C = put(w, 'blue', a, ['at', 'at']); put(w, 'red', t.id, ['regular']);
  send(w, [A, B, C], t.id); assert.ok(until(w, 4, () => w.battles.length)); const { spec } = battle(w), first = spec.forces.blue.slice(0, 10).map(s => s.groupId), n = g => first.filter(id => id === g.id).length;
  assert.equal(spec.forces.blue.length, 19); assert.deepEqual([n(A), n(B), n(C)], [4, 4, 2]); assert.equal(spec.field.size, 'large'); const b = new Battle(spec); assert.equal(b.squadsOf('blue').length, 19, 'a large field has room for all of them');
});
test('nobody waits next to the enemy, and nobody turns round on the last road: he goes in alone when the others are far behind', () => {
  const w = sandbox(), { t, a, cap } = front(w), A = put(w, 'blue', a), C = put(w, 'blue', cap); put(w, 'red', t.id, ['regular']); assert.ok(w.route('blue', cap, t.id).hours > 3.5);
  send(w, A, t.id); wait(w, 0.7); const left = w.eta(A.id); send(w, C, t.id); assert.equal(A.move.to, t.id, 'it goes on'); assert.equal(A.move.wait || A.move.pace, undefined); assert.equal(w.eta(A.id), left);
  assert.ok(until(w, left + 0.2, () => w.battles.length)); assert.ok(A.inBattle && !C.inBattle && C.move);
});
test('whoever is within half an hour goes in, the others hurry after him', () => {
  const w = sandbox(), { t, a, cap } = front(w), A = put(w, 'blue', a), C = put(w, 'blue', cap); put(w, 'red', t.id, ['regular']);
  send(w, A, t.id); wait(w, w.link(a, t.id).hours - 0.3); send(w, C, t.id); assert.equal(A.move.to, t.id); assert.equal(A.move.pace, undefined); assert.equal(w.joint(t.id), null); wait(w, 0.4); assert.ok(A.inBattle); assert.ok(C.move && !C.move.wait);
});
test('Do not wait: one goes ahead, and the rest is timed without it', () => {
  const w = sandbox(), { t, a, b, cap } = front(w), A = put(w, 'blue', a), B = put(w, 'blue', b), C = put(w, 'blue', cap); put(w, 'red', t.id, ['regular']);
  send(w, [A, B, C], t.id); assert.ok(w.isWaiting(A) && w.isWaiting(B)); wait(w, 0.3); assert.ok(send(w, A, t.id, { together: false }).ok); assert.ok(A.alone); assert.ok(!A.move.wait); assert.ok(w.isWaiting(B)); assert.deepEqual(B.move.wait.withIds, [C.id]);
  send(w, A, t.id); assert.ok(!A.alone); assert.ok(A.move.wait, 'a new order puts it back in line');
  send(w, A, t.id, { together: false }); wait(w, 0.2); assert.ok(A.move.progress > 0);
  const v = sandbox(), f = front(v), D = put(v, 'blue', f.a), E = put(v, 'blue', f.b); send(v, [D, E], f.t.id, { together: false }); assert.ok(!D.move.wait && !E.move.wait);
});
test('nobody waits for a group that is stopped, sent elsewhere, beaten or caught in a battle', () => {
  const make = () => { const w = sandbox(), f = front(w), A = put(w, 'blue', f.a), C = put(w, 'blue', f.cap); put(w, 'red', f.t.id, ['regular']); send(w, [A, C], f.t.id); assert.ok(w.isWaiting(A)); wait(w, 0.2); return { w, A, C, ...f }; };
  { const { w, A, C } = make(); assert.ok(w.command('blue', { type: 'halt', groupId: C.id }).ok); assert.ok(!A.move.wait); wait(w, 0.1); assert.ok(A.move.progress > 0); }
  { const { w, A, C, b } = make(); assert.ok(send(w, C, b).ok); assert.ok(!A.move.wait); }
  { const { w, A, C } = make(); C.squads = []; w.dropEmptyGroups(); wait(w, 0.2); assert.ok(!A.move.wait && A.move.progress > 0); }
  { const { w, A, C } = make(); C.inBattle = true; C.move = null; wait(w, 0.2); assert.ok(!A.move.wait); C.inBattle = false; }
  // The town is taken by somebody else meanwhile: an own town is no reason to wait.
  { const { w, A, t } = make(); w.groups = w.groups.filter(g => g.side === 'blue'); w.setOwner(t, 'blue'); wait(w, 0.2); assert.ok(!A.move.wait); }
});
test('on the way to a town of our own nobody waits for anybody', () => {
  const w = sandbox(), { a, b, cap } = front(w), B = put(w, 'blue', b), C = put(w, 'blue', cap); const r = send(w, [B, C], a); assert.ok(r.ok); assert.deepEqual(r.waiting, []); assert.ok(!B.move.wait && !C.move.wait); assert.equal(w.joint(a), null);
});
test('a waiting task force that is attacked defends its town, and the others go on without it', () => {
  const w = sandbox(), { t, a, cap } = front(w), A = put(w, 'blue', a), C = put(w, 'blue', cap), R = put(w, 'red', t.id, ['regular', 'regular']); send(w, [A, C], t.id); assert.ok(w.isWaiting(A));
  R.move = { from: t.id, to: a, progress: 0.98, path: [a] }; wait(w, 0.1); assert.ok(A.inBattle); assert.equal(A.move, null); assert.equal(w.battles[0].territoryId, a); assert.ok(!C.move.wait); assert.equal(C.inBattle, false);
});
test('a race for an empty town is not held up: not the first column of the war, and not when the enemy is on his way there', () => {
  let races = 0; for (let seed = 1; seed <= 6; seed++) { const w = createWorld(seed), lead = w.groups[0], others = w.groups.filter(g => g.side === 'blue' && g !== lead); if (!lead.move) continue; races++; const { to } = lead.move, h = w.eta(lead.id); send(w, others, to); assert.equal(lead.move.to, to); assert.ok(!lead.move.wait && !lead.move.pace); assert.ok(until(w, h + 0.1, () => lead.territoryId === to)); }
  assert.ok(races >= 3); const w = sandbox(), { t, a, cap } = front(w); t.owner = null; const A = put(w, 'blue', a), C = put(w, 'blue', cap); send(w, [A, C], t.id); assert.ok(A.move.wait, 'nobody else wants it: they go together'); w.reports.blue.push({ id: 'r1', groupId: null, territoryId: t.id, x: 0, y: 0, strength: 'light', age: 0, to: t.id }); wait(w, 0.1); assert.ok(!A.move.wait);
});
test('orders for several: whoever cannot go is named, and the rest goes', () => {
  const w = sandbox(), { t, a, b } = front(w), A = put(w, 'blue', a), B = put(w, 'blue', b), G = put(w, 'blue', a, ['battery']); B.retreating = true; B.move = { from: b, to: a, progress: 0.2, path: [a] };
  const r = send(w, [A, B, G], t.id); assert.ok(r.ok); assert.deepEqual(r.moved, [A.id]); assert.equal(r.failed.length, 2); assert.match(r.failed.find(f => f.groupId === B.id).reason, /falling back/); assert.match(r.failed.find(f => f.groupId === G.id).reason, /alone/);
  assert.equal(send(w, [B, G], t.id).ok, false); assert.equal(w.command('blue', { type: 'move', groupIds: [], to: t.id }).ok, false); assert.equal(w.command('blue', { type: 'move', groupIds: ['g999'], to: t.id }).ok, false);
});
test('columns that meet an enemy on the road stay together', () => {
  const w = sandbox(), { t, a } = front(w), A = put(w, 'blue', a), B = put(w, 'blue', a), R = put(w, 'red', t.id, ['regular']); send(w, [A, B], t.id); wait(w, 0.5); R.move = { from: t.id, to: a, progress: 0.3, path: [a] };
  assert.ok(until(w, 3, () => w.battles.length)); assert.ok(A.inBattle && B.inBattle && R.inBattle); assert.equal(w.battles.length, 1); assert.equal(w.battles[0].groupIds.blue.length, 2);
});
test('the enemy comes together as well, and blue is only told what he sees', () => {
  let joint = 0, attacks = 0;
  for (let seed = 1; seed <= 5; seed++) {
    const w = createWorld(seed, { size: 'small', level: 'hard' });
    while (w.time < 130 && !w.over) {
      w.step(4); for (const e of w.drainEvents()) { if (e.t === 'battle' && e.side === 'red') { attacks++; if (e.spec.columns.red.length > 1) { joint++; assert.match(e.text, /columns at once/); } } if (e.side === 'red') assert.notEqual(e.t, 'move'); }
      for (const b of [...w.battles]) if (w.time - b.since > 10) { const s = w.battleSpec(b.territoryId); w.applyResult({ winner: seed % 2 ? 'blue' : 'red', reason: 'time', duration: 9, territoryId: b.territoryId, survivors: clone(s.forces), stats: {} }); }
    }
  }
  assert.ok(attacks > 8 && joint >= 2, `${joint} of ${attacks} attacks by several columns`);
});
test('a saved world waits on exactly where it was', () => {
  const w = sandbox(2), { t, a, cap } = front(w), A = put(w, 'blue', a), C = put(w, 'blue', cap); put(w, 'red', t.id, ['regular']); send(w, [A, C], t.id); wait(w, 0.7); assert.ok(w.isWaiting(A));
  const v = World.fromJSON(clone(w)); wait(w, 5); wait(v, 5); assert.equal(JSON.stringify(v), JSON.stringify(w)); assert.ok(w.battles.length === 1 && w.battles[0].groupIds.blue.length === 2);
});
