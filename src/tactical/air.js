// Everything in the air: attack helicopters, jets, and what brings them down.
//
// A helicopter is a real thing over the battlefield: it comes in from its own side of the map, circles over the spot it was sent to
// and shoots at what its side can see. It has to survive that. Air defence vehicles, heavy machine guns and, a little, every machine
// gun shoot back. Badly hit it breaks off, and one that is shot down is lost for the campaign, with its crews.
// A jet only passes over. It drops its bomb at the end of that, or it does not.
import { explode, addSmoke, bulletEvent, blockedShot, fireAt, launchRocket } from './combat.js';
import { crewed, menOf, EDGE_ANGLE } from './movement.js';
import { losBetween, STOREY, EYE } from './height.js';
import { noteSound } from './intel.js';
import { onField, placeName } from './morale.js';
import { other, SIDES } from '../core/constants.js';
import { clamp, dist, angleTo, angleDiff, turnToward } from '../core/math.js';
import { WEAPONS } from '../data/weapons.js';

const HELI_HP = 100, HELI_Z = 24, HELI_SPEED = 32, ORBIT = 30, TURNING = 15;   // metres and metres a second. ORBIT: how wide it circles
export const ON_STATION = 22;                                                  // seconds over the target
const HUNTS = 50;                                                              // metres round the spot it was sent to
const LIMP = 48;                                                               // hit points under which it breaks off and goes home
const REFUEL = 30;                                                             // seconds on the ground before it can come back, see also TUBES in tubes.js
const CANNON_REST = [0.9, 1.7], ROCKET_REST = [2.6, 4.2], ROCKETS = 8;         // seconds between two bursts, between two pairs of rockets, and what it carries
const JET_SPEED = 95, JET_Z = 70, JET_LEAD = 4;                                // the jet comes in sight this many seconds before the bomb
const MARGIN = 40;                                                             // metres outside the map where aircraft appear and disappear
const FALLS = 2.6;                                                             // seconds from the hit to the ground
// Air defence. The chances are for one vehicle that is alive, has a crew with its heads up and ammunition.
const JET_KILL = 0.6, DRONE_BURST = 0.1, HELI_BURST = 0.56, FLAK_HARM = [22, 44], SKY_REST = [1, 1.8], DUCKED = 42;
const NEXT_DOOR = 0.25;                                                        // what the air defence of a neighbouring sector manages: a jet, a drone or a helicopter in four
// Other weapons against a helicopter: chance for one burst to hit, and what it costs. Everything else only makes noise.
const SKY_GUNS = { hmg: [0.36, 8, 16], autocannon: [0.2, 9, 18], gpmg: [0.24, 3, 7], lmg: [0.12, 1, 4] }, SKY_RANGE = 130;
const KNOWN_FOR = 150;                                                         // seconds a side remembers that somebody shot at its aircraft

const aloft = a => a.state === 'in' || a.state === 'on' || a.state === 'out';
const over = (b, a) => b.map.inside(a.x, a.y);
// Somebody at a height, in the form the shooting and the seeing understand.
const floorOf = z => (z - EYE) / STOREY;
const say = (b, a, what) => b.emit({ t: 'air', what, id: a.id, side: a.side, kind: a.kind, x: a.x, y: a.y, z: a.z, vis: true });

// ---- Who is there, and who may fly ------------------------------------------------------------------------------

// Seconds until these helicopters can be called again, 0 for now, Infinity when they never can: shot down, or too badly hit. They come back with whatever damage they have.
export function helicopterWaits(b, side, t) {
  const S = b.sides[side]; if (S.airLost.includes(t.id) || (S.air[t.id] && S.air[t.id].hp < LIMP)) return Infinity;
  const up = b.aircraft.some(a => a.squadId === t.id) || S.pendingSupport.some(p => p.kind === 'gunship' && p.squadId === t.id);
  return Math.max(up ? 1 : 0, t.readyAt - b.time, ((S.air[t.id] || {}).back || 0) - b.time);
}

// Working air defence: a crew inside, not hiding from fire, and something to shoot with.
export function flakWorks(b, v) {
  const sq = b.squad(v.squadId); if (!sq || !sq.def.airDefence || !crewed(v) || sq.broken) return false;
  const crew = menOf(b, sq).filter(s => s.crew), gunner = crew[1] || crew[0], w = v.weapons[0];
  return !!gunner && gunner.suppression < DUCKED && w.mag > 0 && w.reload <= 0;
}
const flakOf = (b, side) => b.vehicles.filter(v => v.side === side && b.squad(v.squadId).def.airDefence && crewed(v)); // whatever is left of it
const nextDoor = (b, side) => ((b.sides[side].fire && b.sides[side].fire.airDefence) || 0) > 0;
// What a side knows about the air defence of the other: a vehicle on its map, or tracers around its own aircraft a moment ago.
export function airThreat(b, side) {
  const S = b.sides[side]; if (S.contacts.some(c => c.airDefence && c.confidence > 0.2)) return 'Their air defence is still working';
  return b.time - S.flakAt > KNOWN_FOR ? null : S.flakBy ? 'Their air defence is still working' : 'Air defence next door can reach us here';
}
function warned(b, side, vehicle) { // tracers going up are seen by everybody
  const S = b.sides[side]; S.flakAt = b.time; S.flakBy = vehicle ? vehicle.squadId : null; if (vehicle) b.flakSeen[vehicle.squadId] = b.time; // see maintain() in intel.js
}

// ---- Coming in -----------------------------------------------------------------------------------------------------

function entry(b, side, tx, ty) { // from its own side of the map, straight at the target
  const e = b.sides[side].edge, m = b.map;
  return e === 'west' ? { x: -MARGIN, y: ty + (m.h / 2 - ty) * 0.4 } : e === 'east' ? { x: m.w + MARGIN, y: ty + (m.h / 2 - ty) * 0.4 } : e === 'north' ? { x: tx + (m.w / 2 - tx) * 0.4, y: -MARGIN } : { x: tx + (m.w / 2 - tx) * 0.4, y: m.h + MARGIN };
}
function appear(b, side, kind, p, o) {
  const at = o.from || entry(b, side, p.x, p.y), a = {
    id: `a${b.nextId++}`, side, kind, x: at.x, y: at.y, z: o.z, heading: angleTo(at.x, at.y, p.x, p.y), speed: o.speed, hp: o.hp, maxHp: HELI_HP, state: 'in', tx: p.x, ty: p.y, until: b.time + 60, squadId: null, firingUntil: -9,
    xp: 0.6, spin: b.rng.chance(0.5) ? 1 : -1, cannonAt: 0, rocketAt: 0, rockets: ROCKETS, targetId: null, kills: 0, met: [], fallAt: 0, ...o.more,
  };
  b.aircraft.push(a); say(b, a, 'in'); return a;
}
const lead = (b, side, p) => { const at = entry(b, side, p.x, p.y); return Math.max(0, dist(at.x, at.y, p.x, p.y) - ORBIT) / HELI_SPEED; };
// Called every step while a helicopter or a jet has been asked for. True as long as the call stands, false once the helicopter is there, null when it cannot come.
export function inbound(b, side, p) {
  if (p.kind === 'gunship') {
    if (p.eta > lead(b, side, p)) return true;
    const S = b.sides[side], g = S.tubes.find(k => k.id === p.squadId); if (!g) return null; // its base was lost in the meantime
    appear(b, side, 'gunship', p, { z: HELI_Z + 6, speed: HELI_SPEED, hp: (S.air[g.id] || { hp: HELI_HP }).hp, more: { squadId: g.id, xp: g.skill || 0.6 } });
    const from = b.sides[side].edge, place = placeName(b, p.x, p.y);
    b.net(side, 'heli', [`helicopters coming in from the ${from}, heading for ${place}`], 'good', p, 0);
    b.net(other(side), 'foeheli', [`enemy helicopter, coming in from the ${from}`, `helicopter from the ${from}, get under cover`], 'bad', null, 0);
    return false;
  }
  if (p.jet || p.eta > JET_LEAD) return true;
  const e = entry(b, side, p.x, p.y), a = angleTo(e.x, e.y, p.x, p.y), d = JET_SPEED * p.eta, from = { x: p.x - Math.cos(a) * d, y: p.y - Math.sin(a) * d };
  p.jet = appear(b, side, 'jet', p, { from, z: JET_Z, speed: JET_SPEED, hp: 1 }).id; return true;
}

// ---- Each step -----------------------------------------------------------------------------------------------------

export function stepAir(b, dt) {
  if (b.aircraft.length) {
    for (const a of b.aircraft) { if (a.state === 'falling') fall(b, a, dt); else if (a.kind === 'jet') flyJet(b, a, dt); else flyHelicopter(b, a, dt); }
    if (b.aircraft.some(a => a.gone)) b.aircraft = b.aircraft.filter(a => !a.gone);
  }
  if (b.drones.length && b.tick % 10 === 0) for (const side of SIDES) if (!flakOf(b, side).length && nextDoor(b, side)) for (const d of b.drones) if (d.side !== side && d.hp > 0 && b.rng.chance(NEXT_DOOR / 25)) { d.hp = 0; warned(b, d.side, null); }
}
function leave(b, a) {
  a.gone = true; say(b, a, 'out'); if (!a.squadId) return;
  b.sides[a.side].air[a.squadId] = { hp: Math.min(HELI_HP, a.hp + 8), back: b.time + REFUEL };
}
const outside = (b, a) => a.x < -MARGIN || a.y < -MARGIN || a.x > b.map.w + MARGIN || a.y > b.map.h + MARGIN;

function flyJet(b, a, dt) {
  a.x += Math.cos(a.heading) * a.speed * dt; a.y += Math.sin(a.heading) * a.speed * dt; a.z = JET_Z;
  if (a.state === 'in' && dist(a.x, a.y, a.tx, a.ty) < a.speed * dt * 1.5) a.state = 'out'; // over it: the bomb is gone
  if (outside(b, a) && a.state === 'out') { leave(b, a); return; }
  if (a.state !== 'in' || !over(b, a)) return;
  // Every air defence vehicle gets one good chance at it, the neighbours one poor one.
  const foe = other(a.side);
  for (const v of flakOf(b, foe)) {
    if (a.met.includes(v.id) || dist(v.x, v.y, a.x, a.y) > b.squad(v.squadId).def.airDefence || !flakWorks(b, v)) continue;
    a.met.push(v.id); skyBurst(b, v, a); if (b.rng.chance(JET_KILL)) { shootDown(b, a, v); return; }
  }
  if (!a.met.length && !flakOf(b, foe).length && nextDoor(b, foe) && !a.met.includes('far')) { a.met.push('far'); warned(b, a.side, null); if (b.rng.chance(NEXT_DOOR)) shootDown(b, a, null); }
}

function flyHelicopter(b, a, dt) {
  const d = dist(a.x, a.y, a.tx, a.ty), now = b.time;
  if (a.hp < LIMP && a.state !== 'out') { // enough: smoking, and out of here
    a.state = 'out'; b.net(a.side, 'helihit', ['the helicopter is badly hit and breaks off', 'helicopter is hit, it is going home'], 'bad', null, 0); b.net(other(a.side), 'helioff', ['their helicopter is hit, it is turning away', 'we have driven the helicopter off'], 'good', null, 0);
  }
  if (a.state === 'in') {
    a.x += Math.cos(a.heading) * a.speed * dt; a.y += Math.sin(a.heading) * a.speed * dt; a.heading = turnToward(a.heading, angleTo(a.x, a.y, a.tx, a.ty), dt);
    if (d <= ORBIT + 1) {
      a.state = 'on'; a.until = now + ON_STATION; a.angle = angleTo(a.tx, a.ty, a.x, a.y); a.cannonAt = now + b.rng.range(0.6, 1.4); a.rocketAt = now + b.rng.range(1.8, 3.4); // first a look at what is down there
      b._scatter({ x: a.tx, y: a.ty }, HUNTS, a.until, true, 'Taking cover from the helicopter', other(a.side)); // out of the street, whoever still can
      if (!flakOf(b, other(a.side)).length && nextDoor(b, other(a.side)) && b.rng.chance(NEXT_DOOR)) a.missileAt = now + b.rng.range(3, ON_STATION - 2);
    }
  } else if (a.state === 'on') {
    a.speed += clamp(TURNING - a.speed, -9 * dt, 9 * dt); a.angle += a.spin * a.speed / ORBIT * dt;
    a.x = a.tx + Math.cos(a.angle) * Math.min(ORBIT, d + 6 * dt); a.y = a.ty + Math.sin(a.angle) * Math.min(ORBIT, d + 6 * dt);
    const e = a.targetId && (b.soldier(a.targetId) || b.vehicle(a.targetId)); // nose on whatever it is shooting at, or else along the circle
    a.heading = turnToward(a.heading, e ? angleTo(a.x, a.y, e.x, e.y) : a.angle + a.spin * (Math.PI / 2 + 0.5), 2.2 * dt);
    if (a.missileAt && now >= a.missileAt) { a.missileAt = 0; warned(b, a.side, null); hitAircraft(b, a, HELI_HP, null); return; }
    if (now >= a.until) a.state = 'out'; else hunt(b, a, dt);
  } else {
    const home = EDGE_ANGLE[b.sides[a.side].edge] + Math.PI; a.targetId = null; a.speed = Math.min(HELI_SPEED * (a.hp < LIMP ? 0.8 : 1), a.speed + 8 * dt); a.heading = turnToward(a.heading, home, 1.4 * dt);
    a.x += Math.cos(a.heading) * a.speed * dt; a.y += Math.sin(a.heading) * a.speed * dt; if (outside(b, a)) { leave(b, a); return; }
  }
  const low = a.state === 'on' ? HELI_Z : HELI_Z + 6; a.z += clamp(low - a.z, -3 * dt, 3 * dt);
}

// What it shoots at: anything of theirs near its spot that our side sees at this moment, air defence first, then armour, then men, best a bunch of them.
function hunt(b, a, dt) {
  const now = b.time, sh = { id: a.id, x: a.x, y: a.y, up: floorOf(a.z), side: a.side, squadId: null, xp: a.xp, suppression: clamp((HELI_HP - a.hp) * 0.6, 0, 60), fatigue: 0, moving: false, running: false, stance: 'crouch', steady: true, air: true };
  const cur = a.targetId ? b.soldier(a.targetId) || b.vehicle(a.targetId) : null, good = e => e && (e.maxHp ? crewed(e) : onField(e) && !e.crew);
  if (!good(cur)) { a.targetId = null; a.burst = 0; }
  if (now >= (a.lookAt || 0) && !(a.burst > 0)) {
    a.lookAt = now + 0.5; let best = null, bs = 0; const seen = [];
    for (const id of b.visible[a.side]) {
      const s = b.soldier(id), e = s || b.vehicle(id); if (!good(e) || dist(e.x, e.y, a.tx, a.ty) > HUNTS) continue; seen.push({ e, id, veh: !s });
    }
    for (const f of seen) {
      const def = f.veh && b.squad(f.e.squadId).def; let v = f.veh ? (def.airDefence ? 14 : def.stores ? 10 : 8) : 1 + 0.35 * seen.filter(k => !k.veh && dist(k.e.x, k.e.y, f.e.x, f.e.y) < 6).length;
      if (f.id === a.targetId) v *= 1.5; v /= 1 + dist(a.x, a.y, f.e.x, f.e.y) / 90; if (v <= bs) continue;
      const sight = losBetween(b.map, sh, f.e); if (sight > 0.1 && !blockedShot(b, sh, f.e)) { bs = v; best = { ...f, sight }; }
    }
    if (best && best.id !== a.targetId) a.cannonAt = Math.max(a.cannonAt, now + b.rng.range(0.5, 1));
    a.targetId = best ? best.id : null; a.sight = best ? best.sight : 0; a.veh = !!best && best.veh;
  }
  const e = a.targetId && (b.soldier(a.targetId) || b.vehicle(a.targetId)); if (!e) return;
  if (Math.abs(angleDiff(a.heading, angleTo(a.x, a.y, e.x, e.y))) > 1.2) return; // the gun turns under the nose, not backwards
  const near = r => b.soldiers.some(s => s.side === a.side && !s.crew && onField(s) && dist(s.x, s.y, e.x, e.y) < r) || b.vehicles.some(v => v.side === a.side && crewed(v) && dist(v.x, v.y, e.x, e.y) < r);
  const bunch = a.veh || b.soldiers.filter(s => s.side !== a.side && !s.crew && onField(s) && dist(s.x, s.y, e.x, e.y) < 5).length >= 3;
  if (a.rockets > 0 && now >= a.rocketAt && bunch && dist(a.x, a.y, e.x, e.y) > WEAPONS.heli_rocket.minRange && !near(11)) {
    a.rocketAt = now + b.rng.range(...ROCKET_REST); for (let k = 0; k < Math.min(2, a.rockets); k++) launchRocket(b, sh, 'heli_rocket', { e, veh: a.veh, sight: a.sight }, a.z); a.rockets -= 2; a.firingUntil = now + 0.5;
  }
  if (a.burst > 0) {
    a.due += WEAPONS.heli_cannon.rof * dt; while (a.due >= 1 && a.burst > 0) { a.due--; a.burst--; fireAt(b, sh, 'heli_cannon', { e, veh: a.veh, sight: a.sight }); } a.firingUntil = now + 0.3;
    if (a.burst <= 0) a.cannonAt = now + b.rng.range(...CANNON_REST);
  } else if (now >= a.cannonAt && !near(6)) { a.burst = WEAPONS.heli_cannon.burst; a.due = 1; }
}

// ---- Shooting at it ---------------------------------------------------------------------------------------------------

export function hitAircraft(b, a, harm, by) {
  if (!aloft(a)) return; a.hp -= harm; say(b, a, 'hit'); if (a.hp <= 0) shootDown(b, a, by);
}
function shootDown(b, a, by) {
  a.state = 'falling'; a.hp = 0; a.fallAt = b.time + (a.kind === 'jet' ? 2 : FALLS); a.targetId = null; a.drop = a.z / (a.kind === 'jet' ? 2 : FALLS); say(b, a, 'down');
  const S = b.sides[a.side], foe = other(a.side), sq = by && b.squad(by.squadId);
  if (a.kind === 'jet') { b.strikes = b.strikes.filter(s => s.jet !== a.id); S.pendingSupport = S.pendingSupport.filter(p => p.jet !== a.id); }
  if (a.squadId) { S.airLost.push(a.squadId); if (!b.fireLosses.includes(a.squadId)) b.fireLosses.push(a.squadId); }
  if (sq) { sq.kills++; const men = menOf(b, sq), who = men[1] || men[0]; if (who) who.kills++; for (const s of men) s.morale = clamp(s.morale + 9, 0, 100); }
  b.stats[a.side].aircraftLost = (b.stats[a.side].aircraftLost || 0) + 1;
  const why = by && sq && sq.def.airDefence ? ', their air defence is still working' : !by ? ', by air defence from next door' : '';
  b.net(a.side, 'airdown', [a.kind === 'jet' ? `we have lost the aircraft${why}` : `the helicopter is going down${why}`], 'bad', null, 0);
  b.net(foe, 'airkill', [a.kind === 'jet' ? 'their aircraft is hit, it is coming down' : 'their helicopter is coming down'], 'good', null, 0);
}
function fall(b, a, dt) {
  const slow = a.kind === 'jet' ? 0.2 : 0.9; a.speed = Math.max(4, a.speed - a.speed * slow * dt); if (a.kind !== 'jet') a.heading += a.spin * 5 * dt;
  a.drift ??= a.heading; a.x += Math.cos(a.drift) * a.speed * dt; a.y += Math.sin(a.drift) * a.speed * dt; a.z = Math.max(0, a.z - a.drop * dt);
  if (b.time < a.fallAt) return;
  a.gone = true; a.z = 0; say(b, a, 'crash'); if (!over(b, a)) return;
  b.crashes.push({ x: a.x, y: a.y, heading: a.heading, kind: a.kind, side: a.side, time: b.time }); b.fires.push({ x: a.x, y: a.y, until: b.time + 90 });
  explode(b, { x: a.x, y: a.y, r: 6, dmg: 110, pen: 20, supp: 50, kind: 'vehicle', side: null, weapon: 'vehicle' }); addSmoke(b, a.x, a.y, 4.6, 90, { density: 0.45, fixed: true, quiet: true });
}

const tracer = (b, sh, key, a) => { bulletEvent(b, sh, key, a.x + b.rng.gauss(0, 2), a.y + b.rng.gauss(0, 2), a.z); };
function skyBurst(b, v, a) { // fourteen rounds, of which the eye sees five
  const w = v.weapons[0], sh = { id: v.id, x: v.x, y: v.y, side: v.side, squadId: v.squadId }; w.mag = Math.max(0, w.mag - WEAPONS.aagun.burst); if (!w.mag) w.reload = w.ammo > 0 ? WEAPONS.aagun.reload : 0;
  for (let k = 0; k < 5; k++) tracer(b, sh, 'aagun', a);
  b.stats[v.side].shots += WEAPONS.aagun.burst; v.firingUntil = b.time + 0.8; noteSound(b, { x: v.x, y: v.y, side: v.side, radius: WEAPONS.aagun.sound, weapon: 'aagun' }); warned(b, a.side, v);
}
// The air defence vehicle looks up first. True while something in the sky keeps it busy: then nobody on the ground is shot at.
export function flakStep(b, v, sq, gunner, dt) {
  const foe = other(v.side), reach = sq.def.airDefence, up = a => ({ x: a.x, y: a.y, up: floorOf(a.z) }); let t = null, bd = reach;
  if (gunner.suppression >= DUCKED) return false;
  for (const a of b.aircraft) if (a.side === foe && a.kind === 'gunship' && aloft(a) && over(b, a)) { const d = dist(v.x, v.y, a.x, a.y); if (d < bd && losBetween(b.map, up(a), v) > 0.15) { bd = d; t = a; } }
  if (!t) for (const d of b.drones) if (d.side === foe && d.hp > 0) { const l = dist(v.x, v.y, d.x, d.y); if (l < bd) { bd = l; t = d; } }
  const jet = b.aircraft.find(a => a.side === foe && a.kind === 'jet' && a.state === 'in');
  const at = jet || t; if (!at) return false;
  const look = angleTo(v.x, v.y, at.x, at.y); v.turret = turnToward(v.turret, look, 2.4 * dt); v.targetId = null; v.aim = null;
  const w = v.weapons[0]; if (jet || Math.abs(angleDiff(v.turret, look)) > 0.3 || b.time < (v.skyAt || 0) || w.reload > 0 || w.mag <= 0) return true;
  v.skyAt = b.time + b.rng.range(...SKY_REST) * (1.25 - 0.5 * gunner.xp); const drone = t.kind === undefined;
  if (drone) t.z = 14; skyBurst(b, v, t); sq.skyUntil = b.time + 2.5;
  if (b.rng.chance((drone ? DRONE_BURST : HELI_BURST * (1.15 - 0.6 * bd / reach)) * (0.8 + 0.4 * gunner.xp) * (1 - gunner.suppression / 90))) { if (drone) t.hp = 0; else hitAircraft(b, t, b.rng.range(...FLAK_HARM), v); }
  return true;
}
// Everybody else with a machine gun tries, when there is nothing better to shoot at. sh: the man or the vehicle, w: his weapon.
export function shootUp(b, sh, w, out = sh) {
  const G = SKY_GUNS[w.key]; if (!G || !b.aircraft.length || w.reload > 0 || w.cool > 0 || w.mag <= 0) return false;
  for (const a of b.aircraft) {
    if (a.side === sh.side || a.kind !== 'gunship' || !aloft(a) || !over(b, a) || dist(sh.x, sh.y, a.x, a.y) > SKY_RANGE || b.map.buildingAt(sh.x, sh.y) >= 0) continue;
    if (losBetween(b.map, { x: a.x, y: a.y, up: floorOf(a.z) }, sh) < 0.15) continue;
    const W = WEAPONS[w.key]; w.mag -= Math.min(W.burst, w.mag); b.squad(sh.squadId).skyUntil = b.time + 1.5; w.cool = b.rng.range(1.1, 2.1); out.firingUntil = b.time + 0.5; b.stats[sh.side].shots += W.burst; if (out === sh) sh.facing = angleTo(sh.x, sh.y, a.x, a.y); else out.turret = angleTo(sh.x, sh.y, a.x, a.y);
    for (let k = 0; k < 3; k++) tracer(b, sh, w.key, a); noteSound(b, { x: sh.x, y: sh.y, side: sh.side, radius: W.sound, weapon: w.key });
    if (b.rng.chance(G[0] * (0.7 + 0.5 * sh.xp) * (1 - sh.suppression / 130))) hitAircraft(b, a, b.rng.range(G[1], G[2]), sh);
    return true;
  }
  return false;
}
