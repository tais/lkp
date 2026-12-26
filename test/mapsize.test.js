// Three sizes of campaign map. The small one is frozen: saves of the first version build their coast from the seed alone.
// MAPS=40 node --test test/mapsize.test.js looks at more maps than the ordinary run does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { WORLD_W, WORLD_H, MAP_W, MAP_H } from '../src/core/constants.js';
import { MAP_SIZES, mapSize, generateWorld, makeLandSampler } from '../src/world/worldgen.js';
import { Camera, battleTransform } from '../src/render/camera.js';

const MANY = +process.env.MAPS || 7, made = new Map();
const map = (seed, size) => { const k = `${size}${seed}`; if (!made.has(k)) { const land = makeLandSampler(seed, size); made.set(k, { ...generateWorld(seed, size, land), landAt: land.landAt }); } return made.get(k); };

test('the small map is still the map of the first version', () => {
  const was = { 1: 'cff9152e66f0627d', 2: 'fd28098a4baf4195', 7: '3c19c2621bb790e2', 42: '70429ab4dce8199a', 'word 63': 'a843b912bf9d2c4d' };
  for (const [seed, hash] of Object.entries(was)) {
    const { territories, links, rivers, opening, size, w, h } = generateWorld(/^\d+$/.test(seed) ? +seed : seed);
    assert.equal(createHash('sha1').update(JSON.stringify({ territories, links, rivers, opening })).digest('hex').slice(0, 16), hash, `seed ${seed}`);
    assert.deepEqual([size, w, h], ['small', WORLD_W, WORLD_H]);
  }
  assert.equal(mapSize('enormous'), 'small'); assert.equal(mapSize('constructor'), 'small');
});

for (const size of ['small', 'normal', 'large']) test(`${size}: ${MANY} maps that can be played`, () => {
  const S = MAP_SIZES[size];
  for (let seed = 101; seed < 101 + MANY; seed++) {
    const g = map(seed, size), why = `${size} ${seed}:`, T = new Map(g.territories.map(t => [t.id, t])), of = side => g.territories.filter(t => t.owner === side);
    assert.deepEqual([g.size, g.w, g.h, g.territories.length], [size, S.w, S.h, S.towns], why);
    assert.deepEqual([of('blue').length, of('red').length, of(null).length], [S.start.blue, S.start.red, S.start.neutral], why);
    assert.equal(new Set(g.territories.map(t => t.name)).size, S.towns, `${why} every town its own name`);
    const [blue, red] = ['blue', 'red'].map(side => of(side).filter(t => t.capital)); assert.deepEqual([blue.length, red.length], [1, 1], why);
    assert.ok(red[0].x - blue[0].x > S.w * 0.45 && Math.hypot(red[0].x - blue[0].x, red[0].y - blue[0].y) > S.w * 0.55, `${why} capitals far apart, ours in the west`);
    const reach = (from, ok) => { const got = new Set([from]); for (const id of got) for (const n of T.get(id).neighbors) if (ok(T.get(n))) got.add(n); return got.size; };
    assert.equal(reach(blue[0].id, () => true), S.towns, `${why} one road net`);
    for (const [side, cap] of [['blue', blue[0]], ['red', red[0]]]) {
      assert.equal(reach(cap.id, t => t.owner === side), S.start[side], `${why} ${side} starts in supply`);
      const air = of(side).filter(t => t.kind === 'airfield').length; assert.ok(air >= 1 && air <= 2, `${why} ${side} has ${air} airfields`);
      if (size !== 'small') { const ports = of(side).filter(t => t.port); assert.ok(ports.length >= 2 && ports.length <= 3, `${why} ${side} has ${ports.length} ports`); assert.ok(ports.every(t => t.kind !== 'airfield' && !t.capital), why); }
    }
    assert.ok(g.territories.every(t => t.neighbors.length >= 2 && t.neighbors.length <= 5 && t.polygon.length > 5), `${why} two to five roads each`);
    assert.ok(g.links.length >= S.towns * 1.35 && g.links.length <= S.towns * 1.9, `${why} ${g.links.length} roads`);
    for (const t of g.territories) {
      assert.ok(t.x > 150 && t.y > 150 && t.x < S.w - 150 && t.y < S.h - 150 && g.landAt(t.x, t.y) > 0, `${why} ${t.name} stands on dry land`);
      for (const o of g.territories) assert.ok(o === t || Math.hypot(o.x - t.x, o.y - t.y) > 250, `${why} ${t.name} and ${o.name} have room`);
    }
    for (const l of g.links) for (const [x, y] of l.points) assert.ok(x > 0 && y > 0 && x < S.w && y < S.h, why);
    // The first fight: on the larger maps always for a free town between the two.
    const op = T.get(g.opening.at); assert.ok(op.neighbors.includes(g.opening.redFrom), why); if (size !== 'small') assert.ok(op.owner === null && T.get(g.opening.blueFrom).owner === 'blue' && T.get(g.opening.redFrom).owner === 'red', `${why} opens in the middle`);
    for (let x = 0; x <= S.w; x += 100) assert.ok(g.landAt(x, 0) < 0 && g.landAt(x, S.h) < 0, `${why} open sea at the edge`);
  }
});

test('a larger map is the same every time, and does not take long to make', () => {
  assert.equal(JSON.stringify(generateWorld(5, 'large')), JSON.stringify(generateWorld(5, 'large')));
  assert.notEqual(JSON.stringify(generateWorld(5, 'normal').territories), JSON.stringify(generateWorld(6, 'normal').territories));
  for (const size of ['normal', 'large']) {
    let best = Infinity; for (let i = 0; i < 4; i++) { const t = process.cpuUsage(); generateWorld(20 + i, size); best = Math.min(best, process.cpuUsage(t).user / 1000); }
    assert.ok(best < 1500, `${size} took ${best.toFixed(0)} ms`);
  }
});

test('the camera knows how large the map is', () => {
  for (const { w, h } of Object.values(MAP_SIZES)) {
    const c = new Camera(1440, 900, { w, h }); assert.ok(Math.abs(c.minZoom - Math.min(1440 / w, 900 / h)) < 1e-12);
    const a = c.toScreen(0, 0), b = c.toScreen(w, h); assert.ok(a.x > -1 && a.y > -1 && b.x < 1441 && b.y < 901, 'the whole map fits');
    c.zoom = 5; c.x = w * 9; c.y = h * 9; c.keepInside(); assert.ok(c.bounds().x0 < w && c.bounds().y0 < h, 'some of it is always in view');
    for (let i = 0; i < 200; i++) { c.zoomAt(700, 400, 0.8); c.update(1 / 60); } assert.ok(Math.abs(c.x - w / 2) < 3 && Math.abs(c.y - h / 2) < 3, 'zooming out ends in the middle');
  }
  const c = new Camera(1440, 900); assert.equal(c.land.w, WORLD_W); c.zoom = 40; assert.equal(c.setLand({ w: WORLD_W, h: WORLD_H }), false); assert.equal(c.zoom, 40, 'the same map stays where it is');
  assert.equal(c.setLand({ w: 5300, h: 3180 }), true); assert.deepEqual([c.x, c.y, c.zoom], [2650, 1590, c.minZoom]); assert.equal(c.setLand({}), true, 'a world without a size is a small one'); assert.equal(c.land.h, WORLD_H);
  const t = { x: 5000, y: 3000 }; c.setLand({ w: 5300, h: 3180 }); c.x = t.x; c.y = t.y; c.zoom = 300; const xf = battleTransform(c, t); assert.ok(Math.abs(xf.ox + MAP_W / 2 * xf.scale - 720) < 1e-6 && Math.abs(xf.oy + MAP_H / 2 * xf.scale - 450) < 1e-6);
});
