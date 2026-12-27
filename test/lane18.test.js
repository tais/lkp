// Vehicles and what is in their way: somebody who only passes, a place that is taken, our own men in front of a wall, two of ours in one street. And orders that cannot be carried out do not end without a word.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { makeSquad } from '../src/world/roster.js';
import { squadLine } from '../src/ui/format.js';
import { RNG } from '../src/core/rng.js';
import { T } from '../src/data/tiles.js';
import { findPath, wayOut, FAR } from '../src/tactical/path.js';
import { hitVehicle } from '../src/tactical/combat.js';
import { makeSpec } from '../tools/lab.mjs';

const Y = 96;
// An open field of asphalt with whatever `build` puts on it. The enemy is far away and nobody looks for him.
function field(types, build = () => {}, foe = 'regular') {
  const rng = new RNG(7), map = new BattleMap(); for (let x = 0; x < map.w; x++) for (let y = 0; y < map.h; y++) map.set(x, y, T.ROAD); build(map);
  map.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 }, north: { x: 66, y: 0, w: 124, h: 34 }, south: { x: 66, y: 158, w: 124, h: 34 } }; map.exits = [{ edge: 'west', pos: Y, width: 6 }, { edge: 'east', pos: Y, width: 6 }]; map.objectives = [{ id: 'o1', name: 'the church', x: 230, y: 30, r: 10 }]; map.dirty.length = 0;
  const b = new Battle({ id: 'b1', seed: 5, territoryId: 't1', name: 'X', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces: { blue: types.map((t, i) => makeSquad(rng, 'blue', t, `Our ${i}`)), red: [makeSquad(rng, 'red', foe, 'Three')] }, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 12, links: ['west', 'east', 'north', 'south'].map((edge, i) => ({ edge, territoryId: `n${i}` })) }, { map });
  b.command('red', { type: 'delegate', on: false }); for (const s of b.soldiers) s.lookAt = 1e9; const us = b.squadsOf('blue'), v = us.map(q => b.vehicle(q.vehicleId)); us.forEach((q, i) => b._stand(q, 20, 20 + i * 14, 0)); b._stand(b.squadsOf('red')[0], 250, 186, 0); b.command('blue', { type: 'begin' });
  const said = []; return { b, us, v, map, said, go: (q, order, x, y) => b.command('blue', { type: 'order', squadIds: [q.id], order, x, y }), run: (seconds, each = () => {}) => { const t0 = b.time; while (b.time - t0 < seconds && b.phase === 'live') { b.step(); for (const e of b.drainEvents()) if (e.t === 'radio' && e.side === 'blue') said.push({ ...e, text: e.text.replace(/^[^:]*: /, '') }); if (each() === true) return b.time - t0; } return null; } };
}
const wall = (map, x0, x1, y0 = 0, y1 = 999) => { for (let x = x0; x < x1; x++) for (let y = Math.max(0, y0); y < Math.min(map.h, y1); y++) map.set(x, y, T.WALL); };
const street = (lo, hi, x0 = 90, x1 = 150) => map => { wall(map, x0, x1, 0, lo); wall(map, x0, x1, hi); };
const put = (v, x, y, h) => { v.x = x; v.y = y; v.heading = h; v.speed = 0; }, far = (v, x, y) => Math.hypot(v.x - x, v.y - y);
// How deep two hulls lie in each other, and a man in a hull.
const deep = (v, D, u, U) => { let m = 9; for (const a of [v.heading, v.heading + Math.PI / 2, u.heading, u.heading + Math.PI / 2]) { const c = Math.cos(a), s = Math.sin(a), r = (h, E) => (Math.abs(Math.cos(h - a)) * E.len + Math.abs(Math.sin(h - a)) * E.wid) / 2; m = Math.min(m, r(v.heading, D) + r(u.heading, U) - Math.abs((u.x - v.x) * c + (u.y - v.y) * s)); } return Math.max(0, m); };
const under = (m, v, D) => { const c = Math.cos(v.heading), s = Math.sin(v.heading), dx = m.x - v.x, dy = m.y - v.y; return Math.min(D.len / 2 - Math.abs(dx * c + dy * s), D.wid / 2 - Math.abs(dy * c - dx * s)); };

test('somebody who only drives past does not end the drive: he waits, and goes on to where he was sent', () => {
  for (const mine of ['truck', 'mrap', 'tank']) {
    const { b, us, v, go, run } = field([mine, 'ifv', 'ifv', 'ifv']); put(v[0], 60, Y, 0); [1, 2, 3].forEach(i => put(v[i], 110, Y - 2 - i * 9, Math.PI / 2)); go(us[0], 'move', 110, Y);
    let sent = false; run(60, () => { if (!sent && v[0].x > 90) { sent = true; for (const i of [1, 2, 3]) go(us[i], 'sneak', 110, Y + 60 - i * 9); } return sent && us[0].order.done; }); assert.ok(far(v[0], 110, Y) < 3, `${mine}: ${far(v[0], 110, Y).toFixed(1)} m short`);
  }
});
test('when somebody is parked on the place he stops beside it, close by, and says so in one calm line', () => {
  for (const mine of ['truck', 'ifv']) for (const h of [0, 1.57]) {
    const { us, v, go, run, said } = field([mine, 'tank']); put(v[0], 60, Y, 0); put(v[1], 110, Y, h); go(us[0], 'move', 110, Y); run(40); const d = far(v[0], 110, Y); assert.ok(us[0].order.done && !v[0].path); assert.ok(d < 10, `${mine}: ${d.toFixed(1)} m away`); assert.equal(deep(v[0], us[0].def.vehicle, v[1], us[1].def.vehicle), 0);
    const words = said.filter(e => /already|no room left/.test(e.text)); assert.equal(words.length, d > 6 ? 1 : 0, said.map(e => e.text).join(' / ')); assert.ok(words.every(e => e.tone === 'info')); assert.ok(!said.some(e => e.tone !== 'info'), 'nothing went wrong');
  }
});
test('who drives on tracks still pushes an empty car off the place he is sent to', () => {
  for (const [mine, car] of [['ifv', 'truck'], ['tank', 'mrap'], ['tank', 'ifv']]) for (const h of [0, 1.57]) {
    const { b, us, v, go, run, said } = field([mine, car]); put(v[0], 60, Y, 0); put(v[1], 110, Y, h); v[1].state = 'abandoned'; for (const id of us[1].soldierIds) Object.assign(b.soldier(id), { state: 'gone', crew: false });
    go(us[0], 'move', 110, Y); run(45); assert.ok(far(v[0], 110, Y) < 2.5, `${mine} to an empty ${car}: ${far(v[0], 110, Y).toFixed(1)} m short`); assert.ok(!said.some(e => /already|no room left/.test(e.text)));
  }
});
test('about an enemy vehicle on the place he does not say that they stop next to it', () => {
  let lines = 0; for (const seen of [true, false]) for (const h of [0, 0.6, 1, 1.57]) {
    const { b, us, v, go, run, said } = field(['tank'], () => {}, 'tank'), foe = b.squadsOf('red')[0], u = b.vehicle(foe.vehicleId); for (const w of [...v[0].weapons, ...u.weapons]) { w.mag = 0; w.ammo = 0; } put(v[0], 60, Y, 0); put(u, 110, Y, h); if (seen) b.visible.blue.add(u.id); go(us[0], 'move', 110, Y); run(45, () => { if (seen) b.visible.blue.add(u.id); });
    const d = far(v[0], 110, Y), words = said.map(e => e.text).join(' / '); assert.ok(us[0].order.done && !v[0].path); assert.ok(d < 12, `${d.toFixed(1)} m`); assert.ok(!said.some(e => /already|no room left/.test(e.text)), words); const n = said.filter(e => /any closer|way ends/.test(e.text)).length; assert.equal(n, d > 6 ? 1 : 0, `${d.toFixed(1)} m: ${words}`); lines += n;
  } assert.ok(lines > 0);
});

test('a vehicle that has to leave and cannot get out says so, and the list does not say that it is withdrawing', () => {
  const { b, us, v, run, said } = field(['mrap'], map => wall(map, 60, 62)); put(v[0], 100, Y, 0); us[0].broken = true; us[0].brokenAt = 0; b.orderRetreat(us[0], 'broken'); run(30); assert.equal(said.filter(e => /way out|cannot get out/.test(e.text)).length, 1, said.map(e => e.text).join(' / ')); assert.notEqual(us[0].order.type, 'retreat');
});
test('men who withdraw into a wall say it once, and the line in the list stays the same until they try again', () => {
  const { b, us, run, said, map } = field(['rifle']); b._stand(us[0], 100, Y, 0); b.command('blue', { type: 'withdraw' }); run(4); const x = Math.round(us[0].x); for (let i = x - 12; i <= x + 12; i++) for (let j = Y - 12; j <= Y + 12; j++) if (Math.max(Math.abs(i - x), Math.abs(j - Y)) === 12) map.set(i, j, T.WALL);
  const lines = []; run(12, () => { const l = squadLine(us[0]); if (lines.at(-1) !== l.text) lines.push(l.text); }); assert.equal(said.filter(e => /way out|cannot get out/.test(e.text)).length, 1, said.map(e => e.text).join(' / ')); assert.deepEqual(lines, ['Withdrawing', 'Cannot get out: the way is closed']); assert.equal(squadLine(us[0]).tone, 'warn');
});
test('smoke that cannot be brought close enough is not thrown somewhere else: he says so, keeps it, and stays', () => {
  const { us, v, run, go, said } = field(['tank'], map => wall(map, 90, 92)); put(v[0], 60, Y, 0); const left = v[0].smokes; assert.ok(left > 0); go(us[0], 'smoke', 170, Y); run(30); assert.equal(v[0].smokes, left); assert.equal(said.filter(e => e.tone === 'warn').length, 1); assert.match(said.find(e => e.tone === 'warn').text, /smoke/); assert.equal(us[0].order.done, true); assert.equal(us[0].order.type, 'hold');
  const ok = field(['tank']); put(ok.v[0], 60, Y, 0); ok.go(ok.us[0], 'smoke', 170, Y); ok.run(30); assert.equal(ok.v[0].smokes, left - 1); assert.ok(!ok.said.some(e => e.tone === 'warn'));
});
test('an order to another place that comes to nothing gets its own answer, also shortly after the last one', () => {
  const { us, v, run, go, said } = field(['ifv'], map => wall(map, 90, 92)); put(v[0], 70, Y, 0); go(us[0], 'move', 120, Y); assert.ok(run(40, () => us[0].order.done) !== null); go(us[0], 'move', 120, Y + 20); assert.ok(run(12, () => us[0].order.done) !== null); run(8);
  assert.equal(said.filter(e => /any closer|way ends|get the vehicle through|too narrow|no way through|cannot drive to/.test(e.text)).length, 2, said.map(e => e.text).join(' / '));
});
test('a team whose way is closed while it walks says so as well', () => {
  const { b, us, run, go, said, map } = field(['rifle']); b._stand(us[0], 60, Y, 0); go(us[0], 'move', 170, Y); run(8); const x = Math.round(us[0].x); for (let i = x - 10; i <= x + 10; i++) for (let j = Y - 10; j <= Y + 10; j++) if (Math.max(Math.abs(i - x), Math.abs(j - Y)) === 10) map.set(i, j, T.WALL);
  run(30); assert.equal(said.filter(e => /closed|any closer/.test(e.text)).length, 1, said.map(e => e.text).join(' / ')); assert.equal(us[0].order.done, true);
});
test('a team that finds its way filled by a parked vehicle of ours says so once, and the order ends', () => {
  for (const order of ['move', 'fast', 'sneak', 'defend']) for (const type of ['rifle', 'mg']) {
    const { b, us, v, run, go, said } = field([type, 'truck'], street(94, 97)); b._stand(us[0], 78, 95.5, 0); put(v[1], 110, 95.5, 0); go(us[0], order, 170, Y); const o = us[0].order, t = run(150, () => us[0].order !== o || us[0].settled); assert.ok(t !== null, `${type} ${order}: the order stays open`); run(20);
    assert.equal(said.filter(e => /any closer|closed/.test(e.text)).length, 1, `${type} ${order}: ${said.map(e => e.text).join(' / ')}`); assert.ok(!us[0].order.again || us[0].order.done);
  }
});

test('men of ours in a narrow street walk out of the way of a vehicle, nobody is run over or ends in a wall, and they go back to their places', () => {
  for (const mine of ['truck', 'mrap', 'ifv']) {
    const doors = map => { street(94, 97)(map); for (const x of [100, 112, 124, 136]) map.set(x, 93, T.ROAD); }, { b, us, v, run, go } = field([mine, 'rifle'], doors), men = us[1].soldierIds.map(id => b.soldier(id)), D = us[0].def.vehicle; b._stand(us[1], 118, 95.5, 0); put(v[0], 70, 95.5, 0);
    men.forEach((m, i) => { m.x = 104.5 + i * 4; m.y = i % 2 ? 96.86 : 94.14; m.goal = { x: m.x, y: m.y }; m.path = null; }); run(1); const home = men.map(m => ({ x: m.x, y: m.y })); go(us[0], 'move', 175, 95.5);
    let worst = 0, still = 0, longest = 0; const t = run(80, () => { for (const m of men) { worst = Math.max(worst, under(m, v[0], D)); assert.ok(b.map.walkable(m.x, m.y), 'in a wall'); } still = v[0].path && Math.abs(v[0].speed) < 0.2 && v[0].x > 80 ? still + 0.1 : 0; longest = Math.max(longest, still); return v[0].x > 160; });
    assert.ok(t !== null && t < 45, `${mine}: ${t === null ? 'never got through' : t.toFixed(0) + ' s'}`); assert.ok(longest < 8, `${mine} stood for ${longest.toFixed(1)} s`); assert.ok(worst < 1, `${mine}: ${worst.toFixed(2)} m under the hull`);
    run(25); men.forEach((m, i) => assert.ok(m.state === 'ok' && far(m, home[i].x, home[i].y) < 1.2, `${mine}: man ${i} is ${far(m, home[i].x, home[i].y).toFixed(1)} m from his place`));
  }
});
test('a man with a wall behind him steps to the other side when it is free, and one who is hit is dragged there', () => {
  for (const state of ['ok', 'down']) {
    const { b, us, v, run, go } = field(['mrap', 'rifle'], map => wall(map, 60, 180, 97)), m = b.soldier(us[1].soldierIds[0]); b._stand(us[1], 30, 170, 0); put(v[0], 70, 95.5, 0); m.x = 100; m.y = state === 'ok' ? 96.9 : 96.93; m.goal = { x: m.x, y: m.y }; m.path = null; m.state = state; if (state === 'down') m.health = 20;
    go(us[0], 'move', 150, 95.5); const t = run(40, () => v[0].x > 130); assert.ok(t !== null && t < 22, `${state}: ${t}`); assert.ok(b.map.walkable(m.x, m.y));
  }
});
test('pinned men in a street that is hardly wider than the hull are dragged to one side, and do not crawl back in front of it', () => {
  for (const [mine, dy] of [['ifv', 0], ['ifv', 0.35], ['mrap', -0.4], ['truck', 0.4]]) {
    const { b, us, v, run, go } = field([mine, 'rifle', 'rifle'], street(94, 98, 90, 131)), men = [...us[1].soldierIds, ...us[2].soldierIds].map(id => b.soldier(id)); put(v[0], 78, Y + dy, 0); men.forEach((m, i) => { m.x = 98 + i * 2.6; m.y = [94.4, Y, 97.6, 96.4, 95.2][i % 5]; m.goal = { x: m.x, y: m.y }; m.path = null; m.up = 0; }); for (const q of us.slice(1)) q.settled = true;
    go(us[0], 'move', 145, Y); let worst = 0; const t = run(90, () => { for (const m of men) { m.suppression = 95; assert.ok(b.map.walkable(m.x, m.y), 'in a wall'); worst = Math.max(worst, under(m, v[0], us[0].def.vehicle)); } return v[0].x > 135; }); assert.ok(t !== null && t < 32, `${mine} ${dy}: ${t === null ? 'never got through' : t.toFixed(0) + ' s'}`); assert.ok(worst < 1, `${mine}: ${worst.toFixed(2)} m under the hull`);
  }
});
test('a wounded man who lies beside a hull is not dragged through under it', () => {
  const { b, us, v, run, go } = field(['tank', 'truck', 'rifle'], map => wall(map, 60, 180, 98)), m = b.soldier(us[2].soldierIds[0]); b._stand(us[2], 30, 170, 0); put(v[0], 100, Y, 0); put(v[1], 108.2, Y, 1.57); m.state = 'down'; m.health = 20; m.x = 100.6; m.y = 97.9; m.goal = { x: m.x, y: m.y }; m.path = null; let worst = 0;
  go(us[0], 'move', 150, Y); run(12, () => { worst = Math.max(worst, under(m, v[0], us[0].def.vehicle)); }); assert.ok(worst < 0.5, `${worst.toFixed(2)} m under the hull`);
});
test('under fire he does not come back to a place that is worse than the one he has now', () => {
  const { b, us, v, run, go } = field(['mrap', 'rifle'], map => { street(94, 98)(map); map.set(112, 93, T.SANDBAG); map.set(112, 94, T.ROAD); }), m = b.soldier(us[1].soldierIds[0]); b._stand(us[1], 30, 170, 0); m.x = 112.5; m.y = 94.5; m.goal = { x: 112.5, y: 94.5 }; m.path = null; us[1].settled = true; put(v[0], 80, 96, 0); go(us[0], 'move', 175, 96);
  run(40, () => { m.suppression = Math.max(m.suppression, 20); return v[0].x > 165; }); const x = m.x, y = m.y; run(6, () => { m.suppression = Math.max(m.suppression, 20); }); assert.ok(b.map.cover(m.x, m.y, us[1].threat.x, us[1].threat.y) >= b.map.cover(112.5, 94.5, us[1].threat.x, us[1].threat.y) || far(m, x, y) < 1);
});

test('two vehicles that want through one street from both sides both get through, and never into each other', () => {
  for (const [one, two] of [['truck', 'mrap'], ['ifv', 'ifv'], ['tank', 'truck']]) for (const wide of [6, 8, 10]) {
    const { b, us, v, run, go, said } = field([one, two], street(Y - wide / 2, Y + wide / 2)), end = [null, null]; put(v[0], 70, Y, 0); put(v[1], 170, Y, Math.PI); go(us[0], 'move', 175, Y); go(us[1], 'move', 65, Y); let worst = 0;
    run(110, () => { worst = Math.max(worst, deep(v[0], us[0].def.vehicle, v[1], us[1].def.vehicle)); if (v[0].x > 153) end[0] ??= b.time; if (v[1].x < 87) end[1] ??= b.time; return end[0] !== null && end[1] !== null; });
    assert.ok(end[0] !== null && end[1] !== null, `${one} and ${two}, ${wide} m: ${v[0].x.toFixed(0)} and ${v[1].x.toFixed(0)}, ${said.map(e => e.text).join(' / ')}`); assert.ok(worst < 0.05, `${one} and ${two}, ${wide} m: ${worst.toFixed(2)} m in each other`);
  }
});
test('who makes room lets the whole column past before he goes on', () => {
  const { b, us, v, run, go } = field(['mrap', 'mrap', 'truck'], street(93, 99)), end = [null, null, null]; put(v[0], 76, Y, 0); put(v[1], 65, Y, 0); put(v[2], 164, Y, Math.PI); go(us[0], 'move', 184, Y - 14); go(us[1], 'move', 172, Y + 14); go(us[2], 'move', 60, Y - 14);
  run(120, () => { v.forEach((k, i) => { if (i < 2 ? k.x > 153 : k.x < 87) end[i] ??= b.time; }); return end.every(e => e !== null); }); assert.ok(end.every(e => e !== null), end.join());
});
test('when the place where he stands aside turns out to be no good he does not wait there for a minute', () => { // three against three through a village
  const i = 9002, rng = new RNG(i * 19 + 5), spec = makeSpec({ kind: 'village', seed: 3000 + i, attacker: 'blue', size: 'small' }); spec.forces = { blue: ['technical', 'mrap', 'truck', 'ifv', 'tank', 'mrap'].map((t, k) => makeSquad(rng, 'blue', t, `Our ${k}`)), red: [makeSquad(rng, 'red', 'regular', 'Two 1')] };
  const b = new Battle(spec); b.command('red', { type: 'delegate', on: false }); b.command('blue', { type: 'begin' }); for (const m of b.soldiers) m.lookAt = 1e9; b._stand(b.squadsOf('red')[0], 4, 4, 0); const us = b.squadsOf('blue'), v = us.map(q => b.vehicle(q.vehicleId)), home = { x: v[0].x, y: v[0].y };
  const g = b.map.objectives.map(o => findPath(b.map, home.x, home.y, o.x, o.y, { mode: 'veh', width: 3.6 })).filter(Boolean).sort((p, q) => q.length - p.length)[0].at(-1); us.slice(3).forEach(q => b._stand(q, g.x, g.y, Math.PI)); const send = (l, p) => b.command('blue', { type: 'order', order: 'move', squadIds: l.map(q => q.id), x: p.x, y: p.y }); send(us.slice(0, 3), g); send(us.slice(3), home);
  while (b.time < 130 && us.some(q => !q.order.done)) b.step(); v.forEach((k, n) => { const p = n < 3 ? g : home; assert.ok(far(k, p.x, p.y) < 34, `${us[n].type}: ${far(k, p.x, p.y).toFixed(0)} m short`); });
});
test('who loses a track while he makes room ends his order, and the next team is not held up by it', () => {
  const { b, us, v, run, go } = field(['tank', 'tank'], street(94, 99)); put(v[0], 76, 96.5, 0); put(v[1], 164, 96.5, Math.PI); go(us[0], 'move', 190, 96.5); go(us[1], 'move', 50, 96.5); let k = -1; run(60, () => (k = v.findIndex(z => z.give && Math.abs(z.speed) > 1)) >= 0); assert.ok(k >= 0, 'nobody made room');
  for (let n = 0; n < 400 && v[k].state === 'ok'; n++) { v[k].hp = v[k].maxHp; hitVehicle(b, v[k], 'rpg', { x: 97, y: 30, side: 'red', weapon: 'rpg', squadId: null, shooterId: null }, { pen: 60, dmg: 1 }); } assert.equal(v[k].state, 'immobile'); run(3); assert.equal(us[k].order.done, true); assert.equal(v[k].give, null);
});
test('who has to fire at a place and makes room on the way there stops as soon as he can see it, and does not drive on to it', () => {
  const carve = (map, x0, x1, y0, y1, t) => { for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) map.set(x, y, t); }, land = map => { wall(map, 0, map.w); for (const [x0, x1, y0, y1] of [[5, 30, 10, 50], [225, 252, 150, 190], [40, 204, 94, 99], [100, 112, 70, 94], [40, 96, 60, 93], [196, 204, 40, 99], [60, 204, 40, 48], [60, 68, 48, 60]]) carve(map, x0, x1, y0, y1, T.ROAD); carve(map, 96, 100, 70, 93, T.WATER); };
  for (const [mine, x] of [['ifv', 145], ['tank', 150]]) { const { us, v, run, go, b } = field([mine, 'truck'], land); put(v[0], 75, 96.5, 0); put(v[1], x, 96.5, Math.PI); go(us[0], 'fire', 60, 80); go(us[1], 'move', 45, 96.5); let gave = false, near = 99; run(150, () => { gave ||= !!v[0].give; near = Math.min(near, far(v[0], 60, 80)); return b.time > 60 && !v[0].path && !v[0].give; }); assert.ok(gave, 'he never made room'); assert.ok(!v[0].path && !v[0].give); assert.ok(near > 20, `${mine}: ${near.toFixed(0)} m from what he fires at`); }
});
test('a column on real maps: hulls stay out of each other, and everybody arrives', () => {
  for (const [kind, seed] of [['urban', 3204], ['village', 3205], ['industrial', 3202]]) {
    const rng = new RNG(seed), spec = makeSpec({ kind, seed, attacker: 'blue', size: 'small' }); spec.forces = { blue: ['truck', 'mrap', 'ifv', 'truck', 'tank'].map((t, k) => makeSquad(rng, 'blue', t, `Our ${k}`)), red: [makeSquad(rng, 'red', 'regular', 'Two 1')] };
    const b = new Battle(spec); b.command('red', { type: 'delegate', on: false }); b.command('blue', { type: 'begin' }); for (const m of b.soldiers) m.lookAt = 1e9; b._stand(b.squadsOf('red')[0], 4, 4, 0); const us = b.squadsOf('blue'), v = us.map(q => b.vehicle(q.vehicleId));
    const way = b.map.objectives.map(o => findPath(b.map, v[0].x, v[0].y, o.x, o.y, { mode: 'veh', width: 3.6 })).filter(Boolean).sort((p, q) => q.length - p.length)[0], g = way.at(-1); b.command('blue', { type: 'order', order: 'fast', squadIds: us.map(q => q.id), x: g.x, y: g.y }); let worst = 0;
    while (b.time < 110 && us.some(q => !q.order.done)) { b.step(); for (let i = 0; i < v.length; i++) for (let j = i + 1; j < v.length; j++) worst = Math.max(worst, deep(v[i], us[i].def.vehicle, v[j], us[j].def.vehicle)); }
    assert.ok(worst < 0.05, `${kind}: ${worst.toFixed(2)} m`); for (const [i, k] of v.entries()) assert.ok(far(k, g.x, g.y) < 34, `${kind} ${us[i].type}: ${far(k, g.x, g.y).toFixed(0)} m short`);
  }
});
test('a vehicle whose tail hangs over a wall gets off it, but never drives through it', () => {
  for (const mine of ['mrap', 'ifv', 'tank']) {
    const { b, us, v, run, go } = field([mine], map => wall(map, 60, 180, 80, 81)), k = v[0], D = us[0].def.vehicle; put(k, 100, 81.6 + D.len / 2 - 1.5, Math.PI / 2); k.evade = { x: 100, y: 150, until: b.time + 4.5 }; run(6, () => { assert.ok(b.map.drivable(k.x, k.y), `${mine} in the wall at ${k.y.toFixed(1)}`); }); assert.ok(k.y > 81, `${mine} is behind the wall`);
    go(us[0], 'move', 130, 110); assert.ok(run(30, () => far(k, 130, 110) < 5) !== null, `${mine} hangs on the wall`);
  }
});
test('two hulls that lie in each other come apart, whichever of them drives', () => {
  for (const [dx, dy, h] of [[3, 1, 0], [-3, 1.2, 0.3], [1, 2, 1.5], [0, 2, 0], [4, 0.5, 2.8]]) for (const first of [0, 1]) {
    const { us, v, run, go } = field(['ifv', 'truck']); put(v[0], 100, Y, 0); put(v[1], 100 + dx, Y + dy, h); const D = us.map(q => q.def.vehicle); assert.ok(deep(v[0], D[0], v[1], D[1]) > 0.2); go(us[first], 'move', 150, Y - 30); const t = run(40, () => far(v[first], 150, Y - 30) < 6); assert.ok(t !== null, `${dx},${dy} ${first}: ${far(v[first], 150, Y - 30).toFixed(0)} m short`); assert.equal(deep(v[0], D[0], v[1], D[1]), 0);
  }
});

test('wayOut finds the nearest place that will do, round what may not be crossed, and nothing beyond its limit', () => {
  const { map } = field(['mrap'], m => wall(m, 100, 101, 80, 110)), way = wayOut(map, 98.5, 95.5, x => x > 101, { max: 60 }), end = way.at(-1); assert.ok(end.x > 101 && (end.y < 80 || end.y >= 110), JSON.stringify(end)); assert.equal(wayOut(map, 98.5, 95.5, x => x > 101, { max: 10 }), null);
  const round = wayOut(map, 50.5, 50.5, x => x > 54, { avoid: (x, y) => (x > 52 && x < 53 && y > 45 && y < 56 ? FAR : 0), max: 40 }); assert.ok(round.length > 1 && round.at(-1).x > 54); assert.deepEqual(wayOut(map, 50.5, 50.5, () => true, {}), [{ x: 50.5, y: 50.5 }]);
});
