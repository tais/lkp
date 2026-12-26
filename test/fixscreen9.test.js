// The repairs of round nine: nothing jumps, nothing lies, and what you click is what you get.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, shown, El } from './ui.dom.js';
import { fakeBattle, gameActions } from './ui.fakes.js';

const { win, store } = installDom();
const { UI } = await import('../src/ui/ui.js');
const { lostRide } = await import('../src/ui/hand.js');
const { unitIcon } = await import('../src/ui/icons.js');
const { strikeOut } = await import('../src/render/sprites.js');
const { createWorld } = await import('../src/world/world.js');
const { UNIT_TYPES, KITS } = await import('../src/data/units.js');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

let clock = 0; performance.now = () => clock * 1000;
function setup({ battle = null, ...over } = {}) {
  store.clear(); store.set('lkp.coach', 'done'); store.set('lkp.guide', 'done'); document.body.replaceChildren(); win.listeners = {}; const root = new El('div'), calls = []; document.body.append(root); const world = createWorld(4711, { size: 'small' });
  const names = 'order cancel go toggleGoCode support begin withdraw delegate select selectSquads storeTeam pickTeam dropTeam focusSquad focusBattle focusTerritory zoomOut setSpeed togglePause toggleMute worldCommand openDebrief autoResolve menu replay setFloor'.split(' ');
  const view = { selected: new Set(), selectedGroup: null, selectedTerritory: null, teams: {}, time: 0 }, state = { mode: battle ? 'battle' : 'world', world, battle, battles: battle ? [battle] : [], waiting: [], territory: battle ? { id: battle.spec.territoryId, name: battle.spec.name } : null, view, speed: 1, paused: false, clockText: 'Day 1  06:20', started: true, timeLimit: 900, forces: null, columns: [], helpers: [], threats: [], ...over };
  const ui = new UI(root, { ...Object.fromEntries(names.map(n => [n, (...a) => { calls.push([n, ...a]); return { ok: true }; }])), ...gameActions(state) }), frame = (dt = 0.2) => { clock += dt; ui.update(state); }; frame();
  return { ui, root, world, state, view, frame, b: battle, q: s => root.querySelector(s), all: s => root.querySelectorAll(s), last: n => calls.filter(c => c[0] === n).pop() };
}
const inBattle = opts => setup({ battle: fakeBattle(opts) });
function many(s, n, forces) { const own = s.b.squadsOf('blue'), list = Array.from({ length: n }, (_, i) => ({ ...own[i % own.length], id: `q${i}`, name: `Castle ${i + 1}`, groupId: `g${i % forces}`, active: true })); s.b.squadsOf = side => (side === 'blue' ? list : []); s.b.maxFielded = 20; return list; }
// Fingers let go of Shift before the mouse button: the press had it, the click does not.
const early = el => { el.dispatch('pointerdown', { shiftKey: true }); win.dispatch('pointerup'); el.dispatch('click', { detail: 1, shiftKey: false }); };

test('Shift let go together with the mouse still adds: tiles, heads and the signs of several squads', () => {
  const s = inBattle(); early(s.all('.tile')[2]); assert.deepEqual(s.last('select'), ['select', s.b.squads[2].id, true]); s.all('.tile')[1].dispatch('pointerdown', {}); win.dispatch('pointerup'); s.all('.tile')[1].dispatch('click', { detail: 1 }); assert.deepEqual(s.last('select'), ['select', s.b.squads[1].id, false]);
  early(s.q('.rail-pick')); assert.equal(s.last('selectSquads')[2], true); s.view.selected.add('s2').add('s3'); s.frame(); early(s.all('.sel-pick')[1]); assert.deepEqual(s.last('select'), ['select', 's3', true]);
});
test('a crew without its vehicle has the old sign struck out, and one word about it in the bar', () => {
  const s = inBattle(), q = s.b.squads[7], v = s.b.vehicle(q.vehicleId), sign = c => s.q(c).innerHTML; assert.equal(q.type, 'tank'); assert.equal(lostRide(s.b, q), ''); s.view.selected.add('s8'); s.frame(); assert.equal(sign('.sel-sign'), unitIcon('tank')); assert.ok(!/lost/.test(s.q('.sel-text').textContent));
  v.state = 'destroyed'; q.dismounted = true; for (const id of q.soldierIds) s.b.soldier(id).crew = false; s.frame(); assert.equal(lostRide(s.b, q), 'Tank lost'); assert.match(s.q('.sel-text').textContent, /^Tank lost\. ./); assert.equal(sign('.sel-sign'), unitIcon('tank', true)); assert.notEqual(unitIcon('tank', true), unitIcon('tank'));
  const tile = s.ui.rail.tiles[7]; assert.equal(tile.sign.innerHTML, unitIcon('tank', true)); assert.match(tile.btn.getAttribute('aria-label'), /Tank lost/); s.view.selected.add('s2'); s.frame(); assert.equal(s.all('.sel-pick').filter(e => e.innerHTML === unitIcon('tank', true)).length, 1);
  assert.deepEqual(['ifv', 'truck', 'aa', 'rifle'].map(type => lostRide(s.b, { type, dismounted: true })), ['IFV lost', 'Truck lost', 'Vehicle lost', '']); assert.equal(lostRide({ vehicle: () => ({ state: 'abandoned' }) }, { type: 'tank', vehicleId: 'v1' }), 'Tank lost');
  let lines = 0; const ctx = { save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() { lines++; } }; strikeOut(ctx, { type: 'tank' }, 0, 0, 5); assert.equal(lines, 0); strikeOut(ctx, { type: 'tank', dismounted: true }, 0, 0, 5); assert.ok(lines > 0, 'and on the map');
});
test('a kit has a button exactly where the world sells it, and trucks have none', () => {
  const s = setup(), w = s.world, g = w.groups.find(q => q.side === 'blue' && !q.move); w.sides.blue.points = 9000;
  for (const type of Object.keys(UNIT_TYPES).filter(t => UNIT_TYPES[t].sides.includes('blue'))) { g.squads.length = 0; g.squads.push(w.newSquad('blue', type, g)); s.view.selectedGroup = g.id; s.frame(); const row = s.q('.roster-line').querySelectorAll('.kit-sq'); Object.keys(KITS).forEach((kit, i) => assert.equal(shown(row[i]), w.kitCost(g.id, kit).squads > 0, `${type} ${kit}`)); if (type === 'truck') assert.ok(!row.some(shown)); }
});
test('the signs in the head stand above the column they buy for', () => {
  const s = setup(), w = s.world, g = w.groups.find(q => q.side === 'blue' && !q.move); g.squads.length = 0; for (const t of ['rifle', 'tank']) g.squads.push(w.newSquad('blue', t, g)); s.view.selectedGroup = g.id; s.frame();
  const at = el => Object.fromEntries(el.querySelectorAll('.kit-sq').filter(shown).map(k => [k.getAttribute('aria-label').split(',')[0], k._sty['grid-column']])), head = at(s.q('.group-card').querySelector('.is-all')); assert.equal(new Set(Object.values(head)).size, 5);
  for (const l of s.all('.roster-line')) for (const [kit, col] of Object.entries(at(l))) assert.equal(head[kit], col, kit);
});
test('a squad nobody announced goes last, so the task forces below its own do not move', () => {
  const s = inBattle(), list = many(s, 9, 3), order = () => s.ui.rail.tiles.map(t => t.id); s.ui.rail.battle = null; s.frame(); const before = order(); list.push({ ...list[0], id: 'new', name: 'Castle 10' }); s.frame(); assert.deepEqual(order(), [...before, 'new']); assert.equal(s.all('.rail-head').length, 4); s.all('.rail-pick')[3].click(); assert.deepEqual(s.last('selectSquads')[1], list.filter(q => q.groupId === 'g0').map(q => q.id), 'both heads mean the whole task force');
  s.b.sides.blue.reserves = [{ roster: { id: 'r1', groupId: 'g1', type: 'mg' } }]; s.frame(); assert.deepEqual(order(), [...before, 'new']); const late = s.all('.rail-late').filter(shown); assert.equal(late.length, 1); assert.equal([...s.ui.rail.forces.rows.keys()].pop(), 'g1+', 'his empty place is the last one'); s.b.sides.blue.reserves = []; list.push({ ...list[1], id: 'r1', name: 'Harbour 9' }); s.frame(); assert.deepEqual(order(), [...before, 'new', 'r1']);
  const t = inBattle(), two = many(t, 4, 2); t.ui.rail.battle = null; t.frame(); two.push({ ...two[1], id: 'new' }); t.frame(); assert.equal(t.all('.rail-head').length, 2, 'the last one simply grows'); assert.equal(t.ui.rail.tiles.at(-1).id, 'new');
});
test('panels keep room for their scroll bar, and no line of a card is squeezed', () => {
  const gutter = css.split('\n').find(l => /scrollbar-gutter: stable/.test(l) && /\.group-card/.test(l)); assert.ok(gutter); for (const c of ['.territory', '.group-card', '.groups', '.radio-list', '.places']) assert.ok(gutter.includes(c), c); assert.match(css, /\.group-card > \*, \.territory > :not\(\.stacks, \.comers\) \{ flex: none; \}/); assert.match(css, /\n\.radio \{ margin-top: auto; flex: none;/);
});
test('Begin and the cards of a squad have a place each, whether the other is there or not', () => {
  const rule = css.match(/\n\.deploybar \{([^}]*)\}/)[1], rem = re => Number(css.match(re)[1]); assert.match(rule, /position: absolute/); const low = Number(/bottom: calc\(([\d.]+)rem/.exec(rule)[1]);
  assert.equal(Math.round(low * 100), Math.round((rem(/\.sel-one \{ display: flex; height: ([\d.]+)rem/) + rem(/\n\.key \{[^}]*height: ([\d.]+)rem/) + 2 * rem(/\.foot-bar \{[^}]*gap: ([\d.]+)rem/)) * 100), 'above the keys and the cards, with the gaps between them');
});
