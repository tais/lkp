// Everything that fires from a distance: which guns, rockets and helicopters reach which town, what they are worth in a battle, and the
// shelling of a town before anybody goes in.
import { SIDES, other } from '../core/constants.js';
import { clamp } from '../core/math.js';
import { UNIT_TYPES, WORKS } from '../data/units.js';
import { squadXp } from './roster.js';
import { COUNT, TIDY_HOURS, copy, crewed, fields, list, men, no, ok, poor, stands } from './rules.js';
import { loads, maxLoads, spend } from './supply.js';
import { closed } from './air.js';

// World units. A gun covers about 28 km: its own sector and two or three neighbours.
export const REACH = { guns: 700, rockets: 1150, gunships: 1300, airDefence: 600 }; // towns lie 400 to 800 apart: with less, air defence next door would cover nobody
const KIND = { battery: 'guns', rockets: 'rockets', gunship: 'gunships' };
const JET = { missions: 2, skill: 0.5 };                                                   // one bomb, and one more a few minutes later
export const SHELLING = { most: 3, price: 35, shells: 1, hours: 2, rest: 6, hit: 0.08, rockets: 0.11, killed: 0.35, works: 0.35, shaken: 6, worst: 0.8 };

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const resting = (world, sq) => (sq.restUntil || 0) > world.time;
const flies = sq => !!UNIT_TYPES[sq.type].air || sq.type === 'gunship';

// ---------- who can fire ----------
export function shooters(world, territoryId, side, kinds = ['guns']) {
  const t = world.territory(territoryId), out = [];
  for (const g of world.groups) {
    if (g.side !== side || g.retreating || !stands(world, g)) continue;
    const at = world.territory(g.territoryId), far = gap(at, t);
    for (const sq of g.squads) {
      const kind = KIND[sq.type]; if (!kind || !kinds.includes(kind) || far > REACH[kind] || !crewed(sq)) continue;
      if (kind === 'gunships' && !(at.owner === side && !at.battleId && ['base', 'air'].includes(world.landing(at.id)) && !closed(world, at.id))) continue; // nowhere to refuel
      // missions: how often it can fire before somebody brings new shells. skill: how well the crew knows its work, 0 to 1.
      out.push({ squadId: sq.id, groupId: g.id, name: g.name, territoryId: at.id, place: at.name, kind, missions: loads(world, sq), max: maxLoads(world, sq), skill: Math.round(clamp(squadXp(sq), 0, 1) * 100) / 100, ...(resting(world, sq) ? { resting: true } : {}) });
    }
  }
  return out;
}
export function fireSupport(world, territoryId, side) {
  const all = shooters(world, territoryId, side, GUNS), of = kind => all.filter(e => e.kind === kind), t = world.territory(territoryId);
  const airfields = world.held(side).filter(q => q.kind === 'airfield' && q.supplied && !q.battleId && !closed(world, q.id)).sort((a, b) => gap(a, t) - gap(b, t)).map(q => ({ id: `field:${q.id}`, territoryId: q.id, place: q.name, name: q.name, ...JET }));
  return {
    guns: of('guns'), rockets: of('rockets'), gunships: of('gunships'), fields: airfields.length, airfields,
    // Air defence next door covers a battle a little. Whoever is in the battle itself is on the field.
    airDefence: world.groups.filter(g => g.side === side && !g.inBattle && stands(world, g) && g.territoryId !== territoryId && gap(world.territory(g.territoryId), t) <= REACH.airDefence).reduce((n, g) => n + g.squads.filter(sq => sq.type === 'aa' && sq.vehicle && sq.vehicle.hp > 0.2).length, 0),
  };
}
const GUNS = ['guns', 'rockets', 'gunships'];
// Guns that come within reach, or leave, or get new shells, or have fired them elsewhere, while the fight goes on. The battle keeps its own count
// of what it has used: `missions` is what stands beside the gun as far as we know here.
export function watchGuns(world) {
  const key = f => `${GUNS.flatMap(k => f[k] || []).map(g => `${g.squadId} ${g.missions}`).join()}|${(f.airfields || []).map(q => q.id).join()}|${Math.min(1, f.airDefence || 0)}`;
  for (const b of world.battles) for (const side of SIDES) {
    const fire = world.fireSupport(b.territoryId, side), was = b.fire && b.fire[side]; if (!was || key(fire) === key(was)) continue;
    b.fire[side] = copy(fire); world.emit('fire', '', { territoryId: b.territoryId, side, fire: copy(fire) });
  }
}
// What a battle has fired comes off the stock of every battery that took part. `fired`: { squadId: missions }.
export function takeShells(world, fired) { for (const [id, n] of Object.entries(fired || {})) { const sq = world.squad(id); if (sq && KIND[sq.type]) spend(world, sq, n); } }

// ---------- shelling a town ----------
const garrison = (world, territoryId, side) => world.groupsAt(territoryId, side).filter(g => !g.inBattle);
// all: every battery in range instead of the usual three, for our side only: the enemy never uses more than three on one town. `many` is how many
// that would be and `places` where they stand, for whoever has a choice to show, and `idle` counts the others in range by what keeps them: { rest, empty, busy }.
export function canBombard(world, territoryId, side = 'blue', all = false) {
  const t = world.territory(territoryId), bad = reason => ({ ok: false, guns: [], cost: SHELLING.price, shells: SHELLING.shells, hours: SHELLING.hours, reason }); if (!t) return bad('No such territory');
  if (t.owner === side) return bad('This is our own town');
  if (t.battleId) return bad('There is fighting here. Call the guns in the battle itself');
  if (world.groupsAt(territoryId, side).length) return bad('Our own men are in the town');
  if (!t.owner && !world.reports[side].some(r => r.territoryId === t.id && r.age < 8)) return bad('No enemy known here');
  if (world.shellings.some(s => s.territoryId === t.id && s.side === side)) return bad('Our guns are firing at it already');
  const near = shooters(world, territoryId, side, ['guns', 'rockets']), loaded = near.filter(e => e.missions >= SHELLING.shells);
  if (!near.length) return bad('No battery in range that stands still');
  if (!loaded.length) return bad(near.length > 1 ? 'The guns are out of shells. The next convoy brings some' : 'The battery is out of shells. The next convoy brings some');
  const fresh = loaded.filter(e => !e.resting && !world.shellings.some(s => s.squadIds.includes(e.squadId)) && !world.group(e.groupId).inBattle);
  if (!fresh.length) {
    const there = [...new Set(loaded.filter(e => world.group(e.groupId).inBattle).map(e => e.place))], aim = world.shellings.find(s => loaded.some(e => s.squadIds.includes(e.squadId))); if (there.length) return bad(`The guns are in the fight at ${list(there)}`);
    if (aim) return bad(`The guns are firing at ${world.territory(aim.territoryId).name}`);
    const rest = loaded.map(e => Math.ceil(world.squad(e.squadId).restUntil - world.time)), first = Math.max(1, Math.min(...rest)), last = Math.max(...rest), say = n => (n < 2 ? 'an hour' : `${n} hours`);
    return bad(last > first ? `The guns rest. The first can fire in ${say(first)}, all of them in ${say(last)}` : `The guns need ${say(first)} of rest`);
  }
  const busy = loaded.filter(e => world.group(e.groupId).inBattle || world.shellings.some(s => s.squadIds.includes(e.squadId))).length, idle = { rest: loaded.length - fresh.length - busy, empty: near.length - loaded.length, busy };
  // As many as the purse allows, so one more battery never makes it impossible. The fullest go first, so that the others keep theirs for the attack.
  fresh.sort((a, b) => b.missions / b.max - a.missions / a.max);
  const purse = world.sides[side].points, n = clamp(Math.floor(purse / SHELLING.price), 1, all && side === 'blue' ? fresh.length : Math.min(SHELLING.most, fresh.length)), cost = n * SHELLING.price, guns = fresh.slice(0, n), low = poor(world, side, cost);
  return { ok: !low, guns, cost, shells: n * SHELLING.shells, hours: SHELLING.hours, many: fresh.length, places: [...new Set(fresh.map(e => e.territoryId))], idle, reason: low ? low.reason : null };
}
export const gunCommands = {
  bombard(world, side, { territoryId, all = false }) {
    const can = canBombard(world, territoryId, side, !!all); if (!can.ok) return no(can.reason);
    const t = world.territory(territoryId), from = [...new Set(can.guns.map(e => e.territoryId))];
    world.sides[side].points -= can.cost;
    for (const e of can.guns) { const sq = world.squad(e.squadId); spend(world, sq, SHELLING.shells); sq.restUntil = Math.round((world.time + SHELLING.hours + SHELLING.rest) * 100) / 100; }
    world.shellings.push({ id: `h${world.nextId++}`, side, territoryId, from, guns: can.guns.length, rockets: can.guns.filter(e => e.kind === 'rockets').length, squadIds: can.guns.map(e => e.squadId), left: SHELLING.hours, total: SHELLING.hours });
    const edges = [...new Set(from.map(id => compassOf(t, world.territory(id))))]; // where enemy guns stand is his secret, where the shells come from is not
    const who = `${COUNT[can.guns.length] || can.guns.length} ${can.guns.length === 1 ? 'battery' : 'batteries'}`;
    world.emit('bombard', side === 'blue' ? `${who} at ${list(from.map(id => world.territory(id).name))} ${can.guns.length === 1 ? 'opens' : 'open'} fire on ${t.name}.` : `Shells are falling on ${t.name}. Enemy guns${edges.length === 1 ? `, from the ${edges[0]}` : ', from several sides'}.`, { territoryId, side, phase: 'start', from: side === 'blue' ? from : [], edges, tone: side === 'blue' ? 'info' : 'bad' });
    return ok({ cost: can.cost, shells: can.shells, guns: can.guns.length, hours: SHELLING.hours });
  },
};
const compassOf = (a, b) => { const dx = b.x - a.x, dy = b.y - a.y; return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : dy > 0 ? 'south' : 'north'; };

export function stepShellings(world) {
  for (const s of [...world.shellings]) {
    const t = world.territory(s.territoryId); s.left = Math.max(0, s.left - TIDY_HOURS);
    // A battery that marches off or has to defend itself stops firing. Nobody shells a town his own men have reached.
    const still = s.squadIds.filter(id => { const g = world.groupOfSquad(id); return g && !g.inBattle && stands(world, g) && s.from.includes(g.territoryId); });
    if (still.length < s.squadIds.length) { s.lost = (s.lost || 0) + (s.squadIds.length - still.length) * s.left / s.total; s.squadIds = still; }
    if (s.left > 1e-6 && still.length && t.owner !== s.side && !world.groupsAt(t.id, s.side).length) continue;
    finish(world, s);
  }
}
// Also when a battle starts in the town: what has been fired until then counts.
export function endShelling(world, territoryId) { for (const s of world.shellings.filter(q => q.territoryId === territoryId)) finish(world, s); }

function finish(world, s) {
  world.shellings = world.shellings.filter(q => q !== s);
  const t = world.territory(s.territoryId), side = s.side, foe = other(side), { rng } = world, done = 1 - s.left / s.total, fired = Math.max(0, s.guns * done - (s.lost || 0));
  const over = (text, tone = 'info') => world.emit('bombard', text, { territoryId: t.id, side, phase: 'end', from: s.from, tone });
  if (fired < 0.1) { if (side === 'blue') over(`The guns stopped before they hit anything at ${t.name}.`); return; }
  const level = t.owner === side ? 0 : world.works(t.id).level, howitzers = (s.guns - s.rockets) / s.guns, tally = { killed: 0, wounded: 0, vehicles: 0 }, target = garrison(world, t.id, foe), there = target.reduce((n, g) => n + g.squads.reduce((k, sq) => k + sq.soldiers.length, 0), 0);
  // Who looks: our men in the town or next door, or only people in a town of ours, or nobody.
  const near = [t.id, ...t.neighbors].some(n => world.groupsAt(n, side).length), seen = near || t.neighbors.some(n => world.territory(n).owner === side);
  const chance = Math.min(SHELLING.worst, 1 - (1 - SHELLING.hit * (1 - level / 4)) ** (fired * howitzers) * (1 - SHELLING.rockets * (1 - level * 0.3)) ** (fired * (1 - howitzers))); // somebody always sits it out in a cellar
  for (const g of target) {
    for (const sq of g.squads) {
      const p = chance * (sq.vehicle ? 0.35 : 1), stay = [];
      for (const m of sq.soldiers) {
        if (!rng.chance(p)) { stay.push(m); continue; }
        if (m.status === 'wounded' || rng.chance(SHELLING.killed)) { tally.killed++; world.mourn(foe, m, sq, t); continue; }
        m.status = 'wounded'; tally.wounded++; stay.push(m);
      }
      if (sq.vehicle && rng.chance(chance * 2)) { sq.vehicle.hp = Math.max(0.15, sq.vehicle.hp - rng.range(0.1, 0.35)); tally.vehicles++; }
      if (stay.length < sq.soldiers.length) { sq.soldiers = stay; if (stay.length) world.pickLeader(sq); }
    }
    g.squads = g.squads.filter(sq => sq.soldiers.length);
    g.shaken = { at: world.time, v: Math.round(clamp((g.shaken ? shock(world, g) * 0.5 : 0) + 0.3 + 0.2 * fired - level * 0.05, 0.15, 1) * 100) / 100 };
    if (g.training) world.stopTraining(g);
  }
  world.dropEmptyGroups();
  let broken = false; if (level && t.owner === foe && rng.chance(Math.min(0.9, SHELLING.works * Math.min(1, fired) * Math.max(1, fired / SHELLING.most)))) { broken = true; t.works = { ...t.works, level: level - 1, job: null, seen: Math.min(t.works.seen || 0, side === 'blue' && !seen ? 9 : level - 1) }; }
  const hit = tally.killed + tally.wounded;
  if (side === 'blue') {
    if (t.owner === 'blue') { over(`The guns have stopped: ${t.name} is ours.`, 'good'); return; }
    const works = level ? broken ? ', and part of the defenses is gone' : ', the defenses held' : '';
    over(`The guns have stopped at ${t.name}. ${!seen ? 'Nobody is close enough to see what they hit.' : hit ? `Perhaps ${guess(rng, hit, there, near)} hit${works}.` : `It looks as if they hit ${broken ? 'only the defenses' : 'nobody'}.`} Whoever is there will be shaken for some hours.`, 'good');
  } else if (t.owner === 'blue' || world.groupsAt(t.id, 'blue').length) world.emit('bombard', `The shelling of ${t.name} has stopped. ${hit ? `${tally.killed ? `${tally.killed} killed` : 'Nobody killed'}, ${tally.wounded} wounded.` : 'No losses.'}${broken ? ` The ${WORKS[level].name.toLowerCase()} there ${/s$/.test(WORKS[level].name) ? 'are' : 'is'} ruined.` : ''}`, { territoryId: t.id, side, phase: 'end', from: [], tone: hit ? 'bad' : 'warn' });
}
// What somebody next door makes of it. Never exact and never more than were there: a narrow guess from our own men, a wide one from people in town.
function guess(rng, hit, there, near) {
  const wide = near ? 0.12 : 0.3, v = hit * Math.exp(rng.gauss(0, near ? 0.08 : 0.3)), high = Math.min(there, Math.max(2, Math.ceil(v * (1 + wide)))), low = Math.min(high, Math.max(1, Math.floor(v * (1 - wide))));
  return low === high ? men(low) : `${low} to ${high} men`;
}
// How shaken a group still is: it fades, and after six hours it is over.
export function shock(world, g) { const age = g.shaken ? world.time - g.shaken.at : Infinity; return age < SHELLING.shaken ? g.shaken.v * (1 - 0.6 * age / SHELLING.shaken) : 0; }

// Guns and helicopters that were lost while they helped a battle somewhere else.
export function takeLosses(world, ids, t, losses) {
  for (const id of ids || []) {
    const g = world.groupOfSquad(id); if (!g) continue; const sq = g.squads.find(q => q.id === id), air = flies(sq); if (fields(sq)) continue;
    for (const s of sq.soldiers) world.mourn(g.side, s, sq, t);
    g.squads = g.squads.filter(q => q !== sq); losses[g.side].men += sq.soldiers.length; losses[g.side].squads++; losses[g.side][air ? 'aircraft' : 'guns']++;
    world.say(g.side === 'blue' ? `${g.name} has lost ${air ? 'its attack helicopters' : 'a battery'} over ${t.name}.` : `Enemy attack helicopters were shot down over ${t.name}.`, { tone: g.side === 'blue' ? 'bad' : 'good', territoryId: t.id });
    if (!g.squads.length) for (const b of world.battles) b.groupIds[g.side] = b.groupIds[g.side].filter(q => q !== g.id);
  }
}
