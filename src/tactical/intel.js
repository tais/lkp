// What each side believes. Soldiers look, squads report, reports become contacts, and contacts can be wrong.
// Everything the player or the AI knows about the enemy passes through this file.
import { floorsHere, losBetween, losTo, lookout } from './height.js';
import { SIDES, other } from '../core/constants.js';
import { clamp, lerp, dist, angleTo, angleDiff, compass } from '../core/math.js';
import { RNG, hashSeed } from '../core/rng.js';
import { T, TILES } from '../data/tiles.js';
import { UNIT_TYPES } from '../data/units.js';
import { WEAPONS } from '../data/weapons.js';

const LOOK_EVERY = 5;       // ticks between two looks of the same observer
const SQUAD_EVERY = 5;      // ticks between two report rounds of the same squad
const SIGHT_RANGE = 104;    // metres at which a standing man in the open is only just found in daylight
const KEEP_SIGHT = 1.4;     // seconds a target stays "seen clearly" after the last good look
const HOLD_EVERY = 0.4;     // seconds between two checks whether somebody still has a line to a man in sight
const GONE_AFTER = 1;       // and how long he is still there for us once nobody has: he went behind a wall
const FADES_AFTER = 5;      // seconds a man in sight must lie low, too far off to be made out, before he melts away again
const HEAD_DOWN = 0.15;      // less attentive than this nobody keeps an eye on anything: he is pinned with his face in the dirt
const PEEK = 30, PEEK_SHOT = 60; // except that a pinned man still knows where somebody is so near, or a bit further off when he has just fired: that is who pins him
const GAVE_AWAY = 4;        // seconds after his last shot in which everybody still looks at that spot
const MAX_CONTACTS = 15;    // per side, to keep the map readable
const DRONE_TEAM_R = 38, DRONE_SUPPORT_R = 45;
const MERGE_FAMILY = { infantry: 'men', mg: 'men', sniper: 'men', at: 'men', mortar: 'men', vehicle: 'veh', tank: 'veh', unknown: null };

// ---------- set-up ----------
export function initIntel(battle) {
  const spec = battle.spec || {};
  battle.intel = {
    rng: new RNG(hashSeed(spec.seed ?? 1, spec.id ?? '', 'intel')), // own stream, so looking never disturbs the shooting
    tick: 0, nextId: 1,
    seen: { blue: {}, red: {} },       // targetId -> { until, by, sq }
    eyes: {},                          // squadId -> what this squad has seen but maybe not reported yet
    sounds: { blue: [], red: [] },     // noises made BY that side, waiting to be heard
    alive: {},                         // soldierId/vehicleId -> true, to notice losses
    lastRadio: { blue: -99, red: -99 }, lastFix: { blue: -99, red: -99 }, lastClear: { blue: -99, red: -99 },
    reported: { blue: {}, red: {} },   // enemy squad -> when anything about it first reached the map
    clearSaid: { blue: {}, red: {} },  // place -> time it was last reported clear
    held: Object.fromEntries((battle.objectives || []).map(o => [o.id, o.owner])), // objective -> who has had it all along; null once it changed hands
    log: [],                           // compact truth-and-belief log for the debrief
    light: daylight(spec.hour ?? 12),
  };
  if (!battle.visible) battle.visible = { blue: new Set(), red: new Set() };
  for (const s of SIDES) if (battle.sides && battle.sides[s] && !battle.sides[s].contacts) battle.sides[s].contacts = [];
}

// 1 at noon, about 0.4 at night.
export function daylight(hour) {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 7 && h <= 18) return 1;
  if (h >= 21 || h <= 4.5) return 0.4;
  return h > 18 ? lerp(1, 0.4, (h - 18) / 3) : lerp(0.4, 1, (h - 4.5) / 2.5);
}

const emit = (battle, ev) => {
  ev.time = battle.time;
  if (typeof battle.emit === 'function') battle.emit(ev); else (battle.events || (battle.events = [])).push(ev);
};
const isVehicle = e => e.heading !== undefined && e.maxHp !== undefined;
const manAlive = s => s.state === 'ok' || s.state === 'pinned' || s.state === 'panicked' || s.state === 'broken';
const vehAlive = v => (v.state === 'ok' || v.state === 'immobile') && !v.gone;
// Is anybody left of this squad to be seen or heard? The same test as in gather(): men on foot, or a crewed vehicle.
const standing = (battle, sq) => {
  if (!sq || !sq.active) return false; const v = sq.vehicleId ? battle.vehicle(sq.vehicleId) : null; if (v && vehAlive(v)) return true;
  return sq.soldierIds.some(id => { const s = battle.soldier(id); return !!s && !s.crew && manAlive(s); });
};
const kitsOf = sq => (sq && sq.roster && sq.roster.kits) || [];
const hasKit = (sq, k) => kitsOf(sq).includes(k);
// A crew that lost its vehicle is just a few men on foot.
const onWheels = sq => sq.kind === 'vehicle' && !sq.dismounted;
const roleNow = sq => (sq.kind === 'vehicle' && sq.dismounted ? 'infantry' : (sq.def || UNIT_TYPES[sq.type]).role);
const typeNow = sq => (sq.kind === 'vehicle' && sq.dismounted ? 'crew' : sq.type);

// ---------- seeing ----------
// How far and how attentively this observer looks. Null when it cannot look at all.
function senseOf(battle, o, sq) {
  const def = sq.def || UNIT_TYPES[sq.type], optics = hasKit(sq, 'optics'), light = battle.intel ? battle.intel.light : 1;
  const L = optics ? Math.max(light, 0.85) : light;
  let range = SIGHT_RANGE * (def.sight || 1) * (optics ? 1.25 : 1), aware, facing;
  const veh = isVehicle(o);
  if (veh) {
    // Crews look through slits and mostly along the gun.
    if (!vehAlive(o)) return null;
    aware = 0.8 * (1 - 0.5 * clamp((sq.suppression || 0) / 100, 0, 1)); facing = o.turret;
    if (Math.abs(o.speed) > 3) aware *= 0.8;
  } else {
    if (!manAlive(o) || o.crew) return null;
    const xp = o.xp || 0;
    aware = (0.75 + 0.45 * xp) * (1 - 0.7 * clamp((o.suppression || 0) / 100, 0, 1));
    aware *= o.state === 'pinned' ? 0.35 : o.state === 'panicked' ? 0.15 : o.state === 'broken' ? 0.08 : 1;
    if (o.moving) aware *= sq.order && sq.order.type === 'fast' ? 0.5 : 0.85;
    facing = o.facing;
    const i = battle.map.inside(o.x, o.y) ? battle.map.idx(o.x, o.y) : -1;
    if (i >= 0) {
      if (o.stance === 'prone' && TILES[battle.map.tiles[i]].conceal >= 0.4) range *= 0.8;
      if (battle.map.building[i] >= 0) aware *= 0.9;
    }
  }
  if (o.up) range *= lookout(o);
  return { x: o.x, y: o.y, up: o.up || 0, facing, range, light: L, aware, veh, steady: sq.order ? !(sq.order.type === 'move' || sq.order.type === 'fast') : true };
}

// How visible this target is, from every direction. 1 = a man standing still in the open would be about 0.7.
function signatureOf(battle, t, sq) {
  const map = battle.map, i = map.inside(t.x, t.y) ? map.idx(t.x, t.y) : 0, tile = TILES[map.tiles[i]];
  const firing = (t.firingUntil || 0) > battle.time - 0.6;
  if (isVehicle(t)) {
    let s = (sq.type === 'tank' ? 1.75 : 1.55) * (1 - tile.conceal * 0.5) * (Math.abs(t.speed) > 0.6 ? 1.2 : 0.75);
    if (firing) s *= 1.6;
    return { s: Math.min(s, 2.5), firing, low: false, roof: map.building[i], veh: true };
  }
  const prone = t.stance === 'prone', crouch = t.stance === 'crouch', order = sq.order ? sq.order.type : 'hold', shot = (t.firingUntil || 0) > battle.time - GAVE_AWAY;
  // Hiding is something people do: lying or kneeling still where something grows, or told to stay out of sight. It works until the first shot.
  const hid = !shot && (order === 'ambush' || order === 'sneak' || (!t.moving && (prone || crouch) && tile.conceal >= 0.4));
  let s = prone ? (hid ? 0.5 : 0.62) : crouch ? 0.85 : 1;
  s *= 1 - (hid ? (prone ? Math.min(0.85, tile.conceal * 1.25 + 0.03) : tile.conceal) : tile.conceal * 0.6);
  if (map.building[i] >= 0) s *= hid ? 0.75 : 0.88;
  s *= t.moving ? (order === 'fast' ? 1.45 : order === 'sneak' ? 0.85 : 1.2) : hid ? 0.68 : 0.85;
  if (shot) s *= 1.4;
  let flash = false;
  if (firing) { // a suppressed weapon hardly gives you away, a machine gun does
    const w = WEAPONS[t.weapon && t.weapon.key], loud = w ? w.sound : 180;
    s *= loud < 80 ? 1.3 : loud > 220 ? 3 : 2.5; flash = loud >= 80;
  }
  return { s: Math.min(s, 1.6), firing: flash, low: prone || crouch, roof: map.building[i], veh: false, hid, shot };
}

// Chance for one look, before asking whether anything stands in between.
function glance(o, sig, tx, ty, known) {
  const dx = tx - o.x, dy = ty - o.y, d = Math.hypot(dx, dy);
  const light = sig.firing ? Math.max(o.light, 0.85) : o.light;
  let reach = o.range * light * sig.s;
  if (known) reach *= 1.2;                       // it is easier to keep eyes on something than to find it
  const x = d / (reach || 1);
  if (x >= 1.15) return 0;
  let cone;
  const a = Math.abs(angleDiff(o.facing || 0, Math.atan2(dy, dx)));
  if (o.veh) { cone = a < 0.55 ? 1 : a < 1.4 ? 0.45 : 0.22; if (d < 9) cone *= 0.4; }
  else { cone = a < 0.9 ? 1 : a < 1.75 ? 0.5 : o.steady ? 0.2 : 0.1; if (d < 12) cone = Math.max(cone, 0.6); }
  if (sig.firing && cone < 0.6) cone = 0.6;      // everybody turns his head to a shot
  const fall = Math.min(1, 1.15 - x);
  let p = o.aware * cone * (sig.firing ? 0.95 : 0.62) * Math.pow(fall, sig.firing ? 1.8 : 3);
  if (d < 14) p = Math.max(p, o.aware * cone * (1 - d / 18));
  if (d < 38 && !sig.hid) p = Math.max(p, o.aware * cone * light * 0.7 * (1 - d / 38)); // so near, only hiding helps
  if (known) p = 1 - Math.pow(1 - Math.min(p, 1), 4);
  return p > 1 ? 1 : p;
}

// Men behind a wall, sandbags or rubble only show their heads, unless they are shooting.
function lowCoverFactor(map, sig, tx, ty, ox, oy) {
  if (!sig.low || sig.firing || sig.shot) return 1;
  const d = Math.hypot(ox - tx, oy - ty); if (d < 6) return 1;
  return map.def(tx + (ox - tx) / d * 1.1, ty + (oy - ty) / d * 1.1).low ? 0.5 : 1;
}

// Chance that `observer` spots `target` in one look (about half a second), 0..1.
export function spotChance(battle, observer, target) {
  const os = battle.squad(observer.squadId), ts = battle.squad(target.squadId);
  if (!os || !ts) return 0;
  const o = senseOf(battle, observer, os); if (!o) return 0;
  const sig = signatureOf(battle, target, ts), p = glance(o, sig, target.x, target.y, false);
  if (p <= 0) return 0;
  const los = losBetween(battle.map, o, target);
  return clamp(p * los * lowCoverFactor(battle.map, sig, target.x, target.y, o.x, o.y), 0, 1);
}

// ---------- how well hidden is a place ----------
// A man who has settled at (x, y) in this stance, on this order: what the enemy's eyes would make of him, { hid, s, .. }.
export const settledSign = (battle, x, y, stance, order) => signatureOf(battle, { x, y, stance, moving: false, firingUntil: -99 }, { order: { type: order } });
// From how many whole metres a calm rifleman of average experience, looking his way from the side a (radians), more likely than not notices him within ten seconds.
const LOOKS = 20, EVEN = 1 - Math.pow(0.5, 1 / LOOKS), FARTHEST = 255;
const calm = battle => { const def = UNIT_TYPES.rifle; return senseOf(battle, { x: -1, y: -1, xp: (def.xp[0] + def.xp[1]) / 2, state: 'ok', stance: 'crouch', facing: Math.PI }, { type: 'rifle', def, order: { type: 'hold' } }); }; // standing nowhere in particular
export function noticedFrom(battle, x, y, a, sig) {
  const o = calm(battle), sees = d => { o.x = x + d; o.y = y; return glance(o, sig, x, y, false) * lowCoverFactor(battle.map, sig, x, y, x + Math.cos(a) * d, y + Math.sin(a) * d) > EVEN; }; // only what stands in front of our man depends on the side he comes from
  let near = 0, far = FARTHEST; while (far - near > 1) { const d = (near + far) >> 1; if (sees(d)) near = d; else far = d; } return near;
}
// The same man where one of theirs really is, with what stands in between: does he notice our man at p? Which way that one looks now says little, he turns his head.
export function wouldNotice(battle, eye, p, sig) {
  const o = calm(battle); o.x = eye.x; o.y = eye.y; o.facing = angleTo(eye.x, eye.y, p.x, p.y);
  const sees = glance(o, sig, p.x, p.y, false) * lowCoverFactor(battle.map, sig, p.x, p.y, eye.x, eye.y); return sees > EVEN && sees * losBetween(battle.map, eye, p) > EVEN;
}
// Is this team hidden, as far as its own men can tell? Whether the enemy has found them all the same they do not know, and neither does the player.
const LATELY = 12;
export function wellHidden(battle, sq) {
  if (!sq || !sq.active || onWheels(sq) || battle.time - sq.discoveredAt < LATELY) return false;
  let n = 0; for (const id of sq.soldierIds) { const s = battle.soldier(id); if (!s || s.crew || !manAlive(s)) continue; if ((s.moving && s.stance !== 'prone') || !signatureOf(battle, s, sq).hid) return false; n++; }
  return n > 0;
}

// Chance per look for a drone hanging at (dx, dy) to see something on the ground at (x, y).
function fromAbove(battle, dx, dy, r, x, y, sig) {
  if (dist(dx, dy, x, y) > r) return 0;
  const map = battle.map; if (!map.inside(x, y)) return 0;
  const i = map.idx(x, y); if (map.building[i] >= 0 || map.smoke[i] > 0.3) return 0;
  const t = map.tiles[i]; let p = 0.85;
  if (t === T.TREE) {
    let trees = 0; for (let a = -2; a <= 2; a += 2) for (let b = -2; b <= 2; b += 2) if (map.tile(x + a, y + b) === T.TREE) trees++;
    p = trees >= 5 ? 0.03 : 0.25;
  } else if (t === T.BUSH || t === T.HEDGE) p = 0.4; else if (t === T.CROPS) p = 0.6;
  return sig && sig.s < 0.35 && !sig.veh ? p * 0.7 : p;
}

// ---------- the step ----------
export function stepIntel(battle, dt) {
  const I = battle.intel || (initIntel(battle), battle.intel), now = battle.time;
  I.tick++;
  const field = gather(battle, I);
  for (const side of SIDES) {
    const enemy = other(side), seen = I.seen[side], vis = battle.visible[side];
    look(battle, I, side, field[side], field[enemy], seen, now);
    dronesLook(battle, I, side, field[enemy], seen, now);
    refresh(battle, I, side, field, seen, vis, now);
  }
  // Squads report in turn, so the work is spread over the ticks.
  let n = 0;
  for (const sq of battle.squads) if (n++ % SQUAD_EVERY === I.tick % SQUAD_EVERY && sq.active) squadRound(battle, I, sq, now);
  for (const side of SIDES) if (I.tick % SQUAD_EVERY === (side === 'blue' ? 1 : 3)) {
    airReports(battle, I, side, now);
    engineNoise(battle, I, side, field[other(side)]);
    hear(battle, I, side, now);
    maintain(battle, I, side, field, now, dt * SQUAD_EVERY);
    announce(battle, I, side, now);
  }
}

// One pass over everybody: who can look, who can be seen, and who was just lost.
function gather(battle, I) {
  const out = { blue: { squads: [], n: 0 }, red: { squads: [], n: 0 } }, by = {};
  for (const sq of battle.squads) {
    const g = { sq, men: [], x: sq.x, y: sq.y, spread: 0 }; by[sq.id] = g;
    if (out[sq.side]) out[sq.side].squads.push(g);
  }
  for (const s of battle.soldiers) {
    if (s.crew) continue;
    const g = by[s.squadId]; if (!g) continue;
    if (manAlive(s)) { I.alive[s.id] = true; g.men.push({ e: s, sig: null }); }
    else if (I.alive[s.id]) { I.alive[s.id] = false; if (s.state === 'down' || s.state === 'dead') noteLoss(battle, I, s, g.sq); }
  }
  for (const v of battle.vehicles) {
    const g = by[v.squadId]; if (!g) continue;
    if (vehAlive(v)) { I.alive[v.id] = true; g.men.push({ e: v, sig: null }); }
    else if (I.alive[v.id]) { I.alive[v.id] = false; if (v.state === 'destroyed' || v.state === 'abandoned') noteLoss(battle, I, v, g.sq); }
  }
  for (const side of SIDES) {
    const list = out[side].squads.filter(g => g.men.length); out[side].squads = list;
    for (const g of list) {
      let x = 0, y = 0; for (const m of g.men) { x += m.e.x; y += m.e.y; }
      g.x = x / g.men.length; g.y = y / g.men.length;
      for (const m of g.men) { m.g = g; g.spread = Math.max(g.spread, Math.abs(m.e.x - g.x) + Math.abs(m.e.y - g.y)); }
    }
  }
  return out;
}
const sigOf = (battle, m) => m.sig || (m.sig = signatureOf(battle, m.e, m.g.sq));

function look(battle, I, side, own, foe, seen, now) {
  const rng = I.rng, map = battle.map, phase = I.tick % LOOK_EVERY;
  for (const g of own.squads) for (const m of g.men) {
    if (own.n++ % LOOK_EVERY !== phase) continue;
    const o = senseOf(battle, m.e, g.sq); if (!o || o.aware < 0.02) continue;
    for (const f of foe.squads) {
      const far = Math.hypot(f.x - o.x, f.y - o.y) - f.spread; if (far > o.range * 2.6) continue;
      for (const t of f.men) {
        const known = seen[t.e.id];
        if (known && known.by !== m.e.id && known.until > now + 0.5) { if (known.sq === g.sq.id || I.tick % 3) continue; }
        const sig = sigOf(battle, t), p = glance(o, sig, t.e.x, t.e.y, !!known); if (p < 0.002) continue;
        // One roll decides; sight is only traced when the roll could succeed, which keeps this cheap.
        const roll = rng.next(), wide = p * 1.7 + 0.01; if (roll > wide) continue;
        const clearSight = losBetween(map, o, t.e); if (clearSight <= 0) continue;
        const q = p * clearSight * lowCoverFactor(map, sig, t.e.x, t.e.y, o.x, o.y);
        if (roll < q && clearSight > 0.2) { spotted(I, seen, t.e, m.e.id, g.sq.id, now); sighting(I, g.sq, f.sq, t.e, true, sig.firing, now); }
        else if (roll < q * 1.7 + 0.004) sighting(I, g.sq, f.sq, t.e, false, sig.firing, now);
      }
    }
  }
}

function spotted(I, seen, target, by, sq, now) {
  const s = seen[target.id];
  if (s) { s.until = now + KEEP_SIGHT; s.by = by; s.sq = sq; } else seen[target.id] = { until: now + KEEP_SIGHT, by, sq, esq: target.squadId, check: now + HOLD_EVERY, faint: 0 };
}

function eyesOf(I, id) { return I.eyes[id] || (I.eyes[id] = { sight: {}, losses: [], ghostAt: 0, spokeAt: -99, place: null, placeSince: 0 }); }

function sighting(I, sq, foe, target, clear, firing, now) {
  const E = eyesOf(I, sq.id); let s = E.sight[foe.id];
  if (!s || now - s.last > 8) s = E.sight[foe.id] = { first: now, last: now, clear: -99, fired: -99, x: target.x, y: target.y, ids: {}, reportAt: 0, reported: false };
  s.last = now; if (clear) s.clear = now; if (firing) s.fired = now;
  s.x = lerp(s.x, target.x, 0.4); s.y = lerp(s.y, target.y, 0.4);
  if (dist(s.x, s.y, target.x, target.y) > 25) { s.x = target.x; s.y = target.y; }
  s.ids[target.id] = now;
}

function dronesLook(battle, I, side, foe, seen, now) {
  if (I.tick % 4) return; let drones = battle.drones || [];
  // The crew of a helicopter has eyes of its own, but it is busy flying: whoever stands in the open is found after some seconds.
  if (battle.aircraft && battle.aircraft.length) drones = [...drones, ...battle.aircraft.filter(a => a.state === 'on').map(a => ({ id: a.id, side: a.side, hp: 1, x: a.x, y: a.y, r: 50, share: 0.16 }))];
  if (!drones.length) return;
  for (const d of drones) {
    if (d.side !== side || d.hp <= 0) continue;
    const r = d.r || d.radius || (d.squadId ? DRONE_TEAM_R : DRONE_SUPPORT_R), sq = d.squadId ? battle.squad(d.squadId) : null;
    const src = sq && sq.active ? sq : { id: 'air:' + side };
    for (const f of foe.squads) {
      if (Math.hypot(f.x - d.x, f.y - d.y) > r + f.spread) continue;
      for (const t of f.men) {
        const sig = sigOf(battle, t), p = fromAbove(battle, d.x, d.y, r, t.e.x, t.e.y, sig);
        if (p > 0 && I.rng.next() < p * (d.share || 1)) {
          spotted(I, seen, t.e, 'drone:' + d.id, src.id, now); sighting(I, src, f.sq, t.e, true, sig.firing, now); byCamera(I, src.id, f.sq.id, now);
        }
      }
    }
  }
}
// Marks a sighting as made by camera: those reports are precise whatever the crew feels.
function byCamera(I, sqId, foeId, now) { I.eyes[sqId].sight[foeId].drone = now; }

// Finding a man takes luck, keeping an eye on him does not: he stays in sight as long as somebody who can look has a line to him.
// A drone looks for itself, see dronesLook().
function refresh(battle, I, side, field, seen, vis, now) {
  const live = {}, foe = field[other(side)], own = field[side];
  for (const f of foe.squads) for (const t of f.men) live[t.e.id] = t;
  for (const id in seen) {
    const s = seen[id], t = live[id];
    if (!t || s.until <= now) { delete seen[id]; vis.delete(id); continue; }
    if (now >= s.check && !String(s.by).startsWith('drone:')) {
      s.check = now + HOLD_EVERY;
      const sig = sigOf(battle, t), w = watcher(battle, I, own, s, t, sig, now);
      if (w) { s.until = Math.max(s.until, now + KEEP_SIGHT); s.by = w.m.e.id; s.sq = w.g.sq.id; sighting(I, w.g.sq, t.g.sq, t.e, true, sig.firing, now); }
      else s.until = Math.min(s.until, now + GONE_AFTER);
    }
    vis.add(id);
  }
  for (const id of vis) if (!seen[id]) vis.delete(id);
}
// Who keeps his eyes on this man: the one who had him, else somebody of his own team, else one man of each team near enough. Six lines at most.
// Whoever moves or shoots is easy to follow. Lying low behind a wall or in the bushes he is lost after a while, unless they are close.
function watcher(battle, I, own, s, t, sig, now) {
  let tries = 0, weak = null, mine = null;
  const look = (g, m) => { // 2: has him well in sight, 1: only just, 0: not at all
    const o = senseOf(battle, m.e, g.sq); if (!o) return 0; const d = Math.hypot(o.x - t.e.x, o.y - t.e.y);
    if (o.aware < HEAD_DOWN && !(m.e.state === 'pinned' && d < (sig.firing || sig.shot ? PEEK_SHOT : PEEK))) return 0; if (d > o.range * 1.8 || (d > 12 && Math.abs(angleDiff(o.facing || 0, Math.atan2(t.e.y - o.y, t.e.x - o.x))) > 1.9)) return 0;
    tries++; if (losBetween(battle.map, o, t.e) < 0.15) return 0;
    if (d < o.range * (sig.firing ? Math.max(o.light, 0.85) : o.light) * sig.s * 1.25 * lowCoverFactor(battle.map, sig, t.e.x, t.e.y, o.x, o.y)) return 2;
    if (!weak) weak = { g, m }; return 1;
  };
  for (const g of own.squads) if (g.sq.id === s.sq) { mine = g; const m = g.men.find(k => k.e.id === s.by); if (m && look(g, m) === 2) { s.faint = 0; return { g, m }; } }
  for (const g of mine ? [mine, ...own.squads] : own.squads) {
    if (tries >= 6) break; if (Math.hypot(g.x - t.e.x, g.y - t.e.y) > 170 + g.spread) continue;
    const m = g.men[(I.tick / 4 | 0) % g.men.length]; if (m.e.id !== s.by && look(g, m) === 2) { s.faint = 0; return { g, m }; }
  }
  if (!weak) return null; if (!s.faint) s.faint = now;
  return now - s.faint < FADES_AFTER ? weak : null;
}

// ---------- the people who report ----------
// 0 = calm, 1 = terrified.
function fearOf(battle, sq) {
  const E = battle.intel.eyes[sq.id], recent = E ? E.losses.filter(t => battle.time - t < 45).length : 0;
  return clamp(((sq.suppression || 0) / 100) * 0.65 + (1 - (sq.morale ?? 70) / 100) * 0.75 + recent * 0.12 - 0.12, 0, 1);
}
function xpOf(battle, sq) {
  let n = 0, sum = 0, lead = 0;
  for (const id of sq.soldierIds || []) {
    const s = battle.soldier(id); if (!s || s.state === 'dead' || s.state === 'gone' || s.state === 'down') continue; n++; sum += s.xp || 0;
    if (id === sq.leaderId) lead = s.xp || 0;
  }
  return n ? (sum / n) * 0.6 + Math.max(lead, sum / n) * 0.4 : 0.3;
}
function canReport(sq) {
  const k = sq.status && sq.status.key;
  return sq.active && k !== 'pinned' && k !== 'broken' && k !== 'out' && k !== 'destroyed' && (sq.suppression || 0) < 80 && (sq.morale ?? 70) > 15;
}
// How far to trust what this squad says, 0..1. Not something the player is shown.
export function reportQuality(battle, sq, d = 60) {
  const xp = xpOf(battle, sq), fear = fearOf(battle, sq), role = (sq.def || UNIT_TYPES[sq.type]).role;
  let q = 0.42 + 0.5 * xp - 0.62 * fear + (hasKit(sq, 'optics') ? 0.12 : 0) + (role === 'sniper' ? 0.14 : 0) + ((sq.def || UNIT_TYPES[sq.type]).aura ? 0.08 : 0);
  if (sq.kind === 'vehicle') q -= 0.05;
  q -= clamp(d / 200, 0, 1) * 0.18 + (1 - battle.intel.light) * (hasKit(sq, 'optics') ? 0.05 : 0.2);
  return clamp(q, 0.03, 0.97);
}

function squadRound(battle, I, sq, now) {
  const E = eyesOf(I, sq.id);
  if (!canReport(sq)) return;
  const quick = hasKit(sq, 'radios') ? 0.45 : 1;
  for (const id in E.sight) {
    const s = E.sight[id];
    if (now - s.last > 9) { delete E.sight[id]; continue; }
    if (!s.reportAt) { // first words over the radio take a few seconds
      const fear = fearOf(battle, sq), xp = xpOf(battle, sq);
      s.reportAt = s.first + (s.drone ? 1 : (2.2 + 2.6 * (1 - xp) + 2.5 * fear + I.rng.next()) * quick);
    }
    if (now < s.reportAt || (s.reported && now - s.last > 3)) continue;
    const foe = battle.squad(id); if (!standing(battle, foe)) { delete E.sight[id]; continue; } // finished since: a late report would land on somebody else's mark
    fileReport(battle, I, sq, foe, s, now);
    s.reported = true; s.reportAt = now + (2.2 + I.rng.next()) * (quick < 1 ? 0.7 : 1);
  }
  nextRoom(battle, I, sq, now);
  maybeGhost(battle, I, sq, E, now);
  sweepPlace(battle, I, sq, E, now);
}

// Two teams in one building: boots and voices come through the walls before anybody sees anything.
function nextRoom(battle, I, sq, now) {
  if (sq.kind === 'vehicle' && !sq.dismounted) return;
  const side = sq.side, list = battle.sides[side].contacts;
  for (const foe of battle.squads) {
    if (foe.side === side || !foe.active || dist(foe.x, foe.y, sq.x, sq.y) > 22) continue;
    if (list.some(c => c.visible && c._truth.squadId === foe.id)) continue;
    let best = null, bd = 9; const men = sq.soldierIds.map(id => battle.soldier(id)).filter(manAlive);
    for (const id of foe.soldierIds) {
      const e = battle.soldier(id); if (!manAlive(e)) continue; for (const m of men) { const d = dist(m.x, m.y, e.x, e.y); if (d < bd) { bd = d; best = e; } }
    }
    if (!best) continue;
    const quiet = foe.order && (foe.order.type === 'ambush' || foe.order.type === 'sneak');
    if (I.rng.next() > (quiet ? 0.05 : 0.22)) continue;
    fuse(battle, I, side, { x: best.x + I.rng.gauss(0, 1.6), y: best.y + I.rng.gauss(0, 1.6), error: 4, kind: 'infantry', kq: 0.12, count: 2, q: 0.35, conf: 0.6, heard: true, truth: foe.id, sq: sq.id, fear: fearOf(battle, sq) }, now);
  }
}

function airReports(battle, I, side, now) {
  const E = I.eyes['air:' + side]; if (!E) return;
  for (const id in E.sight) {
    const s = E.sight[id];
    if (now - s.last > 5) { delete E.sight[id]; continue; }
    if (now < (s.reportAt || s.first + 1)) continue;
    const foe = battle.squad(id); if (!standing(battle, foe)) { delete E.sight[id]; continue; }
    fileReport(battle, I, null, foe, s, now, side);
    s.reported = true; s.reportAt = now + 2;
  }
}

function identify(battle, I, foe, s, q, fear, d, now) {
  const rng = I.rng, role = roleNow(foe), clear = now - s.clear < 4, fired = now - s.fired < 6;
  if (onWheels(foe)) {
    let p = 0.62 + 0.42 * q - (clear ? 0 : 0.3) - (foe.type === 'ifv' ? 0.14 : 0);
    if (rng.next() < p) return { kind: role, kq: q };
    if (role === 'vehicle') return rng.next() < 0.6 + fear ? { kind: 'tank', kq: q * 0.7 } : { kind: 'unknown', kq: 0.05 };
    return rng.next() < 0.7 ? { kind: 'vehicle', kq: q * 0.7 } : { kind: 'unknown', kq: 0.05 };
  }
  if (!clear && rng.next() < 0.55) return { kind: 'unknown', kq: 0.05 };
  // Special teams look like any other men until they are close or open fire.
  const near = { mg: 55, sniper: 35, at: 60, mortar: 100 }[role];
  if (near) {
    if ((fired || d < near) && rng.next() < 0.5 + 0.5 * q) return { kind: role, kq: q };
    return { kind: 'infantry', kq: q * 0.45 };
  }
  const p = 0.8 + 0.25 * q - (fired ? fear * 0.5 : fear * 0.2);
  if (rng.next() < p) return { kind: 'infantry', kq: q };
  const r = rng.next();
  return r < 0.55 ? { kind: 'mg', kq: q * 0.6 } : r < 0.75 ? { kind: 'sniper', kq: q * 0.6 } : r < 0.87 ? { kind: 'at', kq: q * 0.6 } : { kind: 'unknown', kq: 0.05 };
}

function fileReport(battle, I, sq, foe, s, now, airSide) {
  const rng = I.rng, side = sq ? sq.side : airSide, drone = s.drone && now - s.drone < 3;
  let n = 0, x = 0, y = 0;
  for (const id in s.ids) {
    if (now - s.ids[id] > 4) { delete s.ids[id]; continue; }
    const e = battle.soldier(id) || battle.vehicle(id); if (!e) continue;
    n++; if (now - s.ids[id] < 1.5) { x += e.x; y += e.y; } else { x += s.x; y += s.y; }
  }
  if (n) { x /= n; y /= n; } else { x = s.x; y = s.y; n = 1; }
  const ox = sq ? sq.x : x, oy = sq ? sq.y : y, d = dist(ox, oy, x, y), clear = now - s.clear < 4;
  const fear = drone || !sq ? 0 : fearOf(battle, sq);
  let q = drone || !sq ? 0.93 : reportQuality(battle, sq, d) + Math.min(0.2, (now - s.first) * 0.02);
  if (!clear) q -= 0.25;
  q = clamp(q, 0.03, 0.98);
  // Range is harder to judge than direction, so the error is long and narrow, seen from the observer.
  const sd = lerp(15, 0.8, Math.sqrt(q)) * (0.45 + d / 110) * (clear ? 1 : 1.4), a = angleTo(ox, oy, x, y);
  const along = clamp(rng.gauss(0, sd * 1.25), -38, 38), across = clamp(rng.gauss(0, sd * 0.5), -20, 20);
  const id = identify(battle, I, foe, s, q, fear, d, now);
  let count;
  if (onWheels(foe)) count = (foe.def || UNIT_TYPES[foe.type]).vehicle.crew;
  else {
    let men = 0; for (const mid of foe.soldierIds || []) { const m = battle.soldier(mid); if (m && manAlive(m)) men++; }
    const est = lerp(n, Math.max(n, men), 0.7) * (1 + Math.max(0, 0.62 - q) * rng.range(0.7, 4.4));
    count = clamp(Math.round(est), 1, 16);
  }
  if (id.kind === 'tank' || id.kind === 'vehicle') count = Math.max(count, 3);
  fuse(battle, I, side, {
    x: clamp(x + Math.cos(a) * along - Math.sin(a) * across, 1, battle.map.w - 1), y: clamp(y + Math.sin(a) * along + Math.cos(a) * across, 1, battle.map.h - 1),
    error: clamp(sd * 1.7 * rng.range(0.85, 1.15) * lerp(0.75, 1, q) + 1, 1.5, 34), kind: id.kind, kq: id.kq, count, q,
    conf: clear ? 0.6 + 0.38 * q : 0.35 + 0.25 * q, heard: false, truth: foe.id, onFoot: !onWheels(foe), sq: sq ? sq.id : null, fear,
  }, now);
}

// ---------- reports become contacts ----------
function fuse(battle, I, side, R, now) {
  const list = battle.sides[side].contacts;
  if (R.truth && I.reported[side][R.truth] === undefined) I.reported[side][R.truth] = now;
  let c = null, cd = Infinity;
  if (R.truth) for (const k of list) if (k._truth.squadId === R.truth && !k._truth.wreck) { const d = dist(k.x, k.y, R.x, R.y); if (d < cd) { cd = d; c = k; } }
  if (c && R.heard && !c.heard && cd > c.error + R.error + 12) {
    // Shooting from somewhere else: nobody can know it is the same team, so it goes on the map as another one.
    c = null; for (const k of list) if (k.heard && k._truth.squadId === R.truth) c = k;
  }
  if (c && !R.heard) for (let i = list.length - 1; i >= 0; i--) { const k = list[i]; if (k !== c && k.heard && k._truth.squadId === R.truth && dist(k.x, k.y, R.x, R.y) < 45) list.splice(i, 1); }
  if (!c) { // otherwise the nearest thing it could be the same as
    let bd = Infinity; const fam = MERGE_FAMILY[R.kind];
    for (const k of list) {
      if ((k.visible && k._truth.squadId !== R.truth) || k._truth.wreck) continue;
      const kf = MERGE_FAMILY[k.kind]; if (fam && kf && fam !== kf) continue;
      const d = dist(k.x, k.y, R.x, R.y), lim = R.heard ? k.error + 0.7 * R.error + 6 : Math.min(26, (k.error + R.error) * 0.8 + 5);
      if (d < lim && d < bd) { bd = d; c = k; }
    }
    // A noise says nothing new about something we already know.
    if (c && R.heard && !c.heard) { c.confidence = Math.max(c.confidence, 0.4); c._soundAt = now; return c; }
  }
  if (!c) {
    if (R.kind === 'tank' && R.truth && !R.heard && R.fear > 0.3) R.count = Math.max(R.count, 4);
    c = {
      id: `c${side[0]}${I.nextId++}`, side, kind: R.kind, count: R.count, x: R.x, y: R.y, error: R.error, confidence: R.conf, firstSeen: now, lastSeen: now,
      visible: false, sourceSquadId: R.sq, heard: R.heard, _truth: { squadId: R.truth }, _q: R.q, _kq: R.kq, _fear: R.fear || 0, _said: false, _clear: 0, _fixAt: -99, _was: null,
    };
    list.push(c); logContact(battle, I, side, c, R, now, 'new');
    trim(list, c);
    return c;
  }
  // Same contact, seen again. A steadier look counts for more than a frightened one.
  if (R.heard && !c.heard) { c.confidence = Math.max(c.confidence, 0.4); return c; }
  const age = now - c.lastSeen, drift = dist(c.x, c.y, R.x, R.y), oldQ = Math.max(0.05, c._q - age * 0.012);
  if (drift > (c.error + R.error) * 1.3 + 4 && (R.q > oldQ * 0.7 || age > 3)) { c.x = R.x; c.y = R.y; c.error = R.error; } // it moved, or it was never there
  else {
    const ce = Math.max(1.5, c.error), k = clamp((ce * ce) / (ce * ce + R.error * R.error) + (R.q - oldQ) * 0.4, 0.15, 1);
    c.x = lerp(c.x, R.x, k); c.y = lerp(c.y, R.y, k);
    c.error = Math.max(1.5, Math.min(R.error, lerp(ce, R.error, k)) * 0.92);
  }
  const before = { kind: c.kind, count: c.count };
  if (c.heard && !R.heard) { c.heard = false; c.kind = R.kind; c._kq = R.kq; c.count = c._n = R.count; }
  else {
    if (R.kind !== c.kind && R.kind !== 'unknown' && (c.kind === 'unknown' || R.kq >= c._kq - age * 0.01)) { c.kind = R.kind; c._kq = R.kq; }
    else if (R.kind === c.kind) c._kq = Math.max(c._kq * 0.97, R.kq);
    const w = clamp(0.35 + (R.q - oldQ), 0.12, 0.9), raw = lerp(c._n ?? c.count, R.count, w); c._n = raw; c.count = Math.max(1, Math.round(raw));
  }
  if (MERGE_FAMILY[c.kind] === 'veh') c.count = Math.max(3, c.count);
  if (R.truth && c._truth.squadId === null) I.log.push({ k: 'real', t: now, side, c: c.id, ts: R.truth }); // a ghost that turned out to be somebody after all
  c._truth.squadId = R.truth ?? c._truth.squadId;
  c._q = Math.max(oldQ * 0.985, R.q); c._fear = R.fear || 0; c._clear = 0;
  c.confidence = clamp(Math.max(c.confidence, R.conf) + 0.03, 0, 1); c.lastSeen = now;
  if (R.sq || !R.heard) c.sourceSquadId = R.sq;
  noteChange(battle, I, side, c, before, R, now);
  return c;
}

// Worth a "correction" on the radio when the picture really changed.
function noteChange(battle, I, side, c, before, R, now) {
  if (!c._said) return;
  // _was is what the net was last told; it changes only when a correction is spoken, see announce().
  if (!c._was) c._was = { kind: before.kind, count: before.count };
  const big = c.kind !== c._was.kind && c._was.kind !== 'unknown' && c.kind !== 'unknown';
  const n = c._was.count, men = MERGE_FAMILY[c.kind] !== 'veh' && Math.abs(c.count - n) >= 4 && (c.count >= n * 2 || c.count <= n * 0.5);
  const named = c._was.kind === 'unknown' && c.kind !== 'unknown';
  if ((big || men || named) && now - c._fixAt > (big ? 18 : 28)) {
    I.log.push({ k: 'fix', t: now, side, c: c.id, by: R.sq, from: c._was.kind, to: c.kind, n0: n, n1: c.count, ts: c._truth.squadId, x: r1(c.x), y: r1(c.y) });
    c._fix = { from: c._was, big, men }; c._fixAt = now;
  }
}

const r1 = v => Math.round(v * 10) / 10;
function logContact(battle, I, side, c, R, now, k) {
  const foe = R.truth ? battle.squad(R.truth) : null;
  let men = 0; if (foe) for (const id of foe.soldierIds || []) { const m = battle.soldier(id); if (m && manAlive(m)) men++; }
  I.log.push({ k, t: now, side, c: c.id, by: R.sq, kind: c.kind, n: c.count, x: r1(c.x), y: r1(c.y), e: r1(c.error), heard: !!c.heard, ts: foe ? foe.id : null,
    tk: foe ? roleNow(foe) : null, tt: foe ? typeNow(foe) : null, tn: men, tx: foe ? r1(foe.x) : null, ty: foe ? r1(foe.y) : null });
}

function trim(list, keep) {
  while (list.length > MAX_CONTACTS) {
    let w = -1, ws = Infinity;
    for (let i = 0; i < list.length; i++) {
      const c = list[i]; if (c.visible || c === keep) continue; const s = c.confidence - (c.heard ? 0.4 : 0); if (s < ws) { ws = s; w = i; }
    }
    if (w < 0) return; list.splice(w, 1);
  }
}

// Ageing, confirmation and removal of contacts, about twice a second.
function maintain(battle, I, side, field, now, dt) {
  const list = battle.sides[side].contacts, seen = I.seen[side], enemySquads = new Set(), inSight = new Set();
  for (const o of battle.objectives || []) if (I.held[o.id] !== o.owner) I.held[o.id] = null;
  for (const id in seen) enemySquads.add(seen[id].esq);
  // One squad in sight is one mark in sight: the nearest. An older mark for the same squad ages and can be cleared like any other.
  for (const g of field[other(side)].squads) if (enemySquads.has(g.sq.id)) {
    let best = null, bd = Infinity;
    for (const c of list) if (c._truth.squadId === g.sq.id && !c._truth.wreck) { const d = dist(c.x, c.y, g.x, g.y); if (d < bd) { bd = d; best = c; } }
    if (best) inSight.add(best);
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i], was = c.visible; c.visible = inSight.has(c);
    // Air defence gives itself away when it fires at the sky. A good look at the vehicle will do as well.
    if (!c.airDefence && c._truth.squadId && !c._truth.wreck && MERGE_FAMILY[c.kind] !== 'men') { const q = battle.squad(c._truth.squadId); if (q && q.def.airDefence && onWheels(q) && (now - (battle.flakSeen?.[q.id] ?? -99) < 12 || (c.visible && c._kq > 0.55))) { c.airDefence = true; if (c.kind === 'unknown') c.kind = 'vehicle'; } }
    if (!c.supply && c.visible && c._kq > 0.45 && c._truth.squadId && !c._truth.wreck && MERGE_FAMILY[c.kind] !== 'men') { const q = battle.squad(c._truth.squadId); if (q && q.def.stores && onWheels(q)) c.supply = true; } // a lorry is easy to tell from a gun carrier
    if (c.visible) { c.lastSeen = now; c._clear = 0; c.confidence = Math.min(1, c.confidence + 0.02); continue; }
    if (was) c.lastSeen = now;
    // Killed in plain view: no need to go and look. A noise alone is not a view.
    const foe = c._truth.squadId && !c._truth.wreck && battle.squad(c._truth.squadId);
    if (foe && (!c.heard || was) && !field[other(side)].squads.some(g => g.sq === foe) && now - c.lastSeen < 2.5) {
      list.splice(i, 1); I.log.push({ k: 'down', t: now, side, c: c.id, ts: foe.id, by: c.sourceSquadId, x: r1(c.x), y: r1(c.y) });
      if (c._said) downCall(battle, I, side, c, now);
      continue;
    }
    const veh = MERGE_FAMILY[c.kind] === 'veh', still = c.kind === 'mg' || c.kind === 'sniper' || c.kind === 'mortar';
    c.error = Math.min(veh ? 60 : 42, c.error + dt * (veh ? 0.7 : c.heard ? 0.2 : still ? 0.18 : 0.33));
    c.confidence *= Math.exp(-dt / ((c.heard ? 38 : still ? 150 : 105) * (c._q < 0.25 ? 0.6 : 1))); // a shaky report is forgotten sooner
    if (c.confidence < 0.08) { list.splice(i, 1); I.log.push({ k: 'fade', t: now, side, c: c.id, ts: c._truth.squadId, x: r1(c.x), y: r1(c.y) }); continue; }
    if (now - c.lastSeen > 3) checkSpot(battle, I, side, field, list, i, now);
  }
}

// Somebody with a good view of the reported spot finds nothing there.
function checkSpot(battle, I, side, field, list, i, now) {
  const c = list[i], map = battle.map, rng = I.rng;
  const a = rng.range(0, Math.PI * 2), r = Math.min(c.error, 13) * Math.sqrt(rng.next()) * 0.8;
  const px = clamp(c.x + Math.cos(a) * r, 1, battle.map.w - 1), py = clamp(c.y + Math.sin(a) * r, 1, battle.map.h - 1);
  const inside = map.buildingAt(px, py), hidden = map.def(px, py).conceal >= 0.3;
  const reach = lookReach(battle, inside >= 0, hidden);
  let who = null, gain = 0;
  for (const g of field[side].squads) {
    if (Math.hypot(g.x - px, g.y - py) > reach + g.spread + 2 || !canReport(g.sq)) continue;
    const m = g.men[(I.tick / SQUAD_EVERY | 0) % g.men.length].e;
    if (!isVehicle(m) && m.state !== 'ok') continue;
    const d = dist(m.x, m.y, px, py); if (d > reach) continue;
    if (d > 8 && Math.abs(angleDiff(isVehicle(m) ? m.turret : m.facing, angleTo(m.x, m.y, px, py))) > 1.9) continue;
    if (inside >= 0 && map.buildingAt(m.x, m.y) !== inside && d > 8) continue;
    if (losTo(map, m, px, py) < 0.45) continue;
    who = g.sq; gain = g.sq.kind === 'vehicle' ? 0.6 : 1.1 - fearOf(battle, g.sq) * 0.6; break;
  }
  if (!who) for (const d of battle.drones || []) {
    if (d.side === side && d.hp > 0 && fromAbove(battle, d.x, d.y, d.r || d.radius || (d.squadId ? DRONE_TEAM_R : DRONE_SUPPORT_R), px, py) > 0.4) {
      who = d.squadId ? battle.squad(d.squadId) : { id: null }; gain = 1.3; break;
    }
  }
  if (!who) return;
  c._clear += gain;
  if (c._clear < 4 + Math.min(c.error, 24) * 0.14) return;
  list.splice(i, 1);
  const place = describePlace(battle, c.x, c.y), near = nearestTruth(battle, side, c.x, c.y, 24);
  const entry = { k: 'clear', t: now, side, by: who.id, place, x: r1(c.x), y: r1(c.y), c: c.id, kind: c.kind, n: c.count, ghost: c._truth.squadId === null, near: near ? near.id : null, said: false };
  I.log.push(entry); // said: whether anybody heard it on the radio
  // The mark is gone either way. But nobody calls a place empty while our own map or our own fire says the opposite.
  if (c._said && now - (I.clearSaid[side][place] ?? -99) > 25 && now - I.lastClear[side] > 7 && !trouble(battle, I, side, c.x, c.y, 14, now)) {
    I.clearSaid[side][place] = I.lastClear[side] = now;
    const fear = who.id && who.morale !== undefined ? fearOf(battle, who) : 0, Place = place[0].toUpperCase() + place.slice(1);
    if (!overlooks(battle, side, who, c.x, c.y)) { // not seeing them is not the same as nobody being there
      if (now - c.lastSeen < 90 && now - I.lastRadio[side] > 6) radio(battle, side, who.id, who.id === null ? `Drone has lost sight of them ${atPlace(place)}.` : rng.pick([`No sign of them ${atPlace(place)} now. We cannot see all of it from here.`, `We have lost sight of them ${atPlace(place)}.`]), 'info', c.x, c.y);
      return;
    }
    const text = who.id === null ? `Drone sees nobody ${atPlace(place)}.` : fear > 0.55 ? rng.pick([`Nobody ${atPlace(place)}. I think.`, `${Place} looks empty. We are not sure.`])
      : rng.pick([`${Place} is empty.`, `Nobody ${atPlace(place)} any more.`, `We looked. Nothing ${atPlace(place)}.`]);
    entry.said = radio(battle, side, who.id, text, 'good', c.x, c.y);
  }
}
// Calling a place empty takes more than a glance from across the field: they, or their drone, must have a good look at most of the ground around it.
const lookReach = (battle, inside, hidden) => (inside ? 13 : hidden ? 26 : 62) * (0.5 + 0.5 * battle.intel.light);
function overlooks(battle, side, who, x, y) {
  const map = battle.map, v = who.vehicleId && !who.dismounted && battle.vehicle(who.vehicleId), eyes = who.id === null ? [] : v ? [v] : who.soldierIds.map(id => battle.soldier(id)).filter(s => s.state === 'ok' && !s.crew);
  let n = 0, seen = 0;
  for (let k = 0; k < 13; k++) {
    const r = k ? k < 5 ? 5 : 10 : 0, px = x + Math.cos(k * 0.785 + (k < 5 ? 0.4 : 0)) * r, py = y + Math.sin(k * 0.785 + (k < 5 ? 0.4 : 0)) * r; if (!map.inside(px, py) || !map.walkable(px, py)) continue;
    const reach = lookReach(battle, map.buildingAt(px, py) >= 0, map.def(px, py).conceal >= 0.3);
    n++; if (eyes.some(e => dist(e.x, e.y, px, py) < reach && losTo(map, e, px, py) > 0.4) || (battle.drones || []).some(d => d.side === side && d.hp > 0 && fromAbove(battle, d.x, d.y, d.r || DRONE_SUPPORT_R, px, py) > 0.4)) seen++;
  }
  return !n || seen >= n * 0.6;
}
// Does anything on our side say that there is an enemy within r metres: a fresh mark, a man in sight, or a team of ours shooting at the spot?
function trouble(battle, I, side, x, y, r, now) {
  if (battle.sides[side].contacts.some(k => (k.visible || now - k.lastSeen < 20) && dist(k.x, k.y, x, y) < r)) return true;
  for (const id in I.seen[side]) { const e = battle.soldier(id) || battle.vehicle(id); if (e && dist(e.x, e.y, x, y) < r) return true; }
  return battle.squads.some(q => q.side === side && q.active && q.firingAt && dist(q.firingAt.x, q.firingAt.y, x, y) < r && shooting(battle, q, now));
}
const shooting = (battle, sq, now) => {
  const v = sq.vehicleId && battle.vehicle(sq.vehicleId); if (v && v.firingUntil > now - 4) return true;
  return sq.soldierIds.some(id => battle.soldier(id).firingUntil > now - 4);
};
function nearestTruth(battle, side, x, y, r) {
  let best = null, bd = r;
  for (const s of battle.squads) if (s.side !== side && s.active) { const d = dist(s.x, s.y, x, y); if (d < bd) { bd = d; best = s; } }
  return best;
}

// A squad that has settled at a named place says whether anybody is there. It can be mistaken, but it speaks only for what it has looked at:
// a house is clear when most of the team is inside and has seen most of the floor.
function sweepPlace(battle, I, sq, E, now) {
  if (sq.kind === 'vehicle') return;
  const place = namedAt(battle, sq.x, sq.y), name = place ? place.name : null;
  if (name !== E.place) { E.place = name; E.placeSince = now; E.swept = now < 3; E.partly = false; E.rooms = null; E.above = false; return; } // where they stood from the start is no news
  if (!name || E.swept || sq.task) return; // with a charge on the wall they have other things to say
  const side = sq.side, goal = (battle.objectives || []).find(o => phrase(o.name || 'the objective') === name), said = I.clearSaid[side][name];
  if (goal && I.held[goal.id] === side) { E.swept = true; return; } // it has been ours all along
  const look = place.id === null ? null : searched(battle, I, sq, E, place), waited = now - E.placeSince; if (waited < 6 || now < 15) return;
  const whole = !look || (look.inside && look.share >= 0.7 && look.above); if (!whole && (E.partly || waited < 14)) return;
  if (said !== undefined && now - said < 120) { E.swept = true; return; }
  // Our own ground at the start is not news.
  const E0 = battle.spec && battle.spec.entry && battle.spec.entry[side], z = E0 && battle.map.zones && battle.map.zones[E0], home = z && place.x > z.x - 8 && place.x < z.x + z.w + 8 && place.y > z.y - 8 && place.y < z.y + z.h + 8;
  const fear = fearOf(battle, sq), Name = cap(name), quiet = !battle.sides[side].contacts.some(c => dist(c.x, c.y, place.x, place.y) < place.r + 8 + Math.min(c.error, 10)) && !trouble(battle, I, side, place.x, place.y, place.r + 12, now);
  if (!whole) { // true, and no more than that
    E.partly = true; if (home || !quiet) return;
    radio(battle, side, sq.id, look.inside ? `Nobody in the part of ${name} we have seen. Still looking.` : `We are outside ${name}. No sign of anybody, but we have not been in.`, 'info', place.x, place.y); return;
  }
  E.swept = true; if (!quiet) return;
  I.clearSaid[side][name] = now;
  const near = nearestTruth(battle, side, place.x, place.y, place.r + 14);
  const entry = { k: 'clear', t: now, side, by: sq.id, place: name, x: r1(place.x), y: r1(place.y), c: null, kind: null, n: 0, ghost: false, near: near ? near.id : null, said: false };
  I.log.push(entry); if (home) return;
  const lines = [`${Name} is clear.`, `We are at ${name}. It is clear.`];
  if (!goal || goal.owner === side) lines.push(`${Name} is ours. No enemy here.`); // being there first is not the same as having taken it
  entry.said = radio(battle, side, sq.id, fear > 0.5 ? `We are in ${name}. Quiet. Too quiet.` : I.rng.pick(lines), 'good', place.x, place.y);
}
// How much of a house this team has looked into. One man looks at a time, and what he has seen is remembered while they stay.
// above: somebody has been up the stairs, or there are none.
function searched(battle, I, sq, E, place) {
  const map = battle.map, men = sq.soldierIds.map(id => battle.soldier(id)).filter(s => manAlive(s) && !s.crew), here = men.filter(s => map.buildingAt(s.x, s.y) === place.id), rooms = E.rooms || (E.rooms = {});
  if (!place.floor) { // at most sixty spots, spread over the house
    const all = []; for (let i = 0; i < map.building.length; i++) if (map.building[i] === place.id) all.push(i);
    const n = Math.max(1, Math.ceil(all.length / 60)); place.floor = all.filter((_, i) => i % n === 0);
  }
  const open = place.floor.filter(i => TILES[map.tiles[i]].inf < 3), m = here.length ? here[(I.tick / SQUAD_EVERY | 0) % here.length] : null;
  if (m && m.up) E.above = true;
  if (m && m.state === 'ok') for (const i of open) if (!rooms[i]) { const x = i % map.w + 0.5, y = (i / map.w | 0) + 0.5; if (dist(m.x, m.y, x, y) < 16 && map.los(m.x, m.y, x, y) > 0.4) rooms[i] = 1; }
  return { inside: here.length * 2 >= men.length && here.length > 0, share: open.length ? open.filter(i => rooms[i]).length / open.length : 1, above: E.above || !here.length || floorsHere(map, here[0].x, here[0].y) < 2 };
}

// ---------- ghosts ----------
// Frightened, tired or half blind men sometimes report enemies that do not exist.
function maybeGhost(battle, I, sq, E, now) {
  if (now < 25 || now < E.ghostAt || sq.kind === 'vehicle') return;
  E.ghostAt = now + 5;
  const rng = I.rng, map = battle.map, side = sq.side, list = battle.sides[side].contacts;
  const fear = fearOf(battle, sq), xp = xpOf(battle, sq);
  let smoke = 0;
  for (let k = 0; k < 6; k++) {
    const an = k * Math.PI / 3, x = sq.x + Math.cos(an) * 14, y = sq.y + Math.sin(an) * 14; if (map.inside(x, y) && map.smoke[map.idx(x, y)] > 0.15) smoke = 1;
  }
  const stress = fear * 0.9 + (1 - I.light) * (hasKit(sq, 'optics') ? 0.1 : 0.45) + smoke * 0.18 - xp * 0.45;
  if (stress < 0.2 || rng.next() > (stress - 0.16) * 0.12) return; // about one new report in seven is a ghost, by night more
  if (list.filter(c => c._truth.squadId === null).length >= 2 || list.length >= MAX_CONTACTS - 2) return;
  // They look where they expect trouble: toward the nearest known contact, else the way they face.
  let base = sq.facing || 0, bd = 120;
  for (const c of list) { const d = dist(c.x, c.y, sq.x, sq.y); if (d < bd) { bd = d; base = angleTo(sq.x, sq.y, c.x, c.y); } }
  for (let k = 0; k < 10; k++) {
    const an = base + rng.gauss(0, 0.7), d = rng.range(24, 78), x = sq.x + Math.cos(an) * d, y = sq.y + Math.sin(an) * d;
    if (x < 4 || y < 4 || x > battle.map.w - 4 || y > battle.map.h - 4) continue;
    if (map.buildingAt(x, y) < 0 && map.def(x, y).conceal < 0.3) continue; // imagined enemies hide well
    if (list.some(c => dist(c.x, c.y, x, y) < 18 + c.error) || battle.squads.some(s => s.side === side && s.active && dist(s.x, s.y, x, y) < 16)) continue;
    const r = rng.next(), indoors = map.buildingAt(x, y) >= 0;
    const kind = r < 0.4 ? 'infantry' : r < 0.65 ? 'mg' : r < 0.77 ? 'sniper' : r < 0.84 && !indoors ? 'tank' : 'unknown';
    E.ghostAt = now + 70;
    fuse(battle, I, side, { x, y, error: rng.range(7, 15), kind, kq: 0.15, count: kind === 'infantry' ? rng.int(3, 9) : rng.int(2, 4), q: 0.12, conf: rng.range(0.42, 0.62), heard: false, truth: null, sq: sq.id, fear: Math.max(0.45, fear) }, now);
    return;
  }
}

// ---------- hearing ----------
// Called for every shot, so it only adds to a small heap of noises; hear() works through them.
export function noteSound(battle, { x, y, side, radius = 180, weapon = null }) {
  const I = battle.intel; if (!I || !I.sounds[side]) return;
  const kind = soundKind(weapon), list = I.sounds[side];
  for (const s of list) if (s.kind === kind && Math.abs(s.x - x) + Math.abs(s.y - y) < 16) { s.n++; s.radius = Math.max(s.radius, radius); s.t = battle.time; s.x += (x - s.x) * 0.2; s.y += (y - s.y) * 0.2; return; }
  if (list.length < 40) list.push({ x, y, radius, kind, n: 1, t: battle.time, t0: battle.time });
}
function soundKind(weapon) {
  switch (weapon) {
    case 'gpmg': case 'lmg': return 'mg';
    case 'hmg': case 'engine': case 'autocannon': case 'aagun': return 'vehicle';
    case 'tankgun': case 'tracks': return 'tank';
    case 'sniper': case 'dmr': return 'sniper';
    case 'rpg': case 'atgm': return 'at';
    case 'mortar': case 'smokeshell': return 'mortar';
    default: return 'infantry';
  }
}
// Engines give vehicles away from a distance.
function engineNoise(battle, I, side, foe) {
  if (I.tick % 20 >= SQUAD_EVERY) return;
  for (const g of foe.squads) if (g.sq.kind === 'vehicle') {
    const v = g.men[0].e; if (!isVehicle(v) || Math.abs(v.speed) < 1.5) continue;
    const tracked = (g.sq.def || UNIT_TYPES[g.sq.type]).vehicle.tracked;
    noteSound(battle, { x: v.x, y: v.y, side: g.sq.side, radius: tracked ? 135 : 95, weapon: tracked ? 'tracks' : 'engine' });
  }
}
function hear(battle, I, side, now) {
  const enemy = other(side), heap = I.sounds[enemy]; if (!heap.length) return;
  const rng = I.rng, list = battle.sides[side].contacts;
  for (let i = heap.length - 1; i >= 0; i--) {
    const s = heap[i]; if (now - s.t0 < 1.4) continue; // it takes a moment to place a noise
    heap.splice(i, 1);
    // Whoever is seen there already explains the noise.
    let maker = null, md = 16; for (const q of battle.squads) if (q.side === enemy) { const d = dist(q.x, q.y, s.x, s.y); if (d < md && standing(battle, q)) { md = d; maker = q; } }
    if (maker && list.some(c => c.visible && c._truth.squadId === maker.id)) continue;
    let best = null, bd = Infinity, ears = 0;
    for (const q of battle.squads) {
      if (q.side !== side || !q.active || !canReport(q)) continue;
      const d = dist(q.x, q.y, s.x, s.y), deaf = (q.suppression || 0) > 55 || (q.kind === 'vehicle' ? 0.5 : 1) * s.radius < d;
      if (deaf) continue; ears++; if (d < bd) { bd = d; best = q; }
    }
    if (!best) continue;
    const xp = xpOf(battle, best), sd = clamp((5 + bd * 0.2) * (1.25 - 0.55 * xp) / Math.sqrt(Math.min(ears, 4)) / (s.n > 6 ? 1.25 : 1), 4, 34);
    const a = angleTo(best.x, best.y, s.x, s.y), along = clamp(rng.gauss(0, sd), -40, 40), across = clamp(rng.gauss(0, sd * 0.45), -22, 22);
    const sure = rng.next() < 0.45 + 0.5 * xp, kind = sure ? s.kind : MERGE_FAMILY[s.kind] === 'veh' ? 'unknown' : s.n > 8 ? 'infantry' : 'unknown';
    fuse(battle, I, side, {
      x: clamp(s.x + Math.cos(a) * along - Math.sin(a) * across, 1, battle.map.w - 1), y: clamp(s.y + Math.sin(a) * along + Math.cos(a) * across, 1, battle.map.h - 1),
      error: clamp(sd * 1.6 + 3, 8, 40), kind, kq: 0.12, count: MERGE_FAMILY[kind] === 'veh' ? 3 : s.kind === 'mg' ? 3 : s.kind === 'sniper' ? 2 : clamp(1 + (s.n / 6 | 0), 2, 6),
      q: 0.15 + 0.1 * xp, conf: 0.32 + 0.08 * Math.min(ears, 3), heard: true, truth: maker ? maker.id : null, sq: best.id, fear: fearOf(battle, best), noise: true,
    }, now);
  }
}

// A vehicle is knocked out. Whoever watched it knows; everybody else keeps believing in a vehicle that no longer drives.
function wreckSeen(battle, I, sq, v, now) {
  const side = other(sq.side), list = battle.sides[side].contacts;
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i]; if (c._truth.squadId !== sq.id) continue;
    if (!I.seen[side][v.id]) { c._truth.wreck = true; c.visible = false; continue; }
    if (battle.sides[side].flakBy === sq.id) battle.sides[side].flakAt = -999; // that one shoots at nobody any more
    list.splice(i, 1); I.log.push({ k: 'down', t: now, side, c: c.id, ts: sq.id, by: c.sourceSquadId, x: r1(c.x), y: r1(c.y) });
    if (c._said) downCall(battle, I, side, c, now);
  }
}

// ---------- losses, for the debrief ----------
function noteLoss(battle, I, e, sq) {
  const now = battle.time, side = e.side, veh = isVehicle(e), E = eyesOf(I, sq.id);
  E.losses.push(now); if (E.losses.length > 8) E.losses.shift();
  if (veh) wreckSeen(battle, I, sq, e, now);
  // Who did it. The shooting code leaves a name; without one, somebody who was aiming at him just now. Never a guess.
  let by = null, from = null, own = null; const hit = e.killedBy;
  if (hit) {
    const h = battle.soldier(hit) || battle.vehicle(hit) || battle.squad(hit);
    if (h && h.side === side) own = h.squadId || h.id; else if (h) { by = h.squadId || h.id; from = h; }
  } else if (hit === undefined) for (const list of [battle.soldiers, battle.vehicles]) for (const s of list) {
    if (s.side !== side && s.targetId === e.id && (s.firingUntil || 0) > now - 1.5) { by = s.squadId; from = s; }
  }
  const cause = veh && e.killCause ? e.killCause.weapon : sq.cause && now - sq.cause.time < 0.6 ? sq.cause.weapon : null;
  const rec = { k: 'loss', t: now, side, sq: sq.id, id: e.id, veh, fatal: veh ? e.state === 'destroyed' : e.state === 'dead', x: r1(e.x), y: r1(e.y), by, own, w: cause || null, left: veh && e.state === 'abandoned', c: null };
  if (by) {
    const h = battle.squad(by); rec.bt = from.crew || isVehicle(from) ? h.type : typeNow(h); rec.br = rec.bt === 'crew' ? 'infantry' : (h.def || UNIT_TYPES[h.type]).role;
  }
  if (by) {
    const foe = battle.squad(by), fx = from.x ?? foe.x, fy = from.y ?? foe.y; rec.fx = r1(fx); rec.fy = r1(fy);
    // What our map said about them: their own contact, or somebody else's in the same spot.
    const list = battle.sides[side].contacts, c = list.find(k => k._truth.squadId === by && !k._truth.wreck) || list.find(k => dist(k.x, k.y, fx, fy) < k.error + 10);
    if (c) {
      rec.c = c.id; rec.cx = r1(c.x); rec.cy = r1(c.y); rec.ck = c.kind; rec.cn = c.count; rec.off = r1(dist(c.x, c.y, fx, fy));
      rec.age = r1(now - c.lastSeen); rec.vis = !!c.visible; rec.heard = !!c.heard;
    }
  }
  I.log.push(rec);
}

// ---------- radio ----------
// Returns false when the net was busy; the caller may try again. `force` is for news that cannot wait.
function radio(battle, side, squadId, text, tone, x, y, force = true) {
  const sq = squadId ? battle.squad(squadId) : null;
  if (sq && typeof battle.radio === 'function') { if (!battle.radio(sq, 'intel', [text], tone, { x, y, every: 0, force })) return false; }
  else emit(battle, { t: 'radio', side, squadId: squadId || null, text: sq ? `${sq.name}: ${text}` : text, tone, x, y });
  battle.intel.lastRadio[side] = battle.time;
  if (squadId) eyesOf(battle.intel, squadId).spokeAt = battle.time;
  return true;
}
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const men = n => (n === 1 ? 'one man' : n <= 10 ? `${NUM[n]} men` : 'more than ten men');
const cap = s => s[0].toUpperCase() + s.slice(1);
export function kindName(kind, side) { // what `side` calls an enemy of this kind
  return { infantry: 'infantry', mg: 'machine gun', sniper: 'sniper', at: side === 'red' ? 'missile team' : 'rocket team', mortar: 'mortar', vehicle: 'vehicle', tank: 'tank', unknown: 'movement' }[kind];
}
export function atPlace(place) { // 'the church' -> 'at the church'
  const w = place.split(' ')[1] || '';
  return `${/road|bridge|runway|open|street|side/.test(w) || /road$/.test(place) ? 'on' : /woods|field|house|building|shed|ruins|yard|trees|crops|centre|orchard/.test(w) ? 'in' : 'at'} ${place}`;
}

// One voice at a time: the most important unspoken contact goes first.
function announce(battle, I, side, now) {
  if (now - I.lastRadio[side] < 2.2) return;
  let best = null, bs = 0;
  for (const c of battle.sides[side].contacts) {
    if (c._fix && c.kind === c._fix.from.kind && (MERGE_FAMILY[c.kind] === 'veh' || Math.abs(c.count - c._fix.from.count) < 4)) c._fix = null; // back to what we said: nothing to correct
    if (c._said && !c._fix) continue;
    const who = c.sourceSquadId ? battle.squad(c.sourceSquadId) : null; if (who && !canReport(who)) continue; // others may still speak
    if (c._said && c.kind !== 'tank' && c._fix.from.kind !== 'tank') { // most corrections can wait, and an old one is no longer worth the air time
      if (now - c._fixAt > 12) { c._fix = null; continue; } if (now - I.lastFix[side] < 16) continue;
    }
    const E = c.sourceSquadId ? eyesOf(I, c.sourceSquadId) : null; if (E && now - E.spokeAt < 5) continue;
    let s = c.kind === 'tank' ? 6 : c.kind === 'vehicle' ? 4 : c.kind === 'mg' || c.kind === 'at' || c.kind === 'sniper' ? 3 : c.kind === 'unknown' ? 0.6 : 2;
    if (c.heard) s *= 0.4; if (c._fix) s += 1; s += now - (c._fix ? c._fixAt : c.firstSeen) > 8 ? -1 : 0.5;
    if (s > bs) { bs = s; best = c; }
  }
  if (!best) return;
  const c = best, sq = c.sourceSquadId ? battle.squad(c.sourceSquadId) : null;
  if (c.heard && now - I.lastRadio[side] < 9) return; // noises are the least urgent traffic
  const place = describePlace(battle, c.x, c.y);
  const urgent = c.kind === 'tank' || now - Math.max(c.firstSeen, c._fixAt) > 4;
  if (c._fix && c._said) {
    if (c.kind === 'unknown') { c._fix = null; return; }
    if (radio(battle, side, c.sourceSquadId, fixText(I.rng, side, c, c._fix, place), 'contact', c.x, c.y, urgent)) { c._fix = null; c._was = { kind: c.kind, count: c.count }; I.lastFix[side] = now; }
    return;
  }
  const old = now - c.firstSeen > 20; // no longer news by the time the net was free: it is on the map, that will do
  if (!old && !radio(battle, side, c.sourceSquadId, contactText(I.rng, side, c, sq, place), 'contact', c.x, c.y, urgent)) return;
  c._said = true; c._fix = null; c._was = { kind: c.kind, count: c.count };
  if (!old) I.log.push({ k: 'said', t: now, side, c: c.id, by: c.sourceSquadId, kind: c.kind, n: c.count, x: r1(c.x), y: r1(c.y), heard: !!c.heard });
}

function contactText(rng, side, c, sq, place) {
  const fear = c._fear, where = atPlace(place), name = kindName(c.kind, side), a = `a ${name}`;
  const d = sq ? Math.round(dist(sq.x, sq.y, c.x, c.y) / 10) * 10 : 0, dir = sq ? compass(sq.x, sq.y, c.x, c.y) : '';
  const range = sq && d >= 20 ? `, ${d} metres ${dir}` : '';
  const what = c.kind === 'infantry' ? men(c.count) : c.kind === 'unknown' ? 'movement' : a;
  if (!sq) return `Drone sees ${what} ${where}.`;
  if (c.heard) {
    if (sq && dist(sq.x, sq.y, c.x, c.y) < 18 && c.error < 8) {
      return rng.pick([`We hear them. They are right next to us ${where}.`, `Voices ${where}, very close. Cannot see them.`]);
    }
    if (c.kind === 'tank' || c.kind === 'vehicle') {
      return fear > 0.6 ? `Engines! Something big, ${place}!` : rng.pick([`Engine noise from ${place}.`, `We hear a vehicle, somewhere near ${place}.`]);
    }
    if (fear > 0.6) return rng.pick([`Shooting from ${place}! Where are they?`, `We are taking fire from ${place}, I think!`]);
    return c.kind === 'unknown' || c.kind === 'infantry' ? rng.pick([`Shots from the direction of ${place}. Cannot see who.`, `Firing to our ${dir}, near ${place}.`]) : rng.pick([`Sounds like ${a} near ${place}.`, `Hearing ${a} to our ${dir}, near ${place}.`]);
  }
  if (fear > 0.6) {
    if (c.kind === 'tank') return rng.pick([`Tank! Tank ${where}!`, `There is a tank ${where}! We need help!`]);
    if (c.kind === 'unknown') return rng.pick([`Something moved ${where}! They are close!`, `They are out there, ${where}! I saw them!`]);
    if (c.kind === 'infantry') {
      return c.count >= 7 ? rng.pick([`They are everywhere! ${cap(where)}, a whole platoon!`, `There must be ${c.count} of them ${where}!`]) : rng.pick([`Enemy ${where}! They are right on us!`, `Men ${where}! ${cap(men(c.count))}, maybe more!`]);
    }
    return rng.pick([`${cap(name)}! ${cap(where)}! Get down!`, `They have ${a} ${where}!`]);
  }
  if (fear > 0.32) {
    if (c.kind === 'unknown') return `Movement ${where}. Not sure what.`;
    return rng.pick([`Contact ${dir}! ${cap(what)} ${where}!`, `Contact! ${cap(what)} ${where}.`]);
  }
  if (c.kind === 'unknown') return rng.pick([`Movement ${where}${range}.`, `Possible enemy ${where}. Watching.`]);
  return rng.pick([`Contact. ${cap(what)} ${where}${range}.`, `${cap(what)} ${where}${range}.`, `We see ${what} ${where}${range}.`]);
}

function fixText(rng, side, c, f, place) {
  const where = atPlace(place), now = c.kind === 'infantry' ? men(c.count) : `a ${kindName(c.kind, side)}`;
  if (f.from.kind === 'unknown') return c.kind === 'infantry' ? `Confirmed, ${men(c.count)} ${where}.` : `Confirmed, ${now} ${where}.`;
  if (f.from.kind !== c.kind) {
    if (f.from.kind === 'tank') return c.kind === 'vehicle' ? `Correction. No tank ${where}, a lighter vehicle.` : `Correction. No tank ${where}, just ${now}.`;
    if (c.kind === 'tank') return `Correction. That vehicle ${where} is a tank.`;
    if (f.from.kind === 'infantry' && MERGE_FAMILY[c.kind] === 'veh') return `Correction. That is ${now} ${where}, not men on foot.`;
    if (f.from.kind === 'infantry') return `The men ${where} have ${now.replace('team', 'launcher')}.`;
    return `Correction. Not a ${kindName(f.from.kind, side)} ${where}, ${now}.`;
  }
  return c.count < f.from.count ? `Correction. Only ${men(c.count)} ${where}.` : `More of them ${where}. ${cap(men(c.count))} now.`;
}

function downCall(battle, I, side, c, now) {
  if (now - I.lastRadio[side] < 1.2) return;
  const place = describePlace(battle, c.x, c.y), name = kindName(c.kind, side);
  const text = c.kind === 'infantry' || c.kind === 'unknown' ? `Enemy team ${atPlace(place)} is finished.` : `${cap(name)} ${atPlace(place)} is out of action.`;
  radio(battle, side, c.sourceSquadId, text, 'good', c.x, c.y);
}

// ---------- place names ----------
const PLACES = new WeakMap(); // map -> landmarks and answers; derived from the map only, never part of the simulation state
const phrase = n => (/^(the|a|an) /i.test(n) ? n[0].toLowerCase() + n.slice(1) : /^[a-z]/.test(n) ? `the ${n}` : n);
function placesOf(battle) {
  const map = battle.map; let P = PLACES.get(map); if (P && (P.full || !battle.objectives)) return P;
  const marks = [], names = new Set();
  for (const b of map.buildings || []) if (b.name) { const name = phrase(b.name); names.add(name); marks.push({ name, x: b.x + b.w / 2, y: b.y + b.h / 2, hw: b.w / 2, hh: b.h / 2, r: Math.max(b.w, b.h) / 2 + 2, id: b.id }); }
  for (const o of (battle.objectives && battle.objectives.length ? battle.objectives : map.objectives) || []) {
    const name = phrase(o.name || 'the objective'); if (names.has(name)) continue;
    names.add(name); marks.push({ name, x: o.x, y: o.y, hw: 3, hh: 3, r: Math.min(o.r || 12, 14), id: null });
  }
  const exits = (map.exits || []).map(e => ({ edge: e.edge, x: e.edge === 'west' ? 0 : e.edge === 'east' ? map.w : e.pos, y: e.edge === 'north' ? 0 : e.edge === 'south' ? map.h : e.pos }));
  P = { marks, exits, cache: new Map(), full: !!battle.objectives }; PLACES.set(map, P); return P;
}
const markDist = (m, x, y) => Math.hypot(Math.max(Math.abs(x - m.x) - m.hw, 0), Math.max(Math.abs(y - m.y) - m.hh, 0));
function namedAt(battle, x, y) {
  let best = null, bd = 5;
  for (const m of placesOf(battle).marks) { const d = markDist(m, x, y); if (d < bd) { bd = d; best = m; } }
  return best;
}

// A short name for any point, always tied to something the player can find on the map.
export function describePlace(battle, x, y) {
  const map = battle.map, P = placesOf(battle);
  x = clamp(x | 0, 0, map.w - 1); y = clamp(y | 0, 0, map.h - 1);
  const key = y * map.w + x, hit = P.cache.get(key); if (hit) return hit;
  const text = nameSpot(map, P, x + 0.5, y + 0.5); P.cache.set(key, text); return text;
}
function nameSpot(map, P, x, y) {
  const b = map.buildingAt(x, y);
  let near = null, nd = Infinity;
  for (const m of P.marks) { const d = markDist(m, x, y); if (d < nd) { nd = d; near = m; } if (b >= 0 && m.id === b) return m.name; }
  if (near && (b < 0 ? nd <= 6 : nd <= 1)) return near.name;
  const road = roadName(map, P, x, y);
  const thing = b >= 0 ? (map.kind === 'industrial' ? 'building' : map.kind === 'airfield' ? 'hut' : 'house') : featureAt(map, x, y);
  if (thing === 'road' && road && nd > 14) return road;
  if (near && nd <= 14) return `the ${thing} by ${near.name}`;
  if (near && nd <= 48) return `the ${thing} ${compass(near.x, near.y, x, y)} of ${near.name}`;
  if (b >= 0 && road) return `the ${thing} on ${road}`;
  const cx = map.w / 2, cy = map.h / 2, mid = Math.hypot((x - cx) / cx, (y - cy) / cy) < 0.28;
  return `the ${thing} in the ${mid ? 'centre' : compass(cx * 0.75, cy, x * 0.75, y)}`;
}
function featureAt(map, x, y) {
  const own = map.tile(x, y);
  if (own === T.BRIDGE) return 'bridge';
  if (own === T.ROAD) return 'road';
  let tree = 0, crops = 0, hard = 0, ruin = 0, hedge = 0;
  for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) {
    const t = map.tile(x + dx, y + dy);
    if (t === T.TREE || t === T.BUSH) tree++; else if (t === T.CROPS) crops++; else if (t === T.CONCRETE) hard++; else if (t === T.RUBBLE) ruin++; else if (t === T.HEDGE) hedge++;
  }
  if (tree >= 5) return 'woods';
  if (tree >= 2) return 'trees';
  if (crops >= 7 || own === T.CROPS) return 'field';
  if (ruin >= 6) return 'ruins';
  if (hedge >= 3 || own === T.HEDGE) return 'hedge';
  if (hard >= 10) return map.kind === 'airfield' ? 'runway' : 'yard';
  if (own === T.PAVEMENT) return 'street';
  return 'open ground';
}
// Roads are named after the map edge they lead to.
function roadName(map, P, x, y) {
  let on = false;
  for (let r = 0; r <= 9 && !on; r += 3) for (let k = 0; k < 8 && !on; k++) { const t = map.tile(x + Math.cos(k * Math.PI / 4) * r, y + Math.sin(k * Math.PI / 4) * r); if (t === T.ROAD || t === T.BRIDGE) on = true; }
  if (!on) return null;
  let best = null, bd = Infinity; for (const e of P.exits) { const d = Math.hypot(e.x - x, e.y - y); if (d < bd) { bd = d; best = e; } }
  return best ? `the ${best.edge} road` : null;
}

// Where the eyes of a squad are, which way they look and how far: `reach` is the distance at which they would only just find a man
// who walks in the open. For drawing what a selected squad can see, by the same rules the simulation uses.
export function eyesFor(battle, sq) {
  const v = sq.vehicleId && !sq.dismounted ? battle.vehicle(sq.vehicleId) : null, list = v ? [v] : sq.soldierIds.map(id => battle.soldier(id)), out = [];
  for (const o of list) { const e = o && senseOf(battle, o, sq); if (e && e.aware > 0.1) out.push({ x: e.x, y: e.y, up: e.up, facing: e.facing || 0, reach: e.range * e.light, wide: e.veh ? 0.55 : 0.9 }); }
  return out;
}
