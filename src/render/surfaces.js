// Small painted textures for the ground, made in code once and read like the noise in terrain.js: one byte a sample, 512 x 512, and they
// repeat. Blades, clods and plain grain share one table, eight bits each. The average of blades and clods is a half, so they change how a surface looks and not its colour.
const N = 512, M = N - 1, at = (x, y) => (y & M) << 9 | (x & M);
let made = null;
function level(a, gain) { // average to a half, the usual range to about 0..1
  let m = 0, s = 0; const n = a.length, out = new Uint8Array(n); for (let i = 0; i < n; i++) m += a[i]; m /= n; for (let i = 0; i < n; i++) s += (a[i] - m) * (a[i] - m); const k = gain / (Math.sqrt(s / n) || 1);
  for (let i = 0; i < n; i++) { const v = (0.5 + (a[i] - m) * k) * 255; out[i] = v < 0 ? 0 : v > 255 ? 255 : v; } return out;
}
// noise(x, y): the smooth noise of terrain.js. In slices for buildAll(), and in one go for whoever asks for them earlier.
export const woven = () => !!made;
export function surfaces(noise) { if (!made) for (const _ of weave(noise)); return made; }
export function* weave(noise) {
  if (made) return; let s = 991; const r = () => { s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9E3779B9 | 0; return ((s ^ (s >>> 13)) >>> 0) / 4294967296; };
  // Blades of grass: short strokes, dark at the foot and light at the tip, that lean the same way as their neighbours.
  const G = new Float32Array(N * N).fill(0.42);
  for (let k = 0; k < 4800; k++) {                              // in tufts, every one a little lighter or darker than the next
    if (k % 400 === 399) yield; const X = r() * N, Y = r() * N, lean = -1.5708 + (noise(X, Y) - 0.5) * 3, own = 0.2 + r() * 0.8, wide = 1.5 + r() * 3;
    for (let b = 0; b < 9; b++) {
      const o = (r() - 0.5) * 2, an = lean + o * 0.8, l = 4 + r() * 7, v = own * (0.55 + r() * 0.45), c = Math.cos(an), q = Math.sin(an); let x = X + o * wide, y = Y + (r() - 0.5) * wide;
      for (let i = 0; i < l; i++) { const j = at(x | 0, y | 0); G[j] = G[j] * 0.4 + (0.12 + 0.88 * v * (i / l)) * 0.6; x += c; y += q; }
    }
  }
  // Clods of earth: round lumps of every size with the light from above, the small ones on top, and a stone here and there.
  const E = new Float32Array(N * N).fill(0.5);
  for (let k = 0; k < 15000; k++) {
    if (k % 1000 === 999) yield; const R = 1 + 4.6 * (1 - k / 15000) ** 2 * (0.5 + r()), X = r() * N, Y = r() * N, t = 0.42 + r() * 0.16, m = Math.ceil(R) + 1, stone = k > 14780 ? 0.34 : 0;
    for (let j = -m; j <= m; j++) for (let i = -m; i <= m; i++) {
      const u = i / R, v = j / R, d = u * u + v * v; if (d > 1.5) continue; const o = at((X + i) | 0, (Y + j) | 0);
      if (d < 1) E[o] += ((t + stone - v * 0.3 * Math.sqrt(1 - d * 0.6) - (d > 0.6 ? 0.07 : 0)) - E[o]) * 0.8; else if (v > 0) E[o] *= 0.86;
    }
  }
  // Cracks: lines that wander, split and die out. 0 is whole.
  const C = new Uint8Array(N * N), walk = (x, y, a, n, w) => {
    for (; n > 0; n--) {
      a += (r() - 0.5) * 0.5; x += Math.cos(a); y += Math.sin(a); const f = 255 * w * Math.min(1, n / 14) * (0.6 + r() * 0.4);
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const o = at((x + i) & M, (y + j) & M); C[o] = Math.max(C[o], f * (i || j ? (i && j ? 0.16 : 0.34) : 1)); }
      if (r() < 0.018 && n > 12) walk(x, y, a + (r() < 0.5 ? 1 : -1) * (0.7 + r() * 0.8), n * (0.3 + r() * 0.4), w * 0.8);
    }
  };
  for (let k = 0; k < 34; k++) walk(r() * N, r() * N, r() * 6.283, 30 + r() * 110, 0.6 + r() * 0.4);
  yield; const g = level(G, 0.24); yield; const e = level(E, 0.2); yield; const all = new Uint32Array(N * N); for (let i = 0; i < all.length; i++) all[i] = g[i] | e[i] << 8 | (r() * 256) << 16;
  made = { all, cracks: C };
}
