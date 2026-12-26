// What a critic ran into on the world map: orders that went to another town, help that was no help, a map that slid away under a click, one arrow for two
// enemy columns, names on top of each other, and attacks that turned round.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, click, right, drag, move, win, toasts, errors } from './game.harness.js';
import { printedNames } from '../src/render/places.js';
import { drawNotes } from '../src/render/notes.js';
import { battleTransform } from '../src/render/camera.js';

const act = game.actionsRef, v = game.view, HOUR = 20;
const since = fn => { toasts.length = 0; fn(); return [...toasts]; };
const fresh = (seed = 4242, size = 'normal') => { act.newGame(seed, 'normal', size); game.waitForMe = false; frames(3); act.zoomOut(); frames(25); act.selectGroup(null); return game.world; };
const layer = () => game.worldView.forces, items = kind => layer().layout(game.camera, game.world, 0).filter(i => i.kind === kind), of = g => items('group').find(i => i.id === g.id);
const counter = g => { const i = of(g); return [i.x, i.y]; }, sign = t => { const s = game.camera.toScreen(t.x, t.y); return [s.x, s.y]; };
const mine = w => w.groups.filter(g => g.side === 'blue' && !g.inBattle), goalOf = g => (g.move ? g.move.path.at(-1) : null), stop = w => { for (const g of w.groups) { g.move = g.next = null; delete g.alone; w.place(g); } };
const put = (w, side, id, types) => { const g = w.newGroup(side, id); for (const t of types) g.squads.push(w.newSquad(side, t, g)); g.plan = [...types]; w.place(g); return g; };
const over = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
// A quiet world: nobody in it but whom the test puts there.
const empty = (seed, size) => { const w = fresh(seed, size); w.ai = {}; w.groups = []; w.reports = { blue: [], red: [] }; w.transports = []; w.drainEvents(); return w; };
// An enemy town with roads from two of our towns, that come in from different sides.
const front = w => { const own = id => w.territory(id).owner === 'blue', t = w.territories.find(q => q.owner !== 'blue' && !q.capital && new Set(q.neighbors.filter(own).map(n => w.edge(q.id, n))).size > 1); t.owner = 'red'; const [a, b] = t.neighbors.filter(own); return { t, a, b, cap: w.sides.blue.capitalId }; };
// Our town under attack from two sides, by columns that somebody has seen or not.
const attacked = (reported = [true, true]) => {
  const w = empty(26), t = w.territories.find(q => q.owner === 'blue' && !q.capital && new Set(q.neighbors.map(n => w.edge(q.id, n))).size > 1), a = t.neighbors[0], b = t.neighbors.find(n => w.edge(t.id, n) !== w.edge(t.id, a));
  put(w, 'blue', t.id, ['rifle', 'mg', 'at']); const A = put(w, 'red', t.id, Array(8).fill('regular')), B = put(w, 'red', t.id, ['regular', 'regular']);
  [A, B].forEach((g, i) => { if (reported[i]) w.reports.blue.push({ id: `q${i}`, groupId: g.id, territoryId: t.id, x: t.x, y: t.y, strength: i ? 'light' : 'heavy', age: 0.2, power: 300, to: null, clear: true }); });
  w.startBattle(t.id, 'red', { [A.id]: a, [B.id]: b }); game.worldEvents(w.drainEvents()); return { w, t, a, b, A, B, f: game.fights.get(t.id), edges: [w.edge(t.id, a), w.edge(t.id, b)] };
};

// ---------- 1: the click that gives orders ----------
test('a right click on the sign of a town goes to that town, whatever counter or report lies over it', () => {
  const w = empty(4242), { t, a, b } = front(w), A = put(w, 'blue', b, ['rifle']), C = put(w, 'blue', a, ['rifle']); frames(20);
  C.move = { from: a, to: t.id, progress: 0.97, path: [t.id] }; w.place(C); const from = w.territories.find(q => q.owner === 'red' && q !== t); w.reports.blue.push({ id: 'over', groupId: null, territoryId: from.id, x: t.x, y: t.y, strength: 'heavy', age: 0, power: 500, to: null, clear: true }); frames(20);
  // Whatever the layout did to keep them off: here they lie on it.
  const lay = layer().layout.bind(layer()), [sx, sy] = sign(t), on = i => { i.x = sx; i.y = sy; i.box = { x0: sx - 20, y0: sy - 20, x1: sx + 20, y1: sy + 20 }; return i; };
  for (const kind of ['group', 'report']) {
    layer().layout = (...q) => { const out = lay(...q).filter(i => (i.kind === 'group' && i.id === A.id) || i.kind === kind); out.filter(i => i.id !== A.id).forEach(on); return out; };
    try {
      const p = game.worldView.pick(sx, sy, game.camera, w); assert.ok(kind === 'group' ? p.id === C.id : p.id === from.id, 'the counter or the report is what lies on top'); act.selectGroup(A.id); A.move = null; right(sx, sy); assert.equal(goalOf(A), t.id, `${kind}: right click`);
      move(sx, sy); assert.equal(v.goal, t.id, `${kind}: the route shown is the one it takes`); A.move = null; frames(2); drag(...counter(A), sx, sy); assert.equal(goalOf(A), t.id, `${kind}: dropped`);
    } finally { delete layer().layout; }
  }
});
test('a click on somebody on the road means the town he is going to, not the one he came from', () => {
  const w = empty(4242), { t, a, b } = front(w), A = put(w, 'blue', b, ['rifle']), C = put(w, 'blue', a, ['rifle']); C.move = { from: a, to: t.id, progress: 0.5, path: [t.id] }; w.place(C);
  const far = w.territories.find(q => q.owner === 'red' && q !== t && q.neighbors.some(n => w.territory(n).owner === 'red')), to = far.neighbors.find(n => w.territory(n).owner === 'red'), l = w.link(far.id, to), mid = l.points[l.points.length >> 1];
  w.reports.blue.push({ id: 'road', groupId: null, territoryId: far.id, x: mid[0], y: mid[1], strength: 'medium', age: 0, power: 300, to, clear: true }); frames(20); const at = (x, y) => game.worldView.goalAt(x, y, game.camera, w);
  if (!game.worldView.townAt(...counter(C), game.camera, w)) assert.equal(at(...counter(C)), t.id); const r = items('report')[0]; if (!game.worldView.townAt(r.x, r.y, game.camera, w)) assert.equal(at(r.x, r.y), to);
  act.selectGroup(A.id); A.move = null; frames(1); assert.deepEqual(since(() => { const [x, y] = counter(A); drag(x, y, x + 16, y - 4); }).filter(q => /already/.test(q)), [], 'put back where it stood'); assert.equal(A.move, null);
});
test('counters keep off the signs of the towns next door', () => {
  let covered = 0, signs = 0; for (const seed of [20, 7, 11]) {
    const w = fresh(seed, 'large'); for (const g of mine(w)) { g.move = null; w.place(g); } frames(20); const boxes = items('group').map(i => i.box);
    for (const t of w.territories) { const [x, y] = sign(t); if (x < 0 || y < 0 || x > 1440 || y > 900) continue; signs++; if (boxes.some(b => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1)) covered++; }
  }
  assert.ok(signs > 60); assert.equal(covered, 0, `${covered} of ${signs} signs lie under a counter`);
});

// ---------- 3: help ----------
test('only who can fight is offered as help, and it says what a mixed task force does already', () => {
  const { w, t, f } = attacked(), base = w.territories.find(q => q.owner === 'blue' && (q.capital || q.kind === 'airfield') && q !== t && Math.hypot(q.x - t.x, q.y - t.y) < 1300); assert.ok(base);
  const H = put(w, 'blue', base.id, ['gunship', 'gunship']), G = put(w, 'blue', base.id, ['battery']), M = put(w, 'blue', base.id, ['rifle', 'gunship']), R = put(w, 'blue', base.id, ['rifle', 'mg']); w.step(4); game.worldEvents(w.drainEvents());
  const list = game.helpers(f), by = g => list.find(q => q.id === g.id); assert.equal(by(H), undefined); assert.equal(by(G), undefined); assert.deepEqual(by(M).covers, ['gunships']); assert.deepEqual(by(R).covers, []);
  let r = since(() => act.worldCommand({ type: 'move', groupId: R.id, to: t.id })); assert.deepEqual(r.filter(q => /loses|airfield/.test(q)), []);
  r = since(() => act.worldCommand({ type: 'move', groupId: M.id, to: t.id })); assert.ok(r.some(q => q.startsWith(`${t.name} loses the helicopters of `) && q.endsWith('while it marches.')), r.join()); assert.equal(r.some(q => q.startsWith(`No airfield at ${t.name}.`)), !t.capital && t.kind !== 'airfield');
});

// ---------- 5: the map keeps still ----------
test('the map does not slide while you pick a second task force with Shift, and slides when your hand rests', () => {
  const w = fresh(402704), [a, b] = mine(w); stop(w); b.territoryId = a.territoryId; w.place(b); frames(20); let x = game.camera.x; const one = counter(a), two = counter(b);
  for (const wait of [1, 4, 8]) { act.selectGroup(null); v.selectedTerritory = null; act.zoomOut(); frames(25); ({ x } = game.camera); click(...one); assert.equal(v.selectedGroup, a.id); frames(wait); assert.equal(game.camera.x, x, 'it lies still'); click(...two, { shiftKey: true }); assert.deepEqual([...v.selectedGroups], [a.id, b.id], `after ${wait} frames`); }
  win.dispatch('keydown', { code: 'ShiftLeft', key: 'Shift', shiftKey: true }); frames(20); assert.equal(game.camera.x, x, 'not as long as Shift is down'); win.dispatch('keyup', { code: 'ShiftLeft', key: 'Shift', shiftKey: false });
});
test('while the map slides a click counts for what lay there when it began, and your own hand calls the slide off', () => {
  const w = fresh(402704), [a, b] = mine(w); stop(w); b.territoryId = a.territoryId; w.place(b); frames(20); const one = counter(a), two = counter(b); click(...one);
  // A slide of the size a card causes.
  const c = game.camera; game.unsettled = 'card'; const real = game.clearOf; game.clearOf = (places, from) => ({ x: from.x - 200 / from.zoom, y: from.y, zoom: from.zoom }); frames(12); game.clearOf = real; assert.ok(game.slide, 'it has started'); 
  c.flyTo({ x: c.x - 200 / c.zoom, y: c.y, zoom: c.zoom }, 0.45); game.slide = { from: game.slide.from, until: v.time + 0.6 }; const { from } = game.slide; assert.equal(game.eye(), from); v.selectedGroups.clear(); v.selectedGroup = a.id;
  const p = game.worldView.pick(...two, game.eye(), w); assert.equal(p && p.id, b.id); frames(12); assert.equal(game.eye(), c, 'afterwards the picture counts as it is');
  game.unsettled = 'card'; game.input.call('onPan', 30, 0); assert.equal(game.unsettled, null); game.unsettled = null;
});
test('a Shift click that hits no task force says so and changes nothing', () => {
  const w = fresh(402704), [a] = mine(w); frames(5); click(...counter(a)); const t = w.territories.find(q => { const [x, y] = sign(q), p = game.worldView.pick(x, y, game.camera, w); return p && p.kind === 'territory' && !p.reportId && q.id !== a.territoryId; }), was = v.selectedTerritory;
  const r = since(() => click(...sign(t), { shiftKey: true })); assert.ok(r.some(q => /No task force/.test(q))); assert.deepEqual([...v.selectedGroups], [a.id]); assert.equal(v.selectedTerritory, was);
});

// ---------- 4: from every side ----------
test('every side from which a column has been reported is expected, with its size, and no other', () => {
  let { f, edges, t, w } = attacked(); let list = game.expected(f); assert.deepEqual(new Set(list.map(e => e.edge)), new Set(edges)); assert.equal(list[0].edge, f.battle.spec.entry.red); assert.deepEqual(new Map(list.map(e => [e.edge, e.sizes])), new Map([[edges[0], ['heavy']], [edges[1], ['light']]])); assert.ok(list.every(e => !e.road));
  const words = view => { const seen = [], real = view.expectedFrom; view.expectedFrom = (ctx, e) => seen.push(e); try { view.expected(null, game.expected(f)); } finally { view.expectedFrom = real; } return seen; }; assert.deepEqual(new Set(words(f.view)), new Set(edges));
  // A third column that is still on the road: it counts, and has an arrow with its size of its own.
  const n = t.neighbors.find(q => !edges.includes(w.edge(t.id, q))); if (n) { w.reports.blue.push({ id: 'late', groupId: 'x', territoryId: t.id, from: n, x: 0, y: 0, strength: 'medium', age: 0, power: 300, to: t.id, clear: true }); const late = game.expected(f).find(e => e.edge === w.edge(t.id, n)); assert.deepEqual([late.sizes, late.road], [['medium'], true]); assert.equal(words(f.view).length, 2); assert.ok(game.columns(f).some(c => c.side === 'red' && c.edge === late.edge), 'also on the second half of the road'); }
  ({ f, edges } = attacked([true, false])); assert.ok(!game.expected(f).some(e => e.edge !== f.battle.spec.entry.red && e.edge === edges[1]), 'nobody saw the second one'); ({ f } = attacked([false, false])); assert.deepEqual(game.expected(f), [{ edge: f.battle.spec.entry.red, sizes: [], age: null, road: false }]);
  assert.ok(battleTransform(game.camera, f.territory)); act.focusBattle(f.territory.id); frames(25); assert.equal(v.expected.length, 1); assert.equal(game.ui.state.expected, v.expected);
});

// ---------- 6: names and notes ----------
test('four task forces in one town: short names that do not touch each other', () => {
  const w = empty(4242), id = w.sides.blue.capitalId, t = w.territory(id), gs = [1, 2, 3, 4].map(() => put(w, 'blue', id, ['rifle'])); game.camera.flyTo({ x: t.x, y: t.y, zoom: 1.6 }, 0); frames(20);
  let row = items('group').filter(i => i.named); assert.ok(row.length >= 3, `${row.length} names`); for (const i of row) for (const o of row) if (i !== o) assert.equal(over(i.name, o.name), 0);
  for (const i of row) for (const o of items('group')) if (i !== o) assert.equal(over(i.name, { x0: o.x - o.w / 2, x1: o.x + o.w / 2, y0: o.y - o.h / 2, y1: o.y + o.h / 2 }), 0, 'and lie on nobody');
  act.zoomOut(); frames(25); act.selectGroups(gs.slice(0, 2).map(g => g.id)); frames(5); row = items('group').filter(i => i.named); assert.equal(row.length, 2, 'the chosen ones, also from afar'); assert.equal(over(row[0].name, row[1].name), 0);
});
test('one line for all who wait in a town, one for a column, and notes from the map keep off each other', () => {
  const w = empty(4242), { t, a, cap } = front(w), A = put(w, 'blue', a, ['rifle']), B = put(w, 'blue', a, ['rifle']), C = put(w, 'blue', cap, ['rifle']); put(w, 'red', t.id, ['regular']); act.worldCommand({ type: 'move', groupIds: [A, B, C].map(g => g.id), to: t.id }); frames(10); assert.ok(w.isWaiting(A) && w.isWaiting(B));
  const waits = items('note').filter(i => /wait/.test(i.text)); assert.equal(waits.length, 1); assert.match(waits[0].text, new RegExp(`^2 wait for ${C.name.replace('Task Force ', '')}, `));
  stop(w); act.worldCommand({ type: 'move', groupIds: [A, B].map(g => g.id), to: cap }); for (const g of [A, B]) { g.move.progress = 0.4; w.place(g); } frames(10); assert.equal(items('note').length, 1, 'the hours of a column');
  const seen = [], n = (text, row) => ({ x: t.x, y: t.y, text, age: 2, row }), [x, y] = sign(t);
  const cam = { w: 1440, h: 900, toScreen: () => ({ x, y }) }, block = [{ x0: x - 60, x1: x + 60, y0: y + 70, y1: y + 95 }];
  printedNames.length = 0; const ctx = new Proxy({}, { get: (_, k) => (k === 'measureText' ? s => ({ width: s.length * 6 }) : (...q) => { if (k === 'translate') seen.push(q); if (k === 'fillText') seen.push([k, ...q]); }), set: () => true });
  drawNotes(ctx, cam, [n('Castle: 2 squads by ship, 4 h', 0), n('Arrow: 1 squad by ship, 4 h', 0)], block); const ys = seen.filter(q => q[0] !== 'fillText').map(q => q[1]); assert.ok(ys.length >= 2); assert.ok(Math.abs(ys.at(-1) - ys[0]) >= 18, `${ys}`); assert.ok(ys[0] - 9 >= y + 95 || ys[0] + 9 <= y + 70, 'clear of what stands there');
});

// ---------- 9: attacks that were on their way ----------
test('nobody turns round, and one line says it when a joint attack falls apart', () => {
  const w = empty(4242), { t, a, cap } = front(w), A = put(w, 'blue', a, ['rifle']), C = put(w, 'blue', cap, ['rifle']); put(w, 'red', t.id, ['regular']); const say = () => w.drainEvents().filter(e => /joint attack/.test(e.text || ''));
  w.command('blue', { type: 'move', groupId: A.id, to: t.id }); w.step(0.3 * w.link(a, t.id).hours * HOUR); const left = w.eta(A.id); w.command('blue', { type: 'move', groupId: C.id, to: t.id }); assert.equal(A.move.to, t.id); assert.ok(w.eta(A.id) <= left * 2 + 0.01, 'it never waits longer than it still has to march'); w.drainEvents();
  stop(w); A.territoryId = a; w.place(A); w.command('blue', { type: 'move', groupIds: [A.id, C.id], to: t.id }); assert.ok(A.move.wait); assert.equal(say().length, 0); w.step(HOUR * 0.3); w.command('blue', { type: 'halt', groupId: C.id }); const [e, ...more] = say(); assert.ok(e, 'it says so'); assert.equal(more.length, 0);
  assert.match(e.text, new RegExp(`The joint attack on ${t.name} is off\\. ${A.name.replace('Task Force ', '')} goes on alone\\.`)); w.step(HOUR * 0.4); assert.equal(say().length, 0, 'once');
});
test('an attack that arrives together says nothing of the kind', () => {
  const w = empty(4242), { t, a, b } = front(w), A = put(w, 'blue', a, ['rifle']), B = put(w, 'blue', b, ['rifle']); put(w, 'red', t.id, ['regular']); w.command('blue', { type: 'move', groupIds: [A.id, B.id], to: t.id });
  for (let i = 0; i < 200 && !w.battles.length; i++) w.step(1); assert.equal(w.battles.length, 1); assert.equal(w.drainEvents().filter(e => /joint attack/.test(e.text || '')).length, 0);
});

// ---------- 12: the sign of the helicopters ----------
test('a task force that only flies has a helicopter on its counter, guns keep their dot', () => {
  const w = empty(4242), id = w.sides.blue.capitalId, drawn = [], real = layer().helicopter; layer().helicopter = (...q) => drawn.push(q); try {
    const G = put(w, 'blue', id, ['battery']); frames(2); assert.equal(drawn.length, 0); const H = put(w, 'blue', id, ['gunship', 'gunship']); frames(1); assert.ok(drawn.length > 0); w.groups = w.groups.filter(g => g !== H); drawn.length = 0; H.squads.push(...G.squads); w.groups = [H]; frames(2); assert.equal(drawn.length, 0, 'guns beside them: the dot');
  } finally { delete layer().helicopter; assert.ok(real); }
});
test('nothing went wrong on the way', () => assert.deepEqual(errors, []));
