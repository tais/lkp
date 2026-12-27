// Round eighteen: the pictures of men, vehicles and the lines round them lie close together on a few sheets, without the empty pixels round them, and a frame copies from there.
import test from 'node:test';
import assert from 'node:assert/strict';

// A canvas that knows which of its pixels have ink (as a box), who wrote on it when, and who read from it.
const made = []; let clock = 0;
class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; this.read = this.wrote = 0; made.push(this); } getContext() { return (this.ctx ||= pen(this)); } }
function pen(canvas) {
  let m = [1, 0, 0, 1, 0, 0], pts = [], lid = [-1e9, -1e9, 1e9, 1e9], s = { lineWidth: 1, globalAlpha: 1, globalCompositeOperation: 'source-over' }; const stack = [], copies = [];
  const mul = (a, b, c, d, e, f) => { m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]; }, at = (x, y) => { assert.ok(Number.isFinite(x + y)); pts.push([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]); }, k = () => Math.hypot(m[0], m[1]);
  const ink = w => { canvas.wrote = ++clock; if (/atop|out/.test(s.globalCompositeOperation) || !pts.length) return; const X = pts.map(p => p[0]), Y = pts.map(p => p[1]), b = [Math.max(Math.min(...X) - w, lid[0]), Math.max(Math.min(...Y) - w, lid[1]), Math.min(Math.max(...X) + w, lid[2]), Math.min(Math.max(...Y) + w, lid[3])]; if (b[0] < b[2] && b[1] < b[3]) canvas.ink = canvas.ink ? canvas.ink.map((v, i) => (i < 2 ? Math.min : Math.max)(v, b[i])) : b; };
  const own = {
    canvas, copies, save() { stack.push([m, { ...s }, lid]); }, restore() { assert.ok(stack.length); [m, s, lid] = stack.pop(); }, translate: (x, y) => mul(1, 0, 0, 1, x, y), scale: (x, y) => mul(x, 0, 0, y, 0, 0), rotate: a => mul(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0),
    beginPath() { pts = []; }, moveTo: at, lineTo: at, quadraticCurveTo: (a, b, x, y) => { at(a, b); at(x, y); }, rect(x, y, w, h) { at(x, y); at(x + w, y); at(x + w, y + h); at(x, y + h); }, roundRect(x, y, w, h) { own.rect(x, y, w, h); }, closePath() {}, clearRect() { canvas.ink = null; canvas.wrote = ++clock; },
    clip() { const X = pts.map(p => p[0]), Y = pts.map(p => p[1]); lid = [Math.max(lid[0], Math.min(...X)), Math.max(lid[1], Math.min(...Y)), Math.min(lid[2], Math.max(...X)), Math.min(lid[3], Math.max(...Y))]; },
    ellipse(x, y, rx, ry, r) { for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, u = Math.cos(a) * rx, v = Math.sin(a) * ry; at(x + u * Math.cos(r) - v * Math.sin(r), y + u * Math.sin(r) + v * Math.cos(r)); } }, arc(x, y, r) { own.ellipse(x, y, r, r, 0); },
    fill() { ink(0); }, stroke() { ink(s.lineWidth / 2 * k()); }, fillRect(x, y, w, h) { const old = pts; pts = []; own.rect(x, y, w, h); ink(0); pts = old; },
    drawImage(im, ...a) { assert.ok(im.width > 0 && a.every(Number.isFinite)); im.read = ++clock; const [x, y, w, h] = a.slice(-4), [u, v, p, q] = a.length > 4 ? a : [0, 0, im.width, im.height]; assert.ok(u >= 0 && v >= 0 && u + p <= im.width && v + q <= im.height, 'inside the picture it copies from'); copies.push({ im, src: [u, v, p, q], to: [x, y, w, h], m: m.slice() });
      const b = im.ink; canvas.wrote = ++clock; if (!b) return; const old = pts, X = t => x + (t - u) * w / p, Y = t => y + (t - v) * h / q; pts = []; own.rect(X(Math.max(u, b[0])), Y(Math.max(v, b[1])), Math.max(0, Math.min(u + p, b[2]) - Math.max(u, b[0])) * w / p, Math.max(0, Math.min(v + q, b[3]) - Math.max(v, b[1])) * h / q); ink(0); pts = old; },
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {}, createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
  };
  return new Proxy(own, { get: (o, q) => (q in o ? o[q] : s[q]), set: (o, q, v) => { s[q] = v; return true; } });
}
globalThis.OffscreenCanvas = FakeCanvas;
const { SpriteBank } = await import('../src/render/sprites.js');
const { RimBank, LineBank, EdgeBank, PlainBank, LightBank, ShadeBank } = await import('../src/render/rims.js');
const SUN = { x: 0.6, y: 0.8, len: 1 }, paper = () => new FakeCanvas(1440, 900).getContext('2d'), GUNS = ['carbine', 'rifle', 'lmg', 'gpmg', 'sniper', 'rpg', 'atgm', 'mortar'], POSES = ['stand', 'aim', 'crouch', 'crouchaim', 'prone', 'crawl1', 'cower', 'yield', 'down', 'dead0', 'dead1', 'dead2', 'walk1', 'walk4', 'run0', 'run3'], CARS = ['tank', 'ifv', 'mrap', 'aa', 'cmdv', 'technical', 'truck'];
const BANKS = { men: (l = SUN) => new SpriteBank(l, { mud: [124, 104, 76] }), light: l => new LightBank(l), rim: l => new RimBank(l, '#ffd75e', 3), line: l => new LineBank(l, '#4a3830', 1.6), edge: l => new EdgeBank(l, '#d2f1ff', 1.2, '#0d1922'), plain: l => new PlainBank(l, '#d4281a', '#111111'), shade: l => new ShadeBank(l, '#cfbab0', '#8b746a') };
const crowd = (bank, c, n = 40, scale = 9, dpr = 1, turn = 0) => { bank.begin(); for (let i = 0; i < n; i++) bank.soldier(c, 40 + i * 20, 300, i * 0.7 + turn, scale, dpr, i % 2 ? 'red' : 'blue', GUNS[i % 8], POSES[i % 16], i % 3); for (let i = 0; i < n / 8; i++) bank.vehicle(c, 60 + i * 90, 500, i + turn, i * 2, scale, dpr, i % 2 ? 'red' : 'blue', CARS[i % 7], 'ok', i % 3); }, still = (bank, c, n = 60) => { for (let i = 0; i < n; i++) crowd(bank, c); };

test('a crowd is copied from a few sheets, by every bank', () => {
  for (const [name, make] of Object.entries(BANKS)) { const bank = make(), c = paper(); still(bank, c); c.copies.length = 0; crowd(bank, c); const from = new Set(c.copies.map(q => q.im)); assert.ok(c.copies.length >= 45, name); assert.ok(from.size <= (name === 'edge' ? 9 : 5), `${name}: from ${from.size} canvases`); bank.dispose(); }
});
test('nothing is written to a sheet once the copying of a frame has begun', () => {
  for (const name of ['men', 'edge', 'plain']) { const bank = BANKS[name](), c = paper(), banks = [bank, bank.outer, bank.inner].filter(Boolean), begin = bank.begin.bind(bank); let start = 0, sheets = 0; bank.begin = () => { begin(); start = clock; };
    for (let f = 0; f < 120; f++) { crowd(bank, c, 40, 9 + (f >> 4), 1, f * 0.05); for (const b of banks) for (const { cv } of b.pages) { sheets++; assert.ok(cv.wrote <= start, `${name} frame ${f}`); } } assert.ok(sheets > 100); bank.dispose(); }
});
test('a night in which nobody moves paints nothing, and a turret that turns is put together once a frame', () => {
  const bank = BANKS.men(), c = paper(), night = turn => { bank.begin(); for (let i = 0; i < 20; i++) bank.vehicle(c, 60 + i * 60, 500, i, i ? i : turn, 9, 2, i % 2 ? 'red' : 'blue', CARS[i % 7], 'ok', i % 3, true); for (let i = 0; i < 20; i++) bank.soldier(c, 40 + i * 20, 300, i, 9, 2, 'blue', GUNS[i % 8], POSES[i % 16], i % 3, false, true); };
  for (let i = 0; i < 90; i++) night(0); let t = clock; c.copies.length = 0; night(0); assert.equal(c.copies.length, 40, 'one copy for everybody, hull and turret together'); assert.ok(made.every(k => k === c.canvas || k.wrote <= t), 'and nothing painted');
  for (let i = 0; i < 40; i++) night(0.03 * i); for (let i = 0; i < 25; i++) night(9); t = clock; night(9.03); assert.equal(made.filter(k => k !== c.canvas && k.wrote > t).length, 1); assert.equal(bank.sheets.size, 24); bank.dispose(); assert.equal(bank.sheets.size, 0);
});
test('what was lent from another size does not stay in a vehicle that stands still', () => {
  const bank = BANKS.men(), c = paper(), night = scale => { bank.begin(); for (let i = 0; i < 8; i++) bank.vehicle(c, 60 + i * 60, 500, i, i, scale, 1, 'blue', CARS[i % 7], 'ok', 0, true); return [...bank.sheets.values()].filter(k => k.lent).length; }; for (let i = 0; i < 9; i++) night(8); assert.ok(night(20) > 0, 'after a zoom there is something else to show'); for (let i = 0; i < 9; i++) night(20); assert.equal(night(20), 0); bank.dispose();
});
test('on a finer screen a vehicle and its line keep their place and size', () => {   // the window goes to another screen, where twice the pixels at half the zoom are as many as before
  for (const name of ['men', 'edge']) { const middle = old => { const bank = BANKS[name](), c = paper(); for (const [scale, dpr] of old ? [[12, 1], [6, 2]] : [[6, 2]]) { bank.begin(); c.copies.length = 0; bank.vehicle(c, 300, 200, 0.7, 2, scale, dpr, 'blue', 'tank', 'ok', 0, name === 'men'); } bank.dispose(); return c.copies.map(q => [...q.to, ...q.src]); }; assert.deepEqual(middle(true), middle(false), name); }
});
test('no ink is left behind, whoever it is and wherever the sun stands', () => {
  let n = 0; for (const sun of [SUN, { x: -0.95, y: 0.31, len: 2.6 }, { x: 0.2, y: -0.98, len: 0.5 }]) for (const [name, make] of Object.entries(BANKS)) { const bank = make(sun), c = paper(); if (bank.edge === undefined) Object.defineProperty(bank, 'most', { value: Infinity }); bank.begin();
    for (const z of [7, 24]) { for (const pose of POSES) for (const gun of GUNS) bank.soldier(c, 0, 0, n++ * 0.37, z, 1, n & 1 ? 'red' : 'blue', gun, pose, n % 9, n % 5 === 0, n % 4 === 0); if (name !== 'edge') for (const type of CARS) for (const state of ['ok', 'destroyed']) bank.vehicle(c, 0, 0, n++ * 0.37, n * 0.61, z, 1, n & 1 ? 'red' : 'blue', type, state, n % 4); }
    if (name === 'shade') for (const pose of ['stand', 'crouch', 'prone']) for (const gun of ['rifle', 'rpg', 'sniper']) for (const hot of [false, true]) bank.man(c, 0, 0, n++, 1 + n % 3, pose, gun, hot);
    for (const [key, e] of bank.items) { const [a, b, u, v] = e.cv.ink, W = e.cv.width, H = e.cv.height; assert.ok(Math.max(a, 0) >= e.x && Math.max(b, 0) >= e.y && Math.min(u, W) <= e.x + e.w && Math.min(v, H) <= e.y + e.h, `${name} ${key}: ${e.cv.ink.map(Math.round)} in ${[e.x, e.y, e.x + e.w, e.y + e.h]}`); assert.ok((e.x === 0 || a >= e.x + 1) && (e.x + e.w === W || u <= e.x + e.w - 1), `${key}: a clear pixel round it`); } bank.dispose(); }
});
test('neighbours on a sheet never touch, and the sheets are well filled', () => {
  const bank = BANKS.men(), c = paper(); for (let f = 0; f < 400; f++) crowd(bank, c, 40, 12, 2, f * 0.11); const on = new Map(); for (const e of bank.items.values()) if (bank.pages.some(p => p.cv === e.cv)) on.set(e.cv, [...(on.get(e.cv) || []), e]); assert.ok(on.size >= 3); let used = 0, all = 0;
  for (const [cv, l] of on) { for (let i = 0; i < l.length; i++) for (let j = 0; j < i; j++) { const p = l[i], q = l[j]; assert.ok(p.x + p.w < q.x || q.x + q.w < p.x || p.y + p.h < q.y || q.y + q.h < p.y, `${[p.x, p.y, p.w, p.h]} and ${[q.x, q.y, q.w, q.h]}`); } if (cv !== bank.pages.at(-1).cv) { used += l.reduce((n, e) => n + e.w * e.h, 0); all += cv.width * cv.height; } } assert.ok(used / all > 0.5, `${used / all}`);
});
test('he stands on the same spot after his picture has moved, and far fewer pixels are copied', () => {
  const spot = q => { const [x, y, w, h] = q.to, [a, b, c, d, e, f] = q.m; return [a * x + c * y + e, b * x + d * y + f, w, h].map(v => v.toFixed(6)).join(' '); }, bank = BANKS.men(), c = paper(), whole = []; Object.defineProperty(bank, 'most', { value: Infinity }); crowd(bank, c, 40, 16); const before = c.copies.map(spot), from = new Set(c.copies.map(q => q.im)); for (let i = 0; i < 60; i++) crowd(bank, c, 40, 16);
  c.copies.length = 0; crowd(bank, c, 40, 16); assert.deepEqual(c.copies.map(spot), before); assert.ok(c.copies.every(q => !from.has(q.im) || q.im.width === 1 || bank.pages.some(p => p.cv === q.im))); for (const e of bank.items.values()) whole.push(e.cell * e.cell); assert.ok(c.copies.reduce((n, q) => n + q.src[2] * q.src[3], 0) < 0.6 * whole.reduce((a, b) => a + b, 0) * c.copies.length / whole.length);
});
test('over its limit a bank throws away what is old, and never what is on the screen', () => {
  for (const [name, room] of [['men', 48], ['edge', 16]]) {
    made.length = 0; const bank = BANKS[name](), c = paper(), MB = 1024 * 1024; let most = 0, tidied = 0; const tidy = bank.tidy.bind(bank); bank.tidy = () => { const seen = [...bank.items.values()].filter(e => e.used >= bank.frame - 1); tidied++; tidy(); assert.ok(seen.every(e => e.have && e.cv.width > 1), 'still there'); assert.ok(bank.held < 0.8 * bank.room, 'there is room again'); };
    if (name === 'men') Object.defineProperty(bank, 'most', { value: Infinity }); for (let f = 0; f < 900; f++) { bank.begin(); for (let i = 0; i < 6; i++) bank.soldier(c, 40, 40, f * 0.21 + i, name === 'men' ? 32 : 24 + (f % 90) * 0.2, 1, i & 1 ? 'red' : 'blue', GUNS[(f + i) % 8], POSES[(f * 3 + i) % 16], (f >> 4) % 4, f % 3 === 0); if (name === 'men') for (let i = 0; i < 3; i++) bank.vehicle(c, 0, 0, f * 0.21 + i, f * 0.17, 32, 1, i & 1 ? 'red' : 'blue', CARS[(f + i) % 7], ['ok', 'immobile', 'abandoned'][f % 3], f % 7); most = Math.max(most, made.filter(k => k.width > 1 && k !== c.canvas).reduce((n, k) => n + k.width * k.height * 4, 0)); }
    assert.ok(tidied > 0, `${name} never came to its limit`); assert.ok(most < (room + 14) * MB, `${name}: ${(most / MB).toFixed(1)} MB`); bank.dispose();
  }
});
test('when a battle is over nothing of it is left, and two battles share no sheet', () => {
  const a = BANKS.edge(), b = BANKS.edge(), m = BANKS.men(), c = paper(); made.length = 0; for (const k of [a, b, m]) still(k, c); const of = k => new Set([k, k.outer, k.inner].filter(Boolean).flatMap(q => q.pages.map(p => p.cv))), A = of(a), B = of(b); assert.ok(A.size && B.size && ![...A].some(cv => B.has(cv)));
  for (const k of [a, b, m]) { k.dispose(); assert.equal(k.items.size + k.bytes + k.held, 0); } const left = made.filter(cv => cv.width > 1); assert.ok(left.length <= 4, `${left.map(cv => [cv.width, cv.height])}`);   // the shadow of the moment, weather and mud, which every battle uses again
  still(m, c); assert.ok(m.items.size > 0, 'and it can start again'); m.dispose();
});
test('a browser that gives no canvas for a while loses no picture and no memory by it', () => {
  const bank = BANKS.men(), c = paper(), give = FakeCanvas.prototype.getContext; let no = 0; for (let f = 0; f < 60; f++) crowd(bank, c, 40, 12, 2, f * 0.11);
  FakeCanvas.prototype.getContext = function () { if (!this.ctx && this.width === 512 && this.height === 512) { no++; return null; } /* a sheet */ return give.call(this); };
  try { for (let f = 60; f < 160; f++) crowd(bank, c, 40, 12, 2, f * 0.11); bank.full = 0; bank.room = 1; crowd(bank, c, 40, 12, 2, 0); } finally { FakeCanvas.prototype.getContext = give; bank.room = 48 << 20; } assert.ok(no > 0 && no < 400, `${no}: one try a frame is enough`);
  for (let f = 0; f < 90; f++) crowd(bank, c, 40, 12, 2, f * 0.11); const kept = new Set([...bank.own, ...bank.pages].map(e => e.cv)), all = [...bank.items.values()].filter(e => e.have); assert.ok(all.every(e => kept.has(e.cv)), 'every picture is somewhere the bank knows of');
  assert.equal(bank.bytes, [...bank.items.values()].reduce((n, e) => n + e.bytes, 0)); bank.dispose(); assert.ok([...kept].every(cv => cv.width === 1));
});
