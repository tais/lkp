// Round two of movement and nerves: teams that stay in the house they took, windows, a chosen direction, pulling back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { T } from '../src/data/tiles.js';
import { angleDiff } from '../src/core/math.js';
import { nearestOpen, findCover } from '../src/tactical/path.js';
import { suppress } from '../src/tactical/morale.js';
import { makeSquad, RNG } from '../src/world/roster.js';

const ground = paint => {
  const m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } }; m.objectives = [{ id: 'o1', name: 'the wall', x: 240, y: 20, r: 6 }];
  if (paint) paint(m); m.dirty.length = 0; return m;
};
const house = (m, x0, y0, w, h, doors = [], windows = []) => {
  const id = m.buildings.length; m.buildings.push({ id, x: x0, y: y0, w, h, name: null, floors: 1, roof: 1 });
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { m.set(x, y, x === x0 || y === y0 || x === x0 + w - 1 || y === y0 + h - 1 ? T.WALL : T.FLOOR); m.building[y * m.w + x] = id; }
  for (const [x, y] of doors) m.set(x, y, T.DOOR); for (const [x, y] of windows) m.set(x, y, T.WINDOW); return id;
};
const field = (seed, blue, red, paint) => {
  const rng = new RNG(seed), team = side => (type, i) => makeSquad(rng, side, type, `${side} ${i + 1}`);
  const b = new Battle({ id: `x${seed}`, seed, territoryId: 't', name: 'x', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces: { blue: blue.map(team('blue')), red: red.map(team('red')) }, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 12, links: [] }, { map: ground(paint) });
  for (const side of ['red', 'blue']) b.command(side, { type: 'delegate', on: false }); return b;
};
const order = (b, sq, type, x, y, extra = {}) => assert.ok(b.command(sq.side, { type: 'order', squadIds: [sq.id], order: type, x, y, ...extra }).ok);
const run = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); const ev = b.drainEvents(); if (each && each(ev) === true) return; } };
const fit = (b, sq) => sq.soldierIds.map(id => b.soldier(id)).filter(s => ['ok', 'pinned', 'panicked'].includes(s.state));
const inside = (b, sq, id) => fit(b, sq).filter(s => b.map.buildingAt(s.x, s.y) === id);
const deg = (a, b) => Math.abs(angleDiff(a, b)) * 180 / Math.PI;
const FARM = [[[130, 95], [137, 101]], [[130, 91], [130, 99], [143, 94], [137, 88]]]; // doors west and south, windows west, east and north
const farm = m => house(m, 130, 88, 14, 14, ...FARM);

test('distances are worked out the same way in every browser', () => {
  for (const f of ['core/math.js', 'tactical/movement.js', 'tactical/morale.js', 'tactical/path.js']) assert.ok(!/Math\.hypot\(/.test(readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')), f);
});

test('a team that has taken a house stays in it, also under fire', () => {
  let men = 0, home = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const b = field(seed, ['mg', 'rifle', 'assault'], ['regular'], m => { farm(m); for (let y = 80; y < 110; y++) m.set(82, y, T.LOWWALL); for (let y = 70; y < 80; y++) m.set(118, y, T.LOWWALL); });
    const [mg, rifle, as] = b.squadsOf('blue'), [foe] = b.squadsOf('red'), id = b.map.buildingAt(137, 94);
    b._stand(mg, 80, 86, 0); b._stand(rifle, 80, 95, 0); b._stand(as, 100, 74, 0); b._stand(foe, 137, 94, Math.PI); b.command('blue', { type: 'begin' });
    order(b, foe, 'defend', 137, 94, { facing: Math.PI }); order(b, mg, 'fire', 131, 94); order(b, rifle, 'fire', 131, 94); run(b, 15); order(b, as, 'fast', 137, 95); run(b, 90);
    men += fit(b, as).length; home += inside(b, as, id).length;
  }
  assert.ok(men >= 24, `${men} men left`); assert.ok(home >= men * 0.95, `${home} of ${men} are still in the house`);
});

test('a click on the wall of a house means the house', () => {
  const m = ground(farm), at = nearestOpen(m, 130.5, 97.5, 'inf', 14); assert.equal(m.buildingAt(at.x, at.y), 0); assert.equal(m.tile(at.x, at.y), T.FLOOR);
  assert.deepEqual(nearestOpen(m, 120, 97, 'inf', 14), { x: 120, y: 97 }, 'open ground stays what it is');
  const b = field(3, ['rifle'], ['militia'], farm), [sq] = b.squadsOf('blue'); b._stand(b.squadsOf('red')[0], 250, 6, 0); b._stand(sq, 100, 97, 0); b.command('blue', { type: 'begin' });
  order(b, sq, 'move', 130.5, 97.5); run(b, 45); assert.equal(inside(b, sq, 0).length, fit(b, sq).length);
});

test('in a house the men take the windows and doors that look at the enemy', () => {
  for (const [way, facing] of [['west', Math.PI], ['east', 0], ['north', -Math.PI / 2]]) {
    const b = field(4, ['rifle'], ['militia'], m => house(m, 130, 88, 14, 14, [[137, 101]], [[130, 91], [130, 95], [130, 99], [143, 91], [143, 95], [143, 99], [133, 88], [137, 88], [140, 88]])), [sq] = b.squadsOf('blue');
    b._stand(b.squadsOf('red')[0], 250, 6, 0); b._stand(sq, 137, 125, 0); b.command('blue', { type: 'begin' }); order(b, sq, 'defend', 137, 95, { facing }); run(b, 50);
    const men = fit(b, sq), look = men.filter(s => b.map.tile(s.x + Math.cos(facing), s.y + Math.sin(facing)) === T.WINDOW);
    assert.equal(look.length, 3, `${way}: ${look.length} men at the three windows`); assert.equal(inside(b, sq, 0).length, men.length);
    for (const s of look) assert.ok(deg(s.facing, facing) < 60, `${way}: he looks out of his window`);
  }
});

test('they change windows when the enemy turns up on another side', () => {
  const b = field(5, ['rifle'], ['regular'], m => house(m, 130, 88, 14, 14, [[137, 101]], [[130, 91], [130, 95], [130, 99], [133, 88], [137, 88], [140, 88]])), [sq] = b.squadsOf('blue'), [foe] = b.squadsOf('red');
  b._stand(foe, 250, 186, 0); b._stand(sq, 137, 95, Math.PI); b.command('blue', { type: 'begin' }); order(b, sq, 'defend', 137, 95, { facing: Math.PI }); run(b, 20);
  const north = () => fit(b, sq).filter(s => s.y < 90).length, before = north(); b._stand(foe, 137, 40, Math.PI / 2); order(b, foe, 'hold', 137, 40);
  let best = 0; run(b, 60, () => { best = Math.max(best, north()); }); assert.ok(best > before, `${before} men on that side before, ${best} after`); assert.equal(inside(b, sq, 0).length, fit(b, sq).length);
});

test('a full house: the next squads take the rooms that are left, or the wall behind it, and push nobody out', () => {
  const b = field(6, ['rifle', 'rifle', 'rifle'], ['militia'], m => { house(m, 130, 88, 10, 9, [[134, 96]], [[130, 91], [130, 94], [133, 88]]); for (let y = 89; y < 96; y++) m.set(135, y, T.WALL); m.set(135, 92, T.DOOR); });
  const [first, ...more] = b.squadsOf('blue'); b._stand(b.squadsOf('red')[0], 250, 6, 0); b._stand(first, 134, 110, 0); more.forEach((s, i) => b._stand(s, 126 + i * 14, 120, 0)); b.command('blue', { type: 'begin' });
  order(b, first, 'defend', 133, 92, { facing: Math.PI }); run(b, 35); const was = fit(b, first).map(s => [s.id, s.x, s.y]); assert.equal(inside(b, first, 0).length, was.length);
  for (const s of more) { order(b, s, 'defend', 133, 92, { facing: Math.PI }); run(b, 40); }
  for (const [id, x, y] of was) { const s = b.soldier(id); assert.ok(Math.hypot(s.x - x, s.y - y) < 1.2, `${s.name} was pushed ${Math.hypot(s.x - x, s.y - y).toFixed(1)} m`); }
  let rooms = 0, out = 0;
  for (const q of more) for (const s of fit(b, q)) { if (b.map.buildingAt(s.x, s.y) === 0) { rooms++; continue; } out++; assert.ok(s.x > 128.5 && s.x < 142 && s.y > 86 && s.y < 99, `outside, but close: ${s.x | 0},${s.y | 0}`); const d = Math.hypot(73 - s.x, 92 - s.y) / 9; assert.ok(b.map.los(s.x, s.y, s.x + (73 - s.x) / d, s.y + (92 - s.y) / d) < 0.15, 'the house stands between him and the enemy'); }
  assert.ok(rooms >= 3, `${rooms} in the rooms`); assert.ok(out >= 1, `${out} outside`);
});

test('better cover next to his own spot becomes his spot, and who ran far comes back', () => {
  const b = field(7, ['rifle'], ['militia'], farm), [sq] = b.squadsOf('blue'); b._stand(b.squadsOf('red')[0], 250, 6, 0); b._stand(sq, 137, 95, Math.PI); b.command('blue', { type: 'begin' }); order(b, sq, 'defend', 137, 95, { facing: Math.PI }); run(b, 15);
  const [p, q] = fit(b, sq), home = { ...q.goal };
  Object.assign(p, { path: [{ x: p.x + 1, y: p.y }], pi: 0, dash: true, keep: true }); run(b, 4); assert.ok(!p.rejoin && Math.hypot(p.goal.x - p.x, p.goal.y - p.y) < 0.6, 'he stays where he is');
  Object.assign(q, { x: 137, y: 116, path: null, state: 'panicked', panicUntil: b.time + 1 }); run(b, 30); assert.ok(q.state !== 'ok' || Math.hypot(q.x - home.x, q.y - home.y) < 9.5, `${q.x | 0},${q.y | 0}`); assert.equal(b.map.buildingAt(q.x, q.y), 0, 'back under the roof');
});

test('a team ordered back from a gun in front is not flanked, and asks for covering fire', () => {
  let hint = 0, flanked = 0, said = [];
  for (let seed = 101; seed <= 112; seed++) {
    const b = field(seed, ['rifle'], ['mg'], m => { for (let y = 70; y < 122; y++) m.set(72, y, T.LOWWALL); }), [sq] = b.squadsOf('blue'), [r] = b.squadsOf('red'); b._stand(sq, 84, 96, 0); b._stand(r, 180, 96, Math.PI); b.command('blue', { type: 'begin' });
    order(b, sq, 'move', 130, 96); run(b, 60, () => sq.pinned); run(b, 3); if (!sq.active || sq.broken) continue; order(b, sq, 'fast', 70, 96); let asked = false;
    run(b, 75, ev => { for (const e of ev) if (e.t === 'radio' && e.squadId === sq.id && /covering fire/.test(e.text)) { asked = true; said.push(e.text); } return sq.broken; }); if (asked) hint++; if (sq.broken && /flanked/i.test(sq.status.text)) flanked++;
  }
  assert.equal(flanked, 0); assert.ok(hint >= 6, `${hint} teams asked for covering fire`); for (const t of said) assert.ok(!/undefined|null|[\u2013\u2014]/.test(t), t);
});

test('a chosen direction is kept against old reports, and given up for an enemy in sight', () => {
  const b = field(8, ['rifle'], ['regular'], m => { for (let x = 100; x < 140; x++) m.set(x, 110, T.LOWWALL); for (let y = 60; y < 140; y++) m.set(170, y, T.WALL); }), [sq] = b.squadsOf('blue'), [foe] = b.squadsOf('red'), south = Math.PI / 2;
  b._stand(sq, 118, 104, 0); b._stand(foe, 250, 6, 0); b.command('blue', { type: 'begin' }); order(b, sq, 'defend', 118, 106, { facing: south }); run(b, 12);
  const report = { id: 'old', side: 'blue', kind: 'infantry', count: 5, x: 200, y: 104, error: 8, confidence: 0.6, firstSeen: b.time, lastSeen: b.time, visible: false, heard: false, sourceSquadId: sq.id, _truth: { squadId: foe.id } };
  b.sides.blue.contacts.push(report); run(b, 8); assert.ok(deg(sq.facing, south) < 2, `${deg(sq.facing, south) | 0} degrees off after a report`); assert.match(sq.status.text, /facing south$/);
  b.sides.blue.contacts.length = 0; b._stand(foe, 60, 104, 0); order(b, foe, 'move', 92, 104); let turned = false; run(b, 40, () => (turned = b.visible.blue.size > 0 && deg(sq.facing, Math.PI) < 35)); assert.ok(turned, 'turned to the men it sees');
  b._stand(foe, 250, 6, 0); order(b, foe, 'hold', 250, 6); for (const q of [sq, foe]) for (const s of fit(b, q)) { s.suppression = 0; s.lastAim = null; } sq.cause = null; run(b, 45); assert.ok(deg(sq.facing, south) < 2, 'and back again when they are gone');
});

test('the arc of a squad lies in the middle of what its men watch, also after losses', () => {
  for (const gone of [0, 1, 2]) {
    const b = field(9, ['rifle'], ['militia'], m => { for (let x = 100; x < 140; x++) m.set(x, 110, T.LOWWALL); }), [sq] = b.squadsOf('blue'), south = Math.PI / 2; b._stand(sq, 118, 104, 0); b._stand(b.squadsOf('red')[0], 250, 6, 0); b.command('blue', { type: 'begin' });
    for (const id of sq.soldierIds.slice(0, gone)) b.soldier(id).state = 'dead'; order(b, sq, 'defend', 118, 106, { facing: south }); run(b, 15);
    const off = fit(b, sq).map(s => angleDiff(south, s.facing)), mid = off.reduce((n, v) => n + v, 0) / off.length; assert.ok(Math.abs(mid) < 0.08, `${off.length} men look ${mid.toFixed(2)} rad past the middle`); assert.ok(Math.max(...off) - Math.min(...off) > 0.8, 'each has his own bit'); assert.ok(deg(sq.facing, south) < 1);
  }
});

test('men packed together are easier to keep down, a normal squad does not notice', () => {
  const shock = (squads, gap) => { // the same round lands next to the same man
    const b = field(10, Array(squads).fill('rifle'), ['militia'], null), men = b.squadsOf('blue').flatMap(q => fit(b, q)), [s] = men; b._stand(b.squadsOf('red')[0], 250, 6, 0); b.command('blue', { type: 'begin' });
    men.forEach((m, i) => { m.x = 100 + (i % 4) * gap; m.y = 100 + Math.floor(i / 4) * gap; m.path = null; m.goal = { x: m.x, y: m.y }; }); run(b, 1.2); s.suppression = 0; suppress(b, s, 10, { x: 180, y: 100, weapon: 'rifle', squadId: null }); return s.suppression;
  };
  const loose = shock(1, 3.4); assert.equal(shock(1, 2.2), loose, 'a squad of five may stand close'); assert.ok(shock(3, 1) > loose * 1.2, 'fifteen men in one knot may not');
});

test('findCover in a house: only that house, and it says who sees the enemy', () => {
  const m = ground(farm), list = findCover(m, 137, 95, { radius: 12, threat: { x: 60, y: 92 }, count: 8, home: 0 }); assert.equal(list.length, 8);
  for (const c of list) assert.equal(m.buildingAt(c.x, c.y), 0); assert.ok(list[0].sees && list[0].x === 131.5, 'a window or door to the west comes first'); assert.ok(list.slice(0, 3).every(c => c.x === 131.5)); assert.ok(!list[7].sees);
});
