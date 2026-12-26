// Roofs with age, rooms and fire: they look better and tell the player no less. The number stays readable, smoke hides as much as before, and nothing costs more than its limit.
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() { return (this.ctx ||= fakeContext(this)); } }
function fakeContext(canvas) {
  const state = { globalAlpha: 1 }, stack = [], calls = [], own = { canvas, calls, stack, save() { stack.push({ ...state }); }, restore() { assert.ok(stack.length); Object.assign(state, stack.pop()); }, getTransform: () => ({ a: 1 }), measureText: s => ({ width: s.length * 7 }),
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), putImageData(d) { canvas.data = d.data; }, createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }) };
  return new Proxy(own, { get: (o, k) => (k in o ? o[k] : k in state ? state[k] : typeof k === 'symbol' ? undefined : (...a) => { for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${k} ${a}`); calls.push([k, a, { ...state }]); }), set: (o, k, v) => { state[k] = v; return true; }, has: () => true });
}
globalThis.OffscreenCanvas = FakeCanvas; globalThis.matchMedia = () => ({ matches: false });
const { Terrain } = await import('../src/render/terrain.js'), { Effects } = await import('../src/render/effects.js'), { cloud, glow, VARIANTS } = await import('../src/render/puffs.js'), { generateMap } = await import('../src/tactical/mapgen.js'), { T } = await import('../src/data/tiles.js');
const LINKS = ['west', 'east'].map((edge, i) => ({ edge, territoryId: `t${i}` })), made = new Map(), all = it => { for (;;) { const r = it.next(); if (r.done) return r.value; } };
const ground = (biome, kind = 'village') => { const k = biome + kind; if (!made.has(k)) { const m = generateMap({ seed: 903, kind, biome, links: LINKS }), t = new Terrain(m, { hour: 11, biome }); all(t.buildAll()); made.set(k, t); } return made.get(k); };
const roof = (t, b, ppm = 8) => { const r = t.roofOf(b), cv = new FakeCanvas(r.w * ppm, r.h * ppm); all(t.paintRoof(r, ppm, cv)); return cv; }, light = (d, i) => d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;

test('the number of floors stands on a roof as clearly as before', () => {
  const BEFORE = { 'temperate village': [103.4, 24.3], 'arid village': [143.4, 16.9], 'boreal village': [87.9, 20], 'temperate industrial': [115.8, 26.6], 'arid urban': [156.1, 7.7] }; // the light and the unrest behind the number before roofs had age
  for (const biome in BEFORE) {
    const t = ground(...biome.split(' ')), lights = [], spreads = [];
    for (const b of t.map.buildings) { if (t.roofOf(b).style.church) continue; const cv = roof(t, b), s = Math.min(b.h * 0.78, b.w * 0.95, 13), v = []; for (let y = ((1 + b.h / 2 - s * 0.4) * 8) | 0; y < (1 + b.h / 2 + s * 0.4) * 8; y++) for (let x = ((1 + b.w / 2 - s * 0.25) * 8) | 0; x < (1 + b.w / 2 + s * 0.25) * 8; x++) { const i = (y * cv.width + x) * 4; if (cv.data[i + 3]) v.push(light(cv.data, i)); } if (v.length < 50) continue; const m = v.reduce((a, c) => a + c, 0) / v.length; lights.push(m); spreads.push(Math.sqrt(v.reduce((a, c) => a + (c - m) ** 2, 0) / v.length)); }
    const mean = l => l.reduce((a, c) => a + c, 0) / l.length; assert.ok(mean(lights) <= BEFORE[biome][0] + 1, `${biome} light ${mean(lights)}`); assert.ok(mean(lights) > BEFORE[biome][0] - 12, `${biome} not gloomy either ${mean(lights)}`); assert.ok(mean(spreads) <= BEFORE[biome][1] + 1, `${biome} unrest ${mean(spreads)}`);
  }
});
test('what stands on a roof keeps away from the number, and a roof is the same every time', () => {
  const t = ground('temperate'), b = t.map.buildings.filter(q => t.roofOf(q).style.skin === 'tile' && !t.roofOf(q).style.church).sort((p, q) => q.w * q.h - p.w * p.h)[0], one = roof(t, b), two = roof(t, b); assert.deepEqual(one.data, two.data);
  const s = Math.min(b.h * 0.78, b.w * 0.95, 13), boxes = one.ctx.calls.filter(c => c[0] === 'fillRect' && c[1][2] > 0.5); assert.ok(boxes.length > 0); for (const [, [x, y, w, h]] of boxes) assert.ok(Math.abs(x + w / 2 - 1 - b.w / 2) > s * 0.2 || Math.abs(y + h / 2 - 1 - b.h / 2) > s * 0.4, `${x} ${y} ${w} ${h}`);
});
test('a shell takes tiles away and leaves timber, and only where it struck', () => {
  const t = ground('temperate'), b = t.map.buildings.find(q => t.roofOf(q).style.skin === 'tile' && q.w > 9 && q.h > 8), X = b.x + 3, Y = b.y + 3, i = Y * t.w + X, old = t.known[i], whole = roof(t, b, 20); t.known[i] = T.RUBBLE; const hit = roof(t, b, 20); t.known[i] = old; let open = 0, bars = 0;
  for (let y = 0; y < hit.height; y++) for (let x = 0; x < hit.width; x++) { const k = (y * hit.width + x) * 4, d = Math.hypot((x + 0.5) / 20 - 4.5, (y + 0.5) / 20 - 4.5); if (!hit.data[k + 3] && whole.data[k + 3]) { open++; assert.ok(d < 2); } else if (d < 0.35 && hit.data[k + 3]) bars++; if (d > 3) assert.equal(hit.data[k], whole.data[k]); } assert.ok(open > 200, `${open} pixels open`);
  assert.ok(bars > 0, 'a rafter is left');
});
test('rooms are furnished, on floors, and never where a door opens', () => {
  const kinds = new Set(); for (const biome of ['temperate', 'arid', 'boreal']) { const t = ground(biome), w = t.w; assert.ok(t.furniture.length > 40); for (const f of t.furniture) { kinds.add(f.kind); assert.ok(t.map.building[f.i] >= 0); if (f.kind === 'litter' || f.kind === 'rug') continue; for (const d of [1, -1, w, -w]) assert.notEqual(t.first[f.i + d], T.DOOR, `${f.kind} in a doorway`); } }
  for (const k of ['bed', 'sofa', 'stove', 'table', 'rug', 'shelf']) assert.ok(kinds.has(k), k);
});
test('smoke hides as much as it did, with a side in the sun and a side in the shade', () => {
  let sum = 0; for (let v = 0; v < VARIANTS; v++) { const cv = cloud('200,200,200', v), n = cv.width, d = cv.data; let up = 0, down = 0, a = 0, b = 0; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = (y * n + x) * 4; sum += d[i + 3] / 255 / n / n; if (y < n / 2) { up += d[i + 1] * d[i + 3]; a += d[i + 3]; } else { down += d[i + 1] * d[i + 3]; b += d[i + 3]; } } assert.ok(up / a > down / b + 6, `${up / a} over ${down / b}`); }
  assert.ok(Math.abs(sum / VARIANTS - 0.271) < 0.025, `covers ${sum / VARIANTS}, before 0.271`);
});

const MAP = { w: 400, h: 400, inside: () => true, tile: () => 0, buildingAt: () => -1, smoke: null, biome: 'temperate' }, XF = s => ({ ox: 720 - 200 * s, oy: 450 - 200 * s, scale: s }), field = (o = {}) => ({ time: 0, map: MAP, vehicles: [], projectiles: [], sides: { blue: {}, red: {} }, spec: { hour: 11 }, ...o });
const run = (fx, b, secs, each = () => {}) => { for (let k = 0; k < secs * 20; k++) { b.time += 0.05; fx.update(0.05); each(); } };
test('large clouds throw a shadow, at most forty, and none when smoke lies over the screen', () => {
  const fx = new Effects(), b = field(), c = new FakeCanvas(1440, 900).getContext(); fx.consume([], b); fx.draw(c, XF(6), 'ground'); const shades = () => { c.calls.length = 0; fx.drawShades(c, XF(6), 1); return c.calls.filter(q => q[0] === 'drawImage').length; };
  fx.consume([{ t: 'explosion', kind: 'he', r: 7.6, x: 200, y: 200, vis: true, time: 0 }], b); run(fx, b, 0.5); assert.ok(shades() > 0); for (let i = 0; i < 40; i++) fx.consume([{ t: 'explosion', kind: 'he', r: 7.6, x: 190 + i % 7 * 3, y: 190 + i % 5 * 4, vis: true, time: b.time }], b); run(fx, b, 0.5); assert.ok(shades() <= 40, `${shades()}`); fx.area = 1.2; assert.equal(shades(), 0);
  const dark = new Effects(), night = field({ spec: { hour: 1 } }); dark.consume([{ t: 'explosion', kind: 'he', r: 7.6, x: 200, y: 200, vis: true, time: 0 }], night); run(dark, night, 0.5); dark.draw(c, XF(6), 'glow'); c.calls.length = 0; dark.drawShades(c, XF(6), 1); assert.equal(c.calls.filter(q => q[0] === 'drawImage').length, 0, 'and none at night');
});
test('a barrage stays inside the old limits', () => {
  const fx = new Effects(), b = field(), c = new FakeCanvas(1440, 900).getContext(); fx.consume([], b); let most = 0, area = 0; for (let k = 0; k < 160; k++) { fx.consume(Array.from({ length: 3 }, (_, i) => ({ t: 'explosion', kind: i ? 'salvo' : 'he', r: i ? 9 : 7.6, x: 170 + (k * 17 + i * 31) % 60, y: 170 + (k * 23 + i * 13) % 60, vis: true, time: b.time })), b); run(fx, b, 0.05); for (const l of ['ground', 'air', 'glow']) fx.draw(c, XF(6), l); c.calls.length = 0; most = Math.max(most, fx.live.length); area = Math.max(area, fx.area); }
  assert.ok(most <= 1500 && fx.kinds.burst <= 14, `${most} particles`); assert.ok(area < 9, `${area} screens of smoke`); assert.equal(c.stack.length, 0);
});
test('a wreck burns, smoulders for a minute and is cold', () => {
  const fx = new Effects(), b = field({ vehicle: () => ({ type: 'ifv' }) }), c = new FakeCanvas(1440, 900).getContext(); fx.consume([{ t: 'wreck', vehicleId: 'v', x: 200, y: 200, vis: true }], b); fx.draw(c, XF(12), 'ground'); const flames = () => { c.calls.length = 0; fx.drawFires(c, XF(12), 1); return c.calls.filter(q => q[0] === 'rotate').length; };
  run(fx, b, 1); assert.equal(flames(), 3); b.time = 90; run(fx, b, 8); assert.equal(flames(), 0); assert.ok(fx.fires.size === 1 && fx.live.some(p => p.kind === 'puff'), 'thin smoke'); b.time = 150; run(fx, b, 12); assert.equal(fx.fires.size, 0); assert.equal(fx.live.length, 0);
});
test('the flash fits the weapon, and a tank gun sweeps up dust', () => {
  const b = field(), flash = weapon => { const fx = new Effects(); fx.consume([{ t: weapon === 'tankgun' ? 'launch' : 'shot', x: 100, y: 100, tx: 180, ty: 100, weapon, side: 'blue', vis: true }], b); return { fx, p: fx.live.find(q => q.kind === 'muzzle') }; }, rifle = flash('carbine').p, gun = flash('autocannon').p, tank = flash('tankgun');
  assert.equal(rifle.spr, glow('muzzle')); assert.equal(gun.spr, glow('muzzle2')); assert.equal(tank.p.spr, glow('muzzle3')); assert.ok(rifle.r0 < gun.r0 && gun.r0 < tank.p.r0); assert.ok(tank.fx.kinds.dust > 15); const wings = tank.fx.live.filter(p => p.layer === 'ground' && p.kind === 'puff'); assert.ok(wings.some(p => p.vy > 3) && wings.some(p => p.vy < -3), 'to both sides');
});
