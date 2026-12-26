// Trees and light: crowns keep to their circle, each landscape has its own trees, and shadows are the same for a patch as for the whole field.
import test from 'node:test';
import assert from 'node:assert/strict';

class Hollow {
  constructor(w = 1, h = 1) { this.width = w; this.height = h; }
  getContext() {
    return this.c ||= new Proxy({ canvas: this, createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }), getTransform: () => ({ a: 1 }), measureText: () => ({ width: 9 }) }, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });
  }
}
globalThis.document = { createElement: () => new Hollow() };
const { crownPixels, TREES, treeShade } = await import('../src/render/crowns.js');
const { Terrain, daylight } = await import('../src/render/terrain.js');
const { BattleMap } = await import('../src/tactical/map.js');
const { generateMap } = await import('../src/tactical/mapgen.js');
const { T } = await import('../src/data/tiles.js');
const LANDS = ['temperate', 'arid', 'boreal'], kinds = b => new Set(TREES[b].map(t => t[0]));
const settle = t => { let n = 0; while (!t.build.next().done) assert.ok(n++ < 200000); return t; };
const village = biome => generateMap({ seed: 903, kind: 'village', biome, links: ['west', 'east'].map((edge, i) => ({ edge, territoryId: 't' + i })) });
const field = (biome = 'temperate') => { const m = new BattleMap(64, 64); m.biome = biome; m.seed = 5; m.kind = 'village'; m.tiles.fill(T.GRASS); return m; };

test('a crown stays inside its circle, fills it and is the same each time', () => {
  const light = daylight(11), all = new Set([...LANDS.flatMap(b => [...kinds(b)]), 'bush', 'hedge']);
  for (const kind of all) for (const px of [48, 112]) {
    const a = crownPixels(px, 20, kind, '#4c6533', light), b = crownPixels(px, 20, kind, '#4c6533', light); assert.deepEqual(a, b, kind); let full = 0;
    for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
      const v = a[(y * px + x) * 4 + 3], q = Math.hypot(x + 0.5 - px / 2, y + 0.5 - px / 2) / (px / 2); if (q > 1) assert.equal(v, 0, `${kind} ${px} leaves its circle`); else if (v > 150) full++;
    }
    const part = full / (px * px * Math.PI / 4); assert.ok(part > (kind === 'palm' ? 0.25 : 0.4), `${kind} ${px} covers ${part.toFixed(2)}`);
  }
});

test('the small and the large picture show the same tree', () => {
  for (const [kind, color] of LANDS.flatMap(b => TREES[b])) {
    const a = crownPixels(48, 20, kind, color, daylight(11)), b = crownPixels(192, 20, kind, color, daylight(11)); let off = 0;
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) { let v = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) v += b[((y * 4 + j) * 192 + x * 4 + i) * 4 + 3] / 16; if (Math.abs(v - a[(y * 48 + x) * 4 + 3]) > 110) off++; }
    assert.ok(off < 48 * 48 * 0.05, `${kind}: ${off} of 2304`);
  }
});

test('a crown is lit on the side of the sun', () => {
  for (const hour of [8, 11, 19]) for (const [kind, color] of LANDS.flatMap(b => TREES[b])) {
    const L = daylight(hour), d = crownPixels(48, 31, kind, color, L); let sun = 0, n = 0, dark = 0, m = 0;
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) { const o = (y * 48 + x) * 4, s = (x - 23.5) * L.x + (y - 23.5) * L.y; if (d[o + 3] < 200) continue; if (s < -7) { sun += d[o + 1]; n++; } else if (s > 7) { dark += d[o + 1]; m++; } }
    assert.ok(sun / n > dark / m * 1.12, `${kind} at ${hour}: ${sun / n | 0} against ${dark / m | 0}`);
  }
});

test('every landscape has its own trees, and a wood is made of many', () => {
  for (const k of ['oak', 'ash', 'birch', 'fruit']) assert.ok(kinds('temperate').has(k), k);
  for (const k of ['palm', 'olive', 'acacia']) assert.ok(kinds('arid').has(k), k);
  for (const k of ['spruce', 'pine', 'birch']) assert.ok(kinds('boreal').has(k), k);
  assert.ok(!kinds('arid').has('spruce') && !kinds('arid').has('oak') && !kinds('boreal').has('palm') && !kinds('temperate').has('palm'));
  assert.ok(!kinds('temperate').has('spruce'), 'one dark star among round crowns looks like an agave');
  for (const biome of LANDS) {
    const t = settle(new Terrain(village(biome), { hour: 11 })), count = Array(12).fill(0); for (const q of t.trees.values()) { assert.ok(q.v >= 0 && q.v < 12 && Number.isInteger(q.v)); assert.ok(treeShade(biome, q.v).high > 0); count[q.v]++; }
    assert.ok(count.filter(n => n).length >= 9, `${biome}: ${count}`);
  }
});

test('light and shadow of a patch are the same bytes as in the whole field', () => {
  for (const [biome, hour] of [['temperate', 7.4], ['temperate', 11], ['arid', 19.5], ['boreal', 11]]) {
    const m = village(biome), t = settle(new Terrain(m, { hour })), S = t.S.slice(), H = t.H.slice(), one = (x, y) => t.relay(x, y, Math.min(m.w, x + 3), Math.min(m.h, y + 2));
    for (let k = 0; k < 40; k++) one((k * 53) % m.w, (k * 37) % m.h); one(0, 0); one(m.w - 1, m.h - 1);
    assert.deepEqual(t.H, H, `${biome} ${hour} heights`); let off = 0; for (let i = 0; i < S.length; i++) if (S[i] !== t.S[i]) off++; assert.equal(off, 0, `${biome} ${hour}: ${off} samples differ`);
  }
});

test('a tree that is shot away takes its shadow along', () => {
  for (const [biome, hour] of [['temperate', 11], ['arid', 17], ['boreal', 19.5]]) {
    const bare = settle(new Terrain(field(biome), { hour })), m = field(biome); m.tiles[m.idx(30, 30)] = T.TREE; const t = settle(new Terrain(m, { hour })), sum = q => q.S.reduce((a, b) => a + b, 0);
    assert.ok(sum(t) > sum(bare) + 40 * 255, 'it throws one'); const at = (30 + t.light.y * 3 * t.light.len | 0) * 4 * m.w * 4 + (30.5 + t.light.x * 3 * t.light.len) * 4 | 0; assert.ok(t.S[at] > 120, 'away from the sun');
    t.turn(m.idx(30, 30), T.GRASS); t.relay(30, 30, 31, 31); assert.deepEqual(t.S, bare.S); assert.ok(!t.crowns().length);
  }
});

test('small crowns lie below large ones, and no tree shades a room', () => {
  const m = field(); for (let y = 20; y < 28; y++) for (let x = 20; x < 28; x++) { m.building[m.idx(x, y)] = 0; m.tiles[m.idx(x, y)] = x === 20 || y === 20 || x === 27 || y === 27 ? T.WALL : T.FLOOR; }
  m.buildings.push({ id: 0, x: 20, y: 20, w: 8, h: 8, name: null, floors: 1, roof: 1 }); const plain = settle(new Terrain(m, { hour: 11 })).S;
  const k = new BattleMap(64, 64); Object.assign(k, { biome: m.biome, seed: m.seed, kind: m.kind, buildings: m.buildings }); k.tiles.set(m.tiles); k.building.set(m.building); for (const [x, y] of [[22, 18], [25, 18], [18, 22], [40, 40], [43, 41], [41, 44]]) k.tiles[k.idx(x, y)] = T.TREE;
  const t = settle(new Terrain(k, { hour: 11 })), r = t.crowns().map(q => q.r); assert.deepEqual(r, r.slice().sort((a, b) => a - b));
  for (let y = 21 * 4; y < 27 * 4; y++) for (let x = 21 * 4; x < 27 * 4; x++) assert.equal(t.S[y * 256 + x], plain[y * 256 + x]);
});

test('the sun is warm, the shade is cool, and the foot of a wall is softly darker', () => {
  const m = field(); for (let x = 20; x < 40; x++) m.tiles[m.idx(x, 30)] = T.WALL; const t = settle(new Terrain(m, { hour: 11 })), at = (x, y) => t.S[Math.floor(y * 4) * 256 + Math.floor(x * 4)];
  const foot = at(30, 29.8), near = at(30, 29.2), off = at(30, 27); assert.ok(foot > near && near > off && off === 0, `${foot} ${near} ${off}`); assert.ok(foot < 130, 'not black');
  const mean = (x, y) => { const o = new Uint8ClampedArray(16 * 16 * 4), c = [0, 0, 0]; t.shadeRows(o, x, y, 16, 0, 16, 8); for (let i = 0; i < o.length; i += 4) for (let q = 0; q < 3; q++) c[q] += o[i + q] / 256; return c; };
  const S = t.S.slice(); t.S.fill(0); const sun = mean(30, 32); t.S.fill(255); const shade = mean(30, 32); t.S.set(S); assert.ok(shade[1] < sun[1] * 0.62); assert.ok(shade[2] / shade[0] > sun[2] / sun[0] * 1.1, 'cooler');
});

test('the edge of high corn throws a narrow shadow, the corn itself none', () => {
  let t; for (let seed = 1; seed < 40 && !(t && t.fields[1].high > 0.5); seed++) { const m = field(); m.seed = seed; for (let y = 0; y < 64; y++) for (let x = 0; x < 30; x++) m.tiles[m.idx(x, y)] = T.CROPS; t = settle(new Terrain(m, { hour: 17 })); } assert.ok(t.fields[1].high > 0.5);
  const sum = (a, b) => { let n = 0; for (let y = 10 * 4; y < 54 * 4; y++) for (let x = a * 4; x < b * 4; x++) n += t.S[y * 256 + x]; return n / 255; };
  assert.equal(sum(5, 20), 0); assert.equal(sum(44, 60), 0); assert.ok(sum(24, 40) > 30, 'at the edge ' + sum(24, 40));
});
