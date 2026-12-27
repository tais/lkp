// Pure helpers that turn simulation state into short plain English. No DOM, so they are easy to test.
//
// Fog of war rule for this whole folder: enemy information comes only from `sides.blue.contacts`,
// `battle.visible.blue` and `world.enemyReports`. Nothing here may look at red squads, soldiers or groups.
// The one exception is losses(), and only for the debrief: once the battle is over the truth is out.
import { odds } from './odds.js';
import { ORDERS, UNIT_TYPES, KITS } from '../data/units.js';
import { WEAPONS } from '../data/weapons.js';
import { RANKS } from '../data/names.js';
import { clamp, thousands } from '../core/math.js';
import { LEVELS, SIZES } from '../world/world.js';
import { XP_STEPS, XP_WORDS, xpStep } from '../world/roster.js';

export const plural = (n, one, many = one + 's') => `${thousands(n)} ${n === 1 ? one : many}`;
export const num = v => thousands(Math.round(v || 0));
export const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : '');
export const idOf = v => (v && typeof v === 'object' ? v.id : v ?? null);

export function mmss(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
// Age of something seen in a battle, in seconds.
export function seenAgo(seconds) {
  const s = Math.max(0, seconds);
  if (s < 3) return 'just now';
  return s < 90 ? `${Math.round(s)} s ago` : `${Math.round(s / 60)} min ago`;
}
// Age of a report on the world map, in hours.
export function reportAge(hours) {
  const h = Math.max(0, hours || 0);
  if (h < 1) return 'less than an hour old';
  if (h < 36) return `${plural(Math.round(h), 'hour')} old`;
  return `${plural(Math.round(h / 24), 'day')} old`;
}
// Time left on the world clock. Steps of ten minutes, because every minute would flicker by three times a second.
export function hoursText(hours) {
  const step = hours > 1 ? 10 : 5, m = Math.max(0, Math.ceil((hours * 60) / step - 1e-6) * step);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}
// Hours in a row of a list: "30 min", "1.5 h", "4 h". The same steps as on the map (short() in render/forceLayer.js).
export const shortHours = h => (h < 0.75 ? `${Math.max(5, Math.round(h * 12) * 5)} min` : h < 3 ? `${Math.round(h * 2) / 2} h` : `${Math.round(h)} h`);
// Hours in a sentence.
export const aboutHours = h => (h < 0.75 ? 'half an hour' : h < 1.5 ? 'about an hour' : `about ${Math.round(h)} hours`);
export const listText = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

// ---------- the campaign ----------
export const levelName = level => (LEVELS[level] || LEVELS.normal).name;
export const sizeName = size => (SIZES[size] || SIZES.normal).name;
export function countdownText({ countdown: c, need, ...held }) {
  if (!c) return null;
  const ours = c.side === 'blue', left = hoursText(c.left);
  return {
    ours, title: ours ? `We hold ${held.blue} towns` : `The enemy holds ${held.red} towns`,
    text: c.paused ? 'The clock waits while one of them is fought over.' : ours ? `They ask for terms in ${left} if we keep ${need}.` : `The war is lost in ${left}, unless you take one back.`,
  };
}
// "Day 6, 9 of 20 towns, normal level, seed 8102."
export const savedText = s => `Day ${s.day}, ${s.towns ? `${s.held} of ${s.towns} towns` : plural(s.held, 'town')}, ${levelName(s.level).toLowerCase()} level${s.air ? ', air war' : ''}, seed ${s.seed}.${s.over ? ' The war is over.' : ''}`;
// The same in one line of a button, without what nobody asks for there.
export const savedLine = s => [`Day ${s.day}`, s.towns ? `${s.held} of ${s.towns} towns` : plural(s.held, 'town'), ...(s.over ? ['the war is over'] : [`${levelName(s.level).toLowerCase()} level`, s.air && 'air war', s.battles && s.battles.length && plural(s.battles.length, 'battle').replace(' ', '\u00a0')])].filter(Boolean).join(', ');

// ---------- a single mission ----------
// The words of every choice, see MISSION in world/mission.js.
export const MISSION_WORDS = {
  place: { village: 'Village', urban: 'Town', industrial: 'Industry', farmland: 'Farmland', airfield: 'Airfield' }, role: { attack: 'Attack', defend: 'Defend' }, size: { small: 'Small', normal: 'Medium', large: 'Large' },
  troops: { mixed: 'Mixed', infantry: 'Infantry', armour: 'Armour' }, enemy: { weaker: 'Weaker', even: 'Even', stronger: 'Stronger' }, light: { day: 'Day', night: 'Night' },
};
export const missionWord = (what, key) => (MISSION_WORDS[what] || {})[key] || cap(String(key));
const PLACES = { village: 'a village', urban: 'a town', industrial: 'an industrial area', farmland: 'farmland', airfield: 'an airfield' };
// "Single mission: attack on Kelvik, a village, at night, a small battle against an even enemy".
export const missionText = (m, name) => `Single mission: ${m.role === 'defend' ? 'defence of' : 'attack on'} ${name}, ${PLACES[m.place] || 'a town'}, ${m.light === 'night' ? 'at night' : 'by day'}, a ${missionWord('size', m.size).toLowerCase()} battle against ${m.enemy === 'even' ? 'an even' : `a ${m.enemy}`} enemy`;
// One line about a mission that was left halfway: "Attack on Kelvik, small, at night, 6 min in". m: the choices, and { name, minutes, over } as far as they are known.
export const missionLine = m => [`${m.role === 'defend' ? 'Defence of' : 'Attack on'} ${m.name || PLACES[m.place] || m.place}`, missionWord('size', m.size).toLowerCase(), m.light === 'night' && 'at night', m.over ? 'the report waits' : m.minutes > 0 && `${m.minutes}\u00a0min\u00a0in`].filter(Boolean).join(', ');

// ---------- squads in battle ----------
const TROUBLE = { pinned: 'warn', shaken: 'warn', refusing: 'bad', broken: 'bad', out: 'bad', destroyed: 'bad' };
export function squadTone(sq) {
  if (sq.active === false && !TROUBLE[sq.status && sq.status.key]) return 'bad';
  return TROUBLE[sq.status && sq.status.key] || null;
}
export function orderName(order) {
  if (!order) return 'Holding';
  if (order.type === 'hold') return 'Holding';
  if (order.type === 'retreat') return 'Falling back';
  return ORDERS[order.type] ? ORDERS[order.type].name : cap(order.type);
}
// "Move fast, then 2 more" or "Move, waiting for go"
export function orderText(sq) {
  let s = orderName(sq.order); const queued = sq.queue ? sq.queue.length : 0;
  if (sq.waiting) return s === 'Holding' && queued ? `${orderName(sq.queue[0])}, waiting for go` : `${s}, waiting for go`;
  if (queued) s += `, then ${queued} more`;
  return s;
}
// Trouble the simulation reports under an otherwise normal status.
const WORRY = ['Under fire', 'No clear shot', 'Cannot move', 'Cannot get out', 'Out of ammunition', 'Falling back'];
const orderIcon = sq => { const t = sq.order && sq.order.type; return ORDERS[t] || t === 'retreat' ? t : 'hold'; };
// What a squad is doing in one line: the reason when something is wrong, otherwise the order.
export function squadLine(sq) {
  const st = sq.status || {}, tone = squadTone(sq), queued = sq.queue ? sq.queue.length : 0;
  const line = (text, more, tone, icon) => ({ text: text + more, tone, icon });
  if (tone) return line(st.text || cap(st.key) || 'Out of action', '', tone, st.key || 'out');
  if (sq.waiting) return line(orderText(sq), '', 'plan', 'waiting');
  const text = st.text && st.text !== 'Ready' ? st.text : orderName(sq.order), more = queued ? `, then ${queued} more` : '';
  if (st.key === 'reloading') return line(text, more, null, 'reloading');
  return line(text, more, st.text && WORRY.some(w => st.text.startsWith(w)) ? 'warn' : null, orderIcon(sq));
}
export const moraleWord = m => (m >= 75 ? 'steady' : m >= 50 ? 'in good order' : m >= 28 ? 'nervous' : m >= 12 ? 'close to breaking' : 'broken');
export const suppressionWord = s => (s < 10 ? 'no incoming fire' : s < 35 ? 'under light fire' : s < 65 ? 'under heavy fire' : 'heads down');
export const coverWord = c => (c >= 0.6 ? 'in good cover' : c >= 0.3 ? 'in some cover' : c >= 0.12 ? 'hardly any cover' : 'in the open');
export const ammoWord = a => (a > 0.7 ? 'plenty of ammunition' : a > 0.35 ? 'ammunition is fine' : a > 0.12 ? 'low on ammunition' : a > 0 ? 'almost out of ammunition' : 'out of ammunition');
export const moraleTone = m => (m >= 50 ? 'good' : m >= 28 ? 'warn' : 'bad');

const MAN = { ok: 'Fit', pinned: 'Pinned', panicked: 'Panicked', broken: 'Running', surrendered: 'Surrendered', down: 'Down', dead: 'Killed', gone: 'Left the field' };
export function soldierState(s) {
  if (s.state === 'ok' && s.health < 60) return 'Hurt';
  return MAN[s.state] || cap(s.state);
}
export function soldierMark(s) { return s.state === 'ok' && s.health < 60 ? 'hurt' : s.state; }
// One word on a card, and only when something is wrong with him.
const WORD = { pinned: 'Pinned', panicked: 'Panic', broken: 'Running', surrendered: 'Captured', down: 'Down', dead: 'Dead', gone: 'Left' };
export const manWord = s => WORD[s.state] || (s.health < 60 ? 'Hit' : '');
export const weaponName = key => (WEAPONS[key] ? WEAPONS[key].name : cap(key || 'none'));
export const rankName = r => RANKS[clamp(r | 0, 0, RANKS.length - 1)];

// ---------- battles ----------
// How the fight goes, judged only from what the player's side knows.
export function battleMood(battle) {
  if (battle.phase === 'deploy') return { key: 'deploy', text: 'Deploying' };
  if (battle.phase === 'over') return battle.result && battle.result.winner === 'blue' ? { key: 'good', text: 'Won' } : { key: 'bad', text: 'Lost' };
  const { key, text } = odds(battle); return { key, text }; // the same words as the bar in the battle itself
}
// The colour of a battle, the same in the top bar and on the world map: 'plan' it waits for you, 'fight' you lead it, 'led' the lieutenant does,
// 'won' and 'lost' when the debrief is ready.
export function battleState(battle, { auto = false } = {}) {
  if (battle.phase === 'over') return battle.result && battle.result.winner === 'blue' ? 'won' : 'lost';
  return auto ? 'led' : battle.phase === 'deploy' ? 'plan' : battle.sides.blue.delegated ? 'led' : 'fight';
}
// How to win this battle, in two short lines: "Take all three flags" "in 15 minutes". The attacker needs all of them at once, the defender wins when the time is up.
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
export function goalWords(battle) {
  const n = battle.objectives.length, attack = !!battle.spec && battle.spec.attacker === 'blue', minutes = plural(Math.round((battle.timeLimit || 900) / 60), 'minute'), many = NUMBERS[n] || n;
  return attack ? [n > 2 ? `Take all ${many} flags` : n > 1 ? 'Take both flags' : 'Take the flag', `in ${minutes}`] : [n > 1 ? `Hold one of the ${many} flags` : 'Hold the flag', `for ${minutes}`];
}
// Things that should make a player look at a battle again. Compared with the previous count.
export function troubleCount(battle) {
  let n = (battle.sides.blue.casualties || 0) * 2;
  for (const sq of battle.squadsOf('blue')) if (sq.active === false || ['broken', 'destroyed', 'refusing'].includes(sq.status && sq.status.key)) n += 3;
  return n;
}
const KIND = {
  infantry: 'Infantry', mg: 'Machine gun', sniper: 'Sniper', at: 'Rocket team', mortar: 'Mortar', vehicle: 'Vehicle', tank: 'Tank', unknown: 'Unknown enemy',
};
export const contactKind = kind => KIND[kind] || KIND.unknown;
export function contactLine(c, now, sourceName = '') {
  const men = c.kind === 'vehicle' || c.kind === 'tank' ? '' : c.count > 0 ? `, about ${plural(Math.round(c.count), 'man', 'men')}` : '';
  const sure = c.confidence > 0.75 ? 'Sure' : c.confidence > 0.45 ? 'Fairly sure' : 'Doubtful';
  const when = c.visible ? 'in sight now' : `${c.heard ? 'heard' : 'last seen'} ${seenAgo(now - c.lastSeen)}`;
  const off = c.visible ? '' : `, within ${Math.max(1, Math.round(c.error))} m`;
  return { title: `${contactKind(c.kind)}${men}`, detail: `${cap(when)}${off}. ${sure}${sourceName ? `, says ${sourceName}` : ''}.` };
}
export function contactCounts(battle) {
  let seen = 0, old = 0;
  for (const c of battle.sides.blue.contacts) if (c.visible) seen++; else old++;
  return { seen, old };
}

// ---------- squads between battles ----------
export function squadXp(sq) { return sq.soldiers.length ? sq.soldiers.reduce((n, s) => n + s.xp, 0) / sq.soldiers.length : 0; }
export const xpPips = xpStep, xpWord = xp => cap(XP_WORDS[xpStep(xp) - 1]);
// How far a team is on its way to the next word: 0..1, and that word. Nothing comes after elite.
export function xpNext(xp) { const n = xpPips(xp), lo = XP_STEPS[n - 1], hi = XP_STEPS[n]; return hi === undefined ? { share: 1, next: null } : { share: clamp((xp - lo) / (hi - lo), 0, 1), next: xpWord(hi) }; }
// What a course brings, from world.trainPlan: "4 get better, 1 becomes veteran. One more course makes 4 veteran."
const steps = words => XP_WORDS.map(w => [words.filter(x => x === w).length, w]).filter(([n]) => n);
export function trainText({ squads, up, more }) {
  const rest = squads - up.length, now = [...(rest ? [`${rest === squads && rest > 1 ? 'all' : rest} ${rest === 1 ? 'gets' : 'get'} better`] : []), ...steps(up).map(([n, w]) => `${n} ${n === 1 ? 'becomes' : 'become'} ${w}`)];
  return `${cap(listText(now))}.${more.length ? ` One more course makes ${listText(steps(more).map(([n, w]) => `${n} ${w}`))}.` : ''}`;
}
// "2 now veteran", for the note over the town.
export const risenText = up => listText(steps(up.map(u => u.level)).map(([n, w]) => `${n} now ${w}`));
export function rosterCounts(sq) {
  const def = UNIT_TYPES[sq.type], full = def.kind === 'vehicle' ? def.vehicle.crew : def.men.length;
  const ok = sq.soldiers.filter(s => s.status === 'ok').length, wounded = sq.soldiers.filter(s => s.status === 'wounded').length;
  return { full, ok, wounded, missing: Math.max(0, full - ok - wounded) };
}

// Why something cannot be bought. null means it can.
export function kitBlock(world, group, sq, kit) {
  const k = KITS[kit], def = UNIT_TYPES[sq.type];
  if (k.for !== 'any' && k.for !== def.kind) return k.for === 'vehicle' ? 'Only for vehicles' : 'Only for infantry';
  if (sq.kits.includes(kit)) return 'Already fitted';
  return groupBlock(world, group) || (world.sides.blue.points < k.cost ? `Needs ${k.cost - Math.floor(world.sides.blue.points)} more points` : null);
}
export function groupBlock(world, group) {
  if (group.inBattle) return 'In battle';
  if (group.move && !(world.isWaiting && world.isWaiting(group))) return 'On the move'; // who waits for the others stands in a town
  const t = world.territories.find(x => x.id === group.territoryId);
  return t ? depotBlock(t) : null;
}
// Recruits, replacements and kits all need a depot: your own quiet ground, connected to the capital.
export function depotBlock(t) {
  return t.owner !== 'blue' ? 'Only on your own ground' : hasBattle(t) ? 'There is fighting here' : !t.supplied ? 'Cut off from supply' : null;
}
export const hasBattle = t => t.battleId !== null && t.battleId !== undefined;
// "4 new men, 3 wounded treated, 1 vehicle repaired and 2 squads": what one refill order would bring. One bill, or several added up.
export function billText(...bills) {
  const sum = k => bills.reduce((n, b) => n + (Array.isArray(b[k]) ? b[k].length : b[k] || 0), 0), [men, wounded, repairs, squads] = ['men', 'wounded', 'repairs', 'squads'].map(sum);
  return listText([men && plural(men, 'new man', 'new men'), wounded && `${wounded} wounded treated`, repairs && `${plural(repairs, 'vehicle')} repaired`, squads && plural(squads, 'new squad')].filter(Boolean));
}
export const KIND_BONUS = {
  urban: 'Extra income', village: 'Squads recover faster', industrial: 'Cheaper vehicles', farmland: 'Replacements 10% cheaper, supply lasts longer', airfield: 'Jets and drones for the battles in reach',
};
export const STRENGTH = { light: 'Light force', medium: 'Medium force', heavy: 'Heavy force', unknown: 'Force of unknown size' };

// Before the first contact: what the map upstairs says about this place, and the roads he should come down.
// expected: [{ edge, size }] or [{ edge, sizes }], every column a report speaks of. Without it only the road the battle began with.
export function expectedLine(world, battle, expected = null) {
  const { territoryId, attacker, entry } = battle.spec, defending = attacker === 'red', edges = [...new Set((expected || []).map(c => c.edge))];
  const r = ((world && world.enemyReports) || []).filter(q => q.to === territoryId || q.territoryId === territoryId).sort((a, b) => a.age - b.age)[0];
  const size = r && r.strength !== 'unknown' ? `${STRENGTH[r.strength]}, says a report ${reportAge(r.age)}.` : 'Nobody knows how many.';
  const sizes = e => expected.filter(c => c.edge === e).flatMap(c => c.sizes || [c.size]);
  if (defending && (edges.length > 1 || (edges.length && sizes(edges[0]).length > 1))) {
    const from = e => `${listText((sizes(e).length ? sizes(e) : ['unknown']).map(s => (STRENGTH[s] || STRENGTH.unknown).toLowerCase()))} from the ${e}`;
    return { title: `Enemy expected from ${listText(edges.map(e => `the ${e}`))}`, detail: `${cap(edges.map(from).join(', '))}.` };
  }
  return defending ? { title: `Enemy expected from the ${edges[0] || entry.red}`, detail: `${size} He may also come another way.` } : { title: 'No enemy seen yet', detail: `${size} Quiet does not mean empty.` };
}

// ---------- after the battle ----------
export function resultText(result, spec, name, led = false) { // led: the lieutenant was in command when it ended
  const won = result.winner === 'blue', attacking = spec && spec.attacker === 'blue';
  const title = won ? (attacking ? `${name} taken` : `${name} held`) : attacking ? `Attack on ${name} failed` : `${name} lost`;
  const why = {
    objectives: won ? 'Your men held every objective.' : 'The enemy held every objective.',
    collapse: won ? 'The enemy lost the will to fight.' : 'Your force lost the will to fight.',
    withdraw: won ? 'The enemy withdrew.' : led ? 'Your lieutenant pulled your men back.' : 'You withdrew.',
    time: won ? 'Time ran out with the ground still yours.' : 'Time ran out and the ground stayed theirs.',
    destroyed: won ? 'Nothing was left of the enemy force.' : 'Nothing was left of your force.',
  }[result.reason] || '';
  return { won, title, why };
}
// Everyone on one side who was hit, by name, and the vehicles that did not come back. The roster after the battle has
// the last word: some of the men who went down did not live, and some were left behind.
export function losses(battle, result, side = 'blue') {
  const after = new Map(), hulls = new Map();
  for (const list of [result.survivors, result.lost]) for (const sq of (list && list[side]) || []) { hulls.set(sq.id, sq.vehicle); for (const m of sq.soldiers) after.set(m.id, m); }
  const killed = [], wounded = [], missing = [], squads = new Map(battle.squadsOf(side).map(q => [q.id, q]));
  const wrecked = q => { const was = q.roster && q.roster.vehicle, now = hulls.get(q.rosterId); return !!was && was.hp > 0 && !!now && now.hp <= 0; };
  for (const s of battle.soldiers) {
    if (s.side !== side) continue;
    const sq = squads.get(s.squadId), m = after.get(s.rosterId || s.id) || {}, before = sq && sq.roster && sq.roster.soldiers.find(q => q.id === s.rosterId);
    const row = { id: s.id, name: s.name, rank: rankName(s.rank), squad: sq ? sq.name : '', kills: s.kills || 0 };
    if (m.captured || (s.state === 'surrendered' && result.winner !== side)) missing.push(row);
    else if (s.state === 'dead' || m.status === 'dead') killed.push(row);
    // Somebody who already came in wounded is not a loss of this battle, also when he goes down again. The world counts the same way.
    else if ((s.state === 'down' || m.status === 'wounded') && !(before && before.status === 'wounded')) wounded.push(row);
  }
  return { killed, wounded, missing, vehicles: [...squads.values()].filter(wrecked).length };
}
// The same squad by squad, for the tiles in the debrief: [{ id, name, type, groupId, men: [{ name, rank, mark, kills, up }], killed, wounded, missing, up, wreck, level }].
// mark: 'ok', 'down' (wounded), 'dead' or 'surrendered' (captured). up: how many were promoted, and for a man: he is one of them. level: 'veteran' when the squad has just become that.
export function squadReport(battle, result, change = null, side = 'blue') {
  const hit = losses(battle, result, side), marks = new Map([...hit.killed.map(m => [m.id, 'dead']), ...hit.wounded.map(m => [m.id, 'down']), ...hit.missing.map(m => [m.id, 'surrendered'])]);
  const risen = new Map(((change && (change.promotions || change.veterans)) || []).map(p => [`${p.squad}/${p.name}`, p.rank])), levels = new Map(((change && change.teams) || []).map(t => [t.squad, t.level])), hulls = new Map();
  for (const list of [result.survivors, result.lost]) for (const q of (list && list[side]) || []) hulls.set(q.id, q.vehicle);
  const order = [...new Set(battle.squadsOf(side).map(q => q.groupId ?? null))], all = order.flatMap(id => battle.squadsOf(side).filter(q => (q.groupId ?? null) === id)); // task force by task force, as on the rail
  return all.map(sq => {
    const men = sq.soldierIds.map(id => battle.soldier(id)).filter(Boolean).map(s => { const up = risen.get(`${sq.name}/${s.name}`); return { name: s.name, rank: up ?? s.rank, mark: marks.get(s.id) || 'ok', kills: s.kills || 0, up: up !== undefined }; });
    const n = k => men.filter(m => m.mark === k).length, was = sq.roster && sq.roster.vehicle, now = hulls.get(sq.rosterId);
    return { id: sq.id, name: sq.name, type: sq.type, groupId: sq.groupId || null, men, killed: n('dead'), wounded: n('down'), missing: n('surrendered'), up: men.filter(m => m.up).length, wreck: !!was && was.hp > 0 && !!now && now.hp <= 0, level: levels.get(sq.name) || null };
  });
}
// Who was lost beside the field: the crews of guns left behind and of helicopters shot down. ", 4 of them gunners".
export const crewText = ({ crew = 0, guns = 0, aircraft = 0 } = {}) => (crew ? `, ${crew} of them ${listText([guns && 'gunners', aircraft && 'aircrew'].filter(Boolean))}` : '');
// away: what the world counted, for those crews. They are among the killed.
export const lossText = (l, away = {}) => `${l.killed.length + (away.crew || 0)} killed${crewText(away)}, ${l.wounded.length} wounded${l.missing.length ? `, ${l.missing.length} captured` : ''}${l.vehicles ? `, ${plural(l.vehicles, 'vehicle')}` : ''}`;
