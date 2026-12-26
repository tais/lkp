// What your hand holds in a battle: the task forces that take part, the groups behind the keys 1 to 9, and how several squads
// that are sent to one place divide it between them. No DOM, and it only reads the battle.
import { UNIT_TYPES } from '../data/units.js';

export const inAction = s => s.active !== false;
export const isVehicle = s => (s.kind || (UNIT_TYPES[s.type] || {}).kind) === 'vehicle';
// Its vehicle is destroyed or was left behind. Whoever got out goes on as a man on foot, and '' as long as nothing is lost.
const RIDE = { tank: 'Tank', ifv: 'IFV', truck: 'Truck' };
export const lostRide = (battle, s) => { if (!isVehicle(s)) return ''; const v = s.dismounted ? null : battle.vehicle && battle.vehicle(s.vehicleId); return s.dismounted || (v && (v.state === 'destroyed' || v.state === 'abandoned')) ? `${RIDE[s.type] || 'Vehicle'} lost` : ''; };

// ---------- task forces ----------
// [{ id, squads }] in the order of their numbers. Teams of an old save know no task force: together they are one, with id null.
export function forcesIn(battle, side = 'blue') {
  const out = new Map(); for (const s of battle.squadsOf(side)) { const id = s.groupId ?? null; if (!out.has(id)) out.set(id, { id, squads: [] }); out.get(id).squads.push(s); }
  return [...out.values()];
}
// Does the lieutenant lead this squad? He has everybody, or only the task forces you gave him.
export const isLed = (battle, s) => (typeof battle.leads === 'function' ? battle.leads('blue', s) : !!battle.sides.blue.delegated);
// 'you', 'him', or 'both' when it is mixed.
export function leaderOf(battle, squads = battle.squadsOf('blue')) {
  const list = squads.filter(inAction), n = list.filter(s => isLed(battle, s)).length; return battle.sides.blue.delegated || (n && n === list.length) ? 'him' : n ? 'both' : 'you';
}

// ---------- the keys 1 to 9 ----------
// A group is { force } or { ids }. A whole task force is kept by its name, so teams that come in later belong to it.
export const membersOf = (battle, team) => (!team ? [] : battle.squadsOf('blue').filter(s => inAction(s) && (team.force !== undefined ? (s.groupId ?? null) === team.force : team.ids.includes(s.id))));
// More than one task force: each has a key from the start. Reserves count, their first men may still be on the way in.
export function firstTeams(battle) {
  const ids = []; for (const q of [...battle.squadsOf('blue'), ...((battle.sides.blue.reserves || []).map(r => r.roster || r.squad || r))]) { const id = q.groupId ?? null; if (id !== null && !ids.includes(id)) ids.push(id); }
  return ids.length > 1 ? Object.fromEntries(ids.slice(0, 9).map((force, i) => [i + 1, { force }])) : {};
}
export function makeTeam(battle, squads) {
  const force = squads[0].groupId ?? null, all = battle.squadsOf('blue').filter(s => inAction(s) && (s.groupId ?? null) === force);
  return force !== null && squads.length > 1 && all.length === squads.length && squads.every(s => all.includes(s)) ? { force } : { ids: squads.map(s => s.id) };
}
// The key of a squad: its number, unless a group took it. '' when no key brings it.
export const keyOf = (teams, n) => (n >= 1 && n <= 10 && !(teams && teams[n]) ? String(n % 10) : '');

// ---------- several squads to one place ----------
const GAP = 9, RANK = 10, WIDE = 6, HULLS = 12, BEHIND = 13; // metres between teams, between ranks, teams in a rank, metres between vehicles, and how far they stay back
const REAR = new Set(['command', 'mortar', 'drone', 'sniper']), SOFT = new Set(['cmdv', 'aa']), LOADS = new Set(['truck']), FAR = 26; // trucks stay well behind the rest, teams walk back to them
// A line across the way they go, or across the way they should look. Infantry in front, in two ranks when there are many, then the vehicles, then
// those that must not be shot at. Everybody keeps to his own side of the line, so nobody crosses in front of a friend.
// Returns [{ squad, x, y }]. room: how many teams the house they are sent into can hold, 0 for open ground; inside(x, y): is that spot in it.
export function spread(squads, p, { w, h, facing = null, house = null } = {}) {
  if (squads.length === 1) return [{ squad: squads[0], x: p.x, y: p.y }];
  const mean = k => squads.reduce((n, s) => n + s[k], 0) / squads.length, cx = mean('x'), cy = mean('y'), far = Math.hypot(p.x - cx, p.y - cy);
  const way = facing ?? (far > 6 ? Math.atan2(p.y - cy, p.x - cx) : Math.atan2(squads.reduce((n, s) => n + Math.sin(s.facing || 0), 0), squads.reduce((n, s) => n + Math.cos(s.facing || 0), 0)));
  const fx = Math.cos(way), fy = Math.sin(way), across = s => (s.y - cy) * fx - (s.x - cx) * fy, out = [];
  let foot = squads.filter(s => !isVehicle(s)), at = { ...p };
  if (house && foot.length) { // as many as fit go in, the nearest first. The rest lines up on this side of it
    const near = [...foot].sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y)), men = near.slice(0, house.room);
    for (const s of men) {
      let k = Math.min(1, 14 / (Math.hypot(s.x - cx, s.y - cy) || 1)); const spot = () => ({ x: p.x + (s.x - cx) * k, y: p.y + (s.y - cy) * k }); let to = spot();
      while (k > 0.02 && !house.inside(to.x, to.y)) { k *= 0.7; to = spot(); } if (!house.inside(to.x, to.y)) to = p; out.push({ squad: s, x: to.x, y: to.y });
    }
    foot = foot.filter(s => !men.includes(s)); let back = 0; while (back < 40 && house.inside(p.x - fx * back, p.y - fy * back)) back++;
    at = { x: p.x - fx * (back + 5), y: p.y - fy * (back + 5) };
  }
  const hulls = squads.filter(isVehicle), ranks = [], line = (list, gap) => { if (list.length) ranks.push({ list: list.sort((a, b) => across(a) - across(b)), gap }); };
  if (foot.length > WIDE) {
    const order = [...foot].sort((a, b) => REAR.has(a.type) - REAR.has(b.type)), front = order.slice(0, Math.min(WIDE, Math.ceil(foot.length / 2))); let rest = order.slice(front.length);
    line(front, GAP); while (rest.length) { line(rest.slice(0, WIDE), GAP); rest = rest.slice(WIDE); }
  } else line(foot, GAP);
  const walls = ranks.length; line(hulls.filter(s => !SOFT.has(s.type) && !LOADS.has(s.type)), HULLS); line(hulls.filter(s => SOFT.has(s.type)), HULLS); line(hulls.filter(s => LOADS.has(s.type)), HULLS);
  let deep = out.length && !walls ? 4 : 0;
  ranks.forEach(({ list, gap }, i) => {
    if (i) deep += i < walls ? RANK : LOADS.has(list[0].type) ? FAR : BEHIND; const half = (list.length - 1) / 2 * gap; let mx = at.x - fx * deep, my = at.y - fy * deep;
    // Near the edge of the field the whole rank moves over, instead of standing on top of each other in the corner.
    const rx = Math.abs(fy) * half + 2, ry = Math.abs(fx) * half + 2, within = (v, r, size) => (2 * r >= size ? size / 2 : Math.min(size - r, Math.max(r, v))); mx = within(mx, rx, w); my = within(my, ry, h);
    list.forEach((s, j) => { const o = j * gap - half; out.push({ squad: s, x: Math.min(w - 1, Math.max(1, mx - fy * o)), y: Math.min(h - 1, Math.max(1, my + fx * o)) }); });
  });
  return out;
}
// Teams a house holds: about forty square metres each, and a second floor counts.
export function roomFor(map, id) { const b = map.buildings && map.buildings[id]; return !b ? 2 : Math.max(2, Math.round(b.w * b.h * Math.min(2, b.floors || 1) / 40)); }
