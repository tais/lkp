// What the critics of round six found in the game as a whole: hand-offs between the picture, the interface and the game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, until, enter, start, move, click, right, toasts, store, canvas } from './game.harness.js';
import { SAVE_KEY } from '../src/save.js';

const act = game.actionsRef, v = game.view, S = {}, own = f => f.battle.squadsOf('blue').filter(s => s.active);
const reload = (change = o => o) => { game.save(); const o = change(JSON.parse(store.get(SAVE_KEY))); act.toTitle(); store.set(SAVE_KEY, JSON.stringify(o)); act.continueGame(); until(() => !game.restoring); frames(2); };

test('a click on the arrow at the edge of the screen goes there, and so does a right click: nobody loses his selection or gets an order', () => {
  const f = S.f = start(4242); act.takeBattle(f.territory.id); enter(f); act.begin(); frames(8); act.setSpeed(1); game.paused = true; const s = own(f)[0], pick = f.view.pick, { w, h } = f.battle.map, n = f.battle.log.length; v.selected.clear(); v.selected.add(s.id); f.view.pick = () => ({ kind: 'edge', id: 'e1', x: w * 0.8, y: h * 0.2 });
  const there = () => { const to = game.camera.flight || game.camera, q = game.onMap(f, { x: w * 0.8, y: h * 0.2 }); return Math.hypot(to.x - q.x, to.y - q.y) < 0.6; };
  move(1400, 300); assert.equal(canvas.style.cursor, 'pointer'); click(1400, 300); assert.ok(there()); assert.deepEqual([...v.selected], [s.id]); frames(15); game.frameBattle(f.territory, 0); frames(2); assert.ok(!there()); right(1400, 300); assert.ok(there()); assert.equal(f.battle.log.length, n, 'no order'); frames(15);
  v.armed = 'move'; click(1400, 300); assert.equal(v.armed, 'move', 'what was armed stays armed'); assert.equal(f.battle.log.length, n); v.armed = null; f.view.pick = pick; frames(15);
});
test('a right click on the red plate of a team nobody has reported yet fires at the men, not at the plate', () => {
  const f = S.f, s = own(f)[0], pick = f.view.pick, { w, h } = f.battle.map, at = { x: w * 0.7, y: h * 0.3 }; v.selected.clear(); v.selected.add(s.id); f.view.pick = () => ({ kind: 'contact', id: null, at }); const n = f.battle.log.length; right(760, 300); f.view.pick = pick;
  const last = f.battle.log.slice(n).map(l => l.cmd).filter(c => c.type === 'order'); assert.equal(last.length, 1); assert.equal(last[0].order, 'fire'); assert.ok(Math.hypot(last[0].x - at.x, last[0].y - at.y) < 0.01, JSON.stringify(last[0]));
});
test('a right click with nobody selected says what is missing', () => {
  v.selected.clear(); const n = toasts.length; right(760, 400); assert.match(toasts.slice(n).join(), /Select a squad first/);
});
test('the picture rolls through effects.sway, which knows whether he has squads in his hand', () => {
  const { effects } = S.f, was = effects.sway, held = []; effects.sway = (h, dt) => { held.push([h, dt > 0]); return { x: 0, y: 0 }; }; v.selected.clear(); frames(1); v.selected.add(own(S.f)[0].id); frames(1); effects.sway = was; assert.deepEqual(held, [[false, true], [true, true]]);
});
test('the time to send help is the time it takes once it is sent, also from the road', () => {
  const w = game.world, f = S.f, id = f.territory.id; for (const g of w.groups.filter(q => q.side === 'blue' && !q.inBattle)) { delete g.next; g.move = null; }
  const check = when => { const list = game.helpers(f); assert.ok(list.length, when); for (const h of list) { const g = w.group(h.id), was = JSON.stringify([g.move, g.next]); assert.ok(w.command('blue', { type: 'move', groupId: g.id, to: id }).ok); assert.ok(Math.abs(w.eta(g.id) - h.hours) < 1e-6, `${when}: ${h.name} ${h.hours} and then ${w.eta(g.id)}`); [g.move, g.next] = JSON.parse(was); if (g.next === null) delete g.next; } };
  check('from a town'); for (const g of w.groups.filter(q => q.side === 'blue' && !q.inBattle)) { const to = w.territory(g.territoryId).neighbors[0]; if (to !== id && w.command('blue', { type: 'move', groupId: g.id, to }).ok && g.move) g.move.progress = 0.4; } check('from the road');
});
test('the speed he chose is still there after a reload, and an old save starts at 1', () => {
  game.paused = false; act.setSpeed(2); frames(1); reload(); assert.equal(game.speed, 2); act.setSpeed(1); game.settings.pace = undefined; reload(); assert.equal(game.speed, 1);
});
test('a battle he led himself comes back from older rules under his own command', () => {
  const id = S.f.territory.id; assert.ok(game.fights.get(id).commanded); reload(o => ({ ...o, rules: 5 })); const f = game.fights.get(id); assert.equal(f.battle.phase, 'deploy'); assert.equal(f.battle.sides.blue.delegated, false); assert.ok(f.commanded);
});
test('notes on the world map know the world, so they keep off harbours and airfields', () => { assert.match(game.drawMap.toString(), /drawNotes\(.*, world\);/); });
