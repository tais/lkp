// Round four of the campaign: raising task forces, transports, refilling, training, names and colours, shelling, fire support, map sizes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, World, SIZES, LEVELS, SHELLING, TRAINING, REACH } from '../src/world/world.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { MAX_GROUP_SQUADS } from '../src/core/constants.js';
import { TASK_FORCES } from '../src/data/names.js';

const HOUR = 20, clone = v => JSON.parse(JSON.stringify(v));
function sandbox(seed = 2, size = 'small') { const w = createWorld(seed, { size }); w.ai = {}; w.groups = []; w.reports = { blue: [], red: [] }; for (const s of ['blue', 'red']) { w.sides[s].points = 1400; w.sides[s].income = 0; } w.drainEvents(); return w; }
function put(w, side, tid, types = ['rifle', 'mg']) { const g = w.newGroup(side, tid); for (const t of types) g.squads.push(w.newSquad(side, t, g)); g.plan = [...types]; return g; }
const wait = (w, hours) => w.step(hours * HOUR), told = (w, re) => w.drainEvents().some(e => re.test(e.text || ''));
const site = (w, how, side = 'blue') => w.landingSites(side).find(t => w.landing(t.id) === how);
const men = g => g.squads.reduce((n, s) => n + s.soldiers.length, 0);
// A world with a working port and airfield for blue, and an own town with neither next to one of ours.
function base(seed0 = 1) {
  for (let seed = seed0; seed < seed0 + 40; seed++) { const w = sandbox(seed), sea = site(w, 'sea'), air = site(w, 'air'), inland = w.held('blue').find(t => !w.landing(t.id)); if (sea && air && inland) return { w, sea, air, inland, cap: w.territory(w.sides.blue.capitalId) }; }
  throw new Error('no such world');
}

// ---------- raising ----------
test('raising is one order: all of it or nothing, and it takes the time a ship, a plane or a truck needs', () => {
  const { w, sea, air, cap } = base(), purse = () => w.sides.blue.points, order = (t, units, more = {}) => w.command('blue', { type: 'raise', siteId: t.id, units, ...more });
  const units = ['rifle', 'rifle', 'mg'], can = w.canRaise(air.id, units), before = purse(), r = order(air, units); assert.ok(can.ok && r.ok); assert.equal(can.cost, r.cost); assert.equal(before - purse(), UNIT_TYPES.rifle.cost * 2 + UNIT_TYPES.mg.cost); assert.equal(can.hours, 1); assert.equal(can.by, 'air');
  assert.equal(w.canRaise(sea.id, ['tank']).hours, 2); assert.equal(w.canRaise(cap.id, ['tank']).hours, 0.5); assert.equal(w.groups.length, 0, 'nobody is there yet');
  const [t] = w.transports; assert.equal(t.by, 'air'); assert.equal(t.squads.length, 3); assert.equal(t.newGroup.name, r.name); assert.deepEqual(t.newGroup.plan, units); assert.ok(told(w, /flying in to/));
  const x0 = t.x, y0 = t.y; assert.ok(Math.min(x0, y0, w.w - x0, w.h - y0) < 30, 'planes come in from the edge of the map'); wait(w, 0.5); assert.ok(Math.hypot(t.x - x0, t.y - y0) > 20); assert.ok(Math.abs(t.left - 0.5) < 0.02);
  wait(w, 0.6); assert.equal(w.transports.length, 0); const g = w.group(r.newGroupId); assert.equal(g.territoryId, air.id); assert.equal(g.name, r.name); assert.deepEqual(g.plan, units); assert.deepEqual(g.squads.map(s => s.type), units); assert.ok(told(w, /is ready at/));
  for (const [t, list, more, why] of [[air, ['rifle', 'tank'], {}, /Too heavy/], [sea, ['gunship'], {}, /airfield or the capital/], [w.held('blue').find(q => !w.landing(q.id)), ['rifle'], {}, /Nothing can land/], [w.held('red')[0], ['rifle'], {}, /own ground/], [cap, [], {}, /Pick/], [cap, ['militia'], {}, /not available/], [cap, Array(11).fill('drone'), {}, /at most/], [cap, Array(8).fill('drone'), { groupId: g.id }, /room for 7/], [cap, ['zeppelin'], {}, /not available/], [cap, ['rifle'], { groupId: 'g99' }, /not your task force/]]) {
    const p = purse(), n = w.transports.length, q = order(t, list, more); assert.equal(q.ok, false); assert.match(q.reason, why); assert.equal(w.canRaise(t.id, list, more.groupId).reason, q.reason); assert.equal(purse(), p); assert.equal(w.transports.length, n); }
  w.sides.blue.points = 100; assert.match(order(cap, ['rifle', 'rifle']).reason, /20 more points/); assert.equal(purse(), 100, 'all or nothing');
});
test('a task force that is still on its way can be made bigger, also through another door', () => {
  const { w, sea, cap } = base(), r = w.command('blue', { type: 'raise', siteId: cap.id, units: ['rifle', 'mg'] }), q = w.command('blue', { type: 'raise', siteId: sea.id, units: ['tank'], groupId: r.newGroupId }); assert.ok(q.ok, q.reason); assert.equal(q.name, r.name); assert.equal(w.incoming(r.newGroupId).length, 2); assert.equal(w.canRaise(cap.id, Array(8).fill('drone'), r.newGroupId).ok, false);
  wait(w, 0.7); const g = w.group(r.newGroupId); assert.equal(g.squads.length, 2); assert.deepEqual([...g.plan].sort(), ['mg', 'rifle', 'tank']); wait(w, 2 + w.route('blue', sea.id, cap.id).hours); assert.equal(g.squads.length, 3); assert.equal(w.groups.length, 1); assert.deepEqual(g.squads.map(s => s.name), [1, 2, 3].map(i => `${g.name.replace('Task Force ', '')} ${i}`));
});
test('fresh squads drive on to their task force, follow it, and never come twice', () => {
  const { w, sea, inland } = base(), g = put(w, 'blue', inland.id), r = w.command('blue', { type: 'raise', siteId: sea.id, units: ['tank', 'rifle'], groupId: g.id }), t = w.transports[0]; assert.ok(r.ok); assert.ok(r.hours > 2 && r.hours < 2 + w.route('blue', sea.id, inland.id).hours); assert.deepEqual(g.plan, ['rifle', 'mg', 'tank', 'rifle']);
  wait(w, 2.05); assert.equal(t.by, 'road'); assert.equal(t.from, sea.id); wait(w, r.hours - 2); assert.equal(w.transports.length, 0); assert.equal(g.squads.length, 4); assert.ok(told(w, /have joined/)); assert.equal(new Set(g.squads.map(s => s.name)).size, 4);
  // Sent off in the meantime: the trucks catch up.
  const to = w.held('blue').find(q => q.id !== inland.id && w.route('blue', inland.id, q.id).hours > 2); w.command('blue', { type: 'raise', siteId: sea.id, units: ['rifle'], groupId: g.id }); wait(w, 1.5); w.command('blue', { type: 'move', groupId: g.id, to: to.id }); wait(w, 8); assert.equal(g.squads.length, 5); assert.equal(w.transports.length, 0);
});
test('they join a running battle at the edge they come from', () => {
  const { w, cap } = base(), t = w.held('blue').find(q => !q.capital && q.neighbors.some(n => w.territory(n).owner !== 'blue')), foe = t.neighbors.find(n => w.territory(n).owner !== 'blue'), g = put(w, 'blue', t.id), R = put(w, 'red', foe, ['regular', 'regular']);
  w.command('blue', { type: 'raise', siteId: cap.id, units: ['rifle', 'rifle'], groupId: g.id }); R.move = { from: foe, to: t.id, progress: 0.99, path: [t.id] }; wait(w, 0.2); assert.ok(g.inBattle); w.drainEvents(); wait(w, 9);
  const e = w.events.find(q => q.t === 'reinforce'); assert.ok(e, 'they reached the battle'); assert.equal(e.groupId, g.id); assert.equal(e.squads.length, 2); assert.ok(['west', 'east', 'north', 'south'].includes(e.edge)); assert.match(e.text, /Fresh troops for/); assert.equal(g.squads.length, 4); assert.equal(w.transports.length, 0);
});
test('no way through: they wait in the last town and say so, and go on when the road is open', () => {
  const { w, cap } = base(), t = w.held('blue').find(q => !q.capital && !q.neighbors.includes(cap.id)) || w.held('blue').find(q => !q.capital), g = put(w, 'blue', t.id); w.command('blue', { type: 'raise', siteId: cap.id, units: ['rifle'], groupId: g.id }); const owners = t.neighbors.map(n => [w.territory(n), w.territory(n).owner]);
  for (const [n] of owners) if (!n.capital) n.owner = 'red'; w.resupply(); w.drainEvents(); wait(w, 1);
  if (t.neighbors.includes(cap.id)) return; // the capital is next door: always a way
  const v = w.transports[0]; assert.equal(v.at, cap.id); assert.match(v.waiting, /No way through/); assert.ok(told(w, /cannot get through/)); for (const [n, was] of owners) n.owner = was; w.resupply(); wait(w, 6); assert.equal(g.squads.length, 3);
});
test('a task force that is gone or full leaves them on their own, as a new one', () => {
  const { w, cap, inland } = base(), g = put(w, 'blue', inland.id, ['rifle']); w.command('blue', { type: 'raise', siteId: cap.id, units: ['mg', 'at'], groupId: g.id }); g.squads = []; w.dropEmptyGroups(); wait(w, 1);
  assert.equal(w.groups.length, 1); const [n] = w.groups; assert.equal(n.territoryId, cap.id); assert.deepEqual(n.squads.map(s => s.type), ['mg', 'at']); assert.ok(n.squads.every((s, i) => s.name === `${n.name.replace('Task Force ', '')} ${i + 1}`)); assert.ok(told(w, /has been formed at/));
  const h = put(w, 'blue', cap.id, Array(9).fill('rifle')); w.command('blue', { type: 'raise', siteId: cap.id, units: ['mg'], groupId: h.id }); h.squads.push(w.newSquad('blue', 'rifle', h)); wait(w, 1); assert.equal(h.squads.length, 10); assert.equal(w.groups.length, 3);
});
test('a town that falls under them: they fight their way out or are lost with it', () => {
  const { w, sea } = base(), out = sea.neighbors.map(n => w.territory(n)); let away = 0, lost = 0;
  for (let i = 0; i < 6; i++) {
    const v = World.fromJSON(clone(w)); v.rng.s = i * 7919; const t = v.territory(sea.id), far = put(v, 'blue', v.sides.blue.capitalId); far.inBattle = true; v.command('blue', { type: 'raise', siteId: sea.id, units: ['rifle', 'rifle'] }); wait(v, 1.9); const tr = v.transports[0]; tr.newGroup = null; tr.groupId = far.id;
    for (const n of out) if (i < 3) v.territory(n.id).owner = 'red'; if (i >= 3) v.territory(out[0].id).owner = 'blue'; v.resupply(); wait(v, 0.12); tr.at = t.id; tr.from = null; t.owner = 'red'; v.drainEvents(); wait(v, 0.15);
    if (i < 3) { assert.equal(v.transports.length, 0); assert.ok(told(v, /were lost at/)); lost++; } else { assert.equal(v.transports.length, 1); assert.equal(tr.from, t.id); assert.ok(told(v, /fight their way out/)); assert.ok(tr.squads.reduce((n, s) => n + s.soldiers.length, 0) <= 10); away++; }
  }
  assert.equal(away + lost, 6);
});
test('no landing in the middle of a fight: another port or airfield, or they wait outside', () => {
  const { w, air } = base(), foe = w.held('red')[0]; w.command('blue', { type: 'raise', siteId: air.id, units: ['rifle'] }); put(w, 'red', air.id, ['regular']); air.owner = 'red'; w.resupply(); w.drainEvents(); wait(w, 1.1); assert.ok(foe); assert.ok(told(w, /cannot land at .* and will come in at/)); const t = w.transports[0]; assert.notEqual(t.siteId, air.id); wait(w, 0.7); assert.equal(w.groups.filter(g => g.side === 'blue').length, 1); assert.equal(w.groups.find(g => g.side === 'blue').territoryId, t.siteId);
});
test('troops gathering in a capital that is being taken fight for it', () => {
  const { w, cap } = base(); w.command('blue', { type: 'raise', siteId: cap.id, units: ['rifle', 'rifle', 'at'] }); const R = put(w, 'red', cap.id, ['regular']); R.cameFrom = cap.neighbors[0]; wait(w, 0.6);
  assert.ok(cap.battleId); const spec = w.battleSpec(cap.id); assert.equal(spec.attacker, 'red'); assert.equal(spec.forces.blue.length, 3);
});
test('ships keep to the water, and blue only hears about red transports where he has eyes', () => {
  let ways = 0; for (const size of ['small', 'normal']) for (let seed = 1; seed <= 4; seed++) { const w = sandbox(seed, size); for (const id of w.ports()) { const way = w.lane(id, 'sea'); if (way.length < 3) continue; ways++; const wet = way.slice(0, -1).filter(([x, y]) => w.landAt(x, y) < 0.02).length; assert.ok(wet >= (way.length - 1) * 0.9, `${size} ${seed} ${id}: ${wet} of ${way.length - 1} on water`); const [x, y] = way[0]; assert.ok(Math.min(x, y, w.w - x, w.h - y) < 45); } } assert.ok(ways > 12);
  const w = sandbox(3), cap = w.sides.red.capitalId; w.command('red', { type: 'raise', siteId: cap, units: ['regular'], by: 'ai' }); assert.ok(w.transports.length === 1); wait(w, 0.4); assert.ok(!w.territory(cap).neighbors.some(n => w.territory(n).owner === 'blue')); assert.equal(w.transportsFor('blue').length, 0); assert.ok(!w.drainEvents().some(e => e.side === 'red'));
  const near = w.territory(w.territory(cap).neighbors[0]); near.owner = 'blue'; w.command('red', { type: 'raise', siteId: cap, units: ['regular', 'regular'], by: 'ai' }); let heard = false; for (let i = 0; i < 12 && !heard; i++) { w.command('red', { type: 'raise', siteId: cap, units: ['militia'], by: 'ai' }); wait(w, 0.4); heard = w.transportsFor('blue').length > 0 || told(w, /Fresh enemy troops/); } assert.ok(heard);
});

// ---------- refilling ----------
test('refill brings men, spare parts and lost squads in one order, and the plan never shrinks by losses', () => {
  const { w, cap } = base(), g = put(w, 'blue', cap.id, ['rifle', 'mg', 'ifv', 'at']); assert.match(w.refillBill(g.id).block, /complete/); g.squads.pop(); g.squads[0].soldiers.splice(2, 2); g.squads[1].soldiers[1].status = 'wounded'; g.squads[2].vehicle.hp = 0.5;
  const bill = w.refillBill(g.id); assert.deepEqual({ men: bill.men, wounded: bill.wounded, repairs: bill.repairs, squads: bill.squads, block: bill.block, siteId: bill.siteId }, { men: 2, wounded: 1, repairs: 1, squads: ['at'], block: null, siteId: cap.id }); assert.equal(bill.cost, w.replaceBill(g.id).cost + UNIT_TYPES.at.cost); assert.equal(bill.hours, 0.5);
  const p = w.sides.blue.points, r = w.command('blue', { type: 'refill', groupId: g.id }); assert.ok(r.ok); assert.equal(p - w.sides.blue.points, bill.cost); assert.equal(r.spent, bill.cost); assert.equal(r.short, 0); assert.equal(g.squads[0].soldiers.length, 5, 'the men are there at once in a depot'); assert.equal(g.squads[2].vehicle.hp, 1);
  assert.match(w.refillBill(g.id).block, /on their way/); assert.match(w.command('blue', { type: 'refill', groupId: g.id }).reason, /on their way/); wait(w, 0.7); assert.deepEqual(g.squads.map(s => s.type), ['rifle', 'mg', 'ifv', 'at']); assert.deepEqual([...g.plan].sort(), ['at', 'ifv', 'mg', 'rifle']); wait(w, 3); assert.match(w.refillBill(g.id).block, /complete/);
});
test('on the march the replacements come by truck, and what cannot be used any more is paid back', () => {
  const { w, cap, inland } = base(), far = w.held('blue').map(t => ({ t, r: w.route('blue', cap.id, t.id) })).sort((a, b) => b.r.hours - a.r.hours)[0], g = put(w, 'blue', cap.id, ['rifle', 'rifle', 'tank']); assert.ok(inland); g.squads[0].soldiers.splice(1, 3); g.squads.splice(2, 1);
  w.command('blue', { type: 'move', groupId: g.id, to: far.t.id }); wait(w, 0.3); const bill = w.refillBill(g.id); assert.equal(bill.block, null); assert.ok(bill.sites.length >= 1); const r = w.command('blue', { type: 'refill', groupId: g.id }); assert.ok(r.ok); assert.equal(g.squads[0].soldiers.length, 2, 'not yet'); assert.equal(w.transports.reduce((n, t) => n + t.men, 0), 3); assert.equal(w.replaceBill(g.id).men, 0, 'nobody pays twice');
  wait(w, 9); assert.equal(g.squads[0].soldiers.length, 5); assert.equal(g.squads.length, 3); assert.equal(w.transports.length, 0);
  const h = put(w, 'blue', cap.id, ['rifle']); h.squads[0].soldiers.splice(1, 4); w.command('blue', { type: 'move', groupId: h.id, to: far.t.id }); wait(w, 0.2); w.command('blue', { type: 'refill', groupId: h.id }); const p = w.sides.blue.points, paid = w.transports[0].jobs.reduce((n, j) => n + j.cost, 0); w.sides.blue.income = 0; for (const t of w.territories) t.income = 0; h.squads = []; w.dropEmptyGroups(); wait(w, 3); assert.equal(w.transports.length, 0); assert.equal(w.sides.blue.points, p + paid);
});
test('with half the money half of it comes, cut off nothing comes, and a group can look after itself', () => {
  const { w, cap, inland } = base(), g = put(w, 'blue', cap.id, ['rifle', 'rifle', 'tank']); g.squads[0].soldiers.splice(1, 2); g.squads.pop(); w.sides.blue.points = 40; const r = w.command('blue', { type: 'refill', groupId: g.id }); assert.ok(r.ok); assert.ok(r.spent > 0 && r.short >= 250); assert.ok(told(w, /points short for the rest/)); assert.match(w.command('blue', { type: 'refill', groupId: g.id }).reason, /more points/);
  const h = put(w, 'blue', inland.id, ['rifle', 'rifle']); h.squads.pop(); w.sides.blue.points = 500; const owners = w.held('blue').filter(t => t !== inland && !t.capital); for (const t of owners) t.owner = 'red'; if (!inland.neighbors.includes(cap.id)) { w.resupply(); assert.match(w.refillBill(h.id).block, /No harbour or airfield/); } for (const t of owners) t.owner = 'blue'; w.resupply();
  assert.ok(w.command('blue', { type: 'auto', groupId: h.id, on: true }).ok); assert.ok(h.autoRefill); wait(w, 8); assert.equal(h.squads.length, 2); assert.equal(g.squads.length, 2, 'the other one waits for an order'); assert.ok(w.command('blue', { type: 'auto', groupId: h.id, on: false }).ok); assert.equal(h.autoRefill, false);
});
test('the plan grows when squads are added, and moves along with them', () => {
  const { w, cap } = base(), g = put(w, 'blue', cap.id, ['rifle', 'mg', 'at']), sorted = q => [...q.plan].sort().join(); w.command('blue', { type: 'recruit', territoryId: cap.id, unit: 'sniper', groupId: g.id }); assert.equal(sorted(g), 'at,mg,rifle,sniper');
  const s = w.command('blue', { type: 'split', groupId: g.id, squadIds: [g.squads[0].id, g.squads[1].id] }), h = w.group(s.groupId); assert.equal(sorted(h), 'mg,rifle'); assert.equal(sorted(g), 'at,sniper'); w.command('blue', { type: 'transfer', squadId: g.squads[0].id, toGroupId: h.id }); assert.equal(sorted(h), 'at,mg,rifle'); assert.equal(sorted(g), 'sniper');
  w.command('blue', { type: 'merge', groupId: g.id, toGroupId: h.id }); assert.equal(sorted(h), 'at,mg,rifle,sniper'); w.command('blue', { type: 'disband', squadId: h.squads[0].id }); assert.equal(h.plan.length, 3); h.squads.pop(); assert.equal(w.refillBill(h.id).squads.length, 1); assert.ok(h.plan.length <= MAX_GROUP_SQUADS);
});

// ---------- names and colours ----------
test('squads are called after their task force, with the lowest free number; colours differ', () => {
  const { w, cap } = base(), g = put(w, 'blue', cap.id, ['rifle', 'mg', 'at']), n = g.name.replace('Task Force ', ''); assert.deepEqual(g.squads.map(s => s.name), [1, 2, 3].map(i => `${n} ${i}`));
  g.squads.splice(1, 1); w.command('blue', { type: 'recruit', territoryId: cap.id, unit: 'mg', groupId: g.id }); assert.equal(g.squads.at(-1).name, `${n} 2`); const h = w.group(w.command('blue', { type: 'transfer', squadId: g.squads[0].id }).groupId); assert.equal(h.squads[0].name, `${h.name.replace('Task Force ', '')} 1`);
  w.command('blue', { type: 'transfer', squadId: h.squads[0].id, toGroupId: g.id }); assert.equal(g.squads.at(-1).name, `${n} 1`); assert.match(put(w, 'red', w.sides.red.capitalId, ['regular']).squads[0].name, /^[A-Z][a-z]+ \d$/);
  while (w.groups.filter(q => q.side === 'blue').length < 12) put(w, 'blue', cap.id, ['drone']); const mine = w.groups.filter(q => q.side === 'blue'); assert.equal(new Set(mine.slice(0, 8).map(q => q.color)).size, 8); for (let i = 1; i < mine.length; i++) assert.notEqual(mine[i].color, mine[i - 1].color); assert.ok(mine.every(q => q.color >= 0 && q.color < 8));
  assert.equal(new Set(TASK_FORCES).size, 24); assert.equal(new Set(mine.map(q => q.name)).size, 12);
  assert.equal(w.command('blue', { type: 'raise', siteId: cap.id, units: ['drone'], name: ' Wolf<b> pack ' }).name, 'Task Force Wolfb pack'); assert.match(w.command('blue', { type: 'raise', siteId: cap.id, units: ['drone'], name: 'Wolfb pack' }).name, /^Task Force (?!Wolf)/, 'nobody shares a name');
});

// ---------- training ----------
test('training: eight quiet hours, ten points a squad, and an end to what drill can teach', () => {
  const { w, cap } = base(), g = put(w, 'blue', cap.id, ['rifle', 'mg', 'sniper']); for (const m of g.squads[0].soldiers) m.xp = 0.2; for (const m of g.squads[1].soldiers) m.xp = 0.5; for (const m of g.squads[2].soldiers) m.xp = 0.7;
  const bill = w.trainBill(g.id); assert.deepEqual(bill, { squads: 2, cost: 2 * TRAINING.price, hours: 8, block: null }); const p = w.sides.blue.points; assert.ok(w.command('blue', { type: 'train', groupId: g.id }).ok); assert.equal(p - w.sides.blue.points, 20); assert.match(w.command('blue', { type: 'train', groupId: g.id }).reason, /already/); wait(w, 4); assert.ok(Math.abs(g.training.left - 4) < 0.11); assert.equal(g.training.total, 8);
  wait(w, 4.2); assert.equal(g.training, null); assert.ok(g.squads[0].soldiers.every(m => Math.abs(m.xp - 0.35) < 1e-9)); assert.ok(g.squads[1].soldiers.every(m => m.xp === TRAINING.top)); assert.ok(g.squads[2].soldiers.every(m => m.xp === 0.7)); assert.ok(told(w, /finished training/));
  w.command('blue', { type: 'train', groupId: g.id }); const q = w.sides.blue.points; w.command('blue', { type: 'move', groupId: g.id, to: cap.neighbors.find(n => w.territory(n).owner === 'blue') }); wait(w, 0.2); assert.equal(g.training, null); assert.ok(w.sides.blue.points <= q + 60); assert.ok(told(w, /broken off its training/)); assert.match(w.command('blue', { type: 'train', groupId: g.id }).reason, /on the move/);
});

// ---------- fire from a distance ----------
// An enemy town and one of ours next to it, within reach of the guns. The map is made to fit.
const near = w => { const l = w.links.find(q => { const a = w.territory(q.a), b = w.territory(q.b); return !a.capital && !b.capital && b.neighbors.length > 1 && Math.hypot(a.x - b.x, a.y - b.y) < REACH.guns; }), t = w.territory(l.a), q = w.territory(l.b); t.owner = 'red'; q.owner = 'blue'; w.resupply(); q.supplied = true; return [t, q]; };
test('fire support: guns, rockets, helicopters and air defence, each with its own reach', () => {
  const { w, cap, air } = base(), [t] = near(w), far = w.held('blue').map(q => ({ q, d: Math.hypot(q.x - t.x, q.y - t.y) })), at = (lo, hi) => far.find(e => e.d > lo && e.d < hi), mid = at(REACH.guns, REACH.rockets); if (mid) { const g = put(w, 'blue', mid.q.id, ['rifle', 'battery', 'rockets']), f = w.fireSupport(t.id, 'blue'); assert.equal(f.guns.length, 0); assert.deepEqual(f.rockets.map(e => e.squadId), [g.squads[2].id]); assert.equal(f.rockets[0].place, mid.q.name); w.groups = []; }
  const h = put(w, 'blue', air.id, ['gunship']), reach = Math.hypot(air.x - t.x, air.y - t.y) < REACH.gunships; assert.equal(w.fireSupport(t.id, 'blue').gunships.length, reach ? 1 : 0); assert.equal(w.fireSupport(air.id, 'blue').gunships.length, 1); h.territoryId = w.held('blue').find(q => q !== air && !q.capital).id; assert.equal(w.fireSupport(air.id, 'blue').gunships.length, 0, 'only from an airfield or the capital'); h.territoryId = cap.id; assert.equal(w.fireSupport(cap.id, 'blue').gunships.length, 1);
  const f = w.fireSupport(t.id, 'blue'); assert.equal(f.fields, f.airfields.length); assert.deepEqual(f.airfields.map(e => e.id), [`field:${air.id}`]); assert.equal(f.airfields[0].place, air.name);
});
test('air defence next door covers a town, and helicopters that are shot down are lost for good', () => {
  const { w, cap } = base(), pair = w.territories.flatMap(a => w.territories.filter(b => b !== a && Math.hypot(a.x - b.x, a.y - b.y) < REACH.airDefence).map(b => [a, b]))[0]; if (pair) { put(w, 'red', pair[0].id, ['regular', 'aa']); assert.equal(w.fireSupport(pair[1].id, 'red').airDefence, 1); assert.equal(w.fireSupport(pair[0].id, 'red').airDefence, 0, 'there it is on the field itself'); w.groups = []; }
  const g = put(w, 'blue', cap.id, ['gunship', 'rifle']), t = w.held('blue').find(q => !q.capital), a = put(w, 'blue', t.id), r = put(w, 'red', t.neighbors.find(n => w.territory(n).owner !== 'blue') || t.neighbors[0], ['regular']); r.move = { from: r.territoryId, to: t.id, progress: 0.99, path: [t.id] }; wait(w, 0.2); assert.ok(a.inBattle); const spec = w.battleSpec(t.id), res = w.applyResult({ winner: 'blue', reason: 'time', duration: 9, territoryId: t.id, survivors: clone(spec.forces), fireLosses: [g.squads[0].id], stats: {} });
  assert.deepEqual(g.squads.map(s => s.type), ['rifle']); assert.equal(res.change.losses.aircraft, 1); assert.ok(told(w, /lost its attack helicopters/)); assert.deepEqual(w.refillBill(g.id).squads, ['gunship']);
});
test('shelling a town: who can, what it costs, what it does, and what blue is told about it', () => {
  let hit = 0, all = 0, worksLost = 0, runs = 0;
  for (let i = 0; i < 24; i++) {
    const w = sandbox(1 + i % 3), pair = near(w); if (!pair) continue; const [t, q] = pair; if (!q.supplied) continue; w.rng.s = 1000 + i * 77; assert.match(w.canBombard(t.id).reason, /No battery/); const g = put(w, 'blue', q.id, ['rifle', 'battery']), R = put(w, 'red', t.id, Array(8).fill('regular')), dug = i % 2; t.works = { level: dug ? 2 : 0, job: null, seen: 2 };
    const can = w.canBombard(t.id), n = men(R); assert.ok(can.ok, can.reason); assert.equal(can.cost, SHELLING.price); assert.equal(can.guns[0].squadId, g.squads[1].id); assert.match(w.canBombard(q.id).reason, /our own/); const p = w.sides.blue.points; assert.ok(w.command('blue', { type: 'bombard', territoryId: t.id }).ok); assert.equal(w.sides.blue.points, p - 35); assert.equal(g.squads[1].shells, 2, 'it costs shells as well'); assert.equal(w.shellings.length, 1); assert.match(w.canBombard(t.id).reason, /already/);
    wait(w, 2.1); assert.equal(w.shellings.length, 0); const sick = R.squads.flatMap(s => s.soldiers).filter(m => m.status === 'wounded').length, dead = n - men(R); if (!dug) { hit += sick + dead; all += n; } else { runs++; if (t.works.level < 2) worksLost++; }
    const e = w.drainEvents().filter(x => x.t === 'bombard'); assert.equal(e.length, 2); assert.equal(e[1].phase, 'end'); assert.ok(!e[1].text.includes(`${dead} killed`)); assert.ok(e.every(x => x.text.length < 170)); assert.match(w.canBombard(t.id).reason, /hours of rest/); assert.ok(g.squads[1].restUntil > w.time + 5);
    // The garrison is shaken for the next hours.
    g.move = { from: q.id, to: t.id, progress: 0.999, path: [t.id] }; g.territoryId = q.id; if (!w.link(q.id, t.id)) continue; wait(w, 0.1); const spec = w.battleSpec(t.id); assert.ok(spec.shaken.red > 0.3 && spec.shaken.red <= 1); assert.equal(spec.shaken.blue, undefined);
  }
  assert.ok(hit / all > 0.045 && hit / all < 0.125, `${(hit / all * 100).toFixed(1)}% hit in the open`); assert.ok(worksLost / runs > 0.1 && worksLost / runs < 0.7, `${worksLost} of ${runs}`);
});
test('blue hears it when the enemy shells him, and a gun that leaves stops firing', () => {
  const w = sandbox(1), [t, q] = near(w), g = put(w, 'blue', q.id, ['rifle', 'rifle']); put(w, 'red', t.id, ['regular', 'battery']); assert.ok(w.command('red', { type: 'bombard', territoryId: q.id, by: 'ai' }).ok); assert.match(w.drainEvents().find(e => e.t === 'bombard').text, /Shells are falling on .*\. Enemy guns, from the/); assert.ok(g); wait(w, 2.2); assert.ok(told(w, /shelling of .* has stopped/));
  const v = sandbox(1), [a, b] = near(v), h = put(v, 'blue', b.id, ['rifle', 'battery']); put(v, 'red', a.id, ['regular']); v.command('blue', { type: 'bombard', territoryId: a.id }); v.command('blue', { type: 'move', groupId: h.id, to: v.sides.blue.capitalId }); wait(v, 0.3); assert.equal(v.shellings.length, 0); assert.equal(v.group(v.groups[1].id).squads[0].soldiers.length, 5);
});

// ---------- sizes and saves ----------
test('three sizes of war, with honest numbers', () => {
  for (const [size, towns, need, w0, h0, blue] of [['small', 14, 11, 4000, 2400, 3], ['normal', 20, 16, 4700, 2820, 4], ['large', 26, 20, 5300, 3180, 6]]) {
    const w = createWorld(7, { size }), red = Math.round(LEVELS.normal.groups * blue / 3); assert.equal(w.size, size); assert.equal(w.territories.length, towns); assert.equal(w.standing().need, need); assert.deepEqual([w.w, w.h], [w0, h0]); assert.equal(w.groups.filter(g => g.side === 'blue').length, blue); assert.equal(w.groups.filter(g => g.side === 'red').length, red);
    assert.match(SIZES[size].desc, new RegExp(`${towns} towns, ${need} to win`)); assert.ok(!/[\u2013\u2014]/.test(SIZES[size].desc)); assert.equal(World.fromJSON(clone(w)).size, size); assert.equal(World.fromJSON(clone(w)).landAt(2000, 1200), w.landAt(2000, 1200)); assert.ok(w.landingSites('blue').length >= 2 && w.landingSites('red').length >= 2);
    for (const g of w.groups) { assert.deepEqual(g.plan, g.squads.map(s => s.type)); assert.ok(w.territory(g.territoryId)); }
  }
  assert.equal(createWorld(7).size, 'normal'); assert.equal(createWorld(7, { size: 'planet' }).size, 'normal');
});
test('a save from before all this opens as a small war and gets what it lacks', () => {
  const o = clone(createWorld(9, { size: 'small' })); for (const k of ['size', 'w', 'h', 'transports', 'shellings']) delete o[k]; for (const g of o.groups) { for (const k of ['color', 'plan', 'training', 'autoRefill']) delete g[k]; g.squads.forEach((s, i) => { s.name = `Viper ${i}`; }); } for (const t of o.territories) delete t.port; o.ai.red.orders = [{ groupId: o.groups.at(-1).id, to: o.sides.blue.capitalId, at: 7 }];
  const w = World.fromJSON(o), blue = w.groups.filter(g => g.side === 'blue'); assert.equal(w.size, 'small'); assert.deepEqual([w.w, w.h, w.need], [4000, 2400, 11]); assert.equal(new Set(blue.map(g => g.color)).size, blue.length); for (const g of w.groups) assert.deepEqual(g.plan, g.squads.map(s => s.type)); assert.equal(blue[0].squads[0].name, 'Viper 0'); assert.deepEqual(w.transports, []);
  w.step(300); assert.ok(w.time > 20); assert.ok(w.battles.length); // it plays on
  const junk = clone(createWorld(9)); junk.transports = [{ id: 'v1' }, null]; junk.shellings = 'x'; junk.size = 7; const v = World.fromJSON(junk); assert.deepEqual(v.transports, []); assert.deepEqual(v.shellings, []);
});
test('a war with everything on the road is saved and goes on exactly the same', () => {
  const w = createWorld(4, { size: 'normal', level: 'hard' }), cap = w.sides.blue.capitalId; w.sides.blue.points = 900; w.command('blue', { type: 'raise', siteId: cap, units: ['rifle', 'tank'] }); const s = site(w, 'air') || site(w, 'sea'); w.command('blue', { type: 'raise', siteId: s.id, units: ['rifle'], groupId: w.groups[1].id }); w.step(15); const v = World.fromJSON(clone(w));
  for (let i = 0; i < 60; i++) { w.step(5); v.step(5); w.drainEvents(); v.drainEvents(); } assert.equal(JSON.stringify(v), JSON.stringify(w));
});

// ---------- the enemy ----------
test('the enemy lives by the same rules: ships and trucks, training, shelling, and new weapons as the war goes on', () => {
  const seen = { transports: 0, road: 0, training: 0, shelling: 0, joint: 0 }, special = { aa: 0, rockets: 0, gunship: 0, battery: 0 }; let spent = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const w = createWorld(seed, { size: seed % 2 ? 'small' : 'normal', level: 'hard' }), known = new Set(), types = new Set();
    while (w.time < 170 && !w.over) {
      const p = w.sides.red.points; w.step(4); if (w.sides.red.points < p) spent++; assert.ok(w.sides.red.points >= 0);
      for (const t of w.transports) if (t.side === 'red') { if (!known.has(t.id)) { known.add(t.id); seen.transports++; assert.ok(t.squads.filter(q => UNIT_TYPES[q.type].aura).length <= 1, 'one command unit is enough'); } if (t.from && !known.has(`${t.id}r`)) { known.add(`${t.id}r`); seen.road++; } }
      for (const g of w.groups) if (g.side === 'red') { if (g.training && !known.has(`${g.id}t`)) { known.add(`${g.id}t`); seen.training++; } for (const s of g.squads) types.add(s.type); }
      for (const s of w.shellings) if (s.side === 'red' && !known.has(s.id)) { known.add(s.id); seen.shelling++; }
      for (const e of w.drainEvents()) if (e.side === 'red') assert.ok(['battle', 'reinforce', 'capture', 'win', 'fire', 'bombard'].includes(e.t), `${e.t}: ${e.text}`);
      // The ground stays where it is, so both sides keep fighting for it.
      for (const b of [...w.battles]) if (w.time - b.since > 9) { const s = clone(w.battleSpec(b.territoryId).forces); for (const side of ['blue', 'red']) for (const q of s[side]) q.soldiers.forEach((m, i) => { if (i % 3 === 1) m.status = 'dead'; }); w.applyResult({ winner: b.attacker === 'blue' ? 'red' : 'blue', reason: 'time', duration: 9, territoryId: b.territoryId, survivors: s, stats: {} }); }
    }
    for (const k in special) if (types.has(k)) special[k]++;
  }
  assert.ok(seen.transports > 40 && seen.road > 10 && seen.training >= 2 && seen.shelling >= 3 && spent > 60, JSON.stringify(seen)); assert.ok(special.aa >= 3 && special.gunship >= 1 && special.battery >= 5 && special.rockets >= 1, JSON.stringify(special));
});
test('helicopters alone are told what they are for', () => {
  const w = createWorld(97), cap = w.territory(w.sides.blue.capitalId), g = w.groups.find(q => q.side === 'blue' && q.squads.length), sq = JSON.parse(JSON.stringify(g.squads[0])); g.move = null; g.territoryId = cap.id; w.place(g);
  const goal = w.territories.find(t => t.owner !== 'blue' && w.route('blue', cap.id, t.id)), say = types => { g.squads = types.map((type, i) => ({ ...JSON.parse(JSON.stringify(sq)), id: `x${i}`, type })); return w.command('blue', { type: 'move', groupId: g.id, to: goal.id }).reason; };
  assert.match(say(['gunship']), /^Helicopters cannot take a town alone.*airfield/); assert.match(say(['battery']), /^Guns cannot/); assert.match(say(['battery', 'gunship']), /^Guns and helicopters cannot/); assert.match(say(['truck']), /^Trucks cannot/);
});
test('three batteries shell a town, or all of them when he asks for it', () => {
  let hit = 0, men = 0; for (let i = 0; i < 6; i++) {
    const w = sandbox(1 + i % 3), pair = near(w); if (!pair) continue; const [t, q] = pair; w.rng.s = 500 + i * 31; w.sides.blue.points = 2000; put(w, 'blue', q.id, ['rifle', ...Array(7).fill('battery')]); put(w, 'blue', q.id, ['rifle', ...Array(7).fill('rockets')]); const R = put(w, 'red', t.id, ['regular', 'regular', 'mg', 'militia']); for (const g of w.groups) for (const s of g.squads) if ('shells' in s) s.shells = 3;
    const few = w.canBombard(t.id), all = w.canBombard(t.id, 'blue', true); assert.equal(few.guns.length, 3); assert.equal(few.many, 14); assert.equal(all.guns.length, 14); assert.equal(all.cost, 14 * SHELLING.price);
    w.sides.blue.points = 5 * SHELLING.price + 3; assert.equal(w.canBombard(t.id, 'blue', true).guns.length, 5, 'as many as the purse allows'); w.sides.blue.points = 2000; w.drainEvents();
    const n = R.squads.reduce((k, s) => k + s.soldiers.length, 0), r = w.command('blue', { type: 'bombard', territoryId: t.id, all: true }); assert.ok(r.ok, r.reason); assert.equal(w.sides.blue.points, 2000 - all.cost); assert.match(w.drainEvents().find(e => e.t === 'bombard').text, /^14 batteries at/); wait(w, 2.1);
    const left = R.squads.flatMap(s => s.soldiers); men += n; hit += n - left.length + left.filter(m => m.status === 'wounded').length; assert.ok(left.some(m => m.status === 'ok') || n < 12, 'somebody always sits it out');
  }
  assert.ok(men > 60 && hit / men > 0.5 && hit / men < 0.92, `${(100 * hit / men).toFixed(0)}% hit`);
});
