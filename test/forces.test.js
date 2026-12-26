// The Forces screen: what is on it, that every button says why it does nothing, and that the real world accepts what it sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, shown, writes, El } from './ui.dom.js';
import { gameActions, hidden } from './ui.fakes.js';

const { win, store } = installDom();
const { UI } = await import('../src/ui/ui.js');
const { PACKAGES } = await import('../src/ui/forces.js');
const { STOPS, groupWhere, chosenIds, selectGroup } = await import('../src/ui/troops.js');
const { UNIT_TYPES } = await import('../src/data/units.js');
const { createWorld, World } = await import('../src/world/world.js');

let clock = 0; performance.now = () => clock * 1000;
function setup({ size = 'normal', seed = 4711, points = 900, world = createWorld(seed, { size }) } = {}) {
  store.clear(); for (const part of ['guide', 'coach', 'after']) store.set(`lkp.${part}`, 'done'); document.body.replaceChildren(); document.activeElement = document.body; win.listeners = {};
  const root = new El('div'), calls = [], view = { selected: new Set(), selectedGroup: null, selectedTerritory: null, selectedGroups: new Set(), time: 0 }; document.body.append(root); world.sides.blue.points = points;
  const state = { mode: 'world', world, battle: null, battles: [], territory: null, view, speed: 1, paused: true, muted: false, volume: 1, clockText: 'Day 1  06:00', started: true, forces: null };
  const names = 'focusBattle focusTerritory zoomOut setSpeed togglePause menu'.split(' '), actions = { ...Object.fromEntries(names.map(n => [n, (...a) => { calls.push([n, ...a]); }])), ...gameActions(state), worldCommand: cmd => { const r = world.command('blue', cmd); calls.push([cmd, r]); return r; } };
  const ui = new UI(root, actions), frame = (dt = 0.2) => { clock += dt; ui.update(state); }; frame();
  const f = ui.forces, all = sel => f.el.querySelectorAll(sel).filter(shown), named = (sel, text) => all(sel).find(e => e.textContent.includes(text)), picked = () => all('.is-pick').map(e => e.querySelector('.place-name').textContent);
  return { ui, f, root, calls, actions, state, view, frame, world, all, named, picked, open: opts => { actions.forces(true, opts); frame(); }, said: () => root.querySelector('.toasts').textContent, foot: () => f.el.querySelector('footer').textContent, last: () => calls.at(-1) };
}
const press = el => el.click(), off = el => el.getAttribute('aria-disabled') === 'true';
const key = code => win.dispatch('keydown', { key: code, code, target: document.body, stopImmediatePropagation() {} });
const own = w => w.groups.filter(g => g.side === 'blue'), home = w => own(w).find(g => !g.move && g.territoryId === w.sides.blue.capitalId);
const siteOf = (w, how) => w.landingSites('blue').find(t => w.landing(t.id) === how);
const hours = (w, n) => { const e = []; for (let i = 0; i < n * 20; i++) { w.step(1); e.push(...w.drainEvents()); } return e; };

test('a new task force: pick, take out, send, and it really comes', () => {
  const s = setup(), w = s.world; assert.ok(!s.f.isOpen); s.open(); assert.ok(s.f.isOpen); assert.equal(s.f.site, w.sides.blue.capitalId, 'the capital, unless something else was asked for');
  assert.equal(s.all('.unit-card').length, Object.values(UNIT_TYPES).filter(d => d.sides.includes('blue') && !d.airWar).length); assert.ok(off(s.named('button', 'Send for them'))); press(s.named('button', 'Send for them')); assert.match(s.said(), /Pick the units first/); assert.equal(s.calls.length, 0);
  for (const n of ['Rifle team', 'Missile team', 'Battle tank']) press(s.named('.unit-card', n)); assert.deepEqual(s.picked(), ['Rifle team', 'Missile team', 'Main battle tank']); press(s.all('.is-pick')[1]); assert.deepEqual(s.picked(), ['Rifle team', 'Main battle tank']);
  const cost = ['rifle', 'tank'].reduce((n, u) => n + w.recruitCost(s.f.site, u), 0); assert.match(s.foot(), new RegExp(`^Gathers at \\w+\\. Ready in 30 min\\.${cost}of 900 points`)); assert.equal(w.sides.blue.points, 900, 'nothing is paid yet');
  const n = own(w).length; press(s.named('button', 'Send for them')); assert.deepEqual(s.last()[0], { type: 'raise', siteId: w.sides.blue.capitalId, units: ['rifle', 'tank'] }); assert.ok(s.last()[1].ok); assert.equal(w.sides.blue.points, 900 - cost); s.frame(); assert.ok(s.f.isOpen, 'it stays open for the next one'); assert.match(s.foot(), /^Sent\. Gathers at \w+, 30 min\./); assert.equal(s.root.querySelectorAll('.toast').length, 1, 'only the old one, nothing new lies over the cards'); assert.deepEqual(s.picked(), []); s.f.close(); s.frame();
  hours(w, 1); const g = own(w).at(-1); assert.equal(own(w).length, n + 1); assert.deepEqual(g.squads.map(q => q.type), ['rifle', 'tank']);
});
test('one after the other without closing: each task force gets its own squads, and is paid once', () => {
  const s = setup(), w = s.world, send = () => press(s.named('button', 'Send for them')), sent = () => s.calls.filter(c => c[0].type === 'raise'); const [a, b] = own(w).filter(g => !g.move && g.squads.length < 10); assert.ok(a && b); s.open({ groupId: a.id });
  press(s.named('.unit-card', 'Rifle team')); send(); s.frame(); assert.ok(s.f.isOpen); assert.equal(s.f.target, a.id, 'he stays with it'); assert.equal(s.said(), '', 'it worked, so no reason why not'); assert.match(s.foot(), /^Sent\. /); assert.equal(s.all('.place').filter(e => e.classList.contains('is-coming')).length, 1, 'and sees who is on the way');
  send(); assert.equal(sent().length, 1, 'a second press sends nothing'); press(s.f.rows.rows.get(b.id).btn); assert.doesNotMatch(s.foot(), /Sent/); press(s.named('.unit-card', 'Sniper')); send(); s.frame(); assert.deepEqual(sent().map(c => [c[0].groupId, c[0].units.join(), c[1].ok]), [[a.id, 'rifle', true], [b.id, 'sniper', true]]);
  press(s.f.fresh); press(s.named('.unit-card', 'Assault')); send(); s.frame(); const id = sent().at(-1)[1].newGroupId; assert.equal(s.f.target, id, 'the new one is chosen, so you can add to it'); press(s.named('.unit-card', 'Rifle team')); send(); s.frame(); assert.equal(sent().at(-1)[0].groupId, id); assert.ok(sent().at(-1)[1].ok);
  assert.equal(w.sides.blue.points, 900 - sent().reduce((n, c) => n + c[1].cost, 0)); assert.ok(s.f.isOpen);
});
test('Reset takes out what was picked and nothing else', () => {
  const s = setup(), w = s.world, g = home(w), reset = () => s.named('button', 'Reset'); s.open({ groupId: g.id }); assert.ok(off(reset())); press(reset()); assert.match(s.said(), /Nothing to reset/); press(s.named('.unit-card', 'Rifle team')); press(s.named('button', 'Send for them')); s.frame();
  const points = w.sides.blue.points, site = s.f.site; press(s.named('.unit-card', 'Sniper')); press(s.named('.unit-card', 'Assault')); assert.ok(!off(reset())); s.ui.clearToasts(); press(reset()); s.frame(); assert.equal(s.said(), '', 'no reason why it is dim now'); assert.deepEqual(s.picked(), []); assert.ok(off(reset()) && s.f.isOpen); assert.deepEqual([s.f.target, s.f.site, w.sides.blue.points], [g.id, site, points]); assert.equal(w.transports.length, 1, 'who is on the way still comes'); assert.ok(off(s.named('button', 'Send for them')));
});
test('squads for a task force that is far away come from the nearest place, by road to it', () => {
  const s = setup(), w = s.world, g = own(w).find(q => !q.move && q.squads.length < 10 && !w.landing(q.territoryId)) || own(w).find(q => !q.move && q.territoryId !== w.sides.blue.capitalId); s.open({ groupId: g.id });
  const quick = w.landingSites('blue').map(t => w.canRaise(t.id, ['rifle'], g.id)).filter(r => r.ok).sort((a, b) => a.hours - b.hours)[0].hours; assert.ok(Math.abs(w.canRaise(s.f.site, ['rifle'], g.id).hours - quick) < 1e-9);
  assert.equal(s.all('.place').length, g.squads.length + (10 - g.squads.length)); press(s.named('.unit-card', 'Rifle team')); press(s.named('button', 'Send for them')); assert.deepEqual(s.last()[0], { type: 'raise', siteId: s.f.site, units: ['rifle'], groupId: g.id }); assert.ok(s.last()[1].ok, s.last()[1].reason);
  s.open({ groupId: g.id }); assert.equal(s.all('.is-coming').filter(e => e.classList.contains('place')).length, 1, 'who is on the way has a place already');
});
test('what cannot land is dim, says why, and says it again when you press it', () => {
  const s = setup(), w = s.world, air = siteOf(w, 'air'), sea = siteOf(w, 'sea'); assert.ok(air && sea); s.open({ siteId: air.id }); assert.equal(s.f.site, air.id);
  const dim = () => s.all('.unit-card').filter(off).map(e => e.querySelector('.unit-name').textContent); assert.deepEqual(dim(), ['Armoured car', 'IFV', 'Battle tank', 'Supply trucks', 'Air defence', 'Command vehicle', 'Howitzer battery', 'Rocket battery']); assert.match(s.named('.unit-card', 'Battle tank').textContent, /Too heavy to fly in/);
  press(s.named('.unit-card', 'Battle tank')); assert.match(s.said(), /Too heavy to fly in\. Use a port or the capital\./); assert.deepEqual(s.picked(), []); press(s.named('.pack', 'Fire support')); assert.deepEqual(s.picked(), []);
  press(s.named('.site', sea.name)); assert.deepEqual(dim(), ['Attack helicopters']); press(s.named('.unit-card', 'Battle tank')); press(s.named('.site', air.name)); assert.match(s.all('.is-pick')[0].textContent, /Cannot land here/); assert.match(s.foot(), /Too heavy to fly in/); press(s.named('button', 'Send for them')); assert.equal(s.calls.length, 0);
});
test('an empty purse: planning is free, sending is not', () => {
  const s = setup({ points: 7 }); s.open(); press(s.named('.unit-card', 'Rifle team')); assert.deepEqual(s.picked(), ['Rifle team']); assert.match(s.foot(), /60of 7 pointsResetSend for themNeeds 53 more points\./); press(s.named('button', 'Send for them')); assert.match(s.said(), /Needs 53 more points/); assert.equal(s.calls.length, 0);
  s.world.sides.blue.points = 80; s.frame(); assert.ok(!off(s.named('button', 'Send for them')));
});
test('ready-made packages, and ten squads is the end of it', () => {
  const s = setup(); s.open(); for (const p of PACKAGES) { assert.ok(s.world.canRaise(s.f.site, p.units).reason === null || /^Needs/.test(s.world.canRaise(s.f.site, p.units).reason), p.name); assert.ok(p.units.length <= 4); }
  for (let i = 0; i < 3; i++) press(s.named('.pack', 'Infantry platoon')); assert.equal(s.picked().length, 9); press(s.named('.pack', 'Tank hunters')); assert.equal(s.picked().length, 9); assert.match(s.said(), /There is room for 1 more/); press(s.named('.unit-card', 'Sniper')); assert.equal(s.picked().length, 10); assert.ok(s.all('.unit-card').every(off)); press(s.named('.unit-card', 'Sniper')); assert.match(s.said(), /ten squads at most/); assert.match(s.f.el.querySelector('.forces-right').textContent, /10 of 10/);
});
test('nothing can land: the screen says so, and what is wrong with every place', () => {
  const s = setup(), w = s.world; for (const t of w.held('blue')) if (w.landing(t.id)) t.supplied = false; w.territory(w.sides.blue.capitalId).battleId = 'b1'; s.open(); assert.equal(s.f.site, null); assert.match(s.f.el.textContent, /Nothing can land right now\. You need the capital/); assert.ok(s.all('.site').length > 1 && s.all('.site').every(off));
  assert.match(s.named('.site', w.territory(w.sides.blue.capitalId).name).textContent, /There is fighting here/); assert.match(s.all('.site').map(e => e.textContent).join(), /Cut off from supply/); press(s.named('.unit-card', 'Rifle team')); assert.match(s.said(), /Nothing can land right now/); press(s.all('.site')[0]); assert.equal(s.calls.length, 0);
  for (const t of w.held('blue')) t.supplied = true; w.territory(w.sides.blue.capitalId).battleId = null; s.frame(); assert.ok(s.f.site, 'open again as soon as something works');
});
test('a town where nothing lands leads to the nearest one that does', () => {
  const s = setup(), w = s.world, t = w.held('blue').find(q => !w.landing(q.id)); s.open({ siteId: t.id }); const near = w.landingSites('blue').sort((a, b) => w.route('blue', a.id, t.id).hours - w.route('blue', b.id, t.id).hours)[0]; assert.equal(s.f.site, near.id); assert.match(s.f.el.textContent, new RegExp(`Nothing lands at ${t.name}\\. ${near.name} is the nearest place`));
});
test('your task forces on the left: refill, train and choose without leaving the screen', () => {
  const s = setup(), w = s.world, g = home(w); g.squads[0].soldiers.pop(); g.squads.pop(); for (const q of g.squads) for (const m of q.soldiers) m.xp = 0.1; s.open(); const row = () => s.f.rows.rows.get(g.id).el, price = t => row().querySelectorAll('.price').filter(shown).find(b => b.textContent.startsWith(t));
  assert.match(row().textContent, new RegExp(`^${g.name.replace('Task Force ', '')}${g.squads.length}/10At `)); press(price('Refill')); assert.deepEqual(s.last()[0], { type: 'refill', groupId: g.id }); assert.ok(s.last()[1].ok); s.frame(); press(price('Train')); assert.deepEqual(s.last()[0], { type: 'train', groupId: g.id }); s.frame(); assert.match(price('Training').textContent, /^Training$/);
  press(row().querySelector('.force-row')); assert.equal(s.f.target, g.id); assert.ok(row().classList.contains('is-chosen')); assert.match(s.f.el.querySelector('.forces-right').textContent, new RegExp(g.name)); press(s.f.el.querySelector('.toggle')); assert.deepEqual(s.last()[0], { type: 'auto', groupId: g.id, on: true });
  const done = own(w).find(q => q !== g && !q.move); for (const q of done.squads) for (const m of q.soldiers) m.xp = 0.9; s.frame(); assert.equal(s.f.rows.rows.get(done.id).el.querySelectorAll('.price').filter(shown).length, 0, 'nothing to do, no buttons');
});
test('kits on every row: filled, outlined, dim, and one press buys', () => {
  const s = setup(), w = s.world, g = home(w); s.open({ groupId: g.id }); const line = s.all('.place')[0], q = g.squads[0], sq = line.querySelectorAll('.kit-sq').filter(shown); assert.ok(sq.length >= 3 && !sq.some(off)); press(sq[0]); assert.equal(s.last()[0].squadId, q.id); assert.ok(s.last()[1].ok); s.frame(); assert.ok(sq[0].classList.contains('has')); w.sides.blue.points = 0; s.frame(); assert.ok(sq.slice(1).every(off)); press(sq[1]); assert.match(s.said(), /Needs \d+ more points/);
});
test('what it can and cannot stop', () => {
  const s = setup(), marks = () => s.all('.stops').flatMap(e => e.querySelectorAll('.tag')).map(e => !e.classList.contains('dim')); s.open({ fresh: true }); press(s.named('.unit-card', 'Howitzer')); assert.deepEqual(marks(), [], 'guns never stand on the field'); press(s.named('.unit-card', 'Rifle team')); assert.deepEqual(marks(), [true, false, false]); press(s.named('.unit-card', 'IFV')); assert.deepEqual(marks(), [true, false, false], 'its gun does not get through a tank'); press(s.named('.unit-card', 'Missile')); press(s.named('.unit-card', 'Air defence')); assert.deepEqual(marks(), [true, true, true]); assert.equal(STOPS.length, 3);
});
test('a task force that is still coming can be added to, by the same name', () => {
  const s = setup(), w = s.world; w.command('blue', { type: 'raise', siteId: siteOf(w, 'sea').id, units: ['rifle'] }); const name = w.transports[0].newGroup.name, id = w.transports[0].newGroup.id; s.open(); const row = s.f.rows.rows.get(id); assert.ok(row, 'it is in the list'); assert.match(row.el.textContent, /Ship to \w+, 2 h/); press(row.btn); assert.match(s.f.el.querySelector('.forces-right').textContent, new RegExp(name));
  press(s.named('.unit-card', 'Assault')); press(s.named('button', 'Send for them')); assert.equal(s.last()[0].groupId, id); assert.ok(s.last()[1].ok, s.last()[1].reason); hours(w, 5); assert.equal(own(w).filter(g => g.name === name).length, 1); assert.equal(own(w).find(g => g.name === name).squads.length, 2);
});
test('what lies ready stays until you come back, unless you ask for something else', () => {
  const s = setup(), w = s.world, g = home(w); s.open(); press(s.named('.unit-card', 'Rifle team')); press(s.named('.unit-card', 'Sniper')); s.f.close(); s.frame(); assert.ok(!s.f.isOpen); s.open(); assert.deepEqual(s.picked(), ['Rifle team', 'Sniper pair']); s.f.close(); s.frame(); s.open({ groupId: g.id }); assert.deepEqual(s.picked(), []); assert.equal(s.f.target, g.id);
  press(s.named('.unit-card', 'Rifle team')); s.f.close(); s.frame(); s.state.world = createWorld(12); s.view.selectedGroup = null; s.open(); assert.deepEqual(s.f.picks, [], 'another campaign'); assert.equal(s.f.target, null);
});
test('more on the way than there is room for breaks nothing', () => {
  const s = setup(), w = s.world, g = home(w); assert.ok(w.command('blue', { type: 'raise', siteId: w.sides.blue.capitalId, units: ['rifle', 'rifle'], groupId: g.id }).ok); while (g.squads.length < 10) g.squads.push(w.newSquad('blue', 'rifle', g)); s.open(); press(s.named('.unit-card', 'Rifle team')); s.f.choose(g.id); assert.deepEqual(s.picked(), []); assert.match(s.f.el.textContent, /is full, with ten squads\. Choose another one/); s.f.choose(null); press(s.named('.unit-card', 'Rifle team')); assert.equal(s.picked().length, 1);
});
test('keys and clicks: Enter sends, Backspace takes out, a click beside it closes', () => {
  const s = setup(); s.open(); press(s.named('.unit-card', 'Rifle team')); press(s.named('.unit-card', 'Sniper')); assert.ok(s.f.key('Backspace', document.body)); assert.deepEqual(s.picked(), ['Rifle team']); assert.ok(!s.f.key('KeyQ', document.body), 'other keys are for the game'); assert.ok(!s.f.key('Enter', s.all('button')[0]), 'a button has its own Enter'); assert.ok(s.f.key('Enter', document.body)); assert.equal(s.last()[0].type, 'raise');
  s.frame(); s.open(); s.f.card.dispatch('pointerdown'); s.f.el.click(); s.frame(); assert.ok(s.f.isOpen, 'a drag that began on the card'); s.f.el.dispatch('pointerdown'); s.f.el.click(); s.frame(); assert.ok(!s.f.isOpen); assert.ok(key);
});
test('every button that opens it asks for the right thing', () => {
  const s = setup(), w = s.world, g = home(w), byText = (el, t) => el.querySelectorAll('button').filter(shown).find(b => b.textContent.trim() === t); press(byText(s.ui.overview.el, 'Raise troops')); s.frame(); assert.ok(s.f.isOpen); s.f.close(); s.frame(); press(byText(s.ui.groups.el, 'New')); s.frame(); assert.equal(s.f.target, null); s.f.close(); s.frame();
  s.view.selectedGroup = g.id; s.frame(); press(byText(s.ui.group.el, 'Add squads')); s.frame(); assert.equal(s.f.target, g.id); s.f.close(); s.frame(); const port = siteOf(w, 'sea'); s.view.selectedGroup = null; s.view.selectedTerritory = port.id; s.frame(); press(byText(s.ui.territory.el, 'Raise troops')); s.frame(); assert.deepEqual([s.f.target, s.f.site], [null, port.id]);
});
test('no sum, no list and no reason ever looks at the enemy', () => {
  const w = createWorld(4711); for (const g of w.groups) if (g.side === 'red') for (const k of Object.keys(g)) if (!['side', 'territoryId', 'move', 'name'].includes(k)) hidden(g, k, `red group.${k}`);
  const s = setup({ world: w }); s.open(); for (const g of own(w)) { s.f.choose(g.id); s.frame(); } press(s.named('.unit-card', 'Rifle team'));
});
test('an open screen that does not change writes nothing, on every size of map', () => {
  for (const size of ['small', 'normal', 'large']) { const s = setup({ size, seed: 77 }); s.open({ groupId: home(s.world).id }); press(s.named('.unit-card', 'Rifle team')); s.frame(); s.frame(); writes.n = 0; for (let i = 0; i < 30; i++) s.frame(1 / 30); assert.equal(writes.n, 0, size); assert.ok(!/NaN|undefined|null/.test(s.f.el.textContent), size); }
});
test('long names, full task forces and old names from a save', () => {
  const s = setup(), w = s.world, g = home(w); g.name = 'Task Force Westminster Bridge'; while (g.squads.length < 10) g.squads.push(w.newSquad('blue', 'cmdv', g)); g.squads[0].name = 'Viper 2'; g.plan = g.squads.map(q => q.type); s.open({ groupId: g.id }); assert.equal(s.all('.squad-tag')[0].textContent, 'Viper 2'); assert.ok(s.all('.unit-card').every(off)); press(s.named('.unit-card', 'Rifle')); assert.match(s.said(), /Westminster Bridge is full, with ten squads/); assert.ok(own(w).includes(g));
  const again = World.fromJSON(JSON.parse(JSON.stringify(w.toJSON()))); s.state.world = again; s.frame(); assert.ok(s.f.isOpen); assert.ok(chosenIds({ selectedGroup: 'a', selectedGroups: new Set(['b']) }).size === 2); const view = { selectedGroup: 'a' }; selectGroup({ actions: {} }, view, { id: 'b', territoryId: 't' }, true); assert.deepEqual([...chosenIds(view)], ['a', 'b']); assert.equal(typeof groupWhere(again, own(again)[0], true), 'string');
});
