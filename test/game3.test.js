// Where the card that asks about a battle, battles that resolve themselves, cheats and field works meet the save file,
// the countdown of the lieutenant and the panels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, until, click, key, at, second, enter, move, store, toasts, errors, canvas, win } from './game.harness.js';
import { SAVE_KEY, rebuild, packBattle, fingerprint } from '../src/save.js';
import { Battle } from '../src/tactical/battle.js';

const act = game.actionsRef, blue = f => f.battle.squadsOf('blue').filter(s => s.active), copy = o => JSON.parse(JSON.stringify(o)), saved = () => JSON.parse(store.get(SAVE_KEY));
const drive = gen => { let r = gen.next(); while (!r.done) r = gen.next(); return r.value; }, cards = () => game.calls().map(c => `${c.kind} ${c.id}`);
const fresh = seed => { act.newGame(seed); act.togglePause(); game.waitForMe = true; frames(2); }; // here the clock does wait for an answer
const reload = () => { act.toTitle(); act.continueGame(); until(() => !game.restoring); frames(2); };
const press = (x0, y0, x1, y1, ms) => { const e = { pointerId: 1, button: 0 }; canvas.dispatch('pointerdown', { ...e, clientX: x0, clientY: y0 }); canvas.dispatch('pointermove', { ...e, clientX: x1, clientY: y1 }); win.clock += ms; canvas.dispatch('pointerup', { ...e, clientX: x1, clientY: y1 }); };
let A, B;

// ---------- the card and the countdown ----------
test('nobody counts down while the card asks; after Later the lieutenant does', () => {
  fresh(31); A = second(null); const id = A.territory.id; frames(8); assert.equal(game.paused, true); assert.equal(game.heldBy, id); assert.equal(A.idle, 0); assert.deepEqual(game.view.planLeft, {});
  act.dismissCall(id); frames(10); assert.equal(game.paused, false); assert.deepEqual(cards(), []); assert.ok(game.view.planLeft[id] < 45 && game.view.planLeft[id] > 40); const n = toasts.length;
  assert.ok(until(() => A.battle.phase !== 'deploy', 600) >= 0); assert.ok(toasts.slice(n).some(t => t.includes('started the battle at')));
});
test('starting the clock yourself is respected, and the card stays while your lieutenant counts down', () => {
  fresh(32); A = second(null); frames(3); assert.equal(game.paused, true); key('Space', ' '); frames(10); assert.equal(game.paused, false); assert.deepEqual(cards(), [`ask ${A.territory.id}`]); assert.ok(A.idle > 0.5 && A.idle < 5); assert.equal(game.calls()[0].stopped, false);
});
test('from inside a battle the tab counts for a new one, and the clock waits once you look at the map', () => {
  fresh(33); A = second(null); frames(2); act.focusBattle(A.territory.id); assert.equal(game.paused, false); frames(25); assert.equal(game.fight, A); act.begin(); const n = toasts.length; B = second(A.territory.id); frames(10);
  assert.ok(toasts.slice(n).some(t => t === `Contact at ${B.territory.name}.`)); assert.equal(game.paused, false); assert.ok(B.idle > 0.5); assert.ok(game.view.planLeft[B.territory.id] < 45);
  act.zoomOut(); assert.ok(until(() => game.paused, 60) >= 0, 'the card has its turn'); assert.equal(game.heldBy, B.territory.id); assert.equal(game.view.planLeft[B.territory.id], undefined); const { idle } = B; frames(20); assert.equal(B.idle, idle);
  act.focusBattle(A.territory.id); frames(25); assert.equal(game.fight, A); assert.equal(game.paused, false, 'going into another battle lets the clock go');
});

// ---------- the save file ----------
test('works, floors, guns that come into range, reinforcements and endless support all come back', () => {
  const spec = { ...copy(A.battle.spec), works: 3, fire: { blue: { guns: [], fields: 1 }, red: { guns: [], fields: 0 } } }, b = new Battle(spec); assert.equal(b.map.works.level, 3); b.command('blue', { type: 'begin' });
  const late = side => copy(spec.forces[side].slice(0, 2)).map((s, k) => ({ ...s, id: `${side}${k}` }));
  for (let i = 0; i < 700; i++) {
    const q = b.squadsOf('blue').filter(s => s.active && s.kind !== 'vehicle'); if (i === 20) assert.ok(b.command('blue', { type: 'floor', squadIds: q.map(s => s.id), up: false }).ok); if (i === 260) b.command('blue', { type: 'floor', squadIds: q.slice(0, 2).map(s => s.id), up: true });
    if (i === 90) assert.ok(b.setFire('blue', { guns: [{ name: 'Task Force Castle', place: 'Mormond', territoryId: 't9' }], fields: 1 }, 40).ok); if (i === 120) assert.ok(b.command('blue', { type: 'cheat', what: 'support', on: true }).ok);
    if (i === 150) b.command('blue', { type: 'support', kind: 'artillery', x: 60, y: 90 }); if (i === 200) b.reinforce('blue', late('blue'), 'west'); if (i === 240) b.reinforce('red', late('red'), 'east'); if (i === 400) b.command('blue', { type: 'cheat', what: 'support', on: false });
    if (i === 300) b.command('blue', { type: 'delegate', on: true });
    b.step();
  }
  const rec = copy(packBattle(b)), kinds = new Set(rec.log.map(e => e.cmd.type)); for (const k of ['floor', 'fire', 'reinforce', 'cheat', 'delegate']) assert.ok(kinds.has(k), k);
  const back = drive(rebuild(rec)); assert.ok(back, 'rebuilt'); assert.equal(fingerprint(back), fingerprint(b)); assert.deepEqual([...back.map.tiles], [...b.map.tiles]); assert.deepEqual(back.soldiers.map(s => s.up), b.soldiers.map(s => s.up)); assert.deepEqual(back.sides.blue.fire, b.sides.blue.fire); assert.equal(back.sides.blue.support, b.sides.blue.support);
});
test('a battle that resolves itself goes on after a reload and ends the same', () => {
  fresh(34); A = second(null); frames(2); const id = A.territory.id; act.autoResolve(id); until(() => A.battle.tick > 20); assert.deepEqual(cards(), [`running ${id}`]); assert.equal(A.battle.phase, 'live'); game.save(); const rec = saved().fights.find(f => f.territoryId === id); assert.equal(rec.auto, true);
  const twin = drive(rebuild(copy(rec))); while (twin.phase === 'live') twin.step();
  store.set(SAVE_KEY, JSON.stringify(saved())); act.toTitle(); act.continueGame(); until(() => !game.restoring); B = game.fights.get(id); assert.equal(B.auto, true); assert.equal(game.fight, null); assert.deepEqual(cards(), [`running ${id}`]);
  const { battle } = B, n = toasts.length; assert.ok(until(() => !game.fights.has(id), 3000) >= 0); assert.equal(battle.result.winner, twin.result.winner); assert.deepEqual(battle.result.stats, twin.result.stats);
  frames(3); assert.deepEqual(cards(), [`done ${id}`]); assert.equal(game.replay, null, 'nothing opens by itself'); assert.equal(toasts.length, n, 'the card says it'); const card = game.calls()[0]; assert.equal(card.ours, game.debriefs[0].change.losses.men); assert.equal(card.wounded, game.debriefs[0].change.losses.wounded);
});
test('the card about the result survives a reload, and goes when it has been read', () => {
  const id = B.territory.id; reload(); assert.deepEqual(cards(), [`done ${id}`]); act.dismissCall(id); assert.deepEqual(cards(), []); frames(2); assert.equal(game.debriefs.length, 1, 'the tab stays'); assert.equal(game.debriefs[0].loud, false);
  reload(); assert.deepEqual(cards(), []); act.openDebrief(id); assert.ok(until(() => game.replay, 300) >= 0); assert.equal(game.replay.fight.battle.result.winner, B.battle.result.winner); game.ui.debrief.close(); frames(3); assert.equal(game.debriefs.length, 0);
});
test('a spectated battle comes back spectated, an answered card stays answered', () => {
  fresh(35); A = second(null); frames(2); act.spectate(A.territory.id); assert.equal(game.paused, false); frames(40); assert.equal(game.fight, A); reload(); A = game.fights.get(A.territory.id); assert.equal(game.fight, A); assert.equal(A.battle.sides.blue.delegated, true); assert.equal(A.explicit, true); assert.equal(A.asked, true);
  act.togglePause(); frames(5); assert.equal(A.battle.sides.blue.delegated, true, 'looking is not taking over'); assert.equal(game.fight.battle.phase, 'live');
});
test('cheats are commands in a battle, and the switches are remembered', () => {
  game.cheats.off = false; // a campaign that was started with them
  act.cheat('support', true); assert.equal(A.battle.sides.blue.endless, true); assert.ok(A.battle.log.some(e => e.cmd.type === 'cheat')); B = second(A.territory.id); frames(2); assert.equal(B.battle.sides.blue.endless, true, 'also in a battle that starts later'); const was = fingerprint(A.battle);
  reload(); A = game.fights.get(A.territory.id); assert.equal(fingerprint(A.battle), was); assert.equal(game.cheats.support, true); assert.equal(A.battle.sides.blue.endless, true); act.cheat('support', false); assert.equal(A.battle.sides.blue.endless, false); act.newGame(36); assert.equal(!!game.cheats.support, false);
});
test('a war whose clock was never started still waits after a reload', () => {
  act.newGame(37); frames(2); assert.equal(game.paused, true); reload(); assert.equal(game.fights.size, 0); assert.equal(game.paused, true); act.togglePause(); frames(80); reload(); if (!game.fights.size) assert.equal(game.paused, false);
});
test('after a reload the card of an unanswered battle holds the clock, and answering it is enough', () => {
  fresh(39); A = second(null); frames(3); assert.equal(game.heldBy, A.territory.id); reload(); A = game.fights.get(A.territory.id); frames(3); assert.equal(A.battle.phase, 'deploy'); assert.equal(A.asked, false); assert.equal(game.paused, true); assert.equal(game.heldBy, A.territory.id);
  act.focusBattle(A.territory.id); frames(60); assert.equal(game.fight, A); act.begin(); frames(20); assert.equal(game.paused, false); assert.ok(A.battle.tick > 0); reload(); assert.equal(game.paused, true, 'a battle that was running waits for you'); act.togglePause();
});
test('a war that ends while a battle resolves itself shows its last screen after that battle', () => {
  fresh(40); A = second(null); frames(2); act.autoResolve(A.territory.id); game.world.finish('blue', 'territories'); frames(1); assert.equal(game.ended, false); assert.ok(until(() => game.ended, 4000) >= 0); assert.equal(game.fights.has(A.territory.id), false); assert.ok(A.battle.result); game.ui.end.close(); frames(2);
});
test('an order takes a battle back from the machine', () => {
  fresh(38); A = second(null); frames(2); act.autoResolve(A.territory.id); assert.equal(A.auto, true); const n = toasts.length; act.focusBattle(A.territory.id); assert.ok(toasts.length > n, 'its tab says why it does not open'); assert.equal(game.camera.flight, null); game.frameBattle(A.territory, 0); game.locate(); assert.equal(game.fight, A); act.delegate(false); assert.equal(A.auto, false); assert.equal(A.commanded, true);
});

// ---------- hands and panels ----------
test('a slow hand that slips on the world map still clicks, and a drag still drags', () => {
  act.newGame(4242); frames(6); const w = game.world, c = game.camera, t = w.territories.find(q => { const s = c.toScreen(q.x, q.y), p = game.worldView.pick(s.x, s.y, c, w); return p && p.kind === 'territory' && s.x > 400 && s.x < 900; }), s = c.toScreen(t.x, t.y);
  move(s.x, s.y); press(s.x, s.y, s.x + 9, s.y + 2, 700); assert.equal(game.view.selectedTerritory, t.id); game.view.selectedTerritory = null; frames(8); const { x } = c; press(500, 860, 560, 860, 200); assert.ok(c.x < x, 'the map moved'); assert.equal(game.view.selectedTerritory, null);
});
test('the map does not slide away under a battlegroup you are dragging', () => {
  act.newGame(4242); frames(6); const w = game.world, c = game.camera, g = w.groups.find(q => q.side === 'blue' && !q.move); let home = null; const p0 = c.toScreen(g.x, g.y);
  for (let dy = -70; dy < 40 && !home; dy += 3) for (let dx = -40; dx < 40; dx += 3) { const p = game.worldView.pick(p0.x + dx, p0.y + dy, c, w); if (p && p.kind === 'group' && p.id === g.id) { home = [p0.x + dx + 5, p0.y + dy + 5]; break; } }
  canvas.dispatch('pointerdown', { clientX: home[0], clientY: home[1], pointerId: 1, button: 0 }); move(home[0] + 60, home[1] + 60); assert.equal(game.view.selectedGroup, g.id); const { x, y } = c; frames(8); assert.deepEqual([c.x, c.y, c.flight], [x, y, null]); win.dispatch('blur'); assert.equal(game.carried, null); assert.equal(g.move, null);
  canvas.dispatch('pointerdown', { clientX: home[0], clientY: home[1], pointerId: 1, button: 0 }); move(home[0] + 60, home[1] + 60); assert.ok(game.carried); key('Escape', 'Escape'); assert.equal(game.carried, null); canvas.dispatch('pointerup', { clientX: 700, clientY: 500, pointerId: 1, button: 0 }); assert.equal(g.move, null, 'Escape puts it back'); assert.equal(game.menuOpen, false);
});
test('with the panels hidden the map has the whole screen', () => {
  assert.equal(game.ui.worldMargins().bare, false); key('KeyH', 'h'); assert.equal(game.ui.tidy.bare, true); const m = game.ui.worldMargins(); assert.deepEqual([m.bare, m.rects.length], [true, 0]); assert.ok(m.left < 20 && m.right < 20); assert.deepEqual(game.panels().rects, []); frames(3); key('KeyH', 'h'); assert.equal(game.ui.tidy.bare, false);
});
test('a battle card left alone while you run the clock yourself still starts, and auto-resolve keeps your speed', () => {
  const w0 = game.waitForMe; game.actionsRef.newGame(4711); game.waitForMe = true; game.paused = false; frames(2); let f = second(null); game.speed = 4; game.fights.delete(f.territory.id); game.startFight(f.battle.spec); f = game.fights.get(f.territory.id); frames(2); assert.equal(game.paused, true); assert.equal(game.speed, 1);
  game.actionsRef.togglePause(); assert.equal(game.paused, false); let n = 0; while (f.battle.phase === 'deploy' && n < 700) { frames(1); n++; } assert.notEqual(f.battle.phase, 'deploy', 'the lieutenant never began'); assert.ok(n > 300, `after ${n / 10} s`);
  let g = second(f.territory.id); if (g) { game.fights.delete(g.territory.id); game.speed = 4; game.startFight(g.battle.spec); g = game.fights.get(g.territory.id); frames(2); assert.equal(game.speed, 1); game.actionsRef.autoResolve(g.territory.id); assert.equal(game.speed, 4); } game.waitForMe = w0;
});
test('nothing threw along the way', () => assert.deepEqual(errors, []));
