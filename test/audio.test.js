// The parts of the sound that run in Node: the rendered samples, how far they carry, the rhythm of the guns, and who may be heard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SOUND_NAMES, JET_OVER, isLoop, renderSound } from '../src/audio/synth.js';
import { GameAudio, ShotClock, SOUNDS, loudnessAt, trebleAt } from '../src/audio/audio.js';
import { WEAPONS } from '../src/data/weapons.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { T } from '../src/data/tiles.js';

const SR = 24000, db = v => 20 * Math.log10(Math.max(v, 1e-9)), made = new Map();
const wave = (name, v = 0, sr = SR) => { const key = name + v + sr; if (!made.has(key)) made.set(key, renderSound(name, v, sr)); return made.get(key); };
const rms = (d, a = 0, b = d.length) => { let s = 0; for (let i = Math.max(0, a | 0); i < Math.min(d.length, b | 0); i++) s += d[i] * d[i]; return Math.sqrt(s / Math.max(1, (b | 0) - (a | 0))); };
const loudestAt = (d, sr = SR, win = 0.02) => { let best = 0, at = 0; for (let t = 0; t * sr < d.length; t += win) { const v = rms(d, t * sr, (t + win) * sr); if (v > best) { best = v; at = t; } } return at; };
const pitch = (d, from, to, sr = SR) => { let n = 0; for (let i = Math.max(1, from * sr | 0); i < to * sr; i++) if (d[i] > 0 !== d[i - 1] > 0) n++; return n / 2 / (to - from); };
// Share of the energy below a frequency.
const below = (d, hz, sr = SR) => { const w = 2 * Math.PI * hz / sr, c = Math.cos(w), al = Math.sin(w) / 1.4142, a0 = 1 + al; let x1 = 0, x2 = 0, y1 = 0, y2 = 0, e = 0, all = 0; for (const x of d) { const y = ((1 - c) / 2 * (x + 2 * x1 + x2) + 2 * c * y1 - (1 - al) * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; e += y * y; all += x * x; } return e / all; };

// ---------- the samples ----------
test('every sound is clean, comes to its peak without clipping, and starts and ends in silence', () => {
  for (const n of SOUND_NAMES) for (let v = 0; v < (SOUNDS[n] ? SOUNDS[n].variants : 1); v++) {
    const d = wave(n, v); let peak = 0; for (const x of d) { if (!Number.isFinite(x)) assert.fail(`${n} ${v} is broken`); peak = Math.max(peak, Math.abs(x)); }
    assert.ok(peak > 0.75 && peak <= 0.96, `${n} ${v} peaks at ${peak}`); if (isLoop(n)) continue;
    assert.ok(Math.abs(d[0]) < 1e-6 && Math.abs(d.at(-1)) < 1e-6, `${n} ${v} clicks`); assert.ok(rms(d, d.length - 0.004 * SR) < 0.05, `${n} ${v} breaks off`);
  }
});
test('the same sound is the same on every machine, and the variants differ', () => {
  assert.deepEqual(renderSound('rifle', 1, 8000), renderSound('rifle', 1, 8000)); for (const n of ['carbine', 'snap', 'stepHard', 'body']) assert.notDeepEqual(wave(n, 0), wave(n, 1), n);
});
test('lengths: short things are short', () => {
  const most = { snap: 0.25, whistle: 1.5, body: 0.3, debris: 0.8, glass: 0.8, stepHard: 0.25, stepSoft: 0.3, gear: 0.3, deny: 0.3, tick: 0.1, placeTaken: 0.8, placeLost: 0.8, carbine: 0.6, rifle: 0.6 };
  for (const n in most) assert.ok(wave(n).length / SR <= most[n], n); for (const n of ['stingWon', 'stingLost']) assert.ok(wave(n).length / SR >= 1.2 && wave(n).length / SR <= 1.6, n); assert.ok(wave('jet').length / SR > JET_OVER + 2);
});
test('loops have no seam, and an engine does not swell', () => {
  for (const n of SOUND_NAMES.filter(isLoop)) { const d = wave(n); let step = 0; for (let i = 1; i < d.length; i++) step = Math.max(step, Math.abs(d[i] - d[i - 1])); assert.ok(Math.abs(d[0] - d.at(-1)) <= step, `${n} jumps where it loops`); }
  for (const n of ['engineTracked', 'engineWheeled']) { const d = wave(n), l = []; for (let t = 0; t + 0.5 <= d.length / SR; t += 0.25) l.push(db(rms(d, t * SR, (t + 0.5) * SR))); assert.ok(Math.max(...l) - Math.min(...l) < 1.6, `${n} swells by ${Math.max(...l) - Math.min(...l)} dB`); }
});
test('heavy guns and shells hit at once, and not only on big speakers', () => {
  for (const n of ['tankgun', 'autocannon', 'boomSmall', 'boom', 'boomMetal']) for (let v = 0; v < 3; v++) assert.ok(loudestAt(wave(n, v)) < 0.1, `${n} ${v} is loudest after ${loudestAt(wave(n, v))} s`);
  for (const n of ['tankgun', 'boomSmall', 'boom', 'boomBig', 'boomMetal']) assert.ok(below(wave(n), 150) < 0.62, `${n} has ${below(wave(n), 150)} below 150 Hz`);
  assert.ok(1 - below(wave('tube'), 350) > 0.1, 'a mortar launch can be heard on a laptop');
});
test('a shell whistles lower and louder, and breaks off before it lands', () => {
  const d = wave('whistle'); assert.ok(pitch(d, 0.1, 0.3) > 1400 && pitch(d, 1.2, 1.38) < 950); const up = db(rms(d, 1.2 * SR, 1.35 * SR) / rms(d, 0.1 * SR, 0.25 * SR)); assert.ok(up > 7 && up < 14, `${up} dB`);
  assert.ok(Math.abs(loudestAt(wave('jet'), SR, 0.1) - JET_OVER) < 0.35, 'the aircraft is loudest overhead');
});
test('the near miss is not the bang: far brighter, and over sooner', () => {
  const s = wave('snap'), g = wave('rifle'); assert.ok(below(s, 1500) < 0.45 && below(g, 1500) > 0.7); assert.ok(rms(s, 0.1 * SR, 0.15 * SR) < rms(s, 0, 0.005 * SR) * 0.02);
});
test('the quiet has a voice: wind that never dies, leaves in the middle, crickets up high, guns far off', () => {
  for (const n of ['wind', 'wind2']) { const d = wave(n), l = []; for (let t = 0; t + 0.5 < d.length / SR; t += 0.5) l.push(rms(d, t * SR, (t + 0.5) * SR)); assert.ok(Math.min(...l) > Math.max(...l) * 0.4, `${n} ${Math.min(...l) / Math.max(...l)}`); }
  assert.notEqual(wave('wind').length % wave('wind2').length, 0); assert.ok(below(wave('leaves'), 500) < 0.1 && below(wave('leaves'), 3000) > 0.7);
  const c = wave('crickets'); assert.ok(1 - below(c, 3000) > 0.8 && below(c, 6000) > 0.8); let still = 0; for (let t = 0; t < 8; t += 0.01) if (rms(c, t * SR, (t + 0.01) * SR) < 0.02) still++; assert.ok(still > 80, 'they pause between their chirps');
  const f = wave('farGuns'); assert.ok(below(f, 500) > 0.7 && below(f, 130) < 0.5);
});

// ---------- distance ----------
test('distance can be heard, and a tank stays a tank', () => {
  for (const n in SOUNDS) { const { carry } = SOUNDS[n]; assert.ok(Math.abs(loudnessAt(carry, carry) - 0.5) < 1e-9); let last = 2; for (const d of [0, 10, 25, 50, 100, 200, 400]) { const v = loudnessAt(d, carry); assert.ok(v < last, n); last = v; } }
  const r = d => db(loudnessAt(d, SOUNDS.rifle.carry)), t = d => db(loudnessAt(d, SOUNDS.tankgun.carry)); assert.ok(r(50) - r(100) > 3.5 && r(25) - r(200) > 10, 'a rifle across the street and one across the map'); assert.ok(t(25) - t(200) < 6);
  for (const d of [20, 60, 100, 200]) assert.ok(db(SOUNDS.tankgun.vol) + t(d) > db(SOUNDS.rifle.vol) + r(d) + 7, `at ${d} m`);
});
test('far off is dull, unseen is duller, but the weapons can still be told apart', () => {
  let last = 1e9; for (const d of [10, 40, 80, 160, 300]) { assert.ok(trebleAt(d) < last); last = trebleAt(d); assert.ok(trebleAt(d, false) <= 2600 && trebleAt(d, false) <= trebleAt(d) * 0.45 + 1e-6); } assert.ok(trebleAt(1000, false) > 600);
});

// ---------- the clock of a gun ----------
// Feeds a clock the way the simulation does: whole ticks, a frame now and then.
const burst = (clock, weapon, ticks, { x = 50.25, y = 40.5, t0 = 10, pace = 1, side = 'red' } = {}) => ticks.map(k => { const now = t0 + k * 0.1 / pace; return [now, clock.next({ weapon, side, x: typeof x === 'function' ? x(k) : x, y, time: k * 0.1 }, now, pace)]; });
const gaps = list => list.slice(1).map((v, i) => v[1] - list[i][1]);
test('a limping burst comes out even', () => {
  for (const [w, ticks] of [['carbine', [0, 2, 3, 5, 6, 8, 9]], ['hmg', [0, 2, 3, 4, 5, 7, 8, 9]], ['rifle', [0, 2, 3, 4]], ['gpmg', [0, 1, 2, 3, 4, 5, 6, 7, 8]]]) for (const x of [50.25, 71.9, 12.03, 133.33]) {
    const b = burst(new ShotClock(), w, ticks, { x }), g = gaps(b).slice(1), beat = 1 / WEAPONS[w].rof, sd = Math.sqrt(g.reduce((n, v) => n + (v - beat) ** 2, 0) / g.length); assert.ok(sd < 0.017, `${w} at ${x}: ${g.map(v => Math.round(v * 1000))}`);
    for (const [now, at] of b) assert.ok(at >= now && at - now <= 0.17, 'close to its flash');
  }
});
test('two guns do not beat as one', () => {
  const c = new ShotClock(), a = c.next({ weapon: 'rifle', side: 'red', x: 10.2, y: 20.7, time: 0 }, 5), b = c.next({ weapon: 'rifle', side: 'red', x: 11.1, y: 20.7, time: 0 }, 5), e = c.next({ weapon: 'gpmg', side: 'red', x: 10.2, y: 20.7, time: 0 }, 5);
  assert.notEqual(a, b); assert.equal(c.guns.length, 3); assert.ok([a, b, e].every(t => t >= 5.03 && t <= 5.1)); const starts = new Set(); for (let i = 0; i < 40; i++) starts.add(Math.round(c.next({ weapon: 'carbine', side: 'blue', x: 20 + i * 3.17, y: 30 + i * 1.3, time: 1 }, 6) * 200)); assert.ok(starts.size > 9, 'spread over the tick');
});
test('a gun that moves keeps its rhythm, one that rested starts afresh, and at double speed nothing piles up', () => {
  const c = new ShotClock(); burst(c, 'gpmg', [0, 1, 2, 3, 4, 5], { x: k => 50 + k * 0.7 }); assert.equal(c.guns.length, 1);
  const late = c.next({ weapon: 'gpmg', side: 'red', x: 53.5, y: 40.5, time: 2 }, 12); assert.ok(late >= 12.03 && late <= 12.1);
  for (const pace of [2, 4]) for (const [now, at] of burst(new ShotClock(), 'gpmg', Array.from({ length: 30 }, (_, i) => i), { pace })) assert.ok(at === null || at - now <= 0.17, `${at - now} s behind at ${pace}x`);
  assert.equal(new ShotClock().next({ weapon: 'gpmg', side: 'red', x: 1, y: 1 }, 3) > 3, true, 'the record of a battle has no clock time');
});

// ---------- the mix, on a context made of paper ----------
class Param { constructor(v = 0) { this.value = v; this.log = []; } setTargetAtTime(v, t, c) { assert.ok(Number.isFinite(v) && Number.isFinite(t) && c > 0); this.value = v; this.log.push([v, t]); } cancelScheduledValues() {} }
class Node { constructor() { this.to = []; } connect(n) { this.to.push(n); return n; } disconnect() { this.to = []; } }
class Paper {
  constructor() { this.currentTime = 0; this.sampleRate = 8000; this.state = 'running'; this.destination = new Node(); this.started = []; }
  resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); }
  createGain() { return Object.assign(new Node(), { gain: new Param(1) }); } createStereoPanner() { return Object.assign(new Node(), { pan: new Param() }); } createBiquadFilter() { return Object.assign(new Node(), { frequency: new Param(350), Q: new Param(1) }); }
  createDynamicsCompressor() { return Object.assign(new Node(), { threshold: new Param(), knee: new Param(), ratio: new Param(), attack: new Param(), release: new Param() }); }
  createBuffer(ch, n, sr) { const d = new Float32Array(n); return { duration: n / sr, getChannelData: () => d, copyToChannel: a => d.set(a) }; }
  createBufferSource() { const s = Object.assign(new Node(), { playbackRate: new Param(1), start: (t, off = 0) => { s.at = t ?? 0; s.offset = off; this.started.push(s); }, stop: t => { s.stopAt = t; } }); return s; }
}
const cache = new Map(); // rendering once is enough for all of these tests
const make = (opts = {}) => {
  const a = new GameAudio({ Context: Paper, random: () => 0.5, Worker: null, ...opts }); a.unlock();
  if (a.queue.length) { if (!cache.size) while (a.queue.length) a.update(0.016); for (const [k, b] of a.buffers) cache.set(k, b); for (const [k, b] of cache) a.buffers.set(k, b); a.queue = []; }
  a.ctx.currentTime = 100; a.ctx.started.length = 0; a.voices = []; a.lastAt.clear(); a.gunsAt = 1e9;
  a.names = () => a.ctx.started.map(s => [...a.buffers].find(([, b]) => b === s.buffer)[0].slice(0, -1)); a.reset = () => { a.ctx.started.length = 0; }; return a;
};
// zoom 320 is 8 px a metre, 960 is as close as it gets
const scene = (zoom = 320, battle = {}, over = {}) => ({ battle: { time: 50, phase: 'live', vehicles: [], soldiers: [], strikes: [], projectiles: [], visible: { blue: new Set() }, sides: { blue: { contacts: [] } }, map: { tile: () => T.ROAD }, spec: { biome: 'temperate', kind: 'village', hour: 12 }, ...battle }, territory: { id: 't1', x: 1000, y: 800 }, camera: { x: 1000, y: 800, w: 1440, h: 900, zoom }, focused: true, ...over });
const live = (a, sc, secs, each = () => {}) => { for (let t = 0; t < secs - 1e-9; t += 0.05) { sc.battle.time += 0.05; a.ctx.currentTime += 0.05; each(); a.update(0.05, sc); } };

test('volume is squared, mute wins, and both can be set before the first click', () => {
  const a = new GameAudio({ Context: Paper, Worker: null }); a.setVolume(0.5); a.unlock(); assert.ok(Math.abs(a.master.gain.value - 0.85 * 0.25) < 1e-9); a.setVolume(1); assert.equal(a.master.gain.value, 0.85); a.setMuted(true); a.setVolume(0.7); assert.equal(a.master.gain.value, 0); a.setMuted(false); assert.ok(a.master.gain.value > 0.41); a.setVolume('x'); assert.equal(a.master.gain.value, 0);
  assert.equal(a.squash.channelCount, 2); assert.equal(a.squash.channelCountMode, 'explicit');
});
test('good news, bad news and a refusal each have a sound, and the fight steps back for them', () => {
  const a = make(), sc = scene(), hear = ev => { a.reset(); a.ctx.currentTime += 5; a.voices = []; a.duck.gain.log.length = 0; a.consume(ev, sc); return a.names(); };
  assert.deepEqual(hear([{ t: 'objective', id: 'o', owner: 'blue' }]), ['placeTaken']); assert.deepEqual(hear([{ t: 'objective', id: 'o', owner: 'red' }]), ['placeLost']); assert.ok(a.duck.gain.log.length >= 2);
  sc.battle.objectives = [{ id: 'o', progress: 0 }]; assert.deepEqual(hear([{ t: 'objective', id: 'o', owner: null }]), ['order'], 'they are losing it'); sc.battle.objectives[0].progress = -0.02; assert.deepEqual(hear([{ t: 'objective', id: 'o', owner: null }]), ['alert'], 'we are');
  assert.deepEqual(hear([{ t: 'objective', id: 'o', owner: 'red' }, { t: 'over', result: { winner: 'red' } }]), ['stingLost']); assert.deepEqual(hear([{ t: 'over', result: { winner: 'blue' } }]), ['stingWon']);
  a.reset(); a.ctx.currentTime += 5; for (const n of ['deny', 'tick', 'select', 'order', 'go', 'alert']) a.ui(n); assert.deepEqual(a.names(), ['deny', 'tick', 'select', 'order', 'go', 'alert']); a.reset(); a.ctx.currentTime += 5; a.sting('won'); a.sting('lost'); assert.deepEqual(a.names(), ['stingWon', 'stingLost']);
  hear([{ t: 'radio', side: 'blue', tone: 'bad', text: 'x' }]); const [[low], [back, when]] = a.duck.gain.log; assert.ok(Math.abs(db(low) + 5) < 0.1 && back === 1 && Math.abs(when - a.ctx.currentTime - 0.3) < 1e-6);
});
test('bad news does not wait for small talk to end', () => {
  const a = make(), sc = scene(), say = (tone, after) => { a.ctx.currentTime += after; a.consume([{ t: 'radio', side: 'blue', tone, text: 'x' }], sc); }; say('info', 1); say('info', 0.3); say('bad', 0.1); say('contact', 0.1); assert.deepEqual(a.names(), ['radioInfo', 'radioBad']);
});
test('the replay is heard, more softly', () => {
  const ev = () => [{ t: 'shot', x: 120, y: 96, tx: 130, ty: 90, weapon: 'gpmg', side: 'red', vis: true }, { t: 'explosion', x: 128, y: 96, r: 7, kind: 'he', vis: true }], a = make(), b = make(), of = q => q.voices.map(v => v.g.gain.value);
  a.consume(ev(), scene()); b.consume(ev(), scene(320, {}, { replay: true })); assert.equal(b.voices.length, 2); of(b).forEach((v, i) => assert.ok(Math.abs(db(v / of(a)[i]) + 6) < 0.3)); assert.equal(b.scene, null, 'the battle in the record is not the one that is running');
});
test('an engine out of sight comes from the report, never from the vehicle', () => {
  const secret = (o, keys) => new Proxy(o, { get: (t, k) => { assert.ok(!keys.includes(k), `read ${String(k)} of something hidden`); return t[k]; } });
  const c = { id: 'c1', kind: 'tank', x: 160, y: 96, visible: false, heard: true, lastSeen: 50 }, sc = scene(320, { vehicles: [secret({ id: 'v9', side: 'red', type: 'tank', x: 100, y: 96, state: 'ok', speed: 6 }, ['x', 'y', 'speed', 'state', 'type'])], sides: { blue: { contacts: [secret(c, ['_truth'])] } } }), a = make();
  live(a, sc, 1); assert.equal(a.engines.size, 0); assert.equal(a.rumours.size, 1); const h = a.rumours.get('c1'); assert.equal(h.src.buffer, a.buffers.get('engineTracked0')); assert.ok(h.pan.pan.value > 0.1, 'to the right, where the report says'); assert.ok(h.filter.frequency.value >= 400 && h.filter.frequency.value <= 700); const loud = h.gain.gain.value; assert.ok(loud > 0);
  live(a, sc, 4); assert.ok(h.gain.gain.value < loud * 0.7); live(a, sc, 4); assert.equal(a.rumours.size, 0, 'it dies away'); c.lastSeen = sc.battle.time; live(a, sc, 0.1); assert.equal(a.rumours.size, 1); c.visible = true; live(a, sc, 0.1); assert.equal(a.rumours.size, 0);
  sc.battle.visible.blue.add('v8'); sc.battle.vehicles = [{ id: 'v8', side: 'red', type: 'technical', x: 150, y: 96, state: 'ok', speed: 6 }]; c.visible = false; c.lastSeen = sc.battle.time; live(a, sc, 0.1); assert.equal(a.engines.size, 1); assert.equal(a.rumours.size, 0, 'whoever is in sight there explains the noise');
});
test('shells whistle before they land, two at most, and not from the exact spot', () => {
  const a = make(), at = [], real = a.hear; a.hear = (x, y, s) => { at.push([x, y]); return real.call(a, x, y, s); }; const land = 53, sc = scene(320, { strikes: [{ kind: 'he', side: 'red', x: 131, y: 97, at: land }, { kind: 'he', side: 'red', x: 140, y: 99, at: land + 0.2 }, { kind: 'he', side: 'red', x: 150, y: 99, at: land + 0.4 }, { kind: 'smoke', side: 'blue', x: 128, y: 96, at: land }] });
  live(a, sc, 1.4); assert.equal(a.shells.size, 0); let most = 0; live(a, sc, 1.6, () => { most = Math.max(most, a.shells.size); }); assert.ok(most === 2, `${most}`); assert.ok(at.every(([x, y]) => (x - 16) % 32 === 0 && (y - 16) % 32 === 0));
  const s = a.ctx.started.find(q => q.buffer === a.buffers.get('whistle0')), left = s.buffer.duration - s.offset; assert.ok(Math.abs(s.at + left - (100 + land - 50 - 0.04)) < 0.06, 'it stops just before the ground');
  sc.battle.strikes = []; live(a, sc, 0.1); assert.equal(a.shells.size, 0); sc.battle.projectiles = [{ weapon: 'mortar', side: 'blue', tx: 128, ty: 96, t: 1.5, time: 2.2 }, { weapon: 'rpg', side: 'red', tx: 128, ty: 96, t: 0.5, time: 0.7 }]; live(a, sc, 0.1); assert.equal(a.shells.size, 1); sc.paused = true; a.update(0.05, sc); assert.equal(a.shells.size, 0, 'silent while the game is paused');
});
test('an aircraft is heard from the first warning on', () => {
  const a = make(), sc = scene(); a.consume([{ t: 'incoming', kind: 'airstrike', side: 'red', x: 136, y: 104, eta: 4.8, vis: true }], sc); live(a, sc, 0.6); assert.equal(a.shells.size, 1); sc.battle.strikes = [{ kind: 'bomb', side: 'red', x: 134, y: 100, at: 54.8 }]; live(a, sc, 1); assert.equal(a.names().filter(n => n === 'jet').length, 1, 'one aircraft for one bomb');
  const b = make(); b.consume([{ t: 'incoming', kind: 'artillery', side: 'red', x: 136, y: 104, eta: 4.8, vis: true }], sc); assert.deepEqual(b.names(), ['farGuns']);
});
test('rounds that pass close to our men snap, wherever the gun is, and nothing is given away', () => {
  const man = { id: 'm', side: 'blue', state: 'ok', x: 128, y: 98 }, sc = scene(320, { soldiers: [man, { id: 'r', side: 'red', state: 'ok', x: 60, y: 96 }] }), fire = (o, s = sc) => { const a = make(); a.consume([{ t: 'shot', weapon: 'rifle', side: 'red', x: 60, y: 96, tx: 131, ty: 98, vis: false, ...o }], s); return a.names(); };
  assert.deepEqual(fire({ felt: true, dir: 0.2 }), ['rifle', 'snap']); assert.deepEqual(fire({ vis: true, tx: 160 }), ['rifle', 'snap']); assert.deepEqual(fire({}), ['rifle'], 'it landed where nobody of us looks'); assert.deepEqual(fire({ felt: true, dir: 0, tx: 128, ty: 130 }), ['rifle'], 'too far off');
  assert.deepEqual(fire({ felt: true, dir: 0, weapon: 'smg' }), ['smg'], 'too slow to crack'); assert.deepEqual(fire({ vis: true, side: 'blue' }), ['rifle']); assert.deepEqual(fire({ vis: true }, { ...sc, replay: true }), ['rifle']);
  const a = make(), at = [], real = a.hear; a.hear = (x, y, s) => { at.push([x, y]); return real.call(a, x, y, s); }; a.consume([{ t: 'shot', weapon: 'rifle', side: 'red', x: 60, y: 96, tx: 131, ty: 98, vis: false, felt: true, dir: 0.2 }], sc); assert.deepEqual(at, [[48, 112], [128, 98]]);
});
test('a man who is hit and a wall that breaks are heard, if they are seen', () => {
  const a = make(), tile = { v: T.BREACH }, sc = scene(320, { map: { tile: () => tile.v } }); a.consume([{ t: 'casualty', side: 'blue', x: 128, y: 96, vis: true }, { t: 'casualty', side: 'red', x: 128, y: 96, vis: false }, { t: 'tile', x: 120, y: 90, vis: false }, { t: 'tile', x: 120, y: 90, vis: true }], sc); assert.deepEqual(a.names(), ['body', 'glass']);
  tile.v = T.RUBBLE; a.reset(); for (let i = 0; i < 40; i++) { a.ctx.currentTime += 0.05; a.consume([{ t: 'tile', x: 120, y: 90, vis: true }, { t: 'tile', x: 121, y: 90, vis: true }], sc); } assert.ok(a.ctx.started.length > 3 && a.ctx.started.length <= 13, `${a.ctx.started.length} in two seconds`);
});
test('boots are heard up close, ours only, and never while the game stands still', () => {
  const men = (side = 'blue', o = {}) => Array.from({ length: 5 }, (_, i) => ({ id: side + i, side, state: 'ok', moving: true, stance: 'stand', x: 124 + i * 2, y: 96, ...o })), steps = (zoom, soldiers, over = {}) => { let n = 7; const a = make({ random: () => (n = (n * 16807) % 2147483647) / 2147483647 }), sc = scene(zoom, { soldiers }); Object.assign(sc, over); live(a, sc, 3); return a.names().filter(n => /step|crawl/.test(n)); };
  const near = steps(960, men()); assert.ok(near.length > 15 && near.length < 45, `${near.length} steps`); assert.ok(near.every(n => n === 'stepHard')); assert.equal(steps(180, men()).length, 0); assert.equal(steps(960, men('red')).length, 0); assert.equal(steps(960, men('blue', { moving: false })).length, 0); assert.equal(steps(960, men(), { paused: true }).length, 0);
  assert.ok(steps(960, men('blue', { stance: 'prone' })).every(n => n === 'crawl')); assert.ok(steps(960, men('blue', { running: true })).length > near.length);
});
test('at night there are crickets, until somebody shoots', () => {
  const night = make(), sc = scene(320, { spec: { biome: 'temperate', kind: 'farmland', hour: 23 } }); live(night, sc, 0.2); assert.ok(night.loops.get('cricketsL').gain.gain.value > 0.01); night.consume([{ t: 'shot', x: 120, y: 90, tx: 130, ty: 90, weapon: 'rifle', side: 'blue', vis: true }], sc); live(night, sc, 0.1); assert.equal(night.loops.get('cricketsL').gain.gain.value, 0); live(night, sc, 30); assert.ok(night.loops.get('cricketsL').gain.gain.value > 0.01);
  const noon = make(); live(noon, scene(), 0.2); assert.ok(!noon.loops.has('cricketsL') && noon.loops.has('leaves')); const map = make(); map.gunsAt = 0; map.update(0.05, { battle: null, camera: { x: 1000, y: 800, w: 1440, h: 900, zoom: 0.4 }, territory: null, world: { time: 23, territories: [{ id: 'a', x: 1200, y: 800, battleId: 'b' }] } });
  assert.ok(!map.loops.has('leaves') && map.loops.has('wind')); assert.ok(map.names().includes('farGuns')); assert.ok(map.gunsAt > 107 && map.gunsAt <= 120);
});

// ---------- the worker ----------
class Busy { constructor(url, opts) { Busy.last = this; assert.ok(String(url).endsWith('/src/audio/worker.js')); assert.equal(opts.type, 'module'); this.sent = []; } postMessage(m) { this.sent.push(m); } terminate() { this.gone = true; } work(n) { const { list, rate } = this.sent[0]; for (const [name, variant] of list.splice(0, n)) this.onmessage({ data: { name, variant, data: renderSound(name, variant, rate) } }); } }
test('a worker makes the sounds, and the main thread none of them', () => {
  const a = new GameAudio({ Context: Paper, Worker: Busy, random: () => 0.5 }); a.unlock(); const w = Busy.last; assert.equal(a.queue.length, 0); assert.ok(['tick', 'select', 'order', 'go'].every(n => a.ready(n)), 'the first click is heard at once'); assert.ok(!w.sent[0].list.some(([n]) => n === 'tick'));
  const names = new Set(w.sent[0].list.map(([n]) => n)); for (const n of SOUND_NAMES) assert.ok(names.has(n) || a.ready(n), n); a.ctx.currentTime = 1; assert.equal(a.play('tankgun'), false, 'not there yet'); assert.equal(a.play('deny', { bus: a.desk }), true); w.work(1e9); assert.equal(a.play('tankgun'), true); assert.ok(w.gone && !a.worker);
});
test('without a worker that works, the main thread takes over', () => {
  const broken = new GameAudio({ Context: Paper, Worker: class { constructor() { throw new Error('no workers here'); } } }); broken.unlock(); assert.ok(broken.queue.length > 40); assert.ok(!broken.failed);
  const a = new GameAudio({ Context: Paper, Worker: Busy }); a.unlock(); Busy.last.work(5); Busy.last.onerror({}); assert.ok(a.queue.length > 40 && !a.queue.some(([n, v]) => a.buffers.has(n + v)));
  const mute = new GameAudio({ Context: Paper, Worker: Busy }); mute.unlock(); for (let i = 0; i < 45; i++) mute.update(0.1); assert.equal(mute.queue.length, 0); mute.worker.work(1); for (let i = 0; i < 45; i++) mute.update(0.1); assert.ok(mute.worker); for (let i = 0; i < 10; i++) mute.update(0.1); assert.ok(!mute.worker && mute.buffers.size > 4, 'it was silent for too long');
  assert.match(readFileSync(new URL('../src/audio/worker.js', import.meta.url), 'utf8'), /postMessage\(\{ name, variant, data \}, \[data\.buffer\]\)/);
});
test('every weapon makes a sound or is known to make none', () => {
  const quiet = new Set(['charge', 'frag', 'smokeg']); for (const w in WEAPONS) { const a = make(); a.consume([{ t: WEAPONS[w].kind === 'bullet' ? 'shot' : 'launch', weapon: w, side: 'blue', x: 128, y: 96, tx: 150, ty: 96, vis: true }], scene()); assert.equal(a.ctx.started.length, quiet.has(w) ? 0 : 1, w); } assert.ok(UNIT_TYPES.tank);
});
