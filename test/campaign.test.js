// Regression tests for campaign rules that once went wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/world/world.js';
import { makeSquad, RNG } from '../src/world/roster.js';
import { Battle } from '../src/tactical/battle.js';

// A quiet world: one blue group, one road, nobody else around.
function stage(seed = 5) {
  const w = createWorld(seed, { size: 'small' }); w.groups = w.groups.filter(g => g.side === 'blue'); const g = w.groups[0]; w.groups = [g];
  g.move = null; g.next = null; g.retreating = false; g.inBattle = false;
  const home = w.territories.find(t => t.owner === 'blue' && t.neighbors.some(n => w.territory(n).owner !== 'blue')), out = w.territory(home.neighbors.find(n => w.territory(n).owner !== 'blue'));
  g.territoryId = home.id; return { w, g, home, out };
}
const march = (g, from, to, progress) => { g.move = { from: from.id, to: to.id, progress, path: [to.id] }; };

test('pressing Halt again and again never sends a group back to the enemy', () => {
  const { w, g, home, out } = stage(); march(g, home, out, 0.6);
  for (let i = 0; i < 4; i++) { assert.ok(w.command('blue', { type: 'halt', groupId: g.id }).ok); assert.equal(g.move.to, home.id, `press ${i + 1}`); }
});
test('Halt stays stable when home is under attack as well', () => {
  const { w, g, home, out } = stage(); home.battleId = 'x'; march(g, home, out, 0.7); w.command('blue', { type: 'halt', groupId: g.id }); const to = g.move.to;
  for (let i = 0; i < 3; i++) { w.command('blue', { type: 'halt', groupId: g.id }); assert.equal(g.move.to, to); }
});
test('a beaten group that finds the enemy at its refuge does not attack', () => {
  const { w, g, home, out } = stage(), red = { ...structuredClone(g), id: 'red1', side: 'red', name: '9th Column', territoryId: home.id, move: null };
  red.squads = [makeSquad(new RNG(3), 'red', 'regular'), makeSquad(new RNG(4), 'red', 'militia')]; w.groups.push(red);
  g.territoryId = out.id; g.retreating = true; march(g, out, home, 0.999); w.drainEvents(); for (let i = 0; i < 20 && g.move && g.move.to === home.id; i++) w.advance(g);
  assert.ok(!w.battles.some(b => b.attacker === 'blue'), 'no attack by the beaten side');
});
test('every squad fights with the supply its own group brought', () => {
  const rng = new RNG(8), forces = { blue: [{ ...makeSquad(rng, 'blue', 'rifle'), supply: 0.2 }], red: [makeSquad(rng, 'red', 'regular')] };
  const b = new Battle({ id: 'x', seed: 3, territoryId: 't1', name: 'X', kind: 'village', biome: 'temperate', attacker: 'red', entry: { blue: 'west', red: 'east' }, forces, supportPoints: { blue: 50, red: 50 }, supply: { blue: 0.2, red: 1 }, hour: 10, links: [{ edge: 'west', territoryId: 'a' }, { edge: 'east', territoryId: 'b' }] });
  const ammo = q => b.soldier(q.soldierIds[1]).weapon.ammo; const poor = b.squadsOf('blue')[0]; b.command('blue', { type: 'begin' }); b.step();
  assert.ok(b.reinforce('blue', [{ ...makeSquad(rng, 'blue', 'rifle'), supply: 1 }], 'west').ok); for (let i = 0; i < 50; i++) b.step();
  const relief = b.squadsOf('blue').find(q => q !== poor); assert.ok(relief, 'relief arrived'); assert.ok(ammo(relief) > ammo(poor) * 1.6);
});
test('extra grenades work for every infantry type that can buy them', () => {
  for (const type of ['rifle', 'sniper', 'drone']) {
    const rng = new RNG(8), sq = { ...makeSquad(rng, 'blue', type), kits: ['grenades'] };
    const b = new Battle({ id: 'x', seed: 3, territoryId: 't1', name: 'X', kind: 'village', biome: 'temperate', attacker: 'red', entry: { blue: 'west', red: 'east' }, forces: { blue: [sq], red: [makeSquad(rng, 'red', 'regular')] }, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 10, links: [] });
    assert.ok(b.soldiers.filter(s => s.side === 'blue').every(s => s.frags >= 2), type);
  }
});
