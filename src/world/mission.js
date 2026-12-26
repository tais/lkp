// A single mission: one battle without a campaign. It is a World like any other, cut down to one town, the troops that meet there and the guns behind
// them, with its battle on paper. So the battle, the save and the debrief work as they do in a campaign, and nobody moves the clock of this world.
// The same choices and the same seed always give the same mission.
import { FIELDS, SIDES, other } from '../core/constants.js';
import { RNG, hashSeed } from '../core/rng.js';
import { UNIT_TYPES } from '../data/units.js';
import { TASK_FORCES } from '../data/names.js';
import { createWorld, START_HOUR, TICKS_PER_HOUR } from './world.js';
import { crewSize } from './roster.js';
import { REACH } from './guns.js';
import { count } from './supply.js';

export const MISSION = {
  place: ['village', 'urban', 'industrial', 'farmland', 'airfield'], role: ['attack', 'defend'], size: ['small', 'normal', 'large'],
  troops: ['mixed', 'infantry', 'armour'], enemy: ['weaker', 'even', 'stronger'], light: ['day', 'night'],
};
export const DEFAULT_MISSION = { place: 'village', role: 'attack', size: 'small', troops: 'mixed', enemy: 'even', light: 'day' };
export const ODDS = { weaker: 0.7, even: 1, stronger: 1.35 }; // what his troops are worth against ours, in points

// Who comes, the most important first: a smaller force is the front of the list. With armour on both sides there is always somebody who can stop it.
const TROOPS = {
  blue: {
    mixed: ['command', 'rifle', 'at', 'mg', 'rifle', 'ifv', 'assault', 'rifle', 'sniper', 'mortar', 'tank', 'rifle', 'assault', 'at', 'mg', 'engineer', 'mrap', 'rifle', 'drone', 'rifle'],
    infantry: ['command', 'rifle', 'mg', 'rifle', 'assault', 'sniper', 'rifle', 'mortar', 'assault', 'engineer', 'rifle', 'mg', 'rifle', 'assault', 'drone', 'rifle', 'mortar', 'mg', 'rifle', 'engineer'],
    armour: ['cmdv', 'tank', 'rifle', 'at', 'ifv', 'rifle', 'mrap', 'tank', 'assault', 'ifv', 'rifle', 'at', 'engineer', 'tank', 'rifle', 'mrap', 'ifv', 'assault', 'aa', 'rifle'],
  },
  red: {
    mixed: ['command', 'regular', 'rpg', 'mg', 'regular', 'ifv', 'militia', 'regular', 'technical', 'sniper', 'tank', 'regular', 'militia', 'rpg', 'mg', 'mortar', 'technical', 'regular', 'militia', 'regular'],
    infantry: ['command', 'regular', 'mg', 'regular', 'militia', 'sniper', 'regular', 'mortar', 'militia', 'rpg', 'regular', 'mg', 'regular', 'militia', 'regular', 'militia', 'mortar', 'mg', 'regular', 'sniper'],
    armour: ['cmdv', 'tank', 'regular', 'rpg', 'ifv', 'regular', 'technical', 'tank', 'militia', 'ifv', 'regular', 'rpg', 'technical', 'tank', 'regular', 'militia', 'ifv', 'regular', 'aa', 'regular'],
  },
};
const FILL = { blue: ['rifle', 'assault', 'mg', 'engineer', 'mrap'], red: ['militia', 'regular', 'mg', 'technical', 'rpg'] }; // the last place goes to whoever makes the sum come out
const SUPPORT = { small: { guns: 1, jet: 0.5 }, normal: { guns: 2, jet: 1 }, large: { guns: 2, jet: 1 } };                    // the same for both. A battery has a recon drone with it
const HOURS = { day: [7, 17], night: [21, 22.5] }, WORKS = [0.55, 0.85]; // in all of these hours the men see equally well. WORKS: below the first number the defender has not dug in, below the second he has sandbags, and trenches above that
const NEAR = REACH.guns - 20;

// What a squad fresh from the depot is worth, as in squadValue() of roster.js.
const worth = type => { const { cost, xp: [a, b] } = UNIT_TYPES[type]; return cost * (0.75 + ((a + b) / 2 + 0.12 / crewSize(type)) * 0.7); };
export const forceWorth = types => types.reduce((n, type) => n + worth(type), 0);
const wheels = type => UNIT_TYPES[type].kind === 'vehicle';

// So many squads that they are worth about this much. The last one or two are chosen for the sum.
function upTo(side, list, points) {
  const spare = FILL[side].filter(type => list.some(wheels) || !wheels(type));
  let n = 0, sum = 0; while (n < list.length && sum + worth(list[n]) / 2 < points) sum += worth(list[n++]);
  const off = types => Math.abs(forceWorth(types) - points), ends = spare.flatMap((a, i) => [[a], ...spare.slice(i).map(c => [a, c])]); let best = list.slice(0, Math.max(3, n));
  for (const k of [n, n - 1]) for (const end of ends) { const types = [...list.slice(0, k), ...end]; if (k > 3 && types.length <= list.length && off(types) < off(best) - 2) best = types; }
  return best;
}
// Whatever a tool, a save or somebody in a hurry gives us becomes a full set of choices.
export function missionOptions(options = {}) { return Object.fromEntries(Object.keys(MISSION).map(k => [k, MISSION[k].includes((options || {})[k]) ? options[k] : DEFAULT_MISSION[k]])); }

// { blue: [types], red: [types] }: the squads that take the field. The side with more of them fills it, the other one is worth as much as the choice of the enemy says.
export function missionForces(options) {
  const { size, troops, enemy } = missionOptions(options), most = FIELDS[size].squads, full = side => TROOPS[side][troops].slice(0, most), k = ODDS[enemy];
  const red = full('red'), blue = upTo('blue', full('blue'), forceWorth(red) / k); if (blue.length < most || Math.abs(forceWorth(blue) * k / forceWorth(red) - 1) < 0.03) return { blue, red };
  const all = full('blue'); return { blue: all, red: upTo('red', full('red'), forceWorth(all) * k) };
}

export function createMission({ seed = 1, ...choices } = {}) {
  const m = missionOptions(choices), rng = new RNG(hashSeed('mission', seed, ...Object.values(m))), world = createWorld(seed, { size: 'small' }), attacker = m.role === 'attack' ? 'blue' : 'red', defender = other(attacker);
  Object.assign(world, { groups: [], transports: [], convoys: [], shellings: [], reports: { blue: [], red: [] }, said: {}, log: [], events: [] });
  world.ai.red.asleep = true; world.sides.blue.raised = rng.int(0, Math.min(12, TASK_FORCES.length) - 1); world.sides.red.raised = rng.int(0, 9);
  const hour = rng.range(...HOURS[m.light]); world.ticks = Math.round((hour - START_HOUR) * TICKS_PER_HOUR); world.time = START_HOUR + world.ticks / TICKS_PER_HOUR;

  const { t, from, home } = choosePlace(world, m.place, rng); if (t.kind !== m.place) t.kind = m.place;
  for (const [q, side] of [[t, defender], [from, attacker], [home, defender]]) if (!q.capital) q.owner = side; world.resupply();
  const dug = rng.next(), works = dug < WORKS[0] ? 0 : dug < WORKS[1] ? 1 : 2; for (const q of world.territories) delete q.works; if (works) t.works = { level: works, job: null, seen: works };

  const forces = missionForces(m), base = { [attacker]: from, [defender]: home }, raise = (side, at, types) => { const g = world.newGroup(side, at.id); for (const type of types) g.squads.push(world.newSquad(side, type, g)); g.plan = [...types]; return g; };
  const { guns, jet } = SUPPORT[m.size], jets = rng.chance(jet);
  for (const side of SIDES) { for (const types of split(forces[side])) raise(side, side === attacker ? from : t, types); raise(side, base[side], Array(guns).fill('battery')); }
  for (const g of world.groups) count(g); world.look('blue'); // what we know of him comes from the last town before this one
  for (const g of world.groups) if (g.side === attacker && world.fighters(g)) { g.cameFrom = from.id; g.territoryId = t.id; world.place(g); }
  world.startBattle(t.id, attacker, from.id); const b = world.battleAt(t.id); b.field = m.size;
  for (const side of SIDES) { const airfields = jets ? [runway(world, side, t)] : []; Object.assign(b.fire[side], { airfields, fields: airfields.length }); }
  Object.assign(world, { said: {}, log: [], events: [], mission: { ...m, seed, at: t.id } }); return world;
}
// The town they fight over, where the attack comes from, and where the defender has his guns: neighbours on two different sides, near enough for a battery.
function choosePlace(world, kind, rng) {
  const all = world.territories.filter(t => !t.capital).map(t => {
    const near = t.neighbors.map(id => world.territory(id)).filter(q => !world.link(t.id, q.id).sea && Math.hypot(q.x - t.x, q.y - t.y) <= NEAR), pairs = near.flatMap(from => near.filter(home => world.edge(t.id, home.id) !== world.edge(t.id, from.id)).map(home => ({ t, from, home })));
    return { t, pairs };
  }).filter(e => e.pairs.length), fit = all.filter(e => e.t.kind === kind);
  return rng.pick(rng.pick(fit.length ? fit : all).pairs);
}
// A task force has ten squads at most, so a large force is two of them, each with some of everything.
const split = types => { if (types.length <= 10) return [types]; const men = types.filter(t => !wheels(t)), cars = types.filter(wheels), out = [[], []]; men.forEach((t, i) => out[i % 2].push(t)); cars.forEach(t => (out[0].length < out[1].length ? out[0] : out[1]).push(t)); return out; };
// Where his jets come from: an airfield of his own, or else his capital.
function runway(world, side, t) {
  const q = world.held(side).filter(o => o.kind === 'airfield' && o !== t).sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y))[0] || world.territory(world.sides[side].capitalId);
  return { id: `field:${q.id}`, territoryId: q.id, place: q.name, name: q.name, missions: 2, skill: 0.5 };
}
