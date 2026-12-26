// Small things every part of the campaign rules needs: answers to commands, words, who may do what, and roads.
import { MAX_GROUP_SQUADS, other } from '../core/constants.js';
import { clamp, thousands } from '../core/math.js';
import { UNIT_TYPES } from '../data/units.js';
import { polylineLength } from './worldgen.js';

export const TICKS_PER_HOUR = 600;   // 30 a second at normal speed
export const TIDY_EVERY = 60;        // ticks between the slower jobs: supply, reports, the enemy command
export const TIDY_HOURS = TIDY_EVERY / TICKS_PER_HOUR;
export const MOST_DIGGERS = 10; // engineer teams that speed up the work on one town
export const SETTLE_HOURS = 6;        // a captured town needs this long before its depots feed anybody
export const CAPTURE_HOURS = { neutral: 0.4, enemy: 0.8, capital: 4 }; // a capital takes long enough for a group one road away to come back

export const copy = v => JSON.parse(JSON.stringify(v));
export const ok = (extra = {}) => ({ ok: true, ...extra });
export const no = reason => ({ ok: false, reason });
export const last = list => list[list.length - 1];
export const men = n => (n === 1 ? 'one man' : `${n} men`);
export const hours = h => (h < 0.75 ? 'half an hour' : h < 1.5 ? 'an hour' : `${Math.round(h)} hours`);
export const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export const list = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${last(names)}`);
export const short = name => name.replace(/^Task Force /, ''); // "Castle": what the men say, and what their squads are called after

export const isTruck = sq => sq.type === 'truck';
export const fields = sq => !UNIT_TYPES[sq.type].offMap;      // goes onto a battlefield
export const fights = sq => fields(sq) && !isTruck(sq);       // and can take ground there: trucks come along, but nobody surrenders a town to them
export const crewed = sq => sq.soldiers.filter(m => m.status === 'ok').length > 1; // it takes two fit men to work a gun
export const tally = types => { const n = {}; for (const t of types) n[t] = (n[t] || 0) + 1; return n; };
export const waiting = (world, g) => !!(g.move && g.move.wait && !g.move.progress && g.move.from === g.move.wait.at && world.time < g.move.wait.until);
// Standing in a town, also when it only waits there for the others.
export const stands = (world, g) => !g.move || waiting(world, g);

export function own(world, side, id) {
  const g = world.group(id);
  if (!g || g.side !== side) return { bad: no('That is not your task force') };
  if (g.inBattle) return { g, bad: no('This task force is in a battle') };
  return { g };
}
// For things that need depots: standing on supplied ground of your own.
export function atDepot(world, side, g) {
  if (g.inBattle) return no('This task force is in a battle');
  if (!stands(world, g)) return no('This task force is on the move');
  return depot(world, side, g.territoryId);
}
export function depot(world, side, territoryId) {
  const t = world.territory(territoryId);
  if (!t) return no('No such territory');
  if (t.owner !== side) return no('Only on your own ground');
  if (t.battleId) return no('There is fighting here');
  if (world.groupsAt(territoryId, other(side)).length) return no('Enemy troops are in the town'); // nobody signs up while they are taking it
  if (!t.supplied) return no('Cut off from supply');
  return null;
}
export const poor = (world, side, cost) => (world.sides[side].points < cost ? no(`Needs ${thousands(Math.ceil(cost - world.sides[side].points))} more points`) : null);

// What a group should look like never shrinks by losses. It grows when somebody is added on purpose, and an empty place gives way when there is no room.
export function extendPlan(g, coming = []) {
  const have = [...g.squads.map(s => s.type), ...coming], left = tally(have), rest = [];
  for (const t of g.plan || []) if (left[t]) left[t]--; else rest.push(t);
  g.plan = [...have, ...rest].slice(0, MAX_GROUP_SQUADS);
}
export function dropFromPlan(g, type) { const i = (g.plan || []).lastIndexOf(type); if (i >= 0) g.plan.splice(i, 1); }
export function blendSupply(to, supply, count) { to.supply = to.squads.length ? (to.supply * to.squads.length + supply * count) / (to.squads.length + count) : supply; }

// Lengths along each road, worked out once per link object. A cache, not state.
const roadLengths = new WeakMap();
export function pointOnRoad(link, from, t) {
  let at = roadLengths.get(link);
  if (!at) { at = [0]; for (let i = 1; i < link.points.length; i++) at.push(at[i - 1] + polylineLength([link.points[i - 1], link.points[i]])); roadLengths.set(link, at); }
  return pointOnLine(link.points, at, link.a === from ? t : 1 - t);
}
export function pointOnLine(points, at, t) {
  const want = at[at.length - 1] * clamp(t, 0, 1); let i = 1;
  while (i < at.length - 1 && at[i] < want) i++;
  const k = (want - at[i - 1]) / (at[i] - at[i - 1] || 1), [ax, ay] = points[i - 1], [bx, by] = points[i];
  return { x: ax + (bx - ax) * k, y: ay + (by - ay) * k };
}
