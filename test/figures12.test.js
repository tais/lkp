// Round twelve: men and vehicles that are found at a glance. Whose they are by their light, what they are by their shape, and no stutter when the zoom changes.
import test from 'node:test';
import assert from 'node:assert/strict';

// A canvas that knows where it draws: every stroke and shape is kept with its points in pixels.
class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() { return (this.ctx ||= pen(this)); } }
function pen(canvas) {
  let m = [1, 0, 0, 1, 0, 0], pts = [], s = { fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, globalAlpha: 1, globalCompositeOperation: 'source-over', lineCap: 'butt', lineJoin: 'miter' }; const stack = [], log = [], images = [];
  const mul = (a, b, c, d, e, f) => { m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]; }, at = (x, y) => { assert.ok(Number.isFinite(x + y)); pts.push([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]); }, k = () => Math.hypot(m[0], m[1]);
  const keep = (kind, color, wide) => log.push({ kind, color, wide, pts: pts.slice(), mode: s.globalCompositeOperation }), own = {
    canvas, log, images, save() { stack.push([m, { ...s }]); }, restore() { assert.ok(stack.length); [m, s] = stack.pop(); }, translate: (x, y) => mul(1, 0, 0, 1, x, y), scale: (x, y) => mul(x, 0, 0, y, 0, 0), rotate: a => mul(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0), getTransform: () => ({ a: 1 }),
    beginPath() { pts = []; }, moveTo: at, lineTo: at, quadraticCurveTo: (a, b, x, y) => { at(a, b); at(x, y); }, rect() {}, closePath() {}, clip() {}, arc() {}, clearRect() {}, fillRect() {}, putImageData() {}, setLineDash() {},
    ellipse(x, y, rx, ry, r) { for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, u = Math.cos(a) * rx, v = Math.sin(a) * ry; at(x + u * Math.cos(r) - v * Math.sin(r), y + u * Math.sin(r) + v * Math.cos(r)); } },
    roundRect(x, y, w, h) { at(x, y); at(x + w, y); at(x + w, y + h); at(x, y + h); }, fill() { keep('fill', s.fillStyle, 0); }, stroke() { keep('stroke', s.strokeStyle, s.lineWidth * k()); },
    drawImage(im, ...a) { assert.ok(im.width > 0); images.push([im, ...a]); }, createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
  };
  return new Proxy(own, { get: (o, q) => (q in o ? o[q] : s[q]), set: (o, q, v) => { s[q] = v; return true; } });
}
globalThis.OffscreenCanvas = FakeCanvas;
const { SpriteBank, PAINT, poseOf, tone, parseColor } = await import('../src/render/sprites.js');
const { figure, KIT } = await import('../src/render/men.js');
const { skinOf } = await import('../src/render/vehicles.js');
const { Pen } = await import('../src/render/pen.js');
const { EdgeBank } = await import('../src/render/rims.js');
const SUN = { x: 0.6, y: 0.8, len: 1 }, paper = () => new FakeCanvas(1440, 900).getContext('2d'), GUNS = ['carbine', 'rifle', 'smg', 'shotgun', 'lmg', 'gpmg', 'dmr', 'sniper', 'rpg', 'atgm', 'mortar'];
const POSES = ['stand', 'aim', 'crouch', 'crouchaim', 'prone', 'crawl0', 'crawl1', 'cower', 'yield', 'down', 'dead0', 'dead1', 'dead2', ...[0, 1, 2, 3, 4, 5].flatMap(i => ['walk' + i, 'run' + i])], light = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
const inside = (pts, x, y) => { let on = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [a, b] = pts[i], [c, d] = pts[j]; if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) on = !on; } return on; };

test('our camouflage is much lighter than his and never warm', () => {
  const mean = (side, seed, small) => { const g = paper(), sum = [0, 0, 0]; skinOf(PAINT[side], seed, 3.6, 1.6, small)({ g }); let n = 0; for (let x = -3.5; x < 3.6; x += 0.1) for (let y = -1.5; y < 1.6; y += 0.1) { let c = parseColor(PAINT[side].hull); for (const q of g.log) if (inside(q.pts, x, y)) { const a = q.color.startsWith('rgba') ? +q.color.split(',')[3].slice(0, -1) : 1; c = parseColor(q.color).map((v, i) => v * a + c[i] * (1 - a)); } c.forEach((v, i) => { sum[i] += v; }); n++; } return sum.map(v => v / n); };
  for (const seed of [3, 4, 11, 12]) for (const small of [true, false]) { const ours = mean('blue', seed, small), his = mean('red', seed, small); assert.ok(light(ours) - light(his) >= 45, `${light(ours)} ${light(his)}`); assert.ok(ours[0] - ours[2] < 14 && his[0] - his[2] > 30, `${ours} ${his}`); }
});
test('our men are lighter and cooler than his, and no look of ours is as dark as his lightest soldier', () => {
  const mean = (side, look) => { const g = paper(), sum = [0, 0, 0]; let n = 0; figure(new Pen(g), side, 'rifle', 'prone', look, 0.5, -0.5, 32); for (let x = -0.45; x < 0.4; x += 0.02) for (let y = -0.25; y < 0.25; y += 0.02) { let c = null; for (const q of g.log) if (q.kind === 'fill' && typeof q.color === 'string' && inside(q.pts, x, y)) { const a = q.color.startsWith('rgba') ? +q.color.split(',')[3].slice(0, -1) : 1; c = parseColor(q.color).map((v, i) => v * a + (c ? c[i] : v) * (1 - a)); } if (c) { c.forEach((v, i) => { sum[i] += v; }); n++; } } return sum.map(v => v / n); };
  const ours = [0, 1, 2, 3].map(v => mean('blue', v)), his = [0, 1, 2].map(v => mean('red', v)), avg = l => l.reduce((n, c) => n + light(c), 0) / l.length; assert.ok(avg(ours) - avg(his) >= 20, `${avg(ours)} ${avg(his)}`); assert.ok(Math.min(...ours.map(light)) > Math.max(...his.map(light)), `${ours.map(light)} ${his.map(light)}`);
  for (const c of ours) for (const h of his) assert.ok(c[0] - c[2] < h[0] - h[2], `${c} ${h}`); assert.equal(new Set([...KIT.blue, ...KIT.red].map(k => k.cloth)).size, KIT.blue.length + KIT.red.length, 'nobody is a copy');
});
test('the coloured mark is on every armed vehicle, and on none that is burnt out', () => {
  for (const side of ['blue', 'red']) for (const type of ['tank', 'ifv', 'mrap', 'aa', 'cmdv', 'technical']) for (const scale of [6, 24]) for (const state of ['ok', 'immobile', 'abandoned', 'destroyed']) {
    const bank = new SpriteBank(SUN, { mud: [124, 104, 76] }); bank.begin(); bank.vehicle(paper(), 0, 0, 0.3, 1, scale, 1, side, type, state, 1); const has = [...bank.items.values()].some(e => e.g.log.some(q => q.color === PAINT[side].mark)); assert.equal(has, state !== 'destroyed', `${side} ${type} ${state}`);
  }
});
test('no barrel is thinner than a pixel, however far away', () => {
  for (const px of [9, 12, 16, 22, 32]) for (const gun of GUNS) { const g = paper(), p = new Pen(g); g.scale(px, px); figure(p, 'blue', gun, 'aim', 0, 0.5, -0.5, px); const tube = g.log.filter(q => q.kind === 'stroke' && /^#(1f201c|4e5236|5f6548|4d5141)$/.test(q.color)); assert.ok(tube.length, gun); for (const q of tube) assert.ok(q.wide >= 1, `${gun} at ${px}: ${q.wide}`); }
});
test('the line round a man covers all of him, in every pose and with every weapon', () => {
  const reach = (log, a) => Math.max(...log.flatMap(q => q.pts.map(([x, y]) => x * Math.cos(a) + y * Math.sin(a) + q.wide / 2)));
  for (const side of ['blue', 'red']) for (const pose of POSES) for (const gun of ['carbine', 'gpmg', 'rpg', 'mortar']) {
    const A = paper(), B = paper(), p = new Pen(A), q = new Pen(B); A.scale(9, 9); B.scale(9, 9); q.sil = '#d4281a'; q.grow = 0.1; figure(p, side, gun, pose, 0, 0.5, -0.5, 9); figure(q, side, gun, pose, 0, 0, 0, 9); assert.ok(B.log.every(k => k.color === '#d4281a'));
    for (let i = 0; i < 16; i++) assert.ok(reach(B.log, i * Math.PI / 8) >= reach(A.log.filter(k => k.wide === 0 || k.wide > 0.2), i * Math.PI / 8), `${side} ${pose} ${gun}`);
  }
});
test('after a zoom at most six new pictures a frame, and everybody is still there', () => {
  const bank = new SpriteBank(SUN), c = paper(), all = scale => { bank.begin(); const n = c.images.length; for (let i = 0; i < 60; i++) bank.soldier(c, i, 0, i * 0.4, scale, 1, i % 2 ? 'red' : 'blue', GUNS[i % 5], POSES[i % 6], i % 2 ? i % 3 : 0); for (let i = 0; i < 6; i++) bank.vehicle(c, i, 9, i, i, scale, 1, i % 2 ? 'red' : 'blue', ['tank', 'ifv', 'aa'][i % 3], 'ok', i); assert.equal(c.images.length - n, 72, 'nobody is missing'); return bank.fresh; };
  all(9); all(9); let frames = 0, n; do { n = all(24); assert.ok(n <= 6, `${n} new pictures`); frames++; } while (n && frames < 60); assert.ok(frames > 5 && frames < 40, `${frames} frames until all of them are sharp`);
  const rim = new EdgeBank(SUN, '#d4281a', 1.1); rim.begin(); assert.equal(rim.most, Infinity, 'a line that is kept on a sheet is always the right one');
});
test('the pictures of men and vehicles stay under 48 MB', () => {
  const bank = new SpriteBank(SUN), c = paper(); let most = 0; for (let f = 0; f < 700; f++) { bank.begin(); for (let i = 0; i < 3; i++) bank.soldier(c, 0, 0, f * 0.37 + i, 24, 2, i ? 'red' : 'blue', GUNS[(f + i) % 11], POSES[(f * 7 + i) % POSES.length], i); bank.vehicle(c, 0, 0, f * 0.21, f * 0.33, 24, 2, f % 2 ? 'red' : 'blue', ['tank', 'aa', 'cmdv'][f % 3]); most = Math.max(most, bank.bytes); } assert.ok(most < 49 * 1024 * 1024, `${most}`);
});
test('six steps for a man who walks, and one who kneels and fires looks like it', () => {
  const s = { id: 'm', state: 'ok', stance: 'stand', firingUntil: 0 }, steps = speed => new Set(Array.from({ length: 60 }, (_, i) => poseOf(s, i * 0.05, speed, 5))); assert.equal(steps(1.5).size, 6); assert.equal(steps(4).size, 6);
  assert.equal(poseOf({ ...s, stance: 'crouch' }, 0, 0, 5), 'crouch'); assert.equal(poseOf({ ...s, stance: 'crouch', firingUntil: 9 }, 0, 0, 5), 'crouchaim');
});
test('drawn once more over crowns, smoke or the night he has no second shadow', () => {
  const shadows = bare => { const bank = new SpriteBank(SUN); bank.begin(); bank.soldier(paper(), 0, 0, 0, 24, 1, 'blue', 'carbine', 'stand', 0, false, bare); bank.vehicle(paper(), 0, 0, 0, 0, 24, 1, 'blue', 'tank', 'ok', 0, bare); return [...bank.items.values()].map(e => e.g.images.filter(q => q.length > 6 && q[1] === 0 && q[2] === 0 && q[3] === q[4] && q[3] > 60).length); };
  assert.deepEqual(shadows(true), [0, 0, 0]); assert.ok(shadows(false).every(n => n >= 1));
});
