// What a critic found while playing: the radio log that stopped following, troops on their way that no list showed, a screen that opened
// where nothing heavy lands, prices nobody paid, and two counts of the same dead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, shown, El } from './ui.dom.js';
import { fakeBattle, gameActions } from './ui.fakes.js';

const { win, store } = installDom();
const { UI } = await import('../src/ui/ui.js');
const { TopBar } = await import('../src/ui/topbar.js');
const { UNIT_TYPES } = await import('../src/data/units.js');
const { createWorld } = await import('../src/world/world.js');
const { pack, openSave } = await import('../src/save.js');
const fmt = await import('../src/ui/format.js');

let clock = 0; performance.now = () => clock * 1000;
const NAMES = 'order cancel go toggleGoCode support begin withdraw delegate select focusSquad focusBattle focusTerritory zoomOut setSpeed togglePause toggleMute newGame continueGame replay openDebrief menu toTitle spectate autoResolve dismissCall'.split(' ');
function setup({ world = createWorld(4711, { size: 'normal' }), points = 900 } = {}) {
  store.clear(); for (const part of ['guide', 'coach', 'after']) store.set(`lkp.${part}`, 'done'); document.body.replaceChildren(); document.activeElement = document.body; win.listeners = {}; world.sides.blue.points = points;
  const root = new El('div'), calls = [], view = { selected: new Set(), hoverContact: null, selectedGroup: null, selectedTerritory: null, selectedGroups: new Set(), time: 0 }; document.body.append(root);
  const state = { mode: 'world', world, battle: null, battles: [], territory: null, view, speed: 1, paused: true, muted: false, volume: 1, clockText: 'Day 1  06:00', started: true, replay: null, forces: null };
  const actions = { ...Object.fromEntries(NAMES.map(n => [n, (...a) => { calls.push([n, ...a]); }])), ...gameActions(state), worldCommand: cmd => { const r = state.world.command('blue', cmd); calls.push(['worldCommand', cmd, r]); return r; } };
  const ui = new UI(root, actions), frame = (dt = 0.2) => { clock += dt; ui.update(state); }; frame();
  return { ui, root, calls, state, view, world, frame, q: sel => root.querySelector(sel), all: sel => root.querySelectorAll(sel).filter(shown), said: () => root.querySelector('.toasts').textContent };
}
const press = el => el.click(), own = w => w.groups.filter(g => g.side === 'blue'), home = w => own(w).find(g => !g.move && g.territoryId === w.sides.blue.capitalId);
const site = (w, how) => w.landingSites('blue').find(t => w.landing(t.id) === how), news = text => ({ text, tone: 'bad', source: 'world', territoryId: null });
const names = s => s.q('.radio-list').querySelectorAll('li').map(e => e.querySelector('.radio-text').textContent), times = s => s.all('.radio-time').map(e => e.textContent);

// ---------- the radio log ----------
// A list that scrolls like a real one: 20 pixels a line, and never past its end.
function scrolls(list, tall) {
  let top = 0; const end = () => Math.max(0, list.childNodes.length * 20 - list.clientHeight); list.clientHeight = tall;
  Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => Math.max(list.childNodes.length * 20, list.clientHeight) }); Object.defineProperty(list, 'scrollTop', { configurable: true, get: () => Math.min(top, end()), set: v => { top = Math.max(0, Math.min(v, end())); } });
  return { atEnd: () => list.scrollTop >= end() - 1, to: v => { list.scrollTop = v; list.dispatch('scroll'); } };
}
test('the radio log follows when its panel shrinks, and stops only when the player goes up', () => {
  const s = setup(), list = s.q('.radio-list'), more = s.q('.radio-more'), view = scrolls(list, 117); let n = 0; const line = () => { s.ui.radio([news(`Line ${++n}.`)]); s.frame(); };
  for (let i = 0; i < 20; i++) line(); assert.ok(view.atEnd());
  list.clientHeight = 97; list.dispatch('scroll'); line(); assert.ok(view.atEnd(), 'twenty pixels less is not the player'); assert.ok(!shown(more));
  list.clientHeight = 117; list.dispatch('scroll'); line(); assert.ok(view.atEnd()); list.dispatch('scroll'); // the event of our own scrolling
  view.to(list.scrollTop - 60); const at = list.scrollTop; line(); line(); assert.equal(list.scrollTop, at, 'he is reading'); assert.equal(more.textContent, '2 new messages'); assert.ok(shown(more));
  list.clientHeight = 97; list.dispatch('scroll'); line(); assert.equal(list.scrollTop, at, 'and stays there when the panel shrinks'); assert.equal(more.textContent, '3 new messages');
  view.to(9999); assert.ok(!shown(more)); line(); assert.ok(view.atEnd(), 'back at the end it follows again'); view.to(list.scrollTop - 40); line(); assert.ok(!view.atEnd(), 'and he can go up a second time'); press(more); assert.ok(view.atEnd());
});
test('the first line of a new campaign has the clock of that campaign', () => {
  const s = setup(); s.state.clockText = 'Day 3  18:09'; s.ui.radio([news('An old story.')]); s.frame(); assert.deepEqual(times(s), ['18:09']);
  s.ui.reset(); s.ui.radio([news('A new one.')]); Object.assign(s.state, { world: createWorld(5, { size: 'small' }), clockText: 'Day 1  06:00' }); s.frame(); assert.deepEqual(times(s), ['06:00']);
});
test('the last thirty lines of the radio come back with the save', () => {
  const s = setup(); for (let i = 1; i <= 40; i++) { s.ui.radio([news(`Line ${i}.`)]); s.frame(); } const text = JSON.stringify(pack({ world: s.world })), kept = openSave(text); assert.equal(kept.world.radio.length, 30);
  s.ui.reset(); s.ui.radio([news('And on it goes.')]); Object.assign(s.state, { world: kept.world, clockText: 'Day 2  07:10' }); s.frame();
  assert.equal(names(s).length, 31); assert.deepEqual([names(s)[0], ...names(s).slice(-2)], ['Line 11.', 'Line 40.', 'And on it goes.']); assert.deepEqual(times(s).slice(-2), ['06:00', '07:10']);
  s.frame(); assert.equal(names(s).length, 31, 'once'); s.ui.reset(); s.state.world = createWorld(5, { size: 'small' }); s.frame(); assert.deepEqual(names(s), [], 'a new campaign begins with an empty log');
  const old = JSON.parse(text); delete old.radio; assert.deepEqual(openSave(JSON.stringify(old)).world.radio, [], 'saves from before have none');
});

// ---------- on the way ----------
test('a task force that has not landed is in the list, with its carrier and the hours, and leads to its town', () => {
  const s = setup(), w = s.world, port = site(w, 'sea'), r = w.command('blue', { type: 'raise', siteId: port.id, units: ['rifle', 'at', 'tank'] }); assert.ok(r.ok, r.reason); s.frame();
  const row = () => s.q('.groups').querySelectorAll('li').find(e => e.textContent.includes(r.name)); assert.match(row().textContent, new RegExp(`${r.name}3/10Ship to ${port.name}, 2 h`)); assert.ok(row().classList.contains('is-coming')); assert.equal(row().querySelectorAll('.is-late').length, 3);
  s.view.selectedGroup = null; press(row().querySelector('.force-tick')); assert.match(s.said(), /is still on its way/); assert.equal(s.view.selectedGroup, null);
  press(row().querySelector('.group')); s.frame(); assert.equal(s.view.selectedTerritory, port.id); assert.match(s.q('.territory').textContent, /3 squads for .*2 h/);
  for (let i = 0; i < 80 && w.transports.length; i++) w.step(1); s.view.selectedTerritory = null; s.frame(); assert.ok(!row().classList.contains('is-coming'), 'the same row, now with a task force in it'); assert.match(row().textContent, new RegExp(`3/10At ${port.name}`)); assert.equal(row().querySelectorAll('.is-late').length, 0);
});
test('squads on their way to a task force stand in its row, faint, with their number and the hours', () => {
  const s = setup(), w = s.world, g = home(w), n = g.squads.length, row = () => s.q('.groups').querySelectorAll('li').find(e => e.textContent.includes(g.name)); s.frame(); assert.ok(!shown(row().querySelector('.group-late')));
  assert.ok(w.command('blue', { type: 'raise', siteId: g.territoryId, units: ['rifle', 'mg'], groupId: g.id }).ok); s.frame();
  assert.equal(row().querySelector('.group-count').textContent, `+2, 30 min${n}/10`); assert.equal(row().querySelectorAll('.is-late').length, 2); assert.equal(row().querySelectorAll('.gap').length, 0, 'no empty places in this list');
});

// ---------- the Forces screen ----------
const starts = (hours, groupTown = null) => { // where the screen opens for a task force, when the places are so many hours away
  const s = setup(), w = s.world, g = home(w), real = w.canRaise.bind(w), sites = Object.fromEntries(['base', 'air', 'sea'].map(how => [how, site(w, how).id])); if (groupTown) g.territoryId = sites[groupTown];
  w.canRaise = (id, ...rest) => { const how = Object.keys(sites).find(k => sites[k] === id); return { ...real(id, ...rest), ok: true, reason: null, hours: how ? hours[how] : 40 }; };
  s.ui.actions.forces(true, { groupId: g.id }); s.frame(); return w.landing(s.ui.forces.site);
};
test('the Forces screen opens where most can land, when that costs about half an hour at most', () => {
  assert.equal(starts({ base: 9, air: 1.8, sea: 2.1 }), 'sea'); assert.equal(starts({ base: 2.2, air: 1.8, sea: 2.1 }), 'base'); assert.equal(starts({ base: 9, air: 1, sea: 2 }), 'air', 'an hour is too long to wait'); assert.equal(starts({ base: 9, air: 1.8, sea: 2.1 }, 'air'), 'sea');
});
test('what a task force can stop is about the squads that stand on the field', () => {
  const s = setup(); s.ui.actions.forces(true, { fresh: true }); s.frame(); const f = s.ui.forces, pick = type => { f.add([type]); return shown(f.stopBox); };
  assert.ok(!pick('gunship')); assert.ok(!pick('battery')); assert.ok(pick('rifle'));
});
test('a refill that is too dear says which part you pay, and what is short', () => {
  const s = setup(), w = s.world, g = home(w); g.squads[0].soldiers.splice(1, 2); const gone = g.squads.findIndex(q => UNIT_TYPES[q.type].kind === 'vehicle'); g.squads.splice(gone, 1); w.sides.blue.points = 45; s.view.selectedGroup = g.id; s.frame();
  const bill = w.refillBill(g.id), price = () => s.q('.group-card').querySelectorAll('button').find(b => b.textContent.startsWith('Refill')), m = /^Refill(\d+) of ([\d,]+)$/.exec(price().textContent); assert.equal(bill.block, null); assert.ok(bill.cost > 45); assert.ok(m, price().textContent); assert.equal(m[2], fmt.num(bill.cost)); assert.ok(price().querySelector('.cost').classList.contains('warn'));
  press(price()); const [, , r] = s.calls.at(-1); assert.ok(r.ok); assert.equal(r.spent, Number(m[1]), 'the price on the button is the price'); assert.equal(s.said(), `Bought for ${r.spent}. ${fmt.plural(r.short, 'point')} short for the rest.`);
  w.sides.blue.points = 4000; for (const t of [...w.transports]) w.transports.splice(w.transports.indexOf(t), 1); g.squads.pop(); s.frame(); assert.equal(price().textContent, `Refill${fmt.num(w.refillBill(g.id).cost)}`); assert.ok(!price().querySelector('.cost').classList.contains('warn'));
});
test('thousands are written one way', () => { assert.deepEqual([fmt.num(3376.4), fmt.num(999), fmt.num(0), fmt.num(1234567), fmt.plural(1005, 'point'), fmt.plural(1, 'point')], ['3,376', '999', '0', '1,234,567', '1,005 points', '1 point']); });

// ---------- where he comes from ----------
test('before a battle every side is named from which a report says he is coming', () => {
  const b = { spec: { territoryId: 'x', attacker: 'red', entry: { red: 'south' } } }, w = { enemyReports: [{ territoryId: 'x', strength: 'medium', age: 2 }] }, line = expected => { const l = fmt.expectedLine(w, b, expected); return `${l.title}. ${l.detail}`; };
  const one = 'Enemy expected from the south. Medium force, says a report 2 hours old. He may also come another way.'; assert.equal(line(), one); assert.equal(line([]), one); assert.equal(line([{ edge: 'south', size: 'medium' }]), one); assert.equal(line([{ edge: 'south', sizes: [] }]), one);
  assert.equal(line([{ edge: 'south', size: 'medium' }, { edge: 'east', size: 'unknown' }]), 'Enemy expected from the south and the east. Medium force from the south, force of unknown size from the east.');
  assert.equal(line([{ edge: 'south', sizes: ['medium', 'light'] }, { edge: 'east', sizes: [] }]), 'Enemy expected from the south and the east. Medium force and light force from the south, force of unknown size from the east.');
  b.spec.attacker = 'blue'; assert.match(line([{ edge: 'south', size: 'medium' }]), /^No enemy seen yet/);
  const s = setup(), f = fakeBattle({ phase: 'deploy' }); f.spec.attacker = 'red'; f.sides.blue.contacts = []; Object.assign(s.state, { mode: 'battle', battle: f, battles: [f], expected: [{ edge: 'north', size: 'heavy' }, { edge: 'east', size: 'light' }] }); s.frame(); s.ui.openDialog('situation'); s.frame(); assert.match(s.q('.situation').textContent, /Enemy expected from the north and the east/);
});

// ---------- the count of the dead ----------
test('gunners left behind are counted once, and the card and the debrief say the same', () => {
  const w = createWorld(4711, { size: 'small' }), t = w.territories.find(q => q.owner === 'blue' && !q.capital && q.neighbors.some(n => w.territory(n).owner !== 'red')), g = own(w)[0]; for (const o of own(w)) if (o !== g) w.groups.splice(w.groups.indexOf(o), 1);
  Object.assign(g, { territoryId: t.id, move: null, next: null, inBattle: true, x: t.x, y: t.y }); g.squads = [w.newSquad('blue', 'rifle', g), w.newSquad('blue', 'battery', g)]; const crew = g.squads[1].soldiers.length, rifles = JSON.parse(JSON.stringify(g.squads[0]));
  w.battles.push({ id: 'b9', territoryId: t.id, attacker: 'red', groupIds: { blue: [g.id], red: [] }, entry: { blue: 'west', red: 'east' }, supportPoints: { blue: 0, red: 0 }, supply: {}, hour: 6 }); t.battleId = 'b9'; w.rng.chance = () => true;
  rifles.soldiers[1].status = 'dead'; rifles.soldiers[2].status = 'dead'; rifles.soldiers[2].captured = true; rifles.soldiers[3].status = 'wounded';
  const { change } = w.applyResult({ territoryId: t.id, winner: 'red', survivors: { blue: [rifles], red: [] }, lost: { blue: [], red: [] } }), l = change.losses; assert.deepEqual([l.men, l.crew, l.captured, l.wounded, l.guns], [2 + crew, crew, 1, 1, 1]);
  const men = n => Array.from({ length: n }, () => ({})), text = fmt.lossText({ killed: men(1), wounded: men(1), missing: men(1), vehicles: 0 }, l); assert.equal(text, `${1 + crew} killed, ${crew} of them gunners, 1 wounded, 1 captured`);
  const s = setup(), call = { kind: 'done', id: t.id, name: t.name, won: false, ours: l.men, theirs: 3, wounded: 1, aircraft: 0 }; Object.assign(s.state, { calls: [call], waiting: [{ territoryId: t.id, name: t.name, winner: 'red', change }] }); s.frame();
  assert.match(s.q('.callout').textContent, new RegExp(`^${t.name} is lostWe lost ${2 + crew} men, ${crew} of them gunners, and have 1 wounded\\. They lost 3 men\\.`)); const tab = s.all('.is-done')[0]; tab.focus(); tab.dispatch('focusin'); assert.match(s.q('.tip').textContent, new RegExp(`${1 + crew} killed, ${crew} of them gunners, 1 wounded, 1 captured`));
});
test('the card says held after a defence, ours after an attack, and failed when it was never ours', () => {
  const title = (won, ownerBefore) => { const s = setup(); Object.assign(s.state, { calls: [{ kind: 'done', id: 't', name: 'Belmere', won, ours: 1, theirs: 2, wounded: 0 }], waiting: ownerBefore === undefined ? [] : [{ territoryId: 't', name: 'Belmere', winner: won ? 'blue' : 'red', change: { ownerBefore, losses: { men: 1 } } }] }); s.frame(); return s.q('.callout-text').childNodes[0].textContent; };
  assert.deepEqual([title(true, 'blue'), title(true, 'red'), title(false, 'blue'), title(false, 'red'), title(true), title(false)], ['Belmere held', 'Belmere is ours', 'Belmere is lost', 'Attack on Belmere failed', 'Belmere is ours', 'Belmere is lost']);
});
test('somebody who came in wounded is no new loss when he goes down again', () => {
  const b = fakeBattle().finish(), r = b.fakeResult, q = b.squads.find(o => o.side === 'blue'), s = b.soldiers.find(m => m.squadId === q.id); s.state = 'down'; const before = fmt.losses(b, r).wounded.length;
  q.roster = JSON.parse(JSON.stringify(q.roster)); q.roster.soldiers.find(m => m.id === s.rosterId).status = 'wounded'; assert.equal(fmt.losses(b, r).wounded.length, before - 1);
});
test('several task forces that wait for the same thing are one sentence in the debrief', () => {
  const s = setup(), w = s.world, b = fakeBattle().finish(), list = own(w).filter(g => g.squads[0].soldiers.length > 1).slice(0, 3); assert.equal(list.length, 3); for (const g of list) { g.squads[0].soldiers.pop(); g.retreating = true; } b.fakeResult.survivors.blue = list.flatMap(g => g.squads);
  const change = { name: 'Karford', held: false, ownerBefore: 'blue', losses: { men: 4, crew: 4, guns: 1 } }, text = () => s.q('.replace-row').textContent, short = list.map(g => g.name.replace('Task Force ', '')); s.ui.showDebrief({ battle: b, result: b.fakeResult, change }, () => {});
  assert.ok(text().includes(`${short[0]}, ${short[1]} and ${short[2]} can refill as soon as they have fallen back.`), text()); assert.equal(text().match(/can refill/g).length, 1); assert.match(s.q('.debrief').textContent, /7 killed, 4 of them gunners, 1 wounded/);
  s.ui.debrief.close(); list[1].retreating = list[2].retreating = false; list[1].squads = list[2].squads = []; s.ui.showDebrief({ battle: b, result: b.fakeResult, change }, () => {}); assert.ok(text().includes(`${list[0].name} can refill as soon as it has fallen back.`), text());
});

// ---------- names ----------
test('a hurt squad says in a few letters how many are fit', () => {
  const s = setup(), g = home(s.world), sq = g.squads.find(q => q.soldiers.length === 5); assert.ok(sq); sq.soldiers.pop(); sq.soldiers[1].status = sq.soldiers[2].status = 'wounded'; s.view.selectedGroup = g.id; s.frame();
  assert.ok(s.all('.roster-type').some(e => e.textContent === '2 of 5 fit'), s.all('.roster-type').map(e => e.textContent).join());
});
test('the Forces screen shows what a task force is made of in its row, and thousands have a comma everywhere', () => {
  const s = setup(); s.ui.actions.forces(true, { fresh: true }); s.frame(); const strips = s.ui.forces.list.querySelectorAll('.strip'); assert.ok(strips.length >= 3, `${strips.length} rows`); for (const e of strips) assert.ok(e.childNodes.length >= 3, 'an empty strip');
  assert.equal(fmt.num(3376), '3,376'); const w = createWorld(3, { size: 'small' }), g = home(w); w.sides.blue.points = 0; const want = Array(9).fill('tank'), r = w.command('blue', { type: 'raise', siteId: w.sides.blue.capitalId, units: want }); assert.match(r.reason, /Needs \d,\d{3} more points/);
});
