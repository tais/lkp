// Regression tests for battle rules that once went wrong. Each one fails without its fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { T } from '../src/data/tiles.js';
import { WEAPONS } from '../src/data/weapons.js';
import { makeSquad, RNG } from '../src/world/roster.js';
import { onField, stepMorale } from '../src/tactical/morale.js';
import { angleDiff, angleTo } from '../src/core/math.js';
import { makeSpec, openingSpec } from '../tools/lab.mjs';

const KINDS = ['village', 'urban', 'industrial', 'farmland', 'airfield'], dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// A flat field with one objective in the middle, and whatever the test puts on it.
function field(build) {
  const m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } };
  m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = [{ id: 'o1', name: 'the church', x: 128, y: 96, r: 10 }];
  if (build) build(m); m.dirty.length = 0; return m;
}
// Two sides without commanders at their own ends of the field. setup changes the rosters before the battle.
function quiet(blue, red, { seed = 5, map = field(), setup = null } = {}) {
  const rng = new RNG(seed), forces = { blue: blue.map((t, i) => makeSquad(rng, 'blue', t, `Viper ${i + 1}`)), red: red.map((t, i) => makeSquad(rng, 'red', t, `Boar ${i + 1}`)) }; if (setup) setup(forces);
  const b = new Battle({ id: 'b1', seed, territoryId: 't1', name: 'Karford', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 12, links: [] }, { map });
  b.command('red', { type: 'delegate', on: false }); const S = b.sides.red; S.zone = map.zones.east; b._deploy('red'); for (const q of b.squads) { q.order.type = 'hold'; q.order.done = true; }
  b.command('blue', { type: 'begin' }); return b;
}
const run = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); if (each) each(); } };
const men = (b, sq) => sq.soldierIds.map(id => b.soldier(id)).filter(onField);
const order = (b, sq, type, x, y, extra = {}) => b.command(sq.side, { type: 'order', squadIds: [sq.id], order: type, x, y, ...extra });
const ceasefire = b => { for (const s of [...b.soldiers, ...b.vehicles]) s.lookAt = 1e9; };
const said = b => b.drainEvents().filter(e => e.t === 'radio').map(e => e.text);
const digest = b => JSON.stringify([b.tick, b.phase, b.rng.s, b.soldiers.map(s => [s.id, s.x, s.y, s.state, s.health, s.suppression, s.morale]), b.vehicles.map(v => [v.x, v.y, v.hp, v.state]), b.stats, b.sides.blue.contacts.map(c => [c.id, c.x, c.y])]);
const report = (sq, x, y) => ({ id: 'x1', side: 'blue', kind: 'mg', count: 3, x, y, error: 5, confidence: 0.9, firstSeen: 0, lastSeen: 0, visible: false, heard: false, sourceSquadId: sq.id, _truth: { squadId: null }, _q: 0.5, _kq: 0.5, _clear: 0 });

test('taking cover under fire does not end a move or defend order halfway', () => {
  let arrived = 0;
  for (const [i, type] of ['move', 'defend', 'move', 'defend'].entries()) {
    const b = new Battle(makeSpec({ kind: KINDS[i], seed: 300 + i, attacker: 'blue', ratio: 1.8 })), list = b.squadsOf('blue').filter(s => s.kind === 'infantry'); b.command('blue', { type: 'begin' });
    const open = list.map((sq, k) => { const o = b.objectives[k % b.objectives.length]; order(b, sq, type, o.x + (k % 5) * 4 - 8, o.y + 8); return { sq, o: sq.order, x: sq.order.x, y: sq.order.y }; });
    run(b, 200, () => {
      b.drainEvents();
      for (const t of open) if (!t.sq.active || t.sq.broken) t.done = true; else if (!t.done && (t.sq.order !== t.o || (type === 'defend' && t.sq.settled))) { t.done = true; arrived++; assert.ok(dist(t.sq, t) < 18, `${KINDS[i]}: ${t.sq.type} says it is done ${dist(t.sq, t) | 0} m short of the ${type} order`); }
    });
  }
  assert.ok(arrived >= 5, `only ${arrived} teams got there`);
});

test('a man who panics on the way comes back to his team', () => {
  const b = quiet(['rifle'], ['regular']), sq = b.squads[0], s = b.soldier(sq.soldierIds[3]); b._stand(sq, 20, 96, 0); ceasefire(b); order(b, sq, 'move', 120, 96); run(b, 8);
  Object.assign(s, { state: 'panicked', panicUntil: b.time + 6, path: null, dash: false, targetId: null }); run(b, 4); assert.ok(s.x < 40, 'he runs back first'); run(b, 90);
  assert.equal(s.state, 'ok'); assert.equal(sq.order.type, 'hold'); assert.ok(dist(s, { x: 120, y: 96 }) < 12, `he stands at ${s.x | 0},${s.y | 0}`);
});

test('a force that withdraws keeps leaving, whatever ends the first order', () => {
  // One vehicle is walled in, one team loses its order on the way.
  const yard = m => { for (let x = 90; x <= 110; x++) for (let y = 60; y <= 80; y++) if (x === 90 || x === 110 || y === 60 || y === 80) m.set(x, y, T.WALL); m.set(90, 70, T.DOOR); };
  const b = quiet(['mrap', 'rifle', 'tank'], ['regular'], { map: field(yard) }), [car, team, tank] = b.squads, v = b.vehicle(car.vehicleId); ceasefire(b);
  b._stand(team, 130, 110, 0); b._stand(tank, 60, 120, 0); v.x = 100; v.y = 70; v.heading = 0; run(b, 0.5);
  assert.ok(b.command('blue', { type: 'withdraw' }).ok); run(b, 5); b.holdHere(team); assert.equal(team.order.type, 'hold'); run(b, 1.1); assert.equal(team.order.type, 'retreat');
  b._gotAway = () => false; /* the enemy stays on their heels */ const t0 = b.time; run(b, 170); assert.equal(b.phase, 'over'); assert.ok(b.time - t0 < 130, `took ${b.time - t0 | 0} s`);
  assert.equal(v.state, 'abandoned', 'the crew gives up on driving'); assert.ok(b.vehicle(tank.vehicleId).gone, 'a vehicle with a free road drives home');
  assert.ok(b.soldiers.filter(s => s.side === 'blue').every(s => s.state === 'gone'), 'everybody got out');
});

test('a vehicle is lost when its last man falls, also when his squad is closed first', () => {
  const b = quiet(['rifle'], ['technical', 'regular']), sq = b.squads[1], v = b.vehicle(sq.vehicleId); ceasefire(b); run(b, 1);
  for (const s of men(b, sq)) { s.state = 'dead'; s.health = 0; } for (let i = 0; i < 5; i++) { b.tick++; stepMorale(b, 0.1); }
  assert.equal(sq.active, false); assert.equal(v.state, 'abandoned'); assert.equal(b.stats.red.vehiclesLost, 1); assert.match(sq.status.text, /^Destroyed: /);
  run(b, 1); assert.equal(b.stats.red.vehiclesLost, 1, 'counted once');
});

test('a battered vehicle fights on until it is really hit', () => {
  for (let seed = 1; seed <= 5; seed++) {
    const b = quiet(['mrap'], ['regular'], { seed, setup: f => { f.blue[0].vehicle.hp = 0.15; } }), sq = b.squads[0], v = b.vehicle(sq.vehicleId); ceasefire(b); b.drainEvents(); run(b, 45);
    assert.equal(v.state, 'ok', `seed ${seed}`); assert.ok(!said(b).some(t => /bailing|crew is out/.test(t)));
    v.hp = v.maxHp * 0.09; run(b, 90); assert.equal(v.state, 'abandoned', 'real damage still makes them get out'); assert.notEqual(v.killCause.weapon, 'hmg', 'nobody invents a machine gun');
  }
});

test('vehicles launch smoke from a distance, and say at once when they have none', () => {
  for (const type of ['ifv', 'tank']) {
    const b = quiet([type], ['regular']), sq = b.squads[0], v = b.vehicle(sq.vehicleId); b._stand(b.squads[1], 250, 50, Math.PI); b._stand(sq, 20, 96, 0); ceasefire(b);
    const at = []; order(b, sq, 'smoke', 160, 96); assert.ok(sq.order.path.at(-1).x < 115, 'the plan stops short as well');
    run(b, 60, () => { for (const e of b.drainEvents()) if (e.t === 'smoke') at.push(e); }); assert.ok(v.x > 95 && v.x < 118, `${type} stopped at ${v.x | 0}`); assert.ok(at.length >= 3 && at.every(p => dist(p, { x: 160, y: 96 }) < 16), 'the screen stands where it was asked for');
    v.smokes = 0; const x = v.x; order(b, sq, 'smoke', 230, 96); run(b, 1); assert.ok(said(b).some(t => /launchers are empty/.test(t))); run(b, 5); assert.ok(Math.abs(v.x - x) < 3, 'no trip for nothing');
  }
});

test('a drone team goes on with its queue after a look', () => {
  const b = quiet(['drone'], ['regular']), sq = b.squads[0]; b._stand(sq, 30, 96, 0); b._stand(b.squads[1], 250, 50, Math.PI); ceasefire(b);
  order(b, sq, 'fire', 110, 96); order(b, sq, 'move', 60, 96, { queue: true }); run(b, 20); assert.equal(sq.order.type, 'fire', 'not before the drone has been there'); run(b, 75); assert.ok(Math.abs(sq.x - 60) < 6, `stands at ${sq.x | 0}`);
  sq.kit.left = 0; b.drones = []; order(b, sq, 'fire', 110, 96); order(b, sq, 'move', 45, 96, { queue: true }); run(b, 1); assert.equal(sq.order.type, 'move', 'without a drone there is nothing to wait for');
  order(b, sq, 'fire', 110, 96); run(b, 70); assert.equal(sq.order.type, 'fire', 'with nothing else to do they keep watching');
});

test('a sneaking team that waits for a go-code shoots back when it is found', () => {
  let shots = 0; for (let seed = 1; seed <= 4; seed++) {
    const b = quiet(['rifle'], ['regular'], { seed }), [p, q] = b.squads; b._stand(p, 110, 96, 0); b._stand(q, 135, 96, Math.PI); order(b, p, 'sneak', 125, 60, { goCode: 'A' }); run(b, 30); shots += b.stats.blue.shots;
  }
  assert.ok(shots > 40, `${shots} rounds`);
  const b = quiet(['rifle'], ['regular']), [p, q] = b.squads; b._stand(p, 110, 96, 0); b._stand(q, 150, 96, 0); for (const s of men(b, q)) s.lookAt = 1e9; order(b, p, 'sneak', 125, 60, { goCode: 'A' }); run(b, 8); assert.equal(b.stats.blue.shots, 0, 'unseen, they stay quiet');
});

test('orders to a broken squad change nothing in the battle', () => {
  const play = clicks => {
    const b = new Battle(makeSpec({ kind: 'village', seed: 5, attacker: 'blue' })); b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); let answers = 0, quietNet = true;
    const sq = b.squadsOf('blue').find(s => s.kind === 'infantry'); run(b, 40); for (const s of men(b, sq)) s.morale = 3;
    run(b, 160, () => {
      if (!clicks || b.tick % 7 || !sq.broken || !sq.active) return; const S = b.sides.blue, was = JSON.stringify([S.nextRadio, sq.nextRadio, b.voice.s, b.log.length]); b.drainEvents();
      assert.equal(order(b, sq, 'move', 128, 96).ok, false); if (said(b).length) answers++; quietNet = quietNet && was === JSON.stringify([S.nextRadio, sq.nextRadio, b.voice.s, b.log.length]);
    });
    return { digest: digest(b), answers, quietNet };
  };
  const plain = play(false), noisy = play(true); assert.ok(noisy.answers > 0, 'they do answer back'); assert.ok(noisy.quietNet, 'without touching the net'); assert.equal(noisy.digest, plain.digest);
});

test('a refusal stands, however often the player clicks', () => {
  let refused = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const b = quiet(['rifle'], ['regular'], { seed }), sq = b.squads[0]; b._stand(sq, 60, 96, 0); b._stand(b.squads[1], 240, 60, Math.PI); ceasefire(b); b.sides.blue.contacts.push(report(sq, 130, 96));
    for (const s of men(b, sq)) s.morale = 27; run(b, 1.5); order(b, sq, 'move', 125, 96); const until = sq.refuseUntil; if (until <= b.time) continue; refused++;
    for (let k = 0; k < 6; k++) { order(b, sq, k % 2 ? 'fast' : 'move', 124 + k, 96); assert.equal(sq.refuseUntil, until, 'the same answer'); }
    b.command('blue', { type: 'cancel', squadIds: [sq.id] }); order(b, sq, 'move', 125, 96); assert.equal(sq.refuseUntil, until, 'also after a cancel');
    order(b, sq, 'move', 30, 96); assert.ok(sq.refuseUntil <= b.time, 'going back is always fine');
    order(b, sq, 'move', 125, 96); run(b, 60, () => { for (const s of men(b, sq)) s.morale = Math.max(s.morale, 27); }); assert.ok(sq.x > 62, 'in the end they do go');
  }
  assert.ok(refused >= 3, `${refused} refusals`);
});

test('the second machine gun of an armoured vehicle keeps firing at a pickup', () => {
  const b = quiet(['ifv'], ['technical', 'regular']), [ifv, truck, far] = b.squads, v = b.vehicle(ifv.vehicleId), t = b.vehicle(truck.vehicleId); b._stand(ifv, 90, 96, 0); b._stand(truck, 140, 96, Math.PI); b._stand(far, 250, 50, Math.PI);
  Object.assign(v.weapons[0], { mag: 0, ammo: 0 }); t.lookAt = 1e9; const coax = v.weapons[1], full = coax.mag + coax.ammo; run(b, 25, () => { for (const s of men(b, truck)) s.health = 100; });
  assert.ok(full - coax.mag - coax.ammo > 40, `${full - coax.mag - coax.ammo} rounds`); assert.ok(t.hp < t.maxHp * 0.7 || t.state !== 'ok', `pickup at ${t.hp | 0} of ${t.maxHp}`);
  assert.ok(WEAPONS[coax.key].range < WEAPONS[v.weapons[0].key].range); // it has its own reach, not that of the main gun
});

test('everybody starts inside his own zone, and defenders look where the enemy will come from', () => {
  const look = b => {
    for (const side of ['blue', 'red']) for (const sq of b.squadsOf(side)) {
      const z = b.sides[side].zone, spots = sq.kind === 'vehicle' ? [b.vehicle(sq.vehicleId)] : men(b, sq);
      const round = (z.spots || []).map(s => ({ x: s.x - s.r, y: s.y - s.r, w: s.r * 2, h: s.r * 2 })), mine = [z, ...round].find(q => sq.x >= q.x && sq.y >= q.y && sq.x <= q.x + q.w && sq.y <= q.y + q.h); // the zone, or a circle round a place further forward
      for (const p of [sq, ...spots]) assert.ok(mine && p.x >= mine.x - 1 && p.y >= mine.y - 1 && p.x <= mine.x + mine.w + 1 && p.y <= mine.y + mine.h + 1, `${b.spec.name} ${b.spec.kind} ${b.spec.seed}: ${side} ${sq.type} at ${p.x.toFixed(1)},${p.y.toFixed(1)} is outside its zone`);
      const e = b.enemyEdge(side); if (side === b.defender) assert.ok(Math.abs(angleDiff(sq.facing, angleTo(sq.x, sq.y, e.x, e.y))) < 1.5, `${b.spec.kind} ${b.spec.seed}: ${sq.type} looks the wrong way`);
    }
  };
  const first = new Battle(openingSpec(77)); assert.equal(first.spec.name, 'Orstead'); look(first); // as seen in play
  const at = first.squadsOf('blue').find(s => s.type === 'at'); assert.ok(Math.abs(angleDiff(at.facing, angleTo(at.x, at.y, 255, 127))) < 0.9, 'the anti-tank team can see the road the enemy takes');
  for (let i = 0; i < 20; i++) look(new Battle(makeSpec({ kind: KINDS[i % 5], seed: 100 + i, attacker: i % 2 ? 'blue' : 'red' })));
});

test('a team that is moved before the battle stays inside the zone and watches the enemy', () => {
  const b = new Battle(makeSpec({ kind: 'village', seed: 5, attacker: 'blue' })), sq = b.squadsOf('blue').find(s => s.type === 'rifle') || b.squadsOf('blue').find(s => s.kind === 'infantry'), z = b.sides.blue.zone; let placed = 0;
  for (const [u, v] of [[0.02, 0.5], [0.98, 0.5], [0.5, 0.02], [0.5, 0.98], [0.98, 0.98]]) if (b.command('blue', { type: 'deploy', squadId: sq.id, x: z.x + z.w * u, y: z.y + z.h * v }).ok) { placed++; for (const p of men(b, sq)) assert.ok(p.x >= z.x && p.y >= z.y && p.x <= z.x + z.w && p.y <= z.y + z.h, `${p.x},${p.y}`); }
  assert.ok(placed >= 2);
  // Dragged to another place, a defender still looks at the enemy, also when he comes from the side.
  const c = new Battle(openingSpec(77)), q = c.squadsOf('blue').find(k => k.type === 'rifle'), e = c.enemyEdge('blue'); assert.ok(c.command('blue', { type: 'deploy', squadId: q.id, x: 150, y: 90 }).ok);
  assert.ok(Math.abs(angleDiff(q.facing, angleTo(q.x, q.y, e.x, e.y))) < 0.9, 'and his order says the same'); assert.equal(q.order.facing, q.facing);
});
