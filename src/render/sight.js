// What the selected squads can see: a soft light on the ground, brighter where they are watching. It stops at walls, thins out in
// woods and smoke, and ends where a walking man in the open would no longer be noticed.
import { T, TILES } from '../data/tiles.js';
import { eyesFor } from '../tactical/intel.js';
import { roofAt, tallAt, EYE, STOREY, SMOKE_TOP } from '../tactical/height.js';
const RAYS = 150, STEP = 1, DIM = 0.16, KEEP = 0.3, MAX_SQUADS = 4; // seconds a drawing stays good

// How far you can look from (x, y) in one direction, in metres. The tile you stand in never blocks: you look out of your own window.
export function clearTo(map, x, y, a, reach) {
  const dx = Math.cos(a), dy = Math.sin(a), own = map.idx(x, y); let v = 1;
  for (let d = STEP; d <= reach; d += STEP) {
    const px = x + dx * d, py = y + dy * d; if (!map.inside(px, py)) return d - STEP; const i = map.idx(px, py); if (i === own) continue;
    const o = TILES[map.tiles[i]].opacity, smoke = map.smoke[i]; if (o >= 1) return d;
    v *= Math.pow(1 - o, STEP) * (smoke > 0.02 ? Math.pow(1 - Math.min(0.95, smoke * 0.6), STEP) : 1); if (v < DIM) return d;
  }
  return reach;
}
// From upstairs you look over things, and behind them lies ground you cannot see: the stretches that are visible, as [from, to] pairs.
// One sweep outwards. Something of height h at distance d hides the ground behind it up to d * (eyes - 1) / (eyes - h): walls and houses
// altogether, leaves and smoke a little. The answers agree with losHigh, which would have to walk the whole way again for every spot.
export function openGround(map, x, y, up, a, reach) {
  const dx = Math.cos(a), dy = Math.sin(a), z = EYE + up * STOREY, own = map.buildingAt(x, y), out = [], veils = []; let from = -1, dark = 0, inside = own, entry = 0, d = 1;
  for (; d <= reach; d++) {
    const px = x + dx * d, py = y + dy * d; if (!map.inside(px, py)) break;
    const i = map.idx(px, py), t = map.tiles[i], id = map.building[i], smoke = map.smoke[i], ruin = t === T.RUBBLE || t === T.CRATER; if (id !== inside) { inside = id; entry = d; }
    // What this spot hides behind it counts from the next one on: the spot itself is in plain sight.
    let on = d >= dark && !(id >= 0 && id === own); if (on && id >= 0 && !ruin && z + (1 - z) * entry / d > roofAt(map, id)) on = false; // its roof is in the way
    if (on && veils.length) { let v = 1; for (let k = veils.length - 2; k >= 0; k -= 2) if (veils[k] >= d) v *= veils[k + 1]; else if (veils[k] < d - 60) veils.splice(k, 2); on = v > DIM; }
    if (on && from < 0) from = d - 1; else if (!on && from >= 0) { out.push([from, d - 1]); from = -1; }
    const h = id >= 0 && !ruin ? (id === own ? Infinity : roofAt(map, id)) : tallAt(t), o = TILES[t].opacity, to = z > h ? d * (z - 1) / (z - h) : Infinity; if (o >= 1) dark = Math.max(dark, to); else if (o > 0) veils.push(to, 1 - o);
    if (smoke > 0.02) veils.push(z > SMOKE_TOP ? d * (z - 1) / (z - SMOKE_TOP) : Infinity, 1 - Math.min(0.95, smoke * 0.6)); if (dark === Infinity) { d++; break; }
  }
  if (from >= 0) out.push([from, Math.min(d - 1, reach)]); return out;
}
const HIGH_RAYS = 180, HALF = Math.PI / HIGH_RAYS * 1.02;
function wedges(map, e, round, front) {
  for (let i = 0; i < HIGH_RAYS; i++) {
    const a = i / HIGH_RAYS * Math.PI * 2 - Math.PI, watched = Math.abs(Math.atan2(Math.sin(a - e.facing), Math.cos(a - e.facing))) <= e.wide;
    for (const [p, q] of openGround(map, e.x, e.y, e.up, a, e.reach)) { const w = [[p, a - HALF], [q, a - HALF], [q, a + HALF], [p, a + HALF]].map(([r, t]) => [e.x + Math.cos(t) * r, e.y + Math.sin(t) * r]); round.push(w); if (watched) front.push(w); }
  }
}
// One outline for every pair of eyes: all round, and the part they are watching.
export function sightOf(battle, sq) {
  const eyes = eyesFor(battle, sq), round = [], front = [], seen = new Set(); let reach = 0;
  for (const e of eyes) {
    reach = Math.max(reach, e.reach); if (e.up) { if (seen.has(e.up)) continue; seen.add(e.up); wedges(battle.map, e, round, front); continue; } // one lookout a floor is enough to draw
    const all = [], cone = [[e.x, e.y]];
    for (let i = 0; i < RAYS; i++) { const a = i / RAYS * Math.PI * 2, d = clearTo(battle.map, e.x, e.y, a, e.reach); all.push([e.x + Math.cos(a) * d, e.y + Math.sin(a) * d]); }
    const n = Math.round(RAYS * e.wide / Math.PI); for (let i = 0; i <= n; i++) { const a = e.facing - e.wide + 2 * e.wide * i / n, d = clearTo(battle.map, e.x, e.y, a, e.reach); cone.push([e.x + Math.cos(a) * d, e.y + Math.sin(a) * d]); }
    round.push(all); front.push(cone);
  }
  return { round, front, reach, x: sq.x, y: sq.y };
}
export class Sight {
  constructor(battle) { this.battle = battle; this.known = new Map(); this.shown = 0; }
  // time: real seconds, so the picture also keeps up with a squad that is moved around before the start.
  draw(ctx, xf, view, time, dt, night = 0) {
    const ids = [...view.selected].filter(id => { const q = this.battle.squad(id); return q && q.side === 'blue' && q.active !== false; }).slice(0, MAX_SQUADS);
    for (const id of this.known.keys()) if (!ids.includes(id)) this.known.delete(id);
    this.shown = ids.length ? Math.min(1, this.shown + dt * 5) : 0; if (!ids.length) return;
    const X = x => xf.ox + x * xf.scale, Y = y => xf.oy + y * xf.scale, base = ctx.globalAlpha * this.shown, trace = lists => { ctx.beginPath(); for (const p of lists) { ctx.moveTo(X(p[0][0]), Y(p[0][1])); for (let i = 1; i < p.length; i++) ctx.lineTo(X(p[i][0]), Y(p[i][1])); ctx.closePath(); } };
    ctx.save();
    for (const id of ids) {
      const q = this.battle.squad(id); let s = this.known.get(id); if (!s || time - s.at > KEEP || time < s.at) { s = { ...sightOf(this.battle, q), at: time }; this.known.set(id, s); } if (!s.round.length) continue;
      const light = ctx.createRadialGradient(X(s.x), Y(s.y), 0, X(s.x), Y(s.y), Math.max(1, s.reach * xf.scale)); light.addColorStop(0, 'rgba(214,232,250,1)'); light.addColorStop(0.55, 'rgba(206,226,248,0.8)'); light.addColorStop(1, 'rgba(196,218,244,0.3)');
      ctx.fillStyle = light; ctx.globalAlpha = base * (0.13 + night * 0.08) / Math.sqrt(ids.length); trace(s.round); ctx.fill('nonzero'); ctx.globalAlpha = base * (0.21 + night * 0.1) / Math.sqrt(ids.length); trace(s.front); ctx.fill('nonzero');
    }
    ctx.restore();
  }
}
