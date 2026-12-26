// The officer in defence: armour that comes out to help and keeps to its place, teams that stay, and counter-attacks that never leave another place open.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateMap } from '../src/tactical/mapgen.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { TICK } from '../src/core/constants.js';
import { RNG } from '../src/core/rng.js';
import { makeSquad } from '../src/world/roster.js';
import { createCommander } from '../src/tactical/ai.js';
import { Battle } from '../src/tactical/battle.js';
import { makeSpec } from '../tools/lab.mjs';

const D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), maps = new Map();
const mapOf = (kind, seed) => { const k = kind + seed; if (!maps.has(k)) maps.set(k, generateMap({ id: 'm', seed, kind, biome: 'temperate', attacker: 'red', entry: { blue: 'west', red: 'east' }, links: [{ edge: 'west' }, { edge: 'east' }], hour: 12 })); return maps.get(k); };
// Blue defends without shooting: teams walk in straight lines, reports and losses are put in by hand.
class Quiet {
  constructor(list, { kind = 'village', seed = 11, difficulty, side = 'blue' } = {}) {
    const foe = side === 'blue' ? 'red' : 'blue'; Object.assign(this, { map: mapOf(kind, seed), time: 0, tick: 0, phase: 'live', squads: [], soldiers: [], vehicles: [], drones: [], events: [], cmds: [], n: 0, side, foe });
    this.spec = { id: 'b', seed, attacker: foe, entry: { blue: 'west', red: 'east' }, difficulty }; this.rng = new RNG(seed); this.sign = side === 'blue' ? 1 : -1;
    this.objectives = this.map.objectives.map(o => ({ ...o, owner: side, progress: this.sign })); const S = () => ({ contacts: [], support: 0, pendingSupport: [], forceMorale: 90, delegated: true }); this.sides = { blue: S(), red: S() }; this.visible = { blue: new Set(), red: new Set() };
    list.forEach((t, i) => this.add(t, side === 'blue' ? 20 : 236, 45 + i * 11)); this.c = createCommander(this, side);
  }
  add(type, x, y) {
    const side = this.side, r = makeSquad(this.rng, side, type), def = UNIT_TYPES[type], id = 'q' + this.n++, sq = { id, roster: r, side, type, def, kind: def.kind, name: r.name, soldierIds: [], vehicleId: null, x, y, facing: 0, order: { type: 'hold', x, y }, queue: [], status: { key: 'ready', text: '' }, morale: 75, suppression: 0, ammo: 1, active: true };
    r.soldiers.forEach(m => { const s = { id: m.id, squadId: id, side, x, y, state: 'ok', smokes: def.smoke || 0, weapon: { key: 'carbine' }, crew: def.kind === 'vehicle', xp: 0.5 }; sq.soldierIds.push(s.id); this.soldiers.push(s); });
    if (def.kind === 'vehicle') { sq.vehicleId = 'v' + id; this.vehicles.push({ id: sq.vehicleId, squadId: id, side, type, x, y, heading: 0, turret: 0, speed: 0, hp: def.vehicle.hp, maxHp: def.vehicle.hp, state: 'ok' }); } this.squads.push(sq); return sq;
  }
  squad(id) { return this.squads.find(e => e.id === id) || null; } soldier(id) { return this.soldiers.find(e => e.id === id) || null; } vehicle(id) { return this.vehicles.find(e => e.id === id) || null; }
  squadsOf(side) { return this.squads.filter(s => s.side === side); } emit(e) { this.events.push(e); }
  foes(kind, x, y, count = 4) { const c = { id: 'c' + this.n++, side: this.side, kind, count, x, y, error: 3, confidence: 0.9, firstSeen: this.time, lastSeen: this.time, visible: false, heard: false }; this.sides[this.side].contacts.push(c); return c; }
  command(side, cmd) {
    this.cmds.push({ t: this.time, side, ...cmd }); if (cmd.type === 'order') for (const id of cmd.squadIds) { const s = this.squad(id), o = { type: cmd.order, x: cmd.x, y: cmd.y, contactId: cmd.contactId, facing: cmd.facing }; if (cmd.queue) s.queue.push(o); else { s.order = o; s.queue = []; } } return { ok: true };
  }
  put(s, x, y) { for (const id of s.soldierIds) Object.assign(this.soldier(id), { x, y }); if (s.vehicleId) Object.assign(this.vehicle(s.vehicleId), { x, y }); s.x = x; s.y = y; }
  hit(s, n) { for (const id of s.soldierIds.filter(k => this.soldier(k).state === 'ok').slice(0, n)) this.soldier(id).state = 'dead'; if (!s.soldierIds.some(k => this.soldier(k).state === 'ok')) s.active = false; }
  give(o, to) { o.owner = to; o.progress = (to === 'blue' ? 1 : -1); }
  run(seconds, each) {
    for (let i = 0; i < seconds / TICK; i++) {
      this.time = ++this.tick * TICK; for (const c of this.sides[this.side].contacts) if (!c.old) c.lastSeen = this.time; if (each) each(this); this.c.step(TICK);
      for (const s of this.squads) {
        if (!s.active) continue; const o = s.order, d = D(o, s), v = (s.vehicleId ? 6 : 2) * (o.type === 'fast' ? 1.8 : 1) * TICK, go = !['hold', 'fire', 'smoke'].includes(o.type) && d > 1;
        if (go) { const k = Math.min(1, v / d); this.put(s, s.x + (o.x - s.x) * k, s.y + (o.y - s.y) * k); } else if (s.queue.length) s.order = s.queue.shift(); else if (o.type === 'move' || o.type === 'fast') s.order = { type: 'hold', x: s.x, y: s.y }; s.status.key = go ? 'moving' : 'ready';
      }
    } return this;
  }
  get said() { return this.events.filter(e => e.t === 'radio').map(e => e.text); }
  orders(s, from = 0) { return this.cmds.filter(c => c.type === 'order' && c.squadIds[0] === s.id && c.t > from); }
  at(o, r = 8) { return this.squads.filter(s => s.active && !s.vehicleId && D(s, o) < o.r + r); }
}
const TEAMS = ['rifle', 'rifle', 'rifle', 'assault', 'mg', 'rifle', 'ifv', 'ifv'], front = b => [...b.objectives].sort((p, q) => q.x - p.x); // red comes from the east
const goodLine = text => assert.ok(!/undefined|null|NaN|[–—]/.test(text), text);

test('armour in the back drives out to a place in trouble, shoots from a distance, and goes home when it is over', () => {
  let came = 0, home = 0, n = 0;
  for (const [kind, seed] of [['village', 11], ['farmland', 5], ['airfield', 7]]) {
    const b = new Quiet(TEAMS, { kind, seed }); b.run(120); const [o] = front(b), cars = b.squads.filter(s => s.type === 'ifv'), from = cars.map(s => ({ x: s.x, y: s.y })), t0 = b.time; n++;
    const foe = [b.foes('infantry', Math.min(250, o.x + o.r + 18), o.y, 6), b.foes('infantry', Math.min(250, o.x + o.r + 22), o.y + 14, 6)]; for (const s of b.at(o)) { b.hit(s, 2); s.suppression = 70; } b.run(35);
    const out = cars.filter(s => (b.c.role[s.id] || {}).help === o.id); if (out.length) came++;
    for (const s of out) { assert.ok(D(s, o) > o.r, `${kind}: it does not drive into the place`); assert.ok(b.orders(s, t0).filter(k => k.order === 'defend').every(k => foe.every(f => D(k, f) > 28)), `${kind}: it keeps its distance`); }
    b.sides.blue.contacts.length = 0; for (const s of b.squads) s.suppression = 0; b.run(150); if (cars.every((s, i) => !(b.c.role[s.id] || {}).help && b.c.role[s.id].job === 'reserve')) home++; b.said.forEach(goodLine); assert.ok(from.length === 2);
  }
  assert.equal(came, n, `armour came out in ${came} of ${n}`); assert.equal(home, n, 'and went back');
});

test('a vehicle keeps to the place it was sent to, also when the reports jump about', () => {
  let n = 0, cars = 0, back = 0;
  for (const [kind, seed] of [['village', 11], ['farmland', 5], ['airfield', 7], ['village', 3]]) {
    const b = new Quiet(TEAMS, { kind, seed }); b.run(120); const [o, p] = front(b), help = new Map(), at = k => ({ x: Math.min(250, k.x + k.r + 20), y: k.y }), A = b.foes('infantry', at(o).x, at(o).y, 6), B = b.foes('infantry', at(p).x, at(p).y, 6);
    b.run(110, k => { const turn = Math.floor(k.time / 9) % 2; A.count = turn ? 8 : 2; B.count = turn ? 2 : 8; if (k.tick % 90 === 0) for (const s of k.at(turn ? o : p)) s.suppression = 70; else if (k.tick % 90 === 45) for (const s of k.squads) s.suppression = 0; for (const s of k.squads.filter(q => q.type === 'ifv')) { const h = (k.c.role[s.id] || {}).help, l = help.get(s.id) || []; if (h && l[l.length - 1] !== h) l.push(h); help.set(s.id, l); } });
    for (const l of help.values()) { cars++; n += Math.max(0, l.length - 1); back += l.filter((x, i) => i > 1 && x === l[i - 2]).length; }
  }
  assert.ok(n <= cars * 2 && back <= cars, `${n} changes by ${cars} vehicles in 110 s, ${back} times back again, while the reports changed 12 times`);
});

test('a team stays in its place while it is outnumbered, and men with their heads down are not gone', () => {
  const b = new Quiet(['rifle', 'rifle', 'rifle', 'assault', 'mg', 'rifle']); b.run(120); const [o] = front(b), s = b.at(o).find(k => b.c.role[k.id].obj === o.id && b.c.role[k.id].job === 'post' && k.type !== 'mg'); assert.ok(s, 'somebody holds it');
  for (let i = 0; i < 3; i++) b.foes('infantry', o.x + o.r + 30, o.y - 12 + i * 12, 6); s.suppression = 45; const t0 = b.time; b.run(20); for (const k of b.orders(s, t0)) if (k.order === 'defend') assert.ok(D(k, o) < o.r + 14, 'he does not send them away'); assert.ok(!b.said.some(t => /giving up/.test(t)));
});

test('a crew without its vehicle is not sent to hold a place', () => {
  const b = new Quiet(['rifle', 'rifle', 'rifle', 'ifv']); b.run(120); const [o] = front(b), car = b.squads.find(s => s.type === 'ifv'); for (const s of b.at(o, 14)) b.hit(s, 9); b.vehicle(car.vehicleId).state = 'destroyed'; car.dismounted = true; const t0 = b.time; b.run(60);
  assert.notEqual((b.c.role[car.id] || {}).job, 'post'); for (const k of b.orders(car, t0)) assert.ok(D(k, o) > o.r + 4, 'not into the empty place');
});

// A place is lost and the men who held it are gone. What happens next depends on who is seen where.
function lose(b) { b.run(130); const [o, ...rest] = front(b); for (const s of b.at(o, 14)) { b.hit(s, 9); } b.give(o, b.foe); return { o, rest }; }
test('no counter-attack while too many are on their way to another place, and he says why', () => {
  const b = new Quiet([...TEAMS, 'rifle', 'rifle']), { o, rest } = lose(b), next = rest[0], t0 = b.time; for (let i = 0; i < 4; i++) b.foes('infantry', next.x + next.r + 24, next.y - 18 + i * 12, 6); b.foes('infantry', o.x, o.y, 5);
  let went = false; b.run(100, k => { if (k.c.effort) went = true; }); assert.equal(went, false); assert.ok(b.said.some(t => /do not go back/.test(t)), b.said.join(' | ')); for (const k of rest) assert.ok(b.at(k, 14).length, 'somebody holds every other place'); assert.ok(b.time > t0); b.said.forEach(goodLine);
});
test('a counter-attack leaves a garrison in every other place, and is called off when one of them is really attacked', () => {
  const b = new Quiet([...TEAMS, 'rifle', 'rifle', 'assault', 'rifle', 'assault', 'rifle']), { o, rest } = lose(b); for (let i = 0; i < 60 && !b.c.effort; i++) b.run(1); const e = b.c.effort; assert.ok(e, 'he goes');
  const ids = new Set([...e.groups.flatMap(g => g.ids), ...e.base, ...e.reserve, ...e.vehicles]); for (const p of rest) assert.ok(b.squads.some(s => s.active && !s.vehicleId && !ids.has(s.id) && (b.c.role[s.id] || {}).obj === p.id && b.c.role[s.id].job === 'post'), `nobody is left for ${p.name}`);
  const bad = rest[0], far = b.foes('infantry', bad.x + bad.r + 14, bad.y, 3); b.run(8); assert.equal(b.c.effort, e, 'a few men near another place do not stop it'); far.count = 8;
  for (let i = 0; i < 4; i++) b.foes('infantry', bad.x + bad.r + 14, bad.y - 15 + i * 10, 8); for (const s of b.at(bad)) { b.hit(s, 2); s.suppression = 40; } b.run(26); assert.equal(b.c.effort, null); assert.ok(b.said.some(t => /Break it off/.test(t)), b.said.join(' | '));
});
test('when he holds nothing any more everybody goes at once', () => {
  const b = new Quiet(['rifle', 'rifle', 'assault', 'rifle', 'ifv']); b.run(120); for (const o of b.objectives) b.give(o, 'red'); const t0 = b.time; b.run(8, k => { for (const o of k.objectives) k.give(o, 'red'); });
  const e = b.c.effort; assert.ok(e && e.last, 'no waiting, no fire group'); const o = b.objectives.find(k => k.id === e.obj), going = b.squads.filter(s => b.orders(s, t0).some(k => D(k, o) < o.r + 14)); assert.ok(going.length >= 4, `${going.length} of 5 go`); assert.ok(b.said.some(t => /They have everything/.test(t)));
});

test('teams the player leads himself are left alone', () => {
  const b = new Battle(makeSpec({ kind: 'village', seed: 4, attacker: 'red', size: 'normal' })); b.command('blue', { type: 'delegate', on: false }); b.command('blue', { type: 'begin' }); const n = b.log.length; while (b.phase === 'live' && b.time < 200) { b.step(); b.drainEvents(); }
  assert.equal(b.log.slice(n).filter(l => l.side === 'blue' && l.cmd.type === 'order').length, 0);
});
