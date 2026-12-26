// Where the parts of round four meet: arrows that keep off the name plates, reserves that say when they come, one sign for trucks that gather in
// one place, armour that follows the escort rules without dragging the command vehicle along, reasons that are given once, and a mouse that leaves the map.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, until, enter, move, toasts, errors, canvas, root } from './game.harness.js';
import { drawColumns } from '../src/render/arrivals.js';
import { MAX_FIELDED } from '../src/core/constants.js';
import { Battle } from '../src/tactical/battle.js';
import { makeSpec } from '../tools/lab.mjs';
import { makeSquad, RNG } from '../src/world/roster.js';

const act = game.actionsRef, fresh = (seed = 4242, size = 'normal') => { act.newGame(seed, 'normal', size); game.waitForMe = false; frames(3); return game.world; };
const mine = w => w.groups.filter(g => g.side === 'blue' && !g.move && !g.inBattle);

test('an arrow at the edge slides until it is clear of the name plates, and stays where it went', () => {
  const texts = [], ctx = new Proxy({ globalAlpha: 1 }, { get: (t, k) => (k === 'translate' ? (x, y) => { t.tx = x; t.ty = y; } : k === 'fillText' ? (s, x, y) => texts.push([s, x + (t.tx || 0), y + (t.ty || 0)]) : k in t ? t[k] : k === 'measureText' ? s => ({ width: s.length * 7 }) : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  const xf = { ox: 300, oy: 60, scale: 3.2 }, frame = { left: 290, right: 1130, top: 60, bottom: 830 }, one = key => [{ key, side: 'blue', edge: 'west', x: 0, y: 96, title: 'Task Force Castle, 8 squads', note: 'here in 0:46' }];
  const at = (key, plates) => { texts.length = 0; drawColumns(ctx, xf, one(key), frame, 0, plates); return texts.find(t => t[0].startsWith('Task Force'))[2]; }, free = at('a', []), plate = [330, 340, 460, 385];
  const moved = at('b', [plate]); assert.ok(Math.abs(moved - free) > 40, 'it made room'); assert.ok(moved < plate[1] - 8 || moved > plate[3] + 8); assert.equal(at('b', [[330, 340, 332, 342]]), moved, 'it does not hop back for nothing');
});

test('while ten squads are in the field the others wait, and nothing says they are coming', () => {
  const w = fresh(4242), t = w.territories.find(q => q.owner !== 'blue' && !q.capital && new Set(q.neighbors.map(n => w.edge(q.id, n))).size > 1), from = t.neighbors[0], other = t.neighbors.find(n => w.edge(t.id, n) !== w.edge(t.id, from)), [a, b, c] = mine(w), red = w.groups.find(g => g.side === 'red' && !g.move);
  for (const g of [a, b, c, red]) { g.territoryId = t.id; w.place(g); } w.fieldFor = () => 'small'; /* a larger one would take them all */ w.startBattle(t.id, 'blue', { [a.id]: from, [b.id]: other, [c.id]: other }); game.worldEvents(w.drainEvents()); const f = game.fights.get(t.id); act.togglePause(); enter(f);
  const B = f.battle, rest = () => game.columns(f).filter(q => q.key.startsWith('wait-')); assert.equal(B.squadsOf('blue').length, MAX_FIELDED); assert.ok(B.sides.blue.reserves.length > 0); assert.ok(rest().length > 0); for (const r of rest()) { assert.equal(r.note, 'when there is room'); assert.ok(r.idle); }
  if (rest().length > 1) for (const r of rest()) assert.ok(r.title.endsWith(r.edge), `which of them: ${r.title}`); game.ui.since = 1; frames(1); assert.match(game.ui.rail.more, /^\d+ more when there is room$/, 'the head on the rail says it'); assert.ok(Number(game.ui.top.battle.count.textContent) >= rest().length, 'and they count in the number on Reinforcements');
  const out = B.squadsOf('blue')[3]; out.active = false; for (const r of rest()) { assert.equal(r.note, 'after you begin'); assert.ok(!r.idle); } out.active = true;
});

test('a mouse that goes from the map to a panel points at nothing on the map any more', () => {
  fresh(77); act.zoomOut(); frames(25); const t = game.world.territories.find(q => { const s = game.camera.toScreen(q.x, q.y), p = game.worldView.pick(s.x, s.y, game.camera, game.world); return p && p.kind === 'territory'; }), s = game.camera.toScreen(t.x, t.y);
  move(s.x, s.y); assert.equal(game.view.hover && game.view.hover.id, t.id); canvas.dispatch('pointerleave', {}); assert.equal(game.view.hover, null);
});

test('several transports that gather in one place are one sign with their number', () => {
  const w = fresh(77); w.sides.blue.points = 2000; const cap = w.sides.blue.capitalId, layer = game.worldView.forces; for (let i = 0; i < 4; i++) assert.ok(w.command('blue', { type: 'raise', siteId: cap, units: ['rifle'] }).ok);
  const signs = () => layer.layout(game.camera, w, 0).filter(i => i.kind === 'transport' && !i.away); assert.equal(signs().length, 1); assert.equal(signs()[0].more.length, 3);
  const port = w.landingSites('blue').find(q => w.landing(q.id) === 'sea'); if (port) { w.command('blue', { type: 'raise', siteId: port.id, units: ['rifle'] }); w.step(2); assert.ok(layer.layout(game.camera, w, 0).filter(i => i.kind === 'transport').length >= 2, 'a ship is something else'); }
});

test('a note says a thing once at a town', () => { fresh(77); game.notes = []; const id = game.world.sides.blue.capitalId; game.note(id, 'Training done'); game.note(id, 'Training done'); game.note(id, 'Our guns open fire'); assert.equal(game.notes.length, 2); });

test('replacements for several task forces in one town are one note, and the name of a counter stands above the rows, not on a counter', () => {
  const w = fresh(77), cap = w.sides.blue.capitalId, list = mine(w); game.notes = []; for (const g of list.slice(0, 3)) game.worldEvents([{ t: 'recruit', side: 'blue', territoryId: cap, groupId: g.id, text: `${g.name} takes on replacements.` }]);
  assert.deepEqual(game.notes.map(n => n.text), ['3 task forces take on replacements']);
  w.sides.blue.points = 5000; for (let i = 0; i < 5; i++) w.command('blue', { type: 'raise', siteId: cap, units: ['rifle'] }); w.step(60); w.drainEvents(); const here = w.groups.filter(g => g.side === 'blue' && g.territoryId === cap && !g.move); assert.ok(here.length > 4);
  act.selectGroup(here[0].id); frames(20); const items = game.worldView.forces.layout(game.camera, w, 0, game.view).filter(i => i.kind === 'group' && here.includes(i.group)), low = items.find(i => i.group === here[0]), top = Math.min(...items.map(i => i.y)); assert.ok(low.y - low.lift <= top + 1, 'on top of them all'); assert.ok(low.lift > 20);
});

test('a button that is no use now gives its reason once', () => {
  const w = fresh(77), g = mine(w)[0]; act.selectGroup(g.id); game.ui.since = 1; frames(2); const refill = [...root.querySelectorAll('button')].find(e => e.textContent.startsWith('Refill') && e.getAttribute('aria-disabled') === 'true'); assert.ok(refill); toasts.length = 0; refill.click();
  assert.deepEqual(toasts, ['This task force is complete.']);
});

test('on the attack the command vehicle stays behind while tanks move up, and the escort rules still hold with air defence', () => {
  let deep = 0, n = 0, seats = 0, back = 0, k = 0;
  for (const [kind, seed] of [['village', 6], ['urban', 3], ['farmland', 5]]) {
    const spec = makeSpec({ kind, seed, attacker: 'blue' }), rng = new RNG(seed * 31 + 7); spec.hour = 12; spec.forces = { blue: ['rifle', 'rifle', 'assault', 'mg', 'rifle', 'tank', 'cmdv', 'aa'].map((t, i) => makeSquad(rng, 'blue', t, `Granite ${i + 1}`)), red: ['regular', 'regular', 'mg', 'rpg', 'militia'].map((t, i) => makeSquad(rng, 'red', t, `Fang ${i + 1}`)) };
    const b = new Battle(spec); for (const s of ['blue', 'red']) b.command(s, { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); const own = t => b.vehicles.find(v => v.side === 'blue' && v.type === t), staff = own('cmdv');
    while (b.phase === 'live' && b.time < 360) {
      b.step(); b.drainEvents(); if (b.tick % 10 || b.time < 30 || b.sides.blue.withdrawing) continue; const c = b.commanders.blue; if (c.seat[own('tank').squadId]) seats++; assert.equal(c.seat[staff.squadId], undefined, 'nobody parks the command vehicle to shoot');
      if (staff.state !== 'ok') continue; n++; if (b.objectives.some(o => o.owner === 'red' && Math.hypot(o.x - staff.x, o.y - staff.y) < o.r + 4)) deep++;
      const men = b.soldiers.filter(s => s.side === 'blue' && !s.crew && s.state === 'ok'), away = p => Math.min(...b.objectives.map(o => Math.hypot(o.x - p.x, o.y - p.y))); if (men.length > 5) { k++; if (men.some(m => away(m) < away(staff))) back++; }
    }
  }
  assert.ok(seats > 100, `the tank had places to shoot from (${seats})`); assert.equal(deep, 0, `${deep} of ${n} seconds in a place he holds`); assert.ok(back > k * 0.9, `behind the infantry ${back} of ${k} seconds`);
});
test('nothing threw along the way', () => assert.deepEqual(errors, []));
