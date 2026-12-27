// Round nineteen, the eye and the shield at the mouse: the short version of the marks and the metres.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { foresee, firstNoticed, signsOf, STOPS } from '../src/tactical/foresight.js';
import { daylight } from '../src/tactical/intel.js';
import { makeSquad } from '../src/world/roster.js';
import { RNG } from '../src/core/rng.js';
import { FIELDS } from '../src/core/constants.js';
import { T } from '../src/data/tiles.js';

const GOOD = 2, SOSO = 1, BAD = 0, ORDERS = ['move', 'fast', 'sneak', 'defend', 'ambush'];
const fight = (o = {}, map = null) => { const rng = new RNG(5), b = new Battle({ id: 'b', seed: o.seed ?? 3, territoryId: 't', name: 'X', kind: o.kind ?? 'village', biome: o.biome ?? 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, hour: o.hour ?? 12, works: 0, field: FIELDS.small, supportPoints: { blue: 0, red: 0 }, forces: { blue: (o.blue ?? ['rifle']).map(t => makeSquad(rng, 'blue', t)), red: ['regular'].map(t => makeSquad(rng, 'red', t)) } }, map ? { map } : {}); b.command('blue', { type: 'begin' }); b.visible.blue.clear(); b.sides.blue.contacts.length = 0; return b; };
// Bare road everywhere, with a patch of something 14 m wide around (120, 96). The enemy comes from the east.
const plain = (patch = T.ROAD, more = () => {}) => { const m = new BattleMap(); m.tiles.fill(T.ROAD); for (let y = 89; y < 103; y++) for (let x = 113; x < 127; x++) m.tiles[y * m.w + x] = patch; m.zones = { west: { x: 1, y: 1, w: 30, h: m.h - 2 }, east: { x: m.w - 31, y: 1, w: 30, h: m.h - 2 } }; m.objectives = [{ id: 'o', name: 'X', x: 128, y: 96, r: 10 }]; more(m); return m; };
const there = (b, order = 'move', x = 120, y = 96) => foresee(b, [{ squad: b.squadsOf('blue')[0], x, y }], order), signs = (b, order, was) => signsOf(there(b, order), was), P = (n, o) => Array.from({ length: n }, () => ({ cover: 0, hides: false, watched: 0, noticed: 50, ...o })), said = (...places) => { const p = places.flat(); return [{ places: p, noticed: Math.max(...p.map(q => q.noticed)) }]; };
const foe = (b, x, y, facing = Math.PI) => { const s = b.soldier(b.squadsOf('red')[0].soldierIds[0]); Object.assign(s, { x, y, facing, up: 0, state: 'ok' }); return s; }, report = (b, x, y, error) => b.sides.blue.contacts.push({ id: 'k' + error, side: 'blue', kind: 'infantry', count: 4, x, y, error, confidence: 0.9, visible: false, firstSeen: 0, lastSeen: b.time, _truth: { squadId: null } });

test('brush is good for the eye and bare road is not, with every order, by day, at dusk and by night', () => {
  for (const hour of [12, 19.5, 23]) for (const order of ORDERS) { const brush = signs(fight({ hour }, plain(T.BUSH)), order), road = signs(fight({ hour }, plain()), order), why = `${order} at ${hour}`; assert.equal(brush.eye, GOOD, why); assert.ok(road.eye < GOOD, why); assert.equal(road.eye, order === 'ambush' && hour !== 12 ? SOSO : BAD, why); }
});
test('the shield: a trench or rubble is good, a wood so so, brush and bare road bad', () => {
  for (const [tile, want] of [[T.TRENCH, GOOD], [T.RUBBLE, GOOD], [T.TREE, SOSO], [T.BUSH, BAD], [T.ROAD, BAD]]) for (const order of ORDERS) assert.equal(signs(fight({}, plain(tile)), order).shield, want, `${tile} ${order}`);
});
test('one story: the signs never say another thing than the marks and the metres they stand beside', () => {
  let n = 0; const seen = { eye: new Set(), shield: new Set() }; for (let r = 0; r < 12; r++) { const b = fight({ seed: 40 + r, kind: ['village', 'farmland', 'urban', 'industrial'][r % 4], biome: ['temperate', 'arid', 'boreal'][r % 3], blue: ['rifle', 'mg', 'assault'] }), rng = new RNG(r), m = b.map, mine = b.squadsOf('blue');
    for (let k = 0; k < 90; k++) { b.intel.light = daylight([12, 19.5, 23][k % 3]); const x = rng.range(2, m.w - 2), y = rng.range(2, m.h - 2), a = foresee(b, mine.slice(0, 1 + k % 3).map((squad, i) => ({ squad, x: Math.min(m.w - 2, x + i * 9), y })), ORDERS[k % 5]), men = a.flatMap(q => q.places || []), s = signsOf(a), far = firstNoticed(a); if (!men.length) { assert.equal(s, null); continue; } n++; seen.eye.add(s.eye); seen.shield.add(s.shield); const why = JSON.stringify({ r, k, s, far });
      if (men.every(p => p.hides)) assert.notEqual(s.eye, BAD, why); if (!men.some(p => p.hides)) assert.notEqual(s.eye, GOOD, why); if (men.every(p => p.cover >= STOPS)) assert.notEqual(s.shield, BAD, why); if (!men.some(p => p.cover >= STOPS)) assert.notEqual(s.shield, GOOD, why); if (s.eye === GOOD) assert.ok(far <= 30, why); if (s.eye === BAD) assert.ok(far > 20, why); } }
  assert.ok(n > 900); for (const k of ['eye', 'shield']) assert.equal(seen[k].size, 3, k + ': all three colours are there');
});
test('four men hidden and one in the open: the metres are those of the one in the open, so the eye is not good', () => {
  assert.equal(signsOf(said(P(4, { hides: true, noticed: 18 }), P(1, { noticed: 57 }))).eye, SOSO); assert.equal(signsOf(said(P(4, { hides: true, noticed: 8 }), P(1, { noticed: 26 }))).eye, GOOD, 'in ambush nobody sees that one from far either'); assert.equal(signsOf(said(P(1, { hides: true, noticed: 18 }), P(4, { noticed: 57 }))).eye, BAD); assert.equal(signsOf(said(P(2, { hides: true, noticed: 18 }), P(3, { noticed: 57 }))).eye, SOSO);
  assert.equal(signsOf(said(P(4, { cover: 0.6 }), P(1))).shield, GOOD); assert.equal(signsOf(said(P(3, { cover: 0.6 }), P(2))).shield, SOSO); assert.equal(signsOf(said(P(5, { cover: 0.25 }))).shield, SOSO, 'a hedge helps a bit'); assert.equal(signsOf(said(P(1, { cover: 0.6 }), P(4))).shield, BAD); assert.equal(signsOf([{ places: null, noticed: 0 }]), null);
});
test('an enemy in sight with a free line, nearer than they are noticed: the eye is bad whatever grows there. Farther off, or with a wall in between, he changes nothing', () => {
  for (const facing of [Math.PI, 0]) { const b = fight({}, plain(T.BUSH)), [a] = there(b), d = a.noticed, s = foe(b, 127 + d * 0.5, 96, facing); assert.equal(signs(b).eye, GOOD, 'nobody has seen him: he changes nothing'); b.visible.blue.add(s.id); assert.equal(signs(b).eye, BAD, 'also when he looks the other way now'); assert.equal(signs(b).shield, BAD); foe(b, 127 + d + 9, 96); assert.equal(signs(b).eye, GOOD, 'too far off'); }
  const b = fight({}, plain(T.BUSH, m => { for (let y = 70; y < 122; y++) m.tiles[y * m.w + 129] = T.WALL; })), s = foe(b, 132, 96); b.visible.blue.add(s.id); assert.equal(signs(b).eye, GOOD, 'behind a wall');
});
test('a fresh report makes the eye one step worse, a vague one nothing, and one who was reported and is not there is no secret we give away', () => {
  const b = fight({}, plain(T.BUSH)), red = b.squadsOf('red')[0]; for (const i of red.soldierIds) Object.assign(b.soldier(i), { x: 250, y: 5 }); report(b, 133, 96, 6); assert.equal(signs(b).eye, SOSO); b.sides.blue.contacts[0].error = 13; assert.equal(signs(b).eye, GOOD); b.sides.blue.contacts[0].error = 6; b.sides.blue.contacts[0].x = 160; assert.equal(signs(b).eye, GOOD, 'too far to notice them');
  const c = fight({ hour: 23 }, plain()); assert.equal(signs(c, 'ambush').eye, SOSO); report(c, 128, 96, 6); assert.equal(signs(c, 'ambush').eye, BAD);
});
test('enemies nobody knows of never change a sign, wherever they lie, and asking changes nothing in the battle', () => {
  const b = fight({ seed: 9 }), q = fight({ seed: 9 }), m = b.map, rng = new RNG(4), red = b.squadsOf('red').flatMap(s => s.soldierIds).map(i => b.soldier(i)); for (let k = 0; k < 60; k++) { const x = rng.range(20, m.w - 20), y = rng.range(20, m.h - 20), order = ORDERS[k % 5], was = JSON.stringify(signsOf(there(b, order, x, y))), at = red.map(s => [s.x, s.y]); red.forEach((s, i) => { s.x = x + 6 + i; s.y = y + i; }); assert.equal(JSON.stringify(signsOf(there(b, order, x, y))), was); red.forEach((s, i) => { [s.x, s.y] = at[i]; }); }
  for (let i = 0; i < 300; i++) { b.step(); q.step(); if (i % 3 === 0) signsOf(there(b, ORDERS[i % 5], 60 + i % 90, 96)); } const all = x => JSON.stringify([x.soldiers, x.squads, x.rng.s, x.intel.rng.s, x.sides.blue.contacts, [...x.visible.red]]); assert.equal(all(b), all(q));
});
test('a share right at a border leaves the colour that is there, one well over it does not', () => {
  const men = n => said(P(n, { hides: true, noticed: 18, cover: 0.6 }), P(100 - n, { hides: false, noticed: 18, cover: 0.6 })), eye = (n, was) => signsOf(men(n), was && { eye: was, ground: was, shield: 2 }).eye; assert.equal(eye(77), SOSO); assert.equal(eye(78), GOOD); assert.equal(eye(77, GOOD), GOOD); assert.equal(eye(78, SOSO), SOSO); assert.equal(eye(74, GOOD), SOSO); assert.equal(eye(81, SOSO), GOOD);
  const near = b => { const s = signsOf(there(b)); return signsOf(there(b), s); }, b = fight({}, plain(T.BUSH)); assert.deepEqual(near(b), signsOf(there(b)), 'the same question twice gives the same colours');
});
