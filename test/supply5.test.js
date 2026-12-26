// Round five of the campaign: shells beside the guns, supply trucks, convoys, supply lines, and the size of the battlefield.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, World, SHELLING } from '../src/world/world.js';
import { CONVOY, LOADS } from '../src/world/supply.js';
import { FIELDS } from '../src/core/constants.js';
import { Battle } from '../src/tactical/battle.js';

const HOUR = 20, clone = v => JSON.parse(JSON.stringify(v)), near = (a, b, d = 0.02) => assert.ok(Math.abs(a - b) <= d, `${a} instead of ${b}`);
function sandbox(seed = 2, o = {}) { const w = createWorld(seed, { size: 'small', ...o }); w.ai = {}; w.groups = []; w.convoys = []; w.reports = { blue: [], red: [] }; for (const s of ['blue', 'red']) { w.sides[s].points = 1400; w.sides[s].income = 0; } w.drainEvents(); return w; }
function put(w, side, tid, types = ['rifle', 'mg']) { const g = w.newGroup(side, tid); for (const t of types) g.squads.push(w.newSquad(side, t, g)); g.plan = [...types]; return g; }
const wait = (w, hours) => { for (let h = 0; h < hours - 1e-9; h += 0.1) w.step(0.1 * HOUR); }, told = (w, re) => w.drainEvents().some(e => re.test(e.text || ''));
// A town of ours without harbour or airfield, some way from the capital.
function inland(seed0 = 1) {
  for (let seed = seed0; seed < seed0 + 40; seed++) { const w = sandbox(seed), cap = w.sides.blue.capitalId, t = w.held('blue').find(q => !w.landing(q.id) && w.supplyOf(put(w, 'blue', q.id).id).path.length > 1); w.groups = []; if (t) return { w, t, cap: w.territory(cap) }; }
  throw new Error('no such world');
}
const gun = g => g.squads.find(q => q.type === 'battery'), truck = g => g.squads.find(q => q.type === 'truck');
// An enemy town far from all of ours, so that nothing gets through to it.
const deep = w => w.held('red').find(t => !t.capital && !t.neighbors.some(n => w.territory(n).owner === 'blue'));

test('everybody starts full, and the level decides about the enemy howitzers only', () => {
  for (const [level, n] of [['easy', 2], ['normal', 3], ['hard', 4]]) { const w = createWorld(3, { level }), of = side => w.groups.filter(g => g.side === side).flatMap(g => g.squads).filter(q => q.type === 'battery'); assert.ok(of('red').length && of('red').every(q => q.shells === n)); assert.ok(of('blue').every(q => q.shells === LOADS.battery)); }
  const w = createWorld(3), trucks = side => w.groups.filter(g => g.side === side && g.stores === 1).length; assert.equal(trucks('blue'), 1); assert.equal(trucks('red'), 1, 'both sides have lorries');
});
test('what a battle fires comes off the stock, and a battery without shells says so', () => {
  const { w, t } = inland(), g = put(w, 'blue', t.id, ['rifle', 'rifle', 'battery']), R = put(w, 'red', t.neighbors[0], ['regular', 'battery']); R.move = { from: t.neighbors[0], to: t.id, progress: 0.99, path: [t.id] }; wait(w, 0.2);
  const spec = w.battleSpec(t.id), e = spec.fire.blue.guns[0]; assert.equal(e.missions, 3); assert.equal(e.max, 3); assert.ok(e.skill > 0.2 && e.skill < 0.8); assert.equal(spec.supportPoints, undefined);
  w.applyResult({ winner: 'blue', reason: 'time', duration: 600, territoryId: t.id, survivors: clone(spec.forces), fired: { [gun(g).id]: 2, [gun(R).id]: 1, 'field:t1': 1 }, stats: {} });
  assert.equal(gun(g).shells, 1); if (gun(R)) assert.equal(gun(R).shells, 2); near(g.supply, 0.85); w.applyResult({}); gun(g).shells = 0; assert.equal(w.fireSupport(t.id, 'blue').guns[0].missions, 0, 'it is still there, with nothing to fire');
  const foe = w.territories.find(q => q.owner === 'red' && w.gunsFor(q.id, 'blue').length); if (foe) assert.match(w.canBombard(foe.id).reason, /out of shells/);
});
test('guns used somewhere else, or filled up in the meantime, are reported to a running battle', () => {
  const { w, t } = inland(), g = put(w, 'blue', t.id, ['rifle', 'battery']), R = put(w, 'red', t.neighbors[0], ['regular']); R.move = { from: t.neighbors[0], to: t.id, progress: 0.99, path: [t.id] }; wait(w, 0.2); const b = new Battle(w.battleSpec(t.id)); w.drainEvents();
  wait(w, 0.5); assert.ok(!w.drainEvents().some(e => e.t === 'fire'), 'nothing changes, nothing is said'); gun(g).shells = 1; wait(w, 0.2); const e = w.drainEvents().filter(q => q.t === 'fire' && q.side === 'blue'); assert.equal(e.length, 1); assert.equal(e[0].text, ''); assert.equal(e[0].fire.guns[0].missions, 1); b.setFire('blue', e[0].fire);
});
test('shelling a town takes one load from each battery', () => {
  const { w, t } = inland(), foe = w.territories.find(q => q.owner !== 'blue' && t.neighbors.includes(q.id)) || w.territory(t.neighbors[0]); foe.owner = 'red'; w.resupply(); t.supplied = true; const g = put(w, 'blue', t.id, ['rifle', 'battery', 'battery']); put(w, 'red', foe.id, ['regular']); const can = w.canBombard(foe.id); if (!can.ok) return assert.match(can.reason, /range/);
  assert.equal(can.shells, 2 * SHELLING.shells); g.squads[1].shells = 0; assert.equal(w.canBombard(foe.id).guns.length, 1, 'only who has shells'); assert.ok(w.command('blue', { type: 'bombard', territoryId: foe.id }).ok); assert.deepEqual(g.squads.map(q => q.shells), [undefined, 0, 2]);
});

test('who stands at a source fills up, at the capital twice as fast as at a port', () => {
  const { w, cap } = inland(), port = w.held('blue').find(q => w.landing(q.id) && !q.capital), a = put(w, 'blue', cap.id, ['rifle', 'battery', 'truck']), b = put(w, 'blue', port.id, ['rifle', 'battery', 'truck']); for (const g of [a, b]) { g.supply = 0.2; gun(g).shells = 0; truck(g).stores = 0; }
  wait(w, 2); near(a.supply, 0.7); near(b.supply, 0.45); near(a.stores, 0.5); near(b.stores, 0.25); assert.equal(gun(a).shells, 1); assert.equal(gun(b).shells, 0); wait(w, 2.1); assert.equal(a.supply, 1); assert.equal(gun(a).shells, 3); assert.equal(gun(a).fill, undefined); assert.equal(w.convoys.length, 0, 'nobody drives there'); assert.equal(w.supplyOf(a.id).state, 'full');
});
test('a convoy comes by itself, brings supplies and shells, and not more than every three hours', () => {
  const { w, t } = inland(), g = put(w, 'blue', t.id, ['rifle', 'battery']); wait(w, 2); assert.equal(w.convoys.length, 0, 'nothing missing, nothing sent'); g.supply = 0.3; gun(g).shells = 0; wait(w, 1); assert.equal(w.convoys.length, 1); w.drainEvents();
  const [c] = w.convoys, s = w.supplyOf(g.id); assert.equal(c.groupId, g.id); assert.equal(s.state, 'open'); assert.equal(s.path[0], c.from); assert.equal(s.path.at(-1), t.id); assert.equal(s.convoy.id, c.id); assert.equal(s.hours, null, 'nobody goes hungry on our own roads'); assert.deepEqual(s.shells, [0, 3]);
  let hours = 0, x = c.x, moved = 0; while (w.convoys.includes(c)) { wait(w, 0.1); hours += 0.1; if (w.convoys.includes(c)) { moved += Math.hypot(c.x - x, 0); x = c.x; } assert.ok(w.convoys.length <= 1); assert.ok(hours < 12); } assert.ok(hours < c.total + 0.3 && moved >= 0);
  assert.equal(gun(g).shells, 3); near(g.supply, 1, 0.12); assert.ok(!w.drainEvents().some(e => /convoy/i.test(e.text || '')), 'no word about a normal one'); assert.equal(w.convoys.length, 0);
  g.supply = 0.4; const at = g.fedAt; wait(w, Math.max(0, CONVOY.every - (w.time - at) - 0.2)); assert.equal(w.convoys.length, 0); wait(w, 4.2); assert.ok(g.fedAt - at >= CONVOY.every - 0.02);
});
test('a convoy is lost when the enemy takes the town it is in or stands on its road, and we hear about it once', () => {
  const start = () => { const f = inland(), g = put(f.w, 'blue', f.t.id, ['rifle']); g.supply = 0.3; wait(f.w, 1.1); f.w.drainEvents(); assert.equal(f.w.convoys.length, 1); return { ...f, g, c: f.w.convoys[0] }; };
  { const { w, c } = start(), next = c.path[0], R = put(w, 'red', c.last, ['regular']); R.move = { from: next, to: c.last, progress: 1 - c.progress - 0.02, path: [c.last] }; R.territoryId = next; wait(w, 0.1); assert.equal(w.convoys.length, 0); assert.ok(told(w, /supply convoy for .* was lost on the road to/)); }
  { const { w, c, g } = start(); c.at = c.path[0]; c.last = null; c.path = []; w.territory(c.at).owner = 'red'; g.territoryId = w.sides.blue.capitalId; wait(w, 0.2); assert.equal(w.convoys.length, 0); const l = w.drainEvents().filter(e => /convoy/.test(e.text || '')); assert.equal(l.length, 1); assert.match(l[0].text, /was lost at/); }
  { const w = sandbox(3), t = w.held('red').find(q => !w.landing(q.id)); if (t) { const g = put(w, 'red', t.id, ['regular']); g.supply = 0.3; wait(w, 1.1); if (w.convoys.length) { w.convoys[0].seen = false; assert.equal(w.convoysFor('blue').length, 0); w.convoys[0].at = w.sides.blue.capitalId; w.convoys[0].path = []; w.drainEvents(); wait(w, 0.2); assert.equal(w.convoys.length, 0); assert.ok(!told(w, /convoy/), 'his losses are his secret'); } } }
});
test('it follows a task force that has left, and goes home when there is no way any more', () => {
  const { w, t, cap } = inland(), g = put(w, 'blue', t.id, ['rifle']); g.supply = 0.3; wait(w, 1.1); assert.equal(w.convoys.length, 1); const before = g.supply; g.territoryId = cap.id; g.move = null; g.supply = 0.3; w.place(g); void before; wait(w, 6); assert.equal(w.convoys.length, 0); assert.ok(g.supply > 0.9);
  const v = inland(), h = put(v.w, 'blue', v.t.id, ['rifle']); h.supply = 0.3; wait(v.w, 1.1); h.territoryId = deep(v.w).id; h.inBattle = true; wait(v.w, 12); h.inBattle = false; assert.equal(v.w.convoys.length, 0, 'it does not wait for ever');
});

test('beyond our own roads: lorries make it last twice as long and keep the guns firing', () => {
  const life = types => { const w = sandbox(4), t = deep(w), g = put(w, 'blue', t.id, types); for (const q of w.territories) if (q.kind === 'farmland') q.kind = 'village'; let h = 0; const s = w.supplyOf(g.id); assert.equal(s.state, 'cut'); assert.ok(s.cut && s.path.includes(s.cut)); while (g.supply > 0.3 && h < 60) { t.capture = null; w.groups = [g]; g.squads.forEach(q => q.soldiers.forEach(m => { m.status = 'ok'; })); wait(w, 0.1); h += 0.1; } return { h, said: s.hours, g }; };
  const bare = life(['rifle', 'rifle']), fed = life(['rifle', 'rifle', 'truck']); near(bare.h, bare.said, 0.4); near(fed.h, fed.said, 0.4); assert.ok(fed.h > bare.h * 1.9 && fed.h < bare.h * 3, `${bare.h.toFixed(1)} and ${fed.h.toFixed(1)} hours`); assert.equal(fed.g.stores, 0);
  const w = sandbox(4), t = deep(w), g = put(w, 'blue', t.id, ['rifle', 'battery', 'truck']); gun(g).shells = 0; for (let i = 0; i < 30; i++) { t.capture = null; wait(w, 0.1); } assert.ok(gun(g).shells >= 2, `${gun(g).shells}`); assert.ok(g.stores < 0.5);
});
test('just past the front the line is thin: it loses more than it gets, but never runs dry', () => {
  const w = sandbox(3), t = w.territories.find(q => q.owner !== 'blue' && !q.capital && q.neighbors.some(n => w.territory(n).owner === 'blue' && w.territory(n).supplied)), g = put(w, 'blue', t.id); t.owner = 'red'; w.resupply(); const s = w.supplyOf(g.id); assert.equal(s.state, 'thin'); assert.equal(s.hours, null); assert.equal(s.cut, null); assert.equal(s.path.at(-1), t.id);
  for (let i = 0; i < 100; i++) { t.capture = null; wait(w, 0.1); } assert.ok(g.supply >= 0.44, `${g.supply}`);
});
test('the state of the line: full, open, cut', () => {
  const { w, t } = inland(), g = put(w, 'blue', t.id); assert.equal(w.supplyOf(g.id).state, 'full'); g.supply = 0.8; assert.equal(w.supplyOf(g.id).state, 'open'); assert.equal(w.supplyOf('g999'), null);
  for (const n of t.neighbors) w.territory(n).owner = 'red'; if (t.neighbors.includes(w.sides.blue.capitalId)) return; w.resupply(); const s = w.supplyOf(g.id); assert.equal(s.state, 'cut'); assert.ok(s.hours > 0 && s.hours < 12); assert.equal(s.from, null); assert.equal(w.territory(s.cut).owner, 'red');
});

test('lorries come along to a battle, but a town is not theirs to take or to hold', () => {
  const { w, t } = inland(), g = put(w, 'blue', t.id, ['truck']), foe = w.held('red')[0]; assert.match(w.command('blue', { type: 'move', groupId: g.id, to: foe.id }).reason, /Trucks cannot take a town alone/); const R = put(w, 'red', t.neighbors[0], ['regular']); R.move = { from: t.neighbors[0], to: t.id, progress: 0.99, path: [t.id] }; wait(w, 0.2); assert.ok(!w.group(g.id)); assert.equal(w.battles.length, 0); assert.ok(told(w, /supply trucks at .* overrun/));
  const v = inland(), h = put(v.w, 'blue', v.t.id, ['truck', ...Array(9).fill('rifle')]), k = put(v.w, 'blue', v.t.id, ['truck', ...Array(3).fill('rifle')]), Q = put(v.w, 'red', v.t.neighbors[0], ['regular']); Q.move = { from: v.t.neighbors[0], to: v.t.id, progress: 0.99, path: [v.t.id] }; wait(v.w, 0.2); const spec = v.w.battleSpec(v.t.id), f = spec.forces.blue;
  assert.equal(f.length, 14); assert.equal(f.findIndex(q => q.type === 'truck'), 12, 'behind everybody who fights'); assert.equal(f.filter(q => q.type === 'truck').length, 2); const home = clone(spec.forces); home.blue.find(q => q.id === truck(h).id).stores = 0.5; v.w.applyResult({ winner: 'blue', reason: 'time', duration: 9, territoryId: v.t.id, survivors: home, stats: {} }); near(truck(h).stores, 0.5, 0.05); assert.equal(truck(k).stores, 1);
});
test('the battlefield grows with the troops, and stays what it was', () => {
  const size = (ours, his, capital = false) => { const { w, t, cap } = inland(), at = capital ? cap : t, g = ours.map(n => put(w, 'blue', at.id, Array(n).fill('rifle'))), R = put(w, 'red', at.neighbors[0], Array(his).fill('regular')); R.move = { from: at.neighbors[0], to: at.id, progress: 0.99, path: [at.id] }; wait(w, 0.2); return { w, at, g, spec: w.battleSpec(at.id) }; };
  assert.deepEqual(size([4], 5).spec.field, FIELDS.small); assert.deepEqual(size([4], 6).spec.field, FIELDS.normal); assert.deepEqual(size([2], 2, true).spec.field, FIELDS.normal, 'a capital is never small'); assert.deepEqual(size([6, 6], 3).spec.field, FIELDS.normal); const { w, at, spec } = size([8, 6], 3); assert.deepEqual(spec.field, FIELDS.large);
  put(w, 'blue', at.neighbors[0], Array(9).fill('rifle')); assert.deepEqual(w.battleSpec(at.id).field, FIELDS.large); assert.deepEqual(World.fromJSON(clone(w)).battleSpec(at.id).field, FIELDS.large);
  const b = size([4], 3); const more = put(b.w, 'blue', b.at.id, Array(9).fill('rifle')); b.w.join(more, null); assert.deepEqual(b.w.battleSpec(b.at.id).field, FIELDS.small, 'late comers do not move the hedges');
});

test('saved in the middle of it, the war goes on exactly the same', () => {
  const w = createWorld(5, { size: 'normal', level: 'hard' }); for (const g of w.groups) { g.supply = 0.4; for (const q of g.squads) if (q.type === 'battery') q.shells = 0; } w.step(3 * HOUR); assert.ok(w.convoys.length > 1); const v = World.fromJSON(clone(w)); assert.equal(v.convoys.length, w.convoys.length); for (let i = 0; i < 40; i++) { w.step(5); v.step(5); w.drainEvents(); v.drainEvents(); } assert.equal(JSON.stringify(v), JSON.stringify(w));
});
test('a save from before the shells opens with full batteries and no convoys, and nonsense is dropped', () => {
  const w = createWorld(31); w.step(90); assert.ok(w.battles.length); const o = clone(w); delete o.convoys; for (const g of o.groups) { delete g.stores; delete g.fedAt; for (const q of g.squads) { delete q.shells; delete q.fill; delete q.stores; } } for (const b of o.battles) { b.supportPoints = { blue: 60, red: 40 }; b.shells = { blue: [], red: [] }; b.brought = {}; delete b.field; for (const s of ['blue', 'red']) for (const e of b.fire[s].guns) { delete e.missions; delete e.skill; } delete b.fire.blue.airfields; }
  const v = World.fromJSON(o), spec = v.battleSpec(v.battles[0].territoryId); assert.deepEqual(v.convoys, []); assert.ok(v.groups.flatMap(g => g.squads).filter(q => q.type === 'battery').every(q => q.shells === 3)); assert.equal(spec.field, undefined, 'its field stays small'); assert.equal(spec.supportPoints, undefined); assert.ok(spec.fire.blue.guns.every(e => e.missions === 3)); new Battle(spec); v.step(100);
  const junk = clone(createWorld(9)); junk.convoys = [{ id: 'c1' }, null, { id: 'c2', groupId: junk.groups[0].id, side: 'blue', from: 'atlantis', path: [] }]; assert.deepEqual(World.fromJSON(junk).convoys, []); junk.convoys = 'x'; assert.deepEqual(World.fromJSON(junk).convoys, []);
});
test('the enemy buys lorries, sends convoys, and keeps both within reason', () => {
  let convoys = 0, trucks = 0, most = 0, lines = 0, slow = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const w = createWorld(seed, { size: seed % 2 ? 'small' : 'normal', level: 'hard' }), known = new Set();
    while (w.time < 130 && !w.over) {
      const t0 = performance.now(); w.step(2); slow = Math.max(slow, performance.now() - t0); for (const c of w.convoys) if (!known.has(c.id)) { known.add(c.id); if (c.side === 'red') convoys++; } most = Math.max(most, w.convoys.length);
      for (const g of w.groups) { assert.ok(g.supply >= 0 && g.supply <= 1); for (const q of g.squads) { if (q.type === 'truck' && g.side === 'red' && !known.has(q.id)) { known.add(q.id); trucks++; } if (q.shells !== undefined) assert.ok(Number.isInteger(q.shells) && q.shells >= 0 && q.shells <= 4); } }
      for (const e of w.drainEvents()) if (/convoy/i.test(e.text || '')) lines++;
      for (const b of [...w.battles]) if (w.time - b.since > 9) { const s = clone(w.battleSpec(b.territoryId).forces), fired = {}; for (const side of ['blue', 'red']) { for (const q of s[side]) q.soldiers.forEach((m, i) => { if (i % 3 === 1) m.status = 'dead'; }); for (const e of w.fireSupport(b.territoryId, side).guns) fired[e.squadId] = e.missions; } w.applyResult({ winner: b.attacker === 'blue' ? 'red' : 'blue', reason: 'time', duration: 500, territoryId: b.territoryId, survivors: s, fired, stats: {} }); }
    }
  }
  assert.ok(convoys > 20 && trucks > 5, `${convoys} convoys, ${trucks} trucks`); assert.ok(most < 25, `${most} at once`); assert.ok(lines < 10, `${lines} lines`);
});
