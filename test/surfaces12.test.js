// The ground of the battlefield: what it is made of, where its kinds meet, and what people and wheels did to it before the battle.
import test from 'node:test';
import assert from 'node:assert/strict';

const calls = [];
class FakeCanvas {
  constructor(w = 1, h = 1) { this.width = w; this.height = h; }
  getContext() {
    return (this.ctx ||= new Proxy({ canvas: this, createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), drawImage: (...a) => { calls.push(a.slice(1)); }, createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }) },
      { get: (o, k) => (k in o ? o[k] : typeof k === 'symbol' ? undefined : () => {}), set: () => true }));
  }
}
globalThis.OffscreenCanvas = FakeCanvas;
const { Terrain, cloudNoise, keepOpening } = await import('../src/render/terrain.js');
const { surfaces } = await import('../src/render/surfaces.js');
const { scatter } = await import('../src/render/wear.js');
const { BattleMap } = await import('../src/tactical/map.js');
const { generateMap } = await import('../src/tactical/mapgen.js');
const { T } = await import('../src/data/tiles.js');

const land = (biome, edit, w = 64, h = 64, seed = 5) => { const m = new BattleMap(w, h); Object.assign(m, { biome, seed, kind: 'village', features: [], objectives: [] }); edit(m); return m; };
const put = (m, x, y, w, h, t) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) m.tiles[m.idx(i, j)] = t; };
const ground = (m, o) => { const t = new Terrain(m, { hour: 11 }, o); t.build = t.buildAll(); while (!t.lived) t.build.next(); return t; }; // read and lived in, but not painted in full
const pixels = (t, x0, y0, x1, y1, ppm) => { const w = (x1 - x0) * ppm, h = (y1 - y0) * ppm, d = new Uint8ClampedArray(w * h * 4); t.shadeRows(d, x0, y0, w, 0, h, ppm); return d; };
const mean = d => { const s = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) s[k] += d[i + k]; return s.map(v => v / (d.length / 4)); };
const VILLAGE = biome => generateMap({ seed: 903, kind: 'village', biome, links: ['west', 'east', 'north', 'south'].map((edge, i) => ({ edge, territoryId: `t${i}` })), field: { w: 256, h: 192 } });

// The land around the field in regionView.js is painted in the colours of before 26 December 2026. A seam shows when these move.
const WAS = {
  temperate: { grass: [97.8, 108.1, 58.2], earth: [110.5, 92, 67], sand: [178.9, 160.8, 121.8], crops: [156.3, 134.3, 83.8], plough: [107.1, 87.8, 64], road: [102.7, 100.8, 96] },
  arid: { grass: [136.3, 130.2, 84.9], earth: [156.4, 130.7, 94.6], sand: [196, 174.1, 131.3], crops: [150.3, 139.2, 86.2], plough: [107.1, 87.8, 64], road: [127.4, 119.8, 106.5] },
  boreal: { grass: [77.7, 89.3, 60.1], earth: [84.9, 73.5, 60.6], sand: [158, 148.4, 123.7], crops: [98.1, 98.1, 59.6], plough: [107.1, 87.8, 64], road: [102.7, 100.8, 96] },
};
const KINDS = { grass: m => m.tiles.fill(T.GRASS), earth: m => { m.kind = 'industrial'; m.tiles.fill(T.DIRT); }, sand: m => m.tiles.fill(T.SAND), crops: m => m.tiles.fill(T.CROPS), plough: m => m.tiles.fill(T.DIRT), road: m => m.tiles.fill(T.ROAD) };

test('no kind of ground moved more than 6 of 255 from the colours of the countryside', () => {
  for (const [biome, was] of Object.entries(WAS)) for (const [kind, c] of Object.entries(was)) {
    const now = mean(pixels(ground(land(biome, KINDS[kind])), 8, 8, 56, 56, 8)); now.forEach((v, k) => assert.ok(Math.abs(v - c[k]) < 6, `${biome} ${kind}: ${now.map(Math.round)} was ${c.map(Math.round)}`));
  }
});

test('the painted textures are the same every time, average a half, and repeat without a seam', () => {
  const { all, cracks } = surfaces(cloudNoise); assert.equal(all.length, 512 * 512); assert.equal(surfaces(cloudNoise).all, all, 'made once');
  let b = 0, c = 0, across = 0, inside = 0; for (let i = 0; i < all.length; i++) { b += all[i] & 255; c += (all[i] >> 8) & 255; } for (const v of [b, c]) assert.ok(Math.abs(v / all.length / 255 - 0.5) < 0.02);
  for (let y = 0; y < 512; y++) { across += Math.abs((all[y * 512 + 511] & 255) - (all[y * 512] & 255)); inside += Math.abs((all[y * 512 + 255] & 255) - (all[y * 512 + 256] & 255)); } assert.ok(across < inside * 1.25 && cracks.some(v => v > 100));
});

test('where two kinds of ground meet there are no hard steps', () => {
  // The same place in only the one, only the other, and half of each: a pixel that is neither is a mix.
  const pairs = [['temperate', T.GRASS, T.DIRT], ['temperate', T.GRASS, T.CROPS], ['arid', T.SAND, T.DIRT], ['arid', T.SAND, T.CROPS]];
  for (const [biome, a, b] of pairs) {
    const kind = m => { m.kind = 'industrial'; }, m = [m => put(m, 0, 0, 64, 64, a), m => put(m, 0, 0, 64, 64, b), m => { put(m, 0, 0, 64, 64, a); put(m, 32, 0, 32, 64, b); }].map(f => pixels(ground(land(biome, q => { kind(q); f(q); })), 30, 8, 34, 56, 8));
    let mixed = 0, all = 0, left = 0; const w = 32, off = (p, q, i) => Math.max(...[0, 1, 2].map(k => Math.abs(p[i + k] - q[i + k])));
    for (let i = 0; i < m[2].length; i += 4) { const da = off(m[2], m[0], i), db = off(m[2], m[1], i), x = (i / 4) % w; if (x > 7 && x < 24) { all++; if (da > 3 && db > 3) mixed++; } else if (x < 8 && da < db) left++; }
    assert.ok(mixed / all > 1 / 3, `${biome} ${a} to ${b}: ${(mixed / all * 100).toFixed(0)}% of the border is a mix`); assert.ok(left > 0);
  }
});

test('a patch after a shell gets the same pixels and the same small things as the whole field, on a fast computer and on a slow one', () => {
  for (const biome of ['temperate', 'arid']) for (const rich of [true, false]) {
    const m = VILLAGE(biome), t = ground(m); t.rich = rich;
    for (const ppm of [8, 20]) {
      const whole = pixels(t, 96, 64, 128, 96, ppm), W = 32 * ppm;
      for (const [x0, y0, x1, y1] of [[101, 70, 117, 83], [96, 64, 99, 96]]) { const part = pixels(t, x0, y0, x1, y1, ppm), w = (x1 - x0) * ppm; for (let y = 0; y < (y1 - y0) * ppm; y++) { const o = ((y0 - 64) * ppm + y) * W + (x0 - 96) * ppm; assert.ok(Buffer.compare(Buffer.from(part.buffer, y * w * 4, w * 4), Buffer.from(whole.buffer, o * 4, w * 4)) === 0, `${biome} rich ${rich} ${ppm} px a metre, row ${y}`); } }
    }
    const lie = (...r) => { calls.length = 0; scatter(t, new FakeCanvas().getContext(), ...r, 8); return calls.map(String); }, all = new Set(lie(0, 0, m.w, m.h)), few = lie(96, 64, 128, 96); assert.ok(few.length > 5 && few.every(c => all.has(c))); assert.ok(all.size <= 6300, `${all.size} small things`);
  }
});

test('ground that changes during the battle is painted like ground that had changed before the painting was made', () => {
  const m = VILLAGE('temperate'), t = ground(m), late = VILLAGE('temperate'), tiles = keepOpening(late).slice(), at = []; for (let y = 70; y < 90; y++) for (let x = 100; x < 124; x++) if ([T.GRASS, T.DIRT, T.CROPS, T.HEDGE].includes(m.tiles[m.idx(x, y)]) && (x * 7 + y * 3) % 11 === 0) at.push([x, y]);
  assert.ok(at.length > 8); for (const [x, y] of at) { const i = m.idx(x, y), to = m.tiles[i] === T.HEDGE ? T.DIRT : T.CRATER; t.turn(i, to); late.tiles[i] = to; } t.relay(100, 70, 124, 90);
  const a = pixels(t, 92, 62, 132, 98, 8), b = pixels(ground(late, { tiles }), 92, 62, 132, 98, 8); let most = 0; for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i] - b[i])); assert.ok(most <= 3, `${most} of 255`); // the last bit of a shadow may differ
});

test('ruts, paths and leaves come from the ground as the battle began and tell nothing about it', () => {
  const fresh = VILLAGE('temperate'), t0 = ground(fresh), m = VILLAGE('temperate'), tiles = keepOpening(m).slice(); assert.ok(t0.wear.some(v => v > 100) && t0.wear.some(v => v < -30) && t0.litter.some(v => v > 60));
  // Halfway through the battle: holes, breaches and lost trees, seen and not seen. The same wear.
  for (let i = 0; i < m.tiles.length; i++) { const t = m.tiles[i]; if (i % 7 === 0) m.tiles[i] = t === T.GRASS || t === T.DIRT ? T.CRATER : t === T.WALL || t === T.DOOR ? T.BREACH : t === T.TREE ? T.BUSH : t; }
  for (const canSee of [null, () => false, x => x < 100]) { const t = ground(m, { tiles, canSee }); assert.deepEqual(t.wear, t0.wear); assert.deepEqual(t.litter, t0.litter); assert.deepEqual(t.worn, t0.worn); assert.deepEqual(t.lush, t0.lush); }
});

test('a house has a path to the road, and a bunker, a trench and sandbags have none', () => {
  const house = (m, x, y, o) => { const id = m.buildings.length; m.buildings.push({ id, x, y, w: 8, h: 6, floors: 1, roof: 1, name: null, ...o }); for (let j = y; j < y + 6; j++) for (let i = x; i < x + 8; i++) { m.building[m.idx(i, j)] = id; m.tiles[m.idx(i, j)] = i === x || j === y || i === x + 7 || j === y + 5 ? T.WALL : T.FLOOR; } m.tiles[m.idx(x + 4, y + 5)] = T.DOOR; };
  const make = edit => ground(land('temperate', m => { m.tiles.fill(T.GRASS); put(m, 0, 50, 96, 6, T.ROAD); edit(m); }, 96, 64)), most = (t, x0, y0, x1, y1) => { let v = 0; for (let y = y0 * 4; y < y1 * 4; y++) for (let x = x0 * 4; x < x1 * 4; x++) v = Math.max(v, t.wear[y * t.w * 4 + x]); return v; };
  const h = make(m => house(m, 20, 24)); for (let y = 31; y < 49; y += 3) assert.ok(most(h, 18, y, 32, y + 2) > 35, `a path at ${y}`);
  const b = make(m => house(m, 20, 24, { style: 'bunker' })); assert.equal(most(b, 18, 32, 32, 49), 0);
  const d = make(m => { put(m, 40, 20, 12, 1, T.TRENCH); put(m, 60, 20, 5, 1, T.SANDBAG); }); assert.ok(d.wear.every(v => v <= 0));
});

test('small things lie only on ground that is as it was, and nothing on it hides a man', () => {
  const m = VILLAGE('boreal'), t = ground(m), at = () => { calls.length = 0; scatter(t, new FakeCanvas().getContext(), 0, 0, m.w, m.h, 8); return new Set(calls.map(c => `${Math.floor(c[4] + 0.7)},${Math.floor(c[5] + 0.7)}`)); }, before = at(); assert.ok(before.size > 200);
  const [x, y] = [...before].map(s => s.split(',').map(Number)).find(([a, b]) => m.tiles[m.idx(a, b)] === T.GRASS); t.known[m.idx(x, y)] = T.CRATER; assert.ok(!at().has(`${x},${y}`));
  for (const c of calls) assert.ok(c[6] <= 1.4, 'at most a pace wide');
});

test('a large field holds no more small things than a small one could, and hardly a plank', () => {
  const m = generateMap({ seed: 903, kind: 'village', biome: 'temperate', links: ['west', 'east', 'north', 'south'].map((edge, i) => ({ edge, territoryId: `t${i}` })), field: { w: 416, h: 312 } }), t = ground(m);
  calls.length = 0; scatter(t, new FakeCanvas().getContext(), 0, 0, m.w, m.h, 8); const planks = calls.filter(c => c[0] / c[2] >= 22).length; assert.ok(calls.length > 1500 && calls.length < 3400, `${calls.length} things`); assert.ok(planks < 250, `${planks} planks`);
});

test('a computer that needs long for a pixel does without the extras, and that is decided once', () => {
  const m = land('temperate', q => { q.tiles.fill(T.GRASS); put(q, 20, 0, 9, 64, T.DIRT); }), slow = new Terrain(m, { hour: 11 }), real = performance.now; assert.equal(ground(m).rich, true);
  let now = 0; const shade = slow.shadeRows; slow.shadeRows = function (o, x, y, w, a, b, ppm) { now += w * (b - a) * 0.002; return shade.call(this, o, x, y, w, a, b, ppm); };
  performance.now = () => now; try { slow.build = slow.buildAll(); while (!slow.rough) slow.build.next(); assert.equal(slow.rich, false); slow.shadeRows = shade; while (!slow.ready) slow.build.next(); assert.equal(slow.rich, false); } finally { performance.now = real; }
});
