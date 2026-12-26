// Second round: levels, the war clock, threats, the menu, one clock in the radio log, group kits, what a battle changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, shown, El } from './ui.dom.js';
import { fakeBattle, gameActions } from './ui.fakes.js';

const { win, store } = installDom();
const { UI } = await import('../src/ui/ui.js');
const { UNIT_TYPES, ORDERS, SUPPORT, KITS } = await import('../src/data/units.js');
const { SUPPORT_KEYS } = await import('../src/ui/keys.js');
const { changeLines } = await import('../src/ui/debrief.js');
const fmt = await import('../src/ui/format.js');
const { createWorld: anyWorld, LEVELS, SIZES } = await import('../src/world/world.js');
const createWorld = (seed, o) => anyWorld(seed, { size: 'small', ...o });

let clock = 0; performance.now = () => clock * 1000;
const NAMES = 'order cancel go toggleGoCode support begin withdraw delegate select focusSquad focusBattle focusTerritory zoomOut setSpeed togglePause toggleMute newGame undoNewGame continueGame replay openDebrief menu toTitle setVolume setTips setEdgePan'.split(' ');
function setup({ real = false, coach = 'done', ...over } = {}) {
  store.clear(); for (const part of ['guide', 'coach', 'after']) store.set(`lkp.${part}`, coach); document.body.replaceChildren(); document.activeElement = document.body; win.listeners = {};
  const root = new El('div'), calls = [], world = over.world || createWorld(4711); document.body.append(root);
  const actions = Object.fromEntries(NAMES.map(n => [n, (...a) => { calls.push([n, ...a]); }]));
  actions.worldCommand = cmd => { calls.push(['worldCommand', cmd]); return real ? world.command('blue', cmd) : { ok: true }; };
  const view = { selected: new Set(), hoverSquad: null, hoverContact: null, armed: null, armedSupport: null, goCode: false, selectedGroup: null, selectedTerritory: null, planning: false, time: 0, dpr: 1 };
  const state = { mode: 'world', world, battle: null, battles: [], territory: null, view, speed: 1, paused: false, muted: false, volume: 1, clockText: 'Day 1  06:20', started: true, replay: null, timeLimit: 900, forces: null };
  Object.assign(actions, gameActions(state)); const ui = new UI(root, actions), frame = (dt = 0.2) => { clock += dt; ui.update(state); };
  return { ui, root, calls, state, view, frame, world, last: n => calls.filter(c => c[0] === n).pop(), q: sel => root.querySelector(sel) };
}
function inBattle(opts, over) { const s = setup(over), b = fakeBattle(opts); Object.assign(s.state, { mode: 'battle', battle: b, battles: [b], territory: { id: b.spec.territoryId, name: b.spec.name } }); return { ...s, b }; }
const press = el => el.click();
const byText = (root, text) => root.querySelectorAll('button').filter(shown).find(b => b.textContent.trim() === text);
const label = (root, text) => root.querySelectorAll('button').filter(shown).find(b => (b.getAttribute('aria-label') || '').startsWith(text));
const tipOf = (s, el) => { s.root.dispatch('pointerleave'); el.focus(); el.dispatch('focusin'); const t = s.q('.tip'), text = shown(t) ? t.textContent : null; el.dispatch('focusout'); document.activeElement = document.body; return text; };
const ownList = w => w.groups.filter(g => g.side === 'blue');
const homeGroup = w => w.groups.find(g => g.side === 'blue' && !g.move && !g.inBattle && g.territoryId === w.sides.blue.capitalId);

// ---------- title and end ----------
test('the title offers three levels in honest terms, with normal chosen', () => {
  const s = setup(); s.state.started = false; s.ui.showTitle({ canContinue: false, seed: 77 }); const el = s.q('.title'), on = () => el.querySelector('.choice').querySelectorAll('button').filter(b => b.getAttribute('aria-checked') === 'true').map(b => b.textContent);
  s.ui.title.turn('campaign'); const line = () => el.querySelector('.choice-line').textContent; assert.deepEqual([LEVELS.normal.groups, LEVELS.hard.groups], [5, 6]);
  assert.deepEqual(on(), ['Normal']); assert.equal(line(), 'Level, normal. Five enemy groups for every three of yours.'); press(byText(el, 'Hard')); assert.deepEqual(on(), ['Hard']); assert.match(line(), /^Level, hard\. Six enemy groups for every three of yours\./);
  el.querySelector('form').dispatch('submit'); assert.deepEqual(s.last('newGame'), ['newGame', 77, 'hard', 'normal', false, false]);
  s.ui.showTitle({ level: 'easy' }); assert.deepEqual(on(), ['Easy']); s.ui.showTitle({ level: 'no such thing' }); assert.deepEqual(on(), ['Normal']);
});
test('next to the level stands the size of the map, in as few words', () => {
  const s = setup(); s.state.started = false; s.ui.showTitle({ canContinue: false, seed: 77 }); const el = s.q('.title'), box = el.querySelectorAll('.choice')[1], on = () => box.querySelectorAll('button').filter(b => b.getAttribute('aria-checked') === 'true').map(b => b.textContent); assert.equal(box.getAttribute('aria-label'), 'Map');
  assert.deepEqual(box.querySelectorAll('button').map(b => b.textContent), Object.values(SIZES).map(z => z.name)); assert.deepEqual(on(), ['Normal']); s.ui.title.turn('campaign'); press(byText(box, 'Large')); assert.deepEqual(on(), ['Large']); assert.equal(el.querySelector('.choice-line').textContent, `Map, large. ${SIZES.large.towns} towns, ${SIZES.large.need} to win. Two hours or more.`);
  el.querySelector('form').dispatch('submit'); assert.deepEqual(s.last('newGame'), ['newGame', 77, 'normal', 'large', false, false]); s.ui.showTitle({ size: 'small' }); assert.deepEqual(on(), ['Small']);
});
test('the title says what is saved, and a replaced campaign can come back', () => {
  const s = setup(), saved = { day: 6, held: 9, towns: 20, level: 'normal', seed: 8102, battles: ['Kelvik', 'Dunberg'] }; s.ui.showTitle({ canContinue: true, seed: 5, saved, previous: { day: 1, held: 1, level: 'easy', seed: 77, battles: [] } });
  const cont = s.ui.title.cont.el; assert.equal(cont.textContent.replace(/\u00a0/g, ' '), 'ContinueDay 6, 9 of 20 towns, normal level, 2 battles'); s.ui.title.turn('campaign'); assert.match(s.q('.undo').textContent, /Replaced: day 1, 1 town, easy level, seed 77\./);
  press(byText(s.root, 'Bring it back')); assert.ok(s.last('undoNewGame')); s.ui.showTitle({ canContinue: false, seed: 5 }); assert.ok(!shown(cont)); s.ui.title.turn('campaign'); assert.ok(!shown(s.q('.undo'))); s.ui.showTitle({ canContinue: true, seed: 5 }); assert.ok(shown(cont), 'an old game loop that sends no summary');
});
test('the end screen names the level', () => { const s = setup({ world: createWorld(9, { level: 'hard' }) }); s.frame(); s.ui.showEnd({ winner: 'red', reason: 'capital', world: s.world }); assert.match(s.q('.end').textContent, /LevelHardMapSmall/); });

// ---------- how the war stands ----------
test('the campaign panel counts both sides', () => {
  const s = setup(); s.state.standing = { blue: 5, red: 8, free: 1, need: 11, hours: 6, countdown: null }; s.frame(); assert.match(s.q('.overview').textContent, /You 51 openEnemy 8Whoever holds 11 towns for 6 hours, or takes the other capital, wins/);
  const [ours, theirs, goal, foe] = s.q('.held').querySelectorAll('i').map(i => i._props); assert.deepEqual([ours.width, theirs.width, goal.left, foe.left], ['36%', '57%', '79%', '21%']);
});
test('the clock that ends the war hangs over the map, and is in the situation of a battle', () => {
  const s = inBattle(), el = s.q('.war-clock'), standing = { blue: 2, red: 11, free: 1, need: 11, hours: 6, countdown: null }; s.state.standing = standing; s.frame(); assert.ok(!shown(el));
  standing.countdown = { side: 'red', left: 4.3, paused: false }; s.ui.openDialog('situation'); s.frame(); assert.ok(!shown(el), 'the field stays free'); assert.match(s.q('.situation').textContent, /The enemy holds 11 towns\. The war is lost in 4 h 20 min/); for (const mode of ['region', 'world']) { s.state.mode = mode; s.state.battle = null; s.frame(); assert.ok(shown(el), mode); assert.equal(el.textContent, 'The enemy holds 11 townsThe war is lost in 4 h 20 min, unless you take one back.'); }
  standing.countdown.paused = true; s.frame(); assert.match(el.textContent, /The clock waits/); Object.assign(standing, { blue: 12, countdown: { side: 'blue', left: 0.51, paused: false } }); s.frame(); assert.match(el.textContent, /We hold 12 towns.*in 35 min/); assert.ok(el.classList.contains('is-ours')); s.state.ended = true; s.frame(); assert.ok(!shown(el));
  assert.deepEqual([6, 5.99, 1, 0.1, 0].map(fmt.hoursText), ['6 h', '6 h', '1 h', '10 min', '0 min']);
});
test('a town the enemy walks into gets a tab, the capital first, and it leads to the map', () => {
  const s = inBattle(), [a, b] = s.world.held('blue').filter(t => !t.capital), cap = s.world.held('blue').find(t => t.capital); s.state.threats = [{ territoryId: a.id, name: a.name, capital: false, progress: 0.7 }, { territoryId: cap.id, name: cap.name, capital: true, progress: 0.2 }]; s.frame();
  const tabs = s.root.querySelectorAll('.is-threat'); assert.deepEqual(tabs.map(t => t.textContent.includes(cap.name)), [true, false]); assert.match(tipOf(s, tabs[0]), /20% taken, and nobody is defending it\..*This is your capital/); s.view.selectedGroup = 'g1';
  press(tabs[0]); assert.ok(s.last('zoomOut')); assert.equal(s.view.selectedTerritory, cap.id); assert.equal(s.view.selectedGroup, null); s.state.threats = []; s.frame(); assert.equal(s.root.querySelectorAll('.is-threat').length, 0); assert.ok(b);
});
test('the territory card tells about the enemy in our streets, not about his other towns', () => {
  const s = setup(), t = s.world.held('blue')[0], n = s.world.territories.find(q => !q.owner); s.state.threats = []; t.capture = { side: 'red', progress: 0.4 }; n.capture = { side: 'red', progress: 0.4 };
  s.view.selectedTerritory = t.id; s.frame(); assert.match(s.q('.territory').textContent, /Yours, being taken: 40%/); s.view.selectedTerritory = n.id; s.frame(); assert.doesNotMatch(s.q('.territory').textContent, /taken/);
});
test('a battle that waits for a plan counts down in its tab, unless you are there', () => {
  const s = setup(), b = fakeBattle({ phase: 'deploy', name: 'Harholt', territoryId: 'x2' }); s.state.battles = [b]; s.state.planLeft = { x2: 31.2 }; s.frame(); const tab = s.q('.tab'), left = s.q('.tab-left');
  assert.match(tab.textContent, /Harholt0:32/); assert.equal(tab.getAttribute('data-look'), 'plan'); assert.match(tab.getAttribute('aria-label'), /waits for your plan/); assert.ok(!left.classList.contains('warn')); assert.match(tipOf(s, tab), /In 0:32 your lieutenant starts without you/); s.state.planLeft = { x2: 9 }; s.frame(); assert.ok(left.classList.contains('warn')); s.state.mode = 'battle'; s.state.battle = b; s.frame(); assert.equal(s.q('.tab'), null, 'you are there');
  Object.assign(s.state, { mode: 'world', battle: null, planLeft: {} }); s.frame(); const again = s.q('.tab'); assert.match(again.textContent, /Harholt$/, 'nobody counts while a card asks'); assert.ok(!shown(s.q('.tab-left'))); assert.doesNotMatch(tipOf(s, again), /starts without you/);
  b.phase = 'live'; s.state.calls = [{ kind: 'running', id: 'x2', name: 'Harholt', time: 3, done: 0.1, hits: 0 }]; s.frame(); assert.match(tipOf(s, again), /fights this one out/); assert.equal(again.getAttribute('data-look'), 'led');
  s.state.calls = []; s.frame(); assert.equal(again.getAttribute('data-look'), 'fight'); b.sides.blue.delegated = true; s.frame(); assert.equal(again.getAttribute('data-look'), 'led');
});
test('the card says who is waiting for whom', () => {
  const s = setup(), ask = { kind: 'ask', id: 'x2', name: 'Harholt', attacking: true, squads: 1, guns: 0, works: '', enemy: 'light', left: null, stopped: true }, text = () => s.q('.callout').querySelector('p').textContent; s.state.calls = [ask]; s.frame();
  assert.match(text(), /^1 squad of ours, against a force reported as light\. No guns in range\. The clock waits for you\.$/); ask.stopped = false; s.frame(); assert.match(text(), /Your squads wait for you\.$/); ask.left = 31.2; s.frame(); assert.match(text(), /Your lieutenant starts in 0:31\.$/);
  s.state.calls = [{ kind: 'done', id: 'x2', name: 'Harholt', won: false, ours: 1, theirs: 4, wounded: 2 }]; s.frame(); assert.match(text(), /We lost 1 man and have 2 wounded\. They lost 4 men\./);
});
test('Escape closes the cheats before anything else', () => {
  const s = setup(); let stopped = 0; s.frame(); press(byText(s.root, 'Cheats')); s.frame(); assert.ok(shown(s.q('.cheats'))); win.dispatch('keydown', { key: 'Escape', code: 'Escape', target: document.body, stopImmediatePropagation() { stopped++; } }); assert.ok(!shown(s.q('.cheats'))); assert.equal(stopped, 1);
});

// ---------- groups ----------
test('a kit for the whole task force, with its price and the reason when it cannot', () => {
  const s = setup({ real: true }), w = s.world, g = homeGroup(w), foot = g.squads.filter(q => UNIT_TYPES[q.type].kind === 'infantry').length; w.sides.blue.points = 1000; s.view.selectedGroup = g.id; s.frame();
  const all = s.q('.group-card').querySelector('.force-tools').querySelector('.kit-row'), square = key => all.querySelectorAll('.kit-sq').find(k => (k.getAttribute('aria-label') || '').startsWith(KITS[key].name)), plates = square('plates'); assert.match(tipOf(s, plates), new RegExp(`${foot * KITS.plates.cost} points for ${foot} squads\\. Click to buy`));
  press(plates); s.frame(); assert.deepEqual(s.last('worldCommand')[1], { type: 'kit', groupId: g.id, kit: 'plates' }); assert.equal(1000 - w.sides.blue.points, foot * KITS.plates.cost); assert.ok(plates.classList.contains('has')); assert.match(tipOf(s, plates), /Every squad that can use it has it/);
  w.sides.blue.points = 1; s.frame(); const n = s.calls.length; assert.match(tipOf(s, square('radios')), /Needs \d+ more points/); press(square('radios')); assert.equal(s.calls.length, n); assert.match(s.q('.toasts').textContent, /Needs \d+ more points/);
});
test('refill shows the bill, the wounded included, and the rows say what is wrong', () => {
  const s = setup({ real: true }), w = s.world, g = homeGroup(w); w.sides.blue.points = 600; s.view.selectedGroup = g.id; g.squads[0].soldiers.pop(); g.squads[1].soldiers[0].status = g.squads[1].soldiers[1].status = 'wounded'; s.frame(); const b = s.q('.group-card').querySelectorAll('.price').find(e => e.textContent.startsWith('Refill'));
  assert.match(tipOf(s, b), new RegExp(`1 new man and 2 wounded treated, for ${w.refillBill(g.id).cost} points`)); const row = s.root.querySelectorAll('.roster-type'); assert.deepEqual([row[0].textContent, row[1].textContent], ['1 missing', '2 wounded']); assert.ok(UNIT_TYPES[g.squads[2].type].name.startsWith(row[2].textContent));
  press(b); s.frame(); assert.equal(b.getAttribute('aria-disabled'), 'true'); assert.match(tipOf(s, b), /already being treated/);
});
test('several task forces chosen: the list stays, names them, and can stop the waiting', () => {
  const s = setup({ real: true }), w = s.world, mine = w.groups.filter(g => g.side === 'blue' && !g.move); s.view.selectedGroups = new Set(); s.frame(); const rows = () => s.root.querySelectorAll('.group'), ticks = () => s.root.querySelectorAll('.force-tick'), row = g => ownList(w).indexOf(g), head = () => s.q('.several');
  assert.ok(!shown(head())); press(ticks()[row(mine[0])]); assert.ok(shown(s.q('.group-list')) && !shown(s.q('.group-card')), 'one chosen by its square leaves the list open'); assert.match(head().textContent, /1 task force chosen/); s.frame(); rows()[row(mine[1])].click({ shiftKey: true }); s.frame();
  assert.deepEqual([...s.view.selectedGroups], [mine[0].id, mine[1].id]); assert.match(head().textContent, /2 task forces chosen.*Right click a town/); assert.equal(s.root.querySelectorAll('.is-chosen').filter(e => shown(e) && e.querySelector('.group')).length, 2);
  const to = w.territories.filter(t => t.owner !== 'blue' && !t.battleId).map(t => ({ t, a: w.route('blue', mine[0].territoryId, t.id).hours, b: w.route('blue', mine[1].territoryId, t.id).hours })).sort((x, y) => Math.abs(y.a - y.b) - Math.abs(x.a - x.b))[0].t; assert.ok(w.command('blue', { type: 'move', groupIds: mine.slice(0, 2).map(g => g.id), to: to.id }).ok); s.frame();
  const late = mine.slice(0, 2).find(g => g.move.wait); assert.ok(late, 'one of them is quicker and waits'); assert.match(head().textContent, new RegExp(`Together at ${to.name} in`)); press(byText(s.root, 'Do not wait')); const cmd = s.last('worldCommand')[1]; assert.deepEqual(cmd, { type: 'move', groupId: late.id, to: to.id, together: false }); assert.ok(late.alone); s.frame(); assert.equal(byText(s.root, 'Do not wait'), undefined);
  press(byText(s.root, 'Let go')); assert.equal(s.view.selectedGroups.size, 0); assert.ok(!shown(head())); rows()[row(mine[0])].click(); s.frame(); assert.ok(shown(s.q('.group-card')), 'a plain click opens the card');
});
test('the card of a waiting task force says for whom, and lets it go ahead', () => {
  const s = setup({ real: true }), w = s.world, mine = w.groups.filter(g => g.side === 'blue' && !g.move), to = w.territories.filter(t => t.owner !== 'blue' && !t.battleId).map(t => ({ t, a: w.route('blue', mine[0].territoryId, t.id).hours, b: w.route('blue', mine[1].territoryId, t.id).hours })).sort((x, y) => Math.abs(y.a - y.b) - Math.abs(x.a - x.b))[0].t;
  assert.ok(w.command('blue', { type: 'move', groupIds: mine.slice(0, 2).map(g => g.id), to: to.id }).ok); const late = mine.slice(0, 2).find(g => g.move.wait), other = mine.slice(0, 2).find(g => g !== late), name = other.name.replace('Task Force ', ''); s.view.selectedGroup = late.id; s.frame(); const card = s.q('.group-card');
  assert.match(card.textContent, /2 together in [\d.]+ h/); assert.match(card.textContent, new RegExp(`(Waits at \\w+ for ${name}, |Will wait at \\w+ for ${name})`)); press(byText(card, 'Do not wait')); s.frame(); assert.equal(late.move.wait, undefined); assert.ok(!shown(card.querySelector('.joint')));
});

// ---------- battle ----------
test('a fire order that found no shot says so', () => {
  const s = inBattle(), sq = s.b.squads[0]; sq.queue = []; sq.waiting = false; sq.active = true; sq.status = { key: 'ready', text: 'No clear shot. Defending, facing north-east' }; const line = fmt.squadLine(sq); assert.equal(line.text, 'No clear shot. Defending, facing north-east'); assert.equal(line.tone, 'warn');
});
test('first orders before the battle: the bar says so, and which places lie further forward', () => {
  const s = inBattle({ phase: 'deploy' }), text = () => s.q('.deploybar').querySelector('p').textContent; const mill = s.b.objectives.find(o => /mill/.test(o.name)); s.b.sides.blue.zone = { x: 0, y: 0, w: 60, h: 192, spots: [{ x: mill.x, y: mill.y, r: 20 }] }; s.frame(); assert.match(text(), /You can man the mill too\./); s.b.sides.blue.zone.spots.push({ x: 90, y: 40, r: 7, works: true }); s.frame(); assert.match(text(), /You can man the mill and your field works too\./); s.b.sides.blue.zone.spots = []; s.frame(); assert.doesNotMatch(text(), /You can man/);
  s.view.armed = 'move'; s.frame(0.01); assert.match(text(), /^Move: click where/); assert.ok(!shown(s.q('.order-hint'))); s.view.armed = null; s.frame(0.01); assert.match(text(), /^Right click inside your zone/);
  s.b.spec.attacker = 'blue'; s.frame(); assert.match(text(), /^Right click inside your zone to place squads\. Opening fire: Z or C\.$/); s.b.sides.blue.planned = [{ kind: 'artillery', x: 1, y: 1 }]; s.frame(); assert.equal(text(), 'Opening fire: 1 battery. Click a cross to take it back.');
  assert.ok(shown(s.q('.deploybar')) && s.q('.sel').hasAttribute('hidden')); // style.css keeps its room, so Begin stays where it is
});
test('before the first contact the panel says where he should come from', () => {
  const s = inBattle({ phase: 'deploy' }), w = s.world; s.b.sides.blue.contacts = []; s.b.spec.attacker = 'red'; w.reports.blue = [{ id: 'r1', groupId: 'g9', territoryId: 'y', to: 'x1', strength: 'medium', age: 2 }]; s.frame(); s.ui.openDialog('situation'); s.frame(); const line = () => s.q('.contact-line').textContent;
  assert.match(line(), /Enemy expected from the eastMedium force, says a report 2 hours old/); w.reports.blue = []; s.frame(); assert.match(line(), /from the eastNobody knows how many/); s.b.spec.attacker = 'blue'; s.frame(); assert.match(line(), /No enemy seen yet/);
});
test('one clock at a time in the radio log', () => {
  const s = inBattle(), other = fakeBattle({ name: 'Harholt', territoryId: 'x2' }); other.time = 700; s.state.battles.push(other); s.b.time = 65; s.frame(); const times = () => s.root.querySelectorAll('.radio-time').map(t => t.textContent);
  s.ui.radio([{ side: 'blue', squadId: 's2', text: 'two men down', tone: 'bad', time: 64, territoryId: 'x1', source: 'battle' }, { text: 'Sten is ours.', tone: 'good', territoryId: 't4', source: 'world' }, { side: 'blue', squadId: 's1', text: 'we cannot hold', tone: 'bad', time: 699, territoryId: 'x2', place: 'Harholt', source: 'remote' }]); s.frame();
  assert.deepEqual(times(), ['1:04', '1:05', '1:05']); assert.match(s.q('.radio-list').textContent, /CommandSten is ours/); Object.assign(s.state, { mode: 'world', battle: null }); s.frame(); assert.deepEqual(times(), ['06:20', '06:20', '06:20']); Object.assign(s.state, { mode: 'battle', battle: other }); s.frame(); assert.deepEqual(times(), ['11:40', '11:40', '11:39']);
  s.state.battle = fakeBattle({ name: 'Altdorf', territoryId: 'x3' }); s.frame(); assert.deepEqual(times(), ['', '', ''], 'older than this battle');
});
test('no tooltip for something that appeared under a mouse at rest', async () => {
  const s = inBattle(), key = label(s.root, 'Smoke screen') || (s.frame(), label(s.root, 'Smoke screen')), tip = s.q('.tip'), wait = ms => new Promise(r => setTimeout(r, ms)); win.dispatch('pointermove', { target: s.root, clientX: 300, clientY: 400 });
  key.dispatch('pointerover', { clientX: 300, clientY: 400 }); await wait(450); assert.ok(!shown(tip)); win.dispatch('pointermove', { target: key, clientX: 302, clientY: 400 }); await wait(450); assert.ok(shown(tip)); s.root.dispatch('pointerleave');
  key.dispatch('pointerover', { clientX: 310, clientY: 400 }); await wait(450); assert.ok(shown(tip), 'coming in from outside counts as moving');
});

// ---------- a steady hand ----------
test('a panel does not move under a mouse button that is down', () => {
  const s = setup(), t = s.world.territories.find(q => q.owner === 'blue'); s.view.selectedTerritory = t.id; s.frame(); const rows = () => s.q('.reports').childNodes.length, send = byText(s.root, 'Raise troops'); assert.equal(rows(), 0); assert.ok(send);
  send.dispatch('pointerdown'); s.world.reports.blue.push({ id: 'r9', groupId: null, territoryId: t.id, x: t.x, y: t.y, strength: 'light', age: 0, power: 1, to: null, clear: true }); s.frame(0.2); assert.equal(rows(), 0, 'the new report waits');
  win.dispatch('pointerup'); s.frame(0.2); assert.equal(rows(), 1); send.dispatch('pointerdown'); s.world.reports.blue.length = 0; s.frame(0.4); s.frame(0.4); assert.equal(rows(), 0, 'but not for as long as somebody leans on it'); win.dispatch('pointerup');
});

// ---------- debrief ----------
const change = { territoryId: 'x1', name: 'Karford', winner: 'red', held: false, ownerBefore: 'blue', ownerAfter: 'red', income: { before: 21, after: 18 }, retreats: [{ groupId: 'g1', name: 'Task Force Castle', to: 'Margrad' }, { groupId: 'g2', name: 'Task Force Arrow', to: null }], veterans: [{ squad: 'Viper 2', name: 'Lena Vogel', rank: 2 }], teams: [{ squad: 'Viper 2', level: 'elite' }], losses: { men: 4, wounded: 3, squads: 1, vehicles: 0 }, replaceCost: 80 };
test('what a battle changed, in plain sentences', () => {
  assert.deepEqual(changeLines(change), ['Karford is theirs now.', 'Income goes from 21 to 18 points an hour.', 'Task Force Castle falls back to Margrad.', 'Task Force Arrow is lost.', '1 squad will not come back.', 'Viper 2 is an elite squad now.', '1 man was promoted.']);
  const gone = (squads, guns) => changeLines({ name: 'K', losses: { squads, guns } }).slice(1); assert.deepEqual([gone(1, 1), gone(3, 2)], [['We left a battery behind.'], ['1 squad will not come back.', 'We left 2 batteries behind.']]);
  assert.deepEqual(changeLines({ name: 'K', losses: { squads: 1, guns: 0, aircraft: 1 } }).slice(1), ['Our attack helicopters were shot down.']); const first = c => changeLines({ name: 'K', ...c })[0]; assert.deepEqual([first({ held: true, ownerBefore: 'blue' }), first({ held: true, ownerBefore: null }), first({ held: false, ownerBefore: 'red' })], ['K is still ours.', 'K is ours now.', 'K is still theirs.']);
  const away = changeLines({ name: 'K', retreats: [{ name: 'Task Force Castle', to: 'M' }, { name: 'Task Force Arrow', to: 'M' }, { name: 'Task Force Summit', to: null }] }).slice(1); assert.deepEqual(away, ['Castle and Arrow fall back to M.', 'Task Force Summit is lost.']);
  const many = changeLines({ name: 'K', promoted: 9, teams: ['V 1', 'V 2', 'V 3', 'V 4'].map(squad => ({ squad, level: 'veteran' })).concat([{ squad: 'A 1', level: 'elite' }, { squad: 'A 2', level: 'elite' }]) }).slice(1); assert.deepEqual(many, ['4 squads are veteran now.', 'A 1 and A 2 are elite now.', '9 men were promoted.']);
});
test('the debrief refills the task forces that fought, and says why one has to wait', () => {
  const s = inBattle(), w = createWorld(4711), b = s.b, g = homeGroup(w); s.state.world = w; w.sides.blue.points = 900; s.ui.actions.worldCommand = cmd => w.command('blue', cmd); g.squads[0].soldiers.pop(); b.finish(); b.fakeResult.survivors.blue = g.squads; s.frame();
  const open = () => s.ui.showDebrief({ battle: b, result: b.fakeResult, moments: [{ time: 9, title: 'First contact', detail: 'x', x: 1, y: 1, kind: 'contact' }], territory: { name: 'Karford' }, change }, () => {}), { cost } = w.refillBill(g.id); open();
  assert.match(s.q('.changes').textContent, /Karford is theirs now/); assert.match(s.q('.moments').textContent, /First report/); assert.match(s.q('.replace-row').textContent, new RegExp(`1 new man, for ${cost} points\\. You have 900 points`)); press(byText(s.q('.replace-row'), 'Refill')); assert.equal(w.sides.blue.points, 900 - cost); assert.match(s.q('.replace-row').textContent, new RegExp(`Done, for ${cost} points`)); assert.equal(byText(s.q('.replace-row'), 'Refill'), undefined);
  s.ui.debrief.close(); g.squads.pop(); open(); assert.match(s.q('.replace-row').textContent, /1 new squad, for \d+ points, there in/, 'a lost squad is part of it'); s.ui.debrief.close(); g.retreating = true; open(); assert.match(s.q('.replace-row').textContent, new RegExp(`${g.name} can refill as soon as it has fallen back`)); assert.equal(byText(s.q('.replace-row'), 'Refill'), undefined);
  s.ui.debrief.close(); s.ui.showDebrief({ battle: b, result: b.fakeResult }, () => {}); assert.ok(!shown(s.q('.changes')) && !shown(s.q('.replace-row')), 'without a change it stays as it was');
});
test('Escape and Enter close the debrief, and nobody else hears that key', () => {
  const s = inBattle(), b = s.b.finish(); s.frame(); let closed = 0, stopped = 0; const open = () => s.ui.showDebrief({ battle: b, result: b.fakeResult }, () => closed++), key = (code, target = document.body) => win.dispatch('keydown', { key: code, code, target, stopImmediatePropagation() { stopped++; } });
  open(); key('Escape'); assert.deepEqual([closed, stopped], [1, 1]); open(); key('Enter'); assert.equal(closed, 2); open(); key('Enter', byText(s.root, 'Continue')); assert.equal(closed, 2, 'the button has it'); key('KeyQ'); assert.equal(closed, 2); assert.equal(stopped, 2);
});

// ---------- menu, sound, tips ----------
test('the menu: everything in it does what it says', () => {
  const s = setup(); s.frame(); const el = s.q('.menu'), toggleOf = t => el.querySelectorAll('.toggle').find(b => b.textContent === t); assert.ok(!shown(el)); press(label(s.root, 'Menu')); assert.deepEqual(s.last('menu'), ['menu', true]); s.state.menuOpen = true; s.state.level = 'hard'; s.frame(); assert.ok(shown(el)); assert.match(el.textContent, /Day 1, 5 of 14 towns, hard level, seed 4711/); assert.equal(s.q('.hud').getAttribute('inert'), '');
  assert.ok(shown(el.querySelector('.guide'))); press(byText(el, 'Keys')); assert.ok(!shown(el.querySelector('.guide'))); const keys = el.querySelectorAll('kbd').map(k => k.textContent); for (const k of [...Object.values(ORDERS).map(o => o.key), ...Object.keys(SUPPORT).map(k => SUPPORT_KEYS[k])]) assert.ok(keys.includes(k), k);
  press(byText(el, '25')); assert.deepEqual(s.last('setVolume'), ['setVolume', 0.25]); assert.equal(s.last('toggleMute'), undefined); s.state.muted = true; s.frame(); assert.equal(byText(el, '0').getAttribute('aria-checked'), 'true'); press(byText(el, '75')); assert.ok(s.last('toggleMute'), 'turning it up also ends the silence');
  press(toggleOf('Tips')); assert.deepEqual(s.last('setTips'), ['setTips', false]); s.state.tips = false; s.frame(); assert.equal(toggleOf('Tips').getAttribute('aria-checked'), 'false'); press(toggleOf('Tips')); assert.deepEqual(s.last('setTips'), ['setTips', true]);
  press(toggleOf('Move map at screen edge')); assert.deepEqual(s.last('setEdgePan'), ['setEdgePan', true]); assert.equal(store.get('lkp.edge'), '1'); s.ui.showTitle({}); assert.ok(s.root.querySelectorAll('input').find(i => i.id === 'edge').checked, 'the title has the same setting'); s.ui.title.close(); s.frame();
  const n = s.calls.length; win.dispatch('keydown', { key: 'n', code: 'KeyN' }); assert.equal(s.calls.length, n, 'the keys behind it are quiet'); press(byText(el, 'Save and quit to title')); assert.ok(s.last('toTitle')); press(byText(el, 'Resume')); assert.deepEqual(s.last('menu'), ['menu', false]); s.state.menuOpen = false; s.frame(); assert.ok(!shown(el)); assert.equal(s.q('.hud').getAttribute('inert'), null);
});
test('volume nought and muted look the same, and the sound button ends both', () => {
  const s = setup(); s.state.volume = 0; s.frame(); press(label(s.root, 'Sound on')); assert.deepEqual(s.last('setVolume'), ['setVolume', 0.5]); assert.equal(s.last('toggleMute'), undefined); s.state.volume = 0.5; s.frame(); win.dispatch('keydown', { key: 'n', code: 'KeyN' }); assert.ok(s.last('toggleMute'));
});
test('the pencil step ends with a fire order of your own, and losses bring one more step on the map', () => {
  const s = inBattle({}, { coach: '' }), el = s.q('.coach'), many = (n = 10) => { for (let i = 0; i < n; i++) s.frame(); }; s.ui.coach.at = [4, 2, 0]; many(); assert.match(el.textContent, /Pale figures3 of 6/); s.b.log.push({ side: 'blue', by: 'ai', cmd: { type: 'order', order: 'fire' } }); many(); assert.match(el.textContent, /3 of 6/); s.b.log.push({ side: 'blue', by: 'p1', cmd: { type: 'order', order: 'fire' } }); many(); assert.match(el.textContent, /4 of 6/);
  Object.assign(s.state, { mode: 'world', battle: null, battles: [] }); s.frame(); assert.ok(!shown(el), 'nothing to say before the first battle is over'); const g = homeGroup(s.world); g.squads[0].battles = 1; s.frame(); assert.ok(!shown(el), 'nor when it cost nobody'); g.squads[0].soldiers.pop(); s.frame(); assert.match(el.textContent, /Refill your losses/);
  s.world.log.push({ side: 'blue', by: 'p1', cmd: { type: 'refill' } }); many(); assert.ok(!shown(el)); assert.equal(store.get('lkp.after'), 'done'); assert.equal(store.get('lkp.coach'), '3', 'the battle steps are not finished'); assert.equal(s.last('setTips'), undefined);
});
test('tips switched on again start from the beginning', () => {
  const s = inBattle({}, { coach: '' }); s.state.tips = true; s.ui.coach.at = [4, 4, 99]; s.frame(); assert.ok(shown(s.q('.coach'))); press(s.root.querySelectorAll('button').find(b => b.getAttribute('aria-label') === 'Close the tips')); assert.deepEqual(s.last('setTips'), ['setTips', false]); s.state.tips = false; s.frame(); assert.ok(!shown(s.q('.coach'))); s.state.tips = true; s.frame(); assert.match(s.q('.coach').textContent, /1 of 6/); assert.deepEqual(s.ui.coach.at, [0, 0, 0, 0]);
  const old = inBattle(); old.state.tips = true; old.frame(); assert.ok(!shown(old.q('.coach')), 'what was read in an earlier session stays read');
});
test('restoring a battle shows how far it is, and the map margins name their panels', () => {
  const s = setup(); s.frame(); s.ui.showRestoring({ name: 'Kelvik', done: 0.4 }); const el = s.q('.restoring'); assert.ok(shown(el)); assert.match(el.textContent, /Going back to the battle at Kelvik/); s.ui.showRestoring(null); assert.ok(!shown(el)); s.state.restoring = { name: 'Dunberg', done: 0 }; s.frame(); assert.ok(shown(el)); s.state.restoring = null; s.frame(); assert.ok(!shown(el));
  const m = s.ui.worldMargins(); assert.ok(m.left < 30 && m.right < 30 && m.top > 40 && m.bottom > 0); assert.equal(m.rects.length, 3, 'campaign, groups, radio'); s.view.selectedGroup = homeGroup(s.world).id; s.frame(); assert.ok(s.ui.worldMargins().right > 200); assert.ok(s.ui.worldMargins().left < 30); s.view.selectedTerritory = s.world.territories[0].id; s.frame(); assert.ok(s.ui.worldMargins().left > 200); s.ui.showTitle({}); assert.equal(s.ui.worldMargins().rects.length, 0);
});
