// Round nine: enemies in sight are calm. One thin red line round a man in his own clothes, nothing red on the ground, and still found at a glance.
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() { return (this.ctx ||= fakeContext(this)); } }
function fakeContext(canvas) {
  const state = { globalAlpha: 1, strokeStyle: '#000', fillStyle: '#000', lineWidth: 1, globalCompositeOperation: 'source-over' }, stack = [], calls = [], own = {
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
const { RIM, ARROW } = await import('../src/render/foes.js');
const { EdgeBank, PlainBank } = await import('../src/render/rims.js');
const { parseColor } = await import('../src/render/sprites.js');
const { BattleMap } = await import('../src/tactical/map.js');

const land = (w = 160, h = 120) => Object.assign(new BattleMap(w, h), { kind: 'farmland', biome: 'temperate', seed: 5, objectives: [], exits: [], features: [], zones: {} });
const man = (id, side, squadId, x, y, o = {}) => ({ id, side, squadId, x, y, facing: 0, stance: 'stand', state: 'ok', health: 100, firingUntil: 0, weapon: { key: 'rifle' }, crew: false, ...o });
function battle(hour = 12) {
  const b = { spec: { hour, kind: 'farmland', biome: 'temperate', entry: { blue: 'west', red: 'east' }, attacker: 'red' }, map: land(), time: 50, phase: 'live', squads: [], soldiers: [], vehicles: [], projectiles: [], drones: [], objectives: [], visible: { blue: new Set(), red: new Set() }, sides: { blue: { contacts: [], pendingSupport: [] } }, visAt: () => false,
    squad() { return undefined; }, soldier(id) { return this.soldiers.find(s => s.id === id); }, vehicle(id) { return this.vehicles.find(v => v.id === id); } };
  for (const i of [0, 1, 2, 3, 4, 5]) b.soldiers.push(man('r' + i, 'red', 'R', 60 + i * 1.5, 30 + (i % 2), { stance: ['stand', 'crouch', 'prone'][i % 3] }));
  b.vehicles.push({ id: 'v', side: 'red', squadId: 'T', type: 'tank', x: 80, y: 40, heading: 1, turret: 2, state: 'ok' }); return b;
}
function show(b, scale = 9) {
  const c = new FakeCanvas(1440, 900).getContext('2d'), bv = new BattleView(b), xf = { ox: 0, oy: 0, scale }, order = [];
  const run = (seconds = 0.1, o = {}) => { for (let i = 0; i < Math.round(seconds * 10); i++) { b.time += 0.1; c.calls.length = 0; order.length = 0; bv.draw(c, xf, { selected: new Set(), mouse: null, planning: false, cue: null, aim: null, ...o }, 0.1, null); } assert.equal(c.stack.length, 0); return bv.foes; };
  run(); const { foes } = bv, D = bv.drawMan, C = bv.drawCar, R = foes.rim; bv.drawMan = function (x, s, ...a) { if (s.side === 'red') order.push('him ' + s.id); return D.call(this, x, s, ...a); }; bv.drawCar = function (x, s, ...a) { if (s.side === 'red') order.push('him ' + s.id); return C.call(this, x, s, ...a); }; foes.rim = function (x, e, ...a) { order.push('line ' + e.id); return R.call(this, x, e, ...a); };
  return { bv, c, run, xf, order };
}
const all = b => { b.visible.blue = new Set([...b.soldiers, ...b.vehicles].filter(q => q.side === 'red').map(q => q.id)); };
const reddish = v => { const m = /^#([0-9a-f]{6})$/i.exec(v); if (!m) return false; const [r, g, b] = parseColor(v); return r > 120 && r > 1.5 * g && r > 1.5 * b; };

test('nothing red is painted on the ground round an enemy, by day or by night, standing or walking', () => {
  for (const hour of [12, 1]) for (const scale of [3.4, 5, 9, 18]) {
    const b = battle(hour), s = show(b, scale); all(b); s.run(1); for (let i = 0; i < 25; i++) { for (const q of b.soldiers) q.x -= 0.15; s.run(); }
    const red = s.c.calls.filter(q => q[0] === 'fill' && reddish(q[2].fillStyle)); assert.equal(red.length, 0, `${hour} h at ${scale}: ${red.map(q => q[2].fillStyle)}`); assert.ok(s.bv.foes.seen[0].m.steps.length > 0, 'he does leave prints');
  }
});
test('every enemy in sight has his line, after himself, so nothing of his own lies on it', () => {
  for (const hour of [12, 1]) for (const scale of [5, 9, 18]) { const b = battle(hour), s = show(b, scale); all(b); s.run(0.5); for (const id of b.visible.blue) { const at = s.order.lastIndexOf('him ' + id); assert.ok(at >= 0, id); assert.equal(s.order[at + 1], 'line ' + id, `${hour} h at ${scale}`); } }
});
test('from far away he is a small plain figure without a line, larger than ours, and nobody is drawn who is not in sight', () => {
  const b = battle(), s = show(b, 3.4), f = s.run(0.2), n = () => { let k = 0; const S = PlainBank.prototype.soldier; f.plain.soldier = function (...a) { k++; return S.apply(this, a); }; s.run(); delete f.plain.soldier; return k; };
  assert.equal(n(), 0); b.visible.blue = new Set(['r0', 'r1']); s.run(0.5); assert.equal(n(), 2); assert.equal([...f.bank.items.keys()].length, 0); assert.ok(f.size < 10 && f.size >= s.bv.figure * 1.2);
  s.xf.scale = 9; s.run(0.2); assert.equal(n(), 0); assert.ok(f.bank.items.size > 0);
});
test('the line is as wide at one zoom as at another', () => {
  const k = new EdgeBank(null, RIM, 1.1); for (const dpr of [1, 2]) for (let px = 8.5; px < 21; px += 0.3) { const got = px * dpr / k.size(px * dpr); assert.ok(got > 0.93 && got < 1.07, `${px} at ${dpr}: ${got}`); }
});
test('the line of a vehicle goes round hull and turret together and leaves its inside alone', () => {
  const k = new EdgeBank({ x: 0.6, y: 0.8, len: 1 }, RIM, 1.1), c = new FakeCanvas(900, 900).getContext('2d'); k.begin(); k.vehicle(c, 300.3, 300.7, 0.4, 2, 9, 1, 'red', 'tank', 'ok');
  assert.equal(c.calls.filter(q => q[0] === 'drawImage').length, 1); const [sheet] = k.sheets.values(), on = sheet.getContext('2d').calls.filter(q => q[0] === 'drawImage').map(q => q[2].globalCompositeOperation); assert.deepEqual(on, ['source-over', 'source-over', 'destination-out', 'destination-out']);
  k.vehicle(c, 340, 310, 0.4, 2, 9, 1, 'red', 'tank', 'ok'); assert.equal(k.sheets.size, 1, 'kept while it only drives on'); for (let i = 0; i < 60; i++) k.vehicle(c, 300, 300, i, 2, 9, 1, 'red', 'ifv', 'ok'); assert.ok(k.sheets.size <= 24, `${k.sheets.size}`); k.dispose(); assert.equal(k.sheets.size, 0);
});
test('the pale shape of one who is gone has no red in it and is fainter than he was', () => {
  const b = battle(), s = show(b); all(b); s.run(1); b.visible.blue = new Set(['v']); const f = s.run(0.3); assert.equal(f.pale.length, 6); for (const v of [f.last.sharp.pale, f.last.soft.pale, f.last.haze.pale, f.last.sharp.dark]) assert.ok(!reddish(v), v);
  const a = [], M = f.last.shape; f.last.shape = function (x, k, q, alpha, ...r) { a.push(alpha); return M.call(this, x, k, q, alpha, ...r); }; s.run(); assert.equal(a.length, 6); assert.ok(a.every(v => v < 0.65), `${a}`);
});
test('the plate is dark with a red edge, and the ring and the arrow are thin and short', () => {
  const b = battle(), s = show(b); all(b); s.run(0.1); const ring = s.c.calls.filter(q => q[0] === 'stroke' && q[2].strokeStyle === RIM && q[2].lineWidth < 2); assert.ok(ring.length > 0); s.run(1); const f = s.bv.foes; assert.equal(f.board.length, 2); assert.ok(ARROW <= 3);
  assert.ok(!s.c.calls.some(q => q[0] === 'fill' && reddish(q[2].fillStyle)), 'no red plates'); assert.ok(s.c.calls.filter(q => q[0] === 'stroke' && q[2].strokeStyle === RIM).length >= 2); for (const [k, , st] of s.c.calls) if (k === 'stroke' && st.strokeStyle === RIM) assert.ok(st.lineWidth <= 1.5, `${st.lineWidth}`);
});
test('a team that is hidden by the bar along the top has its plate under that bar, where it can be read', () => {
  const b = battle(), s = show(b); b.vehicles = []; all(b); for (const q of b.soldiers) q.y = -0.7 + (q.y - 30) * 0.1; s.run(1, { covers: [[0, 0, 1440, 42], [6, 50, 44, 400]] });
  assert.equal(s.bv.foes.board.length, 1); const [p] = s.bv.foes.board; assert.ok(p.y - 8 >= 42, `the plate is at ${p.y}`); assert.ok(p.y < 90, 'and still beside them');
});
