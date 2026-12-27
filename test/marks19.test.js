// Round nineteen on the screen: the marks at the mouse that say where the men would stand and what that place does for them, the eye and the shield beside it that sum them up, and the sign of a squad that is hidden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, until, right, key, at, move, drag, doc, errors, click, toasts } from './game.harness.js';
import { foresee, firstNoticed, signsOf } from '../src/tactical/foresight.js';
import { menOf } from '../src/tactical/movement.js';
import { wellHidden } from '../src/tactical/intel.js';
import { Posts, kindOf } from '../src/render/posts.js';
import { PLACES, PAIR, PLACE_SIGNS } from '../src/ui/signs.js';
import { T } from '../src/data/tiles.js';
import { howTo } from '../src/ui/menu.js';
import { grows, nearestOpen } from '../src/tactical/path.js';
import { readFileSync } from 'node:fs';

const v = game.view, act = game.actionsRef, P = () => game.fight.view.posts, foot = f => f.battle.squadsOf('blue').filter(s => s.active && s.kind !== 'vehicle');
// A single mission. live: the squads have been placed and the clock stands still, so nobody walks through the test.
const mission = (o = {}, live = true) => { game.startMission({ place: 'village', role: 'attack', size: 'small', troops: 'mixed', enemy: 'even', light: 'day', seed: 7, ...o }); until(() => game.fight && !game.camera.flight); const f = game.fight; if (live) { act.begin(); frames(2); } if (!game.paused) act.togglePause(); frames(2); return f; };
const choose = (...list) => { v.selected.clear(); for (const q of list) v.selected.add(q.id); };
const point = (f, x, y, n = 12) => { move(...at(f, x, y)); frames(n); }, spots = list => list.map(m => `${m.kind} ${(m.tx ?? m.x).toFixed(3)} ${(m.ty ?? m.y).toFixed(3)}`).sort(), shown = () => spots(P().list.filter(m => !m.gone)), told = answers => spots(answers.flatMap(a => a.places || []).map(p => ({ kind: kindOf(p), x: p.x, y: p.y })));
const sxOf = (f, x) => at(f, x, 0)[0], here = f => game.toField(v.mouse.sx, v.mouse.sy);
// A free spot of the field that is on the screen and under nothing: no plate, no man, no panel.
const spot = (f, ok, near = null, far = 60) => { const { w, h } = f.battle.map; let best = null, bd = Infinity; for (let y = 6; y < h - 6; y += 2) for (let x = 6; x < w - 6; x += 2) { const [sx, sy] = at(f, x + 0.5, y + 0.5); if (sx < 120 || sx > 1300 || sy < 90 || sy > 700) continue; const p = f.view.pick(sx, sy); if (p && p.kind !== 'objective') continue; const d = near ? Math.abs(Math.hypot(x - near.x, y - near.y) - 25) : 0; if (d < bd && d < far && ok(x + 0.5, y + 0.5)) { bd = d; best = [x + 0.5, y + 0.5]; } } assert.ok(best, 'there is such a spot'); return best; };
const open = f => (x, y) => f.battle.map.buildingAt(x, y) < 0 && !grows(f.battle.map, x, y);
// What the two signs at the mouse show, bad 0, so so 1, good 2, and which of them are drawn in the next frame.
const colours = () => P().pair && P().pair.map(p => p.is), sums = answers => { const s = signsOf(answers); return s && [s.eye, s.shield]; }, atMouse = (n = 1) => { const S = P(), out = [], G = S.sign; S.sign = function (c, kind, ...a) { if (/^(eye|shield)/.test(kind)) out.push(kind); return G.call(this, c, kind, ...a); }; frames(n); delete S.sign; return out; };
// The battle answers what the test says: how many of a hundred men the ground hides, and the cover of every place.
const answers = (hides, cover = 0) => [{ squad: { id: 'x' }, noticed: hides ? 18 : 50, places: Array.from({ length: 100 }, (_, i) => ({ x: 9 + i / 50, y: 9, hides: i < hides, hidden: false, cover, watched: 0, noticed: hides ? 18 : 50 })) }];
const feed = fn => { const S = P(), A = Posts.prototype.answer; let n = 0; S.answer = w => { w.out = fn(n++, w); A.call(S, w); }; return () => { delete S.answer; }; };
// How often the battle is asked.
const count = fn => { const S = P(), A = S.answer; let n = 0; S.answer = function (...a) { n++; return A.apply(this, a); }; fn(); delete S.answer; return n; };

test('with a squad selected the mouse shows its places, and they are those the battle works out', () => {
  const f = mission(), q = foot(f)[1], b = f.battle; choose(q); const [x, y] = spot(f, open(f), q); point(f, x, y); const p = here(f);
  assert.equal(P().on, 1); assert.deepEqual(shown(), told(foresee(b, [{ squad: q, ...p }], 'move'))); assert.equal(P().list.length, menOf(b, q).length); assert.equal(P().n, firstNoticed(foresee(b, [{ squad: q, ...p }], 'move'))); assert.deepEqual(colours(), sums(foresee(b, [{ squad: q, ...p }], 'move'))); assert.ok(P().offer === true, 'softer, because nothing is ordered yet');
  for (const type of ['ambush', 'defend', 'sneak', 'fast']) { game.setArmed(type); frames(12); assert.deepEqual(shown(), told(foresee(b, [{ squad: q, ...p }], type)), type); assert.deepEqual(colours(), sums(foresee(b, [{ squad: q, ...p }], type)), type); assert.ok(P().offer === false, 'an order in hand is clear'); } game.setArmed(null);
});
test('several squads: the marks of all of them, each at its place in the line, and the one that is noticed first counts', () => {
  const f = mission(), list = foot(f).slice(0, 4), b = f.battle; choose(...list); const [x, y] = spot(f, open(f), list[0]); point(f, x, y, 20); const jobs = game.share(here(f), false), answers = foresee(b, jobs, 'move'); assert.equal(jobs.length, 4);
  assert.deepEqual(shown(), told(answers)); assert.equal(P().n, Math.max(...answers.map(a => a.noticed)));
});
test('no marks when a click would send nobody to a place', () => {
  const f = mission({ troops: 'armour' }), q = foot(f)[0], tank = f.battle.squadsOf('blue').find(s => s.kind === 'vehicle' && s.active), [x, y] = spot(f, open(f), q), off = why => { frames(14); assert.equal(P().on === 0 || !P().list.length, true, why); assert.deepEqual(atMouse(), [], `no eye and no shield: ${why}`); }, on = () => { choose(q); point(f, x, y, 14); assert.ok(P().on === 1 && P().list.length, 'and back again'); assert.equal(atMouse().length, 2); };
  choose(); point(f, x, y); off('nobody is selected'); on(); choose(tank); off('a vehicle needs no such place'); on(); game.setArmed('fire'); off('fire'); game.setArmed('smoke'); off('smoke'); game.setArmed(null); on(); game.setSupport('artillery'); off('a call on the guns'); game.setSupport(null); on();
  act.menu(true); off('the menu'); act.menu(false); on(); game.input.mouse.over = false; off('the mouse is on a panel'); on();
  const plate = f.view.hits.find(h => h.kind === 'squad'); move(plate.x + plate.w / 2, plate.y + plate.h / 2); off('over a plate'); assert.equal(v.posts, null); game.setArmed('move'); off('also with an order in hand'); game.setArmed(null); on();
  v.drag = { x0: 0, y0: 0, x1: 9, y1: 9 }; off('a box is being drawn'); v.drag = null; on(); f.battle.phase = 'over'; game.readCue(); assert.equal(v.posts, null, 'the battle is over'); f.battle.phase = 'live'; on();
  const foe = f.battle.squadsOf('red').find(s => s.kind !== 'vehicle'), man = f.battle.soldier(foe.soldierIds[0]); f.battle.visible.blue.add(man.id); man.x = x; man.y = y; frames(3); move(...at(f, x, y)); off('over an enemy: that is an order to fire'); f.battle.visible.blue.delete(man.id);
});
test('a mouse that sweeps over the field shows nothing and asks nothing, and when it slows down the marks come up softly', () => {
  const f = mission(), q = foot(f)[1]; choose(q); const [x, y] = spot(f, open(f), q); point(f, x, y, 14); const [sx, sy] = at(f, x, y), side = sx > 700 ? -1 : 1; assert.equal(P().on, 1); let last = null;
  const go = n => { let most = 0; for (let i = 1; i <= n; i++) { move(sx + side * i * 18, sy); frames(1, 16); if (i > 25) most = Math.max(most, P().on); } return most; }; assert.equal(count(() => assert.ok(go(38) < 0.02, 'nothing while it goes at 1100 px a second')) < 3, true);
  const up = []; for (let i = 0; i < 60; i++) { frames(1, 16); up.push(P().on); } assert.equal(up.at(-1), 1); for (let i = 1; i < up.length; i++) { assert.ok(up[i] >= up[i - 1], 'only up'); assert.ok(up[i] - up[i - 1] < 0.25, 'and never at once'); } assert.ok(up.findIndex(k => k > 0.5) < 30, 'within half a second'); assert.equal(last, null);
});
test('a hand that is not quite still moves no mark, and a click there means what the marks show', () => {
  const f = mission(), q = foot(f)[1], b = f.battle; choose(q); const [x, y] = spot(f, (x, y) => grows(b.map, x, y), q), [sx, sy] = at(f, x, y); point(f, x, y, 14); const was = shown(), a = P().asked, signs = colours(), { spot: beside } = P();
  for (let i = 0; i < 40; i++) { move(sx + (i % 3) - 1, sy + (i % 2)); frames(1, 40); assert.deepEqual(shown(), was); assert.deepEqual(colours(), signs); assert.deepEqual(P().spot, beside); } move(sx + 1, sy + 1); right(sx + 1, sy + 1); const { cmd } = b.log.at(-1); assert.equal(cmd.order, 'move'); assert.ok(Math.hypot(cmd.x - a.x, cmd.y - a.y) < 1e-9, 'the spot they were worked out for'); assert.ok(Math.hypot(cmd.x - x, cmd.y - y) < 0.6);
});
test('after the click they stay for a moment, where the men go to, and fade, and there is no next offer until the mouse goes on', () => {
  const f = mission(), q = foot(f)[1], b = f.battle; choose(q); const [x, y] = spot(f, (x, y) => grows(b.map, x, y), q), [sx, sy] = at(f, x, y); point(f, x, y, 14); right(sx, sy); const [l] = P().left; assert.equal(P().left.length, 1); assert.deepEqual(P().list, []);
  assert.deepEqual(menOf(b, q).map(s => `${s.goal.x.toFixed(3)} ${s.goal.y.toFixed(3)}`).sort(), l.list.map(m => `${m.x.toFixed(3)} ${m.y.toFixed(3)}`).sort(), 'the very places the men have been given'); frames(5); assert.equal(P().left.length, 1); assert.equal(P().on, 0); frames(20); assert.equal(P().left.length, 0); assert.equal(P().on, 0, 'the mouse still lies there');
  game.setArmed('ambush'); frames(14); assert.equal(P().on, 1, 'another order in hand is asked for'); game.setArmed(null); right(sx, sy); frames(25); assert.equal(P().on, 0); move(sx + 30, sy + 4); frames(14); assert.equal(P().on, 1, 'the mouse goes on');
});
test('while squads are placed the marks show where they would be put down', () => {
  for (const role of ['attack', 'defend']) { const f = mission({ role }, false), q = foot(f)[1], b = f.battle; assert.equal(b.phase, 'deploy'); choose(q); let p = null; spot(f, (x, y) => { const a = foresee(b, [{ squad: q, x, y }], 'deploy')[0]; if (!a.places) return false; p = [x, y]; return true; }, q, 40); point(f, ...p, 14); assert.equal(v.posts.type, 'deploy'); assert.ok(P().list.length); const list = P().list.map(m => `${m.tx.toFixed(2)} ${m.ty.toFixed(2)}`).sort();
    right(...at(f, ...p)); assert.deepEqual(menOf(b, q).map(s => `${s.x.toFixed(2)} ${s.y.toFixed(2)}`).sort(), list, role); assert.equal(P().left.length, 1); }
});
test('dragging a direction with Defend turns the places to that side', () => {
  const f = mission(), q = foot(f)[1], b = f.battle; choose(q); const [x, y] = spot(f, open(f), q), [sx, sy] = at(f, x, y); point(f, x, y, 14); game.setArmed('defend'); let seen = null; const B = game.handlersRef.onBox; game.handlersRef.onBox = (...a) => { frames(16); seen = [v.posts, shown(), P().asked]; return B(...a); }; drag(sx, sy, sx - 80, sy + 10); game.handlersRef.onBox = B;
  assert.ok(errors.length === 0, errors[0]); const o = q.order; assert.equal(o.type, 'defend'); assert.ok(Math.abs(o.facing - Math.atan2(10, -80)) < 1e-6); assert.deepEqual(menOf(b, q).map(s => (s.goal ? `${s.goal.x.toFixed(2)} ${s.goal.y.toFixed(2)}` : '')).filter(Boolean).sort(), P().left.at(-1).list.map(m => `${m.x.toFixed(2)} ${m.y.toFixed(2)}`).sort());
  v.selected.add(q.id); v.armed = 'defend'; v.aim = { order: 'defend', x, y, facing: 2 }; game.readCue(); assert.equal(v.posts.facing, 2); assert.deepEqual([v.posts.x, v.posts.y, v.posts.offer], [x, y, false]); v.aim = null; game.setArmed(null);
});
test('after a direction was dragged the next offer waits as well, until the mouse goes on', () => {
  const f = mission(), q = foot(f)[1]; choose(q); const [x, y] = spot(f, open(f), q), [sx, sy] = at(f, x, y), side = sx > 700 ? -1 : 1; point(f, x, y, 14); game.setArmed('defend'); frames(12); drag(sx, sy, sx + side * 80, sy + 10); assert.equal(q.order.type, 'defend'); assert.equal(P().left.length, 1);
  for (let i = 0; i < 25; i++) { frames(1); assert.equal(P().on, 0, 'only the places that were ordered'); } move(sx + side * 110, sy + 14); frames(14); assert.equal(P().on, 1);
});
test('when one of the squads refuses, the others show what they were told', () => {
  const f = mission(), [a, c] = foot(f), b = f.battle; choose(a, c); const [x, y] = spot(f, open(f), a); c.broken = true; point(f, x, y, 14); right(...at(f, x, y)); assert.equal(b.log.at(-1).cmd.squadIds[0], a.id); assert.equal(P().left.length, 1); assert.equal(P().left[0].list.length, menOf(b, a).length); assert.equal(P().on, 0); assert.match(toasts.at(-1), /broken/);
  a.broken = true; choose(c); move(...at(f, x + 9, y)); frames(3); const was = P().left.length; right(...at(f, x + 9, y)); assert.equal(P().left.length, was, 'nobody goes, so nothing is confirmed'); a.broken = c.broken = false;
});
test('a place in the line that falls on a wall moves beside it, a click on the wall itself does not', () => {
  const f = mission(), b = f.battle, m = b.map, list = foot(f).slice(0, 3); choose(...list); until(() => f.view.terrain.ready); f.view.terrain.canSee = null; const [x, y] = spot(f, (x, y) => open(f)(x, y) && m.walkable(x, y), list[0]), was = game.share({ x, y }, false), k = was.findIndex(j => Math.hypot(j.x - x, j.y - y) > 5); assert.ok(k >= 0); const { x: wx, y: wy } = was[k], old = m.tile(wx, wy); m.set(wx, wy, T.WALL); frames(2);
  const now = game.share({ x, y }, false); assert.ok(m.walkable(now[k].x, now[k].y) && Math.hypot(now[k].x - wx, now[k].y - wy) < 2); was.forEach((j, i) => { if (i !== k) assert.deepEqual([now[i].x, now[i].y], [j.x, j.y]); }); choose(list[0]); assert.deepEqual(game.share({ x: wx, y: wy }, false).map(j => [j.x, j.y]), [[wx, wy]]); m.set(wx, wy, old);
});
test('an order for later is shown from where the one before it ends', () => {
  const f = mission(), q = foot(f)[1], b = f.battle; choose(q); const [x, y] = spot(f, open(f), q); b.command('blue', { type: 'order', squadIds: [q.id], order: 'move', x: x - 5, y: y + 5 }); move(...at(f, x, y)); game.input.shift = true; frames(14); assert.deepEqual([v.posts.jobs[0].from.x, v.posts.jobs[0].from.y], [q.order.x, q.order.y]); assert.deepEqual(shown(), told(foresee(b, v.posts.jobs, 'move'))); game.input.shift = false; frames(1); assert.equal(v.posts.jobs[0].from, undefined);
});
test('the marks give no enemy away that nobody has seen', () => {
  const f = mission(), q = foot(f)[1], b = f.battle; choose(q); const [x, y] = spot(f, (x, y) => grows(b.map, x, y), q); point(f, x, y, 14); const was = shown(), signs = colours(), { n } = P(), men = b.squadsOf('red').flatMap(s => s.soldierIds.map(id => b.soldier(id))).filter(s => s && !b.visible.blue.has(s.id)), old = men.map(s => [s.x, s.y]); assert.ok(men.length > 10);
  men.forEach((s, i) => { s.x = x + (i % 5) - 2; s.y = y + ((i / 5) | 0) % 5 - 2; }); frames(12); assert.deepEqual(shown(), was); assert.equal(P().n, n); assert.deepEqual(colours(), signs); men.forEach((s, i) => { [s.x, s.y] = old[i]; }); const text = readFileSync(new URL('../src/render/posts.js', import.meta.url), 'utf8'); assert.doesNotMatch(text, /'red'|visible|soldiers|contacts/);
});
test('the marks are about the ground as it is drawn, and two squads do not tell what changed there or who lies there', () => {
  const f = mission(), b = f.battle, m = b.map, [one, two] = foot(f), t = f.view.terrain; until(() => t.ready); const [x, y] = spot(f, (x, y) => grows(m, x, y), one), was = t.canSee, over = q => { choose(q); const [sx, sy] = at(f, x, y); move(sx + (sx > 700 ? -70 : 70), sy); frames(3); point(f, x, y, 14); return shown(); }, where = list => list.map(s => s.split(' ').slice(1).join()), first = over(one), n = P().n; assert.equal(f.view.asDrawn, m);
  t.canSee = () => false; for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) if (grows(m, x + i, y + j)) m.set(x + i, y + j, T.GRASS); assert.notEqual(f.view.asDrawn, m, 'from the first moment'); frames(3); assert.ok(t.hidden.size > 3); assert.deepEqual(over(one), first); assert.equal(P().n, n);
  const [wx, wy] = spot(f, (x2, y2) => open(f)(x2, y2) && m.walkable(x2, y2) && Math.hypot(x2 - x, y2 - y) > 20), tile = m.tile(wx, wy), free = () => { const p = nearestOpen(f.view.asDrawn, wx, wy, 'inf'); return Math.floor(p.x) === Math.floor(wx) && Math.floor(p.y) === Math.floor(wy); }; assert.ok(free()); m.set(wx, wy, T.WALL); frames(3); assert.ok(free(), 'nobody saw that wall'); t.canSee = (i, j) => i === wx && j === wy; frames(60); assert.ok(t.hidden.size > 3 && !free(), 'now somebody did, and the ways go round it'); m.set(wx, wy, tile); frames(60); t.canSee = () => false;
  const men = b.squadsOf('red').find(s => s.kind !== 'vehicle').soldierIds.map(id => b.soldier(id)), old = men.map(s => [s.x, s.y, s.goal]), marks = P().asked.out[0].places; men.forEach((s, i) => { const p = marks[i % marks.length]; s.goal = null; s.x = p.x; s.y = p.y; }); assert.deepEqual(over(one), first);
  right(...at(f, x, y)); assert.deepEqual(where(spots(P().left.at(-1).list)), where(first)); const second = over(two); assert.ok(second.length); assert.equal(where(second).filter(p => where(first).includes(p)).length, 0, 'the second squad keeps off every place the first one was shown');
  men.forEach((s, i) => { [s.x, s.y, s.goal] = old[i]; }); t.canSee = was; t.canSee = () => true; frames(60); assert.equal(f.view.asDrawn, m); assert.notDeepEqual(over(one), first, 'once it has been seen they do know');
});
test('with Ambush in hand the marks still tell a bush from bare ground', () => {
  const f = mission(), q = foot(f)[1], m = f.battle.map; choose(q); game.setArmed('ambush'); const kinds = ([x, y]) => { point(f, x, y, 14); return P().list.filter(k => !k.gone).map(k => k.kind); }, far = (x, y) => { for (let j = -13; j <= 13; j++) for (let i = -13; i <= 13; i++) if (m.def(x + i, y + j).conceal >= 0.4) return false; return true; };
  const bare = kinds(spot(f, (x, y) => open(f)(x, y) && far(x, y), null)); assert.ok(bare.length && bare.every(k => k === 'none' || k === 'stops'), bare.join()); const bush = kinds(spot(f, (x, y) => grows(m, x, y), q)); assert.ok(bush.some(k => k === 'hides' || k === 'both'), bush.join()); game.setArmed(null);
});
test('asking on the screen leaves the battle as it was', () => {
  const f = mission(), b = f.battle, q = foot(f).slice(0, 5), print = () => JSON.stringify([b.tick, b.rng.s, b.voice.s, b.budget, b.squads, b.soldiers, b.vehicles, b.sides]); choose(...q); const was = print(); for (let i = 0; i < 60; i++) { game.setArmed(['move', 'ambush', 'defend', 'sneak', null][i % 5]); move(300 + (i * 97) % 800, 150 + (i * 61) % 500); frames(3); } game.setArmed(null); assert.equal(print(), was);
});
test('from far up, where men are signs, there are no marks', () => {
  const f = mission(), q = foot(f)[1]; choose(q); const [x, y] = spot(f, open(f), q); point(f, x, y, 14); const S = P(), drawn = () => { let n = 0; let two = 0; const G = S.sign; S.sign = (c, kind) => { if (/^(eye|shield)/.test(kind)) two++; else n++; }; frames(1); S.sign = G; assert.equal(two, 2, 'the eye with the number and the shield stay'); return n; }; assert.ok(drawn() > 0); const vw = f.view, B = vw.begin; vw.begin = function (...a) { const r = B.apply(this, a); this.symbols = 1; return r; }; assert.equal(drawn(), 0); vw.begin = B;
});
test('from high up every squad has one mark, what most of its men get', () => {
  const f = mission(), list = foot(f).slice(0, 2); choose(...list); const [x, y] = spot(f, open(f), list[0]); point(f, x, y, 20); const S = P(), xf = f.view.xf, signs = scale => { const out = [], G = S.sign; S.sign = (c, kind, x, y) => out.push([kind, x, y]); f.view.xf = { ...xf, scale }; const on = f.view.onPlate; f.view.onPlate = () => false; S.draw(doc.createElement('canvas').getContext('2d')); f.view.onPlate = on; f.view.xf = xf; S.sign = G; return out; };
  assert.ok(signs(8).length > 4); const few = signs(2.2); assert.equal(few.length, 2); for (const q of list) { const all = S.list.filter(m => m.of === q.id), count = k => all.filter(m => m.kind === k).length, top = Math.max(...['stops', 'hides', 'both', 'none'].map(count)); assert.equal(all.length, menOf(f.battle, q).length); assert.ok(few.some(([k]) => count(k) === top)); }
});
test('the four marks, by what the ground does', () => {
  const k = (cover, hides) => kindOf({ cover, hides, hidden: true }); assert.deepEqual([k(0.4, false), k(0.1, true), k(0.45, true), k(0.39, false)], ['stops', 'hides', 'both', 'none']);
});
// The signs alone, on a screen of nothing but what the test puts there. note() -> the box they stand in, null when they are not drawn, with everything that was drawn in it.
const bare = () => { const view = { dpr: 1, time: 100, w: 1440, h: 900, dt: 0.1, base: 1, man: 12, car: 6, covers: [], hits: [], foes: { seen: [], pale: [], last: { of: new Map(), rooms: r => r } }, routes: { reach: 40, face: 0 }, X: x => x * 10, Y: y => y * 10 }, S = new Posts(view), ctx = doc.createElement('canvas').getContext('2d'); let out = [];
  ctx.fillText = (t, x, y) => out.push([t, x, y]); S.sign = (c, kind, x, y, size) => out.push([kind.replace(/\d/, ''), x, y, size]); const set = (eye, shield, n) => { S.on = 1; S.n = n; S.pair = [['eye', eye], ['shield', shield]].map(([of, is]) => ({ of, is, to: is, at: -9 })); }; set(2, 2, 18);
  return { view, S, set, note: (sx = 700, sy = 400, type = 'move') => { out = []; view.time += view.dt; S.note(ctx, { mouse: { sx, sy }, posts: { type, jobs: [] } }); return S.box && [...S.box, 38, 31]; }, drawn: () => out }; };
const apart = ([a, b, w, h], [c, d, p, q]) => c >= a + w || c + p <= a || d >= b + h || d + q <= b;
test('the signs keep their width and their columns, whatever the metres and the colours are', () => {
  const g = bare(); let was = null; for (const n of [2, 9, 10, 27, 48, 99]) for (let i = 0; i < 9; i++) { g.set(i % 3, (i / 3) | 0, n); g.note(); const now = g.drawn().map(([k, ...at]) => [/\d/.test(k) ? 'digit' : k, ...at]); assert.equal(now.filter(d => d[0] === 'digit').length, String(n).length); const rest = now.filter(d => d[0] !== 'digit'), ones = now.filter(d => d[0] === 'digit').at(-1); was ??= [rest, ones]; assert.deepEqual([rest, ones], was, `${n} m, ${i}`); assert.deepEqual(rest.map(d => d[0]), ['eye', 'shield', 'm'], 'always both, the eye first'); for (const [, x, y] of now) assert.ok(x > g.S.box[0] && x < g.S.box[0] + 38 && y > g.S.box[1] && y < g.S.box[1] + 31); }
});
test('close to the mouse in one place, and never on a plate, an enemy, a panel or over the edge, on all four sides', () => {
  const rest = (g, x, y, type) => { for (let i = 0; i < 12; i++) g.note(x, y, type); return g.note(x, y, type); }, g = bare(); assert.deepEqual(rest(g, 700, 400), [717, 413, 38, 31]);
  for (const x of [1, 20, 60, 700, 1380, 1420, 1439]) for (const y of [1, 20, 60, 400, 840, 880, 899]) { const box = rest(g, x, y); assert.ok(box && box[0] >= 0 && box[1] >= 0 && box[0] + 38 <= 1440 && box[1] + 31 <= 900, `inside at ${x}, ${y}: ${box}`); assert.ok(Math.hypot(box[0] + 19 - x, box[1] + 15 - y) < 50, 'and close by'); const q = bare(), taken = [x + 20, y + 16, 30, 24]; q.view.hits = [{ kind: 'squad', x: taken[0], y: taken[1], w: 30, h: 24 }, { kind: 'squad', x: x + 20, y: y - 30, w: 30, h: 20 }]; const at = rest(q, x, y); assert.ok(at && apart(at, taken) && at[0] >= 0 && at[1] >= 0 && at[0] + 38 <= 1440 && at[1] + 31 <= 900, `inside at ${x}, ${y} with plates on the right: ${at}`); }
  for (const side of ['covers', 'hits', 'seen', 'pale', 'last']) for (const [dx, dy] of [[30, 25], [-30, 25], [30, -30], [-30, -30], [40, 0], [-40, 0], [0, 30], [0, -35]]) { const b = bare(), box = [700 + dx - 9, 400 + dy - 9, 18, 18], man = { x: 70 + dx / 10, y: 40 + dy / 10 }; if (side === 'covers') b.view.covers = [box]; else if (side === 'hits') b.view.hits = [{ kind: 'squad', x: box[0], y: box[1], w: 18, h: 18 }]; else if (side === 'last') b.view.foes.last.of.set(1, [box]); else b.view.foes[side] = [{ m: man }]; const at = rest(b, 700, 400), foe = side === 'seen' || side === 'pale' ? [700 + dx - 7, 400 + dy - 7, 14, 14] : box; assert.ok(at && apart(at, foe), `${side} ${dx} ${dy}`); }
  let gone = 0; for (let i = 0; i < 300; i++) { const b = bare(); b.view.hits = Array.from({ length: 12 }, (_, j) => ({ kind: 'squad', x: 700 + (i * 37 + j * 53) % 190 - 100, y: 400 + (i * 23 + j * 41) % 190 - 100, w: 34, h: 17 })); const at = rest(b, 700, 400); if (!at) { gone++; assert.deepEqual(b.drawn(), [], 'no room at all: then rather nothing'); } else for (const h of b.view.hits) assert.ok(apart(at, [h.x, h.y, h.w, h.h]), `round ${i}`); } assert.ok(gone < 40, `${gone} of 300 without room among twelve plates`);
  const b = bare(); b.view.routes.face = Math.PI / 4; assert.notDeepEqual(rest(b, 700, 400, 'defend'), [717, 413, 38, 31], 'the arc of a defence lies there'); assert.deepEqual(rest(b, 700, 400, 'move'), [717, 413, 38, 31]);
});
test('a plate that passes sends the signs away without a jump, and they come back when it has been gone for a moment', () => {
  const g = bare(), steps = n => { const out = []; for (let i = 0; i < n; i++) out.push(g.note()); return out; }, own = [717, 413, 38, 31]; g.view.dt = 0.02; assert.deepEqual(steps(3)[2], own); g.view.hits = [{ kind: 'squad', x: 720, y: 415, w: 30, h: 17 }]; const away = [own, ...steps(29)]; for (let i = 1; i < 30; i++) assert.ok(Math.hypot(away[i][0] - away[i - 1][0], away[i][1] - away[i - 1][1]) < 25, 'it slides'); assert.deepEqual(away[29], [653, 413, 38, 31]);
  g.view.hits = []; const back = steps(60), first = back.findIndex(b => b[0] !== 653) * 0.02; assert.ok(first > 0.38 && first < 0.5, `${first} s`); assert.deepEqual(back[59], own);
});
test('marks under the signs step back to a quarter, those beside them do not', () => {
  const g = bare(); g.note(); const { S } = g; assert.deepEqual(S.box, [717, 413]); assert.equal(S.under(730, 430), 0.25); assert.equal(S.under(717 + 38 + 11, 430), 1); assert.equal(S.under(730, 413 - 11), 1); const half = S.under(717 + 38 + 6, 430); assert.ok(half > 0.4 && half < 0.9); S.on = 0; assert.equal(S.under(730, 430), 1, 'gone, and the marks of an order that was given are clear');
  const f = mission(), q = foot(f)[1]; choose(q); const [x, y] = spot(f, open(f), q); point(f, x, y, 14); const T = P(), U = T.under, G = T.sign, seen = []; T.under = () => 0.25; T.sign = function (c, kind) { if (!/^(eye|shield)/.test(kind)) seen.push(c.globalAlpha); }; frames(1); T.under = U; delete T.under; const dim = Math.max(...seen); seen.length = 0; frames(1); T.sign = G; delete T.sign; assert.ok(seen.length && Math.abs(dim / Math.max(...seen) - 0.25) < 0.01);
});
test('in the game the signs keep clear of the plates and the enemies that are really there', () => {
  const f = mission(), vw = f.view, q = foot(f)[1], foe = f.battle.squadsOf('red').find(s => s.kind !== 'vehicle').soldierIds.map(id => f.battle.soldier(id)); choose(q); const [x, y] = spot(f, open(f), q), old = foe.map(s => [s.x, s.y]); let n = 0, none = 0;
  const clear = why => { frames(20); const { box } = P(); if (!box) { none++; return; } const at = [...box, 38, 31]; for (const h of vw.hits) { n++; assert.ok(apart(at, [h.x, h.y, h.w, h.h]), `${why}: not over a ${h.kind}`); } for (const c of vw.covers) assert.ok(apart(at, c), `${why}: not over a panel`); for (const m of vw.foes.shown) assert.ok(m.x < at[0] || m.x > at[0] + 38 || m.y < at[1] || m.y > at[1] + 31, `${why}: not over a man`); };
  for (const h of vw.hits.filter(h => h.kind === 'squad')) for (const [dx, dy] of [[-26, 20], [-26, -8], [h.w + 9, -9], [4, -26], [4, h.h + 12]]) { move(h.x + dx, h.y + dy); if (vw.pick(h.x + dx, h.y + dy) || h.x < 150) continue; frames(1); if (v.posts) clear('beside a plate'); }
  foe.forEach((s, i) => { f.battle.visible.blue.add(s.id); s.x = x + 7 + i * 1.5; s.y = y - 3 + i; }); frames(3); move(...at(f, x, y)); clear('beside an enemy'); assert.ok(vw.foes.shown.length >= foe.length && n > 100 && none < 3, `${n} ${none}`); foe.forEach((s, i) => { f.battle.visible.blue.delete(s.id); [s.x, s.y] = old[i]; });
});

test('the signs keep clear of the line that says what is wrong with the chosen squad, and nobody can point at that line', () => {
  const f = mission(), vw = f.view, was = foot(f).map(q => q.status); let n = 0; foot(f).forEach((q, i) => { choose(q); q.status = { key: 'pinned', text: 'Pinned: machine gun, near the mill' }; move(5, 5); frames(3); const lines = vw.hits.filter(h => !h.kind); assert.equal(lines.length, 1); const [l] = lines; const hit = vw.pick(l.x + 3, l.y + 9); assert.ok(!hit || hit.kind); for (const [dx, dy] of [[-22, -16], [l.w + 24, -16], [-22, 30], [l.w + 24, 30]]) { move(l.x + dx, l.y + dy); frames(16); if (!v.posts || !P().box) continue; n++; assert.ok(apart([...P().box, 38, 31], [l.x, l.y, l.w, l.h]), `${i} ${dx} ${dy}`); } q.status = was[i]; }); assert.ok(n > 10, `${n}`);
});

// ---------- the colours of the two signs ----------
test('the colours are worked out from the very answers the marks are made of, and from nothing else', () => {
  const f = mission(), b = f.battle, list = foot(f), seen = new Set(); for (let i = 0; i < 24; i++) { choose(...list.slice(0, [1, 3, 12][i % 3])); game.setArmed([null, 'ambush', 'defend', 'sneak', 'fast'][i % 5]); move(260 + (i * 197) % 900, 150 + (i * 131) % 480); frames(30); if (!v.posts || !P().pair) continue; const { out } = P().asked; assert.deepEqual(shown(), told(out)); assert.deepEqual(colours(), sums(out)); assert.deepEqual(P().asked.signs, signsOf(out)); seen.add(colours().join()); } game.setArmed(null); assert.ok(seen.size > 3, [...seen].join(' '));
  const text = readFileSync(new URL('../src/render/posts.js', import.meta.url), 'utf8'); assert.doesNotMatch(text, /watched|\.ground|FEW\b.*hides/); assert.equal(b.phase, 'live');
});
test('under a mouse at rest a worse colour comes at once and a better one only when it has held for a second and a half', () => {
  const f = mission(), q = foot(f)[1]; choose(q); const [x, y] = spot(f, open(f), q); let now = answers(100, 0.6); const end = feed(() => now); point(f, x, y, 14); assert.deepEqual(colours(), [2, 2]); const till = (of, want) => { let t = 0; while (P().pair[of].is !== want && t < 5) { frames(1, 20); t += 0.02; } return t; };
  now = answers(0, 0); assert.ok(till(0, 0) <= 0.56, 'with the next answer'); assert.deepEqual(colours(), [0, 0]); frames(40, 20); now = answers(100, 0.6); const t = till(0, 2); assert.ok(t > 1.5 && t < 2.1, `${t.toFixed(2)} s`); assert.deepEqual(colours(), [2, 2]);
  let k = 0; now = answers(0, 0.6); frames(40, 20); end(); const stop = feed(() => (k++ % 2 ? answers(100, 0.6) : answers(0, 0.6))); for (let i = 0; i < 300; i++) { frames(1, 20); assert.deepEqual(colours(), [0, 2], 'to and fro is not better'); } assert.ok(k > 8); stop();
});
test('on the way to another spot no colour stays shorter than 1.2 s, and the mouse at rest ends on the colours of its marks', () => {
  const f = mission(), q = foot(f)[1]; choose(q); const [x, y] = spot(f, open(f), q), [sx, sy] = at(f, x, y), side = sx > 700 ? -1 : 1, turns = []; let every = 1; const end = feed(n => (((n / every) | 0) % 2 ? answers(100, 0.6) : answers(0, 0))); point(f, x, y, 14); let was = colours(), px = 0; assert.deepEqual(was, [0, 0]);
  const go = n => { for (let i = 0; i < n; i++) { move(sx + side * ++px, sy); frames(1, 20); const c = colours(); if (c[0] !== was[0]) turns.push(i * 0.02); was = c; } }; go(100); assert.ok(turns.length < 2, `one answer to and one fro: it waits, ${turns.join(' ')}`); turns.length = 0; every = 9; go(400); assert.ok(turns.length > 2, `it does follow, ${turns.join(' ')}`); for (let i = 1; i < turns.length; i++) assert.ok(turns[i] - turns[i - 1] > 1.18, turns.join(' ')); assert.ok(P().on > 0.9);
  end(); frames(110, 20); assert.deepEqual(colours(), sums(P().asked.out)); assert.deepEqual(shown(), told(P().asked.out));
});
test('nothing is remembered from another order, another squad or an order that was given', () => {
  const f = mission(), [a, c] = foot(f); choose(a); const [x, y] = spot(f, open(f), a); let now = answers(80, 0.6); const end = feed(() => now); point(f, x, y, 14); assert.deepEqual(colours(), [2, 2]); now = answers(77, 0.6); move(sxOf(f, x) + 14, at(f, x, y)[1]); frames(4); assert.deepEqual(colours(), [2, 2], 'on the way a share right at the border leaves the colour that is there'); frames(10); assert.deepEqual(colours(), [1, 2], 'at rest it is what the marks say'); now = answers(80, 0.6); frames(40); assert.deepEqual(colours(), [2, 2]); now = answers(77, 0.6);
  const same = why => { frames(2, 20); assert.deepEqual(colours(), [1, 2], why); now = answers(80, 0.6); frames(40); assert.deepEqual(colours(), [2, 2]); now = answers(77, 0.6); }; game.setArmed('ambush'); same('another order: at once, and not by what was there'); choose(c); same('another squad'); game.setArmed(null); same('the offer again');
  move(sxOf(f, x) + 30, at(f, x, y)[1]); right(...at(f, x, y)); assert.equal(P().asked, null); assert.deepEqual(atMouse(), []); game.setArmed('defend'); frames(14); assert.deepEqual(colours(), [1, 2], 'after a click it begins anew'); game.setArmed(null); now = answers(0, 0); point(f, x + 9, y, 14); choose(); frames(10); assert.equal(P().asked, null); choose(a); now = answers(100, 0.6); frames(4); assert.deepEqual(colours(), [2, 2], 'they come up with the right colours'); assert.ok(P().pair.every(p => p.at < 0), 'and not out of the old ones');
  end();
});
test('an enemy in sight who looks on makes the eye bad, and only as long as he is in sight', () => {
  const f = mission(), q = foot(f)[1], b = f.battle, m = b.map; choose(q); const [x, y] = spot(f, (x, y) => { const a = grows(m, x, y) && foresee(b, [{ squad: q, x, y }], 'move'); return a && a[0].places && signsOf(a).eye === 2; }, q, 90), men = b.squadsOf('red').find(s => s.kind !== 'vehicle').soldierIds.map(id => b.soldier(id)), old = men.map(s => [s.x, s.y]); point(f, x, y, 14); assert.equal(colours()[0], 2); const shield = colours()[1];
  let near = null; for (let k = 0; k < 64 && !near; k++) { const p = [x + Math.cos(k / 10) * 12, y + Math.sin(k / 10) * 12]; men.forEach(s => { [s.x, s.y] = p; b.visible.blue.add(s.id); }); if (m.walkable(...p) && signsOf(foresee(b, [{ squad: q, x, y }], 'move')).eye === 0) near = p; men.forEach(s => b.visible.blue.delete(s.id)); } assert.ok(near); men.forEach(s => { [s.x, s.y] = near; }); frames(20); assert.equal(colours()[0], 2, 'nobody has seen him');
  men.forEach(s => b.visible.blue.add(s.id)); frames(7); assert.equal(colours()[0], 0); assert.equal(colours()[1], shield, 'the shield is about the side they expect him from'); men.forEach(s => b.visible.blue.delete(s.id)); frames(7); assert.equal(colours()[0], 0, 'patience'); frames(20); assert.equal(colours()[0], 2); men.forEach((s, i) => { [s.x, s.y] = old[i]; });
});

// ---------- hidden ----------
test('a squad that is hidden has its sign after a moment, and loses it at once when it fires', () => {
  const f = mission(), q = foot(f)[1], b = f.battle, [x, y] = spot(f, (x, y) => { const a = foresee(b, [{ squad: q, x, y }], 'move')[0]; return !!a.places && a.places.every(p => p.grows && p.hidden); }, q, 90); assert.ok(!v.hid.has(q.id)); b.command('blue', { type: 'order', squadIds: [q.id], order: 'ambush', x, y }); for (let i = 0; i < 1200 && !wellHidden(b, q); i++) b.step(); assert.ok(wellHidden(b, q));
  frames(3); assert.ok(!v.hid.has(q.id), 'not yet'); frames(20); assert.ok(v.hid.has(q.id)); const tile = () => doc.body.querySelectorAll('.tile').find(e => e.getAttribute('aria-label').startsWith(`${q.name},`)); assert.ok(tile().className.includes('is-hid')); b.soldier(q.soldierIds[0]).firingUntil = b.time + 1; frames(1); assert.ok(!v.hid.has(q.id)); assert.ok(!tile().className.includes('is-hid'));
});
test('the sign leaves the plate as wide as it was and where it was, and trouble goes before it', () => {
  const f = mission(), q = foot(f)[1], plates = () => f.view.hits.filter(h => h.kind === 'squad').map(h => [h.id, h.x, h.y, h.w, h.h].join()), H = game.readHid; choose(); move(5, 5); frames(30); const was = plates(), O = f.view.ours, L = O.plates; let list = null; O.plates = function (c, l) { list = l; return L.call(this, c, l); };
  game.readHid = () => { v.hid.clear(); v.hid.add(q.id); }; frames(3); assert.deepEqual(plates(), was); assert.equal(list.find(o => o.q === q).hid, true); assert.equal(list.filter(o => o.hid).length, 1); game.readHid = H; delete O.plates; const text = readFileSync(new URL('../src/render/ours.js', import.meta.url), 'utf8'); assert.match(text, /if \(o\.hid && !o\.mark\)/);
});
test('the sign hangs beside the plate, and on its upper edge when another plate is there', () => {
  const f = mission(), O = f.view.ours, vw = f.view, q = foot(f)[1], ctx = doc.createElement('canvas').getContext('2d'), o = { q, r: { x: 300, y: 340 }, sel: false, hover: false, all: 5, up: 5, mark: null, hid: true }, at = [], E = O.eye, H = vw.hits; O.eye = (c, x, y) => at.push([x, y]); const draw = hits => { vw.hits = hits; O.k = 1; O.plate(ctx, o, 280, 300, 40, { sign: true, one: true }); };
  draw([{ id: q.id, x: 280, y: 300, w: 40, h: 17 }, { id: 'far', x: 340, y: 300, w: 40, h: 17 }]); draw([{ id: q.id, x: 280, y: 300, w: 40, h: 17 }, { id: 'near', x: 330, y: 306, w: 40, h: 17 }]); vw.hits = H; O.eye = E; assert.ok(at[0][0] >= 40 && at[0][1] === 0); assert.ok(at[1][0] < 24 && at[1][1] < 0);
});
test('Help has the same signs', () => {
  const html = JSON.stringify(howTo().querySelectorAll('i').map(e => e.innerHTML)); for (const k of ['SHIELD', 'RING', 'EYE', 'SLASH']) assert.ok(html.includes(PLACES[k]), k); assert.equal(Object.keys(PLACE_SIGNS).length, 10); assert.doesNotMatch(html, /undefined|NaN/);
  for (const k in PAIR) { assert.equal(PAIR[k].length, 3); PAIR[k].forEach((l, i) => { const own = howTo().querySelectorAll('i').filter(e => e.innerHTML === PLACE_SIGNS[k + i]); assert.equal(own.length, 1, k + i); for (const [d, col] of l) assert.ok(own[0].innerHTML.includes(d) && own[0].innerHTML.includes(col), 'the same shape in the same colour'); }); } assert.equal(new Set(Object.values(PAIR).flat().map(l => l.map(([d]) => d).join())).size, 6, 'six shapes, not only three colours'); assert.equal(errors.length, 0, errors[0]);
});
