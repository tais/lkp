// Before the order is given: where would the men stand, what does that ground do for them, and from how far would they be noticed? It is worked out by the code of
// the order itself, changes nothing, and knows only what this side knows: an enemy nobody has seen may lie in that very bush. See docs/CONTRACT.md.
import { grows } from './path.js';
import { angleTo, dist } from '../core/math.js';
import { settledSign, noticedFrom, wouldNotice } from './intel.js';
import { Eyes, byHand, menOf, stanceAt, wouldStand } from './movement.js';

export const STOPS = 0.4; // cover from which a place stops bullets. With less a man under fire looks for a better one, see settle()
const NEAR = 40;          // metres between two goals from which teams can take each other's places
const VEIL = 30;          // metres around a team's goals in which something unseen can have had a say in them
const HOLD = { move: 'hold', fast: 'hold', sneak: 'hold' }; // what they do once they are there

// Where a team of ours goes can tell what we were not meant to know: the lieutenant keeps his men off an enemy nobody has seen, and every order reads the ground as
// it is, also where it is still drawn as it was. Such a team counts with the places we would expect: order -> soldier id -> place, or null when nothing unseen was near.
const expected = new WeakMap();
// Who is where, as far as one side knows, and where the teams asked about before would be by then.
class Guess extends Eyes {
  constructor(b, side) { super(b, side); this.b = b; this.goals = new Map(); this.squads = new Map(); this.hulls = new Map(); }
  at(s) { const list = s.side === this.side && s.path && expected.get(this.b.squad(s.squadId).order); return this.goals.get(s.id) || (list ? list.get(s.id) || s : super.at(s)); }
  hull(v) { return this.hulls.get(v.id) || super.hull(v); }
  where(sq) { return this.squads.get(sq.id) || sq; }
  move(men, sq, spots) { let x = 0, y = 0; men.forEach((s, i) => { this.goals.set(s.id, spots[i]); x += spots[i].x; y += spots[i].y; }); this.squads.set(sq.id, { x: x / men.length, y: y / men.length }); }
}
// The battle as our side knows it. ground: the map as it is drawn, see Terrain.ground.
const asKnown = (b, ground) => (ground && ground !== b.map ? Object.assign(Object.create(b), { map: ground }) : b);

// To be called often, as soon as a team has set off: later whatever nobody saw may have gone.
export function recall(b, side, ground = null) {
  const going = b.phase !== 'live' ? [] : b.squadsOf(side).filter(q => !q.needPlan).map(sq => ({ sq, men: menOf(b, sq).filter(s => s.path && s.goal && !s.crew) })).filter(g => g.men.length), fresh = going.filter(g => !expected.has(g.sq.order)); if (!fresh.length) return;
  const known = asKnown(b, ground), eyes = new Guess(b, side), { map: m } = b, near = (list, x, y) => list.some(p => Math.abs(p.x - x) < VEIL && Math.abs(p.y - y) < VEIL);
  const foes = [...b.soldiers.filter(s => !s.crew && !eyes.at(s)), ...b.vehicles.filter(v => !v.gone && !eyes.hull(v))], veiled = going.filter(g => expected.get(g.sq.order)).flatMap(g => g.men.map(s => s.goal)); // who keeps off a team like that has it from there
  const changed = (x, y) => { for (let j = Math.max(0, y - VEIL | 0); j < Math.min(m.h, y + VEIL); j++) for (let i = Math.max(0, x - VEIL | 0); i < Math.min(m.w, x + VEIL); i++) if (m.tiles[j * m.w + i] !== known.map.tiles[j * m.w + i]) return true; return false; };
  const told = ({ sq }) => b.log.findLastIndex(e => e.cmd.type === 'order' && e.cmd.squadIds.includes(sq.id)); fresh.sort((p, q) => p.sq.planAt - q.sq.planAt || told(p) - told(q));
  for (const { men } of fresh) for (const s of men) eyes.goals.set(s.id, { x: s.x, y: s.y }); // the first to be told did not know where the next would go
  for (const { sq, men } of fresh) {
    const mean = k => men.reduce((n, s) => n + s.goal[k], 0) / men.length, x = mean('x'), y = mean('y'); let list = null;
    if (changed(x, y) || near(veiled, x, y) || (!byHand(sq.order) && near(foes, x, y))) { const r = wouldStand(known, sq, sq.order, null, eyes); list = new Map(r ? menOf(b, sq).map((s, i) => [s.id, r.spots[i]]) : []); veiled.push(...men.map(s => s.goal)); }
    expected.set(sq.order, list); for (const s of men) if (!list) eyes.goals.delete(s.id); else if (list.has(s.id)) eyes.goals.set(s.id, list.get(s.id));
  }
}

// Whom this side knows of: everybody in sight, and the reports that are not too far off for a line of sight to mean anything.
const SURE = 12; // metres
const eyesOn = (b, side) => [...[...b.visible[side]].map(id => b.soldier(id) || b.vehicle(id)).filter(Boolean), ...b.sides[side].contacts.filter(c => !c.visible && c.error <= SURE).map(({ x, y }) => ({ x, y, report: true }))];

// One place, for a man of a team on this order who has settled there and expects the enemy at `threat`. hidden: whether he is, hides: whether the ground does that.
// watched: who would notice him there: 2 an enemy in sight, 1 one who was reported, 0 nobody we know of. known: eyesOn()
export function judge(b, x, y, threat, order, known = []) {
  const type = HOLD[order] || order, a = angleTo(x, y, threat.x, threat.y), stance = stanceAt(b.map, x, y, a, type), sig = settledSign(b, x, y, stance, type);
  const at = { x, y }, by = known.find(e => wouldNotice(b, e, at, sig));
  return { x, y, cover: b.map.cover(x, y, threat.x, threat.y), watched: !by ? 0 : by.report ? 1 : 2, hidden: !!sig.hid, hides: !!settledSign(b, x, y, stance, 'hold').hid, noticed: noticedFrom(b, x, y, a, sig), stance, grows: grows(b.map, x, y) };
}
// jobs: [{ squad, x, y, from }]. type: an order, or deploy for putting them down before the battle. ground: see asKnown(). One answer for each squad: { squad, places: [judge()] | null, noticed, threat, end, far, reason }
export function* foreseeing(b, jobs, type, { facing = null, ground = null } = {}) {
  jobs = jobs.filter(j => j.squad); if (!jobs.length) return; const side = jobs[0].squad.side; recall(b, side, ground); if (b.phase === 'live') b = asKnown(b, ground);
  const eyes = new Guess(b, side), known = eyesOn(b, side), { w, h } = b.map, fit = (v, size) => Math.min(size - 0.6, Math.max(0.6, v)); // as _order() does
  for (const { squad: sq, x, y, from, order } of type === 'deploy' ? jobs : inTurn(b, jobs, side)) {
    const r = !sq.active || sq.broken || b.sides[side].withdrawing || !Number.isFinite(x + y) ? null : type === 'deploy' && !order ? putDown(b, sq, x, y, eyes)
      : wouldStand(b, sq, order || { type, by: 'p1', x: fit(x, w), y: fit(y, h), facing: Number.isFinite(facing) ? facing : null }, from, eyes), spots = r && r.spots;
    if (spots) eyes.move(menOf(b, sq), sq, spots); if (order) continue;
    const then = type !== 'deploy' ? type : sq.settled ? sq.order.type : 'hold', places = spots ? spots.map(p => judge(b, p.x, p.y, r.threat, then, known)) : null; // who is dug in already stays on that order
    yield { squad: sq, places, noticed: places ? Math.max(...places.map(p => p.noticed)) : 0, threat: (r && r.threat) || null, end: (r && r.end) || { x, y }, far: !!r && !!r.far, reason: (r && r.reason) || null };
  }
}
export const foresee = (b, jobs, type, options) => [...foreseeing(b, jobs, type, options)];
// Of several squads the one that is noticed first counts. 0: nobody has a place.
export const firstNoticed = answers => answers.reduce((n, a) => Math.max(n, a.noticed), 0);

// The two signs at the mouse, out of these answers alone, so they tell the same story as the marks and the metres: { eye, shield }, each 2 good, 1 so so, 0 bad. null: nobody has a place.
// was: the last of these. A share right at a border leaves it, or a trembling hand makes them flicker.
const NEARLY = 0.775, FEW = 0.29, EDGE = 0.024; // shares of the men
const FAR = 20, OPEN = 30;        // metres: from less nobody is badly hidden, from more nobody well
const HALF = 0.48, LITTLE = 0.23; // the mean cover: a wood stops not quite half of the bullets, hard things more
export function signsOf(answers, was = null) {
  const men = answers.flatMap(a => a.places || []), n = men.length, far = firstNoticed(answers); if (!n) return null;
  const part = f => men.filter(f).length / n, over = (v, line, of, at) => v >= line + (was ? (was[of] >= at ? -EDGE : EDGE) : 0), hides = part(p => p.hides), hard = part(p => p.cover >= STOPS), stops = men.reduce((s, p) => s + p.cover, 0) / n, seen = part(p => p.watched > 1);
  const ground = far <= OPEN && over(hides, NEARLY, 'ground', 2) ? 2 : far <= FAR || over(hides, FEW, 'ground', 1) ? 1 : 0;
  const shield = over(hard, NEARLY, 'shield', 2) && over(stops, HALF, 'shield', 2) ? 2 : over(hard, FEW, 'shield', 1) || over(stops, LITTLE, 'shield', 1) ? 1 : 0;
  return { eye: seen >= FEW ? 0 : Math.max(0, ground - (seen || part(p => p.watched) >= FEW ? 1 : 0)), shield, ground };
}

function putDown(b, sq, x, y, eyes) {
  const p = b._placing(sq.side, { squadId: sq.id, x, y }, eyes), v = sq.kind === 'vehicle' && b.vehicle(sq.vehicleId); if (!p.ok) return p;
  if (!v) return { ...b._footing(sq, p.x, p.y, p.facing, p.zone, p.thick, menOf(b, sq).length, eyes), end: { x: p.x, y: p.y } };
  const end = b._parking(sq, v, p.x, p.y, p.facing, p.zone, eyes); eyes.hulls.set(v.id, { ...end, heading: p.facing }); eyes.squads.set(sq.id, end); return { end };
}
// Orders from before Begin wait for it, and then stepMovement() takes the second squad first and the first one last. Teams that have one already and go near count as well.
function inTurn(b, jobs, side) {
  if (b.phase !== 'deploy') return jobs; const n = b.squads.length, turn = j => (b.squads.indexOf(j.squad) + n - 1) % n, mine = new Set(jobs.map(j => j.squad));
  return [...jobs, ...b.squads.filter(q => q.side === side && q.active && !mine.has(q) && !q.order.done && !q.settled && !q.waiting && jobs.some(j => dist(j.x, j.y, q.order.x, q.order.y) < NEAR)).map(q => ({ squad: q, order: q.order, x: q.order.x, y: q.order.y }))].sort((p, q) => turn(p) - turn(q));
}
