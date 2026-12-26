// Regressions: beliefs that went wrong for the wrong reason, commanders that tripped over their own feet, and a
// debrief that told things that never happened.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleMap } from '../src/tactical/map.js';
import { T } from '../src/data/tiles.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { TICK } from '../src/core/constants.js';
import { RNG } from '../src/core/rng.js';
import { makeSquad } from '../src/world/roster.js';
import { generateMap } from '../src/tactical/mapgen.js';
import { initIntel, stepIntel, noteSound } from '../src/tactical/intel.js';
import { createCommander } from '../src/tactical/ai.js';
import { Recorder, debrief } from '../src/tactical/replay.js';

// ---------- a field with a church, a mill in the west zone and a crossroads ----------
function building(m, x, y, w, h, name) {
  const id = m.buildings.length; m.buildings.push({ id, x, y, w, h, name, floors: 1, roof: 1 });
  for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) { const edge = !i || !j || i === w - 1 || j === h - 1; m.set(x + i, y + j, edge ? T.WALL : T.FLOOR); m.building[m.idx(x + i, y + j)] = id; }
}
function field() {
  const m = new BattleMap(); m.kind = 'village'; building(m, 120, 60, 16, 12, 'the church'); building(m, 8, 60, 12, 10, 'the mill');
  m.exits = [{ edge: 'west', pos: 97, width: 5 }, { edge: 'east', pos: 97, width: 5 }]; m.zones = { west: { x: 0, y: 40, w: 30, h: 110 }, east: { x: 226, y: 40, w: 30, h: 110 } };
  m.objectives = [{ id: 'o1', name: 'the church', x: 128, y: 66, r: 12 }, { id: 'o2', name: 'the crossroads', x: 200, y: 97, r: 12 }];
  return m;
}
const wall = (b, x, y0, y1) => { for (let y = y0; y < y1; y++) b.map.set(x, y, T.WALL); };

// Just enough of a battle: men stand where they are put, or walk in straight lines when a commander gives orders.
class Lab {
  constructor({ map = field(), seed = 7, attacker = 'blue' } = {}) {
    Object.assign(this, { map, time: 0, tick: 0, phase: 'live', squads: [], soldiers: [], vehicles: [], projectiles: [], drones: [], events: [], log: [], result: null, cmds: [] });
    this.spec = { id: 'fix', seed, hour: 12, attacker, entry: { blue: 'west', red: 'east' } }; this.make = new RNG(seed);
    this.objectives = map.objectives.map(o => ({ ...o, owner: null, progress: 0 }));
    const side = () => ({ contacts: [], support: 0, pendingSupport: [], forceMorale: 90, delegated: true }); this.sides = { blue: side(), red: side() };
    this.visible = { blue: new Set(), red: new Set() }; initIntel(this); this.recorder = new Recorder(this);
  }
  squad(id) { return this.squads.find(s => s.id === id) || null; } soldier(id) { return this.soldiers.find(s => s.id === id) || null; } vehicle(id) { return this.vehicles.find(v => v.id === id) || null; }
  squadsOf(side) { return this.squads.filter(s => s.side === side); } emit(e) { this.events.push(e); }
  add(side, type, x, y, facing, o = {}) {
    const r = makeSquad(this.make, side, type, o.name), def = UNIT_TYPES[type], id = 'q' + this.squads.length, men = r.soldiers.slice(0, o.men);
    const sq = { id, rosterId: r.id, roster: r, side, type, def, kind: def.kind, name: r.name, soldierIds: [], vehicleId: null, x, y, facing, order: { type: 'hold', x, y }, queue: [], status: { key: 'ready', text: '' }, morale: 90, suppression: 0, ammo: 1, active: true };
    men.forEach((m, i) => { sq.soldierIds.push(m.id); this.soldiers.push({ id: m.id, squadId: id, side, name: m.name, xp: o.xp ?? 0.6, x: x + (i % 3) * 1.5, y: y + (i / 3 | 0) * 1.5, facing, stance: 'stand', state: 'ok', health: 100, suppression: 0, morale: 90, smokes: 0, weapon: { key: (def.men || [])[i] || 'carbine' }, moving: false, firingUntil: -9, targetId: null, crew: false }); });
    sq.leaderId = sq.soldierIds[0]; this.squads.push(sq); return sq;
  }
  men(sq) { return sq.soldierIds.map(id => this.soldier(id)); }
  put(sq, x, y) { const dx = x - sq.x, dy = y - sq.y; for (const s of this.men(sq)) { s.x += dx; s.y += dy; } sq.x = x; sq.y = y; }
  kill(sq, n = 99, by = null) { for (const s of this.men(sq).filter(m => m.state === 'ok').slice(0, n)) { s.state = 'dead'; s.killedBy = by ? this.men(by)[0].id : null; } if (!this.men(sq).some(m => m.state === 'ok')) sq.active = false; }
  // A contact as the intel code makes them, already reported unless told otherwise.
  mark(side, foe, x, y, o = {}) {
    const c = { id: 'm' + this.sides[side].contacts.length + side, side, kind: 'infantry', count: 4, x, y, error: 6, confidence: 0.9, firstSeen: this.time, lastSeen: this.time, visible: false, sourceSquadId: null, heard: false,
      _truth: { squadId: foe ? foe.id : null }, _q: 0.6, _kq: 0.6, _fear: 0, _said: true, _clear: 0, _fixAt: -99, _was: { kind: o.kind || 'infantry', count: o.count || 4 }, ...o };
    this.sides[side].contacts.push(c); return c;
  }
  look(seconds, each) { for (let i = 0; i < seconds * 10; i++) { this.tick++; this.time = this.tick / 10; if (each) each(this); stepIntel(this, 0.1); this.recorder.capture(); } return this; }
  said(re) { return this.events.filter(e => e.t === 'radio' && e.side === 'blue' && re.test(e.text)); }
  // --- for the commanders ---
  command(side, cmd) {
    this.cmds.push({ t: this.time, side, ...cmd });
    if (cmd.type === 'order') for (const id of cmd.squadIds) { const s = this.squad(id), o = { type: cmd.order, x: cmd.x, y: cmd.y, contactId: cmd.contactId, facing: cmd.facing }; if (cmd.queue) s.queue.push(o); else { s.order = o; s.queue = []; } }
    if (cmd.type === 'support') this.sides[side].support -= 20;
    return { ok: true };
  }
  walk() {
    for (const s of this.squads) {
      if (!s.active) continue; const o = s.order, d = Math.hypot(o.x - s.x, o.y - s.y), go = o.type !== 'hold' && o.type !== 'fire' && o.type !== 'smoke' && d > 1;
      if (go) { const k = Math.min(1, 2 * (o.type === 'fast' ? 1.8 : 1) * TICK / d); this.put(s, s.x + (o.x - s.x) * k, s.y + (o.y - s.y) * k); }
      else if (s.queue.length) s.order = s.queue.shift(); else if (o.type === 'move' || o.type === 'fast') s.order = { type: 'hold', x: s.x, y: s.y };
      s.status.key = go ? 'moving' : 'ready';
    }
    for (const o of this.objectives) { const near = side => this.squads.some(s => s.active && s.side === side && Math.hypot(s.x - o.x, s.y - o.y) < o.r), b = near('blue'), r = near('red'); if (b && !r) o.owner = 'blue'; else if (r && !b) o.owner = 'red'; }
  }
  think(seconds, c, each) { for (let i = 0; i < seconds / TICK; i++) { this.tick++; this.time = this.tick * TICK; c.step(TICK); if (each) each(this); this.walk(); } return this; }
}
const contacts = b => b.sides.blue.contacts;
const village = generateMap({ id: 'm', seed: 11, kind: 'village', biome: 'temperate', attacker: 'blue', entry: { blue: 'west', red: 'east' }, links: [{ edge: 'west' }, { edge: 'east' }], hour: 12 });

// ---------- beliefs ----------
test('a late report about a dead squad does not strike off a living one', () => {
  for (let seed = 1; seed <= 15; seed++) {
    const b = new Lab({ seed }); wall(b, 100, 0, 84); b.add('blue', 'rifle', 60, 90, 0); const dies = b.add('red', 'regular', 110, 90, Math.PI), lives = b.add('red', 'regular', 112, 76, Math.PI);
    b.look(9); assert.ok(contacts(b).some(c => c._truth.squadId === dies.id && c.visible), 'the first team is on the map');
    const c = b.mark('blue', lives, 112, 77, { error: 10, lastSeen: b.time - 5 }); b.kill(dies); b.events.length = 0; b.look(6);
    assert.ok(contacts(b).includes(c), `seed ${seed}: the mark of a living team is gone`); assert.equal(c._truth.squadId, lives.id); assert.ok(b.said(/finished/).length <= 1);
    assert.ok(!contacts(b).some(k => k._truth.squadId === dies.id), 'the dead team is off the map');
  }
});

test('a drone does not report the dead either', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const b = new Lab({ seed }), dies = b.add('red', 'regular', 160, 120, 0), lives = b.add('red', 'regular', 170, 128, 0); b.men(lives).forEach(m => { m.y += 60; }); // far off for the camera
    b.drones.push({ id: 'd1', squadId: null, side: 'blue', x: 158, y: 95, tx: 158, ty: 95, hp: 1 }); b.look(6); assert.ok(contacts(b).length);
    const c = b.mark('blue', lives, 168, 126, { error: 10 }); b.kill(dies); b.look(5, k => { c._clear = 0; }); assert.ok(contacts(b).includes(c), `seed ${seed}`); assert.equal(c._truth.squadId, lives.id);
  }
});

test('one squad in sight is one mark in sight, and the old mark ages and gets cleared', () => {
  const b = new Lab(); b.add('blue', 'rifle', 60, 90, 0); const foe = b.add('red', 'regular', 105, 90, Math.PI); b.look(9);
  const now = contacts(b).find(c => c._truth.squadId === foe.id); assert.ok(now && now.visible);
  const old = b.mark('blue', foe, 60, 165, { confidence: 0.6, lastSeen: b.time - 20, visible: true }), seen = old.lastSeen; b.look(4, k => { if (k.tick > 95) assert.ok(contacts(k).filter(c => c.visible).length <= 1, 'two marks in sight'); });
  assert.equal(now.visible, true); assert.equal(old.visible, false); assert.ok(old.confidence < 0.6 && old.error > 6, 'it ages'); assert.ok(old.lastSeen - seen < 21);
  b.add('blue', 'rifle', 40, 165, 0); b.look(25); assert.ok(!contacts(b).includes(old), 'men who look there can clear it'); assert.ok(contacts(b).includes(now));
});

test('a noise is not credited to the dead, and dying unseen is not reported as finished', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const b = new Lab({ seed }); wall(b, 100, 0, 192); b.add('blue', 'rifle', 60, 30, 0); const dead = b.add('red', 'mg', 150, 30, Math.PI), alive = b.add('red', 'mg', 160, 30, Math.PI); b.kill(dead); b.look(2); b.events.length = 0;
    const bang = k => { if (k.tick % 3 === 0) noteSound(k, { x: 152, y: 30, side: 'red', radius: 230, weapon: 'gpmg' }); };
    b.look(12, bang); assert.equal(contacts(b).length, 1, `seed ${seed}: heard and kept`); const [c] = contacts(b); assert.equal(c._truth.squadId, alive.id); assert.equal(b.said(/finished|out of action/).length, 0);
    b.kill(alive); b.look(6); assert.ok(contacts(b).includes(c), 'nobody saw them fall'); assert.equal(b.said(/finished|out of action/).length, 0);
  }
});

test('killed in plain view still takes the mark off the map', () => {
  const b = new Lab(); b.add('blue', 'rifle', 60, 90, 0); const foe = b.add('red', 'regular', 105, 90, Math.PI); b.look(10); assert.equal(contacts(b).length, 1); b.kill(foe); b.look(2);
  assert.equal(contacts(b).length, 0); assert.ok(b.said(/finished/).length <= 1);
  const h = new Lab(); h.add('blue', 'rifle', 60, 90, 0); const heard = h.add('red', 'regular', 105, 90, Math.PI); h.mark('blue', heard, 105, 90, { heard: true }); h.look(2); assert.ok(contacts(h)[0].visible); h.kill(heard); h.look(2); assert.equal(contacts(h).length, 0, 'also when so far it was only a noise');
});

// ---------- the radio ----------
test('a squad that cannot speak does not keep the others off the net', () => {
  for (const how of ['dead', 'pinned']) {
    const b = new Lab(), mute = b.add('blue', 'rifle', 30, 30, Math.PI), other = b.add('blue', 'rifle', 30, 160, Math.PI); if (how === 'dead') b.kill(mute); else mute.status = { key: 'pinned', text: '' };
    b.mark('blue', null, 220, 40, { kind: 'mg', count: 3, _said: false, sourceSquadId: mute.id }); const c = b.mark('blue', null, 220, 150, { _said: false, sourceSquadId: other.id }); b.look(5);
    assert.ok(b.events.some(e => e.t === 'radio' && e.squadId === other.id), `${how}: nobody spoke`); assert.equal(c._said, true); assert.ok(!b.events.some(e => e.t === 'radio' && e.squadId === mute.id));
  }
});

test('no correction when the picture is back to what was said', () => {
  for (const [kind, count, then] of [['infantry', 3, 3], ['tank', 3, 4], ['infantry', 5, 3]]) {
    const b = new Lab(), a = b.add('blue', 'rifle', 30, 30, Math.PI); b.look(1); const was = { kind, count };
    const c = b.mark('blue', null, 220, 40, { kind, count: then, sourceSquadId: a.id, _was: was, _fix: { from: was, big: true, men: false }, _fixAt: b.time }); b.look(6);
    assert.equal(b.said(/./).length, 0, JSON.stringify(b.events)); assert.equal(c._fix, null);
  }
  const b = new Lab(), a = b.add('blue', 'rifle', 30, 30, Math.PI), was = { kind: 'infantry', count: 3 }; b.look(1);
  b.mark('blue', null, 220, 40, { count: 8, sourceSquadId: a.id, _was: was, _fix: { from: was, big: false, men: true }, _fixAt: b.time }); b.look(6); assert.equal(b.said(/More of them .* Eight men now/).length, 1, 'real news still gets through');
});

test('a correction is made against what the net was last told', () => {
  const b = new Lab(); b.add('blue', 'sniper', 70, 90, 0, { xp: 0.95 }); const foe = b.add('red', 'mg', 105, 90, Math.PI);
  const c = b.mark('blue', foe, 105, 90, { count: 3, _kq: 0.05, _q: 0.2 }); b.look(16, k => { k.intel.lastRadio.blue = k.time; }); // the net is busy all this time
  assert.equal(c.kind, 'mg'); assert.equal(b.said(/./).length, 0); assert.equal(c._was.kind, 'infantry', 'nobody has heard of a machine gun yet');
  b.look(30); assert.ok(b.said(/have a machine gun/).length === 1, JSON.stringify(b.events)); assert.equal(c._was.kind, 'mg');
});

const visit = (seed, owner, x, y) => { const b = new Lab({ seed }), a = b.add('blue', 'rifle', 60, 150, 0); b.objectives[1].owner = owner; b.look(16); b.put(a, x, y); b.look(9); return b; };
test('an objective is only called ours when it is', () => {
  const count = owner => { let n = 0; for (let seed = 1; seed <= 12; seed++) { const b = visit(seed, owner, 200, 97); assert.equal(b.said(/crossroads/i).length, 1); n += b.said(/is ours/).length; } return n; };
  assert.equal(count('red'), 0, 'the enemy still holds it'); assert.equal(count(null), 0, 'nobody holds it yet'); assert.ok(count('blue') > 0);
});

test('the log knows whether an all-clear was spoken', () => {
  const b = visit(3, 'red', 200, 97), e = b.intel.log.find(k => k.k === 'clear'); assert.equal(e.said, true); assert.equal(b.said(/./).length, 1);
  const home = visit(3, 'red', 13, 64), h = home.intel.log.find(k => k.k === 'clear'); assert.equal(h.place, 'the mill'); assert.equal(h.said, false, 'our own ground at the start: looked, but not worth the air time'); assert.equal(home.said(/./).length, 0);
  for (const told of [true, false]) { // a contact that turns out to be nothing
    const k = new Lab(); k.add('blue', 'rifle', 60, 90, 0); k.mark('blue', null, 80, 90, { _said: told, sourceSquadId: 'gone' }); k.intel.lastRadio.blue = 1e9; k.look(25);
    const c = k.intel.log.find(l => l.k === 'clear'); assert.ok(c); assert.equal(c.said, told); assert.equal(k.said(/./).length, told ? 1 : 0);
  }
});

// ---------- the debrief ----------
const finish = b => { b.phase = 'over'; b.result = { winner: 'red', reason: 'collapse' }; b.recorder.capture(); return debrief(b); };
const cleared = (b, a, o = {}) => b.intel.log.push({ k: 'clear', t: b.time, side: 'blue', by: a.id, place: 'the church', x: 128, y: 66, c: null, near: null, ...o });

test('debrief: only what was radioed counts as reported clear', () => {
  for (const said of [true, false]) {
    const b = new Lab(), a = b.add('blue', 'rifle', 110, 100, Math.PI, { name: 'Viper 2' }), g = b.add('red', 'mg', 126, 66, 0); b.look(20); cleared(b, a, { said }); b.look(20); b.kill(a, 2, g); b.look(3);
    const m = finish(b); assert.equal(m.some(k => k.title === 'The church was not empty'), said, JSON.stringify(m)); if (!said) assert.ok(m.some(k => /machine gun/.test(k.title)), 'the loss is still explained');
  }
});

test('debrief: moved in afterwards, or close by all the time', () => {
  for (const moves of [true, false]) {
    const b = new Lab(), a = b.add('blue', 'rifle', 110, 100, Math.PI, { name: 'Viper 2' }), g = b.add('red', 'mg', 147, 66, 0); if (moves) b.put(g, 220, 160); b.look(20); cleared(b, a, { said: true }); b.look(20); if (moves) b.put(g, 130, 66); b.look(5); b.kill(a, 2, g); b.look(3);
    const m = finish(b).find(k => k.title === 'The church was not empty'); assert.ok(m); assert.match(m.detail, moves ? /moved in afterwards/ : /was close by the whole time/);
  }
});

test('debrief: the enemy had moved only when he did', () => {
  const story = (from, to, markAt) => {
    const b = new Lab(); wall(b, 100, 0, 192); const a = b.add('blue', 'rifle', 60, 90, 0, { name: 'Viper 2' }), g = b.add('red', 'mortar', from[0], from[1], 0); b.look(5); b.mark('blue', g, markAt[0], markAt[1], { kind: 'mg', count: 3 }); b.look(25); b.put(g, to[0], to[1]); b.look(5); b.kill(a, 3, g); b.look(3);
    const m = finish(b).find(k => /mortar (was|had)/.test(k.title)); assert.ok(m); assert.match(m.detail, /last seen (29|30|31) seconds earlier/); return `${m.kind}: ${m.title}`;
  };
  assert.equal(story([200, 40], [200, 40], [160, 40]), 'wrong: The mortar was somewhere else', 'he never moved');
  assert.equal(story([200, 40], [200, 60], [160, 40]), 'wrong: The mortar was somewhere else', 'the report was wrong before he moved');
  assert.equal(story([200, 40], [200, 40], [220, 40]), 'wrong: The mortar was somewhere else', 'one man at the edge of the team is not a team that moved');
  assert.equal(story([200, 40], [200, 90], [202, 42]), 'stale: The mortar had moved');
});

// ---------- the commanders ----------
test('attack: a garrison that is released joins the attack instead of going straight back', () => {
  const b = new Lab({ map: village }), [p, q, last] = [...b.objectives].sort((m, n) => m.x - n.x); for (const o of b.objectives) o.owner = 'red';
  b.add('blue', 'rifle', p.x, p.y, 0, { men: 3 }); b.add('blue', 'rifle', q.x, q.y, 0, { men: 3 }); b.add('blue', 'rifle', q.x - 14, q.y, 0, { men: 3 }); const c = createCommander(b, 'blue'); b.think(240, c);
  assert.ok(!b.cmds.some(k => k.type === 'withdraw'), 'went home with men to spare'); assert.equal(last.owner, 'blue', `${last.name} was never attacked`);
});

test('defence: taking over, nobody is sent alone into an objective the enemy holds', () => {
  for (const lost of [0, 1, 2]) {
    const b = new Lab({ map: village, attacker: 'red' }), order = [...b.objectives].sort((m, n) => n.x - m.x), o = order[lost]; for (const k of b.objectives) k.owner = 'blue';
    ['rifle', 'rifle', 'assault', 'mg', 'at', 'sniper'].forEach((t, i) => b.add('blue', t, 40, 60 + i * 10, 0)); for (let i = 0; i < 3; i++) b.add('red', 'regular', o.x + i * 3 - 3, o.y, Math.PI);
    const c = createCommander(b, 'blue'); b.sides.blue.delegated = false; b.think(5, c); assert.equal(o.owner, 'red'); b.sides.blue.delegated = true; let planned = false, into = 0, n = 0;
    b.think(45, c, k => { if (c.effort) planned = true; for (; n < k.cmds.length; n++) { const d = k.cmds[n]; if (!planned && d.type === 'order' && Math.hypot(d.x - o.x, d.y - o.y) < o.r) into++; } });
    assert.ok(b.cmds.length > 5, 'he does take over'); assert.equal(into, 0, `${into} orders into ${o.name}`); assert.notEqual(c.mainObj, o.id, 'what is lost is not what we hold on to');
  }
});

test('defence: an objective that falls is not walked back into by one team at a time', () => {
  for (const kind of ['inner', 'ambush']) {
    const b = new Lab({ map: village, attacker: 'red' }), o = b.objectives.reduce((m, n) => (m.x > n.x ? m : n)); for (const k of b.objectives) k.owner = 'blue';
    ['rifle', 'rifle', 'rifle', 'assault'].forEach((t, i) => b.add('blue', t, 90, 60 + i * 12, 0)); const c = createCommander(b, 'blue'); b.think(6, c);
    // One team belongs to this place but is still outside when the enemy takes it.
    const s = b.squads[0], x = o.x - 32, y = o.y; for (let i = 0; i < 3; i++) b.add('red', 'regular', o.x + i * 3 - 3, o.y, Math.PI); b.put(s, x, y); s.order = { type: 'hold', x, y }; s.queue = [];
    c.out = []; delete c.last[s.id]; c.role[s.id] = { job: 'post', post: 99, obj: o.id, kind, order: kind === 'inner' ? 'defend' : 'ambush', ...(kind === 'inner' ? {} : { x, y, look: { x: o.x, y: o.y } }) }; o.owner = 'red';
    if (kind === 'ambush') { b.mark('blue', null, o.x - 4, o.y, { kind: 'infantry', count: 5 }); b.mark('blue', null, x + 14, y, { count: 9 }); c.lostAt[s.id] = b.time; c.men[s.id] = 9; }
    const n = b.cmds.length; b.think(12, c); assert.equal(c.effort, null); const into = b.cmds.slice(n).filter(d => d.type === 'order' && Math.hypot(d.x - o.x, d.y - o.y) < o.r); assert.equal(into.length, 0, `${kind}: ${JSON.stringify(into[0])}`);
    assert.ok(!c.role[s.id] || c.role[s.id].obj !== o.id, `${kind}: he gets another place`); const look = c.best((q, px, py) => -Math.hypot(px - o.x, py - o.y)); let r; do r = look.next(); while (!r.done); const spot = r.value; // he thinks in steps
    assert.ok(Math.hypot(spot.x - o.x, spot.y - o.y) > o.r, 'no post on ground the enemy holds');
  }
});

test('support: a shelled strongpoint stays in the picture, and is not shelled again at once', () => {
  const b = new Lab({ map: village }); for (const o of b.objectives) o.owner = 'red'; ['rifle', 'rifle', 'assault', 'engineer', 'rifle', 'mg'].forEach((t, i) => b.add('blue', t, 20, 55 + i * 9, 0));
  b.sides.blue.support = 300; const o = b.objectives.reduce((p, q) => (p.x < q.x ? p : q)), foes = [b.mark('blue', null, o.x + 3, o.y + 2, { kind: 'mg', error: 4 }), b.mark('blue', null, o.x - 4, o.y + 5, { kind: 'mg', error: 4 })];
  for (const k of b.objectives) if (k !== o) k.owner = 'blue'; // there and nowhere else
  const c = createCommander(b, 'blue'), shells = []; let gone = 0;
  b.think(150, c, k => {
    for (const f of foes) { f.lastSeen = k.time; f.confidence = 0.9; } for (const d of k.cmds) if (d.type === 'support' && (d.kind === 'artillery' || d.kind === 'airstrike') && !shells.includes(d)) shells.push(d);
    if (shells.length && !foes.every(f => c.foes.some(k2 => k2.id === f.id))) gone++;
  });
  assert.ok(shells.length >= 1, 'no shells at all'); assert.equal(gone, 0, `forgotten for ${(gone * TICK).toFixed(0)} s`);
});

test('support: the same spot is not shelled twice within half a minute, whatever the mark there is called', () => {
  const b = new Lab({ map: village }); for (const o of b.objectives) o.owner = 'red'; ['rifle', 'rifle', 'rifle'].forEach((t, i) => b.add('blue', t, 15, 60 + i * 20, 0)); const o = b.objectives.reduce((p, q) => (p.x > q.x ? p : q));
  for (const d of [[3, 2], [-4, 5], [6, -5]]) b.mark('blue', null, o.x + d[0], o.y + d[1], { kind: 'mg', error: 4 }); const c = createCommander(b, 'blue'); b.think(24, c);
  b.sides.blue.support = 400; const at = []; c.supportAt = 0; c.effort = null; c.opening.first = false; // no attack running: any objective is worth shells
  const t0 = b.time;
  for (let t = 0; t < 40; t += 2) { b.time = t0 + t; for (const f of contacts(b)) f.lastSeen = b.time; c.sense(); const n = b.cmds.length; c.support(); if (b.cmds.slice(n).some(k => k.type === 'support' && (k.kind === 'artillery' || k.kind === 'airstrike'))) at.push(t); }
  assert.ok(at.length >= 2, `shells at ${at}`); assert.ok(at[1] - at[0] >= 31, `again after ${at[1] - at[0]} s`);
});
