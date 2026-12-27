// Nerves: suppression, morale, breaking, rallying, and the reasons the game gives for all of it.
import { losBetween, upstairs } from './height.js';
import { exposure } from './works.js';
import { clamp, dist, angleTo, angleDiff, compass } from '../core/math.js';
import { TICK } from '../core/constants.js';
import { describePlace } from './intel.js';

// On the field and on their feet, whatever their nerves are doing.
export const onField = s => s.state === 'ok' || s.state === 'pinned' || s.state === 'panicked' || s.state === 'broken';
export const canFight = s => s.state === 'ok' || s.state === 'pinned';

const SQUAD_EVERY = 5;           // squad-level thinking runs every 5 ticks (0.5 s)
export const SHAKEN_BELOW = 40;  // squad morale below which orders are delayed or refused
const NERVES = 10;               // seconds after the last shot near him in which a man may lose his head. Nobody jumps up and runs out of a quiet house
const MAX_BREAKS = 3;            // a team that broke this often does not come back
const GROUND = 54;               // morale a defender would lose with all of his places. Each one counts for its share
const DESPAIR = 20, UNEASY = 40; // morale everybody loses when the whole force is about to give up, and the force morale at which that starts

// What it feels like to be on the receiving end.
const FIRE_NAMES = {
  carbine: 'rifle fire', rifle: 'rifle fire', smg: 'close range fire', shotgun: 'close range fire',
  lmg: 'machine gun', gpmg: 'machine gun', hmg: 'heavy machine gun', dmr: 'sniper', sniper: 'sniper',
  autocannon: 'autocannon', tankgun: 'tank gun', rpg: 'rocket', atgm: 'missile', mortar: 'mortar fire',
  frag: 'grenades', charge: 'explosives', artillery: 'artillery', bomb: 'air strike', vehicle: 'exploding vehicle',
  aagun: 'anti-aircraft gun', heli_cannon: 'helicopter', heli_rocket: 'helicopter', rocket_heavy: 'rocket salvo',
};
// For these the men know where it lands, not where it comes from.
export const LANDS = new Set(['mortar', 'artillery', 'bomb', 'frag', 'charge', 'vehicle', 'heli_cannon', 'heli_rocket', 'rocket_heavy']);
export const fireName = key => FIRE_NAMES[key] || 'enemy fire';

export function placeName(b, x, y) {
  const name = describePlace(b, x, y);
  return typeof name === 'string' && name ? name : 'open ground';
}
export function fireText(b, cause) {
  if (!cause) return 'enemy fire';
  return `${fireName(cause.weapon)}, ${LANDS.has(cause.weapon) ? 'near' : 'from'} ${placeName(b, cause.x, cause.y)}`;
}

// ---- Suppression -----------------------------------------------------------------------------

export const SHOT_AT = 15; // fright from which it is more than a stray round
export function suppress(b, s, amount, cause) {
  if (!onField(s) || !(amount > 0)) return;
  const sq = b.squad(s.squadId);
  // Armour plate muffles most of it. The crew of an open pickup feels nearly everything.
  if (s.crew) amount *= sq.def.vehicle && sq.def.vehicle.armor.side <= 5 ? 0.55 : sq.def.airDefence ? 0.4 : 0.12; // the crew of an air defence gun sits half in the open: fire on it keeps it from looking up
  else amount *= 1 + 0.15 * clamp((s.crowd || 0) - 3, 0, 5); // in a knot of men every round is meant for somebody close by. A squad of five never notices
  const gain = amount * (1.15 - 0.55 * s.xp) * (1 - s.suppression / 135) * exposure(b, s);
  if (gain <= 0) return;
  s.suppression = clamp(s.suppression + gain, 0, 100);
  s.morale = clamp(s.morale - gain * 0.045, 0, 100);
  s.hitAt = b.time;
  sq.contactUntil = Math.max(sq.contactUntil, b.time + 4);
  sq.discoveredAt = b.time; if (s.suppression > SHOT_AT) sq.pressedAt = b.time;
  if (!cause) return;
  blame(sq, 'fire', gain * 0.05, cause);
  // Keep the cause that hurts most right now, not merely the last bullet.
  const old = sq.cause, fade = old ? old.weight * Math.exp(-(b.time - old.time) / 2.5) : 0;
  if (old && old.squadId === cause.squadId && old.weapon === cause.weapon) {
    old.weight = fade + gain; old.time = b.time; old.x = cause.x; old.y = cause.y;
  } else if (gain >= fade * 0.6) {
    sq.cause = { x: cause.x, y: cause.y, weapon: cause.weapon, squadId: cause.squadId ?? null, time: b.time, weight: fade * 0.3 + gain };
  }
  // Fire from the side or from behind is worse than the same fire from the front. Running from a gun they know about is
  // not being flanked, but having it at their backs does not help either.
  if (!s.crew && !LANDS.has(cause.weapon) && dist(s.x, s.y, cause.x, cause.y) > 6 && Math.abs(angleDiff(s.facing, angleTo(s.x, s.y, cause.x, cause.y))) > 1.9) {
    const t = sq.threat, known = (s.moving || !sq.settled) && t && t.real && dist(t.x, t.y, cause.x, cause.y) < 25, worse = gain * (known ? 0.06 : 0.09);
    s.morale = clamp(s.morale - worse, 0, 100);
    blame(sq, known ? 'fire' : 'flanked', worse, cause);
  }
}

// ---- Reasons ---------------------------------------------------------------------------------

function blame(sq, why, amount, at) {
  sq.blame[why] = (sq.blame[why] || 0) + amount;
  if (at) sq.blameAt[why] = { x: at.x, y: at.y };
}
function shake(b, s, amount, why, at) {
  if (!onField(s)) return;
  s.morale = clamp(s.morale - amount * (1.2 - 0.5 * s.xp), 0, 100);
  blame(b.squad(s.squadId), why, amount, at);
}

function nerveText(b, sq) {
  let top = null, best = 0.5;
  for (const why in sq.blame) if (sq.blame[why] > best) { best = sq.blame[why]; top = why; }
  const at = top && sq.blameAt[top];
  const near = at ? `, near ${placeName(b, at.x, at.y)}` : '';
  switch (top) {
    case 'losses': return `lost ${sq.lost === 1 ? 'one man' : `${sq.lost} men`}${near}`;
    case 'leader': return `their leader is down${near}`;
    case 'flanked': return at ? `flanked, from ${placeName(b, at.x, at.y)}` : 'flanked';
    case 'surrounded': return `enemy on all sides${near}`;
    case 'ammo': return 'out of ammunition';
    case 'burning': return `vehicle burning close by${near}`;
    case 'armour': return `nothing to stop armour${near}`;
    case 'bailed': return `lost their vehicle${near}`;
    case 'fire': return sq.cause ? fireText(b, sq.cause) : 'enemy fire';
    default: break;
  }
  if (sq.cause && b.time - sq.cause.time < 40) return fireText(b, sq.cause);
  if (b.sides[sq.side].forceMorale < UNEASY * 0.6) return 'the whole force is falling apart';
  const gone = sq.side === b.defender && b.objectives.find(o => o.owner === b.attacker); if (gone) return `the enemy has ${gone.name}`;
  if (sq.supply < 0.5) return 'worn out and cut off from supply';
  return 'worn out by the fighting';
}
// Why is this squad in the state it is in? Fire explains a pinned team, a longer story explains a broken one.
export function describeCause(b, sq, about = null) {
  const kind = about || (sq.broken || sq.refuseUntil > b.time || sq.status.key === 'shaken' ? 'nerve' : 'fire');
  if (kind === 'fire') return sq.cause && b.time - sq.cause.time < 30 ? fireText(b, sq.cause) : 'enemy fire';
  return nerveText(b, sq);
}

// ---- Things that happen to people -------------------------------------------------------------

export function onCasualty(b, s, fatal, cause) {
  const sq = b.squad(s.squadId), at = { x: s.x, y: s.y };
  sq.lost++;
  const wasLeader = sq.leaderId === s.id;
  for (const m of b.soldiers) {
    if (m.side !== s.side || m === s || !onField(m)) continue;
    const d = dist(m.x, m.y, s.x, s.y);
    if (m.squadId === s.squadId) { if (d < 45) shake(b, m, fatal ? 11 : 8, 'losses', at); }
    else if (d < 15) shake(b, m, fatal ? 4 : 3, 'losses', at);
  }
  const left = sq.soldierIds.map(id => b.soldier(id)).filter(onField);
  if (wasLeader && left.length) {
    for (const m of left) shake(b, m, 7, 'leader', at);
    left.sort((p, q) => q.rank - p.rank || q.xp - p.xp || (p.id < q.id ? -1 : 1));
    sq.leaderId = left[0].id;
    b.radio(sq, 'leader', [
      `${s.name.split(' ')[0]} is down, ${left[0].name.split(' ')[0]} is taking over`,
      `we lost our leader near ${placeName(b, s.x, s.y)}, I have the team now`,
    ], 'bad', { x: s.x, y: s.y });
  } else if (left.length) {
    const from = cause ? fireText(b, cause) : 'enemy fire';
    b.radio(sq, 'hit', fatal
      ? [`man down, ${from}`, `we lost ${s.name.split(' ')[0]}, ${from}`, `${s.name.split(' ')[1] || s.name} is gone, ${from}`]
      : [`wounded here, ${from}`, `${s.name.split(' ')[0]} is hit, ${from}`, `man hit near ${placeName(b, s.x, s.y)}`],
    'bad', { x: s.x, y: s.y, every: 14 });
  }
}
// The shooter and his friends take heart from a hit.
export function onKill(b, shooterSquad, vehicle = false) {
  if (!shooterSquad) return;
  for (const id of shooterSquad.soldierIds) {
    const m = b.soldier(id);
    if (onField(m)) m.morale = clamp(m.morale + (vehicle ? 9 : 2.5), 0, 100);
  }
}
// Nobody inside any more: an empty hull counts as lost.
export function leftEmpty(b, v, cause) {
  v.state = 'abandoned'; v.speed = 0; v.path = null; v.targetId = null; v.killCause = v.lamedBy || cause; v.killedBy = v.lastHitBy || null;
  b.stats[v.side].vehiclesLost++;
}
export function onVehicleLost(b, v, cause) {
  const lost = b.squad(v.squadId); // the voice on the net that everybody listened to
  if (lost.def.aura && !lost.mourned) { lost.mourned = true; for (const m of b.soldiers) if (m.side === v.side && onField(m)) shake(b, m, 6, 'leader', v); b.net(v.side, 'nostaff', ['the command vehicle is gone, every team is on its own', 'we have lost the command vehicle'], 'bad', v, 0); }
  for (const m of b.soldiers) {
    if (!onField(m)) continue;
    const d = dist(m.x, m.y, v.x, v.y); if (d > 45) continue;
    if (m.side === v.side) shake(b, m, m.squadId === v.squadId ? 24 : 9 * (1 - d / 60), m.squadId === v.squadId ? 'bailed' : 'burning', v);
    else m.morale = clamp(m.morale + 6, 0, 100);
  }
}

// Ordered back out of somebody's fire? Then the way out is somebody else's fire, and the men know it.
const BACK = new Set(['move', 'fast', 'sneak']);
const pullingBack = (b, sq) => { const o = sq.order, c = sq.cause; return !!c && BACK.has(o.type) && !o.done && b.time - c.time < 12 && !LANDS.has(c.weapon) && dist(o.x, o.y, c.x, c.y) > dist(sq.x, sq.y, c.x, c.y) + 6; };

function breakSquad(b, sq) {
  const back = pullingBack(b, sq);
  sq.broken = true; sq.breaks++; sq.brokenAt = b.time; sq.queue.length = 0; sq.waiting = false;
  sq.refuseUntil = 0; sq.delayUntil = 0; sq.task = null;
  for (const id of sq.soldierIds) { const s = b.soldier(id); if (onField(s)) { s.state = 'broken'; s.targetId = null; s.path = null; s.dash = false; } }
  b.orderRetreat(sq, sq.breaks > MAX_BREAKS - 1 ? 'rout' : 'broken');
  const why = nerveText(b, sq);
  b.radio(sq, 'broken', back ? [`we need covering fire to get out of here, ${why}`, `we cannot get out without covering fire, ${why}`] : [`we cannot hold, ${why}`, `we are pulling out, ${why}`, `no good, everyone back, ${why}`], 'bad', { x: sq.x, y: sq.y, every: 15, force: true });
}
function rally(b, sq) {
  sq.broken = false; sq.blame = { fire: 0 }; sq.contactUntil = 0; sq.balk = { until: 0, count: 0 };
  for (const id of sq.soldierIds) {
    const s = b.soldier(id);
    if (s.state === 'broken' || s.state === 'panicked') s.state = 'ok';
    s.path = null; s.goal = null;
  }
  b.holdHere(sq);
  b.radio(sq, 'rally', ['we are back together, ready again', 'they have calmed down, we can go on', `team is steady again near ${placeName(b, sq.x, sq.y)}`], 'good', { x: sq.x, y: sq.y, force: true });
}

// ---- Each step -------------------------------------------------------------------------------

// What this man can muster today, once things are quiet.
const baseOf = (sq, s) => clamp(sq.moraleBase + s.xp * 14 + (sq.wired ? 14 : sq.aura ? 8 : 0) - (s.health < 60 ? 10 : 0), 5, 100);

function stepSoldier(b, s, sq, dt) {
  const quiet = b.time - s.hitAt, cover = s.cover || 0;
  const decay = (quiet > 2 ? 8.5 : 3.6) * (0.7 + 0.6 * s.xp) * (1 + 0.35 * cover) * (sq.wired ? 1.5 : sq.aura ? 1.25 : 1) * (s.crew ? 1.5 : 1);
  s.suppression = Math.max(0, s.suppression - decay * dt);

  // Morale drifts back to what this man can muster today. Slowly: a scare lasts.
  if (quiet > 3 || sq.wired) { // with a command vehicle close by they pull themselves together under fire as well, at half the pace
    const base = baseOf(sq, s);
    const rate = (0.55 + (sq.leaderNear ? 0.35 : 0) + (sq.aura ? 0.9 : 0) + cover * 0.3 + (quiet > 12 ? 0.5 : 0)) * (sq.radios ? 1.4 : 1) * (s.state === 'broken' ? 1.9 : 1) * (quiet > 3 ? 1 : 0.5);
    if (s.morale < base) s.morale = Math.min(base, s.morale + rate * dt);
    else s.morale = Math.max(base, s.morale - 0.3 * dt);
  }

  if (s.state === 'ok') {
    if (s.suppression > 60 + s.xp * 18 - (cover < 0.2 ? 6 : 0)) { s.state = 'pinned'; s.burst = 0; }
    else if (s.morale < 24 && !s.crew && quiet < NERVES && b.tick % 10 === s.beat && b.rng.chance(0.12 + (s.suppression > 40 ? 0.18 : 0))) {
      s.state = 'panicked'; s.panicUntil = b.time + b.rng.range(4, 9); s.path = null; s.dash = false; s.targetId = null; s.burst = 0;
    }
  } else if (s.state === 'pinned') {
    if (s.suppression < 36 + s.xp * 8) s.state = 'ok';
  } else if (s.state === 'panicked') {
    if (b.time > s.panicUntil && s.suppression < 50) { s.state = sq.broken ? 'broken' : 'ok'; s.path = null; s.dash = false; s.rejoin = !sq.broken; } // back to the others
  }
}

function squadAura(b, sq) { // 0 nobody, 1 a command team, 2 a command vehicle
  let best = 0;
  for (const c of b.squads) {
    if (!c.active || c.side !== sq.side || !c.def.aura || c.broken) continue;
    if (dist(c.x, c.y, sq.x, sq.y) <= c.def.aura && !(c.vehicleId && c.dismounted)) best = Math.max(best, c.vehicleId ? 2 : 1);
  }
  return best;
}

// Enemies this side can see close to a point. Returns count, nearest distance and how many quarters they fill with men who are really near:
// now that people see each other, somebody on three sides far off is a battle, not an encirclement.
const AROUND = 38;
function seenAround(b, side, x, y, r) {
  let n = 0, near = Infinity, mask = 0, armour = null;
  for (const id of b.visible[side]) {
    const s = b.soldier(id), e = s || b.vehicle(id);
    if (!e || (s ? !canFight(s) || s.crew : e.state === 'destroyed' || e.state === 'abandoned')) continue;
    const d = dist(x, y, e.x, e.y); if (d > r) continue;
    if (d < near) near = d;
    if (d < AROUND) n++, mask |= 1 << (Math.floor((angleTo(x, y, e.x, e.y) + Math.PI) / (Math.PI / 2)) & 3);
    if (!s && (!armour || d < armour.d)) armour = { d, x: e.x, y: e.y, pen: e };
  }
  const quarters = (mask & 1) + (mask >> 1 & 1) + (mask >> 2 & 1) + (mask >> 3 & 1);
  return { n, near, quarters, armour };
}

function trySurrender(b, sq, men) {
  // Nobody of ours close by, and an enemy with steady hands right in front of us.
  for (const s of men) {
    if (s.crew || (s.state !== 'broken' && s.state !== 'panicked')) continue;
    let captor = null, friends = 0;
    for (const e of b.soldiers) {
      if (e.crew || !onField(e)) continue;
      const d = dist(s.x, s.y, e.x, e.y);
      if (e.side !== s.side) { if (e.state === 'ok' && d < 16 && (!captor || d < captor.d) && losBetween(b.map, s, e) > 0.1) captor = { d, e }; }
      else if (e.squadId !== s.squadId && d < 25 && canFight(e)) friends++;
    }
    if (captor && !friends && b.rng.chance(0.14)) {
      s.state = 'surrendered'; s.stance = 'crouch'; s.moving = false; s.path = null; s.targetId = null; s.facing = angleTo(s.x, s.y, captor.e.x, captor.e.y);
      b.sides[s.side].casualties++; b.stats[s.side].captured++;
      const by = b.squad(captor.e.squadId);
      b.radio(by, 'prisoner', [`they are giving up near ${placeName(b, s.x, s.y)}`, 'we have prisoners here', `hands are up near ${placeName(b, s.x, s.y)}`], 'good', { x: s.x, y: s.y, every: 20 });
    }
  }
}

function stepSquad(b, sq) {
  const dt = SQUAD_EVERY * TICK, all = sq.soldierIds.map(id => b.soldier(id)), men = all.filter(onField);
  if (!men.length) { closeSquad(b, sq, all); return; }

  const lead = b.soldier(sq.leaderId);
  if (!lead || !onField(lead)) sq.leaderId = men[0].id;
  sq.leaderNear = !!lead && canFight(lead) && dist(lead.x, lead.y, sq.x, sq.y) < 18;
  const staff = squadAura(b, sq); sq.aura = staff > 0; sq.wired = staff > 1;
  // What happens to the whole force is felt by every team: a beaten defence crumbles from within, place by place.
  const despair = DESPAIR * clamp((UNEASY - b.sides[sq.side].forceMorale) / UNEASY, 0, 1), ground = sq.side === b.defender && b.objectives.length ? GROUND * b.objectives.filter(o => o.owner === b.attacker).length / b.objectives.length : 0;
  sq.moraleBase = sq.def.morale - 32 * (sq.lost / Math.max(1, all.length)) - 18 * (1 - sq.supply) - (sq.dismounted ? 15 : 0) - (sq.breaks * 5) - ground - despair - b.shock(sq.side);
  for (const why in sq.blame) sq.blame[why] *= 0.985;

  let m = 0, sup = 0, fat = 0;
  for (const s of men) { m += s.morale; sup += s.suppression; fat += s.fatigue; }
  sq.morale = m / men.length; sq.suppression = sup / men.length; sq.fatigue = fat / men.length;

  // Bad news that builds up over time.
  const mounted = men[0].crew;
  if (!mounted) {
    const near = seenAround(b, sq.side, sq.x, sq.y, 60);
    if (near.quarters >= 3 && near.n >= 3) { for (const s of men) shake(b, s, 0.9 * dt, 'surrounded', sq); }
    if (near.armour && near.armour.d < 45 && !sq.hasAT && !sq.broken) {
      const av = b.squad(near.armour.pen.squadId);
      if (av.def.vehicle.armor.side > 15) for (const s of men) shake(b, s, (near.armour.d < 22 ? 1.1 : 0.45) * dt, 'armour', near.armour);
    }
    for (const f of b.fires) if (f.until > b.time && dist(f.x, f.y, sq.x, sq.y) < 11) { for (const s of men) shake(b, s, 0.5 * dt, 'burning', f); break; }
    if (sq.ammo <= 0.01) for (const s of men) shake(b, s, 0.7 * dt, 'ammo', null);

    if (sq.broken || men.some(s => s.state === 'panicked')) trySurrender(b, sq, men);

    if (!sq.broken) {
      const limit = 23 - 9 * (men.reduce((n, s) => n + s.xp, 0) / men.length) + (sq.lost / all.length > 0.55 ? 9 : 0) - (sq.wired ? 9 : sq.aura ? 6 : 0) + despair * 0.5;
      if (sq.morale < limit && b.time > sq.steadyUntil) breakSquad(b, sq);
    } else if (sq.order.type !== 'retreat' && (near.near < 30 || sq.suppression > 35 || sq.breaks > MAX_BREAKS || b.sides[sq.side].withdrawing)) {
      b.orderRetreat(sq, 'rout'); // not even safe here
    } else if (sq.breaks <= MAX_BREAKS && b.time - sq.brokenAt > 9 && sq.suppression < 18 && near.near > 34 && !b.sides[sq.side].withdrawing) {
      // Nobody becomes braver than he was this morning, so what counts is how close they are to their own best.
      const best = men.reduce((n, s) => n + baseOf(sq, s), 0) / men.length;
      if (sq.morale > Math.max(16, Math.min(34 + sq.breaks * 5, best - 3))) { rally(b, sq); sq.steadyUntil = b.time + 15; }
    }
  } else if (!sq.broken && sq.morale < 16 && b.time > sq.steadyUntil) breakSquad(b, sq);
  else if (sq.broken && b.time - sq.brokenAt > 12 && sq.suppression < 12 && sq.morale > 30 && sq.breaks <= MAX_BREAKS && !b.sides[sq.side].withdrawing) { rally(b, sq); sq.steadyUntil = b.time + 12; }

  // A team that rallied leaves no stragglers behind in their old state.
  if (!sq.broken) for (const s of men) if (s.state === 'broken') s.state = 'ok';

  const pinned = men.filter(s => s.state === 'pinned').length;
  const wasPinned = sq.pinned;
  sq.pinned = !mounted && pinned * 2 >= men.length;
  if (sq.pinned && !wasPinned && !sq.broken && sq.cause) {
    const place = placeName(b, sq.cause.x, sq.cause.y), what = fireName(sq.cause.weapon), prep = LANDS.has(sq.cause.weapon) ? 'near' : 'from';
    b.radio(sq, 'pinned', pullingBack(b, sq) ? [`we need covering fire to get out of here, ${what} ${prep} ${place}`, `we cannot fall back without covering fire, ${what} ${prep} ${place}`] : [
      `taking fire ${prep} ${place}, we are stuck`, `${what} ${prep} ${place}, we cannot move`,
      `heads down here, ${what} ${prep} ${place}`, `pinned, ${what} ${prep} ${place}`,
    ], 'warn', { x: sq.cause.x, y: sq.cause.y, every: 24 });
  }
  updateStatus(b, sq, men);
}

function closeSquad(b, sq, all) {
  if (!sq.active) return;
  sq.active = false; sq.queue.length = 0; sq.waiting = false; sq.pinned = false; sq.task = null;
  sq.outAt = b.time;
  const n = k => all.filter(s => s.state === k).length;
  const v = sq.vehicleId && b.vehicle(sq.vehicleId);
  if (v && !v.gone && (v.state === 'ok' || v.state === 'immobile')) { const by = sq.cause || { x: v.x, y: v.y, weapon: null }; leftEmpty(b, v, by); onVehicleLost(b, v, by); } // the last man fell this very moment
  if (n('gone')) {
    setStatus(sq, 'out', sq.broken ? `Routed: ${nerveText(b, sq)}` : 'Left the field');
  } else if (n('surrendered')) setStatus(sq, 'out', `Surrendered near ${placeName(b, sq.x, sq.y)}`);
  else if (v && (v.state === 'destroyed' || v.state === 'abandoned')) setStatus(sq, 'destroyed', `Destroyed: ${fireText(b, v.killCause || sq.cause)}`);
  else setStatus(sq, 'out', `All down: ${fireText(b, sq.cause)}`);
  if (!n('gone')) b.net(sq.side, 'lostTeam', [`we have lost contact with ${sq.name}, near ${placeName(b, sq.x, sq.y)}`, `${sq.name} is not answering`], 'bad', sq);
}

function setStatus(sq, key, text) { sq.status = { key, text }; }
const VERBS = { move: 'Moving to', fast: 'Running to', sneak: 'Crawling to' };

// One line that always tells the player what this team is doing and why.
export function updateStatus(b, sq, men = null) {
  men = men || sq.soldierIds.map(id => b.soldier(id)).filter(onField);
  if (!sq.active || !men.length) return;
  const o = sq.order, v = sq.vehicleId && men[0].crew ? b.vehicle(sq.vehicleId) : null;
  if (sq.broken) {
    return setStatus(sq, 'broken', `Broken: ${nerveText(b, sq)}`);
  }
  if (sq.refuseUntil > b.time) return setStatus(sq, 'refusing', `Refusing: ${nerveText(b, sq)}`);
  if (sq.pinned) return setStatus(sq, 'pinned', `Pinned: ${describeCause(b, sq, 'fire')}`);
  if (o.type === 'retreat') return setStatus(sq, 'moving', b.sides[sq.side].withdrawing ? 'Withdrawing' : `Falling back: ${nerveText(b, sq)}`);
  if (b.time - sq.shutAt < 11 && b.sides[sq.side].withdrawing) return setStatus(sq, 'ready', 'Cannot get out: the way is closed');
  const lame = v && v.state === 'immobile' ? `Cannot move: ${fireText(b, v.lamedBy)}` : null;
  if (sq.morale < SHAKEN_BELOW) return setStatus(sq, 'shaken', `Shaken: ${nerveText(b, sq)}`);
  if (sq.waiting) return setStatus(sq, 'waiting', `Waiting for go-code ${o.goCode}`);
  if ((sq.skyUntil || 0) > b.time) return setStatus(sq, 'firing', 'Firing at aircraft');
  if (v ? v.firingUntil > b.time - 1.5 : men.some(s => s.firingUntil > b.time - 1.5)) {
    if (lame) return setStatus(sq, 'firing', `Firing. ${lame}`);
    const t = sq.firingAt;
    return setStatus(sq, 'firing', t ? `Firing at ${placeName(b, t.x, t.y)}` : 'Firing');
  }
  if (sq.task) return setStatus(sq, 'moving', sq.task.text || 'Working');
  if (v ? Math.abs(v.speed) > 0.4 || ((v.path || v.give) && !o.done && v.state === 'ok') : !sq.settled && men.some(s => (s.moving || (s.path && !o.done)) && !s.dash)) {
    if (o.type === 'fire') return setStatus(sq, 'moving', `${v ? 'Driving' : 'Moving'} to get a clear shot`);
    const past = v && (v.give && v.give.parked ? b.vehicle(v.give.to) : v.lets && Math.abs(v.speed) < 0.4 && b.vehicle(v.lets.by)); if (past) return setStatus(sq, 'moving', `Letting ${b.squad(past.squadId).name} past`);
    const verb = VERBS[o.type] || 'Moving to';
    return setStatus(sq, 'moving', `${v ? 'Driving to' : verb} ${placeName(b, o.x, o.y)}`);
  }
  if (lame) return setStatus(sq, 'ready', lame);
  if (sq.filling > 0) return setStatus(sq, 'ready', 'Taking on ammunition');
  if (sq.stores && v) return setStatus(sq, 'ready', sq.serving ? `Handing out ammunition, enough for ${sq.stores.left}` : sq.stores.left ? `Ammunition for ${sq.stores.left} ${sq.stores.left === 1 ? 'team' : 'teams'}` : 'The trucks are empty');
  if (sq.ammo <= 0.01) return setStatus(sq, 'ready', 'Out of ammunition');
  const w = v ? v.weapons[0] : null;
  if (v ? w.reload > 0 : men.filter(s => s.weapon.reload > 0).length * 2 > men.length) return setStatus(sq, 'reloading', 'Reloading');
  const tried = sq.gaveUp ? 'No clear shot. ' : ''; // what became of the last fire order
  if (o.type === 'ambush') return setStatus(sq, 'ready', sq.sprung ? 'Ambush sprung' : tried ? `${tried}In ambush` : 'In ambush, holding fire');
  if (o.type === 'defend') return setStatus(sq, 'ready', `${tried}Defending${upstairs(b, sq) ? ' upstairs' : ''}, facing ${compass(0, 0, Math.cos(sq.facing), Math.sin(sq.facing))}`);
  if (o.type === 'fire') return setStatus(sq, 'ready', sq.noShot ? 'No clear shot from here' : `Watching ${placeName(b, o.x, o.y)}`);
  return setStatus(sq, 'ready', sq.suppression > 25 ? `Under fire: ${describeCause(b, sq, 'fire')}` : tried ? `${tried}Holding` : 'Ready');
}

export function stepMorale(b, dt) {
  for (const s of b.soldiers) if (onField(s)) stepSoldier(b, s, b.squad(s.squadId), dt);
  for (let i = 0; i < b.squads.length; i++) {
    const sq = b.squads[i];
    if (sq.active && (b.tick + i) % SQUAD_EVERY === 0) stepSquad(b, sq);
  }
}
