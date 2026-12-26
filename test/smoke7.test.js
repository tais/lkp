// A smoke screen is a wall of 40 m from one battery. It was once as long as the number of squads on the field allowed, right across the map.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSpec } from '../tools/lab.mjs';
import { Battle } from '../src/tactical/battle.js';
import { SUPPORT } from '../src/data/units.js';

const wide = l => Math.max(...l.flatMap(p => l.map(q => Math.hypot(p.x - q.x, p.y - q.y))));
function screen(size, batteries, all) {
  const b = new Battle(makeSpec({ kind: 'village', seed: 5, attacker: 'blue', size, batteries })); b.command('blue', { type: 'begin' }); for (let i = 0; i < 100; i++) b.step();
  const o = b.objectives[0], had = b.battery('blue', 'smoke').missions; assert.ok(b.command('blue', { type: 'support', kind: 'smoke', x: o.x, y: o.y, ...(all ? { all: true } : {}) }).ok);
  let shells = []; for (let i = 0; i < 900 && !shells.length; i++) { b.step(); shells = b.strikes.filter(s => s.kind === 'smoke' && s.side === 'blue').map(s => ({ x: s.x, y: s.y })); }
  return { shells, squads: b.squadsOf('blue').length, used: had - b.battery('blue', 'smoke').missions, o };
}
test('a smoke screen is 40 m wide, with ten squads or twenty', () => {
  for (const size of ['small', 'large']) { const { shells, squads, o } = screen(size, 1); assert.equal(shells.length, 6, `${squads} squads`); assert.ok(wide(shells) > 28 && wide(shells) < 44, `${wide(shells)} m`); assert.ok(shells.every(p => Math.hypot(p.x - o.x, p.y - o.y) < 24)); }
});
test('one battery fires it, however many there are and whatever is held down', () => {
  const { shells, used } = screen('normal', 12, true); assert.equal(shells.length, 6); assert.equal(used, 1); assert.ok(!SUPPORT.smoke.all); assert.ok(SUPPORT.artillery.all && SUPPORT.rockets.all);
});
