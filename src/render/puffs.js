// The small pictures that smoke, dust and fire are made of. Each is worked out once, pixel by pixel, and then only copied.
// Smoke is a heap of round billows with a side in the sun and a side in the shade. Fire is a field of heat, from dark red over orange to white.
import { clamp, TAU } from '../core/math.js';
import { makeCanvas } from './pencil.js';
import { cloudNoise } from './terrain.js';

export const VARIANTS = 4;
const N = 112, MOST = 0.88, COVER = 0.271, THICK = 0.36; // pixels, and how thick smoke is: with this a cloud covers 0.271 on average, as it always did. Smoke hides men, so that is a rule of the game and not of taste
const pics = new Map(); let side = -1; // the sun is always in the upper half, on the left or on the right
export const sunFrom = light => { side = light.x > 0 ? -1 : 1; };
const dice = (a, b = 0) => { let n = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
function pixels(key, w, h, fn) {
  const cv = makeCanvas(w, h), g = cv.getContext('2d'), im = g.createImageData(w, h), d = im.data, c = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { c[3] = 0; fn((x + 0.5) / w * 2 - 1, (y + 0.5) / h * 2 - 1, c, x, y); if (c[3] <= 0) continue; const i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3] * 255; }
  g.putImageData(im, 0, 0); pics.set(key, cv); return cv;
}
const soft = (a, times) => { const b = new Float32Array(N * N); for (let k = 0; k < times; k++) { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; b[i] = (a[i] * 2 + a[x ? i - 1 : i] + a[x < N - 1 ? i + 1 : i]) / 4; } for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; a[i] = (b[i] * 2 + b[y ? i - N : i] + b[y < N - 1 ? i + N : i]) / 4; } } };
const shapes = []; // the form of a cloud, for all colours: how high and how thick
// wall: part of a wall of smoke, with large and small billows drawn out by the wind and wisps for an edge. Else a puff on its own.
function shape(v, wall) {
  const key = wall ? v + 9 : v; if (shapes[key]) return shapes[key]; const H = new Float32Array(N * N), A = new Float32Array(N * N), balls = [[0, 0, 0.44, 0.08]]; let sum = 0;
  for (let i = 0; i < 9; i++) { const a = i * 2.4 + dice(v, i) * 1.3, q = 0.24 + 0.26 * dice(v, i + 20); balls.push([Math.cos(a) * q, Math.sin(a) * q, 0.2 + dice(v, i + 40) * 0.14, 0.3 - q * 0.5 + dice(v, i + 60) * 0.1]); }
  if (wall) balls.forEach((b, i) => { b[2] *= [0.8, 1.5, 0.6][i % 3]; }); else for (let i = 0; i < 22; i++) { const a = i * 2.4 + dice(v, i + 100) * 2, q = 0.16 + 0.52 * dice(v, i + 120) ** 0.7; balls.push([Math.cos(a) * q, Math.sin(a) * q, 0.09 + dice(v, i + 140) * 0.09, 0.4 - q * 0.62 + dice(v, i + 160) * 0.08]); }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x + 0.5) / N * 2 - 1, w = (y + 0.5) / N * 2 - 1, m1 = wall ? cloudNoise(x * 0.3 + v * 90, y * 0.42 + v * 40) - 0.5 : 0, m2 = wall ? cloudNoise(x * 0.4 + v * 50, y * 0.7 + v * 77) - 0.5 : 0, r = Math.hypot(u, w); if (r >= 1) continue; const p = wall ? u * 0.8 + w * 0.2 + m1 * 0.5 : u + Math.sin(w * 9 + v * 2) * 0.03, q = wall ? w * 1.15 + m2 * 0.5 : w + Math.sin(u * 11 + v) * 0.03; let h = 0, near = 0;
    for (const [a, b, m, z] of balls) { const e = ((p - a) ** 2 + (q - b) ** 2) / (m * m); if (e < 4) near += Math.exp(-e * 1.3) * m; if (e < 1) h = Math.max(h, z + Math.sqrt(1 - e) * m); }
    H[y * N + x] = h; const e = clamp((1 - r) * 2.4, 0, 1); A[y * N + x] = (1 - Math.exp(-near * near * 7)) * (wall ? clamp(0.62 + m1 * 1.3 + m2 * 1.3, 0.04, 2) : 0.45 + 1.1 * cloudNoise(x * 1.2 + v * 90, y * 1.2)) * e * e * (3 - 2 * e);
  }
  soft(H, wall ? 60 : 12); soft(A, wall ? 16 : 5); for (const a of A) sum += a; let gain = THICK / (sum / (N * N)); if (wall) for (let k = 0; k < 9; k++) { let n = 0; for (const a of A) n += Math.min(MOST, a * gain); gain *= COVER * N * N / n; } return (shapes[key] = { H, A, gain });
}
// deep: how strong light and shade are in it. A wall of smoke is made of hundreds and stays calm with less.
export function cloud(rgb, v, deep = 1) {
  const key = rgb + v + side + deep, s = pics.get(key); if (s) return s; const c = rgb.split(',').map(Number), dark = c[0] < 90, { H, A, gain } = shape(v, deep < 1), sx = side * 0.45, sy = -0.89;
  return pixels(key, N, N, (u, w, o, x, y) => {
    const i = y * N + x; if (A[i] <= 0.004) return; const gx = H[x < N - 1 ? i + 1 : i] - H[x ? i - 1 : i], gy = H[y < N - 1 ? i + N : i] - H[y ? i - N : i], l = clamp(0.9 + (0.02 - (gx * sx + gy * sy) * N * 0.095 + (H[i] - 0.4) * 0.34 + (u * sx + w * sy) * 0.16) * deep + (cloudNoise(x * 0.9 + v * 60, y * 0.9 + v * 23) - 0.5) * (deep < 1 ? 0.08 : 0.24), 0.6, 1.12), warm = l > 0.92 ? (l - 0.92) * (dark ? 80 : 40) : 0, cool = l < 0.85 ? (0.85 - l) * (dark ? 8 : 30) : 0;
    o[0] = c[0] * l + warm; o[1] = c[1] * l + warm * 0.84 + cool * 0.3; o[2] = c[2] * l + warm * 0.6 + cool; o[3] = Math.min(MOST, A[i] * gain);
  });
}
// Heat becomes colour: 0 is out, 1 is white.
const HOT = [[0, 96, 18, 4], [0.22, 196, 56, 12], [0.45, 250, 126, 34], [0.7, 255, 204, 98], [1, 255, 252, 228]];
function heat(t, o, a = 1) { if (t <= 0) return; let i = 1; while (i < 4 && HOT[i][0] < t) i++; const p = HOT[i - 1], q = HOT[i], f = clamp((t - p[0]) / (q[0] - p[0]), 0, 1); for (let k = 0; k < 3; k++) o[k] = p[k + 1] + (q[k + 1] - p[k + 1]) * f; o[3] = clamp(t * 2.6, 0, 1) * a; }
const around = (a, k, o) => cloudNoise(Math.cos(a) * k + 200 + o, Math.sin(a) * k + 200 + o * 1.7);
// A tongue of flame along +x: how hot it is at a point, length l, half as wide as w.
const jet = (x, y, a, l, w) => { const s = (x * Math.cos(a) + y * Math.sin(a)) / l, t = (y * Math.cos(a) - x * Math.sin(a)) / w; return s < -0.12 || s > 1 ? 0 : clamp(1.15 - Math.abs(t) / (0.35 + Math.sin(Math.min(1, s + 0.12) * 2.6) * 0.75), 0, 1) * (1.12 - s * 0.95); };
const FLASH = { muzzle: [[0, 0.95, 0.17], [0.62, 0.5, 0.1], [-0.62, 0.5, 0.1], [1.4, 0.28, 0.08], [-1.4, 0.28, 0.08]], muzzle2: [[0, 0.96, 0.15], [0.3, 0.62, 0.1], [-0.3, 0.62, 0.1], [1.15, 0.5, 0.12], [-1.15, 0.5, 0.12]], muzzle3: [[0, 0.97, 0.3], [0.24, 0.8, 0.2], [-0.24, 0.8, 0.2], [1.45, 0.66, 0.17], [-1.45, 0.66, 0.17], [2.2, 0.36, 0.12], [-2.2, 0.36, 0.12]] };
export function glow(name) {
  const s = pics.get(name); if (s) return s; const n = 96, R = n / 2;
  const disc = stops => { const cv = makeCanvas(n, n), g = cv.getContext('2d'), q = g.createRadialGradient(R, R, 0, R, R, R); for (const [o, c] of stops) q.addColorStop(o, c); g.fillStyle = q; g.fillRect(0, 0, n, n); pics.set(name, cv); return cv; };
  if (name === 'red') return disc([[0, 'rgba(255,226,190,1)'], [0.16, 'rgba(255,96,58,0.95)'], [0.42, 'rgba(240,44,24,0.5)'], [1, 'rgba(220,30,16,0)']]);
  if (name === 'light') return disc([[0, 'rgba(255,214,140,0.8)'], [0.14, 'rgba(255,192,112,0.52)'], [0.4, 'rgba(255,156,74,0.2)'], [0.7, 'rgba(255,130,50,0.06)'], [1, 'rgba(255,120,40,0)']]);
  if (name === 'core') return disc([[0, 'rgba(255,255,246,1)'], [0.35, 'rgba(255,232,164,0.95)'], [0.7, 'rgba(255,150,60,0.45)'], [1, 'rgba(255,90,20,0)']]);
  if (name === 'comet') return pixels(name, 160, 32, (x, y, o) => { const u = (x + 1) / 2, w = 0.16 + 0.7 * u ** 1.6, t = (1 - Math.abs(y) / w) * (0.12 + u ** 2.2 * 1.15) * (u > 0.93 ? (1 - u) / 0.07 : 1) + (cloudNoise(x * 60 + 300, y * 20 + 40) - 0.5) * 0.3 * (1 - u); heat(t, o, clamp(u * 3, 0, 1)); });
  if (name === 'wave') return pixels(name, 160, 160, (x, y, o) => { const r = Math.hypot(x, y), a = Math.atan2(y, x), e = (r - 0.84 + (around(a, 60, 9) - 0.5) * 0.12) / (r > 0.84 ? 0.07 : 0.2); o[0] = 226; o[1] = 214; o[2] = 190; o[3] = r > 0.99 ? 0 : Math.exp(-e * e) * (0.35 + around(a, 130, 60)) * 0.8; });
  if (FLASH[name]) return pixels(name, n, n, (x, y, o, i, j) => { let t = 0; const a = x + (cloudNoise(i * 3.1 + 40, j * 3.1) - 0.5) * 0.13, b = y + (cloudNoise(i * 3.1, j * 3.1 + 80) - 0.5) * 0.13; for (const q of FLASH[name]) t = Math.max(t, jet(a, b, ...q)); const r = Math.hypot(x, y); t = Math.max(t, 0.95 - r * 4.2) + Math.max(0, 0.16 - r * 0.2); heat(r > 0.98 ? 0 : t, o); });
  const v = +name.slice(-1) || 0;
  if (name.startsWith('flame')) { // tongues that lick away with the wind, along +x, out of a round bed of fire
    const fan = Array.from({ length: 6 }, (_, k) => [(k - 2.5) * 0.5 + (dice(k, v + 11) - 0.5) * 0.4, (0.55 + 0.42 * dice(k, v + 31)) * (1 - Math.abs(k - 2.5) * 0.13), 0.15 + 0.08 * dice(k, v + 51)]);
    return pixels(name, n, n, (x, y, o, i, j) => { const r = Math.hypot(x, y); if (r > 0.98) return; const a = (x + 0.42) * 0.78 + (cloudNoise(i * 1.3 + v * 97, j * 1.3) - 0.5) * 0.3, b = y * 0.8 + (cloudNoise(i * 1.3, j * 1.3 + v * 61 + 80) - 0.5) * 0.34; let t = Math.max(0, 0.8 - Math.hypot(a + 0.05, b) * 2.1); for (const q of fan) t = Math.max(t, jet(a, b, ...q) * 0.86); heat(t - 0.06, o, clamp(t * 1.6, 0, 1) * clamp((1 - r) * 6, 0, 1)); });
  }
  return pixels(name, n, n, (x, y, o, i, j) => { // a ball of fire that boils
    const r = Math.hypot(x, y); if (r > 0.98) return; const m = cloudNoise(i * 1.7 + v * 97, j * 1.7 + v * 41) - 0.5, f = cloudNoise(i * 4 + v * 11, j * 4 + v * 29) - 0.5; const t = (1 - r / (0.66 + 0.34 * around(Math.atan2(y, x), 30, v * 60))) * 1.05 + m * 0.95 + f * 0.16 - 0.05; heat(t, o, clamp(t * 1.9, 0, 1) * clamp((1 - r) * 4, 0, 1) * 0.92);
  });
}
// Earth thrown up by a shell, from above: jets of clods in all directions, thick at the hole and loose at the end.
export function burst(rgb, v) {
  const key = 'burst' + rgb + v; let cv = pics.get(key); if (cv) return cv; const n = 160, R = n / 2, c = rgb.split(',').map(Number); cv = makeCanvas(n, n); const g = cv.getContext('2d'); g.translate(R, R);
  for (let k = 0; k < 44; k++) {
    const a = k / 44 * TAU + dice(k, v) * 0.4, l = R * (0.4 + 0.58 * dice(k, v + 9) ** 1.5), m = 12 + (dice(k, v + 5) * 9 | 0), lit = 1 - Math.sin(a) * 0.14;
    for (let i = 0; i < m; i++) { const u = (i + dice(k * 31 + i, v)) / m, r = R * (0.052 * (1 - u) ** 1.4 + 0.009) * (0.5 + dice(k * 17 + i, v + 3) * 0.9), off = (dice(k * 13 + i, v + 7) - 0.5) * R * 0.1 * (0.3 + u), q = (0.42 + dice(k * 7 + i, v + 1) * 0.62) * lit; g.fillStyle = `rgba(${c.map(z => Math.min(255, Math.round(z * q))).join(',')},${(0.75 - u * 0.3).toFixed(2)})`; g.beginPath(); g.ellipse(Math.cos(a) * l * u - Math.sin(a) * off, Math.sin(a) * l * u + Math.cos(a) * off, r * 1.8, r, a, 0, TAU); g.fill(); }
  }
  pics.set(key, cv); return cv;
}
// The trail of a rocket as one long picture: thin and dense behind the rocket on the right, wide and torn at the other end. The light comes from above.
export function trail(v) {
  return pics.get('trail' + v) || pixels('trail' + v, 512, 40, (x, y, o, i, j) => {
    const u = (x + 1) / 2, w = 0.9 - 0.55 * u, m = cloudNoise(i * 0.9 + v * 150, j * 2.2 + v * 60) - 0.5, f = cloudNoise(i * 2.6, j * 5 + v * 90) - 0.5, q = y + (cloudNoise(i * 0.34 + v * 77, 40) - 0.5) * 0.5 * (1 - u), a = clamp((1 - Math.abs(q) / w) * 1.7 + m * 1.5 + f * 0.5 - 0.1, 0, 1);
    const l = 0.93 - q / w * 0.17 + m * 0.3; o[0] = 226 * l; o[1] = 222 * l; o[2] = 214 * l + 6; o[3] = a * clamp((1 - u) * 60, 0, 1) * clamp(u * 1.9 - 0.12, 0, 1) ** 1.3 * 0.86;
  });
}
