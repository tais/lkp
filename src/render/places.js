// Harbours, airfields and field works on the world map: what stands beside and around a town. They are drawn as places, a quay with a
// crane and a ship at the water's side, a runway with a plane, each with its own round sign, and laid out so that no name is covered.
import { WORLD_W } from '../core/constants.js';
import { TAU, clamp, smooth } from '../core/math.js';

export const PAPER = '#e6dfcc', INK = '#1c1f1a', PRINT = { blue: '#3d72ab', red: '#b4452f' }; // ownership is printed, so calmer than the pencils
export const DEEP = { blue: '#1f4672', red: '#8c2f1e' }, OPEN = '#4f7f35';
const PALE = 'rgba(240,233,216,0.92)', STONE = '#4a463b', HOME_W = 1440;
const list = v => v || [];
// Signs and counters grow a little when you come closer, places more: from afar they are signs, from nearby a drawing of a place.
export const signScale = zoom => clamp(1 + Math.log2(zoom / 0.4) * 0.07, 0.95, 1.4);
export const placeScale = zoom => signScale(zoom) * (1 + 0.8 * smooth(0.45, 3, zoom));
export const NAME = { village: 13.5, capital: 16 };
// Where the names of the towns stand in this frame, in px: [x0, y0, x1, y1]. For whoever draws over the map after it is done.
export const printedNames = [];
export const nameWidth = t => (t.name ? t.name.length * (t.capital ? 9.4 : 7.6) + 6 : 30);

// ---------- field works ----------
// What blue may know about them: his own exactly, others only as far as somebody has seen them.
export const worksOf = t => { const w = t.works; return !w ? { level: 0, job: false } : t.owner === 'blue' ? { level: w.level || 0, job: !!w.job } : { level: w.seen || 0, job: false }; };
const ROW = 4, FIRST = 13.6;
// How far the outermost row lies from the centre of the town, and how far below it the name therefore stands. Both in sign units.
export const worksRadius = t => { const { level, job } = worksOf(t), n = level + (job ? 1 : 0); return n ? FIRST + (n - 1) * ROW : 0; };
// The plate with the number, from the centre of the town.
export const plateAt = t => (worksOf(t).level ? (FIRST + (worksOf(t).level - 1) * ROW) * 0.86 : 0);
export const nameDrop = t => (t.battleId ? 28 : Math.max(21, worksRadius(t) * 1.04 + 10)); // a battle has a big sign and no works

// The trace of an old fortress: five bastions, one line for every level, and the level itself on a plate.
function trace(ctx, x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + i * TAU / 5, p = (da, k) => ctx.lineTo(x + Math.cos(a + da) * r * k, y + Math.sin(a + da) * r * k);
    p(-0.36, 0.86); p(-0.3, 0.98); p(0, 1.16); p(0.3, 0.98); p(0.36, 0.86);
  }
  ctx.closePath();
}
export function drawWorks(ctx, t, x, y, S) {
  const { level, job } = worksOf(t); if (!level && !job) return; const color = DEEP[t.owner] || STONE, base = ctx.globalAlpha;
  ctx.save(); ctx.lineJoin = 'miter'; const outer = (FIRST + (Math.max(1, level) - 1) * ROW) * S;
  if (level) { ctx.globalAlpha = base * 0.78; ctx.fillStyle = PAPER; trace(ctx, x, y, outer + 1.5 * S); ctx.fill(); ctx.globalAlpha = base; }
  ctx.strokeStyle = color; ctx.lineWidth = 1.7 * S; for (let k = 0; k < level; k++) { trace(ctx, x, y, (FIRST + k * ROW) * S); ctx.stroke(); }
  if (job) { ctx.strokeStyle = PALE; ctx.lineWidth = 3.4 * S; trace(ctx, x, y, (FIRST + level * ROW) * S); ctx.stroke(); ctx.strokeStyle = color; ctx.lineWidth = 1.6 * S; ctx.setLineDash([3 * S, 2.6 * S]); ctx.stroke(); ctx.setLineDash([]); }
  if (level) {
    const px = x + outer * 0.86, py = y - outer * 0.86, w = 11 * S, h = 12 * S; ctx.fillStyle = PALE; ctx.fillRect(px - w / 2 - 1.3, py - h / 2 - 1.3, w + 2.6, h + 2.6);
    ctx.fillStyle = color; ctx.fillRect(px - w / 2, py - h / 2, w, h); ctx.fillStyle = '#fbf7ea'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `700 ${10.5 * S}px "Avenir Next", "Segoe UI", system-ui, sans-serif`; ctx.fillText(String(level), px, py + 0.6 * S);
  }
  ctx.restore();
}

// ---------- where a harbour or an airfield lies, seen from its town ----------
// Half the size of the drawing with its sign, in place units, and how close to the town its middle may come.
const BOX = { sea: [28, 13], air: [25, 13] }, NEAR = { sea: 51, air: 48 };
const cross = (ax, ay, aw, ah, bx, by, bw, bh) => Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax - aw, bx - bw)) * Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay - ah, by - bh));
const known = new WeakMap();
// Map of territory id -> { how:'sea'|'air', dx, dy (unit vector from the town), shore (world units to the water, 0 for an airfield) }. The shape of
// the land does not change, so it is worked out once: the nearest open water, or flat ground beside the town, where no name, road or neighbour is.
export function placesOf(world) {
  const key = world.links || world; let out = known.get(key); if (out) return out; out = new Map(); known.set(key, out);
  const towns = list(world.territories), high = typeof world.landAt === 'function' ? (x, y) => world.landAt(x, y) : () => 0.1, z = HOME_W / (world.w || WORLD_W);
  let ports; try { ports = typeof world.ports === 'function' ? world.ports() : null; } catch { ports = null; } ports ||= new Set(towns.filter(t => t.port).map(t => t.id));
  for (const t of towns) {
    const how = t.kind === 'airfield' ? 'air' : ports.has(t.id) && !t.capital ? 'sea' : null; if (!how) continue;
    const [bw, bh] = BOX[how], roads = list(world.links).filter(l => l.a === t.id || l.b === t.id).flatMap(l => l.points); let best = null, sail = null;
    // On the side where the ships come in, so that none of them has to cross the island to its pier.
    if (how === 'sea' && typeof world.lane === 'function') { let lane; try { lane = world.lane(t.id, 'sea'); } catch { lane = null; } const p = lane && lane.length > 2 && lane[lane.length - 2]; if (p) { const l = Math.hypot(p[0] - t.x, p[1] - t.y) || 1; sail = [(p[0] - t.x) / l, (p[1] - t.y) / l]; } }
    for (let a = 0; a < 48; a++) {
      const dx = Math.cos(a * TAU / 48), dy = Math.sin(a * TAU / 48); let shore = 0;
      if (how === 'sea') { // open water, not a pond: it must go on for a while
        for (let r = 16; r <= 440 && !shore; r += 8) if (high(t.x + dx * r, t.y + dy * r) < 0 && high(t.x + dx * (r + 26), t.y + dy * (r + 26)) < 0 && high(t.x + dx * (r + 60), t.y + dy * (r + 60)) < 0) shore = r;
        if (!shore) continue;
      }
      const d = Math.max(NEAR[how], shore * z + 7), x = dx * d, y = dy * d; let cost = d * (how === 'sea' ? 1.5 : 0.5) + (sail ? (1 - dx * sail[0] - dy * sail[1]) * 45 : 0);
      cost += cross(x, y, bw, bh, 0, 21, nameWidth(t) / 2, 8) * 0.6 + cross(x, y, bw, bh, 0, 0, 24, 24) + cross(x, y, bw, bh, 0, -36, 20, 22) * 0.12; // its own name, the works that may come round it, and where its garrison stands
      for (const o of towns) if (o !== t) { const ox = (o.x - t.x) * z, oy = (o.y - t.y) * z; if (Math.abs(ox) < 170 && Math.abs(oy) < 110) cost += cross(x, y, bw, bh, ox, oy, 13, 13) + cross(x, y, bw, bh, ox, oy + 21, nameWidth(o) / 2, 8) * 0.6; }
      if (how === 'air') for (const [sx, sy] of [[0, 0], [-0.8, 0.2], [0.8, -0.2]]) { const h = high(t.x + (x + sx * bw) / z, t.y + (y + sy * bw) / z); cost += h < 0.01 ? 60 : h * 25; }
      for (const p of roads) if (Math.abs((p[0] - t.x) * z - x) < bw && Math.abs((p[1] - t.y) * z - y) < bh * 0.8) cost += how === 'air' ? 6 : 1.5;
      if (!best || cost < best.cost) best = { cost, dx, dy, shore };
    }
    if (best) out.set(t.id, { how, dx: best.dx, dy: best.dy, shore: best.shore });
  }
  return out;
}
// Where the middle of that drawing is on the screen, from the middle of the town, and how much room it takes.
export function placeSpot(place, zoom) {
  const V = placeScale(zoom), d = Math.max(NEAR[place.how] * V, place.how === 'sea' ? place.shore * zoom + 7 * V : 11 * zoom + 12 * V), [w, h] = BOX[place.how];
  return { x: place.dx * d, y: place.dy * d, V, w: w * 2 * V, h: h * 2 * V };
}
// The end of the pier in world units: ships tie up here instead of sailing into the market square.
export function berth(world, id, zoom) {
  const place = placesOf(world).get(id), t = list(world.territories).find(q => q.id === id); if (!place || place.how !== 'sea' || !t) return null;
  const s = placeSpot(place, zoom), out = 25 * s.V; return { x: t.x + (s.x + place.dx * out) / zoom, y: t.y + (s.y + place.dy * out) / zoom, reach: Math.hypot(s.x, s.y) / zoom };
}

// ---------- the drawings ----------
const line = (ctx, pts) => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); };
export const PLANE = [[0, -1], [0.13, -0.78], [0.15, -0.28], [1, 0.22], [1, 0.42], [0.15, 0.2], [0.11, 0.62], [0.38, 0.82], [0.38, 0.96], [0, 0.88], [-0.38, 0.96], [-0.38, 0.82], [-0.11, 0.62], [-0.15, 0.2], [-1, 0.42], [-1, 0.22], [-0.15, -0.28], [-0.13, -0.78]];
export function planeShape(ctx, x, y, s, angle = -Math.PI / 2) { // the nose points along `angle`
  const c = Math.cos(angle + Math.PI / 2), n = Math.sin(angle + Math.PI / 2); line(ctx, PLANE.map(([a, b]) => [x + (a * c - b * n) * s, y + (a * n + b * c) * s])); ctx.closePath();
}
// A freighter from the side, bow to the right (or left with dir -1), its waterline at y.
export function shipShape(ctx, x, y, s, dir, hull) {
  const X = v => x + v * s * dir, Y = v => y + v * s, block = (a, b, c, d, fill) => { line(ctx, [[X(a), Y(b)], [X(c), Y(b)], [X(c), Y(d)], [X(a), Y(d)]]); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.stroke(); };
  ctx.lineWidth = 1.1; ctx.strokeStyle = INK; block(-8.4, -9.6, -4.6, -3, '#f6f1e2'); block(-7.4, -12.6, -5.6, -9.6, hull); block(-3.4, -6, 0.6, -3, '#d9a75a'); block(1.2, -6, 5.2, -3, '#b9c4c6');
  line(ctx, [[X(-10.5), Y(-3.4)], [X(11.5), Y(-3.4)], [X(8.4), Y(1.4)], [X(-9.2), Y(1.4)]]); ctx.closePath(); ctx.fillStyle = hull; ctx.fill(); ctx.stroke();
}
export function anchorShape(ctx, r) { // round 0, 0
  ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1.3, r * 0.2); ctx.beginPath(); ctx.moveTo(0, -r * 0.34); ctx.lineTo(0, r * 0.62); ctx.moveTo(-r * 0.32, -r * 0.12); ctx.lineTo(r * 0.32, -r * 0.12);
  ctx.moveTo(-r * 0.58, r * 0.16); ctx.quadraticCurveTo(-r * 0.42, r * 0.62, 0, r * 0.62); ctx.quadraticCurveTo(r * 0.42, r * 0.62, r * 0.58, r * 0.16); ctx.stroke(); ctx.beginPath(); ctx.arc(0, -r * 0.5, r * 0.17, 0, TAU); ctx.stroke();
}
// The round sign. strong: troops of ours can land here now. ring: 0..1, the Forces screen is open and this is one of the places to choose from.
export function placeSign(ctx, how, x, y, r, { owner = null, strong = false, ring = 0 } = {}) {
  ctx.save(); ctx.translate(x, y); r *= strong ? 1.12 : 1;
  if (ring) { ctx.strokeStyle = PALE; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(0, 0, r + 5 + ring * 2, 0, TAU); ctx.stroke(); ctx.strokeStyle = OPEN; ctx.lineWidth = 3; ctx.stroke(); }
  ctx.fillStyle = PALE; ctx.beginPath(); ctx.arc(0, 0, r + (strong ? 3 : 1.6), 0, TAU); ctx.fill();
  if (strong) { ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.stroke(); }
  ctx.fillStyle = strong ? DEEP.blue : '#efe9d9'; ctx.strokeStyle = strong ? DEEP.blue : DEEP[owner] || STONE; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle = strong ? '#fbf7ea' : DEEP[owner] || STONE;
  if (how === 'sea') anchorShape(ctx, r * 0.98); else { planeShape(ctx, 0, 0, r * 0.72, -Math.PI / 4); ctx.fill(); } ctx.restore();
}
function harbour(ctx, place, V, zoom, spot, hull) {
  const dir = place.dx < -0.15 ? -1 : 1, X = v => v * V * dir, Y = v => v * V;
  // the way from the town to the quay, and the pier that runs out into the water
  ctx.lineCap = 'butt'; const from = 11 * signScale(zoom), back = Math.hypot(spot.x, spot.y);
  if (back > from + 6) for (const [c, w] of [[STONE, 3.2], ['#f3ecd9', 1.7]]) { ctx.strokeStyle = c; ctx.lineWidth = w; line(ctx, [[-spot.x + place.dx * from, -spot.y + place.dy * from], [X(-14), Y(4.5)]]); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(75,115,127,0.85)'; ctx.lineWidth = 1.1; ctx.beginPath(); for (const [x, y, l] of [[2, 9.4, 15], [-3, 12, 11]]) { ctx.moveTo(X(x), Y(y)); ctx.quadraticCurveTo(X(x + l / 4), Y(y - 1.8), X(x + l / 2), Y(y)); ctx.quadraticCurveTo(X(x + l * 0.75), Y(y + 1.8), X(x + l), Y(y)); } ctx.stroke();
  ctx.strokeStyle = PALE; ctx.lineWidth = 3.4; line(ctx, [[X(-7), Y(4)], [X(-7), Y(-12)], [X(4), Y(-12)]]); ctx.stroke();
  shipShape(ctx, X(10), Y(5.6), V * 1.02, dir, hull);
  ctx.fillStyle = '#8d8672'; ctx.strokeStyle = INK; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.rect(Math.min(X(-18), X(-2.6)), Y(3.4), 15.4 * V, 4.6 * V); ctx.fill(); ctx.stroke();
  ctx.beginPath(); for (const p of [-14, -9.5, -5]) { ctx.moveTo(X(p), Y(8)); ctx.lineTo(X(p), Y(10.6)); } ctx.stroke();
  // the crane: a tower on legs with its jib over the ship and a load on the hook
  ctx.lineWidth = 1.7; ctx.beginPath(); ctx.moveTo(X(-10), Y(3.4)); ctx.lineTo(X(-7), Y(-4)); ctx.lineTo(X(-4), Y(3.4)); ctx.moveTo(X(-7), Y(-4)); ctx.lineTo(X(-7), Y(-13)); ctx.moveTo(X(-12.5), Y(-9.4)); ctx.lineTo(X(7), Y(-9.4)); ctx.stroke();
  ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(X(-12.5), Y(-9.4)); ctx.lineTo(X(-7), Y(-13)); ctx.lineTo(X(6), Y(-9.4)); ctx.moveTo(X(5.4), Y(-9.4)); ctx.lineTo(X(5.4), Y(-5)); ctx.stroke(); ctx.fillStyle = '#d9a75a'; ctx.fillRect(X(5.4) - 1.8 * V, Y(-5), 3.6 * V, 2.4 * V);
  return [X(-21.5), Y(-5.5)];
}
function airfield(ctx, place, V, hull) {
  const tilt = -0.2; ctx.save(); ctx.rotate(tilt); const L = 23 * V, W = 4.2 * V;
  ctx.fillStyle = PALE; ctx.fillRect(-L - 1.6, W * 0.3 - 1.6, 2 * L + 3.2, 2 * W + 3.2); ctx.fillStyle = '#6b6a60'; ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.beginPath(); ctx.rect(-L, W * 0.3, 2 * L, 2 * W); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = '#f6f1e2'; ctx.lineWidth = 1.3 * V; ctx.setLineDash([4.4 * V, 3 * V]); ctx.beginPath(); ctx.moveTo(-L + 6 * V, W * 1.3); ctx.lineTo(L - 5 * V, W * 1.3); ctx.stroke(); ctx.setLineDash([]);
  ctx.lineWidth = 0.8 * V; ctx.beginPath(); for (const k of [0.75, 1.3, 1.85]) { ctx.moveTo(-L + 1.5 * V, W * k); ctx.lineTo(-L + 4.4 * V, W * k); ctx.moveTo(L - 1.5 * V, W * k); ctx.lineTo(L - 4.4 * V, W * k); } ctx.stroke();
  // the taxiway and the plane that stands on it
  ctx.strokeStyle = '#6b6a60'; ctx.lineWidth = 2.4 * V; ctx.beginPath(); ctx.moveTo(9 * V, W * 0.4); ctx.lineTo(9 * V, -4 * V); ctx.stroke(); ctx.restore();
  planeShape(ctx, 9 * V, -7.5 * V, 8 * V, -0.55); ctx.lineJoin = 'round'; ctx.strokeStyle = PALE; ctx.lineWidth = 3; ctx.stroke(); ctx.strokeStyle = INK; ctx.lineWidth = 1.6; ctx.stroke(); ctx.fillStyle = hull; ctx.fill();
  return [-15 * V, -5.5 * V];
}
// All of them. open: Set of the ids where our troops can land now. choosing: the Forces screen is open, so what is of no use steps back.
export function drawPlaces(ctx, world, { X, Y, zoom, w, h, open, choosing = false, time = 0 }) {
  const S = signScale(zoom), T = new Map(list(world.territories).map(t => [t.id, t])), base = ctx.globalAlpha;
  for (const [id, place] of placesOf(world)) {
    const t = T.get(id), s = placeSpot(place, zoom), x = X(t.x) + s.x, y = Y(t.y) + s.y; if (x < -80 || y < -60 || x > w + 80 || y > h + 60) continue;
    const strong = open.has(id), hull = strong || t.owner === 'blue' ? PRINT.blue : t.owner === 'red' ? PRINT.red : '#a59d86'; ctx.save(); ctx.translate(x, y); ctx.lineJoin = 'round';
    ctx.globalAlpha = base * (choosing && !strong ? 0.32 : strong ? 1 : 0.82); const at = place.how === 'sea' ? harbour(ctx, place, s.V, zoom, s, hull) : airfield(ctx, place, s.V, hull);
    placeSign(ctx, place.how, at[0], at[1], 8.2 * S, { owner: t.owner, strong, ring: choosing && strong ? 0.5 + 0.5 * Math.sin(time * 3) : 0 }); ctx.restore();
  }
}
