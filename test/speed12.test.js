// The speed of round twelve: what is made ahead, what waits, and what a slow computer does without.
import test from 'node:test';
import assert from 'node:assert/strict';

let made = 0; class FakeCanvas {
  constructor(w = 1, h = 1) { this.width = w; this.height = h; made++; }
  getContext() { return (this.ctx ||= new Proxy({ canvas: this, images: [], drawImage(...a) { this.images.push(a); }, createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }) }, { get: (o, k) => (k in o ? o[k] : typeof k === 'symbol' ? undefined : () => {}), set: () => true })); }
}
globalThis.OffscreenCanvas = FakeCanvas;
const { Terrain, warmGround } = await import('../src/render/terrain.js');
const { woven } = await import('../src/render/surfaces.js');
const { BattleView } = await import('../src/render/battleView.js');
const { SpriteBank } = await import('../src/render/sprites.js');
const { BattleMap } = await import('../src/tactical/map.js');
const { T } = await import('../src/data/tiles.js');
const field = () => { const m = new BattleMap(64, 64); Object.assign(m, { biome: 'temperate', seed: 5, kind: 'village', features: [], objectives: [] }); m.tiles.fill(T.GRASS); for (let y = 0; y < 64; y++) for (let x = 30; x < 36; x++) m.tiles[y * 64 + x] = T.ROAD; return m; };

test('the textures of the ground are woven in a quiet moment, a step at a time', () => {
  assert.equal(woven(), false); let n = 0; for (const _ of warmGround()) n++; assert.ok(n > 20); assert.equal(woven(), true);
});
test('a field is painted before anybody looks, and goes again when nobody will', () => {
  const v = new BattleView({ map: field(), spec: { hour: 11 }, vehicles: [], soldiers: [], squads: [] }); assert.equal(v.terrain, null); let n = 0; while (v.ahead(8)) assert.ok(n++ < 5000);
  assert.ok(v.terrain.ready); const { base } = v.terrain; v.shut(); assert.equal(v.terrain, null); assert.equal(base.width, 1, 'its canvases are given back'); assert.equal(v.ahead(8), true, 'and it can start again'); v.dispose(); assert.equal(v.ahead(8), false);
});
test('what is only for the closest zoom is made after the field is ready', () => {
  const t = new Terrain(field(), { hour: 11 }); while (!t.ready) t.build.next(); assert.ok(![...t.sprites.keys()].some(k => /112$|^pit|^scorch/.test(k)), [...t.sprites.keys()].join(' ')); for (let i = 0; i < 40; i++) t.update(50, null, 1); assert.equal(t.spare, null); assert.ok(t.sprites.has('hedge3112') && t.sprites.has('pit2true'));
});
test('a slow computer shades a quarter of the pixels, and the ground lies where it was', () => {
  const count = rich => { const t = new Terrain(field(), { hour: 11 }); while (!t.ready) t.build.next(); t.rich = rich; let n = 0; const P = Terrain.prototype; t.shadeRows = (o, x, y, w, a, b, ...r) => { n += w * (b - a); P.shadeRows.call(t, o, x, y, w, a, b, ...r); }; const g = new FakeCanvas(512, 512).getContext('2d'); for (const _ of t.paint(g, 32, 0, 64, 32, 8, 256, 0)); return [n, g.images.filter(a => a[0].width === 1 && a.length === 5 && a[3] === 256).map(a => a.slice(1))]; };
  assert.equal(count(true)[0], 256 * 256); const [n, laid] = count(false); assert.equal(n, 128 * 128); assert.deepEqual(laid, [[256, 0, 256, 256]]);
});
test('a man who looks as he did in the last frame needs no key, and gets the same picture', () => {
  const bank = new SpriteBank({ x: 0.6, y: 0.8, len: 1 }), at = (...a) => { const c = new FakeCanvas(9, 9).getContext('2d'); bank.begin(); for (const m of a) bank.soldier(c, 5, 5, m[0], 12, 1, m[1], 'rifle', m[2], m[3]); return c.images.map(i => [i[0], i[1], i[3]]); };
  const A = [0.1, 'red', 'stand', 1], B = [2, 'blue', 'prone', 2]; const first = at(A, B); let asked = 0; const get = bank.items.get.bind(bank.items); bank.items.get = k => (asked++, get(k)); assert.deepEqual(at(A, B), first); assert.equal(asked, 0); assert.deepEqual(at(B, A), [first[1], first[0]], 'another order costs a look, and nothing else'); assert.ok(asked > 0);
  const [gone] = first[0]; for (const e of bank.items.values()) if (e.cv === gone) e.have = 0; assert.notEqual(at(B, A).length, 0); // a picture that was dropped is painted again
});
