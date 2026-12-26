// What people and wheels did to the ground before the battle: ruts, paths from the doors, long grass where nobody walks, leaves under a wood,
// and small things that lie about. All of it comes from the ground as it was when the battle began, so it can give nothing away, and
// it is made once: a patch after a shell reads the same map as the whole field did. No path leads to a trench or a bunker.
import { T } from '../data/tiles.js';
import { TAU, clamp } from '../core/math.js';
import { makeCanvas } from './pencil.js';
const SPM = 4, FAR = 160, WAY = 5;      // samples a metre, the longest way to a road in steps, and what one metre of it costs
const SOLID = new Set([T.WALL, T.WINDOW, T.LOWWALL, T.HEDGE, T.WATER, T.SANDBAG, T.TEETH, T.CONTAINER, T.WRECK, T.FENCE, T.TREE, T.CRATER, T.TRENCH, T.RUBBLE, T.FLOOR, T.DOOR]);
const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1];
const hash = (a, b = 0) => { let n = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
// Rounds the corners off a line of points.
function smooth(pts, times) { for (; times > 0; times--) pts = pts.map((p, i) => (i && i < pts.length - 1 ? [(pts[i - 1][0] + p[0] * 2 + pts[i + 1][0]) / 4, (pts[i - 1][1] + p[1] * 2 + pts[i + 1][1]) / 4] : p)); return pts; }

export function* findWear(t) {
  const { w, h, map, first, soft0, hard0, wear, worn, litter, lush, bare, trees0 } = t, W = w * SPM, H = h * SPM, n = w * h, arid = t.biome === 'arid';
  const free = new Uint8Array(n), outside = i => map.building[i] < 0 && !t.inside[i], open = i => free[i] === 1, solid = Array.from({ length: 64 }, (_, q) => SOLID.has(q)); for (let i = 0; i < n; i++) if (outside(i) && !solid[first[i]]) free[i] = 1;
  // A soft round dab. Above zero is worn, below is overgrown, and worn always wins.
  const dab = (x, y, r, v) => {
    const R = r * SPM, X = x * SPM - 0.5, Y = y * SPM - 0.5, RR = R * R, j1 = Math.min(H - 1, Math.floor(Y + R)), c = v / 0.75;
    for (let j = Math.max(0, Math.ceil(Y - R)); j <= j1; j++) {
      const b = (j - Y) * (j - Y), o = Math.sqrt(RR - b), i1 = Math.min(W - 1, Math.floor(X + o)), row = j * W;
      for (let i = Math.max(0, Math.ceil(X - o)); i <= i1; i++) { const q = ((i - X) * (i - X) + b) / RR, u = q < 0.25 ? v : (1 - q) * c, k = row + i, old = wear[k]; if (v > 0 ? u > old : old <= 0 && u < old) wear[k] = u; }
    }
  };
  let doors = 0; const line = (pts, r, v, seed, holes) => { // holes: how much the strength varies along the way
    let far = 0; for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], d = Math.hypot(bx - ax, by - ay), m = Math.max(1, Math.ceil(d / (r * 0.7)));
      for (let k = 0; k < m; k++) { const f = k / m, s = far + d * f, e = Math.sin(s * 0.9 + seed) * 0.5 + Math.sin(s * 0.37 + seed * 3) * 0.5; dab(ax + (bx - ax) * f, ay + (by - ay) * f, r * (1 + e * 0.12), v * (1 - holes * (0.5 + e * 0.5))); } far += d;
    }
  };
  // Farm tracks: two ruts, grass between them and beside them.
  const track = new Uint8Array(n);
  for (const l of t.lanes) {
    if (l.kind !== 'track') continue; const s = l.seed % 97;
    for (const o of [-0.78, 0.78]) line(t.side(l, o), 0.4, 127, s + o * 4, 0.16);
    line(l.pts, 0.6, -96, s, 0.5); for (let o = 1.7; o < l.w / 2 + 0.6; o += 0.5) for (const q of [-1, 1]) line(t.side(l, o * q), 0.6, -44 - 30 * (o - 1.7), s + o * q, 0.6);
    for (const [x, y] of l.pts) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const X = (x | 0) + i, Y = (y | 0) + j; if (X >= 0 && Y >= 0 && X < w && Y < h) track[Y * w + X] = 1; }
  }
  yield;
  // How far every place is from a road or a track for somebody on foot, the shortest first. People walk round a field and not through it.
  const dist = new Uint8Array(n).fill(255), rings = Array.from({ length: FAR + 24 }, () => []), road = i => (hard0[i] >= 1 && hard0[i] <= 3 && outside(i)) || (track[i] && open(i));
  for (let i = 0; i < n; i++) if (road(i)) { dist[i] = 0; rings[0].push(i); }
  for (let d = 0; d < FAR; d++) {
    for (const i of rings[d]) {
      if (dist[i] !== d) continue; const x = i % w, y = (i / w) | 0;
      for (let k = 0; k < 8; k++) {
        const X = x + DX[k], Y = y + DY[k]; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y * w + X; if (dist[j] <= d || !open(j)) continue;
        if (k > 3 && !(open(y * w + X) && open(Y * w + x))) continue; const e = d + (k > 3 ? 7 : WAY) * (soft0[j] === 3 ? 4 : first[j] === T.BUSH ? 3 : 1); if (e < dist[j] && e < 250) { dist[j] = e; if (e < FAR) rings[e].push(j); }
      }
    }
    if (d % 20 === 19) yield;
  }
  // From every outer door to the road, and a trodden place in front of it.
  for (let i = 0; i < n; i++) {
    const b = map.building[i]; if (first[i] !== T.DOOR || b < 0) continue; const house = map.buildings.find(q => q.id === b); if (!house || house.style === 'bunker') continue;
    const x = i % w, y = (i / w) | 0, out = [[0, 1], [1, 0], [-1, 0], [0, -1]].find(([a, c]) => { const j = (y + c) * w + x + a; return x + a >= 0 && x + a < w && y + c >= 0 && y + c < h && open(j) && dist[j] < 255; }); if (!out) continue;
    let k = (y + out[1]) * w + x + out[0]; const pts = [[x + 0.5 + out[0] * 0.5, y + 0.5 + out[1] * 0.5]]; dab(x + 0.5 + out[0] * 1.2, y + 0.5 + out[1] * 1.2, 1.5, 108); dab(x + 0.5 + out[0] * 1.8, y + 0.5 + out[1] * 1.8, 3.4, 44);
    for (let m = 0; m < 90 && dist[k] > 0; m++) {
      const X = k % w, Y = (k / w) | 0; pts.push([X + 0.5, Y + 0.5]); let best = k, least = 999; for (let q = 0; q < 8; q++) { const A = X + DX[q], C = Y + DY[q], j = C * w + A; if (A < 0 || C < 0 || A >= w || C >= h || dist[j] >= dist[k] || (q > 3 && !(open(Y * w + A) && open(C * w + X)))) continue; const e = dist[j] + (q > 3 ? 7 : WAY); if (e < least) { least = e; best = j; } }
      if (best === k) break; k = best;
    }
    pts.push([k % w + 0.5, ((k / w) | 0) + 0.5]); line(smooth(pts, 10), 0.62, 92, i % 89, 0.45); if (++doors % 30 === 0) yield;
  }
  yield;
  for (let y = 0; y < h; y++, y % 48 || (yield)) for (let x = 0; x < w; x++) {
    const i = y * w + x, q = first[i];
    if (map.building[i] >= 0) { // the drip of the eaves and the feet of the people who live there
      if (q !== T.WALL && q !== T.WINDOW) continue;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (x + a >= 0 && x + a < w && y + b >= 0 && y + b < h && open(i + a + b * w)) { const s = hash(i, 9) - 0.5; dab(x + 0.5 + a * 0.65 + (b ? s * 0.5 : 0), y + 0.5 + b * 0.65 + (a ? s * 0.5 : 0), 0.7 + hash(i, 7) * 0.3, 40 + hash(i, 8) * 44); }
      continue;
    }
    // Where grass, earth and sand meet, each comes a step into the other here and there.
    const s = soft0[i], R = hash(i, 21); if (R < 0.5 && s < 3 && !hard0[i] && free[i]) {
      let edge = false; for (let k = 0; k < 4; k++) { const X = x + DX[k], Y = y + DY[k]; if (X >= 0 && Y >= 0 && X < w && Y < h) { const o = soft0[Y * w + X]; if (o < 3 && o !== s && !hard0[Y * w + X]) edge = true; } }
      if (edge) for (const k of [22, 32]) dab(x + hash(i, k) * 1.6 - 0.3, y + hash(i, k + 1) * 1.6 - 0.3, 0.6 + R * 1.8, (s === 1 ? -1 : 0.7) * (30 + hash(i, k + 2) * 52));
    }
    // Long grass beside roads, along fences, walls and hedges, and at the water.
    if (dist[i] > 2 && dist[i] <= 14 && soft0[i] === 0) { lush[i] = Math.min(1, lush[i] + (arid ? 0.1 : 0.22)); bare[i] -= 0.1; }
    const wet = hard0[i] === 4; if (!wet && q !== T.FENCE && q !== T.LOWWALL && q !== T.HEDGE) continue; const Q = wet ? 2 : 1;
    if (wet && (!x || !y || x === w - 1 || y === h - 1 || (hard0[i - 1] === 4 && hard0[i + 1] === 4 && hard0[i - w] === 4 && hard0[i + w] === 4))) continue;
    for (let b = Math.max(0, y - Q); b <= Math.min(h - 1, y + Q); b++) for (let a = Math.max(0, x - Q); a <= Math.min(w - 1, x + Q); a++) { const j = b * w + a; if (soft0[j] === 0 && !hard0[j]) lush[j] = Math.min(1, lush[j] + (arid ? 0.03 : 0.07)); }
  }
  yield;
  // Leaves where trees stand close together, bare earth round a trunk that stands alone.
  const near = new Uint8Array(n); for (const i of trees0.keys()) { const x = i % w, y = (i / w) | 0; if (x < 2 || y < 2 || x > w - 3 || y > h - 3) continue; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) near[i + a + b * w] += a && b && a * a + b * b > 5 ? 1 : 2; }
  for (let i = 0; i < n; i++) {
    const c = near[i]; if (!c || !outside(i) || hard0[i]) continue;
    if (c > 5) { litter[i] = Math.min(255, (c - 5) * 34); worn[i] |= 2; } else { const q = trees0.get(i); if (q) dab(q.x, q.y, 0.9, 62); }
  }
  yield;
  yield;
  for (let y = 0; y < H; y++) { const o = ((y / SPM) | 0) * w; for (let k = y * W, x = 0; x < w; x++, k += SPM) { const a = wear[k], b = wear[k + 1], c = wear[k + 2], d = wear[k + 3]; if (a > 22 || b > 22 || c > 22 || d > 22 || a < -18 || b < -18 || c < -18 || d < -18) worn[o + x] |= 1; } }
}

// ---------- small things ----------
// Nothing here is taller than a boot, and all of it is quiet: a man has to stand out from it.
const KINDS = 24;
function sheet(t, ppm) {
  const S = Math.ceil(ppm * 1.4), cv = makeCanvas(S * KINDS, S), g = cv.getContext('2d'), { x: lx, y: ly } = t.light, { lush, mid, dry, soil, soil2 } = t.pal, arid = t.biome === 'arid', c = (p, k, a = 1) => `rgba(${p.map(v => Math.max(0, Math.min(255, Math.round(v * k)))).join(',')},${a})`;
  const dot = (x, y, r, ry = r) => { g.beginPath(); g.ellipse(x, y, r, ry, 0, 0, TAU); g.fill(); };
  for (let k = 0; k < KINDS; k++) {
    const r = m => hash(k * 131 + 7, m); g.save(); g.translate(S * (k + 0.5), S / 2); g.scale(ppm, ppm); g.lineCap = 'round';
    if (k < 9) { // tufts of grass
      const n = 14 + k % 3 * 6, R = 0.17 + (k % 4) * 0.05, green = arid || k === 8 ? dry : k % 3 ? mid : lush; g.fillStyle = 'rgba(20,22,10,0.12)'; dot(lx * 0.06, ly * 0.06 + 0.03, R * 0.8, R * 0.6);
      for (let m = 0; m < n; m++) { const a = -1.57 + (r(m) - 0.5) * 2.6, l = R * (0.6 + r(m + 30) * 0.7), o = (r(m + 80) - 0.5) * R * 1.3; g.strokeStyle = c(green, 0.78 + r(m + 60) * 0.38, 0.55); g.lineWidth = 0.035; g.beginPath(); g.moveTo(o, 0.07); g.lineTo(o + Math.cos(a) * l, 0.07 + Math.sin(a) * l); g.stroke(); }
    } else if (k < 12) { // flowers, or in dry land a few pebbles
      for (let m = 0; m < 7; m++) { const x = (r(m) - 0.5) * 0.95, y = (r(m + 20) - 0.5) * 0.95; g.fillStyle = arid ? c(soil, 0.95 + r(m + 40) * 0.3, 0.8) : ['rgba(214,208,182,0.62)', 'rgba(204,182,96,0.6)', 'rgba(168,150,176,0.55)'][k - 9]; dot(x, y, 0.035 + r(m + 50) * 0.02); }
    } else if (k < 17) { // stones
      for (let m = 0; m < 1 + k % 3; m++) {
        const x = (r(m) - 0.5) * 0.5, y = (r(m + 20) - 0.5) * 0.5, q = 0.07 + r(m + 30) * 0.09, e = q * (0.7 + r(m + 40) * 0.2), v = [soil[0] * 0.55 + 66, soil[1] * 0.55 + 64, soil[2] * 0.55 + 62];
        g.fillStyle = 'rgba(22,18,12,0.34)'; dot(x + lx * q * 0.5, y + ly * q * 0.5, q, e); g.fillStyle = c(v, 0.82, 0.95); dot(x, y, q, e); g.fillStyle = c(v, 1.02, 0.9); dot(x - lx * q * 0.22, y - ly * q * 0.22, q * 0.66, e * 0.62);
      }
    } else if (k < 20) { // twigs
      for (let m = 0; m < 3; m++) { const a = r(m) * TAU, l = 0.16 + r(m + 9) * 0.26, x = (r(m + 20) - 0.5) * 0.4, y = (r(m + 25) - 0.5) * 0.4; g.lineWidth = 0.035 + r(m + 40) * 0.02; for (const [o, s] of [[0.03, 'rgba(22,18,12,0.3)'], [0, c(soil2, 1.15, 0.8)]]) { g.strokeStyle = s; g.beginPath(); g.moveTo(x - Math.cos(a) * l + lx * o, y - Math.sin(a) * l + ly * o); g.lineTo(x + lx * o, y + ly * o); g.lineTo(x + Math.cos(a + 0.4) * l + lx * o, y + Math.sin(a + 0.4) * l + ly * o); g.stroke(); } }
    } else if (k < 22) { // straw or dead leaves
      for (let m = 0; m < 12; m++) { const a = r(m) * TAU, x = (r(m + 20) - 0.5) * 1.05, y = (r(m + 40) - 0.5) * 1.05; g.strokeStyle = k === 20 ? c(dry, 1.16, 0.55) : c([soil[0] + 8, soil[1] * 0.9, soil[2] * 0.75], 0.85 + r(m + 60) * 0.3, 0.7); g.lineWidth = k === 20 ? 0.03 : 0.06; const l = k === 20 ? 0.12 : 0.04; g.beginPath(); g.moveTo(x - Math.cos(a) * l, y - Math.sin(a) * l); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
    } else { // a plank somebody left
      const a = k === 22 ? 0.35 : 2.2; g.rotate(a); for (const [o, s] of [[0.045, 'rgba(22,18,12,0.32)'], [0, c([132, 116, 92], 0.88, 0.95)]]) { g.fillStyle = s; g.fillRect(-0.55 + o * Math.cos(1.2 - a), -0.09 + o, 1.1, 0.17); } g.fillStyle = c([132, 116, 92], 1.04, 0.7); g.fillRect(-0.55, -0.08, 1.1, 0.05);
    }
    g.restore();
  }
  return cv;
}
// What lies on this tile: a number from the sheet, or -1. Only on natural ground that is as it was.
function lies(t, i) {
  const r = hash(i, 301); if (r >= 0.2) return -1;
  const { first, known, soft0, hard0, wear, w, litter } = t, q = first[i]; if (known[i] !== q || hard0[i] || t.inside[i] || t.dug[i] || (q !== T.GRASS && q !== T.DIRT && q !== T.SAND)) return -1;
  const k = hash(i, 302), x = i % w, y = (i / w) | 0, v = wear[(y * SPM + 2) * w * SPM + x * SPM + 2], s = soft0[i], many = t.many;
  if (s === 3) return -1; if (r > (s === 1 ? 0.1975 : 0.1988) && s !== 2 && !litter[i]) return 22 + (k * 2 | 0); if (litter[i]) return r < 0.2 * many ? (k < 0.5 ? 21 : 17 + (k * 31 | 0) % 3) : -1; if (v > 70) return r < 0.03 * many ? 12 + (k * 5 | 0) : -1;
  if (s === 0) return r < 0.08 * many ? (k * 9 | 0) : r < 0.092 * many ? 9 + (k * 3 | 0) : r < 0.1 * many ? 12 + (k * 5 | 0) : -1;
  if (s === 1) return r < 0.035 * many ? 12 + (k * 5 | 0) : r < 0.06 * many ? (k * 9 | 0) : r < 0.072 * many ? 20 : -1;
  return r < 0.03 * many ? 12 + (k * 5 | 0) : r < 0.055 * many ? (k * 9 | 0) : r < 0.06 * many ? 19 : -1;
}
export function scatter(t, g, x0, y0, x1, y1, ppm) {
  if (!t.many) { t.many = 1; let c = 0; for (let i = 0; i < t.first.length; i++) if (lies(t, i) >= 0) c++; if (c > 3000) t.many = 3000 / c; }
  const key = 'things' + ppm, cv = t.sprites.get(key) || sheet(t, ppm), S = cv.width / KINDS; t.sprites.set(key, cv);
  for (let y = Math.max(0, y0 - 2); y < Math.min(t.h, y1 + 1); y++) for (let x = Math.max(0, x0 - 2); x < Math.min(t.w, x1 + 1); x++) { const i = y * t.w + x, k = lies(t, i); if (k >= 0) g.drawImage(cv, k * S, 0, S, S, x + hash(i, 303) - 0.7, y + hash(i, 304) - 0.7, 1.4, 1.4); }
}
