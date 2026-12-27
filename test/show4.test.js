// Round four on the battlefield: aircraft, field works with a name, planned fire, whose squad is whose, and the sound of all that.
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() { return (this.ctx ||= fakeContext(this)); } }
function fakeContext(canvas) {
  const state = { globalAlpha: 1, strokeStyle: '#000', fillStyle: '#000', lineWidth: 1, dash: [] }, stack = [], calls = [], own = {
    canvas, calls, stack, save() { stack.push({ ...state }); }, restore() { assert.ok(stack.length); Object.assign(state, stack.pop()); }, setLineDash(d) { state.dash = d; }, getTransform: () => ({ a: 1 }),
    measureText: s => ({ width: s.length * 7 }), createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    createRadialGradient: () => ({ addColorStop() {} }), createLinearGradient: () => ({ addColorStop() {} }), createPattern: () => null,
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
const { Effects } = await import('../src/render/effects.js');
const { Skies, smokes } = await import('../src/render/aircraft.js');
const { findWorks } = await import('../src/render/fieldworks.js');
const { SYMBOLS, symbolFor, VEHICLE_SHAPE } = await import('../src/render/sprites.js');
const { SELECTED, groupColor } = await import('../src/core/constants.js');
const { Battle } = await import('../src/tactical/battle.js');
const { sampleReplay } = await import('../src/tactical/replay.js');
const { makeSquad } = await import('../src/world/roster.js');
const { RNG } = await import('../src/core/rng.js');
const { SUPPORT, UNIT_TYPES } = await import('../src/data/units.js');
const { GameAudio, SOUNDS, loudnessAt } = await import('../src/audio/audio.js');
const { renderSound } = await import('../src/audio/synth.js');
const { T } = await import('../src/data/tiles.js');

const gun = (side, id) => ({ squadId: side + id, groupId: 'x', name: 'Ashby 1', territoryId: 'x', place: 'Ashby' });
function real(o = {}) {
  const r = new RNG(3), spec = { id: 'b', seed: o.seed || 11, territoryId: 't1', name: 'Karford', kind: o.kind || 'village', biome: 'temperate', attacker: o.attacker || 'blue', entry: { blue: 'west', red: 'east' }, forces: {}, fire: {}, supportPoints: { blue: 999, red: 0 }, supply: { blue: 1, red: 1 }, hour: o.hour ?? 12,
    links: ['west', 'east', 'north'].map((edge, i) => ({ edge, territoryId: 'n' + i })), works: o.works || 0, columns: { blue: [{ groupId: 'g1', name: 'Castle', edge: 'west' }, { groupId: 'g2', name: 'Harbour', edge: 'north' }], red: [] } };
  for (const side of ['blue', 'red']) { spec.forces[side] = (side === 'blue' ? ['rifle', 'mg', 'aa', 'cmdv'] : ['regular', 'mg']).map((t, i) => Object.assign(makeSquad(r, side, t, `${side === 'blue' ? 'Castle' : 'Boar'} ${i + 1}`), { groupId: side === 'blue' ? (i < 2 ? 'g1' : 'g2') : 'e' })); spec.fire[side] = { guns: [gun(side, 'g')], rockets: [gun(side, 'r')], gunships: [gun(side, 'h')], fields: 1, airDefence: 0 }; }
  if (o.north) for (const i of o.north) spec.forces.blue[i].edge = 'north';
  return new Battle(spec);
}
const GROUPS = [{ id: 'g1', side: 'blue', color: 0 }, { id: 'g2', side: 'blue', color: 3 }], XF = { ox: 100, oy: 0, scale: 4.6 };
function picture(b, view = {}, { fx = null, bv = new BattleView(b), n = 2, xf = XF, dt = 0.05 } = {}) {
  const c = new FakeCanvas(1440, 900).getContext('2d'); for (let i = 0; i < n; i++) { c.calls.length = 0; bv.draw(c, xf, { selected: new Set(), mouse: { sx: -99, sy: -99 }, planning: false, groups: GROUPS, ...view }, dt, fx); } assert.equal(c.stack.length, 0);
  return { bv, c, texts: c.calls.filter(q => q[0] === 'fillText').map(q => q[1][0]), strokes: c.calls.filter(q => q[0] === 'stroke' || q[0] === 'strokeRect').map(q => q[2].strokeStyle), fills: c.calls.filter(q => q[0] === 'fillRect' || q[0] === 'fill').map(q => q[2].fillStyle) };
}
const heli = (o = {}) => ({ id: 'a1', side: 'red', kind: 'gunship', x: 120, y: 90, z: 24, heading: 0.4, speed: 15, hp: 100, maxHp: 100, state: 'on', tx: 128, ty: 96, until: 20, squadId: 'redh', firingUntil: -9, ...o });

test('our field works light up with a name before the battle, and not while it runs', () => {
  const b = real({ attacker: 'red', works: 3 }), list = findWorks(b.map), kinds = new Set(list.map(w => w.kind)); for (const k of ['sandbags', 'trench', 'bunker']) assert.ok(kinds.has(k), k);
  for (const w of list) { assert.ok(w.loop.length >= 4 && w.tiles.length >= 2); const id = { sandbags: T.SANDBAG, trench: T.TRENCH, teeth: T.TEETH, wire: T.FENCE }[w.kind]; if (id !== undefined) for (const [x, y] of w.tiles) assert.equal(b.map.tile(x, y), id); }
  const p = picture(b); assert.ok(p.texts.includes('Trench') && p.texts.includes('Bunker')); assert.ok(!p.texts.includes('TRENCH') && !p.texts.includes('BUNKER'), 'one name is enough'); assert.ok(p.bv.works.every(w => w.side === 'blue' && w.seen));
  b.command('blue', { type: 'begin' }); b.step(); const live = picture(b, {}, { bv: p.bv }); assert.ok(!live.texts.includes('Trench')); assert.equal(findWorks(real().map).length, 0, 'no works, no words');
});
test('his field works are drawn in red once somebody has seen them, and not a word before', () => {
  const b = real({ attacker: 'blue', works: 2 }), eyes = { on: false }; b.visAt = () => eyes.on; const bv = new BattleView(b), dark = picture(b, {}, { bv });
  assert.ok(!dark.texts.some(t => /^(trench|sandbags|wire|bunker)$/i.test(t)), dark.texts.join()); assert.ok(bv.works.length > 3 && bv.works.every(w => !w.seen && w.side === 'red'));
  b.command('blue', { type: 'begin' }); b.step(); eyes.on = true; const seen = picture(b, {}, { bv, n: 20 }); assert.ok(seen.texts.includes('Trench') && !seen.texts.includes('TRENCH'), 'said once'); const red = () => bv.dug.now.length > 0 && bv.dug.now.every(q => !q.own); assert.ok(red()); assert.ok(bv.works.every(w => w.seen));
  b.time += 60; const later = picture(b, {}, { bv }); assert.ok(!later.texts.includes('Trench'), 'the word goes, the outline stays'); assert.ok(red()); assert.ok(picture(b, {}, { bv, xf: { ...XF, ox: 90 } }).strokes.includes('#f4694f')); assert.ok(picture(b, { planning: true }, { bv }).texts.includes('Trench'), 'a pause brings it back');
});
test('while nothing moves the outlines are one picture, and any change draws them afresh', () => {
  const b = real({ attacker: 'red', works: 3 }), p = picture(b), loose = p.c.calls.length, still = picture(b, {}, { bv: p.bv, n: 30 }); assert.ok(still.c.calls.length < loose * 0.8, `${still.c.calls.length} of ${loose}`); assert.ok(still.texts.includes('Trench')); assert.ok(picture(b, {}, { bv: p.bv, n: 1, xf: { ...XF, ox: 80 } }).c.calls.length > still.c.calls.length); p.bv.dispose(); assert.equal(p.bv.dug.pic, null);
});
test('planned fire is a cross with its kind, and can be pointed at to take it back', () => {
  const b = real({ attacker: 'blue' }), [p, q] = b.objectives; assert.ok(b.command('blue', { type: 'support', kind: 'rockets', x: p.x, y: p.y }).ok); assert.ok(b.command('blue', { type: 'support', kind: 'artillery', x: q.x, y: q.y }).ok);
  const a = picture(b); assert.ok(a.texts.includes('Rockets') && a.texts.includes('Artillery')); const at = o => [XF.ox + o.x * XF.scale, XF.oy + o.y * XF.scale]; assert.deepEqual(a.bv.pick(...at(q)), { kind: 'plan', id: 1 });
  const [sx, sy] = at(p), over = picture(b, { mouse: { sx, sy } }, { bv: a.bv }); assert.ok(over.texts.includes('click to take it back') && !over.texts.includes('Rockets')); b.command('blue', { type: 'unplan', index: 0 }); b.command('blue', { type: 'unplan', index: 0 }); picture(b, {}, { bv: a.bv }); assert.notEqual((a.bv.pick(...at(q)) || {}).kind, 'plan');
});
test('every column has a zone of its own, named after its task force', () => {
  const b = real({ attacker: 'blue', north: [2, 3] }), p = picture(b); assert.equal(b.sides.blue.zones.length, 2); assert.ok(p.texts.includes('Castle') && p.texts.includes('Harbour')); const one = picture(real({ attacker: 'blue' })); assert.ok(one.texts.includes('Deployment zone'));
});
test('squads carry the colour of their task force, and only the chosen one is yellow', () => {
  const b = real({ attacker: 'blue' }), p = picture(b); for (const g of GROUPS) assert.ok(p.fills.includes(groupColor(g))); assert.ok(!p.strokes.includes(SELECTED)); assert.ok(!p.fills.includes(SELECTED));
  const q = b.squadsOf('blue')[0], s = picture(b, { selected: new Set([q.id]) }); assert.ok(s.strokes.filter(k => k === SELECTED).length >= 2, 'his plate and its arrow, the men have their line, see ours13'); const far = picture(b, { selected: new Set([q.id]) }, { xf: { ox: 500, oy: 300, scale: 1.2 } }); assert.ok(far.strokes.includes(SELECTED)); assert.ok(!picture(b, { groups: undefined }).fills.includes(groupColor(GROUPS[1])), 'blue when nobody says');
});
test('air defence and the command vehicle look like themselves, on the field and in a report', () => {
  assert.equal(symbolFor('aa'), 'aa'); assert.equal(symbolFor('cmdv'), 'cmdv'); for (const t in UNIT_TYPES) assert.ok(SYMBOLS[symbolFor(t)] && symbolFor(t) !== 'unknown', t); for (const t in UNIT_TYPES) if (UNIT_TYPES[t].vehicle) assert.ok(VEHICLE_SHAPE[t], `${t} has a shape of its own`);
  const b = real({ attacker: 'blue' }); b.command('blue', { type: 'begin' }); b.sides.blue.contacts.push({ id: 'c1', side: 'blue', kind: 'vehicle', airDefence: true, count: 3, x: 150, y: 90, error: 6, confidence: 1, firstSeen: 0, lastSeen: 0, visible: false, heard: false, _truth: {} }); assert.ok(picture(b).texts.some(t => t.startsWith('air defence')));
  b.airThreat = () => 'Their air defence is still working'; assert.ok(picture(b, { armedSupport: 'gunship', mouse: { sx: 600, sy: 400 } }).texts.includes('their air defence is still working')); assert.ok(!picture(b, { armedSupport: 'artillery', mouse: { sx: 600, sy: 400 } }).texts.includes('their air defence is still working'));
});

test('helicopters are drawn for both sides, whoever sees them, and glide between two steps', () => {
  const b = real({ attacker: 'blue' }); b.command('blue', { type: 'begin' }); b.step(); b.visAt = () => false; b.aircraft = [heli(), heli({ id: 'a2', side: 'blue', x: 90, until: b.time + 14 })]; const p = picture(b); assert.ok(p.texts.includes('ENEMY HELICOPTER') && p.texts.includes('HELICOPTER 14 S'));
  b.aircraft[1].hp = 30; assert.ok(picture(b, {}, { bv: p.bv }).texts.includes('HELICOPTER, HIT')); assert.ok(smokes(b.aircraft[1]) && !smokes(b.aircraft[0]));
  const s = new Skies(), a = heli({ x: 100 }); s.follow([a], true, 1, 0.1); a.x = 103; s.follow([a], true, 0.5, 0.05); assert.ok(Math.abs(s.list[0].m.x - 101.5) < 1e-9); s.follow([a], false, 1, 0.05); assert.ok(Math.abs(s.list[0].m.x - 103) < 1e-9); const high = s.shadowAt({ x: 0, y: 0, z: 24 }), low = s.shadowAt({ x: 0, y: 0, z: 2 }); assert.ok(Math.hypot(high.x, high.y) > 4 * Math.hypot(low.x, low.y), 'the shadow tells the height');
  s.follow([], true, 1, 0.1); assert.equal(s.seen.size, 0); s.dispose();
});
test('an aircraft that comes down is seen by everybody, once, and its wreck stays', () => {
  const b = real({ attacker: 'blue' }), fx = new Effects(); b.visAt = () => false; const n = []; const blast = fx.blast.bind(fx); fx.blast = e => { n.push(e.kind); blast(e); };
  fx.consume([{ t: 'air', what: 'crash', id: 'a1', side: 'red', kind: 'gunship', x: 120, y: 90, z: 0, vis: true, time: 5 }, { t: 'explosion', x: 120, y: 90, r: 6, kind: 'vehicle', vis: true, time: 5 }], b); assert.deepEqual(n, ['vehicle']); assert.ok(fx.fires.has('a1'));
  fx.consume([{ t: 'air', what: 'crash', id: 'a2', side: 'red', kind: 'gunship', x: -20, y: 90, z: 0, vis: true, time: 5 }], b); assert.equal(n.length, 1, 'outside the field only smoke');
  b.time = 5; const { bv } = picture(b), parts = [], wreck = bv.skies.wreck.bind(bv.skies); bv.skies.wreck = (ctx, xf, dpr, c) => { const k = ctx.calls.length; wreck(ctx, xf, dpr, c); parts.push([c.kind, ctx.calls.length - k]); }; b.crashes = [{ x: 60, y: 60, heading: 1, kind: 'gunship', side: 'red', time: 4 }, { x: 90, y: 60, heading: 1, kind: 'jet', side: 'blue', time: 4 }];
  picture(b, {}, { bv, n: 1 }); assert.deepEqual(parts.map(q => q[0]), ['gunship', 'jet']); assert.ok(parts.every(q => q[1] >= 2), 'only the wrecks are counted: how much of the map has been painted by now depends on the clock');
  const late = new Effects(); late.battle = b; b.time = 20; late.update(0.05); assert.ok(late.fires.size === 2, 'and still burns for who comes later');
});
test('tracers climb past an aircraft and raise no dust, a burst comes round after round', () => {
  const b = real({ attacker: 'blue' }), fx = new Effects(), shots = Array.from({ length: 5 }, () => ({ t: 'shot', weapon: 'aagun', side: 'blue', x: 50, y: 50, tx: 110, ty: 50, z1: 24, vis: true, time: 3 })); fx.consume(shots, b);
  const tracers = fx.live.filter(p => p.kind === 'tracer'); assert.equal(tracers.length, 5); assert.equal(new Set(tracers.map(p => Math.round(p.age * 1000))).size, 5); assert.ok(tracers.every(p => p.x1 > 115)); assert.ok(!fx.live.some(p => p.layer === 'ground')); assert.equal(fx.cases.length, 0);
});
test('our own barrage shows above the roofs where nobody looks, theirs does not, and the damage stays unknown', () => {
  const b = real({ attacker: 'blue' }), fx = new Effects(), hit = (o = {}) => ({ t: 'explosion', x: 150, y: 90, r: 9, kind: 'salvo', vis: false, time: 1, ...o }); fx.consume([hit(), hit({ kind: 'he', r: 8 })], b); assert.equal(fx.live.length, 0, 'nobody told us of any');
  b.sides.blue.pendingSupport = [{ kind: 'rockets', x: 150, y: 90, eta: 4 }]; fx.update(0.01); fx.update(0.01); assert.equal(fx.live.length, 0); assert.equal(fx.ours.length, 1); fx.consume([hit()], b); assert.ok(fx.live.length > 4); assert.equal(fx.marks.length, 0, 'no crater anybody could count'); const n = fx.live.length; fx.consume([hit({ x: 20, y: 20 }), hit({ kind: 'he', r: 6.5 }), hit({ kind: 'frag' })], b); assert.equal(fx.live.length, n);
  b.sides.red.pendingSupport = [{ kind: 'rockets', x: 20, y: 20, eta: 4 }]; fx.update(0.01); const k = fx.live.length; fx.consume([hit({ x: 20, y: 20 })], b); assert.equal(fx.live.length, k);
});
test('rockets come in on a rope of smoke from their own side, his only where we look', () => {
  const b = real({ attacker: 'blue' }), fx = new Effects(); fx.consume([], b); b.time = 10; const s = side => ({ kind: 'rocket', side, x: 128, y: 96, at: 10.4 }); b.visAt = () => false; b.strikes = [s('blue'), s('red')]; fx.update(0.02); let ropes = fx.live.filter(p => p.kind === 'rope'); assert.equal(ropes.length, 1); assert.ok(ropes[0].x < 60, 'from the west'); fx.update(0.02); assert.equal(fx.live.filter(p => p.kind === 'rope').length, 1, 'each of them once');
  b.visAt = () => true; b.strikes = [s('red')]; fx.update(0.02); ropes = fx.live.filter(p => p.kind === 'rope'); assert.equal(ropes.length, 2); assert.ok(ropes[1].x > 190, 'his from the east');
});
test('a battle with everything in the air draws at every zoom, by day and by night, and in the replay', () => {
  for (const hour of [12, 23]) {
    const b = real({ attacker: 'blue', works: 3, hour, seed: 5 }), fx = new Effects(), bv = new BattleView(b), o = b.objectives; b.command('blue', { type: 'support', kind: 'rockets', x: o[0].x, y: o[0].y }); b.command('blue', { type: 'begin' }); let flew = 0, k = 0;
    b.command('blue', { type: 'support', kind: 'gunship', x: o[1].x, y: o[1].y }); b.command('blue', { type: 'support', kind: 'airstrike', x: o[0].x, y: o[0].y });
    for (let i = 0; i < 300; i++) { b.step(); fx.consume(b.drainEvents(), b); fx.update(0.1); flew = Math.max(flew, b.aircraft.length); if (i % 12 === 0) { const s = [0.6, 1.6, 2.4, 4.6, 9, 24][k++ % 6]; picture(b, {}, { fx, bv, n: 1, xf: { ox: 720 - 128 * s, oy: 450 - 96 * s, scale: s } }); } }
    assert.ok(flew >= 1, 'something flew'); const c = new FakeCanvas(1440, 900).getContext('2d'); let shown = 0; for (let t = 0; t < b.time; t += 2.5) { const q = sampleReplay(b.recorder, t); shown = Math.max(shown, q.aircraft.length); bv.drawReplay(c, XF, q, { truth: true, belief: true }); assert.equal(c.stack.length, 0); } assert.ok(shown >= 1);
  }
});

// ---------- sound ----------
class Param { constructor(v = 0) { this.value = v; } setTargetAtTime(v, t, c) { assert.ok(Number.isFinite(v) && Number.isFinite(t) && c > 0); this.value = v; } cancelScheduledValues() {} }
class Node { connect(n) { return n; } disconnect() {} }
class Paper {
  constructor() { this.currentTime = 0; this.sampleRate = 8000; this.state = 'running'; this.destination = new Node(); this.started = []; } resume() { return Promise.resolve(); }
  createGain() { return Object.assign(new Node(), { gain: new Param(1) }); } createStereoPanner() { return Object.assign(new Node(), { pan: new Param() }); } createBiquadFilter() { return Object.assign(new Node(), { frequency: new Param(350), Q: new Param(1) }); }
  createDynamicsCompressor() { return Object.assign(new Node(), { threshold: new Param(), knee: new Param(), ratio: new Param(), attack: new Param(), release: new Param() }); }
  createBuffer(ch, n, sr) { const d = new Float32Array(n); return { duration: n / sr, getChannelData: () => d, copyToChannel: a => d.set(a) }; }
  createBufferSource() { const s = Object.assign(new Node(), { playbackRate: new Param(1), start: () => this.started.push(s), stop: () => { s.stopped = true; } }); return s; }
}
const cache = new Map();
function ear() {
  const a = new GameAudio({ Context: Paper, random: () => 0.5, Worker: null }); a.unlock(); if (!cache.size) while (a.queue.length) a.update(0.016); for (const [k, b] of a.buffers) cache.set(k, b); for (const [k, b] of cache) a.buffers.set(k, b); a.queue = []; a.ctx.currentTime = 100; a.ctx.started.length = 0; a.voices = []; a.lastAt.clear(); a.gunsAt = 1e9;
  a.names = () => a.ctx.started.map(s => [...a.buffers].find(([, b]) => b === s.buffer)[0].slice(0, -1)); return a;
}
const scene = (battle = {}) => ({ battle: { time: 50, phase: 'live', vehicles: [], soldiers: [], strikes: [], projectiles: [], aircraft: [], visible: { blue: new Set() }, sides: { blue: { contacts: [] } }, map: { tile: () => T.ROAD }, spec: { biome: 'temperate', kind: 'village', hour: 12 }, ...battle }, territory: { id: 't1', x: 1000, y: 800 }, camera: { x: 1000, y: 800, w: 1440, h: 900, zoom: 184 }, focused: true });
const live = (a, sc, secs, each = () => {}) => { for (let t = 0; t < secs - 1e-9; t += 0.05) { sc.battle.time += 0.05; a.ctx.currentTime += 0.05; each(); a.update(0.05, sc); } };
test('a helicopter is heard from far off, louder as it comes, from its own side, and it is silent in a pause', () => {
  const a = ear(), h = heli({ x: 292, y: 96, state: 'in' }), sc = scene({ aircraft: [h] }); live(a, sc, 0.2); const r = a.rotors.get('a1'), far = r.gain.gain.value; assert.equal(r.src.buffer, a.buffers.get('rotorRed0')); assert.ok(far > 0.05 && r.pan.pan.value > 0.4);
  live(a, sc, 4, () => { h.x -= 1.6; }); assert.ok(r.src.playbackRate.value > 1.06, 'higher while it comes nearer'); assert.ok(r.gain.gain.value > far * 1.3); const near = r.src.playbackRate.value; h.state = 'falling'; live(a, sc, 0.2); assert.ok(r.src.playbackRate.value < near * 0.75);
  sc.paused = true; a.update(0.05, sc); assert.equal(a.rotors.size, 0); sc.paused = false; h.side = 'blue'; live(a, sc, 0.1); assert.equal(a.rotors.get('a1').src.buffer, a.buffers.get('rotorBlue0')); sc.battle.aircraft = []; live(a, sc, 0.1); assert.equal(a.rotors.size, 0);
});
test('a burst into the sky is one sound, a crash is heard by everybody, rockets rush in and do not whistle', () => {
  const a = ear(), sc = scene(), sky = Array.from({ length: 5 }, () => ({ t: 'shot', weapon: 'aagun', side: 'red', x: 150, y: 96, tx: 120, ty: 96, z1: 24, vis: true, time: 50 })); a.consume(sky, sc); assert.deepEqual(a.names(), ['flak']);
  a.ctx.started.length = 0; for (const what of ['in', 'hit', 'down', 'crash', 'out']) a.consume([{ t: 'air', what, id: 'a1', side: 'red', kind: 'gunship', x: 120, y: 90, z: 20, vis: true }], sc); assert.deepEqual(a.names(), ['clank', 'fall', 'crash']);
  a.ctx.started.length = 0; a.consume([{ t: 'incoming', kind: 'rockets', side: 'red', x: 136, y: 104, eta: 4.8, vis: true }], sc); assert.deepEqual(a.names(), ['farRockets']); a.ctx.started.length = 0; sc.battle.strikes = [{ kind: 'rocket', side: 'red', x: 130, y: 96, at: sc.battle.time + 0.9 }]; live(a, sc, 0.6); assert.deepEqual(a.names().filter(n => n === 'rush' || n === 'whistle'), ['rush']);
});
test('the roar of a jet follows it, and ends when it is shot down', () => {
  const a = ear(), sc = scene({ aircraft: [heli({ id: 'j', kind: 'jet', side: 'red', state: 'in', x: 300, y: 96, tx: 130, ty: 96 })] }); a.consume([{ t: 'incoming', kind: 'airstrike', side: 'red', x: 136, y: 104, eta: 3.6, vis: true }], sc); live(a, sc, 0.4); assert.equal(a.shells.size, 1); const h = [...a.shells.values()][0]; assert.ok(h.pan.pan.value > 0.4, 'from the east, where it comes from');
  a.consume([{ t: 'air', what: 'down', id: 'j', side: 'red', kind: 'jet', x: 220, y: 96, z: 70, vis: true }], sc); live(a, sc, 0.1); assert.equal(a.shells.size, 0); assert.ok(a.names().includes('fall'));
});
test('the new sounds sit in the mix: guns like the other guns, a rotor above an engine and under the shooting', () => {
  const sr = 24000, db = v => 20 * Math.log10(v), w = 1 / (1 + 2 * Math.PI * 90 / sr), k = 1 - Math.exp(-2 * Math.PI * 1500 / sr); // the ear takes little notice of the lowest tones and much of the middle
  const loud = (name, secs) => { const d = renderSound(name, 0, sr); let x0 = 0, y = 0, l = 0; const q = d.map(x => { y = w * (y + x - x0); x0 = x; l += k * (y - l); return y + (y - l) * 0.58; }), n = Math.min(q.length, Math.round(secs * sr)); let best = 0; for (let i = 0; i + n <= q.length; i += n >> 2 || 1) { let s = 0; for (let j = i; j < i + n; j++) s += q[j] * q[j]; best = Math.max(best, s / n); } return db(Math.sqrt(best)); };
  const shot = n => loud(n, 0.06) + db(SOUNDS[n].vol), others = ['hmg', 'autocannon', 'gpmg'].map(shot), top = Math.max(...others), low = Math.min(...others); for (const n of ['aagun', 'heli_cannon', 'flak']) assert.ok(shot(n) < top + 1.5 && shot(n) > low - 1.5, `${n} ${shot(n)} against ${low} to ${top}`);
  assert.ok(shot('crash') < shot('boomBig') + 0.5 && shot('crash') > shot('boomMetal') - 5); assert.ok(shot('fall') < shot('boom') - 4); const engine = loud('engineTracked', 0.5) + db(0.23), blades = ['rotorBlue', 'rotorRed'].map(n => loud(n, 0.5) + db(0.42)); for (const v of blades) assert.ok(v > engine + 3 && v < low - 3, `${v}, engine ${engine}, guns ${low}`); assert.ok(Math.abs(blades[0] - blades[1]) < 1.5);
  assert.ok(loudnessAt(200, SOUNDS.flak.carry) > loudnessAt(200, SOUNDS.hmg.carry)); assert.ok(SUPPORT.rockets && SUPPORT.gunship);
});
