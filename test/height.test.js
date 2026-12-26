// Upper floors: what you see and hit from them, who goes up, how they come down, and what shells do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleMap } from '../src/tactical/map.js';
import { Battle } from '../src/tactical/battle.js';
import { generateMap } from '../src/tactical/mapgen.js';
import { makeSquad, RNG } from '../src/world/roster.js';
import { T } from '../src/data/tiles.js';
import { hitChance, explode } from '../src/tactical/combat.js';
import { losBetween, losHigh, stopBetween, wantedFloor, shellOn, floorsHere, upstairs } from '../src/tactical/height.js';
import { eyesFor } from '../src/tactical/intel.js';
import { sightOf } from '../src/render/sight.js';

function house(m, x, y, w, h, floors) { const id = m.buildings.length; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const edge = !i || !j || i === w - 1 || j === h - 1; m.set(x + i, y + j, edge ? ((i + j) % 2 ? T.WINDOW : T.WALL) : T.FLOOR); m.building[(y + j) * m.w + x + i] = id; } m.buildings.push({ id, x, y, w, h, name: null, floors, roof: 1, style: 'house' }); return id; }
const at = (x, y, up = 0) => ({ x, y, up });
const fight = (kind = 'urban', seed = 6) => { const rng = new RNG(4), f = (s, l) => l.map(t => makeSquad(rng, s, t)); const b = new Battle({ id: 'h', seed, territoryId: 't', name: 'X', kind, biome: 'temperate', attacker: 'red', entry: { red: 'west', blue: 'east' }, forces: { blue: f('blue', ['rifle', 'mg', 'sniper', 'at', 'mortar', 'rifle']), red: f('red', ['regular', 'regular', 'mg']) }, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour: 12, links: [] }); return b; };

test('from upstairs you look over a hedge, a garden wall and a low roof, not over a tall one', () => {
  const m = new BattleMap(); house(m, 20, 45, 9, 11, 4); const low = at(24.5, 50.5), high = at(24.5, 50.5, 3), man = at(80.5, 50.5);
  assert.ok(m.tile(28, 50) === T.WINDOW || m.set(28, 50, T.WINDOW) === undefined); assert.ok(losBetween(m, low, man) > 0.8);
  for (let y = 40; y < 62; y++) m.set(60, y, T.WALL); assert.equal(losBetween(m, low, man), 0); assert.ok(losBetween(m, high, man) > 0.8); assert.ok(losBetween(m, man, high) > 0.8, 'and he can see you'); assert.equal(stopBetween(m, high, man), null); assert.ok(stopBetween(m, low, man));
  const near = at(61.5, 50.5); assert.equal(losBetween(m, high, near), 0, 'right behind the wall he is safe');
  const n = new BattleMap(); house(n, 20, 45, 9, 11, 4); n.set(28, 50, T.WINDOW); const id = house(n, 45, 44, 8, 13, 1); for (let y = 44; y < 57; y++) { n.set(45, y, T.WALL); n.set(52, y, T.WALL); } const far = at(90.5, 50.5); assert.equal(losBetween(n, low, far), 0); assert.ok(losBetween(n, high, far) > 0.8, 'over a bungalow'); n.buildings[id].floors = 4; n.storeys = null; assert.equal(losBetween(n, high, far), 0, 'not over a block as high as yours');
});
test('nobody looks through a roof or a ceiling', () => {
  const m = new BattleMap(); house(m, 20, 45, 9, 11, 4); m.set(28, 50, T.WINDOW); house(m, 50, 44, 11, 13, 1); assert.equal(losHigh(m, 24.5, 50.5, 13, 55.5, 50.5, 1.5) > 0 && m.tile(50, 50) === T.WALL, false); assert.equal(losBetween(m, at(22, 48, 2), at(27, 54, 0)), 0); assert.equal(losBetween(m, at(24, 50, 1), at(25, 51, 0)), 0.5, 'only by the stairs');
});
test('shooting down gets behind low cover, shooting up is harder', () => {
  const b = fight(), m = b.map = new BattleMap(); const [e, s] = [b.soldiers.find(q => q.side === 'red'), b.soldiers.find(q => q.side === 'blue')]; Object.assign(e, { x: 60.5, y: 50.5, up: 0, stance: 'crouch', moving: false }); Object.assign(s, { x: 30.5, y: 50.5, up: 0, suppression: 0 }); m.set(59, 50, T.SANDBAG);
  const level = hitChance(b, s, 'carbine', e); s.up = 3; const down = hitChance(b, s, 'carbine', e); assert.ok(down > level * 1.25, `${level} to ${down}`); s.up = 0; const up0 = hitChance(b, e, 'carbine', s); s.up = 2; assert.ok(hitChance(b, e, 'carbine', s) < up0 * 0.85);
});
test('snipers go high, launchers and mortars stay down, half a rifle team guards the door', () => {
  const b = fight(), of = t => b.squadsOf('blue').find(q => q.type === t), w = (t, slot = 0) => wantedFloor(b, { slot }, of(t), 7); assert.equal(w('sniper'), 4); assert.equal(w('mg'), 2); assert.equal(w('at'), 0); assert.equal(w('mortar'), 0); assert.equal(w('rifle', 0), 0); assert.equal(w('rifle', 3), 1);
  const q = of('sniper'); assert.ok(b.command('blue', { type: 'floor', squadIds: [q.id], up: false }).ok); assert.equal(w('sniper'), 0); assert.ok(b.command('blue', { type: 'floor', squadIds: [q.id], up: true }).ok); assert.equal(w('sniper'), 4);
});
test('men settle upstairs before the battle, see further there, and need time to come down before they walk off', () => {
  let b, q; for (let seed = 1; seed < 40 && !q; seed++) { b = fight('urban', seed); q = b.squadsOf('blue').find(s => s.type === 'mg' && upstairs(b, s) >= 1); } assert.ok(q, 'no machine gun ever went upstairs'); const s = b.soldier(q.leaderId), up = s.up; assert.ok(floorsHere(b.map, s.x, s.y) > up);
  const reach = Math.max(...eyesFor(b, q).map(e => e.reach)); s.up = 0; for (const id of q.soldierIds) b.soldier(id).up = 0; assert.ok(reach > Math.max(...eyesFor(b, q).map(e => e.reach))); for (const id of q.soldierIds) b.soldier(id).up = up; assert.ok(sightOf(b, q).round.length > 10);
  b.command('blue', { type: 'begin' }); const x = s.x, y = s.y; b.command('blue', { type: 'order', squadIds: [q.id], order: 'move', x: Math.max(6, s.x - 40), y: s.y }); let t = 0; while (s.up > 0 && t < 200) { b.step(); t++; } assert.ok(t >= 12 && t < 120, `down after ${t / 10} s`); assert.ok(Math.hypot(s.x - x, s.y - y) < 3, 'he did not walk through the air'); for (let i = 0; i < 150; i++) b.step(); assert.ok(Math.hypot(s.x - x, s.y - y) > 3 || s.state !== 'ok' || q.refuseUntil > 0);
});
test('a shell on the roof is for the top floor, and whoever stands on a floor that goes falls', () => {
  const m = new BattleMap(); house(m, 20, 45, 9, 11, 4); const s = up => at(24, 50, up); assert.ok(shellOn(m, s(3), 25, 51, 'he') > 1); assert.ok(shellOn(m, s(0), 25, 51, 'he') < 0.4); assert.ok(shellOn(m, s(2), 40, 50, 'he') < 0.6, 'in the street it is the other way round'); assert.equal(shellOn(m, at(5, 5), 5, 6, 'he'), 1);
  const b = fight(), man = b.soldiers.find(q => q.side === 'blue' && b.map.buildingAt(q.x, q.y) >= 0); assert.ok(man); b.command('blue', { type: 'begin' }); man.up = 2; man.health = 100; b.map.set(man.x, man.y, T.RUBBLE); b.step(); assert.equal(man.up, 0); assert.ok(man.health < 70 || man.state !== 'ok'); void explode;
});
test('battles in a city use the upper floors, stay repeatable and stay quick', () => {
  const run = () => { const b = fight('urban', 9); b.command('blue', { type: 'delegate', on: true }); b.command('blue', { type: 'begin' }); let high = 0; const t = performance.now(); for (let i = 0; i < 900 && b.phase === 'live'; i++) { b.step(); if (i % 50 === 0) high += b.soldiers.filter(s => s.up > 0).length; } return { b, high, ms: (performance.now() - t) / b.tick }; }, a = run(), c = run(); assert.ok(a.high > 0); assert.equal(a.b.rng.s, c.b.rng.s); assert.ok(Math.min(a.ms, c.ms) < 3, `${a.ms.toFixed(2)} ms a step`); assert.ok(a.b.soldiers.every(s => s.up === 0 || floorsHere(a.b.map, s.x, s.y) > s.up || s.state === 'dead' || s.state === 'gone' || s.state === 'down')); void generateMap;
});
