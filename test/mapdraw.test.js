// What stands on the world map: harbours, airfields, works, transports, joint attacks, shelling, and that none of it covers a name.
import test from 'node:test';
import assert from 'node:assert/strict';

// ---------- a canvas that remembers what it was asked to draw ----------
const nothing = () => {}, DATA = new Set('fillStyle strokeStyle lineWidth lineCap lineJoin font textAlign textBaseline letterSpacing lineDashOffset imageSmoothingEnabled imageSmoothingQuality globalCompositeOperation'.split(' '));
function canvas(w = 1440, h = 900) {
  const c = { width: w, height: h }, log = { texts: [], fills: [], strokes: [], images: 0, calls: 0 }, state = { globalAlpha: 1, canvas: c, log }, stack = [];
  const own = {
    save() { stack.push(state.globalAlpha); }, restore() { state.globalAlpha = stack.pop(); }, fillText(t, x, y) { log.texts.push({ t, x, y, a: state.globalAlpha }); }, fill() { log.fills.push(state.fillStyle); }, fillRect() { log.fills.push(state.fillStyle); }, stroke() { log.strokes.push(state.strokeStyle); },
    drawImage() { log.images++; }, measureText: s => ({ width: s.length * 6 }), getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }), createImageData: (a, b) => ({ data: new Uint8ClampedArray(a * b * 4) }), createPattern: () => null,
  };
  const ctx = new Proxy(state, { get: (t, k) => (k in own || !(k in t || DATA.has(k)) ? (log.calls++, own[k] || nothing) : t[k]), set: (t, k, v) => { t[k] = v; return true; } });
  c.getContext = () => ctx; return c;
}
globalThis.document = { createElement: () => canvas(1, 1) };

const { createWorld } = await import('../src/world/world.js');
const { WorldView } = await import('../src/render/worldView.js');
const { ForceLayer, JOINT, short } = await import('../src/render/forceLayer.js');
const { placesOf, placeSpot, nameDrop, nameWidth, signScale, berth, worksOf } = await import('../src/render/places.js');
const { Camera } = await import('../src/render/camera.js');
const { SELECTED, GROUP_COLORS, groupColor } = await import('../src/core/constants.js');
const { RED_PENCIL } = await import('../src/render/pencil.js');

const SIZES = ['small', 'normal', 'large'], home = world => new Camera(1440, 900, world), own = world => world.groups.filter(g => g.side === 'blue');
const paint = (layer, cam, world, view = {}, n = 1) => { let ctx; for (let i = 0; i < n; i++) { ctx = canvas().getContext(); layer.draw(ctx, cam, world, { time: (view.time || 10) + i / 10, ...view, ...(view.time ? { time: view.time + i / 10 } : {}) }); } return ctx.log; };
const over = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const nameBoxes = (world, cam) => { const S = signScale(cam.zoom); return world.territories.map(t => { const p = cam.toScreen(t.x, t.y), w = nameWidth(t) * S / 2; return { t, x0: p.x - w, x1: p.x + w, y0: p.y + (nameDrop(t) - 6) * S, y1: p.y + (nameDrop(t) + 6) * S }; }); };

test('harbours lie at the water, airfields on land, and neither covers a name', () => {
  for (const size of SIZES) for (const seed of [3, 7, 11, 21]) {
    const w = createWorld(seed, { size }), cam = home(w), spots = placesOf(w), names = nameBoxes(w, cam); assert.equal(placesOf(w), spots, 'worked out once');
    for (const t of w.territories) assert.equal(spots.has(t.id), t.kind === 'airfield' || (w.ports().has(t.id) && !t.capital), `${size} ${seed} ${t.name}`);
    for (const [id, q] of spots) {
      const t = w.territory(id), s = placeSpot(q, cam.zoom), p = cam.toScreen(t.x, t.y); assert.ok(Math.abs(Math.hypot(q.dx, q.dy) - 1) < 1e-9);
      if (q.how === 'sea') { assert.ok(q.shore > 0 && w.landAt(t.x + q.dx * q.shore, t.y + q.dy * q.shore) < 0, `${t.name} has water in front of its pier`); const b = berth(w, id, cam.zoom); assert.ok(b.reach * cam.zoom > 20); }
      else assert.ok(w.landAt(t.x + s.x / cam.zoom, t.y + s.y / cam.zoom) > 0, `${t.name}: the runway is on land`);
      const box = { x0: p.x + s.x - s.w / 2, x1: p.x + s.x + s.w / 2, y0: p.y + s.y - s.h / 2, y1: p.y + s.y + s.h / 2 };
      for (const n of names) assert.ok(over(box, n) < 60, `${size} ${seed}: ${t.name} covers ${over(box, n).toFixed(0)} px of ${n.t.name}`);
    }
  }
});

test('at the home zoom no counter, report, transport or note stands on a name', () => {
  let touched = 0, all = 0; const bad = [];
  for (const size of SIZES) for (const seed of [2, 5, 9, 14]) {
    const w = createWorld(seed, { size }), cam = home(w), layer = new ForceLayer(); w.sides.blue.points = 5000;
    for (const s of w.landingSites('blue')) w.command('blue', { type: 'raise', siteId: s.id, units: ['rifle', 'mg'] });
    const mine = own(w); w.command('blue', { type: 'move', groupIds: mine.slice(0, 2).map(g => g.id), to: w.territories.find(t => t.owner === null).id });
    w.territories.forEach((t, i) => { if (t.owner) t.works = { level: i % 4, job: null, seen: i % 4 }; });
    for (let k = 0; k < 4; k++) {
      w.step(8); paint(layer, cam, w, { time: 20 + k * 5, selectedGroup: mine[0].id }, 25);
      for (const n of nameBoxes(w, cam)) { all++; for (const i of layer.items) if (i.box && i.kind !== 'battle' && over(i.box, n) > 45) { touched++; bad.push(`${size} ${seed} ${i.kind} on ${n.t.name}: ${over(i.box, n).toFixed(0)}`); } }
    }
  }
  assert.ok(touched <= all * 0.02, `${touched} of ${all} names: ${bad.slice(0, 8).join('; ')}`);
});

test('works are drawn as far as blue knows them, and push the name down', () => {
  const t = { owner: 'blue', works: { level: 2, job: null, seen: 0 }, name: 'A' }; assert.deepEqual(worksOf(t), { level: 2, job: false });
  assert.deepEqual(worksOf({ ...t, owner: 'red' }), { level: 0, job: false }, 'nobody has seen them'); assert.equal(worksOf({ ...t, owner: 'red', works: { level: 3, job: { left: 1 }, seen: 1 } }).level, 1);
  assert.equal(nameDrop({ owner: 'blue' }), 21); assert.ok(nameDrop({ ...t, works: { level: 3 } }) > nameDrop(t) && nameDrop(t) > 21);
  const w = createWorld(4, { size: 'normal' }), v = new WorldView(w), cam = home(w), ctx = canvas().getContext(), town = own(w).length && w.territories.find(q => q.owner === 'blue' && !q.battleId); town.works = { level: 3, job: null, seen: 0 };
  v.draw(ctx, cam, w, { time: 1 }); const plate = ctx.log.texts.filter(q => q.t === '3'), p = cam.toScreen(town.x, town.y); assert.ok(plate.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 40), 'the level stands beside the town');
});

test('every task force has its colour, and the chosen one alone is yellow', () => {
  assert.equal(new Set(GROUP_COLORS).size, 8); const w = createWorld(6, { size: 'large' }), cam = home(w), layer = new ForceLayer(), [a, b] = own(w);
  let log = paint(layer, cam, w); for (const g of own(w)) assert.ok(log.fills.includes(groupColor(g)), g.name); assert.ok(!log.fills.includes(SELECTED) && !log.strokes.includes(SELECTED), 'nothing is chosen');
  log = paint(layer, cam, w, { selectedGroup: a.id }); assert.equal(log.fills.filter(f => f === SELECTED).length, 1);
  log = paint(layer, cam, w, { selectedGroups: new Set([a.id, b.id]) }); assert.equal(log.fills.filter(f => f === SELECTED).length, 2, 'two at once');
  const box = layer.items.find(i => i.id === a.id).box; assert.ok(layer.groupsIn(box.x1 + 2, box.y1 + 2, box.x0 - 2, box.y0 - 2, cam, w).includes(a.id)); assert.equal(layer.groupsIn(0, 0, 3, 3, cam, w).length, 0);
});

test('a joint attack has one colour and one time, and who waits says for whom', () => {
  const w = createWorld(7, { size: 'normal' }), cam = home(w), layer = new ForceLayer(), all = own(w), to = w.territories.find(t => t.owner === null && !t.battleId), alone = all[0]; for (const g of all) g.move = null;
  Object.assign(w, { joint: id => (id === to.id ? { territoryId: id, groupIds: all.map(g => g.id), hours: 4.2, waiting: [alone.id] } : null) });
  for (const g of all) { const way = w.route('blue', g.territoryId, to.id); g.move = { from: g.territoryId, to: way.path[0], progress: g === alone ? 0 : 0.4, path: way.path, wait: null }; w.place(g); }
  alone.move.wait = { until: w.time + 2, withIds: [all[1].id, alone.id], at: alone.territoryId };
  const log = paint(layer, cam, w, {}, 3), notes = log.texts.map(q => q.t); assert.equal(notes.filter(t => t === `${all.length} task forces, together in 4 h`).length, 1);
  assert.ok(notes.includes(`waits for ${all[1].name.replace('Task Force ', '')}, 2 h`), notes.join('|')); assert.ok(!notes.some(t => /^[\d.]+ (h|min)$/.test(t)), 'one time, not one for each');
  assert.ok(layer.items.find(i => i.id === alone.id).wait); assert.ok(log.strokes.includes(JOINT)); for (const g of all) assert.ok(!log.strokes.includes(groupColor(g)), 'their routes are all blue');
  assert.deepEqual([0, 0.3, 1.4, 2.8, 7.6].map(short), ['now', '20 min', '1.5 h', '3 h', '8 h']);
});

test('transports show what blue may know, travel along their way and tie up at the pier', () => {
  const w = createWorld(7, { size: 'normal' }), cam = home(w), layer = new ForceLayer(); w.sides.blue.points = 5000; const port = w.landingSites('blue').find(t => w.landing(t.id) === 'sea'), r = w.command('blue', { type: 'raise', siteId: port.id, units: ['rifle', 'rifle', 'mg'] }); assert.ok(r.ok, r.reason);
  w.step(4); const t = w.transportsFor('blue').find(q => q.id === r.transportId), color = GROUP_COLORS[t.newGroup.color % 8]; assert.equal(t.by, 'sea'); let log = paint(layer, cam, w, {}, 20), i = layer.items.find(q => q.id === t.id); assert.equal(i.kind, 'transport'); assert.ok(log.fills.includes(color));
  assert.equal(layer.pick(i.x, i.y, cam, w)?.kind === 'transport', false, 'a click goes through it'); log = paint(layer, cam, w, { mouse: { sx: i.x, sy: i.y } }, 20); assert.ok(log.texts.some(q => q.t === '2 x Rifle team, Machine gun team'), log.texts.map(q => q.t).join('|')); assert.ok(log.texts.some(q => q.t.startsWith(`For ${t.newGroup.name}`)));
  const town = w.territory(port.id), pier = berth(w, port.id, cam.zoom); t.x = town.x + 5; t.y = town.y; layer.spots.clear(); paint(layer, cam, w, {}, 3); i = layer.items.find(q => q.id === t.id); assert.ok(i.tied && Math.hypot(i.wx - pier.x, i.wy - pier.y) < 1, 'a ship does not sail into the town');
  w.transports = [{ ...t, id: 'x9', side: 'red', seen: false }]; paint(layer, cam, w); assert.ok(!layer.items.some(q => q.kind === 'transport')); w.transports[0].seen = true; log = paint(layer, cam, w); assert.ok(layer.items.some(q => q.id === 'x9')); assert.ok(log.fills.includes(RED_PENCIL));
  w.transports = []; delete w.shellings; Object.assign(w, { transportsFor: undefined, joint: undefined }); paint(layer, cam, w); // a world that knows nothing of all this
});

test('shelling never gives away where his guns stand', () => {
  const w = createWorld(7, { size: 'normal' }), cam = home(w), layer = new ForceLayer(), foe = w.territories.find(t => t.owner === 'red'), mine = w.territories.find(t => t.owner === 'blue' && !t.battleId); w.shellings = []; const quiet = paint(layer, cam, w, { time: 30 });
  w.shellings = [{ id: 'b1', side: 'red', territoryId: mine.id, from: [foe.id], guns: 2, left: 1, total: 2 }]; const his = paint(layer, cam, w, { time: 31 }); assert.ok(his.texts.some(q => q.t === 'under fire, 1 h')); assert.equal(his.strokes.filter(s => s === JOINT).length, quiet.strokes.filter(s => s === JOINT).length);
  const lines = log => log.calls; w.shellings = [{ id: 'b2', side: 'blue', territoryId: foe.id, from: [mine.id], guns: 2, left: 1, total: 2 }]; const ours = paint(layer, cam, w, { time: 32 }); assert.ok(lines(ours) > lines(his), 'ours are seen flying all the way');
});

test('while the view stands still the printed map is one picture, and it notices when a town changes hands', () => {
  const w = createWorld(7, { size: 'large' }), cam = home(w), v = new WorldView(w), view = { time: 1, dpr: 1 }; while (!v.prepare(100, cam, 1)); const frame = () => { const ctx = canvas().getContext(); view.time += 1 / 60; v.draw(ctx, cam, w, view); return ctx.log; };
  for (let i = 0; i < 60; i++) frame(); const still = frame(); cam.x += 3; const moving = frame(); assert.ok(still.calls < moving.calls * 0.6, `${still.calls} against ${moving.calls}`); assert.equal(v.plateReady, false); frame(); assert.equal(v.plateReady, true);
  const t = w.territories.find(q => q.owner === null); t.owner = 'blue'; frame(); assert.equal(v.plateReady, false, 'printed again'); frame(); assert.equal(v.plateReady, true); view.hover = { kind: 'territory', id: t.id }; frame(); assert.equal(v.plateReady, false); frame(); v.dispose(); assert.equal(v.plate, null);
});

test('while troops are being raised, places where none can land step back', () => {
  const w = createWorld(7, { size: 'normal' }), cam = home(w), v = new WorldView(w), look = shopping => { const ctx = canvas().getContext(); v.draw(ctx, cam, w, { time: 5, shopping }); return ctx.log.texts; }, land = new Set(w.landingSites('blue').map(t => t.id));
  const of = (texts, t) => texts.find(q => q.t === (t.capital ? t.name.toUpperCase() : t.name)).a, foe = w.territories.find(t => t.owner === 'red'), site = w.territories.find(t => land.has(t.id)); assert.equal(of(look(false), foe), 1); const texts = look(true); assert.ok(of(texts, foe) < 0.8); assert.equal(of(texts, site), 1);
});
