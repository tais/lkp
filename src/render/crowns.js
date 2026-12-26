// Trees, hedges and bushes from above, painted leaf by leaf into one array: boughs give the form, small dabs the leaves.
import { TAU, clamp } from '../core/math.js';
import { makeCanvas } from './pencil.js';

// n: dabs, d: size of a dab, out: how far the boughs lie from the trunk, b: size of a bough, k: boughs, open: how much ground shows through, flat: light like a table and not like a dome
const FORM = {
  oak: { n: 700, d: 0.08, out: 0.5, b: 0.4, k: 8, open: 0.05, reach: 0.95 },
  ash: { n: 540, d: 0.073, out: 0.55, b: 0.34, k: 9, open: 0.42, reach: 0.95 },
  birch: { n: 560, d: 0.06, out: 0.46, b: 0.34, k: 8, open: 0.45, warp: 0.3, reach: 0.86 },
  fruit: { n: 520, d: 0.085, out: 0.36, b: 0.42, k: 6, open: 0.12, reach: 0.8 },
  pine: { n: 620, d: 0.062, out: 0.52, b: 0.33, k: 10, open: 0.45, warp: 0.36, reach: 0.93 },
  olive: { n: 620, d: 0.07, out: 0.4, b: 0.36, k: 6, open: 0.3, reach: 0.82 },
  acacia: { n: 640, d: 0.06, out: 0.6, b: 0.32, k: 10, open: 0.6, flat: 0.6, reach: 0.97 },
  bush: { n: 420, d: 0.09, out: 0.42, b: 0.42, k: 6, open: 0.25, reach: 0.93 },
  hedge: { n: 420, d: 0.1, out: 0.44, b: 0.46, k: 6, open: 0.15, flat: 0.72, rim: 0, reach: 0.96 },
};
// Twelve trees for each landscape. The first eight make up a wood, the last four stand alone, in rows and in gardens.
export const TREES = {
  temperate: [['oak', '#4c6533'], ['oak', '#566c35'], ['oak', '#435c33'], ['ash', '#5f7038'], ['ash', '#5a7036'], ['birch', '#6c7a42'], ['ash', '#526a37'], ['oak', '#5f6d35'],
    ['fruit', '#5c7338'], ['fruit', '#66753f'], ['ash', '#61733a'], ['oak', '#4e6834']],
  arid: [['acacia', '#878650'], ['acacia', '#918c5a'], ['olive', '#838a58'], ['olive', '#8b9162'], ['olive', '#767e4e'], ['palm', '#85874f'], ['pine', '#6f7849'], ['acacia', '#7f7e47'],
    ['palm', '#888a52'], ['palm', '#7a7f4a'], ['olive', '#888f5f'], ['olive', '#7b8253']],
  boreal: [['spruce', '#44593f'], ['spruce', '#4b6243'], ['spruce', '#3f533b'], ['spruce', '#526645'], ['pine', '#4b6446'], ['pine', '#54694a'], ['birch', '#5f7046'], ['birch', '#687749'],
    ['spruce', '#485e41'], ['birch', '#647348'], ['pine', '#4f6648'], ['spruce', '#455c40']],
};
const NOISE = new Float32Array(128 * 128);
const rnd = (a, b = 0) => { let n = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
for (let i = 0; i < NOISE.length; i++) NOISE[i] = rnd(i, 77);

export function crownPixels(px, seed, kind, color, light, glow = 0) {
  const R = px / 2, V = new Float32Array(px * px), A = new Float32Array(px * px), at = Math.hypot(light.x, light.y) || 1, sx = -light.x / at, sy = -light.y / at; let k = 0, dabs = 0;   // two counters, so that every size of a picture is the same tree
  const r = () => rnd(seed * 7919 + 13, k++);
  const dab = (x, y, d, lum, a = 1, rag = 0.9) => {
    const m = Math.max(d * R, 0.7), X = (x + 1) * R - 0.5, Y = (y + 1) * R - 0.5, e = m * (1.2 + rag * 0.25), s = dabs++, most = (1.2 + rag * 0.5) ** 2, x0 = Math.max(0, Math.ceil(X - e)), x1 = Math.min(px - 1, X + e), y1 = Math.min(px - 1, Y + e), gx = sx * 0.17 / m, gy = sy * 0.17 / m;
    for (let j = Math.max(0, Math.ceil(Y - e)); j <= y1; j++) {
      const v = (j - Y) / m, vv = v * v, row = ((j + s) & 127) << 7, l = lum + (j - Y) * gy;
      for (let i = x0; i <= x1; i++) {
        const u = (i - X) / m, qq = u * u + vv; if (qq > most) continue; const q = 1.2 - Math.sqrt(qq) - (NOISE[row | ((i + s * 5) & 127)] - 0.5) * rag; if (q <= 0) continue;
        let w = q * m * 1.1; w = w > 1 ? a : w * a; const o = j * px + i; V[o] += (l + (i - X) * gx - V[o]) * w; A[o] += (1 - A[o]) * w;
      }
    }
  };
  const line = (x0, y0, x1, y1, d, l0, l1, a = 1) => { const n = Math.max(2, Math.hypot(x1 - x0, y1 - y0) / Math.max(d, 1 / R) | 0); for (let i = 0; i <= n; i++) dab(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, d * (1.1 - i / n * 0.6), l0 + (l1 - l0) * i / n, a, 0.4); };
  const F = FORM[kind] || {}, dark = F.rim ?? 0.42;
  if (kind === 'spruce') {                                   // whorls of branches, the lowest first, each a little shorter and lighter
    for (let t = 0; t < 5; t++) { const len = 0.9 - t * 0.17, n = 21 - t * 3, turn = r() * TAU;
      for (let i = 0; i < n; i++) { const an = turn + (i + (r() - 0.5) * 0.7) / n * TAU, c = Math.cos(an), s = Math.sin(an), l = len * (0.78 + r() * 0.24), lit = 0.47 + t * 0.06 + (c * sx + s * sy) * 0.35 + (r() - 0.5) * 0.2;
        for (let q = 0.12; q < 1; q += 0.13) { const g = (1.12 - q) * 0.17 * (1 - t * 0.08); for (const o of [-1, 1]) line(c * l * q, s * l * q, c * l * (q + 0.16) - s * o * g, s * l * (q + 0.16) + c * o * g, 0.035, lit - 0.2, lit + 0.16 * q); }
        line(0, 0, c * l, s * l, 0.03, lit - 0.06, lit + 0.2); } }
    dab(0, 0, 0.06, 0.9);
  } else if (kind === 'palm') {
    for (let p = 0; p < 2; p++) for (let i = 0; i < 11 - p; i++) { const an = (i + p * 0.5 + (r() - 0.5) * 0.9) / (11 - p) * TAU + seed, l = (p ? 0.7 : 0.94) * (0.72 + r() * 0.28), bend = (r() - 0.5) * 1.3, lit = 0.6 + p * 0.2 + (Math.cos(an) * sx + Math.sin(an) * sy) * 0.3 + (r() - 0.5) * 0.14;
      let x = 0, y = 0; for (let q = 0; q < 10; q++) { const a = an + bend * q / 10, c = Math.cos(a), s = Math.sin(a), g = 0.2 * Math.sin(0.35 + q * 0.27); x += c * l / 10.5; y += s * l / 10.5;
        for (const o of [-1, 1]) line(x, y, x + c * g * 0.75 - s * o * g * 0.75, y + s * g * 0.75 + c * o * g * 0.75, 0.026, lit + 0.08, lit - 0.16 + (r() - 0.5) * 0.12); dab(x, y, 0.026, lit + 0.2); } }
    dab(0, 0, 0.09, 0.4);
  } else {
    const B = [], L = 0.72, up = 0.69, warp = F.warp || 0.18, reach = F.reach * (0.88 + r() * 0.12);
    for (let i = 0; i < F.k; i++) { const an = i ? (i + (r() - 0.5) * 0.9) / (F.k - 1) * TAU : 0, q = i ? F.out * (0.72 + r() * 0.5) : 0.06, b = Math.min(F.b * (0.75 + r() * 0.5), reach - q - 0.02); B.push([Math.cos(an) * q, Math.sin(an) * q, b, (1 - q) * 0.5 + r() * 0.22]); }
    const list = []; for (let i = 0; i < F.n; i++) {
      const [bx, by, b] = B[(r() * F.k) | 0], an = r() * TAU, q = Math.sqrt(r()) * b, x = bx + Math.cos(an) * q, y = by + Math.sin(an) * q; let top = -1, second = -1, nx = 0, ny = 0, nz = 1; const wx = x + (NOISE[((y * 9 + 40) & 127) << 7 | ((x * 9 + seed) & 127)] - 0.5) * warp, wy = y + (NOISE[((y * 9 + 80) & 127) << 7 | ((x * 9 + seed * 3) & 127)] - 0.5) * warp;
      for (const [cx, cy, c, z] of B) { const u = (wx - cx) / c, v = (wy - cy) / c, e = 1.1 - u * u - v * v; if (e < 0) continue; const s = Math.sqrt(e), h = z + c * s; if (h > top) { second = top; top = h; nx = u; ny = v; nz = s; } else if (h > second) second = h; }
      const f = 1 - (F.flat || 0), lit = Math.max(0, (nx * f * 0.75 + x * 0.55 * f) * sx * L + (ny * f * 0.75 + y * 0.55 * f) * sy * L + (nz * 0.7 + 0.3) * up), crease = second > 0 ? clamp(1 - (top - second) * 9, 0, 1) * 0.13 : 0;
      list.push([top + r() * 0.22, x, y, F.d * (0.55 + r() * 0.7), 0.13 + glow + lit * 0.8 - crease + (r() - 0.5) * 0.42]);
    }
    for (const [x, y, b] of B) dab(x, y, b * 0.85, 0.2, 1 - F.open, 0.5);
    list.sort((a, b) => a[0] - b[0]); for (const [, x, y, d, l] of list) dab(x, y, d, l, 0.92);
  }
  const c = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)), d = new Uint8ClampedArray(px * px * 4), off = Math.round(px * 0.035);
  const ox = Math.round(sx * off), oy = Math.round(sy * off);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const i = y * px + x, o = i * 4, q = Math.sqrt((x + 0.5 - R) ** 2 + (y + 0.5 - R) ** 2) / R, a = A[i] * clamp((1 - q) * R * 0.8, 0, 1);
    // A dark rim on the far side: it lifts the crown off the one below.
    const X = x + ox, Y = y + oy, rim = X < 0 || Y < 0 || X >= px || Y >= px ? 0 : A[Y * px + X] * dark * clamp((1 - q) * 9, 0, 1), all = a + rim * (1 - a); if (all < 0.01) continue;
    const l = clamp(V[i], 0.12, 1.25) * (0.93 + NOISE[(i * 7) & 16383] * 0.14), w = l - 0.62, g = a / all;
    d[o] = (c[0] * (0.29 + l * 0.84) + (w > 0 ? w * 28 : w * 8)) * g; d[o + 1] = (c[1] * (0.31 + l * 0.83) + (w > 0 ? w * 18 : 0)) * g; d[o + 2] = (c[2] * (0.32 + l * 0.74) + (w > 0 ? w * 6 : -w * 7)) * g; d[o + 3] = all * 255;
  }
  return d;
}
export function crownSprite(px, seed, kind, color, light, glow) {
  const cv = makeCanvas(px, px), g = cv.getContext('2d'), im = g.createImageData(px, px); im.data.set(crownPixels(px, seed, kind, color, light, glow)); g.putImageData(im, 0, 0); return cv;
}
// What kind of shadow a tree throws: a pointed one or a round one, how high the crown sits, how much light falls through.
export function treeShade(biome, v) { const [kind] = TREES[biome][v]; return SHADE[kind] || SHADE.oak; }
const SHADE = { spruce: { cone: true, high: 1.3, open: 0.2 }, oak: { high: 1.1, open: 0.35 }, ash: { high: 1.1, open: 0.5 }, birch: { high: 1.1, open: 0.55 }, pine: { high: 1.2, open: 0.5 }, palm: { star: true, high: 1.3, open: 0.1 }, acacia: { high: 1, open: 0.6 }, fruit: { high: 0.95, open: 0.35 }, olive: { high: 0.95, open: 0.45 } };
