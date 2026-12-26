// Everything that fires for a battle from outside it, one entry for each: a howitzer battery, a rocket battery, helicopters, the jet of an airfield,
// a recon drone. We call them tubes. Every tube has its own missions and its own clock: who has two batteries fires twice as often, or twice as much at once.
//
//   S.tubes: [{ id, kind, name, place, territoryId, missions, max, readyAt, skill, given }]    plain data, in the order they were reported
//   S.fired: [tube id, ...]                                                                   one for every mission, in the order they went out
//
// id is the squad for whatever is a squad, 'field:<territoryId>' for a jet and 'eye:<group or field>' for a drone. given: what the world last said it had,
// so that a convoy that reaches the battery in the middle of a battle counts, or a load it fired at another place, and shells fired here are not handed out again.
import { SUPPORT } from '../data/units.js';
import { clamp } from '../core/math.js';

export const TUBES = { // max: missions when fully supplied. reload: seconds from one call to the next, for a green crew
  gun:     { max: 3, reload: 40 },
  rocket:  { max: 1, reload: 0 },
  gunship: { max: 2, reload: 90 },
  jet:     { max: 2, reload: 240 },
  eye:     { max: 2, reload: 45 },
};
const SKILLED = { reload: 0.25, spread: 0.2 };  // what the best crew takes off both
const WIDER = 0.14;                             // every extra battery on the same spot spreads the shells by this much more
export const tubeOf = kind => (SUPPORT[kind] ? SUPPORT[kind].tube : kind);
const cap = (n, max) => clamp(Math.floor(Number.isFinite(n) ? n : max), 0, max);
const half = (e, max) => (e.resting ? Math.ceil(max / 2) : max); // has fired for hours

// What the world reports, as tubes. airfields is the list behind the number `fields`. An entry may have a `max` of its own.
function listed(fire) {
  const out = [], add = (kind, id, e, max = e.max ?? TUBES[kind].max) => { if (!out.some(t => t.id === id)) out.push({ id, kind, name: e.name || e.place || '', place: e.place || '', territoryId: e.territoryId ?? null, missions: cap(e.missions ?? half(e, max), max), max, readyAt: 0, skill: clamp(e.skill ?? 0, 0, 1) }); };
  for (const e of fire.guns || []) add('gun', e.squadId, e);
  for (const e of fire.rockets || []) add('rocket', e.squadId, e);
  for (const e of fire.gunships || []) add('gunship', e.squadId, e);
  const fields = Array.isArray(fire.airfields) ? fire.airfields : Array.isArray(fire.fields) ? fire.fields : Array.from({ length: Math.min(9, fire.fields || 0) }, (_, i) => ({ territoryId: `${i + 1}`, place: '' }));
  for (const e of fields) add('jet', `field:${e.territoryId}`, e);
  // A drone comes with every group of batteries and from every airfield.
  for (const e of fire.guns || []) add('eye', `eye:${e.groupId ?? e.squadId}`, { ...e, missions: undefined, max: undefined, resting: false });
  for (const e of fields) add('eye', `eye:field:${e.territoryId}`, { ...e, missions: undefined, max: undefined });
  return out;
}
// Papers from before there were tubes only give a number of points: forty of them were one load of shells.
function fromPoints(points) {
  const out = [], one = (kind, id, missions) => out.push({ id, kind, name: '', place: '', territoryId: null, missions, max: TUBES[kind].max, readyAt: 0, skill: 0 });
  for (let n = Math.round(points / 40), i = 1; n > 0; n -= 3, i++) one('gun', `guns:${i}`, Math.min(3, n));
  if (points >= 70) one('jet', 'field:1', points >= 200 ? 2 : 1); if (points >= 20) one('eye', 'eye:1', 2); return out;
}
export function makeTubes(fire, points = 0) { return (fire ? listed(fire) : fromPoints(points)).map(t => ({ ...t, given: t.missions })); }

// The world reports again: guns that come within reach join, who has left is gone. Who stays keeps his own count and his own clock.
export function retube(S, fire) {
  const was = new Map(S.tubes.map(t => [t.id, t])), gone = S.gone || (S.gone = {}); let fresh = false;
  S.tubes = listed(fire).map(t => {
    const old = was.get(t.id) || gone[t.id]; if (!was.has(t.id)) fresh = true;
    if (!old) return { ...t, given: t.missions };
    return { ...t, missions: S.endless ? t.max : clamp(old.missions + t.missions - old.given, 0, t.max), readyAt: old.readyAt, given: t.missions };
  });
  for (const t of was.values()) if (!S.tubes.some(k => k.id === t.id)) gone[t.id] = t;
  return fresh;
}
export const fill = S => { for (const t of S.tubes) { t.missions = t.max; t.readyAt = 0; } };
export const missionsLeft = S => S.tubes.reduce((n, t) => n + t.missions, 0);
export function firedBy(S) { const out = {}; for (const id of S.fired) out[id] = (out[id] || 0) + 1; return out; }

// Seconds until the same tube can be called again. Smoke is loaded and laid in half the time.
export const reloadOf = (t, kind) => (SUPPORT[kind] && SUPPORT[kind].reload ? SUPPORT[kind].reload : TUBES[t.kind].reload) * (t.kind === 'gun' ? 1 - SKILLED.reload * t.skill : 1);
export const spreadOf = tubes => (1 - SKILLED.spread * tubes.reduce((n, t) => n + t.skill, 0) / Math.max(1, tubes.length)) * (1 + WIDER * (tubes.length - 1));
export const eagerly = (p, q) => q.missions - p.missions || p.readyAt - q.readyAt || (p.id < q.id ? -1 : 1); // the fullest battery first, so that they last equally long
