// The seams between the parts: what one side promises in docs/CONTRACT.md and the other relies on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { createWorld } from '../src/world/world.js';
import { inZone } from '../src/tactical/movement.js';
import { changeLines } from '../src/ui/debrief.js';

const openings = (n, from = 1, size = 'normal') => Array.from({ length: n }, (_, i) => { const w = createWorld(from + i, { size }); let spec = null; for (let k = 0; k < 4000 && !spec; k++) { w.step(0.5); const e = w.drainEvents().find(q => q.t === 'battle'); if (e) spec = e.spec; } return { w, spec }; }).filter(o => o.spec && o.spec.attacker === 'red');

test('a team that guards a place outside the zone starts on it, inside the circle the player may use', () => {
  let seen = 0;
  for (const { spec } of openings(8)) {
    const b = new Battle(spec), z = b.sides.blue.zone; assert.ok(Array.isArray(z.spots));
    for (const q of b.squadsOf('blue').filter(s => s.kind !== 'vehicle')) {
      if (inZone(z, q)) continue; seen++;
      assert.ok(z.spots.some(s => Math.hypot(s.x - q.x, s.y - q.y) <= s.r * 1.5), `${spec.name}: ${q.name} stands at ${q.x | 0} ${q.y | 0}`);
    }
    for (const s of z.spots) { const q = b.squadsOf('blue').find(k => k.kind !== 'vehicle'), r = b.command('blue', { type: 'deploy', squadId: q.id, x: s.x, y: s.y }); assert.ok(r.ok || /vehicle|stand/.test(r.reason), r.reason); }
  }
  assert.ok(seen > 0, 'at least one garrison lies further forward');
});
test('several squads sent into one house in a single command all aim for that house', () => {
  const { spec } = openings(1)[0], b = new Battle(spec), house = b.map.buildings.find(h => b.map.buildingAt(h.x + h.w / 2, h.y + h.h / 2) >= 0), x = house.x + house.w / 2, y = house.y + house.h / 2, id = b.map.buildingAt(x, y);
  const ids = b.squadsOf('blue').filter(s => s.kind !== 'vehicle').slice(0, 3).map(s => s.id); assert.ok(b.command('blue', { type: 'order', squadIds: ids, order: 'defend', x, y }).ok);
  for (const k of ids) { const o = b.squad(k).order; assert.equal(b.map.buildingAt(o.x, o.y), id); }
});
test('the list keeps saying that a fire order found no shot, until the next order', () => {
  const { spec } = openings(1, 6, 'small')[0], b = new Battle(spec); b.command('blue', { type: 'begin' }); const sq = b.squadsOf('blue').find(s => s.type === 'rifle'); let spot = null;
  for (let y = 8; y < b.map.h - 8 && !spot; y += 6) for (let x = 8; x < b.map.w - 8; x += 6) { const d = Math.hypot(x - sq.x, y - sq.y); if (d > 40 && d < 90 && sq.soldierIds.every(id => { const s = b.soldier(id), p = b.map.bulletStop(s.x, s.y, x, y); return !!p && Math.hypot(p.x - x, p.y - y) > 25; })) { spot = { x, y }; break; } }
  assert.ok(spot); b.command('blue', { type: 'order', squadIds: [sq.id], order: 'fire', ...spot }); for (let i = 0; i < 120 && !sq.gaveUp; i++) b.step(); assert.ok(sq.gaveUp); assert.notEqual(sq.order.type, 'fire');
  for (let i = 0; i < 12; i++) b.step(); assert.match(sq.status.text, /No clear shot|Under fire|Pinned|Firing/);
  b.command('blue', { type: 'order', squadIds: [sq.id], order: 'move', x: sq.x + 4, y: sq.y }); assert.equal(sq.gaveUp, false);
});
test('the debrief says what a battle earned', () => {
  const { w, spec } = openings(1)[0], b = new Battle(spec); for (const s of ['blue', 'red']) b.command(s, { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); while (b.phase !== 'over') b.step();
  const { change } = w.applyResult(b.result); assert.ok(Number.isFinite(change.earned)); const said = changeLines(change).some(t => t === `We earned ${change.earned} ${change.earned === 1 ? 'point' : 'points'} here.`); assert.equal(said, change.earned > 0);
});
