// The last repairs of the looks of round twelve: shadows of palms, borders of fields, walls that slant, jets on the ground and walls of smoke.
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeCanvas {
  constructor(w = 1, h = 1) { this.width = w; this.height = h; }
  getContext() { return (this.ctx ||= new Proxy({ canvas: this, createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), putImageData: im => { this.image = im; }, createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }) }, { get: (o, k) => (k in o ? o[k] : typeof k === 'symbol' ? undefined : () => {}), set: () => true })); }
}
globalThis.OffscreenCanvas = FakeCanvas;
const { Terrain } = await import('../src/render/terrain.js');
const { treeShade } = await import('../src/render/crowns.js');
const { cloud } = await import('../src/render/puffs.js');
const { BattleMap } = await import('../src/tactical/map.js');
const { generateMap } = await import('../src/tactical/mapgen.js');
const { T } = await import('../src/data/tiles.js');
const land = (biome, edit) => { const m = new BattleMap(64, 64); Object.assign(m, { biome, seed: 5, kind: 'village', features: [], objectives: [] }); m.tiles.fill(T.GRASS); edit(m); return m; };
const run = (m, hour = 11, until = t => t.lived) => { const t = new Terrain(m, { hour }); t.build = t.buildAll(); while (!until(t)) t.build.next(); return t; };

test('at a low sun the shadow of a palm hangs on its trunk', () => {
  const palm = [...Array(12).keys()].find(v => treeShade('arid', v).star), t = run(land('arid', m => { m.tiles[32 * 64 + 32] = T.TREE; }), 19.5), tree = t.trees.get(32 * 64 + 32); Object.assign(tree, { v: palm, r: 2.2, x: 32.5, y: 32.5 });
  t.S.fill(0); t.leafShade(0, 0, 64, 64); const L = t.light, q = Math.hypot(L.x, L.y); let far = 0;
  for (let d = 0.4; d < 14; d += 0.2) { const s = t.shadeAt(tree.x + L.x / q * d, tree.y + L.y / q * d); if (d < 4) assert.ok(s < 1 - L.shade * 0.5, `no shade ${d.toFixed(1)} m from the trunk`); if (s < 0.98) far = d; }
  assert.ok(far > 4 && far < 9, `it reaches ${far.toFixed(1)} m`);
});
test('fields that meet in a slanting line do not show the tiles', () => {
  const t = run(land('temperate', m => m.tiles.fill(T.CROPS))), { w } = t, F = t.fields.find(Boolean), plain = c => ({ ...F, a: c, b: c, soil: c, bare: false }); t.fields[1] = plain([250, 0, 0]); t.fields[2] = plain([0, 0, 250]); t.wear.fill(0); t.worn.fill(0);
  for (let i = 0; i < t.fieldOf.length; i++) t.fieldOf[i] = ((i / w) | 0) < 16 + (i % w) / 2 ? 1 : 2; t.blur(0, 0, w, t.h);
  const n = 320, d = new Uint8ClampedArray(n * n * 4); t.shadeRows(d, 8, 8, n, 0, n, 8); let flat = 0, longest = 0, was = -1;
  for (let x = 0; x < n; x++) { let y = 0; while (y < n && d[(y * n + x) * 4] > 60) y++; flat = y === was ? flat + 1 : 0; was = y; longest = Math.max(longest, flat); } assert.ok(longest < 12, `a straight step of ${longest / 8} m`);
});
test('a wall that slants towards a straight one is joined to it once', () => {
  const t = run(land('temperate', m => { for (let x = 10; x < 40; x++) m.tiles[30 * 64 + x] = T.WALL; for (let x = 12; x < 36; x++) for (const q of [x, x + 1]) m.tiles[(24 + ((q - 12) / 4 | 0) - (q > 35 ? 1 : 0)) * 64 + x] = T.LOWWALL; })), at = (x, y) => t.known[y * 64 + x]; let slants = 0, joins = 0;
  for (const [i, p] of t.stones) { if (p[2] === null) continue; slants++; t.stonesAt(i % 64, (i / 64) | 0, at, (a, b, c, d) => { if (d > 29.9) joins++; }); } assert.ok(slants > 10, `${slants}`); assert.ok(joins < 2, `${joins} teeth`);
});
test('a jet on the ground brings its own soft shadow, not one of square tiles', () => {
  const t = run(generateMap({ seed: 12, kind: 'airfield', biome: 'arid', links: ['west', 'east'].map((edge, i) => ({ edge, territoryId: 't' + i })) })); assert.ok(t.jets.size > 40); assert.equal(t.boxes.filter(b => b.kind === 'plane').length > 0, true);
  for (const i of t.jets) assert.ok(t.H[((i / t.w) | 0) * 4 * t.w * 4 + (i % t.w) * 4] < 1);
});
test('a wall of smoke is softer than a puff on its own and hides as much', () => {
  const sum = (deep, f) => [0, 1, 2, 3].map(v => { const { data } = cloud('214,214,210', v, deep).image; return f(data); }), alpha = d => { let n = 0; for (let i = 3; i < d.length; i += 4) n += d[i] / 255; return n / (d.length / 4); };
  const rough = d => { let n = 0, k = 0; for (let y = 30; y < 82; y++) for (let x = 30; x < 82; x++) { const i = (y * 112 + x) * 4; n += Math.abs(d[i] - d[i + 4]) + Math.abs(d[i] - d[i + 448]); k++; } return n / k; };
  const near = sum(1, alpha), wall = sum(0.2, alpha); wall.forEach((a, v) => { assert.ok(Math.abs(a - near[v]) < 0.03, `${a} and ${near[v]}`); assert.ok(Math.abs(a - 0.271) < 0.01, `${a}`); }); assert.ok(sum(0.2, rough).reduce((p, q) => p + q) < sum(1, rough).reduce((p, q) => p + q) * 0.5);
});
