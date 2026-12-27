// Plays the battle. Sounds are rendered once into buffers (see synth.js) and then played through a short
// chain per voice: low-pass for distance and walls, gain, stereo position, shared compressor.
//
// The listener floats above the middle of the screen, higher as you zoom out. So the mix follows the camera:
// crisp rifles and boots over one street, a dull rumble over a region, a rare thud over the world.
//
// field -> compressor -> duck -> master   the fighting. It steps back for a moment when the radio speaks
// air   ------------------------> master   wind, leaves, insects and the war beyond the horizon
// desk  ------------------------> master   radio and interface
import { M_PER_WU, MAP_W, MAP_H } from '../core/constants.js';
import { clamp, hyp, lerp, smooth } from '../core/math.js';
import { WEAPONS } from '../data/weapons.js';
import { UNIT_TYPES } from '../data/units.js';
import { T } from '../data/tiles.js';
import { SOUND_NAMES, JET_OVER, renderSound } from './synth.js';
import { fillingNow, isTruck } from '../render/supplies.js';

const MAX_VOICES = 30, SPEED_OF_SOUND = 343, MAX_ENGINES = 3, MAX_RUMOURS = 2, MAX_SHELLS = 2, MAX_FEET = 6, MAX_ROTORS = 2, ROTOR_VOL = 0.42;
const THUNDER = 0.62, SPARE = 0.3, SHELL = 7;   // loudness of the roll under many batteries, seconds between two shells that are still heard on their own in it, and the radius from which a blast is a howitzer shell
const FAR = 1100;          // metres from the listener beyond which only heavy thuds carry
const VARIANTS = 3, LEVEL = 0.85, FIELD = 0.62;
const UNSEEN_CELL = 32;    // metres: a hidden sound comes from the middle of a fixed square, never from the exact spot
const coarse = v => (Math.floor(v / UNSEEN_CELL) + 0.5) * UNSEEN_CELL;
const PATIENCE = 5;        // seconds without a sound from the worker before the main thread does it itself

// vol: loudness. gap: shortest time between two of the same. max: how many may sound together, older ones make way.
// carry: metres at which it has dropped to half. prio: who wins when all voices are taken.
const snd = (vol, gap, max, carry, prio = 2) => ({ vol, gap, max, carry, prio, variants: VARIANTS });
export const SOUNDS = {
  carbine: snd(0.62, 0.02, 6, 62), rifle: snd(0.52, 0.02, 6, 65), smg: snd(0.6, 0.02, 4, 42), shotgun: snd(0.6, 0.12, 2, 65, 3),
  lmg: snd(0.62, 0.02, 5, 75), gpmg: snd(0.55, 0.02, 5, 85, 3), hmg: snd(0.52, 0.03, 4, 105, 4),
  dmr: snd(0.58, 0.05, 2, 85, 3), sniper: snd(0.68, 0.08, 2, 115, 5), autocannon: snd(0.58, 0.05, 3, 120, 4), tankgun: snd(1.35, 0.2, 2, 200, 8),
  aagun: snd(0.52, 0.03, 4, 115, 4), flak: snd(0.62, 0.4, 2, 170, 6), heli_cannon: snd(0.56, 0.03, 4, 130, 5), clank: snd(0.42, 0.2, 2, 95, 2), fall: snd(0.62, 0.6, 1, 210, 7), crash: snd(1.35, 0.4, 2, 185, 9),
  rocket: snd(0.6, 0.15, 2, 110, 5), missile: snd(0.5, 0.2, 2, 110, 5), tube: snd(0.75, 0.12, 3, 110, 4), hiss: snd(0.2, 0.4, 2, 45, 1),
  boomSmall: snd(0.8, 0.07, 4, 85, 6), boom: snd(1, 0.08, 4, 125, 7), boomBig: snd(1.45, 0.12, 4, 190, 9), boomMetal: snd(1.2, 0.2, 2, 125, 8),
  impact: snd(0.4, 0.07, 3, 40, 0), ricochet: snd(0.32, 0.22, 2, 50, 1), thud: snd(0.24, 0.7, 2, 1, 3),
  snap: snd(0.8, 0.045, 4, 70, 5), body: snd(1.5, 0.12, 2, 60, 3), debris: snd(0.4, 0.17, 2, 45, 0), glass: snd(0.24, 0.17, 2, 45, 0),
  fill: snd(0.2, 0.55, 2, 42, 1), cookoff: snd(0.5, 0.6, 2, 100, 4),
  stepHard: snd(0.13, 0.03, 4, 28, 0), stepSoft: snd(0.07, 0.03, 4, 28, 0), crawl: snd(0.07, 0.1, 3, 28, 0), gear: snd(0.045, 0.1, 2, 28, 0),
};
const DESK = { vol: 1, gap: 0, max: 3, prio: 10, variants: 1 }, AIR = { farGuns: VARIANTS, farRockets: 2, barrage: 2 };
const SHOT = { charge: null, frag: null, smokeg: null, mortar: 'tube', smokeshell: 'tube', rpg: 'rocket', atgm: 'missile', heli_rocket: 'rocket', rocket_heavy: 'rocket' };
const BOOM = { frag: 'boomSmall', rocket: 'boom', he: 'boom', charge: 'boom', bomb: 'boomBig', vehicle: 'boomMetal', salvo: 'boom' };
const FASTER_THAN_SOUND = new Set(['carbine', 'rifle', 'lmg', 'gpmg', 'hmg', 'dmr', 'sniper', 'aagun', 'heli_cannon']);
// sound, loudness, seconds until the next one may speak, and rank: bad news is not kept waiting by small talk.
const RADIO = { info: ['radioInfo', 0.09, 0.7, 0], contact: ['radioContact', 0.16, 0.5, 1], warn: ['radioWarn', 0.16, 0.5, 2], bad: ['radioBad', 0.2, 0.35, 3], good: ['radioGood', 0.13, 0.5, 1] };
const UI_VOL = { tick: 0.07, select: 0.08, order: 0.1, deny: 0.13, go: 0.13, alert: 0.15, landed: 0.11, shelling: 0.24, placeTaken: 0.14, placeLost: 0.16, siren: 0.17, missile: 0.12, boom: 0.2, boomBig: 0.3 };
const UI_ALIAS = { hover: 'tick', click: 'tick', open: 'select', close: 'tick', error: 'deny', warn: 'deny', bad: 'alert', taken: 'placeTaken', lost: 'placeLost' };
const gunsIn = e => Math.max(1, e.n || 1);                                     // how many batteries are behind one call
const HARD = new Set([T.ROAD, T.PAVEMENT, T.FLOOR, T.CONCRETE, T.BRIDGE, T.RUBBLE, T.BREACH, T.DOOR]), GREEN = new Set([T.GRASS, T.BUSH, T.DIRT, T.TREE]);

// ---------- how far does it carry ----------
export const loudnessAt = (d, carry) => 1 / (1 + Math.pow(d / carry, 1.3));
// How much of the treble survives distance, and walls when we cannot see where it comes from. Still enough to know the weapon.
export const trebleAt = (d, seen = true) => { const cut = 15000 * Math.exp(-d / 60) + 1500; return seen ? cut : Math.min(cut * 0.45, 2600); };

// The simulation fires in steps of a tenth of a second, so all guns would beat together and a burst would limp.
// Every gun gets a clock of its own: the first round a moment after the flash, the others in the rhythm of the weapon.
const TRIGGER = 0.26, LATE = 0.16;
export class ShotClock {
  constructor() { this.guns = []; }
  // When this round should sound, or null when it came too soon after the last one to be heard on its own. pace: battle seconds per second.
  next({ weapon, side, x, y, time }, now, pace = 1) {
    const beat = 1 / ((WEAPONS[weapon] || WEAPONS.rifle).rof * pace); let g = null, near = 1.5;
    this.guns = this.guns.filter(k => now - k.seen < 1);
    for (const k of this.guns) {
      if (k.weapon !== weapon || k.side !== side) continue; const d = hyp(k.x - x, k.y - y);
      if (d < 0.01 || (d < near && k.time !== time)) { g = k; near = d; if (d < 0.01) break; } // he may walk while he shoots, but two men are two guns
    }
    if (!g || (now - g.seen) * pace >= TRIGGER) {
      const phase = (((x * 7.3 + y * 13.7) % 1) + 1) % 1, at = now + 0.03 + phase * 0.07;
      if (g) Object.assign(g, { x, y, time, seen: now, at: Math.max(at, g.at + beat) }); else this.guns.push(g = { weapon, side, x, y, time, seen: now, at });
      return g.at;
    }
    const at = Math.min(Math.max(now, g.at + beat), now + LATE); Object.assign(g, { x, y, time, seen: now });
    if (at - g.at < Math.min(0.045, beat * 0.6)) return null;
    return (g.at = at);
  }
}

export class GameAudio {
  constructor({ Context = globalThis.AudioContext || globalThis.webkitAudioContext, Worker = globalThis.Worker, random = Math.random } = {}) {
    this.Context = Context; this.Worker = Worker; this.random = random; this.ctx = null; this.muted = false; this.volume = 1; this.failed = false;
    this.buffers = new Map(); this.queue = []; this.worker = null; this.voices = []; this.lastAt = new Map(); this.clock = new ShotClock();
    this.engines = new Map();   // vehicle id -> { battle, src, filter, gain, pan }
    this.rotors = new Map();    // helicopters: aircraft id -> the same
    this.rumours = new Map();   // the same for vehicles we only believe in: contact id -> ...
    this.shells = new Map();    // things on their way down -> { src, gain, pan }
    this.jets = [];             // { battle, at, x, y, way }
    this.feet = new Map();      // soldier id -> when his next step is due
    this.loops = new Map();     // wind and the like
    this.scene = null; this.camera = null; this.world = null; this.here = null; this.paused = false; this.busy = 0; this.said = { at: -9, rank: 0 }; this.nerves = { v: 0, at: 0 };
    this.pyres = [];            // trucks that burn with their load: { battle, x, y, until, next }
    this.din = 0; this.boomAt = -9; // how many shells came down in the last second or so, by how loud they are here
    this.fillAt = 0; this.timed = null; this.stalled = 0; this.lastTime = -1; this.pace = 1; this.noiseAt = -99; this.gunsAt = 0;
  }

  // Browsers only allow sound after the first click or key press. Interrupted is what Safari says when something else took the loudspeaker.
  unlock() {
    if (this.failed) return;
    try {
      if (!this.ctx) this.start();
      if (this.ctx && (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') && this.ctx.resume) { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    } catch { this.failed = true; this.ctx = null; }
  }
  start() {
    if (!this.Context) { this.failed = true; return; }
    const ctx = this.ctx = new this.Context(), bus = (v, to) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
    this.master = bus(this.level, ctx.destination); this.duck = bus(1, this.master);
    this.squash = ctx.createDynamicsCompressor(); this.squash.connect(this.duck);
    // Two channels always: Firefox starts the compressor afresh when a mono sound is joined by a stereo one, and swallows the first shot.
    this.squash.channelCount = 2; this.squash.channelCountMode = 'explicit';
    const set = (k, v) => { if (this.squash[k]) this.squash[k].value = v; };
    set('threshold', -12); set('knee', 10); set('ratio', 3); set('attack', 0.002); set('release', 0.22); // it catches the peaks and leaves a tank gun louder than a rifle
    this.field = bus(FIELD, this.squash); this.desk = bus(1, this.master); this.air = bus(1, this.master);
    for (const n of ['tick', 'select', 'order', 'go']) this.buffer(n, 0); // the click that starts all this should be heard at once
    this.gunsAt = ctx.currentTime + 6; this.render();
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', () => { const c = this.ctx; if (!c || !c.suspend) return; const p = document.hidden ? c.suspend() : c.resume(); if (p && p.catch) p.catch(() => {}); });
    }
  }
  get level() { return this.muted ? 0 : LEVEL * this.volume * this.volume; }
  setMuted(on) { this.muted = !!on; this.setLevel(); }
  setVolume(v) { this.volume = clamp(Number(v) || 0, 0, 1); this.setLevel(); }
  setLevel() { if (this.ctx) this.master.gain.setTargetAtTime(this.level, this.ctx.currentTime, 0.03); }

  // ---------- making the sounds ----------
  // A worker renders them all, so the opening zoom never stutters. Without one, update() does a little of it every frame.
  render() {
    const list = []; for (let v = 0; v < VARIANTS; v++) for (const n of SOUND_NAMES) if ((v === 0 || v < (SOUNDS[n] ? SOUNDS[n].variants : AIR[n] || 1)) && !this.buffers.has(n + v)) list.push([n, v]);
    this.renderHere = () => { if (this.worker) this.worker.terminate(); this.worker = null; this.queue = list.filter(([n, v]) => !this.buffers.has(n + v)); };
    if (!this.Worker) { this.renderHere(); return; }
    try {
      const w = this.worker = new this.Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); let left = list.length; this.waited = 0;
      w.onmessage = ({ data: d }) => { this.waited = 0; this.store(d.name + d.variant, d.data); if (--left === 0) { w.terminate(); this.worker = null; } };
      w.onerror = w.onmessageerror = e => { if (e && e.preventDefault) e.preventDefault(); if (this.worker === w) this.renderHere(); };
      w.postMessage({ list, rate: this.ctx.sampleRate });
    } catch { this.renderHere(); }
  }
  store(key, data) {
    if (this.buffers.has(key)) return this.buffers.get(key);
    const b = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate); if (b.copyToChannel) b.copyToChannel(data, 0); else b.getChannelData(0).set(data);
    this.buffers.set(key, b); return b;
  }
  buffer(name, variant) { return this.buffers.get(name + variant) || this.store(name + variant, renderSound(name, variant, this.ctx.sampleRate)); }
  ready(name) { return this.buffers.has(name + '0'); }

  // ---------- one voice ----------
  // at: the moment it belongs to, when that is known. Returns false when the sound was left out, because too much is playing already.
  play(name, { gain = 1, pan = 0, cut = 20000, delay = 0, rate = 1, bus = this.field, at = null } = {}) {
    if (!this.ctx || this.muted || this.ctx.state === 'closed') return false;
    const s = SOUNDS[name] || DESK, now = this.ctx.currentTime, vol = gain * s.vol;
    if (vol < 0.004 || (!this.ready(name) && (s !== DESK || AIR[name]))) return false; // the small sounds of the desk can be made on the spot
    let slot = at;
    if (slot === null) {
      slot = Math.max(now, (this.lastAt.get(name) ?? -9) + s.gap * (0.92 + this.random() * 0.16));
      if (slot - now > (s.gap < 0.15 ? 0.13 : 0)) return false;
    }
    const start = Math.max(now, slot + delay); this.voices = this.voices.filter(v => v.end > now);
    const same = this.voices.filter(v => v.name === name).sort((a, b) => a.at - b.at);
    if (at !== null && same.some(v => Math.abs(v.at - start) < s.gap && v.vol * 1.5 >= vol)) return false; // two at the same moment are one to the ear
    if (same.length >= s.max) {
      // The oldest of its kind is only a tail by now, unless it was much nearer than this one.
      if (vol < same[0].vol * 0.4) return false;
      this.cut(same[0], start);
    }
    if (this.voices.length >= MAX_VOICES) {
      // Take over the least important voice, the quietest one among equals.
      let weak = null; for (const v of this.voices) if (!weak || v.prio < weak.prio || (v.prio === weak.prio && v.vol < weak.vol)) weak = v;
      if (weak.prio > s.prio || (weak.prio === s.prio && weak.vol >= vol)) return false;
      this.cut(weak, now);
    }
    if (at === null) this.lastAt.set(name, slot);
    const ctx = this.ctx, src = ctx.createBufferSource(), g = ctx.createGain(), kinds = AIR[name] || s.variants;
    let variant = 0; if (kinds > 1) { variant = Math.min(kinds - 1, Math.floor(this.random() * kinds)); if (!this.buffers.has(name + variant)) variant = 0; }
    src.buffer = this.buffer(name, variant); src.playbackRate.value = rate * (kinds > 1 ? 0.95 + this.random() * 0.1 : 1); g.gain.value = vol * (kinds > 1 ? 0.85 + this.random() * 0.3 : 1);
    let node = src; const nodes = [src, g];
    if (cut < 15000) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cut; f.Q.value = 0.4; node.connect(f); node = f; nodes.push(f); }
    node.connect(g); node = g;
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p); node = p; nodes.push(p); }
    node.connect(bus); src.start(start);
    const voice = { name, prio: s.prio, vol, src, g, at: start, end: start + src.buffer.duration / src.playbackRate.value };
    src.onended = () => { voice.end = 0; for (const n of nodes) n.disconnect(); };
    this.voices.push(voice); return true;
  }
  cut(voice, at) {
    this.voices.splice(this.voices.indexOf(voice), 1);
    try { voice.g.gain.setTargetAtTime(0, at, 0.016); voice.src.stop(at + 0.09); } catch { /* it had already finished */ }
  }
  // A sound that runs on and is steered every frame: engines, shells, wind.
  hold(name, { loop = true, offset = 0, bus = this.field } = {}) {
    const { ctx } = this, h = { src: ctx.createBufferSource(), filter: ctx.createBiquadFilter(), gain: ctx.createGain(), pan: ctx.createStereoPanner ? ctx.createStereoPanner() : null };
    h.src.buffer = this.buffer(name, 0); h.src.loop = loop; h.filter.type = 'lowpass'; h.filter.frequency.value = 18000; h.gain.gain.value = 0;
    h.src.connect(h.filter); h.filter.connect(h.gain); if (h.pan) { h.gain.connect(h.pan); h.pan.connect(bus); } else h.gain.connect(bus);
    h.src.onended = () => { for (const n of [h.src, h.filter, h.gain, h.pan]) if (n) n.disconnect(); };
    h.src.start(ctx.currentTime, offset); return h;
  }
  release(h, soft = 0.12) { const now = this.ctx.currentTime; h.gain.gain.setTargetAtTime(0, now, soft); try { h.src.stop(now + soft * 6); } catch { /* already stopped */ } }
  // The fighting steps back for whoever is speaking.
  dip(db, hold) {
    const g = this.duck.gain, now = this.ctx.currentTime; if (g.cancelScheduledValues) g.cancelScheduledValues(now);
    g.setTargetAtTime(Math.pow(10, -db / 20), now, 0.007); g.setTargetAtTime(1, now + hold, 0.07);
  }

  // ---------- where is it ----------
  // The size of the field comes from the battle itself. Without a map it is the smallest one.
  hear(x, y, { camera, territory, battle }) {
    const map = (battle && battle.map) || {}, wx = territory.x + (x - (map.w || MAP_W) / 2) / M_PER_WU, wy = territory.y + (y - (map.h || MAP_H) / 2) / M_PER_WU, dx = (wx - camera.x) * M_PER_WU, dy = (wy - camera.y) * M_PER_WU;
    const view = (camera.w / camera.zoom) * M_PER_WU, height = view * 0.3, side = Math.hypot(dx, dy), k = (dx / view) * 2; // k: 1 at the edge of the screen
    return { side, d: Math.hypot(side, height), view, pan: (0.92 * k) / Math.hypot(1, k), wu: side / M_PER_WU };
  }
  spot(name, p, vis, loud = 1) {
    const seen = vis !== false;
    return { gain: loudnessAt(p.d, SOUNDS[name].carry) * loud * (seen ? 1 : 0.75), pan: p.pan, cut: trebleAt(p.d, seen), delay: Math.min(1.2, Math.max(0, p.side - 60) / SPEED_OF_SOUND) };
  }
  // Heard from another territory or from high above the map: only the ground shaking.
  thud(p, big, scene, loud = 1) {
    const reach = scene.focused ? 1 : 1 / (1 + Math.pow(p.wu / 500, 2)), wide = clamp(p.view / 60000, 0, 1);
    this.play('thud', { gain: reach * (big ? 1 : 0.55) * (0.75 - wide * 0.35) * loud, pan: p.pan, cut: big ? 450 : 350, rate: big ? 0.85 : 1.05 });
  }

  // ---------- what happened ----------
  // replay: the record of a battle that is over. Everything in it is true, and it is played more softly.
  consume(events, scene) {
    if (!this.ctx || !scene || !scene.camera || !scene.territory) return;
    const { replay } = scene, over = events.some(e => e.t === 'over'), calls = { blue: 0, red: 0, eta: 0 };
    this.camera = scene.camera; if (!replay && (scene.focused || !this.scene || this.scene.battle.phase !== 'live')) this.scene = scene;
    if (this.muted) return;
    const now = this.ctx.currentTime; this.busy = this.voices.length / MAX_VOICES;
    const base = (replay ? 0.5 : 1) * Math.pow(this.tempo, -0.33), crowd = base * (1 - 0.45 * this.busy); // a full street gets a little quieter per weapon, not louder overall, and so does a fast clock
    for (const e of events) {
      if (e.t === 'radio') { if (e.side === 'blue' && (scene.focused || e.tone === 'bad')) this.squelch(e.tone, scene.focused ? 1 : 0.6); continue; }
      if (e.t === 'over') { const won = !!e.result && e.result.winner === 'blue'; if (scene.focused) this.sting(won ? 'won' : 'lost'); else this.ui(won ? 'taken' : 'lost', 0.6); continue; }
      if (e.t === 'objective') { if (scene.focused && !over) this.ui(e.owner === 'blue' ? 'taken' : e.owner === 'red' ? 'lost' : this.gaining(e.id, scene.battle) ? 'order' : 'alert'); continue; }
      // Guns that fire together are one sound. Ours are heard when they are called, his when the first shells are on their way.
      if (e.t === 'support') { if (e.side === 'blue' && (e.kind === 'artillery' || e.kind === 'smoke')) calls.blue += gunsIn(e); continue; }
      if (e.t === 'incoming') { if (!scene.focused) continue; if (e.side === 'red' && (e.kind === 'artillery' || !e.kind)) { calls.red += gunsIn(e); calls.eta = e.eta || 0; } else this.warn(e, scene); continue; }
      if (e.t === 'air') { this.flier(e, scene, base); continue; }
      if (e.x === undefined) continue;
      // Otherwise a player could move the camera until the shots sit in the middle, and find a hidden sniper by ear.
      const hid = e.vis === false, p = this.hear(hid ? coarse(e.x) : e.x, hid ? coarse(e.y) : e.y, scene), far = p.d > FAR;
      const loud = e.t === 'shot' || e.t === 'launch' || e.t === 'explosion'; if (loud && p.side < 150 && p.d < FAR) this.noiseAt = now;
      if (e.t === 'explosion') {
        const name = this.boom(e); if (far) this.thud(p, name !== 'boomSmall', scene, base); else this.burst(name, e, p, base, now);
      } else if (far) {
        if (loud && e.weapon === 'tankgun') this.thud(p, true, scene, base);
      } else if (loud) this.shot(e, p, crowd, scene);
      else if (hid) { if (e.t === 'smoke') this.play('hiss', this.spot('hiss', p, false)); }
      else if (e.t === 'impact') { if (this.random() < 0.45) this.play('impact', this.spot('impact', p, true)); }
      else if (e.t === 'ricochet') this.play('ricochet', this.spot('ricochet', p, true));
      else if (e.t === 'smoke') this.play('hiss', this.spot('hiss', p, true));
      else if (e.t === 'casualty') this.play('body', this.spot('body', p, true));
      else if (e.t === 'tile') this.crumble(e, p, scene.battle.map);
      else if (e.t === 'wreck' && isTruck(scene.battle.vehicle && scene.battle.vehicle(e.vehicleId)) && !replay) this.pyres.push({ battle: scene.battle, x: e.x, y: e.y, until: scene.battle.time + 26, next: scene.battle.time + 0.7 });
    }
    if (scene.focused && !replay) { this.guns(calls.blue, true); this.guns(calls.red, false); }
  }
  // Batteries that open fire, ours behind us and his beyond the houses. From three guns on the horizon rolls.
  guns(n, own) {
    if (!n) return; const pan = (this.random() - 0.5) * (n > 1 ? 0.6 : 1.2), many = n > 1 && this.ready('barrage');
    if (many) { if (this.play('barrage', { gain: (own ? 0.15 : 0.19) * Math.min(1.5, 0.75 + n * 0.125), pan, cut: own ? 1500 : 1100, rate: 1 - Math.min(0.12, n * 0.015), bus: this.air })) this.dip(own ? 1.5 : 3, 0.8); }
    else this.play('farGuns', { gain: own ? 0.075 : 0.1, pan, cut: 900, bus: this.air });
  }
  // A place nobody holds for the moment: is it slipping away from them, or from us?
  gaining(id, battle) { const o = (battle.objectives || []).find(q => q.id === id); return !!o && o.progress > -0.001; }
  boom(e) {
    if (e.kind === 'he') return e.r < 3 ? 'boomSmall' : e.r >= SHELL ? 'boomBig' : 'boom'; // autocannon, artillery, mortar
    return BOOM[e.kind] || 'boom';
  }
  // One shell is a bang. A hundred in a few seconds are not a hundred bangs but thunder: it swells under them (see stepThunder), and out of it you hear the near ones, one by one.
  burst(name, e, p, base, now) {
    const heavy = name === 'boomBig' || e.kind === 'salvo', full = smooth(3, 22, this.din); this.din += (e.kind === 'bomb' ? 3 : e.kind === 'salvo' ? 0.5 : heavy ? 1 : 0.15) * loudnessAt(p.d, 190) * base;
    if (heavy && e.kind !== 'bomb') { if (now - this.boomAt < SPARE * full * (p.side < 40 ? 0.5 : 1) * (0.7 + 0.6 * this.random())) return; this.boomAt = now; }
    this.play(name, this.spot(name, p, e.vis, base * (e.kind === 'salvo' ? 0.8 : 1) * (1 - 0.4 * full)));
  }
  stepThunder(dt) { this.din *= Math.exp(-dt / 1.4); if (this.din < 0.01) this.din = 0; this.blow('thunder', 'thunder', this.muted ? 0 : THUNDER * smooth(2.5, 26, this.din), 0, 1, this.field, 0.45); }
  shot(e, p, crowd, scene) {
    if (e.weapon === 'aagun' && e.z1) { this.play('flak', this.spot('flak', p, e.vis, crowd)); return; } // a whole burst into the sky at once
    const name = e.weapon in SHOT ? SHOT[e.weapon] : SOUNDS[e.weapon] ? e.weapon : WEAPONS[e.weapon] && WEAPONS[e.weapon].kind === 'bullet' ? 'rifle' : null; if (!name) return;
    const at = this.clock.next(e, this.ctx.currentTime, this.tempo); if (at === null) return;
    this.play(name, { ...this.spot(name, p, e.vis, crowd), at }); if (!scene.replay) this.passing(e, at, scene);
  }
  // A round that goes by close to one of our men snaps like a whip beside him, before and apart from the bang of the gun.
  // Of a round out of nowhere only the last metres are known, and its direction only roughly: the same as what is drawn.
  passing(e, at, scene) {
    const men = scene.battle.soldiers, hid = e.vis === false; if (e.side !== 'red' || !men || e.tx === undefined || !FASTER_THAN_SOUND.has(e.weapon) || (hid && !e.felt)) return;
    const a = hid ? e.dir ?? 0 : Math.atan2(e.ty - e.y, e.tx - e.x), ux = Math.cos(a), uy = Math.sin(a), back = hid ? 24 : Math.max(0, hyp(e.tx - e.x, e.ty - e.y) - 8); let who = null, near = 4;
    for (const m of men) {
      if (m.side !== 'blue' || m.crew || m.state === 'dead' || m.state === 'gone') continue;
      const rx = m.x - e.tx, ry = m.y - e.ty, along = clamp(-(rx * ux + ry * uy), 0, back), d = hyp(rx + ux * along, ry + uy * along); if (d < near) { near = d; who = m; }
    }
    if (!who) return;
    // The first ones make you jump. Under steady fire they become a crackle behind everything else.
    const now = this.ctx.currentTime, used = this.nerves.v * Math.exp((this.nerves.at - now) / 1.5), p = this.hear(who.x, who.y, scene);
    if (this.play('snap', { ...this.spot('snap', p, true, (1.15 - 0.15 * near) / (1 + 0.22 * used)), cut: Math.min(20000, trebleAt(p.d) * 2.5), delay: 0, at })) this.nerves = { v: used + 1, at: now };
  }
  crumble(e, p, map) {
    const t = map && map.tile ? map.tile(e.x, e.y) : T.RUBBLE;
    if (t === T.BREACH && this.random() < 0.6) this.play('glass', this.spot('glass', p, true)); else this.play('debris', { ...this.spot('debris', p, true, GREEN.has(t) ? 0.5 : 1), rate: GREEN.has(t) ? 1.5 : 1 });
  }
  // The first sign that something big is on its way, for whoever knows the sound: guns far off, or an aircraft.
  warn(e, scene) {
    if (e.kind === 'airstrike') this.jets.push({ battle: scene.battle, at: scene.battle.time + (e.eta || 0), x: e.x, y: e.y, way: this.random() < 0.5 ? -1 : 1 });
    else if (e.kind === 'rockets') this.play('farRockets', { gain: 0.15, pan: (this.random() - 0.5) * 1.2, cut: 1500, bus: this.air });
    else this.play('farGuns', { gain: 0.1, pan: (this.random() - 0.5) * 1.2, cut: 900, bus: this.air });
  }
  // Aircraft that are hit, go down and hit the ground. Everybody hears that, and it is never a secret where it was.
  flier(e, scene, base) {
    const p = this.hear(e.x, e.y, scene); if (p.d > FAR) { if (e.what === 'crash') this.thud(p, true, scene, base); return; }
    if (e.what === 'hit') this.play('clank', this.spot('clank', p, true, base));
    else if (e.what === 'down') { this.play('fall', this.spot('fall', p, true, base)); if (e.kind === 'jet') this.jets = this.jets.filter(j => j.battle !== scene.battle || hyp(j.x - e.x, j.y - e.y) > 260); } // its own roar ends there
    else if (e.what === 'crash') { this.noiseAt = this.ctx.currentTime; this.play('crash', this.spot('crash', p, true, base)); }
  }
  squelch(tone, loud = 1) {
    const [name, gain, gap, rank] = RADIO[tone] || RADIO.info, now = this.ctx.currentTime, since = now - this.said.at;
    if (since < gap && !(rank > this.said.rank && since > 0.08)) return;
    if (this.play(name, { gain: gain * loud, bus: this.desk })) { this.said = { at: now, rank }; this.dip(5, 0.3); }
  }
  ui(name, loud = 1) {
    const n = UI_VOL[name] ? name : UI_ALIAS[name] || 'tick'; if (!this.ctx) return;
    if (this.play(n, { gain: UI_VOL[n] * loud, bus: this.desk }) && UI_VOL[n] > 0.12) this.dip(4, 0.25);
  }
  // The end of a battle, or of the war.
  sting(kind) { if (this.ctx && this.play(kind === 'won' ? 'stingWon' : 'stingLost', { gain: 0.26, bus: this.desk })) this.dip(8, 1.1); }

  // ---------- every frame ----------
  // scene: { battle, camera, territory, world, paused, replay }, with battle null when none is on the screen.
  update(dt, scene = null) {
    if (!this.ctx) return;
    if (this.worker && (this.waited += Math.min(dt, 0.1)) > PATIENCE) this.renderHere();
    if (this.queue.length) { const t0 = performance.now(); while (this.queue.length && performance.now() - t0 < 4) { const [n, v] = this.queue.shift(); this.buffer(n, v); } } // 4 ms a frame
    if (scene) {
      const { battle, camera, territory } = scene; this.camera = camera || this.camera; this.world = scene.world || null; this.here = territory || null; this.paused = !!scene.paused;
      this.scene = battle && territory && camera ? { battle, camera, territory, focused: true } : null;
    }
    // Right on top of a fight everything is near. A little back then, or the radio and the tank gun have nowhere left to go.
    this.field.gain.setTargetAtTime(FIELD * lerp(0.76, 1, smooth(60, 300, this.view)), this.ctx.currentTime, 0.3);
    if (!this.scene) this.jets.length = 0;
    this.stepPace(dt); this.stepThunder(dt); this.stepAir(); this.stepEngines(); this.stepRotors(); this.stepShells(); this.stepFeet(); this.stepTrucks();
  }
  // How many seconds of battle pass in one of yours. No time passing means the game is paused, or this battle has been left behind.
  stepPace(dt) {
    const b = this.scene && this.scene.battle; if (!b) { this.timed = null; this.pace = 1; return; }
    if (b !== this.timed) { this.timed = b; this.pace = 1; this.stalled = 0; this.lastTime = b.time; this.feet.clear(); return; }
    const step = b.time - this.lastTime; this.lastTime = b.time; this.stalled = step > 0 ? 0 : this.stalled + dt;
    if (dt > 0 && this.stalled < 0.4) this.pace += (clamp(step / dt, 0, 8) - this.pace) * (1 - Math.exp(-dt / 0.5));
  }
  get tempo() { for (const n of [1, 2, 4]) if (Math.abs(this.pace / n - 1) < 0.25) return n; return clamp(this.pace, 0.5, 8); }
  get running() { return !!this.scene && this.scene.battle.phase === 'live' && this.stalled < 0.4 && !this.paused; }
  get view() { const c = this.camera; return c ? (c.w / c.zoom) * M_PER_WU : 1e6; }

  // Wind, leaves, insects at night, and now and then the guns of somebody else's battle.
  stepAir() {
    const { ctx } = this, now = ctx.currentTime, low = this.view < 1500, spec = this.scene && this.scene.battle.spec, at = spec || (low && this.here) || {};
    const biome = at.biome || 'temperate', town = { urban: 0.15, industrial: 0.25, airfield: 0.6 }[at.kind] ?? 1, hour = spec ? spec.hour ?? 12 : this.world ? this.world.time % 24 : 12;
    const night = Math.max(smooth(20, 21.5, hour), 1 - smooth(4, 5.5, hour)), calm = smooth(14, 26, now - this.noiseAt); // insects need a while to trust the silence again
    const green = low ? town * ({ arid: 0.35, boreal: 0.8 }[biome] ?? 1) : 0, song = low ? night * calm * town * ({ arid: 0.8, boreal: 0.3 }[biome] ?? 1) : 0;
    const blow = low ? 0.05 : 0.026;
    this.blow('wind', 'wind', blow, -0.55); this.blow('wind2', 'wind2', blow, 0.55); this.blow('leaves', 'leaves', 0.03 * green, 0.15);
    this.blow('cricketsL', 'crickets', 0.02 * song, -0.5); this.blow('cricketsR', 'crickets', 0.015 * song, 0.6, 0.94);
    this.blow('whisper', 'wind', 0.0008, 0, 1, this.field); // far below hearing: a compressor that wakes up from silence swallows the first shot
    if (now < this.gunsAt) return;
    const others = ((this.world && this.world.territories) || []).filter(t => t.battleId && !(this.here && low && t.id === this.here.id)), busy = others.length > 0;
    this.gunsAt = now + (busy ? 8 + this.random() * 12 : 15 + this.random() * 25); if (now - this.noiseAt < 5) return; // nobody hears that through his own battle
    let pan = (this.random() - 0.5) * 1.4; if (busy && this.camera) { const t = others[Math.floor(this.random() * others.length)] || others[0]; pan = clamp((t.x - this.camera.x) / 500, -0.7, 0.7); }
    this.play('farGuns', { gain: (busy ? 0.058 : 0.048) * (0.7 + this.random() * 0.5), pan, cut: 700 + this.random() * 400, rate: 0.9 + this.random() * 0.15, bus: this.air });
  }
  blow(id, name, level, pan, rate = 1, bus = this.air, soft = 0.8) {
    let h = this.loops.get(id); if (!h) { if (level < 0.0005 || !this.ready(name)) return; h = this.hold(name, { offset: this.random() * 4, bus }); if (h.pan) h.pan.pan.value = pan; h.src.playbackRate.value = rate; this.loops.set(id, h); }
    h.gain.gain.setTargetAtTime(level, this.ctx.currentTime, soft);
  }

  stepEngines() {
    const s = this.running ? this.scene : null, seen = [], told = [];
    if (s) {
      const eyes = s.battle.visible && s.battle.visible.blue, now = s.battle.time, plain = [];
      for (const v of s.battle.vehicles) {
        if ((v.side !== 'blue' && !(eyes && eyes.has(v.id))) || v.state === 'destroyed' || v.state === 'abandoned') continue; if (v.side !== 'blue') plain.push(v);
        const spec = (UNIT_TYPES[v.type] || UNIT_TYPES.mrap).vehicle, p = this.hear(v.x, v.y, s); if (p.d < 420) seen.push({ id: v.id, p, tracked: spec.tracked, truck: isTruck(v), work: clamp(Math.abs(v.speed || 0) / spec.speed, 0, 1), loud: 1 });
      }
      // What we heard or lost sight of a moment ago is played where our men believe it to be, right or wrong. The truth would be a giveaway.
      for (const c of (s.battle.sides && s.battle.sides.blue.contacts) || []) {
        if ((c.kind !== 'tank' && c.kind !== 'vehicle') || c.visible || plain.some(v => hyp(v.x - c.x, v.y - c.y) < 30)) continue;
        const loud = 0.7 * (1 - smooth(2.5, 7, now - c.lastSeen)), p = this.hear(c.x, c.y, s); if (loud > 0.02 && p.d < 420) told.push({ id: c.id, p, tracked: c.kind === 'tank', work: 0.55, loud, dull: true });
      }
    }
    this.drive(this.engines, seen, MAX_ENGINES, s); this.drive(this.rumours, told, MAX_RUMOURS, s);
  }
  // A helicopter is heard long before it is there, and while it circles it is the loudest thing that goes on. Coming nearer it sounds a little higher.
  stepRotors() {
    const s = this.running ? this.scene : null, now = this.ctx.currentTime, list = s ? (s.battle.aircraft || []).filter(a => a.kind === 'gunship') : [], want = new Map(list.map(a => [a.id, { a, p: this.hear(a.x, a.y, s) }]).sort((m, n) => m[1].p.d - n[1].p.d).slice(0, MAX_ROTORS));
    for (const [id, h] of this.rotors) if (!want.has(id) || h.battle !== s.battle) { this.release(h, want.has(id) || !s ? 0.12 : 0.35); this.rotors.delete(id); }
    for (const [id, { a, p }] of want) {
      const name = a.side === 'blue' ? 'rotorBlue' : 'rotorRed'; let h = this.rotors.get(id); if (!h) { if (!this.ready(name)) continue; h = this.hold(name, { offset: this.random() * 1.9 }); h.battle = s.battle; h.d = p.d; h.at = now; h.shift = 1; this.rotors.set(id, h); }
      if (now - h.at > 0.15) { h.shift = 1 + clamp((h.d - p.d) / (now - h.at) / SPEED_OF_SOUND / this.tempo, -0.09, 0.09); h.d = p.d; h.at = now; }
      const falls = a.state === 'falling'; h.src.playbackRate.setTargetAtTime((falls ? 0.62 : a.state === 'on' ? 1 : 1.05) * h.shift, now, falls ? 0.8 : 0.3);
      h.gain.gain.setTargetAtTime(ROTOR_VOL * loudnessAt(p.d, 175), now, 0.15); h.filter.frequency.setTargetAtTime(420 + 5200 * Math.exp(-p.d / 130), now, 0.2); if (h.pan) h.pan.pan.setTargetAtTime(p.pan, now, 0.1);
    }
  }
  drive(map, list, most, s) {
    const now = this.ctx.currentTime, want = new Map(list.sort((a, b) => a.p.d - b.p.d).slice(0, most).map(e => [e.id, e]));
    for (const [id, h] of map) if (!want.has(id) || h.battle !== s.battle) { this.release(h); map.delete(id); }
    for (const [id, { p, tracked, truck, work, loud, dull }] of want) {
      const name = tracked ? 'engineTracked' : truck ? 'engineTruck' : 'engineWheeled'; let h = map.get(id);
      if (!h) { if (!this.ready(name)) continue; h = this.hold(name, { offset: this.random() * 2.9 }); h.battle = s.battle; map.set(id, h); }
      const near = 1 / (1 + Math.pow(p.d / 100, 1.5)), cut = 260 + work * 900 + 2400 * Math.exp(-p.d / 90), slow = dull ? 0.6 : 0.2;
      h.src.playbackRate.setTargetAtTime(0.8 + work * 0.75, now, 0.25); h.gain.gain.setTargetAtTime((0.07 + work * 0.16) * near * loud * (tracked ? 1 : 0.75), now, slow);
      h.filter.frequency.setTargetAtTime(dull ? clamp(cut * 0.4, 400, 700) : cut, now, 0.2); if (h.pan) h.pan.pan.setTargetAtTime(p.pan, now, dull ? 0.6 : 0.1);
    }
  }

  // Boxes set down and belts drawn out where our teams fill up, and the load of a truck that burns.
  stepTrucks() {
    const s = this.running && !this.muted ? this.scene : null, now = this.ctx.currentTime; if (!s) return; const b = s.battle;
    if (this.pyres.length) {
      this.pyres = this.pyres.filter(q => q.until > b.time && b.time > q.next - 60);
      for (const q of this.pyres) if (q.battle === b && b.time >= q.next) { const p = this.hear(q.x, q.y, s); q.next = b.time + 1.6 + this.random() * 2.6; if (p.d < FAR) this.play('cookoff', this.spot('cookoff', p, true, clamp((q.until - b.time) / 14, 0.3, 1))); }
    }
    if (now < this.fillAt || this.view > 700) return; const at = fillingNow(b).map(f => this.hear(f.squad.x, f.squad.y, s)).sort((m, n) => m.d - n.d)[0]; this.fillAt = now + 0.75 + this.random() * 0.8; if (at) this.play('fill', this.spot('fill', at, true));
  }

  // Shells and mortar bombs whistle on their way down, and an aircraft is heard before its bomb. Everybody on the field hears
  // them, whoever they are meant for, but only roughly where: the middle of a square, as with every hidden sound.
  stepShells() {
    const s = this.running ? this.scene : null, want = new Map(), { tempo } = this, now = this.ctx.currentTime;
    if (s) {
      const b = s.battle, falling = [], add = (key, name, left, x, y, loud, rate = 1) => { const p = this.hear(coarse(x), coarse(y), s); falling.push({ key, name, left, p, gain: loud * loudnessAt(p.d, 130), rate }); };
      for (const k of b.strikes || []) {
        const left = (k.at - b.time) / tempo; if (k.kind === 'smoke' || left < 0) continue;
        if (k.kind === 'rocket') { if (left < 0.78) add(k, 'rush', left, k.x, k.y, 0.8); continue; }
        if (left < 1.44) add(k, 'whistle', left, k.x, k.y, 1, k.kind === 'bomb' ? 0.8 : 1);
        if (k.kind === 'bomb' && !this.jets.some(j => j.battle === b && Math.abs(j.at - k.at) < 1.5)) this.jets.push({ battle: b, at: k.at, x: k.x, y: k.y, way: 1 });
      }
      for (const q of b.projectiles || []) if (q.weapon === 'mortar' && !q.dead) { const left = (q.time - q.t) / tempo; if (left < 1.24) add(q, 'whistle', left, q.tx, q.ty, q.side === 'blue' ? 0.3 : 0.62, 1.12); }
      falling.sort((m, n) => this.shells.has(n.key) - this.shells.has(m.key) || n.gain - m.gain); // who has begun may finish
      for (const f of falling.slice(0, MAX_SHELLS)) want.set(f.key, f);
      this.jets = this.jets.filter(j => j.battle === b && b.time - j.at < 4 * tempo);
      for (const j of this.jets) { const p = this.hear(coarse(j.x), coarse(j.y), s), left = (j.at - b.time) / tempo; want.set(j, { name: 'jet', left, p: { ...p, pan: this.wayOf(j, b, s) ?? clamp(p.pan * 0.4 - j.way * 0.7 * Math.tanh(left * 0.8), -0.9, 0.9) }, gain: 0.95 * loudnessAt(p.d, 260), rate: 1 }); }
    }
    for (const [key, h] of this.shells) if (!want.has(key)) { this.release(h, 0.012); this.shells.delete(key); }
    for (const [key, { name, left, p, gain, rate }] of want) {
      let h = this.shells.get(key);
      if (!h) {
        if (!this.ready(name)) continue;
        const long = this.buffer(name, 0).duration, from = name === 'jet' ? JET_OVER - left : long - (left - 0.04) * rate; if (from < 0 || from >= long) continue;
        h = this.hold(name, { loop: false, offset: from }); h.src.playbackRate.value = rate; this.shells.set(key, h); if (name !== 'jet' && key.side === 'red') this.dip(3, Math.max(0.1, left)); // theirs are the ones to listen for
      }
      const vol = name === 'jet' ? 0.6 : 0.46; h.gain.gain.setTargetAtTime(gain * vol, now, 0.03); h.filter.frequency.setTargetAtTime(Math.min(18000, trebleAt(p.d) * 1.6), now, 0.05); if (h.pan) h.pan.pan.setTargetAtTime(p.pan, now, 0.08);
    }
  }

  // Where the jet itself is, as long as it is over the field: the sound comes from what you see.
  wayOf(j, b, s) { const a = (b.aircraft || []).find(k => k.kind === 'jet' && hyp(k.tx - j.x, k.ty - j.y) < 24); return a ? clamp(this.hear(a.x, a.y, s).pan, -0.9, 0.9) : null; }

  // Close to the ground you hear your own men move: boots, cloth, a sling. Theirs you do not, that would give them away.
  stepFeet() {
    const s = this.scene, view = this.view; if (!this.running || view > 190 || this.muted || this.busy > 0.45) return;
    const now = this.ctx.currentTime, close = 1 - smooth(80, 190, view), near = [], pace = Math.min(1.6, this.tempo), { map } = s.battle;
    for (const m of s.battle.soldiers || []) if (m.side === 'blue' && m.moving && !m.crew && m.state !== 'dead' && m.state !== 'gone') { const p = this.hear(m.x, m.y, s); if (p.side < 45) near.push([p.d, m, p]); }
    near.sort((a, b) => a[0] - b[0]); if (this.feet.size > 60) this.feet.clear();
    for (const [, m, p] of near.slice(0, MAX_FEET)) {
      const flat = m.stance === 'prone', every = (flat ? 1 : m.running ? 0.34 : 0.52) / pace, due = this.feet.get(m.id);
      if (due === undefined || due < now - every) { this.feet.set(m.id, now + this.random() * every); continue; }
      if (due > now + 0.02) continue;
      this.feet.set(m.id, due + every * (0.93 + this.random() * 0.14));
      const name = flat ? 'crawl' : map && map.tile && HARD.has(map.tile(m.x, m.y)) ? 'stepHard' : 'stepSoft', how = this.spot(name, p, true, close * (m.running ? 1.35 : 1) * (0.75 + this.random() * 0.5));
      this.play(name, { ...how, at: Math.max(now, due) }); if (this.random() < (m.running ? 0.3 : 0.14)) this.play('gear', { ...how, delay: 0.05 + this.random() * 0.1 });
    }
  }
}
