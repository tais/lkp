// Round nine, training: it works little by little, it stays, two courses make a veteran, and everybody can see what it brings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, World, TRAINING } from '../src/world/world.js';
import { xpStep, rankFor, squadXp, XP_STEPS } from '../src/world/roster.js';
import { trainText, risenText, xpPips, xpWord, xpNext } from '../src/ui/format.js';
import { installDom } from './ui.dom.js';
installDom(); const { trainState, SquadLine } = await import('../src/ui/troops.js');

const HOUR = 20, clone = v => JSON.parse(JSON.stringify(v)), wait = (w, hours) => w.step(hours * HOUR), near = (a, b, d = 1e-6) => assert.ok(Math.abs(a - b) < d, `${a} is not ${b}`);
function base(xps, types = xps.map(() => 'rifle')) {
  const w = createWorld(2, { size: 'small' }); w.ai = {}; w.groups = []; w.reports = { blue: [], red: [] }; for (const s of ['blue', 'red']) { w.sides[s].points = 1400; w.sides[s].income = 0; } w.drainEvents();
  const cap = w.territory(w.sides.blue.capitalId), g = w.newGroup('blue', cap.id); types.forEach((t, i) => { const q = w.newSquad('blue', t, g); q.soldiers.forEach((m, k) => { m.xp = Array.isArray(xps[i]) ? xps[i][k] ?? xps[i].at(-1) : xps[i]; m.rank = k ? rankFor(m.xp) : 3; }); g.squads.push(q); }); g.plan = [...types]; return { w, cap, g };
}
const train = (w, g) => w.command('blue', { type: 'train', groupId: g.id }), course = (w, g) => { assert.ok(train(w, g).ok); wait(w, 8.2); assert.equal(g.training, null); }, words = w => w.drainEvents().filter(e => e.t === 'train');
const away = (w, g) => { const to = w.territory(g.territoryId).neighbors.find(n => w.territory(n).owner === 'blue'); assert.ok(w.command('blue', { type: 'move', groupId: g.id, to }).ok); wait(w, 0.2); };

test('little by little: every step of the world brings its share', () => {
  const { w, g } = base([0.41]), m = g.squads[0].soldiers[0]; assert.ok(train(w, g).ok); let last = m.xp, rises = 0;
  for (let i = 0; i < 40; i++) { wait(w, 0.2); if (m.xp > last) rises++; assert.ok(m.xp >= last && m.xp - last < 0.01); last = m.xp; if (i === 19) near(m.xp, 0.41 + TRAINING.gain / 2, 0.003); }
  wait(w, 0.2); assert.ok(rises >= 39, `${rises}`); assert.equal(g.training, null); near(m.xp, 0.56);
});
test('broken off by a march, they keep what they have learned', () => {
  const { w, g } = base([0.41, 0.58]); train(w, g); wait(w, 4); near(squadXp(g.squads[0]), 0.485, 0.003); w.drainEvents(); away(w, g); assert.equal(g.training, null); const xp = squadXp(g.squads[0]); near(xp, 0.485, 0.004);
  const [e] = words(w); assert.match(e.text, /has broken off its training\. What they learned stays\. Now veteran: [A-Z][a-z]+ 2\.$/); assert.equal(e.tone, 'warn'); assert.deepEqual(e.up, [{ squad: g.squads[1].name, level: 'veteran' }]); wait(w, 3); assert.equal(squadXp(g.squads[0]), xp, 'and nothing more');
});
test('a squad that leaves takes along what it has learned, and a course without pupils ends', () => {
  const { w, g } = base([0.41, 0.41, 0.9]); train(w, g); wait(w, 4); const [a, b] = g.squads, h = w.group(w.command('blue', { type: 'split', groupId: g.id, squadIds: [a.id] }).groupId); wait(w, 2); near(squadXp(a), 0.485, 0.003); near(squadXp(b), 0.5225, 0.003); assert.equal(h.training, null);
  w.command('blue', { type: 'split', groupId: g.id, squadIds: [b.id] }); wait(w, 0.2); assert.equal(g.training, null);
});
test('two courses make a normal squad veteran, and it says so', () => {
  const { w, g } = base([0.41, 0.44, 0.2, 0.7]), all = g.squads; course(w, g); let [, e] = words(w); assert.deepEqual(all.map(q => xpStep(squadXp(q))), [2, 2, 2, 3]); assert.match(e.text, /finished training at .*\. Now trained: [A-Z][a-z]+ 3\.$/); assert.equal(e.tone, 'good');
  course(w, g); [, e] = words(w); assert.deepEqual(all.map(q => xpPips(squadXp(q))), [3, 3, 2, 3]); assert.match(e.text, /Now veteran: ([A-Z][a-z]+) 1 and 2\.$/); assert.equal(xpWord(squadXp(all[0])), 'Veteran'); assert.equal(xpNext(squadXp(all[0])).next, 'Elite'); assert.ok(all[0].soldiers.every(m => m.xp === 0.6 && m.rank >= 2));
  const { w: v, g: k } = base([0.38]); course(v, k); assert.match(words(v)[1].text, /One squad has learned something, but no squad went up a step yet\.$/);
});
test('never above the top, whatever the number of men, and nobody loses anything', () => {
  for (const type of ['rifle', 'mg', 'sniper', 'ifv', 'engineer', 'battery']) { const { w, g } = base([0.5], [type]); course(w, g); const q = g.squads[0]; assert.ok(q.soldiers.every(m => m.xp === TRAINING.top)); assert.equal(xpStep(squadXp(q)), 3, `${q.soldiers.length} men`); assert.equal(xpWord(q.soldiers.reduce((n, m) => n + m.xp, 0) / q.soldiers.length), 'Veteran'); assert.match(train(w, g).reason, /Only battle can teach them more/); }
  const { w, g } = base([[0.9, 0.3], 0.446]); course(w, g); assert.equal(g.squads[0].soldiers[0].xp, 0.9); assert.ok(g.squads[1].soldiers.every(m => m.xp === TRAINING.top), 'the last hair is a gift'); assert.equal(TRAINING.top, XP_STEPS[2]);
});
test('whoever is at the top teaches the others: one slow man does not hold a squad back, and nobody learns more than twice as fast', () => {
  const { w, g } = base([[0.53, 0.26, 0.31, 0.38, 0.41, 0.44, 0.47, 0.49], [0.8, 0.8, 0.8, 0.1], 0.41]); course(w, g); near(g.squads[2].soldiers[1].xp, 0.56); assert.ok(g.squads[0].soldiers[1].xp >= 0.41 && g.squads[0].soldiers[1].xp < 0.5); course(w, g); assert.equal(xpStep(squadXp(g.squads[0])), 3);
  const { w: v, g: k } = base([[0.8, 0.8, 0.1]], ['mg']); course(v, k); const last = k.squads[0].soldiers.at(-1).xp; assert.ok(last > 0.1 + TRAINING.gain && last <= 0.1 + 2 * TRAINING.gain + 1e-6, `${last}`);
});
test('the price: ten points a squad, and only for the men who can still learn', () => {
  const { w, g } = base([0.41, 0.59, 0.7, [0.2, 0.8]]), n = g.squads[3].soldiers.length, bill = w.trainBill(g.id), part = Math.ceil(10 / n); assert.equal(TRAINING.price, 10); assert.ok(part < 10); assert.deepEqual([bill.squads, bill.cost], [3, 20 + part]);
  const p = w.sides.blue.points; assert.equal(train(w, g).spent, 20 + part); assert.equal(p - w.sides.blue.points, 20 + part); w.sides.blue.points = 3; const { w: v, g: k } = base([0.41, 0.41]); v.sides.blue.points = 15; assert.match(train(v, k).reason, /Needs 5 more points/); assert.equal(v.sides.blue.points, 15);
});
test('a save in the middle of a course of the version before goes on, and loses nothing', () => {
  const { w, g } = base([0.41, 0.41]); train(w, g); const old = clone(w), d = old.groups[0].training; delete d.from; d.left = 2; // three quarters done, and nothing learned yet: it all came at the end
  const v = World.fromJSON(old), k = v.groups[0]; near(squadXp(k.squads[0]), 0.41 + TRAINING.gain * 0.75); assert.deepEqual(k.training.from, [2, 2]); const again = World.fromJSON(clone(v)); assert.deepEqual(clone(again), clone(v), 'only once'); wait(v, 2.2); assert.equal(k.training, null); near(squadXp(k.squads[0]), 0.56);
  for (const junk of [{ left: 3, total: 8 }, { left: 'x', total: 8, squadIds: [] }, 7]) { const o = clone(w); o.groups[0].training = junk; assert.equal(World.fromJSON(o).groups[0].training, null); }
});
test('the same course is the same course: also when it is saved and loaded on the way', () => {
  const run = cut => { let { w, g } = base([0.41, 0.33, 0.52]); train(w, g); wait(w, 3); if (cut) w = World.fromJSON(clone(w)); wait(w, 6); return clone(w); }; assert.deepEqual(run(true), run(false));
});
test('what it brings, in numbers: before, on the way, and at the end', () => {
  const { w, g } = base([0.41, 0.42, 0.43, 0.44, 0.5]); assert.deepEqual(w.trainPlan(g.id), { squads: 5, up: ['veteran'], more: Array(4).fill('veteran') }); const tip = () => trainState(w, g).tip();
  assert.equal(tip().note, '5 squads, for 50 points. 4 get better and 1 becomes veteran. One more course makes 4 veteran.'); assert.match(tip().text, /up to veteran.*Elite only comes from battle.*what they have learned stays/); assert.doesNotMatch(tip().text, /green|gone/);
  train(w, g); wait(w, 5); assert.equal(tip().note, '3 h left. 4 get better and 1 becomes veteran. One more course makes 4 veteran.'); wait(w, 3.2); assert.equal(w.trainPlan(g.id).up.length, 4); assert.match(tip().note, /^4 squads, for 40 points\. 4 become veteran\.$/);
  assert.equal(trainText({ squads: 3, up: [], more: ['trained', 'veteran'] }), 'All get better. One more course makes 1 trained and 1 veteran.'); assert.equal(trainText({ squads: 1, up: [], more: [] }), '1 gets better.'); assert.equal(risenText([{ level: 'veteran' }, { level: 'trained' }, { level: 'veteran' }]), '1 now trained and 2 now veteran');
});
test('the row of a squad shows that it is in training, and its bar creeps up', () => {
  const { w, g } = base([0.41, 0.7]), lines = g.squads.map(() => new SquadLine({ actions: {}, say() {} })), draw = () => lines.map((l, i) => { l.set(w, g, g.squads[i]); return [l.xp.el.classList.contains('is-drill'), parseFloat(l.xp.bar._props.width), l.xp.pips.getAttribute('data-n')]; });
  const [a, b] = draw(); assert.deepEqual([a[0], b[0]], [false, false]); train(w, g); let last = a[1]; for (let i = 0; i < 7; i++) { wait(w, 1); const [now, old] = draw(); assert.equal(now[0], true); assert.ok(now[1] > last, `${now[1]} after ${last}`); last = now[1]; assert.deepEqual(old, [false, b[1], '3'], 'who has nothing to learn is not in it'); } wait(w, 1.2); assert.equal(draw()[0][0], false);
});
