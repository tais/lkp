// The air war on the map: drones that circle, missiles on a rope of smoke, the Patriots that go for both, and runways that are shut.
// It draws from skies(world), from what the game was told in an event (droneShot), and from nothing else. Without an air war it draws nothing.
// What stays on the map is thin and quiet. What is over in a few seconds may be worth looking at. All of it stands still with the clock.
import { TAU, clamp, lerp, smooth, dist } from '../core/math.js';
import { SELECTED } from '../core/constants.js';
import { AIR, skies } from '../world/air.js';
import { calmMotion } from './camera.js';
import { RED_PENCIL, pencilCircle, pencilLine, pencilText } from './pencil.js';
import { INK, PRINT, placesOf, placeSpot, signScale, worksRadius } from './places.js';

const PEN = { blue: '#2f5f96', red: RED_PENCIL }, SMOKE = { blue: '#cfe0f2', red: '#f6cdbf' }, PALE = 'rgba(240,233,216,0.75)', LAP = 30, CAP = 24; // LAP: seconds for one round over a town, CAP: px before the target where a missile waits for its end
const LIFE = { air: 2.8, guns: 4.6, crater: 3.6, field: 2.4, dust: 2.2, pop: 0.9 }, states = new WeakMap(), rnd = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return v - Math.floor(v); };
const town = (world, id) => world.territories.find(t => t.id === id), seedOf = id => [...String(id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7), line = (ctx, pts) => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); };
const dot = (ctx, x, y, r, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, TAU); ctx.fill(); };
const both = (ctx, pts) => { ctx.beginPath(); for (const k of [1, -1]) { pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y * k) : ctx.moveTo(x, y * k))); ctx.closePath(); } };

// ---------- what goes on up there ----------
const stateOf = world => { let s = states.get(world); if (!s) states.set(world, s = { at: null, clock: 0, sky: null, missiles: new Map(), drones: new Map(), shots: [], booms: [], cues: [] }); return s; };
export const skyOf = world => (world.air ? stateOf(world).sky || skies(world) : skies(world));
// What the game should let us hear since it last asked: 'missile' for everything that is fired, 'boomBig' and 'boom' for what goes up.
export const skyCues = world => { const s = states.get(world), out = s ? s.cues : []; if (s) s.cues = []; return out; };
// Is a Patriot's missile on its way to something over this town? Then nobody knows yet how it ends.
export const undecided = (world, id) => { const s = states.get(world); return !!s && s.shots.some(q => q.town === id && s.clock < q.at + q.dur); };
// A Patriot fires at the drone over a town. The game knows it from the event, and a drone that was hit flies on until it is reached.
export function droneShot(world, { townId, side, from, hit }) {
  const s = states.get(world), d = s && [...s.drones.values()].find(q => q.side === side && q.to === townId && !q.dead); if (!d || !from) return; d.dead = hit; s.shots.push({ from, hit, town: townId, at: s.clock, dur: 1.4, d }); s.cues.push('missile');
}
// Where a missile is after a share k of its way, in world units: a gentle bend, so that two on the same way lie beside each other. Ours for a runway goes for the runway.
function spotOf(world, r, k, zoom) {
  const a = r.a ||= town(world, r.from), b = r.b ||= town(world, r.to), dx = b.x - a.x, dy = b.y - a.y, bend = Math.sin(k * Math.PI) * 0.07 * (r.seed % 2 ? 1 : -1) * (1 + (r.seed % 3) * 0.4), q = r.aim === 'runway' ? strip(world, r.to, zoom) : [0, 0], e = smooth(0.55, 1, k);
  return [a.x + dx * k - dy * bend + q[0] * e, a.y + dy * k + dx * bend + q[1] * e];
}
// The middle of a runway, from its town, in world units. In the countryside it is the real one.
function strip(world, id, zoom) { if (zoom > 9) return [0, 1]; const place = placesOf(world).get(id); if (!place) return [0, 0]; const q = placeSpot(place, zoom); return [q.x / zoom, (q.y + 5.4 * q.V) / zoom]; }
function boom(s, kind, [x, y], late = 0, seed = s.booms.length + s.clock * 7) { s.booms.push({ kind, x, y, at: s.clock + late, seed }); if (!late) s.cues.push(kind === 'guns' || kind === 'crater' ? 'boomBig' : 'boom'); }
function impact(world, s, r, zoom) {
  const t = town(world, r.to), z = Math.max(0.2, zoom), V = 21 / z; if (r.end === 'down') { r.flak = s.clock; boom(s, 'air', spotOf(world, r, r.k, zoom)); return; } if (r.end === 'unseen') return boom(s, 'dust', [t.x, t.y]);
  if (r.end === 'empty') return boom(s, 'field', [t.x + (r.seed % 2 ? 44 : -44) / z, t.y - 4 / z]); if (r.aim !== 'runway' && !s.sky.runways.some(q => q.territoryId === t.id && q.side === 'blue' && r.side === 'red' && q.left > AIR.closed - 0.3)) return boom(s, 'guns', [t.x, t.y - 5 / z]);
  const [x, y] = strip(world, t.id, zoom); [-0.75, -0.25, 0.25, 0.75].forEach((k, i) => boom(s, 'crater', [t.x + x + k * V, t.y + y - k * V * 0.2], i * 0.13, r.seed + i));
}
// One step for every picture. Two views of the map share it. view.pace: hours of the world in a second, view.still: the clock stands still.
function advance(world, view, time, zoom) {
  const s = stateOf(world), gap = s.at === null ? 9 : time - s.at; if (!gap) return s; if (gap < 0 || gap > 1) { s.missiles.clear(); s.drones.clear(); s.shots = []; s.booms = []; } // he was away: nothing is shown twice
  const dt = view.still ? 0 : clamp(gap, 0, 0.25), pace = (view.pace || 0) / AIR.flight, ease = k => 1 - Math.exp(-dt * k), live = new Set(); s.at = time; s.clock += dt; const sky = s.sky = skies(world);
  for (const m of sky.missiles) {
    live.add(m.id); let r = s.missiles.get(m.id); if (!r) { s.missiles.set(m.id, r = { ...m, seed: seedOf(m.id), born: m.k < 0.05 ? s.clock : -9, told: m.shots.length, over: !!m.end }); if (m.k < 0.05) s.cues.push('missile'); }
    if (r.over) continue; const left = pace ? (1 - m.k) / pace : 4, dur = clamp(left * 0.45, 0.35, 1.5), wait = Math.min(0.5, left * 0.12); m.shots.slice(r.told).forEach((q, i) => { s.shots.push({ from: q.from, hit: q.hit, town: m.to, at: s.clock + i * wait, dur, r }); r.doomed ||= q.hit; s.cues.push('missile'); }); r.told = m.shots.length;
    if (!r.doomed) r.k += (m.k - r.k) * ease(4); if (m.end && !r.doomed) { r.end = m.end; r.over = true; impact(world, s, r, zoom); }
  }
  for (const [id, r] of s.missiles) { if (!live.has(id) && (!r.doomed || r.over) && !(s.clock - r.flak < 0.5)) { s.missiles.delete(id); continue; } const a = town(world, r.from), b = town(world, r.to); if (!r.over) r.k = Math.max(0, Math.min(1 - CAP / Math.max(60, dist(a.x, a.y, b.x, b.y) * zoom), r.k + pace * dt)); }
  const seen = new Set(); for (const d of sky.drones) {
    seen.add(d.id); const t = town(world, d.to); let r = s.drones.get(d.id); if (!r) s.drones.set(d.id, r = { x: d.x, y: d.y, wide: d.over ? 1 : 0, turn: seedOf(d.id) % 6, h: Math.atan2(t.y - d.y, t.x - d.x) }); if (r.dead) continue;
    Object.assign(r, { id: d.id, side: d.side, to: d.to, over: d.over, left: d.left }); const k = d.over ? ease(3) : ease(8); r.x += (d.x - r.x) * k; r.y += (d.y - r.y) * k; r.wide += ((d.over ? 1 : 0) - r.wide) * ease(1.2); if (d.over) r.turn += dt * TAU / LAP;
    const h = d.over ? noseOf(r) : Math.atan2(t.y - r.y, t.x - r.x); r.h += Math.atan2(Math.sin(h - r.h), Math.cos(h - r.h)) * ease(2.2); if (gap === 9 || calmMotion()) r.h = h;
  }
  for (const [id, r] of s.drones) if (!seen.has(id) && !r.dead) s.drones.delete(id);
  for (const q of s.shots) if (!q.done && s.clock >= q.at + q.dur) {
    q.done = true; const at = q.r ? spotOf(world, q.r, q.r.k, zoom) : placeOf(q.d, zoom); if (!q.hit) continue; boom(s, 'air', at); if (q.r) { q.r.over = true; q.r.end = 'down'; } else s.drones.delete(q.d.id);
  }
  s.shots = s.shots.filter(q => s.clock < q.at + q.dur + 2.6); s.booms = s.booms.filter(b => s.clock < b.at + LIFE[b.kind]); return s;
}
// His goes round on the other side of the town. The nose points where it is going, on the same side.
const sideOf = r => r.turn + (r.side === 'red' ? Math.PI : 0), noseOf = r => Math.atan2(Math.cos(sideOf(r)) * 0.55, -Math.sin(sideOf(r)));
// A drone on its round, in world units: between the counters above the town and what is written below it. With calm motion it stands beside it.
function placeOf(r, zoom) { const S = signScale(zoom), a = calmMotion() ? (r.side === 'red' ? 2.75 : 0.35) : sideOf(r), near = smooth(2, 20, zoom); return [r.x + Math.cos(a) * lerp(62, 156, near) * S * r.wide / zoom, r.y + (Math.sin(a) * lerp(29, 98, near) + 9 * (1 - near)) * S * r.wide / zoom]; }

// ---------- the drawings ----------
const HULL = [[8.8, 0], [7.8, -1.3], [4.6, -1.5], [-9.6, -0.7], [-9.6, 0.7], [4.6, 1.5], [7.8, 1.3]], WINGS = [[1.9, -1], [1.3, -13.4], [0, -13.4], [-1.2, -1]], VTAIL = [[-6.8, -0.5], [-9.2, -4.6], [-10.6, -4.6], [-9.3, -0.4]];
// From above, nose along `angle`: a glider with a propeller behind it. ring: it is chosen.
export function drawDrone(ctx, x, y, s, angle, { side = 'blue', halo = null, ring = null, spin = 0 } = {}) {
  const all = draw => { line(ctx, HULL); ctx.closePath(); draw(); both(ctx, WINGS); draw(); both(ctx, VTAIL); draw(); }, edge = (c, w) => { ctx.strokeStyle = c; ctx.lineWidth = w / s; all(() => ctx.stroke()); }; ctx.save(); ctx.lineJoin = 'round';
  ctx.save(); ctx.translate(x + 4 * s, y + 7 * s); ctx.rotate(angle); ctx.scale(s, s); ctx.fillStyle = 'rgba(24,26,20,0.2)'; all(() => ctx.fill()); ctx.restore(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(s, s);
  if (ring) { edge(INK, 5.6); edge(ring, 4); edge(INK, 1.4); } else { if (halo) edge(halo, 3.4); edge(INK, 1.7); } ctx.fillStyle = PRINT[side]; all(() => ctx.fill()); dot(ctx, 6.6, 0, 1, '#f4f1e4');
  ctx.strokeStyle = INK; ctx.lineWidth = 0.9; const r = 2.6 * Math.cos(spin); line(ctx, [[-10.2, -r], [-10.2, r]]); ctx.stroke(); ctx.restore();
}
const BODY = [[14.5, 0], [12.6, -1.6], [10, -2.1], [-10, -2.1], [-10.8, 0], [-10, 2.1], [10, 2.1], [12.6, 1.6]], FINS = [[1.6, -1.8], [-0.6, -8], [-3.4, -8], [-3, -1.8]], TAILS = [[-6.8, -1.8], [-9, -5.2], [-11, -5.2], [-10, -1.6]];
function drawDart(ctx, x, y, s, angle, side, { halo, flame = 1, high = 1 }) {
  const all = draw => { line(ctx, BODY); ctx.closePath(); draw(); both(ctx, FINS); draw(); both(ctx, TAILS); draw(); }; ctx.save(); ctx.lineJoin = 'round';
  ctx.save(); ctx.translate(x + 3 * s * high, y + 8 * s * high); ctx.rotate(angle); ctx.scale(s, s); ctx.fillStyle = 'rgba(24,26,20,0.22)'; all(() => ctx.fill()); ctx.restore(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(s, s);
  const base = ctx.globalAlpha; ctx.globalAlpha = base * 0.35; dot(ctx, -13, 0, 9 * flame, '#ffc55a'); ctx.globalAlpha = base; for (const [c, l, w] of [['#e8641e', 13, 2.8], ['#ffd36b', 8.5, 1.9], ['#fffbe6', 4.6, 1.1]]) { ctx.fillStyle = c; line(ctx, [[-10, -w], [-10.6 - l * flame, 0], [-10, w]]); ctx.closePath(); ctx.fill(); }
  ctx.strokeStyle = halo; ctx.lineWidth = 3.6 / s; all(() => ctx.stroke()); ctx.strokeStyle = INK; ctx.lineWidth = 1.8 / s; all(() => ctx.stroke()); ctx.fillStyle = PRINT[side]; all(() => ctx.fill()); ctx.fillStyle = '#f4f1e4'; ctx.fillRect(5.4, -2.1, 2.4, 4.2); ctx.restore();
}
// Smoke along a line: at(d) gives the point d px behind the head. The puffs lie where they were left, they do not travel along. old(d): 0 fresh, 1 gone.
function rope(ctx, at, head, long, old, color, w, seed) {
  const step = 4, first = Math.floor(head / step), base = ctx.globalAlpha, puffs = []; for (let j = 0; j * step < long; j++) { const n = first - j; if (n < 0) break; const d = head - n * step, a = old(d); if (a >= 1) break; if (a > 0.3 && n % 2) continue; const [x, y] = at(d), r = w * (0.6 + 1.7 * Math.sqrt(a)) * (0.78 + 0.5 * rnd(n, seed)) * (a > 0.3 ? 1.32 : 1); puffs.push([x + (rnd(n, seed + 1) - 0.5) * r * 1.5 * a, y + (rnd(n, seed + 2) - 0.5) * r * 1.5 * a - a * w * 1.6, r, (1 - a) ** 0.8]); }
  for (const [x, y, r, a] of puffs) { ctx.globalAlpha = base * a * 0.55; dot(ctx, x + r * 0.22, y + r * 0.4, r * 1.16, '#4a463d'); } for (const [x, y, r, a] of puffs) { ctx.globalAlpha = base * a; dot(ctx, x, y, r * 0.86, color); } ctx.globalAlpha = base;
}
const KIND = { // r: size of the fire, n: puffs of smoke, up: how far they rise, bits: pieces that fly off, cook: what goes up a moment later
  air: { r: 13, smoke: ['#4d4a42', '#8f8a7d'], n: 14, up: 10, bits: 16 }, guns: { r: 21, smoke: ['#1f1e1a', '#4a4640'], n: 30, up: 62, bits: 20, cook: [0.6, 0.95, 1.5] }, crater: { r: 12, smoke: ['#57503f', '#8d8166'], n: 11, up: 34, bits: 9 },
  field: { r: 7, smoke: ['#7a6440', '#a78c5d'], n: 10, up: 18, bits: 7 }, dust: { r: 6, smoke: ['#8b8472', '#b5ad98'], n: 9, up: 16, bits: 0 }, pop: { r: 4, smoke: ['#6f6b60', '#97917f'], n: 4, up: 3, bits: 0 },
};
function burst(ctx, x, y, S, t, { r, smoke, n, up, bits, cook = [] }, life, seed, calm) {
  const base = ctx.globalAlpha, R = r * S, set = a => { ctx.globalAlpha = base * clamp(a, 0, 1); }, fire = calm ? (t < 0.8 ? 0.2 : 9) : t; ctx.save(); ctx.lineCap = 'round';
  if (fire < 0.22) { set(0.55 * (1 - fire / 0.22)); dot(ctx, x, y, R * 3.4, '#fff3cf'); }
  for (let i = 0; i < n; i++) { const from = calm ? 0 : 0.1 + (i / n) ** 2 * life * 0.36, a = calm ? 0.3 + 0.7 * t / life : (t - from) / (life - from); if (a <= 0 || a >= 1) continue; const m = calm ? 0.45 : a, w = rnd(i, seed) - 0.5, h = 0.5 + rnd(i, seed + 3) * 0.7; set(0.82 * smooth(0, 0.07, a) * (1 - smooth(0.4, 1, a))); const px = x + (w * r * 1.7 + m * (14 + 24 * h)) * S, py = y - m * up * h * S + (rnd(i, seed + 5) - 0.6) * R * 0.6, q = R * (0.4 + 0.5 * Math.sqrt(m)) * (0.55 + 0.6 * rnd(i, seed + 7)); dot(ctx, px, py, q, smoke[0]); ctx.globalAlpha *= 0.55; dot(ctx, px - q * 0.2, py - q * 0.26, q * 0.68, smoke[1]); }
  if (!calm && t < 0.75) { const q = t / 0.75, e = 1 - (1 - q) ** 3; for (const [c, w] of [['rgba(28,31,26,0.7)', 3.6], ['#fff8e2', 2]]) { set((1 - q) * 0.9); ctx.strokeStyle = c; ctx.lineWidth = w * (1.2 - q); ctx.beginPath(); ctx.arc(x, y, R * (0.7 + 2.5 * e), 0, TAU); ctx.stroke(); } }
  if (!calm && t < 1.5) for (let i = 0; i < bits; i++) { const q = rnd(i, seed + 11) * TAU, v = (26 + 60 * rnd(i, seed + 13)) * S * (r / 16), at = u => [x + Math.cos(q) * v * (1 - Math.exp(-u * 2.6)), y + Math.sin(q) * v * 0.85 * (1 - Math.exp(-u * 2.6)) + 26 * S * u * u], a = 1 - t / (0.7 + 0.8 * rnd(i, seed + 15)); if (a <= 0 || t < 0.07) continue; set(a * 0.55); ctx.strokeStyle = '#6a6459'; ctx.lineWidth = 2.4 * S; line(ctx, [at(Math.max(0, t - 0.2)), at(Math.max(0, t - 0.09)), at(t)]); ctx.stroke(); set(a); const [bx, by] = at(t); dot(ctx, bx, by, 1.5 * S, t < 0.6 ? '#ffb347' : '#3a2a18'); }
  if (fire < 0.85) { // it boils: hot in the middle, soot at the rim
    const g = 0.5 + 0.6 * smooth(0, 0.3, fire); for (const [k, c, on, off] of [[1.25, '#7d2f12', 0.12, 0.85], [1.1, '#e0601c', 0.02, 0.66], [0.8, '#ffb03c', 0, 0.44], [0.5, '#fffbe6', 0, 0.3]]) { const a = 1 - smooth(off * 0.55, off, fire); if (a <= 0 || fire < on) continue; set(a); for (let i = 0; i < 8; i++) { const q = i / 7 * TAU + seed, d = i ? R * 0.5 * g * (0.8 + 0.4 * rnd(i, seed + 8)) : 0; dot(ctx, x + Math.cos(q) * d, y + Math.sin(q) * d * 0.85 - fire * R * 0.5, R * k * g * (0.36 + 0.3 * rnd(i, seed + 9) + 0.05 * Math.sin(fire * 21 + i * 2)), c); } }
    if (fire > 0.16) for (let i = 0; i < 6; i++) { const q = i * 1.05 + seed; set(0.62 * smooth(0.16, 0.42, fire)); dot(ctx, x + Math.cos(q) * R * 0.95, y + Math.sin(q) * R * 0.8 - fire * R * 0.8, R * (0.2 + 0.32 * rnd(i, seed + 4)) * (1 + fire * 0.5), smoke[0]); }
  }
  ctx.restore(); if (!calm) cook.forEach((c, i) => { if (t > c && t < c + 1.1) burst(ctx, x + (rnd(i, seed + 21) - 0.5) * R * 1.7, y - rnd(i, seed + 23) * R * 0.7, S, t - c, { r: 8, smoke, n: 0, up: 0, bits: 9 }, 1.2, seed + 31 + i, false); });
}

// ---------- on the map ----------
// Under the signs, the counters and the names: the circles of the drones, the way and the target of a missile, and the runways that are closed. Our own circle
// only while the drone is chosen or under the mouse, its aircraft or its counter.
export function drawSkyUnder(ctx, layer, { world, view, time, camera, X, Y }) {
  if (!world.air) return; const s = advance(world, view, time, camera.zoom), { S } = layer, { zoom } = camera, far = AIR.sight * zoom, hover = view.hover && view.hover.kind === 'group' ? view.hover.id : null;
  if (zoom < 4) for (const d of s.drones.values()) { const t = town(world, d.to), on = layer.chosen.has(d.id) || hover === d.id; if (d.dead || (d.side === 'blue' ? !on : !d.over)) continue; pencilCircle(ctx, X(t.x), Y(t.y), far, { color: PEN[d.side], seed: 'eye', width: d.side === 'blue' ? 1.9 : 1.5, wobble: 1.4, halo: PALE, alpha: d.side === 'blue' ? (d.over ? 0.95 : 0.55) : 0.62 }); }
  for (const r of s.missiles.values()) { // the way it still has to go, and the cross on the town it flies to
    if (r.over) continue; const b = town(world, r.to), tx = X(b.x), ty = Y(b.y), way = Array.from({ length: 13 }, (_, i) => spotOf(world, r, 1 - i / 12 * (1 - r.k), zoom)).map(p => [X(p[0]), Y(p[1])]).filter(p => dist(p[0], p[1], tx, ty) > 27 * S); if (zoom < 9 && way.length > 1) { ctx.setLineDash([2, 6]); for (const [w, col] of [[3.6, PALE], [1.5, PEN[r.side]]]) { ctx.strokeStyle = col; ctx.lineWidth = w; line(ctx, way); ctx.stroke(); } ctx.setLineDash([]); }
    const c = Math.max(15, worksRadius(b) * 1.16 + 2) * S; for (const [w, col] of [[4.6, layer.edge()], [2.3, PEN[r.side]]]) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); for (const [u, v] of [[1, 0], [-1, 0], [0, -1]]) { ctx.moveTo(tx + u * c, ty + v * c); ctx.lineTo(tx + u * (c + 9 * S), ty + v * (c + 9 * S)); } ctx.stroke(); }
  }
  for (const q of s.sky.runways) { // a cross over it, and for how long
    const t = town(world, q.territoryId), [dx, dy] = strip(world, t.id, zoom), x = X(t.x + dx), y = Y(t.y + dy), ink = PEN[q.side === 'blue' ? 'red' : 'blue'], r = zoom > 9 ? 0.55 * zoom : 9.5 * S, wide = r * 1.45, halo = layer.ground ? 'rgba(20,24,18,0.7)' : 'rgba(246,241,226,0.95)';
    for (const k of [1, -1]) pencilLine(ctx, [[x - wide, y - r * k], [x + wide, y + r * k]], { color: ink, seed: `${t.id}${k}`, width: 2.8, edge: 3.2, wobble: 0.8, halo }); pencilText(ctx, `${Math.max(1, Math.round(q.left))} h`, x + wide + 4 * S, y + 1, { color: layer.ground ? (q.side === 'blue' ? '#ff8d78' : '#b7d6f6') : ink, size: 14.5 * S, halo, rot: 0 });
  }
}
// Over everything: aircraft, missiles and what becomes of them. Leaves layer.wings, where our aircraft can be clicked.
export function drawSkyOver(ctx, layer, { world, view, time, camera, X, Y }) {
  layer.wings = []; if (!world.air) return; const s = advance(world, view, time, camera.zoom), { zoom } = camera, S = layer.S, L = S * (1 + 0.7 * smooth(0.9, 8, zoom)), calm = calmMotion(), halo = layer.edge(), m = view.mouse, T = calm ? 0 : s.clock, screen = p => [X(p[0]), Y(p[1])];
  const under = (x, y) => m && Math.abs(m.sx - x) < 13 * L && Math.abs(m.sy - y) < 13 * L, name = id => (town(world, id) || {}).name; ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const r of s.missiles.values()) {
    if (r.over) continue; const a = town(world, r.from), b = town(world, r.to), len = Math.max(1, dist(a.x, a.y, b.x, b.y) * zoom), at = k => screen(spotOf(world, r, clamp(k, 0, 1), zoom)), [x, y] = at(r.k), [px, py] = at(r.k + 0.004), ang = r.k > 0.995 ? r.ang || 0 : Math.atan2(py - y, px - x); r.ang = ang;
    const born = s.clock - r.born; if (born < 2.4 && !calm) { const [ox, oy] = at(0); for (let i = 0; i < 12; i++) { const g = clamp(born / (1.2 + rnd(i, r.seed) * 1.2), 0, 1), q = i / 12 * TAU, base = ctx.globalAlpha; ctx.globalAlpha = base * 0.8 * (1 - g); dot(ctx, ox + Math.cos(q) * (6 + 22 * Math.sqrt(g)) * L, oy + Math.sin(q) * (3 + 11 * Math.sqrt(g)) * L, (3 + 6 * g) * L, i % 2 ? '#d9d2c0' : '#b3ab97'); ctx.globalAlpha = base; } if (born < 0.3) burst(ctx, ox, oy, L * 0.8, born, KIND.pop, 0.9, r.seed, false); }
    const long = 250 * L; rope(ctx, d => at(r.k - (d + 15 * L) / len), r.k * len, long, d => (calm ? Math.min(0.999, d / long * 0.8 + (d > long * 0.9 ? 0.2 : 0)) : d / long), SMOKE[r.side], 3.7 * L, r.seed);
    drawDart(ctx, x, y, L * 1.12, ang + (calm ? 0 : Math.sin(T * 5 + r.seed) * 0.03), r.side, { halo, flame: calm ? 1 : 0.8 + 0.35 * rnd(Math.floor(T * 24), r.seed), high: Math.min(1, r.k * 14, (1 - r.k) * 9) }); if (under(x, y)) layer.tip = { x, y, lines: [`${r.side === 'red' ? 'Enemy missile' : 'Missile'} for ${b.name}`] };
  }
  for (const q of s.shots) { // the white streak: straight up, over, and at it
    const t = s.clock - q.at; if (t < 0) continue; const o = town(world, q.from), ax = X(o.x), ay = Y(o.y) - 8 * S, u = t / q.dur; if (!q.done || !q.goal) q.goal = q.r ? spotOf(world, q.r, Math.min(1, q.r.k + (view.pace || 0) / AIR.flight * Math.max(0, q.dur - t)), zoom) : placeOf(q.d, zoom);
    const [gx, gy] = screen(q.goal), D = dist(ax, ay, gx, gy), side = q.hit ? 0 : 13 * L, bx = gx + side, by = gy - side * 0.6, cx = lerp(ax, bx, 0.22), cy = Math.min(ay, by) - Math.max(34 * S, D * 0.2), end = q.hit ? 1 : 1.07, pos = v => { const w = 1 - v; return [w * w * ax + 2 * w * v * cx + v * v * bx, w * w * ay + 2 * w * v * cy + v * v * by]; }, e = calm ? end : Math.min(end, u ** 1.5);
    const way = Math.max(60, D * 1.15), after = Math.max(0, u - end) * q.dur; if (!calm && t < 1.6) for (let i = 0; i < 11; i++) { const g = clamp(t / (0.7 + rnd(i, 3) * 0.8), 0, 1), base = ctx.globalAlpha; ctx.globalAlpha = base * 0.85 * (1 - g); dot(ctx, ax + (i - 5) * (2 + 6.5 * Math.sqrt(g)) * S, ay + (7 - rnd(i, 7) * 9 * g) * S, (4 + 8 * g) * S, i % 2 ? '#f4f0e4' : '#cfc8b6'); ctx.globalAlpha = base; }
    rope(ctx, d => pos(Math.max(0, e - d / way)), e * way, e * way, d => clamp((calm ? 0 : d / way * q.dur * 0.24) + after / 2.1, 0, 1), '#fffdf4', 3.2 * L, 5); if (e >= end) { if (!q.hit && !q.popped) { q.popped = true; const p = camera.toWorld(...pos(end)); boom(s, 'pop', [p.x, p.y]); } continue; }
    const [hx, hy] = pos(e), base = ctx.globalAlpha; ctx.globalAlpha = base * 0.28; dot(ctx, hx, hy, 17 * L, '#ffd36b'); ctx.globalAlpha = base * 0.5; dot(ctx, hx, hy, 10 * L, '#ffb040'); ctx.globalAlpha = base; dot(ctx, hx, hy, 5 * L, '#c8501a'); dot(ctx, hx, hy, 4 * L, '#fffbe6');
  }
  for (const r of s.missiles.values()) if (r.end === 'down' && s.clock - r.flak < 0.45) { const [x, y] = screen(spotOf(world, r, r.k, zoom)), b = town(world, r.to), t = s.clock - r.flak; for (let i = 0; i < 9; i++) { const k = calm ? 0.5 + i * 0.05 : (t * 3.4 + i / 9) % 1, q = v => [lerp(X(b.x), x, v) + (rnd(i, 1) - 0.5) * 16 * S * v, lerp(Y(b.y), y, v) + (rnd(i, 2) - 0.5) * 16 * S * v]; for (const [w, c] of [[3.6, INK], [2, '#ffd36b']]) { ctx.strokeStyle = c; ctx.lineWidth = w; line(ctx, [q(k), q(Math.min(1, k + 0.22))]); ctx.stroke(); } } } // the tracers of the air defence tank in the town
  for (const d of s.drones.values()) {
    const [x, y] = screen(placeOf(d, zoom)), own = d.side === 'blue', on = own && layer.chosen.has(d.id); drawDrone(ctx, x, y, L * 0.98, calm && d.over ? -0.5 : d.h, { side: d.side, halo, ring: on ? SELECTED : null, spin: T * 31 });
    if (own && !d.dead) { layer.wings.push({ id: d.id, to: d.to, x, y, r: 13 * L }); if (!d.over) pencilText(ctx, layer.short(d.left), x, y + 17 * L, { color: layer.ground ? '#e8f1fa' : INK, size: 13 * S, halo: layer.ground ? 'rgba(20,24,18,0.72)' : PALE, align: 'center', rot: 0 }); } if (under(x, y)) layer.tip = { x, y, lines: [own ? `${(world.groups.find(g => g.id === d.id) || {}).name}, ${d.over ? 'over' : 'on its way to'} ${name(d.to)}` : `Enemy drone over ${name(d.to)}, it sees 24 km`] };
  }
  for (const b of s.booms) { const t = s.clock - b.at; if (t >= 0) burst(ctx, X(b.x), Y(b.y), S * (1 + 0.9 * smooth(2, 20, zoom)), t, KIND[b.kind], LIFE[b.kind], b.seed, calm); } ctx.restore();
}
