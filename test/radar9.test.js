// The small map in the corner of a battle: what it knows, what it shows, and what a click, the wheel and a right click do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { frames, key, enter, start, game, win, store, errors, toasts } from './game.harness.js';
import { shown } from './ui.dom.js';
import { fakeBattle, hidden } from './ui.fakes.js';

const { groundPixels, seenMarks, toldMarks, radarSight, apart } = await import('../src/ui/radar.js');
const { KEYS, SUPPORT_KEYS } = await import('../src/ui/keys.js');
const { ORDERS } = await import('../src/data/units.js');
const { BattleMap } = await import('../src/tactical/map.js');
const { T } = await import('../src/data/tiles.js');
const { UI } = await import('../src/ui/ui.js');
const radar = game.ui.radar, BOX = { left: 1200, top: 700, width: 200, height: 150, right: 1400, bottom: 850 };
radar.map.getBoundingClientRect = () => BOX;
const spot = (b, x, y) => ({ clientX: BOX.left + x / b.map.w * BOX.width, clientY: BOX.top + y / b.map.h * BOX.height, pointerId: 7 });
const press = (b, x, y, button = 0, more = {}) => { radar.map.dispatch('pointerdown', { ...spot(b, x, y), button, ...more }); radar.map.dispatch('pointerup', { ...spot(b, x, y), button, ...more }); };
const middle = () => { const r = radarSight(game, game.fight); return [r.x + r.w / 2, r.y + r.h / 2]; };
const near = (a, b, d = 1.5) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < d, `${a} is not ${b}`);
const f = start(); enter(f); const b = f.battle; frames(30);

// ---------- what it knows ----------
const bare = { gone: false, state: 'ok' }, foe = (id, x, y, more = {}) => ({ id, squadId: 'r1', side: 'red', x, y, ...bare, ...more });
test('enemies in sight are one mark for each team, vehicles apart, and nobody else is looked at', () => {
  const men = new Map([['a', foe('a', 100, 50)], ['b', foe('b', 104, 50)], ['c', foe('c', 160, 50)], ['d', foe('d', 30, 30, { state: 'dead' })]]), cars = new Map([['v', foe('v', 60, 60, { squadId: 'r2' })]]);
  const world = { visible: { blue: new Set(['a', 'b', 'c', 'd', 'v']) }, soldier: id => { assert.notEqual(id, 'unseen'); return men.get(id); }, vehicle: id => cars.get(id) }; hidden(world, 'soldiers', 'every soldier'); hidden(world, 'vehicles', 'every vehicle'); hidden(world, 'squads', 'every squad'); hidden(world.visible, 'red', 'what the enemy sees');
  assert.deepEqual(seenMarks(world).map(m => [m.x, m.y, m.n, m.car]), [[102, 50, 2, false], [160, 50, 1, false], [60, 60, 1, true]]);
});
test('older reports fade like on the field, and one about somebody in sight is not told twice', () => {
  const c = (x, lastSeen, more = {}) => ({ x, y: 50, lastSeen, visible: false, ...more }), w = { time: 100, sides: { blue: { contacts: [c(10, 98), c(60, 55), c(110, -200), c(150, 90, { visible: true }), c(203, 90), c(240, 80, { heard: true })] } } };
  const t = toldMarks(w, [{ x: 200, y: 52 }]); assert.deepEqual(t.map(m => m.x), [10, 60, 110, 240]); assert.ok(t[0].a > t[1].a && t[1].a > t[2].a && t[2].a > 0.2); assert.deepEqual(t.map(m => m.heard), [false, false, false, true]);
});
test('the whole interface with the radar draws a battle without reading anything of the enemy', () => {
  const root = win.document.createElement('div'), view = { selected: new Set(['s2']), groups: [], time: 0 }, fake = fakeBattle({ name: 'Fog' }), men = fake.soldiers.length; fake.visible.blue.add('r1m0'); let asked = 0;
  const real = fake.soldier; fake.soldier = id => { if (id === 'r1m0') { asked++; return foe(id, 120, 90); } return real(id); };
  const ui = new UI(root, {}), state = { mode: 'battle', world: game.world, battle: fake, battles: [fake], territory: { id: 'x1', name: 'Fog' }, view, speed: 1, started: true, forces: null, radar: { x: 0, y: 0, w: 100, h: 60, shells: [] } };
  for (let i = 0; i < 4; i++) { win.clock += 300; performance.now = () => win.clock; ui.update(state); }
  assert.ok(men && asked > 0); assert.match(ui.radar.map.getAttribute('aria-label'), /^Radar\. 10 squads of ours, 1 of the enemy in sight, 2 older reports\.$/); // the third report is about somebody in sight
});
test('squads in one house stay apart, and nobody else moves', () => {
  const l = apart([{ x: 50, y: 50 }, { x: 50, y: 50 }, { x: 52, y: 50 }, { x: 90, y: 90 }], 6); for (let i = 0; i < 3; i++) { for (let j = 0; j < i; j++) assert.ok(Math.hypot(l[i].x - l[j].x, l[i].y - l[j].y) > 4); assert.ok(Math.hypot(l[i].x - 50.7, l[i].y - 50) < 8); } assert.deepEqual(l[3], { x: 90, y: 90 });
});
test('the ground is the one the battle began with, and shows no trenches', () => {
  const m = new BattleMap(40, 30); for (let x = 0; x < 40; x++) m.set(x, 10, T.ROAD); m.set(5, 20, T.TRENCH); m.set(7, 20, T.TEETH); for (let x = 20; x < 30; x++) for (let y = 14; y < 24; y++) m.set(x, y, T.TREE); m.set(35, 25, T.WATER);
  const g = groundPixels(m, m.tiles), at = (x, y) => [...g.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 3)], land = at(2, 28); assert.equal(g.length, 40 * 30 * 4);
  assert.deepEqual(at(5, 20), land); assert.deepEqual(at(7, 20), land); assert.notDeepEqual(at(3, 10), land); assert.notDeepEqual(at(35, 25), land); assert.ok(at(25, 18)[0] < land[0]);
  const { map } = b, was = groundPixels(map), i = map.tiles.findIndex(t => t === T.ROAD), old = map.tiles[i]; map.tiles[i] = T.GRASS; assert.deepEqual(groundPixels(map), was); map.tiles[i] = old;
});

// ---------- what it does ----------
test('its key is its own, and it stands with the other keys', () => {
  const others = [...Object.values(ORDERS).map(o => o.key), ...Object.values(SUPPORT_KEYS), ...Object.entries(KEYS).filter(([k]) => k !== 'radar').map(([, v]) => v)]; assert.ok(!others.includes(KEYS.radar));
  assert.ok(game.ui.menu.pages.keys.textContent.includes(`${KEYS.radar}Radar map`));
});
test('it is there in a battle, with a frame that is the part of the field on the screen', () => {
  assert.ok(shown(radar.el) && shown(radar.map)); const r = radar.sight, c = game.camera, k = c.zoom / 40; assert.ok(Math.abs(r.w - c.w / k) < 1e-6 && Math.abs(r.h - c.h / k) < 1e-6);
  const [x, y] = [r.x * k, r.y * k], left = (f.territory.x - c.x) * c.zoom + c.w / 2 - b.map.w / 2 * k, top = (f.territory.y - c.y) * c.zoom + c.h / 2 - b.map.h / 2 * k; near([-left, -top], [x, y], 0.01);
});
test('a click and a drag move the view there, and the zoom stays', () => {
  const { zoom } = game.camera; press(b, 60, 50); frames(8); near(middle(), [60, 50]); assert.ok(Math.abs(game.camera.zoom - zoom) < 1e-6);
  radar.map.dispatch('pointerdown', { ...spot(b, 60, 50), button: 0 }); radar.map.dispatch('pointermove', { ...spot(b, 120, 90) }); near(middle(), [120, 90]); radar.map.dispatch('pointerup', { ...spot(b, 120, 90), button: 0 });
  radar.map.dispatch('pointermove', { ...spot(b, 30, 30) }); near(middle(), [120, 90]); // let go is let go
});
test('the wheel zooms the battle as it does on the field', () => {
  const { zoom } = game.camera, e = radar.map.dispatch('wheel', { ...spot(b, 120, 90), deltaY: -240, deltaMode: 0 }); assert.ok(e.defaultPrevented); frames(20); assert.ok(game.camera.zoom > zoom * 1.3); near(middle(), [120, 90], 3);
  radar.map.dispatch('wheel', { ...spot(b, 120, 90), deltaY: 240, deltaMode: 0 }); frames(20); assert.ok(Math.abs(game.camera.zoom / zoom - 1) < 0.02);
  game.camera.zoom = 12 * 40; game.actionsRef.radarLook(120, 90, 0); frames(2); radar.map.dispatch('wheel', { ...spot(b, 5, 5), deltaY: 120, deltaMode: 0 }); frames(20); assert.ok(game.camera.zoom < 12 * 40); near(middle(), [120, 90], 3); // further away keeps the middle, wherever the mouse is
});
test('while you place your squads a right click puts them down there, and with nobody selected it says so', () => {
  assert.equal(b.phase, 'deploy'); game.view.selected.clear(); press(b, 100, 90, 2); assert.match(toasts.at(-1), /Select a squad first/);
  const q = b.squadsOf('blue').find(s => s.active), z = b.zoneOf(q), at = [z.x + z.w / 2, z.y + z.h / 2]; game.view.selected.add(q.id); press(b, ...at, 2); frames(2); assert.ok(Math.hypot(q.x - at[0], q.y - at[1]) < 25); assert.equal(b.log.at(-1).cmd.type, 'deploy');
});
test('in the fight a right click is an order to move, with Shift it queues, and it never fires', () => {
  game.actionsRef.begin(); frames(10); const q = b.squadsOf('blue').find(s => s.active); game.view.selected.clear(); game.view.selected.add(q.id); const n = b.log.length, eye = middle(), to = [b.map.w * 0.55, b.map.h * 0.5];
  press(b, ...to, 2); const { cmd } = b.log.at(-1); assert.ok(b.log.length > n); assert.equal(cmd.order, 'move'); assert.ok(!cmd.queue); near([cmd.x, cmd.y], to, 15); press(b, ...to, 2, { shiftKey: true }); assert.equal(b.log.at(-1).cmd.queue, true); near(middle(), eye);
  assert.ok(radar.pings.some(p => p.kind === 'order')); const m = b.log.length; game.setArmed('fast'); press(b, ...to, 2); assert.equal(b.log.length, m); assert.equal(game.view.armed, null); // first it drops what was armed, as on the field
});

// ---------- short signals ----------
const quiet = () => { radar.rest(); frames(3); };
test('a squad that is hit out of sight gives one ring, and not one after the other', () => {
  game.paused = true; const q = b.squadsOf('blue').find(s => s.active && s.kind !== 'vehicle'), man = b.soldier(q.soldierIds[0]), was = man.health; const look = far => { game.camera.zoom = 9 * 40; game.actionsRef.radarLook(far ? (q.x < b.map.w / 2 ? b.map.w : 0) : q.x, far ? (q.y < b.map.h / 2 ? b.map.h : 0) : q.y, 0); };
  look(false); quiet(); man.health -= 5; frames(3); assert.equal(radar.pings.length, 0, 'he is looking at them');
  look(true); quiet(); man.health -= 5; frames(3); assert.deepEqual(radar.pings.map(p => p.kind), ['hit']); man.health -= 5; frames(3); assert.equal(radar.pings.length, 1); assert.equal(radar.rings.childNodes.length, 1);
  frames(40); assert.equal(radar.rings.childNodes.length, 0, 'gone after a few seconds'); man.health = was;
});
test('new squads and shells give a ring, what was there already does not', () => {
  quiet(); assert.equal(radar.pings.length, 0); const list = b.squadsOf('blue'), q = list.find(s => s.active); radar.known.delete(q.id); frames(3); assert.deepEqual(radar.pings.map(p => p.kind), ['fresh']);
  quiet(); f.effects.warnings.push({ x: 40, y: 40, r: 15, from: b.time, until: b.time + 4 }); frames(3); assert.deepEqual(radar.pings.map(p => p.kind), ['shells']); f.effects.warnings.length = 0;
  quiet(); const call = { kind: 'artillery', x: 200, y: 40, eta: 12 }; b.sides.blue.pendingSupport.push(call); frames(3); assert.equal(radar.pings.length, 0); call.eta = 4; frames(3); assert.deepEqual(radar.pings.map(p => p.kind), ['ours']); b.sides.blue.pendingSupport.pop();
});

// ---------- folding ----------
test('the key and the button fold it, the choice is kept, and H clears it with the rest', () => {
  key('KeyO', 'o'); assert.ok(!radar.open); assert.equal(store.get('lkp.fold.radar'), '1'); assert.equal(radar.button.getAttribute('aria-label'), 'Show the radar'); assert.equal(radar.button.getAttribute('aria-expanded'), 'false'); assert.ok(!game.ui.hud.classList.contains('has-radar'));
  let drawn = 0; const { draw } = radar; radar.draw = (...a) => { drawn++; return draw.apply(radar, a); }; frames(10); assert.equal(drawn, 0, 'folded it costs nothing'); assert.equal(new UI(win.document.createElement('div'), {}).radar.open, false);
  radar.button.click(); frames(3); assert.ok(radar.open && drawn > 0); assert.equal(store.get('lkp.fold.radar'), '0'); assert.ok(game.ui.hud.classList.contains('has-radar')); const n = drawn; frames(20, 50); assert.ok(drawn - n <= 6, 'about five times a second');
  key('KeyH', 'h'); const k = drawn; frames(10); assert.equal(drawn, k); key('KeyH', 'h'); frames(3); assert.ok(drawn > k); delete radar.draw;
});
test('on the map it is not there, and its key says why', () => {
  game.paused = false; game.actionsRef.zoomOut(); frames(60); assert.equal(game.mode, 'world'); assert.ok(!shown(radar.el)); assert.ok(!game.ui.hud.classList.contains('has-radar')); key('KeyO', 'o'); assert.ok(radar.open); assert.match(toasts.at(-1), /works in a battle/); assert.deepEqual(errors, []);
});
