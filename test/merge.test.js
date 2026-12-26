// Where two versions of the game met: upper floors, field works and artillery from one, the new fight, the levels and the saved battles
// from the other. Each test holds a place where they touch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { bears, stepMovement } from '../src/tactical/movement.js';
import { upOf } from '../src/tactical/height.js';
import { packBattle, rebuild } from '../src/save.js';
import { createWorld, World, LEVELS } from '../src/world/world.js';
import { makeSquad, RNG } from '../src/world/roster.js';
import { SUPPORT, UNIT_TYPES } from '../src/data/units.js';
import { T } from '../src/data/tiles.js';

// Enough of a canvas for the drawing code to run without a browser.
class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() {
  const own = { canvas: this, globalAlpha: 1, getTransform: () => ({ a: 1 }), measureText: s => ({ width: s.length * 7 }), createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), createPattern: () => null };
  return this.ctx ||= new Proxy(own, { get: (o, k) => (k in o ? o[k] : typeof k === 'symbol' ? undefined : () => {}), has: () => true });
} }
globalThis.OffscreenCanvas = FakeCanvas;
const { Terrain } = await import('../src/render/terrain.js'), { BattleView } = await import('../src/render/battleView.js');

const clone = v => JSON.parse(JSON.stringify(v)), dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), rng = new RNG(8), force = (side, list) => list.map(t => makeSquad(rng, side, t));
const spec = (o = {}) => ({ id: 'm', seed: 12, territoryId: 't', name: 'X', kind: 'village', biome: 'temperate', attacker: 'red', entry: { red: 'west', blue: 'east' }, forces: { blue: force('blue', ['rifle', 'rifle', 'mg', 'at', 'sniper', 'assault']), red: force('red', ['regular', 'regular', 'mg', 'rpg', 'militia']) }, supportPoints: { blue: 60, red: 60 },
  fire: { blue: { guns: [{ squadId: 'x', territoryId: 't', place: 'X' }], fields: 1 }, red: { guns: [{ squadId: 'y', territoryId: 'q', place: 'Q' }], fields: 0 } }, supply: { blue: 1, red: 1 }, hour: 12, links: [], ...o });
const men = (b, q) => q.soldierIds.map(id => b.soldier(id)).filter(s => s.state === 'ok' || s.state === 'pinned');
const run = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); if (each) each(); } };

// ---------- the log ----------
test('a saved battle comes back exactly: works, guns that come and go, floors, reinforcements and the cheat', () => {
  const b = new Battle(spec({ works: 3, difficulty: 'hard' })), say = cmd => { const r = b.command('blue', cmd); assert.ok(r.ok, `${cmd.type}: ${r.reason}`); }, [p, q] = b.squadsOf('blue'), post = b.sides.blue.zone.spots.find(s => s.works);
  if (post) say({ type: 'deploy', squadId: p.id, x: post.x, y: post.y }); say({ type: 'floor', squadIds: [q.id], up: false }); say({ type: 'delegate', on: true }); say({ type: 'begin' }); run(b, 20);
  assert.ok(b.setFire('blue', { guns: [], fields: 1 }).ok); assert.match(b.command('blue', { type: 'support', kind: 'artillery', x: 100, y: 90 }).reason, /battery/); run(b, 6); assert.ok(b.setFire('blue', { guns: [{ squadId: 'z', territoryId: 'q', place: 'Q' }], fields: 0 }, 40).ok);
  assert.ok(b.reinforce('red', force('red', ['militia', 'battery']), 'north').ok); say({ type: 'floor', squadIds: [q.id], up: true }); say({ type: 'cheat', what: 'support', on: true }); say({ type: 'support', kind: 'artillery', x: 100, y: 90 }); run(b, 30);
  const rec = clone(packBattle(b)), it = rebuild(rec); let r; do r = it.next(); while (!r.done); assert.ok(r.value, 'the same dice, and everybody where he was'); const c = r.value;
  for (const s of b.soldiers) { const m = c.soldier(s.id); assert.deepEqual([m.up, m.state, m.x, m.y], [s.up, s.state, s.x, s.y]); } assert.equal(c.sides.blue.support, b.sides.blue.support); assert.deepEqual(c.sides.blue.fire, b.sides.blue.fire);
  run(b, 20); run(c, 20); assert.equal(c.rng.s, b.rng.s, 'and it goes on in the same way');
});
test('endless support is a command: everything is always ready, and switching it off leaves ordinary guns', () => {
  const b = new Battle(spec()); assert.equal(b.command('blue', { type: 'cheat', what: 'wings', on: true }).ok, false); assert.ok(b.command('blue', { type: 'cheat', what: 'support', on: true }).ok); b.command('blue', { type: 'begin' }); const had = b.sides.blue.support;
  for (let i = 0; i < 4; i++) assert.ok(b.command('blue', { type: 'support', kind: 'airstrike', x: 60 + i * 9, y: 60 }).ok); b.setFire('blue', { guns: [], fields: 1 }, 30); assert.equal(b.battery('blue', 'airstrike').missions, 2); assert.equal(b.sides.red.endless, false, 'only ours'); assert.ok(had > 0); assert.deepEqual(b.sides.blue.fired, []);
  assert.ok(b.command('blue', { type: 'cheat', what: 'support', on: false }).ok); b.command('blue', { type: 'support', kind: 'recon', x: 60, y: 60 }); assert.equal(b.battery('blue', 'recon').missions, 1); assert.equal(b.log.filter(e => e.cmd.type === 'cheat').length, 2);
});
test('a battery never stands on the battlefield, not even when somebody sends one', () => {
  const b = new Battle(spec({ forces: { blue: force('blue', ['rifle', 'battery']), red: force('red', ['regular', 'battery']) } })); assert.ok(b.squads.every(q => q.type !== 'battery')); assert.equal(b.reinforce('blue', force('blue', ['battery']), 'east').ok, false); assert.equal(b.squadsOf('blue').length, 1);
  b.command('blue', { type: 'begin' }); b.command('red', { type: 'withdraw' }); run(b, 300); assert.equal(b.result.survivors.blue.filter(r => r.type === 'battery').length, 2, 'both come home');
});

// ---------- upper floors ----------
function town(edit = () => {}, o = {}) { // open ground with one tall house, and nobody else's plans
  const m = new BattleMap(256, 192); m.kind = 'village'; m.biome = 'temperate'; m.seed = 1; m.objectives = [{ id: 'o', name: 'the house', x: 200, y: 96, r: 10 }]; m.exits = []; m.features = []; m.zones = {}; m.places = [];
  const W = 11, H = 9, X = 195, Y = 92; for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const edge = !i || !j || i === W - 1 || j === H - 1; m.set(X + i, Y + j, edge ? (j === H - 1 && i === 5 ? T.DOOR : (i + j) % 2 && !((!i || i === W - 1) && (!j || j === H - 1)) ? T.WINDOW : T.WALL) : T.FLOOR); m.building[(Y + j) * m.w + X + i] = 0; }
  m.buildings.push({ id: 0, x: X, y: Y, w: W, h: H, name: 'the house', floors: 4, roof: 1, style: 'house' }); edit(m);
  const b = new Battle(spec({ forces: { blue: force('blue', ['mg', 'rifle']), red: force('red', ['regular']) }, ...o }), { map: m }); for (const c of Object.values(b.commanders)) { c.step = () => {}; c.away = true; } return b;
}
test('from upstairs a gunner keeps a spot behind a hedge under fire, from the ground he has no line', () => {
  const b = town(m => { for (let y = 60; y < 140; y++) m.set(150, y, T.WALL); }), mg = b.squadsOf('blue').find(q => q.type === 'mg'), red = b.squadsOf('red')[0]; b._stand(mg, 200, 96, Math.PI); b._stand(red, 40, 20, 0); b.command('blue', { type: 'begin' });
  const s = men(b, mg).find(k => k.weapon.key === 'gpmg'); assert.ok(s.up > 0, 'he starts upstairs'); assert.equal(bears(b.map, s, 120, 96), true); assert.equal(bears(b.map, { ...s, up: 0 }, 120, 96), false);
  b.command('blue', { type: 'order', squadIds: [mg.id], order: 'fire', x: 120, y: 96 }); const shots = b.stats.blue.shots; run(b, 12); assert.ok(b.stats.blue.shots > shots + 10, `${b.stats.blue.shots - shots} rounds`);
});
test('shells on their way bring men down the stairs before they run, and a dash inside the house stays on its floor', () => {
  const b = town(), mg = b.squadsOf('blue').find(q => q.type === 'mg'), red = b.squadsOf('red')[0]; b._stand(mg, 200, 96, Math.PI); b._stand(red, 20, 20, 0); b.command('blue', { type: 'begin' }); run(b, 2); const [s] = men(b, mg); assert.ok(upOf(s) > 0);
  const floor = s.up, free = []; for (let y = 93; y < 100; y++) for (let x = 196; x < 205; x++) if (dist({ x: x + 0.5, y: y + 0.5 }, s) > 3 && b.map.walkable(x + 0.5, y + 0.5)) free.push({ x: x + 0.5, y: y + 0.5 });
  s.path = [free[0]]; s.pi = 0; s.dash = true; s.goal = free[0]; run(b, 1.5); assert.equal(s.up, floor, 'to another window on the same floor');
  s.path = [{ x: 200.5, y: 100.5 }, { x: 200.5, y: 112 }]; s.pi = 0; s.dash = true; s.goal = { x: 200.5, y: 112 }; let out = null; run(b, 20, () => { if (out === null && b.map.buildingAt(s.x, s.y) < 0) out = s.up; }); assert.equal(out, 0, 'nobody runs out of the second floor');
  run(b, 25); mg.task = { kind: 'shelter', text: 'x', at: { x: 200, y: 60 }, go: b.time + 99, until: b.time + 99, ran: false, spots: null }; run(b, 9); for (const m of men(b, mg)) if (!m.path) assert.equal(m.up, 0, 'off the upper floors while it lasts');
});
test('men on different floors do not count as a crowd', () => {
  const b = town(), [p, q] = b.squadsOf('blue'), all = [...men(b, p), ...men(b, q)]; b.command('blue', { type: 'begin' }); for (const [i, s] of all.entries()) Object.assign(s, { x: 199 + (i % 3), y: 95 + (i % 2), up: 0 });
  const count = () => { for (let i = 0; i < 10; i++) { b.tick++; stepMovement(b, 1e-6); } return Math.max(...all.map(s => s.crowd)); }, packed = count(); assert.ok(packed >= 5, `${packed}`); all.forEach((s, i) => { s.up = i % 4; }); assert.ok(count() <= 2);
});

// ---------- field works ----------
test('trenches out in front are part of the deployment zone, face the way they were dug, and a second team stands beside the first', () => {
  let tried = 0; for (const seed of [9, 12, 15, 21]) for (const kind of ['village', 'farmland']) {
    const b = new Battle(spec({ seed, kind, works: 2 })), z = b.sides.blue.zone, A = b.sides.red.zone, foot = b.squadsOf('blue');
    for (const s of z.spots.filter(k => k.works)) {
      const p = b.map.works.posts.find(k => dist(k, s) < 0.1); assert.ok(p); assert.ok(Math.hypot(Math.max(A.x - s.x, 0, s.x - A.x - A.w), Math.max(A.y - s.y, 0, s.y - A.y - A.h)) > 60, 'not under his nose');
      for (const q of foot) b._stand(q, 240, 20 + foot.indexOf(q) * 12, 0); const [one, two] = foot; assert.ok(b.command('blue', { type: 'deploy', squadId: one.id, x: s.x, y: s.y }).ok); assert.ok(dist(one, s) < 7, `${dist(one, s)} m`); assert.equal(one.facing, p.facing);
      assert.ok(b.command('blue', { type: 'deploy', squadId: two.id, x: s.x, y: s.y }).ok); const men = q => b.soldiers.filter(m => m.squadId === q.id), gap = Math.min(...men(one).flatMap(m => men(two).map(k => dist(m, k)))); assert.ok(gap > 1 && dist(one, two) > 1.2, `${gap} m between their nearest men`); tried++;
    }
    assert.ok(!b.sides.red.zone.spots, 'the attacker has none'); assert.equal(b.command('blue', { type: 'deploy', squadId: foot[0].id, x: A.x + 5, y: A.y + 40 }).ok, false);
  }
  assert.ok(tried > 3, `${tried} trenches`);
});
test('a trench is drawn as one smooth line, a shell hole as a hole', () => {
  const m = new BattleMap(96, 64); m.kind = 'farmland'; m.biome = 'temperate'; m.seed = 5; m.objectives = []; m.exits = []; m.features = []; m.zones = {}; for (let i = 0; i < 20; i++) m.set(20 + i, 20 + (i >> 1), T.TRENCH); for (const [x, y] of [[70, 40], [71, 40], [70, 41], [71, 41]]) m.set(x, y, T.CRATER);
  const t = new Terrain(m, { hour: 12 }); let n = 0; while (!t.ready) { t.update(20, null, 1); assert.ok(n++ < 9000); }
  assert.equal(t.ditches.length, 1); assert.equal(t.pits.length, 1); assert.equal(t.trenches.length, 0); const { segs } = t.ditches[0]; assert.ok(segs.length >= 19 && segs.length < 32, `${segs.length}`);
  for (const [x0, y0, x1, y1] of segs) for (const [x, y] of [[x0, y0], [x1, y1]]) assert.ok(Math.abs((y - 20.25) - (x - 20.5) / 2) < 0.75, `${x} ${y} is off the line`); assert.ok(t.spoil[25 * m.w + 30] > 0 || t.spoil[24 * m.w + 29] > 0); assert.equal(t.crater[24 * m.w + 29], 0);
});
test('the view draws the light of a selected squad and the line of fire of a hovered one, both by height', () => {
  const b = town(m => { for (let y = 60; y < 140; y++) m.set(150, y, T.WALL); }), mg = b.squadsOf('blue').find(q => q.type === 'mg'); b._stand(mg, 200, 96, Math.PI); b.command('blue', { type: 'begin' }); run(b, 1);
  const v = new BattleView(b), c = new FakeCanvas(1200, 800).getContext('2d'), draw = view => v.draw(c, { ox: -900, oy: -400, scale: 6 }, { selected: new Set(), mouse: { sx: 5, sy: 5 }, ...view }, 0.05, null); draw({ selected: new Set([mg.id]) }); assert.ok(v.eyesight && v.eyesight.known.has(mg.id)); assert.equal(typeof v.sight, 'function');
  const up = v.sight(mg, 120, 96); assert.equal(up.reach, 1); assert.equal(up.blind, false); for (const s of men(b, mg)) s.up = 0; v.sights.clear(); assert.ok(v.sight(mg, 120, 96).reach < 1);
});

// ---------- the campaign ----------
function sandbox(seed = 3, opts) { const w = createWorld(seed, opts); w.ai = {}; w.groups = []; w.reports = { blue: [], red: [] }; w.drainEvents(); return w; }
function put(w, side, tid, types) { const g = w.newGroup(side, tid); for (const t of types) g.squads.push(w.newSquad(side, t)); return g; }
test('the level decides how many shells the enemy guns have, ours stay the same', () => {
  const W = Object.fromEntries(['easy', 'normal', 'hard'].map(l => [l, sandbox(4, { level: l })])), at = (l, side) => { const w = W[l], g = put(w, side, w.sides[side].capitalId, [side === 'blue' ? 'rifle' : 'regular', 'battery']); return w.fireSupport(g.territoryId, side).guns.at(-1).missions; };
  assert.deepEqual(['easy', 'normal', 'hard'].map(l => at(l, 'red')), [2, 3, 4]); assert.deepEqual(['easy', 'normal', 'hard'].map(l => at(l, 'blue')), [3, 3, 3]); assert.match(LEVELS.easy.desc, /a third fewer shells/); assert.match(LEVELS.hard.desc, /a third more shells/);
  for (const l of ['easy', 'hard']) assert.equal(W[l].battles.length, 0); const w = createWorld(6, { level: 'hard' }); w.step(120); const b = w.battles[0], s = w.battleSpec(b.territoryId); assert.equal(s.difficulty, 'hard'); assert.ok(s.fire.red && Number.isInteger(s.works)); assert.ok(UNIT_TYPES.battery.offMap);
});
test('guns alone do not count as help, defenders or a place to put a kit', () => {
  const w = sandbox(5), t = w.held('blue').find(q => !q.capital), near = t.neighbors.find(n => w.territory(n).owner === 'blue') || w.sides.blue.capitalId, guns = put(w, 'blue', near, ['battery']), g = put(w, 'blue', w.sides.blue.capitalId, ['rifle', 'mg', 'battery']);
  assert.equal(w.relief(t.id).group, g); assert.deepEqual(w.kitCost(g.id, 'plates'), { squads: 2, cost: 50 }); w.sides.blue.points = 500; assert.ok(w.command('blue', { type: 'kit', groupId: g.id, kit: 'plates' }).ok); assert.deepEqual(g.squads[2].kits, []); assert.match(w.command('blue', { type: 'kit', squadId: g.squads[2].id, kit: 'optics' }).reason, /battery/);
  const alone = w.territories.find(q => q.owner === 'red' && !q.capital && q.neighbors.length); w.setOwner(alone, 'blue'); guns.territoryId = alone.id; const red = put(w, 'red', alone.neighbors.find(n => w.territory(n).owner !== 'blue') || w.sides.red.capitalId, ['regular', 'regular', 'regular']); red.move = { from: red.territoryId, to: alone.id, progress: 0.5, path: [alone.id] }; if (!w.link(red.territoryId, alone.id)) return;
  for (let i = 0; i < 6; i++) w.look('blue'); assert.ok(w.drainEvents().some(e => e.t === 'danger' && /Nobody is defending it/.test(e.text)), 'a battery is no garrison');
});
test('a group that lost its last battery is gone, and does not march home', () => {
  let gone = 0; for (let seed = 1; seed < 9; seed++) {
    const w = sandbox(seed), t = w.held('blue').find(q => !q.capital && q.neighbors.some(n => w.territory(n).owner === 'blue')), g = put(w, 'blue', t.id, ['rifle', 'battery']), foe = put(w, 'red', t.id, ['regular', 'regular']); w.startBattle(t.id, 'red', t.neighbors[0]); w.drainEvents(); void foe;
    const s = clone(w.battleSpec(t.id).forces), dead = s.blue.map(q => ({ ...q, soldiers: q.soldiers.map(m => ({ ...m, status: 'dead' })) })), r = w.applyResult({ winner: 'red', reason: 'destroyed', duration: 60, territoryId: t.id, survivors: { blue: [], red: s.red }, lost: { blue: dead, red: [] }, stats: {} }), ev = w.drainEvents();
    assert.ok(r.ok); assert.equal(r.change.losses.guns, 1, 'nobody left to protect it'); assert.equal(r.change.losses.squads, 2); assert.equal(r.change.losses.men, 9); assert.deepEqual(r.change.retreats, [{ groupId: g.id, name: g.name, to: null }]); assert.ok(!ev.some(e => /falling back/.test(e.text)), ev.map(e => e.text).join(' | ')); assert.equal(w.group(g.id), null); gone++;
  }
  assert.equal(gone, 8);
});
test('saves from before the works, the guns and the levels still open and play on', () => {
  const w = createWorld(31); w.step(90); assert.ok(w.battles.length); const old = clone(w); delete old.level; for (const t of old.territories) { delete t.works; delete t.takenAt; } for (const b of old.battles) { delete b.fire; delete b.shells; } for (const g of old.groups) g.squads = g.squads.filter(q => q.type !== 'battery');
  const back = World.fromJSON(old); assert.equal(back.level, 'normal'); const s = back.battleSpec(back.battles[0].territoryId); assert.deepEqual(s.fire.blue.guns, []); assert.equal(s.works, 0); assert.match(new Battle(s).cannotCall('blue', 'artillery'), /battery/); back.step(200); assert.ok(back.time > w.time);
  const odd = clone(w), t = odd.territories.find(q => q.works); t.works = { level: 9, job: null, seen: 0 }; odd.battles[0].shells = null; const fixed = World.fromJSON(odd); assert.equal(fixed.works(t.id).level, 0); fixed.step(60);
  const strange = clone(w); strange.groups[0].squads[0].type = 'zeppelin'; assert.throws(() => World.fromJSON(strange), /unknown kind/);
});
test('a column sent further on does not turn round to come back along the same road', () => {
  const w = createWorld(77, { level: 'easy' }), g = w.groups.find(q => q.side === 'blue' && q.move), { to } = g.move, on = w.territories.find(t => w.territory(to).neighbors.includes(t.id) && t.owner === 'red');
  assert.ok(w.command('blue', { type: 'move', groupId: g.id, to: on.id }).ok); assert.equal(g.move.to, to); assert.deepEqual(g.move.path, [to, on.id]);
  const back = g.move.from; assert.ok(w.command('blue', { type: 'move', groupId: g.id, to: back }).ok); assert.equal(g.move.to, back, 'but home is home');
});
