// Twenty-five batteries on one place: the picture rolls and does not jump, there is room for the smoke, craters come in batches, the sound swells, and the map shows how many they are.
import test from 'node:test';
import assert from 'node:assert/strict';

class FakeCanvas { constructor(w = 1, h = 1) { this.width = w; this.height = h; } getContext() { return (this.ctx ||= fakeContext(this)); } }
function fakeContext(canvas) {
  const state = { globalAlpha: 1 }, stack = [], calls = [], own = { canvas, calls, stack, save() { stack.push({ ...state }); }, restore() { assert.ok(stack.length); Object.assign(state, stack.pop()); }, getTransform: () => ({ a: 1 }),
    measureText: s => ({ width: s.length * 7 }), createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }), createRadialGradient: () => ({ addColorStop() {} }) };
  return new Proxy(own, { get: (o, k) => (k in o ? o[k] : k in state ? state[k] : typeof k === 'symbol' ? undefined : (...a) => { for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${k} ${a}`); calls.push([k, a, { ...state }]); }), set: (o, k, v) => { state[k] = v; return true; }, has: () => true });
}
globalThis.OffscreenCanvas = FakeCanvas; let calm = false; globalThis.matchMedia = () => ({ get matches() { return calm; } });
const { Effects, marksOf } = await import('../src/render/effects.js');
const { ForceLayer } = await import('../src/render/forceLayer.js');
const { GameAudio } = await import('../src/audio/audio.js');

const MAP = { w: 400, h: 400, inside: () => true, tile: () => 0, buildingAt: () => -1, smoke: null, biome: 'temperate' }, XF = s => ({ ox: 720 - 200 * s, oy: 450 - 200 * s, scale: s });
// n howitzer batteries (ten shells in nine seconds) and r rocket batteries (24 rockets in six), always at the same places
function shells(n, r) {
  let seed = 9; const q = () => (seed = (seed * 16807) % 2147483647) / 2147483647, g = () => q() + q() + q() - 1.5, out = [];
  for (let i = 0; i < 10 * n; i++) out.push({ t: 'explosion', kind: 'he', r: 7.6, x: 200 + g() * 30, y: 200 + g() * 30, vis: true, at: i / n * 0.9 }); for (let i = 0; i < 24 * r; i++) out.push({ t: 'explosion', kind: 'salvo', r: 9, x: 200 + g() * 60, y: 200 + g() * 60, vis: true, at: 1 + i / r / 4 }); return out.sort((a, b) => a.at - b.at);
}
function fire(n, r, { scale = 6, held = false, secs = 10, each = () => {} } = {}) {
  const fx = new Effects(), b = { time: 0, map: MAP, vehicles: [], projectiles: [], sides: { blue: {}, red: {} } }, c = new FakeCanvas(1440, 900).getContext(), list = shells(n, r), way = []; fx.consume([], b); for (const l of ['ground', 'air', 'glow']) fx.draw(c, XF(scale), l);
  for (let k = 0; k < secs * 60; k++) { b.time += 1 / 60; const ev = []; while (list.length && list[0].at <= b.time) ev.push({ ...list.shift(), time: b.time }); fx.consume(ev, b); fx.update(1 / 60); c.calls.length = 0; for (const l of ['ground', 'air', 'glow']) fx.draw(c, XF(scale), l); way.push(fx.sway(held)); each(fx, c, b.time); }
  assert.equal(c.stack.length, 0); return { fx, b, c, way };
}
const far = way => Math.max(...way.map(p => Math.hypot(p.x, p.y))), fastest = way => Math.max(...way.slice(1).map((p, i) => Math.hypot(p.x - way[i].x, p.y - way[i].y)));

test('the picture rolls slowly under twenty-five batteries, never far and never in jumps', () => {
  const all = fire(15, 10).way, one = fire(1, 0).way; assert.ok(far(all) > 3 && far(all) < 8, `${far(all)} px`); assert.ok(far(one) > 0.4 && far(one) < 4, `one battery ${far(one)} px`);
  assert.ok(fastest(all) < 1.8 && fastest(all.slice(120)) < 0.9, `${fastest(all)} and ${fastest(all.slice(120))} px from one frame to the next`); let turns = 0; const mid = all.slice(180, 480); for (let i = 1; i < mid.length; i++) if (mid[i].y * mid[i - 1].y < 0) turns++; assert.ok(turns < 24, `${turns} times through the middle in five seconds`);
});
test('less while you have squads in your hand, nothing at all for who wants no movement, and it ends by itself', () => {
  assert.ok(far(fire(15, 10, { held: true }).way.slice(60)) < far(fire(15, 10).way.slice(60)) * 0.6); calm = true; assert.equal(far(fire(15, 10, { secs: 4 }).way), 0); calm = false;
  const { fx } = fire(15, 10); for (let i = 0; i < 900; i++) fx.update(1 / 60); assert.deepEqual(fx.sway(), { x: 0, y: 0 }); fx.roar = 1; fx.shake = 2; fx.clear(); const p = fx.sway(); assert.ok(p.x === 0 && p.y === 0);
});
test('there is room for the smoke: a barrage makes more of it than one battery, from fewer pieces for each shell', () => {
  const haze = f => f.fx.live.filter(p => p.haze).length; let most = 0, thick = 0; const all = fire(15, 10, { secs: 6, each: f => { most = Math.max(most, f.live.length); thick = Math.max(thick, f.live.filter(p => p.haze).length); } }), one = fire(1, 0, { secs: 6 }); assert.ok(most < 1300, `${most} particles`); assert.ok(thick >= 40 && haze(one) > 5, `${thick} clouds`);
  assert.ok(all.fx.live.filter(p => p.kind === 'puff').length > one.fx.live.filter(p => p.kind === 'puff').length * 2); assert.ok(all.fx.room < 0.4 && one.fx.room > 0.9); assert.ok(all.fx.fires.size <= 10, 'a few small fires, not a hundred');
  for (const k in all.fx.kinds) { const n = all.fx.live.filter(p => p.sort === k).length; assert.equal(all.fx.kinds[k], n, k); }
});
test('thick smoke is painted on a sheet of half the size and laid over the picture once', () => {
  let sheets = 0, frames = 0; fire(15, 10, { scale: 12, secs: 6, each: (f, c, t) => { if (t < 3) return; frames++; const n = c.calls.filter(q => q[0] === 'drawImage' && q[1][0] === (f.soft && f.soft.cv)).length; assert.ok(n <= 1); sheets += n; if (n) assert.equal(f.soft.cv.width, 720); } }); assert.ok(sheets > frames * 0.9, `${sheets} of ${frames}`);
  const quiet = fire(1, 0, { scale: 3, secs: 2 }).fx; assert.ok(!quiet.soft || !quiet.soft.on);
});
test('craters come in batches under a barrage, at once when there are few, and none is lost', () => {
  let coats = 0, marks = 0; const list = shells(15, 10), want = list.reduce((n, e) => n + marksOf(e, MAP, 0).length, 0), all = fire(15, 10, { each: f => { if (f.marks.length) { coats++; marks += f.marks.length; f.marks.length = 0; } } }); all.fx.update(0); marks += all.fx.marks.length;
  assert.ok(coats < 45, `${coats} coats of paint in ten seconds`); assert.equal(marks, want); const fx = new Effects(); fx.consume([{ t: 'explosion', kind: 'he', r: 7.6, x: 10, y: 10, vis: true, time: 1 }], all.b); assert.equal(fx.marks.length, 2, 'the ring of a howitzer shell and its hole');
});

// ---------- the sound ----------
class Param { constructor(v = 0) { this.value = v; } setTargetAtTime(v) { this.value = v; } cancelScheduledValues() {} }
class Node { connect(n) { return n; } disconnect() {} }
class Paper {
  constructor() { this.currentTime = 0; this.sampleRate = 8000; this.state = 'running'; this.destination = new Node(); this.started = []; } createGain() { return Object.assign(new Node(), { gain: new Param(1) }); } createStereoPanner() { return Object.assign(new Node(), { pan: new Param() }); } createBiquadFilter() { return Object.assign(new Node(), { frequency: new Param(), Q: new Param() }); }
  createDynamicsCompressor() { return Object.assign(new Node(), { threshold: new Param(), knee: new Param(), ratio: new Param(), attack: new Param(), release: new Param() }); } createBuffer(c, n, sr) { const d = new Float32Array(n); return { duration: n / sr, getChannelData: () => d, copyToChannel: a => d.set(a) }; }
  createBufferSource() { return Object.assign(new Node(), { playbackRate: new Param(1), start: () => { this.started.push(this); }, stop() {} }); }
}
function listen(n, r) {
  const a = new GameAudio({ Context: Paper, random: () => 0.5, Worker: null }); a.unlock(); while (a.queue.length) a.update(0.016); a.ctx.currentTime = 100; a.voices = []; a.gunsAt = 1e9; const heard = [], play = a.play.bind(a); a.play = (name, o) => { const ok = play(name, o); if (ok) heard.push(name); return ok; };
  const sc = { battle: { time: 0, phase: 'live', vehicles: [], soldiers: [], strikes: [], projectiles: [], visible: { blue: new Set() }, sides: { blue: { contacts: [] } }, map: MAP, spec: {} }, territory: { id: 't', x: 1000, y: 800 }, camera: { x: 1000, y: 800, zoom: 240, w: 1440, h: 900 }, focused: true }, list = shells(n, r), roll = []; let most = 0;
  for (let k = 0; k < 14 * 30; k++) { sc.battle.time += 1 / 30; a.ctx.currentTime += 1 / 30; const ev = []; while (list.length && list[0].at <= sc.battle.time) ev.push(list.shift()); a.consume(ev, sc); a.update(1 / 30, sc); most = Math.max(most, a.voices.filter(v => v.end > a.ctx.currentTime).length); const h = a.loops.get('thunder'); roll.push(h ? h.gain.gain.value : 0); }
  return { a, heard, most, roll };
}
test('one battery is ten bangs, twenty-five are thunder that swells and dies away with the near ones standing out', () => {
  const one = listen(1, 0), all = listen(15, 10); assert.equal(one.heard.filter(n => n === 'boomBig').length, 10, 'every shell of a single battery, with the voice of a howitzer'); assert.equal(Math.max(...one.roll), 0);
  const booms = all.heard.filter(n => n.startsWith('boom')).length; assert.ok(booms > 15 && booms < 90, `${booms} of 390 on their own`); assert.ok(Math.max(...all.roll) > 0.4 && Math.max(...all.roll) <= 0.65); assert.ok(all.roll[15] < all.roll[90] && all.roll.at(-1) < 0.05, 'it swells and it ends'); assert.ok(all.most <= 12, `${all.most} voices`);
});

// ---------- the map ----------
test('on the world map more guns are more shells and more smoke, up to a limit', () => {
  const count = (guns, rockets, own = true) => { const c = new FakeCanvas(1440, 900).getContext(), l = new ForceLayer(), T = [{ id: 'a', x: 200, y: 400 }, { id: 'b', x: 900, y: 420 }]; l.S = 1; l.base = 1; l.shelling(c, { id: 'h1', side: own ? 'blue' : 'red', territoryId: 'b', from: own ? ['a'] : [], guns, rockets, left: 1, total: 2 }, { territories: T }, x => x, y => y, 12.3, { w: 1440, h: 900 }); return { shells: c.calls.filter(q => q[0] === 'ellipse').length, puffs: c.calls.filter(q => q[0] === 'arc').length }; };
  const one = count(1, 0), all = count(25, 10), more = count(90, 40), his = count(25, 10, false); assert.ok(one.shells <= 3 && one.puffs === 7); assert.ok(all.shells >= 9 && all.puffs >= 26 + 5, JSON.stringify(all)); assert.ok(more.shells + more.puffs <= 60); assert.ok(his.shells >= 8 && his.shells <= 9);
});
test('a battle on the map has the colour of its tab, and one that waits says so in words only under the mouse', () => {
  const T = { id: 'a', name: 'Alderdam', x: 300, y: 300 }, world = { territories: [T], battles: [{ territoryId: 'a', attacker: 'blue', since: 0 }], time: 0 };
  const show = (view, hover = null) => { const c = new FakeCanvas(1440, 900).getContext(), l = new ForceLayer(), i = { kind: 'battle', x: 300, y: 300, territory: T, box: { x0: 285, y0: 285, x1: 315, y1: 315 } }; l.S = 1; l.base = 1; l.battle(c, i, world, view, 0, hover); return { star: c.calls.find(q => q[0] === 'fill')[2].fillStyle, text: c.calls.filter(q => q[0] === 'fillText').map(q => q[1][0]), box: i.box }; };
  const b = { spec: { territoryId: 'a' }, phase: 'deploy', objectives: [] }, on = { kind: 'battle', id: 'a' }, state = (s, o = {}) => ({ battles: [b], fightState: { a: s }, planLeft: {}, ...o });
  const all = ['plan', 'fight', 'led', 'won', 'lost'].map(s => show(state(s)).star); assert.equal(new Set(all).size, 5, all.join()); assert.equal(show({ battles: [b] }).star, all[0], 'it knows a plan when the game says nothing'); assert.equal(show({}).star, all[1]);
  const quiet = show(state('plan')); assert.deepEqual(quiet.text, []); assert.equal(quiet.box.y1, 315); assert.deepEqual(show(state('plan'), on).text, ['Waiting for your plan']);
  assert.deepEqual(show(state('plan', { planLeft: { a: 43.4 } })).text, ['0:44']); assert.deepEqual(show(state('plan', { planLeft: { a: 43.4 } }), on).text, ['Your plan, 0:44 left']); assert.deepEqual(show(state('led')).text, ['Your lieutenant plans']);
});

// ---------- small arms ----------
const field = (o = {}) => ({ time: 5, map: MAP, vehicles: [], projectiles: [], visible: { blue: new Set() }, sides: { blue: { contacts: [] }, red: {} }, soldier: () => null, vehicle: () => null, ...o });
test('a tracer is a short dash from the muzzle to where it lands, and never a line across the field', () => {
  const fx = new Effects(), b = field(), c = new FakeCanvas(1440, 900).getContext(); let lines = 0, last = 0; for (let i = 0; i < 4; i++) fx.consume([{ t: 'shot', x: 150, y: 200, tx: 250, ty: 200, weapon: 'hmg', side: 'blue', vis: true, time: 5 }], b);
  for (let k = 0; k < 30; k++) { fx.update(0.01); c.calls.length = 0; for (const p of fx.live) if (p.kind === 'tracer') fx.drawTracer(c, p, XF(6), 1); const at = c.calls.filter(q => q[0] === 'moveTo' || q[0] === 'lineTo').map(q => q[1][0]); if (!at.length) continue; lines++; const from = Math.min(...at), to = Math.max(...at); assert.ok(to - from <= 16.5 * 6, `${to - from} px long`); assert.ok(to >= last - 1e-6, 'it flies on'); last = to; }
  assert.ok(lines > 15); assert.ok(last > 720 + 45 * 6, 'all the way');
});
test('fire from somebody unseen is a small flash, at the report our people gave if there is one', () => {
  const shot = { t: 'shot', x: 270, y: 200, tx: 190, ty: 200, weapon: 'gpmg', side: 'red', vis: false, felt: true, dir: Math.PI + 0.22 }, hint = b => { const fx = new Effects(); fx.consume([shot], b); const h = fx.live.find(p => p.kind === 'hint'); return h && { x: h.x, y: h.y, fx }; }, told = c => ({ blue: { contacts: [c] }, red: {} });
  const bare = hint(field()), off = Math.hypot(bare.x - 270, bare.y - 200); assert.ok(off > 12 && off < 25, `${off} m`); const c = new FakeCanvas(1440, 900).getContext(); bare.fx.draw(c, XF(9), 'glow'); assert.ok(c.calls.filter(q => q[0] === 'drawImage').every(q => q[1][3] <= 28), 'no larger than a man');
  assert.deepEqual((({ x, y }) => [x, y])(hint(field({ sides: told({ x: 275, y: 190, heard: false }) }))), [275, 190]); for (const c of [{ x: 275, y: 190, heard: true }, { x: 275, y: 190, visible: true }, { x: 330, y: 260 }]) assert.equal(Math.round(hint(field({ sides: told(c) })).x), Math.round(bare.x));
  const man = { side: 'red', x: 272, y: 201 }, sees = q => field({ visible: { blue: new Set(['r1']) }, soldier: () => q }); assert.equal(hint(sees(man)), undefined, 'the man in sight is the message'); assert.ok(hint(sees({ ...man, x: 290 })));
});
test('rockets nobody saw come down leave their holes for the first one who looks', () => {
  let open = false; const b = field({ visAt: () => open, time: 1 }), fx = new Effects(); b.sides.blue.pendingSupport = [{ kind: 'rockets', x: 200, y: 200, eta: 0 }]; fx.consume([], b); fx.update(0.1);
  const run = () => { let n = 0; for (let i = 0; i < 12; i++) { b.time += 0.1; fx.update(0.1); n += fx.marks.length; fx.marks.length = 0; } return n; }; fx.consume(Array.from({ length: 30 }, (_, i) => ({ t: 'explosion', kind: 'salvo', r: 9, x: 180 + i, y: 200, vis: false, time: 1 })), b);
  assert.equal(run(), 0, 'nobody knows yet'); fx.clear(); open = true; fx.uncover(); assert.ok(fx.fresh.length > 0 && fx.fresh.length < 30, 'not all in one frame'); assert.equal(run(), 30); assert.equal(run(), 0, 'once'); fx.consume(Array.from({ length: 900 }, () => ({ t: 'explosion', kind: 'salvo', r: 9, x: 200, y: 200, vis: false, time: 1 })), b); assert.ok(fx.under.length <= 300);
});
