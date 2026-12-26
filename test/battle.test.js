// The battle simulation: rules, fire, nerves, vehicles and determinism.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { T } from '../src/data/tiles.js';
import { UNIT_TYPES, SUPPORT } from '../src/data/units.js';
import { MAX_FIELDED } from '../src/core/constants.js';
import { makeSquad, RNG } from '../src/world/roster.js';
import { explode, hitVehicle, hitChance, addSmoke } from '../src/tactical/combat.js';
import { suppress, describeCause, onField } from '../src/tactical/morale.js';

const BLUE = ['rifle', 'rifle', 'assault', 'mg', 'engineer', 'at', 'mortar', 'command', 'ifv', 'tank'];
const RED = ['regular', 'regular', 'militia', 'militia', 'mg', 'rpg', 'sniper', 'mortar', 'technical', 'ifv'];

function makeSpec(blue, red, o = {}) {
  const rng = new RNG(o.seed ?? 5);
  return {
    id: 'b1', seed: o.seed ?? 5, territoryId: 't1', name: 'Karford', kind: o.kind || 'village', biome: 'temperate', attacker: o.attacker || 'blue', entry: { blue: 'west', red: 'east' },
    forces: { blue: blue.map((t, i) => makeSquad(rng, 'blue', t, `Viper ${i + 1}`)), red: red.map((t, i) => makeSquad(rng, 'red', t, `Boar ${i + 1}`)) },
    supportPoints: { blue: 200, red: 0 }, supply: { blue: 1, red: 1, ...(o.supply || {}) }, hour: 12, links: [{ edge: 'west', territoryId: 't0' }, { edge: 'east', territoryId: 't2' }],
  };
}
// A flat field, with whatever the test puts on it.
function field(build) {
  const m = new BattleMap();
  m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 }, north: { x: 66, y: 0, w: 124, h: 34 }, south: { x: 66, y: 158, w: 124, h: 34 } };
  m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = [{ id: 'o1', name: 'the church', x: 128, y: 96, r: 10 }];
  if (build) build(m); m.dirty.length = 0; return m;
}
const house = (m, x0, y0, w, h) => {
  const id = m.buildings.length; m.buildings.push({ id, x: x0, y: y0, w, h, name: id ? null : 'the mill', floors: 1, roof: 1 });
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { m.set(x, y, x === x0 || y === y0 || x === x0 + w - 1 || y === y0 + h - 1 ? T.WALL : T.FLOOR); m.building[m.idx(x, y)] = id; }
};
// A battle without commanders, so that only the test gives orders.
function quiet(blue, red, { map = field(), begin = true, ...o } = {}) {
  const b = new Battle(makeSpec(blue, red, o), { map }); b.command('red', { type: 'delegate', on: false });
  // A defender digs in around his objectives. These tests want both sides at their own edge of an empty field.
  const D = b.sides[b.defender]; D.zone = map.zones[D.edge]; b._deploy(b.defender); for (const sq of b.squads) { sq.order.type = 'hold'; sq.order.done = true; }
  if (begin) b.command('blue', { type: 'begin' }); return b;
}
const run = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); if (each) each(); } };
const alive = (b, sq) => sq.soldierIds.map(id => b.soldier(id)).filter(onField);
const order = (b, sq, type, x, y, extra = {}) => b.command(sq.side, { type: 'order', squadIds: [sq.id], order: type, x, y, ...extra });
const place = (b, sq, x, y, facing = 0) => b._stand(sq, x, y, facing);
const ceasefire = b => { for (const s of [...b.soldiers, ...b.vehicles]) s.lookAt = 1e9; }; // for tests that are not about shooting
const events = b => b.drainEvents();
const finite = o => Object.values(o).every(v => typeof v !== 'number' || Number.isFinite(v));
const digest = b => JSON.stringify([b.tick, b.phase, b.rng.s, b.soldiers.map(s => [s.id, s.x, s.y, s.state, s.health, s.suppression, s.morale]), b.vehicles.map(v => [v.x, v.y, v.heading, v.hp, v.state]), b.stats, b.objectives.map(o => [o.owner, o.progress]), b.result && [b.result.winner, b.result.reason]]);

test('starts in the deploy phase with everybody on open ground inside his own zone', () => {
  for (const kind of ['village', 'urban', 'industrial', 'farmland', 'airfield']) {
    const b = new Battle(makeSpec(BLUE, RED, { kind, seed: 11 }));
    assert.equal(b.phase, 'deploy'); assert.equal(b.squads.length, 20);
    for (const s of b.soldiers) if (!s.crew) assert.ok(b.map.walkable(s.x, s.y), `${kind}: ${s.x},${s.y} is ${b.map.def(s.x, s.y).name}`);
    for (const sq of b.squads) { const zone = b.sides[sq.side].zone, z = b._within(zone, sq.x, sq.y) || zone; assert.ok(sq.x >= z.x - 6 && sq.x <= z.x + z.w + 6 && sq.y >= z.y - 6 && sq.y <= z.y + z.h + 6, `${kind}: ${sq.type} at ${sq.x},${sq.y}`); }
    for (const v of b.vehicles) for (const u of b.vehicles) if (u !== v) assert.ok(Math.hypot(u.x - v.x, u.y - v.y) > 4, 'vehicles parked on each other');
    const t = b.time; b.step(); assert.equal(b.time, t, 'nothing moves before the battle begins');
  }
});

test('deploy accepts places inside the zone only, and only before the battle', () => {
  const b = quiet(['rifle', 'tank'], ['regular'], { begin: false }), [sq, tank] = b.squads;
  assert.deepEqual(b.command('blue', { type: 'deploy', squadId: sq.id, x: 9, y: 70 }), { ok: true });
  assert.ok(Math.hypot(sq.x - 9, sq.y - 70) < 6);
  assert.match(b.command('blue', { type: 'deploy', squadId: sq.id, x: 120, y: 70 }).reason, /own edge/); assert.match(b.command('red', { type: 'deploy', squadId: b.squads[2].id, x: 30, y: 70 }).reason, /too close to where the enemy comes in/i);
  assert.equal(b.command('blue', { type: 'deploy', squadId: b.squads[2].id, x: 20, y: 70 }).ok, false, 'not your squad');
  assert.ok(b.command('blue', { type: 'deploy', squadId: tank.id, x: 12, y: 110 }).ok); assert.ok(Math.hypot(tank.x - 12, tank.y - 110) < 3);
  b.command('blue', { type: 'begin' });
  assert.equal(b.command('blue', { type: 'deploy', squadId: sq.id, x: 9, y: 80 }).ok, false);
});

test('bad commands are refused with a reason and are not logged', () => {
  const b = quiet(['rifle'], ['regular']), n = b.log.length;
  for (const cmd of [null, {}, { type: 'order', squadIds: ['nope'], order: 'move', x: 1, y: 1 }, { type: 'order', squadIds: [b.squads[0].id], order: 'dance', x: 1, y: 1 }, { type: 'order', squadIds: [b.squads[0].id], order: 'move' }, { type: 'support', kind: 'nuke', x: 1, y: 1 }, { type: 'support', kind: 'smoke', x: NaN, y: 1 }, { type: 'go', code: 'A' }, { type: 'begin' }]) {
    const r = b.command('blue', cmd); assert.equal(r.ok, false, JSON.stringify(cmd)); assert.ok(r.reason.length > 3);
  }
  assert.equal(b.command('blue', { type: 'order', squadIds: [b.squads[1].id], order: 'move', x: 5, y: 5 }).ok, false, 'cannot order the enemy');
  assert.equal(b.log.length, n);
});

test('a squad walks where it is told, spreads out and does not stack', () => {
  const b = quiet(['rifle'], ['regular'], { map: field(m => house(m, 60, 80, 20, 30)) }), sq = b.squads[0]; place(b, sq, 30, 96); ceasefire(b);
  assert.ok(order(b, sq, 'move', 110, 96).ok); assert.ok(sq.order.path.length >= 2, 'the plan goes round the house');
  run(b, 90, () => { for (const s of alive(b, sq)) assert.ok(b.map.walkable(s.x, s.y)); });
  assert.ok(Math.hypot(sq.x - 110, sq.y - 96) < 8, `ended at ${sq.x},${sq.y}`); assert.equal(sq.order.type, 'hold');
  const men = alive(b, sq); for (const p of men) for (const q of men) if (p !== q) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 0.6);
});

test('running is faster and more tiring than walking, sneaking is slow', () => {
  const far = {}, tired = {};
  for (const type of ['move', 'fast', 'sneak']) { const b = quiet(['rifle'], ['regular']), sq = b.squads[0]; place(b, sq, 20, 96); order(b, sq, type, 140, 96); run(b, 15); far[type] = sq.x - 20; tired[type] = sq.fatigue; if (type === 'sneak') assert.ok(alive(b, sq).every(s => s.stance === 'prone')); }
  assert.ok(far.fast > far.move * 1.5, JSON.stringify(far)); assert.ok(far.sneak < far.move * 0.45); assert.ok(tired.fast > tired.move + 10);
});

test('orders queue, and go-code orders wait for go', () => {
  const b = quiet(['rifle', 'rifle'], ['regular']), [p, q] = b.squads; place(b, p, 20, 80); place(b, q, 20, 110);
  order(b, p, 'move', 45, 80); order(b, p, 'move', 45, 110, { queue: true }); order(b, q, 'fast', 60, 110, { goCode: 'A' });
  assert.equal(p.queue.length, 1); assert.equal(q.waiting, true);
  run(b, 12); assert.ok(q.x < 30, 'waits'); assert.equal(q.status.key, 'waiting');
  assert.ok(b.command('blue', { type: 'go', code: 'A' }).ok); run(b, 35);
  assert.ok(Math.hypot(q.x - 60, q.y - 110) < 8); assert.ok(Math.hypot(p.x - 45, p.y - 110) < 10, `queued leg reached ${p.x},${p.y}`);
  order(b, p, 'move', 90, 110); run(b, 3); b.command('blue', { type: 'cancel', squadIds: [p.id] }); const x = p.x; run(b, 4); assert.ok(Math.abs(p.x - x) < 2.5, 'cancel stops them');
});

test('walls stop the line of fire and the bullets', () => {
  const b = quiet(['rifle'], ['regular'], { map: field(m => { for (let y = 60; y < 132; y++) m.set(100, y, T.WALL); }) }), [p, q] = b.squads;
  place(b, p, 80, 96, 0); place(b, q, 120, 96, Math.PI); run(b, 40);
  assert.equal(b.stats.blue.shots + b.stats.red.shots, 0); assert.equal(alive(b, q).length, 5);
  order(b, p, 'fire', 100.5, 96.5); run(b, 12); // shooting at the wall itself: it stops everything
  assert.ok(b.stats.blue.shots > 10); assert.equal(alive(b, q).length, 5); assert.ok(alive(b, q).every(s => s.health === 100));
  assert.ok(b.map.hp[b.map.idx(100, 96)] !== -1 || [95, 96, 97].some(y => b.map.hp[b.map.idx(100, y)] !== -1), 'the wall is chipped');
});

test('hit chance falls with distance, cover, stance and a shaking hand', () => {
  const b = quiet(['rifle'], ['regular'], { map: field(m => { for (let y = 80; y < 112; y++) m.set(119, y, T.SANDBAG); }) }), sh = b.soldier(b.squads[0].soldierIds[0]), e = b.soldier(b.squads[1].soldierIds[0]);
  Object.assign(sh, { x: 60, y: 60, stance: 'crouch', suppression: 0, moving: false }); Object.assign(e, { x: 100, y: 60, stance: 'stand', moving: false });
  const base = hitChance(b, sh, 'carbine', e); assert.ok(base > 0.015 && base < 0.5); // one round of a burst, at a man who does not want to be hit
  e.x = 160; assert.ok(hitChance(b, sh, 'carbine', e) < base); e.x = 100;
  e.stance = 'prone'; assert.ok(hitChance(b, sh, 'carbine', e) < base * 0.6); e.stance = 'stand';
  sh.suppression = 80; assert.ok(hitChance(b, sh, 'carbine', e) < base * 0.5); sh.suppression = 0;
  Object.assign(sh, { x: 80, y: 96 }); Object.assign(e, { x: 120.5, y: 96 }); assert.ok(hitChance(b, sh, 'carbine', e) < base * 0.4, 'sandbags help');
});

test('a machine gun pins men, tells them why, and they recover when it stops', () => {
  const b = quiet(['mg'], ['regular']), [mg, sq] = b.squads; place(b, mg, 80, 96); place(b, sq, 150, 96, Math.PI);
  const cause = { x: 128, y: 96, weapon: 'gpmg', squadId: mg.id };
  for (let i = 0; i < 12; i++) for (const s of alive(b, sq)) suppress(b, s, 14, cause);
  ceasefire(b);
  run(b, 1); assert.equal(sq.status.key, 'pinned', JSON.stringify(sq.status)); assert.match(sq.status.text, /^Pinned: machine gun, from the church$/);
  assert.equal(describeCause(b, sq), 'machine gun, from the church'); assert.ok(alive(b, sq).every(s => s.stance === 'prone' && !s.moving));
  assert.ok(events(b).some(e => e.t === 'radio' && e.side === 'red' && e.tone === 'warn' && /church/.test(e.text)));
  const before = sq.morale; run(b, 15); assert.notEqual(sq.status.key, 'pinned'); assert.ok(sq.suppression < 15); assert.ok(before < UNIT_TYPES.regular.morale + 14);
});

test('machine gun fire suppresses in a real fight', () => {
  let peak = 0; for (let seed = 1; seed <= 4; seed++) {
    const b = quiet(['mg'], ['militia'], { seed }), [mg, sq] = b.squads; place(b, mg, 90, 96); place(b, sq, 140, 96, Math.PI);
    run(b, 40, () => { peak = Math.max(peak, sq.suppression); });
  }
  assert.ok(peak > 55, `peak suppression ${peak}`);
});

test('a broken team runs for its own edge and can rally or leave', () => {
  const b = quiet(['rifle', 'rifle'], ['regular']), sq = b.squads[0]; place(b, sq, 90, 96); place(b, b.squads[1], 20, 60);
  for (const s of alive(b, sq)) s.morale = 5; b.soldier(sq.soldierIds[1]).health = 60; run(b, 1);
  assert.equal(sq.status.key, 'broken'); assert.match(sq.status.text, /^Broken: /); assert.equal(sq.order.type, 'retreat');
  assert.equal(order(b, sq, 'move', 120, 96).ok, false, 'does not listen'); const x = sq.x; run(b, 5); assert.ok(sq.x < x - 8, 'runs west');
  run(b, 90); assert.ok(!sq.broken || !sq.active); if (sq.active) assert.notEqual(sq.status.key, 'broken');
});

test('shaken teams delay or refuse to go forward, and say why', () => {
  let refused = 0, delayed = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const b = quiet(['rifle'], ['regular'], { seed }), sq = b.squads[0]; place(b, sq, 60, 96); place(b, b.squads[1], 240, 60, Math.PI); ceasefire(b);
    for (const s of alive(b, sq)) s.morale = 27; b.sides.blue.contacts.push({ id: 'x1', side: 'blue', kind: 'mg', count: 3, x: 130, y: 96, error: 5, confidence: 0.9, firstSeen: 0, lastSeen: 0, visible: false, heard: false, sourceSquadId: sq.id, _truth: { squadId: null }, _q: 0.5, _kq: 0.5, _clear: 0 });
    run(b, 1.5); order(b, sq, 'move', 125, 96); if (sq.refuseUntil > b.time) { refused++; run(b, 1); assert.equal(sq.status.key, 'refusing'); assert.match(sq.status.text, /^Refusing: .+/); } else if (sq.delayUntil > b.time) delayed++;
  }
  assert.ok(refused > 0 && delayed > 0, `refused ${refused}, delayed ${delayed}`);
});

test('isolated broken men near the enemy give up', () => {
  let n = 0; for (let seed = 1; seed <= 8 && !n; seed++) {
    const b = quiet(['rifle'], ['militia', 'militia'], { seed }), [p, q, far] = b.squads; place(b, p, 120, 96); place(b, q, 128, 96, Math.PI); place(b, far, 250, 60);
    ceasefire(b); for (const s of alive(b, q)) { s.morale = 1; s.fatigue = 95; } run(b, 12, () => { for (const s of alive(b, q)) s.morale = Math.min(s.morale, 3); }); n += b.stats.red.captured;
  }
  assert.ok(n > 0, 'nobody surrendered');
});

test('rockets beat a vehicle from the side, rifles do not', () => {
  const b = quiet(['tank'], ['regular']), v = b.vehicles[0]; place(b, b.squads[0], 100, 96, 0); const side = { x: 100, y: 60, side: 'red', squadId: b.squads[1].id, shooterId: b.squads[1].soldierIds[0] };
  for (let i = 0; i < 400; i++) hitVehicle(b, v, 'rifle', { ...side, weapon: 'rifle' });
  assert.equal(v.hp, v.maxHp); assert.equal(v.state, 'ok');
  let front = 0, flank = 0; const N = 40;
  for (let seed = 1; seed <= N; seed++) {
    for (const from of ['front', 'side']) {
      const k = quiet(['tank'], ['rpg'], { seed }), t = k.vehicles[0]; place(k, k.squads[0], 100, 96, 0);
      const cause = { x: from === 'front' ? 160 : 100, y: from === 'front' ? 96 : 60, weapon: 'rpg', side: 'red', squadId: k.squads[1].id, shooterId: k.squads[1].soldierIds[0] };
      for (let i = 0; i < 4 && t.state !== 'destroyed'; i++) hitVehicle(k, t, 'rpg', cause); if (t.state === 'destroyed') from === 'front' ? front++ : flank++;
    }
  }
  assert.equal(front, 0, 'the front plate holds'); assert.ok(flank > N * 0.8, `side kills ${flank}/${N}`);
});

test('a rocket team ambushes a vehicle in a real fight, and the wreck stays on the map', () => {
  let wrecks = 0; for (let seed = 1; seed <= 10; seed++) {
    const b = quiet(['mrap'], ['rpg'], { seed }), [m, r] = b.squads, v = b.vehicles[0]; place(b, r, 110, 125, -Math.PI / 2); place(b, m, 40, 96, 0); order(b, r, 'ambush', 110, 125); order(b, m, 'move', 180, 96); run(b, 60);
    if (v.state !== 'destroyed') continue; wrecks++;
    assert.ok([...b.map.tiles].includes(T.WRECK)); assert.ok(events(b).some(e => e.t === 'wreck' && e.vehicleId === v.id)); assert.equal(b.stats.blue.vehiclesLost, 1);
    for (const s of b.soldiers) if (onField(s)) { assert.equal(s.crew, false); assert.ok(b.map.walkable(s.x, s.y)); }
  }
  assert.ok(wrecks >= 4, `${wrecks} of 10`);
});

test('reactive armour takes the first rocket only', () => {
  const spec = makeSpec(['ifv'], ['rpg']); spec.forces.blue[0].kits = ['reactive']; const b = new Battle(spec, { map: field() }), v = b.vehicles[0], c = { x: v.x, y: v.y - 40, weapon: 'rpg', side: 'red', squadId: b.squads[1].id };
  assert.equal(v.reactive, true); assert.equal(hitVehicle(b, v, 'rpg', c), 'reactive'); assert.equal(v.hp, v.maxHp); assert.equal(v.reactive, false); assert.notEqual(hitVehicle(b, v, 'rpg', c), 'reactive');
});

test('blasts hurt everyone, walls shield, and they change the ground', () => {
  const b = quiet(['rifle'], ['regular'], { map: field(m => { for (let y = 86; y < 107; y++) m.set(104, y, T.WALL); }) }), [p, q] = b.squads, a = b.soldier(p.soldierIds[0]), c = b.soldier(q.soldierIds[0]);
  for (const s of b.soldiers) { s.x = 20; s.y = 100; } Object.assign(a, { x: 100, y: 93.5, stance: 'stand' }); Object.assign(c, { x: 106.5, y: 96, stance: 'stand' });
  explode(b, { x: 100, y: 96, r: 5, dmg: 150, pen: 10, supp: 40, kind: 'frag', side: 'blue', shooterId: p.soldierIds[1] });
  assert.ok(a.health < 100, 'our own man is hit'); assert.equal(c.health, 100, 'the wall shields him');
  explode(b, { x: 103.2, y: 96, r: 8, dmg: 220, pen: 100, supp: 40, kind: 'he', side: 'blue', shooterId: null });
  assert.notEqual(b.map.tile(104, 96), T.WALL); assert.ok([...b.map.tiles].includes(T.CRATER)); assert.ok(events(b).some(e => e.t === 'tile'));
});

test('smoke blocks sight, drifts and disappears', () => {
  const b = quiet(['rifle'], ['regular']); addSmoke(b, 120, 96, 6.5, 30); run(b, 6); assert.ok(b.map.los(100, 96, 140, 96) < 0.05); run(b, 32); assert.ok(b.map.los(100, 96, 140, 96) > 0.95); assert.ok(b.map.smoke.every(v => v === 0));
});

test('smoke orders: throw it, and say so when there is none', () => {
  const b = quiet(['rifle'], ['regular']), sq = b.squads[0]; place(b, sq, 90, 96); order(b, sq, 'smoke', 112, 96); run(b, 8); assert.ok(b.map.los(95, 96, 135, 96) < 0.3); assert.ok(alive(b, sq).reduce((n, s) => n + s.smokes, 0) < 5);
  for (const s of alive(b, sq)) s.smokes = 0; events(b); order(b, sq, 'smoke', 112, 96); run(b, 2); assert.ok(events(b).some(e => e.t === 'radio' && /smoke/.test(e.text))); assert.equal(sq.order.type, 'hold');
});

test('an ambush holds fire until they are close', () => {
  const b = quiet(['rifle'], ['militia'], { map: field(m => { for (let y = 88; y < 105; y++) for (let x = 96; x < 101; x++) m.set(x, y, T.BUSH); }) }), [p, q] = b.squads; place(b, p, 98, 96); order(b, p, 'ambush', 98, 96); place(b, q, 190, 96, Math.PI); order(b, q, 'move', 100, 96);
  let at = null; run(b, 80, () => { if (at === null && b.stats.blue.shots) at = Math.min(...alive(b, p).flatMap(s => alive(b, q).map(e => Math.hypot(s.x - e.x, s.y - e.y)))); if (at === null && b.stats.red.shots) at = -1; });
  assert.ok(at === -1 || at === null || at < 45, `opened fire at ${at} m`);
});

test('engineers blow a hole in a wall and go through it', () => {
  const b = quiet(['engineer'], ['regular'], { map: field(m => house(m, 90, 86, 16, 20)) }), sq = b.squads[0]; place(b, sq, 60, 96); assert.ok(order(b, sq, 'move', 90.5, 96.5).ok); assert.equal(sq.task.kind, 'breach');
  run(b, 70); assert.equal(b.map.tile(90, 96), T.BREACH); assert.equal(alive(b, sq).length, 4, 'nobody is hurt by his own charge'); assert.ok(alive(b, sq).filter(s => b.map.buildingAt(s.x, s.y) === 0).length >= 2, 'inside');
  const said = events(b).filter(e => e.t === 'radio' && e.squadId === sq.id).map(e => e.text).join('|'); assert.match(said, /charge/); assert.ok(b.soldiers.filter(s => s.side === 'blue').reduce((n, s) => n + s.charges, 0) === 2);
  const c = quiet(['rifle'], ['regular'], { map: field(m => house(m, 90, 86, 16, 20)) }); order(c, c.squads[0], 'move', 90.5, 96.5); assert.equal(c.squads[0].task, null, 'riflemen have no charges');
});

test('mortars fire over walls at the reported position', () => {
  let hits = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const b = quiet(['mortar'], ['militia', 'regular', 'regular'], { seed, map: field(m => { for (let y = 40; y < 150; y++) m.set(100, y, T.WALL); }) }), [m, q] = b.squads; place(b, m, 40, 96); place(b, q, 150, 96, Math.PI); ceasefire(b);
    order(b, m, 'fire', 150, 96); const booms = []; run(b, 60, () => { for (const e of events(b)) if (e.t === 'explosion') booms.push(e); });
    assert.equal(booms.length, 9); assert.ok(booms.every(e => Math.hypot(e.x - 150, e.y - 96) < 35)); hits += b.stats.red.killed + b.stats.red.wounded; assert.equal(m.order.type, 'hold');
    order(b, m, 'fire', 60, 96); run(b, 1); assert.ok(events(b).some(e => e.t === 'radio' && /too close/.test(e.text)));
  }
  assert.ok(hits >= 3, `${hits} men hit by 36 rounds`);
});

test('vehicles drive round what they cannot cross, flatten what they can, and spare friends', () => {
  const b = quiet(['tank', 'rifle'], ['regular'], { map: field(m => { house(m, 80, 80, 16, 32); for (let y = 0; y < 192; y++) m.set(130, y, T.FENCE); }) }), [t, r] = b.squads, v = b.vehicles[0]; place(b, t, 40, 96, 0); place(b, r, 70, 96); place(b, b.squads[2], 250, 20);
  order(b, t, 'move', 170, 96); run(b, 70, () => { assert.ok(b.map.buildingAt(v.x, v.y) < 0); });
  assert.ok(Math.hypot(v.x - 170, v.y - 96) < 6, `tank ended at ${v.x},${v.y}`); assert.equal(alive(b, r).length, 5); assert.ok([...Array(192).keys()].some(y => b.map.tile(130, y) !== T.FENCE));
});

test('objectives are taken by standing on them, and holding them all wins', () => {
  const b = quiet(['rifle'], ['regular']), sq = b.squads[0], o = b.objectives[0]; place(b, b.squads[1], 250, 60); assert.equal(o.owner, 'red'); assert.equal(o.progress, -1); place(b, sq, 128, 96);
  run(b, 14); assert.equal(o.owner, null, 'first it is nobody\'s'); run(b, 14); assert.equal(o.owner, 'blue'); assert.equal(b.phase, 'live'); assert.ok(events(b).some(e => e.t === 'objective' && e.owner === 'blue'));
  run(b, 40); assert.equal(b.phase, 'over'); assert.equal(b.result.winner, 'blue'); assert.equal(b.result.reason, 'objectives');
});

test('an enemy on the objective blocks the capture', () => {
  const b = quiet(['rifle'], ['regular']); place(b, b.squads[0], 122, 96); place(b, b.squads[1], 134, 96); ceasefire(b); run(b, 20); assert.equal(b.objectives[0].progress, -1);
});

test('time runs out for the attacker, losses break a force, and withdrawal means walking off the map', () => {
  const b = quiet(['rifle'], ['regular']); place(b, b.squads[1], 250, 60); b.tick = 8998; b.time = 899.8; run(b, 5); assert.equal(b.result.reason, 'time'); assert.equal(b.result.winner, 'red'); assert.equal(b.step(), undefined); assert.equal(b.command('blue', { type: 'cancel', squadIds: [] }).ok, false);

  const c = quiet(['rifle', 'rifle', 'rifle'], ['regular', 'regular', 'regular']); run(c, 16); for (const s of c.soldiers) if (s.side === 'red' && s.squadId !== c.squads[3].id) { s.state = 'dead'; s.health = 0; } run(c, 40); assert.equal(c.result, null, 'one team of three is still a force');
  for (const id of c.squads[3].soldierIds.slice(0, 2)) { const s = c.soldier(id); s.state = 'dead'; s.health = 0; } run(c, 20);
  assert.equal(c.result.winner, 'blue'); assert.equal(c.result.reason, 'collapse');

  const d = quiet(['rifle', 'mg'], ['regular']); place(d, d.squads[0], 60, 96); d.command('blue', { type: 'withdraw' }); run(d, 3); assert.equal(d.phase, 'live', 'they still have to get out'); run(d, 60);
  assert.equal(d.result.reason, 'withdraw'); assert.equal(d.result.winner, 'red'); assert.ok(d.soldiers.filter(s => s.side === 'blue').every(s => s.state === 'gone')); assert.equal(d.result.survivors.blue.length, 2); assert.ok(d.result.survivors.blue.every(r => r.soldiers.every(s => s.status === 'ok')));

  const e = quiet(['rifle'], ['regular']); for (const s of e.soldiers) if (s.side === 'red') { s.state = 'dead'; s.health = 0; } run(e, 2); assert.equal(e.result.reason, 'destroyed'); assert.equal(e.result.winner, 'blue');
});

test('dead and wounded reach the result, the spec is left alone', () => {
  const spec = makeSpec(['rifle', 'rifle'], ['regular']), before = JSON.stringify(spec), b = new Battle(spec, { map: field() }); b.command('red', { type: 'delegate', on: false }); b.command('blue', { type: 'begin' });
  const [p, q, r] = b.squads, dead = b.soldier(p.soldierIds[1]), hurt = b.soldier(p.soldierIds[2]); dead.state = 'dead'; dead.health = 0; hurt.health = 40; for (const id of q.soldierIds) { b.soldier(id).state = 'dead'; } b.soldier(p.soldierIds[0]).kills = 3; p.kills = 3;
  for (const id of r.soldierIds) b.soldier(id).state = 'dead'; run(b, 3); const out = b.result.survivors.blue;
  assert.equal(b.result.winner, 'blue'); assert.equal(out.length, 1, 'the wiped out squad is not among the survivors'); assert.equal(b.result.lost.blue.length, 1); assert.equal(out[0].id, p.rosterId);
  const by = Object.fromEntries(out[0].soldiers.map(s => [s.id, s])); assert.equal(by[dead.rosterId].status, 'dead'); assert.equal(by[hurt.rosterId].status, 'wounded'); const lead = by[b.soldier(p.soldierIds[0]).rosterId], was = spec.forces.blue[0].soldiers.find(s => s.id === lead.id);
  assert.equal(lead.kills, 3); assert.ok(lead.xp > was.xp); assert.equal(out[0].kills, 3); assert.equal(out[0].battles, 1); assert.equal(JSON.stringify(spec), before); assert.equal(JSON.stringify(JSON.parse(JSON.stringify(b.result))), JSON.stringify(b.result));
});

test('more squads than fit wait as reserves, and reinforcements come in over an edge', () => {
  const b = quiet(Array(MAX_FIELDED + 2).fill('rifle'), ['regular']); assert.equal(b.squadsOf('blue').length, MAX_FIELDED); assert.equal(b.sides.blue.reserves.length, 2); run(b, 5); assert.equal(b.squadsOf('blue').length, MAX_FIELDED);
  for (const id of b.squads[0].soldierIds) b.soldier(id).state = 'dead'; run(b, 5); assert.equal(b.squadsOf('blue').length, MAX_FIELDED + 1);
  const c = quiet(['rifle'], ['regular']), extra = [makeSquad(new RNG(9), 'blue', 'rifle', 'Raven 1'), makeSquad(new RNG(10), 'blue', 'tank', 'Raven 2')]; c.reinforce('blue', extra, 'north'); run(c, 1); assert.equal(c.squadsOf('blue').length, 2);
  const sq = c.squads.find(s => s.name === 'Raven 1'); assert.ok(sq.y < 30, `came in at ${sq.y}`); run(c, 6); assert.equal(c.squadsOf('blue').length, 3); assert.ok(events(c).some(e => e.t === 'reinforce' && e.count === 2 && e.edge === 'north'));
});

test('support costs a mission, arrives late and lands near the mark', () => {
  const b = quiet(['rifle'], ['regular']); place(b, b.squads[1], 250, 60); assert.ok(b.command('blue', { type: 'support', kind: 'artillery', x: 150, y: 60 }).ok); assert.equal(b.battery('blue', 'artillery').missions, 4, 'two hundred points of an old save are five loads'); assert.equal(b.sides.blue.pendingSupport.length, 1);
  const booms = []; const grab = () => { for (const e of events(b)) if (e.t === 'explosion') booms.push({ ...e, at: b.time }); }; run(b, SUPPORT.artillery.delay - 5, grab); assert.equal(booms.length, 0); run(b, 4.5, grab); assert.equal(booms.length, 2, 'two ranging rounds first'); run(b, 14, grab);
  assert.equal(booms.length, 10); assert.ok(booms.filter(e => Math.hypot(e.x - 150, e.y - 60) < 20).length >= 7);
  b.command('blue', { type: 'support', kind: 'recon', x: 200, y: 60 }); run(b, 5); assert.equal(b.drones.length, 1); assert.equal(b.drones[0].squadId, null); run(b, 26); assert.equal(b.drones.length, 0);
  b.command('blue', { type: 'support', kind: 'smoke', x: 100, y: 96 }); run(b, 14); assert.ok(b.map.los(80, 96, 120, 96) < 0.1);
  b.command('blue', { type: 'support', kind: 'airstrike', x: 100, y: 60 }); assert.match(b.command('blue', { type: 'support', kind: 'airstrike', x: 100, y: 60 }).reason, /The next aircraft is ready in \d+ s/);
});

test('a side cut off from supply starts with less ammunition and lower morale', () => {
  const b = quiet(['rifle'], ['regular'], { supply: { blue: 0.1 } }), full = quiet(['rifle'], ['regular']); assert.ok(b.squads[0].morale < full.squads[0].morale - 10); const n = k => k.soldier(k.squads[0].soldierIds[0]).weapon.ammo; assert.ok(n(b) < n(full) * 0.6);
});

test('a drone team keeps a drone in the air', () => {
  const b = quiet(['drone'], ['regular']); run(b, 20); assert.equal(b.drones.length, 1); const d = b.drones[0]; assert.equal(d.squadId, b.squads[0].id); assert.ok(d.x > b.squads[0].x + 20); order(b, b.squads[0], 'fire', 80, 60); run(b, 25); assert.ok(Math.hypot(d.x - 80, d.y - 60) < 12); d.hp = 0; run(b, 1); assert.equal(b.drones.length, 0);
});

test('a squad answers its orders on the radio, once, and never acknowledges what it refuses', () => {
  const b = quiet(['rifle'], ['regular'], { map: field(m => house(m, 100, 86, 16, 20)) }), sq = b.squads[0]; place(b, sq, 60, 96); ceasefire(b); run(b, 1); events(b);
  const said = () => events(b).filter(e => e.t === 'radio' && e.squadId === sq.id).map(e => e.text);
  order(b, sq, 'move', 100, 60); const ack = said(); assert.equal(ack.length, 1); assert.match(ack[0], /^Viper 1: .+[^.]\.$/); run(b, 3); order(b, sq, 'move', 100, 62); assert.equal(said().length, 0, 'clicking again does not fill the net');
  run(b, 12); for (const s of alive(b, sq)) s.morale = 24; b.sides.blue.contacts.push({ id: 'x1', side: 'blue', kind: 'mg', count: 3, x: 190, y: 60, error: 5, confidence: 0.9, firstSeen: 0, lastSeen: 0, visible: false, heard: false, sourceSquadId: sq.id, _truth: { squadId: null }, _q: 0.5, _kq: 0.5, _clear: 0 });
  run(b, 1.5); let no = 0; for (let i = 0; i < 6 && !no; i++) { events(b); order(b, sq, 'move', 185, 60); if (sq.refuseUntil > b.time) { no++; const t = said(); assert.ok(t.every(x => !/on our way|moving to|copy/.test(x)), t.join('|')); } run(b, 1); for (const s of alive(b, sq)) s.morale = 24; } assert.ok(no, 'never refused');
});

test('state is plain data that survives a trip through JSON', () => {
  const b = new Battle(makeSpec(BLUE, RED, { seed: 4 })); b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); run(b, 60);
  for (const key of ['squads', 'soldiers', 'vehicles', 'projectiles', 'drones', 'smokes', 'strikes', 'fires', 'objectives', 'sides', 'log', 'stats', 'wind']) { const t = JSON.stringify(b[key]); assert.ok(t.length); assert.doesNotThrow(() => assert.equal(JSON.stringify(JSON.parse(t)), t), key); }
});

test('events: positions the player cannot see are marked, and nothing is NaN', () => {
  const b = quiet(['rifle'], ['regular', 'regular'], { map: field(m => { for (let y = 0; y < 192; y++) m.set(140, y, T.WALL); }) }), [p, q] = b.squads; place(b, p, 60, 96); place(b, q, 220, 96); order(b, q, 'fire', 200, 60); run(b, 10);
  const shots = events(b).filter(e => e.t === 'shot'); assert.ok(shots.length); assert.ok(shots.every(e => e.vis === false && e.side === 'red')); assert.ok(shots.every(finite));
});

test('the same spec and log replay to the same battle', () => {
  const spec = makeSpec(BLUE, RED, { seed: 21 }), b = new Battle(spec), extra = [makeSquad(new RNG(3), 'red', 'militia', 'Fang 1')];
  order(b, b.squads[0], 'move', 80, 60); b.command('blue', { type: 'begin' }); run(b, 12); order(b, b.squads[1], 'fast', 90, 100); b.command('blue', { type: 'support', kind: 'artillery', x: 170, y: 96 }); run(b, 8); b.command('blue', { type: 'delegate', on: true }); b.reinforce('red', extra, 'east'); run(b, 60);
  const c = Battle.replay(spec, b.log, { until: b.time }); assert.equal(digest(c), digest(b)); assert.ok(b.log.some(e => e.by === 'ai')); assert.ok(b.log.every(e => Number.isInteger(e.tick) && e.side && e.cmd));
});

test('ten minutes of battle: no NaN, nobody in a wall, everybody accounted for, fast enough', () => {
  let ms = 0, ticks = 0, long = 0;
  for (const [kind, seed] of [['urban', 3], ['village', 7], ['farmland', 12]]) {
    const b = new Battle(makeSpec(BLUE, RED, { kind, seed })), endless = kind === 'village'; b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' });
    if (endless) b._checkEnd = () => {}; // this one goes the full ten minutes, with fresh troops now and then
    for (let k = 0; k < 6000 && b.phase === 'live'; k++) {
      const t = performance.now(); b.step(); ms += performance.now() - t; ticks++;
      for (const e of events(b)) { assert.ok(finite(e), JSON.stringify(e)); if (e.t === 'radio') { assert.doesNotMatch(e.text, /undefined|NaN|null|\u2014/); assert.ok(e.text.length < 140); } }
      if (endless && k % 1500 === 1499) for (const side of ['blue', 'red']) b.reinforce(side, [makeSquad(new RNG(k), side, side === 'blue' ? 'rifle' : 'regular'), makeSquad(new RNG(k + 1), side, 'ifv')], side === 'blue' ? 'north' : 'south');
      if (k % 50) continue;
      for (const s of b.soldiers) { assert.ok(finite(s), JSON.stringify(s)); if (onField(s) && !s.crew) assert.ok(b.map.inside(s.x, s.y)); assert.ok(s.health >= 0 && s.morale >= 0 && s.morale <= 100 && s.suppression >= 0 && s.suppression <= 100); }
      for (const v of b.vehicles) assert.ok(finite(v), JSON.stringify(v));
      for (const sq of b.squads) { assert.ok(sq.status.text && sq.status.key); assert.ok(sq.ammo >= 0 && sq.ammo <= 1); if (/^(Pinned|Broken|Shaken|Refusing)/.test(sq.status.text)) assert.match(sq.status.text, /: .{4,}/); }
    }
    long = Math.max(long, b.time);
    if (b.result) for (const side of ['blue', 'red']) assert.equal(b.result.survivors[side].length + b.result.lost[side].length, 10);
  }
  assert.ok(long > 599, `longest ran ${long} s`); assert.ok(ms / ticks < 2, `${(ms / ticks).toFixed(2)} ms per step`);
});
