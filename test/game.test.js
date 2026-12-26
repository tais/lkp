// Plays the main loop the way a person does: title screen, clicks, keys, several battles at once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, until, click, drag, right, key, at, start, second, enter, end, move, store, toasts, errors, canvas } from './game.harness.js';
import { fingerprint } from '../src/save.js';

const usable = () => game.selectedSquads().map(s => s.id);
const blue = f => f.battle.squadsOf('blue').filter(s => s.active);
const spot = (f, s) => at(f, s.x, s.y);
let A, B;

test('the game starts, also when edge panning was switched on during an earlier visit', () => {
  assert.equal(game.settings.edgePan, true); assert.equal(game.input.edgePan, true); A = start(11); assert.ok(A, 'a first battle begins'); assert.equal(game.mode, 'world');
});
test('deployment: a whole selection is placed inside the zone, nobody on top of another', () => {
  enter(A); assert.equal(A.battle.phase, 'deploy'); const z = A.battle.sides.blue.zone, list = blue(A);
  for (const s of list) game.view.selected.add(s.id);
  right(...at(A, z.x + z.w - 2, z.y + z.h - 2)); frames(1);
  for (const s of list) assert.ok(s.x > z.x - 12 && s.x < z.x + z.w + 12 && s.y > z.y - 12 && s.y < z.y + z.h + 12, `${s.name} left the zone`);
  for (const a of list) for (const b of list) if (a.id < b.id) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 2, `${a.name} stands on ${b.name}`);
});
test('Begin hands command to the player, and orders reach the right squad', () => {
  key('Enter', 'Enter'); frames(2); assert.equal(A.battle.phase, 'live'); assert.equal(A.battle.sides.blue.delegated, false);
  const [a] = blue(A); game.select(a.id, false); key('KeyQ', 'q'); assert.equal(game.view.armed, 'move');
  click(...at(A, a.x + 6, a.y)); assert.equal(game.view.armed, null); assert.equal(a.order.type, 'move');
});
test('a click with a slightly moving hand still gives the armed order and keeps the selection', () => {
  const [a] = blue(A); game.select(a.id, false); key('KeyD', 'd'); const [x, y] = at(A, a.x + 5, a.y + 5);
  drag(x, y, x - 6, y - 5); assert.deepEqual(usable(), [a.id]); assert.equal(game.view.armed, null); assert.equal(a.order.type, 'defend');
});
test('after queueing with Shift, a plain click selects another squad and leaves the queue alone', () => {
  const [a, b] = blue(A); A.battle.command('blue', { type: 'cancel', squadIds: [a.id] }); game.select(a.id, false); key('KeyQ', 'q');
  for (const d of [10, 20, 30]) click(...at(A, a.x + d, a.y + 3), { shiftKey: true });
  const legs = a.queue.length; assert.ok(legs >= 2, 'legs are queued'); click(...spot(A, b));
  assert.ok(a.queue.length >= legs - 1); assert.notDeepEqual(usable(), [a.id]); assert.equal(game.view.armed, null);
});
test('one go-code starts the whole queued plan', () => {
  const [a] = blue(A); game.select(a.id, false); game.actionsRef.cancel(); key('KeyG', 'G', { shiftKey: true }); assert.equal(game.goArmed, true);
  right(...at(A, a.x + 8, a.y)); right(...at(A, a.x + 16, a.y), { shiftKey: true }); right(...at(A, a.x + 24, a.y), { shiftKey: true });
  const codes = [a.order, ...a.queue].filter(o => o.goCode).length; assert.equal(codes, 1, 'only the first leg waits');
  key('KeyG', 'g'); frames(2); assert.equal(a.waiting, false); assert.equal(game.goArmed, false);
});
test('nothing armed or selected travels to another battle', () => {
  B = second(A.territory.id); assert.ok(B, 'a second battle runs'); game.select(blue(A)[0].id, false); key('KeyZ', 'z'); game.setSupport('artillery'); game.goArmed = true;
  enter(B); assert.equal(game.armedSupport, null); assert.equal(game.view.armed, null); assert.equal(game.goArmed, false); assert.equal(game.view.selected.size, 0);
  const s = blue(B)[0]; click(...spot(B, s)); assert.equal(B.battle.sides.blue.pendingSupport.length, 0);
});
test('Stop takes command from the lieutenant', () => {
  if (B.battle.phase === 'deploy') { B.battle.command('blue', { type: 'begin' }); } B.battle.command('blue', { type: 'delegate', on: true }); frames(1);
  game.select(blue(B)[0].id, false); key('KeyX', 'x'); assert.equal(B.battle.sides.blue.delegated, false);
});
test('the lieutenant takes over a battle you leave, also when you took command with L', () => {
  B.battle.command('blue', { type: 'delegate', on: true }); key('KeyL', 'l'); assert.equal(B.battle.sides.blue.delegated, false);
  enter(A); const t = until(() => B.battle.sides.blue.delegated || !game.fights.has(B.territory.id), 400); assert.ok(t >= 0, 'nobody took command');
});
test('a battle that ends elsewhere waits politely, and opens when you are free', () => {
  if (!game.fights.has(B.territory.id)) B = second(A.territory.id);
  B.commanded = true; game.actionsRef.togglePause(); game.actionsRef.togglePause();
  if (B.battle.phase === 'deploy') B.battle.command('blue', { type: 'begin' }); end(B);
  until(() => !game.fights.has(B.territory.id), 200); assert.ok(!game.fights.has(B.territory.id)); frames(3);
  assert.equal(game.fight, A, 'you stay in your battle'); assert.equal(game.debriefs.length, 1);
  game.actionsRef.openDebrief(B.territory.id); frames(2); assert.ok(game.replay && game.replay.fight === B);
  game.closeReplay(); frames(25); assert.equal(game.fight, A, 'and you come back to it'); assert.equal(game.paused, true); game.actionsRef.togglePause();
});
test('dead squads leave the selection', () => {
  const s = blue(A)[1]; game.select(s.id, false); s.active = false; frames(1); assert.equal(game.view.selected.size, 0); s.active = true;
});
test('saving with a battle running and continuing picks that battle up where it was', () => {
  game.actionsRef.newGame(11); game.actionsRef.togglePause(); until(() => game.fights.size); const f = [...game.fights.values()][0]; enter(f); key('Enter', 'Enter'); frames(80); game.save(); assert.ok(store.get('last-known-position.save.v1'));
  const was = [...game.fights.values()].map(f => [f.territory.id, f.battle.phase, fingerprint(f.battle)]), time = game.world.time; game.actionsRef.continueGame(); until(() => !game.restoring);
  assert.deepEqual([...game.fights.values()].map(f => [f.territory.id, f.battle.phase, fingerprint(f.battle)]), was); assert.equal(game.world.time, time); assert.equal(game.paused, true); game.actionsRef.togglePause();
});
test('the cursor follows what a click will do', () => {
  const f = [...game.fights.values()][0]; canvas.style.cursor = 'pointer'; enter(f); move(700, 450); assert.equal(canvas.style.cursor, 'default');
});
test('a new campaign starts clean', () => {
  game.setSupport('smoke'); game.goArmed = true; game.actionsRef.newGame(23); frames(2);
  assert.equal(game.armedSupport, null); assert.equal(game.goArmed, false); assert.equal(game.fights.size, 0); assert.equal(game.world.seed, 23);
});
test('a battlegroup marches by drag, by right click with a slipping hand, and from the town card', () => {
  game.actionsRef.newGame(4242); assert.equal(game.paused, true, 'a new war waits for you'); frames(3); const w = game.world, g = w.groups.find(q => q.side === 'blue' && !q.move), c = game.camera;
  const px = q => { const s = c.toScreen(q.x, q.y); return [s.x, s.y]; }, find = () => { const [x, y] = px(g); for (let dy = -70; dy < 40; dy += 3) for (let dx = -40; dx < 40; dx += 3) { const p = game.worldView.pick(x + dx, y + dy, c, w); if (p && p.kind === 'group' && p.id === g.id) return [x + dx + 5, y + dy + 5]; } return null; };
  const home = find(), town = w.territory(g.territoryId).neighbors.map(id => w.territory(id)).find(t => { const [x, y] = px(t), p = game.worldView.pick(x, y, c, w); return p && p.kind === 'territory' && p.id === t.id; }), goal = px(town); assert.ok(home && town);
  drag(...home, ...goal); frames(1); assert.deepEqual(g.move && g.move.path.at(-1), town.id, 'drag'); g.move = null; game.view.selectedGroup = null;
  frames(8); click(...home); assert.equal(game.view.selectedGroup, g.id); frames(8); click(...goal); assert.equal(game.view.selectedGroup, g.id, 'a town click keeps the group'); assert.equal(game.view.selectedTerritory, town.id); assert.equal(g.move, null);
  move(...goal); canvas.dispatch('pointerdown', { clientX: goal[0], clientY: goal[1], pointerId: 1, button: 2 }); move(goal[0] + 8, goal[1] + 3); canvas.dispatch('pointerup', { clientX: goal[0] + 8, clientY: goal[1] + 3, pointerId: 1, button: 2 });
  assert.deepEqual(g.move && g.move.path.at(-1), town.id, 'right click'); g.move = null; game.view.selectedGroup = null; const n = toasts.length; right(...goal); assert.ok(toasts.length > n, 'without a group it says what to do');
  const x = c.x; c.zoom = c.minZoom * 1.6; const [ex, ey] = [720, 860]; drag(ex, ey, ex + 90, ey); assert.ok(g.move === null && (c.x !== x), 'dragging the map moves the map'); game.paused = false; c.zoom = c.minZoom;
});
test('flying to a battle keeps your own ground clear of the panels, from whichever side you come', () => {
  const f = second(null) || [...game.fights.values()][0], m = game.ui.margins(), own = game.ownGround;
  try {
    for (const [name, g] of Object.entries({ west: { x0: 0, y0: 40, x1: 34, y1: 150 }, east: { x0: 222, y0: 40, x1: 256, y1: 150 }, north: { x0: 60, y0: 0, x1: 190, y1: 30 }, south: { x0: 60, y0: 162, x1: 190, y1: 192 } })) {
      game.ownGround = () => g; game.frameBattle(f.territory, 0); const [x0, y0] = at(f, g.x0, g.y0), [x1, y1] = at(f, g.x1, g.y1);
      assert.ok(x0 >= m.left - 1 && x1 <= 1440 - m.right + 1, `${name}: ${x0 | 0} to ${x1 | 0} across`); assert.ok(y0 >= m.top - 1 && y1 <= 900 - m.bottom + 1, `${name}: ${y0 | 0} to ${y1 | 0} down`);
    }
  } finally { game.ownGround = own; }
  enter(f); const men = blue(f), clear = men.filter(s => { const [x, y] = spot(f, s); return x > m.left - 40 && x < 1440 - m.right + 40 && y > 0 && y < 900; }); assert.ok(clear.length >= men.length / 2, `${clear.length} of ${men.length} squads in the open`);
});
test('a battle asks who takes it, and the clock waits for the answer', () => {
  game.actionsRef.newGame(31); game.paused = false; game.waitForMe = true; frames(2); const f = second(null); frames(8); const card = game.ui.callout;
  assert.equal(game.paused, true); assert.equal(card.kind, 'ask'); assert.match(card.title.textContent, /under attack/); assert.equal(f.battle.phase, 'deploy');
  game.actionsRef.dismissCall(f.territory.id); frames(8); assert.equal(game.paused, false, 'later: the clock goes on'); assert.equal(game.calls().length, 0);
});
test('auto-resolve fights to the end without you, says how it went and offers the debrief', () => {
  const f = [...game.fights.values()][0], zoom = game.camera.zoom; game.actionsRef.autoResolve(f.territory.id); frames(3); const kinds = () => game.calls().filter(c => c.id === f.territory.id).map(c => c.kind); assert.deepEqual(kinds(), ['running']);
  assert.ok(until(() => !game.fights.has(f.territory.id), 4000) >= 0); assert.equal(f.battle.phase, 'over'); frames(8);
  assert.deepEqual(kinds(), ['done']); assert.equal(game.replay, null, 'nothing opens by itself'); assert.equal(game.camera.zoom, zoom, 'the map stays where it was');
  game.actionsRef.openDebrief(f.territory.id); frames(2); assert.ok(game.replay && game.replay.fight === f); game.closeReplay(); frames(25); assert.equal(game.calls().filter(c => c.kind === 'done').length, 0);
});
test('spectate watches the lieutenant, and an order takes command after all', () => {
  const f = second(null); frames(2); assert.ok(f); game.actionsRef.spectate(f.territory.id); frames(30); assert.equal(game.fight, f); assert.equal(f.battle.phase, 'live'); assert.equal(f.battle.sides.blue.delegated, true); assert.equal(game.paused, false);
  const [s] = blue(f); game.select(s.id, false); right(...at(f, s.x + 6, s.y)); assert.equal(f.battle.sides.blue.delegated, false);
});
test('help on the road shows with its time and edge, and newcomers get a ring', () => {
  const f = game.fight, w = game.world, g = game.helpers(f)[0]; assert.ok(g && /^\d+:\d\d$/.test(g.eta)); assert.ok(w.command('blue', { type: 'move', groupId: g.id, to: f.territory.id }).ok);
  const c = game.columns(f).find(x => x.key === g.id); assert.ok(c && ['west', 'east', 'north', 'south'].includes(c.edge)); assert.match(c.note, /here in \d+:\d\d/); assert.ok(!game.helpers(f).some(h => h.id === g.id));
  const q = blue(f)[0].roster, twin = JSON.parse(JSON.stringify(q)); twin.id = 'late1'; f.battle.reinforce('blue', [twin], c.edge); const n = f.fresh.size; assert.ok(until(() => f.fresh.size > n, 300) >= 0, 'nobody came in'); frames(2);
});
test('cheats do what they say and stop when switched off', () => {
  game.cheats.off = false; // a campaign that was started with them
  const w = game.world, a = game.actionsRef, f = game.fight, had = w.sides.blue.points; a.cheat('give'); assert.equal(w.sides.blue.points, had + 1000);
  a.cheat('points', true); a.cheat('support', true); a.cheat('calm', true); a.cheat('reveal', true); const seen = f.battle.visible.blue; frames(2); assert.ok(w.sides.blue.points > 9000); assert.equal(f.battle.sides.blue.endless, true); assert.equal(w.ai.red.asleep, true); assert.ok(f.battle.visible.blue !== null && f.battle.visible.blue.size <= f.battle.soldiers.length); assert.ok(w.enemyReports.every(r => !String(r.id).startsWith('xg')), 'belief itself is untouched'); void seen;
  for (const k of ['points', 'support', 'calm', 'reveal']) a.cheat(k, false); frames(2); assert.ok(w.sides.blue.points <= 1500); assert.equal(f.battle.sides.blue.endless, false); assert.equal(w.ai.red.asleep, false);
  const g = w.groups.find(q => q.side === 'blue' && !q.inBattle); g.move = null; g.territoryId = w.sides.blue.capitalId; g.squads[0].soldiers[0].status = 'wounded'; g.squads[0].soldiers.pop(); const men = g.squads[0].soldiers.length, before = w.sides.blue.points; a.cheat('heal'); assert.equal(g.squads[0].soldiers[0].status, 'ok'); assert.ok(g.squads[0].soldiers.length > men); assert.equal(w.sides.blue.points, before);
  a.cheat('win'); assert.equal(f.battle.sides.red.withdrawing, true); game.waitForMe = false;
});
test('nothing threw along the way', () => { assert.deepEqual(errors, []); assert.ok(toasts.length > 0); });
