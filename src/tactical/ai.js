// The commander: plans attacks and defences for one side, using only that side's own reports.
// It never reads the enemy's true state. Its picture of the enemy is `sides[side].contacts` plus the men in
// `visible[side]`, so frightened squads mislead it exactly as they mislead the player.
//
// It thinks every few seconds, in small steps spread over the ticks, and speaks only through battle.command().
import { floorsHere, losTo, upOf } from './height.js';
import { BATTLE_TIME_LIMIT, other } from '../core/constants.js';
import { clamp, dist, angleTo, angleDiff } from '../core/math.js';
import { RNG, hashSeed } from '../core/rng.js';
import { T, TILES } from '../data/tiles.js';
import { UNIT_TYPES, SUPPORT } from '../data/units.js';
import { findCover, nearestOpen } from './path.js';
import { describePlace } from './intel.js';
import { bears } from './movement.js';
import { wants, loaded } from './stores.js';

// Difficulty changes how fast, how boldly and how well the commander coordinates, never what it knows.
//   think, react: seconds between two decisions, and before a new report counts. groups: directions of one attack. front: share of the assault teams he dares to use.
//   flank: how much he wants the second group to come from somewhere else. screen: how open the last stretch must be before he asks for smoke.
//   blur: how far off the best ground his choice of a post may be.
//   bold: looks first, shells what he finds, and then goes in with everybody, one blow after the other.
//   mass: how often he throws everybody at one place, shoulder to shoulder, instead of planning.
//   lead: shells go where a moving enemy will be. patience: seconds of silence before he sends somebody to look. together: armour goes in with the infantry.
const LEVELS = {
  easy:   { think: 5.0, react: 10,  groups: 1, front: 0.4,  flank: 1,   sync: false, smoke: 0.3, screen: 0.6,  support: 0.35, lead: false, reserve: 0, regroup: 38, suppress: false, retake: 40, cool: false, pace: 1.7, grit: 0.3, patience: 150, together: false, blur: 45, bold: false, mass: 0.1 },
  normal: { think: 3.0, react: 5.0, groups: 2, front: 0.75, flank: 1,   sync: true,  smoke: 0.7, screen: 0.5,  support: 0.7,  lead: true,  reserve: 1, regroup: 36, suppress: true,  retake: 14, cool: true,  pace: 1,   grit: 0.45, patience: 85, together: false, blur: 24, bold: false, mass: 0.15 },
  hard:   { think: 1.7, react: 1.5, groups: 3, front: 1,    flank: 1.4, sync: true,  smoke: 1,   screen: 0.35, support: 1.2,  lead: true,  reserve: 1, regroup: 13, suppress: true,  retake: 9,  cool: true,  pace: 0.9, grit: 0.55, patience: 50, together: true, blur: 6, bold: true, mass: 0.15 },
};
// The player's own lieutenant is a decent one, whatever the opponent is like.
const LIEUTENANT = { think: 2.2, react: 2.5, groups: 2, front: 1, flank: 1, sync: true, smoke: 0.8, screen: 0.45, support: 0.8, lead: true, reserve: 1, regroup: 34, suppress: true, retake: 12, cool: true, pace: 1, grit: 0.5, patience: 80, together: false, blur: 12, bold: false, mass: 0 };
// How a defender likes to stand, with how often he picks it. The same town is held differently the next time.
//   depth:   a team in every place, the guns in the middle, and a trap on the way in.
//   forward: he meets the attack in front of the first place and falls back from there.
//   strong:  one place becomes a fortress. The others are outposts, which fall back to it.
const STYLES = { depth: 1, forward: 1, strong: 1 };
// How dangerous each kind of contact is to infantry in the open, and how far it reaches.
const THREAT = {
  infantry: { w: 0.55, r: 90 }, mg: { w: 1.6, r: 150 }, sniper: { w: 0.9, r: 190 }, at: { w: 0.35, r: 90 }, mortar: { w: 0.1, r: 60 },
  vehicle: { w: 1.6, r: 150 }, tank: { w: 2.2, r: 190 }, truck: { w: 0.12, r: 30 }, unknown: { w: 0.35, r: 70 },
};
const ASSAULT_VALUE = { assault: 1.35, engineer: 1.1, rifle: 1, regular: 1, militia: 0.8, rpg: 0.5, at: 0.3, command: 0.2, drone: 0, mg: 0.3, sniper: 0, mortar: 0 };

// Vehicles and houses. tight: from this share of houses on a square counts as "between houses". near: when it stops there, our own infantry has to be this close.
//   keep: how long, in seconds, a street counts as looked at after our men were there. far: how close and how far from an objective it wants to shoot, in metres.
//   town: how close when that place has houses around it and the infantry leads, door: once our men are inside.
const HEAVY = { tight: 0.12, near: 20, keep: 100, far: [60, 150], town: 40, door: 14 }, LIGHT = { tight: 0.16, near: 28, keep: 150, far: [45, 120], town: 40, door: 14 }; // cars and pickups take more risks

const punch = s => (s.sq.dismounted ? 0.25 : ASSAULT_VALUE[s.sq.type] ?? 0.8); // how good a team is at going in first

// ================================================================ the ground, seen as 8 m squares
// Battlefields differ in size, and several battles run next to each other. on(map) lays the grid over the one a commander is about to think about: every way into
// a commander begins with it, and he never thinks about two battles in one breath.
//
// Thinking takes time, and nobody may notice: a battle has a tenth of a second for everything. So the plans are generators. They stop between two squads or two
// calculations, count what they spent, and go on in the next step. Counted in work and not in time, or two computers would play two different battles.
const CELL = 8, PER_STEP = 1700, LOOK = 24; let spent = 0; // LOOK: one square with its lines of sight
const all = job => { while (!job.next().done); }; // in one go, before the battle
let MAP_W = 0, MAP_H = 0, GW = 0, GH = 0, CELLS = 0, FC, FP, FD, HEAP, HK; const ROOM = new Map();
function on(map) {
  if (map.w === MAP_W && map.h === MAP_H) return; MAP_W = map.w; MAP_H = map.h; GW = Math.ceil(MAP_W / CELL); GH = Math.ceil(MAP_H / CELL); CELLS = GW * GH; const key = `${GW} ${GH}`;
  if (!ROOM.has(key)) ROOM.set(key, [new Float64Array(CELLS), new Int32Array(CELLS), new Uint8Array(CELLS), new Int32Array(CELLS * 9), new Float64Array(CELLS * 9)]); [FC, FP, FD, HEAP, HK] = ROOM.get(key);
}
const cellAt = (x, y) => clamp(y / CELL | 0, 0, GH - 1) * GW + clamp(x / CELL | 0, 0, GW - 1);
const mids = c => ({ x: (c % GW) * CELL + CELL / 2, y: (c / GW | 0) * CELL + CELL / 2 });

class Ground {
  constructor(map) { on(map); this.map = map; all(this.scan()); }
  *scan() { // a row of squares at a time
    const map = this.map; this.version = map.version; if (!this.px) this.lay();
    for (let c = 0; c < CELLS; c++) {
      if (c % GW === 0 && c) { spent += GW * 4; yield; }
      const x0 = (c % GW) * CELL, y0 = (c / GW | 0) * CELL; let ok = 0, n = 0, sum = 0, hide = 0, drive = 0, built = 0, road = 0, best = -9, bx = x0 + 4, by = y0 + 4;
      for (let y = y0; y < Math.min(y0 + CELL, map.h); y++) for (let x = x0; x < Math.min(x0 + CELL, map.w); x++) {
        const i = y * map.w + x, d = TILES[map.tiles[i]]; n++;
        if (map.building[i] >= 0) built++;
        if (map.tiles[i] === T.ROAD || map.tiles[i] === T.BRIDGE) road++;
        if (d.veh < 3) drive++;
        if (d.inf === Infinity) continue;
        ok++; sum += Math.min(d.inf, 4); const h = Math.max(d.conceal, d.cover * 0.8) + (map.building[i] >= 0 ? 0.35 : 0); hide += h;
        const s = h + (d.inf > 2 ? -0.5 : 0) - 0.05 * Math.hypot(x + 0.5 - x0 - 4, y + 0.5 - y0 - 4); if (s > best) { best = s; bx = x + 0.5; by = y + 0.5; }
      }
      this.tall[c] = Math.max(0, floorsHere(map, bx, by) - 1); this.px[c] = bx; this.py[c] = by; this.built[c] = built / n; this.road[c] = road >= 6 ? 1 : 0; this.veh[c] = drive / n;
      this.cost[c] = ok < n * 0.2 ? Infinity : sum / ok + (1 - ok / n) * 1.2; this.hide[c] = ok ? clamp(hide / ok * 1.35, 0, 1) : 0;
    }
    for (let c = 0; c < CELLS; c++) {
      if (c % (GW * 8) === 0) { spent += GW * 4; yield; }
      const cx = c % GW, cy = c / GW | 0; let sum = 0, n = 0;
      for (let y = Math.max(0, cy - 3); y <= Math.min(GH - 1, cy + 3); y++) for (let x = Math.max(0, cx - 3); x <= Math.min(GW - 1, cx + 3); x++) { const w = (Math.abs(x - cx) > 2 ? 0.5 : 1) * (Math.abs(y - cy) > 2 ? 0.5 : 1); n += w; sum += w * this.built[y * GW + x]; }
      this.street[c] = sum / n;
    }
  }
  lay() {
    this.px = new Float32Array(CELLS); this.py = new Float32Array(CELLS); // the best place to stand in each square
    this.cost = new Float32Array(CELLS); this.hide = new Float32Array(CELLS); this.veh = new Float32Array(CELLS);
    this.road = new Uint8Array(CELLS); this.built = new Float32Array(CELLS); this.tall = new Uint8Array(CELLS); // flights of stairs at the best spot of a square
    this.street = new Float32Array(CELLS); // share of houses in the 50 m around: above TIGHT a rocket can come out of any window
  }
  // Roads going off in three directions or more: seen from everywhere.
  crossing(c) { const x = c % GW, y = c / GW | 0, at = (dx, dy) => (x + dx >= 0 && y + dy >= 0 && x + dx < GW && y + dy < GH ? this.road[(y + dy) * GW + x + dx] : 0); return this.road[c] && at(2, 0) + at(-2, 0) + at(0, 2) + at(0, -2) > 2; }
  // Is there a house right next to this square, but not in front of somebody who looks along `a`?
  wall(c, a) {
    const x = c % GW, y = c / GW | 0;
    for (let k = 0; k < 4; k++) { const dx = k === 0 ? 1 : k === 1 ? -1 : 0, dy = k === 2 ? 1 : k === 3 ? -1 : 0; if (x + dx >= 0 && y + dy >= 0 && x + dx < GW && y + dy < GH && this.built[(y + dy) * GW + x + dx] > 0.4 && Math.abs(angleDiff(a, Math.atan2(dy, dx))) > 0.9) return true; }
    return false;
  }
  town(x, y, r = 40) { // how built-up the surroundings are, 0..1
    let n = 0, b = 0; for (let c = 0; c < CELLS; c++) { const m = mids(c); if (dist(m.x, m.y, x, y) < r) { n++; b += this.built[c]; } }
    return n ? b / n : 0;
  }
}

// Cheapest way from a point to every square at once. Routes and positions are both read from the result.
function flood(g, x, y, { seen = null, danger = null, expose = 1, veh = false, shun = null, bar = null } = {}) { // bar: squares nobody goes into. Who stands in one may leave it
  FC.fill(Infinity); FP.fill(-1); FD.fill(0); let n = 0;
  const push = (c, k) => {
    let i = n++; while (i > 0) { const p = (i - 1) >> 1; if (HK[p] <= k) break; HEAP[i] = HEAP[p]; HK[i] = HK[p]; i = p; } HEAP[i] = c; HK[i] = k;
  };
  const pop = () => {
    const top = HEAP[0], c = HEAP[--n], k = HK[n]; let i = 0;
    for (;;) { let q = i * 2 + 1; if (q >= n) break; if (q + 1 < n && HK[q + 1] < HK[q]) q++; if (HK[q] >= k) break; HEAP[i] = HEAP[q]; HK[i] = HK[q]; i = q; } HEAP[i] = c;
    HK[i] = k; return top;
  };
  const s = cellAt(x, y); FC[s] = 0; push(s, 0);
  while (n) {
    const c = pop(); if (FD[c]) continue; FD[c] = 1; spent++; const cx = c % GW, cy = c / GW | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue; const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
      const q = ny * GW + nx; if (FD[q] || g.cost[q] === Infinity || (veh && g.veh[q] < 0.35) || (bar && bar[q] && !bar[c])) continue;
      let k = veh ? 1.1 + (1 - g.veh[q]) * 2 - g.road[q] * 0.3 : g.cost[q] + expose * (1 - g.hide[q]) * (0.35 + (seen ? seen[q] * 1.7 : 0.4));
      if (danger) k += danger[q] * (veh ? 0.8 : 4.5) * expose; if (bar && bar[q]) k *= 3;
      if (shun) for (const s of shun) { const m = (nx * CELL + 4 - s.x) ** 2 + (ny * CELL + 4 - s.y) ** 2; if (m < s.r * s.r) k += s.w * (1 - Math.sqrt(m) / s.r); }
      const nc = FC[c] + k * (dx && dy ? CELL * 1.414 : CELL); if (nc < FC[q]) { FC[q] = nc; FP[q] = c; push(q, nc); }
    }
  }
  return { cost: Float64Array.from(FC), prev: Int32Array.from(FP) };
}
// A handful of waypoints that keep the shape of the route.
function trail(g, f, c, max = 4, veh = false) {
  if (c < 0 || f.cost[c] === Infinity) return [];
  const cells = []; for (let p = c; p >= 0; p = f.prev[p]) cells.push(p); cells.reverse();
  const pts = cells.map(p => (veh ? mids(p) : { x: g.px[p], y: g.py[p] })); // men use the best corner of a square, a hull its middle
  const keep = new Set([0, pts.length - 1]);
  while (keep.size < max + 1) {
    let best = -1, bd = 9; const k = [...keep].sort((a, b) => a - b);
    for (let s = 0; s + 1 < k.length; s++) {
      const A = pts[k[s]], B = pts[k[s + 1]], L = dist(A.x, A.y, B.x, B.y) || 1;
      for (let i = k[s] + 1; i < k[s + 1]; i++) {
        const d = Math.abs((B.x - A.x) * (A.y - pts[i].y) - (A.x - pts[i].x) * (B.y - A.y)) / L; if (d > bd) { bd = d; best = i; }
      }
    }
    if (best < 0) break; keep.add(best);
  }
  return [...keep].sort((a, b) => a - b).slice(1).map(i => pts[i]);
}
// A defender's ground is a strip along his edge, plus a circle round each of his places further out. The circles are for the men inside those places; guns and traps stay in the strip.
const within = (z, x, y) => x >= z.x && y >= z.y && x <= z.x + z.w && y <= z.y + z.h;
const roundTo = (v, m) => Math.round(v * m) / m, cap = t => t[0].toUpperCase() + t.slice(1);

// ================================================================ the commander
export function createCommander(battle, side) { return new Commander(battle, side); }

class Commander {
  constructor(battle, side) {
    on(battle.map); this.b = battle; this.side = side; this.foe = other(side);
    this.level = side === 'blue' ? LIEUTENANT : (battle.spec && LEVELS[battle.spec.difficulty]) || LEVELS.normal;
    this.careful = side === 'blue';        // the player's lieutenant explains himself, and goes home before the last man falls. In a fight hesitation only costs more men
    this.rng = new RNG(hashSeed((battle.spec && battle.spec.seed) ?? 1, (battle.spec && battle.spec.id) ?? '', side, 'commander')); // the town and the battle: he does not fight the same way twice
    this.style = this.rng.pick(Object.keys(STYLES).flatMap(k => Array(STYLES[k]).fill(k)));
    // How an attack opens. tempo: straight in, by the book, or only after a good look and some shells. swing: the side he prefers to come from, seen from his start line.
    this.opening = { tempo: this.rng.pick(this.level.bold ? ['careful', 'careful', 'steady'] : ['quick', 'steady', 'steady', 'careful']), swing: this.rng.pick([-1, 0, 0, 1]), look: this.rng.chance(0.2) ? Infinity : this.rng.range(12, 45), wait: this.rng.range(24, 40), first: true, mass: this.rng.chance(this.level.mass) && battle.map.w <= 256 };
    this.opening.step = this.opening.tempo === 'quick' ? 12 : 25; this.opening.engines = (this.opening.tempo === 'careful' ? Math.max(this.opening.wait, 25) : this.opening.step) + 6;
    this.attacking = battle.spec ? battle.spec.attacker === side : side === 'blue';
    this.reset();
  }
  reset() {
    this.jobs = []; this.thought = null; this.out = []; this.next = 0; this.lastStep = -1;
    this.last = {};      // squadId -> what we told it last
    this.role = {};      // squadId -> { job:'base'|'assault'|'garrison'|'reserve'|'post'|'spent'|'mortar', ... }
    this.busy = {};      // squadId -> time until which a reaction takes precedence over the plan
    this.men = {};       // squadId -> men seen last time, to notice losses
    this.known = {};     // contactId -> when we first took notice
    this.effort = null; this.posts = null; this.bad = []; this.tries = {};
    this.foes = []; this.squads = []; this.others = []; this.part = false; this.danger = new Float32Array(CELLS); this.fields = {}; this.view = {}; this.work = null;
    this.regroupUntil = 0; this.mortar = {}; this.fireUntil = {}; this.supportAt = 0; this.saidAt = -99; this.lostAt = {}; this.worn = {}; this.nagAt = {}; this.nextTrip = 0; this.bled = 0; this.peekAt = 0; this.hail = null;
    this.chase = false;  // the enemy is breaking: straight on to the next place, without the long preparation
    this.eyes = null;    // which squares near our start line can be seen from his side, see lookouts()
    this.bare = {};      // objectiveId -> until when we leave it without a new garrison, because its men are needed elsewhere
    this.strikes = [];   // { x, y, t } where we called shells, so that the same spot does not get a second load at once
    this.track = {};     // contactId -> { x, y, t, vx, vy }: which way they are going, as far as our reports tell
    this.stirAt = this.b.time; this.trips = 0; // when anything last happened, and how often we have sent somebody to look
    this.fills = {};     // squadId -> { truck, until }: teams on their way to the supply trucks
    this.seat = {};      // squadId -> where a vehicle stands or is going, see ride()
    this.ranAt = {};     // squadId -> when it was last seen running
    this.trod = new Float32Array(CELLS).fill(-999); this.goal = null; this.aloneAt = 0; this.lastMark = 0; this.toldAt = {}; // trod: when our own infantry was last in or next to a square
    this.hopeless = 0; this.stalledAt = 0; this.lastPush = 0; this.effortAt = this.b.time;
    this.fell = []; this.state = {}; this.grip = {}; this.takenAt = {}; this.leftAt = {}; this.allIn = 0; // in defence: { x, y, n, t } of our losses, how every place stands (survey), since when he has it, and whether we said that we leave it to him
  }

  // Before the battle: a defender is not surprised at the edge of the map, his teams are already where he wants them.
  // Returns [{ id, x, y, facing, order }] for the battle to put on the ground.
  deploy() {
    on(this.b.map); const b = this.b, out = []; if (this.attacking || !b.objectives.length || !b.squadsOf(this.side).length) return out;
    this.ground = new Ground(b.map); while (!this.studied) this.study();
    this.sense(); this.integrate(); all(this.makePosts()); all(this.manPosts(0)); all(this.heavyWeapons());
    for (const { id, list } of this.out) {
      const p = list[list.length - 1], order = this.careful ? 'defend' : p.order; // hiding is an order the player should give himself
      out.push({ id, x: p.x, y: p.y, facing: p.facing, order }); this.last[id] = { order, x: p.x, y: p.y, t: 0 };
    }
    this.out = []; return out;
  }

  // An attacker forms up where the objectives cannot see him, spread over his edge of the map.
  formUp(zone, list = this.b.squadsOf(this.side)) {
    on(this.b.map); const b = this.b, g = this.ground, out = [], from = this.enemySide(); if (!g) return out;
    this.lookouts(zone);
    const wide = zone.h > zone.w, foot = list.filter(s => s.kind !== 'vehicle'), rear = s => ['mg', 'at', 'mortar', 'sniper'].includes(s.def.role) || !!s.def.aura || !!s.def.stores || s.type === 'drone';
    const line = [...foot.filter(s => !rear(s)), ...foot.filter(rear)], front = Math.max(1, line.filter(s => !rear(s)).length), back = Math.max(1, line.length - front);
    [...list.filter(s => s.kind === 'vehicle'), ...line].forEach(sq => { // soft: a supply truck, one burst and it burns. Out of sight comes before everything else
      const veh = sq.kind === 'vehicle', soft = !!sq.def.stores, i = line.indexOf(sq), u = veh ? 0.5 : i < front ? (i + 0.5) / front : (i - front + 0.5) / back, D = veh ? sq.def.vehicle.len : 0; let best = null, bs = -Infinity;
      for (let c = 0; c < CELLS; c++) {
        const x = veh ? mids(c).x : g.px[c], y = veh ? mids(c).y : g.py[c]; if (x < zone.x + 2 || y < zone.y + 2 || x > zone.x + zone.w - 2 || y > zone.y + zone.h - 2 || g.cost[c] === Infinity || (veh && g.veh[c] < 0.7)) continue;
        let seen = 0; for (const o of b.objectives) seen += this.view[o.id][c];
        let v = g.hide[c] * (veh ? 6 : 16) - Math.min(seen, 1.5) * (soft ? 60 : 26) - this.eyes[c] * 110 + g.road[c] * (soft ? 4 : veh ? 14 : -8) - Math.abs((wide ? (y - zone.y) / zone.h : (x - zone.x) / zone.w) - u) * (veh ? 8 : 40) - dist(x, y, from.x, from.y) * (rear(sq) ? 0.02 : 0.12);
        for (const p of out) { const d = dist(p.x, p.y, x, y), room = veh || p.veh ? 11 + D * 0.4 : 9; if (d < room) v -= (room - d) * 6; }
        if (v > bs) { bs = v; best = { x, y }; }
      }
      if (best) out.push({ id: sq.id, x: best.x, y: best.y, facing: angleTo(best.x, best.y, from.x, from.y), veh });
    });
    return out;
  }
  // Nobody knows yet where his forward teams are, but anybody can read from the map where they could be: in cover, on his ground or in one of his places, looking our way, and upstairs where there are stairs.
  // eyes: for every square, the share of those places that can see it.
  lookouts(zone) {
    const b = this.b, g = this.ground, his = b.sides[this.foe].zone, posts = [], watch = [], was = this.eyes; this.eyes = new Float32Array(CELLS);
    const near = (x, y) => Math.hypot(Math.max(zone.x - x, 0, x - zone.x - zone.w), Math.max(zone.y - y, 0, y - zone.y - zone.h)), list = [];
    for (let c = 0; c < CELLS; c++) {
      const x = g.px[c], y = g.py[c], strip = x > his.x && y > his.y && x < his.x + his.w && y < his.y + his.h; if (g.cost[c] === Infinity || g.hide[c] <= 0.3 || !(strip || b.objectives.some(o => dist(o.x, o.y, x, y) < o.r + 6))) continue;
      list.push({ x, y, up: Math.min(2, g.tall[c]), strip, v: near(x, y) - g.hide[c] * 20 });
    }
    for (const p of list.sort((p, q) => p.v - q.v || p.x - q.x || p.y - q.y)) {
      if (p.strip && posts.length < 12 && posts.every(q => dist(p.x, p.y, q.x, q.y) > 22)) posts.push(p);
      if (watch.length < 48 && watch.every(q => dist(p.x, p.y, q.x, q.y) > (p.up ? 7 : 11))) watch.push(p); // every house front counts, one bush in a field stands for the next
    }
    if (!watch.length) return;
    for (let c = 0; c < CELLS; c++) {
      if (g.cost[c] === Infinity || near(g.px[c], g.py[c]) > 45) continue; let n = 0, all = 0;
      for (const p of watch) if (dist(p.x, p.y, g.px[c], g.py[c]) < 135) { const w = p.up ? 2 : 1; all += w; if (losTo(b.map, p, g.px[c], g.py[c]) > 0.15) n += w; } this.eyes[c] = Math.min(1, n / Math.max(8, all) * 2);
    }
    if (was) for (let c = 0; c < CELLS; c++) this.eyes[c] = Math.max(this.eyes[c], was[c]); this.guess = posts; // where he could be, for the opening fire
  }
  // Both sides have the same map in their pocket, so the slow work of reading it is done only once.
  learn(from) { on(this.b.map); if (from.ground && from.studied) { this.view = { ...from.view }; this.ground = new Ground(this.b.map); } }

  step() {
    const b = this.b; on(b.map);
    if (b.phase === 'over') return;
    if (b.phase === 'deploy') return;
    if (this.side === 'blue' && b.sides.blue.delegated === false && !b.sides.blue.led) { this.rise(); this.away = true; return; }
    // Taking over a fight somebody else was running: forget the old plan, look at the situation afresh.
    if (this.away || (this.lastStep >= 0 && b.time - this.lastStep > 3)) {
      this.guest = this.guest || (this.away && b.time > 5); this.away = false; const g = this.ground, v = this.view, t = this.tries; this.reset(); this.ground = g; this.view = v; this.tries = t;
    }
    this.lastStep = b.time;
    if (this.brief && b.time > 2) { const text = this.brief; this.brief = null; this.say(text); }
    if (!this.ground) { this.ground = new Ground(b.map); return; }
    if (this.out.length && !this.thought) { this.send(this.out.shift()); return; }         // path finding behind an order is the costly part, so one squad a tick
    if (this.thought) { this.think(); return; }
    if (this.jobs.length) { this.thought = this[this.jobs.shift()]() || null; if (this.thought) this.think(); return; }
    if (b.time < this.next) { this.study(); return; }
    this.next = b.time + this.level.think * this.rng.range(0.85, 1.15);
    this.jobs.push('sense', 'react', 'command', 'heavyWeapons', 'refill', 'support', 'idle');
  }

  think() { spent = 0; while (spent < PER_STEP && this.thought) if (this.thought.next().done) this.thought = null; this.tired = spent; } // tired: what this step took, for the tests

  // ---------- slow background work: who can see what ----------
  study() {
    const map = this.b.map, g = this.ground;
    if (!this.work) {
      const o = this.b.objectives.find(k => !this.view[k.id]);
      if (o) { // from the edge of the objective outward, because its middle is usually indoors
        const high = p => ({ ...p, up: Math.min(1, Math.max(0, floorsHere(map, p.x, p.y) - 1)) }), eyes = [high({ x: o.x, y: o.y })];
        for (let k = 0; k < 6; k++) {
          const p = { x: o.x + Math.cos(k * 1.047) * o.r * 0.9, y: o.y + Math.sin(k * 1.047) * o.r * 0.9 };
          if (map.inside(p.x, p.y) && TILES[map.tile(p.x, p.y)].opacity < 0.5) eyes.push(high(p));
        }
        this.work = { kind: 'view', id: o.id, eyes, arr: new Float32Array(CELLS), i: 0 };
      } else {
        const f = this.foes.find(k => k.id && k.conf > 0.25 && !this.fresh(k));
        if (f) this.work = { kind: 'field', id: f.id, eyes: [{ x: f.x, y: f.y, up: Math.min(f.kind === 'mg' || f.kind === 'sniper' ? 2 : 1, Math.max(0, floorsHere(map, f.x, f.y) - 1)) }], arr: new Float32Array(CELLS), i: 0 };
        else if (map.version - g.version > 150) { this.thought = g.scan(); return; }
        else return;
      }
    }
    const w = this.work; let looks = 170;
    for (; w.i < CELLS && looks > 0; w.i++) {
      if (g.cost[w.i] === Infinity) continue; let sum = 0;
      for (const e of w.eyes) if (dist(e.x, e.y, g.px[w.i], g.py[w.i]) < 200) { sum += losTo(map, e, g.px[w.i], g.py[w.i]); looks--; }
      w.arr[w.i] = Math.min(1, sum / Math.max(1, w.eyes.length * 0.6));
    }
    if (w.i >= CELLS) { if (w.kind === 'view') this.view[w.id] = w.arr; else this.fields[w.id] = { x: w.eyes[0].x, y: w.eyes[0].y, arr: w.arr }; this.work = null; }
  }
  fresh(f) { const k = this.fields[f.id]; return k && dist(k.x, k.y, f.x, f.y) < 9; }
  get studied() { return this.b.objectives.every(o => this.view[o.id]); }

  // ---------- the picture ----------
  sense() {
    const b = this.b, now = b.time, me = b.sides[this.side]; this.squads = []; this.others = []; this.fell = this.fell.filter(k => now - k.t < 40); this.part = !!me.led; // part: somebody else leads the rest. He keeps his hands off them, and off the guns
    for (const sq of b.squadsOf(this.side)) {
      if (this.part && !me.led.includes(sq.id)) { if (sq.active) this.others.push({ id: sq.id, x: sq.x, y: sq.y, sq }); delete this.role[sq.id]; delete this.last[sq.id]; continue; }
      if (!sq.active) { delete this.role[sq.id]; if (this.men[sq.id]) this.fell.push({ x: sq.x, y: sq.y, n: this.men[sq.id], t: now }); this.men[sq.id] = 0; continue; } // no answer any more
      let n = 0;
      for (const id of sq.soldierIds) {
        const s = b.soldier(id); if (s && (s.state === 'ok' || s.state === 'pinned' || s.state === 'panicked' || s.state === 'broken')) n++;
      }
      const v = sq.vehicleId ? b.vehicle(sq.vehicleId) : null, key = sq.status ? sq.status.key : 'ready', full = Math.max(1, sq.soldierIds.length);
      if (this.men[sq.id] > n) { this.lostAt[sq.id] = now; this.fell.push({ x: sq.x, y: sq.y, n: this.men[sq.id] - n, t: now }); } this.men[sq.id] = n;
      const crewed = v && (v.state === 'ok' || v.state === 'immobile');
      this.squads.push({ sq, id: sq.id, x: sq.x, y: sq.y, n, full, strength: crewed ? 0.4 * n / full + 0.6 * v.hp / v.maxHp : n / full, v: crewed ? v : null, veh: !!crewed, stuck: !!v && v.state === 'immobile',
        role: (sq.def || UNIT_TYPES[sq.type]).role, key, supp: sq.suppression || 0, morale: sq.morale ?? 70, usable: key !== 'broken' && key !== 'out' && key !== 'destroyed' && !(sq.order && sq.order.type === 'retreat') });
    }
    for (const s of this.escorts) for (let c = 0; c < CELLS; c++) { const dx = (c % GW) * CELL + 4 - s.x, dy = (c / GW | 0) * CELL + 4 - s.y; if (dx * dx + dy * dy < 484) this.trod[c] = now; }
    for (const s of this.squads) if (this.ducking(s)) this.hail = { x: s.sq.task.at.x, y: s.sq.task.at.y, until: s.sq.task.until }; // about where they hear the shells coming down
    // Contacts, once the commander has had time to take them in. An old or vague report weighs less.
    this.foes = [];
    for (const c of me.contacts) {
      if (this.known[c.id] === undefined) this.known[c.id] = now;
      if (now - this.known[c.id] < this.level.react && !(c.visible && this.closest(c.x, c.y) < 30)) continue;
      const age = c.visible ? 0 : now - c.lastSeen;
      const veh = c.kind === 'vehicle' || c.kind === 'tank', k = this.follow(c, veh, now);
      this.foes.push({ id: c.id, x: c.x, y: c.y, kind: c.supply ? 'truck' : c.kind, count: c.count, conf: c.confidence, err: c.error, age, visible: c.visible, heard: c.heard, veh, vx: k.vx, vy: k.vy, flak: !!c.airDefence, supply: !!c.supply });
    }
    for (const id of b.visible[this.side]) { // men in plain sight that nobody has put into words yet
      const e = b.soldier(id) || b.vehicle(id);
      if (!e || e.state === 'dead' || e.state === 'down' || e.state === 'destroyed' || this.foes.some(f => dist(f.x, f.y, e.x, e.y) < 14)) continue;
      const veh = e.maxHp !== undefined;
      this.foes.push({ id: null, x: e.x, y: e.y, kind: veh ? UNIT_TYPES[e.type].role : 'infantry', count: 1, conf: 0.9, err: 1, age: 0, visible: true, heard: false, veh, vx: 0, vy: 0 });
    }
    for (const table of [this.fields, this.track]) for (const id in table) if (!me.contacts.some(c => c.id === id)) delete table[id];
    // Is he coming, or is he sitting still? What happens to a patrol of ours says nothing about that, and neither do some shots across the field: people see each other from afar.
    const near = f => b.objectives.some(o => dist(o.x, o.y, f.x, f.y) < 95), calm = s => (this.role[s.id] || {}).job === 'patrol' || ((s.supp <= 20 || (s.supp < 75 && !this.foes.some(f => f.age < 20 && dist(f.x, f.y, s.x, s.y) < 70))) && this.lostAt[s.id] !== now);
    if (this.attacking || !this.squads.every(calm) || this.foes.some(f => f.visible && Math.hypot(f.vx, f.vy) > 0.6 && near(f))) this.stirAt = now;
    this.danger.fill(0);
    if (this.eyes && b.time < 30) for (let c = 0; c < CELLS; c++) this.danger[c] = this.eyes[c] * 0.4; // stepping off: nobody has seen him yet, so go by the map
    for (const f of this.foes) {
      const t = THREAT[f.kind] || THREAT.unknown, k = f.id && this.fields[f.id]; if (!k) continue;
      const w = t.w * f.conf * clamp(f.count / 4, 0.6, 1.8);
      for (let c = 0; c < CELLS; c++) if (k.arr[c] > 0) { const d = dist(this.ground.px[c], this.ground.py[c], f.x, f.y); if (d < t.r) this.danger[c] += w * k.arr[c] * (1 - 0.7 * d / t.r); }
    }
  }
  // Which way a contact is going, from where it stood some seconds ago. Reports jump about by a few metres, so a short step says nothing.
  follow(c, veh, now) {
    const k = this.track[c.id] || (this.track[c.id] = { x: c.x, y: c.y, t: now, vx: 0, vy: 0 }), dt = now - k.t; if (dt < 5) return k;
    const d = dist(k.x, k.y, c.x, c.y), v = c.visible && dt < 12 && d > 5 + c.error * 0.5 ? Math.min(d / dt, veh ? 7 : 2.6) / d : 0;
    k.vx = (c.x - k.x) * v; k.vy = (c.y - k.y) * v; k.x = c.x; k.y = c.y; k.t = now; return k;
  }
  get anybody() { return this.others.length ? [...this.squads, ...this.others] : this.squads; } // everybody of ours, also whom he does not lead: nobody shoots at them
  get quiet() { return this.b.time - this.stirAt; } // seconds since the enemy last did anything about our positions
  // What else he holds is taken to be manned, also when nobody has been seen there.
  rivals(o) { return this.b.objectives.filter(k => k !== o && k.owner === this.foe); }
  closest(x, y) { let d = Infinity; for (const s of this.b.squadsOf(this.side)) if (s.active) d = Math.min(d, dist(s.x, s.y, x, y)); return d; }
  get urgency() { return clamp(this.b.time / (this.b.timeLimit || BATTLE_TIME_LIMIT), 0, 1); }
  infoOf(id) { return this.squads.find(s => s.id === id); }
  free(s) { return s.usable && !((this.busy[s.id] || 0) > this.b.time) && !(this.role[s.id] && this.role[s.id].job === 'spent'); }
  get escorts() { return this.squads.filter(s => !s.veh && s.usable && s.n >= 2 && !s.sq.dismounted && s.role !== 'mortar' && s.role !== 'sniper' && s.sq.type !== 'drone'); } // infantry that can go through a street ahead of a vehicle
  ducking(s) { const t = s.sq.task; return !!t && t.kind === 'shelter' && this.b.time < t.until; }
  // How much the enemy we believe in weighs around a point.
  weight(x, y, r) {
    let w = 0;
    for (const f of this.foes) { const d = dist(f.x, f.y, x, y); if (d < r) w += (THREAT[f.kind] || THREAT.unknown).w * f.conf * clamp(f.count / 4, 0.5, 2) * (1 - 0.5 * d / r); } return w;
  }
  // Where trouble will come from, seen from a point: what we know first, the enemy's side of the map otherwise.
  threatFrom(x, y) {
    let best = null, bs = 0;
    for (const f of this.foes) {
      const s = f.conf * (THREAT[f.kind] || THREAT.unknown).w / (18 + dist(x, y, f.x, f.y)); if (s > bs && dist(x, y, f.x, f.y) < 130) { bs = s; best = f; }
    }
    return best ? { x: best.x, y: best.y } : this.enemySide();
  }
  enemySide() { return this.edgePoint(this.b.spec && this.b.spec.entry && this.b.spec.entry[this.foe]); }
  homeSide() { return this.edgePoint(this.b.spec && this.b.spec.entry && this.b.spec.entry[this.side]); }
  edgePoint(edge) {
    const z = this.b.map.zones && this.b.map.zones[edge]; if (z) return { x: z.x + z.w / 2, y: z.y + z.h / 2 };
    return edge === 'west' ? { x: 8, y: MAP_H / 2 } : edge === 'east' ? { x: MAP_W - 8, y: MAP_H / 2 } : edge === 'north' ? { x: MAP_W / 2, y: 8 } : edge === 'south' ? { x: MAP_W / 2, y: MAP_H - 8 } : { x: MAP_W / 2, y: MAP_H / 2 };
  }
  centre(list) { let x = 0, y = 0; for (const s of list) { x += s.x; y += s.y; } return list.length ? { x: x / list.length, y: y / list.length } : this.homeSide(); }

  // ---------- giving orders ----------
  // `list` is a whole sequence: the first order replaces what the squad was doing, the rest are queued behind it.
  // A squad that is already carrying out this very plan is left in peace.
  give(s, list, { force = false, tol = 6 } = {}) {
    const now = this.b.time, end = list[list.length - 1], L = this.last[s.id], o = s.sq.order; if (this.ducking(s) || (o && o.why === 'crew' && !o.done && now - o.issuedAt < 20)) return false; // running from shells, or from their burning vehicle: any order would stop them in the open
    // After a fire order they went back to their post by themselves: telling them again would only make them get up and look for a place.
    if (list.length === 1 && s.sq.settled && o && o.type === end.order && !o.done && (end.order === 'defend' || end.order === 'ambush') && dist(o.x, o.y, end.x, end.y) < tol && Math.abs(angleDiff(o.facing ?? end.facing ?? 0, end.facing ?? o.facing ?? 0)) < 0.6) {
      this.last[s.id] = { order: end.order, x: end.x, y: end.y, contactId: end.contactId, t: L ? L.t : now }; return false;
    }
    if (!force && L && L.order === end.order && (L.contactId || null) === (end.contactId || null) && dist(L.x, L.y, end.x, end.y) < tol) {
      const there = dist(s.x, s.y, end.x, end.y) < 9, holding = end.order === 'defend' || end.order === 'ambush';
      if (now - L.t < 14) return false;
      if (there && (!holding || (o && o.type === end.order))) return false;
      if (o && o.type !== 'hold' && s.key !== 'ready' && s.key !== 'refusing') return false; // still on the way
      if (now - L.t < 24 && s.key !== 'ready') return false;
      if (end.order === 'fire' && o && o.type === 'fire') return false;
    }
    this.last[s.id] = { order: end.order, x: end.x, y: end.y, contactId: end.contactId, t: now };
    this.out = this.out.filter(k => k.id !== s.id); this.out.push({ id: s.id, list });
    return true;
  }
  send({ id, list }) {
    const sq = this.b.squad(id); if (!sq || !sq.active || (this.b.leads && !this.b.leads(this.side, sq) && this.b.sides[this.side].led)) return;
    list.forEach((o, i) => {
      const cmd = { type: 'order', squadIds: [id], order: o.order, x: roundTo(clamp(o.x, 1.5, MAP_W - 1.5), 10), y: roundTo(clamp(o.y, 1.5, MAP_H - 1.5), 10), by: 'ai' };
      if (o.contactId) cmd.contactId = o.contactId; if (o.facing !== undefined) cmd.facing = roundTo(o.facing, 100); if (i) cmd.queue = true;
      const r = this.b.command(this.side, cmd); if (i === 0 && r && !r.ok && this.last[id]) this.last[id].t = this.b.time - 8; // refused: try again soon, not at once
    });
  }
  hold(s, x, y, order = 'defend', from = null) { const t = from || this.threatFrom(x, y); return this.give(s, [{ order, x, y, facing: angleTo(x, y, t.x, t.y) }]); }
  march(s, pts, end, pace = 'move') { return this.give(s, [...pts.slice(0, -1).map(p => ({ order: pace, x: p.x, y: p.y })), end]); }
  // A route for one squad to a point, avoiding what is known to be watched, and not straight through a place he holds.
  routeTo(s, x, y, opts = {}) {
    const his = this.b.objectives.filter(o => o.owner === this.foe && dist(o.x, o.y, x, y) > o.r + 8 && dist(o.x, o.y, s.x, s.y) > o.r + 4).map(o => ({ x: o.x, y: o.y, r: o.r + 16, w: 4 }));
    const f = flood(this.ground, s.x, s.y, { danger: this.danger, veh: s.veh, shun: his.length ? his : null, ...opts }), c = cellAt(x, y);
    if (f.cost[c] === Infinity) return [{ x, y }];
    const pts = trail(this.ground, f, c, 3); pts[pts.length - 1] = { x, y }; return pts.length ? pts : [{ x, y }];
  }
  smokesLeft(s) { let n = 0; for (const id of s.sq.soldierIds) { const m = this.b.soldier(id); if (m && m.state === 'ok') n += m.smokes || 0; } return n; }
  say(text, squadId = null) { // the lieutenant explains himself, sparingly
    const b = this.b; if (!this.careful) return; if (b.phase === 'deploy') { this.brief = text; return; } if (b.time - this.saidAt < 18) return;
    this.saidAt = b.time; const s = squadId && b.squad(squadId);
    const e = { t: 'radio', side: this.side, squadId: null, text: `Lieutenant: ${text[0].toUpperCase() + text.slice(1)}`, tone: 'info', time: b.time };
    if (s) { e.x = s.x; e.y = s.y; }
    if (typeof b.emit === 'function') b.emit(e); else if (Array.isArray(b.events)) b.events.push(e);
  }
  objName(o) { return describePlace(this.b, o.x, o.y); }

  // ---------- things that cannot wait for the plan ----------
  *react() {
    const now = this.b.time, few = this.squads.filter(s => s.usable).length <= 2;
    for (const s of this.squads) {
      yield; const role = this.role[s.id];
      if (s.sq.broken) this.ranAt[s.id] = now; if (!s.usable) { this.busy[s.id] = now + 6; continue; }
      // Spent teams go to the rear. A cornered defender with nobody left to relieve him stays.
      const limit = this.worn[s.id] ? 0.2 : 0.42, shy = this.attacking && !s.veh && s.sq.breaks > 1 && now - (this.ranAt[s.id] ?? -99) < (s.morale > 45 ? 30 : 70), spent = !s.veh ? s.strength <= limit || s.morale < 26 || shy : s.strength < 0.4 && !s.stuck; // shy: an attacker who ran twice and is sent straight in again only runs a third time. A defender is needed where he is
      if (role && role.job === 'spent') { 
        // Rested, and the men are needed: a thin team can still hold a building.
        const back = s.morale > 52 && now - role.at > 25 && (s.strength > limit || (now - role.at > 80 && s.n >= 2 && s.strength > 0.3));
        if (back || few) { delete this.role[s.id]; this.worn[s.id] = true; } else this.rest(s);
        continue;
      }
      if (spent && !few && !(this.effort && this.effort.stage === 'mass' && s.morale > 20) && (this.attacking || !this.b.objectives.some(o => dist(o.x, o.y, s.x, s.y) < o.r + 4))) {
        this.role[s.id] = { job: 'spent', at: now }; this.rest(s, true); continue;
      }
      if ((this.busy[s.id] || 0) > now) continue;
      if (s.veh ? this.vehicleReact(s) : this.antiArmour(s)) continue;
      // Caught walking in the open under real fire: get down, let the others deal with it, then go on.
      const moving = s.sq.order && (s.sq.order.type === 'move' || s.sq.order.type === 'fast'), goal = this.last[s.id];
      if (!s.veh && moving && s.supp > 55 && !(role && role.job === 'assault' && ((this.effort && (this.effort.stage === 'assault' || this.effort.stage === 'mass')) || (goal && dist(goal.x, goal.y, s.x, s.y) < 22)))) {
        const t = this.threatFrom(s.x, s.y), spot = findCover(this.b.map, s.x, s.y, { radius: 12, threat: t, count: 1 })[0];
        if (spot) {
          const list = []; const d = dist(s.x, s.y, t.x, t.y);
          if (this.smokesLeft(s) > 1 && d > 25 && this.rng.chance(this.level.smoke * 0.6)) {
            list.push({ order: 'smoke', x: s.x + (t.x - s.x) / d * 18, y: s.y + (t.y - s.y) / d * 18 });
          }
          list.push({ order: 'defend', x: spot.x, y: spot.y, facing: angleTo(s.x, s.y, t.x, t.y) });
          this.give(s, list, { force: true }); this.busy[s.id] = now + this.rng.range(9, 14);
        }
      }
    }
  }
  // Somewhere nobody we know of can see, away from the enemy but not across the map.
  rest(s, first = false) {
    const role = this.role[s.id]; if (role.x === undefined || (first || this.danger[cellAt(role.x, role.y)] > 0.8)) {
      const f = flood(this.ground, s.x, s.y, { danger: this.danger, veh: s.veh }), t = this.threatFrom(s.x, s.y), room = this.attacking ? Math.min(90, dist(s.x, s.y, t.x, t.y) - 6) : 0; let best = -1, bs = -Infinity; // room: never back towards the men they ran from. A defender may, that is where his place is
      for (let c = 0; c < CELLS; c++) {
        if (f.cost[c] > 220) continue; const x = this.ground.px[c], y = this.ground.py[c]; if (dist(x, y, t.x, t.y) < room) continue;
        const v = this.ground.hide[c] * 22 - this.danger[c] * 40 - f.cost[c] * 0.18 + Math.min(70, dist(x, y, t.x, t.y)) * 0.4;
        if (v > bs) { bs = v; best = c; }
      }
      if (best < 0) { role.x = s.x; role.y = s.y; } else { role.x = this.ground.px[best]; role.y = this.ground.py[best]; role.path = trail(this.ground, f, best, 3); }
      if (first) this.say(`${s.sq.name} has had enough. I am pulling them back.`, s.id);
      const p = role.path && role.path.length ? role.path : [{ x: role.x, y: role.y }], list = p.slice(0, -1).map(q => ({ order: 'move', x: q.x, y: q.y }));
      const d = dist(s.x, s.y, t.x, t.y);
      if (first && !s.veh && this.smokesLeft(s) > 0 && d > 18 && d < 110 && s.supp > 15) {
        list.unshift({ order: 'smoke', x: s.x + (t.x - s.x) / d * 16, y: s.y + (t.y - s.y) / d * 16 });
      }
      list.push({ order: 'defend', x: role.x, y: role.y, facing: angleTo(role.x, role.y, t.x, t.y) }); this.give(s, list, { force: first }); return;
    }
    this.hold(s, role.x, role.y);
  }
  // Rockets and missiles look for armour first.
  antiArmour(s) {
    if (s.role !== 'at' || (s.sq.ammo ?? 1) <= 0) return false;
    const reach = s.sq.type === 'at' ? 220 : 95; let best = null, bs = 0;
    for (const f of this.foes) {
      if (!f.veh || !f.id || f.conf < 0.3) continue; const d = dist(f.x, f.y, s.x, s.y);
      if (d > reach || (s.sq.type === 'at' && d < 28)) continue;
      const v = (f.kind === 'tank' ? 2 : f.supply ? 1.6 : 1) * (f.visible ? 2 : f.age < 8 ? 0.6 : 0) / (30 + d); if (v > bs) { bs = v; best = f; }
    }
    if (!best) return false;
    if (this.b.map.los(s.x, s.y, best.x, best.y) < 0.15) return false;
    this.busy[s.id] = this.b.time + 8; this.give(s, [{ order: 'fire', x: best.x, y: best.y, contactId: best.id }]); return true;
  }
  vehicleReact(s) {
    if (s.sq.def.stores) return false; // runTruck decides: a hop of ten metres helps nobody
    const now = this.b.time, dear = !!s.sq.def.airDefence || !!s.sq.def.aura, lone = !!s.sq.def.airDefence && !this.escorts.some(k => dist(k.x, k.y, s.x, s.y) < 30), at = this.foes.filter(f => (f.kind === 'at' || (f.kind === 'tank' && s.sq.type !== 'tank') || (dear && f.kind === 'vehicle') || (lone && f.visible && dist(f.x, f.y, s.x, s.y) < 60)) && f.conf > 0.35 && f.age < 25 && dist(f.x, f.y, s.x, s.y) < (f.kind === 'at' ? this.reach : 150));
    if (!at.length || s.stuck) return false;
    at.sort((p, q) => dist(p.x, p.y, s.x, s.y) - dist(q.x, q.y, s.x, s.y)); const f = at[0], d = dist(f.x, f.y, s.x, s.y);
    if (this.b.map.los(s.x, s.y, f.x, f.y) < 0.1) return false;
    const outgunned = dear || f.kind === 'tank' || !f.visible || d < 60 || s.strength < 0.6; // what you cannot see you cannot answer
    if (f.visible && f.kind === 'at' && !(outgunned && s.strength < 0.6)) {
      this.busy[s.id] = now + 6; this.give(s, [{ order: 'fire', x: f.x, y: f.y, contactId: f.id }]); return true;
    }
    if (!outgunned) return false;
    const spot = this.backOff(s, f); if (!spot) return false;
    const r = this.role[s.id]; this.busy[s.id] = now + 10;
    if (!this.precious(s)) this.seat[s.id] = { next: now + 10, x: spot.x, y: spot.y, since: now }; else if (r) Object.assign(r, { x: spot.x, y: spot.y, set: now, hop: true });
    if (r && r.job === 'reserve') Object.assign(r, { x: spot.x, y: spot.y, sent: now, look_: now + 10, shun: { x: s.x, y: s.y, until: now + 60 } }); // in defence this is its post from now on, or the old one calls it back in ten seconds
    this.tell('back', s, [`${s.sq.name} backs out of sight of that ${{ tank: 'tank', vehicle: 'vehicle', at: 'launcher' }[f.kind] || 'team'}.`, `Too hot there for ${s.sq.name}. It looks for another place to shoot from.`]);
    this.give(s, [{ order: 'fast', x: spot.x, y: spot.y }, { order: 'defend', x: spot.x, y: spot.y, facing: angleTo(spot.x, spot.y, f.x, f.y) }], { force: true });
    return true;
  }
  backOff(s, f) { // the nearest square out of its sight
    const k = f.id && this.fields[f.id]; if (!k) return null; const bar = s.veh ? this.closed(s) : null, r = flood(this.ground, s.x, s.y, { veh: s.veh, danger: this.danger, bar }); let best = -1, bs = 260;
    for (let c = 0; c < CELLS; c++) if (r.cost[c] < bs && k.arr[c] < 0.05 && this.danger[c] < 0.5 && !(bar && bar[c])) { bs = r.cost[c]; best = c; }
    if (best < 0 && bar) for (let c = 0; c < CELLS; c++) if (r.cost[c] < bs && k.arr[c] < 0.05) { bs = r.cost[c]; best = c; } // better between houses than in his sights
    if (best < 0) return null; const p = { x: this.ground.px[best], y: this.ground.py[best] }; return s.veh ? nearestOpen(this.b.map, p.x, p.y, 'veh', 10) || p : p;
  }

  // ---------- the plan ----------
  *command() {
    if (!this.studied || this.b.time < 0.4) return;
    this.integrate();
    if (this.attacking) yield* this.attack(); else yield* this.defend();
    this.considerWithdrawal();
  }
  integrate() { // weapons with one obvious job
    for (const s of this.squads) if (!this.role[s.id] && (s.role === 'mortar' || (s.veh && this.precious(s)))) this.role[s.id] = { job: 'mortar' }; // a command vehicle does not fight either
    for (const id in this.role) if (!this.infoOf(id)) delete this.role[id];
  }
  considerWithdrawal() {
    const me = this.b.sides[this.side], total = this.b.squadsOf(this.side).filter(q => !(q.def && q.def.stores)).length, now = this.b.time;
    if (!this.attacking || this.part || now < 150 || total < 2 || me.withdrawing || this.b.objectives.every(o => o.owner === this.side)) return;
    // Losing slowly helps nobody: an attack that has clearly failed goes home with the men it has left.
    const left = this.squads.filter(s => s.usable && !s.stuck && !s.sq.def.stores && s.role !== 'mortar').reduce((n, s) => n + s.strength, 0), failed = Object.values(this.tries).reduce((n, k) => n + k, 0);
    const foot = this.squads.filter(s => s.usable && !s.veh && s.role !== 'mortar' && s.strength > 0.45).length;
    const hopeless = (me.forceMorale < (this.careful ? 21 : 17) && left < total * 0.35) || (failed >= 3 && foot <= (this.careful ? 1 : 0) && left < total * (this.careful ? 0.42 : 0.28));
    this.hopeless = hopeless ? this.hopeless || now : 0; if (hopeless && now - this.hopeless > (this.squads.some(s => this.bites(s) && s.usable) ? (now - this.lastMark < 45 ? 200 : 90) : 12)) this.goHome(); // a gun that shoots from outside loses nothing
  }

  // ================================================================ attack
  *attack() {
    const now = this.b.time, open = this.b.objectives.filter(o => o.owner !== this.side);
    yield* this.garrisons();
    if (this.preyed) this.lastMark = now;
    if (this.waiting(now)) {
      if (this.opening.tempo !== 'quick' && !this.opening.mass && !this.opening.goal && open.length) { const from = this.centre(this.squads), cost = new Map(open.map(o => [o, this.price(o, from) + this.rng.range(0, 70)])); this.opening.goal = this.opening.hit || open.reduce((p, q) => (cost.get(q) < cost.get(p) ? q : p)); } // the drone goes there first
      this.effortAt = now; for (const s of this.squads) if (this.free(s) && this.b.lieLow) { this.b.lieLow(s.sq); this.low = true; } return;
    }
    this.rise();
    if (this.effort) { this.effortAt = now; yield* this.runEffort(); return; }
    if (!open.length) { this.effortAt = now; yield* this.spread(); return; }
    yield* this.ride(this.nextGoal(open), now);
    if (this.opening.mass) {
      const all = this.squads.filter(s => this.free(s) && !s.stuck && !['garrison', 'mortar'].includes((this.role[s.id] || {}).job)); if (now < this.regroupUntil) return;
      if (all.length && all.every(s => s.veh) && open.every(o => this.inTown(o))) { yield* this.gunline(open, now); return; }
      if (all.reduce((n, s) => n + (s.veh ? 4 : s.n), 0) < 7) { if (!this.releaseGarrison()) this.stalled(now); this.regroupUntil = now + 5; return; }
      const from = this.centre(all), whim = this.opening.first ? 50 : 0, cost = new Map(open.map(o => [o, dist(o.x, o.y, from.x, from.y) + (this.tries[o.id] || 0) * 30 + this.rng.range(0, whim)])); this.startMass(open.sort((p, q) => cost.get(p) - cost.get(q))[0], all, now); return;
    }
    const waited = now - this.effortAt;
    // One place to go and the upper hand: no pause now, or he gets his people back together in there.
    if (open.length === 1 && !this.chase && !this.tries[open[0].id] && this.winning()) { this.chase = true; this.regroupUntil = Math.min(this.regroupUntil, now + 4); this.gather(); }
    if (waited > 100) { this.effortAt = now - 60; this.stalled(now, true); return; } // whatever the reason: standing about wins nothing
    if (now < this.regroupUntil) return;
    const pool = this.squads.filter(s => this.free(s) && !s.stuck && !(this.role[s.id] && (this.role[s.id].job === 'garrison' || this.role[s.id].job === 'mortar')));
    if (!pool.some(s => s.veh || (s.role !== 'sniper' && s.sq.type !== 'drone'))) { this.releaseGarrison(); this.stalled(now); return; }
    // Let them catch their breath first. An impatient commander does not notice that they need it.
    const calm = pool.filter(s => s.morale > 46 && s.supp < 25).length;
    if (this.level.sync && waited < 55 && now < this.regroupUntil + 32 * (1 - this.urgency) && calm < pool.length * (this.chase ? 0.4 : 0.7)) return;
    // Teams that ran or were sent to the rear are often back within a minute. Half a force now is worth less than most of it a little later.
    const men = list => list.reduce((n, s) => n + (s.veh ? 0 : s.n), 0), back = this.squads.filter(s => !s.veh && !pool.includes(s) && s.n >= 3 && (s.key === 'broken' || (this.role[s.id] && this.role[s.id].job === 'spent' && s.strength > (this.worn[s.id] ? 0.2 : 0.42))));
    if (this.level.cool && !this.chase && waited < 70 * this.level.pace && men(pool) < 16 && men(back) > men(pool) * 0.3) return;
    if (!pool.some(s => !s.veh && s.role !== 'sniper' && s.sq.type !== 'drone') && open.every(o => this.inTown(o))) { yield* this.gunline(open, now); return; }
    this.aloneAt = 0; this.shy = 0; if (this.level.cool) this.relieve(pool);
    const from = this.centre(pool);
    // Nobody plans to the metre, and the obvious place is not always the first one he goes for.
    const whim = this.chase ? 0 : this.opening.first ? 70 : 35, cost = new Map(open.map(o => [o, this.price(o, from) + this.rng.range(0, whim)])); open.sort((p, q) => cost.get(p) - cost.get(q));
    if (this.opening.first && this.opening.tempo === 'careful' && now < this.opening.wait) { this.opening.goal ??= open[0]; if (!this.opening.told) { this.opening.told = true; this.say('We have a look first. Nobody moves before I know what is waiting there.'); } return; }
    yield* this.startEffort((this.opening.first && open.find(o => o === (this.opening.goal || this.opening.hit))) || open[0], pool, this.chase); if (this.effort) this.opening.first = false;
  }
  // Everybody at one place, at a walk, shoulder to shoulder: no fire group, no second wave, no waiting. Crude and costly, and too much for one team in a house.
  startMass(o, all, now) {
    const tail = all.some(s => !s.veh) ? all.filter(s => s.veh) : []; all = all.filter(s => !tail.includes(s)); // the engines come behind the crowd
    const c = this.centre(all); this.stalledAt = 0; this.opening.first = false; for (const s of all) this.role[s.id] = { job: 'assault', obj: o.id }; for (const s of tail) this.role[s.id] = { job: 'vehicle', obj: o.id };
    this.effort = { obj: o.id, stage: 'mass', at: now, hasty: true, looked: true, base: [], vehicles: tail.map(s => s.id), reserve: [], shots: {}, pushAt: 0, groups: [{ ids: all.map(s => s.id), x: c.x, y: c.y, bearing: angleTo(o.x, o.y, c.x, c.y), state: 'assault', men: 0, badFor: 0, route: [], open: 0 }] };
    this.say(`Everybody to ${this.objName(o)}, all at once.`);
  }
  *runMass(e, o, now) {
    const k = e.groups[0]; for (const s of this.squads) if (!this.role[s.id] && this.free(s) && !s.stuck && !s.veh) { this.role[s.id] = { job: 'assault', obj: o.id }; k.ids.push(s.id); }
    const list = k.ids.map(id => this.infoOf(id)).filter(s => s && this.free(s)); if (now - e.at > 240 * MAP_W / 256 || !k.ids.length) { this.endEffort(o, false); return; } if (now < e.pushAt || !list.length) return;
    const early = now < this.opening.step + 11; e.pushAt = early ? this.opening.step + 12 : now + 25; const c = this.centre(list), a = angleTo(c.x, c.y, o.x, o.y) + Math.PI / 2, across = s => (s.x - c.x) * Math.cos(a) + (s.y - c.y) * Math.sin(a), wide = Math.min(8, (o.r * 2 + 14) / list.length);
    list.sort((p, q) => across(p) - across(q)).forEach((s, i) => {
      if (s.veh && early) return; // engines carry far: the men step off first
      const off = (i - (list.length - 1) / 2) * wide, p = nearestOpen(this.b.map, clamp(o.x + Math.cos(a) * off, 3, MAP_W - 3), clamp(o.y + Math.sin(a) * off, 3, MAP_H - 3), s.veh ? 'veh' : 'inf', s.veh ? 14 : 8) || o;
      Object.assign(this.role[s.id], { x: p.x, y: p.y }); this.give(s, [{ order: 'move', x: p.x, y: p.y }], { force: true });
    });
  }
  // Straight on, with everybody who can still walk and shoot. Fresh teams that are guarding a house change places with worn ones close by.
  gather() {
    for (const s of this.squads) if (this.role[s.id] && this.role[s.id].job === 'spent' && s.usable && s.n >= 2 && s.morale > 38) { delete this.role[s.id]; this.worn[s.id] = true; }
    this.relieve(this.squads.filter(s => this.free(s) && !this.role[s.id]));
  }
  relieve(pool) {
    const worth = s => punch(s) * s.n;
    for (const g of this.squads) {
      const r = this.role[g.id]; if (!r || r.job !== 'garrison' || g.veh || !this.free(g) || punch(g) < 0.8) continue; const o = this.b.objectives.find(k => k.id === r.obj); if (!o || o.owner !== this.side) continue;
      const s = pool.filter(k => !k.veh && k.n >= 2 && k.sq.type !== 'drone' && k.role !== 'sniper' && k.role !== 'mortar' && k.morale > 30 && dist(k.x, k.y, o.x, o.y) < 45 && worth(k) < worth(g) * 0.65).sort((p, q) => worth(p) - worth(q))[0];
      if (s) { this.role[s.id] = { job: 'garrison', obj: o.id }; delete this.role[g.id]; pool.splice(pool.indexOf(s), 1, g); }
    }
  }
  // Are they breaking? Our own numbers against everybody we believe in near the places that are still theirs, and somebody we have not seen in each.
  winning() {
    const open = this.b.objectives.filter(o => o.owner !== this.side); if (!this.level.cool || this.b.sides[this.side].forceMorale < (open.length > 1 ? 50 : 35)) return false;
    const ours = this.squads.filter(s => s.usable && s.role !== 'mortar').reduce((n, s) => n + s.strength * (s.veh ? 1.6 : 0.8), 0);
    const his = this.foes.filter(f => f.conf > 0.3 && open.some(o => dist(o.x, o.y, f.x, f.y) < 60)).reduce((n, f) => n + (THREAT[f.kind] || THREAT.unknown).w * f.conf * clamp(f.count / 4, 0.5, 2), 0);
    return open.length > 0 && ours > Math.max(his, open.length * 1.5) * 1.7;
  }
  rally() {
    let n = 0; for (const s of this.squads) if (this.role[s.id] && this.role[s.id].job === 'spent' && s.usable && s.n >= 2 && s.morale > 32) { delete this.role[s.id]; this.worn[s.id] = true; n++; } return n;
  }
  // Nobody left who could attack. Everybody who can still hold a rifle gets one more try; after that, home.
  stalled(now, sure = false) {
    this.stalledAt = this.stalledAt || now; if (now - this.stalledAt < 25 && !sure) return;
    const spirit = this.b.sides[this.side].forceMorale;
    if (this.lastPush < (spirit > 45 ? (this.careful ? 2 : 3) : 1) + (this.squads.some(s => this.bites(s)) ? 2 : 0)) { // with a gun behind them tired men dare to go once more
      this.lastPush++; this.stalledAt = 0;
      if (this.rally()) { this.say('One more try, with everybody who can still walk.'); return; }
    }
    this.goHome();
  }
  goHome() {
    const me = this.b.sides[this.side]; if (this.part) { this.regroupUntil = this.b.time + 40; this.lastPush = 0; this.stalledAt = 0; return; } if (me.withdrawing || (me.reserves && me.reserves.length)) return; // help is still on its way
    this.saidAt = -99; this.say('This attack is finished. We are pulling out while we still can.'); this.b.command(this.side, { type: 'withdraw', by: 'ai' });
  }
  price(o, from) { return dist(o.x, o.y, from.x, from.y) + this.weight(o.x, o.y, 55) * 22 + (this.tries[o.id] || 0) * 45; }
  // Whatever we have taken must stay taken: one team stays, more when it is threatened.
  *garrisons() {
    for (const o of this.b.objectives) {
      const here = this.squads.filter(s => this.role[s.id] && this.role[s.id].job === 'garrison' && this.role[s.id].obj === o.id);
      if (o.owner !== this.side) {
        if (!this.effort || this.effort.obj !== o.id) for (const s of here) if (this.free(s) && dist(s.x, s.y, o.x, o.y) > o.r + 6) delete this.role[s.id]; continue;
      }
      const want = !this.chase && !(this.effort && this.effort.hasty) && this.weight(o.x, o.y, 65) > 1.3 && this.squads.filter(s => s.usable && !s.veh && ASSAULT_VALUE[s.sq.type] >= 0.8 && s.strength > 0.4).length > 3 ? 2 : 1;
      if (here.length > want + (this.chase || (this.effort && this.effort.hasty) ? 0 : 1)) { delete this.role[here[here.length - 1].id]; continue; }
      if (here.length < want && !(this.bare[o.id] > this.b.time)) {
        const near = this.squads.filter(s => this.free(s) && !s.veh && s.sq.type !== 'drone' && s.role !== 'sniper' && !['garrison', 'mortar'].includes((this.role[s.id] || {}).job) && !(this.effort && this.effort.stage === 'assault' && this.effort.obj !== o.id) && dist(s.x, s.y, o.x, o.y) < 90)
          .sort((p, q) => dist(p.x, p.y, o.x, o.y) - dist(q.x, q.y, o.x, o.y) + (punch(p) - punch(q)) * 25)[0];
        if (near) { this.role[near.id] = { job: 'garrison', obj: o.id }; here.push(near); }
      }
      yield* this.settle(here, o); yield;
    }
  }
  releaseGarrison() {
    const g = this.squads.filter(s => this.role[s.id] && this.role[s.id].job === 'garrison' && this.free(s));
    // The last one stays, unless nobody has been seen near the place he is guarding.
    const s = g.sort((p, q) => q.strength - p.strength)[0], o = s && this.b.objectives.find(k => k.id === this.role[s.id].obj);
    if (!s || (g.length < 2 && (this.urgency < 0.2 || this.weight(o.x, o.y, 60) > 0.5))) return false;
    delete this.role[s.id]; this.bare[o.id] = this.b.time + 60; return true; // or garrisons() would put him, or the next man, straight back
  }
  // Put teams into the best cover of an objective, looking the right way.
  *settle(list, o) {
    if (!list.length) return; const t = this.threatFrom(o.x, o.y);
    for (const s of list) {
      yield; const r = this.role[s.id]; if (!this.free(s)) continue; spent += 120;
      if (r.x === undefined || (r.facing !== undefined && Math.abs(angleDiff(r.facing, angleTo(o.x, o.y, t.x, t.y))) > 1.4 && this.b.time - r.set > 25)) {
        const taken = this.squads.filter(k => k !== s && this.role[k.id] && (list.includes(k) || this.role[k.id].obj === o.id)).map(k => ({ x: this.role[k.id].fx ?? this.role[k.id].x, y: this.role[k.id].fy ?? this.role[k.id].y })).filter(p => p.x !== undefined && dist(p.x, p.y, o.x, o.y) < o.r + 8).flatMap(p => [p, { x: p.x + 2, y: p.y }, { x: p.x, y: p.y + 2 }]);
        const spots = findCover(this.b.map, o.x, o.y, { radius: Math.max(7, o.r * 0.85), threat: t, count: 6, taken }), p = spots.find(k => taken.every(q => dist(k.x, k.y, q.x, q.y) > 5)) || spots[0] || o;
        r.x = p.x; r.y = p.y; r.set = this.b.time; r.facing = angleTo(o.x, o.y, t.x, t.y);
      }
      const far = dist(s.x, s.y, r.x, r.y);
      if (far > 30) this.march(s, this.routeTo(s, r.x, r.y), { order: 'defend', x: r.x, y: r.y, facing: r.facing }); else this.give(s, [{ order: 'defend', x: r.x, y: r.y, facing: r.facing }]);
    }
  }
  *spread() { // we hold everything: sit tight until the clock runs out
    const os = this.b.objectives; if (!os.length) return;
    for (const s of this.squads) {
      if (s.veh || !this.free(s) || this.role[s.id]) continue;
      const o = [...os].sort((p, q) => this.need(q) - this.need(p) || dist(s.x, s.y, p.x, p.y) - dist(s.x, s.y, q.x, q.y))[0];
      this.role[s.id] = { job: 'garrison', obj: o.id }; yield* this.settle([s], o);
    }
    yield* this.ride([...os].sort((p, q) => this.weight(q.x, q.y, 80) - this.weight(p.x, p.y, 80))[0], this.b.time);
  }
  need(o) { const here = this.squads.filter(s => this.role[s.id] && this.role[s.id].obj === o.id).length; return this.weight(o.x, o.y, 80) + 1 - here * 0.8; }

  // --- planning one attack on one objective ---
  *startEffort(o, pool, hasty) {
    const g = this.ground, seen = this.view[o.id], now = this.b.time, L = this.level;
    const foot = pool.filter(s => !s.veh), vehicles = pool.filter(s => s.veh), from = this.centre(foot.length ? foot : pool);
    const base = foot.filter(s => s.role === 'mg' || s.role === 'sniper' || s.role === 'at' || s.sq.type === 'drone'), command = foot.filter(s => s.sq.type === 'command');
    const strike = foot.filter(s => !base.includes(s) && !command.includes(s)).sort((p, q) => punch(q) * q.strength - punch(p) * p.strength);
    // somebody has to go in
    if (!strike.length && base.length > 1) strike.push(base.splice(base.findIndex(s => s.role !== 'sniper') < 0 ? 0 : base.findIndex(s => s.role !== 'sniper'), 1)[0]);
    if (!strike.length && command.length) strike.push(command.pop());
    if (!strike.length) strike.push(...(this.inTown(o) ? base : vehicles).splice(0)); // no infantry left: armour goes in alone, but only on open ground
    if (!base.length && !vehicles.length && strike.length >= 3) base.push(strike.pop());
    // Two men and a machine gun do not take a village. Get more people together, or admit that it is over.
    const count = () => strike.reduce((n, s) => n + (s.veh ? 6 : s.n), 0) + vehicles.reduce((n, s) => n + (this.temper(s) === HEAVY && this.bites(s) ? 5 : 3), 0);
    for (const want of ['at', 'command', 'mg']) while (count() < 7 && base.length + command.length > 1) { // the specialists carry rifles too
      const from = want === 'command' ? command : base, i = from.findIndex(s => want === 'command' || (s.role === want && !(want === 'at' && this.foes.some(f => f.veh && f.conf > 0.3)))); if (i < 0) break;
      strike.push(from.splice(i, 1)[0]);
    }
    // Nor do six men take one from ten: what he believes is in there counts as well.
    const men = count(), there = this.level.cool && !hasty ? this.foes.reduce((n, f) => n + (f.conf > 0.35 && !f.veh && dist(f.x, f.y, o.x, o.y) < o.r + 20 ? f.count * f.conf : 0), 0) : 0;
    if (men < Math.max(hasty && !this.attacking ? 3 : this.careful ? 6 : 5, there * 1.2)) { if (this.attacking) { if (!this.releaseGarrison()) this.stalled(now); this.regroupUntil = now + 4; } else this.regroupUntil = now + 15; return; }
    this.stalledAt = 0;
    // An unsure commander holds too much back. The best one holds back nobody.
    const keep = hasty || L.bold ? 0 : Math.max(Math.floor(strike.length * (1 - L.front)), strike.length >= 8 ? L.reserve * 2 : strike.length >= 5 ? L.reserve : 0), reserve = strike.splice(strike.length - keep, keep);
    const e = { obj: o.id, stage: 'move', at: now, hasty, base: base.map(s => s.id), vehicles: vehicles.map(s => s.id), reserve: [...reserve, ...command].map(s => s.id), groups: [], shots: {}, quick: this.attacking && this.opening.first && this.opening.tempo === 'quick', lookAt: this.opening.first ? this.opening.look : now + this.rng.range(12, 45) };
    const sides = [...new Set(strike.map(s => s.sq.edge))], columns = this.opening.first && sides.length > 1 ? sides.map(k => strike.filter(s => s.sq.edge === k)) : null; // who comes in from two sides attacks from two sides
    const parts = columns ? columns : L.groups > 2 && strike.length >= 6 ? [0, 1, 2].map(k => strike.filter((_, i) => i % 3 === k)) : L.groups > 1 && strike.length >= (L.bold ? 3 : 4) ? [strike.filter((_, i) => i % 5 !== 1 && i % 5 !== 3), strike.filter((_, i) => i % 5 === 1 || i % 5 === 3)] : [strike];

    // Jump-off points: hidden, close enough for one rush, each group from its own direction.
    const bad = this.bad.filter(k => k.obj === o.id), rivals = this.rivals(o);
    for (const part of parts) {
      yield; if (!part.length) continue; const c = this.centre(part);
      const shun = [...bad.map(k => ({ x: o.x + Math.cos(k.bearing) * 45, y: o.y + Math.sin(k.bearing) * 45, r: 38, w: 3 })), ...e.groups.map(k => ({ x: k.x, y: k.y, r: 30, w: 1.5 })), ...rivals.map(k => ({ x: k.x, y: k.y, r: k.r + 34, w: 3 }))];
      const f = flood(g, c.x, c.y, { seen, danger: this.danger, shun }), list = [], home = this.homeSide(), swing = this.opening.first && this.opening.swing && !e.groups.length ? angleTo(o.x, o.y, home.x, home.y) + this.opening.swing * 1.3 : null;
      for (let q = 0; q < CELLS; q++) {
        const x = g.px[q], y = g.py[q], d = dist(x, y, o.x, o.y) - o.r; if (d < 14 || d > 48 || f.cost[q] === Infinity || rivals.some(k => dist(x, y, k.x, k.y) < k.r + 18)) continue;
        const bearing = angleTo(o.x, o.y, x, y); let v = f.cost[q] * 0.3 - g.hide[q] * 24 + seen[q] * 18 + this.danger[q] * 22 + Math.abs(d - 26) * 0.35;
        for (const k of e.groups) v += Math.max(0, 1.1 * L.flank - Math.abs(angleDiff(k.bearing, bearing))) * 45;
        for (const k of bad) v += Math.max(0, 0.9 - Math.abs(angleDiff(k.bearing, bearing))) * 55;
        for (const k of rivals) if (dist(x, y, k.x, k.y) < 75) v += this.view[k.id][q] * 14;
        if (swing !== null) v += Math.abs(angleDiff(swing, bearing)) * 14;
        v += this.rng.range(0, 12); list.push({ q, x, y, v, bearing });
      }
      yield; list.sort((p, q) => p.v - q.v || p.q - q.q); let best = null;
      for (const k of list.slice(0, 12)) { k.v += this.exposure(k.x, k.y, o) * 26; if (!best || k.v < best.v) best = k; }
      if (!best) {
        const d = dist(c.x, c.y, o.x, o.y) || 1;
        best = { x: c.x + (o.x - c.x) * Math.max(0, 1 - 35 / d), y: c.y + (o.y - c.y) * Math.max(0, 1 - 35 / d), bearing: angleTo(o.x, o.y, c.x, c.y), q: -1 };
      }
      e.groups.push({ ids: part.map(s => s.id), x: best.x, y: best.y, bearing: best.bearing, state: 'moving', men: 0, badFor: 0, route: best.q >= 0 ? trail(g, f, best.q, 4) : [{ x: best.x, y: best.y }], open: this.exposure(best.x, best.y, o) });
    }
    if (!e.groups.length) {
      e.groups.push({ ids: [], x: from.x, y: from.y, bearing: angleTo(o.x, o.y, from.x, from.y), state: 'ready', men: 0, badFor: 0, route: [], open: 0 });
    }
    for (const s of [...strike, ...base, ...vehicles, ...reserve, ...command]) {
      this.role[s.id] = { job: base.includes(s) ? 'base' : reserve.includes(s) || command.includes(s) ? 'reserve' : 'assault', obj: o.id };
    }
    this.effort = e; e.walk = 0; for (const k of e.groups) for (const id of k.ids) { let at = this.infoOf(id), l = 0; for (const p of k.route) { l += dist(at.x, at.y, p.x, p.y); at = p; } e.walk = Math.max(e.walk, Math.min(120 * MAP_W / 256, l / 1.1)); }
    yield* this.placeGroups(e, o); yield* this.placeBase(e, o, base); for (const s of vehicles) this.role[s.id].job = 'vehicle';
    yield* this.placeReserve(e, o);
    const lead = this.infoOf(e.groups[0].ids[0]);
    this.say(hasty && this.attacking ? `They are giving way. Straight on to ${this.objName(o)}.` : hasty ? `We are going to take back ${this.objName(o)}.` : e.groups.length > 1 ? `Going for ${this.objName(o)} from two sides. ${lead ? lead.sq.name : 'The first team'} leads.` : `Next is ${this.objName(o)}. ${lead ? lead.sq.name + ' leads.' : ''}`, lead ? lead.id : null);
  }
  // Share of the last rush that crosses ground without cover, weighed by who may be watching.
  exposure(x, y, o) {
    const d = dist(x, y, o.x, o.y), n = Math.max(2, Math.ceil(d / 5)); let sum = 0; spent += 15;
    for (let i = 0; i <= n; i++) {
      const px = x + (o.x - x) * i / n, py = y + (o.y - y) * i / n, t = this.b.map.def(px, py);
      if (dist(px, py, o.x, o.y) < o.r * 0.7) break;
      sum += (1 - Math.max(t.conceal, t.cover)) * (0.6 + Math.min(1, this.danger[cellAt(px, py)])) + (t.inf === Infinity ? 0.5 : 0);
    }
    return sum / n;
  }
  *placeGroups(e, o) {
    for (const k of e.groups) {
      yield; spent += 250; const spots = findCover(this.b.map, k.x, k.y, { radius: 13, threat: { x: o.x, y: o.y }, count: 14 }), used = [];
      for (const id of k.ids) {
        const s = this.infoOf(id); if (!s) continue;
        const p = spots.find(q => used.every(u => dist(u.x, u.y, q.x, q.y) > 6)) || { x: k.x + used.length * 4 - 4, y: k.y }; used.push(p);
        this.role[id].x = p.x; this.role[id].y = p.y;
        const pace = dist(s.x, s.y, p.x, p.y) > (this.chase ? 60 : 90) && this.danger[cellAt(s.x, s.y)] < (this.chase ? 0.3 : 0.1) && (this.chase || this.urgency > 0.45) ? 'fast' : 'move';
        this.march(s, [...k.route.slice(0, -1), p], { order: 'defend', x: p.x, y: p.y, facing: angleTo(p.x, p.y, o.x, o.y) }, pace);
      }
    }
  }
  // Base of fire: a view of the objective from well outside, off to the side of the men who will run in.
  *placeBase(e, o, base) {
    const g = this.ground, seen = this.view[o.id], used = [], rivals = this.rivals(o);
    for (const s of base) {
      yield; const f = flood(g, s.x, s.y, { seen, danger: this.danger }), reach = s.role === 'sniper' ? [70, 190] : s.sq.type === 'rpg' ? [35, 85] : s.sq.type === 'drone' ? [45, 110] : [45, 140];
      let best = -1, bs = Infinity;
      for (let c = 0; c < CELLS; c++) {
        const x = g.px[c], y = g.py[c], d = dist(x, y, o.x, o.y); if (d < reach[0] || d > reach[1] || f.cost[c] === Infinity || rivals.some(k => dist(x, y, k.x, k.y) < k.r + 18)) continue;
        const view = s.sq.type === 'drone' ? 0.4 : seen[c]; if (view < 0.12) continue;
        let v = f.cost[c] * 0.28 - view * 26 - g.hide[c] * 26 + this.danger[c] * 14; const a = angleTo(o.x, o.y, x, y);
        for (const k of e.groups) v += Math.max(0, 0.6 - Math.abs(angleDiff(k.bearing, a))) * 40; for (const u of used) v += Math.max(0, 16 - dist(u.x, u.y, x, y)) * 2;
        if (v < bs) { bs = v; best = c; }
      }
      if (best < 0) {
        const k = e.groups[0]; this.role[s.id].x = k.x; this.role[s.id].y = k.y;
        this.march(s, k.route.length ? k.route : [{ x: k.x, y: k.y }], { order: 'defend', x: k.x, y: k.y }); continue;
      }
      const c = findCover(this.b.map, g.px[best], g.py[best], { radius: 7, threat: o, count: 1, taken: used })[0] || { x: g.px[best], y: g.py[best] };
      used.push(c); this.role[s.id].x = c.x; this.role[s.id].y = c.y;
      this.march(s, [...trail(g, f, best, 3).slice(0, -1), c], { order: 'defend', x: c.x, y: c.y, facing: angleTo(c.x, c.y, o.x, o.y) });
    }
  }
  *placeReserve(e, o, ids = e.reserve) {
    const k = e.groups[0], back = angleTo(o.x, o.y, k.x, k.y);
    for (const [i, id] of ids.entries()) {
      yield; const s = this.infoOf(id); if (!s) continue; spent += 120;
      const p = findCover(this.b.map, clamp(k.x + Math.cos(back + (i - 0.5) * 0.5) * 26, 4, MAP_W - 4), clamp(k.y + Math.sin(back + (i - 0.5) * 0.5) * 26, 4, MAP_H - 4), { radius: 11, threat: o, count: 1 })[0] || k;
      this.role[id].x = p.x; this.role[id].y = p.y;
      this.march(s, this.routeTo(s, p.x, p.y, { seen: this.view[o.id] }), { order: 'defend', x: p.x, y: p.y, facing: angleTo(p.x, p.y, o.x, o.y) });
    }
  }
  friendsNear(x, y, id, r) { return this.squads.filter(s => s.id !== id && dist(s.x, s.y, x, y) < r).length; }

  // ---------- armour ----------
  // Rockets come out of windows, and a tank sees little from inside. So: between houses the infantry goes first, armour follows through streets our men have
  // been in, and it shoots them into the next place from 60 to 150 m. On open ground it is the other way round, there it may lead.
  inTown(o) { return this.ground.street[cellAt(o.x, o.y)] > HEAVY.tight; }
  get reach() { return this.foe === 'blue' ? 240 : 135; } // his missiles, or his rockets
  temper(s) { return s.sq.type === 'tank' || s.sq.type === 'ifv' ? HEAVY : LIGHT; }
  // Between houses, for this vehicle? The houses along our own edge of the map are ours. A defender knows his own streets, up to where somebody was seen in them.
  tight(M, c, x, y, sq) {
    if (this.ground.street[c] <= M.tight) return false; const z = this.b.zoneOf ? this.b.zoneOf(sq) : this.b.sides[this.side].zone; if (!z || Math.hypot(Math.max(z.x - x, 0, x - z.x - z.w), Math.max(z.y - y, 0, y - z.y - z.h)) > 14) return true;
    return !this.attacking && this.foes.some(f => !f.veh && f.conf > 0.25 && (f.x - x) ** 2 + (f.y - y) ** 2 < 2500);
  }
  // Squares where this vehicle has no business: between houses nobody of ours has looked at, and the places he holds.
  closed(s) {
    const M = this.temper(s), g = this.ground, now = this.b.time, his = this.b.objectives.filter(o => o.owner !== this.side && !this.inside(o)), bar = new Uint8Array(CELLS); spent += CELLS >> 1;
    for (let c = 0; c < CELLS; c++) { const m = mids(c); if ((g.street[c] > M.tight && now - this.trod[c] > M.keep && this.tight(M, c, m.x, m.y, s.sq)) || his.some(o => dist(m.x, m.y, o.x, o.y) < o.r + 6)) bar[c] = 1; }
    return bar;
  }
  inside(o) { return this.escorts.reduce((n, k) => n + (dist(k.x, k.y, o.x, o.y) < o.r + 2 ? k.n : 0), 0) >= 4; } // our own infantry is in there, and not just two men
  // The place the infantry will want next, also while nobody has given an order for it yet.
  nextGoal(open) {
    const men = this.escorts, from = this.centre(men.length ? men : this.squads.filter(s => s.veh)), cost = o => this.price(o, from) - (this.goal === o.id ? 25 : 0);
    const o = open.reduce((p, q) => (cost(q) < cost(p) ? q : p)); this.goal = o.id; return o;
  }
  // Every vehicle has somewhere to be, all the time: a place to shoot from, and when the infantry gets on, the next one. One of them each time we think.
  *ride(o, now, list = this.squads.filter(s => s.veh)) {
    if (this.attacking && this.eyes && now < this.opening.engines) return; // engines carry far: at the start line the men step off first. But not much later, or the assault goes in without its guns
    for (const s of list) {
      if (!s || !s.veh || !this.free(s) || s.stuck || this.precious(s) || (this.role[s.id] && this.role[s.id].job === 'assault')) continue; // runStaff has the precious ones
      const k = this.seat[s.id] || (this.seat[s.id] = { next: 0, since: now }), r = this.role[s.id] || (this.role[s.id] = { job: 'vehicle' }), e = this.effort; r.obj = o.id; if (e && this.attacking && !e.vehicles.includes(s.id)) e.vehicles.push(s.id); // just arrived
      if (now < k.next || (this.fireUntil[s.id] || 0) > now) continue; k.next = now + 5; yield* this.moveUp(s, k, r, o, now); return;
    }
  }
  seated(s) { const k = this.seat[s.id]; return !k || k.x === undefined || dist(s.x, s.y, k.x, k.y) < 13; }
  // Look for a better place than the one it has, and drive there.
  *moveUp(s, k, r, o, now) {
    const g = this.ground, map = this.b.map, M = this.temper(s), wid = s.sq.def.vehicle.wid, e = this.effort, bar = this.closed(s), f = (yield, flood(g, s.x, s.y, { veh: true, bar })), seen = this.view[o.id], rivals = this.rivals(o), town = this.inTown(o), look = angleTo(s.x, s.y, o.x, o.y);
    const home = this.attacking && s.sq.edge ? this.edgePoint(s.sq.edge) : this.homeSide(), past = dist(home.x, home.y, o.x, o.y) + 10, men = this.escorts, away = m => dist(m.x, m.y, o.x, o.y), van = men.length ? men.reduce((p, q) => (away(q) < away(p) ? q : p)) : null, lead = van ? away(van) : 0, close = this.inside(o) ? M.door : town && van ? M.town : M.far[0];
    const guns = this.foes.filter(q => (q.kind === 'at' || (q.kind === 'tank' && s.sq.type !== 'tank')) && q.conf > 0.2 && q.age < 150), out = s.sq.def.airDefence ? this.behind() : null;
    const score = (c, x, y, way, slack = 0) => {
      const d = dist(x, y, o.x, o.y), tight = this.tight(M, c, x, y, s.sq); let mate = Infinity; for (const m of men) mate = Math.min(mate, dist(m.x, m.y, x, y)); if (tight && mate > M.near + slack) return Infinity;
      let v = way * (van ? 0.1 : 0.25) + Math.max(0, close - d) * 0.8 + Math.max(0, d - M.far[1]) * 0.35 - Math.min(1, seen[c] * 1.6) * 30 - g.hide[c] * 4 + (g.crossing(c) ? 8 : 0) - (g.wall(c, look) ? 5 : 0) + this.friendsNear(x, y, s.id, 9) * 8 + Math.max(0, dist(home.x, home.y, x, y) - past) * 0.5; // not round the back, on his side of the place
      if (van) v += Math.max(0, mate - 60) * 0.25 + Math.max(0, lead - d) * (tight ? 1.5 : town ? 0.5 : 0.1) + (town ? Math.max(0, dist(van.x, van.y, x, y) - 22) * 0.4 : 0); // a bound behind the first team, never the first at a place with houses
      if (s.sq.def.airDefence) v += Math.max(0, 100 - d) * 1.2 + this.danger[c] * 26 + (van ? Math.max(0, 28 - dist(van.x, van.y, x, y)) * 0.8 : 0) + out(x, y) * 1.2; // near the others, never in front of them
      for (const q of guns) { const a = q.id && this.fields[q.id]; if (a && dist(q.x, q.y, x, y) < (q.kind === 'at' ? this.reach : 200)) v += a.arr[c] * q.conf * 45; }
      for (const q of rivals) { const l = dist(q.x, q.y, x, y); if (l < 150) v += this.view[q.id][c] * 8; if (l < q.r + 30) v += 24; }
      for (const id in this.seat) if (id !== s.id && this.seat[id].x !== undefined && this.infoOf(id) && dist(this.seat[id].x, this.seat[id].y, x, y) < 14) v += 14;
      return v;
    };
    // What it can shoot at from there: whom we believe in, and the ground our men have to cross. And who can shoot at it.
    const marks = this.foes.filter(q => q.conf > 0.3 && !q.heard && q.kind !== 'at' && dist(q.x, q.y, o.x, o.y) < o.r + 60).slice(0, 6), run = e ? e.groups.slice(0, 2).map(q => ({ x: (q.x + o.x) / 2, y: (q.y + o.y) / 2 })) : [], fresh = guns.filter(q => !(q.id && this.fields[q.id]));
    const lane = (x, y) => marks.filter(q => dist(q.x, q.y, x, y) < 230 && map.los(x, y, q.x, q.y) > 0.15).length * -6 - run.filter(q => map.los(x, y, q.x, q.y) > 0.2).length * 5 + fresh.reduce((n, q) => n + (map.los(x, y, q.x, q.y) > 0.1 ? 40 * q.conf : 0), 0);
    yield; spent += CELLS; const list = []; for (let c = 0; c < CELLS; c++) { if (f.cost[c] === Infinity || g.veh[c] < 0.5 || bar[c]) continue; const m = mids(c), v = score(c, m.x, m.y, f.cost[c]); if (v < Infinity) list.push({ c, v }); }
    yield; spent += 500; list.sort((p, q) => p.v - q.v || p.c - q.c); let best = null;
    for (const q of list.slice(0, 10)) { const m = mids(q.c), p = nearestOpen(map, m.x, m.y, 'veh', 8, wid) || m; q.v += lane(p.x, p.y); q.x = p.x; q.y = p.y; if (!best || q.v < best.v) best = q; }
    // Moving costs time and shows him where we are, so only for something clearly better, or when it cannot stay. Who is shooting goes on shooting, and in the middle of an assault nobody drives about.
    const going = !this.seated(s), here = going ? { x: k.x, y: k.y } : { x: s.x, y: s.y }, at = cellAt(here.x, here.y), worth = bar[at] ? Infinity : score(at, here.x, here.y, going ? f.cost[at] : 0, 8) + lane(here.x, here.y);
    const margin = 8 + (s.v.targetId || (s.v.firingUntil || 0) > now - 4 ? 14 : 0) + (!e ? 6 : (e.stage === 'prep' || e.stage === 'assault') && seen[at] > 0.15 ? 10 : 0);
    const stay = !best || dist(best.x, best.y, here.x, here.y) < 12 || (worth < Infinity && best.v > worth - Math.max(margin, now - k.since < 10 ? 25 : 0));
    if (!stay || k.x === undefined) { const to = stay ? here : best; k.x = to.x; k.y = to.y; k.since = now; } r.x = k.x; r.y = k.y;
    const face = this.front(k.x, k.y, o), end = { order: 'defend', x: k.x, y: k.y, facing: angleTo(k.x, k.y, face.x, face.y) };
    if (stay) { this.give(s, [end], { tol: 10 }); return; }
    this.drive(s, f, best.c, end); this.explain(s, o, k, men, M);
  }
  // Waypoints, so that the driver does not take the shortest way straight through the town.
  drive(s, f, c, end, pace = 'move') {
    const wid = s.sq.def.vehicle.wid, pts = trail(this.ground, f, c, 4, true).slice(0, -1).map(p => nearestOpen(this.b.map, p.x, p.y, 'veh', 8, wid) || p).filter(p => dist(p.x, p.y, s.x, s.y) > 10 && dist(p.x, p.y, end.x, end.y) > 10);
    return this.give(s, [...pts.map(p => ({ order: pace, x: p.x, y: p.y })), end], { tol: 10 });
  }
  // Where the thick armour points: at what can hurt it, or else at the place it is about.
  front(x, y, o) { let best = o, bd = 200; for (const f of this.foes) if ((f.kind === 'at' || f.kind === 'tank') && f.conf > 0.35) { const d = dist(f.x, f.y, x, y); if (d < bd) { bd = d; best = f; } } return best; }
  // Only vehicles left. They stay outside and shoot for as long as there is something to shoot at. The teams that had enough get their breath back behind that fire,
  // and then everybody who can still walk goes in, with the armour right behind him.
  *gunline(open, now) {
    if (this.releaseGarrison()) return; const mine = this.squads.filter(s => s.veh && this.bites(s)), s = mine[0], o = this.nextGoal(open); if (!this.aloneAt) { this.aloneAt = this.lastMark = now; this.solo = { shots: {} }; }
    this.effortAt = Math.max(this.effortAt, now - 60); const near = this.targetsNear(o, 45);
    if (this.level.suppress) for (const k of mine) if (this.free(k) && this.seated(k) && !((this.fireUntil[k.id] || 0) > now)) this.suppressAt(k, o, near, this.solo);
    if (s) this.tell('alone', s, [`There is no infantry left to go in with ${s.sq.name}. It stays outside and shoots.`, `${s.sq.name} does not go in there alone. It keeps shooting from here.`]);
    if (s && now - this.aloneAt > 25 && this.lastPush < 4 && this.rally()) { this.lastPush++; this.aloneAt = 0; this.saidAt = -99; this.say(`Everybody who can still walk goes in once more, and ${s.sq.name} comes along behind them.`, s.id); return; }
    if (now - this.lastMark > 40) { this.lastMark = now - 10; this.tries[o.id] = (this.tries[o.id] || 0) + 1; this.shy = (this.shy || 0) + 1; } // nothing to be seen here: look at another place
    if (!s || now - this.aloneAt > 200 || this.shy > 3) this.stalled(now);
  }
  get preyed() { return this.foes.some(f => f.visible && this.squads.some(k => k.veh && dist(k.x, k.y, f.x, f.y) < 200)); }
  bites(s) { return s.veh && !s.sq.def.stores && !s.sq.def.aura && s.strength > 0.4 && (s.sq.ammo ?? 1) > 0.18; } // still worth something as a gun
  explain(s, o, k, men, M) {
    const g = this.ground, name = s.sq.name, place = this.objName(o), d = dist(k.x, k.y, o.x, o.y), inside = g.street[cellAt(k.x, k.y)] > M.tight, mate = men.length ? men.reduce((p, q) => (dist(q.x, q.y, k.x, k.y) < dist(p.x, p.y, k.x, k.y) ? q : p)) : null;
    const edge = { village: 'the edge of the village', urban: 'the edge of town', farmland: 'the edge of the farm' }[this.b.map.kind] || 'the edge of the buildings';
    if (!mate) return; if (inside) this.tell('up', s, [`${name} moves up behind ${mate.sq.name}.`, `Our people have been through that street. ${name} follows ${mate.sq.name}.`, `${name} closes up to ${mate.sq.name}.`]);
    else if (this.inTown(o)) this.tell('wait', s, [`${name} waits at ${edge} for the rifle teams.`, `${name} stops short of the houses and covers ${place} from there.`, `No armour near ${place} before our people hold the first houses. ${name} shoots from outside.`]);
    else if (d < 170) this.tell('cover', s, [`${name} covers ${place} from ${Math.round(d / 10) * 10} metres.`, `${name} gives us fire on ${place} from out here.`]);
  }
  // What the armour does is worth a word now and then, no more.
  tell(kind, s, lines) {
    const now = this.b.time, T = this.toldAt; if (!this.careful || now - this.saidAt < 18 || now - (T.any ?? -99) < 75 || now - (T[kind] ?? -999) < 160) return;
    T.any = T[kind] = now; T.n = (T.n || 0) + 1; this.say(lines[(T.n + s.id.length + (this.b.spec && this.b.spec.seed || 0)) % lines.length], s.id);
  }

  // --- running it ---
  *runEffort() {
    const e = this.effort, b = this.b, now = b.time, o = b.objectives.find(k => k.id === e.obj); if (!o) { this.effort = null; return; }
    const still = id => this.infoOf(id) && this.role[id] && this.role[id].job !== 'spent' && this.role[id].job !== 'garrison';
    for (const k of e.groups) k.ids = k.ids.filter(id => still(id) && this.infoOf(id).usable);
    e.base = e.base.filter(still); e.reserve = e.reserve.filter(still); e.vehicles = e.vehicles.filter(still);
    // Teams that have just arrived, or have caught their breath, join as a reserve.
    if (e.stage !== 'mass' && (e.stage !== 'assault' || !e.second)) for (const s of this.squads) if (!this.role[s.id] && this.free(s) && !s.veh && this.attacking) { this.role[s.id] = { job: 'reserve', obj: e.obj }; e.reserve.push(s.id); yield* this.placeReserve(e, o, [s.id]); }
    const strikers = e.groups.reduce((n, k) => n + k.ids.length, 0);
    if (!strikers && e.stage !== 'mass') { if (e.reserve.length && !e.second) { yield* this.commitReserve(e, o); return; } this.endEffort(o, false); return; }
    if (e.stage !== 'hold' && o.owner === this.side) { yield* this.taken(e, o); return; }
    yield* this.ride(o, now, this.attacking ? undefined : e.vehicles.map(id => this.infoOf(id)));
    if (e.stage === 'mass') { yield* this.runMass(e, o, now); return; }
    if (e.stage === 'move') yield* this.stageMove(e, o, now);
    else if (e.stage === 'prep') yield* this.stagePrep(e, o, now);
    else yield* this.stageAssault(e, o, now);
  }
  arrived(s) { const r = this.role[s.id]; return !r || r.x === undefined || dist(s.x, s.y, r.x, r.y) < 13; }
  *stageMove(e, o, now) {
    // Keep people going. The way there may have become dangerous since it was planned.
    let ready = 0, total = 0;
    for (const k of e.groups) {
      const list = k.ids.map(id => this.infoOf(id)), in_ = list.filter(s => this.arrived(s)).length; total += list.length; ready += in_;
      if (list.length && in_ >= Math.ceil(list.length * 0.6)) { if (k.state !== 'ready') { k.state = 'ready'; k.readyAt = now; } }
      for (const s of list) {
        if (!this.arrived(s) && this.free(s)) {
          yield; this.march(s, this.routeTo(s, this.role[s.id].x, this.role[s.id].y, { seen: this.view[o.id] }), { order: 'defend', x: this.role[s.id].x, y: this.role[s.id].y, facing: angleTo(this.role[s.id].x, this.role[s.id].y, o.x, o.y) });
        }
      }
    }
    for (const id of [...e.base, ...e.reserve]) {
      const s = this.infoOf(id), r = this.role[id];
      if (s && r && r.x !== undefined && this.free(s) && !this.arrived(s)) {
        yield;
        this.march(s, this.routeTo(s, r.x, r.y, { seen: this.view[o.id] }), { order: 'defend', x: r.x, y: r.y, facing: angleTo(r.x, r.y, o.x, o.y) });
      }
    }
    const guns = [...e.base, ...e.vehicles], set = guns.filter(id => { const s = this.infoOf(id); return s.veh ? s.stuck || (this.seated(s) && now > 20) : this.arrived(s); }).length, baseSet = set >= guns.length * 0.5, waited = now - e.at, limit = Math.max((e.hasty ? 35 : 60) * (1 - 0.45 * this.urgency) * this.level.pace, this.level.sync ? e.walk : 0); // men who arrive one by one die one by one
    if (!this.level.sync) { if (e.groups.some(k => k.state === 'ready')) yield* this.toPrep(e, o, now); return; }
    if ((ready >= total * 0.75 && (baseSet || waited > limit * 0.7)) || (waited > limit && ready >= Math.max(1, total * 0.4)) || waited > limit * 1.7) {
      yield* this.toPrep(e, o, now);
    }
  }
  // Fire first, then smoke, then go.
  *toPrep(e, o, now) {
    e.stage = 'prep'; e.at = now; const near = this.targetsNear(o, 40);
    e.prepFor = (near.length ? 15 : 5) * this.level.pace * (e.quick ? 0.4 : 1); e.smoked = false;
    // Only men who are in place take part in the opening volley.
    if (this.level.suppress) for (const id of [...e.base, ...e.vehicles]) { const s = this.infoOf(id); if (s && this.free(s) && (!s.veh || this.seated(s))) this.suppressAt(s, o, near, e); }
    this.askSmoke = null; const lead = e.groups[0];
    if (lead.open > this.level.screen && this.rng.chance(this.level.smoke)) this.askSmoke = { x: (lead.x + o.x * 2) / 3, y: (lead.y + o.y * 2) / 3, until: now + 20 };
  }
  targetsNear(o, r) {
    return this.foes.filter(f => f.id && f.conf > 0.3 && dist(f.x, f.y, o.x, o.y) < o.r + r && f.kind !== 'unknown').sort((p, q) => (THREAT[q.kind].w * q.conf) - (THREAT[p.kind].w * p.conf));
  }
  suppressAt(s, o, near, e, into = true) { // into: also into the place itself
    if ((s.sq.ammo ?? 1) < 0.18 || s.sq.type === 'drone' || (s.role === 'at' && !near.some(f => f.veh))) return;
    // Nobody shoots where our own men are, and nobody on foot is told to shoot at what he cannot reach from there.
    const clear = p => !this.anybody.some(k => k !== s && dist(k.x, k.y, p.x, p.y) < 14), ok = near.filter(f => dist(f.x, f.y, s.x, s.y) < 170 && clear(f) && (s.role !== 'at' || f.veh));
    ok.sort((p, q) => (e.shots[p.id] || 0) - (e.shots[q.id] || 0));
    for (const f of ok) {
      const p = this.line(s, f.x, f.y); if (!p || !clear(p)) continue; // told to fire at what it cannot see, a vehicle creeps forward until it can: not here
      e.shots[f.id] = (e.shots[f.id] || 0) + 1; this.give(s, [p.x === f.x && p.y === f.y ? { order: 'fire', x: f.x, y: f.y, contactId: f.id } : { order: 'fire', ...p }]); this.fireUntil[s.id] = this.b.time + 16; return;
    }
    // Nobody in reach that we know of: into the place itself, so that whoever is in there keeps his head down.
    if (!into || (s.role !== 'mg' && !s.veh) || (s.sq.ammo ?? 1) < 0.45) return;
    const p = this.line(s, o.x, o.y, o.r); if (p && clear(p)) { this.give(s, [{ order: 'fire', ...p }]); this.fireUntil[s.id] = this.b.time + 9; }
  }
  // Who of a team sees most: the man highest up in a house, or else somebody in the middle of them.
  eye(s) {
    let best = null; for (const id of s.sq.soldierIds) { const m = this.b.soldier(id); if (m && m.state === 'ok' && !m.crew && upOf(m) > (best ? best.up : 0)) best = m; } return best || s;
  }
  // Where this team can put its rounds to bother somebody at x, y: on him, or on the wall or the bush next to him. Null without any line.
  line(s, x, y, r = 7) {
    const map = this.b.map, eye = this.eye(s); if (bears(map, eye, x, y)) return { x, y };
    for (const l of [r * 0.5, r]) for (let i = 0; i < 8; i++) { const px = x + Math.cos(i * 0.785) * l, py = y + Math.sin(i * 0.785) * l; if (map.inside(px, py) && bears(map, eye, px, py)) return { x: px, y: py }; }
    return null;
  }
  *stagePrep(e, o, now) {
    const t = now - e.at;
    if (!e.smoked && t > e.prepFor * 0.45) {
      e.smoked = true; // the throwing is part of the assault order, so men throw and run without waiting for us
    }
    if (t >= e.prepFor && !(this.hail && now < this.hail.until && dist(this.hail.x, this.hail.y, o.x, o.y) < 34 && t < e.prepFor + 25)) yield* this.launch(e, o, now);
  }
  *launch(e, o, now) {
    e.stage = 'assault'; e.at = now; e.limit = 75; this.askSmoke = null;
    const total = e.groups.reduce((n, k) => n + k.ids.length, 0), used = [], t = this.threatFrom(o.x, o.y);
    const spots = findCover(this.b.map, o.x, o.y, { radius: Math.max(8, o.r * 0.9), threat: t, count: Math.min(24, total * 5) });
    for (const k of e.groups) {
      if (!this.level.sync && k.state !== 'ready') continue; // an uncoordinated commander sends people in as they turn up
      yield* this.sendIn(k, o, spots, used);
    }
    for (const s of this.squads) { // lift the mortar fire before our own men arrive under it
      const L = this.last[s.id];
      if (s.role === 'mortar' && L && L.order === 'fire' && dist(L.x, L.y, o.x, o.y) < o.r + 30) { this.mortar[s.id].until = 0; this.hold(s, s.x, s.y); }
    }
    const lead = this.infoOf(e.groups[0].ids[0]); this.say(`Going in at ${this.objName(o)} now.`, lead ? lead.id : null);
  }
  *sendIn(k, o, spots, used) {
    k.state = 'assault'; k.men = 0; k.badFor = 0; k.at = this.b.time;
    for (const [i, id] of k.ids.entries()) {
      yield; const s = this.infoOf(id); if (!s || !s.usable) continue; spent += 60; k.men += s.n;
      const p = (s.veh ? nearestOpen(this.b.map, o.x + (i - 0.5) * 6, o.y, 'veh', 14, s.sq.def.vehicle.wid) : spots.find(q => used.every(u => dist(u.x, u.y, q.x, q.y) > 5))) || { x: o.x + (i - 1) * 3, y: o.y }; used.push(p);
      this.role[id].x = p.x; this.role[id].y = p.y;
      const d = dist(s.x, s.y, p.x, p.y), list = [], a = angleTo(s.x, s.y, o.x, o.y), foe = this.threatFrom(s.x, s.y), fd = dist(s.x, s.y, foe.x, foe.y);
      // Smoke goes between us and whoever covers the open ground, within throwing range.
      const open = this.exposure(s.x, s.y, o);
      if (d > 20 && open > this.level.screen - 0.05 && i < 2 && this.smokesLeft(s) > 0 && this.rng.chance(this.level.smoke)) {
        const r = Math.min(30, d * 0.6), known = fd < 120;
        list.push({ order: 'smoke', x: s.x + Math.cos(known ? angleTo(s.x, s.y, foe.x, foe.y) : a) * Math.min(r, fd * 0.7), y: s.y + Math.sin(known ? angleTo(s.x, s.y, foe.x, foe.y) : a) * Math.min(r, fd * 0.7) });
      }
      if (d > 26) list.push({ order: open > 0.35 ? 'fast' : 'move', x: p.x + (s.x - p.x) * 11 / d, y: p.y + (s.y - p.y) * 11 / d });
      list.push({ order: 'defend', x: p.x, y: p.y, facing: angleTo(p.x, p.y, foe.x, foe.y) }); this.give(s, list, { force: true });
    }
  }
  *stageAssault(e, o, now) {
    // Breaking off costs men too, so a resolute commander sees it through.
    const near = this.targetsNear(o, 45), grit = this.level.grit; let going = 0, inside = 0;
    for (const k of e.groups) {
      if (k.state === 'moving' || k.state === 'ready') { // only without sync: late arrivals follow on
        const list = k.ids.map(id => this.infoOf(id));
        if (list.filter(s => this.arrived(s)).length >= list.length * 0.6 || now - e.at > 40) {
          yield* this.sendIn(k, o, findCover(this.b.map, o.x, o.y, { radius: Math.max(8, o.r * 0.9), threat: this.threatFrom(o.x, o.y), count: 12 }), []);
        }
        going++; continue;
      }
      if (k.state !== 'assault') continue;
      const list = k.ids.map(id => this.infoOf(id)).filter(Boolean), men = list.reduce((n, s) => n + s.n, 0), stuck = list.filter(s => s.key === 'pinned' || s.key === 'refusing' || s.key === 'shaken' || s.supp > 65).length;
      const here = list.filter(s => dist(s.x, s.y, o.x, o.y) < o.r + 3).length; inside += here;
      k.badFor = stuck > list.length * 0.5 ? k.badFor + (now - (k.tick || now)) : 0; k.tick = now;
      const lost = 1 - men / Math.max(1, k.men), limit = grit + this.urgency * 0.15 + (here ? 0.2 : 0);
      if (!list.length || lost > limit || k.badFor > grit * 40) { this.breakOff(k, o); continue; }
      going++;
      for (const s of list) { const r = this.role[s.id]; if (this.free(s)) this.give(s, [{ order: 'defend', x: r.x, y: r.y, facing: angleTo(r.x, r.y, o.x, o.y) }]); }
    }
    // The base of fire keeps heads down until our own men get close, then picks something else.
    for (const id of [...e.base, ...e.vehicles]) {
      const s = this.infoOf(id); if (s && this.free(s) && this.level.suppress && !((this.fireUntil[id] || 0) > now) && (!s.veh || this.seated(s))) this.suppressAt(s, o, near, e);
    }
    // We are in but it is still not ours: somebody is hiding here. Go through the place room by room.
    const mine = this.side === 'blue' ? o.progress : -o.progress; if (!inside || mine > (e.gain ?? -2) + 0.02) { e.gain = mine; e.gainAt = now; }
    if (inside && now - (e.gainAt || now) > 9 && now - (e.sweptAt || 0) > 10) { e.sweptAt = now; e.sweeps = (e.sweeps || 0) + 1; this.sweep(e, o); }
    if (!going) { // one flank failed: put the weight behind the other, or start again from somewhere else
      if (e.reserve.length && !e.second) { yield* this.commitReserve(e, o); return; }
      this.endEffort(o, false); return;
    }
    // The second wave follows close behind: men who wait and watch do not help the men who went in.
    if (e.reserve.length && !e.second && ((now - e.at > (this.level.together ? 9 : 16) && this.level.cool) || e.groups.some(k => k.state === 'failed'))) yield* this.commitReserve(e, o);
    if (now - e.at > e.limit && (!inside || now - e.at > e.limit * 2.2)) this.endEffort(o, false);
  }
  sweep(e, o) {
    const map = this.b.map, near = this.foes.filter(f => !f.veh && dist(f.x, f.y, o.x, o.y) < o.r + 6).sort((p, q) => q.conf - p.conf);
    if (e.sweeps === 3) this.releaseGarrison(); // this takes more people than we thought
    e.groups.filter(k => k.state === 'assault').flatMap(k => k.ids).forEach((id, i) => {
      const s = this.infoOf(id), r = this.role[id]; if (!s || !this.free(s) || dist(s.x, s.y, o.x, o.y) > o.r + 12) return;
      const f = near[i % Math.max(1, near.length)], a = e.sweeps * 2.1 + i * 1.7;
      let aim = f ? { x: f.x, y: f.y } : { x: o.x + Math.cos(a) * o.r * 0.6, y: o.y + Math.sin(a) * o.r * 0.6 };
      if (s.veh) { // a vehicle cannot search a house, but it can shoot into one
        for (let k = 0; k < 12 && !f && map.buildingAt(aim.x, aim.y) < 0; k++) aim = { x: o.x + Math.cos(a + k) * o.r * (0.3 + 0.05 * k), y: o.y + Math.sin(a + k) * o.r * (0.3 + 0.05 * k) };
        this.busy[id] = this.b.time + 8; this.give(s, [{ order: 'fire', x: aim.x, y: aim.y, contactId: f && f.id }], { force: true }); return;
      }
      const p = nearestOpen(map, aim.x, aim.y, 'inf', 6) || aim; r.x = p.x; r.y = p.y;
      this.give(s, [{ order: 'move', x: p.x, y: p.y }, { order: 'defend', x: p.x, y: p.y }], { force: true });
    });
  }
  *commitReserve(e, o) {
    e.second = true; const ids = e.reserve.filter(id => { const s = this.infoOf(id); return s && s.usable && s.sq.type !== 'command'; }); e.reserve = e.reserve.filter(id => !ids.includes(id)); if (!ids.length) return; // the command team does not storm houses on its own
    const ok = e.groups.find(k => k.state === 'assault') || e.groups[0], list = ids.map(id => this.infoOf(id)), c = this.centre(list);
    for (const id of ids) this.role[id] = { job: 'assault', obj: o.id };
    const k = { ids, x: ok.x, y: ok.y, bearing: ok.bearing, state: 'assault', men: 0, badFor: 0, route: [], open: this.exposure(c.x, c.y, o) };
    e.groups.push(k); e.stage = 'assault'; e.at = this.b.time; e.limit = e.limit || 80;
    yield* this.sendIn(k, o, findCover(this.b.map, o.x, o.y, { radius: Math.max(8, o.r * 0.9), threat: this.threatFrom(o.x, o.y), count: 12 }), []);
    this.say(`Sending ${list[0].sq.name} in to finish it.`, ids[0]);
  }
  breakOff(k, o) {
    k.state = 'failed'; this.bad.push({ obj: o.id, bearing: k.bearing, t: this.b.time });
    for (const id of k.ids) {
      const s = this.infoOf(id); if (!s || !s.usable || dist(s.x, s.y, o.x, o.y) < o.r) continue;
      const t = this.threatFrom(s.x, s.y), f = this.foes.find(q => q.x === t.x && q.y === t.y), spot = (f && this.backOff(s, f)) || k, d = dist(s.x, s.y, t.x, t.y), list = [];
      if (this.smokesLeft(s) > 0 && d > 14 && this.rng.chance(this.level.smoke)) {
        list.push({ order: 'smoke', x: s.x + (t.x - s.x) / d * Math.min(15, d * 0.5), y: s.y + (t.y - s.y) / d * Math.min(15, d * 0.5) });
      }
      list.push({ order: 'move', x: spot.x, y: spot.y }, { order: 'defend', x: spot.x, y: spot.y, facing: angleTo(spot.x, spot.y, t.x, t.y) });
      this.give(s, list, { force: true }); this.busy[id] = this.b.time + 12;
    }
    const s = this.infoOf(k.ids[0]); this.say(`${s ? s.sq.name : 'That team'} cannot get through. Trying another way.`, s ? s.id : null);
  }
  *taken(e, o) {
    // First the ones who are still inside, then the next place.
    this.effort = null; const hiding = this.foes.some(f => f.age < 12 && f.conf > 0.4 && !f.heard && dist(f.x, f.y, o.x, o.y) < o.r + 8); this.chase = this.attacking && !hiding && this.winning(); this.regroupUntil = this.b.time + (this.chase || e.stage === 'mass' ? 5 : 25 * this.level.pace); this.tries[o.id] = 0; const ids = new Set(e.groups.flatMap(k => k.ids)); let kept = 0;
    // Holding a building takes less than taking one: the team that is worn the most stays, the fresh ones go on.
    const keep = this.squads.filter(s => ids.has(s.id) && s.usable && !s.veh && s.n >= 2 && s.morale > 30 && dist(s.x, s.y, o.x, o.y) < o.r + 25).sort((p, q) => punch(p) * p.n - punch(q) * q.n)[0];
    const inOrder = [...this.squads].sort((p, q) => (q === keep) - (p === keep) || dist(p.x, p.y, o.x, o.y) - dist(q.x, q.y, o.x, o.y));
    for (const s of inOrder) {
      const r = this.role[s.id]; if (!r || r.obj !== o.id) continue;
      if (this.attacking) { if (kept < 1 && ids.has(s.id)) { this.role[s.id] = { job: 'garrison', obj: o.id }; kept++; } else delete this.role[s.id]; }
      else if (!s.veh && kept < 2 && dist(s.x, s.y, o.x, o.y) < o.r + 30) { kept++; this.role[s.id] = { job: 'post', obj: o.id, order: 'defend', kind: 'inner' }; yield* this.settle([s], o); }
      else delete this.role[s.id]; // the armour and the others are needed for whatever comes next
    }
    if (this.chase) this.gather(); else if (this.attacking) this.nextDoor(o, this.squads.filter(s => s !== keep && [...ids, ...e.reserve].includes(s.id)));
    // The team on the spot already reports that the place is ours. He adds what happens next.
    const place = this.objName(o), left = this.b.objectives.some(q => q.owner !== this.side);
    this.say(!this.attacking ? `${place} is back in our hands. The team stays there.` : !left ? 'That was the last one. Everyone holds.' : this.chase ? `They are running from ${place}. We go straight on.` : `One team keeps ${place}, the others get their breath back.`);
  }
  // Somebody is still in the house next door. One team goes through that house from end to end, not just to the spot where he was last seen.
  nextDoor(o, list) {
    const map = this.b.map, f = this.foes.filter(k => !k.veh && !k.heard && k.conf > 0.35 && k.err < 16 && k.age < 45 && k.kind !== 'mortar' && dist(k.x, k.y, o.x, o.y) < o.r + 32 && dist(k.x, k.y, o.x, o.y) > o.r - 2).sort((p, q) => dist(p.x, p.y, o.x, o.y) - dist(q.x, q.y, o.x, o.y))[0]; if (!f) return;
    const s = list.filter(k => this.free(k) && !k.veh && k.role === 'infantry' && k.n >= 3 && k.supp < 45 && k.morale > 40 && (this.role[k.id] || {}).job !== 'garrison' && dist(k.x, k.y, o.x, o.y) < 70).sort((p, q) => punch(q) * q.n - punch(p) * p.n)[0]; if (!s) return;
    const off = b => Math.hypot(Math.max(b.x - f.x, 0, f.x - b.x - b.w), Math.max(b.y - f.y, 0, f.y - b.y - b.h)), h = (map.buildings || []).filter(b => off(b) < 9).sort((p, q) => off(p) - off(q))[0];
    const ends = (h ? [{ x: h.x + h.w * 0.28, y: h.y + h.h * 0.28 }, { x: h.x + h.w * 0.72, y: h.y + h.h * 0.72 }] : [f]).map(p => nearestOpen(map, p.x, p.y, 'inf', 6) || p).sort((p, q) => dist(p.x, p.y, s.x, s.y) - dist(q.x, q.y, s.x, s.y)), last = ends[ends.length - 1];
    this.give(s, [...ends.map(p => ({ order: 'move', x: p.x, y: p.y })), { order: 'defend', x: last.x, y: last.y }], { force: true }); this.busy[s.id] = this.b.time + 24;
  }
  endEffort(o, ok) {
    const e = this.effort; this.effort = null; if (!e) return; this.chase = false;
    this.regroupUntil = this.b.time + (this.attacking ? this.level.regroup : Math.max(30, this.level.regroup)) * (1 - 0.5 * this.urgency); // a defender who strikes back again and again only spends the men he holds the place with
    if (!ok) {
      this.tries[o.id] = (this.tries[o.id] || 0) + 1;
      for (const k of e.groups) if (k.state !== 'failed') this.bad.push({ obj: o.id, bearing: k.bearing, t: this.b.time });
    }
    if (this.bad.length > 6) this.bad.splice(0, this.bad.length - 6);
    for (const s of this.squads) {
      const r = this.role[s.id];
      if (r && r.obj === o.id && r.job !== 'garrison' && r.job !== 'spent') {
        delete this.role[s.id];
        if (this.free(s) && !s.veh && s.sq.order && s.sq.order.type === 'fast') {
          const p = findCover(this.b.map, s.x, s.y, { radius: 10, threat: this.threatFrom(s.x, s.y), count: 1 })[0]; if (p) this.hold(s, p.x, p.y);
        }
      }
    }
  }

  // ================================================================ defence
  *defend() {
    const now = this.b.time;
    if (!this.posts) { yield* this.makePosts(); return; }
    this.survey(now); yield* this.manPosts(now); yield* this.patrols(now);
    const lost = this.b.objectives.filter(o => o.owner === this.foe), home = this.b.objectives.filter(o => o.owner !== this.foe);
    for (const o of this.b.objectives) if (o.owner !== this.foe) { delete this.takenAt[o.id]; delete this.leftAt[o.id]; } else this.takenAt[o.id] ??= now;
    if (this.effort) { if (!this.callOff(home, now)) yield* this.runEffort(); return; }
    // The enemy must hold everything, so what is still ours comes first. A hothead throws his men at every lost building.
    if (!lost.length) { this.lostSince = 0; return; }
    this.lostSince = this.lostSince || now; if (!home.length) { yield* this.allTogether(lost, now); return; }
    if (now < this.regroupUntil) return; const cool = this.level.cool; if (!cool && now - this.lostSince < this.level.retake) return;
    const spare = this.canSpare(home, lost), c = this.centre(spare); lost.sort((p, q) => this.price(p, c) - this.price(q, c)); const o = lost[0], k = this.state[o.id], since = now - this.takenAt[o.id];
    // Everybody who can be spared goes, when what he knows of in there is little against that. One by one: nobody whose place would be too thin without him.
    const go = cool ? spare.reduce((l, s) => (s.veh || home.every(q => dist(s.x, s.y, q.x, q.y) > q.r + 14 || this.push(q, [...l, s]) < 0.75) ? [...l, s] : l), []) : spare, foot = go.filter(s => !s.veh);
    const ours = go.reduce((n, s) => n + s.strength * (s.veh ? 1.6 : 0.8), 0), his = Math.max(this.weight(o.x, o.y, 45), since < 90 ? 0.9 : 0); // somebody took it, seen or not
    if (cool && since < (k.peak < 4 && !k.fell ? 5 : this.level.retake)) return; // at once when a few men walked into an empty house. After a fight nobody knows yet how many they are
    if (foot.length > 1 && (!cool || foot.reduce((n, s) => n + s.n, 0) > 6) && his <= ours * (!cool ? 2 : home.length > 1 ? 0.3 : 0.8)) { yield* this.startEffort(o, go, true); return; }
    if (cool && since > 25 && !this.leftAt[o.id] && now - this.saidAt >= 18) { this.leftAt[o.id] = true; const main = home.reduce((p, q) => (this.state[q.id].his + this.state[q.id].coming > this.state[p.id].his + this.state[p.id].coming ? q : p)); this.say(`We do not go back for ${this.objName(o)} now. ${cap(this.objName(main))} matters more.`); }
  }
  // What threatens a place, against who stays there to hold it. The same measure before a counter-attack and while it runs, with room in between.
  push(o, gone = []) { const k = this.state[o.id]; return (k.his + k.coming * 0.4) / Math.max(4, k.ours - gone.reduce((n, s) => n + (dist(s.x, s.y, o.x, o.y) < o.r + 14 ? s.n : 0), 0)); }
  // How every place stands, from what his own people tell him. his, coming: enemies near it, and further out but on their way. ours: who still shoots there. fell: men lost there in the last half minute.
  // hot: it needs help. sinks: it cannot be held by who is there.
  survey(now) {
    const sign = this.side === 'blue' ? 1 : -1; this.state = {};
    for (const o of this.b.objectives) {
      let his = 0, coming = 0, ours = 0, low = 0, kept = false;
      for (const f of this.foes) {
        if (f.conf < 0.3 || f.supply || f.age > 90) continue; const d = dist(f.x, f.y, o.x, o.y); let n = f.conf * (f.veh ? 4 : clamp(f.count, 1, 8)) * (f.age < 30 ? 1 : 0.5);
        if (f.heard) n *= 0.5; if (d < o.r + 36) { his += n; continue; }
        const nears = (f.vx * (o.x - f.x) + f.vy * (o.y - f.y)) / d > 0.4, sits = this.b.objectives.some(q => q !== o && q.owner === this.foe && dist(f.x, f.y, q.x, q.y) < q.r + 12); // who sits in a place he took is not on his way
        if (nears ? d < o.r + 140 : d < o.r + 70 && !sits) coming += n;
      }
      for (const s of this.squads) {
        if (s.role === 'mortar' || s.sq.def.stores || dist(s.x, s.y, o.x, o.y) > o.r + 14) continue;
        const down = !s.usable || s.key === 'pinned' || s.key === 'shaken' || s.supp > 60; if (down) low++; ours += (s.veh ? 4 : s.n) * (down ? 0.4 : 1);
      }
      for (const s of this.others) if (dist(s.x, s.y, o.x, o.y) < o.r + 14) { kept = true; ours += s.sq.vehicleId ? 4 : s.sq.soldierIds.filter(id => this.b.soldier(id).state === 'ok').length; } // the player's own teams count as well
      const fell = this.fell.reduce((n, k) => n + (now - k.t < 30 && dist(k.x, k.y, o.x, o.y) < o.r + 16 ? k.n : 0), 0), held = o.progress * sign, was = this.grip[o.id] || (this.grip[o.id] = { v: held, at: -99, his, coming, t: now, hot: -99 }); if (held < was.v - 0.02) was.at = now; was.v = held;
      const dt = now - was.t, ease = (p, q) => p + (q - p) * Math.min(1, dt / (q > p ? 4 : 14)); was.t = now; his = was.his = ease(was.his, his); coming = was.coming = ease(was.coming, coming); // reports jump about: up quickly, down slowly
      was.peak = Math.max((was.peak || 0) * 0.96, his + coming * 0.5); // slipping: somebody is in there
      if (now - was.at < 8 || (his > 1 && (fell > 1 || low > 0 || his > ours * 0.7)) || (coming > 4 && coming > ours * 1.5)) was.hot = now; const hot = o.owner !== this.foe && now - was.hot < 9;
      this.state[o.id] = { his, coming, ours, kept, fell, held, hot, slips: o.owner !== this.foe && now - was.at < 8, peak: was.peak, sinks: hot && his + coming * 0.5 > Math.max(2, ours * (fell > 1 || ours < 3 ? 1.6 : 3)) };
    }
  }
  // Who can go, so that every other place keeps its garrison. Nobody while one of them is in trouble or too many are on their way there.
  canSpare(home, lost) {
    const list = this.squads.filter(s => this.free(s) && !s.stuck && s.role !== 'mortar' && !s.sq.def.stores && s.strength > 0.5 && !s.sq.dismounted && this.canLeave(s, home, lost)); if (!this.level.cool) return list;
    if (home.some(o => this.state[o.id].slips || this.push(o) > 0.75)) return [];
    const near = (o, l) => l.reduce((p, q) => (!p || dist(q.x, q.y, o.x, o.y) < dist(p.x, p.y, o.x, o.y) ? q : p), null), drop = s => list.splice(list.indexOf(s), 1);
    const cost = (s, o) => punch(s) * s.n * s.morale / 60 + dist(s.x, s.y, o.x, o.y) / 40, worn = (o, l) => l.reduce((p, q) => (!p || cost(q, o) < cost(p, o) ? q : p), null); // holding a house takes less than taking one: the tired ones stay
    for (const o of home) if (!this.state[o.id].kept && !this.squads.some(s => !list.includes(s) && this.guards(s, o))) { const s = worn(o, list.filter(k => !k.veh)); if (s) { drop(s); this.role[s.id] = { job: 'post', obj: o.id, kind: 'inner', order: 'defend' }; } }
    const main = this.heart(), cars = list.filter(s => s.veh), foot = list.filter(s => !s.veh); if (cars.length > 2) drop(near(main, cars)); else if (foot.length > 4) drop(worn(main, foot)); return list.filter(s => s.veh || (s.morale > 40 && s.supp < 45 && s.key !== 'pinned' && s.key !== 'shaken'));
  }
  // No single team across open ground that somebody we know of can shoot at.
  safeWay(s, o) {
    if (dist(s.x, s.y, o.x, o.y) < o.r + 12) return true; const g = this.ground; let at = s, bad = 0;
    for (const p of this.routeTo(s, o.x, o.y)) { const d = dist(at.x, at.y, p.x, p.y), n = Math.ceil(d / CELL); for (let i = 1; i <= n; i++) { const c = cellAt(at.x + (p.x - at.x) * i / n, at.y + (p.y - at.y) * i / n); if (g.hide[c] < 0.35 && this.danger[c] > 0.25) bad++; } at = p; } return bad < 3;
  }
  guards(s, o) { const r = this.role[s.id]; return !s.veh && !s.sq.dismounted && s.usable && s.n > 1 && !!r && r.job === 'post' && r.obj === o.id; }
  // He looks again while a counter-attack runs. When another place gets into trouble everybody turns round, unless the lost one is as good as ours.
  callOff(home, now) {
    const e = this.effort, o = this.b.objectives.find(k => k.id === e.obj), others = home.filter(k => k !== o); if (!o || !this.level.cool || e.last) return false;
    if (!others.length) { if (home.length || e.stage === 'assault') return false; this.endEffort(o, false); return true; } // he has everything: not by the book any more
    if (this.state[o.id].held > -0.5) return false;
    const men = e.groups.flatMap(k => k.ids).map(id => this.infoOf(id)).filter(Boolean); if (e.stage === 'assault' && men.filter(s => dist(s.x, s.y, o.x, o.y) < o.r + 25).length * 2 >= men.length) return false; // too late to turn round
    const worst = others.reduce((p, q) => (this.push(q) > this.push(p) ? q : p)); if (this.push(worst) < 2 || !(this.state[worst.id].slips || this.state[worst.id].fell)) { e.bad = 0; return false; } e.bad = e.bad || now; if (now - e.bad < 6) return false; // one alarming report is not enough
    this.endEffort(o, false); this.regroupUntil = now + 40; this.leftAt[o.id] = true; for (const s of this.squads) if (!this.role[s.id]) this.busy[s.id] = 0;
    this.saidAt = Math.min(this.saidAt, now - 18); this.say(`Break it off. They are coming for ${this.objName(worst)}, and that one we have to keep.`); return true;
  }
  // He holds every place and his clock runs. No plan and no fire group: everybody who can still walk into the place that is easiest to reach.
  *allTogether(lost, now) {
    if (now < this.allIn) return; this.allIn = now + 6; const all = this.squads.filter(s => s.usable && !s.stuck && s.role !== 'mortar' && !s.sq.def.stores && !s.sq.def.aura && s.sq.type !== 'drone' && s.supp < 75); if (!all.length) return;
    const chance = o => all.reduce((n, s) => n + (s.veh ? 4 : s.n) * clamp(1.4 - dist(s.x, s.y, o.x, o.y) / 70, 0.05, 1), 0) - this.state[o.id].his, o = lost.reduce((p, q) => (chance(q) > chance(p) ? q : p)), c = this.centre(all);
    for (const s of all) { this.role[s.id] = { job: 'assault', obj: o.id }; this.busy[s.id] = 0; }
    this.effort = { obj: o.id, stage: 'assault', at: now, hasty: true, last: true, base: [], vehicles: [], reserve: [], shots: {}, groups: [{ ids: all.sort((p, q) => dist(p.x, p.y, o.x, o.y) - dist(q.x, q.y, o.x, o.y)).map(s => s.id), x: c.x, y: c.y, bearing: angleTo(o.x, o.y, c.x, c.y), state: 'ready', men: 0, badFor: 0, route: [], open: 0 }] };
    this.saidAt = Math.min(this.saidAt, now - 18); this.say(`They have everything. All of us into ${this.objName(o)}, now.`); yield* this.launch(this.effort, o, now);
  }
  // Nothing is happening out there, so somebody goes and looks. What he finds is shelled, and whoever hopes that we forget about him is wrong.
  *patrols(now) {
    let out = 0;
    for (const s of this.squads) {
      const r = this.role[s.id]; if (!r || r.job !== 'patrol') continue; out++;
      const hurt = s.n < r.n || s.supp > 40 || this.foes.some(f => f.visible && dist(f.x, f.y, s.x, s.y) < 26); r.there = r.there || (dist(s.x, s.y, r.x, r.y) < 12 ? now : 0);
      if (!hurt && !(r.there && now - r.there > 25) && now - r.at < 110) { if (!r.there && this.free(s)) this.march(s, this.routeTo(s, r.x, r.y), { order: 'defend', x: r.x, y: r.y, facing: r.facing }); continue; }
      if (hurt && s.supp > 55) continue; // heads down first
      if (r.was) this.role[s.id] = r.was; else delete this.role[s.id]; if (r.was && r.was.job === 'reserve') r.was.sent = now; this.nextTrip = now + this.level.patience * (0.5 + 0.1 * this.trips); this.bled = (this.bled || 0) + (s.n < r.n - 1 ? 1 : 0);
      const w = r.was; if (w && w.x !== undefined) this.march(s, this.routeTo(s, w.x, w.y), { order: w.order || 'defend', x: w.fx ?? w.x, y: w.fy ?? w.y, facing: w.face ?? w.facing ?? r.facing });
    }
    if (out || this.effort || now < (this.nextTrip || 0) || this.quiet < this.level.patience || this.trips > 8 || this.bled > 1) return;
    const home = this.b.objectives.filter(o => o.owner !== this.foe), fit = this.squads.filter(s => this.free(s) && !s.veh && !['mg', 'at', 'sniper', 'mortar'].includes(s.role) && s.sq.type !== 'drone' && s.sq.type !== 'command' && s.n >= 3 && s.strength > 0.6 && s.supp < 20 && s.morale > 50 && this.canLeave(s, home, []));
    const s = fit.sort((p, q) => ((this.role[q.id] || {}).job === 'reserve') - ((this.role[p.id] || {}).job === 'reserve') || (p.id < q.id ? -1 : 1))[0]; if (!s) { this.nextTrip = now + 20; return; }
    // To somebody we know of, or else a stretch further down the road every time.
    const known = this.foes.filter(f => f.conf > 0.15 && f.err < 40).sort((p, q) => dist(p.x, p.y, s.x, s.y) - dist(q.x, q.y, s.x, s.y))[0], L = this.lanes && this.lanes[this.trips % this.lanes.length], o = L && this.b.objectives.find(k => k.id === L.obj);
    const far = 45 + this.trips * 14, goal = known || (L && L.lane.filter(p => dist(p.x, p.y, o.x, o.y) < far + 25).sort((p, q) => dist(q.x, q.y, o.x, o.y) - dist(p.x, p.y, o.x, o.y))[0]); if (!goal) { this.nextTrip = now + 60; return; }
    const want = known ? Math.max(30, 62 - this.trips * 8) : 14, map = this.b.map, g = this.ground, at = (yield* this.best((c, x, y) => {
      const d = dist(x, y, goal.x, goal.y); if (Math.abs(d - want) > 22) return -Infinity; const v = g.hide[c] * 34 - Math.abs(d - want) * 0.6 - this.danger[c] * 14 - dist(x, y, s.x, s.y) * 0.12; return v > 0 && losTo(map, { x, y, up: Math.min(1, g.tall[c]) }, goal.x, goal.y) > 0.2 ? v + 14 : v;
    }, null, false)); if (!at) { this.nextTrip = now + 60; return; }
    this.trips++; this.role[s.id] = { job: 'patrol', obj: (this.role[s.id] || {}).obj, was: this.role[s.id] || null, at: now, n: s.n, x: at.x, y: at.y, facing: angleTo(at.x, at.y, goal.x, goal.y) };
    this.march(s, this.routeTo(s, at.x, at.y), { order: 'defend', x: at.x, y: at.y, facing: this.role[s.id].facing }); this.say(`Too quiet. ${s.sq.name} goes and has a look at ${this.objName(at)}.`, s.id);
  }
  canLeave(s, home, lost) {
    if (!home.length) return true; const r = this.role[s.id]; if (!r || r.job === 'reserve') return true;
    if (lost.some(o => o.id === r.obj)) return true;                        // his place is already gone
    const o = home.find(k => k.id === r.obj); if (!o) return true;
    return this.weight(o.x, o.y, 80) < 0.4 && this.squads.filter(k => k !== s && this.role[k.id] && this.role[k.id].obj === o.id).length >= 2;
  }
  // The objective furthest from his side of the map, among those he does not hold.
  heart() {
    const from = this.enemySide(), os = this.b.objectives, held = os.filter(o => o.owner !== this.foe), fort = held.find(o => o.id === this.fort); if (fort) return fort;
    return (held.length ? held : [...os]).sort((p, q) => dist(q.x, q.y, from.x, from.y) - dist(p.x, p.y, from.x, from.y))[0];
  }
  // Where would I come from if I were him? Posts are built around the answer.
  *makePosts() {
    const b = this.b, g = this.ground, from = this.enemySide(), os = [...b.objectives].sort((p, q) => dist(p.x, p.y, from.x, from.y) - dist(q.x, q.y, from.x, from.y)), posts = [];
    if (!os.length) { this.posts = []; return; }
    const foot = this.squads.filter(s => !s.veh && s.role !== 'mortar'), lanes = [];
    const doors = !this.attacking && b.fronts && b.fronts.length > 1 ? b.fronts.map(e => this.edgePoint(e)) : [from]; // two columns: every place is held against the one it is nearest to
    for (const o of os) {
      yield; const from = doors.reduce((p, q) => (dist(q.x, q.y, o.x, o.y) < dist(p.x, p.y, o.x, o.y) ? q : p));
      const f = flood(g, from.x, from.y, { seen: this.view[o.id], expose: 1 }), c = cellAt(o.x, o.y), cells = [];
      for (let p = f.cost[c] < Infinity ? c : -1; p >= 0; p = f.prev[p]) cells.push(p);
      const lane = cells.map(q => ({ q, x: g.px[q], y: g.py[q], d: dist(g.px[q], g.py[q], o.x, o.y) })), gate = lane.find(p => p.d > o.r + 28) || lane[lane.length - 1] || { x: from.x, y: from.y, d: 99 };
      lanes.push({ o, lane, gate });
    }
    const style = lanes.length > 1 && foot.length >= 4 ? this.style : 'depth', inner = (L, n, kind = 'inner') => { for (let i = 0; i < n; i++) posts.push({ obj: L.o.id, kind, order: 'defend', want: 'infantry', x: null, y: null }); };
    // A fortress wants thick walls around it. Otherwise the place that is hardest to reach gets the most men: he needs all of them, we need one.
    if (style === 'strong') this.fort = (lanes.some(L => L.o.owner !== this.foe) ? lanes.filter(L => L.o.owner !== this.foe) : lanes).map(L => ({ L, v: g.town(L.o.x, L.o.y, 30) * 60 + this.rng.range(0, 30) - (this.held && !within(this.held, L.o.x, L.o.y) ? 40 : 0) })).sort((p, q) => q.v - p.v)[0].L.o.id;
    const main = lanes.find(L => L.o === this.heart()), rest = lanes.filter(L => L !== main), trap = foot.length >= 5 && this.level !== LEVELS.easy; this.mainObj = main.o.id;
    if (style === 'strong') { inner(main, 1); for (const L of rest) inner(L, 1, 'outpost'); } else for (const L of [...lanes].reverse()) inner(L, 1);
    // The heavy weapons belong where the fighting will be. In depth that is the middle of the position: in the rear they would only watch.
    const line = style === 'strong' ? [main] : style === 'forward' ? [lanes[0], lanes[1], lanes[0]] : lanes.length > 2 ? [lanes[1], lanes[0], lanes[2]] : lanes.length > 1 ? [lanes[1], lanes[0]] : lanes;
    const mgs = foot.filter(s => s.role === 'mg').length;
    for (let i = 0; i < mgs; i++) {
      // Crossfire: the second gun looks at the same gate from another angle.
      yield; const L = line[(i >> 1) % line.length], mate = posts.find(p => p.want === 'mg' && p.obj === L.o.id);
      posts.push((yield* this.gunPost(L, mate, posts, style === 'forward')));
    }
    const at = foot.filter(s => s.role === 'at').length;
    for (let i = 0; i < at; i++, yield) posts.push((yield* this.armourPost(line[i % line.length], posts, from)));
    const sn = foot.filter(s => s.role === 'sniper').length; for (let i = 0; i < sn; i++, yield) posts.push((yield* this.sniperPost(style === 'strong' ? main : lanes[0], posts)));
    if (style === 'strong') inner(main, 1);
    if (trap) for (const L of style === 'strong' ? [main] : lanes.slice(0, (foot.length >= 8 ? 2 : 1) + (style === 'forward' ? 1 : 0))) { const p = (yield* this.ambushPost(L, from, posts)); if (p) posts.push(p); }
    if (style === 'forward') { inner(lanes[0], 1); inner(lanes[1], 1); } else { inner(main, style === 'strong' ? 2 : 1); if (style !== 'strong' && lanes.length > 1) inner(lanes[0], 1); }
    this.posts = posts; this.base = style === 'forward' ? lanes[1].o.id : null;
    this.lanes = lanes.map(L => ({ obj: L.o.id, gate: { x: L.gate.x, y: L.gate.y }, lane: L.lane.filter((_, i) => i % 2 === 0).map(p => ({ x: p.x, y: p.y })) }));
    this.staff(); const at_ = this.objName(style === 'forward' ? lanes[0].o : main.o);
    this.say(style === 'forward' ? `We meet them in front of ${at_}, and fall back from there.` : style === 'strong' ? `${at_[0].toUpperCase() + at_.slice(1)} is our strongpoint. The others are outposts.` : `Holding ${at_} is what counts. We dig in there.`);
  }
  // Prepared positions are worth a detour: a trench, a sandbag nest or a bunker somebody dug for us.
  *best(score, zone = null, dig = true) {
    const g = this.ground, dug = dig ? this.dug() : null, his = this.b.objectives.filter(o => o.owner === this.foe); let b = -1, bs = -Infinity; spent += CELLS; // nobody is posted on ground he holds
    for (let c = 0; c < CELLS; c++) {
      const x = g.px[c], y = g.py[c], own = dug ? dug[c] : 0; if (g.cost[c] === Infinity || his.some(o => dist(x, y, o.x, o.y) < o.r + 2) || (zone && !own && !within(zone, x, y))) continue;
      let v = score(c, x, y) + own; if (v > -Infinity) { v += this.rng.range(0, this.level.blur); spent += LOOK; if (spent > PER_STEP) yield; } if (v > bs) { bs = v; b = c; }
    }
    if (b < 0) return null;
    const spot = dug && dug[b] && this.b.map.works.posts.find(p => cellAt(p.x, p.y) === b); return { x: spot ? spot.x : g.px[b], y: spot ? spot.y : g.py[b], score: bs };
  }
  dug() {
    if (this.dugOut) return this.dugOut; const out = this.dugOut = new Float32Array(CELLS), w = this.b.map.works;
    if (w && !this.attacking) for (const p of w.posts) out[cellAt(p.x, p.y)] = Math.max(out[cellAt(p.x, p.y)], p.kind === 'bunker' ? 46 : p.kind === 'trench' ? 38 : 9);
    return out;
  }
  // Before the battle, posts lie on our own ground, so that nobody has to run to his place under fire.
  get held() { return this.b.phase === 'deploy' ? this.b.sides[this.side].zone || null : null; }
  crowd(posts, x, y, r = 12) { let v = 0; for (const p of posts) if (p.x !== null) v += Math.max(0, r - dist(p.x, p.y, x, y)) * 2; return v; }
  *gunPost(L, mate, posts, ahead = false) { // ahead: in front of the place rather than behind it
    const { o, gate } = L, map = this.b.map, seen = this.view[o.id], g = this.ground;
    const p = (yield* this.best((c, x, y) => {
      const d = dist(x, y, o.x, o.y), r = dist(x, y, gate.x, gate.y); if (d > (ahead ? 70 : 58) || r < 26 || r > 130) return -Infinity;
      let v = g.hide[c] * 26 - (ahead ? r * 0.25 : d * 0.35) - this.crowd(posts, x, y) + seen[c] * 6; if (v < -12) return v;
      const from = { x, y, up: Math.min(2, g.tall[c]) }; let hits = 0; for (let i = 0; i < L.lane.length; i += 2) if (L.lane[i].d < 90 && losTo(map, from, L.lane[i].x, L.lane[i].y) > 0.25) hits++; v += Math.min(hits, 5) * 7 + from.up * 4;
      if (mate && mate.x !== null) {
        const a = Math.abs(angleDiff(angleTo(gate.x, gate.y, x, y), angleTo(gate.x, gate.y, mate.x, mate.y))); v += a > 0.8 && a < 2.4 ? 16 : a < 0.4 ? -18 : 0;
      }
      return v;
    }, this.held)) || o;
    return { obj: o.id, kind: 'overwatch', order: 'defend', want: 'mg', x: p.x, y: p.y, look: gate };
  }
  *armourPost(L, posts, from) { // beside the road, close, hidden
    const { o } = L, g = this.ground, map = this.b.map, roads = [];
    for (let c = 0; c < CELLS; c++) if (g.road[c]) { const m = mids(c), d = dist(m.x, m.y, o.x, o.y); if (d < 100 && d > 12 && dist(m.x, m.y, from.x, from.y) < dist(o.x, o.y, from.x, from.y) + 15) roads.push(m); }
    const aim = roads.length ? roads : L.lane.filter(p => p.d < 90), p = (yield* this.best((c, x, y) => {
      const d = dist(x, y, o.x, o.y); if (d > 55) return -Infinity; let v = g.hide[c] * 28 - d * 0.3 - this.crowd(posts, x, y) - g.road[c] * 14; if (v < -8) return v;
      let n = 0;
      for (let i = 0; i < aim.length; i += 3) { const r = dist(x, y, aim[i].x, aim[i].y); if (r > 14 && r < 90 && map.los(x, y, aim[i].x, aim[i].y) > 0.3) n++; } return v + Math.min(n, 6) * 6;
    }, this.held)) || o; let look = L.gate, bd = Infinity; for (const m of aim) { const d = dist(m.x, m.y, p.x, p.y); if (d > 14 && d < bd && map.los(p.x, p.y, m.x, m.y) > 0.3) { bd = d; look = m; } }
    return { obj: o.id, kind: 'armour', order: 'ambush', want: 'at', x: p.x, y: p.y, look: { x: look.x, y: look.y } };
  }
  *sniperPost(L, posts) {
    const { o, gate } = L, g = this.ground, map = this.b.map, p = (yield* this.best((c, x, y) => {
      const d = dist(x, y, gate.x, gate.y); if (d < 60 || d > 190 || dist(x, y, o.x, o.y) > 95) return -Infinity;
      let v = g.hide[c] * 30 + Math.min(d, 130) * 0.08 - this.crowd(posts, x, y, 20); if (v < 4) return v;
      const from = { x, y, up: Math.min(4, g.tall[c]) }; let n = 0; for (const q of L.lane) if (losTo(map, from, q.x, q.y) > 0.25) n++; return v + Math.min(n, 8) * 5 + from.up * 5;
    }, this.held)) || o; return { obj: o.id, kind: 'overwatch', order: 'defend', want: 'sniper', x: p.x, y: p.y, look: gate };
  }
  *ambushPost(L, from, posts) {
    const { o, lane } = L, g = this.ground, map = this.b.map, kill = lane.find(p => p.d > o.r + 45) || lane[lane.length - 1]; if (!kill) return null;
    const p = (yield* this.best((c, x, y) => {
      const d = dist(x, y, kill.x, kill.y); if (d < 11 || d > 34 || dist(x, y, from.x, from.y) < 45) return -Infinity;
      const v = g.hide[c] * 40 - this.crowd(posts, x, y, 14) - Math.abs(d - 20) * 0.3 - (dist(x, y, o.x, o.y) > dist(kill.x, kill.y, o.x, o.y) ? 8 : 0);
      return v > 5 && map.los(x, y, kill.x, kill.y) < 0.35 ? v - 25 : v;
    }, this.held));
    return p && p.score > 8 ? { obj: o.id, kind: 'ambush', order: 'ambush', want: 'ambush', x: p.x, y: p.y, look: { x: kill.x, y: kill.y } } : null;
  }
  // Match squads to posts by what they are good at and how far they have to walk. The rest is the reserve.
  staff() {
    const filled = new Set(Object.values(this.role).filter(r => r.post !== undefined).map(r => r.post)), fits = (p, s) => {
      const t = s.sq.type; if (s.veh || s.role === 'mortar' || s.sq.dismounted) return -Infinity; // a crew without its vehicle holds nothing
      if (p.want === 'mg') return s.role === 'mg' ? 60 : -30; if (p.want === 'at') return s.role === 'at' ? 60 : -Infinity;
      if (p.want === 'sniper') return s.role === 'sniper' ? 60 : -Infinity;
      if (s.role === 'mg' || s.role === 'at' || s.role === 'sniper' || t === 'drone') return -25;
      if (p.kind === 'outpost') return t === 'militia' ? 18 : t === 'command' ? -10 : t === 'assault' ? 8 : 12;
      return p.want === 'ambush' ? (t === 'assault' ? 25 : t === 'militia' ? 18 : 8) : t === 'command' ? 16 : 12;
    };
    const idle = this.squads.filter(s => s.usable && !this.role[s.id]); if (!idle.length) return;
    const special = s => s.role === 'mg' || s.role === 'at' || s.role === 'sniper', line = idle.filter(s => !s.veh && !special(s) && s.role !== 'mortar' && !s.sq.dismounted).length;
    const spare = line >= 4 && this.level.reserve ? Math.max(1, Math.floor(line / 5)) : 0; let left = line - spare;
    this.posts.forEach((p, i) => {
      if (filled.has(i) || this.b.objectives.some(o => o.id === p.obj && o.owner === this.foe)) return; // what is lost is taken back by an attack, not by one team
      let best = null, bs = -20;
      for (const s of idle) {
        if (this.role[s.id] || (left <= 0 && !special(s))) continue;
        const at = p.x === null ? this.b.objectives.find(o => o.id === p.obj) : p, v = fits(p, s) - dist(s.x, s.y, at.x, at.y) * 0.08; if (v > bs) { bs = v; best = s; }
      }
      if (!best) return;
      this.role[best.id] = { job: 'post', post: i, obj: p.obj, kind: p.kind, order: p.order, x: p.x ?? undefined, y: p.y ?? undefined, look: p.look };
      if (!special(best)) left--;
    });
    const main = this.b.objectives.find(o => o.id === this.base && o.owner !== this.foe) || this.heart();
    for (const s of idle) if (!this.role[s.id] && main) { this.role[s.id] = { job: 'reserve', obj: main.id }; }
  }
  // Armour in defence: the hull against a house, a long view down the road he will come by, infantry close by, and never in the middle of a crossroads.
  *hullSpot(s, o) {
    const g = this.ground, map = this.b.map, from = this.enemySide(), L = this.lanes && this.lanes.find(k => k.obj === o.id), lane = L ? L.lane.filter(p => dist(p.x, p.y, o.x, o.y) < 210) : [], look = L ? L.gate : from, thin = this.temper(s) !== HEAVY, d0 = dist(o.x, o.y, from.x, from.y), bar = this.b.phase === 'deploy' ? null : this.closed(s);
    const men = [o, ...this.squads.filter(k => !k.veh && this.role[k.id] && this.role[k.id].x !== undefined).map(k => this.role[k.id])], guns = this.foes.filter(k => k.kind === 'at' && k.conf > 0.3 && k.id && this.fields[k.id]);
    const others = this.squads.filter(k => k !== s && k.veh && this.role[k.id] && this.role[k.id].x !== undefined).map(k => this.role[k.id]);
    const p = (yield* this.best((c, x, y) => {
      const d = dist(x, y, o.x, o.y); if (d > 62 || d < 6 || g.veh[c] < 0.6 || (bar && bar[c])) return -Infinity; const m = mids(c), a = angleTo(x, y, look.x, look.y);
      let v = (g.wall(c, a) ? 18 : 0) - (g.crossing(c) ? 20 : 0) - g.road[c] * 4 + g.hide[c] * 10 - Math.abs(d - (s.sq.def.airDefence ? 42 : 26)) * 0.35 - Math.max(0, Math.min(...men.map(k => dist(k.x, k.y, x, y))) - 15) * 0.9 - this.crowd(others, x, y, 16) + (thin ? (dist(x, y, from.x, from.y) - d0) * 0.4 : 0); // thin armour waits behind the place, and comes out when it is needed
      for (const k of guns) v -= this.fields[k.id].arr[c] * k.conf * 40; if (v < -14) return v;
      let n = 0, far = 0; for (let i = 0; i < lane.length; i += 2) { const l = dist(lane[i].x, lane[i].y, m.x, m.y); if (l > 30 && l < 200 && map.los(m.x, m.y, lane[i].x, lane[i].y) > 0.25) { if (!thin || l < 95) n++; else far++; } } return v + (thin ? Math.min(n, 2) * 5 - far * 4 : Math.min(n, 7) * 5);
    }, this.held, false));
    if (p && !s.sq.def.aura) this.tell('post', s, thin ? [`${s.sq.name} waits behind ${this.objName(o)} until we need it.`, `${s.sq.name} stays out of sight near ${this.objName(o)}.`] : [`${s.sq.name} has its hull against a house by ${this.objName(o)}, with a long view of the way in.`, `${s.sq.name} covers the way in to ${this.objName(o)}, with infantry close by.`]); return p;
  }
  *reserveSpot(s, main) {
    if (s.veh) { const p = (yield* this.hullSpot(s, main)); if (p) return p; }
    const from = this.enemySide(), g = this.ground, seen = this.view[main.id], d0 = dist(main.x, main.y, from.x, from.y), all = this.squads.filter(k => k !== s && this.role[k.id] && this.role[k.id].x !== undefined).map(k => this.role[k.id]);
    return (yield* this.best((c, x, y) => { const d = dist(x, y, main.x, main.y); if (d > 55 || d < main.r || (s.veh && g.veh[c] < 0.5)) return -Infinity; return g.hide[c] * 22 + (s.veh ? seen[c] * 14 : -seen[c] * 6) - Math.abs(d - (s.sq.def.airDefence ? 42 : s.veh ? 32 : 24)) * 0.5 + (dist(x, y, from.x, from.y) - d0) * 0.3 - this.crowd(all, x, y, s.veh ? 14 : 10); })) || main;
  }
  *manPosts(now) {
    this.staff();
    const os = this.b.objectives, threat = {}; for (const o of os) threat[o.id] = this.weight(o.x, o.y, 78);
    for (const s of this.squads) {
      yield; const r = this.role[s.id];
      if (!r || !this.free(s) || (this.effort && [...this.effort.base, ...this.effort.vehicles, ...this.effort.reserve, ...this.effort.groups.flatMap(k => k.ids)].includes(s.id))) {
        continue;
      }
      if (r.job === 'patrol') continue;
      const o = os.find(k => k.id === r.obj);
      // He holds it now and this team is not inside: nobody walks in there alone. They get another place, or wait for the counter-attack.
      const shut = o && o.owner === this.foe && dist(s.x, s.y, o.x, o.y) > o.r + 4;
      if (shut && (r.job === 'garrison' || (r.job === 'post' && (r.kind === 'inner' || r.kind === 'outpost')))) { delete this.role[s.id]; continue; }
      if (r.job === 'garrison' && o) { yield* this.settle([s], o); continue; }
      if (r.job === 'reserve') { (yield* this.runReserve(s, r, threat, now)); continue; }
      if (r.job !== 'post' || !o) { if (r.job !== 'mortar' && r.job !== 'spent') delete this.role[s.id]; continue; }
      // Forward teams bleed the attacker and then fall back to the objective, before they are cut off. Nobody leaves the objective itself: measured, that only gave places away.
      if (r.kind !== 'inner' && r.kind !== 'outpost' && !r.back) {
        const close = this.foes.filter(f => f.conf > 0.35 && dist(f.x, f.y, s.x, s.y) < 34), passed = this.foes.some(f => f.conf > 0.45 && dist(f.x, f.y, o.x, o.y) + 10 < dist(s.x, s.y, o.x, o.y) && dist(f.x, f.y, o.x, o.y) < 45);
        const fought = now - (this.lostAt[s.id] ?? -99) < 12 || s.supp > 35; if (r.kind === 'ambush' && (close.length || fought)) r.since = r.since || now;
        // Running through fire is worse than staying: only while they can still move freely, or when they are about to be overrun.
        const able = s.supp < 32 && s.key !== 'pinned' && s.key !== 'shaken', outnumbered = close.reduce((n, f) => n + f.count, 0) > s.n * 1.6;
        if (able && ((outnumbered && fought) || (r.kind === 'ambush' && (passed || (r.since && now - r.since > 22 && fought) || (s.strength < 0.62 && fought))))) {
          if (shut) { const to = this.nextPlace(s, o); if (to) { this.fallBack(s, r, o, to, now); continue; } delete this.role[s.id]; continue; } // that place is gone
          r.back = true; r.kind = 'inner'; r.order = 'defend'; r.x = r.y = undefined; r.look = undefined;
          const t = this.threatFrom(s.x, s.y), d = dist(s.x, s.y, t.x, t.y), spot = findCover(this.b.map, o.x, o.y, { radius: Math.max(8, o.r), threat: t, count: 1, taken: this.squads.map(k => ({ x: k.x, y: k.y })) })[0] || o;
          const list = this.routeTo(s, spot.x, spot.y).slice(0, -1).map(q => ({ order: s.supp > 20 ? 'fast' : 'move', x: q.x, y: q.y }));
          if (this.smokesLeft(s) > 0 && d > 16 && this.rng.chance(this.level.smoke)) {
            list.unshift({ order: 'smoke', x: s.x + (t.x - s.x) / d * 14, y: s.y + (t.y - s.y) / d * 14 });
          }
          list.push({ order: 'defend', x: spot.x, y: spot.y, facing: angleTo(spot.x, spot.y, t.x, t.y) }); r.x = spot.x; r.y = spot.y;
          r.set = now; r.facing = angleTo(spot.x, spot.y, t.x, t.y); this.give(s, list, { force: true }); this.busy[s.id] = now + 10;
          this.say(`${s.sq.name} is falling back to ${this.objName(o)}.`, s.id); continue;
        }
      }
      if ((this.fireUntil[s.id] || 0) > now) continue;
      if (r.kind === 'inner' || r.kind === 'outpost') { yield* this.settle([s], o); continue; }
      const look = r.look || this.threatFrom(r.x, r.y), known = r.order === 'defend' && this.foes.some(f => f.visible && dist(f.x, f.y, r.x, r.y) < 140) ? this.threatFrom(r.x, r.y) : look;
      if (r.fx === undefined) {
        const taken = this.squads.filter(k => k !== s && this.role[k.id] && this.role[k.id].x !== undefined).map(k => ({ x: this.role[k.id].fx ?? this.role[k.id].x, y: this.role[k.id].fy ?? this.role[k.id].y }));
        const room = p => Math.min(4, ...taken.map(q => dist(p.x, p.y, q.x, q.y))), c = findCover(this.b.map, r.x, r.y, { radius: 7, threat: look, count: 12 }).reduce((p, q) => (p && room(p) >= room(q) - 0.01 ? p : q), null); r.fx = c ? c.x : r.x; r.fy = c ? c.y : r.y;
        r.face = angleTo(r.fx, r.fy, look.x, look.y);
      }
      if (Math.abs(angleDiff(r.face, angleTo(r.fx, r.fy, known.x, known.y))) > 1.1 && r.order === 'defend') {
        r.face = angleTo(r.fx, r.fy, known.x, known.y);
        this.give(s, [{ order: 'defend', x: r.fx, y: r.fy, facing: r.face }], { force: now - (this.last[s.id] ? this.last[s.id].t : 0) > 12 });
        continue;
      }
      const end = { order: r.order, x: r.fx, y: r.fy, facing: r.face };
      if (dist(s.x, s.y, r.fx, r.fy) > 30) this.march(s, this.routeTo(s, r.fx, r.fy), end); else this.give(s, [end]);
    }
  }
  // Where a forward team goes when its own place is gone: the strongpoint when it is near, or else the closest place that still stands.
  nextPlace(s, o) {
    const left = this.b.objectives.filter(k => k !== o && k.owner !== this.foe && !(this.state[k.id] || {}).sinks), far = k => dist(k.x, k.y, s.x, s.y), fort = left.find(k => k.id === this.fort && far(k) < 130); if (fort) return fort;
    const to = left.sort((p, q) => far(p) + this.state[p.id].his * 5 - far(q) - this.state[q.id].his * 5)[0]; return to && far(to) < 190 ? to : null;
  }
  fallBack(s, r, o, to, now) { // under smoke, when they have it
    const t = this.threatFrom(s.x, s.y), d = dist(s.x, s.y, t.x, t.y), spot = findCover(this.b.map, to.x, to.y, { radius: Math.max(8, to.r), threat: t, count: 1, taken: this.squads.map(k => ({ x: k.x, y: k.y })) })[0] || to;
    const list = this.routeTo(s, spot.x, spot.y).slice(0, -1).map(q => ({ order: s.supp > 20 ? 'fast' : 'move', x: q.x, y: q.y }));
    if (this.smokesLeft(s) > 0 && d > 12 && this.rng.chance(this.level.smoke)) list.unshift({ order: 'smoke', x: s.x + (t.x - s.x) / d * Math.min(14, d * 0.6), y: s.y + (t.y - s.y) / d * Math.min(14, d * 0.6) });
    Object.assign(r, { obj: to.id, kind: 'inner', order: 'defend', back: true, x: spot.x, y: spot.y, fx: undefined, fy: undefined, set: now, facing: angleTo(spot.x, spot.y, t.x, t.y), look: undefined });
    list.push({ order: 'defend', x: spot.x, y: spot.y, facing: r.facing }); this.give(s, list, { force: true }); this.busy[s.id] = now + 12;
    this.say(`${s.sq.name} is giving up ${this.objName(o)}. They join us at ${this.objName(to)}.`, s.id);
  }
  // Armour in the back is the fire brigade. A place in trouble gets its guns: from about 50 to 110 m, with a line to whoever attacks it, the hull behind something. Never into the place, and not in front
  // of a launcher we know of. When it is over it goes back to where it waited. False: nobody needs it.
  *rescue(s, r, now) {
    const os = this.b.objectives, old = os.find(o => o.id === r.help && o.owner !== this.foe); if (old && this.state[old.id].hot) r.quiet = now; const bound = old && now - r.since < 40 && now - r.quiet < 12; // its place comes first until it is safe or lost
    const home = os.filter(o => o.owner !== this.foe), went = o => this.squads.filter(k => k !== s && k.veh && (this.role[k.id] || {}).help === o.id).length; let best = null, bs = 0;
    for (const o of os) {
      const k = this.state[o.id]; if (!k || (o.owner === this.foe ? k.his < 1 : !k.hot)) continue; // a place he took gets shells as long as nothing else burns
      const v = (o.owner === this.foe ? 0.5 : 1.4 + clamp((k.his + k.coming * 0.5 - k.ours) / 6, -0.5, 1.5) + (home.length < 2 ? 1 : 0)) - went(o) * 0.5 - dist(s.x, s.y, o.x, o.y) / 400 + (r.help === o.id ? 1 : 0); if (v > bs) { bs = v; best = o; }
    }
    if (bound) best = old; if (best) { if (r.help !== best.id) { r.since = r.quiet = now; if (!r.help) this.tell('help', s, [`${s.sq.name} drives out to help at ${this.objName(best)}.`, `${this.objName(best)} needs help. ${s.sq.name} is on its way.`]); r.help = best.id; r.look_ = 0; r.shots = {}; } r.until = now + 25; }
    else if (!r.help) return false; else if (now > r.until) { r.help = null; r.x = r.y = undefined; return false; }
    const o = os.find(k => k.id === r.help); if ((this.fireUntil[s.id] || 0) > now) return true;
    if (now >= (r.look_ || 0)) { r.look_ = now + 6; yield* this.fireSpot(s, r, o, now); } else if (r.x !== undefined) this.hold(s, r.x, r.y); return true;
  }
  // For a place that is already lost nobody drives on: it shoots from where it stands.
  *fireSpot(s, r, o, now) {
    const g = this.ground, map = this.b.map, M = this.temper(s), wid = s.sq.def.vehicle.wid, bar = this.closed(s), shun = r.shun && now < r.shun.until ? r.shun : null, f = (yield, flood(g, s.x, s.y, { veh: true, bar, danger: this.danger, shun: shun && [{ x: shun.x, y: shun.y, r: 26, w: 6 }] })), seen = this.view[o.id], from = this.enemySide(), d0 = dist(o.x, o.y, from.x, from.y) || 1, L = this.lanes && this.lanes.find(k => k.obj === o.id);
    const known = this.foes.filter(q => q.id && q.conf > 0.3 && !q.supply && q.age < 60 && dist(q.x, q.y, o.x, o.y) < o.r + 60).sort((p, q) => dist(p.x, p.y, o.x, o.y) - dist(q.x, q.y, o.x, o.y)).slice(0, 6), marks = known.length ? known : [L ? L.gate : { x: o.x + (from.x - o.x) / d0 * (o.r + 25), y: o.y + (from.y - o.y) / d0 * (o.r + 25) }];
    const guns = this.foes.filter(q => (q.kind === 'at' || (q.kind === 'tank' && s.sq.type !== 'tank')) && q.conf > 0.2 && q.age < 150), others = this.squads.filter(k => k !== s && k.veh && this.role[k.id] && this.role[k.id].x !== undefined).map(k => this.role[k.id]), plain = marks.map(q => q.id && this.fields[q.id]).filter(Boolean).map(a => a.arr); // plain: from where each of them can be seen
    const score = (c, x, y, way) => {
      let near = Infinity; for (const q of marks) near = Math.min(near, dist(q.x, q.y, x, y)); const d = dist(x, y, o.x, o.y);
      let v = way * 0.12 + Math.max(0, M.far[0] - near) * 0.9 + Math.max(0, near - 110) * 0.5 + Math.max(0, o.r + 12 - d) * 2 - seen[c] * 16 - Math.min(2.5, plain.reduce((n, a) => n + a[c], 0)) * 8 - g.hide[c] * 5 + (g.crossing(c) ? 8 : 0) - (g.wall(c, angleTo(x, y, marks[0].x, marks[0].y)) ? 6 : 0) + Math.max(0, d0 - 20 - dist(x, y, from.x, from.y)) * 0.25;
      for (const q of guns) { const a = q.id && this.fields[q.id]; if (a && dist(q.x, q.y, x, y) < (q.kind === 'at' ? this.reach : 200)) v += a.arr[c] * q.conf * 45; } return v + this.crowd(others, x, y, 14);
    };
    const fresh = guns.filter(q => !(q.id && this.fields[q.id])), lane = (x, y) => { const n = marks.filter(q => dist(q.x, q.y, x, y) < 200 && map.los(x, y, q.x, q.y) > 0.15).length; return (n ? -8 - Math.min(n, 3) * 5 : 10) + fresh.reduce((k, q) => k + (map.los(x, y, q.x, q.y) > 0.1 ? 40 * q.conf : 0), 0); };
    yield; spent += CELLS; const list = []; for (let c = 0; c < CELLS; c++) { if (f.cost[c] === Infinity || g.veh[c] < 0.5 || bar[c]) continue; const m = mids(c); if (dist(m.x, m.y, o.x, o.y) < 190) list.push({ c, v: score(c, m.x, m.y, f.cost[c]) }); }
    yield; spent += 700; list.sort((p, q) => p.v - q.v || p.c - q.c); let best = null;
    const past = c => { if (dist(s.x, s.y, shun.x, shun.y) < 20) return false; for (let k = c; k >= 0; k = f.prev[k]) { const m = mids(k); if (dist(m.x, m.y, shun.x, shun.y) < 18) return true; } return false; }; // past where it just had to back away
    for (const q of list.slice(0, 16)) { const m = mids(q.c), p = nearestOpen(map, m.x, m.y, 'veh', 8, wid) || m; q.v += lane(p.x, p.y) + (shun && past(q.c) ? 80 : 0); q.x = p.x; q.y = p.y; if (!best || q.v < best.v) best = q; }
    const going = r.x !== undefined && dist(s.x, s.y, r.x, r.y) > 13, here = going ? { x: r.x, y: r.y } : { x: s.x, y: s.y }, at = cellAt(here.x, here.y), shoots = !!s.v.targetId || (s.v.firingUntil || 0) > now - 4;
    const blind = lane(here.x, here.y), stay = !best || (o.owner === this.foe && !going) || dist(best.x, best.y, here.x, here.y) < 12 || best.v > score(at, here.x, here.y, going ? f.cost[at] : 0) + blind - (shoots ? 30 : blind < 0 ? 20 : now - (r.setAt ?? -99) < 20 ? 15 : 3), to = stay ? here : best; if (!stay) r.setAt = now; r.x = to.x; r.y = to.y;
    if (stay && !going && !shoots && this.level.suppress) { this.suppressAt(s, o, known.filter(q => q.err < 14 && !q.heard), r, o.owner === this.foe); if ((this.fireUntil[s.id] || 0) > now) return; }
    const face = this.front(r.x, r.y, marks[0]), end = { order: 'defend', x: r.x, y: r.y, facing: angleTo(r.x, r.y, face.x, face.y) };
    if (stay) this.give(s, [end], { tol: 10 }); else this.drive(s, f, best.c, end, f.cost[best.c] > 70 && this.danger[cellAt(s.x, s.y)] < 0.3 ? 'fast' : 'move');
  }
  // The reserve waits out of sight, then goes where the pressure is greatest.
  *runReserve(s, r, threat, now) {
    const os = this.b.objectives, main = os.find(o => o.id === r.obj) || os[0], mine = o => this.squads.filter(k => k !== s && this.role[k.id] && dist(k.x, k.y, o.x, o.y) < 40).reduce((n, k) => n + k.strength * (k.veh ? 1.6 : 0.8), 0);
    if (s.veh) { if (this.bites(s) && !s.sq.def.airDefence && !s.stuck && this.b.phase === 'live' && (yield* this.rescue(s, r, now))) return; }
    else if (this.b.phase === 'live' && s.n > 1 && !s.sq.dismounted && s.sq.type !== 'drone' && s.role !== 'sniper') {
      const bare = os.find(o => o.owner !== this.foe && this.state[o.id].his < s.n && !this.state[o.id].kept && !this.squads.some(k => k !== s && this.guards(k, o)) && this.safeWay(s, o)); if (bare) { this.role[s.id] = { job: 'post', obj: bare.id, kind: 'inner', order: 'defend' }; return; } // nobody is left there
      let hot = null, hs = 0.7; for (const o of os) if (o.owner !== this.foe) { const k = this.state[o.id], v = (threat[o.id] - mine(o)) * (this.fort && o.id !== this.fort ? 0.6 : 1) + (k.hot ? 0.5 : 0); if (v > hs) { hs = v; hot = o; } }
      if (hot && !(r.sent && now - r.sent < 30)) {
        r.sent = now; r.at = hot.id; const t = this.threatFrom(hot.x, hot.y), p = findCover(this.b.map, hot.x, hot.y, { radius: Math.max(9, hot.r + 2), threat: t, count: 1, taken: this.squads.map(k => ({ x: k.x, y: k.y })) })[0] || hot; r.x = p.x; r.y = p.y;
        this.march(s, this.routeTo(s, p.x, p.y), { order: 'defend', x: p.x, y: p.y, facing: angleTo(p.x, p.y, t.x, t.y) }); this.say(`${s.sq.name} is moving up to ${this.objName(hot)}.`, s.id); return;
      }
    }
    if (s.sq.dismounted && !r.crew) { r.crew = true; r.help = null; r.x = r.y = undefined; }
    if (r.x === undefined && main) { let p = (yield* this.reserveSpot(s, main)); if (s.veh) p = nearestOpen(this.b.map, p.x, p.y, 'veh', 10) || p; r.x = p.x; r.y = p.y; }
    if (r.x !== undefined && !((this.fireUntil[s.id] || 0) > now)) this.hold(s, r.x, r.y);
  }

  // ================================================================ mortars, snipers, machine guns
  *heavyWeapons() {
    if (!this.studied) return;
    const now = this.b.time, map = this.b.map;
    for (const s of this.squads) {
      if (!this.free(s)) continue; yield;
      if (s.role === 'mortar') { (yield* this.runMortar(s, now)); continue; }
      if (s.veh && this.precious(s)) { (yield* this.runStaff(s, now)); continue; }
      if ((this.fireUntil[s.id] || 0) > now) continue;
      const r = this.role[s.id], still = !(s.sq.order && (s.sq.order.type === 'move' || s.sq.order.type === 'fast' || s.sq.order.type === 'sneak'));
      // back to watching
      if (this.fireUntil[s.id] && still && s.sq.order && s.sq.order.type === 'fire' && r && r.x !== undefined) {
        this.fireUntil[s.id] = 0; this.hold(s, r.fx ?? r.x, r.fy ?? r.y); continue;
      }
      if (!still || (s.sq.ammo ?? 1) < 0.2 || (r && r.order === 'ambush')) continue;
      if (s.role === 'sniper') { // the most valuable man in sight
        let best = null, bs = 0;
        for (const f of this.foes) {
          if (!f.id || !f.visible || f.veh) continue; const d = dist(f.x, f.y, s.x, s.y); if (d > 230) continue;
          const v = ({ mg: 3, at: 3, sniper: 4, mortar: 3 }[f.kind] || 1) / (60 + d);
          if (v > bs && losTo(map, this.eye(s), f.x, f.y) > 0.2) { bs = v; best = f; }
        }
        if (best) { this.give(s, [{ order: 'fire', x: best.x, y: best.y, contactId: best.id }]); this.fireUntil[s.id] = now + 14; }
      } else if (r && (r.job === 'garrison' || r.kind === 'inner') && s.role === 'infantry' && this.level.suppress && (s.sq.ammo ?? 1) > 0.5 && !((this.nagAt[s.id] || 0) > now)) { // somebody next door who thinks we have not noticed
        const f = this.foes.filter(k => k.id && !k.visible && !k.heard && !k.veh && k.age < 40 && k.err < 10 && k.conf > 0.45 && dist(k.x, k.y, s.x, s.y) < 48 && dist(k.x, k.y, s.x, s.y) > 9).sort((p, q) => dist(p.x, p.y, s.x, s.y) - dist(q.x, q.y, s.x, s.y))[0], p = f && this.line(s, f.x, f.y, 5);
        if (p && !this.anybody.some(k => k !== s && dist(k.x, k.y, p.x, p.y) < 13)) { this.nagAt[s.id] = now + 28; this.fireUntil[s.id] = now + 8; this.give(s, [p.x === f.x && p.y === f.y ? { order: 'fire', x: f.x, y: f.y, contactId: f.id } : { order: 'fire', ...p }]); }
      } else if (s.role === 'mg' && this.level.suppress && (s.sq.ammo ?? 1) > 0.4) { // keep a recent target's head down after it ducks out of sight
        const slow = this.quiet > 60 && !((this.nagAt[s.id] || 0) > now); // nothing else to shoot at: now and then a burst at an old mark, so that nobody over there feels safe
        const f = this.foes.filter(k => k.id && !k.visible && !k.heard && k.age < (slow ? 200 : 14) && k.err < (slow ? 30 : 14) && k.conf > (slow ? 0.2 : 0.5) && !k.veh && dist(k.x, k.y, s.x, s.y) < 140 && k.kind !== 'unknown').sort((p, q) => THREAT[q.kind].w - THREAT[p.kind].w)[0];
        if (f && losTo(map, this.eye(s), f.x, f.y) > 0.1 && !this.anybody.some(k => k !== s && dist(k.x, k.y, f.x, f.y) < 14)) {
          this.give(s, [{ order: 'fire', x: f.x, y: f.y, contactId: f.id }]); this.fireUntil[s.id] = now + 9; if (slow) this.nagAt[s.id] = now + 40;
        }
      }
    }
  }
  // The command vehicle: close enough to steady most teams, behind a house or a wood, where nobody we know of can see it. Air defence follows an attack
  // further back still, but with a view: its gun reaches a long way.
  // Until something of theirs has been in the air, air defence is one more gun on wheels. From then on it is worth more behind the others.
  precious(s) { if (s.sq.def.stores) return true; this.sky = this.sky || (this.b.aircraft || []).some(a => a.side === this.foe); return !!s.sq.def.aura || (!!s.sq.def.airDefence && this.attacking && this.sky); }
  // A supply truck parks once and waits there: teams that run dry have to find it. It leaves for two reasons only. Somebody can hit it where it stands, and then
  // it goes far enough to be out of it. Or the fight has gone so far ahead that nobody walks back that way any more. Never a hop, never after every step of the others.
  *runTruck(s, now) {
    const r = this.role[s.id] = this.role[s.id] || { job: 'mortar' }, others = this.squads.filter(k => k !== s && k.usable && !k.sq.def.stores && k.role !== 'mortar'); if (!others.length || s.stuck) return;
    const v = this.b.vehicle(s.sq.vehicleId), still = !v || Math.abs(v.speed) < 0.5, off = r.x === undefined ? 0 : dist(r.x, r.y, s.x, s.y);
    if (r.x === undefined || (still && (off < 10 || now - r.set > 40))) { r.x = s.x; r.y = s.y; if (r.set === undefined) r.set = now - 60; } // where it stands is good enough, the last metres are not worth starting the engine for
    else if (now - r.set < 40) return; // on its way
    const here = cellAt(s.x, s.y), hot = this.danger[here] > 0.6 || (s.sq.contactUntil || 0) > now || this.foes.some(f => f.visible && !f.supply && dist(f.x, f.y, s.x, s.y) < 90 && this.b.map.los(s.x, s.y, f.x, f.y) > 0.1);
    const serves = s.sq.serving || Object.values(this.fills).some(f => f.truck === s.id), away = others.map(k => dist(k.x, k.y, s.x, s.y)).sort((p, q) => p - q)[others.length >> 1];
    const dry = others.some(k => !k.stuck && wants(this.b, k.sq) > 1.2), follow = !hot && !serves && now - r.set > 90 && now > 60 && away > (dry ? 110 : this.attacking ? 150 : Infinity); if (!(follow || (hot && now - r.set > 12))) return;
    const m = this.centre(others), home = this.homeSide(), l = dist(m.x, m.y, home.x, home.y) || 1, k = Math.min(1, 60 / l), at = follow ? { x: m.x + (home.x - m.x) * k, y: m.y + (home.y - m.y) * k } : s, g = this.ground;
    const near = Math.min(140, this.nearestFoe(s.x, s.y)), road = flood(g, s.x, s.y, { veh: true, danger: this.danger }), goals = this.b.objectives.filter(o => o.owner === this.foe || !this.attacking);
    const worth = (c, x, y) => { let seen = 0; for (const o of goals) seen = Math.max(seen, this.view[o.id][c]); return -this.danger[c] * 60 - seen * 16 + g.built[c] * 6 - Math.max(0, 100 - this.nearestFoe(x, y)) * 1.2 - Math.max(0, dist(x, y, m.x, m.y) - 90) * 0.4; };
    const p = yield* this.best((c, x, y) => {
      const hop = dist(x, y, s.x, s.y), foe = this.nearestFoe(x, y); if (g.veh[c] < 0.6 || road.cost[c] === Infinity || hop < (follow ? 45 : 28) || (follow ? dist(x, y, at.x, at.y) > 45 : hop > 130)) return -Infinity;
      if (follow ? foe < 100 || dist(x, y, home.x, home.y) > l - 20 : foe < near + 15) return -Infinity; // behind the others, and out of danger means further from him
      return worth(c, x, y) - (follow ? dist(x, y, at.x, at.y) * 0.6 : road.cost[c] * 0.25);
    }, null, false);
    if (!p || (hot && worth(cellAt(p.x, p.y), p.x, p.y) < worth(here, s.x, s.y) + 12)) { r.set = now; return; } // nowhere better: sit still and keep quiet
    const q = nearestOpen(this.b.map, p.x, p.y, 'veh', 10) || p; if (dist(q.x, q.y, s.x, s.y) < 24) { r.set = now; return; }
    r.x = q.x; r.y = q.y; r.set = now; const t = this.threatFrom(q.x, q.y); this.give(s, [...(hot ? [{ order: 'fast', x: q.x, y: q.y }] : []), { order: 'defend', x: q.x, y: q.y, facing: angleTo(q.x, q.y, t.x, t.y) }], { force: true });
    this.tell('truck', s, hot ? [`${s.sq.name} is in the line of fire and drives to a quieter place.`] : [`${s.sq.name} comes up behind us, so nobody has to walk that far.`]);
  }
  // Air defence has thin plates: never nearer to him than half of our men, and never without a team close by. Metres too far out, 0 is fine.
  behind() {
    const men = this.escorts, near = men.map(k => this.nearestFoe(k.x, k.y)).sort((p, q) => p - q), mid = near.length ? Math.min(near[near.length >> 1], 150) : 0;
    return (x, y) => { let mate = men.length ? Infinity : 0; for (const k of men) mate = Math.min(mate, dist(k.x, k.y, x, y)); return Math.max(0, mid - this.nearestFoe(x, y)) + Math.max(0, mate - 30); };
  }
  *runStaff(s, now) {
    if (s.sq.def.stores) { if (this.effort) this.effort.vehicles = this.effort.vehicles.filter(id => id !== s.id); yield* this.runTruck(s, now); return; }
    if (!this.role[s.id] || this.role[s.id].job !== 'mortar') { // taken out of whatever attack it was part of
      this.role[s.id] = { job: 'mortar' }; const e = this.effort, rest = ids => ids.filter(id => id !== s.id); if (e) { e.vehicles = rest(e.vehicles); for (const k of e.groups) k.ids = rest(k.ids); }
    }
    const r = this.role[s.id], others = this.squads.filter(k => k !== s && k.usable && k.role !== 'mortar'); if (!others.length || s.stuck) return; const flak = !!s.sq.def.airDefence; if (this.attacking && this.eyes && now < this.opening.engines) return; // no engines at the start line
    const m = this.centre(others), foe = this.enemySide(), d = dist(m.x, m.y, foe.x, foe.y) || 1, deep = flak ? 30 : 10, back = { x: m.x - (foe.x - m.x) / d * deep, y: m.y - (foe.y - m.y) / d * deep }, hot = this.danger[cellAt(s.x, s.y)] > 0.6;
    if (r.x === undefined || (now - (r.set || 0) > (hot && !r.hop ? 8 : 22) && (hot || dist(r.x, r.y, back.x, back.y) > 30))) {
      const g = this.ground, goals = this.b.objectives.filter(o => o.owner === this.foe || !this.attacking), out = flak ? this.behind() : null, p = (yield* this.best((c, x, y) => {
        const l = dist(x, y, back.x, back.y); if (l > 60 || g.veh[c] < 0.6 || (out && out(x, y) > 0)) return -Infinity; let seen = 0; for (const o of goals) seen = Math.max(seen, this.view[o.id][c]);
        return -l * (flak ? 0.5 : 0.8) - this.danger[c] * 40 + seen * (flak ? 12 : 16) + g.built[c] * 6 - others.filter(k => k.veh && dist(k.x, k.y, x, y) < 10).length * 14 - Math.max(0, (flak ? 85 : 75) - this.nearestFoe(x, y)) * 0.8;
      }, this.held, false));
      if (p) { const q = nearestOpen(this.b.map, p.x, p.y, 'veh', 10) || p; r.x = q.x; r.y = q.y; r.set = now; r.hop = false; }
    }
    if (r.x !== undefined) this.hold(s, r.x, r.y);
  }
  *runMortar(s, now) {
    const m = this.mortar[s.id] || (this.mortar[s.id] = { until: 0, rest: 0, done: {} }), r = this.role[s.id] || (this.role[s.id] = { job: 'mortar' });
    if (now < m.until) return;
    // Smoke for an assault comes first.
    const smoke = this.askSmoke;
    if (smoke && now < smoke.until && dist(smoke.x, smoke.y, s.x, s.y) > 32) {
      this.askSmoke = null; m.until = now + 12; this.give(s, [{ order: 'smoke', x: smoke.x, y: smoke.y }], { force: true }); return;
    }
    const tube = s.sq.soldierIds.map(id => this.b.soldier(id)).find(k => k && k.weapon && k.weapon.key === 'mortar' && (k.state === 'ok' || k.state === 'pinned'));
    if (now > m.rest && (s.sq.ammo ?? 1) > 0.05 && (!tube || tube.weapon.mag + tube.weapon.ammo > 0)) {
      let best = null, bs = 0.35; const e = this.effort, o = e && this.b.objectives.find(k => k.id === e.obj);
      for (const f of this.foes) {
        if (e && e.stage === 'assault' && dist(f.x, f.y, o.x, o.y) < o.r + 30) continue; // our own men are on their way there
        if (!f.id || f.conf < 0.32 || f.err > 24 || (f.heard && f.err > 16) || f.age > (this.quiet > 40 ? 150 : 60)) continue; // when nothing moves, an old mark is as good as a new one
        const d = dist(f.x, f.y, s.x, s.y); if (d < 48 || d > 250) continue;
        if (this.anybody.some(k => dist(k.x, k.y, f.x, f.y) < 17 + f.err * 0.5)) continue;
        const v = ({ mg: 2.2, mortar: 2.4, at: 1.6, sniper: 1.6, infantry: 1.1, unknown: 0.4, vehicle: 0.5, tank: 0.15, truck: 2.6 }[f.kind]) * (f.flak ? 3 : 1) * f.conf * clamp(f.count / 4, 0.7, 1.6) * (1 - f.err / 40) / (1 + (m.done[f.id] || 0) * 0.45);
        if (v > bs) { bs = v; best = f; }
      }
      if (best) {
        m.done[best.id] = (m.done[best.id] || 0) + 1; m.until = now + 13; m.rest = now + 13 + (this.level.think * 2);
        this.give(s, [{ order: 'fire', x: best.x, y: best.y, contactId: best.id }], { force: true }); return;
      }
    }
    if (this.waiting(now)) return;
    // Otherwise sit somewhere safe behind the others.
    const near = this.foes.some(f => f.conf > 0.4 && dist(f.x, f.y, s.x, s.y) < 48), goal = this.effort ? this.b.objectives.find(o => o.id === this.effort.obj) : this.b.objectives.find(o => o.id === this.mainObj) || this.b.objectives[0];
    if (goal && (r.x === undefined || (near && now - (r.set || 0) > 20) || dist(r.x, r.y, goal.x, goal.y) > 215)) {
      const home = this.homeSide(), g = this.ground, seen = this.view[goal.id], from = { x: s.x, y: s.y };
      const p = (yield* this.best((c, x, y) => {
        const d = dist(x, y, goal.x, goal.y); if (d < 52 || d > 200) return -Infinity;
        return g.hide[c] * 12 - seen[c] * 20 - this.danger[c] * 30 - dist(x, y, from.x, from.y) * 0.28 - dist(x, y, home.x, home.y) * 0.08 - (near ? Math.max(0, 70 - this.nearestFoe(x, y)) : 0);
      }));
      if (p) { r.x = p.x; r.y = p.y; r.set = now; }
    }
    if (r.x !== undefined) this.hold(s, r.x, r.y);
  }
  // Teams that run dry go to the trucks, two at a time and only from where it is quiet. What they were doing waits for them.
  *refill() {
    const b = this.b, now = b.time, trucks = this.squads.filter(s => s.usable && s.sq.stores && loaded(b, s.sq)); if (!trucks.length && !Object.keys(this.fills).length) return;
    for (const id in this.fills) {
      const f = this.fills[id], s = this.infoOf(id); if (s && s.usable && now < f.until && s.supp < 45 && trucks.some(t => t.id === f.truck) && (s.sq.filling > 0 || wants(b, s.sq))) { this.busy[id] = now + 9; continue; }
      delete this.fills[id]; this.busy[id] = 0; delete this.last[id]; // back to whatever his place is
    }
    const load = trucks.reduce((n, t) => n + t.sq.stores.left, 0), out = Object.keys(this.fills).length; if (out >= Math.min(2, load) || now < (this.fillAt || 0)) return;
    const assault = this.effort && (this.effort.stage === 'assault' || this.effort.stage === 'mass' || this.effort.stage === 'prep'), dry = this.squads.filter(s => !s.sq.stores && !s.stuck && this.free(s) && !this.fills[s.id] && s.supp < 20 && now - (s.sq.contactUntil || 0) > 5 && !(assault && (this.role[s.id] || {}).job === 'assault') && wants(b, s.sq) > 1.35 && this.weight(s.x, s.y, 40) < 1);
    const s = dry.sort((p, q) => wants(b, q.sq) - wants(b, p.sq) || (p.id < q.id ? -1 : 1))[0], t = s && trucks.filter(k => dist(k.x, k.y, s.x, s.y) < 190).sort((p, q) => dist(p.x, p.y, s.x, s.y) - dist(q.x, q.y, s.x, s.y))[0]; if (!t) return;
    const d = dist(s.x, s.y, t.x, t.y), a = angleTo(t.x, t.y, s.x, s.y), beside = Math.min(d, 9), at = nearestOpen(b.map, t.x + Math.cos(a) * beside, t.y + Math.sin(a) * beside, s.veh ? 'veh' : 'inf', 8) || t, face = this.enemySide(); yield;
    this.fills[s.id] = { truck: t.id, until: now + 45 + d }; this.busy[s.id] = now + 9; this.fillAt = now + 6; this.say(`${s.sq.name} is running dry and goes to the trucks.`, s.id);
    const end = { order: 'defend', x: at.x, y: at.y, facing: angleTo(at.x, at.y, face.x, face.y) }; if (d > 14) this.give(s, [...this.routeTo(s, at.x, at.y).slice(0, -1).map(p => ({ order: 'move', x: p.x, y: p.y })), end], { force: true });
  }
  nearestFoe(x, y) { let d = Infinity; for (const f of this.foes) if (f.conf > 0.3) d = Math.min(d, dist(f.x, f.y, x, y)); return d; }

  // ================================================================ artillery, smoke, drones
  // What is ready for one kind of call, in the form of Battle.battery().
  stock(kind) { const b = this.b, n = Math.floor((b.sides[this.side].support || 0) / 40); return b.battery ? b.battery(this.side, kind) : { ready: kind === 'rockets' || kind === 'gunship' ? 0 : Math.min(1, n), total: 1, missions: n, next: 0 }; }
  support() {
    const b = this.b, now = b.time, me = b.sides[this.side], first = this.opening.first && this.opening.goal; if (now < (first ? 17 : 20) || now < this.supportAt || !this.studied || this.part) return;
    const guns = this.stock('artillery'), pending = me.pendingSupport || [], call = (kind, x, y, all = false) => {
      if (!this.stock(kind).ready || pending.some(p => p.kind === kind && dist(p.x, p.y, x, y) < 40)) return false;
      const r = b.command(this.side, { type: 'support', kind, x: roundTo(clamp(x, 2, MAP_W - 2), 10), y: roundTo(clamp(y, 2, MAP_H - 2), 10), ...(all ? { all: true } : {}), by: 'ai' });
      this.supportAt = now + (r && r.ok ? (kind === 'artillery' && guns.ready > 1 && !all ? 8 : 14) : 6) / this.level.support; return !!(r && r.ok); // with a second battery loaded the next target does not have to wait
    };
    const safe = (x, y, r) => this.anybody.every(s => dist(s.x, s.y, x, y) > r && !(this.last[s.id] && now - this.last[s.id].t < 25 && dist(this.last[s.id].x, this.last[s.id].y, x, y) < r * 0.8));
    const e = this.effort, o = e && b.objectives.find(k => k.id === e.obj), shells = guns.ready > 0 && guns.missions > this.savings;
    if (this.salvo(o, call, safe) || this.helicopter(o, call)) return; const flak = this.flak; // nothing of ours flies into air defence we know of
    // Look before you leap.
    const eyes = !flak && this.level !== LEVELS.easy && this.stock('recon').ready > 0;
    if (first && !this.opening.seen && eyes) { this.opening.seen = true; if (this.targetsNear(first, 30).every(f => !f.visible) && call('recon', first.x, first.y)) return; }
    if (e && eyes && !e.looked && !(this.opening.seen && now < 60) && e.stage === 'move' && now > e.lookAt) {
      e.looked = true; if (this.targetsNear(o, 30).every(f => !f.visible) && call('recon', o.x, o.y)) return;
    }
    if (this.askSmoke && now < this.askSmoke.until && shells && !this.squads.some(s => s.role === 'mortar' && this.free(s)) && call('smoke', this.askSmoke.x, this.askSmoke.y)) {
      this.askSmoke = null; if (e && e.stage === 'prep') e.prepFor = Math.max(e.prepFor, now - e.at + SUPPORT.smoke.delay + 1); return;
    }
    // He sits still and we have only old marks: a drone finds him again, and the shells follow.
    const slow = this.quiet > Math.max(40, this.level.patience * 0.7);
    if (slow && eyes && !this.attacking && shells && now > this.peekAt && !this.foes.some(f => f.id && !f.heard && f.conf > 0.35 && f.err < 17)) {
      const f = this.foes.filter(k => k.id && !this.squads.some(s => dist(s.x, s.y, k.x, k.y) < 40)).sort((p, q) => q.conf * THREAT[q.kind].w - p.conf * THREAT[p.kind].w)[0]; if (f && call('recon', f.x, f.y)) { this.peekAt = now + 120; return; }
    }
    // Big shells on a believed strongpoint. Doubtful reports are not worth a load, but a convincing mistake is.
    let best = null, bs = 0; const eager = slow ? 1.5 : this.level.bold ? 1.3 : 1, going = e && e.stage === 'prep';
    for (const f of this.foes) {
      if (!f.id || f.conf < (slow ? 0.32 : 0.5) || f.err > (slow ? 20 : 17) || f.age > (slow ? 100 : 30) || f.heard || f.kind === 'unknown') continue;
      const near = this.foes.filter(k => k.id && k.conf > 0.35 && dist(k.x, k.y, f.x, f.y) < 17), men = near.reduce((n, k) => n + (k.veh ? 0 : k.count * k.conf), 0);
      if (now - this.known[f.id] < (men >= 8 ? 6 : 15)) continue; // a crowd in the open does not wait for us to be sure. For the rest: watch them for a while, shells are few
      let v = 0; for (const k of near) v += (THREAT[k.kind].w * 0.9 + clamp(k.count / 5, 0.3, 1.6) + (k.flak && this.wings ? 1.5 : 0) + (k.supply ? 1.6 : 0)) * k.conf; // his air defence first, when we have something that wants to fly. And his supply trucks: one of those burns for minutes
      if (!(slow || f.supply || (o ? dist(f.x, f.y, o.x, o.y) < o.r + 45 : b.objectives.some(k => dist(k.x, k.y, f.x, f.y) < k.r + 60)))) continue; // only where it helps the plan
      v *= 1.2 * eager; if (this.tries[e && e.obj]) v *= 1.3; if (going && dist(f.x, f.y, o.x, o.y) < o.r + 25) v *= 1.4;
      const at = this.aimAhead(f, safe); if (!at || this.strikes.some(k => now - k.t < 31 && dist(k.x, k.y, at.x, at.y) < 20)) continue;
      if (v > bs) { bs = v; best = { ...f, x: at.x, y: at.y }; }
    }
    const rich = Math.min(1.2, guns.missions * 0.14 + this.urgency * 0.4), shy = this.level.support < 0.5 ? 1.5 : 1; // what is left at the end was of no use to anybody
    // Just before the men go in, everything at once on the place itself, also when nobody has been seen there.
    if (going && !e.shelled && shells && guns.missions - guns.ready >= this.savings && shy === 1 && (!best || dist(best.x, best.y, o.x, o.y) > o.r + 20) && safe(o.x, o.y, 32)) { e.shelled = true; if (call('artillery', o.x, o.y, true)) { this.shelled(o); return; } }
    if (!best) return;
    const indoors = b.map.buildingAt(best.x, best.y) >= 0;
    if (!flak && this.stock('airstrike').ready && bs > 2.45 * shy && (indoors || best.kind === 'tank') && best.err < 9 && safe(best.x, best.y, 34) && call('airstrike', best.x, best.y)) {
      this.shelled(best); return;
    }
    const all = guns.ready > 1 && guns.missions - guns.ready >= this.savings && (going || bs > 3.6) && safe(best.x, best.y, 34);
    if (shells && bs > ((this.attacking ? 2.3 : 3.4) - rich * 0.5) * shy && !(best.kind === 'tank' && bs < 3) && call('artillery', best.x, best.y, all)) { if (all && e) e.shelled = true; this.shelled(best); }
  }
  get wings() { return !this.unable('gunship') || !this.unable('airstrike'); }
  // Rockets are for open ground: a crowd in the street or in the fields, well away from our own men.
  salvo(o, call, safe) {
    const b = this.b; if (this.unable('rockets')) return false; const R = SUPPORT.rockets.r; let best = null, bs = this.attacking ? 1.9 : 1.7;
    for (const f of this.foes) {
      if (!f.id || f.conf < 0.4 || f.err > 24 || f.age > 25 || f.heard) continue;
      const near = this.foes.filter(k => k.id && k.conf > 0.35 && !k.heard && dist(k.x, k.y, f.x, f.y) < R * 0.9); let x = 0, y = 0, v = 0;
      for (const k of near) { x += k.x / near.length; y += k.y / near.length; v += k.conf * (k.veh ? 0.12 : clamp(k.count / 5, 0.3, 1.6) * (b.map.buildingAt(k.x, k.y) >= 0 ? 0.25 : 1)); }
      if (o && dist(x, y, o.x, o.y) > o.r + 70) v *= 0.6; if (v > bs && safe(x, y, R + 14)) { bs = v; best = { x, y }; }
    }
    if (!best || !call('rockets', best.x, best.y)) return false; this.shelled(best); return true;
  }
  // Helicopters go where the armour is, or where a lot of men are out in the open near the place that matters. Not into air defence.
  helicopter(o, call) {
    const b = this.b; if (this.unable('gunship') || this.flak) return false; let best = null, bs = this.b.time < 120 ? 1.7 : 1.35;
    for (const f of this.foes) {
      if (!f.id || f.conf < 0.45 || f.err > 22 || f.age > 20 || f.heard) continue; let v = 0;
      for (const k of this.foes) if (k.id && !k.heard && k.conf > 0.35 && dist(k.x, k.y, f.x, f.y) < 40) v += k.conf * (k.kind === 'tank' ? 2.4 : k.veh ? 2 : clamp(k.count / 5, 0.3, 1.4) * (b.map.buildingAt(k.x, k.y) >= 0 ? 0.3 : 0.9));
      if (o ? dist(f.x, f.y, o.x, o.y) > o.r + 70 : !b.objectives.some(k => dist(k.x, k.y, f.x, f.y) < k.r + 70)) v *= 0.6; if (v > bs) { bs = v; best = f; }
    }
    if (!best || !call('gunship', best.x, best.y)) return false; this.say(`Helicopters to ${this.objName(best)}.`); return true;
  }
  // Before an attack, at the moment it begins. Nobody has seen anything yet, so he fires at what the map tells him: the houses and the hedges in front of
  // the first place from which he would shoot himself. Rockets cover the approach, the howitzers take the best hiding place.
  openFire() {
    on(this.b.map); const b = this.b, me = b.sides[this.side], L = this.level; if (!this.attacking || me.planned.length || !this.studied || !this.rng.chance(clamp(L.support, 0, 0.9))) return;
    const all = b.squadsOf(this.side), from = this.centre(all.map(q => ({ x: q.x, y: q.y }))), o = [...b.objectives].sort((p, q) => dist(p.x, p.y, from.x, from.y) - dist(q.x, q.y, from.x, from.y))[0]; if (!o) return;
    const clear = (x, y, r) => all.every(q => dist(q.x, q.y, x, y) > r), plan = (kind, x, y) => this.stock(kind).ready > 0 && b.command(this.side, { type: 'support', kind, x: roundTo(clamp(x, 2, MAP_W - 2), 10), y: roundTo(clamp(y, 2, MAP_H - 2), 10), by: 'ai' }).ok;
    const d = dist(o.x, o.y, from.x, from.y) || 1, front = { x: o.x + (from.x - o.x) / d * 14, y: o.y + (from.y - o.y) / d * 14 }; let fired = false;
    if (clear(front.x, front.y, SUPPORT.rockets.r + 22) && plan('rockets', front.x, front.y)) fired = true;
    // One battery on each of the best hiding places, and something kept for later.
    const spots = (this.guess || []).filter(p => dist(p.x, p.y, o.x, o.y) < o.r + 40 && clear(p.x, p.y, 60)).sort((p, q) => dist(p.x, p.y, front.x, front.y) - dist(q.x, q.y, front.x, front.y)), guns = this.stock('artillery'), hit = [];
    for (const p of spots) { if (hit.length >= Math.min(guns.ready, L.bold ? 3 : 2) || guns.missions - hit.length < 2) break; if (hit.some(q => dist(p.x, p.y, q.x, q.y) < 25) || !plan('artillery', p.x, p.y)) continue; hit.push(p); this.strikes.push({ x: p.x, y: p.y, t: 0 }); fired = true; }
    if (fired) { this.opening.hit = o; this.say(`Opening fire on ${this.objName(o)}, then we go.`); }
  }
  // Shells are a quarter of a minute under way. Men who are walking will be somewhere else by then: aim there, as far as our own people allow.
  aimAhead(f, safe) {
    const T = SUPPORT.artillery.delay + 3; for (const k of this.level.lead && Math.hypot(f.vx, f.vy) > 0.4 ? [0.85, 0.55, 0.25, 0] : [0]) {
      const x = clamp(f.x + f.vx * T * k, 4, MAP_W - 4), y = clamp(f.y + f.vy * T * k, 4, MAP_H - 4); if (safe(x, y, 30)) return { x, y };
    }
    return null;
  }
  // Nobody in range who could fire it, or fly it.
  unable(kind) { const b = this.b; return b.cannotCall ? !!b.cannotCall(this.side, kind) : kind === 'rockets' || kind === 'gunship'; }
  get flak() { return this.b.airThreat ? this.b.airThreat(this.side) : null; } // what we know of air defence that is waiting for our aircraft
  // The player has only stepped away for a moment. One load of shells stays for when he is back, unless we are losing without it.
  get savings() { return this.careful && this.guest && this.b.sides[this.side].forceMorale > 40 ? 1 : 0; }
  shelled(f) {
    this.strikes = this.strikes.filter(k => this.b.time - k.t < 31); this.strikes.push({ x: f.x, y: f.y, t: this.b.time });
    if (this.effort && this.effort.stage === 'prep') this.effort.prepFor = Math.max(this.effort.prepFor, this.b.time - this.effort.at + SUPPORT.artillery.delay + 6);
    this.say(`Calling fire on ${this.objName(f)}.`);
  }

  // ---------- anybody we forgot ----------
  // Before he has made up his mind nobody at the start line gets up to look for a better bush, unless he is shot at where he is.
  lying(s, now) { return this.attacking && this.opening.first && now < 40 && !s.veh && s.supp < 20 && s.sq.order.type === 'hold'; }
  // From here on everybody may shoot at what he sees, also when the player takes over before the attack has begun.
  rise() { if (!this.low) return; this.low = false; for (const q of this.b.squadsOf(this.side)) if (q.active) this.b.lieLow(q, false); }
  // The guns speak first, and everybody stays down behind the trees until they are done. Whoever is found out before that has nothing to wait for.
  waiting(now) { return this.attacking && this.opening.first && !this.guest && now < this.opening.step && this.squads.filter(s => s.supp > 25).length < 2; }
  idle() {
    const now = this.b.time;
    for (const s of this.squads) {
      if (!this.free(s) || s.key !== 'ready' || this.role[s.id] || (s.sq.order && (s.sq.order.type === 'defend' || s.sq.order.type === 'ambush'))) continue;
      if (this.last[s.id] && now - this.last[s.id].t < 10) continue;
      if (this.lying(s, now)) continue;
      if (s.veh) { if (!(this.attacking && this.opening.first && now < 40)) this.hold(s, s.x, s.y); continue; } // at the start line nobody touches the engines
      const p = findCover(this.b.map, s.x, s.y, { radius: 11, threat: this.threatFrom(s.x, s.y), count: 1 })[0]; if (p) this.hold(s, p.x, p.y);
    }
  }
}
