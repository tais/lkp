// Roofs with age: faded tiles and slates, sheet metal with rust, flat roofs with gravel and standing water, moss, soot, gutters, and holes that show the timber.
// The middle stays calm, because the number of floors stands on it.
import { T } from '../data/tiles.js';
import { clamp, TAU } from '../core/math.js';
import { tone } from './sprites.js';

const MOSS = [88, 98, 54], LICHEN = [172, 166, 132], RUST = [120, 76, 48], WOOD = [104, 82, 56], DUST = [196, 174, 134];
export const digit = b => Math.min(b.h * 0.78, b.w * 0.95, 13); // how tall the number is, see floors.js

// t: the terrain, r: the roof, N and G: its tables of smooth and of grainy noise.
export function* paintRoof(t, r, ppm, cv, N, G, hash) {
  const { map, w, light, known } = t, { b, style } = r, pw = r.w * ppm, ph = r.h * ppm, g = cv.getContext('2d'), im = g.createImageData(pw, ph), out = im.data, tw = r.w, th = r.h,
    on = new Uint8Array(tw * th), gone = new Uint8Array(tw * th), torn = new Uint8Array(tw * th);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    const X = r.x + x, Y = r.y + y; if (map.buildingAt(X, Y) !== b.id) continue; on[y * tw + x] = 1; const k = known[Y * w + X]; if (k !== T.RUBBLE && k !== T.CRATER && k !== T.WRECK) continue;
    gone[y * tw + x] = 1; for (let j = Math.max(0, y - 2); j <= Math.min(th - 1, y + 2); j++) for (let m = Math.max(0, x - 2); m <= Math.min(tw - 1, x + 2); m++) torn[j * tw + m] = 1;
  }
  const L = new Int16Array(tw * th), Rr = new Int16Array(tw * th), U = new Int16Array(tw * th), D = new Int16Array(tw * th);
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) { const i = y * tw + x; if (on[i]) { L[i] = x && on[i - 1] ? L[i - 1] : x; U[i] = y && on[i - tw] ? U[i - tw] : y; } }
  for (let y = th - 1; y >= 0; y--) for (let x = tw - 1; x >= 0; x--) { const i = y * tw + x; if (on[i]) { Rr[i] = x < tw - 1 && on[i + 1] ? Rr[i + 1] : x + 1; D[i] = y < th - 1 && on[i + tw] ? D[i + tw] : y + 1; } }
  const c = [1, 3, 5].map(k => parseInt(style.color.slice(k, k + 2), 16)), wide = b.w >= b.h, { form, skin } = style, flat = form === 'flat', over = flat ? 0.06 : 0.28, seed = (b.id * 71 + t.seed) & 511, half = (wide ? b.h : b.w) / 2, fine = ppm > 12,
    arid = t.biome === 'arid', slate = skin === 'tile' && Math.max(...c) - Math.min(...c) < 18, rnd = k => hash(b.id * 13 + k, t.seed & 1023), age = 0.35 + rnd(90) * 0.65, wet = arid ? 0 : t.biome === 'boreal' ? 1 : 0.85, high = slate ? 0.27 : 0.36, broad = slate ? 0.24 : 0.3,
    felt = flat && !arid && rnd(91) < 0.5, cx = 1 + b.w / 2, cy = 1 + b.h / 2, dig = digit(b), near = 1 / (dig * 0.3), grey = slate || flat ? 0.05 : skin === 'sheet' ? 0.22 : 0.17;
  const maskAt = (x, y) => { const X = Math.floor(x), Y = Math.floor(y); return X >= 0 && Y >= 0 && X < tw && Y < th && on[Y * tw + X]; }, rows = Math.max(4, Math.round(5000 / pw));
  const smoothly = (x, y) => { const a = x - (x | 0), b = y - (y | 0), i = (y & 511) << 9, j = ((y + 1) & 511) << 9, k = x & 511, l = (x + 1) & 511; return (N[i | k] * (1 - a) + N[i | l] * a) * (1 - b) + (N[j | k] * (1 - a) + N[j | l] * a) * b; }; // standing water has round edges
  const AROUND = [[over, 0], [-over, 0], [0, over], [0, -over], [over, over], [-over, over], [over, -over], [-over, -over]];
  for (let py = 0; py < ph; py++, py % rows || (yield)) for (let qx = 0; qx < pw; qx++) {
    let x = (qx + 0.5) / ppm, y = (py + 0.5) / ppm, eave = 0;
    if (!maskAt(x, y)) {                                               // the overhang: the ends of the tiles, then a gutter, or a board on a gable
      for (const [a, d] of AROUND) if (maskAt(x + a, y + d)) { eave = maskAt(x + a * 0.5, y + d * 0.5) ? 1 : flat ? 1 : form !== 'hip' && (wide ? a : d) ? 3 : 2; x += a; y += d; break; }
      if (!eave) continue;
    }
    const X = x | 0, Y = y | 0, i = Y * tw + X, n1 = N[((y * 9 + seed) & 511) << 9 | ((x * 9 + seed * 3) & 511)], n3 = G[((py + seed) & 511) << 9 | (qx & 511)], n4 = flat ? smoothly(x * 2.3 + seed, y * 2.3 + seed * 5) : N[((y * 2.3 + seed * 5) & 511) << 9 | ((x * 2.3 + seed) & 511)];
    const dl = x - L[i], dr = Rr[i] - x, du = y - U[i], dd = D[i] - y; let nx = 0, ny = 0, m = 0, along = 0, q = 1, hole = 0;
    if (form === 'hip') {
      m = Math.min(dl, dr, du, dd); if (m === dl) { nx = -1; along = y; } else if (m === dr) { nx = 1; along = y; } else if (m === du) { ny = -1; along = x; } else { ny = 1; along = x; }
    } else if (form === 'gable') { if (wide) { m = Math.min(du, dd); ny = du < dd ? -1 : 1; along = x; } else { m = Math.min(dl, dr); nx = dl < dr ? -1 : 1; along = y; } }
    else if (form === 'arch') { const a = wide ? du : dl, z = wide ? dd : dr, k = a / (a + z) * 2 - 1; if (wide) ny = k; else nx = k; along = wide ? x : y; m = Math.min(a, z); }
    else along = wide ? y : x;
    const lit = -(nx * light.x + ny * light.y), face = form === 'arch' ? 7 : ((nx + 1) * 90 + (ny + 1) * 200) | 0, co = m / high, ci = co | 0, fr = co - ci, tu = along / broad + (ci & 1) * 0.5, ti = tu | 0, fu = tu - ti, own = G[((ci * 53 + seed) & 511) << 9 | ((ti * 29 + face) & 511)];
    if (torn[i]) {                                                     // where a shell came through: broken tiles, then battens and rafters, then nothing
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const a = X + k, d = Y + j; if (a < 0 || d < 0 || a >= tw || d >= th || !gone[d * tw + a]) continue;
        const e = 1.25 - Math.hypot(a + 0.5 - x, d + 0.5 - y) + (n1 - 0.5) * 0.7 + (own - 0.5) * 0.24; if (e > hole) hole = e;
      }
      if (hole > 0.42) {
        const thin = Math.max(0.07, 1.05 / ppm), beam = Math.max(0.12, 1.2 / ppm), a = along / 1.1 - Math.floor(along / 1.1), z = flat ? x / 0.3 - Math.floor(x / 0.3) : fr * high / 0.3, up = hole - own * 0.25, o = (py * pw + qx) * 4;
        const bar = up < 1.02 && a * 1.1 < beam && !flat, lath = up < 0.72 && z * 0.3 < thin; if (!bar && !lath) continue; const k = (bar ? 0.62 : 0.5) + n3 * 0.24 + lit * 0.1, C = flat ? RUST : WOOD;
        out[o] = C[0] * k; out[o + 1] = C[1] * k; out[o + 2] = C[2] * k; out[o + 3] = 255; continue;
      }
    }
    // calm: how much of the weather shows here. Less of it round the number.
    const away = Math.max(Math.abs(x - cx) * near, Math.abs(y - cy) * near * 0.6), calm = away > 1.5 ? 1 : away < 1 ? 0.45 : 0.45 + (away - 1) * 1.1;
    let d = (n1 - 0.5) * 0.2 + (n4 - 0.5) * 0.3 * age, moss = 0, pale = 0, rust = 0, cool = lit < 0 ? -lit : 0;
    if (skin === 'tile') {
      const st = N[((m * 3.2 + seed * 5 + face) & 511) << 9 | ((along * 25) & 511)], low = m > 2.2 ? 0 : 1 - m / 2.2, patch = G[(((ci / 3 | 0) * 37 + seed) & 511) << 9 | (((ti / 5 | 0) * 61 + face) & 511)];
      q = 1 + lit * (lit > 0 ? 0.2 : 0.27); d += (own - 0.5) * (slate ? 0.26 : 0.2);
      if (st > 0.5) d -= (st - 0.5) * age * (0.5 + 0.7 * low); if (patch > 0.968) d += 0.15; else if (patch < 0.025) d -= 0.13; if (own > 0.988) d -= 0.32;
      moss = (n1 * 0.55 + n4 * 0.45 + (st - 0.5) * 0.35 - (lit > 0 ? 0.72 : 0.6) + low * 0.12) * 4.2 * wet * age * calm; pale = (N[((y * 31 + seed) & 511) << 9 | ((x * 31) & 511)] - 0.77) * 3.4 * age;
      q *= 1 + d * calm;
      if (fine) {
        if (!slate) q *= 1 + Math.sin(fu * TAU) * 0.1 * (nx ? light.y : light.x > 0 ? 1 : -1); if (fu < 0.1) q *= slate ? 0.84 : 0.88; if (fr > 0.84) q *= lit > 0 ? 0.84 : 0.76; else if (fr < 0.17) q *= 1.07;
      } else q *= fr > 0.64 ? 0.91 : 1.035;
      const e = form === 'hip' ? Math.min(Math.abs((nx ? Math.min(du, dd) : Math.min(dl, dr)) - m), Math.abs((wide ? Math.min(du, dd) : Math.min(dl, dr)) - half)) : Math.abs((wide ? du - dd : dl - dr) / 2);
      if (e < 0.14) { const z = (x + y) / 0.42; q *= (lit > 0 ? 1.17 : 1.1) * (z - Math.floor(z) < 0.14 ? 0.84 : 1); moss *= 0.4; } else if (e < 0.25) q *= 0.8;
      if (m < 0.1 && !eave) q *= 1.06;
    } else if (skin === 'sheet') {
      const z = along / 0.34 - Math.floor(along / 0.34), pi = Math.floor(along / 1.36), cr = m / 3.1, ri = Math.floor(cr), own2 = G[((pi * 77 + seed) & 511) << 9 | ((ri * 41 + face) & 511)], st = N[((m * 2.4 + seed) & 511) << 9 | ((along * 21 + seed) & 511)];
      q = 1 + lit * (form === 'arch' ? 0.28 : 0.22); d += (own2 - 0.5) * 0.14; if (own2 > 0.945) d += 0.13; else if (own2 < 0.05) rust = 0.3 * calm;
      q *= (1 + d * calm) * (fine ? (z < 0.18 ? 0.8 : z < 0.36 ? 0.93 : z > 0.74 ? 1.1 : 1) : z < 0.3 ? 0.9 : z > 0.7 ? 1.06 : 1); if (form === 'gable' && Math.abs(wide ? du - dd : dl - dr) < 0.34) q *= 1.14;
      const lap = cr - ri; if (lap < 0.03) q *= 0.8; d += (n4 - 0.5) * 0.24; rust += (Math.max(0, st - 0.52) * 1.5 + Math.max(0, n1 - 0.6) * 1.1) * age * (lap > 0.7 || m < 0.8 ? 1.2 : 0.55); rust = Math.min(0.5, rust) * (0.4 + 0.6 * calm);
    } else {
      const e = Math.min(dl, dr, du, dd), a = e === dl || e === dr ? y : x;
      if (e < 0.42) { q = 1.13 + (n3 - 0.5) * 0.06 + (n1 - 0.5) * 0.2; if (e > 0.34) q = 0.56; else if (a / 1.6 - Math.floor(a / 1.6) < 0.035 || e < 0.05) q *= 0.84; moss = (n1 - 0.64) * 1.6 * wet * age; }
      else {
        const s = (dl < 1.3 && light.x > 0 ? 1.3 - dl : dr < 1.3 && light.x < 0 ? 1.3 - dr : 0) + (du < 1.3 ? 1.3 - du : 0), pond = n4 - 0.6 + (n1 - 0.5) * 0.12, z = along / 1.05 - Math.floor(along / 1.05); cool = Math.min(1, s * 0.6);
        q = 0.9 + n3 * (felt ? 0.07 : 0.17); if (felt) { d += (G[((Math.floor(along / 1.05) * 91 + seed) & 511) << 9 | 7] - 0.5) * 0.13; if (z < Math.max(0.05, 0.6 / ppm)) d -= 0.16; }
        if (pond > 0) d -= Math.min(0.13, 0.05 + pond * 0.5); else if (pond > -0.028) d += 0.09; q *= (1 + d * calm) * (1 - Math.min(0.34, s * 0.3));
        if (arid) pale = Math.max(0, 0.75 - (e - 0.42) * 0.6 - (1 - n4) * 0.5) * 0.8; else moss = (n1 * 0.5 + n4 * 0.5 - 0.62 + (e < 1.4 ? (1.4 - e) * 0.1 : 0)) * 2.6 * wet * age * calm;
      }
    }
    let R = c[0] * q, S = c[1] * q, B = c[2] * q; const y0 = (R + S + B) / 3 * grey; R = R * (1 - grey) + y0; S = S * (1 - grey) + y0; B = B * (1 - grey) + y0;
    if (rust > 0) { R += (RUST[0] * q - R) * rust; S += (RUST[1] * q - S) * rust; B += (RUST[2] * q - B) * rust; }
    if (pale > 0) { const f = pale > 0.4 ? 0.4 : pale, C = arid ? DUST : LICHEN, k = q * 0.94; R += (C[0] * k - R) * f; S += (C[1] * k - S) * f; B += (C[2] * k - B) * f; }
    if (moss > 0) { const f = moss > 0.55 ? 0.55 : moss, k = (0.72 + n3 * 0.5) * (lit > 0 ? 1.08 : 0.86); R += (MOSS[0] * k - R) * f; S += (MOSS[1] * k - S) * f; B += (MOSS[2] * k - B) * f; }
    if (cool > 0) { R *= 1 - cool * 0.05; B *= 1 + cool * 0.06; }
    if (eave === 1) { R *= 0.88; S *= 0.88; B *= 0.88; } else if (eave) { const k = (eave === 2 ? 1 : 0.86) * (1 + lit * 0.2) * (0.92 + n1 * 0.2), C = eave === 2 ? [92, 92, 88] : [112, 98, 78]; R = R * 0.45 + C[0] * k * 0.5; S = S * 0.45 + C[1] * k * 0.5; B = B * 0.45 + C[2] * k * 0.5; }
    if (hole > 0) { const s = hole / 0.42, k = 1 - 0.68 * s ** 1.4 * (0.7 + n1 * 0.5); R *= k; S *= k; B *= k; if (hole > 0.35 && own > 0.45) { R = R * 0.5 + 74; S = S * 0.5 + 62; B = B * 0.5 + 50; } }
    const o = (py * pw + qx) * 4; out[o] = R; out[o + 1] = S; out[o + 2] = B; out[o + 3] = 255;
  }
  g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(im, 0, 0);
  // Everything that stands on it stays on it: also the shadows end where the roof ends.
  g.save(); g.scale(ppm, ppm); g.globalCompositeOperation = 'source-atop'; const free = (x, y) => { for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) { const X = Math.floor(x) + k, Y = Math.floor(y) + j; if (X < 0 || Y < 0 || X >= tw || Y >= th || !on[Y * tw + X] || gone[Y * tw + X]) return false; } return true; };
  furnishRoof({ g, b, style, light, rnd, free, wide, slate, arid, fine, dig, kind: t.kind }); g.restore();
}

function furnishRoof({ g, b, style, light: S, rnd, free, wide, slate, arid, fine, dig, kind }) {
  const box = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); }, area = b.w * b.h, cx = 1 + b.w / 2, cy = 1 + b.h / 2;
  const shade = (x, y, w, h, tall, a = 0.36) => { const s = tall * S.len * 0.8, X = S.x * s, Y = S.y * s; g.fillStyle = `rgba(14,14,14,${a})`; g.beginPath(); g.moveTo(X > 0 ? x : x + w, y); g.lineTo(X > 0 ? x + w : x, y); g.lineTo((X > 0 ? x + w : x) + X, y + Y); g.lineTo((X > 0 ? x + w : x) + X, y + h + Y); g.lineTo((X > 0 ? x : x + w) + X, y + h + Y); g.lineTo(X > 0 ? x : x + w, y + h); g.closePath(); g.fill(); };
  const item = (x, y, w, h, c, tall) => { shade(x, y, w, h, tall); box(x - 0.04, y - 0.04, w + 0.08, h + 0.08, tone(c, 0.5)); box(x, y, w, h, c); box(x, y, w, 0.07, tone(c, 1.28)); box(S.x > 0 ? x : x + w - 0.07, y, 0.07, h, tone(c, 1.16)); box(x, y + h - 0.07, w, 0.07, tone(c, 0.74)); };
  const disc = (x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }, pipe = (x, y, r, tall, c = '#8f8f88') => { g.strokeStyle = 'rgba(14,14,14,0.34)'; g.lineWidth = r * 1.8; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + S.x * tall * S.len * 0.8, y + S.y * tall * S.len * 0.8); g.stroke(); disc(x, y, r * 1.5, tone(c, 0.6)); disc(x, y, r, c); disc(x, y, r * 0.55, '#1f1d1a'); };
  const soot = (x, y, dx, dy, l) => { for (let k = 0; k < 5; k++) { const u = (k + 0.5) / 5, r = 0.35 + u * 0.7, X = x + dx * l * u, Y = y + dy * l * u, q = g.createRadialGradient(X, Y, 0, X, Y, r); q.addColorStop(0, `rgba(24,20,18,${0.2 * (1 - u * 0.7)})`); q.addColorStop(1, 'rgba(24,20,18,0)'); g.fillStyle = q; g.fillRect(X - r, Y - r, 2 * r, 2 * r); } };
  const pane = (x, y, w, h, frame = '#6e6a60') => { shade(x, y, w, h, 0.12, 0.3); box(x - 0.06, y - 0.06, w + 0.12, h + 0.12, frame); box(x, y, w, h, '#42494d'); g.fillStyle = 'rgba(200,208,210,0.24)'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + w * 0.7, y); g.lineTo(x + w * 0.2, y + h); g.lineTo(x, y + h); g.closePath(); g.fill(); };
  const clear = dig * 0.27; // the number stands within this distance of the middle
  if (style.church) {
    const s = Math.min(4, Math.min(b.w, b.h) * 0.6), x = 1 + (wide ? 0.6 : (b.w - s) / 2), y = 1 + (wide ? (b.h - s) / 2 : 0.6), m = [x + s / 2, y + s / 2]; if (!free(...m)) return;
    item(x, y, s, s, '#8d8779', 2.6);
    for (const [p, q, nx, ny] of [[[x, y], [x + s, y], 0, -1], [[x + s, y], [x + s, y + s], 1, 0], [[x + s, y + s], [x, y + s], 0, 1], [[x, y + s], [x, y], -1, 0]]) {
      const l = 1 - (nx * S.x + ny * S.y) * 0.32; g.fillStyle = tone('#5a6064', l); g.beginPath(); g.moveTo(p[0] + (m[0] - p[0]) * 0.06, p[1] + (m[1] - p[1]) * 0.06); g.lineTo(q[0] + (m[0] - q[0]) * 0.06, q[1] + (m[1] - q[1]) * 0.06); g.lineTo(...m); g.closePath(); g.fill(); g.strokeStyle = tone('#4a5054', l * 0.95); g.lineWidth = 0.05;
      for (let k = 1; k < 6; k++) { const u = 0.09 + k / 6 * 0.86; g.beginPath(); g.moveTo(p[0] + (m[0] - p[0]) * u, p[1] + (m[1] - p[1]) * u); g.lineTo(q[0] + (m[0] - q[0]) * u, q[1] + (m[1] - q[1]) * u); g.stroke(); }
    }
    g.strokeStyle = '#d8cfb4'; g.lineWidth = 0.15; g.beginPath(); g.moveTo(m[0] - 0.5, m[1]); g.lineTo(m[0] + 0.5, m[1]); g.moveTo(m[0], m[1] - 0.75); g.lineTo(m[0], m[1] + 0.75); g.stroke(); return;
  }
  if (style.form === 'flat') {
    const n = clamp(Math.round(area / 32), 1, 9), taken = [];
    const spot = (k, w, h) => { for (let a = 0; a < 7; a++) { const x = 1.7 + rnd(k + a * 31) * Math.max(0, b.w - 1.4 - w), y = 1.7 + rnd(k + 20 + a * 31) * Math.max(0, b.h - 1.4 - h); if (Math.abs(x + w / 2 - cx) < clear + w / 2 && Math.abs(y + h / 2 - cy) < dig * 0.42 + h / 2) continue; if (taken.some(q => x < q[0] + q[2] + 0.4 && q[0] < x + w + 0.4 && y < q[1] + q[3] + 0.4 && q[1] < y + h + 0.4) || !free(x + w / 2, y + h / 2)) continue; taken.push([x, y, w, h]); return [x, y]; } return null; };
    if (style.color !== '#7d7b6f') for (let k = 0; k < Math.round(area / 60) + 1; k++) { const w = 0.8 + rnd(k + 50) * 1.6, h = 0.6 + rnd(k + 60) * 1.1, p = [1.6 + rnd(k + 70) * Math.max(0, b.w - 1.2 - w), 1.6 + rnd(k + 80) * Math.max(0, b.h - 1.2 - h)]; g.globalAlpha = 0.2; g.fillStyle = arid ? '#8a7858' : '#4a4944'; g.beginPath(); g.roundRect(p[0], p[1], w, h, 0.1); g.fill(); g.globalAlpha = 1; } // mended
    if (area > 70) { const p = spot(100, 1.9, 1.6); if (p) { item(p[0], p[1], 1.9, 1.6, arid ? '#b7a17c' : '#8f8a7e', 1.9); box(p[0] + 0.22, p[1] + 0.22, 1.46, 1.16, tone(arid ? '#b7a17c' : '#8f8a7e', 0.88)); } } // where the stairs come up
    for (let k = 0; k < n; k++) {
      const v = rnd(k + 40);
      if (arid && v < 0.5) { const p = spot(k, 1.5, 0.8); if (!p) continue; const c = rnd(k + 45) < 0.5 ? '#c9c6ba' : '#3c3d3c'; shade(p[0], p[1], 1.5, 0.8, 0.8); g.fillStyle = tone(c, 0.6); g.beginPath(); g.roundRect(p[0], p[1], 1.5, 0.8, 0.3); g.fill(); g.fillStyle = c; g.beginPath(); g.roundRect(p[0] + 0.05, p[1] + 0.04, 1.4, 0.6, 0.26); g.fill(); g.fillStyle = tone(c, 1.35); g.beginPath(); g.roundRect(p[0] + 0.15, p[1] + 0.12, 1.2, 0.16, 0.08); g.fill(); } // a water tank
      else if (v < 0.42) { const p = spot(k, 1.1, 0.85); if (!p) continue; item(p[0], p[1], 1.1, 0.85, '#9b9d96', 0.7); disc(p[0] + 0.55, p[1] + 0.42, 0.31, '#34373a'); g.strokeStyle = '#8a8d88'; g.lineWidth = 0.045; g.beginPath(); for (let j = 0; j < 3; j++) { const a = j / 3 * Math.PI + 0.4; g.moveTo(p[0] + 0.55 - Math.cos(a) * 0.3, p[1] + 0.42 - Math.sin(a) * 0.3); g.lineTo(p[0] + 0.55 + Math.cos(a) * 0.3, p[1] + 0.42 + Math.sin(a) * 0.3); } g.stroke(); }
      else if (v < 0.62) { const p = spot(k, 0.5, 0.5); if (p) pipe(p[0] + 0.25, p[1] + 0.25, 0.13, 0.6); }
      else if (v < 0.8) { const p = spot(k, 1.3, 0.8); if (p) { pane(p[0], p[1], 1.3, 0.8); box(p[0] + 0.62, p[1], 0.06, 0.8, '#6e6a60'); } }
      else if (v < 0.9) { const p = spot(k, 0.9, 0.9); if (!p) continue; const q = [p[0] + 0.45, p[1] + 0.45]; g.fillStyle = 'rgba(14,14,14,0.34)'; g.beginPath(); g.ellipse(q[0] + S.x * 0.5, q[1] + S.y * 0.5, 0.42, 0.36, 0, 0, TAU); g.fill(); g.fillStyle = '#8b8a83'; g.beginPath(); g.ellipse(q[0], q[1], 0.42, 0.36, 0.5, 0, TAU); g.fill(); g.fillStyle = '#c4c2b8'; g.beginPath(); g.ellipse(q[0] - 0.04, q[1] - 0.05, 0.36, 0.28, 0.5, 0, TAU); g.fill(); disc(q[0], q[1], 0.06, '#3a3935'); } // a dish
      else if (kind !== 'village') { const l = Math.min(4, b.w * 0.35), p = spot(k, l, 0.5); if (p) { item(p[0], p[1], l, 0.5, '#a0a29b', 0.4); for (let j = 1; j < l / 0.8; j++) box(p[0] + j * 0.8, p[1], 0.05, 0.5, '#73756f'); } } // a duct
    }
    return;
  }
  // The slopes: u runs along the ridge from -1 to 1, v from the ridge down to the eaves, side -1 is the slope on the side of the sun when the ridge lies across the screen.
  const l = (wide ? b.w : b.h) / 2, d = (wide ? b.h : b.w) / 2, at = (u, v, side) => (wide ? [cx + u * l, cy + side * v * d] : [cx + side * v * d, cy + u * l]), sunny = wide ? -1 : S.x > 0 ? -1 : 1;
  if (style.skin === 'tile') {
    if (area > 60 && rnd(5) < 0.55) for (let k = 0; k < 1 + (rnd(6) < 0.6); k++) { const [x, y] = at((k ? 1 : -1) * (0.42 + rnd(7 + k) * 0.12), 0.52, rnd(9) < 0.7 ? 1 : -1); if (free(x, y)) wide ? pane(x - 0.36, y - 0.5, 0.72, 1) : pane(x - 0.5, y - 0.36, 1, 0.72); }
    if (!slate && area > 90 && rnd(11) < 0.15 && kind !== 'airfield') { const [x, y] = at(-0.5, 0.5, sunny), n = 3; if (free(x, y) && free(x + 1, y)) for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) { const X = wide ? x + (k - n / 2) * 0.92 : x + (j - 1) * 1.3, Y = wide ? y + (j - 1) * 1.3 : y + (k - n / 2) * 0.92, W = wide ? 0.88 : 1.26, H = wide ? 1.26 : 0.88; box(X + S.x * 0.1, Y + S.y * 0.1, W, H, 'rgba(14,14,14,0.3)'); box(X, Y, W, H, '#74777a'); box(X + 0.04, Y + 0.04, W - 0.08, H - 0.08, '#2b333a'); g.fillStyle = 'rgba(168,178,186,0.2)'; g.fillRect(X + 0.04, Y + 0.04, W - 0.08, (H - 0.08) * 0.35); } }
    if (area > 24) {
      const side = rnd(3) < 0.5 ? -1 : 1, down = rnd(4) < 0.5 ? -1 : 1, [x, y] = at(side * Math.max(0.3, Math.min(0.62, (clear + 0.7) / l)), 0.22, down), k = area > 100 ? 1.25 : 0.85, w = wide ? k : 0.62, h = wide ? 0.62 : k;
      if (free(x, y)) { soot(x, y, wide ? S.x * 0.3 : down, wide ? down : S.y * 0.3, Math.min(2.6, d * 0.7)); item(x - w / 2, y - h / 2, w, h, slate ? '#86705e' : '#7a5b4c', 1.1); if (fine) { g.strokeStyle = 'rgba(40,26,20,0.35)'; g.lineWidth = 0.025; g.beginPath(); for (let j = 1; j < (wide ? w : h) / 0.2; j++) if (wide) { g.moveTo(x - w / 2 + j * 0.2, y - h / 2); g.lineTo(x - w / 2 + j * 0.2, y + h / 2); } else { g.moveTo(x - w / 2, y - h / 2 + j * 0.2); g.lineTo(x + w / 2, y - h / 2 + j * 0.2); } g.stroke(); } for (const o of area > 100 ? [-0.3, 0.3] : [0]) { const X = x + (wide ? o : 0), Y = y + (wide ? 0 : o); disc(X, Y, 0.19, '#916853'); disc(X, Y, 0.12, '#15110f'); } }
      const [px, py] = at(-side * 0.55, 0.62, -down); if (free(px, py)) pipe(px, py, 0.08, 0.4, '#77756e');
    }
    return;
  }
  const n = clamp(Math.round((wide ? b.w : b.h) / 6), 1, 6); // sheet metal: vents along the ridge, a few sheets that let in light
  for (let k = 0; k < n; k++) { const u = (k + 0.5) / n * 2 - 1, [x, y] = at(u, 0, 1); if ((Math.abs(x - cx) > clear || Math.abs(y - cy) > dig * 0.42) && free(x, y)) { disc(x + S.x * 0.4, y + S.y * 0.4, 0.38, 'rgba(14,14,14,0.34)'); disc(x, y, 0.38, '#6d706b'); disc(x - S.x * 0.05, y - S.y * 0.05, 0.31, '#a2a49d'); disc(x, y, 0.1, '#6d706b'); } }
  if (area > 60) for (let k = 0; k < n; k++) for (const s of [-1, 1]) { const [x, y] = at((k + 0.5) / n * 2 - 1 + 0.5 / n, 0.55, s); if (rnd(k * 2 + s + 30) > 0.45 || !free(x, y) || (Math.abs(x - cx) < clear + 0.8 && Math.abs(y - cy) < dig * 0.42 + 0.8)) continue; const w = wide ? 0.95 : 1.9, h = wide ? 1.9 : 0.95; box(x - w / 2, y - h / 2, w, h, 'rgba(178,186,168,0.42)'); }
}
