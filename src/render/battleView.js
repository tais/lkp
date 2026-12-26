// The battlefield as the player sees it: painted ground, our own people, the enemies in sight right now, and on top
// of that the shapes of those we saw before or were told about, and the pencil layer with what we plan (blue).
//
// Rule of this file: outside the replay, enemy squads, soldiers and vehicles are only read through
// battle.visible.blue. Everything else about the enemy comes from battle.sides.blue.contacts. Aircraft are the exception: the whole field sees them.
import { drawFloors, drawUpstairs, FROM as NUMBERS_FROM } from './floors.js';
import { Sight } from './sight.js';
import { FieldWorks } from './fieldworks.js';
import { Skies, ROTOR, BADLY_HIT } from './aircraft.js';
import { TAU, clamp, lerp, smooth, dist, angleDiff } from '../core/math.js';
import { SELECTED, groupColor } from '../core/constants.js';
import { SUPPORT } from '../data/units.js';
import { WEAPONS } from '../data/weapons.js';
import { T } from '../data/tiles.js';
import { pencilLine, pencilCircle, pencilText, pencilArrowHead, seedOf, wobbleAt, RED_PENCIL, BLUE_PENCIL,
  HAND_FONT } from './pencil.js';
import { SpriteBank, SYMBOLS, strokeSymbol, strikeOut, symbolFor, poseOf, gunOf, variantOf, VEHICLE_SHAPE } from './sprites.js';
import { Terrain, keepOpening, daylight, battleHour } from './terrain.js';
import { drawReplayShots, drawReplayBlasts, drawReplayFires, warmEffects, marksOf, bloodOf } from './effects.js';
import { changesBy, groundAfter, drives } from '../tactical/replay.js';
import { bears } from '../tactical/movement.js';
import { losTo, stopTo } from '../tactical/height.js';
import { Supplies, loadsOf } from './supplies.js';
import { Foes } from './foes.js';
import { near as GRAB } from './lastseen.js';

const CAPS = '"DIN Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif', TEXT = '"Avenir Next", "Segoe UI", system-ui, sans-serif';
const INK = '#1c1f1a', PAPER = '#e6dfcc', LIGHT = '#e9e6da', AMBER = '#e0a030', SIDE = { blue: '#4d8fd6', red: '#d8452e' };
const HALO = 'rgba(24,26,20,0.42)';                         // under pencil lines, so they hold on grass and at night
const reach = kind => (SUPPORT[kind] && SUPPORT[kind].r) || 15, FLIES = new Set(['airstrike', 'gunship']);   // metres a call covers, and which calls an air defence can stop
const AT_REST = new Set(['defend', 'ambush']);
// What stands on a small plate: the number in the name of the team, in the colour of its task force. That is how the list of squads has it as well.
const tagOf = q => (/(\d+)$/.exec(q.name || '') || [])[1] || String(q.number || ''), inOrder = (p, q) => (p.groupId === q.groupId ? tagOf(p) - tagOf(q) || p.number - q.number : (p.number || 0) - (q.number || 0));
const LOW = 0.25, runsDry = q => !q.stores && !(q.filling > 0) && q.ammo !== undefined && q.ammo < LOW; // of their ammunition: then they say so on the radio as well
const MARK = { dry: AMBER, pinned: AMBER, shaken: AMBER, refusing: '#d8452e', broken: '#d8452e', waiting: BLUE_PENCIL, reloading: '#a3a694' };
const INWARD = { west: [1, 0], east: [-1, 0], north: [0, 1], south: [0, -1] };
export const gunsOf = p => Math.max(1, p.n || 1); // batteries behind one call
const spanOf = (kind, n) => reach(kind) * (1 + 0.14 * (Math.min(n, 8) - 1)); // the circle of n batteries on one spot: while you aim, on the plan and on its way
const SLIDE = 0.25;                                          // seconds a plate takes to its new place
const MANY = 10, CELL_H = 17, ROW = 6;                      // more teams than this get small plates while the whole field is on the screen
const onField = s => s.state !== 'dead' && s.state !== 'gone';
const OUT_OF_IT = new Set(['dead', 'down', 'surrendered', 'destroyed', 'abandoned']);
// Notes in red pencil must stay readable on desert sand as well as at night: a lighter red on a dark edge.
const NOTE_RED = '#ff8f78', NOTE_HALO = 'rgba(20,20,16,0.88)';
// The marks themselves lie on red roofs, on grass and at night, and some players cannot tell red from green: it is the
// difference between light and dark that has to carry them.
const MARK_RED = '#f4694f', MARK_HALO = 'rgba(20,20,16,0.72)';

// The two marks a vehicle leaves between two places.
function ruts(map, type, x0, y0, x1, y1, time) {
  const S = VEHICLE_SHAPE[type] || VEHICLE_SHAPE.mrap, tracked = type === 'tank' || type === 'ifv' || type === 'aa', t = map.tile(x1, y1),
    d = dist(x0, y0, x1, y1) || 1, hard = t === T.ROAD || t === T.PAVEMENT || t === T.CONCRETE || t === T.BRIDGE;
  if (hard && !tracked) return [];
  const nx = -(y1 - y0) / d * S.gauge, ny = (x1 - x0) / d * S.gauge;
  return [-1, 1].map(k => ({ kind: 'track', x: (x0 + x1) / 2 + nx * k, y: (y0 + y1) / 2 + ny * k, r: Math.max(1.6, d / 2 + 0.3),
    ax: x0 + nx * k, ay: y0 + ny * k, bx: x1 + nx * k, by: y1 + ny * k, w: tracked ? 0.52 : 0.28, a: hard ? 0.13 : tracked ? 0.34 : 0.24, seed: 1, t: time }));
}
// Everything that left a mark on the ground during a recorded battle, the oldest first.
function groundMarks(rec, map) {
  const list = drives(rec).flatMap(d => ruts(map, d.type, d.x0, d.y0, d.x1, d.y1, d.t));
  for (const e of rec.explosions) list.push(...marksOf(e, map, e.t));
  for (const h of rec.hits) list.push(bloodOf(h.x, h.y, h.fatal, h.t));
  return list.sort((p, q) => p.t - q.t);
}

export class BattleView {
  constructor(battle) {
    this.battle = battle; this.spec = battle.spec || {}; this.terrain = null; this.bank = null; this.fx = null; this.xf = null;
    this.motion = new Map(); this.marks = new Map(); this.seen = new Map(); this.labels = new Map(); this.slides = new Map(); this.placed = []; this.hits = [];
    this.simTime = -1; this.since = 0; this.tickLen = 0.1; this.lookIn = 0; this.time = 0; this.disposed = false; this.replayLast = null;
    this.replaying = false; this.arcs = new Map(); this.widths = new Map(); this.sights = new Map(); this.sky = null;
    // The ground as the battle began. This view may be opened much later, and the countryside around it is painted from it too.
    if (battle.map) keepOpening(battle.map);
    this.stores = new Supplies(battle); this.crowd = false; this.packs = new Map(); this.stack = [];
    this.dug = battle.map ? new FieldWorks(battle) : null; this.skies = null; this.colors = new Map(); this.foes = new Foes(this);
  }
  get works() { return this.dug ? this.dug.list : []; }
  // Arrows at the edge of the screen for enemies who just came in sight where the player is not looking: see docs/CONTRACT.md.
  get edgeFoes() { return this.foes.edge; }
  dispose() {
    this.disposed = true; if (this.terrain) this.terrain.dispose();
    if (this.bank) this.bank.dispose(); if (this.skies) this.skies.dispose(); if (this.dug) this.dug.dispose(); this.foes.dispose(); this.terrain = this.bank = this.fx = this.skies = null; this.motion.clear(); this.marks.clear(); this.labels.clear(); this.slides.clear();
    this.seen.clear(); this.arcs.clear(); this.sights.clear(); this.hits = []; this.placed = [];
  }

  // Heavy things are made on the first look, so battles nobody watches cost nothing.
  open() {
    if (this.terrain) return;
    const b = this.battle, hull = (x, y) => (b.vehicles || []).some(v => {
      if (v.state !== 'destroyed') return false;
      const c = Math.cos(v.heading), s = Math.sin(v.heading), dx = x - v.x, dy = y - v.y, S = VEHICLE_SHAPE[v.type] || VEHICLE_SHAPE.tank;
      return Math.abs(dx * c + dy * s) < S.half + 0.6 && Math.abs(dy * c - dx * s) < S.gauge + 1;
    });
    this.terrain = new Terrain(b.map, this.spec, { canSee: b.visAt ? (x, y) => b.visAt(x, y) : null, isHull: hull, tiles: keepOpening(b.map) });
    this.bank = new SpriteBank(this.terrain.light); this.skies = new Skies(this.terrain.light); this.warm = warmEffects(b.map);
  }

  // ---------- frame set-up ----------
  begin(ctx, xf, view, dt) {
    this.open();
    const m = ctx.getTransform ? ctx.getTransform() : null, dpr = (m && m.a) || (view && view.dpr) || 1,
      cw = ctx.canvas ? ctx.canvas.width / dpr : 1440, ch = ctx.canvas ? ctx.canvas.height / dpr : 900;
    const old = this.xf; this.pan = old && old.scale === xf.scale && Math.abs(xf.ox - old.ox) + Math.abs(xf.oy - old.oy) < 90 ? [xf.ox - old.ox, xf.oy - old.oy] : null; this.frameNo = (this.frameNo || 0) + 1;   // pan: how the picture moved since the last frame, null after a zoom or a jump
    this.xf = { ox: xf.ox, oy: xf.oy, scale: xf.scale }; this.dpr = dpr; this.w = cw; this.h = ch; this.base = ctx.globalAlpha; this.dt = dt;
    this.time += dt; this.hits.length = 0; this.covers = (view && view.covers) || []; this.placed = [...this.covers]; // nothing should be written under a panel
    this.v = { x0: -xf.ox / xf.scale, y0: -xf.oy / xf.scale, x1: (cw - xf.ox) / xf.scale, y1: (ch - xf.oy) / xf.scale };
    // Figures shrink more slowly than the map, so a man is still a man when the whole village fits on screen.
    const s = xf.scale; this.man = s >= 12 ? s : 12 * Math.pow(s / 12, 0.45); this.car = s >= 6 ? s : 6 * Math.pow(s / 6, 0.55);
    // At middle distances men drown in furniture and shadows: there they are drawn a little larger and with a firmer outline.
    this.boost = smooth(6, 8, s) * (1 - smooth(14, 19, s)); this.figure = this.man * (1 + 0.15 * this.boost);
    // On a larger field the same zoom shows more of the countryside, not smaller streets: men stay men until the whole of it fits on the screen.
    const map = this.battle.map, k = this.far = clamp(256 / ((map && map.w) || 256), 0.6, 1); this.symbols = 1 - smooth(1.75 * k, 2.6 * k, s);
    let mine = 0; for (const q of this.battle.squads || []) if (q.side === 'blue' && q.active !== false) mine++; if (mine > MANY) this.crowd = true; this.brief = (this.crowd && s < 5.5) || (mine > 6 && s < 2.7);
    this.colors.clear(); for (const g of (view && view.groups) || []) this.colors.set(g.id, groupColor(g));
    this.bank.begin(); return s;
  }
  X(x) { return this.xf.ox + x * this.xf.scale; }
  Y(y) { return this.xf.oy + y * this.xf.scale; }
  onScreen(x, y, pad = 4) { const v = this.v; return x > v.x0 - pad && x < v.x1 + pad && y > v.y0 - pad && y < v.y1 + pad; }

  // The colour of the task force a squad belongs to, as on the map of the world. Blue when nobody has told us.
  colorOf(q) { return (q && this.colors.get(q.groupId)) || SIDE.blue; }

  // The simulation moves ten times a second. Every unit glides from where it was drawn to where it is.
  track(dt) {
    const b = this.battle, t = b.time || 0; this.since += dt; const ticked = t !== this.simTime, passed = Math.max(0.1, t - this.simTime);
    if (passed > 1) this.slides.clear();                              // nobody looked for a while: then nothing slides from where it was
    if (ticked) { if (this.simTime >= 0) this.tickLen = lerp(this.tickLen, clamp(this.since, 0.012, 0.16), 0.3); this.since = 0; this.simTime = t; }
    const u = Math.min(1, (this.since + dt) / this.tickLen);        // this frame counts too, or nobody moves when every frame has a tick in it
    const follow = (id, x, y, a, extra) => {
      let m = this.motion.get(id);
      if (!m) {
        m = { x, y, a, e: extra, fx: x, fy: y, fa: a, fe: extra, tx: x, ty: y, ta: a, te: extra, gait: 0, speed: 0, alpha: 0 };
        this.motion.set(id, m);
      }
      if (ticked || x !== m.tx || y !== m.ty) {
        const jump = Math.hypot(x - m.tx, y - m.ty); m.speed = lerp(m.speed, jump < 4 ? jump / passed : 0, 0.5); m.fx = m.x; m.fy = m.y; m.fa = m.a;
        m.fe = m.e; m.tx = x; m.ty = y; m.ta = a; m.te = extra;
        if (jump > 4 || b.phase === 'deploy' || m.now === false) { m.fx = x; m.fy = y; m.fa = a; m.fe = extra; m.speed = 0; }
      }
      const nx = lerp(m.fx, m.tx, u), ny = lerp(m.fy, m.ty, u); m.gait += Math.hypot(nx - m.x, ny - m.y); m.x = nx; m.y = ny;
      m.a = m.fa + angleDiff(m.fa, m.ta) * u; m.e = m.fe + angleDiff(m.fe, m.te) * u;
      return m;
    };
    if (this.skies) this.skies.follow(b.aircraft, ticked, u, dt);
    const sees = (b.visible && b.visible.blue) || new Set(), fx = this.fx, step = dt * 2.6; this.lookIn -= dt;
    const look = this.lookIn <= 0; if (look) this.lookIn = 0.8; const fresh = passed < 1 && this.ran;   // false after a while away from this battle
    this.ran = true; this.nowTime = t; this.foes.begin(dt, this.since < 0.3);
    this.men = []; this.dead = []; this.cars = []; this.wrecks = [];
    for (const s of b.soldiers || []) {
      if (s.crew || s.state === 'gone') { if (s.side === 'blue') continue; }
      const own = s.side === 'blue', now = own || sees.has(s.id);
      const lies = own ? s.state === 'dead' && !s.crew && s : s.crew ? null : this.recall(s, now, look, fresh, fx && fx.deadSeen.has(s.id));
      if (lies) {
        const m = follow(s.id, lies.x, lies.y, lies.facing || 0, 0); m.alpha = 1; m.now = false;
        if (this.onScreen(m.x, m.y)) this.dead.push({ s: lies, m }); continue;
      }
      if (now && !s.crew && s.state !== 'gone' && s.state !== 'dead') {
        const m = follow(s.id, s.x, s.y, s.facing || 0, 0); m.alpha = Math.min(1, m.alpha + (own ? 1 : step * 2)); m.stance = s.stance; if (!own) this.foes.see(s, m, false, fresh); m.now = true;
        if (this.onScreen(m.x, m.y)) this.men.push({ s, m, own });
      }
      else { const m = this.motion.get(s.id); if (m && !this.foes.lose(s.id, m)) m.alpha = 0; } // lost from sight: a pale shape where he was last seen
    }
    for (const c of b.vehicles || []) {
      if (c.gone) continue;
      const own = c.side === 'blue', now = own || sees.has(c.id),
        lies = own ? c.state === 'destroyed' && c : this.recall(c, now, look, fresh, fx && fx.wreckSeen.has(c.id));
      if (lies || now) {
        const q = lies || c, m = follow(c.id, q.x, q.y, q.heading || 0, q.turret === undefined ? q.heading || 0 : q.turret);
        m.alpha = lies ? 1 : Math.min(1, m.alpha + (own ? 1 : step * 2)); m.state = q.state; if (!lies && !own) this.foes.see(c, m, true, fresh); m.now = !lies;
        if (this.onScreen(m.x, m.y, 9)) (lies ? this.wrecks : this.cars).push({ c: q, m, own }); if (!lies) this.leaveTracks(c, m);
      }
      else { const m = this.motion.get(c.id); if (m && !this.foes.lose(c.id, m)) m.alpha = 0; }
    }
    this.foes.gather(t); this.foes.news(fresh);
  }
  // An enemy out of the fight, dead, wounded, a prisoner or an empty vehicle, is no longer in battle.visible. He stays on
  // the map where somebody saw him last and as he was then, so what happens to him unseen gives nothing away.
  // told: an event we could see said so. Returns the copy to draw, or null.
  recall(e, now, look, fresh, told) {
    const out = OUT_OF_IT.has(e.state), old = this.seen.get(e.id), m = this.motion.get(e.id), b = this.battle,
      can = (x, y) => look && b.visAt && b.visAt(x, y);
    if (out && (now || (fresh && m && m.now) || (told && !(old && old.state === e.state)) || can(e.x, e.y))) {
      const c = { id: e.id, side: e.side, type: e.type, state: e.state, stance: e.stance, weapon: e.weapon, x: e.x, y: e.y, facing: e.facing,
        heading: e.heading, turret: e.turret };
      this.seen.set(e.id, c); return c;
    }
    if (old && (now || can(old.x, old.y))) { this.seen.delete(e.id); return null; }        // somebody looked, and he is not there any more
    return old || null;
  }
  leaveTracks(c, m) {
    if (c.state !== 'ok' || this.xf.scale < 2) return; const l = m.last;
    if (!l) { m.last = { x: m.x, y: m.y }; return; } const d = dist(l.x, l.y, m.x, m.y);
    if (d < 1.4) return; m.last = { x: m.x, y: m.y }; if (d > 5) return;
    for (const q of ruts(this.battle.map, c.type, l.x, l.y, m.x, m.y, this.battle.time)) this.terrain.addDecal(q);
  }

  // ---------- units ----------
  drawMan(ctx, s, m, a) {
    const time = this.battle.time || 0;
    const dead = s.state === 'dead', foe = !dead && s.side === 'red' && m.now; ctx.globalAlpha = this.base * a;
    (foe ? this.foes.coat : this.bank).soldier(ctx, this.X(m.x), this.Y(m.y), m.a, dead ? this.man : foe ? this.foes.size * this.foes.pop(m) : this.figure, this.dpr, s.side, gunOf(s), poseOf(s, m.gait, m.speed, time),
      variantOf(s), !dead && this.boost > 0.5);
  }
  drawCar(ctx, c, m, a) {
    ctx.globalAlpha = this.base * a; const x = this.X(m.x), y = this.Y(m.y);
    this.bank.vehicle(ctx, x, y, m.a, m.e, this.car, this.dpr, c.side, c.type, c.state, Math.abs(seedOf(c.id)));
    if (this.car > 9 && m.speed > 0.4 && (c.type === 'tank' || c.type === 'ifv') && c.state === 'ok') {         // links running along the tracks
      const S = VEHICLE_SHAPE[c.type], p = (m.gait % 0.4) / 0.4 * 0.4, L = c.type === 'tank' ? 3.5 : 2.9; ctx.save(); ctx.translate(x, y);
      ctx.rotate(m.a); ctx.scale(this.car, this.car); ctx.strokeStyle = 'rgba(190,186,170,0.28)'; ctx.lineWidth = 0.07; ctx.beginPath();
      for (const k of [-1, 1])
        for (let q = L - p; q > L - 0.9; q -= 0.4)
          for (const e of [q, q - 2 * L + 0.9]) { ctx.moveTo(e, k * (S.gauge - 0.25)); ctx.lineTo(e, k * (S.gauge + 0.28)); }
      ctx.stroke(); ctx.restore();
    }
  }
  // The search radar of an air defence vehicle keeps turning. It is what you know it by, in a street full of armour.
  radar(ctx, c, m, a, time) {
    if (c.type !== 'aa' || c.state === 'destroyed' || c.state === 'abandoned') return; const S = VEHICLE_SHAPE.aa, at = S.radar[c.side] ?? S.radar.blue, s = this.car, px = this.X(m.x) + (Math.cos(m.a) * S.pivot + Math.cos(m.e) * at) * s, py = this.Y(m.y) + (Math.sin(m.a) * S.pivot + Math.sin(m.e) * at) * s, q = time * 3.4, dx = Math.cos(q) * s * 1.05, dy = Math.sin(q) * s * 1.05;
    ctx.save(); ctx.globalAlpha = this.base * a; ctx.lineCap = 'butt'; for (const [w, col] of [[0.5, '#15160f'], [0.3, c.side === 'red' ? '#b79b67' : '#cdd4c4']]) { ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.2, w * s); ctx.beginPath(); ctx.moveTo(px - dx, py - dy); ctx.lineTo(px + dx, py + dy); ctx.stroke(); } ctx.restore();
  }
  // What came down, on the ground or on the roof it fell on.
  crashed(ctx, onRoof, before = Infinity) {
    const b = this.battle; for (const c of b.crashes || []) if (c.time <= before && this.onScreen(c.x, c.y, 12) && (b.map.buildingAt(c.x, c.y) >= 0) === onRoof) { ctx.globalAlpha = this.base; this.skies.wreck(ctx, this.xf, this.dpr, c); }
  }
  // A small plate below a helicopter: whose it is, and how long it stays.
  pilots(ctx, now) {
    ctx.save(); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    for (const { a, m } of this.skies.list) {
      if (a.kind !== 'gunship' || a.state === 'falling' || !this.onScreen(m.x, m.y, 2)) continue; const own = a.side === 'blue', x = this.X(m.x), y = this.Y(m.y), s = Skies.scale(this.xf.scale, m.z), hurt = a.hp < BADLY_HIT, left = a.state === 'on' && a.until ? Math.max(0, Math.ceil(a.until - now)) : 0;
      if (own && a.state === 'on') { ctx.globalAlpha = this.base * 0.45; ctx.strokeStyle = LIGHT; ctx.lineWidth = 1.2; ctx.setLineDash([4, 8]); ctx.beginPath(); ctx.arc(this.X(a.tx), this.Y(a.ty), reach('gunship') * this.xf.scale, 0, TAU); ctx.stroke(); ctx.setLineDash([]); }
      if (this.symbols > 0.5) { // from far up only the sign, like the squads
        ctx.globalAlpha = this.base; ctx.fillStyle = own ? '#3f79b8' : '#b83a26'; ctx.strokeStyle = hurt ? AMBER : INK; ctx.lineWidth = hurt ? 2 : 1.2; ctx.beginPath(); ctx.roundRect(x - 11, y - 7.5, 22, 15, 7); ctx.fill(); ctx.stroke(); ctx.save(); ctx.clip(); ctx.strokeStyle = LIGHT; ctx.lineWidth = 1.3; strokeSymbol(ctx, 'gunship', x, y, 9.5); ctx.restore(); continue;
      }
      ctx.font = `600 12px ${CAPS}`; const text = `${own ? 'HELICOPTER' : 'ENEMY HELICOPTER'}${hurt ? ', HIT' : left && own ? ` ${left} S` : ''}`, w = ctx.measureText(text).width + 32, h = 17, px = Math.round(clamp(x - w / 2, 4, Math.max(4, this.w - w - 4))), py = Math.round(clamp(y + Math.max(20, ROTOR * s * 0.92) + 4, 4, this.h - h - 4));
      ctx.globalAlpha = this.base * 0.8; ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(px, py, w, h, 2); ctx.fill(); ctx.globalAlpha = this.base; ctx.fillStyle = SIDE[a.side]; ctx.fillRect(px, py, 4, h);
      ctx.strokeStyle = '#a3a694'; ctx.lineWidth = 1; strokeSymbol(ctx, 'gunship', px + 14, py + h / 2, 5.4); ctx.fillStyle = hurt ? '#efc274' : LIGHT; ctx.fillText(text, px + 24, py + h / 2 + 0.5); this.placed.push([px, py, w, h]);
    }
    ctx.restore();
  }
  // A soft spot of light blue under the feet of our own. It carries the eye at small sizes. The enemy has a line round him instead, see foes.js.
  // In the middle distances it lies on a contact shadow, so it stands out on a pale floor as well as in the dark.
  footing(ctx, list, r) {
    const f = clamp(1 - (this.xf.scale - 9) / 12, 0.25, 1);
    if (this.boost > 0.02) {
      ctx.fillStyle = '#0d0f0c';
      for (const k of [1.55, 1.25]) {
        ctx.globalAlpha = this.base * this.boost * 0.22; ctx.beginPath();
        for (const { s, m } of list) {
          if (s.side === 'red' || m.alpha < 0.5 || s.state === 'down') continue;
          const x = this.X(m.x), y = this.Y(m.y); ctx.moveTo(x + r * k, y); ctx.arc(x, y, r * k, 0, TAU);
        }
        ctx.fill();
      }
    }
    ctx.globalAlpha = this.base * f * 0.36; ctx.fillStyle = '#a9d2f5'; ctx.beginPath();
    for (const { s, m } of list) { if (s.side !== 'blue' || m.alpha < 0.5 || s.state === 'down') continue; const x = this.X(m.x), y = this.Y(m.y); ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); }
    ctx.fill();
  }
  // Which roofs to lift: anyone in sight inside, or the mouse over the building.
  openRoofs(view) {
    const map = this.battle.map, open = new Set(); for (const { m } of this.men) { const b = map.buildingAt(m.x, m.y); if (b >= 0) open.add(b); }
    if (view && view.mouse && this.xf.scale > 1.6) {
      const s = this.xf.scale, b = map.buildingAt((view.mouse.sx - this.xf.ox) / s, (view.mouse.sy - this.xf.oy) / s);
      if (b >= 0) open.add(b);
    }
    return open;
  }
  // Smoke and dust of the effects that lie thick over this place now. The ring of dust a shell throws up hides a man for seconds, just when you look there.
  dusty(m) {
    if (this.dustFrame !== this.frameNo) { this.dustFrame = this.frameNo; this.dust = ((this.fx && this.fx.live) || []).filter(p => p.kind === 'puff' && p.layer === 'air' && p.age >= 0 && p.age < p.life * 0.9 && p.a > 0.15); }
    let sum = 0; for (const p of this.dust) { const r = Math.max(p.r0, p.r1) * 0.85, d = Math.abs(p.x - m.x) + Math.abs(p.y - m.y); if (d < r * 1.4 && dist(p.x, p.y, m.x, m.y) < r && (sum += p.a * (1 - p.age / p.life)) > 0.2) return true; }
    return false;
  }
  // People under trees and in smoke still show faintly: the player must never lose his own squad. Enemies in sight show through dust as well.
  ghosts(ctx) {
    const map = this.battle.map, w = map.w, known = this.terrain.known; if (!known) return;
    for (const { s, m } of this.men) {
      const x = m.x | 0, y = m.y | 0; let hidden = map.inside(x, y) && map.smoke[y * w + x] > 0.18;
      for (let j = -2; j <= 2 && !hidden; j++)
        for (let i = -2; i <= 2; i++)
          if (x + i >= 0 && y + j >= 0 && x + i < w && y + j < map.h && known[(y + j) * w + x + i] === T.TREE) { hidden = true; break; }
      const foe = s.side === 'red' && m.now; if (!hidden && foe && s.state !== 'down' && this.dusty(m)) { this.drawMan(ctx, s, m, 0.75 * m.alpha); this.foes.rim(ctx, s, m, false, 0.85 * m.alpha); continue; }
      if (!hidden) continue; this.drawMan(ctx, s, m, (foe ? 0.85 : 0.5) * m.alpha); if (foe) this.foes.rim(ctx, s, m, false, 0.9 * m.alpha);
    }
    for (const { c, m } of this.cars) if (map.inside(m.x, m.y) && map.smoke[map.idx(m.x, m.y)] > 0.18) { this.drawCar(ctx, c, m, 0.4 * m.alpha); if (c.side === 'red' && m.now) this.foes.rim(ctx, c, m, true, 0.9 * m.alpha); }
  }
  field(ctx, view, dt, fx, open, now) { // ground to roofs, in painting order. now: battle time
    const { terrain: t, xf, v, dpr } = this, see = 1 - this.symbols;
    ctx.globalAlpha = this.base; t.drawGround(ctx, xf, v, dpr); this.offMap(ctx);
    const floors = layer => { if (t.known) { ctx.globalAlpha = this.base; drawFloors(ctx, xf, this.battle.map, t.known, this.w, this.h, layer, t.openness); ctx.globalAlpha = this.base; } };
    if (fx) fx.draw(ctx, xf, 'ground'); floors('floor');
    if (view && view.selected && view.selected.size) { this.eyesight ||= new Sight(this.battle); ctx.globalAlpha = this.base; this.eyesight.draw(ctx, xf, view, view.time || 0, dt, this.sky ? this.sky.night : 0); ctx.globalAlpha = this.base; }
    this.groundMarks(ctx, view); if (view) this.stores.ground(ctx, this);
    if (see > 0.02) {
      const base = this.base; this.base = base * see;
      for (const { s, m } of this.dead) this.drawMan(ctx, s, m, 0.92); for (const { c, m } of this.wrecks) this.drawCar(ctx, c, m, 1); this.crashed(ctx, false, now);
      this.footing(ctx, this.men, this.figure * 0.52); this.foes.ground(ctx);
      for (const { s, m } of this.men) if (s.state === 'down') this.drawMan(ctx, s, m, m.alpha);
      for (const { s, m } of this.men) if (s.state !== 'down') { this.drawMan(ctx, s, m, m.alpha); if (s.side === 'red' && m.now) this.foes.line(ctx, s, m, false, m.alpha); }
      for (const { c, m } of this.cars) { this.drawCar(ctx, c, m, m.alpha); this.radar(ctx, c, m, m.alpha, now); if (c.side === 'red' && m.now) this.foes.line(ctx, c, m, true, m.alpha); } this.base = base;
    }
    ctx.globalAlpha = this.base; t.drawCanopy(ctx, xf, v, dpr, this.time); t.drawRoofs(ctx, xf, v, dpr, open, dt); floors('roof'); this.crashed(ctx, true, now);
  }
  // The land runs on outside the battlefield. Only a slightly darker tone and a dashed sheet edge say where the fight ends.
  offMap(ctx) {
    const m = this.battle.map, { v } = this; if (v.x0 >= 0 && v.y0 >= 0 && v.x1 <= m.w && v.y1 <= m.h) return;
    const x0 = this.X(0), y0 = this.Y(0), w = this.X(m.w) - x0, h = this.Y(m.h) - y0; ctx.save(); ctx.globalAlpha = this.base;
    ctx.beginPath(); ctx.rect(0, 0, this.w, this.h); ctx.rect(x0, y0, w, h); ctx.fillStyle = 'rgba(20,23,18,0.2)'; ctx.fill('evenodd');
    ctx.setLineDash([10, 7]); ctx.globalAlpha = this.base * 0.35; ctx.strokeStyle = INK; ctx.lineWidth = 3;
    ctx.strokeRect(x0 - 0.5, y0 - 0.5, w + 1, h + 1);
    ctx.globalAlpha = this.base * 0.75; ctx.strokeStyle = PAPER; ctx.lineWidth = 1.2; ctx.strokeRect(x0 - 0.5, y0 - 0.5, w + 1, h + 1); ctx.restore();
  }
  // The clock runs on while they fight, and the light over the field with it. The painted shadows stay as they were.
  lightAt(time) {
    const hour = battleHour(this.spec, time); if (this.sky && Math.abs(hour - this.skyHour) < 0.02) return;
    this.sky = daylight(hour); this.skyHour = hour;
  }
  tint(ctx) {
    const l = this.sky; if (Math.min(...l.tint) > 247) return;
    ctx.save(); ctx.globalAlpha = this.base; ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = l.css; ctx.fillRect(0, 0, this.w, this.h);
    ctx.restore();
  }

  // At night people would sink into the blue. A second, thin coat after the tint keeps them readable.
  nightEyes(ctx) {
    const n = this.sky.night; if (n < 0.25 || this.symbols > 0.5) return; this.foes.night(ctx);
    for (const { s, m } of this.men) { const foe = s.side === 'red' && m.now; this.drawMan(ctx, s, m, (s.state === 'down' ? 0.2 : foe ? 0.7 : 0.42) * n * m.alpha); if (foe) this.foes.rim(ctx, s, m, false, Math.min(1, 1.2 * n) * m.alpha); }
    for (const { c, m } of this.cars) { this.drawCar(ctx, c, m, (c.side === 'red' ? 0.7 : 0.3) * n * m.alpha); if (c.side === 'red' && m.now) this.foes.rim(ctx, c, m, true, Math.min(1, 1.2 * n) * m.alpha); }
  }

  // ---------- printed marks on the ground ----------
  groundMarks(ctx, view) {
    const b = this.battle; if (!view) return;
    if (b.phase === 'deploy') this.deployZone(ctx, view);
    if (this.xf.scale > 1.7 * this.far)
      for (const id of view.selected || []) { const q = b.squad(id); if (q && q.active !== false && q.side === 'blue') this.brackets(ctx, q, 1); }
    if (view.hoverSquad && !(view.selected && view.selected.has(view.hoverSquad)) && this.xf.scale > 1.7 * this.far) {
      const q = b.squad(view.hoverSquad); if (q && q.side === 'blue') this.brackets(ctx, q, 0.45);
    }
    this.stores.reach(ctx, this, view.selected || new Set(), view.hoverSquad);
  }
  box(q) { // screen rectangle around the people of a squad who can still fight
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y, r) => {
      x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r);
    }, b = this.battle;
    for (const id of q.soldierIds || []) {
      const s = b.soldier(id); if (!s || s.crew || !onField(s) || s.state === 'down') continue;
      const m = this.motion.get(id) || s; add(this.X(m.x), this.Y(m.y), this.man * 0.75);
    }
    const c = q.vehicleId && b.vehicle(q.vehicleId);
    if (c && c.state !== 'destroyed') {
      const m = this.motion.get(c.id) || c; add(this.X(m.x), this.Y(m.y), this.car * (VEHICLE_SHAPE[c.type] || VEHICLE_SHAPE.mrap).half * 0.95);
    }
    if (x0 === Infinity) add(this.X(q.x), this.Y(q.y), 10); return { x0, y0, x1, y1, x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  }
  brackets(ctx, q, a) {
    const r = this.box(q), p = 5, x0 = r.x0 - p, y0 = r.y0 - p, x1 = r.x1 + p, y1 = r.y1 + p, l = clamp(Math.min(x1 - x0, y1 - y0) * 0.28, 6, 18);
    const path = () => {
      ctx.beginPath();
      for (const [x, y, i, j] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x1, y1, -1, -1], [x0, y1, 1, -1]]) {
        ctx.moveTo(x + i * l, y); ctx.lineTo(x, y); ctx.lineTo(x, y + j * l);
      }
      ctx.stroke();
    };
    ctx.save(); ctx.globalAlpha = this.base * a * 0.55; ctx.strokeStyle = INK; ctx.lineWidth = 4; path(); ctx.globalAlpha = this.base * a;
    ctx.strokeStyle = a === 1 ? SELECTED : LIGHT; ctx.lineWidth = a === 1 ? 2.2 : 1.8; path();
    ctx.lineWidth = 1.3; ctx.globalAlpha = this.base * a * 0.8; ctx.beginPath();
    for (const id of q.soldierIds || []) {
      const s = this.battle.soldier(id), m = this.motion.get(id);
      if (!s || s.crew || !onField(s) || s.state === 'down' || !m) continue; const x = this.X(m.x), y = this.Y(m.y), R = this.figure * 0.62;
      ctx.moveTo(x + Math.cos(0.5) * R, y + Math.sin(0.5) * R); ctx.arc(x, y, R, 0.5, Math.PI - 0.5);
    }
    ctx.stroke(); ctx.restore();
  }
  // The ground to start on. Task forces that come by different roads each have their own; with a squad selected, the others step back.
  deployZone(ctx, view) {
    const b = this.battle, S = (b.sides && b.sides.blue) || {}, main = (S.zone && { edge: S.edge, ...S.zone }) || (b.map.zones || {})[(this.spec.entry || {}).blue]; if (!main) return;
    const s = this.xf.scale, m = b.map, zones = [main, ...(S.zones || []).slice(1)], box = z => [this.X(z.x), this.Y(z.y), z.w * s, z.h * s], picked = [...((view && view.selected) || [])].map(id => b.squad(id)).filter(q => q && q.side === 'blue'),
      theirs = zones.length > 1 && picked.length && b.zoneOf ? new Set(picked.map(q => { const z = b.zoneOf(q); return z === S.zone ? 0 : zones.findIndex((k, i) => i && k.edge === z.edge); })) : null;
    // Places of his own and trenches that stick out of the zone have a circle round them where he may stand too.
    const spots = (main.spots || []).map(p => ({ x: this.X(p.x), y: this.Y(p.y), r: p.r * s, works: p.works })), field = () => { ctx.beginPath(); ctx.rect(this.X(0), this.Y(0), m.w * s, m.h * s); }, line = { color: BLUE_PENCIL, width: 2.4, halo: HALO, dash: [14, 8] };
    ctx.save(); ctx.save();
    for (const p of spots) { field(); ctx.moveTo(p.x + p.r, p.y); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.clip('evenodd'); }
    for (const z of zones.slice(1)) { field(); ctx.rect(...box(z)); ctx.clip('evenodd'); }
    ctx.globalAlpha = this.base * 0.3; ctx.fillStyle = '#11140f'; field(); ctx.rect(...box(main)); ctx.fill('evenodd'); ctx.restore();
    this.zoneAt = null; this.zoneNames = [];
    zones.forEach((z, i) => {
      const [x0, y0, w, h] = box(z), x1 = x0 + w, y1 = y0 + h, on = !theirs || theirs.has(i); if (z.x + z.w <= this.v.x0 || z.x >= this.v.x1 || z.y + z.h <= this.v.y0 || z.y >= this.v.y1) return;
      ctx.globalAlpha = this.base * (on ? (theirs ? 0.15 : 0.08) : 0.03); ctx.fillStyle = BLUE_PENCIL; ctx.fillRect(x0, y0, w, h); ctx.globalAlpha = this.base * (on ? 1 : 0.5); pencilLine(ctx, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], { ...line, closed: true, seed: 40 + i * 9 });
      const ax = Math.max(x0, 0), bx = Math.min(x1, this.w), at = { x: (ax + bx) / 2, y: clamp(Math.max(y0, 0) + 14, 60, this.h - 80), x0: x0 + 76, x1: x1 - 76, on, text: this.zoneName(z, zones.length) }; if (at.y > y1 + 20 && zones.length > 1) return; this.zoneNames.push(at);
    });
    this.zoneAt = this.zoneNames[0] || null; ctx.globalAlpha = this.base;
    field(); ctx.rect(...box(main)); ctx.clip('evenodd');
    spots.forEach((p, i) => pencilCircle(ctx, p.x, p.y, p.r, { ...line, ...(p.works ? { width: 1.7, dash: [7, 7] } : {}), fill: true, fillAlpha: 0.08, seed: 41 + i })); // field works out in front: smaller and lighter
    ctx.restore();
  }
  zoneName(z, n) { // with one zone its name says what it is, with more of them whose it is
    if (n < 2) return 'Deployment zone'; const names = ((this.spec.columns || {}).blue || []).filter(c => (c.edge || (this.spec.entry || {}).blue) === z.edge).map(c => c.name.replace(/^Task Force /i, '')); return names.length ? `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}` : 'Deployment zone';
  }

  // ---------- objectives ----------
  objectives(ctx, owners) {
    const b = this.battle, s = this.xf.scale; ctx.save();
    for (const o of b.objectives || []) {
      const r = Math.max(10, o.r * s), x = this.X(o.x), y = this.Y(o.y), owner = owners ? owners[o.id] ?? null : o.owner,
        p = owners ? (owner === 'blue' ? 1 : owner === 'red' ? -1 : 0) : clamp(o.progress || 0, -1, 1);
      if (x + r < -60 || x - r > this.w + 60 || y + r < -60 || y - r > this.h + 60) continue;
      ctx.globalAlpha = this.base * 0.4; ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
      ctx.globalAlpha = this.base * 0.75; ctx.strokeStyle = PAPER; ctx.lineWidth = 1.2; ctx.setLineDash([7, 5]); ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      const moving = !owners && Math.abs(p) < 0.995;
      if (moving && Math.abs(p) > 0.01) {
        ctx.globalAlpha = this.base * 0.95; ctx.strokeStyle = p > 0 ? SIDE.blue : SIDE.red; ctx.lineWidth = 3.4; ctx.beginPath();
        ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * Math.abs(p), false); ctx.stroke();
      }
      // The badge sits on the rim, away from the fight inside the ring.
      const name = o.name.toUpperCase(), small = s < 1.5, fs = small ? 11 : 13; ctx.font = `600 ${fs}px ${CAPS}`;
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0.6px';
      const w = ctx.measureText(name).width + 30, h = moving ? 23 : 19, bx = clamp(x - w / 2, 4, Math.max(4, this.w - w - 4)),
        by = Math.max(y - r - h - 4, Math.min(56, y + r - h));    // under the top bar as long as the ring has room for it, then out with the ring
      this.placed.push([bx, by, w, h]); this.hits.push({ kind: 'objective', id: o.id, x: bx, y: by, w, h });
      ctx.globalAlpha = this.base * 0.86; ctx.fillStyle = PAPER; ctx.beginPath(); ctx.roundRect(bx, by, w, h, 2); ctx.fill();
      ctx.globalAlpha = this.base * 0.7; ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.stroke(); ctx.globalAlpha = this.base;
      this.flag(ctx, bx + 8, by + 4, owner); ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(name, bx + 24, by + 10);
      if (moving) {
        const bw = w - 10; ctx.fillStyle = 'rgba(28,31,26,0.25)'; ctx.fillRect(bx + 5, by + h - 5, bw, 2.4);
        ctx.fillStyle = p >= 0 ? SIDE.blue : SIDE.red; const q = bw / 2 * Math.abs(p);
        ctx.fillRect(p >= 0 ? bx + 5 + bw / 2 : bx + 5 + bw / 2 - q, by + h - 5, q, 2.4); ctx.fillStyle = INK;
        ctx.fillRect(bx + 4.5 + bw / 2, by + h - 6, 1, 4.4);
      }
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    }
    ctx.restore();
  }
  flag(ctx, x, y, owner) { // square flag: ours, pennant: theirs, empty: nobody's
    ctx.strokeStyle = INK; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 12); ctx.stroke(); ctx.beginPath();
    if (owner === 'red') { ctx.moveTo(x, y); ctx.lineTo(x + 12, y + 4); ctx.lineTo(x, y + 8); ctx.closePath(); } else ctx.rect(x, y, 11, 7.5);
    if (owner) { ctx.fillStyle = SIDE[owner]; ctx.fill(); } else { ctx.lineWidth = 1; ctx.stroke(); }
  }
  placeNames(ctx) {
    const b = this.battle, m = b.map, s = this.xf.scale; if (s < 1.9) return; const taken = new Set((b.objectives || []).map(o => o.name)), list = [];
    for (const q of m.buildings || []) if (q.name && !taken.has(q.name) && q.style !== 'bunker') { taken.add(q.name); list.push([q.name, q.x + q.w / 2, s < NUMBERS_FROM ? q.y + q.h / 2 : q.y + q.h - 6 / s]); } // at the foot of the roof, clear of the number in the middle
    for (const p of m.places || []) if (p.name && !taken.has(p.name) && !(this.dug && this.dug.hides(p)) && !(b.phase === 'deploy' && this.works.length && /^the (trench|bunker)$/.test(p.name))) { taken.add(p.name); list.push([p.name, p.x, p.y]); }
    const fs = clamp(9 + s * 0.45, 10, 15); ctx.save(); ctx.font = `600 ${fs}px ${CAPS}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if ('letterSpacing' in ctx) ctx.letterSpacing = '1.4px'; ctx.lineJoin = 'round';
    for (const [n, x, y] of list) {
      if (!this.onScreen(x, y, 6)) continue; const X = this.X(x), Y = this.Y(y), t = n.replace(/^the /, '').toUpperCase();
      ctx.globalAlpha = this.base * 0.6; ctx.strokeStyle = 'rgba(28,31,26,0.75)'; ctx.lineWidth = 3; ctx.strokeText(t, X, Y);
      ctx.globalAlpha = this.base * 0.85; ctx.fillStyle = PAPER; ctx.fillText(t, X, Y);
    }
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px'; ctx.restore();
  }

  // ---------- blue pencil: what we intend ----------
  orders(ctx, view) {
    const b = this.battle, chosen = view.selected || new Set(), scale = this.xf.scale, plan = b.phase === 'deploy', all = plan || view.planning;
    for (const q of b.squads || []) {
      if (q.side !== 'blue' || q.active === false) continue;
      const strong = chosen.has(q.id) || view.hoverSquad === q.id, legs = [q.order, ...(q.queue || [])].filter(Boolean), calm = strong || !this.brief ? 1 : 0.72; // the lines of twenty teams at once are thinner
      if (!strong && scale < 0.9) continue;
      let from = { x: q.x, y: q.y }, first = true; const seed = seedOf(q.id);
      legs.forEach((o, i) => {
        const running = !(o.done || o.type === 'hold' || o.type === 'retreat'), a = (strong ? 1 : all ? 0.8 : 0.55) * calm, rests = AT_REST.has(o.type),
          still = !running || (rests && first && !!q.settled);           // a squad that defends is never done, only settled
        if (running && still && !strong && !all) this.watch(ctx, q, o, seed);
        else if (running || (rests && strong)) this.leg(ctx, q, o, from, { a, strong, seed: seed + i * 13, first, still, plan });
        if (running && !(o.type === 'fire' || o.type === 'smoke')) from = { x: o.x, y: o.y }; first = false;
      });
    }
  }
  // A team in place shows only which way it looks, or the arcs of a whole platoon would hide the house they are in.
  // The full arc is there with the mouse on the team, when it is selected, and in a pause.
  watch(ctx, q, o, seed) {
    const X = this.X(q.x), Y = this.Y(q.y), r = this.symbols > 0.5 ? { x: X, y: Y, x0: X - 14, x1: X + 14, y0: Y - 10, y1: Y + 10 } : this.box(q),
      a = this.faceOf(q, q.facing || 0, true, true), c = Math.cos(a), s = Math.sin(a), hw = (r.x1 - r.x0) / 2, hh = (r.y1 - r.y0) / 2,
      d = Math.min(hw / Math.max(0.01, Math.abs(c)), hh / Math.max(0.01, Math.abs(s))) + 11, x = r.x + c * d, y = r.y + s * d,
      wing = k => [x - Math.cos(a + k) * 11, y - Math.sin(a + k) * 11];
    const opt = { color: BLUE_PENCIL, width: 2.3, alpha: 0.72, halo: HALO, wobble: 0.4, dash: o.type === 'ambush' ? [2.5, 4.5] : null };
    for (const k of [0.8, -0.8]) pencilLine(ctx, [wing(k), [x, y]], { ...opt, seed: seed + k * 10 });
    this.placed.push([x - 9, y - 9, 18, 18]);
  }
  // plan: before the battle, when nothing runs yet, every line is a dashed one.
  leg(ctx, q, o, from, { a, strong, seed, first, still, plan = false }) {
    const P = (x, y) => [this.X(x), this.Y(y)], end = P(o.x, o.y), w = strong ? 2.6 : this.brief ? 1.4 : 1.9,
      opt = { color: BLUE_PENCIL, width: w, alpha: a, seed, halo: HALO }, away = dist(from.x, from.y, o.x, o.y) * this.xf.scale,
      ang = Math.atan2(end[1] - this.Y(from.y), end[0] - this.X(from.x));
    if (!still && o.type !== 'fire' && o.type !== 'smoke' && away > 12) {
      const pts = [P(from.x, from.y), ...(o.path && o.path.length ? o.path.map(p => P(p.x, p.y)) : [end])], last = pts[pts.length - 1],
        prev = pts[pts.length - 2], ta = Math.atan2(last[1] - prev[1], last[0] - prev[0]);
      pencilLine(ctx, pts, { ...opt, dash: o.type === 'sneak' ? [3, 6] : first && !plan ? null : [12, 7], arrow: o.type !== 'defend'
        && o.type !== 'ambush' });
      if (o.type === 'fast') pencilArrowHead(ctx, last[0] - Math.cos(ta) * 8, last[1] - Math.sin(ta) * 8, ta, opt);
      if (o.type === 'move' && strong) pencilCircle(ctx, last[0], last[1], 9, { ...opt, width: 1.6 });
    }
    if (o.type === 'fire') {
      const target = o.contactId && (this.contactsNow || []).find(c => c.id === o.contactId), tx = target ? this.X(target.x) : end[0],
        ty = target ? this.Y(target.y) : end[1], sx = this.X(from.x), sy = this.Y(from.y), aa = Math.atan2(ty - sy, tx - sx),
        d = Math.hypot(tx - sx, ty - sy), half = clamp(4 * this.xf.scale / Math.max(d, 1), 0.05, 0.3), r = 7;
      if (d > 14 && strong)
        for (const k of [-1, 1])
          pencilLine(ctx, [[sx + Math.cos(aa + half * k) * 12, sy + Math.sin(aa + half * k) * 12],
            [sx + Math.cos(aa + half * k) * (d - 6), sy + Math.sin(aa + half * k) * (d - 6)]], { ...opt, width: w * 0.72, alpha: a * 0.8,
            dash: [9, 6] });
      pencilLine(ctx, [[tx - r, ty - r], [tx + r, ty + r]], opt); pencilLine(ctx, [[tx + r, ty - r], [tx - r, ty + r]], { ...opt, seed: seed + 3 });
    } else if (o.type === 'smoke') {
      for (let i = 0; i < 4; i++) {
        const t = i / 4 * TAU + 0.4;
        pencilCircle(ctx, end[0] + Math.cos(t) * 8, end[1] + Math.sin(t) * 6, 7, { ...opt, seed: seed + i, from: t - 1.7, to: t + 1.7 });
      }
    }
    else if (AT_REST.has(o.type)) {
      const at = still ? P(q.x, q.y) : end; this.arc(ctx, at[0], at[1], this.faceOf(q, still ? q.facing || 0 : o.facing ?? ang, still, first),
        o.type, opt);
    }
    if (o.goCode && (q.waiting || !first)) {
      const px = this.X(from.x) + Math.cos(ang) * 26, py = this.Y(from.y) + Math.sin(ang) * 26;
      pencilCircle(ctx, px, py, 10, { ...opt, seed: seed + 8, fill: INK, fillAlpha: 0.55 });
      pencilText(ctx, o.goCode, px, py + 0.5, { color: '#a9cdf0', size: 14, align: 'center', seed: seed + 9, alpha: Math.max(a, 0.75), rot: 0.05 });
    }
  }
  arc(ctx, x, y, face, type, opt) { // the ground a team covers: teeth for a defence, dashes for an ambush
    const R = clamp(13 * this.xf.scale, 26, 150), dash = type === 'ambush' ? [5, 6] : null, w = opt.width, seed = opt.seed,
      at = (k, r) => [x + Math.cos(face + k) * r, y + Math.sin(face + k) * r];
    pencilCircle(ctx, x, y, R, { ...opt, dash, from: face - 0.62, to: face + 0.62 });
    for (const k of [-0.62, 0.62]) pencilLine(ctx, [at(k, R * 0.55), at(k, R)], { ...opt, width: w * 0.7, dash, seed: seed + 5 });
    if (type === 'defend') for (const k of [-0.3, 0, 0.3]) pencilLine(ctx, [at(k, R), at(k, R + 6)], { ...opt, width: w * 0.8, seed: seed + 6 });
  }
  // Which way the arc of a defending squad points: where the order says while they are on their way, and then where they
  // really look, which is also what the panel says. It turns there smoothly.
  faceOf(q, to, still, first) {
    if (!first) return to; let f = this.arcs.get(q.id);
    if (!f || !still || this.time - f.at > 0.5) this.arcs.set(q.id, f = { a: to, at: 0 });
    f.a += angleDiff(f.a, to) * (1 - Math.exp(-this.dt * 5)); f.at = this.time; return f.a;
  }
  // What a click would do now: the order in hand, or without one what the right button would (view.cue). For fire the line
  // shows how far their bullets get, as in the old days.
  armed(ctx, view) {
    if (!view.mouse) return;
    const b = this.battle, s = this.xf.scale, sx = view.mouse.sx, sy = view.mouse.sy, mx = (sx - this.xf.ox) / s, my = (sy - this.xf.oy) / s,
      { aim } = view;
    if (view.armedSupport) {
      const all = view.armedAll && b.battery ? b.battery('blue', view.armedSupport).ready : 1, r = spanOf(view.armedSupport, Math.max(1, all)) * s, risk = FLIES.has(view.armedSupport) && b.airThreat && b.airThreat('blue');
      pencilCircle(ctx, sx, sy, Math.max(r, 8), { color: BLUE_PENCIL, width: 2.4, seed: 71, halo: HALO, fill: true, fillAlpha: 0.12 });
      this.cross(ctx, sx, sy, 7, BLUE_PENCIL, 72);
      if (risk) this.mouseNote(ctx, risk.charAt(0).toLowerCase() + risk.slice(1), sx, sy, NOTE_RED); // said before you spend the points
      return;
    }
    const cue = view.armed || aim ? null : view.cue, type = aim ? aim.order : view.armed || (cue && cue.kind);
    if (!type || !(aim || b.map.inside(mx, my))) return;
    const team = [...(view.selected || [])].map(id => b.squad(id)).filter(q => q && q.active !== false), mark = cue && cue.contactId
      ? this.marks.get(cue.contactId) : null;
    if (type === 'fire') {
      const at = mark || cue || { x: mx, y: my };
      for (const q of team) this.sightLine(ctx, q, at.x, at.y, mark ? null : [sx, sy], team.length === 1);
      return;
    }
    // Many teams going to one place are one arrow, as long as nothing has been ordered yet.
    const from = cue && team.length > 3 ? [{ id: 'all', x: team.reduce((n, q) => n + q.x, 0) / team.length,
      y: team.reduce((n, q) => n + q.y, 0) / team.length }] : team,
      to = aim ? [this.X(aim.x), this.Y(aim.y)] : [sx, sy];
    for (const q of from) {
      const a = [this.X(q.x), this.Y(q.y)], seed = seedOf(q.id) + 77; if (Math.hypot(a[0] - to[0], a[1] - to[1]) < 24) continue;
      pencilLine(ctx, [a, to], { color: BLUE_PENCIL, width: cue ? 1.7 : 1.8, alpha: cue ? 0.6 : 0.75, seed, dash: type === 'sneak' ? [3, 6] : [8, 6],
        arrow: type !== 'smoke' && !aim, halo: HALO });
    }
    if (aim) this.arc(ctx, to[0], to[1], aim.facing, aim.order, { color: BLUE_PENCIL, width: 2.6, seed: 78, halo: HALO });
  }
  // From the man with the best line to the spot. Blue as far as a bullet gets, red from there. spot: where the note goes, the mouse if there is one.
  sightLine(ctx, q, x, y, mouse, note) {
    const l = this.sight(q, x, y); if (!l) return; const m = this.motion.get(l.id) || q, seed = seedOf(q.id) + 77, a = [this.X(m.x), this.Y(m.y)],
      end = [this.X(x), this.Y(y)],
      at = [lerp(a[0], end[0], l.reach), lerp(a[1], end[1], l.reach)], d = dist(q.x, q.y, x, y), range = this.reachOf(q);
    if (l.reach > 0.02) pencilLine(ctx, [a, at], { color: BLUE_PENCIL, width: 2.4, seed, halo: HALO, arrow: l.reach >= 1 });
    if (l.reach < 1) pencilLine(ctx, [at, end], { color: RED_PENCIL, width: 1.8, alpha: 0.8, seed: seed + 1, dash: [4, 6], halo: HALO });
    if (!note) return;
    const text = l.reach < 1 ? 'no clear shot from here'
      : `${Math.round(d)} m${range && d > range * 1.15 ? ', out of range' : l.blind ? ', hidden from view' : ''}`, [tx, ty] = mouse || end;
    this.mouseNote(ctx, text, tx, ty, l.reach < 1 ? '#f0a08e' : '#b9d6f2');
  }
  mouseNote(ctx, text, tx, ty, color) { // on the side of the mouse where there is room for it
    const len = text.length * 7 + 20, free = x => x > 2 && x + len < this.w - 2 && !this.covers.some(([a, b, p, q]) => x + len > a && x < a + p && ty - 4 > b && ty - 22 < b + q), flip = !free(tx) && free(tx - len);
    pencilText(ctx, text, tx + (flip ? -14 : 14), ty - 12, { align: flip ? 'right' : 'left', color, size: 14, seed: 5, halo: 'rgba(24,26,20,0.75)' });
  }
  // One man with a line is enough to open fire, so the best one counts. The same rule as in the fight itself: a bullet that
  // stops within a few metres of the spot is good enough. Worked out a few times a second.
  sight(q, x, y) {
    const old = this.sights.get(q.id); if (old && this.time - old.at < 0.25 && dist(old.x, old.y, x, y) < 0.7) return old;
    const b = this.battle, { map } = b, v = q.vehicleId && b.vehicle(q.vehicleId), l = { id: null, reach: -1, blind: false, at: this.time, x, y },
      up = v ? [v] : (q.soldierIds || []).map(id => b.soldier(id)).filter(s => s && !s.crew && onField(s) && s.state !== 'down');
    for (const s of up) {
      const W = s.weapon && WEAPONS[s.weapon.key], lobs = W && W.kind === 'indirect', d = dist(s.x, s.y, x, y) || 1;
      let reach = 1;
      if (!lobs && !bears(map, s, x, y)) {
        const stop = stopTo(map, s, x, y); reach = Math.min(0.99, dist(s.x, s.y, stop.x, stop.y) / d);
      }
      const blind = !lobs && reach >= 1 && losTo(map, s, x, y) < 0.08;
      if (reach > l.reach || (reach === l.reach && l.blind && !blind)) { l.id = s.id; l.reach = reach; l.blind = blind; }
      if (l.reach >= 1 && !l.blind) break;
    }
    if (l.id === null) return null; this.sights.set(q.id, l); return l;
  }
  reachOf(q) {
    let r = 0;
    for (const id of q.soldierIds || []) {
      const s = this.battle.soldier(id);
      if (s && !s.crew && onField(s) && s.weapon && WEAPONS[s.weapon.key]) r = Math.max(r, WEAPONS[s.weapon.key].range);
    }
    const v = q.vehicleId && this.battle.vehicle(q.vehicleId);
    for (const w of (v && v.weapons) || []) if (WEAPONS[w.key]) r = Math.max(r, WEAPONS[w.key].range);
    return r;
  }
  cross(ctx, x, y, r, color, seed) {
    pencilLine(ctx, [[x - r, y], [x + r, y]], { color, width: 2, seed, halo: HALO });
    pencilLine(ctx, [[x, y - r], [x, y + r]], { color, width: 2, seed: seed + 1, halo: HALO });
  }
  // Fire that opens the battle: planned while the teams are placed, a cross with its kind. A click on it takes it back, see pick().
  planned(ctx, view) {
    const b = this.battle, list = (b.phase === 'deploy' && b.sides && b.sides.blue && b.sides.blue.planned) || [], at = view.mouse || { sx: -99, sy: -99 }; let over = -1;
    list.forEach((p, i) => { if (!view.armedSupport && !view.armed && Math.hypot(at.sx - this.X(p.x), at.sy - this.Y(p.y)) < 15) over = i; });
    list.forEach((p, i) => {
      const x = this.X(p.x), y = this.Y(p.y), r = Math.max(14, spanOf(p.kind, gunsOf(p)) * this.xf.scale), K = SUPPORT[p.kind] || { name: 'Support' }, hot = over === i, seed = 500 + i * 11;
      pencilCircle(ctx, x, y, r, { color: BLUE_PENCIL, width: hot ? 2.4 : 1.8, seed, dash: [9, 8], halo: HALO, fill: true, fillAlpha: 0.1 });
      for (const k of [-1, 1]) pencilLine(ctx, [[x - 9, y - 9 * k], [x + 9, y + 9 * k]], { color: hot ? '#a9cdf0' : BLUE_PENCIL, width: 3.4, seed: seed + k, halo: HALO });
      const t = hot ? 'click to take it back' : `${K.short || K.name}${gunsOf(p) > 1 ? ` x ${gunsOf(p)}` : ''}`, w = this.widthOf(ctx, t, 14) * 15 / 14 + 4, [tx, ty] = this.fit(x, y, w, 17, [[0, 21], [0, -21], [w / 2 + 15, 0], [-w / 2 - 15, 0], [w / 2 + 15, 17], [-w / 2 - 15, 17]], 'plan' + i);
      pencilText(ctx, t, tx, ty, { color: '#b9d6f2', size: 15, align: 'center', seed, rot: 0, halo: 'rgba(24,26,20,0.8)' }); this.hits.push({ kind: 'plan', id: i, x: x - 15, y: y - 15, w: 30, h: 30 });
    });
  }
  support(ctx) {
    // Several batteries on one spot are one circle with their number, a little wider for each of them.
    const list = []; for (const p of (this.battle.sides && this.battle.sides.blue && this.battle.sides.blue.pendingSupport) || []) { const same = list.find(q => q.kind === p.kind && Math.abs(q.eta - p.eta) < 4 && dist(q.x, q.y, p.x, p.y) < reach(p.kind) * 0.7); if (same) { same.n += gunsOf(p); same.r = Math.max(same.r, p.r || 0); } else list.push({ kind: p.kind, x: p.x, y: p.y, eta: p.eta, r: p.r || 0, n: gunsOf(p) }); }
    list.forEach((p, i) => {
      const x = this.X(p.x), y = this.Y(p.y), r = Math.max(12, Math.max(p.r, spanOf(p.kind, p.n)) * this.xf.scale),
        K = SUPPORT[p.kind] || { name: 'Support', delay: 10 }, left = Math.max(0, p.eta), seed = 300 + i * 7 + Math.round(p.x),
        total = Math.max(K.delay || 10, left);
      pencilCircle(ctx, x, y, r, { color: BLUE_PENCIL, width: 2.2, seed, dash: [10, 7], halo: HALO, fill: true, fillAlpha: 0.08 });
      if (p.n > 1) pencilCircle(ctx, x, y, r * 0.62, { color: BLUE_PENCIL, width: 1.7, seed: seed + 6, dash: [6, 6], halo: HALO }); this.cross(ctx, x, y, p.n > 1 ? 11 : 8, BLUE_PENCIL, seed + 2);
      if (left > 0)
        pencilCircle(ctx, x, y, r
          + 6,
          { color: '#a9cdf0', width: 3, seed: seed + 4, from: -Math.PI / 2, to: -Math.PI / 2 + TAU * clamp(1 - left / total, 0.01, 1), wobble: 0.8 });
      const t = `${K.short || K.name}${p.n > 1 ? ` x ${p.n}` : ''}, ${Math.ceil(left)} s`, w = t.length * 7.4;
      const [tx, ty] = this.fit(x + 14 + w / 2, y - 15, w, 17, [[0, 0], [0, 32], [-w - 28, 0], [-w - 28, 32], [-w / 2 - 14, 2 - r], [-w / 2 - 14, r + 28], [r - 6, 15], [-r - w - 22, 15]], 's' + i);
      pencilText(ctx, t, tx - w / 2, ty, { color: '#b9d6f2', size: 15, seed, halo: 'rgba(24,26,20,0.75)' });
    });
  }
  // Shells on their way. Everybody heard them, nobody knows exactly where they go: a few loose strokes around the place, and a word.
  incoming(ctx, list) {
    const now = this.battle.time || 0;
    for (const w of list) {
      const left = w.until - now, age = now - w.from; if (left <= 0 || age < 0) continue;
      const x = this.X(w.x), y = this.Y(w.y), seed = seedOf(`${w.x} ${w.y}`), alpha = 0.95 * smooth(0, 0.3, age) * smooth(0, 0.5, left),
        r = clamp(w.r * this.xf.scale, 24, 190),
        o = { color: MARK_RED, halo: MARK_HALO, width: 2.2, alpha, wobble: 3 };
      for (let i = 0; i < 5; i++) {
        const a = seed % 7 + i * 1.257 + wobbleAt(seed, i) * 0.3, q = r * (1 + 0.22 * wobbleAt(seed + 3, i * 1.7));
        pencilCircle(ctx, x, y, q, { ...o, seed: seed + i * 5, from: a, to: a + 0.55 + 0.25 * wobbleAt(seed + 9, i) });
      }
      const wide = this.widthOf(ctx, 'incoming', 19) + 6, [tx, ty] = this.fit(x, y, wide, 20,
        [[0, 0], [0, -24], [0, 24], [wide * 0.7, 0], [-wide * 0.7, 0], [0, -46], [0, 46]], 'i' + seed);
      pencilText(ctx, 'incoming', tx, ty, { ...o, size: 19, align: 'center', seed, color: NOTE_RED, halo: NOTE_HALO, alpha });
    }
  }
  // While you place your teams: every side the enemy is expected from. When he is the one who holds the place there is nothing to expect. Who is still on
  // the road has an arrow of his own, see drawColumns in arrivals.js.
  expected(ctx, sides) {
    const { spec } = this; if (spec.attacker !== 'red') return;
    for (const { edge, road } of sides && sides.length ? sides : [{ edge: (spec.entry || {}).red }]) if (INWARD[edge] && !road) this.expectedFrom(ctx, edge);
  }
  expectedFrom(ctx, e) {
    const m = this.battle.map;
    const roads = (m.exits || []).filter(q => q.edge === e && !q.minor).map(q => q.pos), goals = this.battle.objectives || [], [ix, iy] = INWARD[e], flat = ix !== 0,
      mid = goals.length ? goals.reduce((n, o) => n + (flat ? o.y : o.x), 0) / goals.length : (flat ? m.h : m.w) / 2, L = clamp(26 * this.xf.scale, 60, 170),
      text = 'expected from here', w = this.widthOf(ctx, text, 19), note = (x, y) => [clamp(flat ? x + ix * L * 0.5 : x + 22 + w / 2, w / 2 + 12, this.w - w / 2 - 12), flat ? y - 26 : y + iy * L * 0.45];
    // Off the screen it waits at the rim, so the direction is always told. It slides along the edge, and inwards when that
    // is not enough, to where no panel lies over it.
    const under = (x, y) => { const [tx, ty] = note(x, y), x0 = Math.min(x, x + ix * L, tx - w / 2) - 6, x1 = Math.max(x, x + ix * L, tx + w / 2) + 6, y0 = Math.min(y, y + iy * L, ty) - 12, y1 = Math.max(y, y + iy * L, ty) + 12;
      return this.covers.some(([a, b, p, q]) => x1 > a && x0 < a + p && y1 > b && y0 < b + q); };
    let best = null, least = Infinity;
    for (const pos of roads.length ? roads : [mid]) {
      const X = this.X(flat ? (ix > 0 ? 0 : m.w) : pos), Y = this.Y(flat ? pos : (iy > 0 ? 0 : m.h)), far = Math.abs(pos - mid) * 0.01;
      for (let along = -30; along <= 30; along++) for (let deep = 0; deep <= 10; deep++) {
        const x = clamp(X + ix * (10 + deep * 36) + (flat ? 0 : along * 20), 30, this.w - 30), y = clamp(Y + iy * (10 + deep * 36) + (flat ? along * 20 : 0), 74, this.h - 60), c = Math.hypot(x - X, y - Y) + far;
        if (c < least && !under(x, y)) { least = c; best = [x, y]; }
      }
    }
    if (!best) return;
    const [x0, y0] = best, x1 = x0 + ix * L, y1 = y0 + iy * L, [tx, ty] = note(x0, y0), o = { color: MARK_RED, halo: MARK_HALO, seed: 61 };
    pencilLine(ctx, [[x0, y0], [x1, y1]], { ...o, width: 5, arrow: true, head: 24, wobble: 2.6 });
    pencilText(ctx, text, tx, ty, { ...o, size: 19, align: 'center', color: NOTE_RED, halo: NOTE_HALO });
    this.placed.push([tx - w / 2, ty - 12, w, 24], [Math.min(x0, x1) - 14, Math.min(y0, y1) - 14, Math.abs(x1 - x0) + 28, Math.abs(y1 - y0) + 28]);
  }
  drones(ctx) {
    const b = this.battle, sees = (b.visible && b.visible.blue) || new Set();
    for (const d of b.drones || []) {
      const own = d.side === 'blue'; if (!own && !(sees.has(d.id) || (b.visAt && b.visAt(d.x, d.y)))) continue;
      let m = this.motion.get(d.id); if (!m) { m = { x: d.x, y: d.y }; this.motion.set(d.id, m); }
      const k = 1 - Math.exp(-this.dt * 9); m.x = lerp(m.x, d.x, k); m.y = lerp(m.y, d.y, k);
      const x = this.X(m.x), y = this.Y(m.y);
      if (own && d.r) {
        ctx.save(); ctx.globalAlpha = this.base * 0.3; ctx.strokeStyle = LIGHT; ctx.lineWidth = 1; ctx.setLineDash([3, 7]); ctx.beginPath();
        ctx.arc(x, y, d.r * this.xf.scale, 0, TAU); ctx.stroke(); ctx.restore();
      }
      ctx.globalAlpha = this.base; this.bank.drone(ctx, x, y, this.xf.scale, d.side, this.time);
    }
  }

  // ---------- what we believe about him ----------
  // Shapes where he was last seen, see lastseen.js. marks: where a report lies, for a line of fire that follows it.
  contacts(ctx, list, view, now, dt, replay = false) {
    this.contactsNow = list; const live = new Set();
    for (const c of list) {
      live.add(c.id); const m = this.marks.get(c.id), f = replay ? 1 : 1 - Math.exp(-dt * 7); if (!m) this.marks.set(c.id, { x: c.x, y: c.y }); else { m.x = lerp(m.x, c.x, f); m.y = lerp(m.y, c.y, f); }
    }
    for (const id of this.marks.keys()) if (!live.has(id)) this.marks.delete(id);
    if (replay) this.foes.last.look(list, new Map(), new Map()); this.foes.last.draw(ctx, list, view, now, dt, replay);
  }
  widthOf(ctx, text, size) { // in the pencil's handwriting
    let w = this.widths.get(text);
    if (w === undefined) {
      if (this.widths.size > 500) this.widths.clear();
      ctx.save(); ctx.font = `${size}px ${HAND_FONT}`; w = ctx.measureText(text).width; ctx.restore(); this.widths.set(text, w);
    }
    return w;
  }

  // ---------- labels ----------
  // Picks the first spot that is free, and remembers it, so labels do not hop around.
  // most: with less room than this the label is left out, and [null, null] comes back.
  fit(x, y, w, h, steps, key, most = Infinity) {
    const mem = key && this.labels.get(key), cost = i => {
      const cx = x + steps[i][0], cy = y + steps[i][1]; let c = 0;
      for (const [a, b, p, q] of this.placed)
        c += Math.max(0, Math.min(cx + w / 2, a + p) - Math.max(cx - w / 2, a)) * Math.max(0, Math.min(cy + h / 2, b + q) - Math.max(cy - h / 2, b));
      if (cx - w / 2 < 2 || cx + w / 2 > this.w - 2 || cy - h / 2 < 2 || cy + h / 2 > this.h - 2) c += w * h;
      return c + (mem && mem.i === i ? -Math.min(60, w * h * 0.2) : i * 3);
    };
    let best = 0, bc = Infinity; for (let i = 0; i < steps.length; i++) { const c = cost(i); if (c < bc - 0.01) { bc = c; best = i; } }
    if (bc > most) return [null, null]; if (key) { if (mem) mem.i = best; else this.labels.set(key, { i: best }); }
    const px = x + steps[best][0], py = y + steps[best][1]; this.placed.push([px - w / 2, py - h / 2, w, h]);
    return [px, py];
  }
  // A plate that gets another place slides there instead of being somewhere else in the next picture: numbers that hop draw the eye away from the fight.
  // Small steps are followed at once. After a zoom or a jump of the camera everything is in its place right away.
  glide(key, x, y) {
    const s = this.slides.get(key); if (!s || !this.pan || s.frame < this.frameNo - 1) { this.slides.set(key, { x, y, dx: 0, dy: 0, k: 0, at: 0, frame: this.frameNo }); return [x, y]; }
    if (s.frame === this.frameNo) return [x + s.dx * s.k, y + s.dy * s.k];
    const [px, py] = this.pan, k = s.at ? (1 - clamp((this.time - this.dt - s.at) / SLIDE, 0, 1)) ** 2 : 0, jx = s.x + px - x, jy = s.y + py - y;
    if (Math.hypot(jx, jy) > 4) { s.dx = jx + s.dx * k; s.dy = jy + s.dy * k; s.at = this.time - this.dt; } s.x = x; s.y = y; s.frame = this.frameNo; s.k = s.at ? (1 - clamp((this.time - s.at) / SLIDE, 0, 1)) ** 2 : 0; if (s.k <= 0) s.at = 0;
    return [x + s.dx * s.k, y + s.dy * s.k];
  }
  // Room that labels and notes should leave alone: our own people, and the name of the deployment zone.
  reserve(ctx, b) {
    for (const q of b.squads || []) {
      if (q.side !== 'blue' || q.active === false || !this.onScreen(q.x, q.y, 12)) continue;
      if (this.symbols >= 0.5) this.placed.push([this.X(q.x) - 14, this.Y(q.y) - 10, 28, 20]);
      else { const r = this.box(q); this.placed.push([r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0]); }
    }
    for (const r of this.foes.last.of.values()) this.placed.push(...this.foes.last.rooms(r));
    if (b.phase !== 'deploy' || !this.zoneAt) return;
    this.zoneNames.forEach((z, i) => {
      const { x, y, x0, x1 } = z, w = Math.ceil(this.widthOf(ctx, z.text, 14) * 18 / 14) + 12, beside = [x1 + 76 - x + w / 2 + 4, 0], before = [x0 - 76 - x - w / 2 - 4, 0], steps = [0, 70, -70, 140, -140, 210, -210, 280, -280].filter(k => !k || (x + k > x0 && x + k < x1)).map(k => [k, 0]); // along the edge, past the names of places
      [z.x, z.y] = this.fit(x, y, w, 22, [...steps, beside, [beside[0], 26], before, [before[0], 26]], 'zone' + i); // a narrow zone half under a panel: beside it
    });
  }
  squadLabels(ctx, view) {
    const b = this.battle, scale = this.xf.scale,
      list = (b.squads || []).filter(q => q.side === 'blue' && q.active !== false && this.onScreen(q.x, q.y, 12)),
      chosen = view.selected || new Set();
    const boxes = new Map(list.map(q => [q.id, this.box(q)]));
    list.sort((p, q) => (chosen.has(p.id) ? 0 : 1) - (chosen.has(q.id) ? 0 : 1)); ctx.save();
    // From nearby only those get a small plate who stand so close together, in one house, that their full ones would lie on top of each other.
    const near = scale >= 1.9 * this.far, small = new Set(); if (near && this.brief) for (const q of list) small.add(q.id);
    else if (near && this.crowd) for (const q of list) { const r = boxes.get(q.id); let n = 0; for (const k of list) { const o = k !== q && boxes.get(k.id); if (o && Math.abs(o.x - r.x) < 96 && Math.abs(o.y0 - r.y0) < 38) n++; } if (n >= (this.packs.has(q.id) ? 3 : 4)) small.add(q.id); }
    if (small.size) this.plates(ctx, view, list.filter(q => small.has(q.id)), boxes, chosen); else { this.packs.clear(); this.stack = []; }
    for (const q of list) {
      const r = boxes.get(q.id), sel = chosen.has(q.id), hover = view.hoverSquad === q.id, st = q.status || { key: 'ready', text: '' }, a = this.base;
      if (this.symbols > 0.02) this.unitSymbol(ctx, q, this.X(q.x), this.Y(q.y), sel, hover, this.symbols);
      if (small.has(q.id) && !hover && !(sel && chosen.size === 1)) continue; // its number stands on a small plate already
      if (scale < 1.9 * this.far && !sel && !hover) {
        this.hits.push({ kind: 'squad', id: q.id, x: this.X(q.x) - 14, y: this.Y(q.y) - 10, w: 28, h: 20 });
        if (MARK[st.key] && st.key !== 'reloading') this.stateMark(ctx, st.key, this.X(q.x) + 18, this.Y(q.y) - 7, q); continue;
      }
      const men = (q.soldierIds || []).map(id => b.soldier(id)).filter(Boolean),
        up = men.filter(s => s.state !== 'dead' && s.state !== 'down' && s.state !== 'gone').length, mark = MARK[st.key] ? st.key : runsDry(q) ? 'dry' : null,
        name = q.name.toUpperCase();
      ctx.font = `600 12px ${CAPS}`; if ('letterSpacing' in ctx) ctx.letterSpacing = '0.5px';
      const nw = ctx.measureText(name).width, pips = loadsOf(q) !== null ? 30 : Math.min(men.length, 8) * 4, w = nw + pips + 29 + (mark ? 15 : 0), h = 17,
        detail = (hover || (sel && chosen.size === 1 && (mark || st.key === 'firing'))) && st.text;
      const up0 = this.symbols > 0.5 ? this.Y(q.y) - 20 : r.y0 - 15, dn = this.symbols > 0.5 ? 40 : r.y1 - r.y0 + 32,
        sx = w / 2 + (r.x1 - r.x0) / 2 + 10, [fx, fy] = this.fit(this.symbols > 0.5 ? this.X(q.x) : r.x, up0, w, h,
        [[0, 0], [0, dn], [sx, dn / 2], [-sx, dn / 2], [sx * 0.7, -6], [-sx * 0.7, -6], [0, -20]], q.id), [cx, cy] = small.has(q.id) ? [fx, fy] : this.glide(q.id, fx, fy), x = Math.round(cx - w / 2),
        y = Math.round(cy - h / 2);
      ctx.globalAlpha = a * (sel || hover ? 0.92 : 0.72); ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(x, y, w, h, 2); ctx.fill();
      ctx.globalAlpha = a; ctx.fillStyle = this.colorOf(q); ctx.fillRect(x, y, 5, h); ctx.globalAlpha = a * 0.5; ctx.fillStyle = LIGHT; ctx.fillRect(x + 5, y, 1, h); // a light edge: some of these colours are dark
      if (sel) { ctx.globalAlpha = a; ctx.strokeStyle = SELECTED; ctx.lineWidth = 1.8; ctx.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1); }
      ctx.globalAlpha = a; ctx.strokeStyle = '#a3a694'; ctx.lineWidth = 1; strokeSymbol(ctx, symbolFor(q.type), x + 14, y + h / 2, 5.4); strikeOut(ctx, q, x + 14, y + h / 2, 6);
      ctx.fillStyle = LIGHT; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(name, x + 23, y + h / 2 + 0.5);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
      const loads = loadsOf(q);
      if (loads !== null) for (let i = 0; i < 6; i++) { ctx.fillStyle = i < loads ? '#d8c48a' : 'rgba(163,166,148,0.3)'; ctx.fillRect(x + 26 + nw + i * 5, y + 5, 3.6, h - 10); }   // boxes left on the truck instead of men
      else for (let i = 0; i < Math.min(men.length, 8); i++) {
        ctx.fillStyle = i < up ? '#cfd6c4' : 'rgba(163,166,148,0.3)'; ctx.fillRect(x + 26 + nw + i * 4, y + 5, 2.4, h - 10);
      }
      if (mark) this.stateMark(ctx, mark, x + w - 9, y + h / 2, q);
      this.hits.push({ kind: 'squad', id: q.id, x: x - 2, y: y - 2, w: w + 4, h: h + 4 });
      if (detail) { // the reason, always: the player should be angry at the machine gun, not at the game
        ctx.font = `500 12px ${TEXT}`;
        const dw = ctx.measureText(st.text).width + 14, dx = clamp(cx - dw / 2, 4, Math.max(4, this.w - dw - 4)),
          lies = at => this.placed.reduce((n, [a, c, p, u]) => n + Math.max(0, Math.min(dx + dw, a + p) - Math.max(dx, a)) * Math.max(0, Math.min(at + 18, c + u) - Math.max(at, c)), 0), over = y - 19 > 4 && cy <= r.y, // on the other side when that covers less
          dy = y - 19 > 4 && (small.size ? lies(y - 20) + (over ? 0 : 60) <= lies(y + h + 2) + (over ? 60 : 0) : over) ? y - 20 : y + h + 2;
        ctx.globalAlpha = a * 0.9; ctx.fillStyle = '#262a23'; ctx.beginPath(); ctx.roundRect(dx, dy, dw, 18, 2); ctx.fill(); ctx.globalAlpha = a;
        ctx.fillStyle = mark ? (MARK[mark] === '#d8452e' ? '#f08a76' : mark === 'waiting' ? '#a9cdf0' : '#efc274') : '#c9c9ba';
        ctx.fillText(st.text, dx + 7, dy + 9.5); this.placed.push([dx, dy, dw, 18]);
      }
    }
    ctx.restore();
  }
  // Twenty teams at once: a plate is only the number and what kind of team it is, and teams that stand close together share one, number beside number. The full plate comes with the mouse, or when one team is chosen. Who shares a plate stays on it until they are well apart.
  plates(ctx, view, list, boxes, chosen) {
    const b = this.battle, wide = q => (tagOf(q).length > 1 ? 22 : 18), h = CELL_H, at = c => { c.w = c.ids.length < 2 ? wide(c.ids[0]) + 17 : c.ids.length * 22 + 4; c.x = c.sx / c.ids.length; c.y = (c.sy / c.ids.length + c.top) / 2 - h / 2; };
    const packs = [...list].sort((p, q) => (p.number || 0) - (q.number || 0)).map(q => { const r = boxes.get(q.id), c = { ids: [q], sx: r.x, sy: r.y0 - 3, top: r.y0 - 3, x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 }; at(c); return c; });
    const old = this.packs, near = (p, q) => { if (p.ids.length + q.ids.length > ROW) return false; const k = old.get(p.ids[0].id) !== undefined && old.get(p.ids[0].id) === old.get(q.ids[0].id) ? 9 : 1; return Math.abs(p.x - q.x) < (p.w + q.w) / 2 + k && Math.abs(p.y - q.y) < h + k; };
    for (let again = true; again;) { // the two that lie closest go first, so a plate gathers neighbours and not a chain across the field
      again = false; let best = Infinity, pi = -1, pj = -1; for (let i = 0; i < packs.length; i++) for (let j = i + 1; j < packs.length; j++) if (near(packs[i], packs[j])) { const d = dist(packs[i].x, packs[i].y, packs[j].x, packs[j].y); if (d < best) { best = d; pi = i; pj = j; } }
      if (pi >= 0) { const p = packs[pi], q = packs[pj]; p.x0 = Math.min(p.x0, q.x0); p.y0 = Math.min(p.y0, q.y0); p.x1 = Math.max(p.x1, q.x1); p.y1 = Math.max(p.y1, q.y1); p.ids.push(...q.ids); p.sx += q.sx; p.sy += q.sy; p.top = Math.min(p.top, q.top); at(p); packs.splice(pj, 1); again = true; }
    }
    this.packs = new Map(); this.stack = packs;
    for (const c of packs) {
      const first = c.ids.reduce((p, q) => ((q.number || 0) < (p.number || 0) ? q : p)).id; for (const q of c.ids) this.packs.set(q.id, first); { const lead = new Map(); for (const q of c.ids) lead.set(q.groupId, Math.min(lead.get(q.groupId) ?? Infinity, q.number || 0)); c.ids.sort((p, q) => lead.get(p.groupId) - lead.get(q.groupId) || inOrder(p, q)); } const { w } = c, one = c.ids.length < 2, aside = w / 2 + 10;
      const [cx, cy] = this.fit(c.x, c.y, w, h, [[0, 0], [0, -h - 1], [aside, 12], [-aside, 12], [0, -2 * h - 2], [w * 0.55, -h - 1], [-w * 0.55, -h - 1], [0, h + 26], [aside, 30], [-aside, 30], [0, -3 * h - 3], [0, 2 * h + 28]], 'p' + first), x = Math.round(cx - w / 2), y = Math.round(cy - h / 2);
      // Teams that join or part slide there number by number, each on a piece of plate of its own until all of them have arrived.
      const cells = c.ids.map((q, i) => this.glide(q.id, ...this.cellAt(c, i, x, y))), off = cells.map(([p, r], i) => { const [u, v] = this.cellAt(c, i, x, y); return [p - u, r - v]; }), moves = off.some(([p, r]) => Math.abs(p) + Math.abs(r) > 0.5);
      // A plate that had to step aside has a hair to where its teams are. Which number is who shows with the mouse on it.
      const ex = clamp(cx, c.x0 + 3, c.x1 - 3), ey = clamp(cy, c.y0 + 3, c.y1 - 3), px = clamp(ex, x + 2, x + w - 2), py = clamp(ey, y, y + h); if (!moves && Math.hypot(ex - px, ey - py) > 22) { ctx.lineWidth = 1; ctx.strokeStyle = LIGHT; ctx.globalAlpha = this.base * 0.6; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(ex, ey); ctx.stroke(); }
      ctx.globalAlpha = this.base * 0.78; ctx.fillStyle = INK; ctx.beginPath(); if (moves) for (const [mx, my] of cells) ctx.roundRect(Math.round(mx) - (one ? w : 24) / 2, Math.round(my) - h / 2, one ? w : 24, h, 2); else ctx.roundRect(x, y, w, h, 2); ctx.fill(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      c.ids.forEach((q, i) => {
        const [mx, my] = moves ? cells[i].map(Math.round) : this.cellAt(c, i, x, y), cw = one ? w : 22, l = moves || !one ? mx - cw / 2 : x, t = my - CELL_H / 2, sel = chosen.has(q.id), hover = view.hoverSquad === q.id, st = MARK[q.status && q.status.key], men = (q.soldierIds || []).length, up = (q.soldierIds || []).reduce((n, id) => { const s = b.soldier(id); return n + (s && s.state !== 'dead' && s.state !== 'down' && s.state !== 'gone' ? 1 : 0); }, 0);
        ctx.globalAlpha = this.base; if (sel || hover) { ctx.fillStyle = sel ? '#4b4425' : '#3a3f36'; ctx.fillRect(l + 1, t + 1, cw - 2, CELL_H - 2); }
        ctx.fillStyle = this.colorOf(q); ctx.fillRect(l + 1, t + 1, cw - 2, 3); ctx.fillStyle = sel ? SELECTED : LIGHT; ctx.font = `700 12.5px ${CAPS}`; ctx.fillText(tagOf(q), one ? l + w - wide(q) / 2 - 1 : mx, my + 1);
        if (one) { ctx.strokeStyle = '#c9ccbc'; ctx.lineWidth = 1; strokeSymbol(ctx, symbolFor(q.type), l + 11, my + 1.4, 5); strikeOut(ctx, q, l + 11, my + 1.4, 5.5); }
        // Along the foot: how much of the team is left, in the colour of its trouble when it has any.
        ctx.fillStyle = 'rgba(163,166,148,0.28)'; ctx.fillRect(l + 2, t + CELL_H - 3, cw - 4, 2); ctx.fillStyle = st && q.status.key !== 'reloading' ? st : '#a9b29c'; ctx.fillRect(l + 2, t + CELL_H - 3, (cw - 4) * (men ? up / men : 1), 2);
        if (runsDry(q)) this.cartridge(ctx, l + cw - 4, my + 0.5);
        if (sel) { ctx.strokeStyle = SELECTED; ctx.lineWidth = 1.4; ctx.strokeRect(l + 0.5, t + 0.5, cw - 1, CELL_H - 1); }
        this.hits.push({ kind: 'squad', id: q.id, x: l, y: t, w: cw, h: CELL_H });
      });
    }
  }
  cartridge(ctx, x, y) { ctx.fillStyle = AMBER; ctx.fillRect(x - 1.3, y - 1.5, 2.6, 5.5); ctx.beginPath(); ctx.moveTo(x - 1.3, y - 2); ctx.lineTo(x, y - 5); ctx.lineTo(x + 1.3, y - 2); ctx.closePath(); ctx.fill(); }   // short of ammunition
  cellAt(c, i, x, y) { return [c.ids.length < 2 ? x + c.w / 2 : x + 2 + (i + 0.5) * 22, y + CELL_H / 2]; }
  stateMark(ctx, key, x, y, q) {
    ctx.save(); ctx.globalAlpha = this.base; ctx.strokeStyle = MARK[key]; ctx.fillStyle = MARK[key]; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
    ctx.lineJoin = 'round'; ctx.beginPath();
    if (key === 'dry') { this.cartridge(ctx, x - 3, y); this.cartridge(ctx, x + 2, y); }
    else if (key === 'pinned') {
      for (const o of [-3, 1.5]) { ctx.moveTo(x - 4, y + o - 1); ctx.lineTo(x, y + o + 3); ctx.lineTo(x + 4, y + o - 1); } ctx.stroke();
    }
    else if (key === 'shaken') {
      ctx.moveTo(x - 5, y); ctx.lineTo(x - 2.5, y - 3); ctx.lineTo(x, y + 3); ctx.lineTo(x + 2.5, y - 3); ctx.lineTo(x + 5, y); ctx.stroke();
    }
    // an arrow away from the fight
    else if (key === 'broken') {
      ctx.moveTo(x + 5, y - 4); ctx.lineTo(x - 4, y); ctx.lineTo(x + 5, y + 4); ctx.moveTo(x - 4, y); ctx.lineTo(x + 6, y); ctx.stroke();
    }
    else if (key === 'refusing') { ctx.arc(x, y, 4.4, 0, TAU); ctx.moveTo(x - 3, y + 3); ctx.lineTo(x + 3, y - 3); ctx.stroke(); }
    else if (key === 'waiting') {
      ctx.arc(x, y, 5.4, 0, TAU); ctx.fill(); ctx.fillStyle = INK; ctx.font = `700 9px ${TEXT}`; ctx.textAlign = 'center';
      ctx.textBaseline = 'middle'; ctx.fillText((q && q.order && q.order.goCode) || 'A', x, y + 0.5);
    }
    else { ctx.lineWidth = 1.5; ctx.arc(x, y, 3.8, 0.5, TAU - 0.5); ctx.stroke(); }
    ctx.restore();
  }
  unitSymbol(ctx, q, x, y, sel, hover, a, side = 'blue') {
    const st = q.status ? q.status.key : 'ready'; ctx.save(); ctx.globalAlpha = this.base * a;
    ctx.fillStyle = side === 'blue' ? '#3f79b8' : '#b83a26'; ctx.strokeStyle = sel ? SELECTED : INK; ctx.lineWidth = sel ? 2.6 : 1.2; ctx.beginPath();
    if (side === 'blue') ctx.roundRect(x - 12, y - 8.5, 24, 17, 1.5);
    else { ctx.moveTo(x, y - 12); ctx.lineTo(x + 13, y); ctx.lineTo(x, y + 12); ctx.lineTo(x - 13, y); ctx.closePath(); }
    ctx.fill(); if (side === 'blue' && this.colors.size) { ctx.save(); ctx.clip(); ctx.fillStyle = this.colorOf(q); ctx.fillRect(x - 12, y - 8.5, 24, 4.5); ctx.restore(); } ctx.stroke();
    ctx.strokeStyle = LIGHT; ctx.lineWidth = 1.2; const kind = symbolFor(q.type);
    if (side === 'blue' && SYMBOLS[kind].lines.length && kind !== 'sniper' && kind !== 'vehicle' && kind !== 'cmdv' && kind !== 'truck') {
      ctx.save(); ctx.beginPath(); ctx.rect(x - 11, y - 7.5, 22, 15); ctx.clip(); strokeSymbol(ctx, kind, x, y, 11); ctx.restore();
    } else strokeSymbol(ctx, kind, x, y, side === 'blue' ? 7 : 5.5);
    strikeOut(ctx, q, x, y, 9.5);
    if (hover && !sel) { ctx.strokeStyle = LIGHT; ctx.globalAlpha *= 0.6; ctx.strokeRect(x - 14.5, y - 11, 29, 22); }
    if (st === 'broken' || st === 'pinned') { ctx.globalAlpha = this.base * a; ctx.fillStyle = MARK[st]; ctx.fillRect(x - 12, y + 10, 24, 2); }
    ctx.restore();
  }

  // ---------- live ----------
  // view: see the contract. fx: the Effects of this battle (main feeds it with events and time).
  draw(ctx, xf, view, dt = 0, fx = null) {
    if (this.disposed) return; view = view || {}; dt = clamp(dt || 0, 0, 0.25);
    if (fx) this.fx = fx; const b = this.battle; this.begin(ctx, xf, view, dt);
    const t = this.terrain;
    ctx.save(); this.lightAt(b.time || 0); this.track(dt);
    if (fx && fx.marks.length) { for (const d of fx.marks) t.addDecal(d); fx.marks.length = 0; }
    t.update(3.5, this.v, xf.scale * this.dpr); if (this.warm && t.ready && this.warm.next().done) this.warm = null;
    const now = b.time || 0, beat = now + Math.min(0.1, this.since), fly = this.skies.list.length > 0, night = this.sky.night; if (this.dug) this.dug.look(dt, t.known); this.stores.look(this);
    this.field(ctx, view, dt, fx, this.openRoofs(view), now); ctx.globalAlpha = this.base; if (fly) this.skies.shadows(ctx, xf, this.dpr, beat, night);
    if (fx) { ctx.globalAlpha = this.base; fx.draw(ctx, xf, 'air'); }
    if (this.symbols < 0.5) this.ghosts(ctx); ctx.globalAlpha = this.base; if (fly) this.skies.draw(ctx, xf, this.dpr, beat); this.tint(ctx); this.nightEyes(ctx); ctx.globalAlpha = this.base;
    if (fly && night > 0.25) this.skies.draw(ctx, xf, this.dpr, beat, 0.34 * night); if (fly) this.skies.lights(ctx, xf, beat, night);
    if (fx) { ctx.globalAlpha = this.base; fx.draw(ctx, xf, 'glow'); }
    ctx.globalAlpha = this.base; if (this.works.length) this.dug.draw(ctx, this, view); this.placeNames(ctx); this.objectives(ctx, null); ctx.globalAlpha = this.base;
    const mine = (b.sides && b.sides.blue) || {};
    this.contactsNow = mine.contacts || []; this.foes.claim(this.contactsNow); this.foes.shadows(ctx); this.foes.rings(ctx); this.foes.place(view); ctx.globalAlpha = this.base; this.reserve(ctx, b); if (b.phase === 'deploy') this.expected(ctx, view.expected); this.orders(ctx, view); this.planned(ctx, view); this.support(ctx);
    drawUpstairs(ctx, xf, this.men); ctx.globalAlpha = this.base;
    this.contacts(ctx, mine.contacts || [], view, b.time || 0, dt); if (this.symbols < 0.5) this.foes.front(ctx); this.foes.plates(ctx, view); ctx.globalAlpha = this.base; if (fx) this.incoming(ctx, fx.warnings || []); this.drones(ctx);
    ctx.globalAlpha = this.base; if (fly) this.pilots(ctx, now); ctx.globalAlpha = this.base; if (this.symbols < 0.5) this.stores.draw(ctx, this); ctx.globalAlpha = this.base; this.squadLabels(ctx, view); if (this.works.length) { ctx.globalAlpha = this.base; this.dug.names(ctx, this, view); }
    ctx.globalAlpha = this.base; this.foes.edges(ctx, this.covers); this.armed(ctx, view);
    if (b.phase === 'deploy' && this.zoneAt)
      for (const z of this.zoneNames) pencilText(ctx, z.text, z.x, z.y, { color: '#a9cdf0', size: 18, align: 'center', seed: 4, halo: 'rgba(24,26,20,0.75)', alpha: z.on ? 1 : 0.6 });
    if (view.drag) {
      const { x0, y0, x1, y1 } = view.drag; ctx.globalAlpha = this.base * 0.1; ctx.fillStyle = LIGHT;
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); ctx.globalAlpha = this.base * 0.9;
      ctx.strokeStyle = LIGHT; ctx.lineWidth = 1;
      ctx.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
    ctx.restore();
  }

  // ---------- replay: what really happened ----------
  // enemies: with them or without them, everything else is always the truth. spot: one report drawn as pale shapes with a question mark for as long as it is given, for a
  // moment that is about a wrong one: a contact of this sample, its id, or a place { x, y }, which takes the report closest to it.
  drawReplay(ctx, xf, sample, { enemies: foes = true, spot = null } = {}) {
    if (this.disposed || !sample) return; const now = performance.now(), dt = clamp((now - (this.replayLast || now)) / 1000, 0, 0.1), b = this.battle;
    this.replayLast = now; this.begin(ctx, xf, null, dt); this.lightAt(sample.time || 0);
    const t = this.terrain, rec = b.recorder && b.recorder.ground ? b.recorder : null;
    if (!this.replaying) {
      this.replaying = true; this.motion.clear(); this.marks.clear(); this.foes.reset();
      if (rec) t.startReplay(groundMarks(rec, b.map)); else { t.revealAll(); if (this.fx) for (const d of this.fx.marks) t.addDecal(d); }
      if (this.fx) { this.fx.marks.length = 0; this.fx.clear(); }
    }
    if (rec) { // the ground as it was at this moment
      const n = changesBy(rec, sample.time);
      if (!this.ground || n !== this.groundN) { this.ground = groundAfter(rec, n, this.ground); this.groundN = n; }
      t.showAt(sample.time, this.ground, n);
    }
    const jump = Math.abs(sample.time - (this.replayAt ?? sample.time)); this.replayAt = sample.time; ctx.save(); this.men = []; this.dead = [];
    this.cars = []; this.wrecks = []; this.nowTime = sample.time; const shown = s => s.side === 'blue' || foes; this.foes.begin(dt, true);
    const follow = (id, x, y, a, e) => {
      let m = this.motion.get(id); if (!m) { m = { x, y, a, e, gait: 0, speed: 0, alpha: 1, now: true, shownAt: -9 }; this.motion.set(id, m); }
      const d = Math.hypot(x - m.x, y - m.y); m.fx = m.x; m.fy = m.y; m.tx = x; m.ty = y;
      if (jump > 0 && jump < 1) { m.gait += d; m.speed = lerp(m.speed, d / jump, 0.3); } else if (jump >= 1) { m.speed = 0; if (m.steps) m.steps.length = 0; } m.x = x; m.y = y; m.a = a;
      m.e = e; return m;
    };
    for (const s of sample.soldiers || []) {
      if (!shown(s) || s.crew || s.state === 'gone') continue;
      const m = follow(s.id, s.x, s.y, s.facing || 0, 0), real = b.soldier ? b.soldier(s.id) : null, man = { ...s, weapon: real && real.weapon, moving: m.speed > 0.2, firingUntil: 0 };
      if (s.side === 'red' && !OUT_OF_IT.has(s.state)) { m.now = true; this.foes.see(man, m, false, false); } else m.now = false;
      if (this.onScreen(s.x, s.y)) (s.state === 'dead' ? this.dead : this.men).push({ s: man, m, own: s.side === 'blue' });
    }
    for (const c of sample.vehicles || []) {
      if (!shown(c)) continue;
      const m = follow(c.id, c.x, c.y, c.heading || 0, c.turret === undefined ? c.heading || 0 : c.turret), real = b.vehicle ? b.vehicle(c.id) : null, car = { ...c, type: c.type || (real && real.type) || 'mrap' };
      if (c.side === 'red' && !OUT_OF_IT.has(c.state)) { m.now = true; this.foes.see(car, m, true, false); } else m.now = false;
      if (this.onScreen(c.x, c.y, 9)) (c.state === 'destroyed' ? this.wrecks : this.cars).push({ c: car, m, own: c.side === 'blue' });
    }
    const shots = (sample.shots || []).filter(shown); this.foes.gather(sample.time || 0, shots);
    t.update(rec ? 7 : 3.5, this.v, xf.scale * this.dpr); this.skies.show((sample.aircraft || []).filter(a => foes || a.side !== 'red')); this.field(ctx, null, dt, null, this.openRoofs(null), sample.time); ctx.globalAlpha = this.base; this.skies.shadows(ctx, xf, this.dpr, sample.time, this.sky.night); this.ghosts(ctx);
    ctx.globalAlpha = this.base; this.skies.draw(ctx, xf, this.dpr, sample.time); this.tint(ctx); this.nightEyes(ctx); ctx.globalAlpha = this.base; if (this.sky.night > 0.25) this.skies.draw(ctx, xf, this.dpr, sample.time, 0.34 * this.sky.night); this.skies.lights(ctx, xf, sample.time, this.sky.night);
    ctx.globalAlpha = this.base; if (this.symbols < 0.5) drawReplayFires(ctx, xf, [...this.wrecks.map(w => w.c), ...(b.crashes || []).filter(c => c.time <= sample.time && sample.time - c.time < 90), ...this.skies.list.filter(q => q.a.state === 'falling').map(q => q.m)], sample.time);
    drawReplayBlasts(ctx, xf, sample.explosions || []); drawReplayShots(ctx, xf, shots); ctx.globalAlpha = this.base; this.placeNames(ctx);
    this.objectives(ctx, sample.objectives || {}); ctx.globalAlpha = this.base;
    this.foes.place(); this.replaySquads(ctx, sample);
    const one = spot && this.reportAt(sample.contacts || [], spot); if (one) this.contacts(ctx, [one], null, sample.time, dt, true);
    ctx.globalAlpha = this.base; if (this.symbols < 0.5) this.foes.front(ctx); this.foes.plates(ctx, null, id => symbolFor((b.squad && b.squad(id) || {}).type || 'infantry'));
    ctx.restore();
  }
  reportAt(list, spot) {
    const id = typeof spot === 'object' ? spot.id : spot, own = id !== undefined && list.find(c => c.id === id); if (own) return own; if (typeof spot !== 'object' || spot.x === undefined) return null;
    if (spot.kind) return spot;                                       // a report the caller has kept himself
    let best = null, bd = 45; for (const c of list) { const d = dist(c.x, c.y, spot.x, spot.y); if (d < bd) { bd = d; best = c; } } return best;
  }
  replaySquads(ctx, sample) { // the names of our own teams
    const by = new Map(), b = this.battle;
    for (const s of [...(sample.soldiers || []), ...(sample.vehicles || [])]) {
      if (s.side !== 'blue' || s.crew || !s.squadId || ['dead', 'gone', 'down', 'destroyed'].includes(s.state)) continue;
      let g = by.get(s.squadId); if (!g) by.set(s.squadId, g = { x: 0, y: 0, n: 0 }); g.x += s.x; g.y += s.y; g.n++;
    }
    for (const [id, g] of by) {
      const q = b.squad ? b.squad(id) : null, x = this.X(g.x / g.n), y = this.Y(g.y / g.n);
      if (!q || x < -40 || y < -40 || x > this.w + 40 || y > this.h + 40) continue;
      if (this.symbols > 0.02) this.unitSymbol(ctx, { type: q.type }, x, y, false, false, this.symbols);
      if (this.xf.scale < 2.2 * this.far) continue; ctx.save(); // a large field on a small screen still shows men, so it shows who they are
      ctx.globalAlpha = this.base * 0.85; ctx.font = `600 11px ${CAPS}`;
      const name = q.name.toUpperCase(), w = ctx.measureText(name).width + 11,
        [cx, cy] = this.fit(x, y - 18 - this.man * 0.6, w, 14, [[0, 0], [0, 36 + this.man], [w, 14], [-w, 14]], 'r' + id);
      ctx.fillStyle = INK; ctx.fillRect(cx - w / 2, cy - 7, w, 14); ctx.fillStyle = SIDE.blue; ctx.fillRect(cx - w / 2, cy - 7, 3, 14);
      ctx.fillStyle = LIGHT; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(name, cx - w / 2 + 7, cy + 0.5); ctx.restore();
    }
  }

  // ---------- what is under the mouse ----------
  // mx, my: the mouse in screen pixels, like the other views. Uses the transform of the last frame.
  // An enemy in sight that nobody has reported yet comes back as { kind: 'contact', id: null }: fire at that spot. With `at` the mouse is on his plate and not on him: fire there.
  // The cross of planned opening fire is { kind: 'plan', id: its place in the list }.
  pick(mx, my) {
    if (!this.xf || this.disposed) return null; const edge = this.foes.edgeAt(mx, my); if (edge) return { kind: 'edge', id: edge.id, x: edge.x, y: edge.y }; const plan = this.hits.find(h => h.kind === 'plan' && mx >= h.x && mx <= h.x + h.w && my >= h.y && my <= h.y + h.h); if (plan) return { kind: 'plan', id: plan.id };
    const b = this.battle, s = this.xf.scale, x = (mx - this.xf.ox) / s, y = (my - this.xf.oy) / s;
    for (const kind of ['squad', 'contact'])
      for (let i = this.hits.length - 1; i >= 0; i--) {
        const h = this.hits[i]; if (h.kind === kind && mx >= h.x && mx <= h.x + h.w && my >= h.y && my <= h.y + h.h) return h.at && !h.id ? { kind, id: h.id, at: h.at } : { kind, id: h.id };
      }
    let best = null, bd = Infinity;
    const near = (kind, id, d, reach) => {
      if (d <= reach && d < bd) { bd = d; best = { kind, id }; }
    }, tol = Math.max(1, 11 / s, this.man * 0.6 / s), sees = (b.visible && b.visible.blue) || new Set(),
      contacts = (b.sides && b.sides.blue && b.sides.blue.contacts) || [];
    const spotted = (px, py, d, reach) => {
      if (d > reach || d >= bd) return; let c = null, cd = Infinity;
      // His own mark is in sight and close by. A man nobody has reported yet has none: then the spot itself is what the player points at.
      for (const q of contacts) { const k = dist(q.x, q.y, px, py); if (q.visible && k < cd && k <= Math.max(10, q.error + 6)) { cd = k; c = q; } }
      bd = d; best = { kind: 'contact', id: c ? c.id : null };
    };
    for (const m of b.soldiers || []) {
      if (m.crew || !onField(m)) continue; const own = m.side === 'blue';
      if (!own && !sees.has(m.id)) continue; const g = this.motion.get(m.id) || m, d = dist(g.x, g.y, x, y);
      if (own) { const q = b.squad(m.squadId); if (q && q.active !== false) near('squad', m.squadId, d, tol); } else spotted(g.x, g.y, d, tol);
    }
    for (const c of b.vehicles || []) {
      if (c.state === 'destroyed' || c.gone) continue; const own = c.side === 'blue';
      if (!own && !sees.has(c.id)) continue;
      const g = this.motion.get(c.id) || c, d = dist(g.x, g.y, x, y),
        r = Math.max(tol, (VEHICLE_SHAPE[c.type] || VEHICLE_SHAPE.mrap).half * this.car / s * 0.85);
      if (own) near('squad', c.squadId, d, r); else spotted(g.x, g.y, d, r);
    }
    if (this.symbols > 0.4)
      for (const q of b.squads || []) if (q.side === 'blue' && q.active !== false) near('squad', q.id, dist(q.x, q.y, x, y), 16 / s);
    if (best) return best;
    // A click on a shape, or close to one, means that report. Beside it there is room to walk into the house next door.
    for (const c of contacts) near('contact', c.id, this.foes.last.reach(c.id, mx, my), GRAB);
    if (best) return best;
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i];
      if (h.kind === 'objective' && mx >= h.x && mx <= h.x + h.w && my >= h.y && my <= h.y + h.h) return { kind: 'objective', id: h.id };
    }
    for (const o of b.objectives || []) near('objective', o.id, dist(o.x, o.y, x, y), o.r); return best;
  }
}
