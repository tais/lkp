// Round six, section D: army lorries. On the roads of the world map, on the battlefield, and as a sign in every list.
import test from 'node:test';
import assert from 'node:assert/strict';

// A canvas that knows where its shapes really land and what they were painted with.
class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() { return (this.ctx ||= pen(this)); } }
function pen(canvas) {
  let m = [1, 0, 0, 1, 0, 0]; const state = { globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1 }, stack = [], log = { fills: [], strokes: [], images: [], texts: [], order: [], pts: [] };
  const mul = n => { m = [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]; }, at = (x, y) => log.pts.push([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  const own = { canvas, log, save() { stack.push([{ ...state }, m]); }, restore() { assert.ok(stack.length, 'a restore too many'); const [s, n] = stack.pop(); Object.assign(state, s); m = n; }, translate: (x, y) => mul([1, 0, 0, 1, x, y]), scale: (x, y) => mul([x, 0, 0, y, 0, 0]), rotate: a => mul([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]),
    setTransform: (...n) => { m = n; }, getTransform: () => ({ a: m[0] }), moveTo: at, lineTo: at, arc(x, y, r) { assert.ok(r >= 0); at(x - r, y); at(x + r, y); }, rect(x, y, w, h) { at(x, y); at(x + w, y + h); }, roundRect(x, y, w, h) { at(x, y); at(x + w, y + h); }, fillRect(x, y, w, h) { at(x, y); at(x + w, y + h); log.fills.push(state.fillStyle); },
    fill() { log.fills.push(state.fillStyle); }, stroke() { log.strokes.push(state.strokeStyle); }, drawImage(im, ...n) { assert.ok(im.width > 0); log.images.push({ im, n }); log.order.push('image'); }, fillText(t, x, y) { log.texts.push({ t, x, y }); log.order.push(t); }, measureText: s => ({ width: s.length * 6 }),
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), createPattern: () => ({ setTransform() {} }) };
  return new Proxy(own, { get: (o, k) => (k in o ? o[k] : k in state ? state[k] : typeof k === 'symbol' ? undefined : (...a) => { for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${k} ${a}`); }), set: (o, k, v) => { if (/Style$/.test(k) && typeof v === 'string' && /NaN|undefined|null/.test(v)) throw new Error(`${k} ${v}`); state[k] = v; return true; }, has: () => true });
}
globalThis.OffscreenCanvas = FakeCanvas;
const { drawLorry, paintLorry, drawDust, drawPlane, drawShip, LORRY_W, LORRY_H, LORRY_PAINT } = await import('../src/render/lorry.js');
const { SpriteBank, SYMBOLS, strokeSymbol, symbolFor, lorrySign, VEHICLE_SHAPE, tone, PAINT } = await import('../src/render/sprites.js');
const { ForceLayer, roadFrom, linkOf } = await import('../src/render/forceLayer.js');
const { Camera } = await import('../src/render/camera.js');
const { unitIcon, icon } = await import('../src/ui/icons.js');
const { createWorld } = await import('../src/world/world.js');
const { SELECTED, groupColor } = await import('../src/core/constants.js');
const paper = () => new FakeCanvas(1440, 900).getContext('2d'), span = pts => ({ x0: Math.min(...pts.map(p => p[0])), x1: Math.max(...pts.map(p => p[0])), y0: Math.min(...pts.map(p => p[1])), y1: Math.max(...pts.map(p => p[1])) });
const tyres = c => c.log.fills.filter(f => f === '#24251f').length, green = c => { const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)); return g > r && g > b; };

test('the lorry keeps to its box at every size, stands on its wheels and points where it drives', () => {
  for (const s of [0.6, 1, 1.4, 2.4, 6]) for (const dir of [1, -1]) for (const side of ['blue', 'red']) for (const dpr of [1, 2]) {
    const c = paper(); drawLorry(c, 200, 100, s, { dir, side, dpr, halo: '#fff', ring: SELECTED, patch: side === 'blue' ? '#aa3377' : null, roll: 7 }); const b = span(c.log.pts); assert.equal(tyres(c), 3, 'three axles');
    assert.ok(b.x0 >= 200 - (LORRY_W / 2 + 1.2) * s && b.x1 <= 200 + (LORRY_W / 2 + 1.2) * s && b.y0 >= 100 - (LORRY_H / 2 + 0.6) * s && b.y1 <= 100 + (LORRY_H / 2 + 1.2) * s, `${s} ${dir}: ${Object.values(b)}`); assert.ok(b.x1 - b.x0 > LORRY_W * s * 0.95);
    assert.equal(c.log.fills.includes('#aa3377'), side === 'blue'); assert.equal(c.log.fills.includes('#d3412c'), side === 'red', 'a red mark on his, a star on ours'); assert.ok(c.log.strokes.includes(SELECTED));
  }
  const few = paper(), many = paper(); drawLorry(few, 0, 0, 1); drawLorry(many, 0, 0, 5); assert.ok(many.log.strokes.length > few.log.strokes.length * 1.6, 'small it is plain, large it has bolts and ropes');
  assert.ok(green(LORRY_PAINT.blue.steel) && green(LORRY_PAINT.blue.cloth) && !green(LORRY_PAINT.red.steel) && !green(LORRY_PAINT.red.cloth));
});
test('pictures of lorries are kept and used again, and dust hangs only behind one that drives', () => {
  const c = paper(); paintLorry(c, 50, 50, 1.3, { side: 'blue', dir: 1, dpr: 2, roll: 1 }); paintLorry(c, 90, 50, 1.31, { side: 'blue', dir: 1, dpr: 2, roll: 1.02 }); paintLorry(c, 90, 50, 1.3, { side: 'blue', dir: -1, dpr: 2, roll: 1 });
  const [a, b, d] = c.log.images; assert.equal(a.im, b.im); assert.notEqual(a.im, d.im); assert.ok(Math.abs(a.n[0] + a.n[2] / 2 - 50) < 0.01 && a.n[2] > LORRY_W * 1.3);
  const still = paper(); drawDust(still, 100, 100, 1, 1, 3, 0); assert.equal(still.log.fills.length, 0); const right = paper(), left = paper(); drawDust(right, 100, 100, 1, 1, 3, 1); drawDust(left, 100, 100, 1, -1, 3, 1); assert.ok(span(right.log.pts).x1 < 100 - 8 && span(left.log.pts).x0 > 100 + 8, 'behind it, whichever way it goes');
  for (const side of ['blue', 'red']) for (const s of [1, 3]) { const p = paper(); drawPlane(p, 100, 100, s, 0.7, { side, patch: '#aa3377', halo: '#fff', ring: SELECTED, t: 2, dpr: 2 }); drawShip(p, 300, 100, s, { side, dir: side === 'red' ? -1 : 1, patch: '#aa3377', halo: '#fff', ring: SELECTED, t: 2, dpr: 2 }); assert.ok(p.log.fills.filter(f => f === '#aa3377').length >= 3 && p.log.strokes.includes(SELECTED)); }
});

// A world with nothing on its roads but what the test puts there.
function roads() {
  const w = createWorld(4242, { size: 'normal' }), cam = new Camera(1440, 900); cam.setLand(w); Object.assign(cam, { x: w.w / 2, y: w.h / 2, zoom: cam.minZoom }); w.transports = []; const g = w.groups.find(q => q.side === 'blue');
  const car = (l, back, progress, o = {}) => { const last = back ? l.b : l.a, to = back ? l.a : l.b, [x, y] = roadFrom(l, last, progress)[0]; return { id: `${last}${to}${progress}`, side: 'blue', seen: true, last, path: [to], at: null, progress, x, y, left: 1, total: 2, shells: 1, supply: 0.4, groupId: null, ...o }; };
  const layer = new ForceLayer(), draw = (view = {}, n = 1, each) => { let c; for (let i = 0; i < n; i++) { if (each) each(i); c = paper(); layer.time = (layer.time || 1) + 0.05; layer.draw(c, cam, w, { time: layer.time, groups: w.groups, battles: [], dpr: 2, ...view }, layer.marks || {}); } return c; };
  return { w, cam, g, car, layer, draw, of: k => layer.items.filter(i => i.kind === k) };
}
test('a convoy is two lorries close behind each other on their road, facing the way they go', () => {
  const { w, cam, car, layer, draw, of } = roads(), long = w.links.filter(l => { const a = w.territory(l.a), b = w.territory(l.b); return Math.hypot(a.x - b.x, a.y - b.y) * cam.zoom > 130; }); assert.ok(long.length > 8);
  for (const zoom of [cam.minZoom, 0.8, 3]) for (const l of long.slice(0, 12)) for (const back of [false, true]) {
    cam.zoom = zoom; w.convoys = [car(l, back, 0.5)]; Object.assign(cam, { x: w.convoys[0].x, y: w.convoys[0].y }); const c = draw(), [i] = of('convoy'); assert.ok(i.tail, 'the second one is there'); assert.equal(c.log.images.length, 2);
    const dx = i.tail[0] - i.x, dy = i.tail[1] - i.y, W = LORRY_W * i.L, H = LORRY_H * i.L; assert.ok(Math.abs(dx) >= W * 0.99 || Math.abs(dy) >= H * 0.99, 'not on top of each other'); assert.ok(Math.abs(dx) < W * 1.2 && Math.abs(dy) < H * 1.2, 'and close');
    const near = Math.min(...l.points.map(p => Math.hypot(cam.toScreen(...p).x - i.tail[0], cam.toScreen(...p).y - i.tail[1]))); assert.ok(near < 60 * Math.max(1, zoom / 0.5), `on the road: ${near}`);
    const dir = layer.wheels.get(w.convoys[0].id).dir, next = w.territory(w.convoys[0].path[0]), from = w.territory(w.convoys[0].last); if (Math.abs(next.x - from.x) > 2.5 * Math.abs(next.y - from.y)) assert.equal(dir, Math.sign(next.x - from.x)); layer.wheels.clear();
  }
});
test('lorries roll and raise dust while they drive, stop doing so, and wait beside a town as one', () => {
  const { w, cam, car, layer, draw, of } = roads(), l = w.links.find(q => q.points.length > 6); w.convoys = [car(l, false, 0.3)]; const c = w.convoys[0], go = () => { c.progress += 0.004; [c.x, c.y] = roadFrom(l, c.last, c.progress)[0]; };
  const puffs = p => p.log.fills.filter(f => f === '#dfcfa6').length; let p = draw({}, 25, go); const r = layer.wheels.get(c.id), roll = r.roll; assert.ok(roll > 0 && r.k > 0.8 && puffs(p) >= 8); p = draw({}, 60); assert.equal(r.roll, roll); assert.ok(r.k < 0.05, `${r.k}`);
  const cap = w.territory(w.sides.blue.capitalId); w.convoys = [{ ...c, id: 'w', at: cap.id, path: [], last: null, x: cap.x, y: cap.y }]; cam.x = cap.x; cam.y = cap.y; p = draw(); const [i] = of('convoy'); assert.ok(i.waits && !i.tail); assert.equal(p.log.images.length, 1); assert.ok(Math.abs(i.x - cam.toScreen(cap.x, cap.y).x) > LORRY_W * i.L / 2, 'beside the sign of the town');
  w.convoys = [car(l, false, 0.3, { id: 'a' }), car(l, false, 0.301, { id: 'b' }), car(l, false, 0.6, { id: 'c', side: 'red' }), car(l, true, 0.2, { id: 'd', side: 'red', seen: false })]; Object.assign(cam, { x: w.convoys[0].x, y: w.convoys[0].y }); p = draw();
  assert.deepEqual(of('convoy').map(q => [q.id, q.more.length]), [['a', 1], ['c', 0]], 'two in one place are one with a number, and what nobody saw is not drawn'); assert.ok(p.log.texts.some(q => q.t === '2'));
});
test('lorries go under the names of towns, and pointing at either of the two says what is in them', () => {
  const { w, car, layer, draw, of, g } = roads(), l = w.links.find(q => q.points.length > 6); w.convoys = [car(l, false, 0.5, { groupId: g.id })]; const order = []; layer.marks = { signs: () => order.push(layer.wheels.size), names: () => order.push('names') }; draw({ selectedGroup: g.id }); assert.deepEqual(order, [1, 'names'], 'the lorry has been drawn before the signs');
  const [i] = of('convoy'); assert.ok(i.on); for (const [sx, sy] of [[i.x, i.y], i.tail]) assert.ok(draw({ mouse: { sx, sy } }).log.texts.some(q => q.t.startsWith('Supplies for ')), 'the first and the second'); assert.ok(!draw({ mouse: { sx: i.x, sy: i.y + 60 } }).log.texts.some(q => q.t.startsWith('Supplies for ')));
  assert.notEqual(layer.pick(i.x, i.y, new Camera(1440, 900, w), w)?.kind, 'convoy');
});
test('troops by road come in the same lorry with the colour of their task force on it', () => {
  const { w, car, draw, of, g } = roads(), l = w.links.find(q => q.points.length > 6), t = { ...car(l, false, 0.5), id: 't', by: 'road', from: l.a, siteId: l.a, way: null, groupId: g.id, squads: [{ type: 'rifle' }], waiting: null, flight: 1 }; w.convoys = []; w.transports = [t]; w.transportsFor = undefined;
  const p = draw(); assert.equal(of('transport').length, 1); assert.equal(p.log.images.length, 1); assert.ok(p.log.images[0].im.getContext('2d').log.fills.includes(groupColor(g))); assert.ok(p.log.texts.length);
});

test('on the battlefield it is olive with cloth over hoops, his is brown with a red mark, and burnt out only the hoops are left', () => {
  const inks = (side, state) => { const bank = new SpriteBank(); bank.begin(); bank.vehicle(paper(), 0, 0, 0.3, 0, 12, 2, side, 'truck', state); assert.equal(bank.items.size, 1, 'one picture, no turret'); const { log } = [...bank.items.values()][0].g; return { fills: new Set(log.fills), strokes: log.strokes }; };
  const blue = inks('blue', 'ok'), red = inks('red', 'ok'), burnt = inks('blue', 'destroyed'); assert.ok(blue.fills.has('#f1eedf') && !red.fills.has('#f1eedf')); assert.ok(red.fills.has('#c8402b') && !blue.fills.has('#c8402b')); assert.ok(!burnt.fills.has('#f1eedf') && burnt.fills.has('#171412'));
  assert.ok(burnt.strokes.filter(s => s === '#6a6157').length >= 6 && !burnt.fills.has(tone(PAINT.blue.hull, 1))); for (const st of ['immobile', 'abandoned']) assert.ok(inks('red', st).fills.has('#c8402b')); assert.ok(VEHICLE_SHAPE.truck.half * 2 > VEHICLE_SHAPE.mrap.half * 2 && VEHICLE_SHAPE.truck.half * 2 < 8);
});
test('its sign has the same shape everywhere: cab, hoops, three wheels', () => {
  assert.equal(symbolFor('truck'), 'truck'); const { lines } = SYMBOLS.truck, round = lines.filter(l => l.length === 9); assert.equal(round.length, 3, 'three wheels in pencil'); for (const l of lines) for (const [a, b] of l) assert.ok(Math.abs(a) <= 1.001 && Math.abs(b) <= 0.75);
  for (const s of [4, 5.4, 11, 30]) { const c = paper(); c.strokeStyle = '#e9e6da'; c.fillStyle = '#123456'; strokeSymbol(c, 'truck', 100, 100, s); const b = span(c.log.pts); assert.ok(c.log.fills.every(f => f === '#e9e6da') && c.fillStyle === '#123456', 'printed in the colour of the pen, which is given back'); assert.ok(b.x1 - b.x0 <= 2.05 * s && b.x1 - b.x0 > 1.9 * s && b.y1 - b.y0 < 1.4 * s); }
  const c = paper(); lorrySign(c, 50, 50, 10, '#ffffff', -1); assert.deepEqual([...new Set(c.log.fills)], ['#ffffff']);
  for (const svg of [unitIcon('truck'), icon('supply'), icon('road')]) { assert.equal((svg.match(/<circle/g) || []).length, 3); assert.ok(!/NaN|undefined/.test(svg) && /aria-hidden="true"/.test(svg)); } assert.ok(unitIcon('truck') !== unitIcon('mrap') && !unitIcon('truck').includes('M2.5 5.5h19'), 'no frame round it');
});
