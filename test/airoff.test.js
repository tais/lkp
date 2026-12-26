// The switch off: a campaign without the air war is word for word the campaign from before it. The numbers were made on the game
// before the first line of the air war was written. A change of any other rule changes them too: then make them again without the air war.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, World } from '../src/world/world.js';
import { hashSeed } from '../src/core/rng.js';
import { other } from '../src/core/constants.js';

const PROOF = [[7, 'small', 'normal', 761759987], [4242, 'small', 'normal', 3616762281], [7, 'normal', 'normal', 578577957], [4242, 'normal', 'normal', 3680403858],
  [7, 'large', 'normal', 3100043137], [4242, 'large', 'normal', 3961869995], [7, 'normal', 'easy', 4155094584], [7, 'normal', 'hard', 3524839073]];
function war(seed, options) {
  const w = createWorld(seed, options);
  for (let i = 0; i < 40 && !w.over; i++) {
    w.step(20);
    for (const b of [...w.battles]) if (w.time - b.since >= 2) w.applyResult({ territoryId: b.territoryId, winner: other(b.attacker), duration: 300 });
  }
  return w;
}
for (const [seed, size, level, sum] of PROOF) test(`without the air war nothing has changed: seed ${seed}, ${size}, ${level}`, () => {
  const text = JSON.stringify(war(seed, { size, level })); assert.equal(hashSeed(text), sum);
  for (const word of ['"air":', '"uav"', '"patriot"', '"post"', '"missiles"']) assert.ok(!text.includes(word), word);
});
test('with the switch on the same seed has the same map and the same task forces, and two more on each side', () => {
  for (const [seed, size] of [[7, 'small'], [4242, 'normal'], [7, 'large']]) {
    const off = JSON.parse(JSON.stringify(createWorld(seed, { size }))), on = JSON.parse(JSON.stringify(createWorld(seed, { size, air: true })));
    for (const key of ['territories', 'links', 'rivers', 'reports', 'battles', 'time']) assert.deepEqual(on[key], off[key], key);
    assert.deepEqual(on.groups.slice(0, off.groups.length), off.groups); const more = on.groups.slice(off.groups.length);
    assert.deepEqual(more.map(g => [g.side, ...g.squads.map(q => q.type)].join(' ')), ['blue patriot rifle', 'blue uav', 'red patriot regular', 'red uav']); assert.equal(more[1].name, 'Drone 1');
  }
});
test('a save without an air war stays without it, and nobody can buy into it', () => {
  const w = World.fromJSON(JSON.parse(JSON.stringify(createWorld(7, { size: 'small' })))), home = w.sides.blue.capitalId; assert.ok(!('air' in w)); w.sides.blue.points = 900;
  for (const unit of ['uav', 'patriot']) { assert.match(w.canRaise(home, [unit]).reason, /not available/); for (const cmd of [{ type: 'raise', siteId: home, units: [unit] }, { type: 'recruit', territoryId: home, unit }]) assert.equal(w.command('blue', cmd).reason, 'That unit is not available'); }
  assert.equal(w.command('blue', { type: 'strike', territoryId: w.sides.red.capitalId, aim: 'guns' }).ok, false); assert.equal(w.sides.blue.points, 900);
});
