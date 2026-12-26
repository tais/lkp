// The game as somebody plays it: simple orders on real ground, against the real enemy commander.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { T } from '../src/data/tiles.js';
import { SUPPORT } from '../src/data/units.js';
import { makeSquad, RNG } from '../src/world/roster.js';
import { makeSpec, openingSpec, measure } from '../tools/lab.mjs';

const KINDS = ['village', 'urban', 'industrial', 'farmland', 'airfield'];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const order = (b, sq, type, x, y, extra = {}) => b.command('blue', { type: 'order', squadIds: [sq.id], order: type, x, y, ...extra });
const run = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); if (each) each(b.drainEvents()); } };
const spots = (b, sq) => (sq.vehicleId && !sq.dismounted ? [b.vehicle(sq.vehicleId)].map(v => [v.x, v.y, v.heading * 5]) : sq.soldierIds.map(id => b.soldier(id)).map(s => [s.x, s.y, 0]));
const digest = b => JSON.stringify([b.tick, b.rng.s, b.soldiers.map(s => [s.id, s.x, s.y, s.state, s.health, s.morale]), b.vehicles.map(v => [v.x, v.y, v.hp, v.state]), b.stats, b.result && [b.result.winner, b.result.reason]]);

test('a defender starts on his own objectives, and never on top of the attacker', () => {
  for (const kind of KINDS) for (const attacker of ['blue', 'red']) for (let seed = 1; seed <= 3; seed++) {
    const b = new Battle(makeSpec({ kind, seed, attacker })), D = b.sides[b.defender], tag = `${kind} ${seed} ${attacker}`; let near = 0;
    for (const sq of b.squadsOf(b.defender)) {
      const z = b._within(D.zone, sq.x, sq.y) || D.zone; assert.ok(sq.x >= z.x - 8 && sq.x <= z.x + z.w + 8 && sq.y >= z.y - 8 && sq.y <= z.y + z.h + 8, `${tag}: ${sq.type} stands outside its zone`);
      for (const foe of b.squadsOf(b.attacker)) assert.ok(dist(sq, foe) > 45, `${tag}: ${sq.type} starts ${dist(sq, foe) | 0} m from ${foe.type}`);
      if (b.objectives.some(o => dist(sq, o) < o.r + 45)) near++;
      assert.match(sq.status.text, /Defending|In ambush|Ready|Ammunition for/);
    }
    assert.ok(near >= b.squadsOf(b.defender).length * 0.5, `${tag}: only ${near} teams near an objective`);
  }
});

test('a healthy squad starts to carry out an order within a second', () => {
  let asked = 0, slow = [];
  for (const [i, kind] of KINDS.entries()) for (const attacker of ['blue', 'red']) {
    const b = new Battle(makeSpec({ kind, seed: 21 + i, attacker })); b.command('blue', { type: 'begin' }); const open = new Map();
    for (let round = 0; round < 6 && b.phase === 'live'; round++) {
      for (const sq of b.squadsOf('blue')) {
        const v = sq.vehicleId && b.vehicle(sq.vehicleId); if (!sq.active || sq.broken || sq.pinned || sq.morale < 52 || sq.suppression > 25 || (v && v.state !== 'ok')) continue;
        const a = round * 1.3 + sq.x, x = Math.max(4, Math.min(252, sq.x + Math.cos(a) * 28)), y = Math.max(4, Math.min(188, sq.y + Math.sin(a) * 28)); if (dist(sq, { x, y }) < 12) continue;
        assert.equal(order(b, sq, ['move', 'defend', 'fast'][round % 3], x, y).ok, true); open.set(sq.id, { t: b.time, was: spots(b, sq), what: `${kind} ${sq.type} at ${b.time.toFixed(0)} s` });
      }
      for (let k = 0; k < 150 && b.phase === 'live'; k++) {
        b.step(); b.drainEvents();
        for (const [id, o] of open) {
          const sq = b.squad(id), now = spots(b, sq); if (!sq.active || sq.pinned || sq.broken || now.length !== o.was.length) { open.delete(id); continue; }
          if (now.some((p, j) => Math.hypot(p[0] - o.was[j][0], p[1] - o.was[j][1], p[2] - o.was[j][2]) > 0.2)) { asked++; if (b.time - o.t > 1.25) slow.push(`${o.what} after ${(b.time - o.t).toFixed(1)} s`); open.delete(id); }
        }
      }
      for (const o of open.values()) { asked++; slow.push(`${o.what} never moved`); } open.clear();
    }
  }
  assert.ok(asked > 150, `${asked} orders`); assert.ok(slow.length <= asked * 0.04, `${slow.length} of ${asked}: ${slow.slice(0, 8).join('; ')}`);
});

test('a plain plan works: move, defend, fire, smoke, go-code, support and withdraw', () => {
  const b = new Battle(makeSpec({ kind: 'village', seed: 6, attacker: 'blue' })), said = []; b.command('blue', { type: 'begin' });
  const listen = ev => { for (const e of ev) if (e.t === 'radio' && e.side === 'blue') said.push(e.text); };
  const foot = b.squadsOf('blue').filter(s => s.kind === 'infantry' && s.def.role === 'infantry' && s.type !== 'drone'), [p, q] = foot, home = { x: p.x, y: p.y }; assert.ok(p && q);
  const goal = b.objectives.slice().sort((m, n) => dist(m, p) - dist(n, p))[0], toward = (sq, metres) => { const d = dist(sq, goal); return { x: sq.x + (goal.x - sq.x) * metres / d, y: sq.y + (goal.y - sq.y) * metres / d }; };

  const first = toward(p, 30); order(b, p, 'move', first.x, first.y); assert.equal(p.status.key, 'moving', 'the panel shows it at once'); assert.ok(p.order.path.length, 'and the plan is on the map');
  const start = { x: q.x, y: q.y }, second = toward(q, 26); order(b, q, 'fast', second.x, second.y, { goCode: 'A' });
  run(b, 25, listen); assert.ok(dist(p, home) > 15, `moved ${dist(p, home).toFixed(0)} m`); assert.equal(q.waiting, true); assert.ok(dist(q, start) < 4, 'the other team waits for the code');
  assert.ok(b.command('blue', { type: 'go', code: 'A' }).ok); run(b, 14, listen); assert.ok(dist(q, start) > 9 || q.pinned || q.broken, `after the code: ${dist(q, start).toFixed(0)} m`);

  if (p.active && !p.broken) {
    order(b, p, 'defend', p.x, p.y); run(b, 12, listen); const men = p.soldierIds.map(id => b.soldier(id)).filter(s => s.state === 'ok'); if (!p.broken) assert.ok(men.every(s => s.stance !== 'stand' || b.map.buildingAt(s.x, s.y) >= 0 || s.moving), 'nobody stands about in the open');
    const before = b.smokes.length, at = toward(p, 20); order(b, p, 'smoke', at.x, at.y); run(b, 12, listen); if (!p.broken && !p.pinned) assert.ok(b.smokes.length > before, 'smoke');
    const shots = b.stats.blue.shots, spot = toward(p, 40); order(b, p, 'fire', spot.x, spot.y); run(b, 15, listen); if (p.active && !p.broken && !p.pinned) assert.ok(b.stats.blue.shots > shots || said.some(t => /no line|cannot see/.test(t)), 'they shoot, or say why not');
  }
  const loads = b.battery('blue', 'artillery').missions; assert.ok(b.command('blue', { type: 'support', kind: 'artillery', x: goal.x, y: goal.y }).ok); assert.equal(b.battery('blue', 'artillery').missions, loads - 1);
  let booms = 0; run(b, SUPPORT.artillery.delay + 12, ev => { listen(ev); booms += ev.filter(e => e.t === 'explosion' && e.kind === 'he' && dist(e, goal) < 35).length; }); assert.ok(b.phase === 'over' || booms >= 7, `${booms} shells`);
  if (b.phase === 'live') { assert.ok(b.command('blue', { type: 'withdraw' }).ok); run(b, 200, listen); }
  assert.equal(b.phase, 'over'); assert.equal(b.result.winner, 'red'); assert.ok(said.length > 5);
  for (const t of said) assert.ok(!/undefined|NaN|null|[\u2013\u2014]/.test(t), t);
});

test('a battle with player orders in between replays exactly from its log', () => {
  for (const [kind, seed] of [['urban', 6], ['farmland', 8]]) {
    const spec = makeSpec({ kind, seed, attacker: 'red' }), b = new Battle(spec), rng = new RNG(seed); b.command('blue', { type: 'begin' });
    while (b.phase === 'live' && b.time < 240) {
      if (b.tick % 90 === 0) { const list = b.squadsOf('blue').filter(s => s.active), sq = rng.pick(list), o = rng.pick(b.objectives); if (sq) order(b, sq, rng.pick(['move', 'defend', 'fire', 'ambush']), o.x + rng.range(-9, 9), o.y + rng.range(-9, 9), { queue: rng.chance(0.3) }); }
      if (b.tick === 700) b.command('blue', { type: 'delegate', on: true }); if (b.tick === 1500) b.command('blue', { type: 'delegate', on: false });
      b.step(); b.drainEvents();
    }
    const again = Battle.replay(JSON.parse(JSON.stringify(spec)), JSON.parse(JSON.stringify(b.log)), { until: b.time }); assert.equal(digest(again), digest(b), kind);
  }
});

test('coming from the side beats walking up to the muzzle', () => {
  const ground = () => {
    const m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } }; m.objectives = [{ id: 'o1', name: 'the wall', x: 140, y: 96, r: 10 }];
    for (let y = 88; y < 105; y++) m.set(138, y, T.LOWWALL); for (let y = 84; y < 110; y++) m.set(92, y, T.LOWWALL); for (let x = 128; x < 152; x++) m.set(x, 140, T.LOWWALL); m.dirty.length = 0; return m;
  };
  const losses = flank => {
    let lost = 0;
    for (let seed = 1; seed <= 14; seed++) {
      const rng = new RNG(seed), team = (side, type, i) => makeSquad(rng, side, type, `${side} ${i}`);
      const b = new Battle({ id: 'x', seed, territoryId: 't', name: 'x', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces: { blue: [team('blue', 'rifle', 1), team('blue', 'mg', 2), team('blue', 'rifle', 3)], red: [team('red', 'regular', 1), team('red', 'regular', 2)] }, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 12, links: [] }, { map: ground() });
      b.command('red', { type: 'delegate', on: false }); const [r1, mg, r2, e1, e2] = b.squads; b._stand(e1, 140, 93, Math.PI); b._stand(e2, 140, 100, Math.PI); b._stand(mg, 90, 97, 0); b._stand(r1, 90, 90, 0);
      if (flank) b._stand(r2, 138, 143, -Math.PI / 2); else b._stand(r2, 90, 104, 0);
      b.command('blue', { type: 'begin' }); order(b, mg, 'fire', 140, 96); order(b, r1, 'fire', 140, 93); run(b, 12); order(b, r2, 'move', 141, 98); run(b, 90);
      lost += b.soldiers.filter(s => s.side === 'blue' && (s.state === 'dead' || s.state === 'down')).length;
    }
    return lost;
  };
  const side = losses(true), front = losses(false); assert.ok(side < front * 0.6, `flank ${side}, front ${front}`);
});

test('the commanders fight it out: battles end, vehicles get through, and nobody forgets the war', () => {
  const list = [...KINDS.flatMap((kind, i) => [makeSpec({ kind, seed: 40 + i, attacker: i % 2 ? 'red' : 'blue' })]), openingSpec(4)].map(spec => measure(spec).m);
  for (const m of list) {
    assert.ok(m.winner === 'blue' || m.winner === 'red', m.id); assert.ok(m.duration > 60, `${m.id} was over in ${m.duration} s`); assert.ok(m.seen !== null && m.seen < 120, `${m.id}: first contact after ${m.seen} s`);
    assert.ok(m.quiet < 240, `${m.id}: nobody fired for ${m.quiet | 0} s`); assert.ok(m.stuckVehicles <= 12, `${m.id}: vehicles stuck, ${m.stuckList.join('; ')}`); assert.ok(m.radio.blue / m.minutes < 26, `${m.id}: ${(m.radio.blue / m.minutes).toFixed(0)} messages a minute`);
  }
  assert.ok(list.some(m => m.taken), 'somebody takes an objective'); assert.ok(list.reduce((n, m) => n + m.pinned, 0) > 10, 'fire pins people');
});
