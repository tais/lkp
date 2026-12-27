// The bar that says who is winning, what it may know, and the report in numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { debrief } from '../src/tactical/replay.js';
import { createWorld } from '../src/world/world.js';
import { odds } from '../src/ui/odds.js';
import { battleMood, squadReport, losses } from '../src/ui/format.js';
import { makeSpec } from '../tools/lab.mjs';

const start = spec => { const b = new Battle(spec); b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); return b; };
const play = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end) { b.step(); if (each) each(b); b.drainEvents(); } };

test('at the start equal forces are even, and a report of a strong enemy pushes the bar to his side', () => {
  for (const attacker of ['blue', 'red']) {
    const spec = makeSpec({ kind: 'village', seed: 5, attacker }), at = reported => odds(new Battle({ ...spec, reported })).share;
    assert.ok(Math.abs(at(1) - 0.5) < 0.13, `${attacker} ${at(1)}`); assert.ok(at(2) < at(1) - 0.2); assert.ok(at(0.5) > at(1) + 0.2); assert.equal(at(undefined), at(1), 'an older battle has no report in it');
  }
});
test('the bar follows the ground, our losses and what we see fall, and never leaves its frame', () => {
  const b = start(makeSpec({ kind: 'village', seed: 5, attacker: 'blue' })), was = odds(b).share, S = b.sides.blue;
  b.objectives[0].owner = 'blue'; assert.ok(odds(b).share > was, 'an objective taken'); b.objectives[0].owner = 'red'; S.saw.worth += S.first * 0.4; const up = odds(b).share; assert.ok(up > was + 0.1, 'they lose men'); S.saw.arrived = 1; assert.ok(odds(b).share < up, 'fresh enemies'); S.saw.arrived = 0; S.saw.worth = 0;
  for (const s of b.soldiers) if (s.side === 'blue' && Number(s.id.replace(/\D/g, '')) % 2) s.state = 'dead'; assert.ok(odds(b).share < was - 0.1, 'we lose men'); S.saw.worth = 1e6; const o = odds(b); assert.ok(o.share <= 0.96 && o.theirs > 0, 'nobody can say that nothing is left'); b.time = b.timeLimit; S.saw.worth = 0; assert.ok(odds(b).share < 0.2, 'the clock is on the side of the defender');
});
test('only what our men saw counts: a truth nobody saw does not move the bar', () => {
  const b = start(makeSpec({ kind: 'farmland', seed: 8, attacker: 'blue' })), was = odds(b); for (const s of b.soldiers) if (s.side === 'red') s.state = 'dead'; for (const q of b.squads) if (q.side === 'red') q.broken = true; b.sides.red.forceMorale = 3; const now = odds(b); assert.equal(now.share, was.share); assert.equal(now.theirs, was.theirs);
});
test('what falls in sight is counted once and only then, and the count is the same after a rerun', () => {
  const spec = makeSpec({ kind: 'village', seed: 16, attacker: 'blue' }), b = new Battle(spec); let men = 0, wrecks = 0; b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' });
  const held = new Set(); // a prisoner who is hit does not count again
  while (b.phase === 'live' && b.time < 320) { for (const s of b.soldiers) if (s.state === 'surrendered') held.add(s.id); b.step(); for (const e of b.drainEvents()) if (e.side === 'red' && e.t === 'casualty' && e.vis) men += held.has(e.soldierId) ? 0 : 1; else if (e.t === 'wreck' && b.vehicle(e.vehicleId).side === 'red' && e.vis) wrecks++; }
  const { saw } = b.sides.blue; assert.ok(men > 3); assert.ok(saw.men <= men && saw.men >= men - 1, `${saw.men} of ${men}`); assert.ok(saw.vehicles <= wrecks); assert.ok(saw.worth > 0 && saw.worth < b.sides.red.committed * 1.05);
  const again = Battle.rerun(spec, b.log, b.tick); again.run(); assert.deepEqual(again.battle.sides.blue.saw, saw);
});
test('the bar picks the winner in most battles, and the words of the tabs are its words', () => {
  let right = 0, clear = 0; for (let seed = 1; seed < 13; seed++) { const b = start(makeSpec({ kind: ['village', 'urban', 'farmland'][seed % 3], seed, attacker: seed % 2 ? 'blue' : 'red', ratio: seed % 4 < 2 ? 0.7 : 1.5 })); let last = null; play(b, 1500, q => { if (q.tick % 50 === 0 && q.phase === 'live') { last = odds(q); assert.equal(battleMood(q).text, last.text); assert.ok(last.share >= 0.04 && last.share <= 0.96); } }); if (last.key !== 'even') { clear++; if ((last.share > 0.5) === (b.result.winner === 'blue')) right++; } }
  assert.ok(clear >= 7, `${clear} clear`); assert.ok(right / clear >= 0.7, `${right} of ${clear}`);
});
test('the world tells a battle what the reports said, wrong or not, and 1 when nobody knew', () => {
  let told = 0; for (let seed = 1; seed < 7; seed++) { const w = createWorld(seed, { size: 'small' }); let spec = null; for (let i = 0; i < 90 * 30 && !spec; i++) { w.step(1 / 30); for (const e of w.drainEvents()) if (e.t === 'battle') spec = e.spec; } if (!spec) continue; assert.ok(spec.reported >= 0.33 && spec.reported <= 3, String(spec.reported)); if (spec.reported !== 1) told++; } assert.ok(told > 0);
});
test('the report counts per squad what the list of losses counts together, and the moments name squads, not men', () => {
  for (const [kind, seed, attacker] of [['village', 21, 'blue'], ['urban', 22, 'red']]) {
    const b = start(makeSpec({ kind, seed, attacker })); play(b, 1500); const all = losses(b, b.result), list = squadReport(b, b.result, { promotions: [{ squad: b.squadsOf('blue')[0].name, name: b.soldier(b.squadsOf('blue')[0].soldierIds[0]).name, rank: 4 }], teams: [{ squad: b.squadsOf('blue')[1].name, level: 'veteran' }] }), sum = k => list.reduce((n, q) => n + q[k], 0);
    assert.deepEqual([sum('killed'), sum('wounded'), sum('missing')], [all.killed.length, all.wounded.length, all.missing.length]); assert.equal(list.filter(q => q.wreck).length, all.vehicles); assert.equal(list[0].up, 1); assert.equal(list[0].men[0].rank, 4); assert.equal(list[1].level, 'veteran');
    const names = b.soldiers.map(s => s.name); for (const m of debrief(b)) for (const n of names) assert.ok(!`${m.title} ${m.detail}`.includes(n), `${n} in ${m.detail}`);
  }
});
