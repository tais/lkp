// Second round of the drawing code: what the player is shown and, as important, what he is not.
import test from 'node:test';
import assert from 'node:assert/strict';

// A canvas that remembers what was asked of it. Enough for the drawing code to run without a browser.
class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() { return (this.ctx ||= fakeContext(this)); } }
function fakeContext(canvas) {
  const state = { globalAlpha: 1, strokeStyle: '#000', fillStyle: '#000', lineWidth: 1, dash: [] }, stack = [], calls = [], own = {
    canvas, calls, save() { stack.push({ ...state }); }, restore() { Object.assign(state, stack.pop()); }, setLineDash(d) { state.dash = d; }, getTransform: () => ({ a: 1 }),
    measureText: s => ({ width: s.length * 7 }), createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), createPattern: () => null,
  };
  return new Proxy(own, {
    get: (o, k) => (k in o ? o[k] : k in state ? state[k] : typeof k === 'symbol' ? undefined : (...a) => {
      for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${k} ${a}`); calls.push([k, a, { ...state }]);
    }),
    set: (o, k, v) => { state[k] = v; return true; }, has: () => true,
  });
}
globalThis.OffscreenCanvas = FakeCanvas;
const { Terrain, daylight, battleHour, keepOpening } = await import('../src/render/terrain.js');
const { Effects, scorchOf } = await import('../src/render/effects.js');
const { BattleView } = await import('../src/render/battleView.js');
const { SpriteBank } = await import('../src/render/sprites.js');
const { KIT } = await import('../src/render/men.js');
const { RegionView } = await import('../src/render/regionView.js');
const { battleStatus } = await import('../src/render/worldView.js');
const { BattleMap } = await import('../src/tactical/map.js');
const { T } = await import('../src/data/tiles.js');
const { UNIT_TYPES, ORDER_COLORS } = await import('../src/data/units.js');
const { LEVEL } = await import('../src/render/routes.js');

const put = (m, x, y, w, h, t) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (m.inside(i, j)) m.tiles[m.idx(i, j)] = t; };
function land(edit = () => {}, w = 96, h = 64) { const m = new BattleMap(w, h); m.kind = 'farmland'; m.biome = 'temperate'; m.seed = 5; m.objectives = []; m.exits = []; m.features = []; m.zones = {}; edit(m); return m; }
const terrain = m => { const t = new Terrain(m, { hour: 12 }); let n = 0; while (!t.ready) { t.update(20, null, 1); assert.ok(n++ < 9000); } return t; };
const man = (id, side, squadId, x, y, o = {}) => ({ id, side, squadId, x, y, facing: 0, stance: 'stand', state: 'ok', health: 100, firingUntil: 0, weapon: { key: 'rifle' }, crew: false, ...o });
function battle(map = land(), edit = () => {}) {
  const b = { spec: { hour: 12, kind: map.kind, biome: map.biome, entry: { blue: 'west', red: 'east' }, attacker: 'red' }, map, time: 50, phase: 'live', squads: [], soldiers: [], vehicles: [], projectiles: [], drones: [], objectives: [],
    visible: { blue: new Set(), red: new Set() }, sides: { blue: { contacts: [], pendingSupport: [] } }, visAt: () => false,
    squad(id) { return this.squads.find(q => q.id === id); }, soldier(id) { return this.soldiers.find(s => s.id === id); }, vehicle(id) { return this.vehicles.find(v => v.id === id); } };
  for (const [i, dx] of [0, 2, 4].entries()) b.soldiers.push(man('a' + i, 'blue', 'A', 20 + dx, 30));
  b.squads.push({ id: 'A', side: 'blue', type: 'rifle', def: UNIT_TYPES.rifle, kind: 'infantry', name: 'Viper 2', soldierIds: ['a0', 'a1', 'a2'], x: 22, y: 30, facing: 0, active: true, settled: true, queue: [], order: { type: 'defend', x: 22, y: 30, done: false }, status: { key: 'ready', text: '' } });
  edit(b); return b;
}
const XF = { ox: 0, oy: 0, scale: 10 }, looking = o => ({ selected: new Set(), mouse: { sx: 500, sy: 300 }, planning: false, cue: null, aim: null, ...o });
function picture(b, view = {}, fx = null, bv = new BattleView(b), n = 2) {
  const c = new FakeCanvas(1440, 900).getContext('2d'); for (let i = 0; i < n; i++) { c.calls.length = 0; bv.draw(c, XF, looking(view), 0.05, fx); }
  return { bv, c, texts: c.calls.filter(q => q[0] === 'fillText').map(q => q[1][0]), at: c.calls.filter(q => q[0] === 'fillText') };
}
const mark = (id, x, y, error, o = {}) => ({ id, kind: 'infantry', count: 4, x, y, error, confidence: 1, lastSeen: 45, visible: false, heard: false, ...o });

test('a round out of nowhere shows where it lands, and a flash only roughly where it came from', () => {
  const b = battle(), fx = new Effects(), shot = { t: 'shot', x: 90, y: 5, tx: 30, ty: 40, weapon: 'rifle', side: 'red', vis: false };
  fx.consume([shot], b); assert.equal(fx.live.length, 0, 'nobody saw it land either');
  for (let i = 0; i < 20; i++) fx.consume([{ ...shot, felt: true, dir: 2.5 }], b);
  assert.ok(fx.live.some(p => p.kind === 'puff') && fx.live.some(p => p.kind === 'streak')); assert.ok(!fx.live.some(p => p.kind === 'muzzle' || p.kind === 'tracer' || p.kind === 'case'));
  const far = Math.hypot(60, 35), off = p => Math.hypot(p.x - 90, p.y - 5), hints = fx.live.filter(p => p.kind === 'hint'); assert.ok(hints.length < 4, 'a burst is not a row of flashes');
  const near = new Effects(), true0 = Math.atan2(35, -60); near.consume([{ ...shot, felt: true, dir: true0 + 0.2 }], b); const [h] = near.live.filter(p => p.kind === 'hint'); assert.ok(h, 'a flash'); assert.ok(off(h) > far * 0.15 && off(h) < far * 0.45, `${off(h)} m beside him`);
  const looked = new Effects(), open = battle(); open.visAt = () => true; looked.consume([{ ...shot, felt: true, dir: true0 + 0.2 }], open); assert.ok(!looked.live.some(p => p.kind === 'hint'), 'nor where we can see that nobody is there');
  for (const p of fx.live.filter(q => q.kind !== 'hint' && Math.hypot(q.x - 30, q.y - 40) < 20)) { assert.ok(Math.hypot(p.x - 30, p.y - 40) < 1); if (p.kind === 'streak') { const d = Math.hypot(p.x1 - 30, p.y1 - 40); assert.ok(d > 3 && d < 15, `${d} m`); } }
  const blank = new Effects(); blank.consume([{ t: 'shot', tx: 30, ty: 40, weapon: 'gpmg', side: 'red', vis: false, felt: true, dir: 1 }], b); assert.ok(blank.live.length, 'it does not need to know');
  put(b.map, 24, 36, 2, 9, T.WALL); const walled = new Effects(); for (let i = 0; i < 9; i++) walled.consume([{ ...shot, felt: true, dir: 0 }], b);
  for (const p of walled.live) if (p.kind === 'streak' && p.x === 30) assert.ok(p.x1 > 25, 'not through the wall');
});
test('dust from a shot we see comes up when the round arrives', () => {
  const b = battle(), fx = new Effects(), late = () => fx.live.filter(p => p.kind === 'puff' && p.age < 0); b.visAt = () => true;
  for (let i = 0; i < 30; i++) fx.consume([{ t: 'shot', x: 10, y: 10, tx: 80, ty: 10, weapon: 'rifle', side: 'blue', vis: true }], b);
  const n = late().length; assert.ok(n > 5 && n < 28); for (const p of late()) { assert.equal(p.x, 80); } fx.update(0.02); assert.ok(late().every(p => p.x === 80)); fx.update(0.2); assert.equal(late().length, 0);
  b.visAt = () => false; const blind = new Effects(); for (let i = 0; i < 30; i++) blind.consume([{ t: 'shot', x: 10, y: 10, tx: 80, ty: 10, weapon: 'rifle', side: 'blue', vis: true }], b);
  assert.ok(!blind.live.some(p => p.kind === 'puff' && p.x > 60), 'a landing nobody sees raises no dust');
});
test('incoming shells are a loose red note until they land, our own are not', () => {
  const b = battle(), fx = new Effects(), e = { t: 'incoming', kind: 'artillery', x: 56, y: 40, eta: 4.5, vis: true };
  fx.consume([{ ...e, side: 'blue' }], b); assert.equal(fx.warnings.length, 0); fx.consume([{ ...e, side: 'red' }], b); assert.equal(fx.warnings.length, 1);
  b.time += 1; const p = picture(b, {}, fx); assert.ok(p.texts.includes('incoming')); assert.ok(!p.c.calls.some(q => q[0] === 'arc' && Math.abs(q[1][0] - 560) < 1 && q[1][2] > 60), 'no exact circle');
  b.time += 4; fx.update(0.05); assert.equal(fx.warnings.length, 0); assert.ok(!picture(b, {}, fx).texts.includes('incoming'));
});
test('living, wounded and dead men are drawn in different clothes', () => {
  const paint = pose => { const bank = new SpriteBank(daylight(12)), c = new FakeCanvas().getContext('2d'); bank.begin(); bank.soldier(c, 10, 10, 0, 16, 1, 'blue', 'rifle', pose, 0);
    const g = [...bank.items.values()][0].g, inks = new Set(g.calls.filter(q => q[0] === 'fill' || q[0] === 'stroke').map(q => (q[0] === 'fill' ? q[2].fillStyle : q[2].strokeStyle))); return s => inks.has(s); };
  const { helmet, cloth } = KIT.blue[0], dressing = '#efeadb', alive = paint('prone'), down = paint('down');
  assert.ok(alive(helmet) && alive(cloth) && !alive(dressing)); assert.ok(!down(helmet) && !down(cloth) && down(dressing));
  for (const n of [0, 1, 2]) { const dead = paint('dead' + n); assert.ok(!dead(helmet) && !dead(cloth) && !dead(dressing)); assert.ok(dead('rgba(78,18,13,0.75)'), 'blood under him'); }
});
test('the box of a team is around the men who can still fight', () => {
  const b = battle(), { bv } = picture(b), wide = bv.box(b.squads[0]); b.soldier('a2').state = 'down'; b.soldier('a2').x = 60; b.time += 0.1;
  const { bv: v2 } = picture(b, {}, null, bv, 30), r = v2.box(b.squads[0]); assert.ok(r.x1 < wide.x1 && r.x1 < 300);
});
test('a team in place shows a small arc, and a large one when asked', () => {
  const b = battle(), arcs = (view, edit = () => {}) => { const bv = new BattleView(b), R = bv.routes, out = [], A = R.arc, W = R.watch; let w = 0; R.arc = function (...a) { out.push([a[5], a[6].arc]); return A.apply(this, a); }; R.watch = function (...a) { w++; return W.apply(this, a); }; edit(); picture(b, view, null, bv, 1); return [w, ...out.flat()]; };
  assert.deepEqual(arcs({}), [1, 'defend', LEVEL.rest.arc]); assert.deepEqual(arcs({ selected: new Set(['A']) }), [1, 'defend', LEVEL.chosen.arc]); assert.deepEqual(arcs({ hoverSquad: 'A' }), [1, 'defend', LEVEL.over.arc]); assert.deepEqual(arcs({ planning: true }), [1, 'defend', LEVEL.asked.arc]);
  b.phase = 'deploy'; assert.deepEqual(arcs({}), [1, 'defend', LEVEL.asked.arc]); b.phase = 'live'; b.squads[0].settled = false; assert.deepEqual(arcs({}), [0, 'defend', LEVEL.rest.arc], 'on their way the plan is drawn');
});
test('a move is one plain line, before the battle as well as in it', () => {
  const b = battle(), blue = ORDER_COLORS.move; Object.assign(b.squads[0], { settled: false, order: { type: 'move', x: 70, y: 30, done: false } });
  const lines = () => picture(b).c.calls.filter(q => q[0] === 'stroke' && q[2].strokeStyle === blue).map(q => q[2].dash.length);
  assert.deepEqual(lines(), [0]); b.phase = 'deploy'; b.sides.blue.zone = { x: 0, y: 0, w: 40, h: 64 }; assert.deepEqual(lines(), [0]);
});
test('a click on a shape or close beside it means that report, and further off there is room to move', () => {
  const b = battle(); b.squads = []; b.soldiers = []; b.sides.blue.contacts = [mark('k', 60, 30, 5)]; const at = (bv, x, y) => { const p = bv.pick(x, y); return p && p.id; }, { bv } = picture(b), { shapes } = bv.foes.last.of.get('k');
  assert.equal(shapes.length, 4); for (const s of shapes) { assert.equal(at(bv, s.x * 10, s.y * 10), 'k'); assert.equal(at(bv, s.x * 10 + 12, s.y * 10), 'k'); } const { x1, y } = bv.foes.last.boxes.get('k'); assert.notEqual(at(bv, x1 + 30, y), 'k');
  b.sides.blue.contacts = [mark('n', 60, 30, 30, { heard: true })]; picture(b, {}, null, bv); assert.equal(at(bv, 600, 300), 'n'); assert.equal(at(bv, 620, 300), 'n'); assert.equal(at(bv, 640, 300), null, 'a noise is small, however vague it is');
});
test('the cue shows what the right button would do: a line of fire, or a way to go', () => {
  const b = battle(land(m => put(m, 45, 10, 1, 40, T.WALL))); b.sides.blue.contacts = [mark('k', 60, 30, 5), mark('free', 24, 8, 3)]; const sel = { selected: new Set(['A']) };
  const cue = (contactId, x, y) => picture(b, { ...sel, cue: { kind: 'fire', contactId, x, y }, mouse: { sx: x * 10, sy: y * 10 } }).texts;
  assert.ok(cue('k', 60, 30).includes('no clear shot from here')); assert.ok(cue('free', 24, 8).some(t => /^\d+ m$/.test(t)));
  put(b.map, 45, 30, 1, 1, T.GRASS); b.soldier('a1').y = 30; assert.ok(cue('k', 60, 30).some(t => /^\d+ m$/.test(t)), 'one man with a gap in front of him is enough');
  const lines = v => picture(b, { ...sel, ...v }).c.calls.filter(q => q[0] === 'stroke' && Object.values(ORDER_COLORS).includes(q[2].strokeStyle)).map(q => q[2].strokeStyle), move = { kind: 'move', contactId: null, x: 50, y: 50 };
  assert.deepEqual(lines({}), []); assert.deepEqual(lines({ cue: move }), [ORDER_COLORS.move]); assert.deepEqual(lines({ cue: move, armed: 'sneak' }), [ORDER_COLORS.sneak], 'an order in hand comes first');
});
test('dragging a direction shows the arc where the team will stand', () => {
  const b = battle(), bv = new BattleView(b), seen = [], A = bv.routes.arc; bv.routes.arc = function (ctx, x, y, R, face, type, L) { seen.push([Math.round(x), Math.round(y), face, type]); return A.call(this, ctx, x, y, R, face, type, L); };
  picture(b, { selected: new Set(['A']), armed: 'ambush', aim: { order: 'ambush', x: 50, y: 44, facing: -1.2 } }, null, bv, 1); assert.deepEqual(seen.at(-1), [500, 440, -1.2, 'ambush']);
});
test('what we know about a sighting is said with the mouse on it, and otherwise only its age', () => {
  const b = battle(); b.sides.blue.contacts = [mark('k', 60, 30, 5, { lastSeen: 20 }), mark('v', 70, 50, 2, { visible: true })]; const { texts } = picture(b, { hoverContact: 'k' });
  assert.deepEqual(texts.filter(t => /men|ago/.test(t)), ['Infantry, about 4 men', 'Last seen 30 s ago, within 5 m. Sure.']); const plain = picture(b).texts; assert.ok(plain.includes('30 s')); assert.ok(!plain.some(t => /~|men|ago/.test(t)));
});
test('while you place your teams an arrow says where he is expected, and only when he is the one who comes', () => {
  for (const [edge, size] of [['east', 14], ['west', 14], ['north', 14], ['south', 14], ['east', 4]]) {
    const b = battle(land(m => { m.exits = [{ edge, pos: 20, width: 7 }, { edge, pos: 50, width: 7 }]; })); b.phase = 'deploy'; b.spec.entry = { blue: 'west', red: edge }; b.sides.blue.zone = { x: 30, y: 10, w: 40, h: 40 };
    const c = new FakeCanvas(1440, 900).getContext('2d'), bv = new BattleView(b); bv.draw(c, { ox: 720 - 48 * size, oy: 450 - 32 * size, scale: size }, looking(), 0.05, null);
    const note = c.calls.findIndex(q => q[0] === 'fillText' && q[1][0] === 'expected from here'); assert.ok(note > 0, edge); const [, [x, y]] = c.calls.slice(0, note).findLast(q => q[0] === 'translate'); assert.ok(x > 60 && x < 1380 && y > 20 && y < 880, `${edge} ${x} ${y}`);
    b.spec.attacker = 'blue'; assert.ok(!picture(b).texts.includes('expected from here')); b.spec.attacker = 'red'; b.phase = 'live'; assert.ok(!picture(b).texts.includes('expected from here'));
  }
});
test('the arrow stays clear of the panels it is told about', () => {
  for (const edge of ['east', 'west', 'north', 'south']) {
    const b = battle(land(m => { m.exits = [{ edge, pos: 20, width: 7 }]; })); b.phase = 'deploy'; b.spec.entry = { blue: 'west', red: edge }; b.sides.blue.zone = { x: 30, y: 10, w: 40, h: 40 };
    const covers = [[0, 0, 300, 600], [1130, 0, 310, 500], [1130, 700, 310, 200], [300, 0, 830, 42]], c = new FakeCanvas(1440, 900).getContext('2d'), bv = new BattleView(b); bv.draw(c, { ox: 48, oy: 2, scale: 14 }, { ...looking(), covers }, 0.05, null);
    const note = c.calls.findIndex(q => q[0] === 'fillText' && q[1][0] === 'expected from here'); assert.ok(note > 0, edge); const [, [x, y]] = c.calls.slice(0, note).findLast(q => q[0] === 'translate');
    assert.ok(!covers.some(([a, d, w, h]) => x + 40 > a && x - 40 < a + w && y > d && y < d + h), `${edge} ${x} ${y}`);
  }
});
test('the light over a battle follows the clock, in the field and in the land around it', () => {
  assert.equal(battleHour({ hour: 14 }, 100), 16); assert.equal(battleHour({}, 0), 12); const b = battle(), bv = new BattleView(b); b.time = 0; picture(b, {}, null, bv, 1); const noon = bv.sky.tint.join(), baked = bv.terrain.light;
  b.time = 460; picture(b, {}, null, bv, 1); assert.notEqual(bv.sky.tint.join(), noon); assert.ok(bv.sky.night > 0.5); assert.equal(bv.terrain.light, baked, 'shadows are not painted again');
  const hour = (view, t = { id: 't1' }) => RegionView.prototype.hour({ time: 31 }, t, view); b.spec.territoryId = 't1'; assert.equal(hour({}), 7); assert.equal(hour({ battles: [b] }), battleHour(b.spec, 460)); assert.equal(hour({ battles: [b] }, { id: 't2' }), 7);
});
test('the label of a battle that waits counts down', () => {
  const b = battle(); b.phase = 'deploy'; b.spec.territoryId = 't1'; const say = planLeft => battleStatus({ battles: [] }, { id: 't1' }, { battles: [b], planLeft });
  assert.equal(say(undefined), 'Waiting for your plan'); assert.equal(say({ t1: 31.2 }), 'Your plan, 0:32 left'); assert.equal(say({ t1: 75 }), 'Your plan, 1:15 left'); assert.equal(say({ t1: 0 }), 'Your plan, 0:00 left'); assert.equal(say({ t2: 9 }), 'Waiting for your plan');
});
test('shells leave holes as wide as the cover they make, and only on open ground', () => {
  const m = land(q => { q.buildings.push({ id: 0, x: 40, y: 10, w: 8, h: 8, floors: 1, roof: 1 }); for (let y = 10; y < 18; y++) for (let x = 40; x < 48; x++) { q.building[q.idx(x, y)] = 0; q.tiles[q.idx(x, y)] = T.FLOOR; } put(q, 60, 40, 9, 9, T.WATER); });
  const he = scorchOf({ x: 20, y: 20, r: 8, kind: 'he' }, m, 1), bomb = scorchOf({ x: 20, y: 20, r: 13, kind: 'bomb' }, m, 1); assert.equal(he.kind, 'crater'); assert.ok(he.r < 6 && bomb.r > he.r * 2);
  assert.equal(scorchOf({ x: 44, y: 14, r: 8, kind: 'he' }, m, 1).kind, 'scorch'); assert.equal(scorchOf({ x: 20, y: 20, r: 5, kind: 'frag' }, m, 1).kind, 'scorch'); assert.equal(scorchOf({ x: 64, y: 44, r: 8, kind: 'he' }, m, 1), null);
});
test('a ditch is a clean line, an old shell hole is round, and new holes are neither', () => {
  const m = land(q => { for (let k = 0; k < 40; k++) put(q, 10 + k, 20 + (k >> 3), 1, 2, T.CRATER); put(q, 70, 40, 4, 4, T.CRATER); put(q, 80, 10, 1, 1, T.CRATER); }), t = terrain(m);
  assert.equal(t.trenches.length, 1); assert.equal(t.pits.length, 1); assert.ok(Math.abs(t.pits[0].x - 72) < 0.01 && Math.abs(t.pits[0].y - 42) < 0.01);
  const { loops } = t.trenches[0]; assert.equal(loops.length, 1); assert.ok(loops[0].length > 60); for (const [x, y] of loops[0]) assert.ok(x > 9 && x < 51 && y > 19 && y < 28);
  const i = m.idx(30, 23); assert.equal(t.crater[i], 0); assert.ok(t.spoil[i] > 0.2); assert.ok(t.crater[m.idx(80, 10)] > 0, 'a single tile stays soft'); keepOpening(m);
  put(m, 60, 55, 2, 2, T.CRATER); m.dirty.push(m.idx(60, 55), m.idx(61, 55), m.idx(60, 56), m.idx(61, 56)); for (let k = 0; k < 60; k++) t.update(20, null, 1); assert.ok(t.crater[m.idx(60, 55)] > 0.2); assert.equal(t.trenches.length, 1);
});
test('slanting walls become straight lines, straight ones, corners and quays stay', () => {
  const m = land(q => {
    for (let y = 0; y < 30; y++) for (let x = 0; x < 40; x++) if (Math.abs((x + 0.5) * 0.45 + 4 - (y + 0.5)) * 0.912 < 0.7) put(q, x, y, 1, 1, T.LOWWALL);
    put(q, 50, 5, 20, 1, T.LOWWALL); put(q, 50, 5, 1, 12, T.LOWWALL); put(q, 55, 30, 2, 2, T.LOWWALL); put(q, 74, 0, 6, 64, T.WATER); put(q, 72, 0, 2, 30, T.LOWWALL); put(q, 73, 30, 1, 30, T.LOWWALL);
  }), t = terrain(m); let worst = 0;
  for (const [i, [x, y, a]] of t.stones) {
    const X = i % m.w, Y = (i / m.w) | 0; if (X < 40 && Y < 25) { if (X > 4 && X < 35) { assert.notEqual(a, null, `${X} ${Y}`); worst = Math.max(worst, Math.abs(x * 0.45 + 4 - y) * 0.912); } } else assert.deepEqual([x, y, a], [X + 0.5, Y + 0.5, null], `${X} ${Y}`);
  }
  assert.ok(worst < 0.3, `${worst} m off the line`);
  const c = new FakeCanvas(9, 9).getContext('2d'); t.details(c, 50, 25, 62, 40, 8); assert.ok(c.calls.some(q => q[0] === 'rect' && q[1][2] > 0.9 && q[1][3] > 0.9), 'a block has no hole in the middle');
});
test('the edge line of a road lies on the road and stops at a side street', () => {
  const m = land(q => { put(q, 0, 28, 96, 9, T.ROAD); put(q, 40, 0, 8, 28, T.ROAD); put(q, 60, 28, 14, 1, T.PAVEMENT); }), t = terrain(m), l = t.lanes.filter(q => q.kind === 'road' && q.w >= 7.4); assert.ok(l.length);
  for (const lane of l) for (const s of [-1, 1]) {
    const c = new FakeCanvas(9, 9).getContext('2d'); t.edgeLine(c, lane, s); const pts = c.calls.filter(q => q[0] === 'lineTo' || q[0] === 'moveTo').map(q => q[1]); assert.ok(pts.length > 5);
    for (const [x, y] of pts) assert.equal(t.known[m.idx(Math.min(95, x | 0), y | 0)], T.ROAD); if (lane.pts[2][1] > 25 && lane.pts.length > 60) assert.ok(!pts.some(([x, y]) => y < 31 && x > 41.5 && x < 46.5), 'open where the side street comes in');
  }
});
