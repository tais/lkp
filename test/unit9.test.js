// The cards of the squad you have selected, and an order bar on which nothing moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, shown, El, writes } from './ui.dom.js';
import { fakeBattle, gameActions } from './ui.fakes.js';
import { Battle } from '../src/tactical/battle.js';
import { makeSquad, RNG } from '../src/world/roster.js';

const { win, store } = installDom();
const { UI } = await import('../src/ui/ui.js');
const { Strip } = await import('../src/ui/battlePanel.js');
const { mainArm, coverOf } = await import('../src/ui/details.js');
const { armourText, plateWidth } = await import('../src/ui/hull.js');
const { armIcon } = await import('../src/ui/arms.js');
const { createWorld } = await import('../src/world/world.js');

let clock = 0; performance.now = () => clock * 1000;
function inBattle(opts) {
  store.clear(); store.set('lkp.coach', 'done'); store.set('lkp.guide', 'done'); document.body.replaceChildren(); win.listeners = {}; const root = new El('div'), calls = []; document.body.append(root); const b = fakeBattle(opts);
  const names = 'order cancel go toggleGoCode support begin withdraw delegate select selectSquads focusSquad setSpeed togglePause spectate autoResolve setFloor'.split(' '), view = { selected: new Set(), armed: null, armedSupport: null, goCode: false, hoverContact: null, selectedGroup: null, selectedTerritory: null, teams: {}, time: 0 };
  const state = { mode: 'battle', world: createWorld(4711, { size: 'small' }), battle: b, battles: [b], territory: { id: b.spec.territoryId, name: b.spec.name }, view, speed: 1, paused: false, clockText: 'Day 1  06:20', started: true, timeLimit: 900, forces: null, columns: [], helpers: [] };
  const ui = new UI(root, { ...Object.fromEntries(names.map(n => [n, (...a) => { calls.push([n, ...a]); return { ok: true }; }])), ...gameActions(state) }), frame = (dt = 0.2) => { clock += dt; ui.update(state); }; frame();
  const s = { ui, root, b, view, frame, q: x => root.querySelector(x), all: x => root.querySelectorAll(x).filter(shown), pick: (...ids) => { view.selected.clear(); ids.forEach(i => view.selected.add(i)); frame(); } };
  s.men = () => s.all('.card').filter(e => e.tagName === 'LI'); s.tip = el => { root.dispatch('pointerleave'); el.dispatch('pointerover', { target: el, clientX: ++clock, clientY: 1 }); ui.tooltip.aim(null); ui.tooltip.aim(el, 0); const t = root.querySelector('.tip').textContent; ui.tooltip.hide(); return t; }; return s;
}

test('one click shows every man: his weapon, one word when something is wrong, and the dead stay as a dark card', () => {
  const s = inBattle(); s.pick('s2'); const q = s.b.squads[1], men = s.men(), word = i => men[i].querySelector('.card-word').textContent;
  assert.equal(men.length, q.soldierIds.length); assert.deepEqual(men.map(m => m.querySelector('.man-name').textContent), q.soldierIds.map(id => s.b.soldier(id).name));
  assert.deepEqual([0, 1, 2, 3, 4].map(word), ['Pinned', 'Pinned', 'Dead', 'Down', '']); assert.deepEqual(men.map(m => m.classList.contains('is-out')), [false, false, true, true, false]);
  assert.equal(men[2].getAttribute('data-s'), 'dead'); assert.equal(men[2].querySelector('.card-arm').innerHTML, armIcon('lmg')); assert.notEqual(armIcon('lmg'), armIcon('carbine'));
  const last = s.b.soldier(q.soldierIds[4]); last.weapon.mag = last.weapon.ammo = 0; s.frame(); assert.equal(word(4), 'Empty'); last.health = 40; s.frame(); assert.equal(word(4), 'Hit'); assert.match(s.tip(men[4]), new RegExp(`${last.name}.*Carbine, empty\\. .*still in it`)); assert.equal(s.men().length, 5, 'nobody leaves his place');
});
test('who fires lights up in the same frame, not at the next slow refresh', () => {
  const s = inBattle(); s.pick('s3'); const man = s.b.soldier(s.b.squads[2].soldierIds[1]), card = s.men()[1]; man.firingUntil = s.b.time + 0.3; s.frame(0.01); assert.ok(card.classList.contains('is-firing')); assert.equal(s.men().filter(c => c.classList.contains('is-firing')).length, 1); man.firingUntil = 0; s.frame(0.01); assert.ok(!card.classList.contains('is-firing'));
});
test('launchers and grenades are counted, and a kind of load nobody has is not there', () => {
  const s = inBattle(); s.b.squads[6].soldierIds.forEach((id, i) => { const m = s.b.soldier(id); m.frags = i; m.smokes = 1; if (!i) Object.assign(m.weapon, { key: 'atgm', mag: 1, ammo: 3 }); }); s.pick('s7'); const [a, b] = s.men(), loads = c => c.querySelectorAll('.load').filter(shown).map(l => `${l.getAttribute('data-k')} ${l.textContent}`);
  assert.equal(a.querySelector('.card-count').textContent, '4'); assert.ok(shown(a.querySelector('.card-shell'))); assert.ok(!shown(b.querySelector('.card-shell'))); assert.equal(b.querySelector('.card-count').textContent, '', 'a rifle has a bar and no number'); assert.deepEqual(loads(a), ['frag 0', 'smoke 1']); assert.deepEqual(loads(b), ['frag 1', 'smoke 1']);
});
test('a vehicle: what it can fire, what is broken as far as the game knows it, and its crew', () => {
  const s = inBattle(), q = s.b.squads[7], v = s.b.vehicle(q.vehicleId); Object.assign(v, { hp: 200, maxHp: 480, smokes: 2, reactive: true, weapons: [{ key: 'tankgun', mag: 1, ammo: 20, reload: 0 }, { key: 'gpmg', mag: 0, ammo: 50, reload: 3 }] }); q.roster.kits = ['reactive']; s.pick('s8');
  const guns = s.all('.hull-gun'), word = s.q('.hull-word'); assert.deepEqual(guns.map(g => g.querySelector('.card-count').textContent), ['21', '50']); assert.ok(guns[1].querySelector('.bar').classList.contains('is-loading')); assert.equal(word.textContent, ''); assert.equal(s.men().length, 4); assert.ok(s.men().every(c => c.classList.contains('is-crew') && !shown(c.querySelector('.card-arm'))), 'a crew has no rifles at the ready');
  const plate = () => s.all('.load').find(l => l.getAttribute('data-k') === 'plate'); assert.ok(!plate().classList.contains('is-out')); v.reactive = false; v.state = 'immobile'; s.frame(); assert.ok(plate().classList.contains('is-out')); assert.equal(word.textContent, 'Track lost'); assert.match(s.tip(s.q('.hull')), /Hull 42%\. It cannot move: a track is gone\. The front stops launcher rockets, sides and rear only autocannons\./);
  v.state = 'destroyed'; s.frame(); assert.equal(word.textContent, 'Destroyed'); q.dismounted = true; q.soldierIds.forEach((id, i) => { const m = s.b.soldier(id); if (i) m.crew = false; else m.state = 'dead'; }); s.frame(); assert.ok(!shown(s.q('.hull')), 'whoever got out is a man on foot'); assert.ok(s.men().every(c => shown(c.querySelector('.card-arm')) && !c.classList.contains('is-crew')), 'also the one who did not');
  assert.ok(plateWidth(700) > plateWidth(220) && plateWidth(220) > plateWidth(90)); assert.match(armourText('truck'), /only rifles|stops rifles/);
});
test('the whole squad: nerve, fire, cover and the range of the weapon it is there for', () => {
  const s = inBattle(); s.pick('s5'); const g = k => s.all('.gauge').find(e => e.getAttribute('data-k') === k), wide = k => g(k).querySelector('i').style.width; assert.match(g('range').textContent, /210 m/); assert.equal(wide('nerve'), '75%'); assert.equal(wide('fire'), '30%');
  for (const id of s.b.squads[4].soldierIds) s.b.soldier(id).cover = 0.75; s.frame(); assert.equal(wide('cover'), '75%'); assert.match(s.tip(g('cover')), /In good cover/); s.pick('s8'); assert.ok(g('cover').hasAttribute('data-off'), 'a vehicle has armour');
  const men = keys => keys.map((key, i) => ({ id: i, state: 'ok', weapon: { key } })), arm = list => mainArm(null, { vehicleId: null }, list); assert.equal(arm(men(['carbine', 'carbine', 'lmg'])), 'lmg'); assert.equal(arm(men(['smg', 'smg', 'shotgun', 'carbine'])), 'smg', 'one shotgun does not make the range of a team'); const hit = men(['gpmg', 'carbine', 'carbine']); hit[0].state = 'dead'; assert.equal(arm(hit), 'carbine'); assert.equal(arm([]), null);
  assert.equal(coverOf({ map: { cover: () => 0.6 } }, { moving: true, facing: 0, x: 1, y: 1, cover: 0.1 }), 0.6); assert.equal(coverOf({}, { moving: false, cover: 0.1 }), 0.1);
});
test('several squads are a row of signs in the same frame, and nothing is there without a selection', () => {
  const s = inBattle(); s.pick('s2', 's3', 's4'); assert.equal(s.all('.sel-pick').length, 3); assert.ok(!shown(s.q('.sel-one'))); s.pick('s3'); assert.ok(shown(s.q('.sel-one'))); assert.ok(!shown(s.q('.sel-many'))); s.pick(); assert.ok(!shown(s.q('.sel')));
});
test('while nothing changes the cards write nothing', () => {
  const s = inBattle(); for (const id of ['s2', 's8', 's10']) { s.pick(id); s.frame(); const n = writes.n; for (let i = 0; i < 12; i++) s.frame(0.1); assert.equal(writes.n - n, 0, id); }
});
test('no key ever leaves its place: whoever is not there keeps it, in the page and in the style', () => {
  const s = inBattle(), keys = () => s.q('.orderbar').querySelectorAll('.key').map(k => k.getAttribute('aria-label').split(',')[0]), all = keys(); assert.equal(all.length, 16); s.pick('s2'); assert.deepEqual(keys(), all); s.pick('s2', 's3'); assert.deepEqual(keys(), all); s.b.hasSupport = () => false; s.frame(); assert.deepEqual(keys(), all);
  assert.equal(s.ui.orders.el.childNodes.length, 3, 'orders, go-code, guns'); assert.ok(s.ui.orders.calls.hasAttribute('hidden')); const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8'); assert.match(css, /\.orderbar \.key-group\[hidden\], \.orderbar \.key\[hidden\] \{ display: flex !important; visibility: hidden; \}/); assert.doesNotMatch(css, /animation: grow/);
  const foot = s.q('.foot-bar').childNodes; assert.deepEqual([...foot].map(e => e.classList.contains('sel') ? 'cards' : e.classList.contains('deploybar') ? 'begin' : 'keys'), ['cards', 'begin', 'keys'], 'Begin lies on the keys, so cards that come and go do not lift it');
});
test('every kind of squad of ours has cards all through a real battle, and looking changes nothing in it', () => {
  const rng = new RNG(5), BLUE = ['rifle', 'mg', 'mortar', 'command', 'tank', 'ifv', 'truck', 'aa', 'drone', 'sniper'], RED = ['regular', 'regular', 'mg', 'rpg', 'militia', 'technical', 'sniper'], forces = { blue: BLUE.map((t, i) => makeSquad(rng, 'blue', t, `Viper ${i}`)), red: RED.map((t, i) => makeSquad(rng, 'red', t, `Boar ${i}`)) };
  const print = b => JSON.stringify([b.tick, b.rng.s, b.soldiers.map(s => [s.x, s.y, s.health, s.weapon.ammo]), b.vehicles.map(v => [v.x, v.y, v.hp])]), world = { groups: [] };
  const play = look => {
    const b = new Battle({ id: 'u9', seed: 5, territoryId: 't1', name: 'Karford', kind: 'village', biome: 'temperate', attacker: 'red', entry: { blue: 'west', red: 'east' }, forces: JSON.parse(JSON.stringify(forces)), supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 12, links: [{ edge: 'west', territoryId: 't0' }, { edge: 'east', territoryId: 't2' }] });
    b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); const strip = look && new Strip({ actions: {} }), words = new Set();
    for (let i = 0; i < 3000 && b.phase === 'live'; i++) { b.step(0.1); if (look && i % 40 === 0) for (const q of b.squadsOf('blue')) { strip.slow({ battle: b, view: { selected: new Set([q.id]) }, world }); strip.fast({ battle: b }); for (const w of strip.el.querySelectorAll('.card-word')) if (shown(w)) words.add(w.textContent); } } return [print(b), words];
  };
  const [a, words] = play(true), [c] = play(false); assert.equal(a, c); assert.ok(words.has('Pinned'), [...words].join());
});
