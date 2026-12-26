// Second round of the campaign: levels, the countdown, alarms, what a battle changed, treatment, veterans, saves, and
// the lines about what the enemy is up to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, World, LEVELS, HOLD_HOURS, HOLD_TO_WIN } from '../src/world/world.js';
import { groupPower } from '../src/world/strategicAI.js';
import { UNIT_TYPES, KITS } from '../src/data/units.js';
import { squadXp } from '../src/world/roster.js';

const HOUR = 20, clone = v => JSON.parse(JSON.stringify(v));
function sandbox(seed = 3, opts) { const w = createWorld(seed, { size: 'small', ...opts }); w.ai = {}; w.groups = []; w.reports = { blue: [], red: [] }; w.drainEvents(); return w; }
function put(w, side, tid, types = ['mg', 'mg']) { const g = w.newGroup(side, tid); for (const t of types) g.squads.push(w.newSquad(side, t)); return g; }
const wait = (w, hours) => w.step(hours * HOUR);
const cap = (w, side) => w.territory(w.sides[side].capitalId);
const end = (w, id, winner, edit = null) => { const spec = w.battleSpec(id), survivors = clone(spec.forces); if (edit) edit(survivors); return w.applyResult({ winner, reason: 'collapse', duration: 100, territoryId: id, survivors, stats: {} }); };
// Gives `side` towns until it holds `n`, never a capital.
function hold(w, side, n) { for (const t of w.territories) if (w.held(side).length < n && !t.capital && t.owner !== side) w.setOwner(t, side); }
// A red town next to a blue one, both not capitals, handed out where the map has none.
function border(w) {
  const t = w.held('red').find(q => !q.capital && q.neighbors.some(n => !w.territory(n).capital)), ids = t.neighbors.filter(n => !w.territory(n).capital), id = ids.find(n => w.territory(n).owner === 'blue') || ids[0];
  if (w.territory(id).owner !== 'blue') w.setOwner(w.territory(id), 'blue'); w.drainEvents(); return [t, w.territory(id)];
}
const send = (w, g, from, to, progress = 0.99) => { g.territoryId = from; g.move = { from, to, progress, path: [to] }; w.place(g); };

// ---------- levels ----------
test('three levels: other terms for the enemy, one honest line each, and the level is saved', () => {
  const power = w => w.groups.filter(g => g.side === 'red').reduce((n, g) => n + groupPower(g), 0), W = {};
  for (const level of ['easy', 'normal', 'hard']) {
    const w = W[level] = createWorld(8, { size: 'small', level }), l = LEVELS[level], red = w.groups.filter(g => g.side === 'red');
    assert.equal(w.level, level); assert.equal(red.length, l.groups); assert.equal(w.sides.red.points, l.points); assert.equal(w.sides.blue.points, l.blue);
    assert.equal(w.sides.red.income, Math.round(w.held('red').reduce((n, t) => n + t.income, 0) * l.income)); assert.equal(w.sides.blue.income, w.held('blue').reduce((n, t) => n + t.income, 0));
    assert.equal(World.fromJSON(clone(w)).level, level);
    assert.ok(l.name && l.desc.length < 170 && !/undefined|NaN|[\u2013\u2014]/.test(l.desc), l.desc); assert.match(l.desc, new RegExp(['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][l.groups]));
    w.step(90); assert.ok(w.battles.length); assert.equal(w.battleSpec(w.battles[0].territoryId).difficulty, level);
  }
  assert.ok(power(W.easy) < power(W.normal) && power(W.normal) < power(W.hard));
  const { easy, normal, hard } = LEVELS; for (const [a, b] of [[easy, normal], [normal, hard]]) { for (const k of ['groups', 'income', 'points', 'guns', 'nerve']) assert.ok(a[k] <= b[k], `a harder level gives him no less: ${k}`); assert.ok(a.blue >= b.blue && a.pressure > b.pressure && a.gap[0] > b.gap[0]); }
  assert.ok(easy.blue > normal.blue); assert.match(easy.desc, new RegExp(`You start with ${easy.blue} points`));
  assert.equal(createWorld(8, { size: 'small' }).level, 'normal'); assert.equal(createWorld(8, { size: 'small', level: 'toString' }).level, 'normal');
  const old = clone(createWorld(8, { size: 'small' })); delete old.level; assert.equal(World.fromJSON(old).level, 'normal', 'saves from before the levels');
});
test('the player gets the same start on every level, apart from his purse', () => {
  const of = level => createWorld(12, { size: 'small', level }).groups.filter(g => g.side === 'blue').map(g => [g.name, g.territoryId, g.squads.map(s => s.type)]);
  assert.deepEqual(of('easy'), of('normal')); assert.deepEqual(of('hard'), of('normal'));
});

// ---------- how the war ends ----------
test('standing says who holds what and how long is left', () => {
  const w = sandbox(2), s = w.standing(); assert.equal(s.blue, w.held('blue').length); assert.equal(s.red, w.held('red').length); assert.equal(s.blue + s.red + s.free, w.territories.length);
  assert.equal(s.need, HOLD_TO_WIN); assert.equal(s.hours, HOLD_HOURS); assert.equal(s.countdown, null);
  hold(w, 'red', HOLD_TO_WIN); assert.deepEqual(w.standing().countdown, { side: 'red', left: HOLD_HOURS, paused: false });
  wait(w, 2); assert.ok(Math.abs(w.standing().countdown.left - (HOLD_HOURS - 2)) < 0.15);
});
test('the countdown waits while the loser fights for a town that would break the hold', () => {
  const w = sandbox(2); hold(w, 'red', HOLD_TO_WIN); wait(w, HOLD_HOURS - 1);
  const t = w.held('red').find(q => !q.capital && q.neighbors.some(n => w.territory(n).owner === 'blue')), from = t.neighbors.find(n => w.territory(n).owner === 'blue');
  put(w, 'red', t.id); send(w, put(w, 'blue', from), from, t.id); wait(w, 0.3); assert.ok(t.battleId);
  const { left } = w.standing().countdown; assert.equal(w.standing().countdown.paused, true); assert.equal(w.drainEvents().filter(e => /the war is not lost/.test(e.text)).length, 1);
  wait(w, 20); assert.equal(w.over, null); assert.ok(Math.abs(w.standing().countdown.left - left) < 0.15, 'not a minute has passed');
  // Lost: it runs on from where it was. Won: the hold is broken.
  const v = World.fromJSON(clone(w)); end(w, t.id, 'red'); assert.equal(w.standing().countdown.paused, false); wait(w, left - 0.3); assert.equal(w.over, null); wait(w, 0.5); assert.equal(w.over.winner, 'red'); assert.equal(w.over.reason, 'territories');
  end(v, t.id, 'blue'); assert.equal(v.standing().countdown, null); wait(v, HOLD_HOURS + 1); assert.equal(v.over, null);
});
test('a battle that decides nothing does not stop the countdown, and an empty town being taken does', () => {
  const w = sandbox(2); hold(w, 'red', HOLD_TO_WIN + 1); const t = w.held('red').find(q => !q.capital && q.neighbors.some(n => w.territory(n).owner === 'blue')), from = t.neighbors.find(n => w.territory(n).owner === 'blue');
  put(w, 'red', t.id); send(w, put(w, 'blue', from), from, t.id); wait(w, 0.3); assert.ok(t.battleId); assert.equal(w.standing().countdown.paused, false); wait(w, HOLD_HOURS); assert.equal(w.over.winner, 'red');
  const v = sandbox(2); hold(v, 'red', HOLD_TO_WIN); wait(v, HOLD_HOURS - 0.5); const q = v.held('red').find(x => !x.capital); put(v, 'blue', q.id); wait(v, 0.2); assert.equal(v.standing().countdown.paused, true); wait(v, 1); assert.equal(q.owner, 'blue'); assert.equal(v.over, null);
});
test('a war that is over stays over in a save, and a battle still running can be settled', () => {
  const w = sandbox(4), [t, n] = border(w);
  put(w, 'red', t.id); send(w, put(w, 'blue', n.id), n.id, t.id); wait(w, 0.3); assert.ok(t.battleId); w.setOwner(cap(w, 'red'), 'blue'); assert.equal(w.over.winner, 'blue');
  const v = World.fromJSON(clone(w)); assert.deepEqual(v.over, w.over); const { time } = v; wait(v, 3); assert.equal(v.time, time); assert.equal(v.command('blue', { type: 'halt', groupId: 'g1' }).ok, false);
  const r = end(v, t.id, 'blue'); assert.ok(r.ok); assert.equal(r.change.held, true); assert.equal(v.over.winner, 'blue');
});

// ---------- alarms ----------
test('an enemy who walks into an empty town or the capital sets off the alarm, once', () => {
  const w = sandbox(6), home = cap(w, 'blue'), other = w.held('blue').find(t => !t.capital); assert.deepEqual(w.threats(), []);
  const helper = put(w, 'blue', other.id), raider = put(w, 'red', home.id); wait(w, 2);
  const alarms = w.drainEvents().filter(e => e.t === 'danger'); assert.equal(alarms.length, 1); assert.equal(alarms[0].territoryId, home.id); assert.equal(alarms[0].capital, true); assert.equal(alarms[0].tone, 'bad'); assert.match(alarms[0].text, new RegExp(`${home.name}.*falls in 4 hours.*${helper.name} can be there`));
  const [h] = w.threats(); assert.deepEqual({ ...h, progress: 0 }, { territoryId: home.id, name: home.name, capital: true, progress: 0, defended: false }); assert.ok(Math.abs(h.progress - 0.5) < 0.05); assert.equal(w.over, null);
  // Somebody comes back in time: a battle instead of a lost war.
  const from = home.neighbors[0]; send(w, helper, from, home.id); wait(w, 0.3); assert.ok(home.battleId); assert.equal(w.battles[0].attacker, 'blue'); assert.deepEqual(w.threats(), []); assert.equal(w.over, null);
  end(w, home.id, 'blue'); wait(w, 3); assert.equal(w.over, null); assert.equal(home.owner, 'blue'); void raider;
  const v = sandbox(6), t = v.territory(other.id); put(v, 'red', t.id); wait(v, 0.2); const [a] = v.drainEvents().filter(e => e.t === 'danger'); assert.equal(a.capital, false); assert.match(a.text, /Nobody is defending it/);
});
test('a column marching on the capital or on an empty town is an alarm, on a defended town a headline', () => {
  const setup = (target, guard) => {
    const w = sandbox(6), t = target(w), n = t.neighbors.find(id => !w.territory(id).capital); w.setOwner(w.territory(n), 'red'); w.drainEvents();
    if (guard) put(w, 'blue', t.id); const c = put(w, 'red', n); send(w, c, n, t.id, 0.05); wait(w, 0.7); c.move.progress = 0.05; c.move = { ...c.move }; w.reports.blue[0].to = null; wait(w, 0.5);
    const events = w.drainEvents(); return { t, c, danger: events.filter(e => e.t === 'danger'), lines: events.filter(e => e.t === 'headline' && /heading our way/.test(e.text)) };
  };
  const town = w => w.held('blue').find(t => !t.capital && t.neighbors.some(n => !w.territory(n).capital));
  const empty = setup(town, false); assert.equal(empty.danger.length, 1, 'once per column and town'); assert.match(empty.danger[0].text, new RegExp(`The ${empty.c.name} is marching on ${empty.t.name}\\. Nobody is defending it`));
  const guarded = setup(town, true); assert.equal(guarded.danger.length, 0); assert.ok(guarded.lines.length >= 1); assert.ok(guarded.lines[0].text.includes(guarded.c.name), guarded.lines[0].text);
  const home = setup(w => cap(w, 'blue'), true); assert.equal(home.danger.length, 1); assert.match(home.danger[0].text, /our capital\.$/); assert.equal(home.danger[0].capital, true);
});

// ---------- after a battle ----------
test('applyResult says what the battle changed', () => {
  const w = sandbox(4), [t, n] = border(w);
  put(w, 'red', t.id, ['regular', 'regular']); const a = put(w, 'blue', n.id, ['rifle', 'rifle', 'mrap']), b = put(w, 'blue', n.id, ['mg']); send(w, a, n.id, t.id); send(w, b, n.id, t.id, 0.98); wait(w, 0.4); assert.equal(w.battles[0].groupIds.blue.length, 2);
  const { income } = w.sides.blue, r = end(w, t.id, 'blue', s => {
    const [one, two] = s.blue.filter(q => q.type === 'rifle'), car = s.blue.find(q => q.type === 'mrap'), mg = s.blue.find(q => q.type === 'mg'); one.soldiers[1].status = 'dead'; one.soldiers[1].captured = true; one.soldiers[2].status = 'wounded'; two.soldiers[1].xp = 0.7; car.vehicle.hp = 0; for (const m of mg.soldiers) m.status = 'dead';
  });
  const c = r.change; assert.ok(r.ok); assert.deepEqual(clone(c), c, 'plain data');
  assert.equal(c.territoryId, t.id); assert.equal(c.name, t.name); assert.equal(c.winner, 'blue'); assert.equal(c.held, true); assert.equal(c.ownerBefore, 'red'); assert.equal(c.ownerAfter, 'blue');
  assert.deepEqual(c.income, { before: income, after: w.sides.blue.income }); assert.ok(c.income.after > c.income.before);
  assert.deepEqual(c.losses, { men: 4, crew: 0, captured: 1, wounded: 1, squads: 1, vehicles: 1, guns: 0, aircraft: 0 }); assert.deepEqual(c.retreats, [{ groupId: b.id, name: b.name, to: null }]); assert.equal(c.replaceCost, w.replaceCost(a.id)); assert.ok(c.replaceCost > 0);
  const vet = a.squads[1].soldiers.find(m => m.xp === 0.7); assert.ok(c.veterans.some(v => v.name === vet.name && v.squad === a.squads[1].name && v.rank === 2), JSON.stringify(c.veterans));
});
test('a lost battle names where every group falls back to, and a team that became veteran', () => {
  const w = sandbox(4), t = w.held('blue').find(q => !q.capital && q.neighbors.some(n => w.territory(n).owner === 'blue')), n = t.neighbors.find(id => w.territory(id).owner !== 'blue') || t.neighbors[0]; if (w.territory(n).owner === 'blue') w.setOwner(w.territory(n), 'red');
  const g = put(w, 'blue', t.id, ['rifle', 'rifle']); send(w, put(w, 'red', n, ['regular', 'regular']), n, t.id); wait(w, 0.3); assert.ok(t.battleId); for (const m of g.squads[0].soldiers) m.xp = 0.55;
  const { change: c } = end(w, t.id, 'red', s => { for (const m of s.blue[0].soldiers) m.xp = 0.66; });
  assert.equal(c.held, false); assert.equal(c.ownerAfter, 'red'); assert.equal(c.retreats.length, 1); assert.equal(c.retreats[0].to, w.territory(g.move.to).name); assert.ok(c.income.after < c.income.before);
  assert.deepEqual(c.teams, [{ squad: g.squads[0].name, level: 'veteran' }]);
});

// ---------- wounded, veterans, kits ----------
test('replace treats the wounded for less than half the price of a new man, and they are back within three hours', () => {
  const w = sandbox(3), home = cap(w, 'blue'), g = put(w, 'blue', home.id, ['rifle', 'rifle', 'mrap']); w.sides.blue.points = 300; w.territories.forEach(t => { if (t.kind === 'farmland') t.kind = 'village'; });
  assert.deepEqual(w.replaceBill(g.id), { men: 0, wounded: 0, repairs: 0, cost: 0, treated: 0, hours: 3 }); assert.equal(w.command('blue', { type: 'replace', groupId: g.id }).ok, false);
  const [a, b, car] = g.squads, hurt = a.soldiers.slice(1, 4); for (const m of hurt) m.status = 'wounded'; b.soldiers.pop(); car.vehicle.hp = 0.5;
  const bill = w.replaceBill(g.id), man = Math.round(UNIT_TYPES.rifle.cost * 0.75 / 5); assert.equal(bill.men, 1); assert.equal(bill.wounded, 3); assert.equal(bill.repairs, 1); assert.equal(bill.cost, w.replaceCost(g.id));
  assert.equal(bill.cost, man + 3 * Math.round(man * 0.4) + Math.round(UNIT_TYPES.mrap.cost * 0.25)); const names = a.soldiers.map(m => m.name);
  const r = w.command('blue', { type: 'replace', groupId: g.id }); assert.ok(r.ok); assert.equal(r.spent, bill.cost); assert.equal(w.sides.blue.points, 300 - bill.cost);
  assert.ok(hurt.every(m => m.status === 'wounded')); assert.equal(w.replaceBill(g.id).cost, 0); assert.equal(w.replaceBill(g.id).treated, 3); assert.match(w.command('blue', { type: 'replace', groupId: g.id }).reason, /already being treated/);
  send(w, g, home.id, home.neighbors.find(n => w.territory(n).owner === 'blue') || home.neighbors[0], 0.01); wait(w, 3.05); assert.ok(a.soldiers.every(m => m.status === 'ok' && m.due === undefined), 'also on the road'); assert.deepEqual(a.soldiers.map(m => m.name), names);
});
test('with little money the wounded go first', () => {
  const w = sandbox(3), g = put(w, 'blue', cap(w, 'blue').id, ['rifle']); g.squads[0].soldiers.pop(); g.squads[0].soldiers[1].status = 'wounded'; w.sides.blue.points = 5;
  const r = w.command('blue', { type: 'replace', groupId: g.id }); assert.ok(r.ok); assert.equal(r.treated, 1); assert.equal(r.men, 0); assert.equal(w.replaceBill(g.id).men, 1);
});
test('farms at home make replacements cheaper, up to three', () => {
  const w = sandbox(3), g = put(w, 'blue', cap(w, 'blue').id, ['command']); g.squads[0].soldiers.pop(); const own = w.held('blue').filter(t => t.supplied); for (const t of w.territories) if (t.kind === 'farmland') t.kind = 'village';
  const cost = own.slice(0, 5).map((t, i) => { if (i) own[i - 1].kind = 'farmland'; return w.replaceCost(g.id); }); assert.ok(cost[0] > cost[1] && cost[1] > cost[2] && cost[2] > cost[3]); assert.equal(cost[4], cost[3]);
});
test('veterans keep what they know, and teach the men who fill the gaps', () => {
  const w = sandbox(3), home = cap(w, 'blue'), avg = (xp, times = 30) => { let sum = 0; for (let i = 0; i < times; i++) { const g = put(w, 'blue', home.id, ['rifle']), sq = g.squads[0]; for (const m of sq.soldiers) m.xp = xp; const old = clone(sq.soldiers.slice(0, 3)); sq.soldiers = sq.soldiers.slice(0, 3); w.sides.blue.points = 500; assert.ok(w.command('blue', { type: 'replace', groupId: g.id }).ok); assert.deepEqual(clone(sq.soldiers.slice(0, 3)), old, 'nobody forgets anything'); sum += squadXp({ soldiers: sq.soldiers.slice(3) }); w.groups = []; } return sum / times; };
  const green = avg(0.1), vets = avg(0.8); assert.ok(vets > green + 0.1, `${green} ${vets}`); assert.ok(vets < 0.65, 'but a recruit is no veteran');
});
test('one kit for a whole group, at the price the button shows', () => {
  const w = sandbox(3), g = put(w, 'blue', cap(w, 'blue').id, ['rifle', 'mg', 'mrap']); w.sides.blue.points = 1000; g.squads[0].kits.push('plates');
  assert.deepEqual(w.kitCost(g.id, 'plates'), { squads: 1, cost: KITS.plates.cost }); assert.deepEqual(w.kitCost(g.id, 'optics'), { squads: 3, cost: 3 * KITS.optics.cost }); assert.deepEqual(w.kitCost(g.id, 'reactive'), { squads: 1, cost: KITS.reactive.cost }); assert.deepEqual(w.kitCost('nobody', 'plates'), { squads: 0, cost: 0 }); assert.deepEqual(w.kitCost(g.id, 'nothing'), { squads: 0, cost: 0 });
  assert.ok(w.command('blue', { type: 'kit', groupId: g.id, kit: 'optics' }).ok); assert.equal(w.sides.blue.points, 1000 - 3 * KITS.optics.cost); assert.ok(g.squads.every(s => s.kits.includes('optics')));
  assert.match(w.command('blue', { type: 'kit', groupId: g.id, kit: 'optics' }).reason, /already/); assert.equal(w.command('red', { type: 'kit', groupId: g.id, kit: 'radios' }).ok, false); assert.equal(w.command('blue', { type: 'kit', groupId: g.id, kit: 'toString' }).ok, false);
  w.sides.blue.points = KITS.radios.cost * 3 - 1; assert.match(w.command('blue', { type: 'kit', groupId: g.id, kit: 'radios' }).reason, /1 more point/); assert.ok(!g.squads[0].kits.includes('radios'));
  assert.ok(w.command('blue', { type: 'kit', squadId: g.squads[1].id, kit: 'radios' }).ok); assert.deepEqual(w.kitCost(g.id, 'radios'), { squads: 2, cost: 2 * KITS.radios.cost });
});
test('recruits go to the group you pick, or start a new one', () => {
  const w = sandbox(5), id = cap(w, 'blue').id, a = put(w, 'blue', id), b = put(w, 'blue', id); w.sides.blue.points = 500; const buy = extra => w.command('blue', { type: 'recruit', territoryId: id, unit: 'rifle', ...extra });
  assert.equal(buy({ groupId: b.id }).groupId, b.id); assert.equal(buy({}).groupId, a.id); const r = buy({ newGroup: true }); assert.ok(r.ok && ![a.id, b.id].includes(r.groupId)); assert.equal(w.group(r.groupId).squads.length, 1); assert.equal(w.group(r.groupId).owner, 'p1');
});

// ---------- supply ----------
test('past the front stores run down in half a day, and a captured town feeds nobody for six hours', () => {
  const w = sandbox(7), [t] = border(w); for (const q of w.territories) { if (!q.capital && q !== t) q.owner = 'blue'; q.takenAt = undefined; } w.resupply(); w.checkWin = () => {}; const g = put(w, 'blue', t.id);
  wait(w, 1); assert.equal(t.owner, 'blue'); const low = g.supply; assert.ok(low < 0.98 && low > 0.85, `${low}`); wait(w, 5); assert.equal(g.supply, low, 'no depots yet'); wait(w, 4); assert.ok(g.supply > low);
  // Four hours in a town that stays enemy ground.
  const v = sandbox(7), [far] = border(v), h = put(v, 'blue', far.id); for (const q of v.territories) if (q.kind === 'farmland') q.kind = 'village';
  for (let i = 0; i < 40; i++) { far.capture = null; v.step(2); } assert.equal(far.owner, 'red'); assert.ok(h.supply < 0.56 && h.supply > 0.44, `after four hours out there ${h.supply}`);
});

// ---------- saves ----------
test('a damaged or outdated save is refused with a reason', () => {
  const good = clone(createWorld(9, { size: 'small' })), broken = (edit, words) => { const o = clone(good); edit(o); assert.throws(() => World.fromJSON(o), words); };
  assert.ok(World.fromJSON(good)); assert.throws(() => World.fromJSON(null), /another version/); broken(o => { o.version = 2; }, /another version/);
  for (const key of ['groups', 'battles', 'territories', 'links', 'reports']) broken(o => { delete o[key]; }, /damaged.*missing/);
  broken(o => { o.groups[0].squads[0].type = 'zeppelin'; }, /unknown kind/); broken(o => { delete o.groups[0].squads[0].soldiers; }, /incomplete/); broken(o => { o.groups[0].squads[0].soldiers = []; }, /incomplete/); broken(o => { o.groups[1].squads = []; }, /incomplete/);
  broken(o => { o.groups[0].territoryId = 'atlantis'; }, /incomplete/); broken(o => { o.sides.red.capitalId = 'atlantis'; }, /sides/); broken(o => { delete o.time; }, /clock/); broken(o => { o.links.pop(); }, /map/); broken(o => { o.groups[0] = null; }, /groups are incomplete/); broken(o => { delete o.ai; }, /enemy command/);
  broken(o => { o.battles.push({ id: 'b1', territoryId: o.territories[0].id, groupIds: { blue: ['g99'], red: [] } }); }, /battle/); broken(o => { o.territories[0].battleId = 'b7'; }, /battle/);
  // Small things are mended: a kit that no longer exists, a missing diary.
  const o = clone(good); o.groups[0].squads[0].kits = ['plates', 'jetpack']; delete o.said; delete o.fallen; delete o.log; delete o.events; const w = World.fromJSON(o); assert.deepEqual(w.groups[0].squads[0].kits, ['plates']); w.step(100); assert.ok(w.time > 10);
});

// ---------- the story ----------
test('what the enemy is up to is told from what blue has seen, seldom, and in plain words', () => {
  const kinds = { help: /asks for help/, asks: /asks for soldiers/, mass: /massing at/, beaten: /left .* with (a third|half|two thirds) of its men/, goes: /(is moving from|is leaving|is marching on .* Nobody holds)/ }, found = {};
  for (let seed = 1; seed <= 6; seed++) {
    const w = createWorld(seed, { size: 'small' }), told = []; let last;
    while (w.time < 90 && !w.over) {
      w.step(5); if (w.said.story !== last) { last = w.said.story; told.push(last); }
      for (const e of w.drainEvents()) {
        if (e.t === 'battle') e.spec.at = w.time;
        if (e.t !== 'headline' && e.t !== 'danger') continue;
        assert.ok(e.text.length < 150 && !/undefined|null|NaN|[\u2013\u2014]/.test(e.text), e.text); for (const k in kinds) if (kinds[k].test(e.text)) found[k] = (found[k] || 0) + 1;
        for (const [, name] of e.text.matchAll(/(\d+\w\w Column)/g)) { const g = w.groups.find(q => q.name === name); if (g) assert.ok(w.reports.blue.some(r => r.groupId === g.id && r.known), `${name} was never seen up close`); }
      }
      for (const b of [...w.battles]) if (w.time - b.since > 10) end(w, b.territoryId, (seed + b.id.length) % 2 ? 'blue' : 'red', s => { for (const side of ['blue', 'red']) for (const sq of s[side]) sq.soldiers.forEach((m, i) => { if (i % 2) m.status = 'dead'; }); });
    }
    for (let i = 1; i < told.length; i++) assert.ok(told[i] - told[i - 1] >= 3 - 1e-6, `two lines within ${told[i] - told[i - 1]} hours`);
  }
  for (const k of ['asks', 'mass', 'beaten', 'goes']) assert.ok(found[k] > 0, `never heard: ${k} ${JSON.stringify(found)}`);
});
test('a battle against the odds asks for help and hears who is near', () => {
  const w = sandbox(4), t = w.held('blue').find(q => !q.capital && q.neighbors.some(n => w.territory(n).owner === 'blue')), near = t.neighbors.find(n => w.territory(n).owner === 'blue'), n = t.neighbors.find(id => id !== near); if (w.territory(n).owner === 'blue') w.setOwner(w.territory(n), 'red');
  put(w, 'blue', t.id, ['mg']); const friend = put(w, 'blue', near, ['rifle', 'rifle']); send(w, put(w, 'red', n, Array(8).fill('regular')), n, t.id); wait(w, 4);
  const line = w.drainEvents().find(e => /asks for help/.test(e.text)); assert.ok(line); assert.equal(line.territoryId, t.id); assert.match(line.text, new RegExp(`${t.name} is outnumbered and asks for help\\. ${friend.name} can be there in `));
});
test('attacks elsewhere no longer keep the enemy at home', () => {
  // Hour 20 of the war, one battle going on far away: did he start it, or did we?
  const attacks = (seed, attacker) => {
    const w = createWorld(seed, { size: 'small' }), away = w.territories.find(t => t.owner === 'red' && !t.capital); w.ticks = 20 * 600; w.ai.red.lastAttack = -20; w.ai.red.nextThink = 0; w.sides.red.points = 0; w.reports.red = []; for (const t of w.territories) if (!t.owner) t.owner = 'blue'; w.resupply();
    for (const g of w.groups) { g.move = null; if (g.side === 'blue') g.squads = g.squads.slice(0, 1); }
    w.battles = [{ id: 'bx', territoryId: away.id, attacker, groupIds: { blue: [], red: [] }, since: 20 }]; away.battleId = 'bx'; w.step(2.2); return w.ai.red.lastAttack > 0;
  };
  let ours = 0, his = 0; for (let seed = 1; seed <= 6; seed++) { if (attacks(seed, 'blue')) ours++; if (attacks(seed, 'red')) his++; }
  assert.equal(his, 0); assert.ok(ours >= 3, `he attacked in ${ours} of 6 wars`);
});
