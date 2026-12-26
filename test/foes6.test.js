// Round six: enemies the player notices. What is drawn of them comes from battle.visible.blue and from nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';

// A canvas that remembers what was asked of it. Enough for the drawing code to run without a browser.
class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() { return (this.ctx ||= fakeContext(this)); } }
function fakeContext(canvas) {
  const state = { globalAlpha: 1, strokeStyle: '#000', fillStyle: '#000', lineWidth: 1, dash: [], globalCompositeOperation: 'source-over' }, stack = [], calls = [], own = {
    canvas, calls, stack, save() { stack.push({ ...state }); }, restore() { assert.ok(stack.length, 'restore without save'); Object.assign(state, stack.pop()); }, setLineDash(d) { state.dash = d; }, getTransform: () => ({ a: 1 }),
    measureText: s => ({ width: s.length * 7 }), createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), createPattern: () => null,
  };
  return new Proxy(own, {
    get: (o, k) => (k in o ? o[k] : k in state ? state[k] : typeof k === 'symbol' ? undefined : (...a) => { for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${k} ${a}`); calls.push([k, a, { ...state }]); }),
    set: (o, k, v) => { if (k === 'globalAlpha' && !(v >= -1e-6 && v <= 1.000001)) throw new RangeError('alpha ' + v); if (k === 'lineWidth' && !(v > 0)) throw new RangeError('lineWidth ' + v); state[k] = v; return true; }, has: () => true,
  });
}
globalThis.OffscreenCanvas = FakeCanvas;
const { BattleView } = await import('../src/render/battleView.js');
const { Effects } = await import('../src/render/effects.js');
const { PALE, ARROW } = await import('../src/render/foes.js');
const { BattleMap } = await import('../src/tactical/map.js');
const { UNIT_TYPES } = await import('../src/data/units.js');

function land(w = 160, h = 120) { const m = new BattleMap(w, h); m.kind = 'farmland'; m.biome = 'temperate'; m.seed = 5; m.objectives = []; m.exits = []; m.features = []; m.zones = {}; return m; }
const man = (id, side, squadId, x, y, o = {}) => ({ id, side, squadId, x, y, facing: 0, stance: 'stand', state: 'ok', health: 100, firingUntil: 0, weapon: { key: 'rifle' }, crew: false, ...o });
const mark = (id, x, y, error, o = {}) => ({ id, kind: 'infantry', count: 4, x, y, error, confidence: 1, lastSeen: 50, visible: false, heard: false, get _truth() { throw new Error('read the truth behind a report'); }, ...o });
function battle(edit = () => {}) {
  const b = { spec: { hour: 12, kind: 'farmland', biome: 'temperate', entry: { blue: 'west', red: 'east' }, attacker: 'red' }, map: land(), time: 50, phase: 'live', squads: [], soldiers: [], vehicles: [], projectiles: [], drones: [], objectives: [],
    visible: { blue: new Set(), red: new Set() }, sides: { blue: { contacts: [], pendingSupport: [] } }, visAt: () => false,
    squad(id) { const q = this.squads.find(s => s.id === id); if (!q) throw new Error('asked for a squad of the enemy'); return q; }, soldier(id) { return this.soldiers.find(s => s.id === id); }, vehicle(id) { return this.vehicles.find(v => v.id === id); } };
  for (const i of [0, 1, 2]) b.soldiers.push(man('a' + i, 'blue', 'A', 20 + i * 2, 30));
  for (const i of [0, 1, 2, 3]) b.soldiers.push(man('r' + i, 'red', 'R', 60 + i * 2, 30));
  b.squads.push({ id: 'A', side: 'blue', type: 'rifle', def: UNIT_TYPES.rifle, kind: 'infantry', name: 'Viper 2', soldierIds: ['a0', 'a1', 'a2'], x: 22, y: 30, facing: 0, active: true, settled: true, queue: [], order: null, status: { key: 'ready', text: '' } });
  edit(b); return b;
}
const looking = o => ({ selected: new Set(), mouse: { sx: 500, sy: 700 }, planning: false, cue: null, aim: null, ...o });
function show(b, xf = { ox: 0, oy: 0, scale: 9 }) {
  const c = new FakeCanvas(1440, 900).getContext('2d'), bv = new BattleView(b), v = looking(); const run = (seconds = 0.1, o = {}) => { for (let i = 0; i < Math.round(seconds * 10); i++) { b.time += 0.1; c.calls.length = 0; bv.draw(c, xf, Object.assign(v, o), 0.1, null); } assert.equal(c.stack.length, 0); return bv.foes; };
  run(); return { bv, c, run, xf, texts: () => c.calls.filter(q => q[0] === 'fillText').map(q => q[1][0]) };
}
const sees = (b, ...ids) => { b.visible.blue = new Set(ids); };

test('every team in sight has one plate with how many of it are in sight, and nobody else is counted', () => {
  const b = battle(q => { q.soldiers.push(man('s0', 'red', 'S', 90, 60), man('s1', 'red', 'S', 92, 60)); const far = q.soldiers.find(s => s.id === 'r3'); for (const k of ['x', 'y', 'squadId', 'weapon', 'stance']) Object.defineProperty(far, k, { get() { throw new Error(`read ${k} of somebody nobody sees`); } }); });
  const s = show(b); sees(b, 'r0', 'r1', 'r2', 's0'); const f = s.run(0.5); assert.deepEqual([...f.teams.values()].map(g => [g.id, g.n]), [['R', 3], ['S', 1]]); assert.equal(f.board.length, 2);
  assert.ok(s.texts().includes('3') && s.texts().includes('1')); sees(b); s.run(1); assert.equal(f.board.length, 0, 'and no plate for people we only remember');
});
test('from far away an enemy is larger than our own men and never lost in the grass', () => {
  const b = battle(), s = show(b); sees(b, 'r0'); for (const scale of [2.6, 3.5, 4.6, 6]) { s.xf.scale = scale; const f = s.run(0.6); assert.ok(f.size >= s.bv.figure * 1.2 && f.size >= 8.5, `${scale}: ${f.size} against ${s.bv.figure}`); }
  s.xf.scale = 20; assert.ok(Math.abs(s.run(0.6).size / s.bv.figure - 1) < 0.01, 'close by they are men like ours');
});
test('a man who goes out of sight leaves a pale shape that stands still, knows nothing and is gone in five seconds', () => {
  const b = battle(), s = show(b), r = b.soldier('r0'); sees(b, 'r0'); s.run(1); const f = s.run(), at = [f.seen[0].m.x, f.seen[0].m.y]; sees(b); s.run(); r.x += 20; r.state = 'down'; r.squadId = 'other';
  s.run(0.9); assert.equal(f.seen.length, 0); assert.equal(f.pale.length, 1); const p = f.pale[0]; assert.deepEqual([p.m.x, p.m.y], [60, 30]); assert.ok(Math.hypot(at[0] - 60, at[1] - 30) < 0.1); assert.equal(p.m.squad, 'R');
  assert.ok(p.left < 0.9 && p.left > 0.7); s.run(PALE - 1.3); assert.equal(f.pale.length, 1); s.run(0.5); assert.equal(f.pale.length, 0); s.run(3); assert.equal(f.pale.length, 0, 'once is enough');
});
test('the pale shapes wait while the clock stands still', () => {
  const b = battle(), s = show(b); sees(b, 'r0'); s.run(0.5); sees(b); s.run(0.5); const left = s.bv.foes.pale[0].left; for (let i = 0; i < 80; i++) s.bv.draw(s.c, s.xf, looking(), 0.1, null); assert.ok(left - s.bv.foes.pale[0].left < 0.12);
});
const drawn = s => { const out = [], { last } = s.bv.foes, M = last.shape; last.shape = function (ctx, bank, q, a) { out.push({ x: q.x, y: q.y, a, bank }); return M.call(this, ctx, bank, q, a); }; s.run(); last.shape = M; return out; }, places = l => [...new Set(l.map(q => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`))].sort();
test('when a team is out of sight its men stay as pale shapes where each was last seen, as long as the report stands', () => {
  const b = battle(q => { q.sides.blue.contacts = [mark('k', 64, 31, 5)]; }), s = show(b), k = b.sides.blue.contacts[0]; k.visible = true; b.soldier('r1').stance = 'prone'; sees(b, 'r0', 'r1'); s.run(1); assert.equal(drawn(s).length, 0, 'in sight there are only the men'); assert.deepEqual([...s.bv.foes.claims], [['k', 'R']]);
  sees(b); s.run(); k.visible = false; k.lastSeen = b.time; b.soldier('r0').x += 25; b.soldier('r1').state = 'down'; const now = drawn(s), want = ['60.0 30.0', '62.0 30.0']; assert.deepEqual(places(now), want); assert.equal(s.bv.foes.last.of.get('k').shapes[1].stance, 'prone');
  s.run(8); const ten = Math.max(...drawn(s).map(q => q.a)); s.run(36); const old = Math.max(...drawn(s).map(q => q.a)); assert.ok(Math.abs(old / ten - 0.5) < 0.03, `${old} of ${ten}`); s.run(150); const ghost = drawn(s); assert.deepEqual(places(ghost), want, 'they never move'); assert.ok(ghost.every(q => q.a > 0.05 && q.a < ten * 0.35));
  b.sides.blue.contacts = []; assert.equal(drawn(s).length, 0, 'and go with the report'); s.run(1); assert.equal(s.bv.foes.pale.length, 0);
});
test('never two of the same team: the old shapes go when they are back, or when somebody else has seen them elsewhere', () => {
  const lose = () => { const b = battle(q => { q.sides.blue.contacts = [mark('k', 64, 31, 5)]; }), s = show(b); sees(b, 'r0', 'r1'); s.run(1); sees(b); s.run(0.3); b.sides.blue.contacts[0].lastSeen = b.time; s.run(2); assert.equal(places(drawn(s)).length, 2); return { b, s, k: b.sides.blue.contacts[0] }; };
  const one = lose(); one.b.soldier('r0').x = 100; sees(one.b, 'r0'); assert.equal(drawn(one.s).length, 0, 'back, far from where he was'); assert.equal(one.s.bv.foes.pale.length, 0);
  const two = lose(); two.s.run(5); Object.assign(two.k, { x: 90, y: 60, lastSeen: two.b.time }); assert.equal(places(drawn(two.s)).length, 2, 'for ten seconds our own eyes count for more'); two.s.run(3); const l = places(drawn(two.s)).map(q => q.split(' ').map(Number)); assert.equal(l.length, 4, 'as many as were reported'); for (const [x, y] of l) assert.ok(Math.hypot(x - 90, y - 60) < 6, `${x} ${y}`);
});
test('a report nobody of us has seen has shapes too: loose, blurred, and a noise has none', () => {
  const b = battle(q => { q.sides.blue.contacts = [mark('near', 60, 40, 4), mark('wide', 90, 60, 25), mark('t', 120, 40, 5, { kind: 'tank', count: 3 }), mark('n', 60, 80, 30, { heard: true })]; }), s = show(b); s.run(1); const { last } = s.bv.foes, of = id => last.of.get(id).shapes;
  assert.deepEqual(['near', 'wide', 't', 'n'].map(id => of(id).length), [4, 4, 1, 0]); assert.equal(of('t')[0].car, 'tank'); const spread = id => Math.max(...of(id).map(q => Math.hypot(q.x - last.of.get(id).x, q.y - last.of.get(id).y))); assert.ok(spread('wide') > spread('near') * 1.5); const banks = drawn(s); assert.ok(banks.some(q => q.bank === last.soft && q.x < 70) && banks.some(q => q.bank === last.haze && Math.abs(q.x - 90) < 8));
  const n = last.boxes.get('n'); assert.ok(n.x1 - n.x0 <= 26 && n.y1 - n.y0 <= 26); assert.ok(s.texts().includes('?')); assert.ok(!s.c.calls.some(q => q[0] === 'arc' && q[1][2] > 60), 'and there are no large circles any more');
  const at = of('near').map(q => q.x); s.run(5); assert.deepEqual(of('near').map(q => q.x), at, 'they stand still');
});
test('a report about vehicles is not taken for the men who stand next to it', () => {
  const b = battle(q => { q.sides.blue.contacts = [mark('t', 62, 31, 5, { kind: 'tank' })]; }), s = show(b); sees(b, 'r0'); assert.equal(s.run(0.3).claims.size, 0);
  b.vehicles.push({ id: 'v', side: 'red', squadId: 'T', type: 'tank', x: 64, y: 34, heading: 0, turret: 0, state: 'ok' }); sees(b, 'r0', 'v'); assert.deepEqual([...s.run(0.3).claims], [['t', 'T']]);
});
test('a man who is only remembered is drawn from the side, in his own stance, never too small to be a man, and clear under the mouse', () => {
  const b = battle(q => { q.sides.blue.contacts = [mark('k', 64, 31, 5)]; }), s = show(b), k = b.sides.blue.contacts[0]; k.visible = true; b.soldier('r1').stance = 'prone'; b.soldier('r2').stance = 'crouch'; sees(b, 'r0', 'r1', 'r2'); s.run(1); sees(b); s.run(0.2); k.visible = false; k.lastSeen = b.time;
  const { last } = s.bv.foes, tall = (id, stance) => { const r = last.of.get(id), one = { ...r, shapes: r.shapes.filter(q => q.stance === stance) }, q = last.box(one); return [q.x1 - q.x0, q.y1 - q.y0]; };
  for (const scale of [2.7, 4.4, 8, 18, 24]) { s.xf.scale = scale; s.run(0.2); const [, up] = tall('k', 'stand'), [, low] = tall('k', 'crouch'), [long, flat] = tall('k', 'prone'); assert.ok(up >= 14 && up <= 30, `${scale}: ${up}`); assert.ok(low >= 11 && low < up && long > 2 * flat && long >= 18, `${scale}: ${low} ${long} ${flat}`); }
  const drawn = [...last.sharp.items.keys()].join(' '); for (const pose of ['stand', 'crouch', 'prone']) assert.ok(drawn.includes(pose), pose); const lit = () => [...last.sharp.items.keys()].some(q => q.endsWith('h')); assert.ok(!lit()); s.run(0.2, { hoverContact: 'k' }); assert.ok(lit(), 'with a bright edge under the mouse');
});
test('whoever is in sight stands in front of the pale shapes of the others', () => {
  const b = battle(), s = show(b); b.soldier('r1').x = 61; b.soldier('r3').x = 100; sees(b, 'r0', 'r1', 'r2', 'r3'); s.run(1); sees(b, 'r0', 'r3'); s.run(0.2); const f = s.bv.foes, order = [], D = s.bv.drawMan, S = f.last.shape;
  s.bv.drawMan = function (c, q, ...r) { if (q.side === 'red') order.push(q.id); return D.call(this, c, q, ...r); }; f.last.shape = function (...a) { order.push('pale'); return S.apply(this, a); }; s.run(); assert.deepEqual(order, ['r0', 'r3', 'pale', 'pale', 'r0'], 'and only he is drawn again who has one beside him');
  b.objectives = [{ id: 'o', name: 'The mill', x: 100, y: 37, r: 5, owner: 'red', progress: -1 }]; order.length = 0; s.run(); assert.equal(order.filter(q => q === 'r3').length, 2, 'nor does the name of a place hide him');
});
test('nothing about the enemy in a battle is drawn by hand', () => {
  const b = battle(q => { q.squads = []; q.sides.blue.contacts = [mark('a', 90, 60, 5), mark('t', 120, 40, 25, { kind: 'tank' }), mark('n', 60, 80, 30, { heard: true }), mark('u', 30, 80, 9, { kind: 'unknown' })]; }), s = show(b); s.run(1); sees(b, 'r0', 'r1');
  for (let i = 0; i < 12; i++) { s.run(0.1, { hoverContact: i > 6 ? 'a' : null }); assert.ok(!s.c.calls.some(q => q[0] === 'quadraticCurveTo' || /Marker Felt/.test(q[2].font || '')), 'a pencil at ' + i); }
});
test('plates of teams that stand in one place leave each other, their men, our men and the pale shapes in view', () => {
  const b = battle(q => { q.sides.blue.contacts = [mark('k', 66, 22, 3)]; for (const [i, t] of ['S', 'T', 'U', 'V'].entries()) for (const j of [0, 1, 2]) q.soldiers.push(man(t + j, 'red', t, 58 + i * 3 + j, 33 + (i % 2) * 2 + j * 0.5)); q.soldiers.filter(p => p.side === 'blue').forEach((p, i) => { p.x = 61 + i * 2; p.y = 25; }); });
  const s = show(b); for (const scale of [4.4, 9, 18]) { s.xf.ox = 700 - 62 * scale; s.xf.oy = 450 - 32 * scale; s.xf.scale = scale; sees(b, ...b.soldiers.filter(q => q.side === 'red').map(q => q.id)); const f = s.run(0.6), B = f.board.map(p => [p.x - p.w / 2, p.y - 8, p.w, 16]); assert.equal(B.length, 5);
    const over = (p, q) => Math.max(0, Math.min(p[0] + p[2], q[0] + q[2]) - Math.max(p[0], q[0])) * Math.max(0, Math.min(p[1] + p[3], q[1] + q[3]) - Math.max(p[1], q[1])); B.forEach((p, i) => { for (const q of B.slice(0, i)) assert.ok(over(p, q) < 12, `${scale}: plates ${over(p, q)}`); for (const { m } of s.bv.men) assert.ok(over(p, [s.bv.X(m.x) - 4, s.bv.Y(m.y) - 4, 8, 8]) < 20, `${scale}: a man under a plate`); }); }
});
test('beside the shapes stands their age and nothing else, and only when it is not fresh', () => {
  const b = battle(q => { q.sides.blue.contacts = [mark('new', 60, 40, 3, { lastSeen: 45 }), mark('old', 90, 60, 3, { lastSeen: 20, count: 6, sourceSquadId: 'A' })]; }), s = show(b); s.run(0.3); const said = () => s.texts().filter(t => /\d+ (s|min)$|ago|men/.test(t));
  assert.deepEqual(said(), ['30 s']); s.run(0.2, { hoverContact: 'old' }); assert.deepEqual(said(), ['Infantry, about 6 men', 'Last seen 31 s ago, within 3 m. Sure, says Viper 2.']);
});
test('an arrow at the edge shows who came in sight where the player does not look, and a click finds it', () => {
  const b = battle(), s = show(b, { ox: -400, oy: 200, scale: 9 }); s.run(1); assert.equal(s.bv.edgeFoes.length, 0); b.soldiers.filter(q => q.side === 'red').forEach(q => { q.x += 90; }); sees(b, 'r0', 'r1'); s.xf.ox = 300; s.run(0.3);
  const [e] = s.bv.edgeFoes; assert.ok(e); assert.equal(Math.round(e.x), 151); assert.ok(e.sx > 1380 && e.sx < 1440 && e.sy > 0 && e.sy < 900); assert.ok(Math.abs(Math.cos(e.dir) - 1) < 0.2, 'it points there');
  assert.deepEqual(s.bv.pick(e.sx + 3, e.sy - 3), { kind: 'edge', id: 'R', x: e.x, y: e.y }); s.run(ARROW); assert.equal(s.bv.edgeFoes.length, 0, 'for four seconds'); sees(b); s.run(8); sees(b, 'r0'); s.run(0.3); assert.equal(s.bv.edgeFoes.length, 0, 'not again so soon');
  sees(b); s.run(66); sees(b, 'r0'); s.run(0.3); assert.equal(s.bv.edgeFoes.length, 1, 'but after a minute he is news');
});
test('a panel over them counts as not looking, and the arrow stays off the panel', () => {
  const b = battle(), s = show(b), covers = [[480, 100, 700, 500]]; s.run(0.5, { covers }); sees(b, 'r0', 'r1', 'r2', 'r3'); s.run(0.3); const [e] = s.bv.edgeFoes; assert.ok(e); assert.ok(e.sx < 480 || e.sx > 1180 || e.sy < 100 || e.sy > 600, `${e.sx} ${e.sy}`);
  // Nor under a red plate: these are just above the screen, and their plate is pushed inside at the very spot the arrow would take.
  const top = battle(), q = show(top); q.run(0.5); top.soldiers.filter(r => r.side === 'red').forEach(r => { r.x = (720 - q.xf.ox) / q.xf.scale; r.y = (4 - q.xf.oy) / q.xf.scale; }); sees(top, 'r0'); q.run(0.3, { covers: [[0, 0, 1440, 9]] }); const [f] = q.bv.edgeFoes, [plate] = q.bv.foes.board; assert.ok(f && plate);
  assert.ok(Math.abs(f.sx - plate.x) >= plate.w / 2 + 14 || Math.abs(f.sy - plate.y) >= 9 + 14, `${f.sx},${f.sy} on ${plate.x},${plate.y}`);
  const open = battle(), o = show(open); o.run(0.5); sees(open, 'r0'); o.run(0.3); assert.equal(o.bv.edgeFoes.length, 0, 'in plain view there is nothing to point at');
});
test('whoever opens a battle that is going on sees no parade of arrows', () => {
  const b = battle(); sees(b, 'r0'); const s = show(b, { ox: -3000, oy: 0, scale: 9 }); s.run(0.3); assert.equal(s.bv.edgeFoes.length, 0);
});
test('men who walk leave prints behind them, and those prints go', () => {
  const b = battle(), s = show(b), r = b.soldier('r0'); sees(b, 'r0'); s.run(0.3); for (let i = 0; i < 30; i++) { r.x += 0.15; s.run(); } const { m } = s.bv.foes.seen[0]; assert.ok(m.steps.length > 2 && m.steps.length <= 7); for (const p of m.steps) assert.ok(p.x < m.x + 0.01 && Math.abs(p.y - 30) < 0.1);
  const last = m.steps.at(-1).x; s.run(4); assert.equal(m.steps.at(-1).x, last, 'standing still leaves none');
});
test('a team that fires says so on its plate', () => { const b = battle(), s = show(b); sees(b, 'r0', 'r1'); assert.equal(s.run(0.3).teams.get('R').fires, false); b.soldier('r1').firingUntil = b.time + 1; assert.equal(s.run(0.3).teams.get('R').fires, true); });

test('the replay shows the truth with or without the enemy, and one report only when asked for', () => {
  const b = battle(), bv = new BattleView(b), c = new FakeCanvas(1440, 900).getContext('2d'), k = { id: 'c7', kind: 'mg', count: 3, x: 80, y: 50, error: 6, confidence: 0.8, visible: false, heard: false, squadId: null, tx: null, ty: null };
  const sample = () => ({ time: 30, soldiers: b.soldiers.map(s => ({ id: s.id, squadId: s.squadId, side: s.side, x: s.x, y: s.y, facing: 0, stance: 'stand', state: 'ok', crew: false })), vehicles: [{ id: 'v', side: 'red', squadId: 'T', type: 'tank', x: 90, y: 34, heading: 0, turret: 0, state: 'ok' }],
    contacts: [k, { ...k, id: 'c8', x: 20, y: 80 }], shots: [{ x: 60, y: 30, tx: 20, ty: 30, side: 'red', age: 0.02 }, { x: 20, y: 30, tx: 60, ty: 30, side: 'blue', age: 0.02 }], explosions: [], objectives: {} }); b.squad = id => ({ id, type: id === 'T' ? 'tank' : 'mg', name: 'Viper 2' });
  const go = o => { const sp = []; c.calls.length = 0; const M = bv.contacts; bv.contacts = function (x, list, ...r) { sp.push(...list.map(q => q.id)); return M.call(this, x, list, ...r); }; bv.drawReplay(c, { ox: 0, oy: 0, scale: 9 }, sample(), o); bv.contacts = M; assert.equal(c.stack.length, 0); return { plates: bv.foes.board.length, fires: [...bv.foes.teams.values()].filter(g => g.fires).length, reds: [...bv.men, ...bv.cars].filter(q => !q.own).length, blues: bv.men.filter(q => q.own).length, sp }; };
  assert.deepEqual(go({ enemies: true }), { plates: 2, fires: 1, reds: 5, blues: 3, sp: [] }); assert.deepEqual(go({}), { plates: 2, fires: 1, reds: 5, blues: 3, sp: [] }); assert.deepEqual(go({ enemies: false }), { plates: 0, fires: 0, reds: 0, blues: 3, sp: [] });
  for (const spot of [k, 'c7', { x: 78, y: 48 }]) assert.deepEqual(go({ enemies: true, spot }).sp, ['c7']); assert.deepEqual(go({ enemies: true, spot: { x: 150, y: 110 } }).sp, [], 'no report near there'); assert.deepEqual(go({ enemies: false, spot: 'c8' }).sp, ['c8']);
 });
test('nobody fires at the very beginning of a replay', () => {
  const b = battle(), bv = new BattleView(b), c = new FakeCanvas(1440, 900).getContext('2d'); b.squad = id => ({ id, type: 'mg', name: 'Viper 2' });
  for (const time of [0, 0.05]) { bv.drawReplay(c, { ox: 0, oy: 0, scale: 9 }, { time, soldiers: b.soldiers.map(s => ({ id: s.id, squadId: s.squadId, side: s.side, x: s.x, y: s.y, facing: 0, stance: 'stand', state: 'ok', crew: false })), vehicles: [], contacts: [], shots: [], explosions: [], objectives: {} }, { enemies: true }); assert.equal(bv.foes.teams.get('R').fires, false); }
});
test('a noise never takes away the men you saw yourself, and has its own mark when it comes from somewhere else', () => {
  const b = battle(q => { q.sides.blue.contacts = [mark('k', 64, 31, 5)]; }), s = show(b), k = b.sides.blue.contacts[0]; sees(b, 'r0', 'r1'); s.run(1); sees(b); s.run(0.3); k.lastSeen = b.time; s.run(1); const want = places(drawn(s)), { last } = s.bv.foes; assert.equal(want.length, 2);
  Object.assign(k, { heard: true, x: 66, lastSeen: b.time }); assert.deepEqual(places(drawn(s)), want); assert.ok(!s.texts().includes('?')); s.run(20); assert.deepEqual(places(drawn(s)), want); const old = Math.max(...drawn(s).map(q => q.a)); k.lastSeen = b.time; assert.ok(Math.max(...drawn(s).map(q => q.a)) <= old, 'and it does not make them fresh again');
  Object.assign(k, { x: 100, y: 60 }); assert.deepEqual(places(drawn(s)), want); assert.ok(s.texts().includes('?')); assert.equal(last.reach('k', 900, 540), 0, 'both can be clicked'); assert.equal(last.reach('k', 60 * 9, 30 * 9), 0); s.run(26); assert.equal(drawn(s).length, 0, 'long after that only the noise is left'); assert.ok(s.texts().includes('?'));
});
test('men of one team who are far apart have a plate each, and a click on a plate means the man under it', () => {
  const b = battle(), s = show(b); b.soldier('r3').x = 110; sees(b, 'r0', 'r1', 'r2', 'r3'); const f = s.run(0.5), at = n => f.board.find(p => p.text === n); assert.equal(f.board.length, 2); assert.ok(at('3') && at('1')); assert.ok(Math.abs(at('1').x - 990) < 45, 'over him'); assert.deepEqual([...f.teams.values()].map(g => g.n), [4]);
  const hit = s.bv.pick(at('3').x, at('3').y); assert.equal(hit.id, null); assert.ok([60, 62, 64].includes(hit.at.x) && hit.at.y === 30, `${hit.at.x} ${hit.at.y}`); assert.equal(s.bv.pick(at('1').x, at('1').y).at.x, 110);
  b.soldier('r1').firingUntil = b.time + 1; s.run(); assert.deepEqual(f.board.map(p => p.g.fires), [true, false], 'and only those who fire say so'); b.soldier('r3').x = 66; s.run(0.5); assert.equal(f.board.length, 1); assert.ok(at('4'));
});
test('from far away men who lie side by side are plain figures, and with a line round each of them from closer by', () => {
  const b = battle(), s = show(b, { ox: 0, oy: 0, scale: 3.7 }); b.soldier('r3').x = 90; sees(b, 'r0', 'r1', 'r2', 'r3'); s.run(0.6); const f = s.bv.foes; assert.ok(f.plain.items.size > 0); assert.equal(f.bank.items.size, 0);
  s.xf.scale = 9; s.run(0.2); assert.ok(f.bank.items.size > 0);
});
test('an enemy in sight shows through the dust of a shell', () => {
  const b = battle(), s = show(b); sees(b, 'r0', 'r1'); s.run(0.5); const fx = new Effects(), n = () => { let k = 0; const D = s.bv.drawMan; s.bv.drawMan = function (c, q, ...r) { if (q.id === 'r0') k++; return D.call(this, c, q, ...r); }; s.bv.draw(s.c, s.xf, looking(), 0.03, fx); s.bv.drawMan = D; return k; };
  assert.equal(n(), 1); for (let i = 0; i < 4; i++) fx.puff(60, 30, '120,100,80', 3, 5, 6, 0.6); assert.equal(n(), 2, 'once more, over it'); b.soldier('r0').x = 80; s.run(0.2); assert.equal(n(), 1, 'beside it once is enough');
});
test('the age stands right beside one of the men and not beside the empty middle', () => {
  const b = battle(q => { q.sides.blue.contacts = [mark('old', 90, 60, 20, { lastSeen: 20, count: 5 })]; }), s = show(b); s.run(0.4); const h = s.bv.hits.find(q => q.kind === 'contact' && q.id === 'old'), d = Math.min(...s.bv.foes.last.rooms(s.bv.foes.last.of.get('old')).map(([x, y, w, k]) => Math.max(Math.abs(h.x + h.w / 2 - x - w / 2) - (h.w + w) / 2, Math.abs(h.y + h.h / 2 - y - k / 2) - (h.h + k) / 2))); assert.ok(d < 5, `${d} px away`);
});
test('an old vehicle keeps its dark line when its paint has faded', () => {
  const b = battle(q => { q.sides.blue.contacts = [mark('t', 90, 60, 5, { kind: 'tank', lastSeen: 50 })]; }), s = show(b), { last } = s.bv.foes; const a = []; s.run(0.5); const V = last.line.vehicle; last.line.vehicle = function (ctx, ...r) { a.push(ctx.globalAlpha); return V.call(this, ctx, ...r); }; s.run(); assert.equal(a.length, 0, 'a fresh one needs none'); s.run(70); a.length = 0; s.run(); assert.ok(a.length === 1 && a[0] >= 0.6, `${a}`);
});
test('a plate that gets another place slides there, and is there at once after a zoom', () => {
  const b = battle(), s = show(b), { bv } = s, frame = () => { bv.draw(s.c, s.xf, looking(), 1 / 60, null); return bv.glide('x', at, 100); }; let at = 100; frame(); at = 200; let last = 100; const seen = [];
  for (let i = 0; i < 18; i++) { const [x] = frame(); seen.push(x); assert.ok(x >= last && x - last < 20, `${last} to ${x}`); last = x; } assert.ok(seen[0] > 100); assert.equal(last, 200); at = 300; s.xf.scale = 8; assert.equal(frame()[0], 300);
});
test('fire out of nowhere: a flash off to the side, never where we can see, one for a burst', () => {
  const b = battle(), fx = new Effects(), dir = Math.atan2(0, -1), shot = o => ({ t: 'shot', x: 120, y: 50, tx: 40, ty: 50, weapon: 'gpmg', side: 'red', vis: false, felt: true, dir: dir + 0.22, ...o }), hints = f => f.live.filter(p => p.kind === 'hint');
  fx.consume([shot(), shot(), shot({ x: 121 })], b); assert.equal(hints(fx).length, 1); const [h] = hints(fx), off = Math.hypot(h.x - 120, h.y - 50); assert.ok(off > 12 && off < 25, `${off} m from him`); fx.draw(new FakeCanvas(1440, 900).getContext('2d'), { ox: 0, oy: 0, scale: 5 }, 'glow');
  const quiet = new Effects(); quiet.consume([shot({ felt: undefined })], b); assert.equal(quiet.live.length, 0, 'a shot nobody could notice'); const open = battle(); open.visAt = () => true; const seen = new Effects(); seen.consume([shot()], open); assert.equal(hints(seen).length, 0);
});
test('the replay names our own teams as long as it shows men, also on a large field on a small screen', () => {
  const names = (w, h, scale) => { const b = battle(q => { q.map = land(w, h); }), c = new FakeCanvas(1280, 720).getContext('2d'), bv = new BattleView(b), at = { time: 5, soldiers: b.soldiers.map(s => ({ id: s.id, squadId: s.squadId, side: s.side, x: s.x, y: s.y, facing: 0, stance: 'stand', state: 'ok', crew: false })), vehicles: [], contacts: [], shots: [], explosions: [], objectives: {} };
    bv.drawReplay(c, { ox: 0, oy: 0, scale }, at, { enemies: false }); return c.calls.filter(q => q[0] === 'fillText').map(q => q[1][0]).includes('VIPER 2'); };
  assert.ok(names(416, 312, 2.1)); assert.ok(names(256, 192, 3)); assert.ok(!names(256, 192, 1.9), 'signs from far away');
});
test('the circle under the mouse is as wide as the fire he is about to call: wider for all batteries, and the plan says how many', () => {
  const b = battle(q => { q.battery = () => ({ ready: 15 }); }), s = show(b), view = looking({ mouse: { sx: 700, sy: 400 }, armedSupport: 'artillery' });
  const wide = all => { s.c.calls.length = 0; s.bv.armed(s.c, { ...view, armedAll: all }); let far = 0; for (const [k, a] of s.c.calls) if (k === 'lineTo' || k === 'moveTo') far = Math.max(far, Math.hypot(a[0] - 700, a[1] - 400)); return far; };
  const one = wide(false), all = wide(true); assert.ok(one > 60, `${one}`); assert.ok(all / one > 1.8 && all / one < 2.1, `${all} against ${one}`);
  b.phase = 'deploy'; b.sides.blue.planned = [{ kind: 'artillery', x: 60, y: 40, n: 15 }, { kind: 'rockets', x: 100, y: 40, n: 1 }]; s.run(0.1); const said = s.texts(); assert.ok(said.includes('Artillery x 15'), said.join()); assert.ok(said.some(t => /^Rocket[^x]*$/.test(t)), said.join());
});
