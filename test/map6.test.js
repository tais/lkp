// Round six on the world map: what the guns say about themselves and about what they hit, and the times of the engineers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, shown, El } from './ui.dom.js';
import { gameActions } from './ui.fakes.js';
import { createWorld, World, SHELLING } from '../src/world/world.js';
import { drawNotes } from '../src/render/notes.js';
import { placesOf, placeSpot, printedNames } from '../src/render/places.js';

const { win, store } = installDom(), { UI } = await import('../src/ui/ui.js'); let clock = 0; performance.now = () => clock * 1000;

const HOUR = 20, wait = (w, h) => w.step(h * HOUR), gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), men = g => g.squads.reduce((n, s) => n + s.soldiers.length, 0);
const put = (w, side, t, types) => { const g = w.newGroup(side, t.id); for (const type of types) g.squads.push(w.newSquad(side, type, g)); g.plan = [...types]; return g; };
const guns = n => ['rifle', ...Array(n).fill('battery')], ended = w => w.drainEvents().filter(e => e.t === 'bombard' && e.phase === 'end').pop();
// One quiet war, copied for every case: q is ours, t next door is his, and far is ours as well but no neighbour of t, with guns that reach it.
const EMPTY = (() => { const w = createWorld(2, { size: 'small' }); w.ai = {}; w.groups = []; w.reports = { blue: [], red: [] }; for (const s of ['blue', 'red']) { w.sides[s].points = 3000; w.sides[s].income = 0; } w.drainEvents(); return JSON.stringify(w); })();
function quiet(seed = 1) {
  const w = World.fromJSON(JSON.parse(EMPTY)); w.rng.s = 1000 + seed * 77; const q = w.held('blue').find(o => o.supplied && !o.capital && o.neighbors.some(n => gap(w.territory(n), o) < 690 && !w.territory(n).capital)), t = w.territory(q.neighbors.find(n => gap(w.territory(n), q) < 690 && !w.territory(n).capital));
  t.owner = 'red'; t.works = { level: 0, job: null, seen: 0 }; const far = w.territories.find(o => o !== t && !o.capital && !t.neighbors.includes(o.id)); return { w, t, q, far };
}
const shell = (w, t) => { const r = w.command('blue', { type: 'bombard', territoryId: t.id, all: true }); assert.ok(r.ok, r.reason); wait(w, 2.2); return ended(w); };
const numbers = text => { const m = text.match(/Perhaps (?:(\d+) to )?(\d+|one) m[ae]n hit/); return m && [m[2] === 'one' ? 1 : +(m[1] || m[2]), m[2] === 'one' ? 1 : +m[2]]; };

test('what was hit is never more than were there, and close to the truth when our men look on', () => {
  let told = 0, right = 0, wide = 0, big = 0;
  for (let i = 0; i < 60; i++) {
    const { w, t, q } = quiet(i); put(w, 'blue', q, guns(i % 2 ? 9 : 2)); const R = put(w, 'red', t, i % 3 ? ['regular', 'regular', 'mg', 'regular'] : ['mg']), n = men(R), e = shell(w, t), sick = R.squads.flatMap(s => s.soldiers).filter(m => m.status === 'wounded').length, hit = n - men(R) + sick, got = numbers(e.text);
    if (!got) { assert.equal(hit, 0, e.text); continue; } const [low, high] = got; assert.ok(low >= 1 && low <= high && high <= n, `${e.text} There were ${n}.`); told++; if (hit >= low && hit <= high) right++; if (hit > 8) { big++; wide += (high - low) / hit; }
  }
  assert.ok(told > 30 && big > 10, `${told} ${big}`); assert.ok(right / told > 0.8, `${right} of ${told}`); assert.ok(wide / big < 0.45, `${(wide / big).toFixed(2)} wide`);
});
test('people in a town of ours guess more widely, and without anybody near there is no guess', () => {
  let ours = 0, theirs = 0, n = 0; const from = (i, look) => { const { w, t, q, far } = quiet(i); Object.assign(far, { owner: 'blue', x: t.x + 200, y: t.y }); if (!look) for (const id of t.neighbors) w.territory(id).owner = 'red'; put(w, 'blue', look === 'men' ? q : far, guns(8)); put(w, 'red', t, Array(8).fill('regular')); return shell(w, t).text; };
  for (let i = 0; i < 12; i++) { const a = numbers(from(i, 'men')), b = numbers(from(i, 'town')); if (!a || !b) continue; ours += a[1] - a[0]; theirs += b[1] - b[0]; n++; }
  assert.ok(n > 8, `${n}`); assert.ok(theirs > ours * 1.4, `${theirs / n} against ${ours / n}`); assert.match(from(1, null), /Nobody is close enough to see/);
});
test('who can fire, who rests, who has no shells and who is in a fight', () => {
  const { w, t, q, far } = quiet(), g = put(w, 'blue', q, guns(7)), all = g.squads.slice(1), can = () => w.canBombard(t.id, 'blue', true), why = re => { assert.equal(can().ok, false); assert.match(can().reason, re); }; put(w, 'red', t, ['regular', 'regular']);
  all[0].shells = 0; all[1].restUntil = all[2].restUntil = w.time + 3; assert.equal(can().guns.length, 4); assert.equal(can().many, 4); assert.deepEqual(can().idle, { rest: 2, empty: 1, busy: 0 }); assert.equal(w.canBombard(t.id).guns.length, SHELLING.most);
  w.sides.blue.points = 2 * SHELLING.price; assert.equal(can().guns.length, 2); w.sides.blue.points = 10; why(/^Needs 25 more points/); w.sides.blue.points = 2000;
  g.inBattle = true; why(new RegExp(`^The guns are in the fight at ${q.name}$`)); g.inBattle = false; for (const s of all) s.restUntil = w.time + 3; why(/^The guns need 3 hours of rest$/); for (const s of all) s.shells = 0; why(/out of shells/);
  for (const s of all) Object.assign(s, { shells: 3, restUntil: 0 }); Object.assign(far, { owner: 'red', x: q.x + 300, y: q.y }); assert.ok(w.command('blue', { type: 'bombard', territoryId: far.id, all: true }).ok); why(new RegExp(`^The guns are firing at ${far.name}$`));
});
test('the enemy never uses more than three batteries on one town, whatever he asks for', () => {
  const { w, t, q } = quiet(); put(w, 'red', t, guns(9)); put(w, 'blue', q, ['rifle']); assert.equal(w.canBombard(q.id, 'red', true).guns.length, SHELLING.most); assert.ok(w.command('red', { type: 'bombard', territoryId: q.id, all: true }).ok); assert.equal(w.shellings[0].guns, SHELLING.most);
});
test('a town that falls, or guns that are called away, end it with the right words', () => {
  { const { w, t, q } = quiet(); put(w, 'blue', q, guns(2)); put(w, 'red', t, ['regular']); w.command('blue', { type: 'bombard', territoryId: t.id }); wait(w, 1); w.groups = w.groups.filter(g => g.side === 'blue'); t.owner = 'blue'; wait(w, 0.2); const e = ended(w); assert.equal(w.shellings.length, 0); assert.equal(e.text, `The guns have stopped: ${t.name} is ours.`); assert.equal(e.tone, 'good'); }
  { const { w, t, q } = quiet(), g = put(w, 'blue', q, guns(1)); put(w, 'red', t, ['regular']); w.command('blue', { type: 'bombard', territoryId: t.id }); g.inBattle = true; wait(w, 0.15); assert.equal(w.shellings.length, 0); assert.equal(ended(w).text, `The guns stopped before they hit anything at ${t.name}.`); }
});
test('ten engineer teams dig in half an hour, and the radio says so', () => {
  const { w, q } = quiet(); put(w, 'blue', q, Array(10).fill('engineer')); q.works = { level: 0, job: null, seen: 0 }; assert.ok(w.command('blue', { type: 'fortify', territoryId: q.id }).ok); assert.match(w.drainEvents().find(e => e.t === 'works').text, /half an hour\.$/);
});

// ---------- the panels ----------
function desk(world) {
  store.clear(); for (const part of ['guide', 'coach', 'after']) store.set(`lkp.${part}`, 'done'); document.body.replaceChildren(); document.activeElement = document.body; win.listeners = {}; const root = new El('div'), sent = []; document.body.append(root);
  const view = { selected: new Set(), selectedGroups: new Set(), selectedGroup: null, selectedTerritory: null, time: 0 }, state = { mode: 'world', world, battle: null, battles: [], territory: null, view, speed: 1, paused: true, muted: false, volume: 1, clockText: '', started: true, replay: null, forces: null };
  const actions = { ...Object.fromEntries('order focusTerritory focusBattle focusSpot setSpeed togglePause toggleMute newGame continueGame menu'.split(' ').map(n => [n, () => {}])), ...gameActions(state), worldCommand: c => { sent.push(c); return world.command('blue', c); } }, ui = new UI(root, actions), frame = () => { clock += 0.2; ui.update(state); }; frame();
  const card = () => root.querySelector('.territory'), tipOf = el => { ui.tooltip.hide(); ui.tooltip.aim(el, 0); const t = ui.tooltip.el.textContent; ui.tooltip.hide(); return t; };
  return { root, view, frame, sent, card, tipOf, big: () => card().querySelectorAll('.wide-btn').find(b => shown(b) && / batteries/.test(b.textContent)), said: () => root.querySelector('.toasts').textContent };
}
test('all batteries: how many the points allow, what is missing for more, and why the others are silent', () => {
  const { w, t, q } = quiet(), g = put(w, 'blue', q, guns(7)), h = put(w, 'blue', q, ['rifle', 'rockets', 'rockets']); g.squads[1].shells = 0; g.squads[2].restUntil = w.time + 3; const s = desk(w), purse = n => { w.sides.blue.points = n; s.frame(); };
  s.view.selectedTerritory = t.id; purse(900); assert.match(s.big().textContent, /^All 7 batteries245, 2 h$/); assert.match(s.card().textContent, new RegExp(`7 batteries at ${q.name} ready, 1 resting, 1 without shells`)); const tag = s.card().querySelectorAll('.tag').find(e => /9 batteries/.test(e.textContent)); assert.ok(tag, 'rockets count as well'); assert.match(s.tipOf(tag), /7 howitzer batteries and 2 rocket batteries/); void h;
  purse(200); assert.match(s.big().textContent, /^5 of 7 batteries175, 2 h$/); assert.match(s.tipOf(s.big()), /not enough for all 7/); purse(120); assert.match(s.big().textContent, /^All 7 batteries245, 2 h$/); assert.equal(s.big().getAttribute('aria-disabled'), 'true'); s.big().click(); assert.equal(s.sent.length, 0); assert.match(s.said(), /Needs 20 more points for one more battery\./);
  purse(10); s.big().click(); assert.match(s.said(), /Needs 25 more points\./); purse(900); const all = s.big(); s.tipOf(all); all.click(); s.frame(); assert.deepEqual(s.sent, [{ type: 'bombard', territoryId: t.id, all: true }]); assert.equal(s.big(), undefined); assert.doesNotThrow(() => s.tipOf(all), 'a tooltip that comes late'); assert.match(s.card().textContent, new RegExp(`7 batteries at ${q.name} firing, 2 h left`));
});
test('while they dig the panel says who is at it, how long it takes, and what one more would save', () => {
  const { w, q } = quiet(), g = put(w, 'blue', q, ['engineer', 'engineer']); q.works = { level: 0, job: null, seen: 0 }; assert.ok(w.command('blue', { type: 'fortify', territoryId: q.id }).ok); const s = desk(w), line = () => s.card().querySelector('.works-line'); s.view.selectedTerritory = q.id; s.frame();
  assert.match(line().textContent, /Sandbags, 2 h left/); assert.match(s.tipOf(line()), /2 engineer teams at work, 2 h left\. One more makes it 1\.5 h, and up to 10 help/); g.squads = [w.newSquad('blue', 'rifle', g)]; s.frame(); assert.match(line().textContent, /Waiting for engineers/); assert.match(s.tipOf(line()), /The engineers are gone/);
});
test('the list of task forces is quiet about what is in order', () => {
  const { w, q } = quiet(), g = put(w, 'blue', q, ['rifle', 'mg']), s = desk(w), row = () => s.root.querySelector('.groups').querySelectorAll('li')[0]; s.frame(); assert.ok(!shown(row().querySelector('.bar'))); assert.ok(row().textContent.includes(g.name));
  g.squads[0].soldiers.length = 1; s.frame(); assert.ok(shown(row().querySelector('.bar')));
});
test('a note over a town keeps off its harbour and off what stands around it', () => {
  const w = createWorld(4242, { size: 'normal' }); printedNames.length = 0; let n = 0;
  for (const [id, place] of placesOf(w)) {
    const t = w.territory(id), camera = { w: 1280, h: 720, zoom: 0.4, toScreen: (x, y) => ({ x: 640 + (x - t.x) * 0.4, y: 360 + (y - t.y) * 0.4 }) }, s = placeSpot(place, 0.4), box = [640 + s.x - s.w / 2, 360 + s.y - s.h / 2, 640 + s.x + s.w / 2, 360 + s.y + s.h / 2], troops = { x0: 600, x1: 680, y0: 320, y1: 345 }, at = [];
    const ctx = new Proxy({}, { get: (_, k) => (k === 'measureText' ? q => ({ width: q.length * 6 }) : (...q) => { if (k === 'translate') at.push(q); }), set: () => true }); drawNotes(ctx, camera, [{ x: t.x, y: t.y, text: 'Castle: 2 squads, 5 h', age: 2, row: 0 }], [troops], w); const [x, y] = at.at(-1), half = 80;
    for (const b of [box, [troops.x0, troops.y0, troops.x1, troops.y1]]) assert.ok(x + half <= b[0] || x - half >= b[2] || y + 9 <= b[1] || y - 9 >= b[3], `${t.name}: ${[x, y]} on ${b}`); n++;
  }
  assert.ok(n > 5);
});
