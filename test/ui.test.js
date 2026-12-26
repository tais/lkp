import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { installDom, shown, writes, toHtml, El } from './ui.dom.js';
import { fakeBattle, gameActions, hidden } from './ui.fakes.js';

const { win, store } = installDom();
const { UI } = await import('../src/ui/ui.js');
const { Input, isTyping, keyCode } = await import('../src/ui/input.js');
const { RadioModel } = await import('../src/ui/radio.js');
const { parseSeed } = await import('../src/ui/screens.js');
const { titleMap } = await import('../src/ui/titleMap.js');
const { unitIcon, icon, hasIcon } = await import('../src/ui/icons.js');
const { UNIT_TYPES, ORDERS, SUPPORT, KITS } = await import('../src/data/units.js');
const fmt = await import('../src/ui/format.js');
const { GameAudio } = await import('../src/audio/audio.js');
const { SOUND_NAMES, renderSound, isLoop } = await import('../src/audio/synth.js');
const { createWorld: anyWorld } = await import('../src/world/world.js');
const createWorld = (seed, o) => anyWorld(seed, { size: 'small', ...o }); // the towns named in here are those of the small map

// ---------- set-up ----------
let clock = 0; const realNow = performance.now.bind(performance); performance.now = () => clock * 1000;
const later = s => { clock += s; };

function setup(over = {}) {
  store.clear(); store.set('lkp.coach', 'done'); document.body.replaceChildren(); win.listeners = {};
  const root = new El('div'), calls = []; document.body.append(root);
  const names = 'order cancel go toggleGoCode support begin withdraw delegate select focusSquad focusBattle focusTerritory zoomOut setSpeed togglePause toggleMute worldCommand newGame continueGame replay openDebrief setTips'.split(' ');
  const actions = Object.fromEntries(names.map(n => [n, (...a) => { calls.push([n, ...a]); return n === 'worldCommand' ? { ok: true } : undefined; }]));
  const view = { selected: new Set(), hoverSquad: null, hoverContact: null, armed: null, armedSupport: null, goCode: false, selectedGroup: null, selectedTerritory: null, planning: false, time: 0, dpr: 1 };
  const state = { mode: 'world', world: over.world || createWorld(4711), battle: null, battles: [], territory: null, view, speed: 1, paused: false, muted: false, clockText: 'Day 1  06:20', started: true, replay: null, timeLimit: 900, forces: null };
  const ui = new UI(root, { ...actions, ...gameActions(state), ...over.actions });
  const frame = (dt = 0.2) => { later(dt); ui.update(state); };
  return { ui, root, calls, state, view, frame, last: n => calls.filter(c => c[0] === n).pop() };
}
function inBattle(opts) { const s = setup(), b = fakeBattle(opts); Object.assign(s.state, { mode: 'battle', battle: b, battles: [b], territory: { id: b.spec.territoryId, name: b.spec.name } }); return { ...s, b }; }
const press = el => el.click();
const open = (s, name) => { press(label(s.root, name)); s.frame(); return s.root.querySelector(`.${{ Situation: 'situation', Reinforcements: 'reinforcements', Radio: 'radio' }[name]}`); }; // a dialog of the top bar
const byText = (root, text, sel = 'button') => root.querySelectorAll(sel).filter(shown).find(b => b.textContent.trim() === text);
const label = (root, text) => root.querySelectorAll('button').filter(shown).find(b => (b.getAttribute('aria-label') || '').startsWith(text));
const tipOf = (s, el) => { s.root.dispatch('pointerleave'); el.focus(); el.dispatch('focusin'); const t = s.root.querySelector('.tip'), text = shown(t) ? t.textContent : null; el.dispatch('focusout'); return text; };

// ---------- battle ----------
test('battle screen draws without reading anything the player may not know', () => {
  const s = inBattle(); s.frame(); open(s, 'Situation'); s.view.selected.add('s2'); s.view.hoverContact = 'c1'; s.frame();
  assert.match(s.root.querySelector('.sel').textContent, /Pinned: machine gun, from the church/); s.view.selected = new Set(['s8']); s.frame();
  assert.equal(s.root.querySelectorAll('.tile').length, 10);
  assert.match(s.root.querySelector('.situation').textContent, /Machine gun, about 3 men.*Last seen 44 s ago, within 14 m\. Fairly sure, says/);
  assert.ok(shown(s.root.querySelector('.orderbar'))); assert.ok(!shown(s.root.querySelector('.deploybar')));
});
test('an unchanged frame writes nothing to the page', () => {
  const s = inBattle(); s.view.selected.add('s2'); s.frame(); s.frame(0.3);
  writes.n = 0; for (let i = 0; i < 60; i++) s.frame(1 / 60);
  assert.equal(writes.n, 0);
});
test('lists refresh at most about six times a second, a selection at once', () => {
  const s = inBattle(); s.frame(); let reads = 0; const real = s.b.squadsOf; s.b.squadsOf = side => { reads++; return real(side); };
  for (let i = 0; i < 60; i++) s.frame(1 / 60);
  const each = 6; /* the list, its task forces and groups, the bar, who leads, and the top bar */ assert.ok(reads <= 7 * each, `read the squads ${reads} times in a second`);
  s.view.selected.add('s3'); s.frame(0.001); assert.match(s.root.querySelector('.sel').textContent, new RegExp(s.b.squad('s3').name));
});
test('squad tiles select, add and jump', () => {
  const s = inBattle(); s.frame(); const row = s.root.querySelectorAll('.tile')[2];
  row.click(); assert.deepEqual(s.last('select'), ['select', 's3', false]);
  row.click({ shiftKey: true }); assert.deepEqual(s.last('select'), ['select', 's3', true]);
  row.dispatch('dblclick'); assert.deepEqual(s.last('focusSquad'), ['focusSquad', 's3']);
});
test('a squad keeps its number key for the whole battle', () => {
  const s = inBattle(), nums = () => s.root.querySelectorAll('.tile-key').map(n => n.textContent); s.b.squads.forEach((q, i) => { q.number = i + 1; }); s.frame(); assert.deepEqual(nums(), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);
  s.b.squads[1].active = false; s.b.squads[1].status = { key: 'out', text: 'All down: mortar' }; s.frame(); assert.deepEqual(nums(), ['1', '', '3', '4', '5', '6', '7', '8', '9', '0'], 'the key of a lost team is dead, the others stay');
});
test('orders need a selection and explain themselves with a hotkey', () => {
  const s = inBattle(); s.frame(); assert.equal(label(s.root, 'Move,'), undefined, 'without squads there is nothing to order'); assert.ok(label(s.root, 'Hold')); assert.ok(label(s.root, 'Artillery'));
  s.view.selected.add('s1'); s.frame(); const move = label(s.root, 'Move,'); assert.match(tipOf(s, move), /MoveQWalk there, returning fire\./); press(move); assert.deepEqual(s.last('order'), ['order', 'move']);
  for (const [type, o] of Object.entries(ORDERS)) { const el = label(s.root, `${o.name}, key ${o.key}`); assert.ok(el, type); const t = tipOf(s, el); assert.ok(t.includes(o.desc) && t.includes(o.key), type); }
});
test('support shows a dot for every battery, what is left, the reason and the countdown', () => {
  const s = inBattle(); s.frame(); const air = label(s.root, 'Air strike'), art = label(s.root, 'Artillery'), dots = el => el.querySelector('.key-dots').querySelectorAll('b').map(d => d.getAttribute('data-s'));
  assert.deepEqual(dots(art), ['ready', 'reload', 'empty']); assert.deepEqual(dots(air), ['reload']); assert.equal(art.querySelector('.key-left').textContent, '5'); assert.equal(air.querySelector('.key-left').textContent, '25s'); assert.match(art.getAttribute('aria-label'), /1 of 3 ready, 5 left/); assert.doesNotMatch(s.root.querySelector('.orderbar').textContent, /40|70/);
  press(air); assert.equal(s.last('support'), undefined); assert.match(tipOf(s, air), /The next aircraft is ready in 25 s\. Uldam: ready in 25 s, 1 left\./); assert.match(tipOf(s, art), /Artillery.*Z.*all 3.*Castle at Margrad: 2 left\. Viper at Stenvale: ready in 24 s, 3 left\. Viper at Stenvale: nothing left/);
  press(art); assert.deepEqual(s.last('support'), ['support', 'artillery', false]); assert.match(art.textContent, /10 s/); win.dispatch('keydown', { key: 'Z', code: 'KeyZ', shiftKey: true }); assert.deepEqual(s.last('support'), ['support', 'artillery', true]);
  win.dispatch('keydown', { key: 'c', code: 'KeyC' }); assert.deepEqual(s.last('support'), ['support', 'smoke', false]);
  const n = s.calls.length; win.dispatch('keydown', { key: 'b', code: 'KeyB' }); assert.equal(s.calls.length, n); assert.match(s.root.querySelector('.toasts').textContent, /next aircraft is ready in 25 s/);
});
test('go button counts the waiting squads', () => {
  const s = inBattle(); s.frame(); const go = label(s.root, 'Go, key G'); assert.match(go.textContent, /Go1/); press(go); assert.ok(s.last('go'));
  s.b.squads.forEach(q => { q.waiting = false; }); s.frame(); const n = s.calls.length; press(go); assert.equal(s.calls.length, n);
  press(label(s.root, 'Hold,')); assert.ok(s.last('toggleGoCode'));
});
test('withdraw asks first', () => {
  const s = inBattle(); s.frame(); open(s, 'Situation'); press(byText(s.root, 'Withdraw')); assert.equal(s.last('withdraw'), undefined);
  press(byText(s.root, 'Stay')); assert.equal(s.last('withdraw'), undefined); press(byText(s.root, 'Withdraw')); press(byText(s.root, 'Withdraw')); assert.ok(s.last('withdraw'));
});
test('lieutenant switch hands over and takes back', () => {
  const s = inBattle(); s.frame(); const b = label(s.root, 'Lieutenant'); press(b); assert.deepEqual(s.last('delegate'), ['delegate', true]);
  s.b.sides.blue.delegated = true; s.frame(); assert.equal(b.getAttribute('aria-checked'), 'true'); press(b); assert.deepEqual(s.last('delegate'), ['delegate', false]);
});
test('deployment shows instructions and Begin above the order keys', () => {
  const s = inBattle({ phase: 'deploy' }); s.frame(); assert.ok(shown(s.root.querySelector('.orderbar')), 'first orders are given here'); assert.match(s.root.querySelector('.deploybar').textContent, /Right click inside your zone/);
  press(byText(s.root, 'Begin')); assert.ok(s.last('begin'));
});
test('running and paused look different in the top bar, and nothing hangs over the map', () => {
  const s = inBattle(); s.frame(); const bar = s.root.querySelector('.topbar'), word = s.root.querySelector('.pause-word'); assert.ok(!bar.classList.contains('is-paused')); assert.ok(!shown(word)); assert.ok(label(s.root, 'Pause'));
  s.state.paused = true; s.frame(0.01); assert.ok(bar.classList.contains('is-paused')); assert.ok(shown(word)); assert.equal(s.root.querySelector('.banner'), null);
  press(label(s.root, 'Speed 4')); assert.deepEqual(s.last('setSpeed'), ['setSpeed', 4]); press(label(s.root, 'Resume')); assert.ok(s.last('togglePause'));
  s.state.paused = false; s.b.phase = 'deploy'; s.frame(); assert.ok(bar.classList.contains('is-still'), 'nothing runs while the squads are being placed');
});
test('a battle you are not watching raises an alert until you look', () => {
  const s = inBattle(), other = fakeBattle({ name: 'Harholt', territoryId: 'x2' }); s.state.battles.push(other); s.frame();
  assert.equal(s.root.querySelectorAll('.tab').length, 1, 'the battle you stand in has the whole bar'); const tab = s.root.querySelector('.tab'); assert.ok(!tab.classList.contains('has-alert'));
  other.sides.blue.casualties += 2; s.frame(); assert.ok(tab.classList.contains('has-alert')); assert.equal(s.ui.top.alerts().length, 1);
  press(tab); assert.deepEqual(s.last('focusBattle'), ['focusBattle', 'x2']); s.state.battle = other; s.frame(); s.state.mode = 'world'; s.state.battle = null; s.frame(); assert.equal(s.ui.top.alerts().length, 0);
});

test('the rows and panels of one battle never keep names from another', () => {
  const s = inBattle(); s.view.selected.add('s1'); s.frame(); open(s, 'Situation'); const names = () => s.root.querySelectorAll('.obj-name').map(n => n.textContent); assert.deepEqual(names(), ['The church', 'The mill', 'The bakery']);
  const other = fakeBattle({ name: 'Altdorf', territoryId: 'x2' }); ['the station', 'the bank', 'the school'].forEach((n, i) => { other.objectives[i].name = n; }); const q = other.squads[0], man = other.soldier(q.soldierIds[0]); man.rank = 3;
  s.state.battle = other; s.state.battles = [other]; s.frame(); assert.deepEqual(names(), ['The station', 'The bank', 'The school']); assert.match(s.root.querySelector('.situation').textContent, /Altdorf/);
  assert.ok(tipOf(s, s.root.querySelector('.tile')).startsWith(q.name)); assert.ok(s.root.querySelector('.sel').textContent.includes(q.name)); const card = s.root.querySelector('.card'); assert.equal(card.querySelector('.man-name').textContent, man.name); assert.ok(tipOf(s, card).startsWith(`${fmt.rankName(3)} ${man.name}`));
  man.rank = 1; s.frame(); assert.ok(tipOf(s, card).startsWith(`${fmt.rankName(1)} ${man.name}`)); // the same card, a new rank
});
test('order keys go dark when no selected squad can take an order here', () => {
  const s = inBattle(); s.view.selected.add('s3'); s.frame(); const move = label(s.root, 'Move,'), stop = label(s.root, 'Stop,'), off = () => [move, stop].map(b => b.getAttribute('aria-disabled') === 'true'); assert.deepEqual(off(), [false, false]);
  s.b.squad('s3').active = false; s.frame(0.01); assert.deepEqual(off(), [true, true]); assert.match(tipOf(s, move), /Select a squad first\./);
  s.b.squad('s3').active = true; s.view.selected = new Set(['somewhere else']); s.frame(0.01); assert.deepEqual(off(), [true, true]); s.view.selected.add('s3'); s.frame(0.01); assert.deepEqual(off(), [false, false]);
});
test('a tile has no words, but the tip, the label and the strip have the whole line', () => {
  const s = inBattle(), full = 'Firing at the street south of the town hall'; s.b.squads[0].status = { key: 'firing', text: full }; s.view.selected.add('s1'); s.frame(); const tile = s.root.querySelector('.tile');
  assert.ok(tile.textContent.length <= 1, tile.textContent); assert.ok(tipOf(s, tile).includes(`${full}.`)); assert.ok(tile.getAttribute('aria-label').endsWith(full)); assert.equal(s.root.querySelector('.sel-text').textContent, full);
  assert.equal(fmt.squadLine({ status: { key: 'moving', text: 'Moving to the mill' }, order: { type: 'move' }, queue: [{}, {}] }).text, 'Moving to the mill, then 2 more');
});
test('points are for the map only, and nobody pays for shells any more', () => {
  const s = inBattle(); s.frame(); assert.equal(s.root.querySelector('.support-box'), null); const top = s.root.querySelector('.stat'); assert.match(tipOf(s, top), /half when it is cut off/); assert.doesNotMatch(tipOf(s, top), /support/i);
});
test('finished battles wait as tabs in the top bar', () => {
  const s = inBattle(); s.state.mode = 'world'; s.state.battle = null; s.frame(); assert.equal(s.root.querySelectorAll('.tab').length, 1); s.state.waiting = [{ territoryId: 'x7', name: 'Uldam', winner: 'red' }]; s.frame();
  const tab = label(s.root, 'Uldam, debrief ready'); assert.match(tab.textContent, /UldamDebrief/); assert.match(tipOf(s, tab), /We lost the ground/); press(tab); assert.deepEqual(s.last('openDebrief'), ['openDebrief', 'x7']); assert.equal(s.last('focusBattle'), undefined);
  s.state.waiting = []; s.frame(); assert.equal(s.root.querySelectorAll('.tab').length, 1);
});

// ---------- world ----------
function worldWithSecrets() { // red groups throw as soon as anything beyond their side is read
  const w = createWorld(4711); for (const g of w.groups) if (g.side === 'red') for (const k of Object.keys(g)) if (k !== 'side') hidden(g, k, `red group.${k}`);
  Object.defineProperty(w.sides, 'red', { get() { throw new Error('the interface read sides.red'); } }); return w;
}
test('world panels use reports about the enemy, never the groups themselves', () => {
  const s = setup({ world: worldWithSecrets() }), w = s.state.world; w.reports.blue = [{ id: 'r9', groupId: null, territoryId: w.territories[3].id, x: 0, y: 0, strength: 'medium', age: 3, to: w.territories[4].id }];
  s.frame(); assert.match(s.root.querySelector('.overview').textContent, /You 5.*Enemy \d+Whoever holds 11 towns for 6 hours/);
  s.view.selectedTerritory = w.territories[3].id; s.frame(); assert.match(s.root.querySelector('.reports').textContent, new RegExp(`Medium force, heading for ${w.territories[4].name}3 hours old`));
  for (const t of w.territories) { s.view.selectedTerritory = t.id; s.frame(); assert.ok(s.root.querySelector('.territory').textContent.includes(t.name)); }
});
test('upgrade defenses: asks for engineers, shows price, progress and level', () => {
  const s = setup(), w = s.state.world, t = w.territories.find(q => q.owner === 'blue' && w.groupsAt(q.id, 'blue').some(g => g.squads.some(k => k.type === 'engineer'))), bare = w.territories.find(q => q.owner === 'blue' && !w.engineersAt(q.id, 'blue')); assert.ok(t && bare);
  const btn = () => s.root.querySelector('.wide-btn'); s.view.selectedTerritory = bare.id; s.frame(); assert.match(btn().textContent, /needs engineers/); press(btn()); s.frame(); assert.ok(s.ui.forces.isOpen, 'opens the Forces screen'); assert.deepEqual(s.ui.forces.picks, ['engineer'], 'with an engineer team picked'); assert.ok(!s.last('worldCommand')); s.ui.forces.close(); s.frame();
  s.view.selectedTerritory = t.id; s.frame(); assert.match(btn().textContent, /^Upgrade defenses60, 3 h$/); { const g = w.groupsAt(t.id, 'blue').find(q => q.squads.some(o => o.type === 'engineer')), e = g.squads.find(o => o.type === 'engineer'); g.squads.push({ ...e, id: 'dig2' }); s.frame(); assert.match(btn().textContent, /60, 2 h$/); assert.match(tipOf(s, btn()), /2 engineer teams here: 2 h\. One more makes it 1\.5 h, and up to 10 help/); g.squads.pop(); s.frame(); } press(btn()); const cmd = s.last('worldCommand')[1]; assert.deepEqual(cmd, { type: 'fortify', territoryId: t.id }); assert.ok(w.command('blue', cmd).ok); s.frame();
  assert.ok(!shown(btn())); assert.match(s.root.querySelector('.works').textContent, /Sandbags, 3 h left/); t.works = { level: 2, seen: 2, job: null }; s.frame(); assert.equal(s.root.querySelector('.steps').getAttribute('data-n'), '2'); assert.match(btn().textContent, /170, 8 h/); t.works.level = 3; s.frame(); assert.ok(!shown(btn()));
  const foe = w.territory(w.sides.red.capitalId); s.view.selectedTerritory = foe.id; s.frame(); assert.ok(!shown(s.root.querySelector('.works')), 'unknown until somebody has seen it'); foe.works.seen = 1; s.frame(); assert.ok(shown(s.root.querySelector('.works')));
});
test('panels fold, stay folded, cards close, and H clears the view', () => {
  const s = setup(), w = s.state.world, folded = e => /is-folded/.test(e.className); s.frame(); const btn = () => s.ui.groups.el.querySelectorAll('.head-btn')[0];
  press(btn()); assert.ok(folded(s.ui.groups.el)); const again = new UI(new El('div'), s.ui.actions); assert.ok(folded(again.groups.el), 'remembered'); press(btn()); assert.ok(!folded(s.ui.groups.el));
  s.view.selectedTerritory = w.sides.blue.capitalId; s.frame(); press(label(s.root, 'Close territory')); s.frame(); assert.equal(s.view.selectedTerritory, null);
  const wide = s.ui.margins().left; win.dispatch('keydown', { code: 'KeyH', key: 'h', target: document.body }); assert.ok(/is-bare/.test(s.ui.hud.className)); assert.ok(s.ui.margins().left < wide); press(label(s.root, 'Show panels')); assert.ok(!/is-bare/.test(s.ui.hud.className));
});
test('the sector panel says who is on the way, and leaves sending to the map', () => {
  const s = setup(), w = s.state.world, g = w.groups.find(q => q.side === 'blue' && !q.move), t = w.territory(w.territory(g.territoryId).neighbors[0]), card = s.root.querySelector('.territory'); w.sides.blue.points = 900;
  s.view.selectedGroup = g.id; s.view.selectedTerritory = t.id; s.frame(); assert.equal(byText(s.root, 'Send here'), undefined); assert.equal(s.root.querySelectorAll('.move-row').find(r => shown(r) && r.getAttribute('aria-label') === 'March to'), undefined); assert.ok(!shown(card.querySelector('.comers')));
  assert.ok(w.command('blue', { type: 'move', groupId: g.id, to: t.id }).ok); s.frame(); assert.match(card.querySelector('.comers').textContent, new RegExp(`^${g.name.replace('Task Force ', '')}[\\d.]+ (h|min)$`));
  const cap = w.sides.blue.capitalId; assert.ok(w.command('blue', { type: 'raise', siteId: cap, units: ['rifle', 'mg'] }).ok); s.view.selectedTerritory = cap; s.frame(); assert.match(card.querySelector('.comers').textContent, /^2 squads for \w+30 min$/);
});
test('shelling a town: the price, who fires, and why not', () => {
  const s = setup(), w = s.state.world, t = w.territories.find(q => q.owner === 'red' && !q.battleId), near = w.held('blue').find(q => !q.capital), bomb = () => s.root.querySelector('.territory').querySelectorAll('.wide-btn').find(b => b.textContent.startsWith('Bombard')); w.sides.blue.points = 500; s.ui.actions.worldCommand = c => { s.calls.push(['worldCommand', c]); return w.command('blue', c); };
  s.view.selectedTerritory = near.id; s.frame(); assert.ok(!shown(bomb()), 'not our own towns'); for (const g of w.groups) g.squads = g.squads.filter(q => q.type !== 'battery'); s.view.selectedTerritory = t.id; s.frame(); assert.ok(shown(bomb())); assert.equal(bomb().getAttribute('aria-disabled'), 'true'); press(bomb()); assert.equal(s.last('worldCommand'), undefined); assert.match(s.root.querySelector('.toasts').textContent, /No battery in range/);
  const g = w.newGroup('blue', near.id); g.squads = [w.newSquad('blue', 'battery', g)]; Object.assign(near, { x: t.x + 300, y: t.y }); s.frame(); assert.match(bomb().textContent, /^Bombard35, 1 load, 2 h$/); assert.match(s.root.querySelector('.territory').textContent, new RegExp(`1 battery at ${near.name}`)); assert.match(tipOf(s, bomb()), /shaken for six hours.*35 points.*guns rest/);
  const every = () => s.root.querySelector('.territory').querySelectorAll('.wide-btn').find(b => /^All \d+ batteries/.test(b.textContent)); assert.ok(!every() || !shown(every()), 'one button is enough for one battery'); for (let i = 0; i < 4; i++) g.squads.push(w.newSquad('blue', 'battery', g)); s.frame(); assert.match(every().textContent, /^All 5 batteries175, 2 h$/); assert.match(bomb().textContent, /^Bombard105, 3 loads/); assert.match(tipOf(s, bomb()), /The 3 batteries with the most shells/);
  press(every()); assert.deepEqual(s.last('worldCommand')[1], { type: 'bombard', territoryId: t.id, all: true }); w.shellings.length = 0; g.squads.length = 1; g.squads[0].restUntil = 0; g.squads[0].shells = 3; s.frame();
  press(bomb()); s.frame(); assert.equal(w.shellings.length, 1); assert.ok(!shown(bomb())); assert.match(s.root.querySelector('.territory').textContent, /1 battery at \w+ firing, 2 h left/);
});
test('the first steps on the world map finish by doing them', () => {
  const s = setup(), { ui } = s, wait = () => { for (let i = 0; i < 12; i++) s.frame(); }; s.state.paused = true; wait(); const text = () => ui.coach.title.textContent;
  assert.equal(text(), 'Raise troops'); press(byText(ui.coach.el, 'Show me')); s.frame(); assert.ok(ui.forces.isOpen && !shown(ui.coach.el), 'the step opens the Forces screen'); ui.forces.close(); wait(); const w = s.state.world, g = w.groups.find(q => q.side === 'blue' && !q.move && w.landing(q.territoryId) === 'base'); assert.ok(w.command('blue', { type: 'raise', siteId: g.territoryId, units: ['at'] }).ok); wait(); assert.equal(text(), 'Send them out');
  assert.ok(w.command('blue', { type: 'move', groupId: g.id, to: w.territory(g.territoryId).neighbors[0] }).ok); wait(); assert.equal(text(), 'Start the clock'); s.state.paused = false; wait(); assert.equal(text(), 'When the shooting starts');
  s.state.battles = [fakeBattle({ phase: 'deploy' })]; wait(); assert.notEqual(text(), 'Refill your losses'); assert.ok(!shown(s.root.querySelector('.coach')), 'taking command ends it'); assert.equal(store.get('lkp.guide'), 'done');
});
test('group card: kits, split, transfer, merge, halt, all accepted by the real world', () => {
  let world = createWorld(4711); const s = setup({ world, actions: { worldCommand: cmd => { const r = world.command('blue', cmd); s.done.push([cmd, r]); return r; } } }); s.done = [];
  const g = world.groups.find(q => q.side === 'blue' && !q.move && q.squads.length > 3); world.sides.blue.points = 900; s.view.selectedGroup = g.id; s.frame();
  const good = type => { const [cmd, r] = s.done.pop(); assert.equal(cmd.type, type); assert.ok(r.ok, `${type}: ${r.reason}`); return cmd; };
  const row = s.root.querySelector('.roster-row'); press(row); assert.equal(row.getAttribute('aria-expanded'), 'true');
  const kit = s.root.querySelector('.roster-line').querySelectorAll('.kit-sq').filter(shown)[0]; assert.match(tipOf(s, kit), /\d+ points\. Click to buy/); press(kit); assert.equal(good('kit').squadId, g.squads[0].id); s.frame(); assert.ok(kit.classList.contains('has')); const n = s.done.length; press(kit); assert.equal(s.done.length, n); assert.match(tipOf(s, kit), /Fitted\./); assert.match(s.root.querySelector('.toasts').textContent, / has [a-z ]+ already/);
  press(byText(s.root, 'To a new one')); good('transfer'); s.frame();
  press(byText(s.root, 'Split')); s.frame(); assert.equal(byText(s.root, 'Tick squads').getAttribute('aria-disabled'), 'true'); press(s.root.querySelectorAll('.roster-row')[0]); press(byText(s.root, 'Split off 1 squad')); good('split'); s.frame();
  const merge = s.root.querySelectorAll('.move-row').find(r => r.getAttribute('aria-label') === 'Merge into' && shown(r)); const before = world.groups.length; press(merge.querySelector('.chip')); good('merge'); assert.equal(world.groups.length, before - 1);
  s.frame(); const q = world.groups.find(o => o.side === 'blue' && !o.move && !o.inBattle); s.view.selectedGroups.clear(); s.view.selectedGroup = q.id; assert.ok(world.command('blue', { type: 'move', groupId: q.id, to: world.territory(q.territoryId).neighbors[0] }).ok); s.frame(); assert.match(s.root.querySelector('.group-card').textContent, /Marching to/); press(byText(s.root, 'Halt')); good('halt');
});
test('refill says why it is not needed, then what it costs, and training too', () => {
  const s = setup(), w = s.state.world, g = w.groups.find(q => q.side === 'blue' && !q.move && w.landing(q.territoryId) === 'base'), card = s.root.querySelector('.group-card'), price = t => card.querySelectorAll('.price').find(b => b.textContent.startsWith(t)); w.sides.blue.points = 500; s.view.selectedGroup = g.id; s.frame();
  assert.match(tipOf(s, price('Refill')), /Nothing is missing here/); press(price('Refill')); assert.equal(s.last('worldCommand'), undefined); assert.match(s.root.querySelector('.toasts').textContent, /This task force is complete/);
  g.squads[0].soldiers.pop(); g.squads.splice(1, 1); s.frame(); const { cost } = w.refillBill(g.id); assert.equal(price('Refill').textContent, `Refill${cost}`); assert.match(tipOf(s, price('Refill')), new RegExp(`1 new man and 1 new squad, for ${cost} points`)); press(price('Refill')); assert.deepEqual(s.last('worldCommand')[1], { type: 'refill', groupId: g.id });
  for (const q of g.squads) for (const m of q.soldiers) m.xp = 0.2; s.frame(); assert.equal(price('Train').textContent, `Train${g.squads.length * 10}`); press(price('Train')); assert.deepEqual(s.last('worldCommand')[1], { type: 'train', groupId: g.id }); assert.ok(w.command('blue', { type: 'train', groupId: g.id }).ok); s.frame(); assert.match(card.querySelector('.drill').textContent, /Training, 8 h left/); assert.match(tipOf(s, price('Train')), /8 h left/);
  press(card.querySelector('.toggle')); assert.deepEqual(s.last('worldCommand')[1], { type: 'auto', groupId: g.id, on: true });
});
test('experience: a bar towards the next word, and how to get there', () => {
  const s = setup(), w = s.state.world, g = w.groups.find(q => q.side === 'blue' && !q.move); for (const m of g.squads[0].soldiers) m.xp = 0.475; s.view.selectedGroup = g.id; s.frame(); const box = s.root.querySelector('.roster-line').querySelector('.xp-box');
  assert.equal(box.querySelector('.xp').getAttribute('data-n'), '2'); assert.equal(box.querySelector('.xp-bar').querySelector('i')._props.width, '50%'); assert.match(tipOf(s, box), /^Trained, 50% of the way to veteranEvery battle teaches them.*Training helps.*harder to pin/); assert.deepEqual([fmt.xpNext(0), fmt.xpNext(0.9)], [{ share: 0, next: 'Trained' }, { share: 1, next: null }]);
});
test('kit and recruit reasons', () => {
  const w = createWorld(4711), g = w.groups.find(q => q.side === 'blue' && !q.move), sq = g.squads.find(q => UNIT_TYPES[q.type].kind === 'infantry');
  assert.equal(fmt.kitBlock(w, g, sq, 'reactive'), 'Only for vehicles'); w.sides.blue.points = 5; assert.equal(fmt.kitBlock(w, g, sq, 'plates'), `Needs ${KITS.plates.cost - 5} more points`); g.inBattle = true; assert.equal(fmt.kitBlock(w, g, sq, 'plates'), 'In battle');
});

const split = s => s.root.querySelector('.group-card').querySelectorAll('.quiet').find(b => b.textContent === 'Split' || b.textContent === 'Tick squads');
test('group card follows a new campaign and what happened in battle', () => {
  const s = setup({ world: createWorld(1) }), own = w => w.groups.find(q => q.side === 'blue' && !q.move); s.view.selectedGroup = own(s.state.world).id; s.frame();
  const w = s.state.world = createWorld(2), g = own(w); s.view.selectedGroup = g.id; s.frame();
  assert.ok(s.root.querySelector('.group-card').textContent.includes(`At ${w.territory(g.territoryId).name}`)); assert.deepEqual(s.root.querySelectorAll('.roster-row').map(r => r.querySelector('.squad-tag').textContent), g.squads.map(q => q.name.split(' ').pop()), 'the number is enough under the name of the task force'); g.squads[0].name = 'Viper 2'; s.frame(); assert.equal(s.root.querySelector('.squad-tag').textContent, 'Viper 2', 'a name from elsewhere stays whole');
  press(s.root.querySelector('.roster-row')); const m = g.squads[0].soldiers[0], line = () => s.root.querySelector('.roster-more').querySelector('li').textContent; m.rank = 0; m.kills = 0; s.frame(); m.rank = 3; m.kills = 4; s.frame(); assert.ok(line().includes(`${fmt.rankName(3)} ${m.name}`) && line().includes('4 kills'), line());
});
test('a double click in the group list goes there and presses nothing on the card', () => {
  const s = setup(), w = s.state.world; s.frame(); const mine = w.groups.filter(q => q.side === 'blue'), g = mine.find(q => !q.move), pick = () => { s.view.selectedGroup = null; s.frame(); press(s.root.querySelectorAll('.group')[mine.indexOf(g)]); s.frame(0.016); };
  pick(); assert.equal(s.view.selectedGroup, g.id); assert.ok(shown(s.root.querySelector('.group-card'))); later(0.15); press(split(s)); assert.equal(split(s).textContent, 'Split'); assert.deepEqual(s.last('focusTerritory'), ['focusTerritory', g.territoryId]);
  const works = why => { assert.equal(split(s).textContent, 'Tick squads', why); press(byText(s.root, 'Cancel')); s.calls.length = 0; }; s.frame(0.05); press(split(s)); works('only one click is caught');
  pick(); later(0.5); press(split(s)); works('an ordinary click a little later works'); pick(); later(0.5); split(s).click({ detail: 2 }); assert.equal(split(s).textContent, 'Split', 'a slow double click');
  s.calls.length = 0; s.view.selectedGroup = null; s.frame(); s.view.selectedGroup = g.id; s.frame(0.016); press(split(s)); works('selected on the map');
});
test('a cut-off territory shows what it really pays', () => {
  const s = setup(), w = s.state.world, t = w.territories.find(q => q.owner === 'blue' && !q.capital), card = s.root.querySelector('.territory'), income = () => card.querySelectorAll('.tag').filter(shown).map(e => e.textContent).filter(x => /hour|Cut/.test(x)).join(', '); Object.assign(t, { income: 5, supplied: true }); s.view.selectedTerritory = t.id;
  s.frame(); assert.equal(income(), '+5 an hour'); t.supplied = false; s.frame(); assert.equal(income(), '+2 an hour, Cut off'); t.income = 2; s.frame(); assert.equal(income(), '+1 an hour, Cut off');
  t.kind = 'airfield'; s.frame(); assert.match(tipOf(s, card.querySelector('.card-icon')), /Jets and drones for the battles in reach/);
});
test('a group that marches on after taking a town says so and can be halted', () => {
  const world = createWorld(4711), s = setup({ world, actions: { worldCommand: cmd => world.command('blue', cmd) } }), g = world.groups.find(q => q.side === 'blue' && !q.move), a = world.territory(world.territory(g.territoryId).neighbors[0]), b = world.territory(a.neighbors.find(n => n !== g.territoryId)), here = world.territories.find(t => t.id === g.territoryId).name; g.next = [a.id, b.id];
  s.view.selectedGroup = g.id; s.frame(); const card = s.root.querySelector('.group-card'); assert.ok(card.textContent.includes(`Securing ${here}, then on to ${b.name}`)); assert.match(tipOf(s, byText(card, 'Halt')), /Stay here/); press(byText(card, 'Halt')); assert.equal(g.next, null);
  s.frame(); assert.ok(card.textContent.includes(`At ${here}`)); assert.equal(byText(card, 'Halt'), undefined); g.next = [a.id]; g.inBattle = true; s.frame(); assert.ok(card.textContent.includes(`Fighting at ${here}`)); assert.equal(byText(card, 'Halt'), undefined);
});

// ---------- radio ----------
test('radio counts repeats, keeps red out and never floods', () => {
  const m = new RadioModel(), find = id => ({ name: `Viper ${id}` });
  m.push([{ side: 'red', text: 'hidden', tone: 'bad' }], find); assert.equal(m.lines.length, 0);
  for (let i = 0; i < 5; i++) m.push([{ side: 'blue', squadId: 1, text: 'Viper 1: taking fire', tone: 'warn', time: i }], find);
  assert.equal(m.lines.length, 1); assert.equal(m.lines[0].count, 5); assert.equal(m.lines[0].text, 'Taking fire');
  for (let i = 0; i < 200; i++) m.push([{ side: 'blue', squadId: i % 7, text: `report ${i}`, tone: 'info', time: 9 }], find);
  assert.ok(m.lines.length <= 7, `${m.lines.length} lines at once`); m.push([{ side: 'blue', squadId: 3, text: 'sergeant is down', tone: 'bad' }], find); assert.equal(m.lines.at(-1).text, 'Sergeant is down');
  for (let i = 0; i < 60; i++) m.step(0.1); assert.ok(m.lines.some(l => /routine reports left out/.test(l.text)));
});
test('radio lines jump to the squad and survive scrolling back', () => {
  const s = inBattle(); s.frame(); open(s, 'Radio'); const q = s.b.squads[1]; s.ui.radio([{ t: 'radio', side: 'blue', squadId: q.id, text: 'two men down', tone: 'bad', time: 65, territoryId: 'x1', source: 'battle' }]); s.frame();
  const name = s.root.querySelector('.radio-name'); assert.equal(name.textContent, q.name); press(name); assert.deepEqual(s.last('focusSquad'), ['focusSquad', q.id]); assert.match(s.root.querySelector('.radio-list').textContent, /1:05.*Two men down/);
  const list = s.root.querySelector('.radio-list'); list.scrollHeight = 500; list.clientHeight = 100; s.ui.radioLog.toEnd(); list.scrollTop = 0; list.dispatch('scroll');
  s.ui.radio([{ side: 'blue', squadId: q.id, text: 'we are moving', tone: 'info', time: 70, territoryId: 'x1' }]); s.frame(); assert.equal(list.scrollTop, 0); const more = byText(s.root, '1 new message'); press(more); assert.equal(list.scrollTop, 500);
});
test('messages from another battle and from the world lead there', () => {
  const s = inBattle(), other = fakeBattle({ name: 'Harholt', territoryId: 'x2' }); s.state.battles.push(other); s.frame();
  s.ui.radio([{ side: 'blue', squadId: 's1', text: 'we cannot hold', tone: 'bad', time: 5, territoryId: 'x2', place: 'Harholt', source: 'remote' }, { text: 'Sten is ours.', tone: 'good', territoryId: 't4', source: 'world' }]); s.frame();
  const [a, b] = s.root.querySelectorAll('.radio-name'); assert.match(a.textContent, /^Harholt, /); press(a); assert.deepEqual(s.last('focusBattle'), ['focusBattle', 'x2']); press(b); assert.deepEqual(s.last('focusTerritory'), ['focusTerritory', 't4']);
});
test('old messages still lead somewhere, and a message about no place is no button', () => {
  const s = inBattle(), id = s.b.squads[1].id; s.frame(); s.ui.radio([{ side: 'blue', squadId: id, text: 'we hold', tone: 'good', time: 5, territoryId: 'x1', source: 'battle' }, { text: 'Supply lines are open again.', tone: 'good', source: 'world' }]); s.frame();
  const [a, b] = s.root.querySelectorAll('.radio-name'); assert.equal(b.textContent, 'Command'); assert.equal(b.tagName, 'SPAN'); assert.equal(a.tagName, 'BUTTON');
  const again = fakeBattle({ count: 1 }); s.state.battle = again; s.state.battles = [again]; s.frame(); press(a); assert.equal(s.last('focusSquad'), undefined, 'a squad of an earlier battle at the same town'); assert.deepEqual(s.last('focusBattle'), ['focusBattle', 'x1']);
  s.calls.length = 0; Object.assign(s.state, { mode: 'world', battle: null, battles: [] }); s.frame(); press(a); assert.equal(s.last('focusBattle'), undefined); assert.deepEqual(s.last('focusTerritory'), ['focusTerritory', 'x1']);
});
test('text from the game can never become markup', () => {
  const s = inBattle(); s.frame(); s.ui.radio([{ side: 'blue', text: '<img src=x>', tone: 'info', territoryId: 'x1' }]); s.ui.toast('<b>x</b>'); s.frame(); assert.match(toHtml(s.root), /&lt;img src=x>/); assert.ok(!toHtml(s.root).includes('<b>x</b>'));
});

// ---------- debrief, title, end, coach ----------
test('debrief: numbers and tiles, the names behind a click, moments, and the replay', () => {
  const s = inBattle(), b = s.b; s.frame(); b.finish(); let closed = 0; s.ui.showDebrief({ battle: b, result: b.fakeResult, moments: b.fakeMoments, territory: { name: 'Karford' } }, () => closed++); s.state.battle = null; s.frame();
  const text = s.root.querySelector('.sheet').textContent; assert.match(text, /Karford taken/); assert.match(text, /We lost3 killed, 1 woundedThey lost2 killed, 3 wounded, 1 captured, 1 vehicle/); const dead = b.soldiers.filter(x => x.side === 'blue' && x.state === 'dead'); for (const m of b.soldiers.filter(x => x.side === 'blue')) assert.ok(!text.includes(m.name), 'no names until he asks');
  const tiles = s.root.querySelector('.after-squads').querySelectorAll('.tile'), sq = b.squadsOf('blue').find(q => q.soldierIds.includes(dead[0].id)), tile = tiles.find(t => t.getAttribute('aria-label').startsWith(sq.name)); assert.equal(tiles.length, b.squadsOf('blue').length); press(tile);
  const men = s.root.querySelector('.after-men'); assert.ok(shown(men)); for (const id of sq.soldierIds) assert.ok(men.textContent.includes(b.soldier(id).name)); assert.match(men.textContent, /Killed/); press(tile); assert.ok(!shown(men), 'a second click closes it'); assert.ok(!shown(s.root.querySelector('.hud')));
  assert.equal(s.root.querySelectorAll('.scrub-mark').length, 4); press(s.root.querySelectorAll('.moment')[1]); assert.deepEqual(s.last('replay')[1], { seek: 91, play: true, focus: { x: 150, y: 90 }, about: { x: 150, y: 90, time: 96 } }); press(s.root.querySelectorAll('.moment')[2]); assert.equal(s.last('replay')[1].about, null, 'only a wrong report comes back on the map');
  press(label(s.root, 'Replay speed 4')); assert.deepEqual(s.last('replay')[1], { speed: 4 }); press(byText(s.root, 'Show enemies')); assert.deepEqual(s.last('replay')[1], { enemies: false }); assert.equal(s.root.querySelector('.replaybar').querySelectorAll('.toggle').length, 1);
  const range = s.root.querySelector('.scrub'); range.value = '200'; range.dispatch('input'); assert.deepEqual(s.last('replay')[1], { seek: 200 });
  s.state.replay = { time: 321, playing: true, speed: 2, enemies: false }; s.frame(); assert.match(s.root.querySelector('.replaybar').textContent, /5:21 \/ 6:52/);
  win.dispatch('keydown', { key: 'e', code: 'KeyE' }); assert.deepEqual(s.last('replay')[1], { enemies: true }); win.dispatch('keydown', { key: ' ', code: 'Space' }); assert.deepEqual(s.last('replay')[1], { play: false }); assert.equal(closed, 0);
  press(byText(s.root, 'Continue')); assert.equal(closed, 1); assert.ok(!s.ui.debrief.isOpen);
});
test('losses count both sides the same way: from the roster, with prisoners and wrecks of this battle only', () => {
  const b = fakeBattle().finish(), r = b.fakeResult, tank = b.squads.find(q => q.vehicleId), home = r.survivors.blue.findIndex(q => q.id === tank.rosterId); assert.equal(fmt.lossText(fmt.losses(b, r)), '3 killed, 1 wounded');
  const wreck = JSON.parse(JSON.stringify(tank.roster)); wreck.vehicle.hp = 0; r.survivors.blue = r.survivors.blue.map((q, i) => (i === home ? wreck : q)); r.survivors.blue.push({ id: 'unfit', soldiers: [], vehicle: { hp: 0 } });
  const mine = fmt.losses(b, r); assert.equal(mine.vehicles, 1); assert.equal(fmt.lossText(mine), '3 killed, 1 wounded, 1 vehicle'); assert.deepEqual(fmt.losses(b, r, 'red').killed.length, 2);
});
test('result titles fit both sides of a fight', () => {
  const r = (winner, attacker, reason = 'time') => fmt.resultText({ winner, reason }, { attacker }, 'Karford').title;
  assert.deepEqual([r('blue', 'blue'), r('blue', 'red'), r('red', 'blue'), r('red', 'red')], ['Karford taken', 'Karford held', 'Attack on Karford failed', 'Karford lost']);
});
test('title screen: seeds, words as seeds, continue', () => {
  const s = setup(); s.state.started = false; s.ui.showTitle({ canContinue: true, seed: 77 }); s.frame(); assert.ok(shown(s.root.querySelector('.title'))); assert.ok(!shown(s.root.querySelector('.hud')));
  s.ui.title.seed.value = 'Ardennes'; s.root.querySelector('form').dispatch('submit'); const [, seed] = s.last('newGame'); assert.equal(typeof seed, 'number'); assert.equal(seed, parseSeed('ardennes ')); assert.ok(seed > 0); assert.equal(parseSeed('4711'), 4711); assert.ok(parseSeed('') > 0);
  s.state.started = true; s.frame(); assert.ok(shown(s.root.querySelector('.hud')));
  s.state.started = false; s.ui.showTitle({ canContinue: true, seed: 77 }); press(byText(s.root, 'Continue campaign')); s.frame(); assert.ok(s.ui.title.isOpen, 'a save that does not open keeps the title up'); press(byText(s.root, 'Continue campaign')); s.state.started = true; s.frame(); assert.ok(!s.ui.title.isOpen);
  assert.ok(!/NaN|undefined/.test(titleMap(3)));
});
test('end screen leads to a new campaign', () => {
  const s = setup(); s.frame(); s.state.world.fallen.push({ name: 'Lena Vogel', rank: 3, squad: 'Viper 2' }); s.ui.showEnd({ winner: 'red', reason: 'capital', world: s.state.world }); assert.match(s.root.querySelector('.end').textContent, /Campaign lost.*Sgt Lena Vogel/); press(byText(s.root.querySelector('.end'), 'New campaign')); assert.ok(s.ui.title.isOpen);
});
test('after the war the top bar leads to the result and to a new campaign', () => {
  const s = setup(), bar = s.root.querySelector('.topbar'), after = () => ['Result', 'New campaign'].map(t => byText(bar, t)), pause = bar.querySelector('.pause'); s.state.paused = true; s.frame(); assert.deepEqual(after(), [undefined, undefined]); assert.ok(shown(pause));
  s.state.world.over = { winner: 'blue', reason: 'capital' }; s.state.ended = true; s.ui.showEnd({ ...s.state.world.over, world: s.state.world }); s.frame(); assert.deepEqual(after(), [undefined, undefined], 'the end screen has its own'); press(byText(s.root, 'Look at the map')); s.frame(0.01);
  assert.ok(after().every(Boolean)); assert.ok(!shown(pause)); assert.ok(!bar.classList.contains('is-paused'), 'nothing can be paused any more'); press(after()[0]); assert.ok(s.ui.end.isOpen); assert.match(s.root.querySelector('.end').textContent, /Campaign won/); press(byText(s.root, 'Look at the map')); s.frame();
  press(after()[1]); assert.ok(s.ui.title.isOpen && !s.ui.end.isOpen); s.root.querySelector('form').dispatch('submit'); assert.ok(s.last('newGame')); s.state.ended = false; s.state.paused = false; s.frame(); assert.deepEqual(after(), [undefined, undefined]); assert.ok(shown(pause));
});
test('a remembered screen edge setting waits until the game is ready for it', () => {
  store.clear(); store.set('lkp.edge', '1'); document.body.replaceChildren(); const root = new El('div'); document.body.append(root); let ready = false; const got = [];
  const ui = new UI(root, { setEdgePan: on => { if (!ready) throw new Error('the game has no input yet'); got.push(on); } }); ready = true; ui.showTitle({}); assert.deepEqual(got, [true]);
  const box = root.querySelectorAll('input').find(i => i.id === 'edge'); assert.ok(box.checked); box.checked = false; box.dispatch('change'); assert.deepEqual(got, [true, false]); assert.equal(store.get('lkp.edge'), '0'); ui.showTitle({}); assert.equal(got.length, 2);
});
test('old messages never cover the buttons of the end screen', () => {
  const s = inBattle({ phase: 'live' }); s.ui.toast('Contact at Ulford. Zoom in to take command.', 'contact'); s.frame(0.01); assert.equal(s.root.querySelectorAll('.toast').length, 1);
  s.state.world.over = { winner: 'red', reason: 'capital' }; s.ui.showEnd({ ...s.state.world.over, world: s.state.world }); assert.equal(s.root.querySelectorAll('.toast').length, 0);
  s.ui.toast('New', 'info'); assert.equal(s.root.querySelectorAll('.toast').length, 1, 'later messages still show');
});
test('coach walks through the first battle and stays away once dismissed', () => {
  const s = inBattle({ phase: 'deploy' }); store.clear(); s.ui.coach.at[1] = 0; s.frame(); const el = s.root.querySelector('.coach'); assert.match(el.textContent, /Your squads1 of 6/);
  s.b.phase = 'live'; for (let i = 0; i < 10; i++) s.frame(); assert.match(el.textContent, /2 of 6|3 of 6/); s.ui.coach.at[1] = 2; s.frame(); press(byText(el, 'Next')); s.frame(); assert.match(el.textContent, /Taking a place4 of 6/); press(byText(el, 'Next')); s.frame(); assert.match(el.textContent, /Stop and think5 of 6/); s.state.paused = true; for (let i = 0; i < 10; i++) s.frame(); assert.match(el.textContent, /6 of 6/);
  press(label(s.root, 'Close the tips')); s.frame(); assert.ok(!shown(el)); assert.equal(s.last('setTips'), undefined, 'the tips of other parts still come'); assert.equal(store.get('lkp.coach'), 'done');
  s.ui.coach.at = [99, 0, 99]; s.frame(); press(label(s.root, 'Close the tips')); assert.deepEqual(s.last('setTips'), ['setTips', false], 'after the last part they are off altogether');
});
test('coach waits for an order the player gave himself, and says how to place squads first', () => {
  const s = inBattle({ phase: 'deploy' }), b = s.b; store.clear(); s.ui.coach.at[1] = 0; for (const q of b.squadsOf('blue')) q.order.type = 'defend'; s.frame(); const el = s.root.querySelector('.coach'); s.view.selected.add('s1'); for (let i = 0; i < 10; i++) s.frame();
  assert.match(el.textContent, /Place your squads2 of 6Right click inside your zone/); b.phase = 'live'; b.log.push({ tick: 0, side: 'blue', by: 'p1', cmd: { type: 'begin' } }, { tick: 3, side: 'blue', by: 'ai', cmd: { type: 'order' } }, { tick: 3, side: 'red', by: 'ai', cmd: { type: 'order' } });
  for (let i = 0; i < 20; i++) s.frame(); assert.match(el.textContent, /Give an order2 of 6/); b.log.push({ tick: 9, side: 'blue', by: 'p1', cmd: { type: 'order', order: 'move' } }); for (let i = 0; i < 10; i++) s.frame(); assert.match(el.textContent, /3 of 6/);
  assert.ok(el.querySelector('p').textContent.split(/[.!?] /).length === 1, 'one sentence');
});
test('a blocked localStorage breaks nothing', () => {
  const keep = globalThis.localStorage; Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } } });
  try { document.body.replaceChildren(); const root = new El('div'); document.body.append(root); const ui = new UI(root, {}); ui.coach.finish(); } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: keep }); }
});
test('every unit, order, support call and state has an icon, and no text has a dash or emoji', () => {
  for (const t of Object.keys(UNIT_TYPES)) { assert.ok(hasIcon(t), t); assert.match(unitIcon(t), /<path/); } for (const o of [...Object.keys(ORDERS), 'hold', 'retreat', 'ready', 'pinned', 'shaken', 'refusing', 'broken', 'waiting', 'reloading', 'out', 'destroyed', 'artillery', 'screen', 'recon', 'airstrike', 'urban', 'village', 'industrial', 'farmland', 'airfield']) assert.match(icon(o), /<(path|circle)/, o);
  for (const k of Object.keys(SUPPORT)) assert.ok(hasIcon({ smoke: 'screen' }[k] || k), k); for (const k of Object.keys(KITS)) assert.ok(hasIcon(k), k);
  const dir = new URL('../src/ui/', import.meta.url); for (const f of [...readdirSync(dir).map(n => new URL(n, dir)), new URL('../index.html', import.meta.url), new URL('../style.css', import.meta.url), new URL('../src/audio/audio.js', import.meta.url)]) assert.ok(!/[\u2013\u2014\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u.test(readFileSync(f, 'utf8')), f.pathname);
});

// ---------- input ----------
function rig(opts) {
  win.listeners = {}; const canvas = new El('canvas'); document.body.append(canvas); canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }); const log = [], h = {};
  for (const n of ['onClick', 'onDouble', 'onContext', 'onBox', 'onBoxMove', 'onPan', 'onZoom', 'onMove', 'onKey']) h[n] = (...a) => { if (n !== 'onMove') log.push([n, ...a]); };
  const input = new Input(canvas, h, { win, ...opts }), p = (type, x, y, o = {}) => canvas.dispatch(type, { pointerId: 1, button: 0, clientX: x, clientY: y, ...o });
  return { canvas, input, log, p, names: () => log.map(l => l[0]), key: (code, o = {}) => win.dispatch('keydown', { code, key: /^Key/.test(code) ? code[3].toLowerCase() : code, ...o }), up: code => win.dispatch('keyup', { code, key: code }), frames: n => { for (let i = 0; i < n; i++) { win.clock += 16; win.runFrame(win.clock); } } };
}
test('click, double click, context and box', () => {
  const r = rig(); r.p('pointerdown', 10, 10); r.p('pointerup', 11, 10, { shiftKey: true }); assert.deepEqual(r.log.pop(), ['onClick', 11, 10, { shift: true, ctrl: false, alt: false, meta: false }]);
  win.clock += 100; r.p('pointerdown', 11, 10); r.p('pointerup', 11, 10); assert.deepEqual(r.log.pop(), ['onDouble', 11, 10]); win.clock += 100; r.p('pointerdown', 11, 10); r.p('pointerup', 11, 10); assert.equal(r.log.pop()[0], 'onClick');
  r.p('pointerdown', 50, 60, { button: 2 }); r.p('pointermove', 51, 61, { button: -1 }); r.p('pointerup', 51, 61, { button: 2 }); assert.deepEqual(r.log.pop().slice(0, 3), ['onContext', 51, 61]);
  r.log.length = 0; r.p('pointerdown', 100, 100); r.p('pointermove', 60, 140); r.p('pointerup', 40, 150); assert.deepEqual(r.log[0].slice(0, 2), ['onBoxMove', { x0: 60, y0: 100, x1: 100, y1: 140 }]); assert.deepEqual([r.log[0][2].x0, r.log[0][2].y0], [100, 100], 'where the drag began'); assert.deepEqual(r.log[1].slice(0, 2), ['onBoxMove', null]); assert.deepEqual(r.log[2].slice(0, 5), ['onBox', 40, 100, 100, 150]);
});
test('a hand that slips a few pixels still clicks, with either button', () => {
  const r = rig(); r.p('pointerdown', 50, 60, { button: 2 }); r.p('pointermove', 58, 63); r.p('pointerup', 58, 63, { button: 2 });
  assert.deepEqual(r.log.at(-1).slice(0, 3), ['onContext', 50, 60]); const slid = r.log.filter(l => l[0] === 'onPan').reduce((n, l) => n + l[1], 0); assert.equal(slid, 0, 'the map is back where it was');
  r.log.length = 0; r.p('pointerdown', 50, 60); r.p('pointermove', 57, 60); r.p('pointerup', 57, 60); assert.equal(r.log.at(-1)[0], 'onClick'); assert.ok(!r.names().includes('onBox'));
  r.log.length = 0; r.p('pointerdown', 50, 60, { button: 2 }); r.p('pointermove', 58, 63); win.clock += 600; r.p('pointerup', 58, 63, { button: 2 }); assert.ok(!r.names().includes('onContext'), 'a slow short drag is a drag');
});
test('right drag, middle drag and space drag pan; a right drag is no context click', () => {
  const r = rig(); for (const button of [1, 2]) { r.log.length = 0; r.p('pointerdown', 10, 10, { button }); r.p('pointermove', 30, 15); r.p('pointermove', 35, 15); r.p('pointerup', 35, 15, { button }); assert.deepEqual(r.log, [['onPan', 20, 5], ['onPan', 5, 0]]); }
  r.log.length = 0; r.key('Space'); r.p('pointerdown', 0, 0); r.p('pointermove', 8, 0); r.p('pointerup', 8, 0); r.up('Space'); assert.deepEqual(r.log, [['onPan', 8, 0]]);
  r.key('Space'); r.up('Space'); assert.deepEqual([r.log.at(-1)[0], r.log.at(-1)[1]], ['onKey', 'Space']);
});
test('wheel zoom is smooth, adds up and goes the right way', () => {
  const r = rig(); const total = () => r.log.filter(l => l[0] === 'onZoom').reduce((n, l) => n * l[3], 1); const e = r.canvas.dispatch('wheel', { deltaY: -100, deltaMode: 0, clientX: 40, clientY: 50 }); assert.ok(e.defaultPrevented); r.frames(60);
  assert.ok(r.log.length > 5); assert.ok(Math.abs(total() - Math.exp(0.24)) < 1e-6); assert.deepEqual(r.log[0].slice(1, 3), [40, 50]); r.log.length = 0;
  r.canvas.dispatch('wheel', { deltaY: 3, deltaMode: 1, clientX: 0, clientY: 0 }); r.frames(60); const lines = total(); assert.ok(lines < 0.85 && lines > 0.7); r.log.length = 0;
  r.canvas.dispatch('wheel', { deltaY: 4, ctrlKey: true, clientX: 0, clientY: 0 }); r.frames(60); assert.ok(Math.abs(total() - Math.exp(-0.048)) < 1e-6); r.frames(3); assert.equal(win.runFrame(0), 0);
});
test('keys: typing is ignored, shortcuts pass through, layouts follow the printed letter', () => {
  const r = rig(), field = new El('input'); field.setAttribute('type', 'text'); assert.ok(isTyping(field)); r.key('KeyQ', { target: field }); r.key('KeyR', { metaKey: true }); r.key('KeyQ', { repeat: true }); r.key('Tab'); assert.equal(r.log.length, 0);
  r.key('KeyQ', { key: 'a' }); assert.equal(r.log.pop()[1], 'KeyA'); assert.equal(keyCode({ key: 'й', code: 'KeyQ' }), 'KeyQ'); r.key('Backquote', { key: '`' }); assert.equal(r.log.pop()[1], 'Tab'); r.key('Digit3', { key: '3' }); assert.equal(r.log.pop()[1], 'Digit3');
  const button = new El('button'); r.key('Space', { target: button }); r.up('Space'); r.key('Enter', { target: button }); assert.equal(r.log.length, 0);
});
test('arrow keys and edges pan, and losing the window lets go of everything', () => {
  const r = rig(); r.key('ArrowRight'); r.frames(10); const x = r.log.reduce((n, l) => n + l[1], 0); assert.ok(x < -80 && r.log.every(l => l[0] === 'onPan')); win.dispatch('blur'); r.frames(2); r.log.length = 0; r.frames(5); assert.equal(r.log.length, 0);
  r.p('pointermove', 1, 300); r.frames(3); assert.equal(r.log.length, 0, 'edges are off by default'); r.input.setEdgePan(true); r.p('pointermove', 1, 300); r.frames(3); assert.ok(r.log.length && r.log[0][1] > 0); r.canvas.dispatch('pointerleave'); r.frames(2); r.log.length = 0; r.frames(3); assert.equal(r.log.length, 0);
  r.p('pointerdown', 100, 100); r.p('pointermove', 200, 200); win.dispatch('blur'); assert.deepEqual(r.log.at(-1), ['onBoxMove', null, null]); r.p('pointerup', 200, 200); assert.ok(!r.names().includes('onBox')); r.input.destroy(); r.log.length = 0; r.key('KeyQ'); assert.equal(r.log.length, 0);
});

// ---------- audio ----------
class Param { constructor(v = 0) { this.value = v; } setTargetAtTime(v) { assert.ok(Number.isFinite(v)); this.value = v; } }
class Node { constructor(c) { this.c = c; this.to = []; } connect(n) { this.to.push(n); return n; } disconnect() { this.to = []; } }
class FakeContext {
  constructor() { this.currentTime = 0; this.sampleRate = 8000; this.state = 'running'; this.destination = new Node(this); this.started = []; }
  resume() { return Promise.resolve(); } suspend() { return Promise.resolve(); }
  createGain() { return Object.assign(new Node(this), { gain: new Param(1) }); } createStereoPanner() { return Object.assign(new Node(this), { pan: new Param() }); } createBiquadFilter() { return Object.assign(new Node(this), { frequency: new Param(350), Q: new Param(1) }); }
  createDynamicsCompressor() { return Object.assign(new Node(this), { threshold: new Param(), knee: new Param(), ratio: new Param(), attack: new Param(), release: new Param() }); }
  createBuffer(ch, n, sr) { const d = new Float32Array(n); return { duration: n / sr, getChannelData: () => d, copyToChannel: a => d.set(a) }; }
  createBufferSource() { const s = Object.assign(new Node(this), { playbackRate: new Param(1), start: t => { s.at = t ?? 0; this.started.push(s); }, stop: t => { s.stopAt = t; } }); return s; }
}
const scene = (zoom = 320, over = {}) => { const b = fakeBattle(); return { battle: b, territory: { x: 1000, y: 800 }, camera: { x: 1000, y: 800, w: 1440, h: 900, zoom }, focused: true, ...over }; };
const newAudio = () => { performance.now = realNow; const a = new GameAudio({ Context: FakeContext, random: () => 0.5 }); a.unlock(); while (a.queue.length) a.update(0.016); a.ctx.started.length = 0; a.voices = []; return a; };

test('all sounds render clean, and the weapons sound different', () => {
  const bright = {}; for (const n of SOUND_NAMES) { const d = renderSound(n, 0, 22050); let peak = 0, cross = 0; for (let i = 0; i < d.length; i++) { assert.ok(Number.isFinite(d[i]), n); peak = Math.max(peak, Math.abs(d[i])); if (i && i < 1800 && d[i] > 0 !== d[i - 1] > 0) cross++; } assert.ok(peak > 0.5 && peak <= 1, `${n} ${peak}`); if (!isLoop(n)) assert.ok(Math.abs(d.at(-1)) < 0.02, `${n} ends with a click`); bright[n] = cross; }
  assert.ok(bright.carbine > bright.rifle && bright.rifle > bright.hmg && bright.hmg > bright.thud);
  assert.notDeepEqual(renderSound('carbine', 0, 8000), renderSound('carbine', 1, 8000)); for (const n of ['wind', 'engineTracked', 'engineWheeled']) { const d = renderSound(n, 0, 8000); assert.ok(Math.abs(d[0] - d.at(-1)) < 0.35, `${n} jumps where it loops`); }
});
test('no AudioContext, no errors', () => { const a = new GameAudio({ Context: null }); a.unlock(); a.setMuted(true); a.ui('go'); a.consume([{ t: 'shot', x: 1, y: 1, weapon: 'rifle' }], scene()); a.update(0.016); const b = new GameAudio({ Context: class { constructor() { throw new Error('no device'); } } }); b.unlock(); b.update(0.1); });
test('a heavy firefight stays inside the voice limit', () => {
  const a = newAudio(), sc = scene(), guns = ['carbine', 'rifle', 'lmg', 'gpmg', 'hmg', 'sniper', 'smg', 'dmr']; let most = 0;
  for (let i = 0; i < 100; i++) { a.ctx.currentTime += 0.05; const ev = []; for (let k = 0; k < 12; k++) ev.push({ t: 'shot', x: 20 * k, y: 90, weapon: guns[k % 8], side: 'red', vis: k % 2 === 0 }, { t: 'impact', x: 9, y: 9, vis: true }); if (i % 5 === 0) ev.push({ t: 'explosion', x: 120, y: 90, r: 9, kind: 'he', vis: true }); a.consume(ev, sc); most = Math.max(most, a.voices.length); }
  assert.ok(most <= 30 && most > 8, `${most} voices`); assert.ok(a.ctx.started.some(s => s.buffer === a.buffers.get('boomBig0') || s.buffer === a.buffers.get('boomBig1')), 'the shells were heard through the rifles');
});
test('a burst keeps its rhythm when several rounds arrive at once', () => {
  const a = newAudio(); a.ctx.currentTime = 5; a.consume([1, 2].map(() => ({ t: 'shot', x: 128, y: 96, weapon: 'gpmg', side: 'blue', vis: true })), scene()); const [x, y] = a.ctx.started.map(s => s.at); assert.ok(y - x > 0.04 && y - x < 0.13);
});
test('unseen shots are muffled, and sound follows the screen', () => {
  const a = newAudio(), sc = scene(); const p = a.hear(230, 96, sc); assert.ok(p.pan > 0.3); assert.ok(a.hear(20, 96, sc).pan < -0.3); const seen = a.spot('rifle', p, true), hid = a.spot('rifle', p, false); assert.ok(hid.cut <= 2600 && seen.cut > hid.cut * 2 && hid.gain < seen.gain); assert.ok(a.spot('rifle', a.hear(128, 96, scene(40)), true).gain < a.spot('rifle', a.hear(128, 96, sc), true).gain * 0.7);
});
test('a hidden shooter cannot be found by ear', () => {
  const a = newAudio(), sc = scene(1067), at = [], real = a.hear; a.hear = (x, y, q) => { at.push([x, y]); return real.call(a, x, y, q); }; // a 60 m wide view
  const fire = (x, y, vis, t = 'shot') => { at.length = 0; a.consume([{ t, x, y, r: 3, kind: 'he', weapon: 'sniper', side: 'red', vis }], sc); return at[0]; };
  assert.deepEqual(fire(131, 97, false), fire(155, 120, false), 'one spot for the whole square'); assert.deepEqual(fire(131, 97, false, 'explosion'), [144, 112]); assert.deepEqual(fire(131, 97, true), [131, 97]); assert.deepEqual(fire(131, 97, undefined), [131, 97]);
  let worst = 0; for (let x = 0.5; x < 256; x += 5) for (let y = 0.5; y < 192; y += 5) { const [px, py] = fire(x, y, false); worst = Math.max(worst, Math.hypot(px - x, py - y)); } assert.ok(worst > 15 && worst < 23, `${worst}`);
});
test('from the world map only rare thuds are left', () => {
  const a = newAudio(), sc = scene(0.36, { focused: false }); for (let i = 0; i < 100; i++) { a.ctx.currentTime += 0.1; a.consume([{ t: 'shot', x: 9, y: 9, weapon: 'gpmg', vis: true }, { t: 'explosion', x: 128, y: 96, r: 7, kind: 'he', vis: true }], sc); }
  const thud = [0, 1, 2].map(v => a.buffers.get('thud' + v)); assert.ok(a.ctx.started.length > 3 && a.ctx.started.length <= 16, `${a.ctx.started.length} in ten seconds`); assert.ok(a.ctx.started.every(s => thud.includes(s.buffer)));
});
test('mute, radio clicks by tone, engines for near vehicles', () => {
  const a = newAudio(), sc = scene(); a.ctx.currentTime = 1; a.consume([{ t: 'radio', side: 'red', tone: 'bad', text: 'x' }], sc); assert.equal(a.ctx.started.length, 0); a.consume([{ t: 'radio', side: 'blue', tone: 'bad', text: 'x' }], sc); assert.equal(a.ctx.started[0].buffer, a.buffers.get('radioBad0'));
  a.update(0.016); assert.equal(a.engines.size, 1); for (let i = 0; i < 40; i++) a.update(0.016); assert.equal(a.engines.size, 0, 'engines rest while time stands still'); sc.battle.time++; a.update(0.016); assert.equal(a.engines.size, 1);
  a.setMuted(true); assert.equal(a.master.gain.value, 0); const n = a.ctx.started.length; a.consume([{ t: 'explosion', x: 1, y: 1, r: 9, kind: 'he', vis: true }], sc); a.ui('go'); assert.equal(a.ctx.started.length, n); a.setMuted(false); a.ctx.currentTime += 1; a.ui('go'); a.ui('something new'); assert.equal(a.ctx.started.length, n + 2);
});

// ---------- with the real battle, once it exists ----------
test('works on a real battle', { skip: !existsSync(new URL('../src/tactical/battle.js', import.meta.url)) }, async () => {
  const { Battle } = await import('../src/tactical/battle.js'), w = createWorld(99); let spec = null; for (let i = 0; i < 4000 && !spec; i++) { w.step(1); spec = (w.drainEvents().find(e => e.t === 'battle') || {}).spec; } assert.ok(spec, 'the world started a battle');
  const s = setup({ world: w }), b = new Battle(spec); Object.assign(s.state, { mode: 'battle', battle: b, battles: [b], territory: w.territories.find(t => t.id === spec.territoryId) }); s.frame(); b.command('blue', { type: 'delegate', on: true }); assert.ok(b.command('blue', { type: 'begin' }).ok);
  const a = newAudio(); performance.now = () => clock * 1000; const cam = { x: s.state.territory.x, y: s.state.territory.y, w: 1440, h: 900, zoom: 300 }; let shots = 0;
  for (let i = 0; i < 9400 && b.phase === 'live'; i++) { b.step(); a.ctx.currentTime += 0.1; const ev = b.drainEvents(); shots += ev.filter(e => e.t === 'shot').length; a.consume(ev, { battle: b, camera: cam, territory: s.state.territory, focused: true }); s.ui.radio(ev.filter(e => e.t === 'radio' && e.side === 'blue').map(e => ({ ...e, territoryId: spec.territoryId, source: 'battle' }))); if (i % 40 === 0) s.view.selected = new Set([b.squadsOf('blue')[(i / 40) % b.squadsOf('blue').length].id]); s.frame(0.1); }
  assert.ok(shots > 0); assert.equal(b.phase, 'over'); const { debrief } = await import('../src/tactical/replay.js'); s.ui.showDebrief({ battle: b, result: b.result, moments: debrief(b), territory: s.state.territory }, () => {}); s.frame(); assert.match(s.root.querySelector('.sheet').textContent, /Moments that mattered|Our losses/); assert.ok(!/undefined|NaN|\[object/.test(s.root.textContent));
});
