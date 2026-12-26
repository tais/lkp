// The air war on the map and in the hands of the player: what is drawn, what is not, the key V, orders to a drone, and when the news is told.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, until, key, right, move, click, toasts, errors } from './game.harness.js';
import { createWorld } from '../src/world/world.js';
import { AIR, droneGroup, flying, isDrone, skies } from '../src/world/air.js';
import { drawSkyOver, drawSkyUnder, droneShot, skyCues, undecided } from '../src/render/skyLayer.js';
import { PRINT } from '../src/render/places.js';
import { RED_PENCIL } from '../src/render/pencil.js';
import { Camera } from '../src/render/camera.js';

const motion = { matches: false }; globalThis.matchMedia = () => motion;
// A canvas that writes down everything it is told, colours too.
function paper() {
  const log = [], own = { measureText: s => ({ width: String(s).length * 6 }), createPattern: () => null, getTransform: () => ({ a: 1 }) };
  const ctx = new Proxy({ globalAlpha: 1 }, { get: (t, k) => (k in t ? t[k] : own[k] || ((...a) => { log.push([k, ...a.map(v => (typeof v === 'number' ? Math.round(v * 100) / 100 : v))].join(' ')); })), set: (t, k, v) => { t[k] = v; if (/Style$/.test(k)) log.push(`${k} ${v}`); return true; } }); ctx.log = log; return ctx;
}
const layer = (chosen = []) => ({ S: 1, chosen: new Set(chosen), edge: () => 'pale', short: h => `${h}`, ground: false });
function draw(world, view = {}, cam = new Camera(1440, 900, world), l = layer()) { const ctx = paper(), o = { world, view, time: view.time ?? 1, camera: cam, X: x => cam.toScreen(x, 0).x, Y: y => cam.toScreen(0, y).y }; drawSkyUnder(ctx, l, o); drawSkyOver(ctx, l, o); return { log: ctx.log, wings: l.wings, tip: l.tip }; }
const red = log => log.filter(l => l.includes(PRINT.red) || l.includes(RED_PENCIL)).length;
function sky(seed = 7) { const w = createWorld(seed, { size: 'normal', air: true }); w.ai = {}; for (const g of w.groups) g.move = null; const of = side => w.groups.find(g => g.side === side && isDrone(g)); return { w, ours: of('blue'), his: of('red'), over: (g, t) => { g.post = { to: t.id, x: g.x, y: g.y, at: w.time - 1, shotAt: w.time + 99, told: null }; } }; }
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('with the switch off the layer draws nothing at all', () => {
  const w = createWorld(7, { size: 'small' }), { log, wings } = draw(w); assert.deepEqual(log, []); assert.deepEqual(wings, []); assert.equal(undecided(w, w.territories[0].id), false); assert.deepEqual(skyCues(w), []);
});
test('nothing red is drawn that skies() does not give', () => {
  const { w, his, over } = sky(), blue = [...w.held('blue'), ...w.groups.filter(g => g.side === 'blue')], far = w.held('red').find(t => blue.every(q => gap(q, t) > AIR.sight)), near = w.held('blue')[0];
  assert.equal(red(draw(w).log), 0, 'a drone on the ground'); over(his, far); assert.equal(skies(w).drones.length, 0); assert.equal(red(draw(w, { time: 2 }).log), 0, 'one over his own country, where nobody of ours is');
  over(his, near); const seen = draw(w, { time: 3 }); assert.ok(red(seen.log) > 0); assert.deepEqual(seen.wings, [], 'his is not for us to click'); w.groups = w.groups.filter(g => g !== his); assert.equal(red(draw(w, { time: 4 }).log), 0, 'and gone when it is gone');
  const home = w.held('red').find(t => w.landing(t.id) === 'air'); w.air.closed[home.id] = w.time + 5; assert.deepEqual(draw(w, { time: 5 }).log.filter(l => !/^(save|restore)/.test(l)), [], 'his runway is closed, and nobody of ours knows'); w.air.closed[near.id] = w.time + 5; assert.ok(draw(w, { time: 6 }).log.some(l => l.startsWith('fillText 5 h')));
});
test('the circle of our drone is there only when it is chosen or pointed at', () => {
  const { w, ours, over } = sky(); over(ours, w.held('red')[0]); const arcs = (view, l) => draw(w, view, undefined, l).log.filter(l => l.startsWith('strokeStyle #2f5f96')).length;
  assert.equal(arcs({ time: 1 }), 0); assert.ok(arcs({ time: 1.1 }, layer([ours.id])) > 0); assert.ok(arcs({ time: 1.2, hover: { kind: 'group', id: ours.id } }) > 0); assert.deepEqual(draw(w, { time: 1.3 }).wings.map(q => [q.id, q.to]), [[ours.id, ours.post.to]]);
});
test('a drone flies with its nose in front, ours and his', () => {
  for (const side of ['blue', 'red']) {
    const { w, ours, his, over } = sky(); over(side === 'blue' ? ours : his, w.held('blue')[0]); let t = 20, last = null, n = 0, worst = 1;
    for (let i = 0; i < 400; i++) {
      const { log } = draw(w, { time: t += 0.2 }), k = log.findLastIndex((l, j) => l.startsWith('rotate') && log[j - 1].startsWith('translate')); assert.ok(k > 0); const [, x, y] = log[k - 1].split(' ').map(Number), nose = +log[k].split(' ')[1];
      if (last && i > 40) { const dx = x - last[0], dy = y - last[1], d = Math.hypot(dx, dy); if (d > 0.3) { n++; worst = Math.min(worst, (dx * Math.cos(nose) + dy * Math.sin(nose)) / d); } } last = [x, y];
    }
    assert.ok(n > 200, `${side}: ${n} steps`); assert.ok(worst > 0.6, `${side}: ${worst.toFixed(2)}, 1 is straight ahead and -1 backwards`);
  }
});
test('it circles while the clock runs, stands still with the clock, and with calm motion it never moves', () => {
  const { w, ours, over } = sky(); over(ours, w.held('red')[0]); w.air.closed[w.held('blue').find(q => q.id !== ours.territoryId).id] = w.time + 5; let t = 10; const shot = (view = {}) => draw(w, { time: t += 0.2, ...view }).log.join('\n'), run = (n, view) => { let s; for (let i = 0; i < n; i++) s = shot(view); return s; };
  const a = run(20); assert.notEqual(run(20), a); const b = run(2, { still: true }); assert.equal(run(20, { still: true }), b);
  motion.matches = true; const c = run(40); assert.equal(run(20), c); motion.matches = false;
});
test('a Patriot that hits: the shot, the burst, and only then the end is known. One that misses: the missile flies on', () => {
  for (const hit of [true, false]) {
    const { w } = sky(), to = w.held('blue')[0], from = w.held('red')[0], m = { id: 'k1', side: 'red', from: from.id, to: to.id, aim: 'guns', squadId: null, at: w.time - 0.7, eta: w.time + 0.3, met: false, shots: [], end: null, endAt: null, seen: true }; w.air.missiles.push(m); let t = 50; const pace = 0.05, go = s => { let q; for (let i = 0; i < s * 10; i++) { if (!m.end) w.time += pace * 0.1; q = draw(w, { time: t += 0.1, pace }); } return q; };
    go(1); skyCues(w); assert.ok(!undecided(w, to.id)); m.shots.push({ from: to.id, hit }); m.met = true; if (hit) Object.assign(m, { end: 'down', endAt: w.time }); go(0.3); assert.ok(undecided(w, to.id)); assert.deepEqual(skyCues(w), ['missile']); assert.ok(go(0.2).log.includes(`fillStyle ${PRINT.red}`), 'it flies on until it is reached');
    go(1.6); assert.ok(!undecided(w, to.id)); assert.deepEqual(skyCues(w), ['boom'], hit ? 'the burst' : 'the shot goes off behind it'); assert.equal(draw(w, { time: t += 0.1, pace }).log.includes(`fillStyle ${PRINT.red}`), !hit); if (hit) w.air.missiles = []; else Object.assign(m, { end: 'hit', endAt: w.time }); go(6); if (!hit) { assert.ok(skyCues(w).includes('boomBig')); w.air.missiles = []; go(1); } assert.deepEqual(go(0.1).log.filter(l => /^(fill|stroke)$/.test(l)), [], 'nothing stays on the map');
  }
});
test('nobody is shown twice what happened while he looked elsewhere', () => {
  const { w } = sky(), to = w.held('blue')[0], from = w.held('red')[0]; w.air.missiles.push({ id: 'k1', side: 'red', from: from.id, to: to.id, aim: 'guns', squadId: null, at: w.time - 0.9, eta: w.time + 0.1, met: true, shots: [{ from: to.id, hit: false }], end: null, endAt: null, seen: true }); draw(w, { time: 5 }); assert.ok(!undecided(w, to.id)); assert.deepEqual(skyCues(w), []);
  droneShot(w, { townId: to.id, side: 'red', from: from.id, hit: true }); assert.ok(!undecided(w, to.id), 'there is no drone over it');
});

// ---------- in the game ----------
const mine = () => game.world.groups.filter(g => g.side === 'blue' && isDrone(g)), on = t => { const p = game.camera.toScreen(t.x, t.y); return [p.x, p.y]; }, name = () => (game.world.group(game.view.selectedGroup) || {}).name, last = () => toasts[toasts.length - 1];
function campaign(air) { game.actionsRef.newGame(7, 'normal', 'normal', air); frames(5); game.world.ai = {}; for (const g of game.world.groups) g.move = null; game.fights.clear(); return game.world; }
test('V without an air war says what it always said', () => { const w = campaign(false); assert.ok(!w.air); key('KeyV'); assert.match(last(), /^That key works in a battle/); assert.equal(game.settings.air, false); });
test('V with one drone, two and none', () => {
  const w = campaign(true); assert.ok(w.air); assert.equal(game.settings.air, true); key('KeyV'); assert.equal(name(), 'Drone 1'); key('KeyV'); assert.equal(name(), 'Drone 1');
  const g = w.newGroup('blue', w.sides.blue.capitalId, null, droneGroup(w, 'blue')); g.squads.push(w.newSquad('blue', 'uav', g)); frames(2); key('KeyV'); assert.equal(name(), 'Drone 2'); key('KeyV'); assert.equal(name(), 'Drone 1');
  w.groups = w.groups.filter(q => q.side !== 'blue' || !isDrone(q)); frames(2); key('KeyV'); assert.equal(last(), 'We have no drone. Press B, it is under Long range.');
});
test('a right click sends the drone, also to the town of its own base, and a click on the aircraft is a click on the drone', () => {
  const w = campaign(true), [d] = mine(), base = w.territory(d.territoryId), next = w.territory(base.neighbors[0]); game.actionsRef.togglePause(); frames(30); key('KeyV'); frames(20); assert.equal(game.view.selectedTerritory, null, 'no town card over the map when none was open'); game.view.selectedTerritory = base.id; frames(3);
  right(...on(next)); frames(3); assert.equal(d.post && d.post.to, next.id); assert.equal(d.move, null); assert.ok(game.notes.some(n => n.text === 'Drone 1, an hour')); assert.equal(game.view.selectedTerritory, next.id, 'the card goes along: the row Missile is on it'); right(...on(base)); frames(3); assert.equal(d.post.to, base.id, 'over its own base');
  right(...on(next)); until(() => flying(w, d).over, 900); frames(40); game.actionsRef.selectGroup(null); game.view.selectedTerritory = null; frames(20); const [wing] = game.worldView.forces.wings; assert.ok(wing); const at = game.worldView.townAt(wing.x, wing.y, game.camera, w); assert.ok(!at || at.id === next.id);
  let hit = null; for (let i = 0; i < 400 && !hit; i++) { frames(1); const q = game.worldView.forces.wings[0], p = game.worldView.pick(q.x, q.y, game.camera, w); if (p && p.over) hit = q; } assert.ok(hit); assert.equal(game.worldView.goalAt(hit.x, hit.y, game.camera, w), next.id); click(hit.x, hit.y); if (!name()) { const q = game.worldView.forces.wings[0]; click(q.x, q.y); }
  assert.equal(name(), 'Drone 1'); assert.equal(game.view.selectedTerritory, next.id, 'and its card is that of the town it looks at');
});
test('what he does to us is written in red, and his missile puts the clock back to normal speed once', () => {
  const w = campaign(true), t = w.held('blue')[0], note = (what, side, more = {}) => { game.notes = []; toasts.length = 0; w.emit('air', 'words', { what, side, territoryId: t.id, tone: 'bad', ...more }); frames(3); return [game.notes[0].text, game.notes[0].bad]; }; frames(5); game.actionsRef.setSpeed(4);
  assert.deepEqual(note('drone', 'red', { quiet: true }), ['Enemy drone', true]); assert.deepEqual(toasts, [], 'a quiet one is for the radio'); assert.equal(game.speed, 4); assert.deepEqual(note('missile', 'red'), ['Missile', true]); assert.equal(game.speed, 1); game.actionsRef.setSpeed(4); frames(30); assert.equal(game.speed, 4, 'he may go on faster at once');
  assert.deepEqual(note('hit', 'red', { unit: 'patriot' }), ['Patriot lost', true]); assert.deepEqual(note('hit', 'blue', { unit: 'rockets' }), ['Rockets destroyed', false]); assert.deepEqual(note('closed', 'red'), ['Runway closed', true]); assert.deepEqual(note('closed', 'blue'), ['Runway closed', false]); assert.deepEqual(note('lost', 'blue'), ['Drone lost', true]); assert.deepEqual(note('lost', 'red'), ['Drone shot down', false]); assert.deepEqual(note('missile', 'blue'), ['words', false]); assert.equal(game.speed, 4, 'our own missile changes nothing');
  const [d] = mine(), base = w.territory(d.territoryId), to = w.held('red')[0]; w.air.closed[base.id] = w.time + 5; game.notes = []; w.command('blue', { type: 'move', groupId: d.id, to: to.id }); frames(3); assert.deepEqual(game.notes.map(n => [n.id, n.text]), [[base.id, 'On the ground']], 'over the airfield and not over the town it was sent to'); assert.deepEqual(errors, []);
});
test('a task force with a Patriot in it keeps its own sign', () => {
  const w = campaign(true), F = game.worldView.forces, home = w.territory(w.sides.blue.capitalId), g = w.newGroup('blue', home.id); for (const k of ['rifle', 'rifle', 'mg', 'patriot']) g.squads.push(w.newSquad('blue', k, g)); const P = w.groups.find(o => o.side === 'blue' && o.squads.some(q => q.type === 'patriot') && o !== g); let domes = []; const dome = F.dome; F.dome = function (ctx, x, y, ...r) { domes.push([Math.round(x), Math.round(y)]); return dome.call(this, ctx, x, y, ...r); }; frames(2);
  const at = o => { const i = F.items.find(q => q.kind === 'group' && q.group === o); return [Math.round(i.x), Math.round(i.y)].join(); }; const big = new Set(domes.map(String)); assert.ok(big.has(at(P)), 'a Patriot with one rifle team is a Patriot'); assert.ok(!big.has(at(g)), 'three teams that fight are infantry'); F.dome = dome; void domes;
});
test('the news: a siren and words for a missile, silence when his drone sees nothing, and in a battle only what is bad', () => {
  const w = campaign(true), t = w.held('blue')[0], heard = [], ui = game.audio.ui.bind(game.audio); game.audio.ui = n => { heard.push(n); ui(n); }; const say = (what, side, text, tone) => { toasts.length = 0; heard.length = 0; game.notes = []; w.emit('air', text, { what, side, territoryId: t.id, tone }); frames(3); return [toasts.join(), game.notes.map(n => n.text).join(), heard.join()]; };
  frames(20); assert.deepEqual(say('missile', 'red', 'Enemy missile on its way to X. It lands in an hour.', 'bad'), ['Enemy missile on its way to X. It lands in an hour.', 'Missile', 'siren']);
  assert.deepEqual(say('drone', 'red', '', 'warn').slice(0, 2), ['', 'Enemy drone']); assert.deepEqual(say('shot', 'red', 'The Patriot at X missed the drone over Y.', 'info').slice(0, 2), ['', 'Missed']); assert.deepEqual(say('hit', 'red', 'A battery was lost at X. No Patriot was in reach.', 'bad').slice(0, 2), ['A battery was lost at X. No Patriot was in reach.', 'Battery lost']);
  assert.deepEqual(say('sent', 'blue', 'Drone 1, an hour', 'info'), ['', 'Drone 1, an hour', '']); assert.deepEqual(say('down', 'red', 'The Patriot at X stopped the missile for Y.', 'good').slice(0, 2), ['The Patriot at X stopped the missile for Y.', 'Shot down']);
  const lines = [], radio = game.ui.radio.bind(game.ui); game.ui.radio = l => { lines.push(...l.map(e => e.text)); radio(l); }; say('sent', 'blue', 'Drone 1, an hour', 'info'); say('missile', 'blue', 'Missile, an hour', 'info'); game.ui.radio = radio; assert.deepEqual(lines, [`Drone 1 on its way to ${t.name}, an hour.`, `Missile on its way to ${t.name}, an hour.`], 'the radio says where');
  const blind = { id: 'k9', side: 'blue', from: t.id, to: t.id, aim: 'guns', squadId: null, at: w.time - 1, eta: w.time, met: true, shots: [], end: 'hit', endAt: w.time, seen: false }; w.air.missiles.push(blind); assert.equal(say('empty', 'blue', 'The missile came down at X. Nobody saw what it hit.', 'info')[1], 'Nobody saw it', 'and never that it missed'); w.air.missiles = []; assert.equal(say('empty', 'blue', 'The missile hit an empty field at X.', 'info')[1], 'Missed');
  const tell = (what, side) => { toasts.length = 0; game.airNews = [{ e: { t: 'air', what, side, text: 'words', territoryId: t.id, tone: 'warn' }, at: -1 }]; const was = game.fight; game.fight = { battle: {} }; game.tellAir(); game.fight = was; return toasts.length; };
  assert.deepEqual([['missile', 'red'], ['hit', 'red'], ['closed', 'red'], ['lost', 'blue'], ['down', 'red'], ['hit', 'blue'], ['drone', 'red'], ['shot', 'blue']].map(q => tell(...q)), [1, 1, 1, 1, 0, 0, 0, 0]); game.audio.ui = ui; assert.deepEqual(errors, []);
});
