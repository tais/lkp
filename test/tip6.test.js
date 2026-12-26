// Round six on the world map: a tip never lies over his own towns, the town card goes along with the task force, and news is told once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, store, frames, toasts, errors, start } from './game.harness.js';

const act = game.actionsRef, v = game.view, mine = () => game.world.groups.filter(g => g.side === 'blue' && !g.move), { ui } = game;
start(4242); const fresh = () => { act.newGame(4242); game.world.ai.red.asleep = true; if (!game.paused) act.togglePause(); frames(6); }; fresh();
const look = () => { ui.since = 1; ui.pressedAt = -9; frames(1); }; // the lists refresh by the clock on the wall, which a test does not wait for
const folded = card => card.el.classList.contains('is-folded'), arrow = card => card.el.querySelectorAll('.head-btn').find(b => b.getAttribute('aria-expanded') !== null), kept = store.get('lkp.fold.territory');

test('a tip folds the panels under it, and whoever asks for one gets it', () => {
  act.selectGroup(null); v.selectedTerritory = null; ui.coach.off = true; look(); assert.equal(folded(ui.overview), false);
  ui.coach.off = false; ui.coach.tips = null; ui.coach.at = [1, 99, 99]; look(); assert.equal(ui.coach.el.hasAttribute('hidden'), false); assert.ok(folded(ui.overview)); assert.equal(arrow(ui.overview).getAttribute('aria-expanded'), 'false');
  const [a, b] = mine(), other = game.world.territories.find(t => !game.world.groups.some(g => g.territoryId === t.id));
  act.selectGroup(a.id); look(); assert.equal(v.selectedTerritory, a.territoryId); assert.ok(folded(ui.territory), 'the town of a task force only comes with it'); arrow(ui.territory).click(); assert.equal(folded(ui.territory), false, 'the arrow opens it at once'); look(); assert.equal(folded(ui.territory), false);
  act.selectGroup(b.id); look(); assert.ok(folded(ui.territory)); v.selectedGroup = null; v.selectedTerritory = other.id; look(); assert.equal(folded(ui.territory), false, 'a click on a town asks for its card');
  ui.coach.off = true; act.selectGroup(a.id); look(); assert.equal(folded(ui.territory), false, 'without a tip there is room'); assert.equal(store.get('lkp.fold.overview') || '0', '0', 'none of this is his choice, so none of it is kept');
  arrow(ui.territory).click(); assert.ok(folded(ui.territory)); assert.equal(store.get('lkp.fold.territory'), '1'); arrow(ui.territory).click(); assert.equal(folded(ui.territory), false);
});

test('the town that came with a task force goes along when it marches on, and the map keeps still', () => {
  fresh(); const w = game.world, [g] = mine(), from = g.territoryId, to = w.territory(from).neighbors[0], stay = w.territories.find(t => t.id !== from && t.id !== to); act.selectGroup(g.id); frames(20); const { x, y } = game.camera;
  g.territoryId = to; w.place(g); frames(12); look(); assert.equal(v.selectedTerritory, to); assert.equal(ui.territory.shownId, to); assert.deepEqual([game.camera.x, game.camera.y, game.camera.flight], [x, y, null]);
  v.selectedTerritory = stay.id; frames(2); g.territoryId = from; w.place(g); look(); assert.equal(v.selectedTerritory, stay.id, 'a town he clicked himself stays'); v.selectedTerritory = null; frames(2); g.territoryId = to; w.place(g); look(); assert.equal(v.selectedTerritory, null, 'and a card he closed stays closed');
});

test('the end of our shelling is a message only when the map cannot tell it', () => {
  fresh(); act.selectGroup(null); v.selectedTerritory = null; look(); const { rects, top } = game.panels(), c = game.camera, free = game.world.territories.find(t => { const p = c.toScreen(t.x, t.y); return p.x > 40 && p.x < c.w - 40 && p.y > top + 40 && p.y < c.h - 40 && !rects.some(r => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1); });
  const over = (e = {}) => { toasts.length = 0; game.notes = []; game.worldEvents([{ t: 'bombard', phase: 'end', territoryId: free.id, side: 'blue', tone: 'info', text: 'The guns have stopped at that town.', ...e }]); return [toasts.length, game.notes.length]; };
  assert.deepEqual(over(), [0, 1]); assert.deepEqual(over({ side: 'red', tone: 'bad' }), [1, 1], 'our own dead are always a message');
  ui.tidy.toggle(true); assert.deepEqual(over(), [1, 1], 'without panels nobody sees the radio'); ui.tidy.toggle(false); act.forces(true); assert.deepEqual(over(), [1, 1]); act.forces(false); frames(2); const { x } = c; c.x += 9999; assert.deepEqual(over(), [1, 1]); c.x = x;
  const was = game.mode; game.mode = 'battle'; assert.deepEqual(over(), [1, 1]); game.mode = was;
});
test('nothing threw along the way', () => { if (kept) store.set('lkp.fold.territory', kept); assert.deepEqual(errors, []); });
