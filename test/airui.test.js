// The panels of the air war: the title, the row Missile, the labels, the card of the drone, the Forces screen, the tips. Whether a button really stays
// where it is on a screen of 1280 by 720 is measured in a browser, here it is what makes that so: the same parts in the same order in every state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, shown, writes, El } from './ui.dom.js';
import { gameActions } from './ui.fakes.js';
import { hashSeed } from '../src/core/rng.js';

const { win, store } = installDom();
const { UI } = await import('../src/ui/ui.js');
const { groupWhere } = await import('../src/ui/troops.js');
const { savedText } = await import('../src/ui/format.js');
const { Shelf, SAVE_KEY, pack, summary } = await import('../src/save.js');
const { createWorld } = await import('../src/world/world.js');
const { AIR, isDrone, hasPatriot } = await import('../src/world/air.js');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

let clock = 0; performance.now = () => clock * 1000;
function setup({ air = true, seed = 4711, size = 'small', tips, done = true, world = createWorld(seed, { size, air }) } = {}) {
  store.clear(); if (done) for (const part of ['guide', 'coach', 'after', ...(done === 'all' ? ['air'] : [])]) store.set(`lkp.${part}`, 'done'); document.body.replaceChildren(); document.activeElement = document.body; win.listeners = {};
  const root = new El('div'), calls = []; document.body.append(root); const view = { selected: new Set(), selectedGroup: null, selectedTerritory: null, selectedGroups: new Set(), time: 0 };
  const state = { mode: 'world', world, battle: null, battles: [], territory: null, view, speed: 1, paused: true, muted: false, volume: 1, clockText: 'Day 1  06:00', started: true, forces: null, tips };
  const names = 'focusBattle focusTerritory zoomOut setSpeed togglePause toTitle newGame continueGame setVolume toggleMute'.split(' '), actions = { ...Object.fromEntries(names.map(n => [n, (...a) => { calls.push([n, ...a]); }])), ...gameActions(state), setTips: on => { state.tips = on; }, menu: on => { state.menuOpen = on; }, worldCommand: cmd => { const r = world.command('blue', cmd); calls.push([cmd, r]); return r; } };
  const ui = new UI(root, actions), frame = (n = 1, dt = 0.2) => { for (let i = 0; i < n; i++) { clock += dt; ui.update(state); } }; frame(); const q = sel => root.querySelector(sel);
  return { ui, root, calls, state, view, world, w: world, frame, q, all: sel => root.querySelectorAll(sel).filter(shown), look: t => { view.selectedGroup = null; view.selectedGroups.clear(); view.selectedTerritory = t.id; frame(); return q('.territory'); }, pick: g => { actions.selectGroup(g.id); frame(); return q('.group-card'); }, said: () => { const t = q('.toasts').textContent; ui.clearToasts(); return t; } };
}
const press = el => el.click(), dim = el => el.getAttribute('aria-disabled') === 'true', own = w => w.groups.filter(g => g.side === 'blue'), drone = w => own(w).find(isDrone), pat = w => own(w).find(hasPatriot);
// What can be read: hidden parts left out, and those of the menu that style.css leaves out.
const words = el => (el.attrs && 'hidden' in el.attrs) || /air-only/.test(el.className || '') ? '' : el.childNodes && el.childNodes.length ? el.childNodes.map(words).filter(Boolean).join('|') : el.textContent || '';
const tipOf = (s, el) => { s.root.dispatch('pointerleave'); el.focus(); el.dispatch('focusin'); const t = s.q('.tip'), text = shown(t) ? t.textContent : null; el.dispatch('focusout'); document.activeElement = document.body; return text; };
const field = w => w.held('red').find(t => w.landing(t.id) === 'air') || Object.assign(w.held('red').find(t => !t.capital), { kind: 'airfield' });
const know = (w, t, guns = [], { ago = 0, since = ago ? null : w.time - 3, shut = 0 } = {}) => { w.air.seen.blue[t.id] = { since, at: w.time - ago, guns: guns.map((type, i) => ({ squadId: `x${i}`, type })), closed: shut ? w.time + shut : 0 }; };
const line = s => s.q('.missile').querySelector('.fine').textContent, aim = (s, k) => s.q('.missile').querySelectorAll('.aim')[k === 'guns' ? 0 : 1];

test('with the switch off the panels are word for word what they were', () => {
  // The numbers come from the same lines on the version before this one. Only the menu has a new one: its help was written again, shorter and in two groups.
  const s = setup({ air: false, size: 'normal' }), { w } = s, sum = list => hashSeed(list.join('\n')); w.sides.blue.points = 900;
  assert.equal(sum(w.territories.map(t => words(s.look(t)))), 860200390);
  assert.equal(sum(own(w).map(g => words(s.pick(g)))), 154811271);
  s.view.selectedGroup = null; s.view.selectedGroups.clear(); s.view.selectedTerritory = null; s.frame(); assert.equal(sum([words(s.q('.overview')), words(s.q('.group-list'))]), 2659994781);
  s.ui.actions.forces(true, { fresh: true }); s.frame(); assert.equal(sum([words(s.q('.forces'))]), 2000137670); s.ui.actions.forces(false); s.state.menuOpen = true; s.frame(); assert.equal(sum([words(s.q('.menu'))]), 4233356000);
  assert.ok(/no-air/.test(s.q('.menu').className)); assert.match(css, /\.no-air \.air-only \{ display: none; \}/); assert.ok(!shown(s.q('.coach')));
});
test('the title: off the first time, then remembered, and the save says what it is', () => {
  const s = setup(); s.state.started = false; s.ui.showTitle({ seed: 77 }); const row = s.q('.air-row'), line = () => s.q('.choice-line').textContent, on = () => row.querySelectorAll('button').filter(b => b.getAttribute('aria-checked') === 'true').map(b => b.textContent), go = () => { s.q('form').dispatch('submit'); return s.calls.at(-1); };
  assert.equal(row.childNodes[0].textContent, 'Air war'); assert.deepEqual(on(), ['Off']); assert.deepEqual(go(), ['newGame', 77, 'normal', 'normal', false, false]);
  s.ui.showTitle({ seed: 77 }); press(row.querySelectorAll('button')[1]); assert.deepEqual(on(), ['On']); assert.equal(line(), 'Air war, on. Drones find guns, missiles hit them, Patriots stop both.'); press(row.querySelectorAll('button')[0]); assert.equal(line(), 'Air war, off. No drones, no missiles.'); press(row.querySelectorAll('button')[1]); assert.deepEqual(go(), ['newGame', 77, 'normal', 'normal', true, false]); s.ui.showTitle({ air: true }); assert.deepEqual(on(), ['On']); s.ui.showTitle({}); assert.deepEqual(on(), ['Off']);
  const shelf = new Shelf(() => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} })); assert.equal(shelf.settings().air, false);
  const told = air => savedText(summary(JSON.stringify(pack({ world: createWorld(8102, { air }) })))); assert.match(told(true), /^Day 1, \d+ of 20 towns, normal level, air war, seed 8102\.$/); assert.match(told(false), /normal level, seed 8102\.$/); assert.ok(!('air' in summary(JSON.stringify(createWorld(5)))), 'an old save has no such word');
});
test('the row Missile stands in every town he holds, with the same parts in the same place whatever is known', () => {
  const s = setup(), { w } = s, T = field(w), parts = () => { const card = s.q('.territory'), at = card.childNodes.filter(n => shown(n)).map(n => n.className.replace(/ is-(many|steady)/g, '')); return [at.slice(0, at.findIndex(c => /tags/.test(c)) + 1), s.q('.missile').querySelector('.missile-row').childNodes.map(n => [n.tagName, shown(n)])]; };
  for (const t of w.territories) { s.look(t); assert.equal(shown(s.q('.missile')), t.owner === 'red', t.name); } s.look(T); const first = JSON.stringify(parts()); assert.match(first, /works fires","works missile","tags/, 'right under Bombard');
  const lines = [], state = (text, f) => { f(); s.frame(); assert.equal(JSON.stringify(parts()), first, text); lines.push(line(s)); assert.equal(line(s), text); };
  state('No drone has looked here', () => {}); state('Drone on its way, 1 h', () => { assert.ok(w.command('blue', { type: 'move', groupId: drone(w).id, to: T.id }).ok); });
  state('Drone overhead, finds the guns in 1 h', () => { w.air.seen.blue[T.id] = { since: w.time - 1, at: null, guns: [], closed: 0 }; }); state('2 batteries, seen now', () => know(w, T, ['battery', 'rockets'])); state('1 battery, 1 Patriot, seen 3 h ago', () => know(w, T, ['battery', 'patriot'], { ago: 3 })); state('No guns found, seen now', () => know(w, T));
  state('Missile, 40 min', () => { w.air.missiles.push({ id: 'k1', side: 'blue', from: w.sides.blue.capitalId, to: T.id, aim: 'guns', squadId: null, at: w.time - 1 / 3, eta: w.time + 2 / 3, met: false, shots: [], end: null, endAt: null, seen: false }); });
  state('No guns found, seen now', () => { w.air.missiles = []; T.battleId = 'b-1'; }); state('No guns found, seen now', () => { T.battleId = null; T.works = { level: 1, seen: 1, job: null }; });
  assert.match(css, /\.fires\.is-steady \{ min-height/); assert.match(css, /\.missile-row \{ display: grid; grid-template-columns: [\d.]+rem 1fr 1fr [\d.]+rem;/, 'fixed columns');
});
test('a town we looked at long ago, guns of ours that reach nobody, and the age of a Patriot', () => {
  const s = setup({ size: 'normal' }), { w } = s, T = field(w); w.groups = w.groups.filter(g => g.side === 'red' || !g.squads.some(q => ['battery', 'rockets'].includes(q.type))); s.look(T); const tags = () => s.q('.territory').querySelector('.tags').childNodes.filter(shown).map(n => n.textContent); assert.ok(!tags().includes('No guns'), 'beside "Guns 2" it says the opposite of what it means');
  w.air.seen.blue[T.id] = { since: null, at: null, guns: [], closed: 0, busy: false, stood: {}, last: w.time - 9 }; s.frame(); assert.equal(line(s), 'Seen too long ago, look again'); const home = w.held('blue')[0]; s.look(home); assert.ok(tags().includes('No guns'), 'for a town of ours it is worth knowing');
  const near = w.held('red').find(t => t !== T && Math.hypot(t.x - T.x, t.y - T.y) <= AIR.ring); w.air.fired.blue = { [T.id]: w.time - 5, ...(near ? { [near.id]: w.time - 4.9 } : {}) }; s.look(T); assert.match(tipOf(s, aim(s, 'runway')), new RegExp(`${T.name} \\(5 h ago\\)`));
});
test('in a battle a closed runway is named as the reason why nothing flies', async () => {
  const { supportWhy } = await import('../src/ui/battlePanel.js'), { Battle } = await import('../src/tactical/battle.js'), w = createWorld(4711, { size: 'normal', air: true }); w.ai = {}; w.groups = w.groups.filter(g => !g.squads.some(q => ['battery', 'gunship'].includes(q.type)) || g.side === 'red'); const field = w.held('blue').find(t => w.landing(t.id) === 'air'), t = w.held('blue').find(q => q !== field && !q.capital), mk = (side, types) => { const g = w.newGroup(side, t.id); for (const k of types) g.squads.push(w.newSquad(side, k, g)); return g; };
  w.groups = w.groups.filter(g => g.territoryId !== t.id); mk('blue', ['rifle', 'rifle']); mk('red', ['regular', 'regular']); w.air.closed[field.id] = w.time + 8; w.startBattle(t.id, 'red', t.neighbors[0]); const b = new Battle(w.battleSpec(t.id)); b.command('blue', { type: 'begin' });
  const closed = `The runway at ${field.name} is closed for 8 hours`; for (const kind of ['airstrike', 'recon']) assert.equal(supportWhy(b, kind, w), closed); assert.equal(supportWhy(b, 'airstrike'), 'No airfield of ours to fly from', 'without the world as before'); assert.equal(supportWhy(b, 'gunship', w), 'No helicopters in range', 'there are none, whatever the runway does'); assert.match(supportWhy(b, 'rockets', w), /^No rocket battery/);
  w.air.closed = {}; assert.equal(supportWhy(b, 'airstrike', w), 'No airfield of ours to fly from'); field.owner = 'red'; w.air.closed[field.id] = w.time + 8; assert.equal(supportWhy(b, 'airstrike', w), 'No airfield of ours to fly from', 'his runway is no reason');
});
test('every dim button says why, and a bright one fires', () => {
  const s = setup(), { w } = s, T = field(w), why = (k, text) => { s.frame(); const b = aim(s, k); assert.ok(dim(b), text); const n = s.calls.length; s.ui.clearToasts(); press(b); assert.equal(s.said(), `${text}.`); assert.equal(s.calls.length, n); assert.ok(tipOf(s, b).includes(text), 'and so does its tip'); };
  w.sides.blue.points = 900; s.look(T); why('guns', 'No guns known here. Keep it inside the circle of a drone for two hours'); why('runway', 'Nobody has a clear picture of this runway. Keep it inside the circle of a drone for two hours'); assert.equal(aim(s, 'guns').textContent, 'Guns');
  know(w, T, ['battery', 'patriot']); why('guns', 'The first missile can go in 20 hours'); assert.equal(s.q('.missile').querySelector('.cost').textContent, 'in 20 h', 'the waiting time stands where the price does'); assert.equal(aim(s, 'guns').textContent, 'Guns 2'); assert.equal(aim(s, 'runway').textContent, 'Runway'); w.ticks += 20 * 600;
  w.sides.blue.points = AIR.price - 40; why('guns', 'Needs 40 more points'); w.sides.blue.points = 900; know(w, T, ['battery'], { shut: 5 }); why('runway', 'The runway is closed already'); T.battleId = 'b-1'; why('guns', 'There is fighting here'); T.battleId = null;
  for (const t of w.held('blue')) w.air.ready[t.id] = w.time + 5; why('guns', 'The launch sites are loading, the first is ready in 5 hours'); w.air.ready = {}; const plain = w.held('red').find(t => !w.landing(t.id)); know(w, plain); s.look(plain); why('runway', 'There is no runway here');
  know(w, T, ['battery', 'patriot']); s.look(T); assert.ok(!dim(aim(s, 'guns')) && !dim(aim(s, 'runway'))); assert.match(tipOf(s, aim(s, 'guns')), new RegExp(`Destroys one battery, the dearest one we know of\\. If it has driven off, the missile hits a field\\.The Patriot at ${T.name} covers this town\\. It stops 7 in 10\\.`)); assert.match(tipOf(s, aim(s, 'runway')), /Closes the runway for 8 hours: no planes, no jets, no helicopters, no drones from there\./);
  press(aim(s, 'guns')); assert.deepEqual(s.calls.at(-1)[0], { type: 'strike', territoryId: T.id, aim: 'guns' }); assert.ok(s.calls.at(-1)[1].ok); why('guns', 'A missile is on its way there already'); assert.equal(line(s), 'Missile, 1 h'); press(aim(s, 'runway')); assert.ok(s.calls.at(-1)[1].ok, 'the second launch site'); assert.equal(w.sides.blue.points, 900 - 2 * AIR.price);
});
test('labels: Patriot or none for our towns, red and only when known for his, and a closed runway in amber', () => {
  const s = setup({ size: 'normal' }), { w } = s, tags = () => s.q('.territory').querySelector('.tags').childNodes.filter(shown).map(n => n.textContent), tag = text => s.q('.territory').querySelector('.tags').childNodes.find(n => shown(n) && n.textContent === text), cap = w.territory(w.sides.blue.capitalId);
  s.look(cap); assert.ok(tags().includes('Patriot')); assert.match(tipOf(s, tag('Patriot')), new RegExp(`The Patriot at ${cap.name} covers this town`)); const far = w.held('blue').find(t => Math.hypot(t.x - cap.x, t.y - cap.y) > AIR.ring); s.look(far); assert.ok(/dim/.test(tag('No Patriot').className)); assert.match(tipOf(s, tag('No Patriot')), /within 28 km/);
  const air = w.held('blue').find(t => w.landing(t.id) === 'air'); w.air.closed[air.id] = w.time + 5; s.look(air); assert.ok(/warn/.test(tag('Runway closed, 5 h').className)); assert.ok(!tags().includes('Airfield'), 'one label for one runway'); w.air.closed = {}; s.frame(); assert.ok(tag('Airfield') && !/warn/.test(tag('Airfield').className));
  const foe = w.territory(w.sides.red.capitalId); s.look(foe); assert.ok(w.groupsAt(foe.id, 'red').some(hasPatriot)); assert.ok(!tags().some(t => /Patriot/.test(t)), 'nobody has seen it'); w.air.fired.blue[foe.id] = w.time; s.frame(); assert.ok(/bad/.test(tag('Patriot').className));
  const none = w.territories.find(t => !t.owner); s.look(none); assert.ok(!tags().some(t => /Patriot/.test(t)) && !shown(s.q('.missile')));
  const old = setup({ air: false, world: createWorld(4711, { size: 'normal' }) }); old.look(old.w.held('blue').find(t => old.w.landing(t.id) === 'air')); assert.ok(!/in-air/.test(old.q('.territory').className));
});
test('a drone on the ground holds no town, takes nobody on and is no place to merge into', () => {
  const s = setup({ size: 'normal' }), { w } = s, d = drone(w), t = w.territory(d.territoryId); for (const g of own(w)) if (g !== d && g.territoryId === t.id) g.territoryId = w.sides.blue.capitalId;
  s.look(t); const none = () => s.q('.territory').childNodes.find(n => n.textContent === 'Nobody defends this town.'); assert.ok(shown(none())); assert.match(words(s.q('.stacks')), /Drone 1/); const g = own(w).find(o => !isDrone(o) && !o.move && o.squads.length < 9); g.territoryId = t.id; s.frame(); assert.ok(!shown(none()));
  s.pick(g); assert.ok(!s.all('.move-row').some(r => /Drone 1/.test(r.textContent))); press(s.all('.roster-row')[0]); s.frame(); assert.ok(!s.all('.chip').some(c => /Drone 1/.test(c.textContent)));
  g.squads = g.squads.filter(q => q.type !== 'engineer'); s.look(t); press(s.all('.wide-btn').find(b => /needs engineers/.test(b.textContent))); s.frame(); assert.equal(s.ui.forces.target, g.id, 'the engineers go to the men, not to the drone'); assert.deepEqual(s.ui.forces.picks, ['engineer']);
});
test('the card of the drone: where it is, and one button that never leaves its place', () => {
  const s = setup({ size: 'normal' }), { w } = s, d = drone(w), at = w.territory(d.territoryId), T = w.held('red')[0], card = s.pick(d), read = () => { s.frame(); return words(card).replace(/\|+/g, '|'); }, call = () => card.querySelectorAll('button').filter(shown).find(b => b.textContent === 'Call home');
  assert.match(read(), new RegExp(`Drone 1\\|.*On the ground at ${at.name}\\.\\|Call home`)); assert.doesNotMatch(read(), /Task Force|Add squads|Refill|Train|Split|tank|Full|100%|\/10/); assert.ok(dim(call())); press(call()); assert.match(s.said(), /on the ground already\. Right click a town to send it there/);
  assert.ok(w.command('blue', { type: 'move', groupId: d.id, to: T.id }).ok); w.time = d.post.at - 2 / 3; assert.match(read(), new RegExp(`On its way to ${T.name}, 40 min\\.`)); w.time = d.post.at; assert.match(read(), new RegExp(`Over ${T.name}\\.`)); assert.ok(!dim(call())); assert.equal(groupWhere(w, d, true), `Over ${T.name}`);
  w.air.closed[at.id] = w.time + 5; assert.match(read(), /On the ground, the runway is closed for 5 h\./); w.air.closed = {}; press(call()); assert.deepEqual(s.calls.at(-1), [{ type: 'halt', groupId: d.id }, { ok: true }]); assert.match(read(), /On the ground at/);
  s.pick(pat(w)); assert.match(read(), /Task Force \|.*Add squads.*Refill.*Split.*Patriot/, 'a Patriot has the card of everybody else'); s.view.selectedGroup = null; s.view.selectedGroups.clear(); s.frame(); const row = s.all('.group').find(r => /Drone 1/.test(r.textContent)); assert.doesNotMatch(row.textContent, /10/);
});
test('the Forces screen: two more cards, and a drone is always a task force of its own', () => {
  const s = setup({ size: 'normal' }), { w } = s, f = s.ui.forces, card = n => s.all('.unit-card').find(c => c.querySelector('.unit-name').textContent === n), note = c => c.querySelector('.unit-line').textContent, cap = w.sides.blue.capitalId; w.sides.blue.points = 900; s.ui.actions.forces(true, { siteId: cap }); s.frame();
  assert.match(card('Long range drone').textContent, /110.*Finds columns and guns.*Any town, flies alone/); assert.match(card('Patriot').textContent, /180.*Stops missiles, drones.*Reaches 28 km/); assert.equal(s.all('.unit-card').length, setup({ air: false }).ui.forces.cards.length + 2);
  const again = setup({ size: 'normal' }); Object.assign(s, again); const F = s.ui.forces, C = n => s.all('.unit-card').find(c => c.querySelector('.unit-name').textContent === n), W = s.w, no = (n, text) => { assert.ok(dim(C(n)), n); s.ui.clearToasts(); press(C(n)); assert.equal(s.said(), `${text}.`); }; W.sides.blue.points = 900; const troops = own(W).find(g => !g.move && !isDrone(g) && !hasPatriot(g));
  s.ui.actions.forces(true, { groupId: troops.id }); s.frame(); assert.equal(F.target, troops.id); F.site = W.sides.blue.capitalId; s.frame(); assert.ok(!dim(C('Long range drone')), 'a full or a chosen one is no hindrance'); press(C('Long range drone')); s.frame(); assert.equal(s.said(), '', 'nothing to complain about'); assert.equal(F.target, null); assert.deepEqual(F.picks, ['uav']); assert.equal(s.all('.is-empty').length, 0, 'no room for more');
  no('Rifle team', 'A drone flies alone. Send it first'); no('Long range drone', 'A drone flies alone. Send it first'); press(s.all('.send-btn')[0]); assert.ok(s.calls.at(-1)[1].ok); assert.deepEqual(s.calls.at(-1)[0], { type: 'raise', siteId: W.sides.blue.capitalId, units: ['uav'] });
  s.ui.actions.forces(true, { siteId: W.sides.blue.capitalId }); s.frame(); press(C('Rifle team')); s.frame(); no('Long range drone', 'A drone flies alone. Send the others first'); F.picks = []; s.frame(); no('Long range drone', 'Every airfield and the capital keep one drone in the air. You have 2 already'); assert.equal(C('Long range drone').querySelector('.unit-line').textContent, 'You have 2 already');
  const row = s.all('.force-row').find(r => /Drone 1/.test(r.textContent)); assert.ok(dim(row)); press(row); assert.equal(s.said(), 'A drone flies alone.'); assert.equal(F.target, null); W.groups = W.groups.filter(g => !isDrone(g)); W.transports = []; const port = W.held('blue').find(t => W.landing(t.id) === 'sea'); if (port) { F.site = port.id; s.frame(); no('Long range drone', 'Drones and helicopters need an airfield or the capital'); }
  const air = W.held('blue').find(t => W.landing(t.id) === 'air'); W.air.closed[air.id] = W.time + 5; s.frame(); const site = s.all('.site').find(b => b.textContent.startsWith(air.name)); assert.match(site.textContent, /Runway closed, 5 h/); press(site); assert.match(s.said(), /the runway is closed for 5 hours/);
});
const text = s => (shown(s.q('.coach')) ? s.ui.coach.title.textContent : null);
test('the tips: three steps, each ends by doing it, also for somebody who finished the old ones long ago', () => {
  const s = setup({ size: 'normal', tips: false }), { w } = s; assert.equal(text(s), 'Your long range drone'); assert.equal(s.ui.coach.text.textContent, 'Press V, then right click a town. It circles there and sees every column on the roads around it.'); assert.equal(s.ui.coach.num.textContent, '1 of 3'); const show = () => { press(s.ui.coach.go); s.frame(); return s.view.selectedGroup; }; assert.equal(show(), drone(w).id, 'Show me picks it');
  assert.ok(w.command('blue', { type: 'move', groupId: drone(w).id, to: w.held('red')[0].id }).ok); s.frame(9); assert.equal(text(s), 'Your Patriot'); const other = own(w).find(g => !g.move && !isDrone(g) && !hasPatriot(g)); w.command('blue', { type: 'move', groupId: other.id, to: w.territory(other.territoryId).neighbors[0] }); s.frame(9); assert.equal(text(s), 'Your Patriot', 'another task force is no Patriot'); assert.equal(show(), pat(w).id);
  assert.ok(w.command('blue', { type: 'move', groupId: pat(w).id, to: w.territory(pat(w).territoryId).neighbors[0] }).ok); s.frame(9); assert.equal(text(s), 'Cruise missiles'); const T = field(w); know(w, T, ['battery']); w.ticks += 12000; w.sides.blue.points = 500; assert.ok(w.command('blue', { type: 'strike', territoryId: T.id, aim: 'guns' }).ok); s.frame(9); assert.equal(text(s), null); assert.equal(store.get('lkp.air'), 'done');
  s.ui.coach = null; const kept = store.get('lkp.air'), next = setup({ tips: false, done: 'all' }); assert.equal(kept, 'done'); assert.equal(text(next), null, 'and never again');
});
test('No more tips ends them for good, and in a campaign without an air war they wait', () => {
  const s = setup({ size: 'normal', tips: true, done: false }); assert.equal(text(s), 'Your long range drone', 'before all other tips'); press(s.all('button').find(b => b.textContent === 'No more tips')); s.frame(9); assert.equal(text(s), null, 'and no other tip comes up in its place'); assert.equal(store.get('lkp.air'), 'done'); assert.equal(store.get('lkp.guide'), 'done'); assert.equal(store.get('lkp.coach'), undefined, 'the first battle still has its own');
  const off = setup({ air: false, tips: true, done: false }); assert.equal(text(off), 'Raise troops'); for (const p of ['guide', 'coach', 'after']) off.ui.coach.put(['guide', 'coach', 'after'].indexOf(p), 99); off.ui.coach.part = -1; off.ui.coach.finish(); assert.equal(off.state.tips, false, 'all of the old ones read is all'); off.frame(3); assert.notEqual(store.get('lkp.air'), 'done', 'those of the air war are still to come');
  const menu = setup({ size: 'normal', tips: true, done: false }); menu.state.tips = false; menu.frame(3); assert.equal(text(menu), null, 'switched off by hand is off'); menu.state.tips = true; menu.frame(3); assert.equal(text(menu), 'Your long range drone', 'and switched on is from the start');
});
test('the menu has its line and its key, nothing that stands still is written twice, and no text has a dash', () => {
  const s = setup({ size: 'normal', done: 'all' }), { w } = s; s.state.menuOpen = true; s.frame(); const menu = s.q('.menu'); assert.ok(!/no-air/.test(menu.className)); assert.match(menu.textContent, /In the airA drone finds guns, a missile hits them\. Patriots stop both\./); assert.match(menu.textContent, /VYour drone, on the map/); assert.match(menu.textContent, /normal level, air war, seed 4711/); s.state.menuOpen = false;
  know(w, field(w), ['battery']); for (const f of [() => s.look(field(w)), () => s.pick(drone(w)), () => s.ui.actions.forces(true, { fresh: true })]) { f(); s.frame(2); const n = writes.n; s.frame(5); assert.equal(writes.n, n, 'an unchanged frame writes nothing'); assert.doesNotMatch(words(s.root), /[\u2013\u2014]/); }
});
