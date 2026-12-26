// Round five on the screen and in the ears: twenty teams on a larger field, several batteries at once, supply trucks and convoys.
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() { return (this.ctx ||= fakeContext(this)); } }
function fakeContext(canvas) {
  const state = { globalAlpha: 1, strokeStyle: '#000', fillStyle: '#000', lineWidth: 1, dash: [] }, stack = [], calls = [], own = {
    canvas, calls, stack, save() { stack.push({ ...state }); }, restore() { assert.ok(stack.length); Object.assign(state, stack.pop()); }, setLineDash(d) { state.dash = d; }, getTransform: () => ({ a: 1 }),
    measureText: s => ({ width: s.length * 7 }), createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), createPattern: () => null,
  };
  return new Proxy(own, {
    get: (o, k) => (k in o ? o[k] : k in state ? state[k] : typeof k === 'symbol' ? undefined : (...a) => {
      for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${k} ${a}`); if ((k === 'arc' && a[2] < 0) || (k === 'drawImage' && !(a[0].width > 0))) throw new Error(`${k} ${a}`); calls.push([k, a, { ...state }]);
    }),
    set: (o, k, v) => { state[k] = v; return true; }, has: () => true,
  });
}
globalThis.OffscreenCanvas = FakeCanvas;
const { BattleView } = await import('../src/render/battleView.js');
const { Effects, marksOf } = await import('../src/render/effects.js');
const { fillingNow, loadsOf, FILL_TIME, FILL_REACH } = await import('../src/render/supplies.js');
const { SYMBOLS, symbolFor, VEHICLE_SHAPE } = await import('../src/render/sprites.js');
const { flightsOf, drawGuns } = await import('../src/render/arrivals.js');
const { WorldView } = await import('../src/render/worldView.js');
const { Camera } = await import('../src/render/camera.js');
const { FIELDS, SELECTED } = await import('../src/core/constants.js');
const { Battle } = await import('../src/tactical/battle.js');
const { FILL_TIME: SIM_TIME, STORES_REACH } = await import('../src/tactical/stores.js');
const { makeSquad } = await import('../src/world/roster.js');
const { createWorld } = await import('../src/world/world.js');
const { RNG } = await import('../src/core/rng.js');
const { GameAudio, SOUNDS } = await import('../src/audio/audio.js');
const { renderSound } = await import('../src/audio/synth.js');

const TEAMS = ['rifle', 'mg', 'truck', 'assault', 'at', 'rifle', 'command', 'tank', 'sniper', 'engineer', 'rifle', 'mrap', 'mg', 'rifle', 'assault', 'ifv', 'drone', 'aa', 'rifle', 'cmdv'];
const guns = (side, n) => ({ guns: Array.from({ length: n }, (_, i) => ({ squadId: `${side}q${i}`, groupId: `g${i}`, name: `Ashby ${i}`, territoryId: `t${i + 2}`, place: 'Ashby', skill: 0.5, missions: 3 })), rockets: [], gunships: [], fields: 0 });
function real({ field = 'large', n = FIELDS[field].squads, fire = 4 } = {}) {
  const r = new RNG(3), forces = { blue: TEAMS.slice(0, n).map((t, i) => Object.assign(makeSquad(r, 'blue', t, `Castle ${i + 1}`), { groupId: i % 2 ? 'g2' : 'g1' })), red: [makeSquad(r, 'red', 'regular', 'Boar 1'), makeSquad(r, 'red', 'truck', 'Boar 2')] };
  return new Battle({ id: 'b', seed: 11, territoryId: 't1', name: 'Karford', kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, forces, supply: { blue: 1, red: 1 }, hour: 12, field: FIELDS[field], fire: { blue: guns('b', fire), red: guns('r', 1) }, links: ['west', 'east'].map((edge, i) => ({ edge, territoryId: `n${i}` })) });
}
const GROUPS = [{ id: 'g1', side: 'blue', color: 0 }, { id: 'g2', side: 'blue', color: 3 }], whole = b => { const s = Math.min(1440 / b.map.w, 900 / b.map.h) * 0.98; return { ox: 720 - b.map.w / 2 * s, oy: 450 - b.map.h / 2 * s, scale: s }; };
function picture(b, view = {}, { fx = null, bv = new BattleView(b), n = 2, xf = whole(b), dt = 0.05 } = {}) {
  const c = new FakeCanvas(1440, 900).getContext('2d'); for (let i = 0; i < n; i++) { c.calls.length = 0; bv.draw(c, xf, { selected: new Set(), mouse: { sx: -99, sy: -99 }, planning: false, groups: GROUPS, ...view }, dt, fx); } assert.equal(c.stack.length, 0);
  return { bv, c, texts: c.calls.filter(q => q[0] === 'fillText').map(q => q[1][0]), strokes: c.calls.filter(q => q[0] === 'stroke' || q[0] === 'strokeRect').map(q => q[2].strokeStyle) };
}

// ---------- twenty teams ----------
test('twenty teams on the whole field: small plates that share, every number once, and nothing on top of another', () => {
  const b = real(), p = picture(b), hits = p.bv.hits.filter(h => h.kind === 'squad'); assert.equal(b.squadsOf('blue').length, 20); assert.ok(p.bv.symbols < 0.05, 'men are men on a large field too');
  assert.ok(!p.texts.some(t => /^CASTLE/.test(t)), 'no full plate'); assert.equal(new Set(hits.map(h => h.id)).size, 20); assert.equal(hits.length, 20); for (const h of hits) assert.ok(h.w <= 40 && h.h <= 18);
  assert.ok(p.bv.stack.length < 20 && p.bv.stack.some(c => c.ids.length > 1), 'neighbours share a plate'); for (const c of p.bv.stack) assert.ok(c.ids.length <= 6);
  let over = 0; for (let i = 0; i < hits.length; i++) for (let j = i + 1; j < hits.length; j++) { const u = hits[i], v = hits[j]; over += Math.max(0, Math.min(u.x + u.w, v.x + v.w) - Math.max(u.x, v.x)) * Math.max(0, Math.min(u.y + u.h, v.y + v.h) - Math.max(u.y, v.y)); } assert.ok(over < 400, `${over} px of plates lie on plates`);
  const h = hits.find(k => k.id === b.squadsOf('blue')[6].id); assert.deepEqual(p.bv.pick(h.x + h.w / 2, h.y + h.h / 2), { kind: 'squad', id: h.id });
});
test('the mouse on a number brings the full plate and moves nothing, a chosen team is yellow', () => {
  const b = real(), a = picture(b), q = b.squadsOf('blue')[4], at = p => p.bv.hits.find(h => h.kind === 'squad' && h.id === q.id && h.w < 41), was = at(a), over = picture(b, { hoverSquad: q.id }, { bv: a.bv }), now = at(over);
  assert.ok(over.texts.includes(q.name.toUpperCase())); assert.deepEqual([now.x, now.y], [was.x, was.y]); assert.equal(over.texts.filter(t => /^CASTLE/.test(t)).length, 1);
  const all = picture(b, { selected: new Set(b.squadsOf('blue').map(s => s.id)) }, { bv: a.bv }); assert.equal(all.texts.filter(t => /^CASTLE/.test(t)).length, 0, 'twenty chosen teams are still small'); assert.ok(all.strokes.filter(s => s === SELECTED).length >= 20);
});
test('numbers that join or leave a shared plate slide to their new place', () => {
  const b = real(), a = picture(b, {}, { n: 4 }), { bv } = a, c = new FakeCanvas(1440, 900).getContext('2d'), xf = whole(b), at = () => new Map(bv.hits.filter(h => h.kind === 'squad').map(h => [h.id, [h.x + h.w / 2, h.y + h.h / 2]])), row = bv.stack.find(k => k.ids.length > 1), q = row.ids.at(-1);
  const go = () => bv.draw(c, xf, { selected: new Set(), mouse: { sx: -99, sy: -99 }, planning: false, groups: GROUPS }, 1 / 60, null); go(); let was = at(); const from = was.get(q.id); q.y += 30; for (const id of q.soldierIds) b.soldier(id).y += 30; for (const v of b.vehicles) if (v.squadId === q.id) v.y += 30; let most = 0;
  for (let i = 0; i < 20; i++) { go(); const now = at(); assert.equal(now.size, 20); for (const [id, p] of now) most = Math.max(most, Math.hypot(p[0] - was.get(id)[0], p[1] - was.get(id)[1])); was = now; } assert.ok(Math.abs(was.get(q.id)[1] - bv.box(q).y0) < 26, 'he has gone there, right above his men'); assert.notDeepEqual(was.get(q.id), from); assert.ok(most < 45, `${most} px in one picture`);
  const still = at(); go(); assert.deepEqual(at(), still);
});
test('ten teams on a small field have the same small plates: a number each, and no names', () => {
  const b = real({ field: 'small', n: 10 }), p = picture(b); assert.equal(p.texts.filter(t => /^CASTLE/.test(t)).length, 0); assert.equal(new Set(p.bv.hits.filter(h => h.kind === 'squad').map(h => h.id)).size, 10); assert.equal(p.bv.stack.reduce((n, c) => n + c.ids.length, 0), 10);
});
test('who runs dry has a cartridge on the plate, and nobody else', () => {
  const b = real(), amber = p => p.c.calls.filter(q => q[0] === 'fillRect' && q[2].fillStyle === '#e0a030' && q[1][2] === 2.6).length, bv = new BattleView(b); assert.equal(amber(picture(b, {}, { bv })), 0); b.squadsOf('blue')[0].ammo = 0.1; assert.equal(amber(picture(b, {}, { bv })), 1); b.squadsOf('blue')[0].filling = 3; assert.equal(amber(picture(b, {}, { bv })), 0, 'help has come');
});

// ---------- several batteries ----------
test('several batteries on one spot are one circle with their number', () => {
  const b = real(); b.command('blue', { type: 'begin' }); b.step(); assert.deepEqual(b.command('blue', { type: 'support', kind: 'artillery', x: 200, y: 150, all: true }), { ok: true });
  const t = picture(b).texts.filter(s => /^Artillery/.test(s)); assert.equal(t.length, 1); assert.match(t[0], /^Artillery x 4, \d+ s$/);
  const c = real(); c.command('blue', { type: 'begin' }); c.step(); c.command('blue', { type: 'support', kind: 'artillery', x: 200, y: 150 }); assert.match(picture(c).texts.find(s => /^Artillery/.test(s)), /^Artillery, \d+ s$/);
});
test('on the map of the world every battery has a path of its own, once for every call', () => {
  const b = real(); b.command('blue', { type: 'begin' }); b.step(); b.command('blue', { type: 'support', kind: 'artillery', x: 200, y: 150, all: true }); const world = { territories: Array.from({ length: 6 }, (_, i) => ({ id: `t${i + 1}`, x: 500 + i * 300, y: 400 + i * 90 })) }, to = world.territories[0];
  const f = flightsOf(b, world, to); assert.equal(f.length, 4); assert.equal(new Set(f.map(q => `${q.from.x}`)).size, 4); for (const q of f) assert.deepEqual(q.to, { x: to.x, y: to.y }); assert.equal(flightsOf(b, world, to).length, 0, 'the same call twice');
  const d = real(); d.command('blue', { type: 'begin' }); d.step(); d.command('blue', { type: 'support', kind: 'artillery', x: 200, y: 150, all: true }); const c = new FakeCanvas(1440, 900).getContext('2d'), cam = new Camera(1440, 900); for (const time of [1, 2.2]) drawGuns(c, cam, world, { time, battles: [d] }, []); assert.ok(c.calls.filter(q => q[0] === 'stroke').length > 0);
});
test('a barrage of eight batteries stays within its means, and thins out sooner when it fills the screen', () => {
  const b = real(), fx = new Effects(), c = new FakeCanvas(1440, 900).getContext('2d'), xf = { ox: 720 - 200 * 14, oy: 450 - 150 * 14, scale: 14 }; b.command('blue', { type: 'begin' }); fx.consume([], b); let most = 0;
  for (let i = 0; i < 80; i++) { fx.consume([0, 1].map(k => ({ t: 'explosion', kind: 'he', r: 8, x: 180 + (i * 7 + k * 19) % 40, y: 130 + (i * 11 + k * 23) % 40, vis: true, time: b.time })), b); fx.update(0.1); fx.draw(c, xf, 'air'); most = Math.max(most, fx.live.length); assert.ok(fx.haze <= 49, `${fx.haze} clouds of haze`); }
  assert.ok(most <= 1500 && most > 400, `${most} particles`); assert.ok(fx.thin > 0 && fx.room < 1); for (let i = 0; i < 260; i++) { b.time += 0.1; fx.update(0.1); fx.draw(c, xf, 'air'); } assert.ok(fx.live.length < 40 && fx.thin < 0.05 && fx.room === 1, 'and the air clears');
  const m = real().map, big = marksOf({ kind: 'he', r: 8, x: 200, y: 150 }, m, 0); assert.ok(big.length === 0 || (big.length === 2 && big[0].kind === 'scorch') || big[0].kind === 'scorch'); assert.ok(marksOf({ kind: 'frag', r: 4, x: 200, y: 150 }, m, 0).length <= 1);
});

// ---------- the truck ----------
test('a supply truck looks like one, on both sides and in every state', () => {
  assert.ok(VEHICLE_SHAPE.truck.tall > VEHICLE_SHAPE.mrap.tall); assert.equal(symbolFor('truck'), 'truck'); assert.ok(SYMBOLS.truck.lines.length >= 4);
  const b = real(), c = new FakeCanvas(400, 400).getContext('2d'), bv = new BattleView(b); bv.open(); bv.bank.begin(); for (const side of ['blue', 'red']) for (const st of ['ok', 'immobile', 'abandoned', 'destroyed']) bv.bank.vehicle(c, 200, 200, 0.3, 0.3, 12, 1, side, 'truck', st); assert.equal(c.calls.filter(q => q[0] === 'drawImage').length, 8, 'no turret'); for (const n of [1, 6]) bv.bank.crates(c, 200, 200, 0, 12, 1, 'blue', n);
});
test('teams beside a truck fill up: boxes, a line and a ring, with the numbers of the battle itself', () => {
  assert.equal(FILL_TIME, SIM_TIME); assert.equal(FILL_REACH, STORES_REACH); const b = real(), t = b.squadsOf('blue').find(q => q.stores), v = b.vehicle(t.vehicleId), q = b.squadsOf('blue')[0]; assert.equal(loadsOf(t), 6); assert.equal(loadsOf(q), null); assert.deepEqual(fillingNow(b), []);
  b.command('blue', { type: 'begin' }); b.step(); Object.assign(q, { x: v.x + 9, y: v.y, filling: 7.5, fillAt: b.time }); const f = fillingNow(b); assert.equal(f.length, 1); assert.equal(f[0].squad, q); assert.equal(f[0].truck, v); assert.ok(Math.abs(f[0].share - 0.5) < 1e-9);
  const p = picture(b, {}, { xf: { ox: 720 - v.x * 9, oy: 450 - v.y * 9, scale: 9 } }); assert.equal(p.bv.stores.stacks.size, 1); assert.ok(p.strokes.includes('#b9d6f2')); b.time += 2; assert.equal(fillingNow(b).length, 0, 'moved off'); picture(b, {}, { bv: p.bv }); assert.equal(p.bv.stores.stacks.size, 1, 'the boxes stay a while'); b.time += 30; picture(b, {}, { bv: p.bv }); assert.equal(p.bv.stores.stacks.size, 0);
  v.state = 'destroyed'; q.fillAt = b.time; assert.equal(fillingNow(b).length, 0);
});
test('a truck that is hit burns far longer than an armoured car, and its load goes off', () => {
  const b = real(), of = type => b.vehicles.find(v => v.side === 'blue' && v.type === type), fx = new Effects(); fx.consume([{ t: 'wreck', vehicleId: of('truck').id, x: 60, y: 60, vis: true }, { t: 'wreck', vehicleId: of('mrap').id, x: 90, y: 90, vis: true }], b);
  const [lorry, car] = [...fx.fires.values()]; assert.ok(lorry.until > car.until + 60 && lorry.size > car.size); assert.equal(fx.pyres.size, 1); let flew = false; for (let i = 0; i < 120; i++) { fx.update(0.05); flew ||= fx.live.some(p => p.kind === 'tracer'); } assert.ok(flew, 'cartridges fly'); b.time += 40; fx.update(0.05); assert.equal(fx.pyres.size, 0);
});

// ---------- the map of the world ----------
test('the supply line of a chosen task force: solid, dashed past our last town, red where it is cut, with its lorries on it', () => {
  const w = createWorld(4242, { size: 'normal' }), v = new WorldView(w), cam = new Camera(1440, 900), g = w.groups.find(q => q.side === 'blue'); cam.setLand(w); Object.assign(cam, { x: w.w / 2, y: w.h / 2, zoom: cam.minZoom });
  const T = new Map(w.territories.map(t => [t.id, t])), view = { selectedGroup: g.id, selectedGroups: new Set([g.id]), groups: w.groups, battles: [], time: 1 }, far = w.territories.filter(t => t.owner === 'blue').find(t => t.neighbors.some(n => !T.get(n).owner)); g.move = null; g.territoryId = far.id; w.place(g);
  const answer = o => { w.supplyOf = () => o; }, path = w.route('blue', w.sides.blue.capitalId, far.neighbors.find(n => !T.get(n).owner)), full = [w.sides.blue.capitalId, ...path.path], line = () => v.supplyLines(w, view, T)[0], draw = () => { const c = new FakeCanvas(1440, 900).getContext('2d'); for (let i = 0; i < 3; i++) { c.calls.length = 0; view.time += 0.05; v.draw(c, cam, w, view); } return c.calls; };
  answer({ state: 'open', path: full, cut: null }); assert.ok(line().steps.every(s => s.ok) && !line().thin); assert.ok(!draw().some(q => q[0] === 'fillText' && q[1][0] === 'Supply cut'));
  answer({ state: 'thin', path: full, cut: null }); assert.ok(line().thin); assert.ok(draw().some(q => q[0] === 'stroke' && q[2].dash.join() === '9,8'));
  answer({ state: 'cut', path: full, cut: full[1] }); assert.ok(line().steps.every(s => !s.ok)); const cut = draw(); assert.ok(cut.some(q => q[0] === 'fillText' && q[1][0] === 'Supply cut') && cut.some(q => q[0] === 'stroke' && q[2].strokeStyle === '#b8321f'));
  answer({ state: 'full', path: [full[0]], cut: null }); assert.equal(line().steps.length, 0);
  const a = T.get(full[0]), lorry = (id, side, seen) => ({ id, side, from: a.id, groupId: g.id, path: [full[1]], last: a.id, at: null, x: a.x + 60, y: a.y + 40, left: 1.2, total: 2, shells: 2, supply: 0.4, seen }); w.convoys = [lorry('c1', 'blue', true), lorry('c2', 'blue', true), { ...lorry('c3', 'red', false), x: a.x + 300 }];
  draw(); const items = v.forces.items.filter(i => i.kind === 'convoy'); assert.equal(items.length, 1, 'two in one place are one sign, his unseen one is not drawn'); assert.equal(items[0].more.length, 1); assert.ok(items[0].on); view.mouse = { sx: items[0].x, sy: items[0].y }; const said = draw().filter(q => q[0] === 'fillText').map(q => q[1][0]); assert.ok(said.some(s => /^Supplies for /.test(s)) && said.includes('40% supply, 2 loads of shells'), said.filter(s => /suppl/i.test(s)).join());
});

// ---------- sound ----------
class Param { constructor(v = 0) { this.value = v; } setTargetAtTime(v) { this.value = v; } cancelScheduledValues() {} }
class Paper { constructor() { this.currentTime = 0; this.sampleRate = 8000; this.state = 'running'; this.destination = {}; this.started = []; }
  node(o = {}) { return { connect() {}, disconnect() {}, ...o }; } createGain() { return this.node({ gain: new Param(1) }); } createDynamicsCompressor() { return this.node(); } createBiquadFilter() { return this.node({ frequency: new Param(), Q: new Param() }); } createStereoPanner() { return this.node({ pan: new Param() }); }
  createBuffer(c, n, r) { const data = new Float32Array(n); return { duration: n / r, copyToChannel: d => data.set(d), getChannelData: () => data }; }
  createBufferSource() { const s = this.node({ playbackRate: new Param(1), stop() {}, start: () => { this.started.push(s); } }); return s; } }
function ears() { const a = new GameAudio({ Context: Paper, Worker: null, random: () => 0.5 }); a.unlock(); while (a.queue.length) { const [n, v] = a.queue.shift(); a.buffer(n, v); } const played = [], play = a.play.bind(a); a.play = (n, o) => { played.push(n); return play(n, o); }; a.played = played; return a; }
const scene = b => ({ battle: b, territory: { x: 100, y: 100 }, focused: true, camera: { x: 100, y: 100, zoom: 200, w: 1440, h: 900 } });
test('the size of the field comes from the battle: the middle of a large one is in the middle', () => {
  const a = ears(), b = real(); const p = a.hear(b.map.w / 2, b.map.h / 2, scene(b)); assert.ok(p.side < 1e-6 && Math.abs(p.pan) < 1e-9); assert.ok(a.hear(128, 96, scene(b)).side > 90); assert.ok(a.hear(128, 96, { ...scene(b), battle: {} }).side < 1e-6, 'without a map it is the small one');
});
test('one battery is a thump on the horizon, several together roll, and they are one sound', () => {
  const b = real(), a = ears(), call = (n, k = 'artillery') => ({ t: 'support', side: 'blue', kind: k, x: 9, y: 9, eta: 14, n }); a.consume([call(1)], scene(b)); assert.deepEqual(a.played, ['farGuns']); a.played.length = 0; a.consume([call(4)], scene(b)); assert.deepEqual(a.played, ['barrage']); a.played.length = 0;
  a.consume([call(1), call(1), call(1)], scene(b)); assert.deepEqual(a.played, ['barrage'], 'three calls in the same moment'); a.played.length = 0; a.consume([call(1, 'recon'), { ...call(3), side: 'red' }], scene(b)); assert.deepEqual(a.played, [], 'his guns are heard when their shells are on the way'); a.consume([{ t: 'incoming', side: 'red', kind: 'artillery', x: 9, y: 9, eta: 5, n: 3 }], scene(b)); assert.deepEqual(a.played, ['barrage']);
});
test('a truck has an engine of its own, filling up is heard, and a burning load too', () => {
  const b = real(), a = ears(), t = b.squadsOf('blue').find(q => q.stores), v = b.vehicle(t.vehicleId), q = b.squadsOf('blue')[0]; b.command('blue', { type: 'begin' }); b.step(); const s = scene(b), held = [], hold = a.hold.bind(a); a.hold = (n, o) => { held.push(n); return hold(n, o); }; b.vehicles.length = 0; b.vehicles.push(v); a.update(0.016, s); b.time += 0.1; a.update(0.016, s); assert.ok(held.includes('engineTruck') && !held.includes('engineWheeled'), held.join());
  Object.assign(q, { x: v.x + 8, y: v.y, filling: 4, fillAt: b.time + 0.1 }); a.ctx.currentTime += 3; b.time += 0.1; a.played.length = 0; a.update(0.016, { ...s, camera: { ...s.camera, zoom: 400 } }); assert.ok(a.played.includes('fill'));
  a.consume([{ t: 'wreck', vehicleId: v.id, x: v.x, y: v.y, vis: true }], s); a.played.length = 0; for (let i = 0; i < 40; i++) { a.ctx.currentTime += 0.1; b.time += 0.1; a.update(0.1, s); } assert.ok(a.played.filter(n => n === 'cookoff').length >= 1);
});
test('the new sounds sit in the mix', () => {
  const sr = 24000, db = x => 20 * Math.log10(x), loud = (name, secs) => { const d = renderSound(name, 0, sr), n = Math.min(d.length, Math.round(secs * sr)); let best = 0; for (let i = 0; i + n <= d.length; i += n >> 2) { let s = 0; for (let j = i; j < i + n; j++) s += d[j] * d[j]; best = Math.max(best, s / n); } return db(Math.sqrt(best)); };
  assert.ok(loud('cookoff', 0.06) + db(SOUNDS.cookoff.vol) < loud('rifle', 0.06) + db(SOUNDS.rifle.vol) + 1, 'a burning truck is no machine gun'); assert.ok(loud('fill', 0.06) + db(SOUNDS.fill.vol) < loud('rifle', 0.06) + db(SOUNDS.rifle.vol) - 6);
  assert.ok(Math.abs(loud('engineTruck', 0.5) - loud('engineWheeled', 0.5)) < 5); assert.ok(renderSound('barrage', 0, 8000).length / 8000 > 4); assert.ok(loud('barrage', 0.5) > loud('farGuns', 0.5) - 2, 'more guns are not quieter');
});
