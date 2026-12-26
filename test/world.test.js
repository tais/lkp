import test from 'node:test';
import assert from 'node:assert/strict';
import { WORLD_W, WORLD_H, MAX_GROUP_SQUADS, SIDES, other } from '../src/core/constants.js';
import { RNG } from '../src/core/rng.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { PLACE_A, PLACE_B } from '../src/data/names.js';
import { squadValue, makeSquad } from '../src/world/roster.js';
import { generateWorld, makeLandSampler, roadEdge } from '../src/world/worldgen.js';
import { createWorld, World, LEVELS, START_HOUR, HOLD_HOURS, HOLD_TO_WIN, POINTS_CAP } from '../src/world/world.js';
import { groupPower } from '../src/world/strategicAI.js';

const HOUR = 20; // seconds of play at normal speed
const EDGES = ['west', 'east', 'north', 'south'];
const clone = v => JSON.parse(JSON.stringify(v));

// ---------- helpers ----------
function inside(poly, x, y) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}
function reach(nodes, next, start) { const seen = new Set([start]), todo = [start]; while (todo.length) for (const n of next(todo.pop())) if (!seen.has(n)) { seen.add(n); todo.push(n); } return seen.size === nodes; }

// Stands in for the tactical layer: the stronger side usually wins, and both bleed.
function autoResolve(fight, rng) {
  const { spec, forces } = fight, power = side => forces[side].reduce((n, s) => n + squadValue(s), 0) * (0.6 + 0.4 * spec.supply[side]) * (spec.attacker === side ? 1 : 1.15) * Math.exp(rng.gauss(0, 0.2));
  const p = { blue: power('blue'), red: power('red') }, winner = p.blue > p.red ? 'blue' : 'red', close = Math.min(p.blue, p.red) / Math.max(p.blue, p.red, 1);
  const hurt = (squads, chance) => squads.map(s => {
    const c = clone(s);
    for (const m of c.soldiers) { if (m.status === 'ok' && rng.chance(chance)) m.status = rng.chance(0.45) ? 'dead' : 'wounded'; m.xp = Math.min(1, m.xp + 0.05); }
    if (c.vehicle) c.vehicle.hp = Math.max(0, c.vehicle.hp - rng.next() * chance * 2);
    return c;
  });
  const survivors = { [winner]: hurt(forces[winner], 0.15 + 0.35 * close), [other(winner)]: hurt(forces[other(winner)], 0.6) };
  return { winner, reason: 'collapse', duration: 300, territoryId: spec.territoryId, survivors, stats: {} };
}
// Runs a war for some hours, resolving battles after 8 to 20 hours. `think` plays blue every half hour.
function play(world, hours, { think = null, seed = 1, fights = new Map(), rng = new RNG(seed), onTick = null, events = [] } = {}) {
  const end = world.ticks + Math.round(hours * 600);
  while (world.ticks < end && !world.over) {
    world.step(0.5);
    for (const e of world.drainEvents()) {
      events.push({ ...e, at: world.time });
      if (e.t === 'battle') fights.set(e.territoryId, { spec: e.spec, forces: clone(e.spec.forces), end: world.time + 8 + rng.next() * 12 });
      if (e.t === 'reinforce') { assert.ok(fights.has(e.territoryId), 'reinforcements need a battle'); fights.get(e.territoryId).forces[e.side].push(...clone(e.squads)); }
    }
    for (const [id, f] of [...fights]) if (world.time >= f.end) { fights.delete(id); assert.ok(world.applyResult(autoResolve(f, rng)).ok); }
    if (think && world.ticks % 300 === 0) think(world);
    if (onTick) onTick(world, fights);
  }
  return { fights, events, rng };
}
// A plain human-like player: refit, recruit, hit weak neighbours, bring idle groups to the front.
function simpleBlue(w) {
  for (const g of [...w.groups]) {
    if (g.side !== 'blue' || g.inBattle || g.move || g.next) continue;
    const t = w.territory(g.territoryId);
    if (w.replaceCost(g.id) > 10) w.command('blue', { type: 'replace', groupId: g.id });
    if (g.squads.length + w.incoming(g.id).length < 8) { const unit = ['rifle', 'mg', 'assault', 'at', 'ifv'][w.ticks / 300 % 5 | 0], from = w.landingSites('blue').filter(q => w.canRaise(q.id, [unit], g.id).ok).sort((a, b) => w.canRaise(a.id, [unit], g.id).hours - w.canRaise(b.id, [unit], g.id).hours)[0]; if (from) w.command('blue', { type: 'raise', siteId: from.id, units: [unit], groupId: g.id }); }
    const guess = id => w.enemyReports.filter(r => r.territoryId === id).reduce((n, r) => n + { light: 200, medium: 430, heavy: 750, unknown: 400 }[r.strength], 0);
    const goal = t.neighbors.map(id => w.territory(id)).filter(q => q.owner !== 'blue' && !q.battleId && groupPower(g) > guess(q.id) * 1.2).sort((a, b) => b.income - a.income)[0];
    if (goal && (w.ticks / 300 + Number(g.id.slice(1))) % 4 === 0) w.command('blue', { type: 'move', groupId: g.id, to: goal.id });
    else if (!t.neighbors.some(id => w.territory(id).owner !== 'blue')) {
      const front = w.held('blue').filter(q => q.neighbors.some(id => w.territory(id).owner === 'red')).sort((a, b) => w.groupsAt(a.id, 'blue').length - w.groupsAt(b.id, 'blue').length)[0];
      if (front) w.command('blue', { type: 'move', groupId: g.id, to: front.id });
    }
  }
  if (w.sides.blue.points > 450 && w.groups.filter(g => g.side === 'blue').length < 6) w.command('blue', { type: 'raise', siteId: w.sides.blue.capitalId, units: ['rifle', 'rifle', 'mg', 'assault'] });
}
// Things that must hold at every moment of any war.
function checkState(w) {
  for (const side of SIDES) { const p = w.sides[side].points; assert.ok(Number.isFinite(p) && p >= 0 && p <= POINTS_CAP, `points ${p}`); }
  const names = new Set();
  for (const g of w.groups) {
    assert.ok(g.squads.length >= 1 && g.squads.length <= MAX_GROUP_SQUADS, `${g.name} has ${g.squads.length} squads`);
    assert.ok(!names.has(g.name)); names.add(g.name);
    assert.ok(Number.isFinite(g.x) && Number.isFinite(g.y) && g.supply >= 0 && g.supply <= 1);
    assert.ok(!(g.inBattle && g.move), 'no marching out of a battle'); if (w.isWaiting(g)) { assert.ok(g.move.wait.withIds.some(id => w.group(id)), `${g.name} waits for nobody`); assert.equal(w.territory(g.territoryId).owner, g.side); }
    const b = w.battles.find(q => q.groupIds[g.side].includes(g.id));
    assert.equal(!!b, g.inBattle, `${g.name} battle flag`);
    if (b) assert.equal(b.territoryId, g.territoryId);
    if (g.move) { assert.ok(w.link(g.move.from, g.move.to)); assert.ok(g.move.progress >= 0 && g.move.progress < 1); assert.equal(g.move.path[0], g.move.to); }
    for (const s of g.squads) { assert.ok(s.soldiers.length > 0, 'no empty squads'); assert.ok(s.soldiers.every(m => m.status !== 'dead')); assert.equal(s.side, g.side); }
  }
  for (const t of w.territories) {
    assert.equal(t.battleId, w.battleAt(t.id)?.id ?? null);
    if (!t.battleId) assert.ok(!(w.groupsAt(t.id, 'blue').length && w.groupsAt(t.id, 'red').length), 'enemies in one town must fight');
  }
  for (const b of w.battles) for (const side of SIDES) assert.ok(b.groupIds[side].length, 'both sides present');
  const squads = [...w.groups, ...w.transports].flatMap(g => g.squads); assert.equal(new Set(squads.map(s => s.id)).size, squads.length, 'nobody is in two places');
  for (const t of w.transports) { assert.ok(t.squads.length || t.jobs.length, 'no empty trucks'); assert.ok(Number.isFinite(t.x) && Number.isFinite(t.y) && t.left >= 0); assert.ok(t.groupId || t.newGroup); }
}
// A group may rest, but it may not hang half way: on the road it must arrive within the longest road.
function watchForStuck() {
  const since = new Map();
  return w => {
    for (const g of w.groups) {
      const key = w.isWaiting(g) ? null : g.move ? `${g.move.from}>${g.move.to}` : g.next && !g.inBattle ? `wait ${g.territoryId}` : null, old = since.get(g.id);
      if (!key) since.delete(g.id); else if (!old || old.key !== key) since.set(g.id, { key, at: w.time }); else assert.ok(w.time - old.at < 6.5, `${g.name} is stuck: ${key}`);
    }
  };
}
// A quiet world with no enemy command, for testing one rule at a time.
function sandbox(seed = 3) { const w = createWorld(seed, { size: 'small' }); w.ai = {}; w.groups = []; w.reports = { blue: [], red: [] }; w.drainEvents(); return w; }
function put(w, side, tid, types = ['mg', 'mg']) { const g = w.newGroup(side, tid); for (const t of types) g.squads.push(w.newSquad(side, t)); return g; }
const wait = (w, hours) => w.step(hours * HOUR);
const touching = (w, a, b) => { for (const t of w.territories) if (t.owner === a && !t.capital) for (const n of t.neighbors) if (w.territory(n).owner === b && !w.territory(n).capital) return [t, w.territory(n)]; return null; };
const give = (w, t, side) => { t.owner = side; w.resupply(); };
const victory = (w, id, winner, edit = null) => { const spec = w.battleSpec(id), survivors = clone(spec.forces); if (edit) edit(survivors); return w.applyResult({ winner, reason: 'collapse', duration: 100, territoryId: id, survivors, stats: {} }); };

// ---------- the map ----------
test('40 seeds give a valid continent', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const land = makeLandSampler(seed), g = generateWorld(seed, land), by = new Map(g.territories.map(t => [t.id, t])), why = `seed ${seed}`;
    assert.equal(g.territories.length, 14, why);
    assert.equal(new Set(g.territories.map(t => t.name)).size, 14, why);
    for (const t of g.territories) {
      assert.ok(PLACE_A.some(a => t.name.startsWith(a) && PLACE_B.includes(t.name.slice(a.length))), t.name);
      assert.ok(land.landAt(t.x, t.y) > 0.02, `${why} ${t.name} is wet`);
      for (let a = 0; a < 8; a++) assert.ok(land.landAt(t.x + Math.cos(a) * 25, t.y + Math.sin(a) * 25) > 0, `${why} ${t.name} is on the beach`);
      assert.ok(t.neighbors.length >= 2 && t.neighbors.length <= 5, `${why} ${t.name} has ${t.neighbors.length} links`);
      for (const n of t.neighbors) assert.ok(by.get(n).neighbors.includes(t.id));
      assert.ok(['temperate', 'arid', 'boreal'].includes(t.biome)); assert.ok(Number.isInteger(t.income) && t.income > 0);
      assert.ok(t.polygon.length >= 8 && inside(t.polygon, t.x, t.y), `${why} ${t.name} lies outside its border`);
      for (const o of g.territories) if (o !== t) assert.ok(Math.hypot(o.x - t.x, o.y - t.y) > 250, `${why} ${t.name} and ${o.name} are too close`);
    }
    assert.ok(reach(14, id => by.get(id).neighbors, 't1'), `${why} is not connected`);
    const [a, b] = g.territories.filter(t => t.capital);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > WORLD_W * 0.55, `${why} capitals too close`);
    assert.ok(!a.neighbors.includes(b.id));
    const count = o => g.territories.filter(t => t.owner === o).length;
    assert.deepEqual([count('blue'), count('red'), count(null)], [5, 6, 3]);
    for (const kind of ['urban', 'village', 'industrial', 'farmland', 'airfield']) assert.ok(g.territories.filter(t => t.kind === kind).length >= 2, `${why} lacks ${kind}`);
    // Neither side starts cut in two.
    for (const side of SIDES) { const cap = g.territories.find(t => t.capital && t.owner === side); assert.ok(reach(count(side), id => by.get(id).neighbors.filter(n => by.get(n).owner === side), cap.id), `${why} ${side} is split`); }
    assert.ok(['village', 'urban'].includes(by.get(g.opening.at).kind));
  }
});

test('roads run from town to town, on land unless they are ferries', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const land = makeLandSampler(seed), g = generateWorld(seed, land), by = new Map(g.territories.map(t => [t.id, t]));
    for (const l of g.links) {
      const a = by.get(l.a), b = by.get(l.b);
      assert.deepEqual(l.points[0], [a.x, a.y]); assert.deepEqual(l.points[l.points.length - 1], [b.x, b.y]);
      assert.ok(l.hours * HOUR >= 25 && l.hours * HOUR <= 60, `${l.hours} hours`);
      const wet = l.points.filter(p => land.landAt(p[0], p[1]) < 0).length;
      if (!l.sea) assert.ok(wet <= 2, `seed ${seed} road ${a.name} ${b.name} is under water at ${wet} points`);
      assert.ok(EDGES.includes(roadEdge(l, l.a)) && EDGES.includes(roadEdge(l, l.b)));
    }
    assert.ok(g.rivers.length > 0); for (const r of g.rivers) assert.ok(r.points.length > 5 && r.width > 0);
  }
});

test('polygons tile the land and share their borders exactly', () => {
  for (const seed of [2, 9, 21]) {
    const land = makeLandSampler(seed), g = generateWorld(seed, land), rng = new RNG(seed); let covered = 0, twice = 0, total = 0;
    while (total < 4000) {
      const x = rng.range(0, WORLD_W), y = rng.range(0, WORLD_H); if (land.landAt(x, y) < 0.02) continue;
      total++; const n = g.territories.filter(t => [t.polygon, ...t.islands].some(p => inside(p, x, y))).length; if (n) covered++; if (n > 1) twice++;
    }
    assert.ok(covered / total > 0.97, `seed ${seed}: only ${covered} of ${total} land points belong to someone`);
    assert.ok(twice / total < 0.002, `seed ${seed}: ${twice} points belong to two`);
    // Every border corner that is not on the coast belongs to at least two territories, bit for bit.
    const seen = new Map(); for (const t of g.territories) for (const p of t.polygon) seen.set(p.join(), (seen.get(p.join()) || 0) + 1);
    let inland = 0, shared = 0; for (const t of g.territories) for (const p of t.polygon) if (land.landAt(p[0], p[1]) > 0.12) { inland++; if (seen.get(p.join()) > 1) shared++; }
    assert.ok(inland > 50 && shared / inland > 0.97, `seed ${seed}: ${shared} of ${inland} inland corners shared`);
  }
});

test('elevation is a pure, fast function with sea at the edges', () => {
  const a = makeLandSampler(77), b = makeLandSampler(77), c = makeLandSampler(78); let differs = 0, sum = 0;
  for (let i = 0; i < 3000; i++) { const x = (i * 137) % WORLD_W, y = (i * 311) % WORLD_H, e = a.landAt(x, y); assert.equal(e, b.landAt(x, y)); assert.ok(e >= -1 && e <= 1); if (e !== c.landAt(x, y)) differs++; }
  assert.ok(differs > 2000);
  for (let x = 0; x <= WORLD_W; x += 40) assert.ok(a.landAt(x, 0) < 0 && a.landAt(x, WORLD_H) < 0);
  for (let y = 0; y <= WORLD_H; y += 40) assert.ok(a.landAt(0, y) < 0 && a.landAt(WORLD_W, y) < 0);
  const t0 = performance.now(); for (let i = 0; i < 400000; i++) sum += a.landAt((i % 800) * 5, (i / 800 | 0) * 4.8);
  assert.ok(Number.isFinite(sum)); assert.ok(performance.now() - t0 < 1500, 'landAt is too slow'); // two million in about 0.4 s on a quiet machine
  const w = createWorld(77, { size: 'small' }); assert.equal(w.landAt(900, 900), a.landAt(900, 900)); assert.equal(w.biomeAt(900, 900), a.biomeAt(900, 900));
});

// ---------- the opening ----------
test('a first battle starts within 40 seconds, in a town, with a blue group in it', () => {
  for (let seed = 100; seed < 120; seed++) {
    const w = createWorld(seed, { size: 'small' }), blue = w.groups.filter(g => g.side === 'blue'), red = w.groups.filter(g => g.side === 'red');
    assert.equal(blue.length, 3); assert.equal(red.length, LEVELS.normal.groups);
    for (const g of blue) assert.ok(g.squads.length >= 6 && g.squads.length <= 8);
    assert.ok(blue.some(g => g.squads.some(s => s.type === 'tank')));
    let spec = null; for (let s = 0; s < 40 && !spec; s += 0.1) { w.step(0.1); spec = w.drainEvents().find(e => e.t === 'battle')?.spec; }
    assert.ok(spec, `seed ${seed}: no battle in 40 s`);
    assert.ok(['village', 'urban'].includes(spec.kind)); assert.ok(spec.forces.blue.length >= 6 && spec.forces.red.length >= 5);
    checkState(w);
  }
});

test('a battle spec has everything the battlefield needs', () => {
  const w = createWorld(5, { size: 'small' }); let spec = null; while (!spec) { w.step(0.5); spec = w.drainEvents().find(e => e.t === 'battle')?.spec; }
  const t = w.territory(spec.territoryId);
  assert.equal(spec.name, t.name); assert.equal(spec.kind, t.kind); assert.equal(spec.biome, t.biome); assert.equal(typeof spec.seed, 'number'); assert.equal(t.battleId, spec.id);
  assert.ok(SIDES.includes(spec.attacker)); assert.ok(spec.hour >= 0 && spec.hour < 24);
  for (const side of SIDES) { assert.ok(EDGES.includes(spec.entry[side])); assert.ok(spec.supply[side] > 0 && spec.supply[side] <= 1); assert.ok(spec.fire[side].guns.every(g => g.missions >= 0 && g.missions <= 3 && g.skill > 0 && g.skill < 1)); assert.ok(spec.forces[side].length > 0); }
  assert.notEqual(spec.entry.blue, spec.entry.red);
  assert.equal(spec.links.length, t.neighbors.length); for (const l of spec.links) { assert.ok(EDGES.includes(l.edge)); assert.ok(t.neighbors.includes(l.territoryId)); }
  spec.forces.blue[0].soldiers.length = 0; assert.ok(w.groups.every(g => g.squads.every(s => s.soldiers.length)), 'the battle works on copies');
});

// ---------- marching, taking ground, fighting ----------
test('a march takes its time, takes empty ground after a delay and goes on', () => {
  const w = sandbox(), [from, to] = touching(w, 'blue', null) || touching(w, 'blue', 'red'), g = put(w, 'blue', from.id), hours = w.link(from.id, to.id).hours;
  assert.equal(w.command('blue', { type: 'move', groupId: g.id, to: to.id }).ok, true);
  assert.equal(w.command('red', { type: 'halt', groupId: g.id }).ok, false);
  wait(w, hours * 0.5); assert.ok(Math.abs(g.move.progress - 0.5) < 0.02); assert.ok(Math.hypot(g.x - from.x, g.y - from.y) > 50);
  wait(w, hours * 0.5 + 0.1); assert.equal(g.move, null); assert.equal(g.territoryId, to.id); assert.notEqual(to.owner, 'blue'); assert.ok(to.capture.progress > 0);
  wait(w, 1); assert.equal(to.owner, 'blue'); assert.ok(w.drainEvents().some(e => e.t === 'capture' && e.side === 'blue' && e.territoryId === to.id));
  checkState(w);
});

test('long routes, turning around and halting', () => {
  const w = sandbox(6), cap = w.sides.blue.capitalId; // ten territories: more would end the war
  w.territories.map(t => ({ t, h: w.route('blue', cap, t.id).hours })).sort((a, b) => a.h - b.h).slice(0, 10).forEach(e => { e.t.owner = 'blue'; }); w.resupply();
  const far = w.held('blue').map(t => ({ t, r: w.route('blue', cap, t.id) })).sort((a, b) => b.r.hours - a.r.hours)[0], g = put(w, 'blue', cap);
  assert.ok(far.r.path.length >= 3);
  assert.ok(w.command('blue', { type: 'move', groupId: g.id, to: far.t.id }).ok); assert.equal(g.move.path[g.move.path.length - 1], far.t.id);
  assert.ok(Math.abs(w.eta(g.id) - far.r.hours) < 1e-9);
  wait(w, far.r.hours + 0.1); assert.equal(g.territoryId, far.t.id); assert.equal(g.move, null);
  assert.equal(w.command('blue', { type: 'move', groupId: g.id, to: far.t.id }).ok, false);
  assert.ok(w.command('blue', { type: 'move', groupId: g.id, to: cap }).ok); wait(w, 0.3);
  assert.ok(w.command('blue', { type: 'move', groupId: g.id, to: far.t.id }).ok); assert.equal(g.move.to, far.t.id); assert.ok(w.eta(g.id) < 0.35);
  wait(w, 0.5); assert.equal(g.move, null);
  w.command('blue', { type: 'move', groupId: g.id, to: cap }); wait(w, 0.2); assert.ok(w.command('blue', { type: 'halt', groupId: g.id }).ok); wait(w, 0.4); assert.equal(g.move, null); assert.equal(g.territoryId, far.t.id);
  assert.equal(w.command('blue', { type: 'halt', groupId: g.id }).ok, false);
});

test('meeting an enemy starts a battle; others join; nobody leaves', () => {
  const w = sandbox(11), [mine, theirs] = touching(w, 'blue', null) || touching(w, 'blue', 'red'); give(w, theirs, 'red');
  const g = put(w, 'blue', mine.id), foe = put(w, 'red', theirs.id), late = put(w, 'blue', mine.id);
  w.command('blue', { type: 'move', groupId: g.id, to: theirs.id }); w.step(0.2); wait(w, w.link(mine.id, theirs.id).hours);
  const e = w.drainEvents().find(q => q.t === 'battle'); assert.ok(e); assert.equal(e.spec.attacker, 'blue');
  assert.equal(e.spec.entry.blue, w.edge(theirs.id, mine.id)); assert.notEqual(e.spec.entry.red, e.spec.entry.blue);
  assert.ok(g.inBattle && foe.inBattle); assert.equal(w.command('blue', { type: 'move', groupId: g.id, to: mine.id }).ok, false);
  assert.equal(w.command('red', { type: 'recruit', territoryId: theirs.id, unit: 'mg' }).ok, false);
  assert.ok(w.command('blue', { type: 'move', groupId: late.id, to: theirs.id }).ok); wait(w, w.link(mine.id, theirs.id).hours + 0.05);
  const r = w.drainEvents().find(q => q.t === 'reinforce'); assert.ok(r); assert.equal(r.side, 'blue'); assert.equal(r.groupId, late.id); assert.equal(r.squads.length, 2); assert.equal(r.edge, w.edge(theirs.id, mine.id)); assert.ok(late.inBattle);
  checkState(w);
  // Blue wins: red goes home, blue holds the town, men and experience carry over.
  const points = w.sides.blue.points;
  assert.ok(victory(w, theirs.id, 'blue', s => { s.red[0].soldiers[1].status = 'dead'; s.red[0].soldiers[2].status = 'wounded'; s.blue[0].soldiers[0].xp = 0.9; s.blue[0].soldiers[0].kills = 4; }).ok);
  assert.equal(theirs.owner, 'blue'); assert.equal(theirs.battleId, null); assert.ok(!g.inBattle && !late.inBattle); assert.ok(w.sides.blue.points > points);
  assert.equal(foe.squads[0].soldiers.length, 2); assert.equal(g.squads[0].soldiers.find(s => s.kills === 4).xp, 0.9); assert.equal(g.squads[0].battles, 1);
  if (w.groups.includes(foe)) { assert.ok(foe.retreating && foe.move); assert.equal(w.territory(foe.move.to).owner, 'red'); assert.equal(w.command('red', { type: 'move', groupId: foe.id, to: theirs.id }).ok, false); wait(w, 3.2); assert.equal(foe.move, null); assert.equal(foe.retreating, false); }
  assert.equal(w.applyResult({ winner: 'blue', territoryId: theirs.id, survivors: { blue: [], red: [] } }).ok, false, 'a result counts once');
  checkState(w);
});

test('beaten troops with nowhere to go are lost, and so are wiped out squads', () => {
  const w = sandbox(4), t = w.territories.find(q => !q.capital && q.owner === 'blue'); for (const n of t.neighbors) w.territory(n).owner = 'red'; w.resupply();
  const g = put(w, 'blue', t.id, ['rifle', 'mrap']), foe = put(w, 'red', t.neighbors[0]);
  w.command('red', { type: 'move', groupId: foe.id, to: t.id }); wait(w, 3.1); assert.ok(g.inBattle);
  victory(w, t.id, 'red', s => { for (const m of s.blue[0].soldiers) m.status = 'dead'; s.blue[1].vehicle.hp = 0; });
  assert.ok(!w.groups.includes(g)); assert.equal(t.owner, 'red'); assert.equal(w.fallen.length, UNIT_TYPES.rifle.men.length);
  assert.equal(w.sides.blue.crews.length, 1, 'the crew got out'); w.sides.blue.points = 500;
  const crew = w.sides.blue.crews[0].soldiers.map(s => s.id), r = w.command('blue', { type: 'recruit', territoryId: w.sides.blue.capitalId, unit: 'mrap' });
  assert.ok(r.ok); assert.deepEqual(w.group(r.groupId).squads[0].soldiers.map(s => s.id), crew); assert.equal(w.sides.blue.crews.length, 0);
});

test('columns that meet on the road fight at the nearer town', () => {
  const w = sandbox(8), [a, b] = touching(w, 'red', 'red'); give(w, a, 'blue');
  const g = put(w, 'blue', a.id), foe = put(w, 'red', b.id); w.command('red', { type: 'move', groupId: foe.id, to: a.id }); wait(w, w.link(a.id, b.id).hours * 0.4); w.command('blue', { type: 'move', groupId: g.id, to: b.id }); wait(w, 1.6);
  const e = w.drainEvents().find(q => q.t === 'battle'); assert.ok(e); assert.equal(e.territoryId, a.id); assert.equal(e.spec.attacker, 'red'); assert.equal(g.territoryId, a.id); checkState(w);
});

test('two groups in one town defend it together, and late comers are not counted as lost', () => {
  const w = sandbox(8), [a, b] = touching(w, 'red', 'red'); give(w, a, 'blue'); put(w, 'blue', a.id, Array(8).fill('rifle')); const second = put(w, 'blue', a.id, Array(7).fill('rifle'));
  const foe = put(w, 'red', b.id); w.command('red', { type: 'move', groupId: foe.id, to: a.id }); wait(w, 3.1);
  const spec = w.drainEvents().find(e => e.t === 'battle').spec; assert.equal(new Set(spec.forces.blue.map(s => s.id)).size, 15); assert.equal(spec.forces.blue.length, 15);
  // The battle names who was wiped out; a squad on neither list never reached the field.
  const [dead, late] = second.squads, survivors = { blue: spec.forces.blue.filter(s => s.id !== dead.id && s.id !== late.id), red: spec.forces.red };
  assert.ok(w.applyResult({ winner: 'blue', territoryId: a.id, survivors, lost: { blue: [dead], red: [] }, stats: {} }).ok);
  assert.ok(second.squads.includes(late)); assert.ok(!second.squads.includes(dead)); assert.equal(w.fallen.length, 5); assert.equal(second.squads.length, 6);
});

// ---------- money and men ----------
test('recruiting, kits, replacements and reorganising', () => {
  const w = sandbox(3), cap = w.sides.blue.capitalId, buy = (unit, extra = {}) => w.command('blue', { type: 'recruit', territoryId: cap, unit, ...extra }); w.sides.blue.points = 1000;
  const r = buy('rifle'), g = w.group(r.groupId); assert.equal(w.sides.blue.points, 940); assert.equal(buy('militia').ok, false); assert.equal(buy('dragon').ok, false);
  const price = Math.round(UNIT_TYPES.tank.cost * 0.9 / 5) * 5; assert.equal(w.recruitCost(cap, 'tank', 'blue'), price); // one works in supply
  buy('tank'); assert.equal(g.squads.length, 2); assert.equal(w.sides.blue.points, 940 - price);
  assert.equal(w.command('blue', { type: 'kit', squadId: g.squads[0].id, kit: 'plates' }).ok, true); assert.equal(w.command('blue', { type: 'kit', squadId: g.squads[0].id, kit: 'plates' }).ok, false); assert.equal(w.command('blue', { type: 'kit', squadId: g.squads[0].id, kit: 'reactive' }).ok, false);
  assert.equal(w.command('blue', { type: 'replace', groupId: g.id }).ok, false);
  g.squads[0].soldiers.splice(1, 2); g.squads[1].vehicle = { hp: 0.5, immobile: true }; const cost = w.replaceCost(g.id), before = w.sides.blue.points;
  assert.ok(cost > 60 && cost < 200); assert.ok(w.command('blue', { type: 'replace', groupId: g.id }).ok); assert.equal(w.sides.blue.points, before - cost); assert.equal(g.squads[0].soldiers.length, 5); assert.deepEqual(g.squads[1].vehicle, { hp: 1, immobile: false });
  const s = w.command('blue', { type: 'split', groupId: g.id, squadIds: [g.squads[1].id] }); assert.ok(s.ok); const h = w.group(s.groupId); assert.equal(h.squads[0].type, 'tank');
  assert.equal(w.command('blue', { type: 'split', groupId: h.id, squadIds: [h.squads[0].id] }).ok, false);
  assert.ok(w.command('blue', { type: 'transfer', squadId: h.squads[0].id, toGroupId: g.id }).ok); assert.ok(!w.groups.includes(h)); assert.equal(g.squads.length, 2);
  w.sides.blue.points = 1500; while (g.squads.length < 10) assert.ok(buy('rifle', { groupId: g.id }).ok);
  assert.equal(buy('rifle', { groupId: g.id }).ok, false); const n = buy('rifle'); assert.ok(n.ok); assert.notEqual(n.groupId, g.id);
  assert.equal(w.command('blue', { type: 'transfer', squadId: w.group(n.groupId).squads[0].id, toGroupId: g.id }).ok, false);
  const names = w.groups.flatMap(q => q.squads.map(s => s.name)); assert.equal(new Set(names).size, names.length);
  const p = w.sides.blue.points; assert.ok(w.command('blue', { type: 'disband', squadId: g.squads[0].id }).ok); assert.ok(w.sides.blue.points > p); assert.equal(g.squads.length, 9);
  w.sides.blue.points = 3; assert.match(buy('rifle').reason, /57 more points/);
  checkState(w);
});

test('income, supply lines, hunger and recovery', () => {
  const w = sandbox(7), cap = w.territory(w.sides.blue.capitalId); w.sides.blue.points = 0; wait(w, 1.01); assert.equal(w.sides.blue.points, w.sides.blue.income);
  // Cut one territory off by giving all its neighbours away.
  const t = w.held('blue').find(q => !q.capital && !q.neighbors.includes(cap.id)) || w.held('blue').find(q => !q.capital), income = w.sides.blue.income; for (const n of t.neighbors) if (n !== cap.id) w.territory(n).owner = 'red'; if (t.neighbors.includes(cap.id)) t.neighbors = t.neighbors.filter(n => n !== cap.id);
  w.resupply(); assert.equal(t.supplied, false); assert.ok(w.sides.blue.income < income);
  const g = put(w, 'blue', t.id, ['rifle', 'rifle', 'rifle', 'mg']), count = () => g.squads.reduce((n, s) => n + s.soldiers.length, 0), full = count();
  assert.equal(w.command('blue', { type: 'recruit', territoryId: t.id, unit: 'rifle' }).ok, false);
  wait(w, 6); assert.ok(g.supply < 0.6 && count() === full, 'hunger takes a while'); wait(w, 24); assert.ok(g.supply < 0.45); assert.ok(count() < full, 'then men drop out'); assert.ok(w.drainEvents().some(e => e.t === 'attrition'));
  // Back at the capital the wounded recover.
  const h = put(w, 'blue', cap.id, ['rifle', 'rifle']); for (const s of h.squads) for (const m of s.soldiers) m.status = 'wounded';
  wait(w, 40); const fit = h.squads.flatMap(s => s.soldiers).filter(m => m.status === 'ok').length; assert.ok(fit >= 3 && fit <= 10, `${fit} recovered`);
});

// ---------- fog ----------
test('reports are vague, age, and never cover what nobody can see', () => {
  const w = sandbox(12), red = put(w, 'red', w.sides.red.capitalId, Array(6).fill('regular')), hidden = !w.territory(w.sides.red.capitalId).neighbors.some(n => w.territory(n).owner === 'blue');
  assert.ok(hidden); wait(w, 5); assert.equal(w.enemyReports.filter(r => r.groupId === red.id).length, 0);
  const [mine, theirs] = touching(w, 'blue', null) || touching(w, 'blue', 'red'), near = put(w, 'red', theirs.id, Array(6).fill('regular')); wait(w, 8);
  const r = w.enemyReports.find(q => q.groupId === near.id); assert.ok(r); assert.ok(['light', 'medium', 'heavy', 'unknown'].includes(r.strength)); assert.equal(r.territoryId, theirs.id); assert.ok(r.age >= 0);
  // The group slips away behind the lines: the report stays, and gets old.
  near.territoryId = w.sides.red.capitalId; w.place(near); mine.owner = 'blue'; const kept = w.enemyReports.some(q => { wait(w, 2); return q.age >= 1; }); assert.ok(kept || !w.enemyReports.some(q => q.groupId === near.id));
  wait(w, 40); assert.ok(!w.enemyReports.some(q => q.groupId === near.id), 'old news is dropped');
});
test('events never tell blue about red affairs it could not know', () => {
  const w = createWorld(31, { size: 'small' }), { events } = play(w, 40, { think: simpleBlue });
  for (const e of events) if (e.side === 'red') assert.ok(['battle', 'reinforce', 'capture', 'win'].includes(e.t) || (e.t === 'fire' && e.text === ''), `${e.t}: ${e.text}`);
  for (const e of events) { assert.equal(typeof e.text, 'string'); assert.ok(!/[\u2013\u2014]|undefined|NaN|null|\[object/.test(e.text), e.text); }
  const lines = events.filter(e => e.t === 'headline').length; assert.ok(lines > 5 && lines < 40, `${lines} headlines in 40 hours`);
});

// ---------- the end ----------
test('taking the capital wins at once, holding eleven wins after a while', () => {
  const w = sandbox(2); w.setOwner(w.territory(w.sides.red.capitalId), 'blue'); assert.equal(w.over.winner, 'blue'); assert.equal(w.over.reason, 'capital'); assert.ok(w.drainEvents().some(e => e.t === 'win'));
  assert.equal(w.command('blue', { type: 'halt', groupId: 'g1' }).ok, false); const t = w.time; w.step(5); assert.equal(w.time, t);
  const v = sandbox(2), order = v.territories.filter(q => !q.capital); for (const q of order) if (v.held('red').length < HOLD_TO_WIN && q.owner !== 'red') v.setOwner(q, 'red');
  assert.equal(v.over, null); wait(v, HOLD_HOURS - 1); assert.equal(v.over, null); const back = v.held('red').find(q => !q.capital); v.setOwner(back, 'blue'); wait(v, 2); assert.equal(v.over, null, 'taking one back resets the clock');
  v.setOwner(back, 'red'); wait(v, HOLD_HOURS + 0.2); assert.equal(v.over.winner, 'red');
});

// ---------- whole wars ----------
test('10 hours against a passive blue and a simple scripted blue', () => {
  for (let seed = 1; seed <= 10; seed++) for (const think of [null, simpleBlue]) {
    const w = createWorld(seed, { size: 'small' }), stuck = watchForStuck();
    play(w, 10, { think, seed, onTick: q => { checkState(q); stuck(q); } });
    assert.ok(w.time >= START_HOUR + 9.9 || w.over); assert.ok(w.sides.red.points < 700 && w.sides.blue.points < 700);
    assert.ok(w.groups.some(g => g.side === 'red'));
  }
});

test('long wars: red presses on, stays beatable, and nothing breaks', () => {
  const wins = { blue: 0, red: 0, none: 0 }; let passiveLosses = 0, hours = 0, pushes = 0;
  for (let seed = 1; seed <= 26; seed++) { // enough wars that luck does not decide the test
    const w = createWorld(seed, { size: 'small', level: 'easy' }), stuck = watchForStuck(), { events } = play(w, 260, { think: simpleBlue, seed, onTick: q => { if (q.ticks % 150 === 0) checkState(q); stuck(q); } });
    wins[w.over ? w.over.winner : 'none']++;
    const moves = events.filter(e => (e.t === 'battle' || e.t === 'capture') && e.side === 'red').length; assert.ok(moves >= Math.floor(w.time / 35), `seed ${seed}: red moved on ${moves} towns in ${w.time | 0} hours`); hours += w.time - START_HOUR; pushes += moves;
  }
  assert.ok(pushes / hours * 25 >= 2, `on average red moves on two towns a day: ${(pushes / hours * 25).toFixed(2)}`); // the bar for one war is lower, that for all of them together is not
  assert.ok(wins.blue >= 6, `a plain player should win often enough: ${JSON.stringify(wins)}`); assert.ok(wins.red >= 3, `red should win sometimes: ${JSON.stringify(wins)}`);
  // Each level is harder than the one before, for the same player and the same luck.
  const won = level => { let n = 0; for (let seed = 1; seed <= 16; seed++) { const w = createWorld(seed, { size: 'small', level }); play(w, 260, { think: simpleBlue, seed }); if (w.over && w.over.winner === 'blue') n++; } return n; }, tally = ['easy', 'normal', 'hard'].map(won);
  assert.ok(tally[0] > tally[1] && tally[1] >= tally[2], `wins on easy, normal and hard: ${tally}`);
  for (let seed = 1; seed <= 6; seed++) { const w = createWorld(seed, { size: 'small' }); play(w, 260, { seed }); if (w.over && w.over.winner === 'red') { passiveLosses++; assert.ok(w.time > 45, `seed ${seed}: over after ${w.time | 0} hours, too fast`); } }
  assert.ok(passiveLosses >= 5, 'doing nothing should lose the war');
});

test('a saved war continues exactly like the original', () => {
  const a = createWorld(19, { size: 'small' }), run = play(a, 21.3, { think: simpleBlue, seed: 5 });
  const text = JSON.stringify(a), b = World.fromJSON(JSON.parse(text)); assert.equal(JSON.stringify(b), text); assert.throws(() => World.fromJSON({ version: 99 }));
  const fights = new Map([...run.fights].map(([id, f]) => [id, clone(f)])), rng = new RNG(1); rng.s = run.rng.s;
  play(a, 60, { think: simpleBlue, fights: run.fights, rng: run.rng }); play(b, 60, { think: simpleBlue, fights, rng });
  assert.equal(JSON.stringify(b), JSON.stringify(a)); assert.ok(a.time > 60 || a.over);
});

test('the same orders at the same ticks give the same war, at any frame rate', () => {
  const run = (dt, log) => { const w = createWorld('dawn'); let k = 0; while (w.ticks < 6000) { while (k < log.length && log[k].tick === w.ticks) w.command(log[k].side, log[k++].cmd); w.step(dt); } return w; };
  const w0 = createWorld('dawn'), g = w0.groups.find(q => q.side === 'blue' && !q.move), to = w0.territory(g.territoryId).neighbors[0];
  const log = [{ tick: 0, side: 'blue', cmd: { type: 'move', groupId: g.id, to } }, { tick: 1200, side: 'blue', cmd: { type: 'recruit', territoryId: w0.sides.blue.capitalId, unit: 'mg' } }];
  const a = run(1 / 30, log), b = run(1 / 60, log); assert.equal(a.ticks, b.ticks); assert.deepEqual(a.log, b.log); assert.equal(a.log.length, 2); a.carry = b.carry = 0;
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('squads fit the roster module', () => { const s = makeSquad(new RNG(1), 'blue', 'rifle'); assert.ok(groupPower({ squads: [s], supply: 1 }) > 30); });
