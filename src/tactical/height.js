// Upper floors. A soldier's `up` is the floor he is on: 0 the ground, 1 one flight up, and so on. All floors of a house have the
// same rooms and windows, so the map stays flat; only sight, shots and shells look at how high somebody stands.
//
// From upstairs you see over hedges, walls and lower roofs, and shoot down behind cover. You are harder to hit from the street.
// But it takes time to come down, a shell on the roof finds the top floor first, and a house can come down under you.
import { T, TILES } from '../data/tiles.js';
import { clamp, dist } from '../core/math.js';

export const STOREY = 3, EYE = 1.5, MAX_UP = 4;     // metres a floor, height of the eyes, highest useful floor above the ground
const STAIRS_UP = 2.6, STAIRS_DOWN = 1.7, FLEE_DOWN = 1; // seconds a floor
const HIGH = new Float32Array(TILES.length).fill(0); // how high things stand outdoors, in metres
for (const [id, h] of [[T.WALL, 2.4], [T.WINDOW, 2.4], [T.DOOR, 2.4], [T.TREE, 7], [T.BUSH, 1.4], [T.HEDGE, 1.7], [T.CROPS, 1.1], [T.CONTAINER, 2.6], [T.WRECK, 1.7], [T.FENCE, 1.3], [T.BREACH, 1]]) HIGH[id] = h;
export const SMOKE_TOP = 6;

export const upOf = o => o.up || 0;
export const eyes = o => EYE + upOf(o) * STOREY;
const floorsAt = (map, id) => { if (!map.storeys) { map.storeys = new Map(); for (const b of map.buildings) map.storeys.set(b.id, b.floors || 1); } return map.storeys.get(id) || 1; };
export const roofAt = (map, id) => floorsAt(map, id) * STOREY + 0.4, tallAt = tile => HIGH[tile]; // how high a house and how high a thing outdoors stands
export const floorsHere = (map, x, y) => { const id = map.buildingAt(x, y); return id < 0 ? 0 : floorsAt(map, id); };

// Sight from (x0, y0) at height z0 to (x1, y1) at height z1: 1 clear, 0 blocked. The same as map.los, but it can pass over things.
export function losHigh(map, x0, y0, z0, x1, y1, z1) {
  const ax = Math.floor(x0), ay = Math.floor(y0), bx = Math.floor(x1), by = Math.floor(y1), len = dist(x0, y0, x1, y1) || 1e-6, ia = map.buildingAt(x0, y0); let v = 1, inside = ia, over = ia >= 0 && z0 > roofAt(map, ia); // over: a helicopter above the roof
  if (ia >= 0 && ia === map.buildingAt(x1, y1) && Math.abs(z0 - z1) > 1) return len < 4 ? 0.5 : 0; // another floor of the same house: only by the stairs
  map.trace(x0, y0, x1, y1, (tx, ty, m, at) => {
    if (!map.inside(tx, ty)) { v = 0; return true; }
    const i = ty * map.w + tx, z = z0 + (z1 - z0) * Math.min(1, (at + m * 0.5) / len), id = map.building[i], t = map.tiles[i];
    if (id >= 0 && t !== T.RUBBLE && t !== T.CRATER) {
      const above = z > floorsAt(map, id) * STOREY + 0.4; if (id === inside && above !== over) { v = 0; return true; } inside = id; over = above; // through a roof nobody sees
      if (above) return false;
    } else { inside = -1; if (z > HIGH[t] && map.smoke[i] <= 0.02) return false; }
    const s = map.smoke[i]; if (s > 0.02 && z < SMOKE_TOP) v *= Math.pow(1 - Math.min(0.95, s * 0.6), m);
    if (!((tx === ax && ty === ay) || (tx === bx && ty === by)) && (id >= 0 || z <= HIGH[t])) { const o = TILES[t].opacity; if (o >= 1) { if (m > 0.05) { v = 0; return true; } } else if (o > 0) v *= Math.pow(1 - o, m); }
    if (v < 0.03) { v = 0; return true; }
    return false;
  });
  return v;
}
// First thing that stops a bullet on that line, or null.
export function stopHigh(map, x0, y0, z0, x1, y1, z1) {
  const ax = Math.floor(x0), ay = Math.floor(y0), len = dist(x0, y0, x1, y1) || 1e-6; let hit = null, inside = map.buildingAt(x0, y0), over = inside >= 0 && z0 > roofAt(map, inside);
  map.trace(x0, y0, x1, y1, (tx, ty, m, at) => {
    if (tx === ax && ty === ay) return false; if (!map.inside(tx, ty)) return false;
    const i = ty * map.w + tx, z = z0 + (z1 - z0) * Math.min(1, (at + m * 0.5) / len), id = map.building[i], t = map.tiles[i]; let stop = false;
    if (id >= 0 && t !== T.RUBBLE && t !== T.CRATER) { const above = z > floorsAt(map, id) * STOREY + 0.4; stop = id === inside && above !== over; inside = id; over = above; if (!above && TILES[t].solid && m > 0.05) stop = true; }
    else { inside = -1; if (TILES[t].solid && m > 0.05 && z <= HIGH[t]) stop = true; }
    if (stop) hit = { x: x0 + (x1 - x0) * at / len, y: y0 + (y1 - y0) * at / len, tx, ty }; return stop;
  });
  return hit;
}
// Between two people or vehicles. Everybody on the ground: the plain, quick way.
export const losBetween = (map, a, b) => (a.up || b.up ? losHigh(map, a.x, a.y, eyes(a), b.x, b.y, eyes(b)) : map.los(a.x, a.y, b.x, b.y));
export const stopBetween = (map, a, b) => (a.up || b.up ? stopHigh(map, a.x, a.y, eyes(a), b.x, b.y, eyes(b)) : map.bulletStop(a.x, a.y, b.x, b.y));
// From somebody to a spot on the ground.
export const losTo = (map, a, x, y) => (a.up ? losHigh(map, a.x, a.y, eyes(a), x, y, 1) : map.los(a.x, a.y, x, y));
export const stopTo = (map, a, x, y) => (a.up ? stopHigh(map, a.x, a.y, eyes(a), x, y, 1) : map.bulletStop(a.x, a.y, x, y));

// What height does to one shot. Shooting down looks over the wall somebody hides behind; shooting up finds mostly window sill.
export const coverFrom = (map, e, sh) => {
  const c = map.cover(e.x, e.y, sh.x, sh.y), dz = (upOf(sh) - upOf(e)) * STOREY; if (dz <= 0 || c <= 0) return c;
  return map.buildingAt(e.x, e.y) >= 0 ? c : c * (1 - clamp(dz / (dist(sh.x, sh.y, e.x, e.y) || 1) * 1.7, 0, 0.6));
};
export const aimAt = (e, sh) => (upOf(e) > upOf(sh) ? 0.8 : upOf(sh) > upOf(e) ? 1.08 : 1);
export const lookout = o => 1 + 0.05 * Math.min(3, upOf(o)); // people upstairs notice more, further away. Small: looking over everything does most of it, and more would start every battle in its first seconds
// Shells: one that lands on the house itself is for the top floors, one in the street for the ground floor.
export function shellOn(map, s, x, y, kind) {
  const id = map.buildingAt(s.x, s.y); if (id < 0) return 1; const n = floorsAt(map, id), steep = kind === 'he' || kind === 'bomb' || kind === 'salvo';
  if (!steep || map.buildingAt(x, y) !== id) return 1 / (1 + upOf(s) * 0.5);
  const below = n - 1 - upOf(s); if (kind === 'salvo') return below <= 0 ? 0.4 : 0.12; return kind === 'bomb' ? 1 : below <= 0 ? 1.25 : Math.max(0.3, 1 - below * 0.3); // floors overhead soak it up
}

// ---- Going up and down -------------------------------------------------------------------------------------
// Nobody has to order this. Whoever settles in a house takes the floors that suit him: snipers high, machine guns one or two flights
// up, half a rifle team at the first floor windows and the rest by the door. Launchers and mortars need the ground.
const TOP_FOR = { sniper: MAX_UP, mg: 2, drone: 3 }, STAYS = new Set(['at', 'mortar']);
export function wantedFloor(b, s, sq, top) {
  if (top < 1 || sq.keepDown || STAYS.has(sq.def.role) || sq.kind === 'vehicle' || sq.task) return 0;
  if (sq.type === 'drone') return Math.min(top, TOP_FOR.drone); if (TOP_FOR[sq.def.role]) return Math.min(top, TOP_FOR[sq.def.role]);
  return s.slot % 5 < 2 ? 0 : Math.min(top, 1);
}
const foesInside = (b, s, id) => b.soldiers.some(e => e.side !== s.side && !e.crew && (e.state === 'ok' || e.state === 'pinned') && b.map.buildingAt(e.x, e.y) === id);
const RESTING = new Set(['defend', 'ambush', 'hold', 'fire']);
// At once, for men who are placed before the battle.
export function takeFloors(b, sq) {
  for (const id of sq.soldierIds) { const s = b.soldier(id); if (!s || s.crew) continue; s.up = wantedFloor(b, s, sq, Math.min(MAX_UP, floorsHere(b.map, s.x, s.y) - 1)); s.climb = 0; }
}
// One step for one man. True while he is on the stairs because he has somewhere to go: nobody walks off from the third floor.
export function stairs(b, s, sq, dt, hurt) {
  const map = b.map, id = map.buildingAt(s.x, s.y);
  if (!s.up && !(id >= 0 && sq.settled && !s.path)) { s.climb = 0; return false; }
  const n = id < 0 ? 0 : floorsAt(map, id), t = map.tile(s.x, s.y), leaving = !!s.path && !s.path.slice(s.pi).every(p => map.buildingAt(p.x, p.y) === id);
  if (s.up && (id < 0 || t === T.RUBBLE || t === T.CRATER)) { const fell = s.up; s.up = 0; s.climb = 0; if (hurt) hurt(s, 22 + fell * 16); return false; } // the floor went from under him
  if (!leaving && (s.path || s.state === 'panicked')) { return false; }
  let want = leaving || s.state === 'broken' ? 0 : !sq.settled || !RESTING.has(sq.order.type) ? s.up : wantedFloor(b, s, sq, Math.min(MAX_UP, n - 1));
  if ((want || s.up) && !leaving && (b.tick + s.beat) % 5 === 0) s.foeIn = foesInside(b, s, id); if (s.foeIn && s.state === 'ok') want = 0; // the fight is downstairs
  if (want === s.up) { s.climb = 0; return false; }
  const down = want < s.up; s.climb += dt; if (s.climb < (down ? (s.state === 'ok' ? STAIRS_DOWN : FLEE_DOWN) : STAIRS_UP)) return leaving; s.climb = 0; s.up += down ? -1 : 1; return leaving && s.up > 0;
}
export const upstairs = (b, sq) => sq.soldierIds.reduce((m, id) => { const s = b.soldier(id); return s && !s.crew && s.state !== 'dead' && s.state !== 'gone' ? Math.max(m, upOf(s)) : m; }, 0);
