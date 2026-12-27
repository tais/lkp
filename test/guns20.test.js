// What was left over after the evening of the vehicles: guns that look further than three men, orders that are refused without breaking off what a team was doing, crews that do not stay
// beside their wreck, tanks that show their front to whoever can hurt them, and men who do not walk to and fro when nobody shoots at them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { hitVehicle } from '../src/tactical/combat.js';
import { menOf, threatFor } from '../src/tactical/movement.js';
import { T } from '../src/data/tiles.js';
import { makeSquad, RNG } from '../src/world/roster.js';

// An open field with whatever `build` puts on it. Nobody commands, and everybody stands where he is put.
function field(blue, red = ['regular'], build = () => {}) {
  const rng = new RNG(7), m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } }; m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = [{ id: 'o1', name: 'the yard', x: 128, y: 12, r: 6 }];
  build(m); m.dirty.length = 0; const list = (side, l) => l.map((t, i) => makeSquad(rng, side, t, `${side === 'blue' ? 'Viper' : 'Wolf'} ${i + 1}`));
  const b = new Battle({ id: 'g20', seed: 5, territoryId: 't', name: 'X', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, hour: 12, forces: { blue: list('blue', blue), red: list('red', red) } }, { map: m });
  for (const c of Object.values(b.commanders)) c.step = () => {}; b.command('blue', { type: 'begin' }); const us = b.squadsOf('blue'), them = b.squadsOf('red'); us.forEach((q, i) => b._stand(q, 60, 96 + i * 14, 0)); them.forEach((q, i) => b._stand(q, 240, 96 + i * 14, Math.PI));
  return { b, m, us, them, car: q => b.vehicle(q.vehicleId), go: (q, order, x, y, more = {}) => b.command(q.side, { type: 'order', squadIds: [q.id], order, x, y, by: 'p1', ...more }),
    run: (s, each = () => {}) => { const t = b.time; while (b.time - t < s && b.phase === 'live') { b.step(); if (each() === true) return true; } return false; } };
}
const far = (p, q) => Math.hypot(p.x - q.x, p.y - q.y), hush = b => { for (const s of [...b.soldiers, ...b.vehicles]) s.lookAt = 1e9; }, said = b => b.drainEvents().filter(e => e.t === 'radio' && e.side === 'blue').map(e => e.text);

test('a gun that has three better targets behind a house shoots at the fourth, whom it does see', () => {
  for (const type of ['ifv', 'mrap', 'mg']) {
    const { b, us: [q], them: [near, open], run } = field([type], ['regular', 'regular'], m => { for (let y = 86; y < 107; y++) for (let x = 80; x < 82; x++) m.set(x, y, T.WALL); }); b._stand(near, 90, 96, 0); b._stand(open, 150, 36, 0);
    hush(b); const gun = q.vehicleId ? b.vehicle(q.vehicleId) : b.soldier(q.soldierIds[0]); gun.lookAt = 0; gun.heading = gun.facing = gun.turret = -0.6; const ids = [...near.soldierIds, ...open.soldierIds]; let hit = null;
    run(6, () => { b.visible.blue = new Set(ids); if (gun.targetId) hit = gun.targetId; return !!hit; }); assert.ok(hit, `${type}: finds nobody`); assert.ok(open.soldierIds.includes(hit), type);
  }
});
test('a launcher does not go down the same list to find somebody to waste a rocket on', () => {
  const { b, us, them: [q], run } = field(['rifle', 'rifle'], ['rpg'], m => { for (let y = 80; y < 112; y++) m.set(100, y, T.WALL); }); b._stand(us[0], 96, 96, 0); b._stand(us[1], 110, 40, 0); b._stand(q, 130, 96, Math.PI);
  hush(b); const s = b.soldier(q.soldierIds[0]); s.lookAt = 0; s.backup = null; run(6, () => { b.visible.red = new Set([...us[0].soldierIds, ...us[1].soldierIds]); }); assert.equal(s.targetId, null);
});

test('a fire order they cannot carry out does not break off the drive, the walk or the post', () => {
  for (const [type, moving, still] of [['mrap', /driving on/, /stay where we are/], ['rifle', /going on/, /staying down/]]) {
    const { b, us: [q], them: [e], go, run, car } = field([type], ['tank']); b._stand(e, 150, 96, Math.PI); hush(b); const u = car(e); assert.ok(run(20, () => b.visible.blue.has(u.id)));
    go(q, 'move', 60, 150); go(q, 'move', 60, 170, { queue: true }); run(1); b.drainEvents(); const was = q.order; go(q, 'fire', u.x, u.y);
    assert.equal(q.order, was, `${type}: still on the same order`); assert.equal(q.queue.length, 1); assert.ok(said(b).some(t => /(nothing that hurts|bounce off) a tank/.test(t) && moving.test(t)));
    const y0 = q.y; run(6); assert.ok(q.y > y0 + 4, `${type}: goes on`);
    b.holdHere(q); go(q, 'defend', q.x, q.y, { facing: 0 }); assert.ok(run(20, () => q.settled)); b.drainEvents(); const post = q.order; go(q, 'fire', u.x, u.y); assert.equal(q.order, post, `${type}: keeps his post`); assert.ok(q.settled); assert.ok(said(b).some(t => still.test(t)));
    if (type === 'mrap') assert.doesNotMatch(q.name + still, /staying down/);
  }
});
test('who can hurt it still takes the order at once', () => {
  const { b, us: [q], them: [e], go, run, car } = field(['tank'], ['tank']); b._stand(e, 150, 96, Math.PI); hush(b); const u = car(e); assert.ok(run(20, () => b.visible.blue.has(u.id))); go(q, 'move', 60, 150); run(1); go(q, 'fire', u.x, u.y); assert.equal(q.order.type, 'fire');
});

test('a crew that gets out runs for cover by itself, away from who shot them', () => {
  for (const type of ['tank', 'mrap', 'truck']) {
    const { b, us: [q], them: [e], run, car } = field([type], ['rpg'], m => { for (let y = 80; y < 112; y++) m.set(40, y, T.LOWWALL); }), v = car(q); hush(b); const cause = { x: 120, y: 96, weapon: 'rpg', squadId: e.id, shooterId: e.soldierIds[0], side: 'red' };
    for (let i = 0; i < 40 && v.state !== 'destroyed'; i++) { v.reactive = false; hitVehicle(b, v, 'rpg', cause, { pen: 2000 }); } assert.equal(v.state, 'destroyed'); q.steadyUntil = 1e9; const men = menOf(b, q); if (!men.length) continue;
    run(25); const now = menOf(b, q); if (!now.length) continue; const d = now.map(s => far(s, v)); assert.ok(Math.min(...d) > 11 && Math.max(...d) < 32, `${type}: ${d.map(k => k.toFixed(0))} m from the wreck`); for (const s of now) assert.ok(far(s, cause) > far(v, cause) - 2, 'not to the shooter'); assert.ok(q.order.done, 'and there they wait for an order');
  }
});
test('an order goes before the run for cover', () => {
  const { b, us: [q], them: [e], run, go, car } = field(['tank'], ['rpg']), v = car(q); hush(b); const cause = { x: 120, y: 96, weapon: 'rpg', squadId: e.id, shooterId: e.soldierIds[0], side: 'red' };
  for (let i = 0; i < 40 && v.state !== 'destroyed'; i++) hitVehicle(b, v, 'rpg', cause, { pen: 2000 }); assert.ok(menOf(b, q).length, 'somebody got out'); q.steadyUntil = 1e9; run(1); go(q, 'move', 60, 150); assert.equal(q.order.type, 'move'); run(60); assert.ok(far(q, { x: 60, y: 150 }) < 14, `${far(q, { x: 60, y: 150 }).toFixed(0)} m from it`);
});

const know = (b, side, e, kind) => ({ id: `x${e.id}`, side, kind, count: 3, x: e.x, y: e.y, error: 3, confidence: 0.9, firstSeen: b.time, lastSeen: b.time, visible: true, heard: false, _truth: { squadId: e.id }, _q: 1, _kq: 1, _fear: 0, _said: true, _clear: 0, _fixAt: -99, _was: null });
test('a tank turns its front to the tank or the missile team it knows of, not to the riflemen who stand nearer', () => {
  for (const [type, kind, grave] of [['tank', 'tank', true], ['tank', 'at', true], ['ifv', 'vehicle', true], ['tank', 'vehicle', false], ['rifle', 'tank', false]]) {
    const { b, us: [q], them: [men, foe] } = field([type], ['regular', 'tank']); b._stand(men, 60, 121, 0); b._stand(foe, 170, 96, Math.PI); b.sides.blue.contacts = [know(b, 'blue', men, 'infantry'), know(b, 'blue', foe, kind)];
    const t = threatFor(b, q); assert.equal(t.id, grave ? `x${foe.id}` : `x${men.id}`, `${type} against ${kind}`);
  }
});
test('hit by a rocket from somebody nobody sees, a tank looks there and not at the men in front of it', () => {
  const { b, us: [q], them: [men] } = field(['tank'], ['regular']); b._stand(men, 60, 126, 0); b.sides.blue.contacts = [know(b, 'blue', men, 'infantry')]; q.cause = { x: 140, y: 80, weapon: 'rpg', time: b.time, weight: 30, squadId: null }; assert.equal(threatFor(b, q).x, 140);
  q.cause.weapon = 'rifle'; assert.equal(threatFor(b, q).id, `x${men.id}`);
});
test('a tank that is as good as whole does not back away from an autocannon, a damaged one does, and nobody stays for a rocket', () => {
  const hit = (type, key, hp) => { const { b, us: [q], them: [e], car } = field([type], ['ifv']), v = car(q); v.reactive = false; v.hp = v.maxHp * hp; const at = { x: 60, y: 160, weapon: key, squadId: e.id, shooterId: e.vehicleId, side: 'red' }; for (let i = 0; i < 6 && !v.evade; i++) { v.state = 'ok'; v.hp = v.maxHp * hp; hitVehicle(b, v, key, at); } return { gave: !!v.evade, state: v.state }; };
  assert.equal(hit('tank', 'autocannon', 1).gave, false); for (const [type, key, hp] of [['tank', 'autocannon', 0.5], ['tank', 'rpg', 1], ['ifv', 'autocannon', 1]]) { const r = hit(type, key, hp); assert.ok(r.gave, `${type} ${key} ${JSON.stringify(r)}`); }
});

test('with an even number of teams everybody looks again where the danger is, not every second one', () => {
  const { b, us, them, run } = field(['rifle', 'rifle', 'tank', 'rifle'], ['regular', 'regular', 'regular', 'regular']); hush(b); b.sides.blue.contacts = []; run(1); us.forEach(q => { q.threat = { x: q.x - 60, y: q.y, real: false }; });
  b._stand(them[0], 110, 100, Math.PI); assert.ok(run(20, () => b.sides.blue.contacts.some(c => c.visible))); run(2); assert.deepEqual(us.map(q => q.threat.real), [true, true, true, true]);
});
test('a man in his place does not change it again at once because the danger is somewhere else now, unless he is shot at', () => {
  for (const [fright, moves] of [[0, false], [30, true]]) {
    const { b, us: [q], go, run } = field(['rifle'], ['regular'], m => { for (let y = 90; y < 103; y += 4) { m.set(66, y, T.LOWWALL); m.set(54, y, T.LOWWALL); } }); hush(b); go(q, 'defend', 60, 96); assert.ok(run(30, () => q.settled)); run(1);
    let dashes = 0; const had = new Map(), men = menOf(b, q), look = x => { b.sides.blue.contacts = []; q.order.facing = null; q.contactUntil = b.time + 3; q.cause = { x, y: 96, weapon: 'lmg', time: b.time, weight: 20, squadId: null }; for (const s of men) { s.suppression = fright; s.hitAt = b.time; if (s.dash && !had.get(s.id)) dashes++; had.set(s.id, s.dash); } };
    run(6, () => look(120)); dashes = 0; run(12, () => look(0)); const second = dashes; dashes = 0; run(5, () => look(120)); assert.equal(second + dashes > men.length, moves, `fright ${fright}: ${second} and ${dashes} dashes for ${men.length} men`);
  }
});
test('nobody loses his head and runs out of a quiet house', () => {
  for (const [shot, runs] of [[false, false], [true, true]]) {
    const { b, us: [q], run } = field(['rifle']); hush(b); q.steadyUntil = 1e9; let lost = 0; run(20, () => { for (const s of menOf(b, q)) { s.morale = 15; s.hitAt = shot ? b.time : -99; if (s.state === 'panicked') lost++; } }); assert.equal(lost > 0, runs, `${shot ? 'shot at' : 'quiet'}: ${lost}`);
  }
});
test('a team that is told to fire does not walk round the block for a view', () => {
  // A long wall right in front of them: the only view is on the other side of it.
  const { b, us: [q], go, run } = field(['mg'], ['regular'], m => { for (let y = 60; y < 132; y++) m.set(64, y, T.WALL); }); hush(b); go(q, 'fire', 120, 96); const x0 = q.x, y0 = q.y; run(5); assert.ok(far(q, { x: x0, y: y0 }) < 14 && menOf(b, q).every(s => s.x < 64), 'they stay on this side');
  assert.ok(q.noShot || q.gaveUp || q.order.type === 'hold'); assert.ok(said(b).some(t => /no line on|cannot see/.test(t)), 'and say so');
});
test('a team that is told to fire does not run after a target that comes and goes', () => {
  // Two walls with a gap between them: the target walks to and fro behind them.
  const s = field(['mg'], ['regular'], m => { for (let y = 60; y < 132; y++) if (y < 90 || y > 102) m.set(80, y, T.WALL); }), [p] = s.us; hush(s.b); s.b._stand(s.them[0], 130, 96, 0); s.b.sides.blue.contacts = [{ ...know(s.b, 'blue', s.them[0], 'infantry'), id: 'xx' }]; s.go(p, 'fire', 130, 96, { contactId: 'xx' }); let k = 0, plans = 0, last = p.planAt;
  s.run(50, () => { k++; const c = s.b.sides.blue.contacts.find(c => c.id === 'xx') || { ...know(s.b, 'blue', s.them[0], 'infantry'), id: 'xx' }; c.x = 130; c.y = Math.floor(k / 60) % 2 ? 40 : 150; c.confidence = 1; c.lastSeen = s.b.time; s.b.sides.blue.contacts = [c]; if (p.planAt !== last && menOf(s.b, p).some(m => m.path)) { last = p.planAt; plans++; } }); assert.ok(plans <= 4, `${plans} times off to another place in 50 s`);
});
test('to a place two steps away nobody follows the leader out of the house and in again', () => {
  // The leader stands on the other side of a partition and goes to the far room; the man's own place is right beside him.
  const { b, us: [q], go } = field(['rifle'], ['regular'], m => { for (let x = 50; x < 76; x++) m.set(x, 97, T.WALL); m.set(74, 97, T.DOOR); }), men = menOf(b, q), lead = b.soldier(q.leaderId), s = men.find(k => k !== lead);
  lead.x = 60.5; lead.y = 98.5; s.x = 60.5; s.y = 96; const way = (p, l) => l.reduce((n, w, k) => n + far(k ? l[k - 1] : p, w), 0); go(q, 'move', 60, 90); b.step(); for (const m of men) if (m.path && m.goal) assert.ok(way(m, m.path) < 40, `${way(m, m.path).toFixed(0)} m`);
  assert.ok(!s.path || way(s, s.path) < far(s, s.goal) + 8, `${s.path && way(s, s.path).toFixed(0)} m for ${far(s, s.goal).toFixed(0)}`);
});
