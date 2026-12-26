// Everything that flashes, flies, burns or drifts. Fed by battle events, by the smoke grid and by the projectiles in
// the air. Particles come from one pool with a hard cap, so the busiest minute of a battle costs no more than a
// fixed amount. Events the player cannot see (vis false) leave no trace here, with one exception: a round that comes out
// of nowhere is seen where it lands (felt), and as a small red flash roughly where it came from: at the enemy our own people have
// reported around there, or else off by the 10 to 15 degrees the event itself is off. It is a hint of the same worth as a report by ear, and never the man.
//
// Two more exceptions, both because the whole field can see them: whatever flies, and the smoke over a place our own guns are shelling.
//
// Layers: 'ground' under the soldiers, 'air' above them, 'glow' for light, drawn after the day tint so it shines at night.
import { clamp, lerp, smooth, TAU } from '../core/math.js';
import { WEAPONS } from '../data/weapons.js';
import { T } from '../data/tiles.js';
import { makeCanvas } from './pencil.js';
import { dustAt, craterMark, daylight, battleHour } from './terrain.js';
import { cloud, glow, burst, trail, sunFrom, VARIANTS } from './puffs.js';
import { SUPPORT } from '../data/units.js';
import { VEHICLE_SHAPE } from './sprites.js';
import { smokes } from './aircraft.js';
import { calmMotion } from './camera.js';
import { isTruck } from './supplies.js';

const MAX = 1500, HAZE = 48, SCREENS = 3.5, MAX_CASES = 420, CELL = 2, UNDER = 300, FOUND = 25;       // particles, clouds of haze among them, how many times smoke may cover the screen in one frame, spent cases on the ground, metres per smoke cell, shell holes nobody has seen yet, how many of them are found at once
// How many of a kind may be in the air. When twenty-five batteries land on one spot there must be room left for the smoke, or the greatest noise makes the emptiest picture.
const MOST = { chunk: 230, spark: 170, light: 240, ring: 16, dust: 190, burst: 14 }, SHADES = 40, EMBERS = 60, SHELL = 7;    // SHELL: from this radius on an explosion is a howitzer shell and not a mortar bomb. SHADES: clouds that throw a shadow. EMBERS: seconds a wreck goes on smouldering
// The screen under fire. One shell close by is a short push of a few pixels. Many are no wilder than that: the ground rolls, slow and deep, and never further than ROLL.
const NEAR = 40, BESIDE = 6;  // metres from a flash to the report it belongs to, and to a man in sight who explains the fire himself
const JOLT = 2.6, ROLL = 5.5, HELD = 0.35, BATCH = 0.3;     // pixels, pixels, what is left of it while you are giving orders, seconds between two coats of craters under a barrage
const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const SHADE = '14,17,26', WHITE = '222,222,216', GREY = '205,203,196', DARK = '54,51,47', ASH = '104,99,91', SCREEN = ['236,234,226', '214,214,210', '176,180,186'], CALM = 0.2;    // smoke, the three sides of a smoke screen, and how much light and shade there is in it
const WALLS = new Set([T.WALL, T.WINDOW, T.LOWWALL, T.CONTAINER]);
const HEAVY = new Set(['artillery', 'rockets', 'airstrike']), LOUD = new Set(['he', 'bomb', 'salvo']), FROM = { west: 0, east: Math.PI, north: Math.PI / 2, south: -Math.PI / 2 };   // the way things fly that come in over that edge
const EARTH = { arid: '150,122,84', boreal: '84,70,54' }, earthOf = (map, d) => (d.hard ? '120,114,104' : EARTH[map.biome] || '98,76,52'), STAR = size => (size > 3 ? 'muzzle3' : size > 1.2 ? 'muzzle2' : 'muzzle');
const TRACER = { blue: '255,238,176', red: '255,158,96' };
// flash size in metres, how often a round is a bright tracer, recoil smoke
const FIRE = {
  carbine: [0.75, 4], rifle: [0.8, 4], smg: [0.3, 9], shotgun: [1, 9], lmg: [0.95, 2], gpmg: [1.05, 2], dmr: [0.85, 9], sniper: [1.1, 9],
  hmg: [1.7, 2], autocannon: [2.3, 1], tankgun: [5.5, 1], rpg: [1.4, 1], atgm: [1.7, 1], mortar: [1.3, 1], smokeshell: [1.1, 1],
  aagun: [2.1, 1], heli_cannon: [1.9, 1], heli_rocket: [1.3, 1],
};

// Makes the clouds a battle on this ground will need, one per step, so the first explosion does not stutter.
export function* warmEffects(map, light) {
  const soil = { arid: '194,170,130', boreal: '128,114,96' }[map.biome] || '152,132,102';
  if (light) sunFrom(light); for (const n of ['light', 'core', 'red', 'wave', 'comet', 'muzzle', 'muzzle2', 'muzzle3', ...[0, 1, 2, 3].flatMap(i => ['fire' + i, 'flame' + i])]) { glow(n); yield; }
  for (const c of SCREEN) for (let v = 0; v < VARIANTS; v++) { cloud(c, v, CALM); yield; }
  for (const c of [DARK, GREY, soil, WHITE, ASH, SHADE, '172,167,156', '196,186,166']) for (let v = 0; v < VARIANTS; v++) { cloud(c, v); yield; } for (let v = 0; v < 3; v++) { trail(v); yield; burst(earthOf(map, {}), v); yield; burst(earthOf(map, { hard: true }), v); yield; }
}

// What a blast or a hit leaves on the ground for good, in the form Terrain takes. t is the battle time it was made.
export function scorchOf(e, map, t) {
  const r = e.r || 4, d = dustAt(map, e.x, e.y); if (d.water) return null;
  // Shells and bombs dig. The hole is as wide as the one the men can lie in; on a street only the surface breaks, and a floor is just black.
  if (e.kind === 'salvo' && map.buildingAt(e.x, e.y) < 0) return craterMark(e.x, e.y, d.hard ? 0.9 : 1.2, d.hard, t); // light warheads: many small holes
  if ((e.kind === 'he' || e.kind === 'bomb') && map.buildingAt(e.x, e.y) < 0)
    return craterMark(e.x, e.y, (r * (e.kind === 'bomb' ? 0.42 : 0.24) + 0.3) * (d.hard && e.kind !== 'bomb' ? 0.75 : 1), d.hard, t);
  return { kind: 'scorch', x: e.x, y: e.y, r: r * (e.kind === 'frag' ? 0.42 : 0.72), a: e.kind === 'frag' ? 0.42 : 0.62, t };
}
// Everything one blast leaves: a heavy shell throws up a ring of scorched earth as well as the hole in the middle of it.
export function marksOf(e, map, t) {
  const d = scorchOf(e, map, t); if (!d) return []; return d.kind === 'crater' && (e.kind === 'bomb' || (e.kind === 'he' && (e.r || 0) >= SHELL)) ? [{ kind: 'scorch', x: e.x, y: e.y, r: (e.r || 8) * 0.62, a: d.hard ? 0.3 : 0.4, t }, d] : [d];
}
export const bloodOf = (x, y, fatal, t) => ({ kind: 'blood', x, y, r: fatal ? 0.55 : 0.35, a: 0.34, t });

export class Effects {
  constructor() {
    this.shake = 0;                       // px of the last push, at most JOLT
    this.roar = 0; this.heat = 0; this.swing = 0; // how much of the roll there is, 0 to 1. Blasts of the last second or so, a rocket counts for half
    this.held = false; this.hush = 1; this.kinds = { chunk: 0, spark: 0, light: 0, ring: 0, dust: 0, burst: 0 }; this.fresh = []; this.coat = 0; this.soft = null; this.area = 0; this.veil = 0; // soft: a sheet at half the size for smoke, when there is a lot of it
    this.battle = null; this.time = 0; this.live = []; this.free = []; this.cases = []; this.caseAt = 0;
    this.marks = [];                      // decals for the terrain, collected by BattleView
    this.fires = new Map();               // things that burn: key -> { x, y, until, size }
    this.trails = new Map(); this.wreckSeen = new Set(); this.deadSeen = new Set();   // seen for certain, so they may stay on the map
    this.warnings = [];                   // shells announced and not landed yet, drawn in pencil by BattleView
    this.haze = 0; this.thin = 0;         // clouds of haze in the air, and how much sooner smoke thins out because there is so much of it on the screen
    this.field = null; this.cells = []; this.scanIn = 0; this.lead = 0; this.tick = -1; this.shots = 0; this.view = null;
    this.ours = [];                       // where our own guns, rockets and jets are at work: { x, y, r, until }
    this.pyres = new Map();               // trucks that burn with everything on them: vehicle id -> { x, y, from, until }
    this.asked = new WeakSet(); this.coming = new Set(); this.fell = null; this.bursts = new Map(); this.hints = [];
    this.sun = daylight(12); this.lookIn = 0;
    this.under = [];                      // what our shells did where nobody of us could look: { x, y, marks }. It shows when somebody gets there
  }
  clear() { for (const p of this.live) this.free.push(p); this.live.length = 0; this.trails.clear(); this.warnings.length = 0; this.ours.length = 0; this.coming.clear(); this.pyres.clear(); this.hints.length = 0; this.shake = this.roar = this.heat = 0; for (const k in this.kinds) this.kinds[k] = 0; this.settle(); }

  add(kind, x, y, o) {
    const k = kind === 'puff' && o.layer === 'ground' ? 'dust' : kind; if (k in MOST) { if (this.kinds[k] >= MOST[k]) return null; this.kinds[k]++; }
    if (this.live.length >= MAX) { if (k === 'dust') this.kinds.dust--; if (kind === 'puff') return null; this.drop(0); }
    const p = this.free.pop() || {};
    p.kind = kind; p.sort = k; p.x = x; p.y = y; p.vx = 0; p.vy = 0; p.z = 0; p.vz = 0; p.age = 0; p.life = 1; p.r0 = 1; p.r1 = 1; p.a = 1; p.drag = 0;
    p.spr = null; p.layer = 'air'; p.haze = false; p.ang = 0; p.len = 0; p.rgb = null; p.wind = 0; p.x1 = 0; p.y1 = 0;
    Object.assign(p, o); this.live.push(p); return p;
  }
  drop(i) { const p = this.live[i]; if (p.sort in MOST) this.kinds[p.sort]--; const q = this.live.pop(); if (i < this.live.length) this.live[i] = q; this.free.push(p); }
  puff(x, y, rgb, r0, r1, life, a, o = {}) {
    return this.add('puff', x, y, { spr: cloud(rgb, (Math.random() * VARIANTS) | 0), r0, r1, life, a, wind: 1, drag: 2.2, ...o });
  }
  flash(x, y, name, r, life, a = 1) { return this.add('light', x, y, { spr: glow(name), r0: r, r1: r * 1.25, life, a, layer: 'glow' }); }
  sparks(x, y, n, speed, ang = 0, spread = TAU) {
    for (let i = 0; i < n; i++) {
      const a = ang + (Math.random() - 0.5) * spread, v = rnd(0.3, 1) * speed;
      this.add('spark', x, y, { vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rnd(0.12, 0.42), drag: 3.5, layer: 'glow', a: 0.95 });
    }
  }
  chunks(x, y, n, speed, rgb, size) {
    for (let i = 0; i < n; i++) {
      const a = rnd(TAU), v = rnd(0.25, 1) * speed;
      this.add('chunk', x, y,
        { vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: rnd(2, 5) + speed * 0.45, z: 0.4, life: 4, rgb, r0: size * rnd(0.5, 1.3), ang: rnd(TAU) });
    }
  }

  // The light stands where it stood when the ground was painted, but night may fall during a battle.
  look() { const b = this.battle; this.sun = { ...daylight(battleHour(b.spec)), night: daylight(battleHour(b.spec, b.time || 0)).night }; this.lookIn = 2; }
  // ---------- events ----------
  consume(events, battle) {
    if (this.battle !== battle) { this.battle = battle; this.look(); sunFrom(this.sun); }
    for (const e of events) {
      if (e.vis === false) { if (e.t === 'shot' && e.felt) this.felt(e); else if (e.t === 'explosion' && this.called(e)) this.plume(e); continue; }
      switch (e.t) {
        case 'air': this.flier(e); break;
        case 'shot': this.shot(e); break;
        case 'launch': this.launch(e); break;
        case 'explosion': if (!this.fell || e.kind !== 'vehicle' || Math.hypot(e.x - this.fell.x, e.y - this.fell.y) > 0.5) this.blast(e); break; // a crash has been drawn already
        case 'impact': this.impact(e.x, e.y); break;
        // Our own strikes are on the map in blue already, with the seconds left.
        case 'incoming': if (e.side !== 'blue') this.warn(e, battle.time || 0); break;
        case 'ricochet': this.sparks(e.x, e.y, 4, 14); this.flash(e.x, e.y, 'core', 0.4, 0.05); break;
        case 'casualty': this.casualty(e); break;
        case 'wreck': { // a supply truck goes up with its load: a far bigger fire, for much longer, and the ammunition goes off in it
          const lorry = isTruck(battle.vehicle && battle.vehicle(e.vehicleId)), now = battle.time || 0; this.wreckSeen.add(e.vehicleId); this.fires.set(e.vehicleId, { x: e.x, y: e.y, until: now + (lorry ? 210 : 85), size: lorry ? 2.5 : 1.5 });
          if (lorry) { this.pyres.set(e.vehicleId, { x: e.x, y: e.y, until: now + 28 }); this.flash(e.x, e.y, 'light', 34, 0.7, 0.9); for (let i = 0; i < 12; i++) { const a = rnd(TAU), v = rnd(2, 9); this.puff(e.x, e.y, DARK, 1.6, rnd(3.4, 6), rnd(4, 8), 0.8, { vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 1.7, wind: 1.6 }); } }
          break;
        }
        case 'tile': { if (Math.random() > this.room) break; const d = dustAt(battle.map, e.x, e.y); for (let i = 0; i < 2; i++) this.puff(e.x + rnd(-0.5, 0.5), e.y + rnd(-0.5, 0.5),
          d.color, 0.5, rnd(1.3, 2.2), rnd(0.8, 1.7), 0.5); this.chunks(e.x, e.y, 2, 4, d.color, 0.12); break; }
        case 'smoke': for (let i = 0; i < 7; i++) {
          const a = rnd(TAU);
          this.puff(e.x, e.y, WHITE, 0.5, rnd(1.6, 2.6), rnd(1.4, 2.6), 0.6, { vx: Math.cos(a) * rnd(1, 4), vy: Math.sin(a) * rnd(1, 4) });
        }
        break;
      }
    }
  }
  // Events carry the centre of the shooter; the flash belongs at the end of the barrel.
  muzzle(e, ux, uy) {
    let reach = e.weapon === 'mortar' || e.weapon === 'smokeshell' ? 0.5 : 0.95, veh = null;
    for (const v of this.battle.vehicles || []) if (v.side === e.side && Math.abs(v.x - e.x) + Math.abs(v.y - e.y) < 0.8) { veh = v; break; }
    if (!veh) return { x: e.x + ux * reach, y: e.y + uy * reach, veh };
    const s = VEHICLE_SHAPE[veh.type] || VEHICLE_SHAPE.mrap; reach = e.weapon === 'gpmg' ? 1.2 : s.muzzle;
    return { x: e.x + Math.cos(veh.heading) * s.pivot + ux * reach, y: e.y + Math.sin(veh.heading) * s.pivot + uy * reach, veh };
  }
  shot(e) {
    if (e.weapon === 'tankgun' && !e.z1) { this.launch(e); return; } const dx = e.tx - e.x, dy = e.ty - e.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, [size, every] = FIRE[e.weapon] || [0.8, 4],
      m = e.z0 ? { x: e.x + ux * 5.8, y: e.y + uy * 5.8 } : this.muzzle(e, ux, uy), ang = Math.atan2(uy, ux); if (e.z1) { this.skyward(e, m, ux, uy, d, size, ang); return; }
    const wide = size * rnd(0.85, 1.2); this.add('muzzle', m.x, m.y, { spr: glow(STAR(size)), r0: wide, r1: wide, life: 0.055, ang: ang + rnd(-0.1, 0.1), layer: 'glow' });
    if (size > 0.5) this.flash(m.x, m.y, 'light', size * (2.6 + this.sun.night * 1.6), 0.07, 0.5); if (size > 1.5 && Math.random() < 0.4) this.kickUp(m.x, m.y, ang, 3, 1.2, 0.22);
    if (Math.random() < 0.3) this.puff(m.x, m.y, GREY, 0.12, 0.5 + size * 0.45, 0.7, 0.24, { vx: ux * 2, vy: uy * 2 });
    const bright = ++this.shots % every === 0;
    this.add('tracer', m.x, m.y, { x1: e.tx, y1: e.ty, len: d, life: Math.min(0.24, d / 520) + 0.045, rgb: TRACER[e.side] || TRACER.blue,
      a: bright ? 1 : 0.3, r0: bright ? (size > 1.5 ? 2.4 : 1.7) : 0.9, layer: 'glow' });
    // Where it lands on open ground. A wall that is hit has an event of its own.
    const b = this.battle, shows = e.side !== 'blue' || !b.visAt || b.visAt(e.tx, e.ty);
    if (shows && Math.random() < 0.55 && !WALLS.has(b.map.tile(e.tx, e.ty))) this.land(e.tx, e.ty, size > 1.5, Math.min(0.24, d / 520));
    if (e.weapon !== 'shotgun' || Math.random() < 0.6) {
      const a = ang + Math.PI / 2 + rnd(-0.4, 0.4), v = rnd(1.5, 3.2);
      if (this.cases.length < MAX_CASES || Math.random() < 0.5)
        this.add('case', e.x + ux * 0.3, e.y + uy * 0.3, { vx: Math.cos(a) * v, vy: Math.sin(a) * v, vz: 1.8, z: 1, life: 3, ang: rnd(TAU),
          r0: size > 1.5 ? 0.11 : 0.06, rgb: e.weapon === 'shotgun' ? '150,50,36' : '200,160,76' });
    }
  }
  // Tracers that climb after an aircraft: one behind the other, past it and on, with the shells of the big guns bursting around it.
  skyward(e, m, ux, uy, d, size, ang) {
    const key = `${e.weapon}${Math.round(e.x)} ${Math.round(e.y)} ${e.time}`, n = this.bursts.get(key) || 0; if (this.bursts.size > 40) this.bursts.clear(); this.bursts.set(key, n + 1);
    const wait = n * 0.065, big = e.weapon === 'aagun', on = big ? rnd(10, 34) : rnd(16, 40), side = big && n % 2 ? 1 : -1, x = m.x - uy * (big ? side * 1.44 : 0), y = m.y + ux * (big ? side * 1.44 : 0), x1 = e.tx + ux * on, y1 = e.ty + uy * on, l = Math.hypot(x1 - x, y1 - y);
    this.add('muzzle', x, y, { spr: glow(STAR(size)), r0: size, r1: size, life: 0.06, age: -wait, ang, layer: 'glow' }); if (!n) this.flash(x, y, 'light', size * 3, 0.16, 0.55);
    this.add('tracer', x, y, { x1, y1, len: l, life: Math.min(0.42, l / 340) + 0.045, age: -wait, rgb: TRACER[e.side] || TRACER.blue, a: 1, r0: big ? 2.8 : 1.8, layer: 'glow' });
    if (!big) return; const t = wait + Math.min(0.42, d / 340), bx = e.tx + rnd(-3.5, 3.5), by = e.ty + rnd(-3.5, 3.5);
    this.add('light', bx, by, { spr: glow('core'), r0: 1.1, r1: 1.6, life: 0.09, age: -t, layer: 'glow' }); this.puff(bx, by, DARK, 0.7, rnd(1.9, 3), rnd(1.4, 2.6), 0.85, { age: -t, drag: 0.4 });
  }
  // Is this one of the shells we asked for ourselves? Then the smoke above the roofs tells us nothing we did not know.
  called(e) { return LOUD.has(e.kind) && (e.kind !== 'he' || e.r >= SHELL) && this.ours.some(q => Math.hypot(e.x - q.x, e.y - q.y) < q.r); }
  // Seen from behind the houses: a glow and a column of smoke, and nothing of what it did down there.
  plume(e) {
    this.warmTo(e); const r = e.r || 8, big = e.kind === 'bomb', wide = 1.45 - 0.45 * this.room, n = Math.round((big ? 24 : e.kind === 'salvo' ? 8 : 11) * this.room); this.kick(e.x, e.y, big ? 9 : 3);
    if (big || Math.random() < this.room + 0.1) this.flash(e.x, e.y, 'light', r * 3.2, 0.3, 0.75 * this.dim); this.flash(e.x, e.y, 'core', r * (big ? 0.7 : 0.42), 0.13, 0.9);
    for (let i = 0; i < n; i++) { const a = rnd(TAU), v = rnd(0.2, 1) * r * 1.1; this.puff(e.x + Math.cos(a) * r * 0.15, e.y + Math.sin(a) * r * 0.15, [DARK, GREY, ASH][i % 3], r * 0.3, r * rnd(0.55, 0.95) * wide, rnd(2.4, 5.4), i % 3 ? 0.7 : 0.85, { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.6, drag: 2.2, wind: 1.3 }); }
    this.pall(e, r, big, ASH); const marks = marksOf(e, this.battle.map, e.time); if (marks.length) { this.under.push({ x: e.x, y: e.y, marks }); if (this.under.length > UNDER) this.under.shift(); }
  }
  flier(e) {
    if (e.what === 'hit' || e.what === 'down') {
      this.sparks(e.x, e.y, e.what === 'down' ? 18 : 7, 16); this.flash(e.x, e.y, 'core', e.what === 'down' ? 3.4 : 1.4, 0.12); for (let i = 0; i < (e.what === 'down' ? 7 : 2); i++) this.puff(e.x + rnd(-1.5, 1.5), e.y + rnd(-1.5, 1.5), DARK, 0.6, rnd(1.6, 3), rnd(1, 2.2), 0.6);
    } else if (e.what === 'crash') { // everybody sees it come down, wherever that is
      const on = this.battle.map.inside(e.x, e.y); this.fell = { x: e.x, y: e.y }; if (on) { this.blast({ x: e.x, y: e.y, r: 7, kind: 'vehicle', time: e.time }); this.flash(e.x, e.y, 'light', 30, 0.5, 0.8); } this.fires.set(e.id, { x: e.x, y: e.y, until: (this.battle.time || 0) + (on ? 90 : 40), size: 2.3 });
    }
  }
  // Several batteries on one place are one warning, wider for each of them.
  warn(e, now) {
    const r = (SUPPORT[e.kind] || SUPPORT.artillery).r * (1 + 0.14 * (Math.min(8, e.n || 1) - 1)), until = now + (e.eta || 4.5), old = this.warnings.find(w => Math.hypot(w.x - e.x, w.y - e.y) < r * 0.8 && Math.abs(w.until - until) < 5);
    if (old) { old.until = Math.max(old.until, until); old.r = Math.max(old.r * 1.08, r); } else this.warnings.push({ x: e.x, y: e.y, r, from: now, until });
  }
  // A round from somebody nobody has seen: dust where it lands, a streak over the last metres, and a red flash about where it
  // came from. The direction is the one of the event, which is wrong by 10 to 15 degrees. Of x and y, where he really is, only
  // the distance is used, and whether one of the men in sight stands there.
  felt(e) {
    const m = this.battle.map, heavy = (FIRE[e.weapon] || [0.8])[0] > 1.5, dir = e.dir || 0, ux = Math.cos(dir), uy = Math.sin(dir);
    this.land(e.tx, e.ty, heavy); if (Math.random() < 0.6) this.chunks(e.tx, e.ty, 1 + (Math.random() < 0.4), 3.2, dustAt(m, e.tx, e.ty).color, 0.07);
    // it came past the last corner, not through it
    let l = 1.5; const most = rnd(9, 13); while (l < most && !WALLS.has(m.tile(e.tx - ux * l, e.ty - uy * l))) l += 1;
    if (l > 3) this.add('streak', e.tx, e.ty, { x1: e.tx - ux * l, y1: e.ty - uy * l, life: 0.13, rgb: TRACER[e.side] || TRACER.red, a: 0.75,
      r0: heavy ? 2.2 : 1.5, layer: 'glow' });
    if (e.x !== undefined) this.hint(e, ux, uy, heavy);
  }
  // Somebody fires over there. A flash no larger than a man, at the report nearest to where the fire seems to come from. Without a report it never
  // stands on ground our own people are looking at, because nobody is there. A burst is one flash that flickers, and a man in sight needs none: his plate has its own.
  hint(e, dx, dy, heavy) {
    const b = this.battle, d = Math.hypot(e.tx - e.x, e.ty - e.y); if (d < 9 || this.inSight(e)) return; const told = this.reported(e.tx - dx * d, e.ty - dy * d);
    for (const k of told ? [0] : [1, 0.88, 1.14, 0.76, 1.3]) {
      const x = told ? told.x : e.tx - dx * d * k, y = told ? told.y : e.ty - dy * d * k; if (!b.map.inside(x, y) || (!told && b.visAt && b.visAt(x, y))) continue;
      const far = Math.hypot(e.tx - x, e.ty - y), ux = far > 1 ? (e.tx - x) / far : dx, uy = far > 1 ? (e.ty - y) / far : dy;
      this.hints = this.hints.filter(h => this.time - h.at < 0.16 && h.at <= this.time); if (this.hints.some(h => Math.hypot(h.x - x, h.y - y) < 7)) return; this.hints.push({ x, y, at: this.time });
      this.add('hint', x, y, { spr: glow('red'), r0: heavy ? 1.7 : 1.2, r1: heavy ? 2 : 1.4, life: 0.3, a: 0.65, layer: 'glow' }); const l = Math.min(far * 0.45, rnd(9, 14));
      this.add('streak', x, y, { x1: x + ux * l, y1: y + uy * l, life: 0.2, rgb: '255,120,80', a: 0.9, r0: heavy ? 2.6 : 1.9, layer: 'glow' }); return;
    }
  }
  inSight(e) {
    const b = this.battle, sees = b.visible && b.visible.blue; if (!sees) return false;
    for (const id of sees) { const q = (b.soldier && b.soldier(id)) || (b.vehicle && b.vehicle(id)); if (q && q.side !== 'blue' && Math.hypot(q.x - e.x, q.y - e.y) < BESIDE) return true; }
    return false;
  }
  // The enemy our people have seen around here, and see no longer. A noise is no better than the flash itself.
  reported(x, y) {
    const { blue } = this.battle.sides || {}; let best = null, most = NEAR;
    for (const c of (blue && blue.contacts) || []) { const d = Math.hypot(c.x - x, c.y - y); if (!c.heard && !c.visible && d < most) { best = c; most = d; } }
    return best;
  }
  land(x, y, heavy = false, wait = 0) {
    const d = dustAt(this.battle.map, x, y);
    if (d.metal) { this.sparks(x, y, 3, 10); return; }
    this.puff(x, y, d.color, 0.2, (d.hard ? rnd(0.75, 1.15) : rnd(0.65, 1.05)) * (heavy ? 1.6 : 1), rnd(0.55, 1.05), 0.68,
      { age: -wait, wind: d.water ? 0 : 1, vy: -0.5 });
    if (d.hard && Math.random() < 0.3) this.sparks(x, y, 2, 8);
  }
  launch(e) {
    const dx = e.tx - e.x, dy = e.ty - e.y, d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d, W = WEAPONS[e.weapon], kind = W ? W.kind : 'shell';
    if (kind === 'thrown') return;
    if (e.z0) { this.flash(e.x + ux * 1.5, e.y + uy * 1.5, 'light', 5, 0.14, 0.8); for (let i = 0; i < 5; i++) this.puff(e.x - ux * i * 0.7 + rnd(-0.4, 0.4), e.y - uy * i * 0.7 + rnd(-0.4, 0.4), GREY, 0.4, rnd(1, 1.8), rnd(0.7, 1.4), 0.5, { vx: -ux * rnd(2, 9), vy: -uy * rnd(2, 9) }); return; } // from a pod under a wing
    const [size] = FIRE[e.weapon] || [1.5], m = this.muzzle(e, ux, uy), ang = Math.atan2(uy, ux), dust = dustAt(this.battle.map, e.x, e.y);
    this.add('muzzle', m.x, m.y, { spr: glow(STAR(size)), r0: size, r1: size * 1.1, life: e.weapon === 'tankgun' ? 0.12 : 0.07, ang, layer: 'glow' });
    this.flash(m.x, m.y, 'light', size * (2.4 + this.sun.night), 0.13, 0.7);
    if (kind === 'rocket' || kind === 'missile') {                       // back-blast: what gives a rocket team away
      for (let i = 0; i < 9; i++) {
        const a = ang + Math.PI + rnd(-0.45, 0.45), v = rnd(4, 15);
        this.puff(e.x - ux * 0.6, e.y - uy * 0.6, i % 3 ? GREY : dust.color, 0.35, rnd(1.2, 2.4), rnd(0.9, 2.1), 0.55,
          { vx: Math.cos(a) * v, vy: Math.sin(a) * v });
      }
      this.add('muzzle', e.x - ux * 0.7, e.y - uy * 0.7, { spr: glow('muzzle2'), r0: 1.6, r1: 1.6, life: 0.09, ang: ang + Math.PI, layer: 'glow' });
    } else if (e.weapon === 'tankgun') {
      this.kick(m.x, m.y, 3.4); this.add('light', m.x + ux * 1.6, m.y + uy * 1.6, { spr: glow('fire1'), r0: 1, r1: 2.4, life: 0.2, a: 0.9, vx: ux * 9, vy: uy * 9, drag: 6, layer: 'glow' });
      this.kickUp(m.x, m.y, ang, 26, 4.2, 0.5);
      for (let i = 0; i < 12; i++) { const a = ang + (i % 3 ? rnd(-0.3, 0.3) : (i & 1 ? 1.5 : -1.5)), v = i % 3 ? rnd(4, 22) : rnd(5, 9); this.puff(m.x + ux * 0.4, m.y + uy * 0.4, i % 4 ? GREY : ASH, 0.5, rnd(1.5, 2.9), rnd(1, 2.6), 0.5, { vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 3.4 }); }
    } else for (let i = 0; i < 3; i++) this.puff(m.x, m.y, GREY, 0.25, rnd(0.8, 1.4), rnd(0.6, 1.2), 0.4, { vx: ux * rnd(1, 4), vy: uy * rnd(1, 4) });
  }
  // The blast at the end of a barrel sweeps the dust off the ground: two wings to the sides, low and flat, and less of it ahead.
  kickUp(x, y, ang, n, r, a) {
    const d = dustAt(this.battle.map, x, y); if (d.water || d.metal) return;
    for (let i = 0; i < n; i++) { const q = ang + (i % 5 ? (i & 1 ? 1 : -1) * rnd(0.5, 1.75) : rnd(-0.4, 0.4)), v = rnd(0.5, 1) * r * 3.4; this.puff(x + rnd(-0.4, 0.4), y + rnd(-0.4, 0.4), d.color, r * 0.16, r * rnd(0.36, 0.72), rnd(0.8, 2), d.hard ? a * 0.6 : a, { vx: Math.cos(q) * v, vy: Math.sin(q) * v, drag: 2.9, wind: 0.6, layer: 'ground' }); }
  }
  impact(x, y) {
    const d = dustAt(this.battle.map, x, y);
    if (d.metal) { this.sparks(x, y, 4, 12); return; }
    if (d.water) { for (let i = 0; i < 3; i++) this.puff(x, y, d.color, 0.15, 0.7, 0.5, 0.6, { wind: 0 }); return; }
    this.puff(x, y, d.color, 0.15, d.hard ? rnd(0.7, 1.2) : rnd(0.5, 1), rnd(0.5, 1), 0.55);
    if (d.hard && Math.random() < 0.35) this.sparks(x, y, 2, 9);
    if (Math.random() < 0.5) this.chunks(x, y, 1, 3, d.color, 0.07);
  }
  casualty(e) {
    if (e.fatal) this.deadSeen.add(e.soldierId);
    this.marks.push(bloodOf(e.x + rnd(-0.2, 0.2), e.y + rnd(-0.2, 0.2), e.fatal, e.time));
  }
  blast(e) {
    const { x, y } = e, r = e.r || 4, map = this.battle.map, d = dustAt(map, x, y), big = e.kind === 'bomb', small = e.kind === 'frag', light = e.kind === 'salvo',
      fiery = e.kind === 'vehicle' || e.kind === 'rocket'; this.warmTo(e); const room = this.room, wide = 1.45 - 0.45 * room; // when everything goes up at once: fewer clouds, but larger ones
    this.kick(x, y, big ? 16 : small ? 2 : light ? 3.6 : Math.min(9, r * 0.95));
    if (big || Math.random() < room + 0.1) this.flash(x, y, 'light', r * (big ? 5 : 3.4), big ? 0.4 : 0.22, 0.9 * this.dim); this.flash(x, y, 'core', r * (small ? 0.55 : 0.8), big ? 0.24 : 0.13);
    this.add('ring', x, y, { spr: glow('wave'), r0: r * 0.3, r1: r * (big ? 3.4 : 2.1), life: big ? 0.45 : 0.3, a: 0.42, layer: 'ground' });
    const fire = small ? 2 : big ? 14 : fiery ? 9 : Math.max(2, Math.round((light ? 3 : 5) * (0.4 + 0.6 * room)));
    for (let i = 0; i < fire; i++) {
      const a = rnd(TAU), q = rnd(r * 0.3);
      this.add('light', x + Math.cos(a) * q, y + Math.sin(a) * q, { spr: glow('fire' + (i & 3)), r0: r * 0.2, r1: r * rnd(0.4, 0.72),
        life: rnd(0.22, big ? 0.9 : 0.5), a: 0.95, vx: Math.cos(a) * r * 0.7, vy: Math.sin(a) * r * 0.7, drag: 3, layer: 'glow' });
    }
    const n = Math.round((small ? 6 : big ? 34 : light ? 9 : 14) * room); for (let i = 0; i < n; i++) {
      const a = rnd(TAU), v = rnd(0.2, 1) * r * (big ? 1.7 : 1.3), dark = fiery ? i % 2 === 0 : i % 4 === 0;
      this.puff(x + Math.cos(a) * r * 0.12, y + Math.sin(a) * r * 0.12, dark ? DARK : d.water ? '206,216,218' : d.color, r * 0.16,
        r * rnd(0.34, 0.68) * wide, rnd(1.1, small ? 2 : 3.6) + (big ? 2.4 : 0), dark ? 0.62 : 0.56,
        { vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 2.6 });
    }
    if (!d.water && !fiery && map.buildingAt(x, y) < 0) this.add('burst', x, y, { spr: burst(earthOf(map, d), (Math.random() * 3) | 0), r0: r * 0.45, r1: r * (small ? 0.7 : light ? 1 : 1.25), life: small ? 0.45 : big ? 1.3 : 0.85, a: 0.95, ang: rnd(TAU) }); // over the dust, so the jets show
    this.pall(e, r, big, d.water ? WHITE : d.color);
    for (let i = 0; i < (small ? 6 : light ? 7 : 14) * room; i++) {
      const a = i / 14 * TAU + rnd(0.3), v = r * rnd(1.6, 2.8);
      this.puff(x, y, d.color, r * 0.1, r * rnd(0.28, 0.45), rnd(0.5, 1.2), 0.32,
        { vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 3.2, layer: 'ground' });
    }
    if (!d.water) {
      this.chunks(x, y, Math.round((small ? 5 : big ? 44 : light ? 8 : 15) * room), r * 1.5, d.hard ? '116,108,96' : '74,60,44', small ? 0.08 : r < SHELL ? 0.15 : 0.21);
      this.sparks(x, y, Math.round((small ? 5 : big ? 30 : light ? 6 : 12) * room), r * 4.5);
      this.fresh.push(...marksOf(e, map, e.time)); if (this.heat < 5) this.settle();
    }
    if (e.kind === 'he' && !d.water && this.embers < 9 && Math.random() < 0.5)
      this.fires.set('f' + this.time + x, { x, y, until: (this.battle.time || 0) + rnd(4, 9), size: 0.45 });
  }
  // Heavy shells leave a haze that hangs over the place and drifts off slowly. Under a barrage it closes to one cloud, and that cloud is what you see of twenty-five batteries.
  pall(e, r, big, soil) {
    const light = e.kind === 'salvo'; if (!(big || light || (e.kind === 'he' && r >= SHELL)) || (light && Math.random() < 0.55)) return;
    for (let i = 0; i < (big ? 8 : light ? 1 : 5) * this.room; i++) if (this.haze < HAZE) { this.haze++; const k = (Math.random() * 3) | 0; this.puff(e.x + rnd(-0.5, 0.5) * r, e.y + rnd(-0.5, 0.5) * r, k === 1 ? ASH : k ? DARK : soil, r * 0.45, Math.max(7.6, r) * rnd(0.95, 1.5) * (1.5 - 0.5 * this.room), rnd(7, 13), 0.44, { drag: 1, wind: rnd(0.9, 1.5), vy: -0.2, age: -rnd(0.1, 0.5), haze: true }); }
  }
  // How much of a blast there is room for: all of it on a quiet field, a fifth when twenty-five batteries land at once. The clouds are larger then.
  warmTo(e) { this.heat += e.kind === 'bomb' ? 3 : e.kind === 'salvo' ? 0.5 : e.kind === 'frag' || (e.r || 4) < SHELL ? 0.2 : 1; }
  get room() { return Math.min(1 - 0.8 * (1 - Math.exp(-Math.max(0, this.heat - 1.5) / 12)), 1 - 0.58 * clamp((this.live.length - MAX * 0.5) / (MAX * 0.4), 0, 1)); }
  get embers() { let n = 0; for (const f of this.fires.values()) if (f.size < 0.5) n++; return n; } // small fires in fresh holes. A hundred of them would eat all the smoke there is room for
  get dim() { return 0.45 + 0.55 * this.room; } // light adds up, and twenty flashes in one place are a white screen
  // Holes our people get to see at last. A few at a time: a drone may find two hundred of them in one look.
  uncover() {
    const b = this.battle; if (!this.under.length || !b || !b.visAt) return; let n = 0;
    this.under = this.under.filter(q => { if (n >= FOUND || !b.visAt(q.x, q.y)) return true; n++; this.fresh.push(...q.marks); return false; });
  }
  settle() { if (this.fresh.length) { this.marks.push(...this.fresh); this.fresh.length = 0; } this.coat = BATCH; }
  kick(x, y, px) {
    const v = this.view; if (!v) return;
    const d = Math.hypot(x - (v.x0 + v.x1) / 2, y - (v.y0 + v.y1) / 2) / Math.max(20, (v.x1 - v.x0) / 2), near = px * clamp(v.scale / 7, 0.12, 1) / (1 + d * d);
    this.shake = Math.min(JOLT, this.shake + near * 0.3); this.roar = Math.min(1, this.roar + near / 90);
  }
  // Where the picture stands, in pixels from its place. held: the player has squads in his hand or aims at something, and must be able to hit what he clicks.
  // dt: seconds of the player and not of the battle, so that it rolls as slowly at four times the speed.
  sway(held = false, dt = 1 / 60) {
    this.held = held; this.swing += Math.min(dt || 0, 0.1); if ((!this.roar && !this.shake) || calmMotion()) return { x: 0, y: 0 }; const t = this.swing * TAU, roll = ROLL * smooth(0.04, 0.9, this.roar) * this.hush, push = this.shake * (1 - 0.85 * this.roar) * this.hush;
    return { x: roll * (0.62 * Math.sin(t * 0.62) + 0.38 * Math.sin(t * 1.07 + 1.3)) + push * 0.55 * Math.sin(t * 6.1), y: roll * (0.62 * Math.sin(t * 0.83 + 2.1) + 0.38 * Math.sin(t * 1.31)) + push * Math.cos(t * 5.3) };
  }

  // ---------- time ----------
  update(dt) {
    if (!(dt > 0)) { this.shake *= 0.8; this.roar *= 0.94; this.settle(); return; }
    dt = Math.min(dt, 0.25); this.time += dt; this.shake *= Math.exp(-dt * 7); if (this.shake < 0.05) this.shake = 0; this.roar *= Math.exp(-dt / 1.6); if (this.roar < 0.003) this.roar = 0; this.heat *= Math.exp(-dt / 1.2); this.hush += ((this.held ? HELD : 1) - this.hush) * (1 - Math.exp(-dt * 5));
    if ((this.coat -= dt) <= 0) { this.uncover(); this.settle(); } // craters in batches: every coat of paint costs the same, however many there are in it
    const b = this.battle, wind = (b && b.wind) || { x: 0.5, y: 0.15 };
    this.haze = 0;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i]; p.age += dt; if (p.age >= p.life) { this.drop(i); continue; } if (p.haze) this.haze++; if (p.age < 0) continue;     // still on its way
      const k = p.drag ? Math.exp(-p.drag * dt) : 1; p.vx *= k; p.vy *= k; p.x += (p.vx + wind.x * p.wind) * dt; p.y += (p.vy + wind.y * p.wind) * dt;
      if (p.vz || p.z > 0) {
        p.z += p.vz * dt; p.vz -= 9.8 * dt;
        if (p.z <= 0) {
          p.z = 0; p.vz = 0;
          if (p.kind === 'case') {
            this.cases[this.caseAt] = { x: p.x, y: p.y, ang: p.ang, r: p.r0, rgb: p.rgb }; this.caseAt = (this.caseAt + 1) % MAX_CASES; this.drop(i);
          } else if (p.kind === 'chunk') { p.vx *= 0.25; p.vy *= 0.25; p.life = Math.min(p.life, p.age + 0.7); p.drag = 6; }
        }
      }
    }
    if (!b) return; if ((this.lookIn -= dt) <= 0) this.look(); if (this.warnings.length) this.warnings = this.warnings.filter(w => w.until > (b.time || 0));
    if (b.time !== this.tick) { this.tick = b.time; this.lead = 0; } else this.lead = Math.min(0.1, this.lead + dt);
    this.burn(b, dt); this.fly(b); this.salvo(b); this.flights(b, dt); this.dust(b, dt); this.smoke(b, dt);
  }
  burn(b, dt) {
    for (const [k, p] of this.pyres) { // cartridges and shells going off in the flames
      if (p.until <= b.time) { this.pyres.delete(k); continue; } if (Math.random() > dt * 5.5 * clamp((p.until - b.time) / 16, 0.25, 1)) continue; const a = rnd(TAU), l = rnd(6, 22), x = p.x + rnd(-1.8, 1.8), y = p.y + rnd(-1.8, 1.8);
      this.flash(x, y, 'core', rnd(0.7, 1.8), 0.09); this.sparks(x, y, 4, 15); if (Math.random() < 0.6) this.add('tracer', x, y, { x1: x + Math.cos(a) * l, y1: y + Math.sin(a) * l, len: l, life: l / 90 + 0.045, rgb: '255,196,110', a: 0.9, r0: 1.5, layer: 'glow' }); if (Math.random() < 0.2) this.chunks(x, y, 3, 7, '60,54,46', 0.13);
    }
    for (const [k, f] of this.fires) {
      const left = f.until - b.time, big = f.size > 2; if (left <= (f.size > 1 ? -EMBERS : 0)) { this.fires.delete(k); continue; }
      if (left <= 0) { if (Math.random() < dt * 1.5 * (1 + left / EMBERS)) this.puff(f.x + rnd(-0.6, 0.6), f.y + rnd(-0.6, 0.6), Math.random() < 0.6 ? GREY : ASH, 0.4, f.size * rnd(1.1, 1.9), rnd(3, 5.5), 0.24, { wind: 1.7, vy: -0.2, drag: 0.1 }); continue; } // it smoulders on
      const q = f.size * clamp(left / 25, 0.35, 1);
      if (Math.random() < dt * 9)
        this.add('light', f.x + rnd(-0.8, 0.8) * q, f.y + rnd(-0.8, 0.8) * q, { spr: glow('flame' + ((Math.random() * 4) | 0)), r0: q * rnd(0.5, 0.9), r1: q * rnd(0.25, 0.5),
          life: rnd(0.25, 0.6), a: 0.8, ang: blow(b) + rnd(-0.6, 0.6), vx: wind(b).x * 0.6, vy: wind(b).y * 0.6 - 0.2, layer: 'glow' });
      if (f.size > 1 && Math.random() < dt * 2.2) this.sparks(f.x, f.y, 1, 3 * q);
      if (Math.random() < dt * (big ? 11 : 6))
        this.puff(f.x + rnd(-0.4, 0.4) * q, f.y + rnd(-0.4, 0.4) * q, Math.random() < 0.85 ? DARK : ASH, q * 0.45, q * rnd(1.7, 3.1), rnd(3.6, 7) * (big ? 1.6 : 1), big ? 0.66 : 0.56,
          { wind: big ? 3 : 2.7, vy: -0.3, vx: rnd(-0.2, 0.2), drag: 0.1 });
    }
  }
  // Rockets of a salvo on their last stretch: they come over from their own side of the field, each on a rope of smoke.
  salvo(b) {
    for (const p of (b.sides && b.sides.blue && b.sides.blue.pendingSupport) || []) if (HEAVY.has(p.kind) && !this.asked.has(p)) { this.asked.add(p); this.ours.push({ x: p.x, y: p.y, r: SUPPORT[p.kind].r + 14, until: (b.time || 0) + Math.max(0, p.eta) + 14 }); } // also while nobody watches this battle
    if (this.ours.length) this.ours = this.ours.filter(q => q.until > (b.time || 0)); if (!b.strikes || !b.strikes.length) { if (this.coming.size) this.coming.clear(); return; }
    for (const s of b.strikes) {
      const left = s.at - b.time; if (s.kind !== 'rocket' || left > 0.62 || left <= 0 || this.coming.has(s)) continue; this.coming.add(s); if (s.side !== 'blue' && b.visAt && !b.visAt(s.x, s.y)) continue;
      const a = (FROM[b.sides && b.sides[s.side] && b.sides[s.side].edge] ?? (s.side === 'blue' ? 0 : Math.PI)) + rnd(-0.09, 0.09), l = rnd(70, 95); this.add('rope', s.x - Math.cos(a) * l, s.y - Math.sin(a) * l, { x1: s.x, y1: s.y, len: left, life: left + 2.4, a: 0.9, r0: 1.1, r1: 2.6, wind: 1, ang: a, spr: trail((Math.random() * 3) | 0) });
      this.add('comet', s.x - Math.cos(a) * l, s.y - Math.sin(a) * l, { x1: s.x, y1: s.y, life: left, ang: a, a: 1, layer: 'glow' });
    }
  }
  // Around aircraft: dust under the rotor, smoke behind whoever is hit, a thin line behind the wings of a jet.
  flights(b, dt) {
    for (const a of b.aircraft || []) {
      const l = this.lead * (a.speed || 0), x = a.x + Math.cos(a.heading) * (a.state === 'on' ? 0 : l), y = a.y + Math.sin(a.heading) * (a.state === 'on' ? 0 : l), falls = a.state === 'falling', on = b.map.inside(x, y);
      if (smokes(a)) for (let n = dt * (falls ? 50 : 26) + Math.random(); n >= 1; n--) this.puff(x - Math.cos(a.heading) * 2 + rnd(-0.7, 0.7), y - Math.sin(a.heading) * 2 + rnd(-0.7, 0.7), Math.random() < 0.8 ? DARK : ASH, 1.1, rnd(2.4, falls ? 4.6 : 3.6), rnd(1.6, falls ? 3.8 : 3), 0.85, { wind: 1.4 });
      if (falls && Math.random() < dt * 30) this.add('light', x + rnd(-1, 1), y + rnd(-1, 1), { spr: glow('flame' + ((Math.random() * 4) | 0)), r0: rnd(1.4, 2.4), r1: 0.8, life: rnd(0.2, 0.45), a: 0.9, layer: 'glow' });
      if (a.kind === 'jet') { if (!falls) for (const s of [-1, 1]) this.puff(x - Math.cos(a.heading) * 5 - Math.sin(a.heading) * s * 5, y - Math.sin(a.heading) * 5 + Math.cos(a.heading) * s * 5, WHITE, 0.35, 1.1, 0.8, 0.3, { wind: 0 }); continue; }
      if (!on || falls) continue; const d = dustAt(b.map, x, y); if (b.map.buildingAt(x, y) >= 0) continue; // over a roof there is nothing to blow away
      for (let n = dt * (d.hard ? 7 : 20) + Math.random(); n >= 1; n--) { const q = rnd(TAU), r = rnd(3, 7), v = rnd(5, 10); this.puff(x + Math.cos(q) * r, y + Math.sin(q) * r, d.color, 0.5, rnd(1.5, 2.7), rnd(0.7, 1.5), d.hard ? 0.16 : d.water ? 0.3 : 0.3, { vx: Math.cos(q) * v, vy: Math.sin(q) * v, drag: 1.8, layer: 'ground' }); }
    }
    for (const c of b.crashes || []) if (!this.coming.has(c)) { this.coming.add(c); const left = c.time + 90 - (b.time || 0); if (left > 1 && !this.fell) this.fires.set(`c${c.x}`, { x: c.x, y: c.y, until: b.time + left, size: 2.3 }); } // a battle that is opened later
  }
  seen(p) { return p.side === 'blue' || p.vis; }
  // Where a projectile is right now: the simulation moves in tenths of a second, a shell crosses half the map in that time.
  spot(p) {
    if (p.time && (p.kind === 'indirect' || p.kind === 'thrown') && p.x0 !== undefined) {
      const u = clamp((p.t + this.lead) / p.time, 0, 1), peak = p.kind === 'indirect' ? 12 + p.time * p.time * 1.2 : 2 + p.time * 1.5;
      return { x: lerp(p.x0, p.tx, u), y: lerp(p.y0, p.ty, u), z: 4 * peak * u * (1 - u) };
    }
    const d = Math.hypot(p.tx - p.x, p.ty - p.y), v = Math.hypot(p.vx || 0, p.vy || 0), k = Math.min(this.lead * v, d);
    return { x: p.x + Math.cos(p.heading || 0) * k, y: p.y + Math.sin(p.heading || 0) * k, z: p.z || 0 };
  }
  fly(b) {
    const now = new Set();
    for (const p of b.projectiles || []) {
      if (!this.seen(p) || (p.kind !== 'rocket' && p.kind !== 'missile')) continue; now.add(p.id); const s = this.spot(p), t = this.trails.get(p.id);
      if (!t) { this.trails.set(p.id, { x: s.x, y: s.y }); continue; }
      const d = Math.hypot(s.x - t.x, s.y - t.y), n = Math.min(12, Math.floor(d / 1.3)); if (!n) continue;
      for (let i = 1; i <= n; i++)
        this.puff(lerp(t.x, s.x, i / n) + rnd(-0.1, 0.1), lerp(t.y, s.y, i / n) + rnd(-0.1, 0.1), WHITE, 0.2, rnd(0.6, 1.05), rnd(0.9, 1.9), 0.42);
      t.x = s.x; t.y = s.y;
    }
    for (const id of this.trails.keys()) if (!now.has(id)) this.trails.delete(id);
  }
  dust(b, dt) {
    const sees = b.visible && b.visible.blue;
    for (const v of b.vehicles || []) {
      const sp = Math.abs(v.speed || 0); if (sp < 1.2 || v.state !== 'ok' || !(v.side === 'blue' || (sees && sees.has(v.id)))) continue;
      const d = dustAt(b.map, v.x, v.y); if (d.water || Math.random() > dt * sp * (d.hard ? 0.5 : 1.8)) continue;
      const s = VEHICLE_SHAPE[v.type] || VEHICLE_SHAPE.mrap, back = v.speed > 0 ? -1 : 1, side = Math.random() < 0.5 ? -1 : 1,
        c = Math.cos(v.heading), q = Math.sin(v.heading), lx = back * (s.half - 0.9), ly = side * s.gauge;
      this.puff(v.x + lx * c - ly * q, v.y + lx * q + ly * c, d.color, 0.4, rnd(1.1, 2.1), rnd(0.9, 2), d.hard ? 0.2 : 0.4,
        { vx: back * c, vy: back * q, layer: 'ground' });
    }
  }
  // The smoke grid moves in steps of a metre, twice a second. A slow follow makes it drift.
  // Only smoke somebody on our side can see is drawn, also when we called it in ourselves: like shells, it lands unseen
  // where nobody is watching. Smoke blocks sight, so a cloud fills in from the edge we see.
  smoke(b, dt) {
    const m = b.map; if (!m || !m.smoke) return; const w = Math.ceil(m.w / CELL), h = Math.ceil(m.h / CELL);
    if (!this.field) { this.field = new Float32Array(w * h); this.goal = new Float32Array(w * h); this.fw = w; }
    if ((this.scanIn -= dt) <= 0) {
      this.scanIn = 0.2; const S = m.smoke, G = this.goal, F = this.field; this.cells.length = 0;
      const shows = (x, y, k) => !b.visAt || F[k] > 0.02 || (x > 0 && F[k - 1] > 0.02) || (x < w - 1 && F[k + 1] > 0.02) || (y > 0 && F[k - w] > 0.02)
        || (y < h - 1 && F[k + w] > 0.02) || b.visAt((x + 0.5) * CELL, (y + 0.5) * CELL);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * CELL * m.w + x * CELL, r = x * CELL + 1 < m.w ? 1 : 0, d = y * CELL + 1 < m.h ? m.w : 0,
          v = (S[i] + S[i + r] + S[i + d] + S[i + r + d]) / 4, k = y * w + x, on = v > 0.02 && shows(x, y, k);
        G[k] = on ? v : 0; if (on || F[k] > 0.02) this.cells.push(k); else F[k] = 0;
      }
    }
    const f = 1 - Math.exp(-dt * 2.4); for (const k of this.cells) this.field[k] += (this.goal[k] - this.field[k]) * f;
  }

  // ---------- drawing ----------
  draw(ctx, xf, layer) {
    const t = ctx.getTransform ? ctx.getTransform().a || 1 : 1, W = ctx.canvas ? ctx.canvas.width / t : 1440,
      H = ctx.canvas ? ctx.canvas.height / t : 900, { ox, oy, scale } = xf, base = ctx.globalAlpha;
    const v = this.view = { x0: -ox / scale, y0: -oy / scale, x1: (W - ox) / scale, y1: (H - oy) / scale, scale };
    ctx.save();
    if (layer === 'ground') { this.drawShades(ctx, xf, base); this.drawCases(ctx, xf, base); }
    let area = 0; const air = layer === 'air', hurry = 1 + this.thin; // under a barrage close by the old smoke goes first, so the picture keeps its pace
    // Smoke has no edges anybody could miss. When it covers the screen once over it is painted at half the size, a quarter of the work, and laid over the picture in one go.
    const sheet = air && this.area > (this.soft && this.soft.on ? 0.5 : 0.8) ? this.sheet(W, H) : null; if (air && this.soft) this.soft.on = !!sheet;
    if (air) {
      this.drawSmoke(sheet || ctx, xf, sheet ? 1 : base); area = this.veil;
      if (sheet) { for (const p of this.live) if (p.kind === 'puff' && p.layer === 'air' && p.age >= 0) area += this.drawPuff(sheet, p, xf, 1, hurry, W, H); ctx.globalAlpha = base; ctx.drawImage(this.soft.cv, 0, 0, W, H); }
      this.drawShells(ctx, xf, base);
    }
    if (layer === 'glow') { ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round'; this.drawFires(ctx, xf, base); }
    for (const p of this.live) {
      if (p.layer !== layer || p.age < 0) continue; if (p.kind === 'puff') { if (!sheet) area += this.drawPuff(ctx, p, xf, base, hurry, W, H); continue; }
      const u = p.age / p.life, x = ox + p.x * scale, y = oy + p.y * scale;
      if (p.kind === 'tracer') { this.drawTracer(ctx, p, xf, base); continue; }
      if (p.kind === 'streak') { this.drawStreak(ctx, p, xf, base, 1 - u); continue; }
      if (p.kind === 'rope') { this.drawRope(ctx, p, xf, base); continue; }
      if (p.kind === 'comet') { this.drawComet(ctx, p, xf, base, u); continue; }
      const r = (p.r0 + (p.r1 - p.r0) * (1 - (1 - u) * (1 - u))) * scale;
      if (p.x + r / scale < v.x0 || p.x - r / scale > v.x1 || p.y + r / scale < v.y0 || p.y - r / scale > v.y1) continue;
      if (p.kind === 'hint') { // laid over the picture and not added to it: red light on green grass would come out yellow
        const q = clamp(r, 5, p.r0 > 1.5 ? 16 : 12); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = base * p.a * (1 - u * u); ctx.drawImage(p.spr, x - q, y - q, q * 2, q * 2); ctx.globalCompositeOperation = 'lighter';
      }
      else if (p.kind === 'light') { ctx.globalAlpha = base * p.a * (1 - u); if (p.ang) this.turned(ctx, p.spr, x, y, r, p.ang); else ctx.drawImage(p.spr, x - r, y - r, r * 2, r * 2); }
      else if (p.kind === 'muzzle') {
        const q = Math.max(r, 5); ctx.globalAlpha = base * (1 - u * 0.6); ctx.save(); ctx.translate(x, y); ctx.rotate(p.ang);
        ctx.drawImage(p.spr, -q, -q, q * 2, q * 2); ctx.restore();
      }
      else if (p.kind === 'spark') {
        ctx.globalAlpha = base * p.a * (1 - u); ctx.strokeStyle = 'rgb(255,214,130)'; ctx.lineWidth = Math.max(0.8, scale * 0.05); ctx.beginPath();
        ctx.moveTo(x, y); ctx.lineTo(x - p.vx * 0.03 * scale, y - p.vy * 0.03 * scale); ctx.stroke();
      }
      else if (p.kind === 'ring') { ctx.globalAlpha = base * p.a * (1 - u); ctx.drawImage(p.spr, x - r, y - r, r * 2, r * 2); }
      else if (p.kind === 'burst') { ctx.globalAlpha = base * p.a * (1 - u * u); this.turned(ctx, p.spr, x, y, r, p.ang); }
      else if (p.kind === 'chunk' || p.kind === 'case')
        this.drawBit(ctx, p, x, y, scale, base * (p.kind === 'chunk' && p.z <= 0 ? clamp((p.life - p.age) / 0.7, 0, 1) : 1));
    }
    if (air) { this.area = area / (W * H); this.thin += (clamp(this.area / SCREENS - 1, 0, 1.4) - this.thin) * 0.06; }
    ctx.restore();
  }
  // The pixels it covers come back: that is what smoke costs.
  drawPuff(ctx, p, { ox, oy, scale }, base, hurry, W, H) {
    const v = this.view, u = p.age / p.life, r = (p.r0 + (p.r1 - p.r0) * (1 - (1 - u) * (1 - u))) * scale, m = r / scale; if (r < 0.6 || p.x + m < v.x0 || p.x - m > v.x1 || p.y + m < v.y0 || p.y - m > v.y1) return 0;
    const q = u < 0.12 ? u : Math.min(1, 0.12 + (u - 0.12) * hurry); if (q >= 0.985) return 0; ctx.globalAlpha = base * p.a * (q < 0.12 ? q / 0.12 : 1 - ((q - 0.12) / 0.88) ** 1.4);
    ctx.drawImage(p.spr, ox + p.x * scale - r, oy + p.y * scale - r, r * 2, r * 2); return Math.min(2 * r, W) * Math.min(2 * r, H);
  }
  sheet(W, H) {
    const w = Math.ceil(W / 2), h = Math.ceil(H / 2); if (!this.soft || this.soft.cv.width !== w || this.soft.cv.height !== h) { const cv = makeCanvas(w, h); this.soft = { cv, c: cv.getContext('2d'), on: false }; }
    const { c } = this.soft; c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.clearRect(0, 0, w, h); c.setTransform(w / W, 0, 0, h / H, 0, 0); return c;
  }
  turned(ctx, pic, x, y, r, a) { ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.drawImage(pic, -r, -r, r * 2, r * 2); ctx.restore(); }
  drawBit(ctx, p, x, y, scale, a) {
    const s = p.r0 * scale; if (s < 0.5) return; const up = p.z * scale * 0.35;
    if (p.z > 0.1) {
      ctx.globalAlpha = a * 0.25; ctx.fillStyle = 'rgb(12,12,10)'; ctx.fillRect(x + p.z * scale * 0.2 - s / 2, y + p.z * scale * 0.25 - s / 2, s, s);
    }
    ctx.globalAlpha = a; ctx.fillStyle = `rgb(${p.rgb})`; ctx.save(); ctx.translate(x, y - up); ctx.rotate(p.ang + p.age * 9 * (p.z > 0 ? 1 : 0));
    ctx.fillRect(-s, -s * 0.5, s * 2, p.kind === 'case' ? s * 0.8 : s * 1.3); if (p.kind === 'chunk' && s > 1.2) { ctx.fillStyle = 'rgba(255,236,200,0.22)'; ctx.fillRect(-s, -s * 0.5, s * 1.3, s * 0.6); } ctx.restore();
  }
  drawCases(ctx, xf, base) {
    if (xf.scale < 7) return; const v = this.view, s = xf.scale; ctx.globalAlpha = base * 0.85;
    for (const c of this.cases) {
      if (!c || c.x < v.x0 || c.x > v.x1 || c.y < v.y0 || c.y > v.y1) continue;
      const x = xf.ox + c.x * s, y = xf.oy + c.y * s, l = c.r * s, dx = Math.cos(c.ang) * l, dy = Math.sin(c.ang) * l;
      ctx.strokeStyle = `rgb(${c.rgb})`; ctx.lineWidth = Math.max(0.8, l * 0.7); ctx.beginPath(); ctx.moveTo(x - dx, y - dy);
      ctx.lineTo(x + dx, y + dy); ctx.stroke();
    }
  }
  drawTracer(ctx, p, xf, base) {
    const fl = Math.max(0.02, p.life - 0.045), head = Math.min(1, p.age / fl), // a short dash that flies, and runs into the ground where it lands
      tail = lerp(Math.max(0, head - Math.min(0.55, 16 / Math.max(1, p.len))), 1, clamp((p.age - fl) / 0.045, 0, 1));
    if (tail >= head) return;
    const s = xf.scale, x = q => xf.ox + (p.x + (p.x1 - p.x) * q) * s, y = q => xf.oy + (p.y + (p.y1 - p.y) * q) * s;
    ctx.strokeStyle = `rgb(${p.rgb})`; ctx.globalAlpha = base * p.a * 0.35; ctx.lineWidth = p.r0 * 2.6; ctx.beginPath(); ctx.moveTo(x(tail), y(tail));
    ctx.lineTo(x(head), y(head)); ctx.stroke();
    ctx.globalAlpha = base * p.a; ctx.lineWidth = p.r0; ctx.beginPath(); ctx.moveTo(x(lerp(tail, head, 0.35)), y(lerp(tail, head, 0.35)));
    ctx.lineTo(x(head), y(head)); ctx.stroke();
  }
  // Brightest where it lands, nothing at the other end.
  drawStreak(ctx, p, xf, base, a) {
    const s = xf.scale, x = q => xf.ox + (p.x + (p.x1 - p.x) * q) * s, y = q => xf.oy + (p.y + (p.y1 - p.y) * q) * s; ctx.strokeStyle = `rgb(${p.rgb})`;
    for (const [from, k, w] of [[0.75, 0.12, 1], [0.5, 0.28, 1], [0.27, 0.55, 1.15], [0.1, 1, 1.3]]) {
      ctx.globalAlpha = base * p.a * a * k; ctx.lineWidth = p.r0 * w; ctx.beginPath(); ctx.moveTo(x(from + 0.25), y(from + 0.25));
      ctx.lineTo(x(from), y(from)); ctx.stroke();
    }
  }
  // The smoke a rocket leaves behind on its way in: one long picture, uncovered while it flies (len seconds), then it widens and thins. The side in the sun stays up.
  drawRope(ctx, p, xf, base) {
    const s = xf.scale, head = Math.min(1, p.age / p.len), old = clamp((p.age - p.len) / (p.life - p.len), 0, 1), l = Math.hypot(p.x1 - p.x, p.y1 - p.y) * s, h = Math.max(1.6, lerp(p.r0, p.r1, Math.sqrt(old)) * s), W = p.spr.width, w = Math.max(1, Math.round(W * head)); // the thick end is the end that has landed
    ctx.save(); ctx.translate(xf.ox + p.x1 * s, xf.oy + p.y1 * s); ctx.rotate(p.ang); if (Math.cos(p.ang) < 0) ctx.scale(1, -1); ctx.globalAlpha = base * p.a * (1 - old) ** 1.3; ctx.drawImage(p.spr, W - w, 0, w, p.spr.height, -l, -h, l * head, h * 2); ctx.restore();
  }
  drawComet(ctx, p, xf, base, u) {
    const s = xf.scale, x = xf.ox + lerp(p.x, p.x1, u) * s, y = xf.oy + lerp(p.y, p.y1, u) * s, l = Math.max(16, 7 * s), h = Math.max(3.2, 0.8 * s), r = Math.max(6, 2.4 * s);
    ctx.globalAlpha = base * 0.7; ctx.drawImage(glow('light'), x - r, y - r, r * 2, r * 2); ctx.save(); ctx.translate(x, y); ctx.rotate(p.ang); ctx.globalAlpha = base; ctx.drawImage(glow('comet'), -l * 0.94, -h, l, h * 2); ctx.restore();
  }
  // What burns: tongues that change ten times a second, and the light they throw on the ground, which is most of what you see of it at night.
  drawFires(ctx, xf, base) {
    const b = this.battle, v = this.view, s = xf.scale; if (!b) return;
    for (const f of this.fires.values()) {
      const left = f.until - (b.time || 0), far = f.size * 9; if (f.x + far < v.x0 || f.x - far > v.x1 || f.y + far < v.y0 || f.y - far > v.y1) continue; const x = xf.ox + f.x * s, y = xf.oy + f.y * s, n = Math.floor(this.time * 11 + f.x), wave = 0.86 + 0.14 * Math.sin(this.time * 9 + f.x) * Math.sin(this.time * 5.3), dark = this.sun.night;
      if (left <= 0) { const r = f.size * 1.1 * s; ctx.globalAlpha = base * clamp(1 + left / EMBERS, 0, 1) * (0.1 + 0.3 * dark) * wave; ctx.drawImage(glow('light'), x - r, y - r, r * 2, r * 2); continue; }
      const q = f.size * clamp(left / 25, 0.35, 1), g = q * (3.2 + 4.2 * dark) * wave * s; ctx.globalAlpha = base * (0.22 + 0.42 * dark) * wave; ctx.drawImage(glow('light'), x - g, y - g, g * 2, g * 2);
      for (let k = 0; k < (f.size > 1 ? 3 : 1); k++) { const a = k * 2.1 + f.x, r = q * (k ? 0.7 : 1.15) * (0.85 + 0.3 * (((n + k * 5) * 7) % 5) / 5) * s, o = k ? q * 0.5 * s : 0; ctx.globalAlpha = base * 0.85; this.turned(ctx, glow('flame' + ((n + k) & 3)), x + Math.cos(a) * o, y + Math.sin(a) * o, r, blow(b) + ((n * 3 + k * 5) % 7 - 3) * 0.13); }
    }
  }
  // Large clouds throw a soft shadow. Not when smoke lies over the whole screen: then there is no sun to see, and no time either.
  // With a sky full of smoke most of the small clouds throw none: nobody can tell their shadows apart.
  drawShades(ctx, xf, base) {
    if (this.area > 1 || this.sun.night > 0.6) return; const v = this.view, s = xf.scale, L = this.sun, many = clamp(1.4 - this.live.length / 500, 0.3, 1); let n = 0; const one = (x, y, r, a, k) => { const X = x + L.x * L.len * (1 + r * 0.45), Y = y + L.y * L.len * (1 + r * 0.45); if (X + r < v.x0 || X - r > v.x1 || Y + r < v.y0 || Y - r > v.y1) return; n++; ctx.globalAlpha = base * a * L.shade; ctx.drawImage(cloud(SHADE, k & 3), xf.ox + (X - r) * s, xf.oy + (Y - r) * s, r * 2 * s, r * 2 * s); };
    for (const p of this.live) { if (n >= SHADES) return; if (p.life * 97 % 1 > many || p.kind !== 'puff' || p.layer !== 'air' || p.haze || p.r1 < 2.5 || p.age < 0) continue; const u = p.age / p.life, r = p.r0 + (p.r1 - p.r0) * (1 - (1 - u) * (1 - u)); if (r > 1.2) one(p.x, p.y, r, p.a * (1 - u ** 1.4) * 0.7, p.x | 0); }
    for (let i = 0; i < this.cells.length && n < SHADES; i += Math.max(1, Math.ceil(this.cells.length / SHADES))) { const k = this.cells[i], d = this.field[k]; if (d > 0.1) one((k % this.fw + 0.5) * CELL, (((k / this.fw) | 0) + 0.5) * CELL, 3.6, Math.min(0.8, d) * 0.6, k); }
  }
  drawSmoke(ctx, xf, base) {
    this.veil = 0; if (!this.cells.length) return;
    const v = this.view, s = xf.scale, count = this.cells.length, many = count > 900, most = count > 2600, pics = SCREEN.map(c => [0, 1, 2, 3].map(i => cloud(c, i, CALM))), t = this.time, F = this.field, sun = 2 * this.fw + (this.sun.x > 0 ? 1 : -1);
    for (const k of this.cells) {
      const d = this.field[k]; if (d < 0.03) continue; const cx = k % this.fw, cy = (k / this.fw) | 0; if (most ? (cx & 1) || (cy & 1) : many && (cx + cy) & 1) continue;
      const h1 = Math.sin(k * 12.9898) * 43758.5453, j = h1 - Math.floor(h1), a = t * (0.35 + j * 0.4) + k,
        r = (most ? 4.7 : many ? 3.5 : 2.7) + j * 1.1 + Math.sin(a * 0.7) * 0.3, x = (cx + 0.5) * CELL + Math.cos(a) * 0.7 + (j - 0.5),
        y = (cy + 0.5) * CELL + Math.sin(a * 0.8) * 0.7;
      if (x + r < v.x0 || x - r > v.x1 || y + r < v.y0 || y - r > v.y1) continue; ctx.globalAlpha = base * Math.min(0.8, d * 0.78);
      const edge = 0.06 + j * 0.3, pic = pics[(F[k - sun] || 0) < edge ? 0 : (F[k + sun] || 0) < edge ? 2 : 1][(j * 977) & 3]; ctx.drawImage(pic, // the side of the sun, the middle, the side in the shade
         xf.ox + (x - r) * s, xf.oy + (y - r) * s, r * 2 * s, r * 2 * s); this.veil += 4 * r * r * s * s;
    }
  }
  drawShells(ctx, xf, base) {
    const b = this.battle; if (!b || !b.projectiles) return; const s = xf.scale;
    for (const p of b.projectiles) {
      if (!this.seen(p) || p.dead) continue;
      const q = this.spot(p), x = xf.ox + q.x * s, y = xf.oy + q.y * s, c = Math.cos(p.heading || 0), n = Math.sin(p.heading || 0);
      ctx.globalAlpha = base; ctx.lineCap = 'round';
      if (p.kind === 'thrown' || p.kind === 'indirect') {
        const r = Math.max(1.4, s * (p.kind === 'thrown' ? 0.09 : 0.12)) * (1 + q.z * 0.02), up = q.z * s * 0.3; ctx.globalAlpha = base * 0.3;
        ctx.fillStyle = '#0d0f0c'; ctx.beginPath(); ctx.ellipse(x + q.z * s * 0.16, y + q.z * s * 0.2, r, r * 0.8, 0, 0, TAU); ctx.fill();
        ctx.globalAlpha = base; ctx.fillStyle = p.weapon === 'smokeg' || p.weapon === 'smokeshell' ? '#b9bdb2' : '#2d3126'; ctx.beginPath();
        ctx.arc(x, y - up, r, 0, TAU); ctx.fill(); ctx.strokeStyle = 'rgba(233,230,218,0.55)'; ctx.lineWidth = 0.7; ctx.stroke();
      } else if (p.kind === 'shell') {
        ctx.strokeStyle = `rgb(${TRACER[p.side] || TRACER.blue})`; ctx.lineWidth = p.weapon === 'tankgun' ? 3 : 2; ctx.beginPath(); ctx.moveTo(x, y);
        const l = Math.min(9, Math.hypot(q.x - (p.x0 ?? q.x), q.y - (p.y0 ?? q.y))); ctx.lineTo(x - c * l * s, y - n * l * s); ctx.stroke();
      }
      else {
        const l = Math.max(5, 0.9 * s); ctx.strokeStyle = '#33382b'; ctx.lineWidth = Math.max(2, s * 0.14); ctx.beginPath();
        ctx.moveTo(x + c * l * 0.5, y + n * l * 0.5); ctx.lineTo(x - c * l * 0.5, y - n * l * 0.5); ctx.stroke();
        ctx.globalCompositeOperation = 'lighter'; const r = Math.max(5, s * 0.75);
        ctx.drawImage(glow('core'), x - c * l * 0.6 - r, y - n * l * 0.6 - r, r * 2, r * 2); ctx.globalCompositeOperation = 'source-over';
      }
    }
  }
}
const wind = b => b.wind || { x: 0.5, y: 0.15 }, blow = b => Math.atan2(wind(b).y, wind(b).x) || 0.01;

// ---------- replay ----------
// Drawn from the age of the event alone, so scrubbing back and forth always shows the same picture.
export function drawReplayShots(ctx, xf, shots) {
  const s = xf.scale, base = ctx.globalAlpha; ctx.save(); ctx.lineCap = 'round';
  for (const e of shots) {
    const u = clamp((e.age || 0) / 0.16, 0, 1), x0 = xf.ox + e.x * s, y0 = xf.oy + e.y * s, x1 = xf.ox + e.tx * s, y1 = xf.oy + e.ty * s,
      a = Math.max(0, u - 0.35), h = Math.min(1, u + 0.35);
    ctx.globalAlpha = base * (1 - u * 0.7); ctx.strokeStyle = `rgb(${TRACER[e.side] || TRACER.blue})`; ctx.lineWidth = 1.5; ctx.beginPath();
    ctx.moveTo(lerp(x0, x1, a), lerp(y0, y1, a)); ctx.lineTo(lerp(x0, x1, h), lerp(y0, y1, h)); ctx.stroke();
    if (u < 0.4) { const r = Math.max(5, s * 0.7); ctx.drawImage(glow('core'), x0 - r, y0 - r, r * 2, r * 2); }
  }
  ctx.restore();
}
// Smoke and flame over wrecks, looping with the replay clock.
export function drawReplayFires(ctx, xf, wrecks, time) {
  const s = xf.scale, base = ctx.globalAlpha; ctx.save();
  for (const w of wrecks) {
    const big = w.type === 'truck' ? 1.8 : 1, x = xf.ox + w.x * s, y = xf.oy + w.y * s, f = (0.9 + 0.25 * Math.sin(time * 9 + w.x)) * s * big; ctx.globalAlpha = base * 0.7; // a truck burns with its load
    ctx.drawImage(glow('flame' + (Math.floor(time * 11 + w.x) & 3)), x - f, y - f, f * 2, f * 2);
    for (let i = 0; i < 5; i++) {
      const u = (time * 0.28 + i / 5) % 1, r = (0.7 + 2.3 * u) * s * big, px = x + u * 3.4 * s, py = y + (Math.sin(i * 2.4) * 0.5 - u * 0.4) * s;
      ctx.globalAlpha = base * 0.5 * Math.min(1, u * 6) * (1 - u); ctx.drawImage(cloud(DARK, i % 3), px - r, py - r, r * 2, r * 2);
    }
  }
  ctx.restore();
}
export function drawReplayBlasts(ctx, xf, blasts) {
  const s = xf.scale, base = ctx.globalAlpha; ctx.save();
  for (const e of blasts) {
    const age = e.age === undefined ? 0.2 : e.age, u = clamp(age / 1.2, 0, 1), x = xf.ox + e.x * s, y = xf.oy + e.y * s,
      R = Math.max(4, (e.r || 4) * s), pic = cloud(ASH, Math.abs(Math.round(e.x)) % 3), r = R * (0.5 + 0.9 * Math.sqrt(u));
    ctx.globalAlpha = base * 0.85 * (1 - u); ctx.drawImage(pic, x - r, y - r, r * 2, r * 2);
    if (age < 0.35) { const f = 1 - age / 0.35, q = R * 0.9; ctx.globalAlpha = base * f; ctx.drawImage(glow('core'), x - q, y - q, q * 2, q * 2); }
  }
  ctx.restore();
}
