// The panel of a sector: task forces as small counters of one size, what they are made of as kind and amount, and buttons that stay where they are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, shown, El } from './ui.dom.js';
import { gameActions } from './ui.fakes.js';

const { win, store } = installDom();
const { UI } = await import('../src/ui/ui.js');
const { fillMix, stopsTanks } = await import('../src/ui/troops.js');
const { unitIcon } = await import('../src/ui/icons.js');
const { groupColor } = await import('../src/core/constants.js');
const { createWorld } = await import('../src/world/world.js');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

let clock = 0; performance.now = () => clock * 1000;
function setup() {
  store.clear(); store.set('lkp.coach', 'done'); store.set('lkp.guide', 'done'); document.body.replaceChildren(); win.listeners = {}; const root = new El('div'); document.body.append(root); const world = createWorld(4711, { size: 'small' });
  const names = 'order cancel go toggleGoCode support begin withdraw delegate select selectSquads storeTeam pickTeam dropTeam focusSquad focusBattle focusTerritory zoomOut setSpeed togglePause toggleMute worldCommand openDebrief autoResolve menu replay setFloor'.split(' ');
  const view = { selected: new Set(), selectedGroup: null, selectedGroups: new Set(), selectedTerritory: null, teams: {}, time: 0 }, state = { mode: 'world', world, battle: null, battles: [], waiting: [], territory: null, view, speed: 1, paused: false, clockText: 'Day 1  06:20', started: true, timeLimit: 900, forces: null, coachBattles: 0 };
  const ui = new UI(root, { ...Object.fromEntries(names.map(n => [n, () => ({ ok: true })])), ...gameActions(state) }), frame = (dt = 0.2) => { clock += dt; ui.update(state); }; frame();
  const home = world.territories.find(t => t.id === world.sides.blue.capitalId), tiles = () => root.querySelector('.territory').querySelectorAll('.stack');
  // So many task forces in the capital, each made of what is asked for.
  const put = lists => { const own = () => world.groups.filter(g => g.side === 'blue'); while (own().length < lists.length) world.newGroup('blue', home.id); own().forEach((g, i) => { g.move = null; g.next = null; g.territoryId = i < lists.length ? home.id : world.territories.find(t => t.id !== home.id && t.owner === 'blue').id; if (lists[i]) { g.squads.length = 0; for (const k of lists[i]) g.squads.push(world.newSquad('blue', k, g)); } }); view.selectedTerritory = home.id; frame(); return own().slice(0, lists.length); };
  return { ui, root, world, state, view, frame, home, tiles, put, q: s => root.querySelector(s) };
}
const of = (...types) => types.map(type => ({ type })), many = (n, type) => Array(n).fill(type);
const strip = (squads, opts) => { const el = new El('span'); fillMix(el, squads, opts); return el; };
// 'rifle 3' for a symbol with a number, 'rifle' for one without.
const ICONS = Object.fromEntries('rifle assault mg sniper at mortar engineer drone command battery rockets gunship mrap ifv tank truck aa cmdv'.split(' ').map(t => [unitIcon(t), t]));
const said = el => el.childNodes.map(c => (c.classList.contains('gap') ? 'free' : c.classList.contains('mix') ? [ICONS[c.childNodes[0].innerHTML], c.textContent].filter(Boolean).join(' ') : c.textContent));
const rule = s => { const i = css.indexOf(`\n${s} {`); assert.ok(i >= 0, `${s} is in style.css`); return css.slice(i, css.indexOf('}', i)); };

test('kind and amount: one symbol for a type, a number from two up, what most points went into first, and no empty places', () => {
  assert.deepEqual(said(strip(of('rifle', 'tank', 'rifle', 'tank', 'rifle'))), ['tank 2', 'rifle 3']); assert.deepEqual(said(strip(of(...many(10, 'rockets')))), ['rockets 10']); assert.deepEqual(said(strip(of('gunship'))), ['gunship']); assert.deepEqual(said(strip([])), []);
  assert.deepEqual(said(strip(of('rifle', ...many(8, 'battery')))), ['battery 8', 'rifle']);
});
test('with more types than places the last one says how many squads are left out, and nobody is lost', () => {
  const six = of('rifle', 'rifle', 'command', 'assault', 'mg', 'at', 'sniper'), s = said(strip(six, { places: 5 })); assert.equal(s.length, 5); assert.equal(s[0], 'rifle 2'); assert.equal(s[4], '\u20262');
  assert.equal(said(strip(of('rifle', 'command', 'assault', 'mg', 'at'), { places: 5 })).length, 5); assert.ok(!said(strip(of('rifle', 'command', 'assault', 'mg', 'at'), { places: 5 })).some(t => /\u2026/.test(t)), 'five types fit in five places');
});
test('squads on their way are faint with a plus, and free places are drawn only where they are asked for', () => {
  const el = strip(of('rifle', 'rifle'), { late: of('rifle', 'at', 'at'), free: 5 }); assert.deepEqual(said(el), ['rifle 2', 'at +2', 'rifle +1', ...many(5, 'free')]); assert.equal(el.querySelectorAll('.is-late').length, 2);
  assert.deepEqual(said(strip([], { late: of('tank', 'tank', 'at') })), ['tank 2', 'at'], 'nobody there yet: no plus needed');
});
test('the same squads again touch nothing', () => {
  const el = strip(of('rifle', 'tank')), first = el.childNodes[0]; fillMix(el, of('tank', 'rifle')); assert.equal(el.childNodes[0], first); fillMix(el, of('tank', 'rifle', 'rifle')); assert.notEqual(el.childNodes[0], first);
});
test('a tile has the colour of the map, the number of squads, the short name and what it is made of', () => {
  const s = setup(), [a] = s.put([['tank', 'rifle', 'rifle', 'at']]), t = s.tiles(); assert.equal(t.length, 1); const count = t[0].querySelector('.stack-count'); assert.equal(count.textContent, '4'); assert.equal(count._sty.background, groupColor(a)); assert.equal(t[0].querySelector('.stack-name').textContent, a.name.replace('Task Force ', ''));
  assert.deepEqual(said(t[0].querySelector('.strip')), ['tank', 'rifle 2', 'at']); assert.equal(t[0].querySelectorAll('.gap').length, 0); assert.equal(t[0].querySelectorAll('.stack-sign').filter(shown).length, 0, 'nothing is wrong, so there is no sign');
});
test('what is wrong is a sign: short of supplies, nothing against tanks, in training, hurt, and squads on their way', () => {
  const s = setup(), [a, b, c] = s.put([['rifle', 'rifle'], ['rifle', 'at'], ['battery', 'battery']]), sign = (i, cls) => shown(s.tiles()[i].querySelector(`.${cls}`)), bar = i => shown(s.tiles()[i].querySelector('.bar'));
  assert.equal(stopsTanks(a), 0); assert.ok(sign(0, 'is-soft')); assert.ok(!sign(1, 'is-soft')); assert.ok(!sign(2, 'is-soft'), 'guns never stand on the field'); assert.ok(!bar(1)); assert.ok(!sign(1, 'is-low')); assert.ok(!sign(1, 'is-drill'));
  b.supply = 0.2; b.training = { left: 3, total: 8 }; for (const m of b.squads[0].soldiers.slice(0, 2)) m.status = 'wounded'; s.frame(); assert.ok(sign(1, 'is-low')); assert.ok(sign(1, 'is-drill')); assert.ok(bar(1)); for (const q of c.squads) q.shells = 0; s.frame(); assert.ok(sign(2, 'is-low'));
  assert.equal(s.tiles()[0].querySelector('.stack-more').textContent, ''); assert.ok(s.world.command('blue', { type: 'raise', siteId: s.home.id, units: ['rifle', 'at'], groupId: a.id }).ok); s.frame(); assert.equal(s.tiles()[0].querySelector('.stack-more').textContent, '+2');
  const tip = s.ui.territory.tileTip(b); assert.match(tip.text, /Training, 3 h left/); assert.match(tip.note, /2 wounded/);
});
test('a click chooses one, Shift click adds one, and the chosen ones stand out', () => {
  const s = setup(), [a, , c] = s.put([['rifle'], ['rifle'], ['rifle']]), on = () => s.tiles().map(t => t.classList.contains('is-on')); assert.deepEqual(on(), [false, false, false]);
  s.tiles()[0].click(); s.frame(); assert.equal(s.view.selectedGroup, a.id); assert.deepEqual(on(), [true, false, false]); s.tiles()[2].click({ shiftKey: true }); s.frame(); assert.deepEqual(on(), [true, false, true]); assert.ok(s.view.selectedGroups.has(c.id)); assert.equal(s.tiles()[2].getAttribute('aria-pressed'), 'true');
});
test('when one leaves only the tiles behind it move up, and a new one comes last', () => {
  const s = setup(), own = s.put(Array.from({ length: 6 }, () => ['rifle'])), names = () => s.tiles().map(t => t.querySelector('.stack-name').textContent), first = names(), keep = s.tiles(); own[3].territoryId = s.world.territories.find(t => t.id !== s.home.id && t.owner === 'blue').id; s.frame();
  assert.deepEqual(names(), first.filter((_, i) => i !== 3)); assert.deepEqual(s.tiles().slice(0, 3), keep.slice(0, 3)); s.world.newGroup('blue', s.home.id).squads.push(s.world.newSquad('blue', 'rifle', own[0])); s.frame(); assert.deepEqual(names().slice(0, 5), first.filter((_, i) => i !== 3)); assert.equal(names().length, 6);
});
test('everything that can be pressed stands above everything that grows, and a long list scrolls in its own box', () => {
  const s = setup(); s.put(Array.from({ length: 30 }, () => ['rifle'])); assert.equal(s.tiles().length, 30); const parts = s.q('.territory').childNodes.map(c => c.className.split(' ')[0]), at = c => parts.indexOf(c); assert.ok(at('card-row') < at('works') && at('works') < at('tags') && at('tags') < at('stacks'), parts.join());
  assert.match(rule('.stacks, .territory > .comers'), /flex: 0 1 auto; overflow: hidden auto/); assert.match(rule('.stacks'), /grid-auto-rows: 2\.7rem/); assert.match(rule('.territory > .tags'), /min-height: calc\(3\.9rem \+ 5px\)/); assert.match(rule('.territory > .panel-head'), /flex: none/);
  const [, wide, high, gap] = css.match(/\.stacks \{[^}]*minmax\(0, ([\d.]+)rem\)\); grid-auto-rows: ([\d.]+)rem; gap: ([\d.]+)rem/).map(Number); for (const rem of [13.42, 14.48]) assert.ok((7 * high + 6 * gap) * rem <= 300, 'thirteen in 300 pixels'); assert.ok(wide * 2 <= 18, 'two beside each other in 19 rem');
});
test('the list on the right has kind and amount without empty places, the Forces screen with the free ones', () => {
  const s = setup(), [a, b] = s.put([[...many(8, 'battery')], ['rifle', 'rifle', 'tank']]), row = g => s.q('.groups').querySelectorAll('li').find(e => e.textContent.includes(g.name)); assert.deepEqual(said(row(a).querySelector('.strip')), ['battery 8']); assert.deepEqual(said(row(b).querySelector('.strip')), ['tank', 'rifle 2']);
  s.ui.actions.forces(true, { groupId: b.id }); s.frame(); const rows = s.ui.forces.list.querySelectorAll('.strip'); assert.deepEqual(said(rows[0]), ['battery 8', 'free', 'free']); assert.deepEqual(said(rows[1]), ['tank', 'rifle 2', ...many(7, 'free')]);
  assert.equal(s.ui.forces.places.childNodes.length, 10, 'and the ten places of the one he fills up'); assert.equal(s.ui.forces.places.querySelectorAll('.is-empty').length, 7);
});
