// Shooting and being shot at: targets, bullets, rockets, shells, grenades, blasts and smoke.
import { aimAt, coverFrom, eyes, losBetween, shellOn, stopBetween, stopHigh, stopTo } from './height.js';
import { exposure } from './works.js';
import { other } from '../core/constants.js';
import { clamp, lerp, dist, dist2, angleTo, angleDiff, turnToward, compass } from '../core/math.js';
import { noise2, hashSeed } from '../core/rng.js';
import { T, TILES } from '../data/tiles.js';
import { WEAPONS } from '../data/weapons.js';
import { findPath, nearestOpen } from './path.js';
import { noteSound } from './intel.js';
import { onField, canFight, suppress, onCasualty, onKill, onVehicleLost, leftEmpty, placeName, fireText, describeCause } from './morale.js';
import { crewed, menOf, bears, canBear, backAway, lostLine } from './movement.js';
import { flakStep, shootUp } from './air.js';

const AMBUSH_RANGE = 35, AMBUSH_RANGE_VEH = 50, AMBUSH_RANGE_AT = 85, AMBUSH_RANGE_CLOSE = 18; // the third is for launchers waiting for armour, the last for submachine guns
const ENOUGH = 6;                  // so many of ours aiming at one man, and the next looks for somebody else
const ANSWER = 70;                 // metres within which a hidden team answers when shots land around it
const RAISED = 60;                 // metres at which a hidden team sees that somebody is taking aim at it
// An ambush is decided in its first seconds: everybody has had his man in his sights for a while, and that man is walking
// upright. A rifle team or a machine gun drops about one man in three seconds and nearly two in six, see test/fight2.test.js.
const SURPRISE = 6;                // seconds it lasts
const EASY = 0.75;                 // a man on his feet is hit nearly as on the range: this instead of UNDER_FIRE and the rest
const SQUARE = 1.4;                // and the round that hits him hits him square
const CAUGHT = 0.95, RAKED = 2.1;  // instead of UNDER_FIRE for who is down by now, but lies where they want him. The second is for a machine gun
const VOLLEY = 0.55;               // pauses between two bursts
// A man who has only just been found is not hit at once: the first rounds find the range. Without this everybody seen is everybody dead.
const RANGING = 10, FIRST = 0.2;   // seconds until the aim is as good as it gets, for a man of middling experience, and how much of it the first round has
const FAR = 0.55;                  // what a hundred metres and more take off it for good
const LYING = 4, ALERT = 2;        // seconds they must have been lying there, and after which an enemy who is already in a fight is no longer surprised
const HUNT = 12;                   // seconds more before they look for the next spot with a view, for every time they did after the first
const FIRE_ORDER_TIME = 60;        // seconds of suppressive fire on a spot before the team saves its ammunition
const MISSION_ROUNDS = 9;          // mortar rounds per fire order
const HEAT = new Set(['rpg', 'atgm', 'tankgun']); // what gets through armour ruins everything behind it
const isLauncher = key => WEAPONS[key].kind === 'rocket' || WEAPONS[key].kind === 'missile';
// Who carries on with what when the gunner falls.
const PRIORITY = { gpmg: 9, atgm: 9, rpg: 9, mortar: 9, sniper: 8, lmg: 7, dmr: 4, shotgun: 2 };
export const weaponValue = key => PRIORITY[key] || 0;

export function newWeapon(key, supply = 1) {
  const W = WEAPONS[key], full = W.ammo, total = Math.max(W.mag, Math.round(full * supply));
  return { key, mag: W.mag, ammo: Math.max(0, total - W.mag), reload: 0, cool: 0, burst: 0, due: 0 };
}

// ---- Chances --------------------------------------------------------------------------------------

const STANCE = { stand: 1, crouch: 0.7, prone: 0.36 };
const falloff = r => Math.pow(2.3, 1 - 2 * r); // 1 at half range, 0.43 at full range, 2.3 point blank
const UNDER_FIRE = 0.125;          // the weapon table is for a calm range day. Real targets duck. (0.17 while people hardly saw each other)
const AIMED = { sniper: 0.55, dmr: 0.38 }; // one careful shot at a time suffers less from that
const PAUSE = 1.35;                // people look, breathe and move their heads between two bursts
const wild = W => (W.burst >= 8 ? 1 : clamp(Math.sqrt(0.18 / W.acc), 0.6, 1.3)); // how far misses stray. Machine guns sit on a bipod.
const scare = W => 2.2 + W.supp * 0.2;   // metres around a bullet where people duck: 3.4 for a carbine, 5 for a machine gun
const handy = W => W.range <= 60;  // short weapons: quick to bring up, usable on the move
const closeTeam = sq => !!sq.def.men && sq.def.men.filter(k => handy(WEAPONS[k])).length * 2 > sq.def.men.length;
const coverStops = (cover, d) => Math.min(0.97, cover * (d < 5 ? 0.45 : 1.08));

// Chance for one round to hit a man. sh: shooter, e: target, sight: clear sight 0..1.
export function hitChance(b, sh, key, e, sight = 1) {
  const W = WEAPONS[key], d = dist(sh.x, sh.y, e.x, e.y);
  if (d > W.range * 1.4) return 0;
  const easy = surprised(b, sh, e);
  let p = W.acc * falloff(d / W.range) * lerp(1, easy === 2 ? 1 : easy ? (key === 'gpmg' ? RAKED : CAUGHT) : AIMED[key] || UNDER_FIRE, clamp((d - 8) / 25, 0, 1));
  if (handy(W)) p *= lerp(1.6, 1, clamp((d - 12) / 18, 0, 1));
  p *= easy === 2 ? EASY : 0.56; if (d < 9) p = Math.max(p, 0.36 - d * 0.02);
  p *= STANCE[e.stance] || 1;
  p *= (1 - coverStops(coverFrom(b.map, e, sh), d)) * exposure(b, e) * aimAt(e, sh);
  p *= 1 - b.map.def(e.x, e.y).conceal * 0.3;
  if (e.moving) p *= e.running ? 0.5 : easy ? 1 : 0.75;
  return clamp(p * steadiness(sh, handy(W)) * (0.45 + 0.55 * sight), 0, 0.96);
}
// 1 for a target they have been shooting at, close by, or walking into an ambush; less for a new face at a distance, and never quite as good far off:
// people see each other across the whole field, but they do not kill each other across the whole field.
const ranged = (b, sh, since, d) => (since === undefined || springing(b, sh) ? 1 : lerp(clamp(1 - (d - 12) / 40, FIRST, 1), 1 - clamp((d - 55) / 75, 0, 1) * FAR, clamp((b.time - since) / (RANGING * lerp(1.6, 0.4, sh.xp)), 0, 1)));
const slower = d => 1 + clamp((d - 15) / 70, 0, 1) * 0.8; // and further off it takes longer to be sure what one is looking at
const springing = (b, sh) => { const q = b.squad(sh.squadId); return !!q && b.time - q.sprungAt < SURPRISE; };
function surprised(b, sh, e) { // 2: on his feet and walking into it. 1: down by now, but where they want him
  if (!springing(b, sh) || !b.squad(sh.squadId).prey.includes(e.squadId)) return 0;
  return e.stance === 'prone' || e.state === 'pinned' || e.state === 'broken' ? 1 : 2;
}
function steadiness(sh, quick = false) {
  return Math.max(0.12, 1 - sh.suppression / 120) * (1 - sh.fatigue / 260) * (0.62 + 0.75 * sh.xp)
    * (sh.moving ? (sh.running ? (quick ? 0.4 : 0.18) : quick ? 0.75 : 0.4) : 1) * (sh.steady ? 1.05 : sh.stance === 'prone' ? 1.12 : sh.stance === 'stand' ? 0.88 : 1);
}

export function armourFacing(v, fx, fy) {
  const a = Math.abs(angleDiff(v.heading, angleTo(v.x, v.y, fx, fy)));
  return a < 0.87 ? 'front' : a > 2.27 ? 'rear' : 'side';
}
const armourOf = (b, v) => b.squad(v.squadId).def.vehicle.armor;

// ---- Harm -----------------------------------------------------------------------------------------

function credit(b, cause, vehicle = false) {
  const sq = cause.squadId && b.squad(cause.squadId); if (!sq) { const a = cause.shooterId && b.aircraft.find(k => k.id === cause.shooterId); if (a) a.kills++; return; }
  let who = cause.shooterId && b.soldier(cause.shooterId);
  if (!who) { const crew = menOf(b, sq); who = crew[1] || crew[0]; }
  if (who) who.kills++;
  sq.kills++; onKill(b, sq, vehicle);
}

export function hurt(b, s, dmg, cause) {
  if (s.state === 'dead' || s.state === 'gone' || !(dmg > 0)) return;
  const sq = b.squad(s.squadId), stats = b.stats[s.side], hostile = !cause.side || cause.side !== s.side;
  if (sq.plates) dmg *= 0.78;
  s.health = Math.max(0, s.health - dmg);
  if (s.state === 'down') { // already on the ground
    if (dmg > 30) { s.state = 'dead'; s.health = 0; stats.wounded--; stats.killed++; }
    return;
  }
  s.killedBy = cause.shooterId || cause.squadId || null; s.killedWith = cause.weapon || null; // the debrief wants to know who and how
  const falls = s.health <= 0 || (s.health < 28 && b.rng.chance(0.55));
  if (!falls) {
    s.morale = clamp(s.morale - 9, 0, 100); s.hitAt = b.time; s.fatigue = Math.min(100, s.fatigue + 15);
    suppress(b, s, 18, cause);
    return;
  }
  const fatal = b.rng.chance(clamp(0.35 + (dmg - 70) / 300 - (sq.plates ? 0.2 : 0), 0.1, 0.95));
  const wasPrisoner = s.state === 'surrendered';
  s.state = fatal ? 'dead' : 'down'; if (fatal) s.health = 0; else s.health = Math.max(1, s.health);
  s.moving = false; s.running = false; s.path = null; s.targetId = null; s.stance = 'prone'; s.weapon.burst = 0;
  if (fatal) stats.killed++; else stats.wounded++;
  if (!wasPrisoner) b.sides[s.side].casualties++;
  const vis = s.side === 'blue' || b.visible.blue.has(s.id) || b.visAt(s.x, s.y); if (s.side === 'red' && vis && !wasPrisoner) b._sawFall('blue', sq);
  b.emit({ t: 'casualty', soldierId: s.id, side: s.side, x: s.x, y: s.y, fatal, vis });
  if (hostile) credit(b, cause);
  const value = weaponValue(s.weapon.key);
  if (value >= 4 && !s.crew && (!sq.dropped || weaponValue(sq.dropped.weapon.key) < value)) sq.dropped = { weapon: s.weapon, shells: s.shells, x: s.x, y: s.y, at: b.time };
  onCasualty(b, s, fatal, cause);
}

const SOUND = 0.7; // as good as whole: this part of what it had
function lame(b, v, cause) {
  if (v.state !== 'ok') return;
  v.state = 'immobile'; v.speed = 0; v.path = null; v.evade = null; v.unstick = null; v.give = null; v.lamedBy = { x: cause.x, y: cause.y, weapon: cause.weapon };
  b.radio(b.squad(v.squadId), 'immobile', [`we have lost our ${b.squad(v.squadId).def.vehicle.tracked ? 'tracks' : 'wheels'}, ${fireText(b, cause)}, we are stuck here`, `we are hit and cannot move, ${fireText(b, cause)}`], 'bad', { x: v.x, y: v.y, force: true });
}

// A hit on armour. cause: where it came from and who fired. Returns 'through', 'stopped' or 'reactive'.
export function hitVehicle(b, v, key, cause, { pen, dmg, top = false } = {}) {
  if (v.state === 'destroyed' || v.gone) return 'stopped';
  const W = WEAPONS[key], sq = b.squad(v.squadId), armour = armourOf(b, v)[top ? 'rear' : armourFacing(v, cause.x, cause.y)], rng = b.rng;
  pen = pen ?? W.pen; dmg = dmg ?? W.dmg;
  v.lastHitBy = cause.shooterId || cause.squadId || null; sq.contactUntil = Math.max(sq.contactUntil, b.time + 5); sq.discoveredAt = b.time;
  const bullet = W && W.kind === 'bullet';
  if (v.reactive && W && isLauncher(key)) {
    v.reactive = false; backAway(b, v, cause);
    b.radio(sq, 'reactive', ['reactive armour took that one, we have no more of it'], 'warn', { x: v.x, y: v.y, force: true });
    return 'reactive';
  }
  const crew = menOf(b, sq).filter(s => s.crew), shrugs = pen < armourOf(b, v).rear && v.hp > v.maxHp * SOUND; // a tank that is as good as whole does not give up its place for an autocannon
  // Pickups have no roof: even rifle bullets find somebody now and then, but they do not stop the truck.
  if (bullet && armour <= 5 && crew.length && rng.chance(pen > armour ? 0.12 : 0.07)) hurt(b, rng.pick(crew), W.dmg * rng.range(0.6, 1.3), cause);
  for (const s of crew) suppress(b, s, W ? W.supp : 30, cause);
  if (pen * rng.range(0.75, 1.22) <= armour) {
    if (rng.chance(bullet ? 0.3 : 1)) b.emit({ t: 'ricochet', x: v.x, y: v.y, vis: v.side === 'blue' || b.visible.blue.has(v.id) });
    if (!bullet && pen >= 60) {
      v.hp = Math.max(1, v.hp - dmg * (HEAT.has(key) ? 0.14 : 0.04));
      if (rng.chance(HEAT.has(key) ? 0.24 : 0.05)) lame(b, v, cause); // tracks and sights are not armoured
      if (pen > armour * 0.25 && !shrugs) backAway(b, v, cause);
    }
    return 'stopped';
  }
  const over = clamp(Math.sqrt(pen / Math.max(1, armour)), 1, 1.6);
  const harm = bullet ? dmg * 0.15 * rng.range(0.7, 1.3) : dmg * (HEAT.has(key) ? 1.6 : key === 'autocannon' ? 0.32 : 0.8) * over * rng.range(0.75, 1.25);
  v.hp -= harm;
  for (const s of crew) {
    s.morale = clamp(s.morale - (bullet ? 1 : HEAT.has(key) ? 14 : 5), 0, 100);
    if (rng.chance(bullet ? 0.03 : HEAT.has(key) ? 0.22 : 0.06)) hurt(b, s, rng.range(45, 150), cause);
  }
  if (v.hp <= 0 || (HEAT.has(key) && rng.chance(0.16))) { destroyVehicle(b, v, cause, HEAT.has(key) || rng.chance(0.3)); return 'through'; }
  if (rng.chance(bullet ? 0.03 : HEAT.has(key) ? 0.34 : 0.08)) lame(b, v, cause);
  if ((!bullet || harm > v.maxHp * 0.08) && !shrugs) backAway(b, v, cause);
  return 'through';
}

function destroyVehicle(b, v, cause, cookOff) {
  if (v.state === 'destroyed') return;
  const sq = b.squad(v.squadId), D = sq.def.vehicle, abandoned = v.state === 'abandoned', map = b.map;
  const crew = menOf(b, sq).filter(s => s.crew);
  v.state = 'destroyed'; v.hp = 0; v.speed = 0; v.path = null; v.targetId = null; v.killedBy = cause.shooterId || cause.squadId || null; v.killCause = { x: cause.x, y: cause.y, weapon: cause.weapon };
  if (!abandoned) { b.stats[v.side].vehiclesLost++; if (cause.side && cause.side !== v.side) credit(b, cause, true); }
  const vis = v.side === 'blue' || b.visible.blue.has(v.id) || b.visAt(v.x, v.y);
  if (v.side === 'red' && vis && !abandoned) b._sawFall('blue', sq, true);
  b.emit({ t: 'wreck', vehicleId: v.id, x: v.x, y: v.y, vis });
  for (const s of crew) if (b.rng.chance(cookOff ? 0.68 : 0.28)) hurt(b, s, b.rng.range(80, 190), cause);
  const load = sq.stores ? sq.stores.left / sq.stores.max : 0; if (load > 0) { cookOff = true; sq.stores.left = 0; sq.ammo = 0; } // ammunition and fuel: a truck goes up in one go and burns for minutes
  b.fires.push({ x: v.x, y: v.y, until: b.time + 90 + 200 * load }); if (load > 0) for (const k of [-1, 1]) { b.fires.push({ x: v.x + Math.cos(v.heading) * 2.4 * k, y: v.y + Math.sin(v.heading) * 2.4 * k, until: b.time + 120 + 160 * load }); addSmoke(b, v.x + Math.cos(v.heading) * 3 * k, v.y + Math.sin(v.heading) * 3 * k, 5, 160, { density: 0.5, fixed: true, quiet: true }); }
  addSmoke(b, v.x, v.y, 4.2, 80, { density: 0.42, fixed: true, quiet: true });
  // The wreck becomes part of the ground: solid, good to hide behind, and in the way.
  const c = Math.cos(v.heading), s = Math.sin(v.heading), L = D.len / 2 - 0.3, H = D.wid / 2 - 0.3;
  const survivors = crew.filter(onField); if (survivors.length) bailOut(b, v, sq, survivors, cause);
  explode(b, { x: v.x, y: v.y, r: load > 0 ? 8 : cookOff ? 5.5 : 3, dmg: cookOff ? 95 : 35, pen: 10, supp: 40, kind: 'vehicle', side: null, shooterId: null, weapon: 'vehicle', harmless: survivors.map(m => m.id) });
  for (let lx = -L; lx <= L; lx += 0.5) for (let ly = -H; ly <= H; ly += 0.5) {
    const x = v.x + lx * c - ly * s, y = v.y + lx * s + ly * c;
    if (!map.inside(x, y)) continue;
    const t = map.tile(x, y); if (TILES[t].solid || t === T.WATER || (t === T.BRIDGE && Math.abs(ly) > 0.6)) continue; // never seal a bridge completely
    map.set(x, y, T.WRECK);
  }
  for (const m of b.soldiers) if (!m.crew && m.state !== 'gone' && !map.walkable(m.x, m.y)) { const at = nearestOpen(map, m.x, m.y, 'inf', 8); if (at) { m.x = at.x; m.y = at.y; } }
  onVehicleLost(b, v, cause);
}

function bailOut(b, v, sq, crew, cause) {
  const D = sq.def.vehicle, away = angleTo(cause.x, cause.y, v.x, v.y), used = [];
  sq.dismounted = true; sq.task = null; sq.queue.length = 0; sq.waiting = false;
  crew.forEach((s, i) => {
    let at = null;
    for (let k = 0; k < 14 && !at; k++) { // out on the side away from the shooter
      const a = away + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.45 + (i - 1) * 0.35, r = D.len / 2 + 1.2 + i * 0.5, x = v.x + Math.cos(a) * r, y = v.y + Math.sin(a) * r;
      if (b.map.walkable(x, y) && !used.some(u => dist2(u.x, u.y, x, y) < 1)) at = { x, y };
    }
    at = at || nearestOpen(b.map, v.x, v.y, 'inf', 14) || { x: v.x, y: v.y }; used.push(at);
    s.crew = false; s.x = at.x; s.y = at.y; s.stance = 'crouch'; s.cover = 0; s.goal = { x: at.x, y: at.y }; s.path = null; s.hitAt = b.time; s.slot = i;
  });
  b.holdHere(sq); getAway(b, v, sq, away, cause);
  const place = placeName(b, v.x, v.y); // nobody claims a hit that never came
  b.radio(sq, 'bail', cause.weapon ? [`we are hit, bailing out near ${place}`, `vehicle is gone, crew is out near ${place}`] : [`leaving the vehicle near ${place}, we go on foot`], 'bad', { x: v.x, y: v.y, force: true });
}
// Beside a wreck that burns, and that everybody shoots at, is no place to wait for an order. So they run for cover by themselves, 15 to 25 m off and away from who shot them. Whatever they are told goes before it.
function getAway(b, v, sq, away, cause) {
  const map = b.map, me = menOf(b, sq)[0], bad = b.sides[sq.side].contacts.filter(c => c.confidence > 0.3 && !c.heard), list = []; if (b.phase !== 'live' || !me) return;
  for (const r of [16, 20, 24]) for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.5, -1.5]) {
    const at = nearestOpen(map, v.x + Math.cos(away + turn) * r, v.y + Math.sin(away + turn) * r, 'inf', 3), far = at ? dist(at.x, at.y, v.x, v.y) : 0; if (far < 14 || far > 26) continue;
    let k = map.coverScore(at.x, at.y, cause) + (map.los(cause.x, cause.y, at.x, at.y) > 0.1 ? 0 : 1) + (map.buildingAt(at.x, at.y) >= 0 ? 0.4 : 0) - Math.abs(turn) * 0.2 - r * 0.02;
    for (const c of bad) { const d = dist(c.x, c.y, at.x, at.y); if (d < 35) k -= 2 * (1 - d / 35); else if (d < 140 && map.los(c.x, c.y, at.x, at.y) > 0.1) k -= 0.3; }
    list.push({ k, at });
  }
  list.sort((p, q) => q.k - p.k);
  for (const { at } of list.slice(0, 4)) {
    const way = findPath(map, me.x, me.y, at.x, at.y, { mode: 'inf', maxNodes: 4000 }), end = way && way[way.length - 1]; if (!end || dist(end.x, end.y, at.x, at.y) > 2) continue;
    let far = dist(me.x, me.y, way[0].x, way[0].y); for (let i = 1; i < way.length; i++) far += dist(way[i - 1].x, way[i - 1].y, way[i].x, way[i].y); if (far > 40) continue;
    sq.order = { type: 'fast', x: at.x, y: at.y, contactId: null, facing: angleTo(at.x, at.y, cause.x, cause.y), path: null, goCode: null, issuedAt: b.time, startedAt: b.time, why: 'crew' }; sq.settled = false; sq.needPlan = true; return;
  }
}
// The crew gives the vehicle up: it still stands there, empty.
export function abandon(b, v, sq, cause) {
  const crew = menOf(b, sq).filter(s => s.crew);
  leftEmpty(b, v, cause);
  if (crew.length) bailOut(b, v, sq, crew, cause || { x: v.x + 1, y: v.y });
  onVehicleLost(b, v, cause);
}

// ---- Blasts ----------------------------------------------------------------------------------------

const TILE_FORCE = { he: 1, frag: 0.22, rocket: 1, charge: 2.3, bomb: 3.2, vehicle: 0.4, salvo: 0.35 };
const SOFT = new Set([T.GRASS, T.DIRT, T.CROPS, T.SAND, T.BUSH, T.HEDGE]);

// spec: { x, y, r, dmg, pen, supp, kind, side, shooterId } plus weapon (for the reason text), squadId, direct (vehicle already hit).
export function explode(b, spec) {
  const { x, y, r, dmg, pen = 0, supp = 0, kind = 'he', side = null, shooterId = null, direct = null, harmless = null } = spec;
  const map = b.map, rng = b.rng, weapon = spec.weapon || { he: 'artillery', frag: 'frag', rocket: 'rpg', charge: 'charge', bomb: 'bomb', vehicle: 'vehicle' }[kind];
  const shooter = shooterId && (b.soldier(shooterId) || b.vehicle(shooterId));
  const cause = { x: spec.fromX ?? x, y: spec.fromY ?? y, weapon, squadId: spec.squadId ?? (shooter ? shooter.squadId : null), shooterId, side };
  b.emit({ t: 'explosion', x, y, r, kind, vis: b.visAt(x, y) });

  // People. Walls stop fragments, lying down and cover help, nobody is safe because he is a friend.
  const reach = r * 3;
  for (const s of b.soldiers) {
    if (s.crew || s.state === 'dead' || s.state === 'gone') continue;
    const d = dist(x, y, s.x, s.y); if (d > reach) continue;
    const wall = d > 0.7 && map.bulletStop(x, y, s.x, s.y) ? 1 : 0, cover = map.cover(s.x, s.y, x, y);
    if (d < r * 1.35 && !(harmless && harmless.includes(s.id))) {
      const f = Math.pow(1 - d / (r * 1.35), 1.6) * shellOn(map, s, x, y, kind) * (wall ? 0.1 : 1) * (1 - cover * 0.65) * (s.stance === 'prone' ? 0.48 : s.stance === 'crouch' ? 0.8 : 1) * (kind === 'salvo' ? exposure(b, s) : 1) * rng.range(0.6, 1.4); // light warheads: whoever sits behind what was dug for him is safe from most of them
      if (dmg * f > 6) hurt(b, s, dmg * f, cause);
    }
    if (onField(s) && !(harmless && harmless.includes(s.id))) suppress(b, s, supp * 1.5 * (1 - d / reach) * (wall ? 0.45 : 1), cause);
  }
  // Vehicles close by. A direct hit has been dealt with already.
  for (const v of b.vehicles) {
    if (v === direct || !crewed(v)) continue;
    const D = b.squad(v.squadId).def.vehicle, d = Math.max(0, dist(x, y, v.x, v.y) - D.wid / 2); if (d > r) continue;
    const k = 1 - d / r, arm = D.armor.rear;
    if (pen * k * rng.range(0.8, 1.3) > arm) { v.hp -= dmg * k * 0.75; for (const s of menOf(b, b.squad(v.squadId))) if (rng.chance(0.15 * k)) hurt(b, s, rng.range(40, 120), cause); }
    if ((kind === 'he' || kind === 'bomb' || kind === 'charge') && dmg > 60 && rng.chance(0.3 * k)) lame(b, v, cause);
    for (const s of menOf(b, b.squad(v.squadId))) suppress(b, s, supp * k, cause);
    if (v.hp <= 0) destroyVehicle(b, v, cause, kind === 'bomb');
  }
  // Ground and buildings. The first wall takes the blow for whatever is behind it.
  const force = (dmg * 1.6 + pen * 0.4) * (TILE_FORCE[kind] || 1), R = Math.ceil(r), changed = [];
  for (let ty = Math.floor(y) - R; ty <= y + R; ty++) for (let tx = Math.floor(x) - R; tx <= x + R; tx++) {
    if (!map.inside(tx, ty)) continue;
    const id = map.tiles[ty * map.w + tx], def = TILES[id], d = dist(x, y, tx + 0.5, ty + 0.5); if (d > r) continue;
    if (def.hp) {
      if (d > 1.6) { const stop = map.bulletStop(x, y, tx + 0.5, ty + 0.5); if (stop && (stop.tx !== tx || stop.ty !== ty) && kind !== 'bomb') continue; }
      if (map.damage(tx, ty, force * (1 - d / r) ** 2 * (def.solid ? 1 : 1.4))) {
        if (kind === 'charge' && id === T.WALL) map.set(tx, ty, T.BREACH);
        else if (id === T.CONTAINER) map.set(tx, ty, T.RUBBLE); // what is left of a container can be climbed over
        changed.push(tx, ty);
      }
    } else if (r >= 4.5 && kind !== 'frag' && kind !== 'vehicle' && d < r * (kind === 'bomb' ? 0.42 : 0.24)) {
      if (SOFT.has(id)) { map.set(tx, ty, T.CRATER); changed.push(tx, ty); }
      else if (id === T.FLOOR || (kind === 'bomb' && (id === T.ROAD || id === T.PAVEMENT || id === T.CONCRETE))) { map.set(tx, ty, id === T.FLOOR ? T.RUBBLE : T.CRATER); changed.push(tx, ty); }
    }
  }
  for (let i = 0; i < changed.length && i < 48; i += 2) b.emit({ t: 'tile', x: changed[i] + 0.5, y: changed[i + 1] + 0.5, vis: b.visAt(changed[i] + 0.5, changed[i + 1] + 0.5) });
  // Drones do not like it either.
  for (const d of b.drones) if (dist(d.x, d.y, x, y) < r * 0.6 && rng.chance(0.4)) d.hp = 0;
}

// ---- Bullets ----------------------------------------------------------------------------------------

// Everybody on the other side close to the line of a bullet keeps his head down.
// z1: how high the round was meant to go. A stray one hits who is at that height, not the men on another floor.
function crackle(b, sh, W, key, x0, y0, x1, y1, cause, hitId, stray, z1 = 1) {
  const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy || 1e-6, map = b.map, own = map.buildingAt(x1, y1), R = scare(W);
  const lx = Math.min(x0, x1) - R, hx = Math.max(x0, x1) + R, ly = Math.min(y0, y1) - R, hy = Math.max(y0, y1) + R;
  for (const s of b.soldiers) {
    if (s.side === sh.side || s.crew || s.x < lx || s.x > hx || s.y < ly || s.y > hy || !onField(s)) continue;
    const t = clamp(((s.x - x0) * dx + (s.y - y0) * dy) / len2, 0, 1), px = x0 + dx * t - s.x, py = y0 + dy * t - s.y, d2 = px * px + py * py;
    if (d2 > R * R) continue;
    const d = Math.sqrt(d2);
    if (stray && s.id !== hitId && d < 0.55 && ((!s.up && !sh.up) || Math.abs(lerp(eyes(sh), z1, t) - eyes(s)) < 2) && b.rng.chance(0.032 * (STANCE[s.stance] || 1) * (1 - map.cover(s.x, s.y, x0, y0) * 0.85))) { hurt(b, s, W.dmg * b.rng.range(0.6, 1.35), cause); if (!onField(s)) continue; }
    let a = W.supp * 1.95 * Math.sqrt(Math.min(1.2, W.acc / 0.18)) * (s.id === hitId ? 1.4 : 1 - d / (R * 1.15)) * (1 - 0.3 * s.cover);
    const home = map.buildingAt(s.x, s.y); if (home >= 0 && home !== own && d > 0.8) a *= 0.35; // through a wall it is only noise
    suppress(b, s, a, cause);
  }
}

const shotVis = (b, sh) => sh.side === 'blue' || !!sh.air || b.visible.blue.has(sh.id); // everybody sees a helicopter fire
// A round out of nowhere: the player sees it land, and feels roughly which way it flew. Every team is off by its own 10 to
// 15 degrees, which changes now and then, so watching a hundred of them does not add up to a bearing.
const FELT_FOR = 15;
export function bulletEvent(b, sh, key, tx, ty, sky = null) { // sky: metres above the ground of a target in the air
  const e = { t: 'shot', x: sh.x, y: sh.y, tx, ty, weapon: key, side: sh.side, vis: shotVis(b, sh) || sky !== null }; if (sh.air) e.z0 = eyes(sh); if (sky !== null) e.z1 = sky; // tracers climbing into the sky are seen by everybody
  if (!e.vis && b.visAt(tx, ty)) {
    const h = hashSeed(sh.squadId, Math.floor(b.time / FELT_FOR), 'felt'); e.felt = true;
    e.dir = angleTo(sh.x, sh.y, tx, ty) + (h & 1 ? 1 : -1) * lerp(0.175, 0.262, (h >>> 1 & 1023) / 1023);
  }
  b.emit(e);
}

function strike(b, sh, W, x, y, tx, ty) { // a bullet meets a wall
  const t = b.map.tile(tx, ty);
  if (b.rng.chance(0.5)) b.emit({ t: 'impact', x, y, vis: sh.side === 'blue' || b.visAt(x, y) });
  if (TILES[t].hp && b.map.damage(tx, ty, W.dmg * 0.02 + W.pen * 0.5)) b.emit({ t: 'tile', x: tx + 0.5, y: ty + 0.5, vis: b.visAt(tx + 0.5, ty + 0.5) });
}

// One round at a target (aim.e) or at a place.
function fireBullet(b, sh, key, aim) {
  const W = WEAPONS[key], map = b.map, rng = b.rng, e = aim.e;
  const cause = { x: sh.x, y: sh.y, weapon: key, squadId: sh.squadId, shooterId: sh.id, side: sh.side };
  b.stats[sh.side].shots++;
  const tx = e ? e.x : aim.x, ty = e ? e.y : aim.y, d = dist(sh.x, sh.y, tx, ty) || 0.1, ux = (tx - sh.x) / d, uy = (ty - sh.y) / d;
  let ex, ey, hit = null, stray = true; const square = !!e && !aim.veh && surprised(b, sh, e) === 2;
  if (e && aim.veh) {
    const p = clamp(W.acc * falloff(d / W.range) * 1.5 * steadiness(sh) * (Math.abs(e.speed) > 4 ? 0.7 : 1), 0.02, 0.9), stop = stopBetween(map, sh, e);
    if (!stop && rng.next() < p) { bulletEvent(b, sh, key, tx, ty); hitVehicle(b, e, key, cause, { top: !!sh.air }); return; }
    const off = rng.gauss(0, 1.6 + d * 0.012); ex = tx - uy * off + ux * 12; ey = ty + ux * off + uy * 12;
  } else if (e) {
    const p = hitChance(b, sh, key, e, aim.sight) * ranged(b, sh, aim.since, d), cover = coverFrom(map, e, sh), roll = rng.next(), stop = stopBetween(map, sh, e);
    if (stop) { ex = tx; ey = ty; }
    else if (roll < p) { hit = e; ex = tx; ey = ty; }
    else if (cover > 0.3 && roll < p / (1 - coverStops(cover, d))) { // the cover took it
      ex = tx - ux * 0.9; ey = ty - uy * 0.9; stray = false;
      strike(b, sh, W, ex, ey, Math.floor(ex), Math.floor(ey));
    } else { const off = rng.gauss(0, (0.5 + d * 0.012) * wild(W)) + (rng.chance(0.5) ? 0.35 : -0.35), over = rng.range(6, 45); ex = tx - uy * off + ux * over; ey = ty + ux * off + uy * over; }
  } else {
    const off = rng.gauss(0, (0.8 + d * 0.014) * wild(W)) / Math.max(0.35, steadiness(sh)), over = rng.range(0, 14); ex = tx - uy * off + ux * over; ey = ty + ux * off + uy * over;
  }
  if (!hit) {
    const stop = stopTo(map, sh, ex, ey);
    if (stop) { ex = stop.x; ey = stop.y; strike(b, sh, W, ex, ey, stop.tx, stop.ty); }
    else if (stray && b.stats[sh.side].shots & 1 && map.inside(ex, ey)) b.emit({ t: 'impact', x: ex, y: ey, vis: sh.side === 'blue' || b.visAt(ex, ey) }); // into the ground
    ex = clamp(ex, 0, map.w); ey = clamp(ey, 0, map.h);
  }
  bulletEvent(b, sh, key, ex, ey);
  crackle(b, sh, W, key, sh.x, sh.y, ex, ey, cause, hit ? hit.id : null, stray, e ? eyes(e) : 1);
  if (hit) hurt(b, hit, W.dmg * rng.range(0.65, 1.4) * (b.squad(hit.squadId).plates ? 0.95 : 1) * (square ? SQUARE : 1), cause);
}

// ---- Things that fly ----------------------------------------------------------------------------------

function launch(b, sh, key, tx, ty, extra = {}) {
  const W = WEAPONS[key], d = dist(sh.x, sh.y, tx, ty) || 0.1, a = angleTo(sh.x, sh.y, tx, ty), arc = W.kind === 'indirect' || W.kind === 'thrown';
  const p = {
    id: `p${b.nextId++}`, weapon: key, side: sh.side, x: sh.x, y: sh.y, z: 1.2, tx: clamp(tx, 0, b.map.w), ty: clamp(ty, 0, b.map.h), vx: Math.cos(a) * W.speed, vy: Math.sin(a) * W.speed, heading: a, kind: W.kind,
    ...(extra.z0 ? { z: extra.z0, z0: extra.z0 } : {}), x0: sh.x, y0: sh.y, t: 0, time: arc ? Math.max(0.5, d / W.speed) : d / W.speed, over: extra.over || 0, targetId: extra.targetId || null, shooterId: sh.id, squadId: sh.squadId, vis: shotVis(b, sh), dead: false,
    fuse: key === 'frag' ? 0.5 : 0,
  };
  b.projectiles.push(p); b.stats[sh.side].shots++;
  b.emit({ t: 'launch', x: sh.x, y: sh.y, tx: p.tx, ty: p.ty, weapon: key, side: sh.side, vis: p.vis, ...(p.z0 ? { z0: p.z0 } : {}) });
  if (!sh.air) noteSound(b, { x: sh.x, y: sh.y, side: sh.side, radius: W.sound, weapon: key });
  return p;
}

// Rockets, missiles and shells: aimed at a vehicle, a man or a place.
function fireShell(b, sh, key, aim, z0 = 0) {
  const W = WEAPONS[key], rng = b.rng, e = aim.e, d = dist(sh.x, sh.y, e ? e.x : aim.x, e ? e.y : aim.y), a = angleTo(sh.x, sh.y, e ? e.x : aim.x, e ? e.y : aim.y);
  let tx = e ? e.x : aim.x, ty = e ? e.y : aim.y, over = 0, targetId = null;
  if (e && aim.veh) {
    if (W.kind !== 'missile') { const t = d / W.speed; tx += Math.cos(e.heading) * e.speed * t; ty += Math.sin(e.heading) * e.speed * t; } // lead the target
    const p = clamp(W.acc * Math.min(1.35, falloff(d / W.range)) * steadiness(sh) * (0.5 + 0.5 * aim.sight) * (Math.abs(e.speed) > 4 ? 0.78 : 1) * (W.kind === 'shell' ? 1.25 : 1.1), 0.04, 0.96);
    if (rng.next() < p) targetId = e.id;
    else { const off = (rng.chance(0.5) ? 1 : -1) * (z0 ? rng.range(4.5, 9) : rng.range(2.6, 6)); tx -= Math.sin(a) * off; ty += Math.cos(a) * off; over = 45; }
  } else {
    const sd = z0 ? 3.4 : (0.35 + (1 - W.acc) * 1.6 * d / W.range) / Math.max(0.4, steadiness(sh)) / (e ? Math.pow(ranged(b, sh, aim.since, d), 0.8) : 1); tx += rng.gauss(0, sd); ty += rng.gauss(0, sd);
  }
  launch(b, sh, key, tx, ty, { targetId, over: z0 ? 0 : over, z0 }); // from the air a miss goes into the ground right there
}
// For the helicopters in air.js.
export { fireBullet as fireAt };
export const launchRocket = (b, sh, key, aim, z) => fireShell(b, sh, key, aim, z);
export const blockedShot = (b, sh, e) => !!stopBetween(b.map, sh, e);

function blastOf(b, p, x, y, direct = null) {
  const W = WEAPONS[p.weapon];
  if (p.weapon === 'smokeg' || p.weapon === 'smokeshell') { addSmoke(b, x, y, p.weapon === 'smokeg' ? 5.5 : 6.5, p.weapon === 'smokeg' ? 38 : 45); return; }
  explode(b, { x, y, r: W.blast, dmg: W.dmg, pen: p.z0 ? W.pen * 0.2 : W.pen, supp: W.supp, kind: p.weapon === 'frag' ? 'frag' : W.kind === 'rocket' || W.kind === 'missile' ? 'rocket' : 'he', side: p.side, shooterId: p.shooterId, squadId: p.squadId, weapon: p.weapon, direct,
    fromX: W.kind === 'indirect' || W.kind === 'thrown' ? x : p.x0, fromY: W.kind === 'indirect' || W.kind === 'thrown' ? y : p.y0 });
}

export function stepProjectiles(b, dt) {
  for (const p of b.projectiles) {
    if (p.dead) continue;
    p.t += dt;
    if (p.kind === 'indirect' || p.kind === 'thrown') {
      const u = Math.min(1, p.t / p.time), peak = p.kind === 'indirect' ? 12 + p.time * p.time * 1.2 : 2 + p.time * 1.5;
      p.x = lerp(p.x0, p.tx, u); p.y = lerp(p.y0, p.ty, u); p.z = 1.2 * (1 - u) + 4 * peak * u * (1 - u);
      if (u >= 1 && (p.fuse -= dt) <= 0) { p.dead = true; blastOf(b, p, p.tx, p.ty); }
      continue;
    }
    const W = WEAPONS[p.weapon]; let target = p.targetId ? b.vehicle(p.targetId) : null; if (target && (target.state === 'destroyed' || target.gone)) target = null;
    if (target && p.kind === 'missile') { // somebody has to keep guiding it
      const g = b.soldier(p.shooterId);
      if (!g || !canFight(g) || g.suppression > 88) { p.targetId = null; p.over = 40; p.tx += b.rng.gauss(0, 5); p.ty += b.rng.gauss(0, 5); target = null; } else { p.tx = target.x; p.ty = target.y; }
    } else if (target) { p.tx = target.x; p.ty = target.y; }
    const d = dist(p.x, p.y, p.tx, p.ty), step = W.speed * dt;
    p.heading = d > 0.01 ? angleTo(p.x, p.y, p.tx, p.ty) : p.heading; p.vx = Math.cos(p.heading) * W.speed; p.vy = Math.sin(p.heading) * W.speed;
    let nx = p.x + Math.cos(p.heading) * Math.min(step, d), ny = p.y + Math.sin(p.heading) * Math.min(step, d), arrived = step >= d;
    const zAt = p.z0 ? (x, y) => lerp(p.z0, 1, clamp(dist(p.x0, p.y0, x, y) / (dist(p.x0, p.y0, p.tx, p.ty) || 1), 0, 1)) : null, high = zAt ? zAt(nx, ny) : 0; // on its way down from a helicopter
    const stop = zAt ? stopHigh(b.map, p.x, p.y, zAt(p.x, p.y), nx, ny, high) : b.map.bulletStop(p.x, p.y, nx, ny);
    if (stop) { p.dead = true; p.x = stop.x; p.y = stop.y; const back = 0.3; blastOf(b, p, stop.x - Math.cos(p.heading) * back, stop.y - Math.sin(p.heading) * back); continue; }
    // Any enemy hull on the way will do.
    const hull = high > 3.2 ? null : hullOn(b, p, nx, ny);
    if (hull) {
      p.dead = true; const cause = { x: p.x0, y: p.y0, weapon: p.weapon, squadId: p.squadId, shooterId: p.shooterId, side: p.side };
      p.x = hull.x - Math.cos(p.heading) * 1.4; p.y = hull.y - Math.sin(p.heading) * 1.4;
      hitVehicle(b, hull, p.weapon, cause, { top: !!p.z0 }); blastOf(b, p, p.x, p.y, hull); continue;
    }
    p.x = nx; p.y = ny; p.z = zAt ? high : 1.4;
    if (!arrived) continue;
    if (p.over > 0) { const k = p.over; p.over = 0; p.targetId = null; p.tx = clamp(p.x + Math.cos(p.heading) * k, 0.5, b.map.w - 0.5); p.ty = clamp(p.y + Math.sin(p.heading) * k, 0.5, b.map.h - 0.5); if (dist(p.x, p.y, p.tx, p.ty) > 1) continue; }
    p.dead = true; blastOf(b, p, p.x, p.y);
  }
  if (b.projectiles.some(p => p.dead)) b.projectiles = b.projectiles.filter(p => !p.dead);
  stepSmoke(b, dt);
}
function hullOn(b, p, nx, ny) {
  let best = null, bd = Infinity;
  for (const v of b.vehicles) {
    if (v.side === p.side || v.gone || v.state === 'destroyed') continue;
    const D = b.squad(v.squadId).def.vehicle, dx = nx - p.x, dy = ny - p.y, l2 = dx * dx + dy * dy || 1e-6, t = clamp(((v.x - p.x) * dx + (v.y - p.y) * dy) / l2, 0, 1);
    const d = dist(p.x + dx * t, p.y + dy * t, v.x, v.y), side = Math.abs(Math.sin(p.heading - v.heading)), r = (D.wid * (1 - side) + D.len * side) / 2 * 0.92;
    if (d < r && t < bd) { bd = t; best = v; }
  }
  return best;
}

// ---- Smoke ----------------------------------------------------------------------------------------------

export function addSmoke(b, x, y, r, life, { density = 1, fixed = false, quiet = false } = {}) {
  b.smokes.push({ x, y, r, life, age: 0, density, fixed, seed: b.nextId++ & 1023 });
  if (!quiet) b.emit({ t: 'smoke', x, y, r, vis: b.visAt(x, y) });
}
function stepSmoke(b, dt) {
  if (!b.smokes.length && !b.smokeBox) return;
  for (const p of b.smokes) { p.age += dt; if (!p.fixed) { p.x += b.wind.x * dt; p.y += b.wind.y * dt; } }
  if (b.tick % 5) return;
  b.smokes = b.smokes.filter(p => p.age < p.life);
  const map = b.map, S = map.smoke, W = map.w, old = b.smokeBox;
  if (old) for (let y = old[1]; y <= old[3]; y++) S.fill(0, y * W + old[0], y * W + old[2] + 1);
  let x0 = W, y0 = map.h, x1 = -1, y1 = -1;
  for (const p of b.smokes) {
    const u = p.age / p.life, r = p.r * (0.3 + 0.7 * Math.min(1, p.age / 5)) * (1 + 0.35 * u), d = p.density * (u < 0.55 ? 1 : Math.max(0, 1 - (u - 0.55) / 0.45)) * Math.min(1, 0.35 + p.age / 2);
    const ax = Math.max(0, Math.floor(p.x - r)), bx = Math.min(W - 1, Math.ceil(p.x + r)), ay = Math.max(0, Math.floor(p.y - r)), by = Math.min(map.h - 1, Math.ceil(p.y + r)), home = map.buildingAt(p.x, p.y);
    if (ax > bx || ay > by) continue;
    x0 = Math.min(x0, ax); x1 = Math.max(x1, bx); y0 = Math.min(y0, ay); y1 = Math.max(y1, by);
    for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) {
      const q = ((x + 0.5 - p.x) ** 2 + (y + 0.5 - p.y) ** 2) / (r * r); if (q >= 1) continue;
      const i = y * W + x; if (TILES[map.tiles[i]].solid && map.tiles[i] !== T.WRECK) continue;
      let v = d * (1 - q * q) * (0.7 + 0.6 * noise2(x * 0.35 + p.seed, y * 0.35 - p.age * 0.3, p.seed));
      if (map.building[i] !== home) v *= 0.3; // walls keep most of it out, or in
      if (v > 0.02) S[i] = Math.min(1, S[i] + v);
    }
  }
  b.smokeBox = x1 < 0 ? null : [x0, y0, x1, y1];
}

// ---- Choosing what to shoot at -------------------------------------------------------------------------------

function seenBy(b, side) {
  const out = [];
  for (const id of b.visible[side]) {
    const s = b.soldier(id);
    if (s) { if (!s.crew && onField(s)) out.push({ o: s, id, veh: false }); } else { const v = b.vehicle(id); if (v && crewed(v)) out.push({ o: v, id, veh: true }); }
  }
  return out;
}

const cands = [], worth = []; // scratch, used by one shooter after the other
function pickTarget(b, sh, sq, key, foes, current, minSight = 0.08) {
  const W = WEAPONS[key], launcher = isLauncher(key), cannon = W.kind === 'shell', o = sq.order, rear = (sq.def.role === 'mortar' || sq.def.drone) && o.type !== 'fire'; // these do not give themselves away for a long shot
  const reach = rear ? 50 : W.kind === 'bullet' ? W.range * 1.03 : W.range;
  const focus = o.type === 'fire' && !o.done ? o : null;
  cands.length = worth.length = 0;
  for (const f of foes) {
    const e = f.o, d = dist(sh.x, sh.y, e.x, e.y); if (d > reach || d < W.minRange) continue;
    let v = 60 / (d + 12);
    if (f.veh) {
      const arm = armourOf(b, e)[armourFacing(e, sh.x, sh.y)];
      if (launcher || cannon) v *= W.pen > arm * 0.85 ? 8 : W.pen > arm * 0.4 && (d < 75 || focus) ? 0.8 : 0;
      else v *= W.pen > arm * 0.85 ? 1.3 : arm <= 5 ? 0.45 : 0;
      if (e.type === 'truck') v *= 1.6; // without that he does not fight on tomorrow
    } else {
      if (key === 'atgm') continue; // too precious
      if (key === 'rpg') v *= sh.weapon && sh.weapon.ammo + sh.weapon.mag < 2 ? 0 : b.map.buildingAt(e.x, e.y) >= 0 || e.cover > 0.5 ? 0.6 : 0.15;
      if (e.targetId === sh.id) v *= 1.4;
      if (e.state === 'pinned') v *= 0.65; else if (e.state === 'broken') v *= 0.45;
      if ((key === 'sniper' || key === 'dmr') && (weaponValue(e.weapon.key) > 6 || b.squad(e.squadId).leaderId === e.id)) v *= 1.8;
    }
    if (v <= 0) continue;
    if (f.id === current) v *= 1.6; else if (f.on >= ENOUGH && d > 25) v *= 0.4; // six rifles are enough for one man, there are others
    if (focus && (f.id === current ? 16 : 13) > dist(e.x, e.y, focus.x, focus.y)) v *= 4;
    cands.push(f); worth.push(v);
  }
  // The best one first, and when a house stands before him the next, until there is one he really sees. A launcher looks no further than the third man: down there it would only find somebody to waste a rocket on.
  for (let n = 0; ; n++) {
    let k = -1, top = 0; for (let i = 0; i < worth.length; i++) if (worth[i] > top) { top = worth[i]; k = i; }
    if (k < 0) break; const f = cands[k]; worth[k] = 0; if (launcher && n > 2 && !f.veh) continue;
    const sight = losBetween(b.map, sh, f.o);
    if (sight > minSight && !stopBetween(b.map, sh, f.o)) return { e: f.o, veh: f.veh, id: f.id, sight, d: dist(sh.x, sh.y, f.o.x, f.o.y) };
  }
  return null;
}

// Friends close to where this would land?
export function friendsNear(b, side, x, y, r) {
  for (const s of b.soldiers) if (s.side === side && !s.crew && s.state !== 'dead' && s.state !== 'gone' && dist2(s.x, s.y, x, y) < r * r) return true;
  for (const v of b.vehicles) if (v.side === side && crewed(v) && dist2(v.x, v.y, x, y) < r * r) return true;
  return false;
}

// A round at armour goes off against its hull, on our side of it. Men further from there than this come to no harm, and that tank may do them some. Hulls, his own as well, keep the old distance.
function ownNear(b, v, e, blast) {
  const a = angleTo(e.x, e.y, v.x, v.y), x = e.x + Math.cos(a) * 2.5, y = e.y + Math.sin(a) * 2.5, r = blast + 1.5, R = blast + 4;
  return b.soldiers.some(s => s.side === v.side && !s.crew && s.state !== 'dead' && s.state !== 'gone' && dist2(s.x, s.y, x, y) < r * r) || b.vehicles.some(u => u.side === v.side && crewed(u) && dist2(u.x, u.y, e.x, e.y) < R * R);
}

// ---- Fire orders at armour ------------------------------------------------------------------------------------------

const PROOF = { tank: 90, vehicle: 15 };  // the thinnest armour such a report can stand for, unless somebody sees that it is a pickup
// The vehicle a fire order is about, if anybody on our side sees it now.
function hullInSight(b, sq, o) {
  let best = null, bd = 16;
  for (const id of b.visible[sq.side]) { const v = b.vehicle(id); if (!v || !crewed(v)) continue; const d = dist(v.x, v.y, o.x, o.y); if (d < bd) { bd = d; best = v; } }
  return best;
}
function harms(b, key, kind, v) {
  const W = WEAPONS[key], A = v && armourOf(b, v); if (W.kind === 'indirect') return true;
  return A ? (W.kind === 'bullet' && A.side <= 5) || W.pen > A.rear * 0.85 : W.pen > PROOF[kind] * 0.85;
}
// Told to fire at armour without anything that gets through it? A report of some vehicle may still turn out to be a pickup.
export function helpless(b, sq, o) {
  if (!o.hull || sq.def.drone) return false; const v = hullInSight(b, sq, o); if (!v && o.hull !== 'tank') return false;
  const car = sq.vehicleId && !sq.dismounted ? b.vehicle(sq.vehicleId) : null, guns = car ? car.weapons : menOf(b, sq).flatMap(s => [s.weapon, s.backup]).filter(Boolean);
  if (guns.some(w => !empty(w) && harms(b, w.key, o.hull, v))) return false;
  const what = o.hull === 'tank' ? 'a tank' : 'that vehicle', now = sq.order, goes = now !== o && !now.done && !sq.waiting && (now.type === 'move' || now.type === 'fast' || now.type === 'sneak'); // asked before they take the order: they go on with what they were doing
  const then = goes ? (car ? 'driving on' : 'going on') : car ? 'we stay where we are' : 'staying down';
  b.radio(sq, 'helpless', [`we have nothing that hurts ${what}, ${then}`, `our rounds only bounce off ${what}, ${then}`], 'warn', { x: o.x, y: o.y, every: o.by === 'ai' ? 90 : 3, force: o.by !== 'ai' });
  return true;
}

// Fire discipline for hiding and sneaking teams.
function holdsFire(b, sq, t, reach) {
  const o = sq.order.type, d = t.d; if (o !== 'ambush' && o !== 'sneak') return false;
  const crew = !!sq.vehicleId && !sq.dismounted, at = o === 'sneak' || crew ? sq.discoveredAt : sq.pressedAt; // a stray round is no reason to give the place away, and neither is somebody far off
  const found = b.time - at < 12 && at >= (sq.order.issuedAt || 0) && (o === 'sneak' || crew || d < ANSWER);
  if (o === 'sneak') return !(found || d < 14);
  if (sq.sprung) return false;
  const aimed = d < RAISED && t.e.targetId && sq.soldierIds.includes(t.e.targetId); // he has seen one of us: now or never
  if (!found && !aimed && d > reach) return true;
  sq.sprung = true;
  if (!found) for (const id of sq.soldierIds) b.soldier(id).lookAt = b.time; // one word, and everybody fires
  if (!found && b.time - (sq.order.lying ?? b.time) >= LYING) { sq.sprungAt = b.time; sq.prey = b.squads.filter(q => q.side !== sq.side && q.active && !(q.inContact && b.time - q.contactSince > ALERT)).map(q => q.id); }
  if (!found) b.radio(sq, 'ambush', ['they are close enough, opening fire', 'now, open fire', 'ambush is on'], 'contact', { x: sq.x, y: sq.y, force: true });
  else b.radio(sq, 'found', [...sq.soldierIds, sq.vehicleId].some(id => b.visible[other(sq.side)].has(id)) ? ['they have found us, opening fire', 'we are spotted, returning fire'] : ['shots are landing here, opening fire', 'under fire, shooting back'], 'warn', { x: sq.x, y: sq.y });
  return false;
}

// ---- Weapons in the hand ------------------------------------------------------------------------------------------

// Aims are kept as ids. Null when the target is no longer worth a bullet.
function resolveAim(b, aim) {
  if (!aim || !aim.id) return aim;
  const e = aim.veh ? b.vehicle(aim.id) : b.soldier(aim.id);
  return !e || (aim.veh ? !crewed(e) : !onField(e) || e.crew) ? null : { e, veh: aim.veh, sight: aim.sight, since: aim.since };
}
function tend(b, w, dt, xp, supp) {
  const W = WEAPONS[w.key]; if (w.cool > 0) w.cool = Math.max(0, w.cool - dt);
  if (w.reload > 0) {
    w.reload -= dt * (0.8 + 0.4 * xp) * (1 - supp / 220);
    if (w.reload <= 0) { w.reload = 0; const n = Math.min(W.mag - w.mag, w.ammo); w.mag += n; w.ammo -= n; }
  } else if (w.mag <= 0 && w.ammo > 0) { w.reload = W.reload; w.burst = 0; }
}
const empty = w => w.mag <= 0 && w.ammo <= 0;

// Trigger work. aim: { e, veh, sight } or { x, y }. Returns true when a round left the barrel.
function pull(b, sh, w, aim, dt, slow = 1) {
  const W = WEAPONS[w.key]; if (w.reload > 0 || w.mag <= 0) return false;
  if (w.burst <= 0) {
    if (w.cool > 0) return false;
    w.burst = Math.min(W.burst, w.mag); w.due = 1;
    if (W.kind === 'bullet') noteSound(b, { x: sh.x, y: sh.y, side: sh.side, radius: W.sound, weapon: w.key });
  } else w.due += W.rof * dt;
  let fired = false;
  while (w.due >= 1 && w.burst > 0 && w.mag > 0) {
    w.due -= 1; w.burst--; w.mag--; fired = true;
    if (W.kind === 'bullet') fireBullet(b, sh, w.key, aim);
    else if (W.kind === 'indirect') { const s = aim.scatter || 6; launch(b, sh, w.key, aim.x + b.rng.gauss(0, s), aim.y + b.rng.gauss(0, s)); }
    else fireShell(b, sh, w.key, aim);
    if (aim.e && !aim.veh && !onField(aim.e)) { w.burst = Math.min(w.burst, 1); break; }
  }
  if (w.mag <= 0) w.burst = 0;
  if (w.burst <= 0) {
    const d = dist(sh.x, sh.y, aim.e ? aim.e.x : aim.x, aim.e ? aim.e.y : aim.y);
    const base = W.burst > 1 ? PAUSE * (b.rng.range(0.5, 1.05) + d / 230) * (W.burst <= 4 ? W.burst / 3.5 : 1) : // short bursts, short pauses
      b.rng.range(0.9, 1.35) / W.rof;
    w.cool = base * (handy(W) ? 0.7 : 1) * (1.3 - 0.5 * sh.xp) * (1 + sh.suppression / 130) * slow * (springing(b, sh) ? VOLLEY : 1);
  }
  return fired;
}

function stepSoldier(b, s, sq, dt, foes) {
  const w = s.weapon, now = b.time, rng = b.rng; tend(b, w, dt, s.xp, s.suppression); if (s.backup) tend(b, s.backup, dt, s.xp, s.suppression);
  if (!canFight(s)) { s.targetId = null; return; }
  const type = sq.order.type, W = WEAPONS[w.key];
  // Finish the burst that is under way.
  const gun = w.burst > 0 && W.kind !== 'indirect' ? w : s.backup && s.backup.burst > 0 ? s.backup : null;
  if (gun) {
    const aim = resolveAim(b, s.aim); if (!aim) gun.burst = 0;
    else { if (pull(b, s, gun, aim, dt, aim.e ? pace(b, s, aim) : 1)) s.firingUntil = now + 0.35; return; }
  }
  if (now < s.lookAt) { if (s.targetId) aimAndFire(b, s, sq, dt); return; }
  s.lookAt = now + 0.3 + rng.next() * 0.2;

  // Which weapon for which target: launchers are for armour, the backup carbine is for everything else.
  const special = isLauncher(w.key) || W.kind === 'indirect';
  let use = w, t = null;
  if (foes.length) {
    if (!special || (isLauncher(w.key) && !empty(w))) t = pickTarget(b, s, sq, w.key, foes, s.targetId);
    if ((!t || empty(w)) && s.backup && !empty(s.backup)) { const alt = pickTarget(b, s, sq, s.backup.key, foes, s.targetId); if (alt) { t = alt; use = s.backup; } }
    else if (empty(w) && !s.backup) t = null;
  }
  if (t && holdsFire(b, sq, t, t.veh && use === w && isLauncher(w.key) ? AMBUSH_RANGE_AT : closeTeam(sq) ? AMBUSH_RANGE_CLOSE : AMBUSH_RANGE)) { s.facing = turnToward(s.facing, angleTo(s.x, s.y, t.e.x, t.e.y), 1.5); s.eyesOn = now + 3; t = null; s.targetId = null; s.aim = null; return; }
  if (t) {
    if (type !== 'fast' && type !== 'retreat') sq.contactUntil = Math.max(sq.contactUntil, now + 3);
    sq.firingAt = { x: t.e.x, y: t.e.y };
    if (t.id !== s.targetId) { // a new face: it takes a moment to react
      const off = Math.abs(angleDiff(s.facing, angleTo(s.x, s.y, t.e.x, t.e.y)));
      s.react = lerp(1.35, 0.35, s.xp) * (handy(WEAPONS[use.key]) ? 0.6 : 1) * (1 + s.suppression / 70) * (1 + off * 0.35) * slower(t.d) * rng.range(0.7, 1.3) + (use === w && isLauncher(w.key) ? 1.3 : 0) + (w.key === 'sniper' ? 0.7 : 0);
      if (now - sq.sprungAt < SURPRISE) s.react = rng.range(0.05, 0.35); // they have had him in their sights all along
      s.targetId = t.id; s.since = now + s.react;
    }
    s.aim = { id: t.id, veh: t.veh, sight: t.sight, since: s.since }; s.using = use === w ? 0 : 1; s.lastAim = { x: t.e.x, y: t.e.y, until: now + (w.key === 'gpmg' || w.key === 'lmg' ? 5 : 2.5) };
    if (s.frags > 0 && !t.veh && t.d < 27 && t.d > 6) throwFrag(b, s, sq, t.e.x, t.e.y, t.e.cover > 0.45 || b.map.buildingAt(t.e.x, t.e.y) >= 0 ? 0.5 : 0.14);
    aimAndFire(b, s, sq, dt);
    return;
  }
  s.targetId = null; s.aim = null;
  if (s.moving || s.state !== 'ok') return;
  if (shootDrone(b, s, use)) return;
  if (b.aircraft.length && type !== 'ambush' && type !== 'sneak' && shootUp(b, s, w)) return;
  // Nobody to be seen: suppress the ordered spot, or where they were a second ago.
  const o = sq.order; let at = null, slow = 1.5;
  if (type === 'fire' && !o.done && !sq.waiting && sq.delayUntil <= now && !sq.def.drone) at = o.hull ? null : o; // rifle fire on the place where a tank should be does nothing but give us away
  else if (type !== 'ambush' && type !== 'sneak') {
    if (s.lastAim && s.lastAim.until > now) {
      at = s.lastAim; slow = 1.2;
      const l = dist(s.x, s.y, at.x, at.y); if (s.frags > 0 && l < 22 && l > 6 && b.map.buildingAt(at.x, at.y) >= 0) throwFrag(b, s, sq, at.x, at.y, 0.25); // he ducked into a room
    }
    else if ((w.key === 'gpmg' || w.key === 'lmg') && sq.ammo > 0.35 && !sq.waiting) { at = lastKnown(b, s, sq); slow = 1.9; } // the map may be wrong, and so may the gunner
  }
  const arm = special && s.backup ? s.backup : w;
  if (!at || empty(arm)) return;
  const d = dist(s.x, s.y, at.x, at.y), aw = WEAPONS[arm.key];
  if (at === o && special && w.key === 'rpg' && !empty(w) && w.reload <= 0 && w.cool <= 0 && sq.rockets < 1 && d > W.minRange && d < W.range && b.map.buildingAt(o.x, o.y) >= 0 && canBear(b.map, s.x, s.y, o.x, o.y) && !friendsNear(b, s.side, o.x, o.y, 9)) {
    sq.rockets++; s.facing = angleTo(s.x, s.y, o.x, o.y); s.aim = { id: null, x: o.x, y: o.y, sight: 1 }; pull(b, s, w, s.aim, dt); s.firingUntil = now + 0.6; return;
  }
  if (d > aw.range * 1.25 || sq.ammo < 0.18 || !bears(b.map, s, at.x, at.y)) return;
  if (at === o && s.frags > 0 && d < 26 && d > 7 && b.map.buildingAt(o.x, o.y) >= 0) throwFrag(b, s, sq, o.x, o.y, 0.1);
  s.facing = turnToward(s.facing, angleTo(s.x, s.y, at.x, at.y), 1.5); sq.firingAt = { x: at.x, y: at.y };
  s.aim = { id: null, x: at.x + rng.gauss(0, 1.3), y: at.y + rng.gauss(0, 1.3), sight: 1 };
  if (pull(b, s, arm, s.aim, dt, slow)) s.firingUntil = now + 0.35;
}

// Machine guns keep a fresh report under fire even when nobody shows himself.
function lastKnown(b, s, sq) {
  let best = null, bd = 130;
  for (const c of b.sides[sq.side].contacts) {
    if (c.heard || c.confidence < 0.45 || b.time - c.lastSeen > 14 || c.error > 16 || c.kind === 'tank' || c.kind === 'vehicle') continue;
    const d = dist(s.x, s.y, c.x, c.y); if (d < bd && d > 10) { bd = d; best = c; }
  }
  return best && !friendsNear(b, s.side, best.x, best.y, 10) ? { x: best.x, y: best.y } : null;
}

// The pause between two bursts. Pinned men hardly put a head up to shoot. And somebody further off who lies flat, pinned himself or silent, is out of the fight
// for now: a burst now and then keeps him there. He used to be out of sight by then; now that they keep an eye on him, two teams would pin each other for ever.
const DOWN = 1.5;
const pace = (b, s, t) => (s.state === 'pinned' ? 3 : !t.veh && t.e.stance === 'prone' && !t.e.moving && (t.e.state === 'pinned' || t.e.firingUntil < b.time - 1.5) && dist(s.x, s.y, t.e.x, t.e.y) > 35 ? DOWN : 1);
function aimAndFire(b, s, sq, dt) {
  const t = resolveAim(b, s.aim); if (!t) { s.targetId = null; s.aim = null; return; }
  if (!t.e) return;
  const a = angleTo(s.x, s.y, t.e.x, t.e.y), d = dist(s.x, s.y, t.e.x, t.e.y), w = s.using && s.backup ? s.backup : s.weapon;
  if (!s.moving) s.facing = turnToward(s.facing, a, 6 * dt);
  if (s.react > 0) { s.react -= dt; return; }
  if (!s.moving && Math.abs(angleDiff(s.facing, a)) > 0.35) return;
  if (s.moving && (d > 18 || isLauncher(w.key))) return;     // shooting on the run is for close quarters
  if (isLauncher(w.key)) {
    const W = WEAPONS[w.key], arm = t.veh ? armourOf(b, t.e)[armourFacing(t.e, s.x, s.y)] : 0;
    if (friendsNear(b, s.side, t.e.x, t.e.y, W.blast + 2)) return;
    if (t.veh && W.pen < arm && b.rng.chance(0.96)) return;  // wait for a better angle, but not for ever
    if (s.suppression > 60) return;
  }
  if (pull(b, s, w, t, dt, pace(b, s, t))) { s.firingUntil = b.time + 0.35; s.lastAim = { x: t.e.x, y: t.e.y, until: b.time + 2.5 }; }
}

function throwFrag(b, s, sq, x, y, chance) {
  if (b.time < sq.nadeAt || s.moving || s.state !== 'ok' || s.suppression > 50 || !b.rng.chance(chance)) return;
  if (friendsNear(b, s.side, x, y, 7.5)) return;
  const stop = stopTo(b.map, s, x, y); if (stop && dist(stop.x, stop.y, x, y) > 0.5) return;
  s.frags--; sq.nadeAt = b.time + 4; s.weapon.cool = Math.max(s.weapon.cool, 1.4);
  const sd = 0.5 + dist(s.x, s.y, x, y) * 0.045 * (1.4 - s.xp); let tx = x + b.rng.gauss(0, sd), ty = y + b.rng.gauss(0, sd);
  const wall = stopTo(b.map, s, tx, ty); if (wall) { const a = angleTo(s.x, s.y, tx, ty); tx = wall.x - Math.cos(a) * 0.4; ty = wall.y - Math.sin(a) * 0.4; } // bounced off
  if (dist(s.x, s.y, tx, ty) < 6.5 || friendsNear(b, s.side, tx, ty, 5)) { tx = x; ty = y; } // back at our own feet? Then he throws with more care, at the spot he can see
  launch(b, s, 'frag', tx, ty);
  b.radio(sq, 'frag', ['grenade out', `putting a grenade into ${placeName(b, x, y)}`, 'frag going in'], 'info', { x, y, every: 30 });
}

function shootDrone(b, s, w) {
  if (WEAPONS[w.key].kind !== 'bullet' || empty(w) || w.reload > 0 || w.cool > 0) return false;
  for (const d of b.drones) {
    if (d.side === s.side || d.hp <= 0 || dist(s.x, s.y, d.x, d.y) > 42 || b.map.buildingAt(s.x, s.y) >= 0 || !b.rng.chance(0.25)) continue;
    const n = Math.min(3, w.mag); w.mag -= n; w.cool = b.rng.range(1.2, 2.4); s.firingUntil = b.time + 0.35; s.facing = angleTo(s.x, s.y, d.x, d.y);
    b.stats[s.side].shots += n; noteSound(b, { x: s.x, y: s.y, side: s.side, radius: WEAPONS[w.key].sound, weapon: w.key });
    b.emit({ t: 'shot', x: s.x, y: s.y, tx: d.x + b.rng.gauss(0, 1), ty: d.y + b.rng.gauss(0, 1), weapon: w.key, side: s.side, vis: shotVis(b, s) });
    if (b.rng.chance(0.045 + 0.05 * s.xp)) d.hp = 0;
    return true;
  }
  return false;
}

// ---- Vehicles ---------------------------------------------------------------------------------------------------

function stepVehicle(b, v, sq, dt, foes) {
  const crew = menOf(b, sq).filter(s => s.crew), now = b.time, D = sq.def.vehicle;
  if (!crewed(v)) return;
  if (!crew.length) { abandon(b, v, sq, v.lamedBy || sq.cause || { x: v.x + 1, y: v.y, weapon: null }); return; }
  if ((sq.broken && v.state === 'immobile') || (v.hp < Math.min(v.maxHp * 0.2, v.startHp * 0.7) && b.tick % 10 === 0 && b.rng.chance(0.1))) { abandon(b, v, sq, v.lamedBy || sq.cause || { x: v.x + 1, y: v.y, weapon: null }); return; }
  const gunner = crew[1] || crew[0], short = crew.length < 2 ? 0.6 : 1; // the driver cannot do everything
  const sh = { id: v.id, x: v.x + Math.cos(v.turret) * D.wid * 0.4, y: v.y + Math.sin(v.turret) * D.wid * 0.4, side: v.side, squadId: sq.id, xp: gunner.xp * short, suppression: gunner.suppression * 0.8, fatigue: 0, moving: Math.abs(v.speed) > 1.5, running: Math.abs(v.speed) > 6, stance: 'crouch', steady: true };
  for (const w of v.weapons) tend(b, w, dt, sh.xp, sh.suppression);
  if (v.evade && !v.evade.smoked) { // one screen for ourselves, the last one is kept for orders
    v.evade.smoked = true;
    if (v.smokes > 1) { v.smokes--; const a = angleTo(v.x, v.y, v.evade.x, v.evade.y); for (const k of [-0.5, 0, 0.5]) launch(b, sh, 'smokeg', v.x + Math.cos(a + k) * 13, v.y + Math.sin(a + k) * 13); }
  }
  if (!v.weapons.length) return; // a truck
  const o = sq.order, main = v.weapons[0], M = WEAPONS[main.key], coax = v.weapons[1];
  if (sq.def.airDefence && flakStep(b, v, sq, gunner, dt)) return; // the sky comes first
  if (b.aircraft.length && o.type !== 'ambush' && !(v.aim && v.aim.veh) && (shootUp(b, sh, main, v) || (coax && shootUp(b, sh, coax, v)))) return; // so does a helicopter overhead, unless there is armour about
  if (now >= v.lookAt) {
    v.lookAt = now + 0.45;
    let t = null;
    if (foes.length && !(o.type === 'retreat' && sq.broken && b.rng.chance(0.5))) {
      if (!empty(main)) t = pickTarget(b, sh, sq, main.key, foes, v.targetId);
      if (!t && coax && !empty(coax)) t = pickTarget(b, sh, sq, coax.key, foes, v.targetId);
    }
    if (t && holdsFire(b, sq, t, AMBUSH_RANGE_VEH)) t = null;
    if (t) {
      if (t.id !== v.targetId) { v.react = lerp(1.5, 0.5, sh.xp) * slower(t.d) * b.rng.range(0.8, 1.3); v.since = now + v.react; }
      v.targetId = t.id; v.aim = { id: t.id, veh: t.veh, sight: t.sight, since: v.since }; v.lastAim = { x: t.e.x, y: t.e.y, until: now + 3 }; sq.firingAt = { x: t.e.x, y: t.e.y }; sq.contactUntil = Math.max(sq.contactUntil, now + 3);
    } else {
      v.targetId = null; v.aim = null;
      if (o.type === 'fire' && !o.done && !sq.waiting && sq.delayUntil <= now && canBear(b.map, v.x, v.y, o.x, o.y) && !(o.hull && !harms(b, main.key, o.hull, null))) { v.aim = { id: null, x: o.x, y: o.y, sight: 1, hull: !!o.hull }; sq.firingAt = { x: o.x, y: o.y }; }
      else if (v.lastAim && v.lastAim.until > now && coax && canBear(b.map, v.x, v.y, v.lastAim.x, v.lastAim.y)) v.aim = { id: null, x: v.lastAim.x, y: v.lastAim.y, sight: 1, brief: true };
    }
  }
  const aim = resolveAim(b, v.aim); if (v.aim && !aim) { v.aim = null; v.targetId = null; }
  const look = aim ? (aim.e ? angleTo(v.x, v.y, aim.e.x, aim.e.y) : angleTo(v.x, v.y, aim.x, aim.y)) : sq.threat && sq.threat.real ? angleTo(v.x, v.y, sq.threat.x, sq.threat.y) : v.heading;
  v.turret = turnToward(v.turret, v.turret + angleDiff(v.turret, look), (main.key === 'tankgun' ? 0.85 : 1.6) * dt);
  if (!aim) return;
  if (v.react > 0) { v.react -= dt; return; }
  const off = Math.abs(angleDiff(v.turret, look)), tx = aim.e ? aim.e.x : aim.x, ty = aim.e ? aim.e.y : aim.y, d = dist(sh.x, sh.y, tx, ty);
  if (!aim.e) { sh.suppression = Math.max(sh.suppression, 15); }
  let fired = false;
  // The big gun: armour first, then men in cover or in a bunch. Never with our own people next to it.
  if (off < (main.key === 'tankgun' ? 0.05 : 0.12) && d <= M.range * 1.05 && !aim.brief) {
    const shell = M.kind === 'shell', arm = aim.veh ? armourOf(b, aim.e)[armourFacing(aim.e, v.x, v.y)] : 0;
    const armour = aim.veh && main.key === 'tankgun', ours = shell && !empty(main) && (armour ? ownNear(b, v, aim.e, M.blast) : friendsNear(b, v.side, tx, ty, M.blast + (main.key === 'tankgun' ? 4 : 1.5))); let ok = !empty(main) && !ours;
    if (ours && armour && d > 11 && M.pen >= arm * 0.6 && main.reload <= 0 && main.mag > 0 && main.cool <= 0) b.radio(sq, 'ownmen', ['holding fire, our own men are next to it', 'we cannot shoot, our own men are too close to it'], 'warn', { x: tx, y: ty, every: o.by === 'ai' ? 90 : 25, force: o.by !== 'ai' });
    if (ok && main.key === 'tankgun') {
      if (d < 8) ok = false;
      if (aim.e && !aim.veh) ok = main.ammo + main.mag > 6 && (aim.e.cover > 0.35 || b.map.buildingAt(tx, ty) >= 0 || b.rng.chance(0.02)) && !sh.running;
      else if (!aim.e) ok = main.ammo + main.mag > 10 && sq.shells < 4;
      else if (M.pen < arm * 0.6 && coax && b.rng.chance(0.9)) ok = false;
    }
    if (ok && pull(b, sh, main, aim, dt, aim.e ? 1 : 1.5)) { fired = true; if (!aim.e) sq.shells++; }
  }
  if (coax && !empty(coax) && !aim.hull && off < 0.15 && d <= WEAPONS[coax.key].range * 1.1 && (!aim.veh || armourOf(b, aim.e).side <= 5)) fired = pull(b, sh, coax, aim, dt, aim.e ? 1 : 1.6) || fired;
  if (fired) v.firingUntil = b.time + 0.35;
}

// ---- Jobs: breaching, smoke, fire missions, picking up the machine gun ------------------------------------------------

function stepJobs(b, sq, dt) {
  const men = menOf(b, sq); if (!men.length) return;
  const o = sq.order, now = b.time, v = men[0].crew ? b.vehicle(sq.vehicleId) : null;
  if (!v) {
    if (sq.dropped) pickUp(b, sq, men);
    if (b.tick % 20 === 0) shareAmmo(b, sq, men);
  }
  if (sq.broken || sq.waiting || sq.delayUntil > now || sq.refuseUntil > now || sq.needPlan || o.done) return;
  if (o.type === 'ambush' && sq.settled) { o.lying ??= now; if (!o.judged) { o.judged = true; judgeSpot(b, sq, men); } }
  if (sq.task) { if (sq.task.kind === 'breach') stepBreach(b, sq, men, dt); return; }
  if (o.contactId && (o.type === 'fire' || o.type === 'smoke')) { // follow what we believe, also when that is wrong
    const c = b.sides[sq.side].contacts.find(k => k.id === o.contactId); if (c && (o.type !== 'smoke')) { o.x = c.x; o.y = c.y; o.hull = c.kind === 'tank' || c.kind === 'vehicle' ? c.kind : null; }
    if (!v && o.type === 'fire' && !sq.pinned && now - sq.planAt > 4 + HUNT * Math.max(0, (o.hunts || 0) - 1) && lostLine(b, men, o)) { sq.needPlan = true; return; } // look for another spot. Every time a little later: who runs after a target that comes and goes shoots at nothing
  }
  if (o.type === 'smoke') { if (v) popSmoke(b, sq, v, o); else throwSmoke(b, sq, men, o); return; }
  if (o.type !== 'fire') return;
  const tube = men.find(s => s.weapon.key === 'mortar');
  if (tube) { fireMission(b, sq, tube, o, dt, 'mortar'); return; }
  if (sq.def.drone) { // for them it means "look there". With another order waiting they go on after a good look
    const d = b.drones.find(k => k.squadId === sq.id); if (d && o.lookedAt === undefined && dist(d.x, d.y, o.x, o.y) < 15) o.lookedAt = now;
    if (sq.queue.length && (sq.kit.left <= 0 || now - (o.lookedAt ?? now) > 30 || now - (o.startedAt || 0) > 60)) b.finishOrder(sq);
    return;
  }
  // Fire on a place ends when nobody has been seen there for a while.
  if (men.some(s => s.targetId) || (v && v.targetId)) o.lastSeen = now;
  const since = now - Math.max(o.lastSeen || 0, o.startedAt || 0);
  if (o.hull) { // no blind fire at armour: they wait until it shows itself
    if (b.tick % 5 === 0 && helpless(b, sq, o)) { b.finishOrder(sq); return; }
    sq.note = now - (o.lastSeen ?? -9) > 2 ? `Waiting for a clear shot at the ${o.hull}` : null;
    if (since > FIRE_ORDER_TIME) { b.radio(sq, 'cease', [`the ${o.hull} does not show itself, standing down`, `no shot at that ${o.hull}, we stop waiting for it`], 'info', { x: o.x, y: o.y }); b.finishOrder(sq); }
    return;
  }
  if (sq.noShot && since > 6) { const last = !sq.queue.length; b.finishOrder(sq); sq.gaveUp = last; return; } // the list says so until they get another order
  if (since > FIRE_ORDER_TIME) { b.radio(sq, 'cease', [`nothing more to see at ${placeName(b, o.x, o.y)}, holding fire`, 'ceasing fire to save ammunition'], 'info', { x: o.x, y: o.y }); b.finishOrder(sq); }
}

// An ambush needs a place to hide. The player hears it when there is none, while he can still choose another.
function judgeSpot(b, sq, men) {
  const map = b.map, a = sq.order.facing ?? sq.facing; if (sq.order.by === 'ai' || !sq.order.by) return;
  const open = men.filter(s => {
    if (s.crew || map.buildingAt(s.x, s.y) >= 0 || map.def(s.x, s.y).conceal >= 0.35) return false;
    const d = map.def(s.x + Math.cos(a) * 1.1, s.y + Math.sin(a) * 1.1); return !d.low && d.opacity < 0.2;
  }).length;
  if (open * 2 > men.length) b.radio(sq, 'openspot', ['they will see us here, there is nothing to hide behind', 'this is a poor place to lie in wait, we are out in the open'], 'warn', { every: 20, force: true });
}

function pickUp(b, sq, men) {
  const w = sq.dropped; if (b.time - w.at < 3.5) return;
  if (b.time - w.at > 60) { sq.dropped = null; return; }
  const who = men.filter(s => s.state === 'ok' && !s.moving && weaponValue(s.weapon.key) < weaponValue(w.weapon.key) && dist(s.x, s.y, w.x, w.y) < 16).sort((p, q) => dist2(p.x, p.y, w.x, w.y) - dist2(q.x, q.y, w.x, w.y))[0];
  if (!who) return;
  who.backup = isLauncher(w.weapon.key) || w.weapon.key === 'mortar' ? who.weapon : null; who.weapon = w.weapon; who.weapon.burst = 0; who.shells = w.shells; who.aim = null; who.targetId = null; sq.dropped = null;
  who.weapon.cool = 2; sq.hasAT = sq.hasAT || isLauncher(w.weapon.key);
  b.radio(sq, 'pickup', [`${who.name.split(' ')[0]} has the ${WEAPONS[w.weapon.key].name.toLowerCase()} now`, `we have the ${WEAPONS[w.weapon.key].name.toLowerCase()} back in action`], 'info', { x: who.x, y: who.y, force: true });
}

function shareAmmo(b, sq, men) {
  let have = 0, full = 0;
  for (const s of men) { const W = WEAPONS[s.weapon.key], k = 1 + weaponValue(s.weapon.key) * 0.25; have += k * (s.weapon.mag + s.weapon.ammo) / W.ammo; full += k; }
  sq.ammo = clamp(have / full, 0, 1);
  for (const s of men) {
    if (!empty(s.weapon)) continue;
    const giver = men.filter(m => m !== s && m.weapon.key === s.weapon.key && m.weapon.ammo > WEAPONS[m.weapon.key].mag * 2).sort((p, q) => q.weapon.ammo - p.weapon.ammo)[0];
    if (giver && dist(giver.x, giver.y, s.x, s.y) < 15) { const n = WEAPONS[s.weapon.key].mag; giver.weapon.ammo -= n; s.weapon.ammo += n; }
  }
  if (sq.ammo < 0.02) b.radio(sq, 'noammo', ['we are out of ammunition', 'nothing left to shoot with'], 'bad', { every: 90 });
  else if (sq.ammo < 0.25) {
    const t = b.squads.find(q => q.side === sq.side && q.active && q.stores && q.stores.left > 0 && q !== sq), d = t && Math.round(dist(sq.x, sq.y, t.x, t.y) / 10) * 10;
    b.radio(sq, 'lowammo', t ? [`running low on ammunition, the trucks are ${d > 20 ? `${d} metres ${compass(sq.x, sq.y, t.x, t.y)}` : 'right here'}`] : ['running low on ammunition', 'we need to make every round count now'], 'warn', { every: 300 });
  }
}
export function vehicleAmmo(v) { if (!v.weapons.length) return 1; let a = 0, n = 0; for (const w of v.weapons) { a += (w.mag + w.ammo) / WEAPONS[w.key].ammo; n++; } return clamp(a / n, 0, 1); }

function throwSmoke(b, sq, men, o) {
  const tube = men.find(s => s.shells && !empty(s.shells));
  if (tube) { fireMission(b, sq, tube, o, 0.1, 'smokeshell'); return; }
  if (smokeGrows(b, sq, o)) return;
  const have = men.filter(s => s.smokes > 0), able = have.filter(s => s.state === 'ok'), ready = able.filter(s => dist(s.x, s.y, o.x, o.y) <= 35).sort((p, q) => dist2(p.x, p.y, o.x, o.y) - dist2(q.x, q.y, o.x, o.y));
  if (!have.length) { b.radio(sq, 'nosmoke', ['we have no smoke left', 'no smoke here'], 'warn', { every: 8, force: true }); b.finishOrder(sq); return; }
  if (!ready.length) {
    if (able.length < have.length && (!able.length || have.some(s => dist(s.x, s.y, o.x, o.y) <= 35))) { // it is not the distance: whoever could throw it has his head down
      const why = describeCause(b, sq, 'fire'); sq.note = 'Smoke as soon as we can';
      b.radio(sq, 'smokewait', [`we cannot throw it yet, ${why}`, `smoke as soon as we can, ${why}`], 'warn', { every: 20, force: true });
    } else if (!men.some(s => s.path) && b.time - (o.startedAt || 0) > 4) { b.radio(sq, 'farsmoke', [`we cannot throw as far as ${placeName(b, o.x, o.y)}`], 'warn', { x: o.x, y: o.y, every: 8, force: true }); b.finishOrder(sq); }
    return;
  }
  const a = angleTo(sq.x, sq.y, o.x, o.y) + Math.PI / 2;
  ready.slice(0, 2).forEach((s, i) => { // two together make a screen instead of a dot
    const k = ready.length > 1 ? (i ? 3 : -3) : 0; s.smokes--; s.path = null; s.weapon.cool = 1.5; s.facing = angleTo(s.x, s.y, o.x, o.y);
    launch(b, s, 'smokeg', o.x + Math.cos(a) * k + b.rng.gauss(0, 0.8), o.y + Math.sin(a) * k + b.rng.gauss(0, 0.8));
  });
  b.radio(sq, 'smoke', [`smoke out, at ${placeName(b, o.x, o.y)}`, 'smoke going out'], 'info', { x: o.x, y: o.y, every: 10 });
  smokeOut(b, sq, o, dist(ready[0].x, ready[0].y, o.x, o.y));
}
// Nobody steps out before there is something to hide behind: the order ends when the cloud stands. Who only has to get down goes on at once.
const SMOKE_GROWS = 4, CROSSING = new Set(['move', 'fast', 'sneak']);
function smokeOut(b, sq, o, d) {
  if (sq.queue.length && !CROSSING.has(sq.queue[0].type)) { b.finishOrder(sq); return; }
  o.clearAt = b.time + d / WEAPONS.smokeg.speed + SMOKE_GROWS; smokeGrows(b, sq, o);
}
function smokeGrows(b, sq, o) {
  if (!o.clearAt) return false;
  if (b.time >= o.clearAt || (sq.queue.length && !CROSSING.has(sq.queue[0].type))) b.finishOrder(sq); else sq.note = 'Waiting for the smoke';
  return true;
}
const REACH = 57; // metres the launchers of a vehicle throw, and the couple he may stop short
function popSmoke(b, sq, v, o) {
  if (smokeGrows(b, sq, o)) return;
  if (v.smokes <= 0) { v.path = null; b.radio(sq, 'nosmoke', ['smoke launchers are empty'], 'warn', { every: 8, force: true }); b.finishOrder(sq); return; }
  if (v.path || v.unstick || v.give) return;
  if (dist(v.x, v.y, o.x, o.y) > REACH) { if (!(sq.said.noway >= (o.startedAt || 0))) b.radio(sq, 'farsmoke', [`we cannot get close enough to put smoke on ${placeName(b, o.x, o.y)}, we are staying here`, `${placeName(b, o.x, o.y)} is out of reach for our smoke, and we cannot get any closer`], 'warn', { x: o.x, y: o.y, ...(o.by === 'ai' ? { every: 90 } : { every: 8, force: true }) }); b.finishOrder(sq); return; } // rather none than in the wrong place
  v.smokes--; const d = Math.min(REACH, dist(v.x, v.y, o.x, o.y)), a = angleTo(v.x, v.y, o.x, o.y);
  for (const k of [-0.16, 0, 0.16]) launch(b, { id: v.id, x: v.x, y: v.y, side: v.side, squadId: sq.id }, 'smokeg', v.x + Math.cos(a + k) * d, v.y + Math.sin(a + k) * d);
  b.radio(sq, 'smoke', ['smoke launched', `smoke on ${placeName(b, o.x, o.y)}`], 'info', { x: o.x, y: o.y, every: 10 }); smokeOut(b, sq, o, d);
}

// Indirect fire on a reported position. If the report is wrong, so are the shells.
function fireMission(b, sq, s, o, dt, key) {
  const smoke = key === 'smokeshell', w = smoke ? s.shells : s.weapon, W = WEAPONS[key], d = dist(s.x, s.y, o.x, o.y), now = b.time;
  if (smoke) tend(b, w, dt, s.xp, s.suppression);
  const place = placeName(b, o.x, o.y);
  if (empty(w)) { b.radio(sq, 'dry', [smoke ? 'no smoke rounds left' : 'the mortar is out of rounds'], 'warn', { every: 20, force: true }); b.finishOrder(sq); return; }
  if (d < W.minRange) { b.radio(sq, 'tooclose', [`${place} is too close for the mortar`], 'warn', { x: o.x, y: o.y, force: true, every: 8 }); b.finishOrder(sq); return; }
  if (s.moving || s.state !== 'ok' || now - Math.max(o.startedAt || 0, sq.planAt) < 2.5 - s.xp) return; // laying the tube
  if (!o.rounds) {
    o.rounds = 0;
    if (!smoke && friendsNear(b, sq.side, o.x, o.y, 16)) b.radio(sq, 'danger', [`our own people are close to ${place}, firing anyway`], 'warn', { x: o.x, y: o.y, force: true });
    else b.radio(sq, 'mission', [`firing on ${place}`, `rounds on the way to ${place}`, `opening up on ${place}`], 'info', { x: o.x, y: o.y, every: 12 });
  }
  // With somebody watching the impacts, every volley lands closer.
  const watched = b.sides[sq.side].contacts.some(c => c.visible && dist(c.x, c.y, o.x, o.y) < 25), volley = Math.floor(o.rounds / W.burst);
  const scatter = (3.2 + d * 0.022) * (1.35 - 0.6 * s.xp) * (watched ? [1.25, 0.8, 0.6][Math.min(2, volley)] : 1.25);
  if (w.burst > 0 || (w.cool <= 0 && w.reload <= 0)) {
    s.facing = angleTo(s.x, s.y, o.x, o.y); s.stance = 'crouch';
    if (pull(b, s, w, { e: null, x: o.x, y: o.y, scatter }, dt)) { o.rounds++; s.firingUntil = now + 0.4; sq.firingAt = { x: o.x, y: o.y }; }
  }
  if (o.rounds >= (smoke ? 3 : MISSION_ROUNDS)) { if (!smoke) b.radio(sq, 'complete', ['fire mission complete', `rounds complete on ${place}`], 'info', { x: o.x, y: o.y }); b.finishOrder(sq); }
}

function stepBreach(b, sq, men, dt) {
  const t = sq.task, map = b.map; let p = b.soldier(t.planterId);
  if (map.walkable(t.x, t.y) && t.phase !== 'enter') { enterBreach(b, sq, t); return; } // somebody else opened it
  if (t.phase === 'approach') {
    if (!onField(p) || p.charges <= 0) { // next man
      const able = men.filter(s => s.charges > 0); p = able.find(s => s.state === 'ok');
      if (!p && able.length) return; // they lie pinned: the order stands until one of them can move again
      if (!p) { b.radio(sq, 'nocharge', ['we cannot blow that wall any more, nobody has a charge left'], 'warn', { x: t.x, y: t.y, every: 3, force: true }); sq.task = null; b.finishOrder(sq); return; }
      t.planterId = p.id; sq.needPlan = true; return;
    }
    const d = dist(p.x, p.y, t.px, t.py);
    if (d < 0.9) { p.path = null; t.phase = 'plant'; t.t = 2.6 - p.xp; p.stance = 'crouch'; b.radio(sq, 'breach', [`setting the charge at ${placeName(b, t.x, t.y)}`, 'charge going on the wall'], 'info', { x: t.x, y: t.y, force: true }); }
    else if (!p.path && p.state === 'ok') { t.t += dt; if (t.t > 2) { t.t = 0; sq.needPlan = true; } }
  } else if (t.phase === 'plant') {
    if (!canFight(p)) { t.phase = 'approach'; return; }
    p.facing = Math.atan2(t.ny, t.nx); if (p.state !== 'ok') return;
    t.t -= dt; if (t.t > 0) return;
    p.charges--; t.phase = 'clear'; t.t = 0; t.fuse = 7; p.path = [t.back]; p.pi = 0; p.dash = true; p.goal = { x: t.back.x, y: t.back.y };
  } else if (t.phase === 'clear') {
    t.t += dt;
    const safe = men.every(s => dist(s.x, s.y, t.px, t.py) > 6.2);
    if ((safe && t.t > 1) || t.t > t.fuse) {
      b.radio(sq, 'boom', [`breaching ${placeName(b, t.x, t.y)} now`, 'fire in the hole'], 'contact', { x: t.x, y: t.y, force: true });
      const W = WEAPONS.charge; noteSound(b, { x: t.x, y: t.y, side: sq.side, radius: W.sound, weapon: 'charge' });
      // The charge pushes into the building, so most of the blast lands behind the wall.
      map.damage(t.x, t.y, 9999); map.set(t.x, t.y, T.BREACH);
      explode(b, { x: t.x + t.nx * 0.35, y: t.y + t.ny * 0.35, r: W.blast, dmg: W.dmg, pen: W.pen, supp: W.supp, kind: 'charge', side: sq.side, shooterId: t.planterId, squadId: sq.id, weapon: 'charge' });
      enterBreach(b, sq, t);
    }
  }
}
function enterBreach(b, sq, t) {
  sq.task = null; const o = sq.order;
  if (!t.enter) { b.finishOrder(sq); return; }
  const at = nearestOpen(b.map, t.x + t.nx * 3, t.y + t.ny * 3, 'inf', 4) || { x: t.x + t.nx * 2, y: t.y + t.ny * 2 };
  o.type = 'move'; o.x = at.x; o.y = at.y; o.facing = Math.atan2(t.ny, t.nx); sq.needPlan = true;
}

// ---- The step ------------------------------------------------------------------------------------------------------------

export function stepCombat(b, dt) {
  const foes = { blue: seenBy(b, 'blue'), red: seenBy(b, 'red') };
  const aimed = {}; for (const s of b.soldiers) if (s.targetId && !s.crew) aimed[s.targetId] = (aimed[s.targetId] || 0) + 1;
  for (const side in foes) for (const f of foes[side]) f.on = f.veh ? 0 : aimed[f.id] || 0;
  for (const r of b.runDown) { const s = b.soldier(r.id), v = b.vehicle(r.by); if (onField(s)) hurt(b, s, 150, { x: v.x, y: v.y, weapon: 'vehicle', squadId: v.squadId, shooterId: v.id, side: v.side }); }
  b.runDown.length = 0;
  for (let i = 0; i < b.squads.length; i++) { // squads take turns in going first
    const sq = b.squads[(i + b.tick) % b.squads.length]; if (!sq.active) continue;
    const v = sq.vehicleId && !sq.dismounted ? b.vehicle(sq.vehicleId) : null;
    if (v && crewed(v)) { stepVehicle(b, v, sq, dt, foes[sq.side]); if (b.tick % 20 === 0) sq.ammo = sq.stores ? sq.stores.left / sq.stores.max : vehicleAmmo(v); }
    for (const id of sq.soldierIds) { const s = b.soldier(id); if (!s.crew && onField(s)) stepSoldier(b, s, sq, dt, foes[sq.side]); }
    stepJobs(b, sq, dt);
  }
}
