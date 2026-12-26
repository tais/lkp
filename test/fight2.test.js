// Round two of the battle rules: numbers, rebuilding a battle, warnings, posts, ambushes and the end of a fight.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { T } from '../src/data/tiles.js';
import { SUPPORT } from '../src/data/units.js';
import { MAX_FIELDED } from '../src/core/constants.js';
import { makeSquad, RNG } from '../src/world/roster.js';
import { onField } from '../src/tactical/morale.js';
import { angleDiff, angleTo } from '../src/core/math.js';
import { makeSpec } from '../tools/lab.mjs';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function field(build) {
  const m = new BattleMap(); m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 } };
  m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = [{ id: 'o1', name: 'the church', x: 128, y: 96, r: 10 }];
  if (build) build(m); m.dirty.length = 0; return m;
}
const house = (m, x0, y0, w, h, doors = [], windows = []) => {
  const id = m.buildings.length; m.buildings.push({ id, x: x0, y: y0, w, h, name: null, floors: 1, roof: 1 });
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { m.set(x, y, x === x0 || y === y0 || x === x0 + w - 1 || y === y0 + h - 1 ? T.WALL : T.FLOOR); m.building[m.idx(x, y)] = id; }
  for (const [x, y] of doors) m.set(x, y, T.DOOR); for (const [x, y] of windows) m.set(x, y, T.WINDOW);
};
// Two sides without commanders, each at its own end of an empty field.
function quiet(blue, red, { seed = 5, map = field(), points = 200, attacker = 'blue' } = {}) {
  const rng = new RNG(seed), forces = { blue: blue.map((t, i) => makeSquad(rng, 'blue', t, `Viper ${i + 1}`)), red: red.map((t, i) => makeSquad(rng, 'red', t, `Boar ${i + 1}`)) };
  const b = new Battle({ id: 'b1', seed, territoryId: 't1', name: 'Karford', kind: 'village', biome: 'temperate', attacker, entry: { blue: 'west', red: 'east' }, forces, supportPoints: { blue: points, red: points }, supply: { blue: 1, red: 1 }, hour: 12, links: [] }, { map });
  b.command('red', { type: 'delegate', on: false }); const D = b.sides[b.defender]; D.zone = map.zones[D.edge]; b._deploy(b.defender); for (const q of b.squads) { q.order.type = 'hold'; q.order.done = true; }
  b.command('blue', { type: 'begin' }); return b;
}
const run = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); if (each) each(); } };
const men = (b, sq) => sq.soldierIds.map(id => b.soldier(id)).filter(onField);
const down = (b, sq) => sq.soldierIds.map(id => b.soldier(id)).filter(s => s.state === 'dead' || s.state === 'down').length;
const order = (b, sq, type, x, y, extra = {}) => b.command(sq.side, { type: 'order', squadIds: [sq.id], order: type, x, y, ...extra });
const ceasefire = b => { for (const s of [...b.soldiers, ...b.vehicles]) s.lookAt = 1e9; };
const said = (b, side = 'blue') => b.drainEvents().filter(e => e.t === 'radio' && e.side === side).map(e => e.text);
const digest = b => JSON.stringify([b.tick, b.phase, b.rng.s, b.voice.s, b.soldiers.map(s => [s.id, s.x, s.y, s.state, s.health, s.suppression, s.morale]), b.vehicles.map(v => [v.x, v.y, v.hp, v.state]), b.stats, b.squads.map(q => [q.number, q.order.type, q.status.text]), b.sides.blue.contacts, b.objectives.map(o => o.progress)]);

test('every team has a number that stays, and newcomers take over the numbers of the lost', () => {
  const b = quiet(Array(MAX_FIELDED).fill('rifle'), ['regular', 'regular']); assert.deepEqual(b.squadsOf('blue').map(s => s.number), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); assert.deepEqual(b.squadsOf('red').map(s => s.number), [1, 2]);
  b.reinforce('red', [makeSquad(new RNG(1), 'red', 'militia', 'Fang 1')], 'east'); run(b, 2); assert.equal(b.squadsOf('red').at(-1).number, 3);
  const lost = b.squadsOf('blue')[3]; for (const id of lost.soldierIds) b.soldier(id).state = 'dead'; run(b, 1); b.reinforce('blue', [makeSquad(new RNG(2), 'blue', 'rifle', 'Raven 1')], 'west'); run(b, 2);
  const last = b.squadsOf('blue').at(-1); assert.equal(last.name, 'Raven 1'); assert.equal(last.number, 4); assert.equal(lost.number, 4);
});

test('a battle is rebuilt in slices from its log, with the orders of the AI left out', () => {
  const spec = makeSpec({ kind: 'village', seed: 31, attacker: 'red' }), b = new Battle(spec), foot = b.squadsOf('blue').filter(s => s.kind === 'infantry');
  order(b, foot[0], 'ambush', foot[0].x, foot[0].y); b.command('blue', { type: 'begin' }); run(b, 14); order(b, foot[1], 'move', foot[1].x + 10, foot[1].y); run(b, 11); b.command('blue', { type: 'support', kind: 'artillery', x: 128, y: 96 });
  b.command('blue', { type: 'delegate', on: true }); run(b, 30); b.command('blue', { type: 'delegate', on: false }); order(b, foot[0], 'fire', 128, 96); // the last order is as old as the save itself
  const saved = JSON.parse(JSON.stringify({ spec, log: b.log.filter(e => e.by !== 'ai'), tick: b.tick, s: b.rng.s }));
  const r = Battle.rerun(saved.spec, saved.log, saved.tick); let left = Infinity, slices = 0;
  while ((left = r.run(100)) > 0) { slices++; r.battle.drainEvents(); assert.equal(left, saved.tick - r.battle.tick); }
  assert.ok(slices >= 4); assert.equal(r.run(100), 0, 'asking again changes nothing'); assert.equal(r.battle.rng.s, saved.s); assert.equal(digest(r.battle), digest(b));
  run(b, 10); run(r.battle, 10); assert.equal(digest(r.battle), digest(b), 'and it goes on in the same way');
});

test('a team in its post goes back to the same order, place and facing when a fire order ends', () => {
  for (const type of ['defend', 'ambush']) {
    const b = quiet(['rifle'], ['regular']), sq = b.squads[0]; b._stand(sq, 60, 96, 0); b._stand(b.squads[1], 250, 50, Math.PI); ceasefire(b);
    order(b, sq, type, 60, 96, { facing: -Math.PI / 2 }); run(b, 14); assert.ok(sq.settled); const post = sq.order, spots = men(b, sq).map(s => ({ x: s.x, y: s.y }));
    order(b, sq, 'fire', 110, 96); assert.equal(sq.order.type, 'fire'); order(b, sq, 'fire', 110, 90); men(b, sq)[2].x += 5; run(b, 80);
    assert.equal(sq.order, post, 'the very same order'); assert.equal(sq.order.facing, -Math.PI / 2); assert.ok(sq.settled); men(b, sq).forEach((s, i) => assert.ok(dist(s, spots[i]) < 1.5, `man ${i} is ${dist(s, spots[i]).toFixed(1)} m off`));
    order(b, sq, 'fire', 110, 96); run(b, 1); b.command('blue', { type: 'cancel', squadIds: [sq.id] }); assert.equal(sq.order.type, 'hold', 'stop means stop');
    order(b, sq, type, 60, 96); run(b, 10); order(b, sq, 'fire', 110, 96); order(b, sq, 'move', 80, 96); run(b, 40); assert.equal(sq.order.type, 'hold', 'a new order replaces the post');
  }
});

test('shells announce themselves to both sides, about where and never exactly', () => {
  for (const side of ['blue', 'red']) {
    const b = quiet(['rifle'], ['regular']); b._stand(b.squads[1], 200, 60, Math.PI); ceasefire(b); const at = side === 'blue' ? { x: 201, y: 62 } : { x: 21, y: 97 }; if (side === 'red') b._stand(b.squads[0], 22, 96, 0);
    assert.ok(b.command(side, { type: 'support', kind: 'artillery', ...at }).ok); const seen = [], booms = [], text = [];
    run(b, SUPPORT.artillery.delay + 12, () => { for (const e of b.drainEvents()) if (e.t === 'incoming') seen.push({ ...e, at: b.time }); else if (e.t === 'explosion') booms.push(b.time); else if (e.t === 'radio' && e.side === 'blue') text.push(e.text); });
    assert.equal(seen.length, 1); const e = seen[0]; assert.equal(e.side, side); assert.equal(e.kind, 'artillery'); assert.equal(e.vis, true); assert.ok(e.eta >= 4 && e.eta <= 5); assert.ok((e.x - 8) % 16 === 0 && (e.y - 8) % 16 === 0); assert.ok(dist(e, at) < 12);
    assert.equal(booms.length, 10); assert.ok(booms[0] > e.at + 1 && booms[2] >= e.at + 4, 'two ranging rounds, then the rest'); if (side === 'red') assert.ok(text.some(t => /incoming|shells coming/i.test(t)), text.join('|'));
  }
  const b = quiet(['rifle'], ['regular']); ceasefire(b); b.command('red', { type: 'support', kind: 'airstrike', x: 60, y: 96 }); const t = []; run(b, 22, () => { for (const e of b.drainEvents()) if (e.t === 'incoming' || e.t === 'explosion') t.push([e.t, e.kind, b.time]); });
  assert.deepEqual(t.map(e => e.slice(0, 2)), [['incoming', 'airstrike'], ['explosion', 'bomb']]); assert.ok(t[1][2] - t[0][2] >= 4);
});

test('when a side leaves the player hears it', () => {
  const b = quiet(['rifle'], ['regular']); run(b, 2); b.drainEvents(); b.command('red', { type: 'withdraw' }); const e = b.drainEvents(); assert.ok(e.some(k => k.t === 'withdraw' && k.side === 'red')); assert.ok(e.some(k => k.t === 'radio' && k.side === 'blue' && /pulling out/i.test(k.text)));
});

test('a round from an unseen rifle is felt where it lands, without giving the rifle away', () => {
  const shots = [];
  for (let seed = 1; seed <= 6; seed++) {
    const b = quiet(['rifle'], ['sniper', 'mg'], { seed, map: field(m => { for (let y = 60; y < 130; y++) for (let x = 146; x < 152; x++) m.set(x, y, T.BUSH); }) }); b._stand(b.squads[0], 40, 96, 0); b._stand(b.squads[1], 148, 90, Math.PI); b._stand(b.squads[2], 148, 104, Math.PI); for (const q of b.squads.slice(1)) order(b, q, 'fire', 42, 96);
    run(b, 40, () => { for (const e of b.drainEvents()) if (e.t === 'shot' && e.side === 'red') { assert.ok(!(e.vis && e.felt)); if (e.felt) { assert.ok(b.visAt(e.tx, e.ty)); shots.push({ off: angleDiff(angleTo(e.x, e.y, e.tx, e.ty), e.dir), k: `${seed} ${e.weapon} ${Math.floor(b.time / 15)}` }); } } });
  }
  assert.ok(shots.length > 40, `${shots.length} rounds felt`); for (const s of shots) assert.ok(Math.abs(s.off) > 0.17 && Math.abs(s.off) < 0.27, 'ten to fifteen degrees off');
  const by = {}; for (const s of shots) (by[s.k] ||= []).push(s.off); for (const k in by) assert.ok(Math.max(...by[k]) - Math.min(...by[k]) < 1e-6, 'the same error for a while'); assert.ok(new Set(shots.map(s => s.off.toFixed(4))).size > 2, 'but not for ever');
});

test('an ambush is decided in its first seconds, from any kind of cover', () => {
  const scenes = {
    hedge: m => { for (let y = 80; y < 112; y++) m.set(100, y, T.HEDGE); }, wall: m => { for (let y = 80; y < 112; y++) m.set(100, y, T.LOWWALL); },
    house: m => house(m, 88, 88, 13, 15, [[88, 95], [94, 88], [94, 102]], [[100, 90], [100, 93], [100, 96], [100, 99], [100, 101]]),
  };
  for (const type of ['rifle', 'mg', 'assault']) {
    let in3 = 0, in6 = 0, late = 0, n = 0;
    for (const k in scenes) for (let seed = 1; seed <= 8; seed++) { // they walk up to a team that has been lying there for a while
      const b = quiet([type], ['regular'], { seed, map: field(scenes[k]) }), [p, q] = b.squads; b._stand(p, 97, 96, 0); b._stand(q, 252, 186, 0); order(b, p, 'ambush', 96, 96, { facing: 0 }); run(b, 14);
      b._stand(q, 170, 94, Math.PI); order(b, q, 'move', 60, 96); let first = null, foe = false, a = null, c = null;
      run(b, 90, () => { for (const e of b.drainEvents()) if (e.t === 'shot') { if (e.side === 'blue') first ??= b.time; else if (first === null) foe = true; } if (first !== null && a === null && b.time >= first + 3) a = down(b, q); if (first !== null && c === null && b.time >= first + 6) c = down(b, q); });
      assert.notEqual(first, null, `${type} behind the ${k} never opened fire`); n++; in3 += a ?? down(b, q); in6 += c ?? down(b, q); if (foe) late++;
    }
    assert.ok(in3 / n > (type === 'assault' ? 0.6 : 0.7) && in3 / n < 2, `${type}: ${(in3 / n).toFixed(2)} down in 3 s`); assert.ok(in6 / n > 1 && in6 / n < 3.3, `${type}: ${(in6 / n).toFixed(2)} down in 6 s`); assert.ok(late <= n * 0.1, `${type}: they shot first ${late} times of ${n}`);
  }
});

test('a poor place for an ambush is named, a good one is not', () => {
  const b = quiet(['rifle', 'rifle'], ['regular'], { map: field(m => { for (let y = 86; y < 106; y++) for (let x = 94; x < 104; x++) m.set(x, y, T.BUSH); }) }), [p, q] = b.squads; ceasefire(b); b._stand(p, 60, 60, 0); b._stand(q, 98, 96, 0);
  order(b, p, 'ambush', 60, 60); order(b, q, 'ambush', 98, 96); run(b, 20); const t = said(b).filter(k => /see us here|poor place/.test(k)); assert.equal(t.length, 1); assert.match(t[0], /Viper 1/);
});

test('nobody wastes rifle fire on armour, and a missile team waits until it sees the tank', () => {
  const report = (sq, foe, x, y) => ({ id: 'x1', side: 'blue', kind: 'tank', count: 1, x, y, error: 5, confidence: 0.9, firstSeen: 0, lastSeen: 0, visible: false, heard: false, sourceSquadId: sq.id, _truth: { squadId: foe.id } });
  const road = m => { for (let y = 60; y < 140; y++) m.set(135, y, T.WALL); };
  for (const type of ['rifle', 'mg']) {
    const b = quiet([type], ['tank']), [p, q] = b.squads; b._stand(p, 60, 96, 0); b._stand(q, 150, 96, Math.PI); b.vehicles[0].lookAt = 1e9; order(b, p, 'defend', 60, 96); run(b, 12); const c = report(p, q, q.x, q.y); b.sides.blue.contacts.push(c);
    b.drainEvents(); const shots = b.stats.blue.shots; order(b, p, 'fire', c.x, c.y, { contactId: c.id }); assert.ok(said(b).some(t => /nothing that hurts a tank|bounce off a tank/.test(t))); run(b, 30); assert.equal(b.stats.blue.shots, shots); assert.equal(p.order.type, 'defend', 'and they stay in their post');
  }
  const b = quiet(['at', 'mg'], ['tank'], { map: field(road) }), [p, g, q] = b.squads; b._stand(p, 60, 96, 0); b._stand(g, 60, 110, 0); b._stand(q, 150, 96, Math.PI); b.vehicles[0].lookAt = 1e9;
  b.sides.blue.contacts.push(report(p, q, 150, 96));
  order(b, p, 'fire', 150, 96, { contactId: 'x1' }); order(b, g, 'fire', 150, 96, { contactId: 'x1' }); run(b, 10); assert.equal(b.stats.blue.shots, 0, 'not a round at a tank nobody sees'); assert.equal(p.order.type, 'fire'); assert.equal(p.status.text, 'Waiting for a clear shot at the tank'); assert.notEqual(g.order.type, 'fire');
  for (let y = 60; y < 140; y++) b.map.set(135, y, T.GRASS); let missiles = 0; run(b, 30, () => { for (const e of b.drainEvents()) if (e.t === 'launch' && e.weapon === 'atgm') missiles++; }); assert.ok(missiles > 0, 'now they fire');
  // A pickup has no armour to speak of: rifles may shoot at it.
  const c = quiet(['rifle'], ['technical']); c._stand(c.squads[0], 60, 96, 0); c._stand(c.squads[1], 110, 96, Math.PI); c.vehicles[0].lookAt = 1e9; run(c, 6); const car = c.sides.blue.contacts.find(k => k.kind === 'vehicle'); assert.ok(car); const n = c.stats.blue.shots; order(c, c.squads[0], 'fire', car.x, car.y, { contactId: car.id }); run(c, 10); assert.ok(c.stats.blue.shots > n);
});

test('smoke: pinned men say that they are pinned, and nobody runs before the cloud stands', () => {
  const b = quiet(['rifle'], ['mg']), sq = b.squads[0]; b._stand(sq, 90, 96, 0); ceasefire(b); run(b, 1); const push = () => { for (const s of men(b, sq)) { s.suppression = 95; s.hitAt = b.time; s.morale = 70; } sq.cause = { x: 180, y: 96, weapon: 'gpmg', squadId: b.squads[1].id, time: b.time, weight: 50 }; };
  run(b, 2, push); assert.ok(sq.pinned); b.drainEvents(); order(b, sq, 'smoke', 104, 96); run(b, 8, push); let t = said(b); assert.ok(!t.some(k => /as far as/.test(k)), t.join('|')); assert.ok(t.some(k => /machine gun/.test(k) && /(throw it yet|smoke as soon)/.test(k)), t.join('|'));
  assert.match(sq.status.text, /^Pinned: machine gun.*\. Smoke as soon as we can$/); assert.equal(b.smokes.length, 0); run(b, 40); assert.ok(b.map.smoke.some(v => v > 0) || b.smokes.length, 'and they do throw it when they can');

  const c = quiet(['rifle'], ['mg']), p = c.squads[0]; c._stand(p, 90, 96, 0); ceasefire(c); order(c, p, 'smoke', 106, 96); order(c, p, 'fast', 130, 96, { queue: true }); let out = null; run(c, 14, () => { if (out === null && p.order.type === 'fast') out = c.time; if (out === null && c.time > 2) assert.equal(p.status.text, 'Waiting for the smoke'); });
  assert.ok(out > 3.5 && out < 8, `they left after ${out} s`); assert.ok(c.map.los(92, 96, 130, 96) < 0.1, 'behind a closed curtain');
});

test('a hand grenade never comes back to the man who threw it', () => {
  let n = 0;
  for (let seed = 1; seed <= 40; seed++) { // out of a window at men close by, with walls all around to bounce off
    const b = quiet(['assault'], ['militia'], { seed, map: field(m => { house(m, 90, 88, 10, 12, [[90, 94]], [[99, 90], [99, 94], [99, 97]]); house(m, 106, 88, 10, 12, [[106, 94]], [[106, 91], [106, 97]]); }) }), [p, q] = b.squads; b._stand(p, 96, 94, 0); b._stand(q, 110, 94, Math.PI);
    run(b, 25, () => { for (const e of b.drainEvents()) if (e.t === 'launch' && e.weapon === 'frag') { n++; assert.ok(Math.hypot(e.x - e.tx, e.y - e.ty) > 5.5, `${Math.hypot(e.x - e.tx, e.y - e.ty).toFixed(1)} m`); } });
  }
  assert.ok(n > 20, `${n} grenades`);
});

test('men run from shells and come back to their post, unless they lie in ambush', () => {
  let ran = 0, lost = 0, all = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const b = quiet(['rifle', 'rifle'], ['regular'], { seed }), [p, q] = b.squads; ceasefire(b); b._stand(p, 90, 96, 0); b._stand(q, 90, 160, 0); order(b, p, 'defend', 90, 96); order(b, q, 'ambush', 90, 160); run(b, 14); const post = p.order, at = { x: p.x, y: p.y }, spots = Object.fromEntries(men(b, p).map(s => [s.id, { x: s.x, y: s.y }])), lie = { x: q.x, y: q.y };
    b.command('red', { type: 'support', kind: 'artillery', x: at.x, y: at.y }); run(b, SUPPORT.artillery.delay - 0.5); if (dist(p, at) > 4.5) ran++; assert.match(p.status.text, /shells|Pinned|Broken|Shaken/); run(b, 45); lost += down(b, p); all += 5;
    if (men(b, p).length > 2 && !p.breaks) { assert.equal(p.order, post); for (const s of men(b, p)) assert.ok(dist(s, spots[s.id]) < 3, `seed ${seed}: a man stands ${dist(s, spots[s.id]).toFixed(1)} m from his spot`); }
    const had = down(b, q); b.command('red', { type: 'support', kind: 'artillery', x: lie.x + 26, y: lie.y }); run(b, SUPPORT.artillery.delay); if (!q.broken && down(b, q) === had) assert.ok(dist(q, lie) < 5, "a man may roll behind a bush, the team stays");
  }
  assert.ok(ran >= 9, `${ran} of 10 ran`); assert.ok(lost / all < 0.35, `${lost} of ${all} men lost`);
});

test('a defender may stand on every place he owns, also in front of his line', () => {
  let front = 0;
  for (let i = 0; i < 10; i++) {
    const b = new Battle(makeSpec({ kind: ['village', 'urban', 'industrial', 'farmland', 'airfield'][i % 5], seed: 400 + i, attacker: 'red' })), z = b.sides.blue.zone, sq = b.squadsOf('blue').find(s => s.kind === 'infantry');
    for (const o of b.objectives) {
      const out = o.x < z.x || o.y < z.y || o.x > z.x + z.w || o.y > z.y + z.h; if (out) front++;
      const r = b.command('blue', { type: 'deploy', squadId: sq.id, x: o.x, y: o.y }); assert.ok(r.ok, `${o.name}: ${r.reason}`); for (const s of men(b, sq)) assert.ok(dist(s, o) < o.r + 12);
    }
    const A = b.sides.red.zone; assert.equal(Math.min(A.w, A.h), 18, 'the attacker starts at the edge');
  }
  assert.ok(front >= 2, `${front} places in front of the line`);
});

test('a force that is left alone while leaving has got away after about twenty seconds, one that is shot at has not', () => {
  const go = chase => { const b = quiet(['rifle', 'mg'], ['regular', 'regular']); b._stand(b.squads[2], 150, 96, Math.PI); b._stand(b.squads[3], 150, 110, Math.PI); ceasefire(b); run(b, 2); b.command('red', { type: 'withdraw' }); const t0 = b.time; run(b, 170, () => { if (chase && b.time - t0 < 25) for (const q of b.squadsOf('red')) q.contactUntil = b.time + 4; }); return { b, t: b.time - t0 }; };
  const calm = go(false), chased = go(true); assert.equal(calm.b.result.reason, 'withdraw'); assert.equal(calm.b.result.winner, 'blue'); assert.ok(calm.t >= 19 && calm.t < 22, `${calm.t} s`); assert.ok(chased.t > 30, `${chased.t} s`);
});

test('the numbers in the result are those of the lists of names', () => {
  let left = 0;
  for (let i = 0; i < 4; i++) {
    const spec = makeSpec({ kind: ['village', 'urban', 'farmland', 'industrial'][i % 4], seed: 700 + i, attacker: i % 2 ? 'red' : 'blue' }), b = new Battle(spec); b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); run(b, 960, () => b.drainEvents()); assert.ok(b.result);
    for (const side of ['blue', 'red']) {
      const was = {}; for (const r of spec.forces[side]) for (const s of r.soldiers) was[`${r.id} ${s.id}`] = s.status; let killed = 0, captured = 0, wounded = 0;
      for (const r of [...b.result.survivors[side], ...b.result.lost[side]]) for (const s of r.soldiers) { const old = was[`${r.id} ${s.id}`]; if (s.status === 'dead' && old !== 'dead') s.captured ? captured++ : killed++; if (s.status === 'wounded' && old === 'ok') wounded++; }
      const S = b.result.stats[side]; assert.equal(S.killed, killed); assert.equal(S.captured, captured); assert.equal(S.wounded, wounded); left += captured;
    }
  }
  assert.ok(left > 0, 'some were left behind');
});

test('men learn from a battle', () => {
  const b = quiet(['rifle'], ['regular']); for (const s of b.soldiers) if (s.side === 'red') { s.state = 'dead'; s.health = 0; } b.soldier(b.squads[0].soldierIds[0]).kills = 2; b.tick = 1800; b.time = 180; const was = b.squads[0].roster.soldiers.map(s => s.xp); run(b, 2);
  const now = b.result.survivors.blue[0].soldiers.map(s => s.xp); assert.ok(now[0] - was[0] > 0.1, `the one with two kills gained ${(now[0] - was[0]).toFixed(3)}`); assert.ok(now[1] - was[1] > 0.06 && now[1] - was[1] < 0.1, `the others ${(now[1] - was[1]).toFixed(3)}`);
});
