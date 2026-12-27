// How the commanders use armour: not alone between houses, never first into an objective, and always somewhere useful.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { makeSpec } from '../tools/lab.mjs';
import { makeSquad, RNG } from '../src/world/roster.js';

const D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), alive = s => ['ok', 'pinned', 'panicked', 'broken'].includes(s.state), HEAVY = ['tank', 'ifv'];
const OWN = { blue: ['rifle', 'rifle', 'assault', 'mg', 'rifle', 'tank', 'ifv'], red: ['regular', 'regular', 'militia', 'mg', 'regular', 'tank', 'ifv'] };
const HIS = { blue: ['regular', 'regular', 'mg', 'rpg', 'militia', 'regular'], red: ['rifle', 'rifle', 'mg', 'at', 'rifle', 'engineer'] };
function battle(kind, seed, attacker, own = OWN[attacker], his = HIS[attacker]) {
  const spec = makeSpec({ kind, seed, attacker }), rng = new RNG(seed * 31 + 7), foe = attacker === 'blue' ? 'red' : 'blue'; spec.hour = 12;
  spec.forces = { [attacker]: own.map((t, i) => makeSquad(rng, attacker, t, `Granite ${i + 1}`)), [foe]: his.map((t, i) => makeSquad(rng, foe, t, `Fang ${i + 1}`)) };
  const b = new Battle(spec); for (const s of ['blue', 'red']) b.command(s, { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); return b;
}
const play = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); const ev = b.drainEvents(); if (each && each(ev) === true) return; } };
// Share of the ground within 24 m that is indoors.
function built(map, x, y) { let n = 0, k = 0; for (let j = -24; j < 24; j += 2) for (let i = -24; i < 24; i += 2) if (map.inside(x + i, y + j)) { n++; if (map.buildingAt(x + i, y + j) >= 0) k++; } return k / n; }
const foot = (b, side) => b.soldiers.filter(s => s.side === side && !s.crew && alive(s)), hulls = (b, side) => b.vehicles.filter(v => v.side === side && !v.gone && v.state === 'ok' && HEAVY.includes(v.type));

test('on the attack armour is hardly ever alone between houses, and it still fights', () => {
  let live = 0, bare = 0, lead = 0, fired = 0, n = 0;
  for (const [kind, seed, side] of [['urban', 3, 'blue'], ['urban', 5, 'red'], ['village', 6, 'blue'], ['village', 8, 'red'], ['industrial', 4, 'blue'], ['industrial', 9, 'red']]) {
    const b = battle(kind, seed, side), shot = new Set();
    play(b, 420, () => {
      if (b.tick % 10) return; const men = foot(b, side); if (men.length < 4 || b.sides[side].withdrawing) return; // the rule is about armour that has infantry to go with
      for (const v of hulls(b, side)) {
        live++; if (v.firingUntil > b.time - 1) shot.add(v.id); if (b.time > 40 && built(b.map, v.x, v.y) > 0.14 && !men.some(s => D(s, v) < 27)) bare++;
        const o = b.objectives.filter(k => k.owner !== side && D(k, v) < 45).sort((p, q) => D(p, v) - D(q, v))[0]; if (o && !men.some(s => D(s, o) < D(o, v) + 3)) lead++;
      }
    });
    n += 2; fired += shot.size;
  }
  assert.ok(live > 1500, `${live} seconds seen`); assert.ok(bare / live < 0.08, `alone between houses ${(100 * bare / live).toFixed(1)}% of the time`);
  assert.ok(lead / live < 0.08, `first at an objective ${(100 * lead / live).toFixed(1)}% of the time`); assert.ok(fired >= n * 0.7, `${fired} of ${n} vehicles fired`);
});

test('armour waits outside until the infantry has been in the streets, and then comes up behind it', () => {
  let entered = 0, looked = 0;
  for (const seed of [2, 3]) { const b = battle('urban', seed, 'blue'), c = b.commanders.blue; play(b, 300, () => {
    if (b.tick % 10 || !c.ground) return;
    for (const v of hulls(b, 'blue')) { const sq = b.squad(v.squadId), k = c.seat[sq.id]; if (!k || k.x === undefined || b.time < 40 || built(b.map, k.x, k.y) < 0.2) continue; entered++; const cell = Math.floor(k.y / 8) * 32 + Math.floor(k.x / 8); if (c.trod[cell] > -900) looked++; }
  }); }
  assert.ok(entered > 20, `it does come into town (${entered})`); assert.ok(looked >= entered * 0.95, `${looked} of ${entered} places had been looked at`);
});

test('when the infantry gets on, armour gets a next place to shoot from', () => {
  let moved = 0; for (const [kind, seed, side] of [['village', 6, 'blue'], ['village', 8, 'red'], ['farmland', 7, 'blue'], ['village', 9, 'blue'], ['farmland', 11, 'red']]) { // some of these fights are over before anybody has to move up: about one in twelve
    const b = battle(kind, seed, side, undefined, side === 'blue' ? ['militia', 'militia'] : ['rifle', 'rifle']), seats = {}; let far = 0, n = 0;
    play(b, 420, () => { if (b.tick % 10 || b.time < 60) return; const men = foot(b, side); for (const v of hulls(b, side)) { n++; if (Math.min(...men.map(s => D(s, v))) > 110) far++; const k = b.commanders[side].seat[v.squadId]; if (k && k.x !== undefined) (seats[v.id] = seats[v.id] || new Set()).add(`${k.x | 0},${k.y | 0}`); } });
    if (Object.values(seats).some(s => s.size >= 2)) moved++; assert.ok(far < n * 0.1, `${kind}: left behind ${far} of ${n} seconds`);
  }
  assert.ok(moved >= 4, `it moved up in ${moved} of 5`);
});

test('without infantry it stays outside and shoots, and goes home when that is over', () => {
  for (const [seed, side] of [[3, 'blue'], [5, 'red']]) {
    const b = battle('urban', seed, side, ['tank', 'ifv']); let deep = 0, n = 0;
    play(b, 960, () => { if (b.tick % 10 || b.time < 30 || b.sides[side].withdrawing) return; for (const v of hulls(b, side)) { n++; if (b.objectives.some(o => D(o, v) < o.r + 4)) deep++; } });
    assert.equal(b.phase, 'over'); assert.ok(b.time < 600, `it took ${b.time | 0} s`); assert.equal(deep, 0, `${deep} of ${n} seconds on an objective in town`);
  }
});

test('in defence a tank stands by a house with infantry near, not on a crossroads', () => {
  let n = 0, wall = 0, near = 0, middle = 0;
  for (const kind of ['village', 'urban', 'industrial']) for (const seed of [2, 5, 7, 11]) {
    const b = battle(kind, seed, 'red', undefined, ['rifle', 'rifle', 'mg', 'rifle', 'at', 'assault', 'tank']), v = b.vehicles.find(k => k.side === 'blue'), m = b.map; play(b, 25); if (v.state !== 'ok') continue; n++;
    let beside = false; for (let r = 2; r < 13 && !beside; r++) for (let a = 0; a < 6.28 && !beside; a += 0.3) beside = m.buildingAt(v.x + Math.cos(a) * r, v.y + Math.sin(a) * r) >= 0; if (beside) wall++;
    if (foot(b, 'blue').some(s => D(s, v) < 35)) near++;
    let arms = 0; for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { let road = 0; for (let k = 6; k <= 18; k += 3) if (m.tile(v.x + x * k, v.y + y * k) === 2) road++; if (road >= 4) arms++; } if (arms >= 3 && m.tile(v.x, v.y) === 2) middle++;
  }
  assert.ok(wall >= n * 0.6, `beside a house in ${wall} of ${n}`); assert.ok(near >= n * 0.75, `infantry near in ${near} of ${n}`); assert.ok(middle <= 1, `${middle} of ${n} in the middle of a crossroads`);
});

test('reinforcing armour follows the same rule', () => {
  const b = battle('urban', 3, 'blue', ['rifle', 'rifle', 'rifle', 'mg', 'assault']), rng = new RNG(5); play(b, 60);
  assert.ok(b.reinforce('blue', [makeSquad(rng, 'blue', 'tank', 'Granite 9')], 'west').ok); let n = 0, bare = 0, seat = false;
  play(b, 240, () => { if (b.tick % 10) return; const v = b.vehicles.find(k => k.side === 'blue' && k.type === 'tank'), men = foot(b, 'blue'); if (!v || v.state !== 'ok' || men.length < 4 || b.sides.blue.withdrawing) return; n++; const k = b.commanders.blue.seat[v.squadId]; if (k && k.x !== undefined) seat = true; if (b.commanders.blue.trod && built(b.map, v.x, v.y) > 0.14 && !men.some(s => D(s, v) < 27)) bare++; });
  assert.ok(n > 30); assert.ok(seat, 'it got a place of its own'); assert.ok(bare <= n * 0.15, `alone between houses for ${bare} of ${n} seconds`);
});

test('the lieutenant says what the armour does, in his own words, and not often', () => {
  const about = /Granite [67]\b/, lines = []; let minutes = 0, most = 0;
  for (const [kind, seed] of [['urban', 3], ['village', 6], ['farmland', 5], ['industrial', 4], ['airfield', 2], ['village', 9]]) {
    const b = battle(kind, seed, 'blue'); let n = 0; play(b, 420, ev => { for (const e of ev) if (e.t === 'radio' && e.side === 'blue' && e.text.startsWith('Lieutenant') && about.test(e.text) && !/leads|enough|moving up to|Sending/.test(e.text)) { lines.push(e.text); n++; } }); minutes += b.time / 60; most = Math.max(most, n / (b.time / 60));
  }
  assert.ok(lines.length >= 4, `${lines.length} lines`); assert.ok(lines.length / minutes < 1, `${(lines.length / minutes).toFixed(2)} a minute`); assert.ok(new Set(lines.map(l => l.replace(/Granite \d|[A-Z][a-z]+ \d+|\d+/g, '#'))).size >= 4, 'varied');
  for (const l of lines) assert.ok(l.length < 150 && !/undefined|null|NaN|[\u2013\u2014]/.test(l), l);
});

test('a battle with armour on both sides comes out of its log the same', () => {
  const b = battle('village', 6, 'blue', undefined, ['regular', 'mg', 'rpg', 'regular', 'ifv', 'technical']); play(b, 60); b.reinforce('blue', [makeSquad(new RNG(8), 'blue', 'ifv', 'Granite 9')], 'west'); play(b, 120);
  const r = Battle.rerun(b.spec, b.log, b.tick); r.run(); assert.equal(r.battle.rng.s, b.rng.s); assert.deepEqual(r.battle.vehicles.map(v => [v.x, v.y, v.hp]), b.vehicles.map(v => [v.x, v.y, v.hp]));
  assert.ok(Object.values(UNIT_TYPES).length > 0);
});
