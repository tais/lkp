// The truth comes afterwards: records every battle in a few megabytes, plays it back, and finds the moments
// where what we believed and what was real were different things.
import { clamp, lerp, dist, angleDiff } from '../core/math.js';
import { TICK, BATTLE_TIME_LIMIT, other } from '../core/constants.js';
import { UNIT_TYPES, SUPPORT } from '../data/units.js';
import { WEAPONS } from '../data/weapons.js';
import { describePlace, atPlace, kindName } from './intel.js';

const STEP = 0.5;               // seconds between frames
const framesOf = b => Math.ceil(((b.timeLimit || BATTLE_TIME_LIMIT) + 60) / STEP); // a large field gets more time than a small one
const STATES = ['ok', 'pinned', 'panicked', 'broken', 'surrendered', 'down', 'dead', 'gone'];
const VSTATES = ['ok', 'immobile', 'abandoned', 'destroyed'];
const STANCES = ['stand', 'crouch', 'prone'];
const FLIGHT = ['in', 'on', 'out', 'falling'], AW = 4; // aircraft: who and what it is doing, x, y, heading and height
const packX = v => clamp(Math.round((v + 120) * 99), 0, 65534), openX = n => n / 99 - 120; // aircraft come from far outside the map, 540 m is as far as this goes
const KINDS = ['infantry', 'mg', 'sniper', 'at', 'mortar', 'vehicle', 'tank', 'unknown'];
const ARMS = Object.keys(WEAPONS); // a shot stores the place of its weapon in this list
const TAU = Math.PI * 2;

// Positions fit in 16 bits at less than a centimetre, with some room outside the map for arriving reinforcements. That reaches to 435 m: the largest
// field is 416 m wide, and a wider one needs a coarser step here.
const packP = v => clamp(Math.round((v + 16) * 145), 0, 65534), openP = n => n / 145 - 16;
const packA = a => Math.round((((a % TAU) + TAU) % TAU) / TAU * 256) & 255, openA = n => n / 256 * TAU;
const SW = 4, VW = 5, CW = 9, HW = 6; // numbers per soldier, vehicle, contact, shot

export class Recorder {
  constructor(battle) {
    this.battle = battle;
    this.frames = [];        // { t, s:Uint16Array soldiers, v:vehicles, c:contacts, h:shots since the previous frame }
    this.duration = 0; this.most = framesOf(battle);
    this.soldiers = []; this.vehicles = []; this.squads = []; this.aircraft = []; // who is who, by index
    this.contactIds = [];
    this.explosions = [];    // { t, x, y, r, kind }
    this.marks = [];         // { t, id, owner } objective changes, plus support and reinforcements
    this.owners = Object.fromEntries((battle.objectives || []).map(o => [o.id, o.owner])); // who held what when it began
    this.index = {};
    this.shots = [];
    this.hits = [];          // { t, x, y, fatal } where people were hit
    // The ground: the tiles as the battle began, and every change since as two numbers: time, tile index * 32 + new tile.
    const map = battle.map; this.ground = map && map.tiles ? map.tiles.slice() : null; this.changes = [];
    this.tiles = this.ground && this.ground.slice(); this.version = map ? map.version : 0;   // as of the last step, to find the next change
    this.lastEvent = null; this.lastCount = 0;
  }
  // Called every step; stores a frame twice a second.
  capture() {
    const b = this.battle; this.events(b); this.scars(b);
    const due = this.frames.length ? b.time >= this.frames[this.frames.length - 1].t + STEP - 1e-6 : true;
    const ended = b.phase === 'over' && !this.closed; if (ended) this.closed = true;
    if ((due || ended) && (this.frames.length < this.most || ended)) this.store(b);
    this.duration = this.frames[this.frames.length - 1].t;
  }
  // Picks up events without draining them: the main loop owns the queue and may empty it at any moment.
  events(b) {
    const q = Array.isArray(b.events) ? b.events : b._events || b.queue; if (!Array.isArray(q)) return;
    const from = this.lastCount && q[this.lastCount - 1] === this.lastEvent ? this.lastCount : 0;
    for (let i = from; i < q.length; i++) {
      const e = q[i], t = e.time ?? b.time;
      if (e.t === 'shot' || e.t === 'launch') {
        if (this.shots.length < 60 * HW) {
          this.shots.push(packP(e.x), packP(e.y), packP(e.tx), packP(e.ty), (Math.round(clamp(t, 0, 1600) * 20) << 1 | (e.side === 'red' ? 1 : 0)) & 65535, ARMS.indexOf(e.weapon) + 1);
        }
      }
      else if (e.t === 'explosion') { if (this.explosions.length < 6000) this.explosions.push({ t: Math.round(t * 100) / 100, x: Math.round(e.x * 10) / 10, y: Math.round(e.y * 10) / 10, r: e.r, kind: e.kind }); }
      else if (e.t === 'casualty') this.hits.push({ t: Math.round(t * 100) / 100, x: Math.round(e.x * 10) / 10, y: Math.round(e.y * 10) / 10, fatal: !!e.fatal });
      else if (e.t === 'objective') this.marks.push({ t, k: 'objective', id: e.id, owner: e.owner });
      else if (e.t === 'support') this.marks.push({ t, k: 'support', side: e.side, kind: e.kind, x: e.x, y: e.y, eta: e.eta });
      else if (e.t === 'air' && e.what === 'down') this.marks.push({ t, k: 'air', side: e.side, kind: e.kind, x: e.x, y: e.y });
      else if (e.t === 'reinforce') this.marks.push({ t, k: 'reinforce', side: e.side, count: e.count, edge: e.edge });
    }
    this.lastCount = q.length; this.lastEvent = q.length ? q[q.length - 1] : null;
  }
  // Tiles that changed in this step. Compared with a copy of our own, because the renderer empties map.dirty whenever it likes.
  scars(b) {
    if (!this.ground || b.map.version === this.version) return; this.version = b.map.version;
    const now = b.map.tiles, last = this.tiles, t = Math.round(b.time * 100) / 100;
    for (let i = 0; i < now.length; i++) if (now[i] !== last[i]) { last[i] = now[i]; this.changes.push(t, i * 32 + now[i]); }
  }
  who(table, e) {
    let i = this.index[e.id];
    if (i === undefined) { i = this.index[e.id] = table.length; table.push({ id: e.id, side: e.side, squadId: e.squadId ?? null, type: e.type }); }
    return i;
  }
  store(b) {
    const s = new Uint16Array(b.soldiers.length * SW); let k = 0;
    for (const m of b.soldiers) {
      s[k++] = this.who(this.soldiers, m); s[k++] = packP(m.x); s[k++] = packP(m.y);
      s[k++] = packA(m.facing || 0) | Math.max(0, STANCES.indexOf(m.stance)) << 8 | Math.max(0, STATES.indexOf(m.state)) << 10 | (m.crew ? 1 << 14 : 0);
    }
    const v = new Uint16Array(b.vehicles.length * VW); k = 0;
    for (const m of b.vehicles) {
      v[k++] = this.who(this.vehicles, m) | Math.max(0, VSTATES.indexOf(m.state)) << 12; v[k++] = packP(m.x); v[k++] = packP(m.y);
      v[k++] = packA(m.heading || 0) | packA(m.turret || 0) << 8; v[k++] = Math.round(clamp(m.hp / (m.maxHp || 1), 0, 1) * 1000);
    }
    const list = (b.sides && b.sides.blue && b.sides.blue.contacts) || [], c = new Uint16Array(list.length * CW); k = 0;
    for (const m of list) {
      let id = this.index[m.id]; if (id === undefined) { id = this.index[m.id] = this.contactIds.length; this.contactIds.push(m.id); }
      const truth = m._truth && m._truth.squadId ? b.squad(m._truth.squadId) : null, there = truth && truth.active;
      c[k++] = id; c[k++] = packP(m.x); c[k++] = packP(m.y); c[k++] = Math.round(clamp(m.error, 0, 200) * 100);
      c[k++] = Math.max(0, KINDS.indexOf(m.kind)) | (m.visible ? 8 : 0) | (m.heard ? 16 : 0) | clamp(Math.round(m.count), 0, 63) << 5;
      c[k++] = Math.round(clamp(m.confidence, 0, 1) * 1000); c[k++] = truth ? this.who(this.squads, truth) : 65535;
      c[k++] = there ? packP(truth.x) : 65535; c[k++] = there ? packP(truth.y) : 65535;
    }
    const f = { t: Math.round(b.time * 100) / 100, s, v, c, h: Uint16Array.from(this.shots) }, sky = b.aircraft || [];
    if (sky.length) {
      f.a = new Uint16Array(sky.length * AW); k = 0;
      for (const m of sky) {
        let i = this.index[m.id]; if (i === undefined) { i = this.index[m.id] = this.aircraft.length; this.aircraft.push({ id: m.id, side: m.side, kind: m.kind, squadId: m.squadId }); }
        f.a[k++] = i | Math.max(0, FLIGHT.indexOf(m.state)) << 12; f.a[k++] = packX(m.x); f.a[k++] = packX(m.y); f.a[k++] = packA(m.heading) | clamp(Math.round(m.z * 3), 0, 255) << 8;
      }
    }
    this.frames.push(f); this.shots.length = 0;
  }
  get bytes() { let n = 0; for (const f of this.frames) n += 200 + (f.s.length + f.v.length + f.c.length + f.h.length + (f.a ? f.a.length : 0)) * 2; return n + this.explosions.length * 60 + this.hits.length * 50 + this.changes.length * 8 + (this.ground ? this.ground.length * 2 : 0); }
}

function frameAt(rec, time) { // index of the last frame at or before `time`
  let a = 0, b = rec.frames.length - 1;
  while (a < b) { const m = (a + b + 1) >> 1; if (rec.frames[m].t <= time) a = m; else b = m - 1; }
  return a;
}
const mixA = (a, b, t) => a + angleDiff(a, b) * t;

// Everything on the field at `time`, smoothly between the stored frames.
export function sampleReplay(rec, time) {
  const out = { time, soldiers: [], vehicles: [], aircraft: [], contacts: [], shots: [], explosions: [], objectives: { ...(rec && rec.owners) } };
  if (!rec || !rec.frames.length) return out;
  time = out.time = clamp(time, 0, rec.duration);
  const i = frameAt(rec, time), A = rec.frames[i], B = rec.frames[Math.min(i + 1, rec.frames.length - 1)];
  const u = B.t > A.t ? clamp((time - A.t) / (B.t - A.t), 0, 1) : 0;
  for (let k = 0; k < A.s.length; k += SW) {
    const w = rec.soldiers[A.s[k]], bits = A.s[k + 3]; let x = openP(A.s[k + 1]), y = openP(A.s[k + 2]), facing = openA(bits & 255);
    if (B.s[k] === A.s[k] && k < B.s.length) {
      const x1 = openP(B.s[k + 1]), y1 = openP(B.s[k + 2]);
      if (Math.abs(x1 - x) + Math.abs(y1 - y) < 12) { x = lerp(x, x1, u); y = lerp(y, y1, u); }
      facing = mixA(facing, openA(B.s[k + 3] & 255), u);
    }
    out.soldiers.push({ id: w.id, squadId: w.squadId, side: w.side, x, y, facing, stance: STANCES[bits >> 8 & 3], state: STATES[bits >> 10 & 15], crew: !!(bits >> 14 & 1) });
  }
  for (let k = 0; k < A.v.length; k += VW) {
    const w = rec.vehicles[A.v[k] & 4095]; let x = openP(A.v[k + 1]), y = openP(A.v[k + 2]), heading = openA(A.v[k + 3] & 255), turret = openA(A.v[k + 3] >> 8);
    if (k < B.v.length && (B.v[k] & 4095) === (A.v[k] & 4095)) {
      const x1 = openP(B.v[k + 1]), y1 = openP(B.v[k + 2]); if (Math.abs(x1 - x) + Math.abs(y1 - y) < 20) { x = lerp(x, x1, u); y = lerp(y, y1, u); }
      heading = mixA(heading, openA(B.v[k + 3] & 255), u); turret = mixA(turret, openA(B.v[k + 3] >> 8), u);
    }
    out.vehicles.push({ id: w.id, squadId: w.squadId, side: w.side, type: w.type, x, y, heading, turret, state: VSTATES[A.v[k] >> 12], hp: A.v[k + 4] / 1000 });
  }
  for (let k = 0; A.a && k < A.a.length; k += AW) {
    const w = rec.aircraft[A.a[k] & 4095]; let x = openX(A.a[k + 1]), y = openX(A.a[k + 2]), heading = openA(A.a[k + 3] & 255), z = (A.a[k + 3] >> 8) / 3;
    for (let n = 0; B.a && n < B.a.length; n += AW) if ((B.a[n] & 4095) === (A.a[k] & 4095)) { x = lerp(x, openX(B.a[n + 1]), u); y = lerp(y, openX(B.a[n + 2]), u); z = lerp(z, (B.a[n + 3] >> 8) / 3, u); heading = mixA(heading, openA(B.a[n + 3] & 255), u); }
    out.aircraft.push({ ...w, x, y, z, heading, state: FLIGHT[A.a[k] >> 12] });
  }
  for (let k = 0; k < A.c.length; k += CW) {
    let x = openP(A.c[k + 1]), y = openP(A.c[k + 2]), j = -1; const bits = A.c[k + 4];
    for (let n = 0; n < B.c.length; n += CW) if (B.c[n] === A.c[k]) { j = n; break; }
    if (j >= 0) { const x1 = openP(B.c[j + 1]), y1 = openP(B.c[j + 2]); if (Math.abs(x1 - x) + Math.abs(y1 - y) < 10) { x = lerp(x, x1, u); y = lerp(y, y1, u); } }
    const squad = A.c[k + 6] === 65535 ? null : rec.squads[A.c[k + 6]], there = A.c[k + 7] !== 65535;
    // squadId, tx, ty: the truth behind the belief. squadId null = there never was anybody.
    out.contacts.push({ id: rec.contactIds[A.c[k]], side: 'blue', kind: KINDS[bits & 7], visible: !!(bits & 8), heard: !!(bits & 16), count: bits >> 5 & 63, x, y,
      error: A.c[k + 3] / 100, confidence: A.c[k + 5] / 1000, squadId: squad ? squad.id : null, tx: there ? openP(A.c[k + 7]) : null, ty: there ? openP(A.c[k + 8]) : null });
  }
  for (const f of A === B ? [A] : [A, B]) for (let k = 0; k < f.h.length; k += HW) {
    const age = time - (f.h[k + 4] >> 1) / 20; if (age < -0.001 || age > 0.16) continue;
    out.shots.push({ x: openP(f.h[k]), y: openP(f.h[k + 1]), tx: openP(f.h[k + 2]), ty: openP(f.h[k + 3]), side: f.h[k + 4] & 1 ? 'red' : 'blue', weapon: ARMS[f.h[k + 5] - 1] ?? null, age });
  }
  for (const e of rec.explosions) { const age = time - e.t; if (age >= 0 && age < 1.2) out.explosions.push({ x: e.x, y: e.y, r: e.r, kind: e.kind, age }); }
  for (const m of rec.marks) if (m.k === 'objective' && m.t <= time) out.objectives[m.id] = m.owner;
  return out;
}

// ---------- the ground, for the replay ----------
// How many tiles had changed by `time`. As long as this number stays the same, so does the ground.
export function changesBy(rec, time) {
  let a = 0, b = rec.changes.length / 2;
  while (a < b) { const m = (a + b) >> 1; if (rec.changes[m * 2] <= time + 1e-6) a = m + 1; else b = m; }
  return a;
}
// The tiles after the first `n` changes. Fills and returns `out`.
export function groundAfter(rec, n, out = new Uint8Array(rec.ground.length)) {
  out.set(rec.ground); for (let k = 0; k < n; k++) { const c = rec.changes[k * 2 + 1]; out[c >> 5] = c & 31; }
  return out;
}
// Every stretch a vehicle drove, in order of time: { t, type, x0, y0, x1, y1 }.
export function drives(rec) {
  const at = {}, out = [];
  for (const f of rec.frames) for (let k = 0; k < f.v.length; k += VW) {
    if (f.v[k] >> 12) continue; const i = f.v[k] & 4095, x = openP(f.v[k + 1]), y = openP(f.v[k + 2]), p = at[i];
    if (!p) { at[i] = { x, y }; continue; }
    const d = dist(p.x, p.y, x, y); if (d < 1.4) continue;
    if (d < 12) out.push({ t: f.t, type: rec.vehicles[i].type, x0: p.x, y0: p.y, x1: x, y1: y });
    p.x = x; p.y = y;
  }
  return out;
}

// ---------- looking things up in the recording ----------
const LIVE = new Set([0, 1, 2, 3]);
function squadThen(rec, squadId, time) { // where a squad really was
  if (!rec || !rec.frames.length) return null;
  const f = rec.frames[frameAt(rec, time)]; let n = 0, x = 0, y = 0;
  for (let k = 0; k < f.v.length; k += VW) {
    const w = rec.vehicles[f.v[k] & 4095]; if (w.squadId === squadId && f.v[k] >> 12 < 2) return { x: openP(f.v[k + 1]), y: openP(f.v[k + 2]), n: 1 };
  }
  for (let k = 0; k < f.s.length; k += SW) {
    const w = rec.soldiers[f.s[k]]; if (w.squadId !== squadId || !LIVE.has(f.s[k + 3] >> 10 & 15) || f.s[k + 3] >> 14 & 1) continue;
    n++; x += openP(f.s[k + 1]); y += openP(f.s[k + 2]);
  }
  return n ? { x: x / n, y: y / n, n } : null;
}
function movedSince(rec, squadId, then, loss) { // did they go anywhere between `then` and the moment they hit us?
  const now = squadThen(rec, squadId, loss.t) || { x: loss.fx, y: loss.fy }; return dist(then.x, then.y, now.x, now.y) > 10;
}
function nearestThen(rec, side, x, y, time) { // metres to the closest living man or vehicle of `side`
  if (!rec || !rec.frames.length) return null;
  const f = rec.frames[frameAt(rec, time)]; let best = Infinity;
  for (let k = 0; k < f.s.length; k += SW) {
    const w = rec.soldiers[f.s[k]];
    if (w.side === side && LIVE.has(f.s[k + 3] >> 10 & 15) && !(f.s[k + 3] >> 14 & 1)) best = Math.min(best, dist(x, y, openP(f.s[k + 1]), openP(f.s[k + 2])));
  }
  for (let k = 0; k < f.v.length; k += VW) {
    const w = rec.vehicles[f.v[k] & 4095]; if (w.side === side && f.v[k] >> 12 < 2) best = Math.min(best, dist(x, y, openP(f.v[k + 1]), openP(f.v[k + 2])));
  }
  return best;
}

// ---------- words ----------
const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const num = n => (n <= 10 ? NUM[n] : String(n));
const cap = s => s[0].toUpperCase() + s.slice(1);
const an = s => (/^[aeiou]/i.test(s) ? 'an ' : 'a ') + s;
const unitName = type => (type === 'crew' ? 'dismounted crew' : UNIT_TYPES[type] ? UNIT_TYPES[type].name : 'enemy team').toLowerCase();
const shortKind = { infantry: 'infantry', mg: 'machine gun', sniper: 'sniper', at: 'rocket team', mortar: 'mortar', vehicle: 'vehicle', tank: 'tank' };
// Only for losses without a known shooter.
const WEAPON_WORDS = { artillery: 'artillery', bomb: 'an air strike', mortar: 'mortar fire', vehicle: 'an exploding vehicle', rpg: 'a rocket', atgm: 'a missile', tankgun: 'a tank gun', autocannon: 'an autocannon', frag: 'a grenade', hmg: 'a heavy machine gun', aagun: 'an anti-aircraft gun', heli_cannon: 'a helicopter', heli_rocket: 'a helicopter', rocket_heavy: 'a rocket salvo' };
const people = n => (n === 1 ? 'one man' : `${num(n)} men`);
const believed = (kind, n, side) => (kind === 'infantry' ? people(n) : kind === 'unknown' ? 'movement' : an(kindName(kind, side)));
const metres = d => `${Math.max(5, Math.round(d / 5) * 5)} metres`;

// The moments worth talking about, 3 to 7, in order. Every sentence is built from the log and the recording.
export function debrief(battle, side = 'blue') {
  const rec = battle.recorder, log = (battle.intel && battle.intel.log) || [], enemy = other(side), found = [];
  const add = (weight, time, kind, title, detail, x, y, key) => found.push({ weight, time, kind, title, detail, x, y, key });
  const squad = id => (id ? battle.squad(id) : null), nameOf = id => { const s = squad(id); return s ? s.name : 'A drone'; };
  const where = (x, y) => describePlace(battle, x, y), typeOf = id => { const s = squad(id); return s ? s.type : null; };
  // Our teams go by their callsign. Nobody on our side ever learned the names of theirs.
  const whoIs = (id, type = typeOf(id)) => { const s = squad(id); return s && s.side === enemy ? an(unitName(type)) : nameOf(id); };
  const roleOf = id => { const t = typeOf(id); return t ? UNIT_TYPES[t].role : null; };
  const mine = log.filter(e => e.side === side), ourLoss = mine.filter(e => e.k === 'loss'), theirLoss = log.filter(e => e.side === enemy && e.k === 'loss');
  const news = mine.filter(e => e.k === 'new'), clears = mine.filter(e => e.k === 'clear' && e.said !== false); // only what we were told
  const gone = c => { const e = mine.find(x => x.c === c && (x.k === 'clear' || x.k === 'fade' || x.k === 'down')); return e || null; };

  // --- our losses, squad by squad, and what the map said about whoever did it ---
  const clusters = [], fate = fates(battle); // the list of names is made after the battle, when some of the wounded have died: count the same way
  for (const l of ourLoss) {
    const last = clusters.findLast(c => c.sq === l.sq);
    if (last && l.t - last.end < 35 && !!last.list[0].own === !!l.own) { last.list.push(l); last.end = l.t; } else clusters.push({ sq: l.sq, start: l.t, end: l.t, list: [l] });
  }
  for (const c of clusters) {
    const s = squad(c.sq); if (!s) continue;
    const first = c.list.find(l => l.by) || c.list[0], by = first.by, n = c.list.length, vehicle = c.list.some(l => l.veh);
    const cost = vehicle ? 6 : n, lostPlace = where(first.x, first.y), foe = by ? unitName(first.bt || typeOf(by)) : null, role = by ? first.br || roleOf(by) : null;
    const kills = c.list.filter(l => !l.veh && (fate[l.id] ? fate[l.id] === 'killed' : l.fatal)).length;
    const toll = vehicle ? `${s.name} ${c.list.some(l => l.left) ? 'had to leave' : 'lost'} its ${unitName(s.type)}` : n === 1 ? `${s.name} lost one man` : `${s.name} lost ${people(n)}`;
    const when = clock(first.t), base = { x: first.x, y: first.y };
    if (!by) {
      // Shells called in by either side leave no name behind, but the order for them is on record.
      const shell = first.w === 'artillery' || first.w === 'bomb' || first.w === 'rocket_heavy' ? supportNear(battle, first) : null;
      if (first.own || (shell && shell.side === side)) {
        add(11 + cost * 2, first.t, 'wrong', 'Hit by our own side', `${toll} ${atPlace(lostPlace)} at ${when}. It was ${first.own ? (first.own === c.sq ? (first.w === 'frag' ? 'one of their own grenades' : 'their own fire') : `fire from ${nameOf(first.own)}`) : `our own ${{ airstrike: 'air strike', rockets: 'rocket salvo' }[shell.kind] || 'artillery'}, ${shell.opening ? 'planned before the battle' : `called at ${clock(shell.t)}`}`}.`, base.x, base.y, 'own' + c.sq);
      }
      else if (shell) add(3 + cost * 1.8, first.t, 'loss', `${s.name} was shelled`, `${toll} ${atPlace(lostPlace)} at ${when}. ${shell.opening ? `It was ${{ rockets: 'a rocket salvo' }[shell.kind] || 'artillery'}, planned before the battle.` : `The enemy had called for ${{ airstrike: 'an air strike', rockets: 'a rocket salvo' }[shell.kind] || 'artillery'} at ${clock(shell.t)}.`}`, base.x, base.y, 'loss' + c.sq);
      else if (n >= 2 || vehicle) add(cost * 1.6, c.start, 'loss', vehicle ? `${s.name} was knocked out` : `${s.name} was hit hard`, `${toll} ${atPlace(lostPlace)} at ${when}${WEAPON_WORDS[first.w] ? `, to ${WEAPON_WORDS[first.w]}` : ''}.`, base.x, base.y, 'loss' + c.sq);
      continue;
    }
    const firePlace = where(first.fx, first.fy), thing = shortKind[role] && shortKind[role] !== 'infantry' ? shortKind[role] : foe, range = dist(first.x, first.y, first.fx, first.fy);
    // Somebody had told us that place was empty.
    const clear = clears.filter(e => e.t < first.t - 2 && first.t - e.t < 300 && dist(e.x, e.y, first.fx, first.fy) < 20).pop();
    if (clear) {
      const then = squadThen(rec, by, clear.t), was = then ? dist(then.x, then.y, clear.x, clear.y) : null;
      const story = was === null ? `${cap(an(foe))} opened fire from there.` : was < 18 ? `${cap(an(foe))} was there the whole time.` : movedSince(rec, by, then, first) ? `${cap(an(foe))} moved in afterwards.` : `${cap(an(foe))} was close by the whole time.`;
      add(9 + cost * 2.5, first.t, 'wrong', `${cap(clear.place)} was not empty`, `${nameOf(clear.by)} reported it clear at ${clock(clear.t)}. ${story} ${toll} at ${when}.`, first.fx, first.fy, 'clear' + clear.place);
      continue;
    }
    if (!first.c) {
      add(6 + cost * 2.2, first.t, 'missed', `Nobody had seen the ${thing}`,
        `${toll} ${atPlace(lostPlace)} at ${when}. The fire came from ${an(foe)} ${atPlace(firePlace)}, ${metres(range)} away. It was not on our map.`, first.fx, first.fy, 'missed' + by);
      continue;
    }
    const off = first.off, wrongKind = first.ck !== role && first.ck !== 'unknown' && role !== 'infantry';
    const mapPlace = where(first.cx, first.cy), shown = first.heard ? 'only a noise' : first.ck === 'unknown' ? 'an unknown contact' : first.ck === 'infantry' ? 'infantry' : an(kindName(first.ck, side));
    if (off > 19 && !first.vis) {
      // The report was good and he left, or it was wrong from the start: the recording knows.
      const old = first.age > 15, then = old ? squadThen(rec, by, first.t - first.age) : null, stale = !!then && dist(then.x, then.y, first.cx, first.cy) <= 19 && movedSince(rec, by, then, first);
      add(6 + cost * 2 + off * 0.08, first.t, stale ? 'stale' : 'wrong', stale ? `The ${thing} had moved` : `The ${thing} was somewhere else`,
        `Our map showed ${shown} ${atPlace(mapPlace)}${old ? `, last seen ${Math.round(first.age)} seconds earlier` : ''}. It was ${metres(off)} from there when ${toll} at ${when}.`, first.fx, first.fy, 'off' + by);
    } else if (wrongKind) {
      add(5 + cost * 2, first.t, 'wrong', `It was ${an(foe)}`, `Our map showed ${shown} ${atPlace(mapPlace)}. It was really ${an(foe)}. ${toll} to it at ${when}.`, first.fx, first.fy, 'kind' + by);
    } else if (n >= 2 || vehicle) {
      const span = c.end - c.start > 8 ? `between ${clock(c.start)} and ${clock(c.end)}` : `at ${when}`;
      add(1.5 + cost * 1.7, c.start, 'loss', vehicle ? `${s.name} was knocked out` : `${s.name} was hit hard`,
        `${toll} ${atPlace(lostPlace)} ${span}${kills && !vehicle ? `, ${kills === n ? 'all' : num(kills)} killed` : ''}. We knew about the ${foe} that did it.`, base.x, base.y, 'loss' + c.sq);
    }
  }

  // --- aircraft that came down ---
  for (const m of (rec && rec.marks) || []) {
    if (m.k !== 'air') continue; const own = m.side === side, what = m.kind === 'jet' ? 'aircraft' : 'helicopter', x = clamp(m.x, 0, battle.map.w), y = clamp(m.y, 0, battle.map.h);
    add(own ? 13 : 9, m.t, own ? 'loss' : 'turning', own ? `We lost ${m.kind === 'jet' ? 'an aircraft' : 'the helicopter'}` : `Their ${what} was shot down`, `It was hit at ${clock(m.t)}, ${atPlace(where(x, y))}. ${own ? (m.kind === 'jet' ? 'The bomb never fell.' : 'It will not come back in this campaign.') : 'Our air defence did its job.'}`, x, y, 'air' + m.t);
  }

  // --- support that fell on nobody, and why we called it ---
  for (const cmd of strikesOf(battle)) {
    if (cmd.side !== side) continue;
    const asked = cmd.t, hit = asked + cmd.delay + 1, what = SUPPORT[cmd.kind].name; if (rec && hit > rec.duration) continue;
    const gap = nearestThen(rec, enemy, cmd.x, cmd.y, hit); if (gap === null || gap < (cmd.kind === 'rockets' ? SUPPORT.rockets.r + 5 : 24)) continue;
    const reason = news.filter(k => k.t <= asked && asked - k.t < 200 && dist(k.x, k.y, cmd.x, cmd.y) < 26 && !(gone(k.c) && gone(k.c).t < asked)).pop();
    const ghost = reason && reason.ts === null && !reason.heard && !mine.some(k => k.k === 'real' && k.c === reason.c && k.t < hit);
    const place = where(cmd.x, cmd.y), far = Number.isFinite(gap) ? `The nearest enemy was ${metres(gap)} away.` : 'No enemy was left on the field.';
    if (ghost) {
      add(15, hit, 'ghost', `${what} on an empty spot`, `${nameOf(reason.by)} reported ${believed(reason.kind, reason.n, side)} ${atPlace(place)} at ${clock(reason.t)}. There was never anybody there. ${what} hit it at ${clock(hit)}.`, cmd.x, cmd.y, 'ghost' + reason.c);
    }
    else if (reason) add(10, hit, 'stale', `The ${{ airstrike: 'bomb', rockets: 'rockets' }[cmd.kind] || 'shells'} came too late`, `${what} landed ${atPlace(place)} at ${clock(hit)}, on a report from ${clock(reason.t)}. ${far}`, cmd.x, cmd.y, 'late' + hit);
    else add(cmd.opening ? 4 : 6, hit, 'wrong', `${cmd.opening ? 'Opening fire' : what} hit nobody`, `It landed ${atPlace(place)} at ${clock(hit)}. ${far}`, cmd.x, cmd.y, 'late' + hit);
  }

  // --- enemies that did not exist ---
  for (const g of news) {
    if (g.ts !== null || g.heard) continue;
    const real = mine.find(k => k.k === 'real' && k.c === g.c); if (real && real.t - g.t < 20) continue;
    const place = where(g.x, g.y), end = gone(g.c), orders = (battle.log || []).filter(e => e.side === side && e.cmd && e.cmd.type === 'order' && e.cmd.contactId === g.c);
    const shooters = [...new Set(orders.flatMap(e => e.cmd.squadIds || []))].map(nameOf), what = believed(g.kind, g.n, side), title = g.kind === 'tank' ? 'The tank that never was' : `Nobody was ${atPlace(place)}`;
    const tail = end && end.k === 'clear' ? `${nameOf(end.by)} looked at ${clock(end.t)} and found nothing.` : `It stayed on our map for ${Math.round((end ? end.t : (rec ? rec.duration : battle.time)) - g.t)} seconds.`;
    const act = shooters.length ? ` ${shooters.length > 2 ? cap(num(shooters.length)) + ' squads' : shooters.join(' and ')} ${shooters.length > 1 ? 'were' : 'was'} ordered to fire at it.` : '';
    add(4.5 + Math.min(shooters.length, 3) * 2.5 + (g.kind === 'tank' ? 2 : 0), g.t, 'ghost', title, `${nameOf(g.by)} reported ${what} ${atPlace(place)} at ${clock(g.t)}. No enemy was there.${act || ' ' + tail}`, g.x, g.y, 'ghost' + g.c);
  }

  // --- reports that were badly wrong ---
  for (const r of news) {
    if (!r.ts || r.heard) continue;
    const fix = mine.find(k => k.k === 'fix' && k.c === r.c && k.t > r.t), truth = unitName(r.tt), place = where(r.x, r.y);
    const later = fix ? `It was corrected at ${clock(fix.t)}.` : 'Nobody corrected it.';
    if (r.kind === 'tank' && r.tk !== 'tank') {
      add(7, r.t, 'wrong', 'It was never a tank', `${nameOf(r.by)} reported a tank ${atPlace(place)} at ${clock(r.t)}. It was ${an(truth)}. ${later}`, r.x, r.y, 'id' + r.ts);
    }
    else if (r.tk === 'tank' && r.kind === 'vehicle') add(6, r.t, 'wrong', 'More than a vehicle', `${nameOf(r.by)} reported a vehicle ${atPlace(place)} at ${clock(r.t)}. It was a main battle tank. ${later}`, r.x, r.y, 'id' + r.ts);
    else if (r.tk !== 'vehicle' && r.tk !== 'tank' && r.kind === 'infantry' && r.n >= r.tn * 2 && r.n - r.tn >= 3 && r.tn > 0) add(3 + (r.n - r.tn) * 0.4, r.t, 'wrong', `Fewer men than reported`, `${nameOf(r.by)} counted ${people(r.n)} ${atPlace(place)} at ${clock(r.t)}. There ${r.tn === 1 ? 'was one' : 'were ' + num(r.tn)}.`, r.x, r.y, 'num' + r.ts);
  }

  // --- enemies we never knew about ---
  for (const s of battle.squads) {
    if (s.side !== enemy || (battle.intel.reported && battle.intel.reported[side][s.id] !== undefined) || mine.some(k => k.ts === s.id && (k.k === 'new' || k.k === 'fix' || k.k === 'real'))) {
      continue;
    }
    const harm = ourLoss.filter(l => l.by === s.id).length; let closest = Infinity, at = null;
    if (rec) for (let t = 5; t <= rec.duration; t += 10) { const p = squadThen(rec, s.id, t); if (!p) continue; const d = nearestThen(rec, side, p.x, p.y, t); if (d !== null && d < closest) { closest = d; at = { t, ...p }; } }
    if (!at || (closest > 110 && !harm)) continue;
    const type = unitName(s.type);
    add(3 + harm * 3 + (closest < 40 ? 2 : 0), at.t, 'missed', `Never reported: ${an(type)}`,
      `At ${clock(at.t)} it was ${atPlace(where(at.x, at.y))}, ${metres(closest)} from our nearest man. No squad ever put it on the map.${harm ? ` It caused ${harm === 1 ? 'one' : num(harm)} of our losses.` : ''}`, at.x, at.y, 'missed' + s.id);
  }

  turningPoint(battle, side, ourLoss, theirLoss, rec, add, { whoIs, nameOf, where, typeOf });
  const picked = choose(found);
  if (picked.length < 3) fillers(battle, side, news, ourLoss, theirLoss, rec, picked, { nameOf, where, fate });
  picked.sort((a, b) => a.time - b.time);
  return picked.map(({ time, title, detail, x, y, kind }) => ({ time, title, detail, x, y, kind }));
}

// What became of everybody who was hit, as the final roster has it: soldierId -> 'killed' | 'wounded' | 'captured'. Empty without a result.
function fates(battle) {
  const out = {}, res = battle.result, after = {}; if (!res || !res.survivors) return out;
  for (const list of [res.survivors, res.lost]) for (const side in list || {}) for (const sq of list[side]) for (const m of sq.soldiers) after[m.id] = m;
  for (const s of battle.soldiers) {
    const m = after[s.rosterId || s.id]; if (!m) continue;
    if (m.captured || (s.state === 'surrendered' && res.winner !== s.side)) out[s.id] = 'captured'; else if (s.state === 'dead' || m.status === 'dead') out[s.id] = 'killed'; else if (s.state === 'down') out[s.id] = 'wounded';
  }
  return out;
}
// Everything big that was really fired. Opening fire that was taken off the plan again does not count.
function strikesOf(battle) {
  const out = [], plan = { blue: [], red: [] }; let begun = false;
  for (const { side, cmd: c, tick } of battle.log || []) {
    if (!c) continue; if (tick > 0) begun = true;
    if (c.type === 'unplan') plan[side].splice(c.index, 1);
    else if (c.type === 'begin') { begun = true; for (const s of ['blue', 'red']) plan[s].forEach((p, i) => out.push({ ...p, delay: 3.6 + i * 1.1, opening: true })); }
    else if (c.type === 'support') { const e = { side, kind: c.kind, x: c.x, y: c.y, t: tick * TICK, delay: SUPPORT[c.kind].delay }; if (begun) out.push(e); else plan[side].push(e); }
  }
  return out.filter(e => e.kind === 'artillery' || e.kind === 'airstrike' || e.kind === 'rockets');
}
function supportNear(battle, loss) {
  for (const c of strikesOf(battle)) {
    const late = loss.t - c.t - c.delay; if (late > -7 && late < 25 && dist(c.x, c.y, loss.x, loss.y) < (c.kind === 'rockets' ? 60 : 45)) return c;
  }
  return null;
}

// The kill after which things went one way, plus the objectives that changed hands.
function turningPoint(battle, side, ours, theirs, rec, add, { whoIs, nameOf, where, typeOf }) {
  const res = battle.result, won = res ? res.winner === side : null, all = [...ours.map(l => ({ ...l, we: true })), ...theirs.map(l => ({ ...l, we: false }))].sort((a, b) => a.t - b.t);
  const caps = ((rec && rec.marks) || []).filter(m => m.k === 'objective' && m.owner), objName = id => {
    const o = (battle.objectives || []).find(k => k.id === id); return o ? (/^(the|a) /i.test(o.name) ? o.name : o.name) : 'an objective';
  };
  const objAt = id => (battle.objectives || []).find(k => k.id === id) || { x: 128, y: 96 };
  let best = null;
  if (won !== null) for (const l of all) {
    if (l.we === won || !l.by) continue; // the winner made this kill
    const after = all.filter(k => k.t > l.t && k.t <= l.t + 90), good = after.filter(k => k.we !== won).length, bad = after.filter(k => k.we === won).length;
    const cap2 = caps.find(m => m.t > l.t && m.t < l.t + 120 && m.owner === (won ? side : other(side))), role = UNIT_TYPES[typeOf(l.sq)] ? UNIT_TYPES[typeOf(l.sq)].role : 'infantry';
    const score = (l.veh ? 5 : role === 'mg' || role === 'at' || role === 'sniper' ? 2 : 0) + good - bad * 0.8 + (cap2 ? 4 : 0);
    if (!best || score > best.score) best = { l, score, good, bad, cap2 };
  }
  if (best && best.score >= 4 && (best.good >= 3 || best.l.veh || best.cap2)) {
    const { l, good, bad, cap2 } = best, type = unitName(typeOf(l.sq)), place = where(l.x, l.y), us = l.we ? 'our side' : 'the enemy';
    const act = l.veh ? `${whoIs(l.by, l.bt)} knocked out ${l.we ? `${nameOf(l.sq)}, ${an(type)},` : an(type)} ${atPlace(place)}` : `${whoIs(l.by, l.bt)} hit a man of ${l.we ? nameOf(l.sq) : an(type)} ${atPlace(place)}`;
    const next = good > 0 ? ` In the next minute and a half ${us} lost ${people(good)}${bad ? `, against ${num(bad)}` : ''}.` : '';
    const cp = cap2 ? ` ${cap(objName(cap2.id))} fell at ${clock(cap2.t)}.` : '';
    add(8 + best.score * 0.5, l.t, 'turning', l.veh ? 'The shot that turned it' : 'Where it turned', `At ${clock(l.t)} ${act}.${next}${cp}`, l.x, l.y, 'turn');
  }
  const last = caps[caps.length - 1];
  for (const m of caps) {
    const o = objAt(m.id), we = m.owner === side, near = squadNearest(rec, m.owner, o.x, o.y, m.t);
    add(m === last ? 5 : 2.6, m.t, 'turning', we ? `We took ${objName(m.id)}` : `We lost ${objName(m.id)}`, `${cap(objName(m.id))} changed hands at ${clock(m.t)}.${near ? ` ${cap(whoIs(near.id))} was ${we ? '' : 'the enemy team '}closest, ${metres(near.d)} from the middle.` : ''}`, o.x, o.y, 'obj' + m.id + Math.round(m.t));
  }
}
function squadNearest(rec, side, x, y, time) {
  if (!rec || !rec.frames.length) return null;
  const f = rec.frames[frameAt(rec, time)]; let best = null, bd = 40;
  for (let k = 0; k < f.s.length; k += SW) {
    const w = rec.soldiers[f.s[k]]; if (w.side !== side || !LIVE.has(f.s[k + 3] >> 10 & 15) || f.s[k + 3] >> 14 & 1) continue;
    const d = dist(x, y, openP(f.s[k + 1]), openP(f.s[k + 2])); if (d < bd) { bd = d; best = { id: w.squadId, d }; }
  }
  return best;
}

// The strongest stories, without telling the same one twice.
function choose(found) {
  found.sort((a, b) => b.weight - a.weight || a.time - b.time);
  const out = [], keys = new Set(), perKind = {};
  for (const m of found) {
    if (out.length >= 7 || (out.length >= 4 && m.weight < 4)) break;
    if (keys.has(m.key) || (perKind[m.kind] || 0) >= (m.kind === 'loss' || m.kind === 'turning' ? 2 : 3)) continue;
    if (out.some(o => o.title === m.title || (Math.abs(o.time - m.time) < 6 && dist(o.x, o.y, m.x, m.y) < 15))) continue;
    out.push(m); keys.add(m.key); perKind[m.kind] = (perKind[m.kind] || 0) + 1;
  }
  return out;
}

// Quiet battles still get an honest short story.
function fillers(battle, side, news, ours, theirs, rec, picked, { nameOf, where, fate }) {
  const put = m => {
    if (picked.length < 3 && !picked.some(p => p.title === m.title || (m.kind !== 'turning' && Math.abs(p.time - m.time) < 3 && dist(p.x, p.y, m.x, m.y) < 120))) {
      picked.push(m);
    }
  };
  const first = news.find(n => n.ts && !n.heard);
  if (first) {
    put({ time: first.t, kind: 'contact', title: 'First contact', detail: `${nameOf(first.by)} reported ${believed(first.kind, first.n, side)} ${atPlace(where(first.x, first.y))} at ${clock(first.t)}. It was ${an(unitName(first.tt))}${first.tn && first.tk !== 'vehicle' && first.tk !== 'tank' ? ` with ${people(first.tn)}` : ''}.`, x: first.x, y: first.y });
  }
  const l = ours[0];
  if (l) {
    put({ time: l.t, kind: 'loss', title: 'The first loss', detail: `${nameOf(l.sq)} lost ${l.veh ? 'its vehicle' : 'one man'} ${atPlace(where(l.x, l.y))} at ${clock(l.t)}.`, x: l.x, y: l.y });
  }
  const k = theirs[0];
  if (k) {
    put({ time: k.t, kind: 'turning', title: 'First blood', detail: `The enemy lost ${k.veh ? 'a vehicle' : 'a man'} ${atPlace(where(k.x, k.y))} at ${clock(k.t)}${k.by ? `, to ${nameOf(k.by)}` : ''}.`, x: k.x, y: k.y });
  }
  const end = rec ? rec.duration : battle.time, res = battle.result, o = (battle.objectives || [])[0] || { x: 128, y: 96 };
  if (res) {
    const toll = n => (n ? people(n) : 'nobody'), men = (who, list) => battle.soldiers.filter(s => s.side === who && fate[s.id]).length || list.filter(l => !l.veh).length;
    const we = res.winner === side, why = { objectives: `${we ? 'We' : 'The enemy'} held every objective.`, collapse: `${we ? 'The enemy' : 'Our side'} broke and stopped fighting.`, withdraw: `${we ? 'The enemy' : 'Our side'} pulled out.`, time: `Time ran out and ${we ? 'we' : 'the enemy'} kept the ground.`, destroyed: `${we ? 'The enemy' : 'Our side'} had nobody left to fight with.` }[res.reason];
    put({ time: end, kind: 'turning', title: we ? 'How it was won' : 'How it was lost', detail: `${why || (we ? 'We kept the ground.' : 'The enemy kept the ground.')} Losses: ${toll(men(side, ours))} on our side, ${toll(men(other(side), theirs))} on theirs.`, x: o.x, y: o.y });
  }
  const fought = ours.length + theirs.length;
  if (!fought) {
    put({ time: Math.min(end, 1), kind: 'turning', title: 'Not a shot found its mark', detail: `The battle lasted ${clock(end)} and nobody was hit on either side.`, x: o.x, y: o.y });
  }
  if (!news.length) put({ time: end / 2, kind: 'missed', title: 'An empty map', detail: 'None of our squads reported a single enemy.', x: o.x, y: o.y });
  put({ time: end, kind: 'turning', title: 'The end', detail: `The battle ended after ${clock(end)}.`, x: o.x, y: o.y });
}
