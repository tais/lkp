// Supply trucks that use their heads: they park, they stay with teams that fill up, they leave only for a reason, and they stay behind the others. And the Gepard on its tracks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSpec } from '../tools/lab.mjs';
import { Battle } from '../src/tactical/battle.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { spread } from '../src/ui/hand.js';

// The other reason to leave at once, also in the middle of handing out: he stands where the enemy can hit him, shot at or not.
const inSight = (b, q, v) => { const C = b.commanders[q.side], g = C.ground, wide = g.py.findIndex(y => y !== g.py[0]), size = g.px[1] - g.px[0]; return C.danger[Math.floor(v.y / size) * wide + Math.floor(v.x / size)] > 0.6 || C.foes.some(f => f.visible && !f.supply && Math.hypot(f.x - v.x, f.y - v.y) < 95 && b.map.los(v.x, v.y, f.x, f.y) > 0.1); };
function drives(j, secs = 420) { // every order a truck gets, with what was true when it got it
  const spec = makeSpec(j); for (const side of ['blue', 'red']) if (!spec.forces[side].some(q => q.type === 'truck')) { const l = spec.forces[side], at = l.length - 1; l[at] = { ...l[at], type: 'truck', stores: 1, vehicle: { hp: 70 }, soldiers: l[at].soldiers.slice(0, 2) }; }
  const b = new Battle(spec), out = [], was = {}; for (const s of ['blue', 'red']) b.command(s, { type: 'delegate', on: true }); b.command('blue', { type: 'begin' });
  while (b.phase === 'live' && b.time < secs) { const serving = Object.fromEntries(b.squads.filter(q => q.def.stores).map(q => [q.id, q.serving])); b.step(); b.drainEvents();
    for (const q of b.squads) if (q.def.stores && q.active && !q.dismounted) { /* a crew on foot is no truck */ const v = b.vehicle(q.vehicleId); if (was[q.id] && was[q.id] !== q.order && Number.isFinite(q.order.x)) out.push({ id: q.id, t: b.time, type: q.order.type, hop: Math.hypot(q.order.x - v.x, q.order.y - v.y), serving: serving[q.id], hot: q.contactUntil > b.time - 2 || inSight(b, q, v) }); was[q.id] = q.order; } }
  return out;
}
test('a supply truck never hops about: few drives, each one worth starting the engine for, and not away from teams that fill up', () => {
  for (const j of [{ kind: 'farmland', seed: 47, attacker: 'red', size: 'normal' }, { kind: 'airfield', seed: 59, attacker: 'red', size: 'normal' }]) {
    const all = drives(j).filter(d => d.t > 1.5); const by = {}; for (const d of all) (by[d.id] ||= []).push(d);
    for (const d of all) { if (d.type === 'fast' || d.type === 'defend') assert.ok(d.hop > 20 || d.hop < 2 || d.hot, `${j.kind}: a hop of ${d.hop.toFixed(0)} m at ${d.t.toFixed(0)} s`); if (!d.hot) assert.ok(!d.serving, 'it left while a team was filling up'); }
    for (const id in by) assert.ok(by[id].length <= 5, `${j.kind}: ${by[id].length} orders`);
  }
});
test('a truck among chosen squads stays well behind them', () => {
  const sq = (id, type, x, y) => ({ id, type, kind: UNIT_TYPES[type].kind, x, y, facing: 0 }), out = spread([sq('a', 'rifle', 40, 90), sq('b', 'rifle', 40, 100), sq('c', 'ifv', 30, 95), sq('d', 'truck', 25, 95)], { x: 140, y: 95 }, { w: 336, h: 252 });
  const at = Object.fromEntries(out.map(o => [o.squad.id, o])); assert.ok(at.a.x - at.c.x > 8 && at.c.x - at.d.x > 20, 'men, then the fighting vehicle, then a long nothing, then the truck');
});
test('air defence stands on tracks', () => {
  const d = UNIT_TYPES.aa; assert.equal(d.vehicle.tracked, true); assert.ok(d.airDefence > 0); assert.match(d.desc, /Gepard/);
});
