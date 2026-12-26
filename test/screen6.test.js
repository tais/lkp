// The battle screen of round six: at rest nothing but the top bar, the rail and the order bar. Everything else is behind a button or a key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, shown, El } from './ui.dom.js';
import { fakeBattle, gameActions } from './ui.fakes.js';

const { win, store } = installDom();
const { UI } = await import('../src/ui/ui.js');
const { show } = await import('../src/ui/dom.js');
const { tileState, pipOf } = await import('../src/ui/rail.js');
const { battleState } = await import('../src/ui/format.js');
const { matters, brief } = await import('../src/ui/radio.js');
const { createWorld } = await import('../src/world/world.js');

let clock = 0; performance.now = () => clock * 1000;
function inBattle(opts, over = {}) {
  store.clear(); store.set('lkp.coach', 'done'); store.set('lkp.guide', 'done'); document.body.replaceChildren(); win.listeners = {}; const root = new El('div'), calls = []; document.body.append(root); const b = fakeBattle(opts);
  const names = 'order cancel go toggleGoCode support begin withdraw delegate select selectSquads storeTeam pickTeam dropTeam focusSquad focusBattle focusTerritory zoomOut setSpeed togglePause toggleMute worldCommand openDebrief autoResolve menu replay setFloor'.split(' ');
  const view = { selected: new Set(), armed: null, armedSupport: null, goCode: false, hoverContact: null, selectedGroup: null, selectedTerritory: null, teams: {}, time: 0 };
  const state = { mode: 'battle', world: createWorld(4711, { size: 'small' }), battle: b, battles: [b], territory: { id: b.spec.territoryId, name: b.spec.name }, view, speed: 1, paused: false, clockText: 'Day 1  06:20', started: true, timeLimit: 900, forces: null, columns: [], helpers: [], ...over };
  const ui = new UI(root, { ...Object.fromEntries(names.map(n => [n, (...a) => { calls.push([n, ...a]); return { ok: true }; }])), ...gameActions(state) }), frame = (dt = 0.2) => { clock += dt; ui.update(state); };
  const q = s => root.querySelector(s), all = s => root.querySelectorAll(s), key = (code, k) => win.dispatch('keydown', { code, key: k || code, target: document.body }); frame();
  return { ui, root, b, state, view, frame, q, all, key, last: n => calls.filter(c => c[0] === n).pop(), named: t => all('button').filter(shown).find(e => (e.getAttribute('aria-label') || e.textContent).startsWith(t)) };
}
const OPEN = ['.situation', '.reinforcements', '.radio', '.sel', '.coach', '.cheats', '.war-clock', '.for-squads', '.order-hint'];

test('at rest only the top bar, the rail and the order bar lie over the field', () => {
  const s = inBattle(); for (const c of OPEN) assert.ok(!shown(s.q(c)), c); for (const c of ['.topbar', '.rail', '.orderbar']) assert.ok(shown(s.q(c)), c);
  // The radar in the corner came in round nine. It is the only other thing that lies there, and the camera does not step aside for it.
  assert.ok(shown(s.q('.radar'))); assert.ok(s.ui.covers.length <= 5); assert.equal(s.ui.radar.rect.length, 4); assert.deepEqual(s.ui.covers.at(-1), s.ui.radar.rect); const m = s.ui.margins(); assert.ok(m.right < 20 && m.left < 75, 'the camera has the whole width');
  s.key('KeyH', 'h'); assert.ok(s.q('.hud').classList.contains('is-bare')); assert.ok(s.ui.margins().left < 20);
});
test('one dialog at a time: a button or a key opens it, and Escape, the button or a click beside it closes it', () => {
  const s = inBattle(), open = () => ['.situation', '.reinforcements', '.radio'].filter(c => shown(s.q(c)));
  s.named('Situation').click(); s.frame(); assert.deepEqual(open(), ['.situation']); assert.equal(s.named('Situation').getAttribute('aria-expanded'), 'true');
  s.named('Reinforcements').click(); s.frame(); assert.deepEqual(open(), ['.reinforcements']); s.named('Reinforcements').click(); s.frame(); assert.deepEqual(open(), []);
  s.key('KeyK', 'k'); s.frame(); assert.deepEqual(open(), ['.radio']); s.key('KeyI', 'i'); s.frame(); assert.deepEqual(open(), ['.situation']); s.key('Escape'); s.frame(); assert.deepEqual(open(), []);
  s.q('.goals').click(); s.frame(); assert.deepEqual(open(), ['.situation']); win.dispatch('capture pointerdown', { target: s.q('.obj-name') }); assert.deepEqual(open(), ['.situation'], 'a press inside it'); win.dispatch('capture pointerdown', { target: document.body }); assert.deepEqual(open(), []);
  s.key('KeyJ', 'j'); s.frame(); s.state.mode = 'world'; s.state.battle = null; s.frame(); assert.deepEqual(open(), ['.radio'], 'on the map the radio is a panel, and the dialogs of the battle are gone'); assert.ok(!s.q('.radio').classList.contains('dialog'));
});
test('the first Escape drops an armed order, the next one closes the dialog', () => {
  const s = inBattle(); s.key('KeyI', 'i'); s.view.armed = 'move'; s.key('Escape'); assert.equal(s.ui.dialogs.open, 'situation', 'that one was for the order'); s.view.armed = null; s.key('Escape'); assert.equal(s.ui.dialogs.open, null);
});
test('a tile says by its border how a squad is, and by its marks who is left', () => {
  const q = (key, more = {}) => ({ active: true, status: { key, text: key }, ammo: 1, order: { type: 'hold' }, queue: [], ...more });
  assert.deepEqual([q('ready'), q('pinned'), q('broken'), q('ready', { ammo: 0.2 }), q('ready', { ammo: 0.2, stores: 3 }), q('out', { active: false })].map(x => tileState(x)), ['', 'warn', 'bad', 'warn', '', 'gone']); assert.equal(tileState(q('ready'), true), 'bad');
  assert.deepEqual(['ok', 'pinned', 'down', 'dead', 'gone'].map(state => pipOf({ state, health: 100 })), ['fit', 'fit', 'down', null, 'off']); assert.equal(pipOf({ state: 'ok', health: 40 }), 'hurt');
  const s = inBattle(), tile = s.all('.tile')[3], man = s.b.soldier(s.b.squads[3].soldierIds[0]), pips = () => tile.querySelectorAll('i').filter(shown).length, n = pips(); assert.ok(!tile.classList.contains('is-hit'));
  man.state = 'dead'; s.frame(); assert.equal(pips(), n - 1); assert.ok(tile.classList.contains('is-hit')); assert.equal(tile.getAttribute('data-state'), 'bad'); s.b.time += 6; s.frame(); assert.ok(!tile.classList.contains('is-hit'));
  const other = s.b.soldier(s.b.squads[3].soldierIds[1]); other.firingUntil = s.b.time + 0.3; s.frame(0.01); assert.ok(tile.classList.contains('is-firing')); other.firingUntil = 0; s.frame(0.01); assert.ok(!tile.classList.contains('is-firing'));
});
test('the head selects a whole task force, and groups are tabs with a plus only while somebody is selected', () => {
  const s = inBattle(); s.q('.rail-pick').click(); assert.equal(s.last('selectSquads')[1].length, 10); assert.ok(!shown(s.q('.rail-teams'))); s.view.selected.add('s1'); s.frame(); assert.ok(shown(s.named('Store the selection'))); s.named('Store the selection').click(); assert.ok(s.last('storeTeam'));
  s.view.selected.clear(); s.view.teams = { 4: { ids: ['s1', 's2'] } }; s.frame(); assert.equal(s.named('Store the selection'), undefined); const tab = s.q('.rail-tab'); assert.equal(tab.textContent, '4'); tab.click(); assert.deepEqual(s.last('pickTeam'), ['pickTeam', 4, false]);
});
test('the strip is about one squad with a card for every man, or about several', () => {
  const s = inBattle(); s.view.selected.add('s2'); s.frame(); assert.ok(s.q('.sel').textContent.includes(s.b.squads[1].name)); assert.equal(s.all('.card').filter(e => shown(e) && e.tagName === 'LI').length, s.b.squads[1].soldierIds.length);
  s.view.selected.add('s3').add('s4'); s.frame(); assert.match(s.q('.sel-many').textContent, /^3 squads/); assert.equal(s.all('.sel-pick').length, 3); s.all('.sel-pick')[1].click(); assert.deepEqual(s.last('select'), ['select', 's3', false]); s.view.selected.clear(); s.frame(); assert.ok(!shown(s.q('.sel')));
});
test('reinforcements: who is on the way with a number on the button, who can be sent, and one line when nobody can', () => {
  const s = inBattle(), b = s.named('Reinforcements'), count = s.q('.top-count'); assert.ok(!shown(count)); b.click(); assert.match(s.q('.reinforcements').textContent, /Nobody is near enough to come/);
  s.state.columns = [{ key: 'a', side: 'blue', title: 'Task Force Viper, 6 squads', note: 'here in 2:10' }, { key: 'r', side: 'red', title: 'Enemy column', note: 'reported heavy' }]; s.state.helpers = [{ id: 'g7', name: 'Task Force Arrow', squads: 5, covers: [], eta: '4:05' }]; s.frame();
  assert.equal(count.textContent, '1', 'the enemy column is no help'); const text = s.q('.reinforcements').textContent; assert.match(text, /Viper, 6 squadshere in 2:10/); assert.match(text, /Arrow5 squads4:05/); assert.doesNotMatch(text, /Enemy/); s.named('Send Task Force Arrow').click(); assert.deepEqual(s.last('worldCommand')[1], { type: 'move', groupId: 'g7', to: 'x1' });
  s.key('KeyI', 'i'); s.frame(); assert.match(s.q('.situation').textContent, /Enemy columnreported heavy/);
});
test('the flags show who holds what, with a ring while both want it', () => {
  const s = inBattle(); assert.deepEqual(s.all('.flag-ring').map(f => f.getAttribute('data-owner')), ['both', 'blue', s.b.objectives[2].progress ? 'both' : 'none']); assert.equal(s.all('.flag-ring')[0].style['--ours'], '30%'); assert.match(s.q('.goals').getAttribute('aria-label'), /The church: contested\. The mill: ours/);
});
test('the radio says only what matters, one line in two seconds, three at most, and a click goes there', () => {
  const line = (tone, text, more = {}) => ({ tone, text, world: false, ...more }); assert.deepEqual([line('contact', 'x'), line('info', 'Moving to the mill.'), line('info', 'Reinforcements are on the field.'), line('dim', 'x'), line('bad', 'x', { world: true })].map(matters), [true, false, true, false, false]);
  const s = inBattle(), say = (tone, text, i = 1) => s.ui.radio([{ t: 'radio', side: 'blue', squadId: s.b.squads[i].id, text, tone, time: s.b.time, territoryId: 'x1' }]), lines = () => s.all('.radio-line').map(l => l.textContent);
  say('contact', 'three men at the barn'); say('bad', 'Emil is down'); say('info', 'we are moving', 2); s.frame(); assert.equal(lines().length, 1); assert.match(lines()[0], /Emil is down/, 'the worst news first'); s.frame(); assert.equal(lines().length, 1); for (let i = 0; i < 11; i++) s.frame(); assert.equal(lines().length, 2);
  s.q('.radio-line').click(); assert.deepEqual(s.last('focusSquad'), ['focusSquad', s.b.squads[1].id]); for (let i = 0; i < 45; i++) s.frame(); assert.equal(lines().length, 0, 'gone after six seconds, the log still has them'); assert.match(s.q('.radio-list').textContent, /We are moving/);
});
test('on the field the radio uses fewer words, and the log and the tooltip keep all of them', () => {
  assert.deepEqual(['Contact. Two men on the open ground west of the farmhouse, 20 metres north-west.', 'Shots from the direction of the hedge north-east of the granary. Cannot see who.', 'We lost our leader near the school, I have the team now.', 'We have lost contact with Sabre 9, near the plant office.', 'Correction. Not a rocket team at the silo, one man.', 'Engine noise from the field north-east of the school.', 'Contact. '].map(brief),
    ['Two men in the open west of the farmhouse, 20 m.', 'Shots from the hedge north-east of the granary.', 'Lost our leader near the school.', 'Lost contact with Sabre 9, near the plant office.', 'Not a rocket team at the silo, one man.', 'Engine noise from the field north-east of the school.', 'Contact. ']);
  const s = inBattle(); s.ui.radio([{ t: 'radio', side: 'blue', squadId: s.b.squads[1].id, text: 'contact. Two men on the open ground west of the farmhouse, 20 metres north-west.', tone: 'contact', time: s.b.time, territoryId: 'x1' }]); s.frame();
  assert.match(s.q('.radio-line').textContent, /Two men in the open west of the farmhouse, 20 m\.$/); assert.match(s.q('.radio-list').textContent, /20 metres north-west/); s.q('.radio-line').focus(); s.q('.radio-line').dispatch('focusin'); assert.match(s.q('.tip').textContent, /20 metres north-west/);
  s.ui.radio([{ t: 'radio', side: 'blue', text: 'Lieutenant: We meet them in front of the mill.', tone: 'contact', time: s.b.time, territoryId: 'x1' }]); for (let i = 0; i < 11; i++) s.frame(); const his = s.all('.radio-line').pop(); assert.equal(his.querySelector('b').textContent, 'Lieutenant'); assert.match(his.textContent, /We meet them/);
});
test('Escape is never used up by the cards of a selected squad: they stay as long as it is selected', () => {
  const s = inBattle(), esc = () => { const e = { code: 'Escape', key: 'Escape', target: document.body, stopped: false, preventDefault() {}, stopImmediatePropagation() { this.stopped = true; } }; s.ui.key(e); return e.stopped; };
  s.view.selected.add('s2'); s.frame(); assert.ok(!esc()); s.view.selected.add('s3'); s.frame(); assert.ok(!esc()); s.view.selected.clear(); s.frame(); assert.ok(!esc());
});
test('a battle has one colour everywhere', () => {
  const b = (phase, delegated = false, winner = null) => ({ phase, sides: { blue: { delegated } }, result: winner && { winner } });
  assert.deepEqual([b('deploy'), b('live'), b('live', true), b('over', false, 'blue'), b('over', true, 'red')].map(x => battleState(x)), ['plan', 'fight', 'led', 'won', 'lost']); assert.equal(battleState(b('live'), { auto: true }), 'led');
});
test('the tip of a button goes as soon as what it opens is there', () => {
  const s = inBattle(), b = s.named('Situation'), tip = () => { b.focus(); b.dispatch('focusin'); const on = shown(s.q('.tip')); b.dispatch('focusout'); return on; }; assert.ok(tip()); b.click(); s.frame(); assert.ok(!tip(), 'it would lie over the dialog'); b.click(); s.frame(); assert.ok(tip());
});
test('the radio has its own place on the map again after it was a dialog in a battle', () => {
  const s = inBattle(); s.key('KeyK', 'k'); s.frame(); const el = s.q('.radio'); assert.match(el.style.left, /px$/); s.key('Escape'); s.frame(); assert.equal(el.style.left, ''); s.key('KeyK', 'k'); s.frame(); s.state.mode = 'world'; s.state.battle = null; s.frame(); assert.equal(el.style.left, '', 'also when he leaves with the dialog open');
});
test('men who walk off the field are no losses: a pale mark each, and the tile does not turn red', () => {
  const s = inBattle(), tile = s.all('.tile')[3], men = s.b.squads[3].soldierIds.map(id => s.b.soldier(id)), marks = () => tile.querySelectorAll('i').filter(shown).map(i => i.getAttribute('data-s')), n = marks().length;
  men[0].state = 'gone'; s.frame(); assert.equal(marks().length, n); assert.equal(marks()[0], 'off'); assert.ok(!tile.classList.contains('is-hit')); men[1].state = 'down'; s.frame(); assert.ok(tile.classList.contains('is-hit'), 'a wounded man is one');
});
test('a tile keeps its place when a squad falls, until the tiles would become too small to hit', () => {
  const s = inBattle(), { ui, b } = s, names = () => ui.rail.tiles.map(t => t.id), mine = [...b.squadsOf('blue')], add = n => { for (let i = mine.length; i < n; i++) mine.push({ ...mine[1], id: `x${i}`, name: `Extra ${i}` }); b.squadsOf = side => (side === 'blue' ? mine : []); }; const was = window.innerHeight; window.innerHeight = 720; b.maxFielded = 20;
  add(22); s.frame(); const before = names(); assert.equal(before.length, 22); mine[2].active = false; s.frame(); assert.deepEqual(names(), before); assert.equal(ui.rail.tiles[2].btn.getAttribute('data-state'), 'gone');
  add(50); s.frame(); assert.ok(!names().includes(mine[2].id), 'no room for the fallen any more'); window.innerHeight = was;
});
test('many batteries are one bar with the share that is ready, a long wait is in minutes, and a plan counts batteries', () => {
  const s = inBattle(), row = s.ui.orders.support.find(q => q.kind === 'artillery'), set = tubes => { s.b.battery = () => ({ ready: tubes.filter(t => t.state === 'ready').length, total: tubes.length, missions: 45, max: 45, next: 223, tubes }); s.frame(); }, tube = (i, state) => ({ id: `t${i}`, state, part: 0.5, wait: 223, missions: 3, name: 'x', place: 'y' });
  set(Array.from({ length: 15 }, (_, i) => tube(i, i < 6 ? 'ready' : 'reload'))); assert.equal(row.dots.querySelectorAll('b').length, 1); assert.equal(row.dots.querySelector('i').style.width, '40%'); assert.equal(row.left.textContent, '45');
  set([tube(1, 'reload'), tube(2, 'reload')]); assert.equal(row.dots.querySelectorAll('b').length, 2); assert.equal(row.left.textContent, '4m');
  s.b.phase = 'deploy'; s.b.spec.attacker = 'blue'; s.b.sides.blue.planned = [{ kind: 'artillery', x: 1, y: 1, n: 15 }, { kind: 'rockets', x: 1, y: 1, n: 10 }]; s.frame(); assert.equal(row.eta.textContent, 'x 15'); assert.match(s.q('.deploybar').textContent, /Opening fire: 25 batteries\./);
});
test('while squads are placed the camera keeps the ground above the bar for it, and the tips take the side where that ground is not, once', () => {
  const s = inBattle({ phase: 'deploy' }), low = s.ui.margins().bottom; s.b.phase = 'live'; assert.ok(low > s.ui.margins().bottom + 40); s.b.phase = 'deploy';
  const { ui } = s, W = window.innerWidth, card = ui.coach.el, at = () => ui.left.getAttribute('data-at'); card.getBoundingClientRect = () => ({ width: 240, height: 110, left: 0, top: 0 });
  const aside = (ground, name = 'a') => { s.b.spec.id = name; show(card, true); ui.tipsAside({ ground }, s.b); return at(); };
  assert.equal(aside(null), null); assert.ok(!shown(card), 'not there while the camera still flies'); assert.equal(aside([[W / 2, 300, 200, 200]]), null, 'nothing in the way'); assert.ok(shown(card)); assert.equal(aside([[0, 0, 300, 900]]), null, 'it stays, whatever moves under it');
  assert.equal(aside([[0, 0, 300, 900]], 'b'), 'right'); s.b.phase = 'live'; assert.equal(aside(null, 'b'), 'right', 'also when it begins'); ui.coach.unfold(false); assert.equal(aside(null, 'b'), 'right', 'and when it folds'); assert.ok(shown(card)); assert.equal(aside(null, 'a'), null, 'every battle keeps its own'); ui.tipsAside({}, null); assert.equal(at(), null, 'on the map it has its own place');
});
test('a tip folds to its title after twenty seconds of fighting, and a click on the title opens it', () => {
  const s = inBattle(); store.set('lkp.coach', '0'); s.ui.coach.at = [4, 3, 1]; s.ui.coach.off = false; const el = s.q('.coach'), run = n => { for (let i = 0; i < n * 5; i++) s.frame(); }, folded = () => el.classList.contains('is-folded');
  run(10); assert.ok(shown(el)); assert.ok(!folded()); s.state.paused = true; run(30); assert.ok(!folded(), 'there is time to read while the clock stands still'); s.state.paused = false; s.ui.coach.at = [4, 3, 1]; run(22); assert.ok(folded()); s.ui.coach.title.click(); s.frame(); assert.ok(!folded());
});
test('a radio line gets thin while an enemy in sight is behind it, and plates keep clear of the lines', () => {
  const s = inBattle(), n = s.ui.covers.length; s.ui.radio([{ t: 'radio', side: 'blue', squadId: s.b.squads[1].id, text: 'Emil is down', tone: 'bad', time: s.b.time, territoryId: 'x1' }]); s.frame(); const line = s.q('.radio-line'); line.getBoundingClientRect = () => ({ left: 900, top: 600, width: 300, height: 20 }); let foe = true; const asked = []; s.state.foeUnder = box => { asked.push(box); return foe; };
  s.frame(); assert.deepEqual(asked[0], [900, 600, 300, 20]); assert.ok(line.classList.contains('is-thin')); assert.ok(s.ui.covers.some(c => c[0] === 900 && c[2] === 300)); foe = false; s.frame(); assert.ok(!line.classList.contains('is-thin'));
});
