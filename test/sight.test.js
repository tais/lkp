// What a selected squad can see is drawn by the rules of the simulation, and floor signs follow what the player knows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Battle } from '../src/tactical/battle.js';
import { BattleMap } from '../src/tactical/map.js';
import { makeSquad, RNG } from '../src/world/roster.js';
import { eyesFor } from '../src/tactical/intel.js';
import { clearTo, sightOf, Sight } from '../src/render/sight.js';
import { standing } from '../src/render/floors.js';
import { T } from '../src/data/tiles.js';

const battle = (hour = 12, kits = []) => { const rng = new RNG(4), sq = (s, t) => ({ ...makeSquad(rng, s, t), kits }); return new Battle({ id: 's', seed: 6, territoryId: 't', name: 'X', kind: 'village', biome: 'temperate', attacker: 'red', entry: { red: 'west', blue: 'east' }, forces: { blue: [sq('blue', 'rifle'), sq('blue', 'sniper'), sq('blue', 'tank')], red: [sq('red', 'regular')] }, supportPoints: { blue: 0, red: 0 }, supply: { blue: 1, red: 1 }, hour, links: [] }); };
const spent = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
const reach = (b, type) => Math.max(...eyesFor(b, b.squadsOf('blue').find(s => s.type === type)).map(e => e.reach));

test('snipers see further than rifle teams, thermal optics help, and night is short-sighted', () => {
  const day = battle(), night = battle(1), kit = battle(1, ['optics']); assert.ok(reach(day, 'sniper') > reach(day, 'rifle') * 1.3); assert.ok(reach(night, 'rifle') < reach(day, 'rifle') * 0.8); assert.ok(reach(kit, 'rifle') > reach(night, 'rifle') * 1.2); assert.equal(eyesFor(day, day.squadsOf('blue').find(s => s.type === 'tank')).length, 1);
});
test('walls stop a look, windows do not, woods and smoke thin it out', () => {
  const m = new BattleMap(); assert.equal(clearTo(m, 50.5, 50.5, 0, 80), 80); m.set(60, 50, T.WALL); assert.ok(clearTo(m, 50.5, 50.5, 0, 80) < 11); m.set(60, 50, T.WINDOW); assert.equal(clearTo(m, 50.5, 50.5, 0, 80), 80);
  for (let x = 62; x < 90; x++) m.set(x, 50, T.TREE); const wood = clearTo(m, 50.5, 50.5, 0, 80); assert.ok(wood > 12 && wood < 30, `${wood}`); for (let y = 53; y < 60; y++) m.smoke[m.idx(50, y)] = 1; assert.ok(clearTo(m, 50.5, 50.5, Math.PI / 2, 80) < 9);
});
test('the drawn area agrees with the sight lines of the simulation', () => {
  const b = battle(), q = b.squadsOf('blue')[0]; for (const s of b.soldiers) s.up = 0; const e = eyesFor(b, q)[0]; let n = 0, same = 0;
  for (let i = 0; i < 48; i++) for (const d of [20, 45, 70]) { const a = i / 48 * Math.PI * 2, x = e.x + Math.cos(a) * d, y = e.y + Math.sin(a) * d; if (!b.map.inside(x, y) || d > e.reach) continue; n++; const los = b.map.los(e.x, e.y, x, y); if ((los > 0.2) === (clearTo(b.map, e.x, e.y, a, e.reach) >= d - 1)) same++; } assert.ok(same / n > 0.9, `${same} of ${n}`);
  const s = sightOf(b, q); assert.equal(s.round.length, eyesFor(b, q).length); assert.ok(s.round.flat().every(p => p.every(Number.isFinite)));
});
test('drawing it is cheap, changes nothing in the battle, and only shows our own', () => {
  const b = battle(), before = JSON.stringify([b.rng.s, b.soldiers.map(s => [s.x, s.y, s.facing])]), S = new Sight(b); let fills = 0; const ctx = { globalAlpha: 1, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() { fills++; }, createRadialGradient: () => ({ addColorStop() {} }) };
  const xf = { ox: 0, oy: 0, scale: 5 }, took = []; for (let i = 0; i < 40; i++) { const t0 = spent(); S.draw(ctx, xf, { selected: new Set(b.squads.map(s => s.id)) }, i, 0.1); took.push(spent() - t0); } const ms = took.sort((p, q) => p - q)[3]; /* the quickest, and on the processor instead of on the wall: other tests run at the same time. About 9 on a quiet machine */ assert.equal(fills, 40 * 2 * 3, 'three blue squads, never the red one'); assert.ok(ms < 25, `${ms.toFixed(1)} ms`); assert.equal(JSON.stringify([b.rng.s, b.soldiers.map(s => [s.x, s.y, s.facing])]), before);
});
test('a house that has come down loses its floor sign', () => {
  const m = new BattleMap(), b = { id: 0, x: 20, y: 20, w: 8, h: 6, floors: 3 }; for (let y = 20; y < 26; y++) for (let x = 20; x < 28; x++) m.set(x, y, T.WALL); assert.equal(standing(m, m.tiles, b), true); for (let y = 20; y < 26; y++) for (let x = 20; x < 27; x++) m.set(x, y, T.RUBBLE); assert.equal(standing(m, m.tiles, b), false);
});
