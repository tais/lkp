import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleMap } from '../src/tactical/map.js';
import { T } from '../src/data/tiles.js';
import { UNIT_TYPES, SUPPORT } from '../src/data/units.js';
import { RNG } from '../src/core/rng.js';
import { makeSquad } from '../src/world/roster.js';
import { initIntel, stepIntel, noteSound, spotChance, describePlace, atPlace, reportQuality, daylight } from '../src/tactical/intel.js';
import { Recorder, sampleReplay, debrief } from '../src/tactical/replay.js';

// A field with a church, a wood and a road, and just enough of a battle to look around in.
function field() {
  const m = new BattleMap(); m.kind = 'village';
  for (let x = 0; x < 256; x++) for (let y = 95; y < 100; y++) m.set(x, y, T.ROAD);
  building(m, 120, 60, 16, 12, 'the church'); building(m, 60, 130, 10, 8, null);
  for (let x = 180; x < 200; x++) for (let y = 40; y < 70; y++) m.set(x, y, T.TREE);
  m.exits = [{ edge: 'west', pos: 97, width: 5 }, { edge: 'east', pos: 97, width: 5 }];
  m.zones = { west: { x: 0, y: 40, w: 30, h: 110 }, east: { x: 226, y: 40, w: 30, h: 110 } };
  m.objectives = [{ id: 'o1', name: 'the church', x: 128, y: 66, r: 12 }, { id: 'o2', name: 'the crossroads', x: 200, y: 97, r: 12 }];
  return m;
}
function building(m, x, y, w, h, name) {
  const id = m.buildings.length; m.buildings.push({ id, x, y, w, h, name, floors: 1, roof: 1 });
  for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) { const edge = !i || !j || i === w - 1 || j === h - 1; m.set(x + i, y + j, edge ? T.WALL : T.FLOOR); m.building[m.idx(x + i, y + j)] = id; }
}
class FakeBattle {
  constructor({ map = field(), hour = 12, seed = 7 } = {}) {
    Object.assign(this, { map, seed, time: 0, tick: 0, phase: 'live', squads: [], soldiers: [], vehicles: [], projectiles: [], drones: [], events: [], log: [], result: null });
    this.spec = { id: 'b1', seed, hour, attacker: 'blue', entry: { blue: 'west', red: 'east' } }; this.rng = new RNG(seed); this.make = new RNG(seed + 1);
    this.objectives = map.objectives.map(o => ({ ...o, owner: null, progress: 0 }));
    this.sides = { blue: { contacts: [], support: 50, pendingSupport: [], forceMorale: 100 }, red: { contacts: [], support: 50, pendingSupport: [], forceMorale: 100 } };
    this.visible = { blue: new Set(), red: new Set() };
    initIntel(this); this.recorder = new Recorder(this);
  }
  squad(id) { return this.squads.find(s => s.id === id); } soldier(id) { return this.soldiers.find(s => s.id === id); } vehicle(id) { return this.vehicles.find(v => v.id === id); }
  squadsOf(side) { return this.squads.filter(s => s.side === side); } emit(e) { this.events.push(e); }
  add(side, type, x, y, facing, o = {}) {
    const r = makeSquad(this.make, side, type, o.name), def = UNIT_TYPES[type], id = 'q' + this.squads.length; r.kits = o.kits || [];
    const sq = { id, rosterId: r.id, roster: r, side, type, def, kind: def.kind, name: r.name, soldierIds: [], vehicleId: null, x, y, facing, order: { type: 'hold', x, y }, queue: [], status: { key: 'ready', text: 'Ready' }, morale: o.morale ?? 75, suppression: o.suppression ?? 0, ammo: 1, active: true };
    r.soldiers.forEach((m, i) => { const s = { id: m.id, squadId: id, side, name: m.name, xp: o.xp ?? m.xp, x: x + (i % 3) * 1.5, y: y + (i / 3 | 0) * 1.5, facing, stance: o.stance || 'stand', state: 'ok', health: 100, suppression: sq.suppression, morale: sq.morale, weapon: { key: (def.men || [])[i] || 'carbine' }, moving: false, firingUntil: -9, targetId: null, crew: def.kind === 'vehicle' }; sq.soldierIds.push(s.id); this.soldiers.push(s); });
    sq.leaderId = sq.soldierIds[0];
    if (def.kind === 'vehicle') { const v = { id: 'v' + id, squadId: id, side, type, x, y, heading: facing, turret: facing, speed: o.speed || 0, hp: def.vehicle.hp, maxHp: def.vehicle.hp, state: 'ok', weapons: [], firingUntil: -9, targetId: null }; sq.vehicleId = v.id; this.vehicles.push(v); }
    this.squads.push(sq); return sq;
  }
  men(sq) { return sq.soldierIds.map(id => this.soldier(id)); }
  put(sq, x, y) { const dx = x - sq.x, dy = y - sq.y; for (const s of this.men(sq)) { s.x += dx; s.y += dy; } if (sq.vehicleId) { const v = this.vehicle(sq.vehicleId); v.x = x; v.y = y; } sq.x = x; sq.y = y; }
  face(sq, a) { sq.facing = a; for (const s of this.men(sq)) s.facing = a; }
  shoot(sq) { for (const s of this.men(sq)) { s.firingUntil = this.time + 0.4; } noteSound(this, { x: sq.x, y: sq.y, side: sq.side, radius: 230, weapon: this.men(sq)[0].weapon.key }); }
  kill(sq, n, by) { for (const s of this.men(sq).filter(m => m.state === 'ok').slice(0, n)) { s.state = 'dead'; s.killedBy = by ? this.men(by)[0].id : null; } if (!this.men(sq).some(m => m.state === 'ok')) sq.active = false; }
  run(seconds, each) { for (let i = 0; i < seconds * 10; i++) { this.tick++; this.time = this.tick / 10; if (each) each(this); stepIntel(this, 0.1); this.recorder.capture(); } return this; }
  traffic(side) { return this.events.filter(e => e.t === 'radio' && e.side === side).map(e => e.text); }
}
const contacts = (b, side = 'blue') => b.sides[side].contacts;

test('spotting depends on distance, posture, cover, attention and light', () => {
  const b = new FakeBattle(), a = b.add('blue', 'rifle', 40, 90, 0, { xp: 0.5 }), e = b.add('red', 'regular', 90, 90, Math.PI, { xp: 0.3 });
  const o = b.men(a)[0], t = b.men(e)[0], base = spotChance(b, o, t);
  assert.ok(base > 0 && base < 1);
  const w = (fn, undo) => { fn(); const p = spotChance(b, o, t); undo(); return p; };
  assert.ok(w(() => { t.x += 60; }, () => { t.x -= 60; }) < base, 'further is harder');
  assert.ok(w(() => { t.stance = 'prone'; }, () => { t.stance = 'stand'; }) < base * 0.7, 'lying down helps');
  assert.ok(w(() => { t.firingUntil = 1; }, () => { t.firingUntil = -9; }) > base, 'firing gives you away');
  assert.ok(w(() => { t.moving = true; }, () => { t.moving = false; }) > base, 'moving gives you away');
  assert.ok(w(() => { o.facing = Math.PI; }, () => { o.facing = 0; }) < base * 0.4, 'nobody has eyes in his back');
  assert.ok(w(() => { o.suppression = 90; }, () => { o.suppression = 0; }) < base * 0.6, 'suppressed men do not look');
  assert.ok(w(() => { a.roster.kits = ['optics']; }, () => { a.roster.kits = []; }) > base, 'optics help');
  const night = new FakeBattle({ hour: 1 }), n1 = night.add('blue', 'rifle', 40, 90, 0, { xp: 0.5 }), n2 = night.add('red', 'regular', 90, 90, Math.PI);
  assert.ok(spotChance(night, night.men(n1)[0], night.men(n2)[0]) < base, 'night is darker'); assert.ok(daylight(12) > daylight(23));
  for (let y = 0; y < 192; y++) b.map.set(60, y, T.WALL);
  assert.equal(spotChance(b, o, t), 0, 'nobody sees through a wall');
});

test('smoke blocks sight, vehicles are easy to see and see poorly', () => {
  const b = new FakeBattle(), a = b.add('blue', 'rifle', 40, 90, 0, { xp: 0.5 }), v = b.add('red', 'tank', 95, 90, Math.PI), e = b.add('red', 'regular', 95, 90, Math.PI, { stance: 'crouch' });
  const o = b.men(a)[0], tank = b.vehicle(v.vehicleId);
  assert.ok(spotChance(b, o, tank) > spotChance(b, o, b.men(e)[0]) * 1.5);
  tank.turret = 0; assert.ok(spotChance(b, tank, o) < spotChance(b, b.men(e)[0], o), 'a buttoned-up tank looking away misses men');
  for (let y = 80; y < 100; y++) for (let x = 70; x < 80; x++) b.map.smoke[b.map.idx(x, y)] = 1;
  assert.equal(spotChance(b, o, tank), 0);
});

test('a calm veteran squad reports the right thing in the right place, after a few seconds', () => {
  const b = new FakeBattle(), a = b.add('blue', 'sniper', 70, 90, 0, { xp: 0.9, morale: 95, kits: ['optics'] }), e = b.add('red', 'mg', 130, 90, Math.PI);
  b.run(1); assert.ok(b.visible.blue.size > 0, 'seen at once'); assert.equal(contacts(b).length, 0, 'but not reported yet');
  b.run(12, k => k.shoot(e)); const [c] = contacts(b); assert.equal(contacts(b).length, 1);
  assert.equal(c.kind, 'mg'); assert.ok(Math.hypot(c.x - e.x, c.y - e.y) < 6); assert.ok(Math.abs(c.count - 3) <= 1); assert.equal(c.visible, true); assert.ok(c.confidence > 0.8);
  assert.equal(c.sourceSquadId, a.id); assert.ok(b.traffic('blue').some(t => /machine gun|men/i.test(t)));
  const fast = new FakeBattle(); fast.add('blue', 'sniper', 70, 90, 0, { xp: 0.9, morale: 95, kits: ['radios'] }); fast.add('red', 'mg', 130, 90, Math.PI);
  let t0 = 0, t1 = 0; const slow = new FakeBattle(); slow.add('blue', 'sniper', 70, 90, 0, { xp: 0.9, morale: 95 }); slow.add('red', 'mg', 130, 90, Math.PI);
  fast.run(10, k => { if (!t0 && contacts(k).length) t0 = k.time; }); slow.run(10, k => { if (!t1 && contacts(k).length) t1 = k.time; });
  assert.ok(t0 > 0 && t0 < t1, `radios are faster (${t0} against ${t1})`);
});

test('frightened recruits are wrong more often and by more than calm veterans', () => {
  const trial = (xp, morale, suppression) => {
    let off = 0, over = 0, tanks = 0, n = 0, teams = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const b = new FakeBattle({ seed }), a = b.add('blue', 'rifle', 60, 90, 0, { xp, morale, suppression }), e = b.add('red', 'regular', 120, 90, Math.PI), v = b.add('red', 'technical', 130, 120, Math.PI, { speed: 3 });
      b.run(9, k => k.shoot(e)); assert.ok(a);
      for (const c of contacts(b)) if (!c.heard && c._truth.squadId) { n++; const t = b.squad(c._truth.squadId); off += Math.hypot(c.x - t.x, c.y - t.y); if (t === e) { over += c.count; teams++; } else if (t === v && c.kind === 'tank') tanks++; }
    }
    return { off: off / n, over: over / teams, tanks, n };
  };
  const calm = trial(0.85, 95, 0), scared = trial(0.1, 35, 55);
  assert.ok(scared.off > calm.off * 2, `position ${scared.off.toFixed(1)} m against ${calm.off.toFixed(1)} m`); assert.ok(scared.over > calm.over * 1.15, `count ${scared.over.toFixed(1)} against ${calm.over.toFixed(1)}`);
  assert.ok(scared.tanks > calm.tanks + 3, `pickups called tanks ${scared.tanks} against ${calm.tanks}`); assert.ok(calm.off < 5);
});

test('quality of reports follows nerves, and pinned squads stay silent', () => {
  const b = new FakeBattle(), good = b.add('blue', 'sniper', 20, 20, 0, { xp: 0.9, morale: 95 }), bad = b.add('blue', 'rifle', 40, 90, 0, { xp: 0.1, morale: 30, suppression: 60 });
  assert.ok(reportQuality(b, good) > 0.75); assert.ok(reportQuality(b, bad) < 0.2);
  const c = new FakeBattle(), p = c.add('blue', 'rifle', 60, 90, 0, { xp: 0.5 }); c.add('red', 'regular', 110, 90, Math.PI); p.status = { key: 'pinned', text: '' };
  c.run(12); assert.equal(contacts(c).length, 0); assert.equal(c.traffic('blue').length, 0);
  p.status = { key: 'ready', text: '' }; c.run(8); assert.equal(contacts(c).length, 1);
});

test('two squads seeing the same team share one contact, and a steady one corrects a frightened one', () => {
  let better = 0, fixed = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const b = new FakeBattle({ seed }); b.add('blue', 'rifle', 60, 90, 0, { xp: 0.05, morale: 25, suppression: 60 }); const e = b.add('red', 'technical', 130, 92, Math.PI, { speed: 3 });
    b.run(9); if (contacts(b).filter(c => !c.heard).length !== 1) continue; const was = contacts(b)[0], d0 = Math.hypot(was.x - e.x, was.y - e.y), kind = was.kind;
    b.add('blue', 'sniper', 70, 100, 0, { xp: 0.95, morale: 95 }); b.run(25); const now = contacts(b).filter(c => c._truth.squadId); assert.equal(now.length, 1, 'still one contact'); // the frightened squad may see a ghost as well
    if (Math.hypot(now[0].x - e.x, now[0].y - e.y) <= d0 + 0.5) better++; if (kind === 'tank') { assert.equal(now[0].kind, 'vehicle'); fixed++; }
  }
  assert.ok(better >= 14, `${better} of 20 got better`); assert.ok(fixed >= 1, 'at least one false tank was put right');
});

test('contacts age, drift, fade, and disappear when somebody looks and finds nothing', () => {
  const b = new FakeBattle(), a = b.add('blue', 'sniper', 80, 90, 0, { xp: 0.9, morale: 95 }), e = b.add('red', 'regular', 120, 90, Math.PI);
  b.run(10); const [c] = contacts(b); assert.ok(c); const err = c.error, conf = c.confidence;
  b.put(e, 240, 20); for (const m of b.men(a)) m.facing = Math.PI; b.put(a, 20, 170); b.run(25);
  assert.equal(c.visible, false); assert.ok(c.error > err + 4, 'more uncertain'); assert.ok(c.confidence < conf); assert.ok(contacts(b).includes(c));
  b.face(a, 0); b.put(a, 90, 90); b.run(25); assert.ok(!contacts(b).includes(c), 'looked, nothing there');
  assert.ok(b.intel.log.some(l => l.k === 'clear' && l.side === 'blue')); assert.ok(b.events.some(x => x.tone === 'good'), 'and said so');
  const f = new FakeBattle(); const g = f.add('blue', 'rifle', 80, 90, 0), h = f.add('red', 'regular', 120, 90, Math.PI); f.run(10); assert.ok(contacts(f).length); f.put(h, 250, 5); f.put(g, 5, 185); f.face(g, Math.PI); f.run(420);
  assert.equal(contacts(f).length, 0, 'old beliefs fade away');
});

test('firing that nobody sees becomes a vague contact, not many', () => {
  const b = new FakeBattle(); b.add('blue', 'rifle', 60, 30, 0, { xp: 0.4 }); for (let y = 0; y < 192; y++) b.map.set(100, y, T.WALL);
  const e = b.add('red', 'mg', 150, 30, Math.PI); b.run(20, k => k.shoot(e)); const list = contacts(b);
  assert.equal(list.length, 1); assert.equal(list[0].heard, true); assert.ok(list[0].error >= 8); assert.ok(list[0].confidence < 0.6);
  const quiet = new FakeBattle(); quiet.add('blue', 'rifle', 20, 30, 0); const far = quiet.add('red', 'regular', 240, 180, 0); quiet.run(6, () => noteSound(quiet, { x: 240, y: 180, side: 'red', radius: 45, weapon: 'smg' })); assert.ok(far); assert.equal(contacts(quiet).length, 0, 'suppressed weapons are not heard far away');
});

test('ghosts come from frightened squads at night, hardly ever from calm ones', () => {
  const count = (hour, xp, morale, supp) => { let n = 0; for (let seed = 1; seed <= 12; seed++) { const b = new FakeBattle({ hour, seed }); for (let i = 0; i < 4; i++) b.add('blue', 'rifle', 60 + i * 12, 60 + i * 20, 0, { xp, morale, suppression: supp }); b.run(150); n += b.intel.log.filter(l => l.k === 'new' && l.ts === null).length; assert.ok(contacts(b).filter(c => c._truth.squadId === null).length <= 2); } return n; };
  const calm = count(12, 0.7, 90, 0), scared = count(1, 0.1, 35, 45);
  assert.ok(calm <= 1, `calm squads imagined ${calm}`); assert.ok(scared >= 8, `scared squads imagined ${scared}`);
});

test('drones see from above, but not under roofs or trees', () => {
  const b = new FakeBattle(); b.add('blue', 'drone', 10, 180, Math.PI, { xp: 0.6 }); const open = b.add('red', 'regular', 160, 120, 0), roof = b.add('red', 'regular', 126, 65, 0), wood = b.add('red', 'regular', 188, 52, 0);
  b.drones.push({ id: 'd1', squadId: 'q0', side: 'blue', x: 158, y: 95, tx: 158, ty: 95, hp: 1 }); b.run(8);
  assert.ok(b.men(open).some(m => b.visible.blue.has(m.id))); assert.ok(!b.men(roof).some(m => b.visible.blue.has(m.id)));
  b.drones[0].x = 188; b.drones[0].y = 55; let seen = 0, ticks = 0; b.run(10, k => { ticks++; if (k.men(wood).filter(m => k.visible.blue.has(m.id)).length > 2) seen++; }); assert.ok(seen < ticks * 0.3, 'trees hide men');
  const c = contacts(b).find(k => k._truth.squadId === open.id); assert.ok(c && Math.hypot(c.x - open.x, c.y - open.y) < 7, 'camera reports are precise');
});

test('the map stays readable and the radio stays calm in a big fight', () => {
  const b = new FakeBattle({ hour: 2 }); for (let i = 0; i < 10; i++) { b.add('blue', 'rifle', 60, 20 + i * 16, 0, { xp: 0.3, morale: 45, suppression: 25 }); b.add('red', i % 4 ? 'regular' : 'technical', 130 + (i % 3) * 14, 20 + i * 16, Math.PI); }
  let most = 0; b.run(90, k => { if (k.tick % 7 === 0) for (const s of k.squads) k.shoot(s); most = Math.max(most, contacts(k).length, contacts(k, 'red').length); });
  assert.ok(most <= 15, `${most} contacts`); assert.ok(b.traffic('blue').length < 45, `${b.traffic('blue').length} messages in 90 s`); assert.ok(b.traffic('blue').length > 5);
  for (const t of b.traffic('blue')) { assert.ok(!/[\u2013\u2014]/.test(t) && /^[A-Z]/.test(t) && !/undefined|null|NaN/.test(t), t); }
});

test('places have names a player can find', () => {
  const b = new FakeBattle(); assert.equal(describePlace(b, 128, 66), 'the church'); assert.equal(describePlace(b, 20, 97), 'the west road'); assert.equal(describePlace(b, 250, 97), 'the east road');
  assert.match(describePlace(b, 190, 55), /^the woods/); assert.match(describePlace(b, 128, 90), /by|south|road/); assert.match(describePlace(b, 65, 134), /^the house/);
  for (let x = 1; x < 256; x += 9) for (let y = 1; y < 192; y += 9) assert.match(describePlace(b, x, y), /^the [a-z]/); assert.equal(atPlace('the church'), 'at the church'); assert.equal(atPlace('the west road'), 'on the west road'); assert.match(atPlace(describePlace(b, 190, 55)), /^in the woods/);
});

test('the same seed gives the same beliefs', () => {
  const run = () => { const b = new FakeBattle({ seed: 5, hour: 22 }); b.add('blue', 'rifle', 60, 90, 0, { xp: 0.2, morale: 40, suppression: 30 }); const e = b.add('red', 'regular', 120, 90, Math.PI); b.add('red', 'technical', 140, 110, Math.PI, { speed: 4 }); b.run(60, k => { if (k.tick % 9 === 0) k.shoot(e); }); return JSON.stringify([contacts(b), contacts(b, 'red'), b.events]); };
  const strip = s => s.replace(/"[ms][a-z0-9]{6,}"/g, '"id"'); assert.equal(strip(run()), strip(run()));
});

test('simulation state stays plain data', () => { const b = new FakeBattle(); b.add('blue', 'rifle', 60, 90, 0); b.add('red', 'regular', 110, 90, Math.PI); b.run(10); const { rng, ...rest } = b.intel; assert.ok(rng); assert.deepEqual(JSON.parse(JSON.stringify(rest)), rest); });

// ---------- replay and debrief ----------
test('the recording is small and plays back smoothly', () => {
  const b = new FakeBattle(); for (let i = 0; i < 10; i++) { b.add('blue', 'rifle', 60, 20 + i * 16, 0); b.add('red', 'regular', 150, 20 + i * 16, Math.PI); }
  const s = b.soldiers[0]; let at5 = null;
  for (let i = 0; i < 9000; i++) { b.tick++; b.time = b.tick / 10; for (const m of b.soldiers) m.x += Math.sin(b.time / 9 + m.y) * 0.1; if (i % 2 === 0) b.emit({ t: 'shot', x: s.x, y: s.y, tx: 100, ty: 50, side: 'blue', time: b.time }); if (i % 400 === 0) b.emit({ t: 'explosion', x: 50, y: 60, r: 5, kind: 'he', time: b.time }); if (b.tick === 52) at5 = { x: s.x, y: s.y }; b.recorder.capture(); if (i % 3 === 0) b.events.length = 0; }
  assert.ok(b.recorder.bytes < 6e6, `${(b.recorder.bytes / 1e6).toFixed(2)} MB`); assert.ok(Math.abs(b.recorder.duration - 900) < 1);
  const r = sampleReplay(b.recorder, 5.2); assert.equal(r.soldiers.length, 100); const m = r.soldiers.find(k => k.id === s.id); assert.ok(Math.hypot(m.x - at5.x, m.y - at5.y) < 0.1); assert.equal(m.side, 'blue'); assert.equal(m.state, 'ok'); assert.equal(m.stance, 'stand');
  assert.ok(r.shots.length >= 1 && r.shots.length < 5); assert.ok(Math.abs(r.shots[0].tx - 100) < 0.01); assert.equal(sampleReplay(b.recorder, 40.3).explosions.length, 1); assert.ok(sampleReplay(b.recorder, 9999).time <= 900.1);
});

test('the replay shows beliefs next to the truth', () => {
  const b = new FakeBattle(); b.add('blue', 'rifle', 60, 90, 0, { xp: 0.2 }); const e = b.add('red', 'regular', 110, 90, Math.PI); b.run(20);
  const c = sampleReplay(b.recorder, 18).contacts[0]; assert.ok(c); assert.equal(c.squadId, e.id); assert.ok(Math.abs(c.tx - e.x) < 0.1); assert.equal(c.visible, true); assert.ok(c.count >= 1 && c.confidence > 0.3 && c.error > 0);
});

const finish = (b, winner = 'red', reason = 'collapse') => { b.phase = 'over'; b.result = { winner, reason }; b.recorder.capture(); return debrief(b); };
const wellFormed = ms => { assert.ok(ms.length >= 3 && ms.length <= 7, `${ms.length} moments`); let last = -1; for (const m of ms) { assert.ok(m.time >= last); last = m.time; assert.ok(m.title && m.detail && Number.isFinite(m.x) && Number.isFinite(m.y)); assert.ok(['ghost', 'wrong', 'stale', 'missed', 'loss', 'turning'].includes(m.kind)); assert.ok(!/undefined|null|NaN|Infinity|\u2014/.test(m.title + m.detail), m.detail); assert.match(m.title, /^[A-Z]/); } };

test('debrief: a place reported clear was not empty', () => {
  const b = new FakeBattle(), a = b.add('blue', 'rifle', 110, 80, 0, { name: 'Viper 2' }), g = b.add('red', 'mg', 126, 66, Math.PI, { stance: 'prone' });
  b.run(20); b.intel.log.push({ k: 'clear', t: 20, side: 'blue', by: a.id, place: 'the church', x: 128, y: 66, c: null, near: g.id }); b.run(30); b.kill(a, 2, g); b.run(5);
  const ms = finish(b); wellFormed(ms); const m = ms.find(k => k.title === 'The church was not empty'); assert.ok(m, JSON.stringify(ms)); assert.match(m.detail, /Viper 2 reported it clear at 0:20/); assert.match(m.detail, /was there the whole time/); assert.match(m.detail, /lost two men at 0:50/);
});

test('debrief: artillery on a ghost, friendly fire, and an enemy nobody reported', () => {
  const b = new FakeBattle(), a = b.add('blue', 'rifle', 30, 30, Math.PI, { name: 'Ember 3' }), hid = b.add('red', 'sniper', 128, 66, 0); b.run(30);
  b.intel.log.push({ k: 'new', t: 30, side: 'blue', c: 'cbx', by: a.id, kind: 'mg', n: 3, x: 65, y: 134, e: 8, heard: false, ts: null, tk: null, tt: null, tn: 0 }); b.log.push({ tick: 340, side: 'blue', by: 'p1', cmd: { type: 'support', kind: 'artillery', x: 66, y: 133 } }); b.run(40); b.kill(a, 1, hid); b.run(10); const c = b.add('blue', 'mortar', 40, 160, 0, { name: 'Onyx 4' }); b.run(2); for (const s of b.men(a).filter(m => m.state === 'ok').slice(0, 1)) { s.state = 'dead'; s.killedBy = b.men(c)[0].id; } b.run(60);
  const ms = finish(b); wellFormed(ms); const g = ms.find(k => k.kind === 'ghost'); assert.ok(g); assert.match(g.detail, /Ember 3 reported a machine gun/); assert.match(g.detail, /never anybody there/); assert.match(g.detail, new RegExp(`Artillery hit it at 0:${34 + SUPPORT.artillery.delay + 1}`));
  assert.ok(ms.some(k => k.kind === 'missed' && /sniper/.test(k.title)), JSON.stringify(ms)); assert.ok(ms.some(k => k.title === 'Hit by our own side' && /Onyx 4/.test(k.detail)), JSON.stringify(ms));
});

test('debrief: the turning point and quiet battles', () => {
  const b = new FakeBattle(), a = b.add('blue', 'at', 60, 90, 0, { name: 'Talon 1' }), t = b.add('red', 'tank', 140, 97, Math.PI), r = b.add('red', 'regular', 130, 60, Math.PI); b.run(30); const v = b.vehicle(t.vehicleId); v.state = 'destroyed'; v.killedBy = b.men(a)[0].id; b.run(20); b.kill(r, 5, a); b.emit({ t: 'objective', id: 'o1', owner: 'blue', time: b.time }); b.run(20);
  const ms = finish(b, 'blue', 'objectives'); wellFormed(ms); const m = ms.find(k => k.title === 'The shot that turned it'); assert.ok(m, JSON.stringify(ms)); assert.match(m.detail, /Talon 1 knocked out a main battle tank/); assert.match(m.detail, /The church fell at/); assert.ok(ms.some(k => k.title === 'We took the church'));
  const q = new FakeBattle(); q.add('blue', 'rifle', 10, 10, Math.PI); q.add('red', 'regular', 245, 180, 0); q.run(30); wellFormed(finish(q, 'red', 'time'));
});
