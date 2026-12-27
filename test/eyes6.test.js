// Round six, the eyes of both sides: enemies with a clear line are seen and stay in sight, hiding still works, and the
// first rounds at a man who has only just been found find the range instead of the man.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { T } from '../src/data/tiles.js';
import { losBetween } from '../src/tactical/height.js';
import { spotChance } from '../src/tactical/intel.js';
import { fireAt } from '../src/tactical/combat.js';
import { onField } from '../src/tactical/morale.js';
import { makeSquad, RNG } from '../src/world/roster.js';
import { createWorld } from '../src/world/world.js';
import { openSave, pack } from '../src/save.js';
import { makeSpec } from '../tools/lab.mjs';

function field(build) {
  const m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } };
  m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = [{ id: 'o1', name: 'the church', x: 128, y: 96, r: 10 }];
  if (build) build(m); m.dirty.length = 0; return m;
}
// One blue and one red rifle team, put on the field by the test. Nobody shoots and nobody commands.
function meet(d, { seed = 5, hour = 12, build } = {}) {
  const rng = new RNG(seed), map = field(build), b = new Battle({ id: 'e6', seed, territoryId: 't', name: 'X', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces: { blue: [makeSquad(rng, 'blue', 'rifle', 'Viper 1')], red: [makeSquad(rng, 'red', 'regular', 'Boar 1')] }, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour, links: [] }, { map });
  b.command('red', { type: 'delegate', on: false }); for (const q of b.squads) { q.order.type = 'hold'; q.order.done = true; } b.command('blue', { type: 'begin' });
  const [us, them] = b.squads; b._stand(us, 80, 96, 0); b._stand(them, 80 + d, 96, Math.PI); for (const s of b.soldiers) s.lookAt = 1e9; return { b, us, them };
}
const men = (b, sq) => sq.soldierIds.map(id => b.soldier(id)).filter(onField);
// Holds them in one posture whatever they would rather do, so that only the eyes are tested.
const run = (b, seconds, each = () => {}) => { for (let i = 0; i < seconds * 10; i++) { each(); b.step(); } };
const pose = (b, sq, stance) => () => { for (const s of men(b, sq)) s.stance = stance; };
const inSight = (b, sq, side = 'blue') => men(b, sq).filter(s => b.visible[side].has(s.id)).length;

test('a team standing in the open is found in seconds and stays in sight for as long as somebody looks', () => {
  for (const d of [30, 60]) {
    const { b, them } = meet(d); run(b, d < 40 ? 4 : 10, pose(b, them, 'stand')); const n = inSight(b, them); assert.ok(n >= 4, `${n} seen at ${d} m`);
    const were = men(b, them).filter(s => b.visible.blue.has(s.id)); let lost = 0; run(b, 30, () => { pose(b, them, 'stand')(); for (const s of were) if (!b.visible.blue.has(s.id)) lost++; }); assert.equal(lost, 0, 'nobody blinks away');
  }
});
test('both sides have the same eyes', () => {
  const seen = { blue: 0, red: 0 }; for (let seed = 1; seed <= 12; seed++) { const { b, us, them } = meet(75, { seed }); for (const s of b.soldiers) s.xp = 0.4; run(b, 4, () => { pose(b, us, 'crouch')(); pose(b, them, 'crouch')(); }); seen.blue += inSight(b, them, 'blue') / men(b, them).length; seen.red += inSight(b, us, 'red') / men(b, us).length; }
  assert.ok(Math.abs(seen.blue - seen.red) < 4, `${seen.blue.toFixed(1)} against ${seen.red.toFixed(1)} teams of 12`);
});
test('behind a wall he is gone a second later', () => {
  const { b, them } = meet(40); run(b, 6, pose(b, them, 'stand')); assert.ok(inSight(b, them) >= 4); for (let y = 0; y < b.map.h; y++) b.map.set(100, y, T.WALL);
  run(b, 1.8, pose(b, them, 'stand')); assert.equal(inSight(b, them), 0);
});
test('hiding is worth it: in the bushes, in ambush and at night', () => {
  const found = (o, stance, type = 'hold', d = 45) => { let n = 0, all = 0; for (let seed = 1; seed <= 8; seed++) { const { b, them } = meet(d, { seed, ...o }); them.order.type = type; run(b, 12, pose(b, them, stance)); n += inSight(b, them); all += men(b, them).length; } return n / all; };
  const bushes = { build: m => { for (let x = 118; x < 134; x++) for (let y = 88; y < 104; y++) m.set(x, y, T.CROPS); } };
  const open = found({}, 'crouch'), lying = found(bushes, 'prone'), ambush = found({}, 'prone', 'ambush'), night = found({ hour: 1 }, 'prone');
  assert.ok(open > 0.8, `in the open ${open.toFixed(2)}`); assert.ok(lying < 0.15, `in the crops ${lying.toFixed(2)}`); assert.ok(ambush < open * 0.6, `in ambush ${ambush.toFixed(2)}`); assert.ok(night < open * 0.6, `at night ${night.toFixed(2)}`);
});
test('whoever drops into cover far away is lost after a while, and a shot gives him away again', () => {
  const { b, them } = meet(55, { build: m => { for (let x = 128; x < 146; x++) for (let y = 86; y < 106; y++) m.set(x, y, T.CROPS); } });
  run(b, 9, pose(b, them, 'stand')); const stood = inSight(b, them); assert.ok(stood >= 2, `${stood} seen standing up`);
  run(b, 3, pose(b, them, 'prone')); assert.ok(inSight(b, them) >= 1, 'not at once: they saw where he went down'); run(b, 8, pose(b, them, 'prone')); assert.equal(inSight(b, them), 0);
  let back = 0; run(b, 4, () => { pose(b, them, 'prone')(); for (const s of men(b, them)) s.firingUntil = b.time + 0.3; back = Math.max(back, inSight(b, them)); }); assert.ok(back >= 3, `${back} firing men seen`);
});
test('pinned men lose sight of what is far off, but not of who lies in front of them or has just fired', () => {
  const held = (d, shoots) => {
    const { b, us, them } = meet(d); run(b, 9, pose(b, them, 'stand')); const were = men(b, them).filter(s => b.visible.blue.has(s.id)); assert.ok(were.length >= 3, `${were.length} in sight first`);
    run(b, 6, () => { pose(b, them, 'crouch')(); for (const s of men(b, us)) { s.state = 'pinned'; s.suppression = 100; } if (shoots) for (const s of were) s.firingUntil = b.time - 1; }); return were.filter(s => b.visible.blue.has(s.id)).length / were.length;
  };
  assert.ok(held(24) > 0.7, 'near'); assert.ok(held(48, true) > 0.7, 'fires'); assert.equal(held(70), 0, 'far off and silent');
});
test('a stray shell does not make a hidden team shoot, being shot at only at somebody near, and nobody says spotted when nobody sees them', () => {
  const lying = (d, { seen, pressed = true } = {}) => {
    const { b, us, them } = meet(d, { build: m => { for (let y = 80; y < 112; y++) m.set(83, y, T.HEDGE); } }), said = []; us.order = { ...us.order, type: 'ambush', done: false, issuedAt: 0 }; let shots = 0;
    for (const s of men(b, us)) s.lookAt = 0;
    run(b, 12, () => { pose(b, them, 'stand')(); us.discoveredAt = b.time; if (pressed) us.pressedAt = b.time; if (!seen) b.visible.red.clear(); for (const e of b.drainEvents()) { if (e.t === 'shot' && e.side === 'blue') shots++; if (e.t === 'radio' && e.squadId === us.id) said.push(e.text); } }); return { shots, said: said.join(' | ') };
  };
  assert.equal(lying(95).shots, 0, 'at 95 m they stay down'); assert.equal(lying(55, { pressed: false }).shots, 0, 'a stray one, and they stay down at 55 m as well'); const near = lying(55); assert.ok(near.shots > 0, 'at 55 m they answer'); assert.doesNotMatch(near.said, /spotted|found us/); assert.match(near.said, /opening fire|shooting back/);
});
test('one look: a shot, a step and a short distance all help', () => {
  const { b, us, them } = meet(70), o = men(b, us)[0], t = men(b, them)[0]; t.stance = 'prone'; t.moving = false; const base = spotChance(b, o, t);
  t.firingUntil = b.time + 1; assert.ok(spotChance(b, o, t) > base * 4); t.firingUntil = b.time - 2; const after = spotChance(b, o, t); assert.ok(after > base * 1.3, 'they still look at that spot'); t.firingUntil = -9; t.stance = 'stand'; t.moving = true; assert.ok(spotChance(b, o, t) > base * 2);
});

test('in whole battles most enemies with a clear line are in sight, near ones above all', () => {
  const N = [30, 60, 100].map(() => [0, 0]), shots = [0, 0]; const worst = [];
  for (const [kind, seed] of [['village', 10], ['farmland', 7], ['industrial', 8], ['urban', 5]]) { // a village, fields, yards and streets: enough men of both sides at every distance
    const b = new Battle(makeSpec({ kind, seed, attacker: 'blue', hour: 12 })); for (const s of ['blue', 'red']) b.command(s, { type: 'delegate', on: true }); b.command('blue', { type: 'begin' });
    const took = []; while (b.phase === 'live' && b.time < 330) {
      const t0 = performance.now(); b.step(); took.push(performance.now() - t0); b.drainEvents(); if (b.tick % 30) continue;
      for (const side of ['blue', 'red']) for (const t of b.soldiers) if (t.side !== side && !t.crew && onField(t)) {
        let d = 1e9; for (const o of b.soldiers) if (o.side === side && !o.crew && onField(o)) { const q = Math.hypot(o.x - t.x, o.y - t.y); if (q < d && q < 100 && losBetween(b.map, o, t) > 0.35) d = q; }
        const i = d < 30 ? 0 : d < 60 ? 1 : d < 100 ? 2 : -1, v = b.visible[side].has(t.id); if (i < 0) continue; N[i][0]++; N[i][1] += v; if (i < 2 && t.firingUntil > b.time - 0.6) { shots[0]++; shots[1] += v; }
      }
    }
    // The same battle once more: a step that is slow both times is slow, one that is slow once met a busy machine.
    const again = new Battle(makeSpec({ kind, seed, attacker: 'blue', hour: 12 })); for (const q of ['blue', 'red']) again.command(q, { type: 'delegate', on: true }); again.command('blue', { type: 'begin' });
    for (const ms of took) { const t0 = performance.now(); again.step(); again.drainEvents(); worst.push(Math.min(ms, performance.now() - t0)); }
  }
  const p = N.map(([n, v]) => v / n), said = p.map(v => v.toFixed(2)).join(', '); assert.ok(N.every(([n]) => n > 100), `enough of them: ${N.map(n => n[0])}`);
  assert.ok(p[0] > 0.6, said); assert.ok(p[1] > 0.38, said); assert.ok(p[2] > 0.2 && p[2] < 0.75, said); assert.ok(shots[1] / shots[0] > 0.6, `${(shots[1] / shots[0]).toFixed(2)} of those who fire`);
  worst.sort((a, b) => b - a); assert.ok(worst[5] < 15, `the slowest steps took ${worst.slice(0, 5).map(v => v.toFixed(0))} ms`);
});

test('the first rounds at a man just found go wide, then they have the range', () => {
  const hits = (age, d) => { let n = 0; for (let seed = 1; seed <= 12; seed++) { const { b, us, them } = meet(d, { seed }), s = men(b, us)[0]; run(b, 6); s.xp = 0.6; s.suppression = 0; for (let i = 0; i < 240; i++) { const t = men(b, them)[0]; if (!t) break; t.health = 100; const h = t.health; fireAt(b, s, 'carbine', { e: t, sight: 1, ...(age === null ? {} : { since: b.time - age }) }); if (t.health < h || !onField(t)) n++; t.state = 'ok'; t.health = 100; } } return n; };
  const fresh = hits(0, 60), known = hits(9, 60), near = hits(0, 10), nearKnown = hits(9, 10); assert.ok(known > 40, `${known} hits`);
  assert.ok(fresh < known * 0.75, `${fresh} at first against ${known}`); assert.ok(near > nearKnown * 0.8, `close by it makes no difference: ${near} against ${nearKnown}`);
});
test('a save of round five opens, and its battles start again', () => {
  const o = JSON.parse(JSON.stringify(pack({ world: createWorld(3, { size: 'small' }) }))); assert.equal(o.rules, 11); assert.equal(openSave(JSON.stringify(o)).sameRules, true); o.rules = 5; assert.equal(openSave(JSON.stringify(o)).sameRules, false);
});
