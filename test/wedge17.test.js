// A long hull and the corner of a house. Whoever drives round a corner does not cut it, and when the corner does catch him in the flank he grinds along it. He used to stay there for good: "this is too narrow for us".
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { makeSquad } from '../src/world/roster.js';
import { RNG } from '../src/core/rng.js';
import { T, TILES } from '../src/data/tiles.js';
import { backAway } from '../src/tactical/movement.js';
import { makeSpec } from '../tools/lab.mjs';

const Y = 96; // the street comes in from the west in the middle of the map
// A block of houses from x = 60 to 200 with the street `cut` out of it, one vehicle on the west side and an order to the east side. Everybody else is far away.
function town(mine, cut, x = 46, y = Y, h = 0, second = 'rifle') {
  const rng = new RNG(7), map = new BattleMap(), road = (x0, y0, x1, y1) => { for (let i = x0; i < x1; i++) for (let j = y0; j < y1; j++) map.set(i, j, T.ROAD); };
  for (let i = 60; i < 200; i++) for (let j = 0; j < map.h; j++) map.set(i, j, T.WALL); cut(road, map);
  map.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 }, north: { x: 66, y: 0, w: 124, h: 34 }, south: { x: 66, y: 158, w: 124, h: 34 } }; map.exits = [{ edge: 'west', pos: Y, width: 6 }, { edge: 'east', pos: Y, width: 6 }]; map.objectives = [{ id: 'o1', name: 'the church', x: 230, y: 30, r: 10 }]; map.dirty.length = 0;
  const forces = { blue: [makeSquad(rng, 'blue', mine, 'One'), makeSquad(rng, 'blue', second, 'Two')], red: [makeSquad(rng, 'red', 'regular', 'Three')] };
  const b = new Battle({ id: 'b1', seed: 5, territoryId: 't1', name: 'X', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 12, links: ['west', 'east', 'north', 'south'].map((edge, i) => ({ edge, territoryId: `n${i}` })) }, { map });
  b.command('red', { type: 'delegate', on: false }); for (const s of b.soldiers) s.lookAt = 1e9; const us = b.squadsOf('blue')[0], v = b.vehicle(us.vehicleId);
  b._stand(us, x, y, h); b._stand(b.squadsOf('blue')[1], 8, 180, 0); b._stand(b.squadsOf('red')[0], 236, 160, 0); b.command('blue', { type: 'begin' }); b.command('blue', { type: 'order', squadIds: [us.id], order: 'move', x: 216, y: 120 }); return { b, us, v, map };
}
// Drives until he is past the houses. Nobody gets round a corner by going through it: the spine of the hull stays out of the walls, he does not jump, and the hull does not shrink further than it may.
function drive({ b, us, v, map }, seconds = 90, end = 203) {
  const D = us.def.vehicle, n0 = b.time; let said = null, wedged = 0, last = 0;
  while (b.time - n0 < seconds && v.x < end && !said) {
    const x = v.x, y = v.y; b.step(); for (const e of b.drainEvents()) if (e.t === 'radio' && /too narrow|cannot get the vehicle/.test(e.text)) said = e.text; if (v.stuckN > last) wedged++; last = v.stuckN;
    assert.ok(Math.hypot(v.x - x, v.y - y) < (D.speed + 1) * 0.1 + 0.01, 'he jumped'); assert.ok(v.squeeze <= 0.9 + 1e-9);
    for (let l = 1.5 - D.len / 2; l <= D.len / 2 - 1.5; l += 0.5) assert.ok(!TILES[map.tile(v.x + Math.cos(v.heading) * l, v.y + Math.sin(v.heading) * l)].solid, `through a wall at ${v.x.toFixed(1)}, ${v.y.toFixed(1)}`);
  }
  return { past: v.x >= end, said, wedged };
}
const corners = w => road => { road(60, 93, 110 + w, 93 + w); road(110, 93, 110 + w, 123 + w); road(110, 123, 200, 123 + w); }; // two square corners
const hairpins = w => road => { const a = 93 + w + 1, c = a + w + 1; road(60, 93, 130, 93 + w); road(130 - w, 93, 130, a + w); road(90, a, 130, a + w); road(90, a, 90 + w, c + w); road(90, c, 200, c + w); }; // round the ends of two walls that are one metre thick

// A yard full of containers between two walls, all by chance and far tighter than a real map.
const yard = seed => (road, map) => {
  const r = new RNG(seed); road(60, 0, 200, map.h); for (let k = 0; k < 75; k++) { const long = r.int(4, 12), thick = r.int(1, 4), flat = r.next() < 0.5, x = r.int(64, 128), y = r.int(74, 116); for (let i = x; i < x + (flat ? long : thick); i++) for (let j = y; j < Math.min(120, y + (flat ? thick : long)); j++) map.set(i, j, T.CONTAINER); }
  for (let x = 58; x < 142; x++) for (let y = 0; y < map.h; y++) if (y < 72 || y > 121) map.set(x, y, T.WALL);
};

test('a street of six metres with square corners is no trap, on tracks or on wheels', () => {
  for (const mine of ['tank', 'ifv', 'truck', 'mrap', 'technical']) { const r = drive(town(mine, corners(6))); assert.ok(r.past && !r.said, `${mine}: ${r.said || 'never got there'}`); }
});
test('he looks before he turns off, so in a hairpin of six metres he does not even get wedged', () => {
  for (const mine of ['ifv', 'truck', 'mrap']) { const r = drive(town(mine, hairpins(6))); assert.ok(r.past, `${mine}: ${r.said}`); assert.equal(r.wedged, 0, mine); }
});
test('in an alley he only just fits he scrapes round', () => {
  for (const [mine, wide] of [['ifv', 4], ['truck', 4], ['mrap', 4], ['truck', 3], ['mrap', 3]]) { const r = drive(town(mine, corners(wide))); assert.ok(r.past && !r.said, `${mine}: ${r.said || 'never got there'}`); }
});
test('with the corner of a house in his flank, where he can go neither on nor back nor turn, he slides off it', () => {
  // The wall stands along y = 100 and ends at x = 100. He stands along it, his nose a little outwards.
  for (const mine of ['ifv', 'mrap']) {
    const s = town(mine, (road, map) => { road(60, 0, 200, map.h); for (let x = 60; x < 100; x++) map.set(x, 100, T.WALL); }), { b, us, v } = s, W = us.def.vehicle.wid / 2 - 1.2; b.command('blue', { type: 'order', squadIds: [us.id], order: 'move', x: 80, y: 98.5 });
    v.x = 100.54; v.y = 99.65 - Math.max(0, W - 0.5); v.heading = -Math.PI + 0.122; v.speed = 0; v.squeeze = 0.9; v.stuckN = 3; b.step(); for (let k = 0; k < 250 && v.path; k++) { b.step(); assert.notEqual(TILES[b.map.tile(v.x, v.y)].solid, true); }
    assert.ok(Math.hypot(v.x - 80, v.y - 98.5) < 4, `${mine}: at ${v.x.toFixed(1)}, ${v.y.toFixed(1)}`);
  }
});
test('through a yard full of containers he finds his way, and where he cannot get round he takes another one', () => {
  for (const [mine, seed] of [['ifv', 1387], ['ifv', 1578], ['ifv', 1669], ['truck', 1602], ['truck', 1614]]) { // in the first and the last two he has to turn back out of a place that is too tight for him
    const s = town(mine, yard(seed), 50); s.b.command('blue', { type: 'order', squadIds: [s.us.id], order: 'move', x: 146, y: Y }); const r = drive(s, 120, 140); assert.ok(r.past, `${mine} ${seed}: ${r.said || 'never got there'}`);
  }
});
test('shut in between walls he stays where he is and says so', () => { // this one held before as well, and has to go on holding
  for (const mine of ['tank', 'ifv', 'truck', 'mrap']) {
    const s = town(mine, road => road(60, 0, 200, 192), 100, Y); for (let x = 94; x <= 106; x++) for (let y = 93; y <= 99; y++) if (x === 94 || x === 106 || y === 93 || y === 99) s.map.set(x, y, T.WALL);
    const r = drive(s, 60); assert.ok(r.said, mine); assert.ok(s.v.x > 95 && s.v.x < 106 && s.v.y > 94 && s.v.y < 99, 'he is still in there'); assert.equal(s.v.path, null);
  }
});

// The slide is a help to get off a corner and not a way of driving. How far he went sideways in one go (a pause of half a second ends it), and the most in one tick.
const plain = (road, map) => road(60, 0, 200, map.h), go = ({ b, us }, x, y, more = {}) => b.command('blue', { type: 'order', squadIds: [us.id], order: 'move', x, y, ...more });
function sideways(v) {
  let x = v.x, y = v.y, h = v.heading, run = 0, still = 0; const o = { most: 0, tick: 0 };
  o.look = () => { const m = h + Math.atan2(Math.sin(v.heading - h), Math.cos(v.heading - h)) / 2, d = Math.abs((v.y - y) * Math.cos(m) - (v.x - x) * Math.sin(m)); x = v.x; y = v.y; h = v.heading; if (d > 0.03) { run += d; still = 0; o.most = Math.max(o.most, run); o.tick = Math.max(o.tick, d); } else if (++still > 5) run = 0; }; return o;
}
test('beside a long wall with the place he has to go to behind him he turns round, and does not creep along it sideways', () => {
  for (const mine of ['truck', 'mrap', 'technical']) for (const [gap, h] of [[0.1, 0.25], [0.4, 0], [0.4, 0.25], [0.8, 0], [-0.25, 0]]) { // the last one stands flush against it, and never stopped rolling
    const s = town(mine, (road, map) => { plain(road, map); for (let x = 60; x < 200; x++) for (let y = 100; y < 110; y++) map.set(x, y, T.WALL); }, 90, 90), { b, us, v } = s, D = us.def.vehicle; v.x = 90; v.y = 100 - gap - Math.cos(h) * D.wid / 2 - Math.sin(h) * D.len / 2; v.heading = h;
    go(s, 40, 115); const w = sideways(v); let wrong = 0; for (let k = 0; k < 350 && Math.hypot(v.x - 40, v.y - 115) > 6; k++) { b.step(); w.look(); wrong = Math.max(wrong, v.x - 90); }
    const at = `${mine} ${gap} ${h}`; assert.ok(Math.hypot(v.x - 40, v.y - 115) <= 6, `${at}: at ${v.x.toFixed(0)}, ${v.y.toFixed(0)}`); assert.ok(wrong < 15, `${at}: ${wrong.toFixed(0)} m the wrong way`); assert.ok(w.most < 2, `${at}: ${w.most.toFixed(1)} m sideways`);
  }
});
test('he never slides for longer than a corner takes, and only once in a tick', () => {
  let most = 0, tick = 0; const watch = (s, x, y, n) => { const w = sideways(s.v); go(s, x, y); for (let k = 0; k < n && s.v.path; k++) { s.b.step(); w.look(); } most = Math.max(most, w.most); tick = Math.max(tick, w.tick); };
  for (const mine of ['truck', 'mrap', 'ifv']) { for (const wide of [3, 4, 6]) if (mine !== 'ifv' || wide > 3) watch(town(mine, corners(wide)), 216, 120, 700); for (const seed of [1387, 1602, 1614, 1669]) watch(town(mine, yard(seed), 50), 146, Y, 700); }
  assert.ok(most > 0.3, 'the slide has been seen at all'); assert.ok(most < 2, `${most.toFixed(2)} m sideways in one go`); assert.ok(tick < 0.125, `${tick.toFixed(3)} m in one tick`);
});
test('he does not slide into a vehicle that stands beside him', () => {
  // The same drive twice. The second time a truck of ours stands a hand's breadth beside him, on the side he is about to slide to.
  for (const [mine, street] of [['mrap', corners], ['ifv', corners], ['technical', hairpins]]) {
    const make = () => town(mine, street(3), 46, Y, 0, 'truck'), side = (v, x, y) => (y - v.y) * Math.cos(v.heading) - (x - v.x) * Math.sin(v.heading), one = make(), way = []; for (let k = 0; k < 700 && one.v.path; k++) { const { x, y, heading } = one.v; one.b.step(); way.push(side({ x, y, heading }, one.v.x, one.v.y)); }
    const at = way.findIndex((_, k) => Math.abs(way.slice(k, k + 5).reduce((p, q) => p + q, 0)) > 0.38 && Math.abs(way[k]) > 0.07); assert.ok(at > 0, `${mine}: with nobody beside him he does slide`);
    const { b, us, v } = make(), to = Math.sign(way[at]), u = b.vehicle(b.squadsOf('blue')[1].vehicleId), wid = (us.def.vehicle.wid + 2.5) / 2; for (let k = 0; k < at; k++) b.step(); u.heading = v.heading; u.x = v.x - Math.sin(v.heading) * to * (wid + 0.05); u.y = v.y + Math.cos(v.heading) * to * (wid + 0.05);
    for (let k = 0; k < 5; k++) { b.step(); const gap = side(u, v.x, v.y) * -to - wid; assert.ok(gap > -0.1, `${mine}: ${(-gap).toFixed(2)} m into the truck`); }
  }
});

const SHORT = /any closer to|the way ends here/, listen = (b, n, end = () => false) => { const said = []; for (let k = 0; k < n && !end(); k++) { b.step(); for (const e of b.drainEvents()) if (e.t === 'radio' && (SHORT.test(e.text) || /too narrow|cannot get the vehicle/.test(e.text))) said.push(e.text); } return said; };
const gate = (road, map) => { plain(road, map); for (let y = 0; y < map.h; y++) if (y < 90 || y > 95) for (let x = 130; x < 133; x++) map.set(x, y, T.WALL); }, shut = map => { for (let x = 130; x < 133; x++) for (let y = 90; y < 96; y++) map.set(x, y, T.WALL); };
test('when the only gap is closed before he gets there he says that the way ends, once', () => {
  for (const mine of ['tank', 'truck', 'mrap']) {
    const s = town(mine, gate, 90), { b, us, v, map } = s; go(s, 200, Y); listen(b, 20); shut(map); let said = listen(b, 500); assert.equal(said.length, 1, `${mine}: ${said.join(' / ')}`); assert.match(said[0], SHORT); assert.equal(v.path, null); assert.ok(v.x < 130);
    go(s, 200, Y); go(s, 200, Y); said = listen(b, 100); assert.ok(said.length <= 1, 'not again and again'); us.said.stuckveh = b.time; for (let k = 0; k < 3; k++) { go(s, 200, Y); assert.equal(listen(b, 30).length, 0, 'he has just said so'); }
  }
});
test('the lieutenant hears it seldom, and who gets there, drives on or finds the place taken says nothing', () => {
  let s = town('ifv', gate, 120), { b, us } = s; shut(s.map); let n = 0; for (let k = 0; k < 8; k++) { b.startOrder(us, { type: 'move', by: 'ai', x: 200, y: Y, contactId: null, facing: null, path: null, goCode: null, issuedAt: b.time }); n += listen(b, 100).length; } assert.ok(n <= 1, `${n} times in 80 seconds`);
  s = town('ifv', gate, 90); go(s, 110, Y); assert.equal(listen(s.b, 200).length, 0, 'he is there'); go(s, 200, Y); shut(s.map); go(s, 100, 120, { queue: true }); assert.equal(listen(s.b, 150).length, 0, 'he has somewhere else to go'); assert.ok(s.us.order.y === 120);
  s = town('ifv', plain, 90, Y, 0, 'tank'); const u = s.b.vehicle(s.b.squadsOf('blue')[1].vehicleId); s.b._stand(s.b.squadsOf('blue')[1], 150, Y, 1.5); go(s, 150, Y); assert.equal(listen(s.b, 500).length, 0, 'somebody is parked there'); assert.ok(!s.v.path && Math.hypot(s.v.x - u.x, s.v.y - u.y) < 14);
});

test('nobody reverses off the map, and who has to leave it or come in still does', () => {
  for (const mine of ['tank', 'truck', 'mrap']) {
    const s = town(mine, plain, 12), { b, us, v } = s, L = us.def.vehicle.len / 2; b.holdHere(us); for (let k = 0; k < 4; k++) { backAway(b, v, { x: 60, y: Y + k * 4, weapon: 'atgm' }); for (let i = 0; i < 50; i++) { b.step(); assert.ok(v.x > L - 0.6, `${mine}: at ${v.x.toFixed(1)}`); } } assert.ok(v.x < 11, 'he did back off');
    v.y = 9; v.x = 20; v.heading = Math.PI / 2; for (let k = 0; k < 3; k++) { v.evade = null; backAway(b, v, { x: 20, y: 60, weapon: 'atgm' }); for (let i = 0; i < 50; i++) { b.step(); assert.ok(v.y > L - 0.6, `${mine}: at ${v.y.toFixed(1)}`); } }
    b._enter(us, 'west'); for (let k = 0; k < 150 && v.x < 18; k++) b.step(); assert.ok(v.x >= 18, `${mine} came in as far as ${v.x.toFixed(1)}`); b.orderRetreat(us, 'withdraw'); for (let k = 0; k < 400 && !v.gone; k++) b.step(); assert.ok(v.gone, `${mine} did not get away`);
  }
});

// Does a tile that stops a vehicle lie under the hull? Looked at every quarter of a metre, with as much slack along the edges as the game gives.
const on = (b, v) => { const D = b.squad(v.squadId).def.vehicle, c = Math.cos(v.heading), q = Math.sin(v.heading); let n = 0; for (let l = 0.4 - D.len / 2; l <= D.len / 2 - 0.4; l += 0.25) for (let w = 0.4 - D.wid / 2; w <= D.wid / 2 - 0.4; w += 0.25) { const x = v.x + l * c - w * q, y = v.y + l * q + w * c; if (b.map.inside(x, y) && TILES[b.map.tile(x, y)].veh === Infinity && !TILES[b.map.tile(x, y)].crush) n++; } return n; };
test('a vehicle is put down where its whole hull stands free, close by, and in a yard that is too short where it always stood', () => {
  const crate = (road, map) => { plain(road, map); for (let x = 50; x < 53; x++) for (let y = 92; y < 100; y++) map.set(x, y, T.CONTAINER); };
  for (const mine of ['tank', 'truck', 'mrap']) { const { b, us, v } = town(mine, crate, 47.4); assert.equal(on(b, v), 0, `${mine} at ${v.x.toFixed(1)}, ${v.y.toFixed(1)}`); assert.ok(Math.hypot(v.x - 47.4, v.y - Y) < 8, `${mine} is ${Math.hypot(v.x - 47.4, v.y - Y).toFixed(1)} m away`); b._stand(us, 30, 60, 0); assert.ok(Math.hypot(v.x - 30, v.y - 60) < 0.01, 'where there is room nothing changes'); }
  const { b, v } = town('truck', (road, map) => { plain(road, map); for (let x = 40; x < 47; x++) for (let y = 40; y < 47; y++) if (x === 40 || x === 46 || y === 40 || y === 46) map.set(x, y, T.WALL); }, 43.5, 43.5); assert.ok(v.x > 35 && v.x < 56 && v.y > 30 && v.y < 56);
  for (const [seed, attacker] of [[3052, 'blue'], [3097, 'blue'], [3137, 'blue']]) { const r = new RNG(seed), spec = makeSpec({ kind: 'industrial', seed, attacker, size: 'small' }); spec.forces = { blue: ['truck', 'tank', 'mrap'].map((t, k) => makeSquad(r, 'blue', t, `One ${k}`)), red: ['truck', 'aa', 'technical'].map((t, k) => makeSquad(r, 'red', t, `Two ${k}`)) }; const q = new Battle(spec); q.command('blue', { type: 'begin' }); for (const u of q.vehicles) assert.equal(on(q, u), 0, `${seed}: the ${q.squad(u.squadId).type} stands on something`); }
});
