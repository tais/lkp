// Round four of the conductor: the Forces screen and the clock, map sizes, several task forces at once, news from the map, opening fire,
// rockets and helicopters, and all of it through a save.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, until, click, drag, right, key, at, enter, move, store, toasts, errors, canvas } from './game.harness.js';
import { SAVE_KEY, rebuild, packBattle, fingerprint, summary, Shelf } from '../src/save.js';
import { Battle } from '../src/tactical/battle.js';
import { SIZES } from '../src/world/world.js';
import { SELECTED, groupColor } from '../src/core/constants.js';

const act = game.actionsRef, v = game.view, copy = o => JSON.parse(JSON.stringify(o)), blue = f => f.battle.squadsOf('blue').filter(s => s.active);
const drive = gen => { let r = gen.next(); while (!r.done) r = gen.next(); return r.value; };
const heard = []; { const ui = game.audio.ui.bind(game.audio); game.audio.ui = n => { heard.push(n); ui(n); }; }
const since = fn => { toasts.length = heard.length = 0; fn(); return { toasts: [...toasts], heard: [...heard] }; };
const fresh = (seed = 4242, size = 'normal') => { act.newGame(seed, 'normal', size); game.waitForMe = false; frames(3); return game.world; };
const reload = () => { act.toTitle(); act.continueGame(); until(() => !game.restoring); frames(2); };
// Where the counter of a task force and the sign of a town can be clicked.
const counter = g => { const i = game.worldView.forces.layout(game.camera, game.world, 0).find(q => q.kind === 'group' && q.id === g.id), b = i.box; return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; };
const town = t => { const s = game.camera.toScreen(t.x, t.y); return [s.x, s.y]; };
const clear = (w, ok) => w.territories.find(t => { const [x, y] = town(t), p = game.worldView.pick(x, y, game.camera, w); return p && p.kind === 'territory' && p.id === t.id && ok(t); });
const mine = w => w.groups.filter(g => g.side === 'blue' && !g.move && !g.inBattle);
const settle = () => { frames(10); act.zoomOut(); frames(25); };

// ---------- sizes ----------
test('a new campaign has the size that was chosen, and the camera and the title know it', () => {
  for (const size of ['large', 'small', 'normal']) {
    const w = fresh(4242, size); assert.equal(w.size, size); assert.equal(w.territories.length, SIZES[size].towns); assert.deepEqual(game.camera.land, { w: w.w, h: w.h }); assert.ok(Math.abs(game.camera.zoom - game.camera.minZoom) < 1e-9, 'all of it in sight');
    assert.equal(new Shelf().settings().size, size); game.save(); const s = summary(store.get(SAVE_KEY)); assert.equal(s.size, size); assert.equal(s.towns, SIZES[size].towns); assert.equal(s.need, w.need);
  }
  const old = JSON.parse(store.get(SAVE_KEY)); delete old.world.size; assert.equal(summary(JSON.stringify(old)).size, 'small', 'a save from before there were sizes');
  let told = null; const show = game.ui.showTitle.bind(game.ui); game.ui.showTitle = o => { told = o; show(o); }; act.toTitle(); game.ui.showTitle = show; assert.equal(told.size, 'normal'); assert.equal(told.saved.size, 'normal'); act.continueGame(); until(() => !game.restoring);
});

// ---------- the Forces screen ----------
test('B opens and closes the Forces screen, the clock stands still meanwhile and goes on as it was', () => {
  const w = fresh(); act.togglePause(); frames(2); assert.equal(game.paused, false); key('KeyB', 'b'); frames(1); assert.ok(game.forces); assert.ok(game.ui.forces.isOpen); assert.equal(v.shopping, true); const { time } = w; frames(10); assert.equal(w.time, time, 'time stands still');
  key('KeyB', 'b'); frames(3); assert.equal(game.forces, null); assert.equal(game.ui.forces.isOpen, false); assert.equal(v.shopping, false); assert.equal(game.paused, false); assert.ok(w.time > time, 'and goes on');
  act.togglePause(); frames(1); key('KeyB', 'b'); frames(1); key('Escape', 'Escape'); frames(2); assert.equal(game.forces, null); assert.equal(game.menuOpen, false, 'Escape closes one thing'); assert.equal(game.paused, true, 'it was standing still, and still does');
  assert.equal(act.unplan(0), undefined);
});
test('it knows what was asked for, and what lies behind it does not listen', () => {
  const w = game.world, g = mine(w)[0]; act.selectGroup(null); act.forces(true); assert.deepEqual(copy(game.forces), { siteId: null, groupId: null, fresh: false, n: game.forces.n }); const { n } = game.forces;
  act.forces(true, { siteId: w.sides.blue.capitalId }); assert.equal(game.forces.siteId, w.sides.blue.capitalId); assert.equal(game.forces.n, n + 1); act.forces(false); frames(1);
  act.selectGroup(g.id); act.forces(true); assert.equal(game.forces.groupId, g.id, 'the chosen task force is the one you add to'); act.forces(true, { fresh: true }); assert.equal(game.forces.groupId, null); assert.equal(game.forces.fresh, true); frames(1);
  const { x, y } = game.camera, r = since(() => { key('KeyM', 'm'); key('Space', ' '); game.input.call('onPan', 90, 0); }); assert.ok(r.toasts.some(t => /with B or Escape/.test(t))); assert.deepEqual([game.camera.x, game.camera.y, game.paused], [x, y, true]);
  act.togglePause(); assert.equal(game.forces, null, 'pressing play means: go on'); assert.equal(game.paused, false); act.forces(true); frames(1); act.menu(true); assert.equal(game.forces, null); act.menu(false); assert.equal(game.paused, false);
});
test('in a battle it says where troops are raised, and B stays the air strike there', () => {
  act.newGame(11, 'normal', 'small'); act.togglePause(); until(() => game.fights.size); const f = [...game.fights.values()][0]; act.forces(true); frames(1); act.focusBattle(f.territory.id); frames(1); assert.equal(game.forces, null, 'going into a battle closes it'); frames(25); assert.equal(game.fight, f);
  let r = since(() => act.forces(true)); assert.equal(game.forces, null); assert.ok(r.toasts.some(t => /world map/.test(t))); r = since(() => key('KeyB', 'b')); assert.equal(game.forces, null); assert.ok(r.toasts.length || game.armedSupport === 'airstrike', 'the key is not silent'); game.setSupport(null);
});

// ---------- several task forces ----------
test('Shift click adds and takes away, a right click and a drag send all of them, and whoever stays says why', () => {
  const w = fresh(4242); settle(); const [a, b, c] = mine(w), goal = clear(w, t => t.owner !== 'blue' && !w.groups.some(g => g.territoryId === t.id) && !w.reports.blue.some(r => r.to === t.id) && t.neighbors.some(n => w.territory(n).owner === 'blue'));
  click(...counter(a)); assert.deepEqual([...v.selectedGroups], [a.id]); const { x, y } = game.camera; click(...counter(b), { shiftKey: true }); assert.deepEqual([...v.selectedGroups], [a.id, b.id]); assert.equal(v.selectedGroup, b.id); assert.deepEqual([game.camera.x, game.camera.y], [x, y], 'the map keeps still for the next one');
  click(...counter(b), { shiftKey: true }); assert.deepEqual([...v.selectedGroups], [a.id]); assert.equal(v.selectedGroup, a.id); click(...counter(b), { shiftKey: true });
  right(...town(goal)); assert.equal(a.move && a.move.path.at(-1), goal.id); assert.equal(b.move && b.move.path.at(-1), goal.id); assert.equal(c.move, null); assert.ok(w.joint(goal.id, 'blue').groupIds.length >= 2); assert.ok(a.move.wait || b.move.wait || Math.abs(w.eta(a.id) - w.eta(b.id)) < 0.1, 'they arrive together');
  for (const g of [a, b]) { g.move = null; delete g.alone; } frames(2); drag(...counter(a), ...town(goal)); assert.ok(a.move && b.move, 'dragging one of them takes the others along'); for (const g of [a, b]) g.move = null; frames(2);
  if (a.territoryId !== b.territoryId) { drag(...counter(a), ...counter(b)); assert.equal(a.move && a.move.path.at(-1), b.territoryId, 'dropped on the counter of another chosen one: to where that one stands'); assert.equal(b.move, null); a.move = null; act.selectGroups([a.id, b.id]); frames(2); }
  drag(...counter(c), ...town(goal)); assert.ok(c.move && !a.move && !b.move, 'dragging another one is about that one'); assert.deepEqual([...v.selectedGroups], [c.id]); c.move = null;
  act.selectGroups([a.id, b.id]); b.inBattle = true; const r = since(() => right(...town(goal))); b.inBattle = false; assert.ok(a.move && !b.move); assert.ok(r.toasts.some(t => /stays behind\. This task force is in a battle\./.test(t)), r.toasts.join()); assert.ok(r.heard.includes('deny')); a.move = null;
});
test('a box with Shift chooses everybody inside it, and an empty one says so', () => {
  const w = fresh(4242); settle(); const all = w.groups.filter(g => g.side === 'blue'), spots = all.map(counter), xs = spots.map(s => s[0]), ys = spots.map(s => s[1]), { x, y } = game.camera, seen = [];
  const e = { pointerId: 1, button: 0, shiftKey: true }, from = [Math.min(...xs) - 30, Math.min(...ys) - 30], to = [Math.max(...xs) + 30, Math.max(...ys) + 30]; canvas.dispatch('pointerdown', { ...e, clientX: from[0], clientY: from[1] }); move(...to); seen.push(!!game.box); canvas.dispatch('pointerup', { ...e, clientX: to[0], clientY: to[1] });
  assert.deepEqual(seen, [true]); assert.equal(game.box, null); assert.deepEqual([...v.selectedGroups].sort(), all.map(g => g.id).sort()); assert.deepEqual([game.camera.x, game.camera.y], [x, y], 'the map lies still under a box');
  act.selectGroup(null); const r = since(() => drag(700, 860, 760, 890, { shiftKey: true })); assert.ok(r.toasts.length, 'nobody in there'); assert.equal(v.selectedGroups.size, 0);
  canvas.dispatch('pointerdown', { ...e, clientX: from[0], clientY: from[1] }); move(...to); key('Escape', 'Escape'); assert.equal(game.box, null); canvas.dispatch('pointerup', { ...e, clientX: to[0], clientY: to[1] }); assert.equal(v.selectedGroups.size, 0, 'Escape calls it off');
});
test('panels may write the selection directly, and a task force that is gone leaves it', () => {
  const w = game.world, [a, b] = mine(w); act.selectGroups([a.id, b.id]); assert.equal(v.selectedGroup, b.id); w.groups = w.groups.filter(g => g !== b); frames(1); assert.deepEqual([...v.selectedGroups], [a.id]); assert.equal(v.selectedGroup, a.id); w.groups.push(b);
  v.selectedGroup = b.id; frames(1); assert.deepEqual([...v.selectedGroups], [b.id]); v.selectedGroup = null; frames(1); assert.equal(v.selectedGroups.size, 0); act.selectGroup(a.id); act.selectGroup(b.id, true); assert.equal(v.selectedGroups.size, 2); key('Escape', 'Escape'); assert.equal(v.selectedGroups.size, 0);
});
test('a click on the map that sends nobody says why', () => {
  const w = fresh(4242); settle(); const g = mine(w).find(q => clear(w, t => t.id === q.territoryId)), here = w.territory(g.territoryId); act.selectGroup(null); let r = since(() => right(...town(here))); assert.ok(r.toasts.some(t => /Click one of your task forces first/.test(t)) && r.heard.includes('deny'));
  act.selectGroup(g.id); frames(12); r = since(() => right(...town(here))); assert.ok(r.toasts.some(t => t.includes(`already at ${here.name}`)), r.toasts.join()); assert.equal(g.move, null);
  game.set('marched', false); const goal = clear(w, t => t !== here && t.owner === 'blue'); r = since(() => click(...town(goal))); assert.ok(r.toasts.some(t => t.startsWith(`Right click ${goal.name}`)), r.toasts.join()); assert.equal(v.selectedGroup, g.id); assert.equal(g.move, null);
  frames(12); right(...town(goal)); assert.ok(g.move); assert.equal(game.settings.marched, true); g.move = null; act.selectGroup(g.id); frames(12); r = since(() => click(...town(goal))); assert.deepEqual(r.toasts, [], 'he knows now');
});

test('a key that belongs to a battle says so on the map, and never does nothing', () => {
  fresh(4242); settle(); game.fights.clear(); act.selectGroup(null); v.selectedTerritory = null;
  for (const k of 'qwertdfxgulijkzcvas') { const r = since(() => key('Key' + k.toUpperCase(), k)); assert.deepEqual([r.toasts, r.heard], [['That key works in a battle, and there is none now.'], ['deny']], k); }
  assert.match(since(() => key('Digit3', '3')).toasts[0], /works in a battle/); assert.match(since(() => key('Backquote', '`')).toasts[0], /no battle/); assert.match(since(() => key('Enter', 'Enter')).toasts[0], /town/); for (const k of 'nh') { assert.deepEqual(since(() => key('Key' + k.toUpperCase(), k)).toasts, []); key('Key' + k.toUpperCase(), k); }
});

// ---------- news from the map ----------
test('troops on their way, shelling and training have a note over the town and a sound', () => {
  const w = fresh(4242), cap = w.sides.blue.capitalId, news = fn => { game.notes = []; game.chimedAt = undefined; const r = since(fn); frames(1); return { ...r, notes: game.notes.map(n => n.text), all: [...toasts], ears: [...heard] }; }; w.sides.blue.points = 900;
  let r = news(() => act.worldCommand({ type: 'raise', siteId: cap, units: ['rifle', 'mg'] })); assert.ok(r.notes.some(t => /: 2 squads, 30 min$/.test(t)), r.notes.join()); assert.ok(r.ears.includes('order'));
  const event = e => news(() => game.worldEvents([e])); r = event({ t: 'transport', what: 'lost', territoryId: cap, side: 'blue', tone: 'bad', text: 'The troops were lost.' }); assert.deepEqual(r.notes, ['Fresh troops lost']); assert.deepEqual(r.toasts, ['The troops were lost.']); assert.ok(r.heard.includes('alert'));
  r = event({ t: 'bombard', phase: 'start', territoryId: cap, side: 'red', tone: 'bad', text: 'Shells are falling.' }); assert.deepEqual(r.toasts, ['Shells are falling.']); assert.deepEqual(r.notes, ['Under shell fire']); assert.ok(r.heard.includes('alert')); r = event({ t: 'bombard', phase: 'start', territoryId: 't3', side: 'blue', tone: 'info', text: 'One battery opens fire.' }); assert.deepEqual(r.notes, ['Our guns open fire']); assert.deepEqual(r.toasts, []); assert.ok(r.heard.includes('shelling'));
  r = event({ t: 'bombard', phase: 'end', territoryId: 't3', side: 'blue', tone: 'good', text: 'Perhaps 3 men hit.' }); assert.deepEqual([r.toasts, r.notes], [[], ['The guns have stopped']], 'on the map the note is enough'); const { x } = game.camera; game.camera.x += 9999; frames(1); r = event({ t: 'bombard', phase: 'end', territoryId: 't3', side: 'blue', tone: 'good', text: 'Perhaps 3 men hit.' }); assert.deepEqual(r.toasts, ['Perhaps 3 men hit.']); game.camera.x = x; frames(1); r = event({ t: 'train', territoryId: cap, side: 'blue', tone: 'good', text: 'Done.' }); assert.deepEqual(r.notes, ['Training done']);
  r = event({ t: 'transport', what: 'seen', territoryId: 't3', side: 'red', tone: 'warn', text: 'x' }); assert.deepEqual([r.notes, r.toasts], [[], []]);
});

test('shelling a town with real guns: a note, a sound, and an estimate when it is over', () => {
  const w = fresh(4242), red = w.groups.find(g => g.side === 'red' && !g.move), t = w.territory(red.territoryId), g = mine(w)[0], near = w.held('blue').sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y))[0]; for (const q of w.groups) if (q.move) q.move = null; w.ai.red.asleep = true; w.sides.blue.points = 500;
  const was = [near.x, near.y]; [near.x, near.y] = [t.x - 300, t.y]; g.squads.push(w.newSquad('blue', 'battery', g)); g.territoryId = near.id; let r = since(() => { game.notes = []; game.chimedAt = undefined; assert.ok(act.worldCommand({ type: 'bombard', territoryId: t.id }).ok); frames(1); }); assert.ok(game.notes.some(n => n.text === 'Our guns open fire'));
  act.togglePause(); act.setSpeed(4); toasts.length = 0; assert.ok(until(() => !w.shellings.length, 400) >= 0); frames(1); assert.ok(game.notes.some(n => n.id === t.id && n.text === 'The guns have stopped')); const { lines, waiting } = game.ui.radioLog.model; assert.ok([...lines, ...waiting].some(l => l.text.startsWith(`The guns have stopped at ${t.name}`)), 'the radio has the numbers'); r = since(() => act.worldCommand({ type: 'bombard', territoryId: t.id })); assert.ok(r.toasts.some(x => /rest/.test(x)) && r.heard.includes('deny')); [near.x, near.y] = was; act.setSpeed(1);
});

// ---------- opening fire, rockets and helicopters ----------
// Two task forces of ours attack one town from two sides, with everything that can fire standing next door.
function assault(seed = 4242) {
  const w = fresh(seed), t = w.territories.find(q => q.owner !== 'blue' && !q.capital && new Set(q.neighbors.map(n => w.edge(q.id, n))).size > 1), from = t.neighbors[0], other = t.neighbors.find(n => w.edge(t.id, n) !== w.edge(t.id, from)), [a, b, guns] = mine(w), red = w.groups.find(g => g.side === 'red' && !g.move);
  for (const type of ['battery', 'rockets', 'gunship']) guns.squads.push(w.newSquad('blue', type, guns)); guns.squads = guns.squads.filter(q => q.type !== 'x'); const cap = w.territory(w.sides.blue.capitalId); guns.territoryId = cap.id; w.place(guns); const far = [t.x, t.y]; [t.x, t.y] = [cap.x + 300, cap.y]; // near enough for all of them
  for (const g of [a, b, red]) { g.territoryId = t.id; w.place(g); } red.squads.push(w.newSquad('red', 'aa', red)); w.startBattle(t.id, 'blue', { [a.id]: from, [b.id]: other }); [t.x, t.y] = far; game.worldEvents(w.drainEvents()); const f = game.fights.get(t.id); act.togglePause(); return { w, f, a, b, guns, t };
}
let S;
test('two task forces start on two sides, and a right click places each of them on its own ground', () => {
  S = assault(); const { f } = S; enter(f); const b = f.battle, zones = b.sides.blue.zones; assert.equal(zones.length, 2); assert.equal(b.phase, 'deploy'); const [z1, z2] = zones, list = blue(f), one = list.find(s => s.edge === z1.edge && s.kind === 'infantry'), two = list.find(s => s.edge === z2.edge && s.kind === 'infantry'); assert.ok(one && two);
  v.selected.clear(); v.selected.add(one.id); v.selected.add(two.id); const was = [one.x, one.y], r = since(() => right(...at(f, z2.x + z2.w / 2, z2.y + z2.h / 2))); assert.deepEqual([one.x, one.y], was, 'he starts on the other side'); assert.ok(Math.hypot(two.x - z2.x - z2.w / 2, two.y - z2.y - z2.h / 2) < 25); assert.ok(r.toasts.some(t => t.includes(one.name) && t.includes(`from the ${one.edge}`)), r.toasts.join());
  assert.equal(game.calls().find(c => c.id === f.territory.id), undefined, 'answered by going there'); const g = game.ownGround(b); for (const z of zones) assert.ok(g.x0 <= z.x && g.x1 >= z.x + z.w && g.y0 <= z.y && g.y1 >= z.y + z.h);
});
test('the rail shows whose squad it is and which are chosen, the bar only what somebody can fire', () => {
  const { f, w } = S; game.ui.since = 1; frames(1); const { rail, orders, situation } = game.ui; game.ui.openDialog('situation'); frames(1); const row = rail.tiles.find(q => q.sq.groupId === S.b.id), head = [...rail.forces.rows.values()].find(q => q.force.id === S.b.id); assert.equal(head.el.style['--force'], groupColor(w.group(S.b.id))); v.selected.clear(); v.selected.add(row.sq.id); frames(1); assert.ok(row.btn.classList.contains('is-selected'));
  const bar = kind => !orders.support.find(q => q.kind === kind).el.hasAttribute('hidden'); for (const kind of ['artillery', 'smoke', 'rockets', 'gunship']) assert.ok(bar(kind), kind); assert.equal(bar('airstrike'), f.battle.hasSupport('blue', 'airstrike')); assert.ok(!situation.rockets.hasAttribute('hidden')); assert.ok(!situation.helis.hasAttribute('hidden')); game.ui.dialogs.close(); v.selected.clear();
});
test('opening fire is planned with the support keys, and a click on its cross takes it back', () => {
  const { f } = S, own = f.battle.sides.blue; f.battle.setFire('blue', { ...f.battle.sides.blue.fire, guns: [1, 2].map(i => ({ squadId: `gun${i}`, groupId: 'g77', name: 'Task Force Loud', territoryId: f.territory.id, place: f.territory.name, kind: 'guns', missions: 3 })) }); const left = kind => f.battle.battery('blue', kind).missions, had = [left('artillery'), left('rockets')]; frames(1); let r = since(() => key('KeyS', 's')); assert.equal(game.armedSupport, null); assert.ok(r.toasts.some(t => /once the battle begins/.test(t)), 'no helicopters before it starts');
  key('KeyZ', 'z'); assert.equal(game.armedSupport, 'artillery'); r = since(() => click(...at(f, 128, 96), { shiftKey: true })); assert.equal(own.planned.length, 1); assert.ok(r.toasts.some(t => /planned/.test(t))); assert.equal(game.armedSupport, 'artillery', 'with Shift the next one follows'); click(...at(f, 140, 80)); assert.equal(own.planned.length, 2); assert.equal(game.armedSupport, null);
  key('KeyA', 'a'); click(...at(f, 120, 90)); assert.equal(own.planned.length, 3); assert.deepEqual([left('artillery'), left('rockets')], [had[0] - 2, had[1] - 1]); const pick = f.view.pick; f.view.pick = () => ({ kind: 'plan', id: 1 }); move(700, 400); assert.equal(v.hoverPlan, 1); assert.equal(canvas.style.cursor, 'pointer');
  r = since(() => click(700, 400)); f.view.pick = pick; assert.deepEqual(own.planned.map(p => p.kind), ['artillery', 'rockets']); assert.equal(left('artillery'), had[0] - 1); assert.ok(r.toasts.some(t => /The battery has it back/.test(t))); assert.ok(until(() => /Opening fire: 2 batteries/.test(game.ui.orders.deployText.textContent), 400) >= 0, game.ui.orders.deployText.textContent);
});
test('a battle that is still being planned comes back with its plan', () => {
  const { f } = S, id = f.territory.id, plan = copy(f.battle.sides.blue.planned), was = fingerprint(f.battle), places = f.battle.squadsOf('blue').map(s => [s.x, s.y]);
  f.battle.sides.blue.support = 0; for (const e of f.battle.log) assert.ok(e.cmd); // the points were given by hand above, so the paper is written with a cheat instead
  const spec = copy(f.battle.spec), twin = new Battle(spec); twin.command('blue', { type: 'cheat', what: 'support', on: true }); for (const e of f.battle.log) if (e.by !== 'ai') twin.command(e.side, copy(e.cmd)); assert.deepEqual(twin.sides.blue.planned.map(p => p.kind), plan.map(p => p.kind)); assert.deepEqual(twin.squadsOf('blue').map(s => [s.x, s.y]), places); void was;
  f.battle = twin; f.view.battle = twin; game.save(); reload(); const back = game.fights.get(id); assert.equal(back.battle.phase, 'deploy'); assert.equal(fingerprint(back.battle), fingerprint(twin)); assert.deepEqual(back.battle.sides.blue.planned, twin.sides.blue.planned); assert.equal(back.battle.sides.blue.zones.length, 2); S.f = back;
});
test('rockets, helicopters, air defence, shaken men and two columns: a running battle comes back exactly', () => {
  const spec = { ...copy(S.f.battle.spec), shaken: { red: 0.7 }, works: 2 }, b = new Battle(spec); b.command('blue', { type: 'cheat', what: 'support', on: true }); b.command('blue', { type: 'support', kind: 'artillery', x: 150, y: 90 }); b.command('blue', { type: 'support', kind: 'smoke', x: 90, y: 90 }); b.command('blue', { type: 'unplan', index: 0 }); b.command('blue', { type: 'support', kind: 'artillery', x: 140, y: 100 }); b.command('blue', { type: 'begin' });
  const recs = [], flown = []; for (let i = 0; i < 900 && b.phase === 'live'; i++) {
    if (i === 60) assert.ok(b.command('blue', { type: 'support', kind: 'gunship', x: 130, y: 96 }).ok); if (i === 120) assert.ok(b.command('blue', { type: 'support', kind: 'rockets', x: 150, y: 96 }).ok); if (i === 300) b.command('blue', { type: 'delegate', on: true });
    if (i === 200) b.setFire('blue', { ...copy(b.sides.blue.fire), guns: [], rockets: [] }, 0); if (i % 150 === 149) recs.push([copy(packBattle(b)), b.aircraft.length]); b.step(); if (b.aircraft.length) flown.push(i);
  }
  assert.ok(flown.length > 50, 'helicopters came'); assert.ok(recs.some(r => r[1]), 'one save was made while they were in the air');
  for (const [rec, n] of recs) { const back = drive(rebuild(rec)); assert.ok(back, `rebuilt at ${rec.tick}`); assert.equal(back.aircraft.length, n); }
  const [rec] = recs.at(-1), back = drive(rebuild(rec)); while (back.phase === 'live') back.step(); while (b.phase === 'live') b.step(); assert.deepEqual(back.result, b.result, 'and it ends the same way');
});
test('helicopters that are shot down are gone from the campaign, and the news says so', () => {
  const { w, f, guns } = S, heli = game.world.groups.flatMap(g => g.squads).find(q => q.type === 'gunship'); assert.ok(heli); assert.ok(f.battle.sides.blue.fire.gunships.some(g => g.squadId === heli.id)); f.battle.fireLosses.push(heli.id); if (game.fight) act.zoomOut(); frames(30); if (game.paused) act.togglePause();
  act.autoResolve(f.territory.id); assert.ok(until(() => !game.fights.has(f.territory.id), 6000) >= 0); frames(3); assert.equal(game.world.squad(heli.id), null); const card = game.calls().find(c => c.kind === 'done'); assert.equal(card.aircraft, 1); game.ui.callout.slow({ calls: [card], mode: 'world' }); assert.match(game.ui.callout.text.textContent, /our helicopters among them/); void w; void guns;
});
test('a save from before the rules changed starts its battles again and says what is gone', () => {
  const { f } = assault(4243), id = f.territory.id; f.battle.command('blue', { type: 'begin' }); frames(20); game.debriefs = [{ territory: f.territory, name: 'Oldtown', winner: 'red', change: null, loud: false, card: null, saved: { territoryId: id, spec: copy(f.battle.spec), log: [], tick: 0, check: '', name: 'Oldtown' } }]; game.save();
  const o = JSON.parse(store.get(SAVE_KEY)); o.rules = 2; act.toTitle(); store.set(SAVE_KEY, JSON.stringify(o)); const r = since(() => { act.continueGame(); until(() => !game.restoring); frames(2); }); assert.equal(game.fights.get(id).battle.phase, 'deploy'); assert.equal(game.debriefs.length, 0); assert.ok(r.toasts.some(t => t.includes('again from deployment') && t.includes('Oldtown can no longer be played')), r.toasts.join());
});
test('nothing threw along the way', () => assert.deepEqual(errors, []));
