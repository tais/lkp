// A thin pen around a 2D context, and the few strokes that men and vehicles are made of. Everything is in metres, facing +x.
// lx, ly is the direction of the sun in the frame of the thing that is drawn.
import { TAU, clamp } from '../core/math.js';
import { makeCanvas } from './pencil.js';

const rgb = new Map();
export function parseColor(hex) {
  let c = rgb.get(hex);
  if (!c) { c = hex[0] === '#' ? [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) : hex.match(/\d+/g).slice(0, 3).map(Number); rgb.set(hex, c); }
  return c;
}
// f below 1 darkens, above 1 moves towards white.
export function tone(hex, f, alpha = 1) {
  const c = parseColor(hex), q = v => Math.round(clamp(f <= 1 ? v * f : v + (255 - v) * (f - 1), 0, 255));
  return alpha >= 1 ? `rgb(${q(c[0])},${q(c[1])},${q(c[2])})` : `rgba(${q(c[0])},${q(c[1])},${q(c[2])},${alpha})`;
}
const lit = a => `rgba(255,250,232,${clamp(a, 0, 1).toFixed(3)})`, dim = a => `rgba(9,11,12,${clamp(a, 0, 1).toFixed(3)})`;

// In silhouette mode every shape is drawn in one colour, a little larger: that gives edges and shadows without describing each figure twice.
export class Pen {
  constructor(g) { this.g = g; this.sil = null; this.grow = 0; this.shade = false; this.skin = null; this.px = 32; this.top = false; }   // top: this is a turret. px: pixels a metre, under 16 (small) everything fine is left out. shade: this round is the shadow, where a whip antenna would leave a rake. skin: the patches of paint
  get small() { return this.px < 16; }
  fill(c) { this.g.fillStyle = this.sil || c; this.g.fill(); }
  oval(x, y, rx, ry, c, rot = 0) { const g = this.g; g.beginPath(); g.ellipse(x, y, rx + this.grow, ry + this.grow, rot, 0, TAU); this.fill(c); }
  box(x, y, w, h, r, c) { const g = this.g, k = this.grow; g.beginPath(); g.roundRect(x - k, y - k, w + 2 * k, h + 2 * k, r + k); this.fill(c); }
  limb(pts, w, c) {
    const g = this.g; g.beginPath(); g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.lineWidth = w + 2 * this.grow; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = this.sil || c; g.stroke();
  }
  trace(pts) { const g = this.g; g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); }
  poly(pts, c) {
    const g = this.g; this.trace(pts); this.fill(c);
    if (this.sil && this.grow) { g.lineWidth = 2 * this.grow; g.lineJoin = 'round'; g.strokeStyle = this.sil; g.stroke(); }
  }
  // Fine lines are detail only: skipped in silhouettes.
  line(pts, w, c) { if (!this.sil && w * this.px > 0.42) this.limb(pts, w, c); }
  // Many short lines of one kind, as one stroke. list: [x, y, x, y] each
  comb(list, w, c) { if (this.sil || w * this.px < 0.42) return; const g = this.g; g.beginPath(); for (const [a, b, x, y] of list) { g.moveTo(a, b); g.lineTo(x, y); } g.lineWidth = w; g.lineCap = 'round'; g.strokeStyle = c; g.stroke(); }
  ring(x, y, r, w, c) {
    if (this.sil) return; const g = this.g; g.beginPath(); g.arc(x, y, r, 0, TAU); g.lineWidth = w; g.strokeStyle = c; g.stroke();
  }
  // ---------- things with a height: a hair of shade on one side and of light on the other ----------
  lump(x, y, w, h, r, c, lx, ly, z = 0.05) {
    if (this.sil) return; this.box(x - lx * z, y - ly * z, w, h, r, dim(this.small ? 0.3 : 0.5)); this.box(x, y, w, h, r, c); if (this.small) return; const k = Math.min(w, h) * 0.24;
    this.box(x + k * 0.5 + lx * k * 0.45, y + k * 0.5 + ly * k * 0.45, w - k, h - k, r * 0.8, lit(0.13));
  }
  dome(x, y, rx, ry, c, lx, ly, rot = 0, z = 0.05) {
    if (this.sil) return; this.oval(x - lx * z, y - ly * z, rx, ry, dim(0.5), rot); this.oval(x, y, rx, ry, c, rot); this.oval(x + lx * rx * 0.2, y + ly * ry * 0.2, rx * 0.72, ry * 0.72, lit(0.13), rot);
  }
  rod(pts, w, c, lx, ly, z = 0.05) {
    if (this.sil) { this.limb(pts, w, c); return; } const by = (dx, dy) => pts.map((v, i) => v + (i % 2 ? dy : dx));
    this.limb(by(-lx * z, -ly * z), w, dim(0.45)); this.limb(pts, w, c); this.limb(by(lx * w * 0.2, ly * w * 0.2), w * 0.34, lit(0.3));
  }
}

// A raised plate: paint with its patches first, then the light over it. The outer edge falls away on all sides.
export function plate(p, pts, ix, iy, color, lx, ly, mx = 0, my = 0) {
  p.poly(pts, color); if (p.sil) return; const g = p.g, n = pts.length, inner = pts.map((v, i) => (i % 2 ? v - Math.sign(v - my) * iy : v - Math.sign(v - mx) * ix));
  if (p.skin) { g.save(); p.trace(pts); g.clip(); p.skin(p, Math.min(...pts.filter((_, i) => i % 2)), Math.max(...pts.filter((_, i) => i % 2))); g.restore(); }
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n, ex = pts[j] - pts[i], ey = pts[j + 1] - pts[i + 1], l = Math.hypot(ex, ey) || 1;
    let nx = ey / l, ny = -ex / l; if (nx * (pts[i] + pts[j] - 2 * mx) + ny * (pts[i + 1] + pts[j + 1] - 2 * my) < 0) { nx = -nx; ny = -ny; }
    const k = nx * lx + ny * ly; p.poly([pts[i], pts[i + 1], pts[j], pts[j + 1], inner[j], inner[j + 1], inner[i], inner[i + 1]], k > 0 ? lit(0.06 + 0.3 * k) : dim(0.1 - 0.36 * k));
  }
  p.poly(inner, lit(p.small && p.top ? 0.19 : 0.05));
}

// ---------- small tables, made once ----------
const noise = (() => { const t = new Float32Array(4096); for (let i = 0; i < 4096; i++) { let n = Math.imul(i + 11, 374761393); n = Math.imul(n ^ (n >>> 13), 1274126177); t[i] = ((n ^ (n >>> 16)) >>> 0) / 4294967295; } return t; })();
export const dice = i => noise[i & 4095];
const soft = (x, y, n, s) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v), at = (p, q) => noise[(((p % n) + n) % n + (((q % n) + n) % n) * n + s * 577) & 4095]; return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b; };
const sheets = new Map(), sheet = (key, w, h, at) => { let c = sheets.get(key); if (c) return c; c = makeCanvas(w, h); const g = c.getContext('2d'), im = g.createImageData(w, h); for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k += 4) at(x, y, im.data, k); g.putImageData(im, 0, 0); sheets.set(key, c); return c; };
// Weather on paint: faint clouds, streaks and scratches, dark and light. Laid over a whole vehicle.
export const worn = () => sheet('worn', 128, 128, (x, y, d, k) => { const v = soft(x / 16, y / 16, 8, 1) * 0.5 + soft(x / 5.33, y / 5.33, 24, 2) * 0.3 + soft(x / 2, y / 2, 64, 3) * 0.32 - 0.56, a = Math.min(0.5, Math.abs(v) * 0.95); d[k] = d[k + 1] = d[k + 2] = v > 0 ? 255 : 0; if (v > 0) d[k + 2] = 225; d[k + 3] = a * 255 * (v > 0 ? 0.62 : 0.9); });
// Dried mud, thick along the upper edge of the picture and gone at the lower one.
export const splash = ([r, g, b]) => sheet(`mud${r},${g},${b}`, 256, 48, (x, y, d, k) => { const u = y / 48, n = soft(x / 12, y / 8, 21, 4) * 0.45 + soft(x / 4, y / 4, 64, 5) * 0.35 + noise[(x * 31 + y * 977) & 4095] * 0.2, a = clamp((n - 0.2 - u * 0.72) * 3.2, 0, 1), f = 0.74 + 0.34 * soft(x / 3, y / 3, 85, 6); d[k] = r * f; d[k + 1] = g * f; d[k + 2] = b * f; d[k + 3] = a * 190 * (1 - u * u); });

// Patches of paint: loose round shapes with an uneven edge, the same ones for the same seed. cols: [colour, how many, how large]
export function patches(seed, cols, L, W, alpha = 1) {
  const out = []; let k = seed * 97 + 13; const r = () => dice(k++);
  for (const [color, n, size] of cols) for (let i = 0; i < n; i++) {
    const x = (((i + 0.2 + r() * 0.6) / n) * 2 - 1) * L, y = (r() * 2 - 1) * W, a = r() * 3, s = size * (0.75 + r() * 0.6), pts = []; for (let j = 0; j < 9; j++) { const q = j / 9 * TAU, d = s * (0.55 + r() * 0.75), u = Math.cos(q) * d * 1.5, v = Math.sin(q) * d * 0.72; pts.push([x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)]); }
    out.push([alpha < 1 ? tone(color, 1, alpha) : color, pts, y - s * 1.6, y + s * 1.6]);
  }
  return (p, y0 = -9, y1 = 9) => { const { g } = p; for (const [color, q, lo, hi] of out) { if (hi < y0 || lo > y1) continue; g.beginPath(); for (let j = 0; j < 9; j++) { const [ax, ay] = q[j], [bx, by] = q[(j + 1) % 9]; if (!j) { const [zx, zy] = q[8]; g.moveTo((zx + ax) / 2, (zy + ay) / 2); } g.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2); } g.closePath(); g.fillStyle = color; g.fill(); } };
}

// Stands in for a context and draws nothing: it only keeps the box that the ink would fill, in px, so a picture is known to be small before it is painted.
// What is laid over ink that is there already or takes it away makes no picture larger. lid: the box of what is clipped.
export class Ruler {
  constructor(w, h) { this.w = w; this.h = h; this.m = [1, 0, 0, 1, 0, 0]; this.lid = [0, 0, w, h]; this.box = [w, h, 0, 0]; this.stack = []; this.lineWidth = 1; this.globalCompositeOperation = 'source-over'; this.beginPath(); }
  // In whole px and with a clear one all round: [x, y, w, h]
  whole() { const [x, y, X, Y] = this.box.map((v, i) => clamp(i < 2 ? Math.floor(v) - 2 : Math.ceil(v) + 2, 0, i & 1 ? this.h : this.w)); return [x, y, Math.max(1, X - x), Math.max(1, Y - y)]; }
  save() { this.stack.push([this.m, this.lid, this.lineWidth, this.globalCompositeOperation]); }
  restore() { [this.m, this.lid, this.lineWidth, this.globalCompositeOperation] = this.stack.pop(); }
  by(a, b, c, d, e, f) { const m = this.m; this.m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]]; }
  translate(x, y) { this.by(1, 0, 0, 1, x, y); }
  scale(x, y) { this.by(x, 0, 0, y, 0, 0); }
  rotate(a) { const c = Math.cos(a), s = Math.sin(a); this.by(c, s, -s, c, 0, 0); }
  beginPath() { this.path = [1e9, 1e9, -1e9, -1e9]; }
  closePath() {}
  // u, v: how far it reaches to the sides of that place, in px
  moveTo(x, y, u = 0, v = 0) { const m = this.m, p = this.path, X = m[0] * x + m[2] * y + m[4], Y = m[1] * x + m[3] * y + m[5]; if (X - u < p[0]) p[0] = X - u; if (Y - v < p[1]) p[1] = Y - v; if (X + u > p[2]) p[2] = X + u; if (Y + v > p[3]) p[3] = Y + v; }
  lineTo(x, y) { this.moveTo(x, y); }
  quadraticCurveTo(a, b, x, y) { this.moveTo(a, b); this.moveTo(x, y); }
  ellipse(x, y, rx, ry, a) { const m = this.m, c = Math.cos(a), s = Math.sin(a), far = (i, p = rx * (m[i] * c + m[i + 2] * s), q = ry * (m[i + 2] * c - m[i] * s)) => Math.sqrt(p * p + q * q); this.moveTo(x, y, far(0), far(1)); }
  arc(x, y, r) { this.ellipse(x, y, r, r, 0); }
  rect(x, y, w, h) { this.moveTo(x, y); this.moveTo(x + w, y); this.moveTo(x, y + h); this.moveTo(x + w, y + h); }
  roundRect(x, y, w, h) { this.rect(x, y, w, h); }
  within(k) { const p = this.path, l = this.lid; return [Math.max(p[0] - k, l[0]), Math.max(p[1] - k, l[1]), Math.min(p[2] + k, l[2]), Math.min(p[3] + k, l[3])]; }
  clip() { this.lid = this.within(0); }
  ink(k) { const how = this.globalCompositeOperation; if (how === 'source-atop' || how === 'destination-out') return; const [x, y, X, Y] = this.within(k), b = this.box; if (x < X && y < Y) this.box = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], X), Math.max(b[3], Y)]; }
  fill() { this.ink(0); }
  stroke() { this.ink(this.lineWidth / 2 * Math.hypot(this.m[0], this.m[1])); }
  fillRect(x, y, w, h) { this.beginPath(); this.rect(x, y, w, h); this.ink(0); }
  drawImage(im, ...a) { this.fillRect(...a.slice(-4)); }
  createLinearGradient() { return { addColorStop() {} }; }
  createRadialGradient() { return { addColorStop() {} }; }
}
