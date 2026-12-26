import test from 'node:test';
import assert from 'node:assert/strict';
import { UNIT_TYPES, KITS } from '../src/data/units.js';
import { T } from '../src/data/tiles.js';
import { Battle } from '../src/tactical/battle.js';
import { createCommander } from '../src/tactical/ai.js';
import { describePlace } from '../src/tactical/intel.js';
import { debrief, sampleReplay } from '../src/tactical/replay.js';
import { makeSpec } from '../tools/lab.mjs';
import { makeSquad, RNG } from '../src/world/roster.js';

const D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), copy = o => JSON.parse(JSON.stringify(o)), KINDS = ['village', 'urban', 'industrial', 'farmland', 'airfield'];
const play = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); const ev = b.drainEvents(); if (each && each(ev, b) === true) return; } };
const start = (spec, on = true) => { const b = new Battle(spec); b.command('blue', { type: 'delegate', on }); b.command('blue', { type: 'begin' }); return b; };
// Only the given teams, and nobody who thinks.
function quiet(kind, seed, blue, red) {
  const spec = makeSpec({ kind, seed, attacker: 'blue' }), rng = new RNG(seed * 77 + 1); spec.hour = 12; spec.forces = { blue: blue.map((t, i) => makeSquad(rng, 'blue', t, `Viper ${i + 1}`)), red: red.map((t, i) => makeSquad(rng, 'red', t, `Fang ${i + 1}`)) };
  const b = new Battle(spec); for (const s of ['blue', 'red']) b.command(s, { type: 'delegate', on: false }); return b;
}

// ---------- prices ----------
test('specialists and kits cost what they are worth', () => {
  assert.deepEqual(['assault', 'at', 'engineer', 'drone', 'command', 'mrap', 'sniper'].map(k => UNIT_TYPES[k].cost), [80, 75, 70, 55, 65, 95, 70]);
  assert.deepEqual(['plates', 'optics', 'radios', 'grenades'].map(k => KITS[k].cost), [25, 20, 12, 10]);
  for (const k of Object.values(KITS)) assert.ok(k.desc.length < 90 && !/[\u2013\u2014]/.test(k.desc), k.desc);
});

// ---------- the recording ----------
test('a replayed shot knows its weapon, an explosion its kind and size', () => {
  const b = start(makeSpec({ kind: 'village', seed: 5, attacker: 'blue' })), fired = new Set(); play(b, 200, ev => { for (const e of ev) if (e.t === 'shot' || e.t === 'launch') fired.add(e.weapon); });
  const got = new Set(); let blasts = 0; for (let t = 0; t < b.recorder.duration; t += 0.1) { const s = sampleReplay(b.recorder, t); for (const k of s.shots) got.add(k.weapon); for (const e of s.explosions) { blasts++; assert.ok(e.kind && e.r > 0); } }
  assert.ok(blasts > 0 && got.size > 3); for (const k of got) assert.ok(fired.has(k), String(k));
});

// ---------- all-clears ----------
const CLEAR = /( is clear| is empty|^Nobody (at|in|on) |Nothing |No enemy here|looks empty)/, words = e => e.text.replace(/^[A-Z][a-z]+ \d+: /, '');
test('a house is clear only when they are in it and have looked around', () => {
  let said = 0, partly = 0, alone = 0;
  for (const [kind, seed] of [['village', 4], ['urban', 2], ['industrial', 5]]) for (const h of quiet(kind, seed, ['engineer'], ['regular']).map.buildings.filter(k => k.name).slice(0, 3)) for (const way of ['breach', 'wall', 'empty']) {
    const b = quiet(kind, seed, ['engineer'], ['regular']), m = b.map, [sq] = b.squadsOf('blue'), [foe] = b.squadsOf('red'), mid = { x: h.x + h.w / 2, y: h.y + h.h / 2 };
    let floor = null; for (let y = h.y; y < h.y + h.h; y++) for (let x = h.x; x < h.x + h.w; x++) if (m.building[y * m.w + x] === h.id && m.tiles[y * m.w + x] === T.FLOOR && (!floor || D({ x, y }, mid) < D(floor, mid))) floor = { x: x + 0.5, y: y + 0.5 };
    const wall = { x: h.x - 0.5, y: mid.y }; if (!floor || !m.walkable(wall.x - 2, wall.y)) continue;
    b._stand(foe, way === 'empty' ? 250 : floor.x, way === 'empty' ? 5 : floor.y, 0); b._stand(sq, clampTo(wall.x - 22, 4, 250), wall.y, 0); b.command('blue', { type: 'begin' }); b.command('red', { type: 'order', squadIds: [foe.id], order: 'ambush', x: foe.x, y: foe.y }); if (way === 'empty') alone++;
    b.command('blue', { type: 'order', squadIds: [sq.id], order: 'move', x: way === 'breach' ? wall.x + 1 : wall.x - 2.5, y: wall.y });
    play(b, 70, ev => { for (const e of ev) if (e.t === 'radio' && e.squadId === sq.id) {
      const men = sq.soldierIds.map(id => b.soldier(id)).filter(s => ['ok', 'pinned'].includes(s.state)), inside = men.filter(s => m.buildingAt(s.x, s.y) === h.id).length;
      if (/ is clear|No enemy here/.test(e.text)) { said++; assert.ok(inside * 2 >= men.length && !sq.task, `${kind} ${seed} ${h.name}: "${e.text}" with ${inside} of ${men.length} inside`); }
      if (/have not been in|we have seen/.test(e.text)) partly++;
    } });
  }
  assert.ok(partly >= alone / 2, `from outside they say what they do see: ${partly} of ${alone}`);
});
const clampTo = (v, a, b) => Math.max(a, Math.min(b, v));

test('nobody calls a place empty while our own map or our own guns say otherwise', () => {
  let n = 0;
  for (const [kind, seed, attacker] of [['village', 12, 'blue'], ['urban', 13, 'red'], ['farmland', 14, 'blue'], ['industrial', 15, 'red']]) {
    const b = start(makeSpec({ kind, seed, attacker })), ours = new Set(b.objectives.filter(o => o.owner === 'blue').map(o => o.name.toLowerCase()));
    play(b, 400, ev => {
      for (const o of b.objectives) if (o.owner !== 'blue') ours.delete(o.name.toLowerCase());
      for (const e of ev) if (e.t === 'radio' && e.side === 'blue' && e.squadId && CLEAR.test(words(e)) && e.x !== undefined) {
        n++; assert.ok(!b.sides.blue.contacts.some(c => D(c, e) < 14 && (c.visible || b.time - c.lastSeen < 15)), `${e.text} at ${b.time}`);
        for (const name of ours) assert.ok(!(/ is clear| is ours/.test(e.text) && e.text.toLowerCase().includes(name)), `no news: ${e.text}`);
      }
    });
  }
  assert.ok(n > 0, 'they still report empty places');
});

// ---------- the debrief ----------
test('debrief: names nobody could know, and counts that match the list of the fallen', () => {
  const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
  for (const [kind, seed, attacker] of [['village', 21, 'blue'], ['urban', 22, 'red'], ['airfield', 23, 'blue'], ['farmland', 24, 'red']]) {
    const b = start(makeSpec({ kind, seed, attacker })); play(b, 1000); const red = b.squadsOf('red').map(q => q.name), fallen = {};
    for (const q of [...b.result.survivors.blue, ...b.result.lost.blue]) fallen[q.name] = q.soldiers.filter(m => m.status === 'dead' && !m.captured).length;
    for (const m of debrief(b)) {
      const text = `${m.title} ${m.detail}`; assert.ok(!red.some(n => text.includes(n)), text); assert.ok(!/undefined|null|NaN|a infantry| an an | a an /.test(text), text);
      const k = /^(\S+ \d+) lost (\w+) men .*?, (\w+) killed/.exec(m.detail); if (k) assert.ok((k[3] === 'all' ? NUM[k[2]] : NUM[k[3]]) <= fallen[k[1]], `${m.detail} against ${fallen[k[1]]}`);
    }
  }
});
test('debrief: a quiet battle starts with the first report', () => {
  let told = 0;
  for (let seed = 3; seed < 12 && !told; seed++) {
    const b = quiet('farmland', seed, ['rifle'], ['militia']), [a] = b.squadsOf('blue'), [r] = b.squadsOf('red'), m = b.map, bare = (x, y) => m.walkable(x, y) && m.def(x, y).conceal < 0.15 && m.buildingAt(x, y) < 0; let at = null;
    for (let y = 20; y < 170 && !at; y += 4) for (let x = 40; x < 170 && !at; x += 4) if (bare(x, y) && bare(x + 60, y) && m.los(x, y, x + 60, y) > 0.9) at = { x, y };
    if (!at) continue; b._stand(a, at.x, at.y, 0); b._stand(r, at.x + 60, at.y, 0); b.command('blue', { type: 'begin' }); b.command('red', { type: 'order', squadIds: [r.id], order: 'move', x: at.x + 30, y: at.y }); // men who walk are seen, men who lie in the grass are not
    play(b, 30, () => b.sides.blue.contacts.some(c => !c.heard)); if (!b.sides.blue.contacts.some(c => !c.heard)) continue;
    b.command('blue', { type: 'withdraw' }); play(b, 400); const first = debrief(b).find(k => k.title === 'First contact'); if (first) { told++; assert.equal(first.kind, 'contact'); assert.match(first.detail, /^Viper 1 reported /); }
  }
  assert.ok(told, 'never told');
});

// ---------- the commander ----------
const inside = (z, p) => p.x > z.x + p.r && p.y > z.y + p.r && p.x < z.x + z.w - p.r && p.y < z.y + z.h - p.r; // well inside the strip where he may deploy
const plan = (b, side) => b.squadsOf(side).map(q => ({ role: q.def.role, x: q.x, y: q.y })), moved = (p, q) => p.filter(a => Math.min(...q.filter(k => k.role === a.role).map(k => D(a, k))) > 6).length / p.length;
test('the same town is held another way in the next battle, and the same battle always the same way', () => {
  let other = 0, n = 0; const styles = new Set();
  for (const kind of KINDS) for (const seed of [3, 4]) {
    const spec = makeSpec({ kind, seed, attacker: 'blue' }), a = new Battle(copy(spec)), again = new Battle(copy(spec)), next = new Battle({ ...copy(spec), id: 'next' });
    assert.deepEqual(plan(again, 'red'), plan(a, 'red')); assert.equal(again.commanders.red.style, a.commanders.red.style); styles.add(a.commanders.red.style); styles.add(next.commanders.red.style);
    n++; if (moved(plan(a, 'red'), plan(next, 'red')) > 0.3) other++;
  }
  assert.equal(styles.size, 3, [...styles].join()); assert.ok(other >= n * 0.7, `${other} of ${n} towns look different`);
});
test('every way of holding a town has somebody in each place, and a strongpoint has the most', () => {
  for (const kind of ['village', 'urban', 'farmland']) for (const style of ['depth', 'forward', 'strong']) {
    const spec = makeSpec({ kind, seed: 6, attacker: 'blue' }); let b = null; for (let i = 0; i < 40 && !(b && b.commanders.red.style === style); i++) b = new Battle({ ...copy(spec), id: 'try' + i });
    const c = b.commanders.red, teams = b.squadsOf('red'), at = o => teams.filter(p => D(p, o) < o.r + 14).length; assert.equal(c.style, style);
    if (teams.filter(q => q.def.role === 'infantry').length > b.objectives.length + 1) for (const o of b.objectives) assert.ok(at(o) || !inside(b.sides.red.zone, o), `${kind} ${style}: nobody at ${o.name}`);
    if (style === 'strong' && c.fort) { const n = id => Object.values(c.role).filter(r => r.obj === id).length; assert.ok(b.objectives.every(o => n(o.id) <= n(c.fort)), `${kind}: ${b.objectives.map(o => `${o.id} ${n(o.id)}`)} fort ${c.fort}`); }
    const posts = Object.values(c.role).filter(r => r.x !== undefined && r.job === 'post').map(r => ({ x: r.fx ?? r.x, y: r.fy ?? r.y })); for (const p of posts) for (const q of posts) assert.ok(p === q || D(p, q) > 2, `${kind} ${style}: two teams sent to one spot`);
  }
});

test('an enemy who holds the ground does not leave a passive player alone', () => {
  let trips = 0, shells = 0;
  for (const [kind, seed] of [['village', 9200], ['farmland', 9200], ['industrial', 9201], ['urban', 9203]]) {
    const b = start(makeSpec({ kind, seed, attacker: 'blue' }), false); play(b, 420); trips += b.commanders.red.trips; assert.ok(b.commanders.red.trips <= 9);
    shells += b.log.filter(l => l.side === 'red' && (l.cmd.kind === 'artillery' || l.cmd.kind === 'recon' || (l.cmd.order === 'fire' && ['mortar', 'mg', 'sniper'].includes(b.squad(l.cmd.squadIds[0]).def.role)))).length;
    for (const o of b.objectives) assert.equal(o.owner, 'red', 'and he does not give his own ground away for it');
  }
  assert.ok(trips >= 5, `${trips} patrols`); assert.ok(shells >= 3, `${shells} times fire on an old mark`);
});

test('a team that has been sent in is not told to lie down a moment later', () => {
  let sent = 0, back = 0;
  for (const [kind, seed, attacker] of [['village', 31, 'blue'], ['urban', 32, 'red'], ['industrial', 33, 'blue'], ['airfield', 34, 'red'], ['farmland', 35, 'blue'], ['village', 36, 'red']]) {
    const b = start(makeSpec({ kind, seed, attacker })), c = b.commanders[attacker], due = new Map(); let logAt = 0;
    play(b, 400, () => {
      const e = c.effort; if (e && e.stage === 'assault') for (const k of e.groups) if (k.state === 'assault' && !k.noted) { k.noted = true; for (const id of k.ids) { due.set(id, { t: b.time + 10, o: b.objectives.find(o => o.id === e.obj) }); sent++; } }
      for (; logAt < b.log.length; logAt++) { const { side, by, cmd } = b.log[logAt], d = cmd.squadIds && due.get(cmd.squadIds[0]); if (side !== attacker || by !== 'ai' || !d || b.time > d.t || cmd.order !== 'defend' || cmd.queue) continue; if (D(cmd, d.o) > d.o.r + 12) { back++; due.delete(cmd.squadIds[0]); } }
    });
  }
  assert.ok(sent > 12, `${sent} sent in`); assert.ok(back <= sent * 0.1, `${back} of ${sent} called back within ten seconds`);
});

test('who runs from shells is not stopped by an order', () => {
  const b = start(makeSpec({ kind: 'village', seed: 41, attacker: 'red' })); play(b, 5); const c = b.commanders.blue, sq = b.squadsOf('blue').find(q => q.kind === 'infantry'); c.sense(); const s = c.infoOf(sq.id);
  sq.task = { kind: 'shelter', at: { x: sq.x, y: sq.y }, until: b.time + 10, spots: null, ran: true, go: 0 }; assert.equal(c.give(s, [{ order: 'move', x: 100, y: 100 }], { force: true }), false); assert.equal(c.free(s) && c.ducking(s), true); c.sense(); assert.ok(c.hail && c.hail.until > b.time);
  sq.task = null; assert.equal(c.give(s, [{ order: 'move', x: 100, y: 100 }], { force: true }), true);
});

test('shells go to where a walking crowd will be, never close to our own men', () => {
  const b = start(makeSpec({ kind: 'farmland', seed: 42, attacker: 'blue' })), c = b.commanders.red, f = { x: 120, y: 100, vx: 1.6, vy: 0 };
  const free = c.aimAhead(f, () => true); assert.ok(free.x > 135 && free.x < 150 && free.y === 100); const tight = c.aimAhead(f, x => x < 128); assert.ok(tight.x >= 120 && tight.x < 128); assert.equal(c.aimAhead(f, () => false), null);
  const still = c.aimAhead({ ...f, vx: 0 }, () => true); assert.equal(still.x, 120); c.level = { ...c.level, lead: false }; assert.equal(c.aimAhead(f, () => true).x, 120);
});

test('the lieutenant leaves one load of shells for the player who only stepped away', () => {
  const b = start(makeSpec({ kind: 'village', seed: 43, attacker: 'blue' }), false); play(b, 20); b.command('blue', { type: 'delegate', on: true }); const c = b.commanders.blue, left = () => b.battery('blue', 'artillery').missions; assert.ok(left() >= 1);
  play(b, 260, () => { if (b.sides.blue.forceMorale > 40) assert.ok(left() >= 1, `nothing left at ${b.time}`); }); assert.equal(c.guest, true);
  const own = start(makeSpec({ kind: 'village', seed: 43, attacker: 'blue' })); play(own, 30); assert.equal(own.commanders.blue.savings, 0, 'his own battle he fights with everything');
});

test('difficulty shows in what he does, and never in what he knows', () => {
  const by = {};
  for (const difficulty of ['easy', 'normal', 'hard']) {
    const r = by[difficulty] = { teams: 0, sides: 0, smoke: 0, recon: 0, think: 0 };
    for (const [kind, seed] of [['village', 51], ['urban', 52], ['industrial', 53], ['farmland', 54], ['urban', 57], ['airfield', 60]]) { // one battle says little, six say enough
      const b = start(makeSpec({ kind, seed, attacker: 'red', difficulty })), c = b.commanders.red; let first = false; r.think += c.level.think;
      play(b, 220, () => { const e = c.effort; if (e && e.stage === 'assault' && !first) { first = true; const go = e.groups.filter(k => k.state === 'assault'); r.sides += go.length; r.teams += go.flatMap(k => k.ids).length; } });
      r.smoke += b.log.filter(l => l.side === 'red' && (l.cmd.order === 'smoke' || l.cmd.kind === 'smoke')).length; r.recon += b.log.filter(l => l.side === 'red' && l.cmd.kind === 'recon').length;
    }
  }
  const text = JSON.stringify(by); assert.ok(by.easy.think > by.normal.think && by.normal.think > by.hard.think); assert.ok(by.easy.teams < by.hard.teams, text); assert.ok(by.easy.sides < by.hard.sides, text); assert.ok(by.easy.smoke < by.hard.smoke, text); assert.equal(by.easy.recon, 0);
});
