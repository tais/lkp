// Camera maths, and every drawing path of the world map and the countryside against a strict fake canvas.
import test from 'node:test';
import assert from 'node:assert/strict';

// ---------- a canvas that draws nothing and complains about everything a real one would choke on ----------
const LIMIT = 40000; // numbers far off screen lose precision on a real canvas
class FakeContext {
  constructor(canvas) {
    this.canvas = canvas; this.m = [1, 0, 0, 1, 0, 0]; this.stack = []; this.calls = {}; this.texts = []; this.far = 0; this.defaults();
  }
  defaults() {
    Object.assign(this, { globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1,
      lineCap: 'butt', lineJoin: 'miter', font: '10px x', textAlign: 'start', textBaseline: 'alphabetic', letterSpacing: '0px',
      lineDashOffset: 0, imageSmoothingEnabled: true });
  }
  hit(name, nums) {
    this.calls[name] = (this.calls[name] || 0) + 1;
    for (const v of nums) { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${name} got ${nums.join(', ')}`); }
    if (!(this.globalAlpha >= 0 && this.globalAlpha <= 1)) throw new Error(`${name}: alpha ${this.globalAlpha}`);
    if (!Number.isFinite(this.lineWidth) || this.lineWidth < 0) throw new Error(`${name}: line width ${this.lineWidth}`);
  }
  point(name, x, y, ...rest) {
    this.hit(name, [x, y, ...rest]); const [a, b, c, d, e, f] = this.m;
    this.far = Math.max(this.far, Math.abs(a * x + c * y + e), Math.abs(b * x + d * y + f));
  }
  save() { this.stack.push([[...this.m], this.globalAlpha, this.globalCompositeOperation]); }
  restore() {
    const s = this.stack.pop(); if (!s) throw new Error('restore without save');
    [this.m, this.globalAlpha, this.globalCompositeOperation] = s;
  }
  mul(n) {
    const m = this.m;
    this.m = [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  }
  translate(x, y) { this.hit('translate', [x, y]); this.mul([1, 0, 0, 1, x, y]); }
  scale(x, y) { this.hit('scale', [x, y]); this.mul([x, 0, 0, y, 0, 0]); }
  rotate(a) { this.hit('rotate', [a]); this.mul([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); }
  setTransform(...m) { this.hit('setTransform', m); this.m = m; }
  getTransform() { const [a, b, c, d, e, f] = this.m; return { a, b, c, d, e, f }; }
  moveTo(x, y) { this.point('moveTo', x, y); } lineTo(x, y) { this.point('lineTo', x, y); }
  quadraticCurveTo(a, b, x, y) { this.point('quadraticCurveTo', x, y, a, b); }
  arc(x, y, r, a, b) { if (r < 0) throw new Error('negative radius'); this.point('arc', x, y, r, a, b); }
  ellipse(x, y, rx, ry, q, a, b) { if (rx < 0 || ry < 0) throw new Error('negative radius'); this.point('ellipse', x, y, rx, ry, q, a, b); }
  rect(x, y, w, h) { this.point('rect', x, y, w, h); } roundRect(x, y, w, h, r) { if (!(r >= 0)) throw new Error('bad corner'); this.point('roundRect', x, y, w, h); }
  beginPath() {} closePath() {} clip() {}
  paint(name, style) {
    if (typeof style === 'string' && /NaN|undefined|null/.test(style)) throw new Error(`${name}: colour ${style}`);
    if (style === undefined || style === null) throw new Error(`${name}: no colour`); this.hit(name, []);
  }
  fill() { this.paint('fill', this.fillStyle); } stroke() { this.paint('stroke', this.strokeStyle); }
  fillRect(x, y, w, h) { this.paint('fillRect', this.fillStyle); this.point('fillRect', x, y, w, h); }
  strokeRect(x, y, w, h) { this.paint('strokeRect', this.strokeStyle); this.hit('strokeRect', [x, y, w, h]); }
  text(name, s, x, y, style) {
    if (typeof s !== 'string' || /undefined|NaN|null|—/.test(s)) throw new Error(`bad text: ${s}`); this.paint(name, style);
    this.point(name, x, y); this.texts.push(s);
  }
  fillText(s, x, y) { this.text('fillText', s, x, y, this.fillStyle); }
  strokeText(s, x, y) { this.text('strokeText', s, x, y, this.strokeStyle); }
  measureText(s) { return { width: s.length * 6.5 }; }
  setLineDash(d) { this.hit('setLineDash', d); }
  drawImage(im, ...n) {
    if (!im || !(im.width > 0) || !(im.height > 0)) throw new Error('drawImage without a picture'); this.hit('drawImage', n);
    if (n.length === 8) {
      const [sx, sy, sw, sh] = n;
      if (sw <= 0 || sh <= 0 || sx < -0.01 || sy < -0.01 || sx + sw > im.width + 0.01 || sy + sh > im.height + 0.01)
        throw new Error(`drawImage outside its picture: ${n.join(', ')} of ${im.width} x ${im.height}`);
      this.point('drawImage', n[4], n[5]);
    }
  }
  createImageData(w, h) {
    if (!(w > 0 && h > 0) || w % 1 || h % 1) throw new Error(`image data ${w} x ${h}`);
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  }
  putImageData(d, x, y) { this.hit('putImageData', [x, y]); }
  createPattern(c) { if (!c) throw new Error('pattern'); return { pattern: true }; }
  createLinearGradient(...n) { this.hit('gradient', n); return { addColorStop() {} }; }
}
const fakeCanvas = (w = 300, h = 150) => {
  const c = { width: w, height: h }; c.getContext = () => c.ctx || (c.ctx = new FakeContext(c)); return c;
};
globalThis.document = { createElement: () => fakeCanvas() };

const { Camera, battleTransform, layerAlphas, FIELD_W } = await import('../src/render/camera.js');
const { WorldView, Landscape, reportAge, battleStatus, routeAhead, roadFrom, sizeOf } = await import('../src/render/worldView.js');
const { RegionView } = await import('../src/render/regionView.js');
const { keepOpening } = await import('../src/render/terrain.js');
const { T } = await import('../src/data/tiles.js');
const { createWorld } = await import('../src/world/world.js');
const { generateMap } = await import('../src/tactical/mapgen.js');
const { WORLD_W, WORLD_H, MAP_W, MAP_H, M_PER_WU } = await import('../src/core/constants.js');

const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what || 'value'}: ${a} should be ${b}`);
const settle = (cam, seconds = 1.5) => { for (let i = 0; i < seconds * 60; i++) cam.update(1 / 60); };
const cameraAt = (x, y, zoom) => { const c = new Camera(1440, 900); c.x = x; c.y = y; c.zoom = zoom; return c; };

// ---------- camera ----------
test('toWorld undoes toScreen at every zoom', () => {
  for (const zoom of [0.36, 1, 7.3, 60, 184, 960]) for (const [x, y] of [[2000, 1200], [517.31, 88.2], [3999.99, 2399.5]]) {
    const c = cameraAt(1003.7123, 1411.0031, zoom), s = c.toScreen(x, y), w = c.toWorld(s.x, s.y); near(w.x, x, 1e-9, `x at ${zoom}`);
    near(w.y, y, 1e-9, `y at ${zoom}`);
  }
});
test('zooming keeps the point under the cursor, in every frame of the way', () => {
  for (const [sx, sy] of [[720, 450], [130, 820], [1400, 60]]) for (const factor of [1.4, 9, 0.5]) {
    const c = cameraAt(1800, 1100, 4), p = c.toWorld(sx, sy); c.zoomAt(sx, sy, factor);
    for (let i = 0; i < 90; i++) {
      c.update(1 / 60); const s = c.toScreen(p.x, p.y); near(s.x, sx, 1e-6, 'cursor x'); near(s.y, sy, 1e-6, 'cursor y');
    }
    near(c.zoom, 4 * factor, 1e-6, 'zoom reached');
  }
});
test('zooming is eased, and many small steps add up to one big one', () => {
  const c = cameraAt(2000, 1200, 2); c.zoomAt(700, 400, 3); assert.equal(c.zoom, 2); c.update(1 / 60);
  assert.ok(c.zoom > 2 && c.zoom < 3.5); settle(c); near(c.zoom, 6, 1e-6);
  const d = cameraAt(2000, 1200, 2); for (let i = 0; i < 10; i++) { d.zoomAt(700, 400, 3 ** 0.1); d.update(1 / 60); } settle(d);
  near(d.zoom, 6, 1e-6); near(d.x, c.x, 1e-6);
});
test('zoom limits: the whole world on one end, 24 px a metre on the other', () => {
  const c = new Camera(1440, 900); near(c.minZoom, 0.36, 1e-12); assert.equal(c.maxZoom, 960); assert.equal(c.maxZoom / M_PER_WU, 24);
  assert.equal(c.zoom, c.minZoom);
  const a = c.toScreen(0, 0), b = c.toScreen(WORLD_W, WORLD_H);
  assert.ok(a.x >= -1e-9 && a.y >= -1e-9 && b.x <= 1440 + 1e-9 && b.y <= 900 + 1e-9, 'the whole world is on screen');
  for (let i = 0; i < 60; i++) c.zoomAt(700, 400, 4); settle(c); near(c.zoom, 960, 1e-6);
  for (let i = 0; i < 60; i++) c.zoomAt(700, 400, 0.2); settle(c, 3); near(c.zoom, c.minZoom, 1e-9);
  c.zoomAt(700, 400, 0.5); settle(c, 3); near(c.x, WORLD_W / 2, 2); near(c.y, WORLD_H / 2, 2);
  for (const bad of [0, -1, NaN, Infinity]) c.zoomAt(1, 1, bad); c.zoomAt(NaN, 1, 2); settle(c);
  near(c.zoom, c.minZoom, 1e-9, 'nonsense is ignored');
});
test('panning sticks to the hand, glides on a little, and stays near the map', () => {
  const c = cameraAt(2000, 1200, 10); const p = c.toWorld(500, 500); c.pan(37, -12); const s = c.toScreen(p.x, p.y); near(s.x, 537, 1e-9);
  near(s.y, 488, 1e-9);
  // Mouse events that arrive every other frame must not make the map run ahead of the hand.
  const d = cameraAt(2000, 1200, 10), q = d.toWorld(300, 300); let x = 300;
  for (let i = 0; i < 30; i++) {
    if (i % 2 === 0) { d.pan(16, 0); x += 16; near(d.toScreen(q.x, q.y).x, x, 1e-6, 'under the hand'); } d.update(1 / 60);
  }
  const before = d.x; settle(d); assert.ok(d.x < before, 'it rolls on'); assert.ok((before - d.x) * d.zoom < 260, 'but not far');
  const rest = d.x; settle(d); assert.equal(d.x, rest);
  for (let i = 0; i < 50; i++) c.pan(-9000, -9000); settle(c); const v = c.bounds();
  assert.ok(v.x0 < WORLD_W && v.y0 < WORLD_H, 'some of the map is always in view');
});
test('a flight pulls back on the way, lands exactly, and gives way to the player', () => {
  const c = cameraAt(600, 1200, 180); c.flyTo({ x: 3400, y: 900, zoom: 180 }, 1.6); let low = Infinity, x = c.x, jump = 0;
  for (let i = 0; i < 96; i++) {
    c.update(1 / 60); low = Math.min(low, c.zoom); jump = Math.max(jump, Math.abs(c.x - x) * c.zoom); x = c.x;
  }
  assert.ok(low < 2, `zooms out for a far target (${low})`); assert.ok(low >= c.minZoom);
  assert.ok(jump < 400, `no leaps across the screen (${jump})`); settle(c, 0.2);
  assert.deepEqual([c.x, c.y, c.zoom, c.flight], [3400, 900, 180, null]);
  c.flyTo({ x: 3401, y: 901, zoom: 200 }, 0.5); let least = Infinity;
  for (let i = 0; i < 40; i++) { c.update(1 / 60); least = Math.min(least, c.zoom); }
  assert.ok(least > 150, 'a near target needs no detour'); near(c.zoom, 200, 1e-9);
  c.flyTo({ x: 700, y: 700, zoom: 4 }, 2); settle(c, 0.5); c.pan(1, 0); assert.ok(c.flight, 'a stray pixel does not stop it'); c.pan(30, 0);
  assert.equal(c.flight, null); const z = c.zoom; settle(c, 0.1); assert.equal(c.zoom, z);
  c.flyTo({ x: 700, y: 700, zoom: 4 }, 2); c.update(0.1); c.zoomAt(700, 400, 1.3); assert.equal(c.flight, null);
  c.flyTo({ zoom: 1e9 }); settle(c, 3); assert.equal(c.zoom, 960); c.flyTo({ x: NaN, y: undefined }); settle(c, 3);
  assert.ok(Number.isFinite(c.x + c.y + c.zoom)); c.flyTo({ x: 1000, y: 1000, zoom: 20 }, 0); assert.equal(c.zoom, 20);
});
test('resizing keeps the view, and the whole world stays the whole world', () => {
  const c = new Camera(); c.resize(2560, 1440); near(c.zoom, c.minZoom, 1e-12); c.zoom = 50; c.x = 1000; c.resize(800, 600);
  assert.equal(c.zoom, 50); assert.equal(c.x, 1000);
});
test('battleTransform agrees with toScreen', () => {
  const t = { x: 1712.25, y: 906.75 };
  for (const zoom of [20, 92, 183.7, 960]) {
    const c = cameraAt(1713.9, 905.2, zoom), xf = battleTransform(c, t); near(xf.scale, zoom / M_PER_WU, 1e-12);
    for (const [mx, my] of [[0, 0], [MAP_W, MAP_H], [128, 96], [31.4, 150.9]]) {
      const s = c.toScreen(t.x + (mx - MAP_W / 2) / M_PER_WU, t.y + (my - MAP_H / 2) / M_PER_WU); near(xf.ox + mx * xf.scale, s.x, 1e-7);
      near(xf.oy + my * xf.scale, s.y, 1e-7);
    }
  }
});
test('layers follow each other: map, countryside, battlefield', () => {
  for (const [w, h] of [[1440, 900], [1024, 640], [2560, 1440], [3440, 1440], [420, 860]]) {
    const at = zoom => { const c = new Camera(w, h); c.zoom = zoom; return layerAlphas(c); }, c = new Camera(w, h);
    assert.deepEqual(at(c.minZoom), { world: 1, region: 0, battle: 0 });
    let last = { region: 0, battle: 0 };
    for (let z = c.minZoom; z < 960; z *= 1.05) {
      const a = at(z); assert.ok(a.region >= last.region && a.battle >= last.battle);
      if (a.battle > 0) assert.equal(a.region, 1, `countryside is complete before the battlefield (${w} x ${h})`); last = a;
    }
    const fit = Math.min(w / FIELD_W, h / (MAP_H / M_PER_WU)) * 0.98;
    assert.equal(at(fit).battle, 1, 'a framed battlefield is fully there'); assert.ok(at(22).region > 0.9);
    const fifth = Math.sqrt(0.2 * w * h / (FIELD_W * MAP_H / M_PER_WU)); assert.ok(at(fifth).battle > 0.95);
    assert.ok(at(fifth * 0.6).battle < 0.05);
  }
});

// ---------- the world map ----------
const world = createWorld(7); for (let i = 0; i < 900; i++) world.step(0.1); // far enough in for a first battle and a few reports
const view = extra =>
  ({ selected: new Set(), selectedGroup: null, selectedTerritory: null, hover: null, mouse: { sx: 0, sy: 0 }, time: 1, dpr: 1, ...extra });
const screen = () => { const c = fakeCanvas(1440, 900), ctx = c.getContext('2d'); return ctx; };
function clean(ctx) {
  assert.equal(ctx.stack.length, 0, 'every save has its restore'); assert.deepEqual(ctx.m, [1, 0, 0, 1, 0, 0]);
  assert.equal(ctx.globalAlpha, 1);
}
const wv = new WorldView(world);

test('the map draws while it is still being printed, then reports ready', () => {
  const cam = new Camera(1440, 900), ctx = screen(), v = view(), fresh = new WorldView(world); assert.equal(fresh.ready, false);
  assert.equal(fresh.progress, 0);
  fresh.draw(ctx, cam, world, v); clean(ctx); assert.equal(fresh.ready, false, 'printing takes more than one frame');
  assert.ok(ctx.texts.length > 14, 'names are there from the start');
  let last = 0;
  for (let i = 0; i < 3000 && !fresh.ready; i++) {
    v.time += 1 / 60; fresh.draw(ctx, cam, world, v); assert.ok(fresh.progress >= last - 1e-9); last = fresh.progress;
  }
  assert.ok(fresh.ready); assert.equal(fresh.progress, 1);
  assert.ok(fresh.base.canvas.width >= 2000 && fresh.base.canvas.height >= 1200, 'sharp enough'); while (!wv.prepare(50, cam, 1));
  assert.ok(wv.names.length > 0);
});
test('every zoom level and state draws without a bad number', () => {
  const g = world.groups.find(q => q.side === 'blue'), cap = world.territory(world.sides.blue.capitalId),
    foe = world.territories.find(t => t.owner === 'red');
  const states = [view(), view({ selectedGroup: g.id, selectedTerritory: g.territoryId, hover: { kind: 'territory', id: foe.id } }),
    view({ selectedTerritory: foe.id, hover: { kind: 'group', id: g.id } }),
    view({ selectedTerritory: cap.id, hover: { kind: 'battle', id: 't7' } })];
  for (const zoom of [0.36, 0.7, 1.3, 3, 6, 12, 25, 45, 120, 960]) for (const v of states) {
    const cam = cameraAt(g.x, g.y, zoom), ctx = screen(); ctx.globalAlpha = 1;
    for (let i = 0; i < 3; i++) { v.time += 1 / 60; wv.draw(ctx, cam, world, v); } clean(ctx);
    assert.ok(ctx.far < LIMIT, `numbers stay small at zoom ${zoom}: ${ctx.far}`);
  }
});
test('a sharper sheet is printed once the player settles, and dropped again', () => {
  const cam = cameraAt(2000, 1200, 2.4), ctx = screen(), v = view();
  for (let i = 0; i < 900 && !(wv.detail && wv.detail.fade >= 1); i++) { v.time += 1 / 60; wv.draw(ctx, cam, world, v); }
  assert.ok(wv.detail, 'there is one'); const r = wv.detail.rect, b = cam.bounds();
  assert.ok(r.x0 <= b.x0 && r.y0 <= b.y0 && r.x1 >= b.x1 && r.y1 >= b.y1, 'it covers the view');
  assert.ok(wv.detail.canvas.width * wv.detail.canvas.height < 4.5e6);
  cam.zoom = cam.minZoom; cam.x = 2000; cam.y = 1200; for (let i = 0; i < 60; i++) { v.time += 1 / 60; wv.draw(ctx, cam, world, v); }
  assert.equal(wv.detail, null); clean(ctx);
});
test('enemy groups are drawn from reports only', () => {
  const cam = new Camera(1440, 900), names = world.groups.filter(g => g.side === 'red').map(g => g.name), ctx = screen();
  wv.draw(ctx, cam, world, view({ time: 50 })); for (const n of names) assert.ok(!ctx.texts.includes(n));
  const blind = Object.create(world, { enemyReports: { value: [] } }), other = new WorldView(world), layer = other.forces;
  layer.layout(cam, blind, 0.1); assert.equal(layer.items.filter(i => i.kind === 'report').length, 0);
  assert.ok(layer.items.every(i => i.kind !== 'group' || i.group.side === 'blue'));
});
test('pick finds battles, then groups, then towns and ground', () => {
  const cam = new Camera(1440, 900); wv.draw(screen(), cam, world, view({ time: 60 }));
  for (const i of wv.forces.items) {
    if (i.kind !== 'group' && i.kind !== 'battle') continue; const p = wv.pick(i.x, i.y, cam, world); assert.ok(p);
    if (i.kind === 'battle') assert.deepEqual([p.kind, p.id], ['battle', i.territory.id]);
    else assert.ok(p.kind === 'group' || p.kind === 'battle');
  }
  assert.ok(wv.forces.items.some(i => i.kind === 'battle'), 'this world has a battle to test with');
  for (const t of world.territories) {
    const s = cam.toScreen(t.x, t.y), p = wv.pick(s.x, s.y, cam, world); assert.ok(p, t.name);
    assert.equal(p.kind === 'group' ? world.group(p.id).territoryId : p.id, t.id);
  }
  for (const i of wv.forces.items.filter(q => q.kind === 'report')) {
    const p = wv.pick(i.x, i.y, cam, world); assert.ok(p && p.kind !== 'group' || world.group(p.id).side === 'blue');
  }
  assert.equal(wv.pick(3, 3, cam, world), null, 'open sea is nothing');
  for (const t of world.territories.slice(0, 5)) {
    const c = t.polygon.reduce((m, p) => [m[0] + p[0] / t.polygon.length, m[1] + p[1] / t.polygon.length], [0, 0]);
    const zoomed = cameraAt(c[0], c[1], 5); const p = wv.pick(720, 450, zoomed, world);
    if (p && p.kind === 'territory' && !p.reportId) assert.ok(world.territory(p.id));
  }
});
test('neighbours share one border, and the refined outline stays close to the original', () => {
  assert.ok(wv.borders.length >= 12);
  for (const b of wv.borders) assert.ok(b.a !== b.b && b.pts.length > 1 && b.fine.length >= b.pts.length);
  for (const s of wv.shapes) for (const r of s.rings) {
    assert.ok(r.fine.length >= r.pts.length * 0.9); assert.equal(r.fine.length, r.fineInward.length);
    for (const [x, y] of r.fine) assert.ok(x > r.x0 - 20 && x < r.x1 + 20 && y > r.y0 - 20 && y < r.y1 + 20);
    for (const n of r.inward) assert.ok(Math.hypot(...n) < 1.8);
  }
});
test('supply runs from the capital, and shows where it is cut', () => {
  const w = createWorld(7), v = new WorldView(w), t = w.territories.find(q => q.owner === 'blue' && !q.capital && q.supplied),
    steps = v.supplyRoute(w, 'blue', t.id);
  assert.equal(steps[0].from, w.sides.blue.capitalId); assert.equal(steps.at(-1).to, t.id); assert.ok(steps.every(s => s.ok));
  for (const n of w.territories) if (n.owner === 'blue' && !n.capital && n.id !== t.id) n.owner = 'red';
  const far = w.territories.find(q => q.owner === 'red' && !w.territory(w.sides.blue.capitalId).neighbors.includes(q.id));
  far.owner = 'blue'; assert.ok(v.supplyRoute(w, 'blue', far.id).some(s => !s.ok));
  const ctx = screen(); w.resupply(); v.draw(ctx, new Camera(1440, 900), w, view({ selectedTerritory: far.id }));
  assert.ok(ctx.texts.includes('Supply cut')); assert.ok(ctx.texts.includes('Cut off'));
});
test('routes and small texts', () => {
  const l = world.links[0], whole = roadFrom(l, l.a), back = roadFrom(l, l.b); assert.deepEqual(whole, l.points);
  assert.deepEqual(back, [...l.points].reverse()); const half = roadFrom(l, l.b, 0.5); assert.ok(half.length < back.length + 1);
  assert.deepEqual(half.at(-1), l.points[0]);
  const w = createWorld(3), g = w.groups.find(q => q.side === 'blue' && !q.move),
    to = w.territories.find(t => t.id !== g.territoryId && !w.territory(g.territoryId).neighbors.includes(t.id));
  assert.ok(w.command('blue', { type: 'move', groupId: g.id, to: to.id }).ok); for (let i = 0; i < 60; i++) w.step(0.1);
  const way = routeAhead(w, g); near(way[0][0], g.x, 1.5); near(way[0][1], g.y, 1.5); near(way.at(-1)[0], to.x, 0.1);
  assert.deepEqual(routeAhead(w, { move: null }), []);
  assert.equal(reportAge(0), 'just now'); assert.equal(reportAge(0.5), '30 min ago'); assert.equal(reportAge(5.2), '5 h ago');
  assert.equal(reportAge(50), '2 days ago'); assert.deepEqual([1, 4, 7, 10].map(sizeOf), [2, 3, 4, 5]);
  const t = world.territories.find(q => q.battleId); assert.match(battleStatus(world, t), /^(Attacking|Under attack)/);
  const live = { spec: { territoryId: t.id }, phase: 'live', time: 65, objectives: [{ owner: 'blue' }, { owner: null }] };
  assert.equal(battleStatus(world, t, { battles: [live] }), '1 of 2 held, 1:05');
  assert.equal(battleStatus(world, t, { battles: [{ ...live, phase: 'deploy' }] }), 'Waiting for your plan');
});
test('the land is a pure function of the seed', () => {
  const a = new Landscape(createWorld(11)), b = new Landscape(createWorld(11)); assert.deepEqual(a.hamlets, b.hamlets);
  assert.ok(a.hamlets.length > 20); for (const h of a.hamlets) assert.ok(a.height(h.x, h.y) > 0);
  for (const [x, y] of [[900, 1200], [2000, 1000], [3100, 1500]]) assert.equal(a.wood(x, y), b.wood(x, y));
  for (const t of a.world.territories) assert.ok(a.wood(t.x, t.y) < 0, 'no woods in the middle of town');
});

// ---------- the countryside ----------
const linksOf = t => t.neighbors.map(n => ({ edge: world.edge(t.id, n), territoryId: n }));
const mapFor = (t, kind = t.kind, biome = t.biome) => {
  const l = linksOf(t);
  return generateMap({ seed: t.seed, kind, biome, name: t.name, attacker: 'blue',
    entry: { blue: l[0].edge, red: l.length > 1 ? l[1].edge : 'east' }, links: l });
};
const finish = (rv, t, map, zoom = 22) => {
  const ctx = screen(), cam = cameraAt(t.x, t.y, zoom), v = view(); let frames = 0;
  do { v.time += 1 / 60; rv.draw(ctx, cam, world, t, map, 1, v); frames++; } while (!rv.ready && frames < 4000); assert.ok(rv.ready);
  clean(ctx); return ctx;
};

test('every kind and climate gets a countryside, with and without a battle map', () => {
  const base = world.territories[0];
  for (const kind of ['urban', 'village', 'industrial', 'farmland', 'airfield']) for (const biome of ['temperate', 'arid', 'boreal']) {
    const t = { ...base, kind, biome, battleId: null };
    for (const map of [null, biome === 'arid' ? null : mapFor(base, kind, biome)]) {
      const rv = new RegionView(); while (!rv.prepare(world, t, map, 100)); const s = rv.sites[0];
      assert.ok(s.outer && s.inner, `${kind} ${biome}`); assert.equal(!!s.core, !!map); assert.equal(s.signs.length, base.neighbors.length);
      rv.dispose();
    }
  }
});
test('it draws at every zoom, from the first faint hint to the battlefield', () => {
  const t = world.territories.find(q => q.battleId) || world.territories[0], map = mapFor(t), rv = new RegionView(),
    seen = finish(rv, t, map);
  assert.ok(seen.texts.some(s => s.includes('hour')), 'the roads say where they lead');
  for (const zoom of [6, 8, 12, 18, 40, 90, 184, 960]) for (const [dx, dy] of [[0, 0], [2.9, -1.7]]) {
    const cam = cameraAt(t.x + dx, t.y + dy, zoom), ctx = screen();
    for (const alpha of [0.05, 0.5, 1]) rv.draw(ctx, cam, world, t, map, alpha, view({ time: zoom })); clean(ctx);
    assert.ok(ctx.far < LIMIT, `numbers stay small at zoom ${zoom}: ${ctx.far}`);
  }
  const ctx = screen(); rv.draw(ctx, cameraAt(t.x, t.y, 20), world, t, map, 0); rv.draw(ctx, cameraAt(t.x, t.y, 20), world, null, null, 1);
  assert.deepEqual(ctx.calls, {});
});
test('roads meet the exits of the battlefield', () => {
  for (const id of world.territories.slice(0, 6).map(t => t.id)) {
    const t = world.territory(id), map = mapFor(t), rv = new RegionView(); rv.site(world, t, map); const s = rv.sites[0]; let roads = null;
    while (!s.work(0.01)) if (!roads && s.roads && s.signs.length && s.houses) roads = s.roads; assert.ok(roads);
    const ends = roads.filter(r => r.kind !== 'rail').map(r => r.pts[0]); // each starts just inside the battlefield, on its exit
    for (const e of map.exits) {
      const x = e.edge === 'west' ? -3.2 : e.edge === 'east' ? 3.2 : (e.pos - 128) / 40,
        y = e.edge === 'north' ? -2.4 : e.edge === 'south' ? 2.4 : (e.pos - 96) / 40;
      assert.ok(ends.some(p => Math.hypot(p[0] - x, p[1] - y) < 0.12), `${t.name}: ${e.edge} ${e.pos}`);
    }
    for (const g of s.signs) {
      const o = world.territory(g.id), end = g.pts.at(-1), a = Math.atan2(end[1], end[0]); if (g.sea) continue;
      const l = roadFrom(world.link(t.id, g.id), t.id).find(p => Math.hypot(p[0] - t.x, p[1] - t.y) > 36);
      near(Math.cos(a - Math.atan2(l[1] - t.y, l[0] - t.x)), 1, 0.12, `road to ${o.name} leaves the right way`);
    }
    rv.dispose();
  }
});
test('three places are kept, and a place keeps its look after the battle', () => {
  const rv = new RegionView(), [a, b, c, d] = world.territories, map = mapFor(a);
  for (const t of [b, c]) while (!rv.prepare(world, t, null, 100)); finish(rv, a, map); const first = rv.sites[0]; finish(rv, a, null);
  assert.equal(rv.sites[0], first, 'no new painting without a new map');
  assert.equal(rv.sites.length, 3); while (!rv.prepare(world, d, null, 100)); assert.equal(rv.sites.length, 3);
  assert.ok(!rv.sites.some(s => s.id === b.id), 'the oldest one goes');
  const next = mapFor(a, 'village'); rv.draw(screen(), cameraAt(a.x, a.y, 22), world, a, next, 1, view());
  assert.equal(rv.sites[0].prev, first, 'the old picture stays until the new one is ready'); finish(rv, a, next);
  for (let i = 0; i < 40; i++) rv.draw(screen(), cameraAt(a.x, a.y, 22), world, a, next, 1, view({ time: 100 + i / 30 }));
  assert.equal(rv.sites[0].prev, null);
  const other = createWorld(8); rv.draw(screen(), cameraAt(2000, 1200, 22), other, other.territories[0], null, 1, view());
  assert.equal(rv.sites.length, 1, 'a new campaign starts with an empty drawer');
});
test('the countryside never tells what happened on the battlefield', () => {
  const t = world.territories[1], map = mapFor(t), quiet = new RegionView(), late = new RegionView(); keepOpening(map); // as BattleView does
  while (!quiet.prepare(world, t, map, 100)); for (const x of [3, 128, 250]) for (let y = 0; y < map.h; y++) map.set(x, y, y % 2 ? T.CRATER : T.WRECK);
  for (const e of map.exits) if (e.edge === 'west') map.set(0, e.pos, T.CRATER);
  while (!late.prepare(world, t, map, 100)); assert.deepEqual(late.sites[0].rows, quiet.sites[0].rows);
  const e = { edge: 'west', pos: 0 }; for (e.pos = 0; e.pos < map.h; e.pos += 5) assert.equal(late.sites[0].dirtAt(e), quiet.sites[0].dirtAt(e));
  quiet.dispose(); late.dispose();
});
test('a preview map can be supplied for quiet places', () => {
  const t = world.territories[2]; let asked = 0;
  const rv = new RegionView({ previewMap: (w, q) => { asked++; assert.equal(q.id, t.id); return mapFor(t); } });
  while (!rv.prepare(world, t, null, 100)); rv.prepare(world, t, null, 1); assert.equal(asked, 1); assert.ok(rv.sites[0].core);
});
test('people who want less motion get none', async () => {
  globalThis.matchMedia = () => ({ matches: true }); const m = await import('../src/render/camera.js?calm');
  assert.equal(m.calmMotion(), true); const c = new m.Camera(1440, 900); c.flyTo({ x: 900, y: 900, zoom: 100 }, 2);
  assert.deepEqual([c.x, c.y, c.zoom, c.flight], [900, 900, 100, null]); delete globalThis.matchMedia;
});
test('drawing a finished map costs little script time', () => {
  const cam = new Camera(1440, 900), ctx = screen(), v = view();
  for (let i = 0; i < 60; i++) { v.time += 1 / 60; wv.draw(ctx, cam, world, v); } const t0 = performance.now();
  for (let i = 0; i < 100; i++) { v.time += 1 / 60; wv.draw(ctx, cam, world, v); } const ms = (performance.now() - t0) / 100;
  assert.ok(ms < 6, `${ms.toFixed(2)} ms a frame`);
});
