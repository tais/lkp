// What only shows when trees, ground, houses and men of round twelve are together: shortcuts that may not change the picture, and what has to agree.
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeCanvas {
  constructor(w = 1, h = 1) { this.width = w; this.height = h; }
  getContext() { return (this.ctx ||= new Proxy({ canvas: this, createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }) }, { get: (o, k) => (k in o ? o[k] : typeof k === 'symbol' ? undefined : () => {}), set: () => true })); }
}
globalThis.OffscreenCanvas = FakeCanvas;
const { Terrain } = await import('../src/render/terrain.js');
const { BattleMap } = await import('../src/tactical/map.js');
const { T } = await import('../src/data/tiles.js');
const land = (kind, edit, seed = 5) => { const m = new BattleMap(64, 64); Object.assign(m, { biome: 'temperate', seed, kind, features: [], objectives: [] }); edit(m); return m; };
const run = (m, until) => { const t = new Terrain(m, { hour: 11 }); t.build = t.buildAll(); while (!until(t)) t.build.next(); return t; };
const pixels = (t, ppm, x0 = 8, y0 = 8, n = 40) => { const w = n * ppm, d = new Uint8ClampedArray(w * w * 4); t.shadeRows(d, x0, y0, w, 0, w, ppm); return d; };

test('plain grass takes a shortcut and gets the same colour as the long way', () => {
  const t = run(land('urban', m => m.tiles.fill(T.GRASS)), q => q.lived); for (const ppm of [2, 8, 20]) { t.flags.fill(0); const quick = pixels(t, ppm); t.flags.fill(1); assert.deepEqual(pixels(t, ppm), quick, `at ${ppm} px a metre`); } // 1: something hard may be near, so every pixel asks for everything
});
test('the first rough picture does not wait for paths, ruts and painted textures', () => {
  const m = land('village', q => { q.tiles.fill(T.GRASS); for (let y = 0; y < 64; y++) for (let x = 30; x < 34; x++) q.tiles[y * 64 + x] = T.DIRT; }), t = new Terrain(m, { hour: 11 }), P = Terrain.prototype, seen = { 2: new Set(), 8: new Set() };
  t.paint = function* (...a) { seen[a[5]].add(`${t.lived} ${t.wear.some(v => v > 60)}`); yield* P.paint.apply(t, a); }; t.build = t.buildAll(); while (!t.ready) t.build.next();
  assert.deepEqual([...seen[2]], ['false false']); assert.deepEqual([...seen[8]], ['true true'], 'the ruts are there before anything is painted properly'); assert.ok(t.flags.some(f => f & 64));
});
test('two fields side by side do not meet in a staircase of tiles', () => {
  const t = run(land('village', m => { m.tiles.fill(T.CROPS); }), q => q.lived), { w } = t, F = t.fields.find(Boolean); t.fields[1] = { ...F, a: [250, 0, 0], b: [250, 0, 0], soil: [250, 0, 0], bare: false }; t.fields[2] = { ...F, a: [0, 0, 250], b: [0, 0, 250], soil: [0, 0, 250], bare: false };
  for (let i = 0; i < t.fieldOf.length; i++) t.fieldOf[i] = i / w < 32 ? 1 : 2; t.blur(0, 0, w, t.h); t.wear.fill(0); t.worn.fill(0); const d = pixels(t, 8), n = 320, rows = new Set(); for (let x = 0; x < n; x++) for (let y = 1; y < n; y++) if (d[((y - 1) * n + x) * 4] > 120 && d[(y * n + x) * 4 + 2] > 120 && d[(y * n + x) * 4] < 120) { rows.add(y); break; }
  assert.ok(rows.size > 6, `the border runs over ${rows.size} rows of pixels`); assert.ok(Math.max(...rows) - Math.min(...rows) < 8 * 3, 'and stays within a metre and a half of where it is');
});
