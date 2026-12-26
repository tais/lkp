// Persistent squads: the people who carry over from battle to battle.
import { UNIT_TYPES } from '../data/units.js';
import { FIRST, LAST, CALLSIGNS } from '../data/names.js';
import { RNG, hashSeed } from '../core/rng.js';
import { clamp } from '../core/math.js';

const newId = (rng, p) => p + Math.floor(rng.next() * 0xffffffff).toString(36) + Math.floor(rng.next() * 0xffff).toString(36);

export function makeCallsign(rng, side, used = new Set()) {
  for (let i = 0; i < 60; i++) {
    const name = `${rng.pick(CALLSIGNS[side])} ${rng.int(1, 9)}`;
    if (!used.has(name)) { used.add(name); return name; }
  }
  let n = 10; while (used.has(`${CALLSIGNS[side][0]} ${n}`)) n++;
  const name = `${CALLSIGNS[side][0]} ${n}`; used.add(name); return name;
}
// Green, trained, veteran, elite: what a man or a squad (the average of its men) may be called from here on. An average of equal numbers may fall a hair short.
export const XP_STEPS = [0, 0.35, 0.6, 0.8], XP_WORDS = ['green', 'trained', 'veteran', 'elite'];
export const xpStep = xp => Math.max(1, XP_STEPS.filter(v => xp >= v - 1e-9).length); // 1 to 4
export const rankFor = xp => Math.min(2, xpStep(xp) - 1); // sergeants and up are made by leading a squad
export function makeSoldier(rng, type, leader = false) {
  const [a, b] = UNIT_TYPES[type].xp;
  const xp = clamp(rng.range(a, b) + (leader ? 0.12 : 0), 0, 1);
  return { id: newId(rng, 'm'), name: `${rng.pick(FIRST)} ${rng.pick(LAST)}`, rank: leader ? 3 : rankFor(xp), xp, kills: 0, battles: 0, status: 'ok' };
}
export function crewSize(type) { const d = UNIT_TYPES[type]; return d.kind === 'vehicle' ? d.vehicle.crew : d.men.length; }
export function makeSquad(rng, side, type, name) {
  const soldiers = []; for (let i = 0; i < crewSize(type); i++) soldiers.push(makeSoldier(rng, type, i === 0));
  return {
    id: newId(rng, 's'), type, name: name || makeCallsign(rng, side), side, owner: side === 'blue' ? 'p1' : 'ai', soldiers,
    vehicle: UNIT_TYPES[type].kind === 'vehicle' ? { hp: 1, immobile: false } : null, kits: [], battles: 0, kills: 0,
  };
}
// A replacement for an empty place. The old hands teach him, so a veteran team stays a good team after its losses.
export function makeRecruit(rng, sq) {
  const m = makeSoldier(rng, sq.type), team = squadXp(sq);
  if (team > m.xp) { m.xp += (team - m.xp) * 0.4; m.rank = rankFor(m.xp); }
  return m;
}
export const squadXp = sq => (sq.soldiers.length ? sq.soldiers.reduce((n, s) => n + s.xp, 0) / sq.soldiers.length : 0);
export function squadStrength(sq) {
  const alive = sq.soldiers.reduce((n, s) => n + (s.status === 'ok' ? 1 : s.status === 'wounded' ? 0.4 : 0), 0) / crewSize(sq.type);
  return clamp(sq.vehicle ? alive * 0.4 + sq.vehicle.hp * 0.6 : alive, 0, 1);
}
export function squadValue(sq) {
  return UNIT_TYPES[sq.type].cost * squadStrength(sq) * (0.75 + squadXp(sq) * 0.7);
}
export { RNG, hashSeed };
