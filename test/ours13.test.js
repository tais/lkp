// Round thirteen: our own people are found at a glance. A thin pale line round everybody, yellow round a chosen squad, and plates in the colour of the task force with an arrow.
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() { return (this.ctx ||= fakeContext(this)); } }
function fakeContext(canvas) {
  const state = { globalAlpha: 1, strokeStyle: '#000', fillStyle: '#000', lineWidth: 1, globalCompositeOperation: 'source-over', font: '' }, stack = [], calls = [], own = {
    canvas, calls, stack, save() { stack.push({ ...state }); }, restore() { assert.ok(stack.length, 'restore without save'); Object.assign(state, stack.pop()); }, setLineDash() {}, getTransform: () => ({ a: 1 }),
    measureText: s => ({ width: s.length * 7 }), createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), createPattern: () => null,
  };
  return new Proxy(own, {
    get: (o, k) => (k in o ? o[k] : k in state ? state[k] : typeof k === 'symbol' ? undefined : (...a) => { for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${k} ${a}`); calls.push([k, a, { ...state }]); }),
    set: (o, k, v) => { if (k === 'globalAlpha' && !(v >= -1e-6 && v <= 1.000001)) throw new RangeError('alpha ' + v); if (k === 'lineWidth' && !(v > 0)) throw new RangeError('lineWidth ' + v); state[k] = v; return true; }, has: () => true,
  });
}
globalThis.OffscreenCanvas = FakeCanvas;
const { BattleView } = await import('../src/render/battleView.js');
const { CALM, OVER } = await import('../src/render/ours.js');
const { RIM } = await import('../src/render/foes.js');
const { EdgeBank } = await import('../src/render/rims.js');
const { parseColor } = await import('../src/render/sprites.js');
const { SELECTED, groupColor } = await import('../src/core/constants.js');
const { BattleMap } = await import('../src/tactical/map.js');
const { T } = await import('../src/data/tiles.js');

const GROUPS = [{ id: 'g1', color: 0 }, { id: 'g2', color: 2 }], land = (w = 160, h = 100) => Object.assign(new BattleMap(w, h), { kind: 'farmland', biome: 'temperate', seed: 5, objectives: [], exits: [], features: [], zones: {} });
// spots: [x, y] of each squad of four. The last one is a tank when asked for.
function battle(spots = [[40, 30], [70, 30]], { hour = 12, tank = null } = {}) {
  const b = { spec: { hour, kind: 'farmland', biome: 'temperate', entry: { blue: 'west', red: 'east' }, attacker: 'red' }, map: land(), time: 50, phase: 'live', squads: [], soldiers: [], vehicles: [], projectiles: [], drones: [], objectives: [], visible: { blue: new Set(), red: new Set() }, sides: { blue: { contacts: [], pendingSupport: [] } }, visAt: () => false,
    squad(id) { return this.squads.find(q => q.id === id); }, soldier(id) { return this.soldiers.find(s => s.id === id); }, vehicle(id) { return this.vehicles.find(v => v.id === id); }, squadsOf(side) { return this.squads.filter(q => q.side === side); } };
  const add = (i, x, y, o) => b.squads.push({ id: 'q' + i, side: 'blue', type: 'rifle', name: 'Viper ' + (i + 1), number: i + 1, groupId: i % 2 ? 'g2' : 'g1', x, y, active: true, soldierIds: [], vehicleId: null, status: { key: 'ready', text: 'Ready' }, order: null, queue: [], ...o });
  spots.forEach(([x, y], i) => { add(i, x, y, {}); for (let k = 0; k < 4; k++) { const s = { id: `s${i}${k}`, side: 'blue', squadId: 'q' + i, x: x + (k % 2) * 1.6 - 0.8, y: y + (k >> 1) * 1.6 - 0.8, facing: 0, stance: 'stand', state: 'ok', health: 100, firingUntil: 0, weapon: { key: 'rifle' }, crew: false }; b.soldiers.push(s); b.squads[i].soldierIds.push(s.id); } });
  if (tank) { add(spots.length, ...tank, { type: 'tank', vehicleId: 'v' }); b.vehicles.push({ id: 'v', side: 'blue', squadId: 'q' + spots.length, type: 'tank', x: tank[0], y: tank[1], heading: 0.4, turret: 1, state: 'ok' }); } return b;
}
function show(b, scale = 6) {
  const c = new FakeCanvas(1440, 900).getContext('2d'), bv = new BattleView(b), xf = { ox: 0, oy: 0, scale }, lines = [];
  const run = (n = 1, o = {}, dt = 0.1) => { for (let i = 0; i < n; i++) { b.time += 0.1; c.calls.length = 0; lines.length = 0; bv.draw(c, xf, { selected: new Set(), mouse: null, planning: false, groups: GROUPS, ...o }, dt, null); if (bv.ours.banks && !bv.ours.spied) spy(); } assert.equal(c.stack.length, 0); return lines; };
  const spy = () => { bv.ours.spied = true; for (const k of bv.ours.banks) for (const f of ['soldier', 'vehicle']) { const F = EdgeBank.prototype[f]; k[f] = function (x, ...a) { lines.push({ color: k.color, a: x.globalAlpha, x: a[0], y: a[1], car: f === 'vehicle' }); return F.call(this, x, ...a); }; } };
  run(2); return { bv, c, xf, run, lines, hit: id => bv.hits.find(h => h.kind === 'squad' && h.id === id) };
}
// What the plates say: numbers are written once and kept as pictures, names are written every time.
const said = s => [...s.c.calls, ...[...s.bv.ours.faces.values()].flatMap(k => k.getContext('2d').calls)].filter(q => q[0] === 'fillText').map(q => q[1][0]);
const light = v => { const [r, g, b] = parseColor(v).map(q => (q / 255 <= 0.03928 ? q / 255 / 12.92 : ((q / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }, contrast = (p, q) => (Math.max(light(p), light(q)) + 0.05) / (Math.min(light(p), light(q)) + 0.05);

// ---------- lines ----------
test('every one of ours has one pale line, by day and at night, near and far, and the dead have none', () => {
  for (const hour of [12, 1]) for (const scale of [3.4, 6, 14, 24]) { const b = battle([[20, 15], [40, 20]], { hour, tank: [30, 25] }), s = show(b, scale), l = s.run(); assert.equal(l.length, 9, `${hour} h at ${scale}`); assert.ok(l.every(q => q.color === CALM)); assert.equal(l.filter(q => q.car).length, 1); }
  const b = battle(), s = show(b); b.soldiers[0].state = 'dead'; b.soldiers[1].state = 'surrendered'; assert.equal(s.run().length, 6);
});
test('the wounded have a faint line at most, an empty vehicle has none', () => {
  const b = battle([[40, 30]], { tank: [70, 40] }), s = show(b); b.soldiers[0].state = 'down'; const l = s.run(), [faint, ...rest] = l.filter(q => !q.car).sort((p, q) => p.a - q.a); assert.equal(rest.length, 3); assert.ok(faint.a < 0.45 * rest[0].a); b.vehicles[0].state = 'abandoned'; assert.equal(s.run().filter(q => q.car).length, 0);
});
test('a chosen squad is yellow to the last man, its vehicle too, and the one under the mouse is in between', () => {
  const b = battle([[40, 30], [70, 30]], { tank: [90, 50] }), s = show(b), n = (l, c) => l.filter(q => q.color === c).length; let l = s.run(1, { selected: new Set(['q0']) }); assert.equal(n(l, SELECTED), 4); assert.equal(n(l, CALM), 5); assert.ok(l.slice(-4).every(q => q.color === SELECTED), 'on top');
  l = s.run(1, { selected: new Set(['q0', 'q2']), hoverSquad: 'q1' }); assert.equal(n(l, SELECTED), 5); assert.equal(n(l, OVER), 4); assert.equal(n(l, CALM), 0); const [calm, over, pick] = s.bv.ours.banks; assert.ok(calm.edge < over.edge && over.edge < pick.edge); assert.equal(n(s.run(1, { selected: new Set(['q0']), hoverSquad: 'q0' }), OVER), 0);
});
test('under a tree and in smoke the line is as faint as the man, but a chosen squad stays clear', () => {
  const b = battle(), i = b.map.idx(40, 30); b.map.tiles[i] = T.TREE; for (let y = 27; y < 34; y++) for (let x = 67; x < 74; x++) b.map.smoke[b.map.idx(x, y)] = 0.8; const s = show(b), a = s.run().map(q => q.a); assert.ok(a.every(v => v < 0.65), `${a}`); const l = s.run(1, { selected: new Set(['q0']) }).filter(q => q.color === SELECTED); assert.equal(l.length, 4); assert.ok(l.every(q => q.a > 0.8));
});
test('nobody needs to tell red from green: our line is far lighter than the red one, and that one is as it was', () => {
  assert.ok(contrast(CALM, RIM) > 3.5, `${contrast(CALM, RIM)}`); assert.equal(RIM, '#d4281a'); const k = new EdgeBank(null, RIM, 1.1), one = new FakeCanvas(99, 99).getContext('2d'); k.begin(); k.soldier(one, 40, 40, 0, 9, 1, 'red', 'rifle', 'stand'); const [e] = k.items.values(), used = new Set(e.g.calls.filter(q => q[0] === 'fill').map(q => q[2].fillStyle)); assert.deepEqual([...used], [RIM]);
});
test('the bank of lines stays small, whatever the zoom does', () => {
  const k = new EdgeBank(null, CALM, 1.1, '#000000'), c = new FakeCanvas(99, 99).getContext('2d'); let most = 0; for (let i = 0; i < 400; i++) { k.begin(); for (const pose of ['stand', 'walk0', 'walk1', 'walk2', 'prone', 'crouch']) for (const gun of ['carbine', 'lmg', 'sniper']) k.soldier(c, 40, 40, i, 8 + (i % 60) * 0.5, 2, 'blue', gun, pose); most = Math.max(most, k.bytes); }
  assert.ok(most < 60 * 1024 * 1024, `${most}`); assert.ok(k.items.size > 0); let sum = 0; for (const e of k.items.values()) sum += e.bytes; assert.equal(sum, k.bytes);
});
test('no brackets lie on the ground round a chosen squad', () => {
  const s = show(battle()); s.run(1, { selected: new Set(['q0', 'q1']) }); assert.ok(s.c.calls.filter(q => q[0] === 'stroke' && q[2].strokeStyle === SELECTED).length <= 4, 'only the plates'); assert.equal(typeof s.bv.brackets, 'undefined');
});

// ---------- plates ----------
test('a plate is the colour of the task force with a number, and no name', () => {
  const s = show(battle()); s.run(); const fills = s.c.calls.filter(q => q[0] === 'fill').map(q => q[2].fillStyle); for (const g of GROUPS) assert.ok(fills.includes(groupColor(g))); const texts = said(s); assert.ok(texts.includes('1') && texts.includes('2')); assert.ok(!texts.some(t => /VIPER/.test(t))); const kept = s.bv.ours.faces.size; s.run(20); assert.equal(s.bv.ours.faces.size, kept, 'written once');
});
test('a plate hangs above its squad and covers nobody, also when twenty squads stand close together', () => {
  const one = show(battle([[60, 60]])); one.run(3); const h = one.hit('q0'); assert.ok(h.y + h.h < 59 * 6 && h.y + h.h > 50 * 6, 'just above them'); assert.ok(Math.abs(h.x + h.w / 2 - 360) < 6);
  const spots = Array.from({ length: 20 }, (_, i) => [60 + (i % 5) * 9, 40 + (i / 5 | 0) * 9]), b = battle(spots), s = show(b); s.run(5); let hidden = 0; for (const m of b.soldiers) for (const k of s.bv.hits) if (k.kind === 'squad' && m.x * 6 > k.x && m.x * 6 < k.x + k.w && m.y * 6 > k.y && m.y * 6 < k.y + k.h) hidden++; assert.ok(hidden <= 4, `${hidden} of ${b.soldiers.length} men under a plate`); assert.equal(new Set(s.bv.hits.filter(k => k.kind === 'squad').map(k => k.id)).size, 20);
});
test('no plate hides under the bar along the top', () => {
  const s = show(battle([[60, 9]])); s.run(3, { covers: [[0, 0, 1440, 44]] }); assert.ok(s.hit('q0').y >= 46, `${s.hit('q0').y}`);
});
test('a squad that is spread out has its plate over a man of it and not over empty ground', () => {
  const b = battle([[60, 60]]); b.soldiers.forEach((m, i) => { m.x = [30, 44, 80, 95][i]; m.y = [50, 66, 52, 70][i]; }); const s = show(b); s.run(3); const h = s.hit('q0'), x = (h.x + h.w / 2) / 6, y = (h.y + h.h / 2) / 6; assert.ok(b.soldiers.some(m => Math.abs(m.x - x) < 2 && m.y > y && m.y - y < 6), `${x} ${y}`); const was = [h.x, h.y]; s.run(5); assert.deepEqual([s.hit('q0').x, s.hit('q0').y], was, 'and it stays with him');
});
test('choosing a squad brings its name and strength and leaves the plate where it is', () => {
  const s = show(battle()); s.run(3); const was = { ...s.hit('q0') }; s.run(1, { selected: new Set(['q0']) }); const now = s.bv.hits.filter(h => h.kind === 'squad' && h.id === 'q0'); assert.deepEqual([now[0].x, now[0].y, now[0].w], [was.x, was.y, was.w]); assert.ok(now[1].w > was.w); const texts = s.c.calls.filter(q => q[0] === 'fillText').map(q => q[1][0]); assert.ok(texts.includes('VIPER 1')); assert.ok(!texts.includes('VIPER 2'));
});
test('close by the plates are smaller', () => { const b = battle([[30, 20]]), w = scale => { const s = show(b, scale); s.run(2); return s.hit('q0').w; }; assert.equal(w(5), w(7)); assert.ok(w(24) < 0.9 * w(6)); });
test('trouble hangs on the side of a plate, reloading says nothing, and the plate does not move for it', () => {
  const b = battle([[40, 30]]), s = show(b); s.run(3); const { x, y, w } = s.hit('q0'), marks = key => { let n = 0; const M = s.bv.stateMark; b.squads[0].status = { key, text: '' }; s.bv.stateMark = function (...a) { n++; return M.apply(this, a); }; s.run(); s.bv.stateMark = M; const h = s.hit('q0'); assert.deepEqual([h.x, h.y, h.w], [x, y, w]); return n; }; assert.equal(marks('pinned'), 1); assert.equal(marks('reloading'), 0); assert.equal(marks('ready'), 0);
});
test('a plate that had to step aside goes home when there is room again, and slides', () => {
  const b = battle([[60, 60]]), s = show(b); s.run(3); const at = () => { const h = s.hit('q0'); return [h.x, h.y]; }, home = at(), wall = { covers: [[home[0] - 60, home[1] - 60, 160, 90]] }; s.run(20, wall); assert.ok(Math.hypot(at()[0] - home[0], at()[1] - home[1]) > 20, 'aside'); let was = at(), most = 0; for (let i = 0; i < 330; i++) { s.run(1, {}, 1 / 60); const p = at(); most = Math.max(most, Math.hypot(p[0] - was[0], p[1] - was[1])); was = p; } assert.deepEqual(was, home); assert.ok(most < 25, `${most} px in one picture`);
});

// ---------- the replay ----------
test('in the replay ours have their line as well, the dead have none, and many squads are numbers', () => {
  const go = n => { const b = battle(Array.from({ length: n }, (_, i) => [20 + (i % 6) * 20, 20 + (i / 6 | 0) * 18])), s = show(b), sample = { time: 5, soldiers: b.soldiers.map(m => ({ ...m, state: m.id === 's00' ? 'dead' : 'ok' })), vehicles: [], contacts: [], shots: [], explosions: [], objectives: {} }; s.c.calls.length = 0; s.lines.length = 0; s.bv.drawReplay(s.c, s.xf, sample, { enemies: true }); assert.equal(s.c.stack.length, 0); return [s.lines.length, said(s)]; };
  const [few, names] = go(3), [many, numbers] = go(14); assert.equal(few, 11); assert.ok(names.includes('VIPER 2')); assert.equal(many, 55); assert.ok(!numbers.some(t => /VIPER/.test(t)) && numbers.includes('14'));
});
