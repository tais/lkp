// Round nine of the screen: one column of tiles, a top bar in which nothing moves, and rows whose parts stand under each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, shown, El } from './ui.dom.js';
import { fakeBattle, gameActions } from './ui.fakes.js';

const { win, store } = installDom();
const { UI } = await import('../src/ui/ui.js');
const { tileSize } = await import('../src/ui/rail.js');
const { createWorld } = await import('../src/world/world.js');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

let clock = 0; performance.now = () => clock * 1000;
function setup({ battle = null, ...over } = {}) {
  store.clear(); store.set('lkp.coach', 'done'); store.set('lkp.guide', 'done'); document.body.replaceChildren(); win.listeners = {}; const root = new El('div'), calls = []; document.body.append(root); const world = createWorld(4711, { size: 'small' });
  const names = 'order cancel go toggleGoCode support begin withdraw delegate select selectSquads storeTeam pickTeam dropTeam focusSquad focusBattle focusTerritory zoomOut setSpeed togglePause toggleMute worldCommand openDebrief autoResolve menu replay setFloor'.split(' ');
  const view = { selected: new Set(), selectedGroup: null, selectedTerritory: null, teams: {}, time: 0 }, state = { mode: battle ? 'battle' : 'world', world, battle, battles: battle ? [battle] : [], waiting: [], territory: battle ? { id: battle.spec.territoryId, name: battle.spec.name } : null, view, speed: 1, paused: false, clockText: 'Day 1  06:20', started: true, timeLimit: 900, forces: null, columns: [], helpers: [], threats: [], ...over };
  const ui = new UI(root, { ...Object.fromEntries(names.map(n => [n, (...a) => { calls.push([n, ...a]); return { ok: true }; }])), ...gameActions(state) }), frame = (dt = 0.2) => { clock += dt; ui.update(state); }; frame();
  return { ui, root, world, state, view, frame, b: battle, q: s => root.querySelector(s), all: s => root.querySelectorAll(s) };
}
const kids = e => e.childNodes.filter(c => c instanceof El);
const inBattle = opts => setup({ battle: fakeBattle(opts) }), home = w => w.groups.find(g => g.side === 'blue' && !g.move), rule = s => { const m = css.match(new RegExp(`(?:^|\\n)${s.replace(/[.\\ >]/g, c => (c === ' ' ? ' ' : `\\${c}`))} \\{([^}]*)\\}`)); assert.ok(m, `${s} is in style.css`); return m[1]; };
// A battle with as many squads as you like, in so many task forces.
function many(s, n, forces) { const own = s.b.squadsOf('blue'), list = Array.from({ length: n }, (_, i) => ({ ...own[i % own.length], id: `q${i}`, name: `Castle ${i + 1}`, groupId: `g${i % forces}`, active: true })); s.b.squadsOf = side => (side === 'blue' ? list : []); s.b.maxFielded = 20; return list; }

test('twenty squads in four task forces fit in one column from 720 pixels up, and stay easy to hit', () => {
  for (const [h, rem] of [[720, 13.42], [768, 13.9], [900, 14.48], [1080, 16.64]]) for (const [n, f] of [[5, 1], [7, 2], [14, 2], [20, 3], [20, 4]]) {
    const { tile, most, head } = tileSize(n, f, h, rem), end = 2.9 * rem + 8 + f * (head + 2) + (f - 1) * 5 + n * (tile + 2); assert.ok(tile >= 24, `${n} squads at ${h}: ${tile}`); assert.ok(most >= n); assert.ok(end + 24 <= h, `${n} squads at ${h} end at ${Math.round(end)}`); if (n <= 14 || h >= 900) { assert.equal(tile, 34); assert.equal(head, 18, 'with room for it the head is easy to hit'); } assert.ok(head >= 16);
  }
});
test('the sizes in rail.js are those in style.css', () => {
  assert.match(rule('.rail-head'), /height: var\(--head, 18px\); margin-bottom: 2px/); assert.match(rule('.rail-tiles'), /gap: 2px/); assert.match(rule('.rail-forces'), /gap: 5px/); assert.match(rule('.rail'), /width: 44px/); assert.ok(!/is-wide/.test(css));
});
test('a tile is as high at the end as at the beginning: who is still to come is counted, and the fallen stay', () => {
  const was = window.innerHeight; window.innerHeight = 720; const s = inBattle(), list = many(s, 16, 2), size = () => s.ui.rail.el.style['--tile'] ?? s.ui.rail.el._sty['--tile']; s.b.sides.blue.reserves = Array.from({ length: 4 }, (_, i) => ({ roster: { id: `r${i}`, groupId: 'g0', type: 'mg' } }));
  s.ui.rail.battle = null; s.frame(); const first = size(), places = () => { const f = [...s.ui.rail.forces.rows.values()][0]; return f.list.rows.size + kids(f.late).length; }; assert.equal(places(), 12, 'an empty place for each of them'); list[3].active = false; s.frame(); assert.equal(size(), first);
  while (s.b.sides.blue.reserves.length) { const { roster } = s.b.sides.blue.reserves.shift(); list.push({ ...list[0], ...roster, name: 'Arrow 1', active: true }); s.frame(); assert.equal(size(), first); assert.equal(places(), 12); } assert.equal(s.ui.rail.tiles.length, 20); window.innerHeight = was;
});
test('when more come than there is room for, one of the fallen makes room for each of them, and he does not come back', () => {
  const was = window.innerHeight; window.innerHeight = 720; const s = inBattle(), list = many(s, 20, 4), ids = () => s.ui.rail.tiles.map(t => t.id), { most } = tileSize(99, 5); s.ui.rail.battle = null; s.frame(); for (const i of [2, 5, 9]) list[i].active = false; s.frame(); assert.equal(ids().length, 20); // five heads: who comes on top of what was counted stands under a head of his own at the end
  while (list.length < most + 1) list.push({ ...list[0], id: `n${list.length}`, active: true }); s.frame(); assert.equal(ids().length, most); assert.ok(!ids().includes('q2')); assert.ok(ids().includes('q5')); list[0].active = false; s.frame(); assert.ok(!ids().includes('q2')); assert.ok(ids().includes('q0')); window.innerHeight = was;
});
test('the head of a task force keeps its shape when nobody of it is left', () => {
  const s = inBattle(), list = many(s, 6, 2); s.frame(); for (const q of list) if (q.groupId === 'g1') q.active = false; s.frame(); const heads = [...s.ui.rail.forces.rows.values()]; assert.ok(shown(heads[1].lead)); assert.ok(heads[1].lead.classList.contains('is-void')); assert.ok(!heads[0].lead.classList.contains('is-void')); assert.match(rule('.rail-lead.is-void'), /visibility: hidden/);
});
test('the group with the time has the same parts in the same order whatever the state, and one width', () => {
  const s = inBattle(), parts = () => kids(s.q('.time')).map(c => c.className.split(' ').filter(n => !/^is-/.test(n)).join(' ')), first = parts(); assert.deepEqual(first, ['time-slot', 'square pause', 'square speed', 'square speed', 'square speed']);
  for (const over of [{ paused: true }, { paused: false, speed: 4 }, { mode: 'world', battle: null }, { paused: true }]) { Object.assign(s.state, over); s.frame(); assert.deepEqual(parts(), first); assert.ok(kids(s.q('.time')).every(shown)); assert.equal(kids(s.q('.time-slot')).filter(shown).length, 1, 'the clock or the time left'); assert.equal(shown(s.q('.pause-word')), s.state.paused); }
  assert.match(s.q('.clock').textContent, /^Day 1/); assert.equal(s.q('.clock-hour').textContent, '06:20'); assert.match(rule('.time-slot'), /flex: none; width: [\d.]+rem/); assert.match(rule('.square.pause'), /^ width: [\d.]+rem/); assert.match(rule('.square'), /width: 2\.1rem/);
});
test('what changes its words in the bar has a fixed width, and the number on a button lies on its sign', () => {
  for (const c of ['.odds', '.crumbs', '.stat-value', '.stat-sub', '.crumb-sep + .crumb.is-town']) assert.match(css.slice(css.indexOf(`\n${c} {`)).split('}')[0], /[^-]width: [\d.]+rem/, c); assert.match(rule('.top-count'), /position: absolute/); assert.ok(!/is-tight/.test(css), 'no button loses its word when a third battle begins');
});
test('a town keeps the place of its tab, from the first alarm to the debrief', () => {
  const s = setup(), place = () => Object.fromEntries(s.all('.tab').filter(shown).map(t => [t.querySelector('.tab-name').textContent, t._sty.order])), threat = (id, name) => ({ territoryId: id, name, progress: 0.2, capital: false });
  s.state.threats = [threat('x1', 'Uldam')]; s.frame(); s.state.threats.push(threat('x2', 'Harholt')); s.frame(); const first = place(); s.state.threats = [threat('x2', 'Harholt')]; s.state.battles = [fakeBattle({ name: 'Uldam', territoryId: 'x1' })]; s.frame(); assert.deepEqual(place(), first);
  s.state.battles = []; s.state.waiting = [{ territoryId: 'x1', name: 'Uldam', winner: 'blue' }]; s.state.threats.push({ ...threat('x3', 'Karford'), capital: true }); s.frame(); const now = place(); assert.equal(now.Uldam, first.Uldam); assert.equal(now.Harholt, first.Harholt); assert.ok(+now.Karford > +now.Harholt, 'a new one comes last');
});
test('a row has the same columns for men and vehicles, with and without kits, and every kit its own', () => {
  const s = setup(), g = home(s.world); s.world.sides.blue.points = 900; g.squads.length = 0; for (const k of ['rifle', 'tank', 'battery', 'truck', 'command']) g.squads.push(s.world.newSquad('blue', k, g)); g.squads[0].soldiers.pop(); g.squads[1].kits = ['reactive']; s.view.selectedGroup = g.id; s.frame();
  const lines = s.all('.roster-line'), parts = l => kids(l.querySelector('.roster-row')).filter(shown).map(c => c.className.split(' ')[0]).filter(c => c !== 'bar'), kits = l => l.querySelectorAll('.kit-sq').filter(shown).map(k => k._sty['grid-column']); assert.equal(lines.length, 5);
  for (const l of lines) { assert.deepEqual(parts(l), ['squad-icon', 'squad-tag', 'roster-type', 'men-count', 'xp-box']); assert.ok(shown(l.querySelector('.kit-row')), 'the room for the kits is there without a kit'); }
  assert.deepEqual(lines.map(l => kits(l).join('')), ['2345', '341', '', '', '2345']); assert.equal(lines[0].querySelector('.men-count').textContent, '4/5'); assert.ok(lines[0].querySelector('.men-count').classList.contains('warn')); assert.match(rule('.kit-row'), /grid-template-columns: repeat\(5, calc\(1\.3rem \+ 2px\)\)/); assert.match(rule('.roster-row'), /grid-template-columns: 1\.45rem 1\.15rem minmax\(0, 1fr\) [\d.]+rem [\d.]+rem/);
});
test('Train, Halt and Cancel share one place, and Refill and Train have a column each in the Forces screen', () => {
  const s = setup(), g = home(s.world); s.view.selectedGroup = g.id; s.frame(); const card = s.q('.group-card'), slots = card.querySelector('.card-row').querySelectorAll('.slot'), names = () => slots.map(e => kids(e).filter(shown).map(b => b.textContent.replace(/[\d ].*/, ''))); assert.deepEqual(names(), [['Train'], ['Split']]);
  kids(slots[1])[0].click(); s.frame(); assert.deepEqual(names(), [['Cancel'], ['Tick']]); kids(slots[0]).find(shown).click(); s.frame(); assert.deepEqual(names(), [['Train'], ['Split']]);
  const to = s.world.territories.find(t => t.owner === 'blue' && s.world.link(t.id, g.territoryId)); assert.ok(s.world.command('blue', { type: 'move', groupId: g.id, to: to.id }).ok); s.frame(); assert.deepEqual(names(), [['Halt'], []]);
  s.ui.forces.ctx.raise(null, { groupId: g.id }); s.frame(); for (const b of s.all('.force-buttons')) assert.ok(shown(b), 'its height is there without a button in it'); assert.match(rule('.force-buttons'), /min-height/); assert.match(rule('.force-buttons > :last-child'), /grid-column: 2/);
});
