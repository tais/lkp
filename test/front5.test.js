// The controls of round five: fields of three sizes, twenty squads, groups behind the numbers, one lieutenant per task force, guns with dots, supplies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, toasts, frames, until, start, enter, key, at, errors } from './game.harness.js';
import { FIELDS } from '../src/core/constants.js';
import { Battle } from '../src/tactical/battle.js';
import { fingerprint } from '../src/save.js';
import { spread, forcesIn, firstTeams, leaderOf, keyOf } from '../src/ui/hand.js';
import { supplyState } from '../src/ui/troops.js';
import { limitOf, sizeOf, roomIn } from '../src/game.js';

const copy = o => JSON.parse(JSON.stringify(o)), v = game.view;
let F;
// The battle of the campaign, on a large field and with two full task forces of ours.
function grow() {
  const f = start(23), w = game.world, spec = copy(f.battle.spec), g = w.groups.filter(q => q.side === 'blue'), list = spec.forces.blue, more = [];
  for (let k = 0; k < 2; k++) for (let i = 0; i < 10; i++) { const s = copy(list[i % list.length]); s.id = `f${k}_${i}`; s.groupId = g[k].id; s.name = `${g[k].name.replace('Task Force ', '')} ${i + 1}`; s.soldiers.forEach((m, j) => { m.id = `${s.id}m${j}`; }); more.push(s); }
  spec.forces.blue = more; spec.field = { ...FIELDS.large }; const b = new Battle(spec); b.command('blue', { type: 'delegate', on: true });
  const fight = game.makeFight(b); f.view.dispose(); game.fights.set(f.territory.id, fight); return fight;
}
test('a large field: the camera, the clicks and the clock all know its size', () => {
  F = grow(); assert.deepEqual([F.battle.map.w, F.battle.map.h], [416, 312]); assert.equal(roomIn(F.battle), 20); assert.equal(limitOf(F.battle), 1500); assert.equal(sizeOf({}).w, 256); enter(F);
  for (const [x, y] of [[10, 10], [208, 156], [400, 300]]) { const [sx, sy] = at(F, x, y), p = game.toField(sx, sy); assert.ok(Math.hypot(p.x - x, p.y - y) < 1e-6); }
  assert.equal(game.ui.state.timeLimit, 1500); const g = game.ownGround(F.battle), m = game.ui.margins(), c = game.camera, a = at(F, g.x0, g.y0), b = at(F, g.x1, g.y1); assert.ok(c.zoom < Math.min(c.w / 10.4, c.h / 7.8) * 0.981 || (a[0] >= m.left - 2 && b[0] <= c.w - m.right + 2 && a[1] >= m.top - 2 && b[1] <= c.h - m.bottom + 2), 'the whole field, or everybody of ours clear of the panels');
});
test('twenty squads: a tile each in one column, under a head for every task force that selects all of it', () => {
  frames(2); const { rail } = game.ui, heads = [...rail.forces.rows.values()]; assert.equal(F.battle.squadsOf('blue').length, 20); assert.equal(rail.tiles.length, 20); assert.equal(heads.length, 2); assert.ok(!rail.el.classList.contains('is-wide'));
  heads[1].pick.click(); assert.equal(v.selected.size, 10); assert.ok([...v.selected].every(id => F.battle.squad(id).groupId === heads[1].force.id)); assert.match(heads[1].pick.getAttribute('aria-label'), /10 of 10 in action/);
});
test('task forces lie under 1 and 2, Ctrl stores the selection, twice goes there', () => {
  const [one, two] = forcesIn(F.battle); assert.deepEqual(F.teams, { 1: { force: one.id }, 2: { force: two.id } }); key('Digit1', '1'); assert.deepEqual([...v.selected].sort(), one.squads.map(s => s.id).sort()); key('Digit2', '2', { shiftKey: true }); assert.equal(v.selected.size, 20);
  v.selected.clear(); v.selected.add(two.squads[0].id); v.selected.add(one.squads[3].id); key('Digit4', '4', { ctrlKey: true }); assert.deepEqual(F.teams[4].ids.length, 2); assert.ok(toasts.some(t => /Group 4: 2 squads/.test(t))); key('Digit1', '1'); key('Digit4', '4', {}); assert.equal(v.selected.size, 2);
  frames(8); key('Digit5', '5'); assert.deepEqual([...v.selected], [F.battle.squadsOf('blue').find(s => s.number === 5).id], 'without a group the number is a squad'); assert.equal(keyOf(F.teams, 4), ''); assert.equal(keyOf(F.teams, 10), '0');
  frames(8); key('Digit4', '4'); key('Digit4', '4'); assert.ok(game.camera.flight, 'twice quickly goes there'); frames(12); v.selected.clear(); key('Digit6', '6', { metaKey: true }); assert.equal(F.teams[6], undefined); assert.ok(toasts.some(t => /Select the squads first/.test(t)));
});
test('the numbers run on per task force, so the keys follow the list', () => {
  const spec = copy(F.battle.spec), all = spec.forces.blue, half = all.length / 2; spec.forces.blue = all.map((_, i) => all[i % 2 ? half + (i - 1) / 2 : i / 2]); // they come in turn, as in a joint attack
  const b = new Battle(spec), [one, two] = forcesIn(b); assert.ok(b.squads.indexOf(two.squads[0]) < b.squads.indexOf(one.squads[1]), 'the places are shared in turn'); assert.deepEqual([...one.squads, ...two.squads].map(q => q.number), Array.from({ length: 20 }, (_, i) => i + 1));
});
test('one task force to the lieutenant, and an order takes it back', () => {
  const b = F.battle, [one, two] = forcesIn(b); game.actionsRef.delegate(false); assert.equal(leaderOf(b), 'you'); game.actionsRef.begin(); frames(6); game.actionsRef.delegate(true, two.id); assert.equal(leaderOf(b, two.squads), 'him'); assert.equal(leaderOf(b, one.squads), 'you'); assert.equal(leaderOf(b), 'both'); assert.deepEqual(F.his, [two.id]);
  frames(2); const head = [...game.ui.rail.forces.rows.values()].find(r => r.force.id === two.id); assert.equal(head.lead.getAttribute('aria-checked'), 'true'); game.camera.stop();
  // Away for a while he has everybody. When you come back, he keeps what was his.
  F.lent = true; b.command('blue', { type: 'delegate', on: true }); game.takeCommand(F); assert.equal(leaderOf(b, one.squads), 'you'); assert.equal(leaderOf(b, two.squads), 'him');
  v.selected.clear(); v.selected.add(two.squads.find(s => s.active).id); const s = two.squads.find(q => q.active); game.give('move', ...at(F, s.x + 5, s.y)); assert.equal(leaderOf(b), 'you'); assert.deepEqual(F.his, []); assert.ok(toasts.some(t => /You lead /.test(t)));
  head.lead.click(); assert.equal(leaderOf(b, two.squads), 'him'); head.lead.click(); assert.equal(leaderOf(b), 'you');
});
test('all of it comes back from a save: the field, the groups and who leads', () => {
  const two = forcesIn(F.battle)[1].id; game.actionsRef.delegate(true, two); game.paused = false; frames(20); game.save(); const was = fingerprint(F.battle), id = F.territory.id; game.showTitle(); game.actionsRef.continueGame(); until(() => !game.restoring, 3000);
  F = game.fights.get(id); assert.equal(fingerprint(F.battle), was); assert.equal(F.battle.map.w, 416); assert.deepEqual(F.his, [two]); assert.equal(F.teams[4].ids.length, 2);
});
const squad = (id, type, x, y, kind = 'infantry') => ({ id, type, kind, x, y, facing: 0 });
test('ten squads to one place stand in a line across the way, vehicles behind, nobody on top of another', () => {
  const list = [...Array.from({ length: 7 }, (_, i) => squad(`a${i}`, i === 6 ? 'command' : 'rifle', 20, 60 + i * 5)), squad('t', 'tank', 15, 70, 'vehicle'), squad('k', 'truck', 12, 80, 'vehicle'), squad('i', 'ifv', 14, 60, 'vehicle')], to = spread(list, { x: 200, y: 75 }, { w: 416, h: 312 }), of = id => to.find(p => p.squad.id === id);
  assert.equal(to.length, 10); for (const p of to) for (const q of to) if (p !== q) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 7, `${p.squad.id} ${q.squad.id}`);
  assert.ok(of('t').x < 200 - 12 && of('k').x < of('t').x - 8); assert.ok(of('a6').x < 195, 'the command team is not in front'); assert.ok(of('a0').y < of('a2').y, 'everybody keeps his side');
  const edge = spread(list, { x: 414, y: 2 }, { w: 416, h: 312 }); for (const p of edge) assert.ok(p.x >= 1 && p.x <= 415 && p.y >= 1 && p.y <= 311); for (const p of edge) for (const q of edge) if (p !== q) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 5);
  const wall = spread(list.slice(0, 3), { x: 100, y: 100 }, { w: 416, h: 312, facing: Math.PI / 2 }); assert.ok(Math.max(...wall.map(p => p.y)) - Math.min(...wall.map(p => p.y)) < 1, 'looking south they stand from west to east');
});
test('a lone task force leaves the numbers to the squads', () => { assert.deepEqual(firstTeams({ squadsOf: () => [{ groupId: 'g1' }, { groupId: 'g1' }], sides: { blue: {} } }), {}); });
test('the supply label says how much, and warns before they run dry', () => {
  const w = game.world, g = w.groups.find(q => q.side === 'blue' && !q.inBattle), real = w.supplyOf, set = o => { w.supplyOf = () => ({ state: 'open', path: [g.territoryId], from: g.territoryId, cut: null, hours: null, shells: [0, 0], supply: g.supply, stores: [0, 0], convoy: null, ...o }); return supplyState(w, g); };
  try { g.supply = 0.8; assert.deepEqual([set({}).text, set({}).tone], ['Supply 80%', '']); const thin = set({ hours: 5, state: 'thin', shells: [4, 6], stores: [0.5, 1], convoy: { id: 'c1', left: 2 } }); assert.match(thin.text, /dry in 5 h/); assert.equal(thin.tone, 'warn'); assert.equal(thin.shells.text, 'Shells 4 of 6'); assert.match(thin.tip().text, /convoy is here in 2 h/); assert.match(thin.tip().note, /50% full/); assert.equal(set({ hours: 2, state: 'cut' }).tone, 'bad'); } finally { w.supplyOf = real; }
});
test('a lost convoy is not silent, and one that travels on is', () => {
  game.fight = null; const t = game.world.territories[0], n = toasts.length; game.worldEvents([{ t: 'headline', tone: 'bad', territoryId: t.id, text: `A supply convoy for Castle was lost at ${t.name}.` }, { t: 'headline', tone: 'info', territoryId: t.id, text: 'Food trucks are leaving.' }]);
  assert.deepEqual(toasts.slice(n), [`A supply convoy for Castle was lost at ${t.name}.`]); assert.ok(game.notes.some(q => q.text === 'Convoy lost'));
});
test('nothing threw along the way', () => assert.deepEqual(errors, []));
