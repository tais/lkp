// Helicopters, jets, air defence, rockets, opening fire, a shelled garrison, and task forces that come in from several sides.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { sampleReplay, debrief } from '../src/tactical/replay.js';
import { exposure } from '../src/tactical/works.js';
import { onField } from '../src/tactical/morale.js';
import { hitAircraft } from '../src/tactical/air.js';
import { hitVehicle } from '../src/tactical/combat.js';
import { SUPPORT, UNIT_TYPES } from '../src/data/units.js';
import { MAX_FIELDED } from '../src/core/constants.js';
import { T } from '../src/data/tiles.js';
import { makeSquad, RNG } from '../src/world/roster.js';

const gun = (squadId, place = 'Ashby') => ({ squadId, groupId: 'g1', name: 'Castle', territoryId: 'x', place });
const FIRE = () => ({ guns: [gun('guns')], rockets: [gun('rkt')], gunships: [gun('heli')], fields: 1, airDefence: 0 });
function makeSpec(blue, red, o = {}) {
  const rng = new RNG(o.seed ?? 5), side = (s, list) => list.map((t, i) => ({ ...makeSquad(rng, s, typeof t === 'string' ? t : t.type, `${s === 'blue' ? 'Viper' : 'Boar'} ${i + 1}`), ...(t.edge ? { edge: t.edge } : {}), ...(t.groupId ? { groupId: t.groupId } : {}) }));
  return {
    id: 'b1', seed: o.seed ?? 5, territoryId: 't1', name: 'Karford', kind: o.kind || 'village', biome: 'temperate', attacker: o.attacker || 'blue', entry: { blue: 'west', red: 'east', ...o.entry },
    forces: { blue: side('blue', blue), red: side('red', red) }, supportPoints: { blue: 300, red: 300 }, supply: { blue: 1, red: 1 }, hour: 12, links: ['west', 'east', 'north', 'south'].map((edge, i) => ({ edge, territoryId: `n${i}` })),
    fire: { blue: { ...FIRE(), ...o.blueFire }, red: { ...FIRE(), ...o.redFire } }, ...(o.shaken ? { shaken: o.shaken } : {}), ...(o.works ? { works: o.works } : {}),
  };
}
function field(build) {
  const m = new BattleMap();
  m.zones = { west: { x: 0, y: 48, w: 34, h: 96 }, east: { x: 222, y: 48, w: 34, h: 96 }, north: { x: 66, y: 0, w: 124, h: 34 }, south: { x: 66, y: 158, w: 124, h: 34 } };
  m.exits = [{ edge: 'west', pos: 96, width: 6 }, { edge: 'east', pos: 96, width: 6 }]; m.objectives = [{ id: 'o1', name: 'the church', x: 128, y: 96, r: 10 }];
  if (build) build(m); m.dirty.length = 0; return m;
}
// No commanders and no shooting on the ground unless the test wants it: only what flies and what falls.
function quiet(blue, red, { map = field(), begin = true, calm = true, ...o } = {}) {
  const b = new Battle(makeSpec(blue, red, o), { map }); b.command('red', { type: 'delegate', on: false });
  const D = b.sides[b.defender]; D.zone = map.zones[D.edge]; b._deploy(b.defender); for (const sq of b.squads) { sq.order.type = 'hold'; sq.order.done = true; }
  if (calm) for (const s of b.soldiers) s.lookAt = 1e9;
  if (begin) b.command('blue', { type: 'begin' }); return b;
}
const run = (b, seconds, each) => { const end = b.time + seconds; while (b.phase === 'live' && b.time < end - 1e-6) { b.step(); if (each) each(); } };
const place = (b, sq, x, y, facing = 0) => b._stand(sq, x, y, facing);
const call = (b, side, kind, x, y) => b.command(side, { type: 'support', kind, x, y });
const alive = (b, sq) => sq.soldierIds.map(id => b.soldier(id)).filter(onField);
const show = (b, side, sq) => { for (const id of sq.vehicleId ? [sq.vehicleId] : sq.soldierIds) { b.visible[side].add(id); b.intel.seen[side][id] = { until: b.time + 2, by: 'drone:x', sq: 'x', esq: sq.id, check: b.time + 2 }; } };

test('a helicopter comes in from its own side, circles, leaves, and has to refuel', () => {
  const b = quiet(['rifle'], ['regular']); place(b, b.squads[1], 200, 60);
  assert.equal(b.cannotCall('blue', 'gunship'), null); assert.ok(call(b, 'blue', 'gunship', 120, 96).ok); assert.equal(b.battery('blue', 'gunship').missions, 1);
  assert.match(call(b, 'blue', 'gunship', 120, 96).reason, /in the air/); let first = null, on = 0, seen = [];
  run(b, 60, () => { const a = b.aircraft[0]; for (const e of b.drainEvents()) if (e.t === 'air') seen.push(e.what); if (!a) return; first ??= { x: a.x, t: b.time }; if (a.state === 'on') { on += 0.1; assert.ok(Math.hypot(a.x - 120, a.y - 96) < 40); } assert.ok(a.z > 15 && a.z < 40); });
  assert.ok(first.x < 0 && first.t < SUPPORT.gunship.delay, 'it comes from the west, before it is over the target'); assert.ok(on > 20 && on < 24, `on station for ${on} s`); assert.deepEqual(seen, ['in', 'out']); assert.equal(b.aircraft.length, 0);
  assert.match(b.cannotCall('blue', 'gunship'), /refuelling, back in \d+ s/); run(b, 50); assert.equal(b.cannotCall('blue', 'gunship'), null); assert.ok(call(b, 'blue', 'gunship', 120, 96).ok); run(b, 100); assert.match(b.cannotCall('blue', 'gunship'), /flown all their missions/); assert.equal(b.command('blue', { type: 'withdraw' }).ok, true); run(b, 200); assert.deepEqual(b.result.fireLosses, []);
});
test('without a unit in range there are no rockets and no helicopters, and the reason says so', () => {
  const b = quiet(['rifle'], ['regular'], { blueFire: { rockets: [], gunships: undefined } });
  assert.match(call(b, 'blue', 'rockets', 120, 96).reason, /No rocket battery/); assert.match(call(b, 'blue', 'gunship', 120, 96).reason, /No helicopters/); assert.equal(b.hasSupport('blue', 'rockets'), false); assert.equal(b.hasSupport('blue', 'artillery'), true);
  b.setFire('blue', FIRE()); assert.ok(call(b, 'blue', 'rockets', 120, 96).ok); assert.match(call(b, 'blue', 'rockets', 120, 96).reason, /has fired its salvo/); assert.equal(b.hasSupport('blue', 'rockets'), true);
  const old = new Battle({ ...makeSpec(['rifle'], ['regular']), fire: undefined }); assert.equal(old.cannotCall('blue', 'artillery'), null); assert.match(old.cannotCall('blue', 'gunship'), /No helicopters/);
});
test('it goes for the armour, and men in the open suffer', () => {
  let hulls = 0, men = 0; for (let seed = 1; seed <= 10; seed++) {
    const b = quiet(['rifle'], ['ifv', 'regular'], { seed }), [, ifv, sq] = b.squads; place(b, b.squads[0], 20, 60); place(b, ifv, 130, 90); place(b, sq, 118, 104); call(b, 'blue', 'gunship', 124, 96);
    run(b, 50, () => { show(b, 'blue', ifv); show(b, 'blue', sq); }); hulls += 1 - b.vehicles[0].hp / b.vehicles[0].maxHp; men += 5 - alive(b, sq).length;
  }
  assert.ok(hulls > 5, `armour lost ${hulls.toFixed(1)} of 10`); assert.ok(men >= 3 && men < 30, `${men} men of 50`);
});
test('air defence brings helicopters down for good, and the result says whose they were', () => {
  let down = 0, wrecks = 0; const n = 24; for (let seed = 1; seed <= n; seed++) {
    const b = quiet(['rifle'], ['aa'], { seed }); place(b, b.squads[1], 170, 96); b.vehicles[0].lookAt = 0; call(b, 'blue', 'gunship', 120, 96); const what = []; run(b, 60, () => { for (const e of b.drainEvents()) { if (e.t === 'air' && e.what !== 'hit') what.push(e.what); if (e.t === 'shot' && e.weapon === 'aagun' && e.z1 !== undefined) assert.ok(e.vis && e.z1 > 5 && e.z1 < 40, 'tracers climb into the sky for all to see'); if (e.weapon === 'heli_cannon' || e.weapon === 'heli_rocket') assert.ok(e.z0 > 10 && e.vis); } });
    if (!what.includes('down')) continue; down++; assert.ok(what.includes('crash')); assert.match(b.cannotCall('blue', 'gunship'), /shot down/); assert.ok(b.crashes.length <= 1); wrecks += b.crashes.length;
    b.command('blue', { type: 'withdraw' }); run(b, 200); assert.deepEqual(b.result.fireLosses, ['heli']);
  }
  assert.ok(down >= n * 0.45 && down <= n * 0.95, `${down} of ${n} shot down`); assert.ok(wrecks > down / 2, 'most of them come down on the field');
});
test('machine guns can drive it off', () => {
  let off = 0; for (let seed = 1; seed <= 12; seed++) {
    const b = quiet(['rifle'], ['technical', 'technical', 'mg'], { seed }); b.squads.slice(1).forEach((q, i) => place(b, q, 128 + i * 8, 80 + i * 14)); for (const v of b.vehicles) v.lookAt = 0; for (const s of b.soldiers) if (s.side === 'red') s.lookAt = 0; b.sides.blue.zone = null;
    call(b, 'blue', 'gunship', 128, 96); let left = null; run(b, 45, () => { const a = b.aircraft[0]; if (a && (a.state === 'out' || a.state === 'falling')) left ??= b.time; }); if (left !== null && left < 36) off++;
  }
  assert.ok(off >= 2 && off <= 11, `${off} of 12 driven off`);
});
test('a jet drops its bomb, unless air defence gets it first', () => {
  const lost = (flak, o = {}) => { let n = 0; for (let seed = 1; seed <= 50; seed++) { const b = quiet(['rifle'], [...Array(flak).fill('aa'), 'regular'], { seed, ...o }); if (o.hush) for (const s of b.soldiers) if (s.crew) Object.defineProperty(s, 'suppression', { get: () => 80, set() {} }); call(b, 'blue', 'airstrike', 130, 100); let bomb = false; run(b, 26, () => { for (const e of b.drainEvents()) if (e.t === 'explosion' && e.kind === 'bomb') bomb = true; }); if (!bomb) n++; } return n / 50; };
  assert.equal(lost(0), 0); const one = lost(1), two = lost(2), next = lost(0, { redFire: { airDefence: 1 } }); assert.ok(one > 0.42 && one < 0.78, `one ${one}`); assert.ok(two > one && two > 0.7 && two < 0.97, `two ${two}`); assert.ok(next > 0.1 && next < 0.42, `next door ${next}`);
  assert.equal(lost(1, { hush: true }), 0, 'a crew with its head down shoots at nothing');
});
test('air defence shoots down drones and gives itself away', () => {
  let n = 0; for (let seed = 1; seed <= 40; seed++) {
    const b = quiet(['rifle'], ['aa'], { seed }); place(b, b.squads[1], 170, 96); assert.equal(b.airThreat('blue'), null); call(b, 'blue', 'recon', 130, 96); let alive_ = 0; run(b, 32, () => { if (b.drones.length) alive_ = b.time; }); if (alive_ < 28) n++;
    if (alive_ < 28) assert.match(b.airThreat('blue'), /air defence/i); assert.equal(b.airThreat('red'), null);
  }
  assert.ok(n > 40 * 0.5 && n < 40 * 0.9, `${n} of 40 drones`);
});
test('a salvo sweeps open ground and does little to houses and bunkers', () => {
  const house = (m, x0, y0, w, h, floors = 1) => { const id = m.buildings.length; m.buildings.push({ id, x: x0, y: y0, w, h, name: 'the mill', floors, roof: 1 }); for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { m.set(x, y, x === x0 || y === y0 || x === x0 + w - 1 || y === y0 + h - 1 ? T.WALL : T.FLOOR); m.building[m.idx(x, y)] = id; } };
  const hurt = (map, seeds = 10) => { let n = 0, scared = 0, walls = 0; for (let seed = 1; seed <= seeds; seed++) { const b = quiet(['rifle'], ['regular', 'regular', 'regular'], { seed, map: map() }); b.squads.slice(1).forEach((q, i) => place(b, q, 128 + i * 5, 90 + i * 6)); const was = b.map.version; call(b, 'blue', 'rockets', 130, 96); let peak = 0; run(b, 30, () => { peak = Math.max(peak, ...b.squads.slice(1).map(q => q.suppression)); }); n += 15 - b.squads.slice(1).reduce((k, q) => k + alive(b, q).length, 0); scared += peak; walls += b.map.version - was; } return { n: n / seeds, scared: scared / seeds, walls: walls / seeds }; };
  const open = hurt(() => field()), indoors = hurt(() => field(m => house(m, 118, 84, 26, 26, 2))); assert.ok(open.n > 2 && open.n < 9, `${open.n} of 15 in the open`); assert.ok(open.scared > 50, `scared ${open.scared}`); assert.ok(indoors.n < open.n * 0.4, `${indoors.n} indoors`);
});
test('opening fire: planned before the battle, one target for each battery, taken back at no cost, and on the ground within 8 seconds', () => {
  const b = quiet(['rifle'], ['regular'], { begin: false, blueFire: { guns: [gun('guns'), gun('more')] } }), S = b.sides.blue; assert.match(call(b, 'red', 'artillery', 30, 96).reason, /once the battle begins/); assert.match(call(b, 'blue', 'gunship', 130, 96).reason, /once the battle begins/);
  assert.ok(call(b, 'blue', 'artillery', 150, 96).ok); assert.ok(call(b, 'blue', 'rockets', 200, 96).ok); assert.ok(call(b, 'blue', 'smoke', 60, 96).ok); assert.deepEqual([b.battery('blue', 'artillery').missions, b.battery('blue', 'rockets').missions], [4, 0]); assert.match(call(b, 'blue', 'artillery', 90, 96).reason, /Both batteries have a target already/); assert.deepEqual(S.planned.map(p => p.kind), ['artillery', 'rockets', 'smoke']); assert.match(call(b, 'blue', 'rockets', 200, 96).reason, /salvo/);
  assert.ok(b.command('blue', { type: 'unplan', index: 1 }).ok); assert.equal(b.battery('blue', 'rockets').missions, 1); assert.deepEqual(S.fired, ['guns', 'more']); assert.equal(b.command('blue', { type: 'unplan', index: 7 }).ok, false); assert.ok(call(b, 'blue', 'rockets', 190, 90).ok); assert.equal(S.pendingSupport.length, 0);
  b.command('blue', { type: 'begin' }); assert.equal(S.planned.length, 0); const sent = b.drainEvents().filter(e => e.t === 'support'); assert.equal(sent.length, 3); assert.ok(sent.every(e => e.opening && e.eta >= 3 && e.eta <= 8), JSON.stringify(sent.map(e => e.eta))); let first = null, bangs = 0; run(b, 16, () => { for (const e of b.drainEvents()) if (e.t === 'explosion') { bangs++; first ??= b.time; } }); assert.ok(first < 8, `first at ${first}`); assert.ok(bangs >= 30, `${bangs} explosions`);
  const again = Battle.replay(b.spec, b.log.filter(e => e.by !== 'ai'), { map: field(), until: b.time }); assert.equal(again.tick, b.tick);
});
test('an enemy who attacks plans his opening fire at the last moment, and a rebuilt battle is the same to the man', () => {
  let planned = 0; for (let seed = 1; seed <= 8; seed++) {
    const spec = makeSpec(['rifle', 'rifle', 'mg', 'aa', 'mortar'], ['regular', 'regular', 'regular', 'militia', 'mg', 'ifv', 'aa'], { seed, attacker: 'red', works: 1, shaken: { blue: 0.5 } }), b = new Battle(spec);
    assert.equal(b.sides.red.planned.length, 0, 'nothing to see before the battle'); b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); planned += b.log.filter(e => e.by === 'ai' && e.cmd.type === 'support').length;
    run(b, 120); if (b.phase === 'live') { call(b, 'blue', 'gunship', 200, 96); b.setFire('red', { ...FIRE(), rockets: [], airDefence: 1 }, 0); } run(b, 60);
    const { battle, run: go } = Battle.rerun(JSON.parse(JSON.stringify(spec)), JSON.parse(JSON.stringify(b.log.filter(e => e.by !== 'ai'))), b.tick); while (go(100)); assert.equal(battle.rng.s, b.rng.s); assert.deepEqual(battle.soldiers.map(s => [s.x, s.y, s.state, s.morale]), b.soldiers.map(s => [s.x, s.y, s.state, s.morale])); assert.deepEqual(battle.aircraft, b.aircraft);
  }
  assert.ok(planned >= 3, `${planned} opening calls in 8 battles`);
});
test('a shelled garrison is shaken, gets less from its works, and recovers in the end', () => {
  const start = k => { const b = new Battle(makeSpec(['rifle'], ['regular', 'regular', 'mg'], { works: 3, shaken: { red: k } })), red = b.soldiers.filter(s => s.side === 'red'), p = b.map.works.posts.find(q => q.kind === 'bunker') || b.map.works.posts[0]; return { b, morale: red.reduce((n, s) => n + s.morale, 0) / red.length, safe: exposure(b, { side: 'red', x: p.x, y: p.y, moving: false }), guns: b.supportDelay('red', 'artillery') }; };
  const calm = start(0), half = start(0.5), full = start(1); assert.ok(calm.morale > half.morale + 6 && half.morale > full.morale + 6, [calm, half, full].map(s => s.morale | 0).join()); assert.ok(full.safe > calm.safe + 0.2); assert.ok(full.guns > calm.guns && calm.guns < SUPPORT.artillery.delay, 'the guns behind field works were laid on the ways in'); assert.ok(full.b.shock('red') > 5); full.b.time = 600; assert.equal(full.b.shock('red'), 0); assert.equal(full.b.shock('blue'), 0);
});
test('task forces from two sides share the first ten places, start at their own edges, and go home that way', () => {
  const A = i => ({ type: ['rifle', 'mg', 'assault'][i % 3], groupId: 'a' }), B = i => ({ type: ['rifle', 'at', 'ifv'][i % 3], groupId: 'b', edge: 'north' }), blue = [...Array.from({ length: 9 }, (_, i) => A(i)), ...Array.from({ length: 5 }, (_, i) => B(i))];
  for (const kind of ['village', 'urban', 'farmland']) {
    const b = new Battle(makeSpec(blue.slice(0, 9).concat(blue.slice(9)), ['regular', 'regular', 'mg', 'militia'], { kind, seed: 8 })), mine = b.squadsOf('blue'), of = g => mine.filter(q => q.groupId === g);
    assert.equal(mine.length, MAX_FIELDED); assert.ok(of('b').length === 1 || of('b').length === 5, `${of('b').length} of the second`); // one is in the first ten already: the order of the world stands
    const S = b.sides.blue, north = S.zones.find(z => z.edge === 'north'); assert.equal(S.zones.length, 2); assert.equal(S.zones[0].edge, 'west');
    for (const q of of('b')) { assert.equal(q.edge, 'north'); assert.ok(q.y < north.h + 7 && q.x > north.x - 7 && q.x < north.x + north.w + 7, `${kind}: ${q.x | 0},${q.y | 0}`); assert.equal(b.zoneOf(q), north); }
    for (const q of of('a')) assert.ok(q.x < 30, `${kind}: ${q.x}`); for (const q of b.squadsOf('red')) assert.ok(Math.min(...b.soldiers.filter(s => s.side === 'blue').map(s => Math.hypot(s.x - q.x, s.y - q.y))) > 25, `${kind}: ${q.name} stands among the attackers`);
    const q = of('b')[0]; assert.match(b.command('blue', { type: 'deploy', squadId: q.id, x: 8, y: 96 }).reason, /comes in from the north/); assert.ok(b.command('blue', { type: 'deploy', squadId: q.id, x: north.x + 20, y: 9 }).ok || b.command('blue', { type: 'deploy', squadId: q.id, x: north.x + 60, y: 9 }).ok); b.orderRetreat(q, 'withdraw'); assert.ok(q.order.y < 16, 'home to the north');
    assert.ok(S.reserves.every(r => r.edge === (r.roster.groupId === 'b' ? 'north' : 'west')));
  }
  const all = new Battle(makeSpec(Array.from({ length: 10 }, (_, i) => A(i)).concat(Array.from({ length: 6 }, (_, i) => B(i))), ['regular'], { seed: 8 })); assert.equal(all.squadsOf('blue').filter(q => q.groupId === 'b').length, 5, 'nobody only watches');
});
test('the commander attacks from two sides when his men come in from two sides, and the defender minds both', () => {
  let two = 0, minded = 0; const n = 6; for (let seed = 1; seed <= n; seed++) {
    const team = (t, i) => (i % 2 ? { type: t, groupId: 'b', edge: 'north' } : { type: t, groupId: 'a' }), b = new Battle(makeSpec(['rifle', 'rifle', 'assault', 'assault', 'rifle', 'rifle', 'mg', 'mg'].map(team), ['regular', 'regular', 'regular', 'militia', 'mg', 'rpg'], { seed, kind: seed % 2 ? 'village' : 'farmland' })), lanes = b.commanders.red.lanes || [];
    if (new Set(lanes.map(L => { const p = L.lane[L.lane.length - 1]; return p.y < 40 ? 'north' : p.x < 60 ? 'west' : 'else'; })).size > 1) minded++;
    const ownJob = k => k.ids.length && new Set(k.ids.map(id => b.squad(id).edge)).size === 1; let split = false;
    b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); run(b, 60, () => { const e = b.commanders.blue.effort; if (e && new Set(e.groups.filter(ownJob).map(k => b.squad(k.ids[0]).edge)).size > 1) split = true; }); if (split) two++;
  }
  assert.ok(two >= n / 2, `both columns have a job of their own in ${two} of ${n}`); assert.ok(minded >= 1, 'the defender looks both ways');
});
test('a column that turns up before Begin starts at its own edge', () => {
  const b = new Battle(makeSpec(['rifle', 'rifle'], ['regular', 'mg'], { seed: 3 })), rng = new RNG(9); assert.ok(b.reinforce('blue', [makeSquad(rng, 'blue', 'rifle', 'Otter 1'), makeSquad(rng, 'blue', 'ifv', 'Otter 2')], 'south').ok);
  const late = b.squadsOf('blue').filter(q => q.edge === 'south'); assert.equal(late.length, 2); for (const q of late) assert.ok(q.y > 192 - 26, `${q.y}`); assert.equal(b.sides.blue.zones.length, 2); b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); run(b, 60);
  const c = Battle.replay(b.spec, b.log, { until: b.time }); assert.equal(c.rng.s, b.rng.s);
});
test('the recording knows where the aircraft were, and the debrief copes with all of it', () => {
  const b = quiet(['rifle', 'mg'], ['regular', 'aa']); place(b, b.squads[3], 160, 110); call(b, 'blue', 'gunship', 120, 96); call(b, 'red', 'airstrike', 20, 96); call(b, 'red', 'rockets', 30, 96); let where = null; run(b, 24, () => { if (Math.abs(b.time - 22) < 0.01) where = b.aircraft.filter(a => a.kind === 'gunship').map(a => [a.x, a.y]); });
  const s = sampleReplay(b.recorder, 22), a = s.aircraft.find(k => k.kind === 'gunship'); assert.ok(a && where && Math.hypot(a.x - where[0][0], a.y - where[0][1]) < 6, JSON.stringify([a, where])); assert.equal(a.side, 'blue'); assert.ok(a.z > 10); run(b, 60); b.command('blue', { type: 'withdraw' }); run(b, 200); assert.ok(Array.isArray(debrief(b)));
});
test('nobody flies into air defence he knows about', () => {
  let calls = 0; for (let seed = 1; seed <= 6; seed++) {
    const b = new Battle(makeSpec(['rifle', 'rifle', 'mg', 'ifv', 'aa'], ['regular', 'regular', 'militia', 'mg', 'ifv', 'aa'], { seed, attacker: seed % 2 ? 'red' : 'blue' })), ask = b._callSupport.bind(b);
    b._callSupport = (side, cmd) => { const known = b.airThreat(side), r = ask(side, cmd); if (r.ok && (cmd.kind === 'gunship' || cmd.kind === 'airstrike')) { calls++; assert.equal(known, null, `${side} ${cmd.kind}`); } return r; };
    b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); run(b, 400);
  }
  assert.ok(calls > 0, 'and yet they do fly');
});
test('a command vehicle steadies teams over a wide circle, brings the guns in sooner and closer, and is missed when it burns', () => {
  const b = quiet(['cmdv', 'rifle', 'rifle'], ['regular']), [cmd, near, far] = b.squads; place(b, cmd, 60, 96); place(b, near, 100, 96); place(b, far, 60, 160); run(b, 2); assert.equal(near.aura, true); assert.equal(far.aura, false);
  assert.equal(b.supportDelay('blue', 'artillery'), SUPPORT.artillery.delay - 3); assert.equal(b.supportDelay('blue', 'airstrike'), SUPPORT.airstrike.delay); assert.equal(b.supportDelay('red', 'artillery'), SUPPORT.artillery.delay); call(b, 'blue', 'artillery', 200, 60); assert.equal(b.drainEvents().find(e => e.t === 'support').eta, SUPPORT.artillery.delay - 3);
  const before = near.soldierIds.reduce((n, id) => n + b.soldier(id).morale, 0); hitVehicle(b, b.vehicle(cmd.vehicleId), 'atgm', { x: 100, y: 60, side: 'red', weapon: 'atgm' }); for (let i = 0; i < 8 && b.vehicle(cmd.vehicleId).state !== 'destroyed'; i++) hitVehicle(b, b.vehicle(cmd.vehicleId), 'atgm', { x: 100, y: 60, side: 'red', weapon: 'atgm' });
  assert.ok(near.soldierIds.reduce((n, id) => n + b.soldier(id).morale, 0) < before - 10); run(b, 2); assert.equal(near.aura, false); assert.ok(b.drainEvents().some(e => e.t === 'radio' && /command vehicle/.test(e.text)));
  const spread = who => { let n = 0, sum = 0; for (let seed = 1; seed <= 25; seed++) { const c = quiet([who, 'rifle'], ['regular'], { seed }); call(c, 'blue', 'artillery', 160, 96); const at = {}; run(c, 24, () => { for (const k of c.strikes) at[`${k.x}|${k.y}`] = Math.hypot(k.x - 160, k.y - 96); }); for (const d of Object.values(at)) { n++; sum += d; } } return sum / n; };
  const tight = spread('cmdv'), loose = spread('rifle'); assert.ok(tight < loose * 0.93, `${tight.toFixed(1)} m against ${loose.toFixed(1)} m`);
});
test('units of this round are complete: prices, crews, weapons', () => {
  for (const t of ['rockets', 'gunship', 'aa', 'cmdv']) { const d = UNIT_TYPES[t]; assert.ok(d.cost > 100 && d.desc.length > 20 && !/[\u2014!]/.test(d.desc), t); } assert.ok(UNIT_TYPES.rockets.offMap && UNIT_TYPES.gunship.offMap && UNIT_TYPES.gunship.air && !UNIT_TYPES.aa.offMap); void hitAircraft;
});
