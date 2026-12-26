// Coordinated attacks. Task forces that go for the same enemy or neutral town arrive in the same moment: whoever is quick waits in the
// last town before it, whoever is on the last road already slows down, or goes in alone when the others are too far behind. Nobody turns
// round for it. That goes for the town they are sent to, and for the first one on the way that is not ours.
// Nothing here is remembered: sync() works it out again a few times an hour and after every order, so nobody waits for a group
// that has been stopped, beaten or sent elsewhere.
import { CAPTURE_HOURS, last, list, short, waiting } from './rules.js';

const GENTLE = 0.5;   // a column on the last road marches at half its pace at least: it never waits longer than it still has to march
const CLOSE = 0.5;    // hours: who comes this shortly after the other still comes with him
const EVEN = 0.03;    // hours that are not worth a wait
const DOOR = 0.1;     // hours the first one stands still at the edge of the town, for those right behind him

const ahead = g => (g.move ? g.move.path : g.next || []);
// Where a group will end up, or null when it is going nowhere.
export const goal = g => (ahead(g).length ? last(ahead(g)) : null);
// The first town on its way that somebody else holds, or nobody.
const contact = (world, g) => ahead(g).find(id => world.territory(id).owner !== g.side) || null;
const taking = t => (t.capital ? CAPTURE_HOURS.capital : t.owner ? CAPTURE_HOURS.enemy : CAPTURE_HOURS.neutral);

// Hours at full pace until a group reaches `to`, and the towns on the way where it can stop: { id, at }. No stops: it is on the last road.
export function timing(world, g, to = goal(g)) {
  const path = ahead(g), stops = []; let h, from;
  if (g.move) { ({ from } = g.move); if (!g.move.progress && world.territory(from).owner === g.side) stops.push({ id: from, at: 0 }); h = world.link(from, g.move.to).hours * (1 - g.move.progress); }
  else { const here = world.territory(g.territoryId); h = taking(here) * (1 - (here.capture && here.capture.side === g.side ? here.capture.progress : 0)); stops.push({ id: here.id, at: h }); h += world.link(here.id, path[0]).hours; }
  for (let i = 0; i < path.length - 1 && path[i] !== to; i++) {
    const t = world.territory(path[i]); if (t.owner !== g.side) h += taking(t); // it takes the towns on its way first, and can wait there afterwards
    stops.push({ id: t.id, at: h }); h += world.link(path[i], path[i + 1]).hours;
  }
  return { g, h, stops };
}
// What somebody with too much time does: 'go', 'wait', 'slow', or 'ahead' when he is too far on already and does not wait for them.
const plan = (e, T) => (T - e.h <= EVEN ? 'go' : e.stops.length ? 'wait' : e.h / T >= GENTLE ? 'slow' : 'ahead');

// Everybody of one side with this town on his orders who takes part, and the hours until they can all be there.
function party(world, side, to) {
  const t = world.territory(to); if (!t || t.owner === side || t.battleId || world.groupsAt(to, side).length) return null; // in contact already: everybody hurries
  if (!t.owner && world.reports[side].some(r => r.to === to && r.age < 3)) return null; // a race for an empty town: whoever is first digs in
  const all = world.groups.filter(g => g.side === side && !g.alone && !g.inBattle && !g.retreating && ahead(g).length && (goal(g) === to || contact(world, g) === to)).map(g => timing(world, g, to));
  // With the last one if anybody can wait for him, or else without him.
  for (const T of all.map(e => e.h).sort((a, b) => b - a)) { const set = all.filter(e => e.h <= T && plan(e, T) !== 'ahead'); if (set.length > 1) return { set, T }; }
  return null;
}

export function sync(world) {
  const first = new Set(), later = new Set(), done = new Set(), joined = new Set(), were = new Map();
  for (const g of world.groups) {
    if (g.move) { if (g.move.joint) were.set(g, g.move.joint); delete g.move.wait; delete g.move.pace; delete g.move.joint; } if (g.inBattle || g.retreating || g.alone || !ahead(g).length) continue;
    const c = contact(world, g), to = goal(g); if (c) first.add(`${g.side} ${c}`); if (world.territory(to).owner !== g.side) later.add(`${g.side} ${to}`);
  }
  for (const key of first) later.delete(key);
  // The first town that has to be taken decides. What comes after it only matters when nothing has to be done for that.
  for (const key of [...first, ...later]) {
    const [side, to] = key.split(' '), p = party(world, side, to); if (!p) continue; const order = [...p.set].sort((a, b) => b.h - a.h);
    for (const e of p.set) {
      const { g } = e, how = plan(e, p.T), withIds = order.filter(o => o !== e).map(o => o.g.id); joined.add(g); if (contact(world, g) === to) done.add(g); if (g.move) g.move.joint ||= to; if (!g.move || g.move.wait || g.move.pace) continue;
      if (how === 'wait') { const s = last(e.stops); g.move.wait = { until: world.time + p.T - (e.h - s.at), withIds, at: s.id }; }
      else if (how === 'slow') g.move.pace = e.h / p.T;
    }
  }
  // Nobody to wait for any more: whoever had turned round for it turns again. Only campaigns from before that was dropped still have such a column.
  for (const g of world.groups) if (g.move && g.move.progress && !g.retreating && !done.has(g) && g.move.path.length > 1 && g.move.path[1] === g.move.from) { const m = g.move; g.move = { from: m.to, to: m.from, progress: 1 - m.progress, path: m.path.slice(1) }; }
  partings(world, [...were].filter(([g]) => !joined.has(g)));
}
// Who went for a town together with others and now goes there without them. Not when it has come to blows there, or when the town is taken.
function partings(world, left) {
  const by = new Map(), h = (g, to) => timing(world, g, to).h;
  for (const [g, to] of left) {
    const t = world.territory(to); if (g.side !== 'blue' || g.alone || g.inBattle || g.retreating || !ahead(g).includes(to) || t.owner === g.side || t.battleId || world.groupsAt(to, g.side).length) continue;
    if (world.groups.some(o => o !== g && o.side === g.side && !o.alone && !o.inBattle && !o.retreating && ahead(o).includes(to) && Math.abs(h(o, to) - h(g, to)) < CLOSE)) continue;
    by.set(to, [...(by.get(to) || []), g]);
  }
  for (const [to, gs] of by) world.emit('move', `The joint attack on ${world.territory(to).name} is off. ${list(gs.map(g => short(g.name)))} ${gs.length > 1 ? 'go on, each alone' : 'goes on alone'}.`, { territoryId: to, side: 'blue', groupId: gs[0].id, tone: 'warn' });
}

// The first to reach the edge of the town stands still for a moment when others of the same attack are right behind.
export function atTheDoor(world, g, there) {
  const m = g.move, t = world.territory(m.to); if (g.alone || g.retreating || t.owner === g.side || t.battleId || world.groupsAt(t.id, g.side).length) return false;
  return world.groups.some(o => o !== g && !there.has(o) && o.side === g.side && !o.alone && !o.retreating && !o.inBattle && o.move && o.move.to === m.to && (1 - o.move.progress) * world.link(o.move.from, o.move.to).hours <= DOOR);
}

// Hours until a group reaches the end of its orders, waiting and slow marching included.
export function eta(world, g) {
  if (!g.move) return 0;
  const e = timing(world, g), w = g.move.wait, s = w && e.stops.find(q => q.id === w.at); if (s) return Math.max(s.at, w.until - world.time) + e.h - s.at;
  const leg = world.link(g.move.from, g.move.to).hours * (1 - g.move.progress); return e.h - leg + leg / (g.move.pace || 1);
}
// A coordinated attack on this town: who takes part, when they are all there, and who stands and waits at this moment.
export function joint(world, territoryId, side) {
  const p = party(world, side, territoryId);
  return p ? { territoryId, groupIds: p.set.map(e => e.g.id), hours: p.T, waiting: p.set.filter(e => waiting(world, e.g)).map(e => e.g.id) } : null;
}
