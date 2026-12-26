// The world as a printed topographic staff map on warm paper. The slow part (relief, contours, woods, water) is printed
// on sheets: one of the whole world, and a sharper one of wherever the player has settled. Everything that must stay
// sharp or can change (borders, owners, roads, names, units) is drawn over them as vectors, every frame.
// What stands on it is drawn elsewhere: harbours, airfields and field works in places.js, units and everything that moves in forceLayer.js.
import { WORLD_W, WORLD_H, M_PER_WU } from '../core/constants.js';
import { TAU, clamp, lerp, smooth, dist } from '../core/math.js';
import { RNG, hashSeed, noise2, fbm } from '../core/rng.js';
import { calmMotion, layerAlphas } from './camera.js';
import { makeCanvas, RED_PENCIL, BLUE_PENCIL } from './pencil.js';
import { PAPER, INK, PRINT, OPEN, signScale, nameDrop, nameWidth, drawWorks, drawPlaces, printedNames } from './places.js';
import { goal } from '../world/together.js';
import { ForceLayer, linkOf, roadFrom, inked, spaced, CAPS, TEXT, AMBER, AMBER_INK } from './forceLayer.js';
export { PAPER, INK, PRINT } from './places.js';
export { ForceLayer, linkOf, roadFrom, routeAhead, battleStatus, reportAge, sizeOf } from './forceLayer.js';

const SUPPLY = '#55703a', CUT = '#b8321f', ROAD_EDGE = '#4a463b',
  ROAD_FILL = '#f3ecd9';
const RIVER = '#7fa0aa', RIVER_EDGE = '#5b808c', COAST = '#42636d', BORDER = '#5d5347', CONTOUR = '166,112,64';
const WATER_FONT = '"Baskerville", "Palatino Linotype", Palatino, Georgia, serif';
const GRID = 250; // world units: 10 km squares
const WORK_MS = 6, DETAIL_MS = 4; // time a frame may spend on printing
const MAX_SHEET_PX = 3.2e6;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const list = v => v || [];

// ===============================================================================================================
// The lie of the land: woods, marsh, hamlets and tracks as pure functions of the seed. The countryside view reads
// the same functions, so a wood on the paper map is a wood when you get there.

const CLIMATE = 20; // world units per cell of the slow-changing fields
const lands = new WeakMap();
export function landscapeOf(world) {
  let l = lands.get(world); if (!l) { l = new Landscape(world); lands.set(world, l); } return l;
}
export class Landscape {
  constructor(world) {
    this.world = world; this.seed = hashSeed('landscape', world.seed) & 0xffff;
    this.w = world.w || WORLD_W; this.h = world.h || WORLD_H;
    const nx = this.nx = Math.ceil(this.w / CLIMATE) + 1, ny = this.ny = Math.ceil(this.h / CLIMATE) + 1, n = nx * ny;
    let arid = new Float32Array(n), boreal = new Float32Array(n);
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const b = world.biomeAt(x * CLIMATE, y * CLIMATE); if (b === 'arid') arid[y * nx + x] = 1;
      else if (b === 'boreal') boreal[y * nx + x] = 1;
    }
    // The world knows hard climate borders. Nature gets a gentle one.
    for (let k = 0; k < 3; k++) { arid = this.blur(arid); boreal = this.blur(boreal); }
    this.arid = arid; this.boreal = boreal; this.bar = new Float32Array(n);
    for (let i = 0; i < n; i++) this.bar[i] = 0.53 + arid[i] * 0.13 - boreal[i] * 0.075;
    for (const t of list(world.territories)) { // people cleared the land around their towns
      const gx = Math.round(t.x / CLIMATE), gy = Math.round(t.y / CLIMATE);
      for (let y = Math.max(0, gy - 3); y <= Math.min(ny - 1, gy + 3); y++)
        for (let x = Math.max(0, gx - 3); x <= Math.min(nx - 1, gx + 3); x++)
          this.bar[y * nx + x] += 0.32 * smooth(58, 14, dist(x * CLIMATE, y * CLIMATE, t.x, t.y));
    }
    this.settle();
  }
  blur(a) {
    const { nx, ny } = this, out = new Float32Array(a.length), R = 2;
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      let s = 0; for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) s += a[clamp(y + j, 0, ny - 1) * nx + clamp(x + i, 0, nx - 1)];
      out[y * nx + x] = s / 25;
    }
    return out;
  }
  slow(a, x, y) {
    const u = clamp(x / CLIMATE, 0, this.nx - 1.001), v = clamp(y / CLIMATE, 0, this.ny - 1.001), i = u | 0, j = v | 0, f = u - i,
      g = v - j, k = j * this.nx + i;
    return (a[k] * (1 - f) + a[k + 1] * f) * (1 - g) + (a[k + this.nx] * (1 - f) + a[k + this.nx + 1] * f) * g;
  }
  height(x, y) { return this.world.landAt(x, y); }
  // Above 0 inside a wood, growing towards its heart. h is the height there, when the caller already knows it.
  wood(x, y, h = this.height(x, y)) {
    if (h < 0) return -0.3;
    return fbm(x / 130, y / 130, this.seed, 4) - this.slow(this.bar, x, y) - Math.max(0, 0.02 - h) * 5 - Math.max(0, h - 0.5) * 0.9;
  }
  marsh(x, y, h) { return h > 0.003 && h < 0.055 && noise2(x / 62, y / 62, this.seed + 71) > 0.66 && this.slow(this.arid, x, y) < 0.5; }

  // Hamlets on a loose grid and the tracks that tie each to a road or a neighbour.
  settle() {
    const { world, seed } = this, sites = list(world.territories), roads = [];
    for (const l of list(world.links)) for (const p of l.points) if (this.height(p[0], p[1]) > 0) roads.push(p);
    this.hamlets = []; this.tracks = [];
    for (let j = 0; j < this.h / 72; j++) for (let i = 0; i < this.w / 72; i++) {
      const rng = new RNG(hashSeed(seed, 'hamlet', i, j)); if (rng.next() > 0.46) continue;
      const x = (i + rng.range(0.12, 0.88)) * 72, y = (j + rng.range(0.12, 0.88)) * 72, h = this.height(x, y);
      if (h < 0.02 || h > 0.42 || this.wood(x, y, h) > -0.015 || sites.some(t => dist(t.x, t.y, x, y) < 52)) continue;
      if (this.slow(this.arid, x, y) > 0.6 && rng.chance(0.5)) continue;
      this.hamlets.push({ x, y, size: rng.int(3, 8), seed: rng.int(1, 1e6) });
    }
    this.hamlets.forEach((a, k) => {
      let best = null, bd = 150; for (const p of roads) { const d = dist(a.x, a.y, p[0], p[1]); if (d < bd) { bd = d; best = p; } }
      for (let q = 0; q < k; q++) {
        const b = this.hamlets[q], d = dist(a.x, a.y, b.x, b.y) * 1.25; if (d < bd) { bd = d; best = [b.x, b.y]; }
      }
      if (!best) return;
      const n = Math.max(2, Math.round(bd / 12)), pts = [], nx = -(best[1] - a.y) / bd, ny = (best[0] - a.x) / bd; let dry = true;
      for (let i = 0; i <= n; i++) {
        const t = i / n, off = (noise2(t * bd / 34, k, seed + 5) - 0.5) * 30 * Math.sin(Math.PI * t), x = lerp(a.x, best[0], t) + nx * off,
          y = lerp(a.y, best[1], t) + ny * off;
        if (this.height(x, y) < 0.004) dry = false; pts.push([x, y]);
      }
      if (dry) this.tracks.push({ pts, hamlet: a });
    });
  }
  // The outline of the built-up area around a site: distance from the centre at an angle, in world units.
  townEdge(t, angle) {
    const size = { urban: t.capital ? 13 : 10.5, industrial: 8, village: 4.6, farmland: 2.6, airfield: 3 }[t.kind] || 4,
      s = (t.seed | 0) & 0xffff;
    return size * (0.72 + 0.56 * noise2(Math.cos(angle) * 1.3 + 9, Math.sin(angle) * 1.3 + 9, s));
  }
}

// ===============================================================================================================
// Printing sheets

// Marching squares: emits the short line pieces where a grid of values crosses `level`.
export function isoLines(v, nx, y0, y1, level, emit) {
  for (let y = y0; y < y1; y++) for (let x = 0, i = y * nx; x < nx - 1; x++, i++) {
    const a = v[i], b = v[i + 1], c = v[i + nx + 1], d = v[i + nx],
      k = (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0);
    if (k === 0 || k === 15) continue;
    const top = () => [x + (level - a) / (b - a), y], right = () => [x + 1, y + (level - b) / (c - b)];
    const bottom = () => [x + (level - d) / (c - d), y + 1], left = () => [x, y + (level - a) / (d - a)];
    const line = (p, q) => emit(p[0], p[1], q[0], q[1]);
    switch (k) {
      case 1: case 14: line(left(), top()); break;
      case 2: case 13: line(top(), right()); break;
      case 4: case 11: line(right(), bottom()); break;
      case 8: case 7: line(bottom(), left()); break;
      case 3: case 12: line(left(), right()); break;
      case 6: case 9: line(top(), bottom()); break;
      case 5: line(left(), top()); line(right(), bottom()); break;
      default: line(top(), right()); line(bottom(), left());
    }
  }
}
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const TINT = { // printing inks, all thin enough to let the paper through
  temperate: [229, 223, 201], arid: [235, 220, 187], boreal: [222, 221, 206], low: [215, 217, 185], mid: [230, 212, 176],
    high: [216, 191, 156], top: [237, 230, 218],
  wood: [187, 200, 154], thick: [168, 186, 137], scrub: [208, 205, 160], shallow: [203, 215, 210], deep: [176, 196, 198],
};

export class Sheet {
  // rect in world units, scale = sheet px per world unit, unit = sheet px per screen px (line widths follow it).
  constructor(land, rect, scale, unit, sea = null) {
    this.land = land; this.rect = rect; this.scale = scale; this.unit = unit; this.sea = sea; this.fade = 0;
    this.w = Math.max(2, Math.round((rect.x1 - rect.x0) * scale)); this.h = Math.max(2, Math.round((rect.y1 - rect.y0) * scale));
    this.canvas = null; this.ready = false; this.progress = 0; this.steps = this.print();
  }
  dispose() {
    for (const c of [this.canvas, this.wash]) if (c) { c.width = 1; c.height = 1; } this.canvas = this.wash = null; this.steps = null;
    this.ready = false;
  }
  // Prints on for up to `ms` milliseconds. True when finished.
  work(ms) {
    const end = now() + ms;
    while (this.steps && !this.ready) { if (this.steps.next().done) this.ready = true; if (now() >= end) break; }
    return this.ready;
  }

  *print() {
    const { land, rect, scale, unit: u, w, h } = this, whole = !this.sea, g = whole ? 4 : 5;  // px between samples
    const nx = this.nx = Math.ceil(w / g) + 1, ny = this.ny = Math.ceil(h / g) + 1, n = nx * ny, wu = g / scale;
    const H = this.H = new Float32Array(n), wood = this.wood = new Float32Array(n), R = new Float32Array(n), G = new Float32Array(n),
      B = new Float32Array(n);
    const X = i => rect.x0 + i * wu, Y = j => rect.y0 + j * wu;
    for (let j = 0; j < ny; j++) {
      for (let i = 0, k = j * nx; i < nx; i++, k++) { const x = X(i), y = Y(j); H[k] = land.height(x, y); wood[k] = land.wood(x, y, H[k]); }
      this.progress = 0.45 * j / ny; yield;
    }
    if (whole) { yield* this.measureSea(wu); this.findPeaks(wu); yield; }
    // Colour of the open ground at every sample: climate, height, and the shadow of the hills (light from the north-west).
    for (let j = 0; j < ny; j++) {
      for (let i = 0, k = j * nx; i < nx; i++, k++) {
        const x = X(i), y = Y(j), hh = Math.max(0, H[k]), ar = land.slow(land.arid, x, y), bo = land.slow(land.boreal, x, y);
        let c = mix(mix(TINT.temperate, TINT.arid, ar), TINT.boreal, bo);
        c = mix(c, TINT.low, 0.55 * smooth(0.16, 0.02, hh) * (1 - ar * 0.8)); c = mix(c, TINT.mid, 0.62 * smooth(0.12, 0.36, hh));
        c = mix(c, TINT.high, 0.75 * smooth(0.34, 0.66, hh)); c = mix(c, TINT.top, smooth(0.7, 0.92, hh));
        const gx = Math.max(0, H[k + (i < nx - 1 ? 1 : 0)]) - Math.max(0, H[k - (i ? 1 : 0)]),
          gy = Math.max(0, H[k + (j < ny - 1 ? nx : 0)]) - Math.max(0, H[k - (j ? nx : 0)]);
        // rising to the south-east faces the light
        const s = clamp((gx * 0.72 + gy * 0.7) / (2 * wu) * 62, -1, 1), dark = s < 0 ? -s : 0, lit = s > 0 ? s : 0;
        const stain = 1 + (noise2(x / 420, y / 420, 77) - 0.5) * 0.035;
        R[k] = (c[0] * (1 - dark * 0.34) + lit * 11) * stain; G[k] = (c[1] * (1 - dark * 0.33) + lit * 11) * stain;
        B[k] = (c[2] * (1 - dark * 0.26) + lit * 9) * stain;
      }
      if (j % 2) yield;
    }
    // The wash is printed at half size: it has no sharp detail, the ink lines on top bring that.
    const pw = Math.ceil(w / 2), ph = Math.ceil(h / 2); this.wash = makeCanvas(pw, ph); const wg = this.wash.getContext('2d'), BAND = 12;
    const row = [H, wood, R, G, B].map(() => new Float32Array(nx)), src = [H, wood, R, G, B], per = g / 2;
    for (let y0 = 0; y0 < ph; y0 += BAND) {
      const rows = Math.min(BAND, ph - y0), im = wg.createImageData(pw, rows), out = im.data; let o = 0;
      for (let r = 0; r < rows; r++) {
        const v = Math.min((y0 + r + 0.5) / per, ny - 1.001), j = v | 0, f = v - j;
        for (let q = 0; q < 5; q++) {
          const s = src[q], t = row[q], a = j * nx; for (let i = 0; i < nx; i++) t[i] = s[a + i] + (s[a + nx + i] - s[a + i]) * f;
        }
        for (let x = 0; x < pw; x++, o += 4) {
          const p = Math.min((x + 0.5) / per, nx - 1.001), i = p | 0, e = p - i, hL = row[0][i], hR = row[0][i + 1],
            hh = hL + (hR - hL) * e;
          const slope = (Math.abs(hR - hL) + Math.abs(H[(j + 1) * nx + i] - H[j * nx + i])) / per + 1e-5,
            dry = clamp(hh / slope + 0.5, 0, 1);
          let r1 = 0, g1 = 0, b1 = 0;
          if (dry > 0) {
            r1 = row[2][i] + (row[2][i + 1] - row[2][i]) * e; g1 = row[3][i] + (row[3][i + 1] - row[3][i]) * e;
            b1 = row[4][i] + (row[4][i + 1] - row[4][i]) * e;
            const wd = row[1][i] + (row[1][i + 1] - row[1][i]) * e;
            if (wd > -0.02) {
              const soft = (Math.abs(row[1][i + 1] - row[1][i]) + Math.abs(wood[(j + 1) * nx + i] - wood[j * nx + i])) / per + 1e-5;
              const a = clamp(wd / soft + 0.5, 0, 1) * 0.8, b = clamp((wd - 0.07) / soft + 0.5, 0, 1) * 0.55, W = TINT.wood, K = TINT.thick,
                l = (r1 + g1 + b1) / 640;
              r1 += (W[0] * l - r1) * a; g1 += (W[1] * l - g1) * a; b1 += (W[2] * l - b1) * a; r1 += (K[0] * l - r1) * b;
              g1 += (K[1] * l - g1) * b; b1 += (K[2] * l - b1) * b;
            }
          }
          if (dry < 1) {
            const d = clamp(-hh * 1.5, 0, 1), S = TINT.shallow, D = TINT.deep, a = 1 - dry;
            r1 = r1 * dry + (S[0] + (D[0] - S[0]) * d) * a; g1 = g1 * dry + (S[1] + (D[1] - S[1]) * d) * a;
            b1 = b1 * dry + (S[2] + (D[2] - S[2]) * d) * a;
          }
          out[o] = r1; out[o + 1] = g1; out[o + 2] = b1; out[o + 3] = 255;
        }
      }
      wg.putImageData(im, 0, y0); this.progress = 0.5 + 0.25 * y0 / ph; yield;
    }
    this.canvas = makeCanvas(w, h); const c = this.canvas.getContext('2d');
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high'; c.drawImage(this.wash, 0, 0, w, h);
    this.wash.width = this.wash.height = 1; this.wash = null; yield;

    c.lineCap = 'round'; c.lineJoin = 'round';
    const iso = function* (v, level, color, width) {
      for (let y = 0; y < ny - 1; y += 70) {
        c.beginPath();
        isoLines(v, nx, y, Math.min(ny - 1, y + 70), level, (a, b, d, e) => { c.moveTo(a * g, b * g); c.lineTo(d * g, e * g); });
        c.strokeStyle = color; c.lineWidth = width; c.stroke(); yield;
      }
    };
    yield* this.waterLines(wu, iso);
    // Contours: closer together on sharper sheets, every fifth one heavier.
    const css = scale / u, gap = css < 0.8 ? 0.05 : css < 2.2 ? 0.025 : css < 6 ? 0.0125 : 0.00625; let top = 0;
    for (let i = 0; i < n; i++) if (H[i] > top) top = H[i];
    for (let k = 1; k * gap < top; k++) {
      const heavy = k % 5 === 0; yield* iso(H, k * gap, `rgba(${CONTOUR},${heavy ? 0.62 : 0.4})`, (heavy ? 1.15 : 0.7) * u);
    }
    this.progress = 0.88;
    yield* iso(wood, 0, 'rgba(104,128,74,0.5)', 0.7 * u);
    yield* this.stipple(c, u); this.progress = 0.95; yield;
    this.buildings(c, u); yield;
    yield* iso(H, 0, COAST, 1.3 * u);
    this.H = this.wood = null; this.progress = 1;
  }

  // How far out at sea each sample lies, in world units, for the water lines and for the names of the seas.
  *measureSea(wu) {
    const { nx, ny, H } = this, D = new Float32Array(nx * ny), q = wu * Math.SQRT2;
    for (let i = 0; i < D.length; i++) D[i] = H[i] < 0 ? 1e6 : 0;
    for (let y = 1; y < ny; y++) {
      for (let x = 1, i = y * nx + 1; x < nx - 1; x++, i++)
        if (D[i]) D[i] = Math.min(D[i], D[i - 1] + wu, D[i - nx] + wu, D[i - nx - 1] + q, D[i - nx + 1] + q);
      if (y % 40 === 0) yield;
    }
    for (let y = ny - 2; y >= 0; y--) {
      for (let x = nx - 2, i = y * nx + x; x > 0; x--, i--)
        if (D[i]) D[i] = Math.min(D[i], D[i + 1] + wu, D[i + nx] + wu, D[i + nx + 1] + q, D[i + nx - 1] + q);
      if (y % 40 === 0) yield;
    }
    this.sea = {
      D, nx, ny, wu,
      at(x, y) {
        const u = clamp(x / wu, 0, nx - 1.001), v = clamp(y / wu, 0, ny - 1.001), i = u | 0, j = v | 0, f = u - i, e = v - j, k = j * nx + i;
        return (D[k] * (1 - f) + D[k + 1] * f) * (1 - e) + (D[k + nx] * (1 - f) + D[k + nx + 1] * f) * e;
      },
    };
  }
  // Fine lines that follow the shore, as on old engraved charts.
  *waterLines(wu, iso) {
    const { nx, ny, H, rect, sea } = this; let D = sea.D;
    if (sea.nx !== nx || sea.wu !== wu) {
      D = new Float32Array(nx * ny);
      for (let j = 0; j < ny; j++) {
        for (let i = 0, k = j * nx; i < nx; i++, k++) D[k] = H[k] < 0 ? sea.at(rect.x0 + i * wu, rect.y0 + j * wu) : 0;
        if (j % 24 === 0) yield;
      }
    }
    for (const [d, a] of [[9, 0.5], [21, 0.34], [37, 0.22], [58, 0.13]]) yield* iso(D, d, `rgba(82,124,138,${a})`, 0.75 * this.unit);
  }
  findPeaks(wu) {
    const { nx, ny, H } = this, found = [];
    for (let y = 6; y < ny - 6; y += 1) for (let x = 6; x < nx - 6; x++) {
      const h = H[y * nx + x]; if (h < 0.3) continue; let best = true;
      for (let j = -5; j <= 5 && best; j++) for (let i = -5; i <= 5; i++) if (H[(y + j) * nx + x + i] > h) { best = false; break; }
      if (best) found.push({ x: x * wu, y: y * wu, h });
    }
    this.peaks = [];
    for (const p of found.sort((a, b) => b.h - a.h))
      if (this.peaks.length < 26 && this.peaks.every(q => dist(p.x, p.y, q.x, q.y) > 120)
        && list(this.land.world.territories).every(t => dist(p.x, p.y, t.x, t.y) > 75))
        this.peaks.push(p);
  }

  // Printed signs for woods, marsh and sand on a grid that is fixed to the land, so they keep their place when a
  // sharper sheet replaces this one.
  *stipple(c, u) {
    const { land, rect, scale } = this, step = 2 ** Math.round(Math.log2(9.5 * u / scale)),
      px = (x, y) => [(x - rect.x0) * scale, (y - rect.y0) * scale];
    const leaf = [], pine = [], wet = [], sand = [];
    for (let j = Math.floor(rect.y0 / step); j <= rect.y1 / step; j++) {
      for (let i = Math.floor(rect.x0 / step); i <= rect.x1 / step; i++) {
        const a = noise2(i * 7.31, j * 3.17, land.seed + 3), b = noise2(i * 2.77, j * 8.13, land.seed + 4),
          x = (i + 0.15 + a * 0.7 + (j & 1) * 0.5) * step, y = (j + 0.15 + b * 0.7) * step;
        const gx = Math.round((x - rect.x0) * scale / (this.sea.nx === this.nx ? 4 : 5)),
          gy = Math.round((y - rect.y0) * scale / (this.sea.nx === this.nx ? 4 : 5));
        if (gx < 0 || gy < 0 || gx >= this.nx || gy >= this.ny) continue;
        const k = gy * this.nx + gx, h = this.H[k]; if (h < 0.004) continue;
        if (this.wood[k] > 0.012) (land.slow(land.boreal, x, y) > a * 0.8 + 0.1 ? pine : leaf).push(px(x, y));
        else if (((i + j) & 1) === 0 && land.marsh(x, y, h)) wet.push(px(x, y));
        else if (a > 0.45 && land.slow(land.arid, x, y) > 0.35 + b * 0.5 && h < 0.34) sand.push(px(x, y));
      }
      if (j % 6 === 0) yield;
    }
    const batch = function* (pts, style, draw, stroke) {
      for (let k = 0; k < pts.length; k += 900) {
        c.beginPath(); for (const p of pts.slice(k, k + 900)) draw(p[0], p[1]);
        if (stroke) { c.strokeStyle = style; c.lineWidth = stroke * u; c.stroke(); } else { c.fillStyle = style; c.fill(); } yield;
      }
    };
    const r = 1.25 * u;
    yield* batch(leaf, 'rgba(92,118,62,0.62)', (x, y) => { c.moveTo(x + r, y); c.arc(x, y, r, 0, TAU); }, 0.65);
    yield* batch(pine, 'rgba(76,104,68,0.7)', (x, y) => { c.moveTo(x - r, y + r); c.lineTo(x, y - r * 1.4); c.lineTo(x + r, y + r); }, 0.7);
    yield* batch(wet, 'rgba(78,120,136,0.7)', (x, y) => {
      const l = 2.6 * u, d = 1.7 * u; c.moveTo(x - l, y); c.lineTo(x + l, y); c.moveTo(x - l * 0.55, y + d); c.lineTo(x + l * 0.7, y + d);
      c.moveTo(x, y); c.lineTo(x, y - d); c.moveTo(x - d * 0.6, y); c.lineTo(x - d, y - d * 0.8); c.moveTo(x + d * 0.6, y);
      c.lineTo(x + d, y - d * 0.8);
    }, 0.7);
    yield* batch(sand, 'rgba(150,112,62,0.5)', (x, y) => { c.moveTo(x + r * 0.5, y); c.arc(x, y, r * 0.5, 0, TAU); }, 0);
  }
  buildings(c, u) {
    const { land, rect, scale } = this, X = x => (x - rect.x0) * scale, Y = y => (y - rect.y0) * scale,
      inside = (x, y, m) => x > rect.x0 - m && x < rect.x1 + m && y > rect.y0 - m && y < rect.y1 + m;
    c.strokeStyle = 'rgba(74,66,54,0.6)'; c.lineWidth = Math.max(0.8 * u, 0.12 * scale); c.setLineDash([4.5 * u, 2 * u]); c.beginPath();
    for (const { pts } of land.tracks)
      if (pts.some(p => inside(p[0], p[1], 20))) pts.forEach((p, i) => (i ? c.lineTo(X(p[0]), Y(p[1])) : c.moveTo(X(p[0]), Y(p[1]))));
    c.stroke(); c.setLineDash([]);
    c.fillStyle = 'rgba(58,50,42,0.88)'; const s = Math.max(1.7 * u, 0.32 * scale);
    for (const m of land.hamlets) {
      if (!inside(m.x, m.y, 5)) continue; const rng = new RNG(m.seed), spread = Math.max(2.6 * u, 1.1 * scale);
      for (let i = 0; i < m.size; i++)
        c.fillRect(X(m.x) + rng.range(-1, 1) * spread - s / 2, Y(m.y) + rng.range(-1, 1) * spread - s / 2, s * rng.range(0.8, 1.5),
          s * rng.range(0.7, 1.1));
    }
    for (const t of list(land.world.territories)) { // built-up areas: a tint from afar, blocks from close by
      if (!inside(t.x, t.y, 16)) continue;
      if (scale / u < 2.4) {
        c.fillStyle = 'rgba(126,98,80,0.5)'; c.beginPath();
        for (let k = 0; k < 28; k++) {
          const a = k / 28 * TAU, r = land.townEdge(t, a); c.lineTo(X(t.x + Math.cos(a) * r), Y(t.y + Math.sin(a) * r));
        }
        c.closePath(); c.fill(); continue;
      }
      c.fillStyle = 'rgba(112,88,72,0.72)'; const rng = new RNG(t.seed || 1);
      for (let j = -11; j <= 11; j++) for (let i = -9; i <= 9; i++) {
        const x = i * 1.75, y = j * 1.4, ok = rng.chance(t.kind === 'village' ? 0.5 : 0.86), bw = rng.range(1, 1.45),
          bh = rng.range(0.7, 1.1);
        if (ok && Math.hypot(x, y) < land.townEdge(t, Math.atan2(y, x)))
          c.fillRect(X(t.x + x - bw / 2), Y(t.y + y - bh / 2), bw * scale, bh * scale);
      }
    }
  }
}

// ===============================================================================================================
// Paper grain and hatching. Both are tiles fixed to the map. Two sizes are blended while zooming, so the pattern
// neither swims nor jumps.

const tiles = new Map();
function tile(key, make) {
  let t = tiles.get(key); if (t === undefined) { try { t = make(); } catch { t = null; } tiles.set(key, t); } return t;
}
function grainTile() {
  return tile('grain', () => {
    const n = 256, cv = makeCanvas(n, n), g = cv.getContext('2d'), im = g.createImageData(n, n), d = im.data, rng = new RNG(4711);
    const wrap = (x, y, c, s) => {
      const p = v => ((v % c) + c) % c, u = x / n * c, v = y / n * c, i = Math.floor(u), j = Math.floor(v), f = u - i, e = v - j,
        q = (a, b) => noise2(p(a), p(b), s);
      return (q(i, j) * (1 - f) + q(i + 1, j) * f) * (1 - e) + (q(i, j + 1) * (1 - f) + q(i + 1, j + 1) * f) * e;
    };
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = (wrap(x, y, 64, 1) - 0.5) * 0.7 + (wrap(x, y, 128, 2) - 0.5) * 0.7 + (rng.next() - 0.5) * 0.55, i = (y * n + x) * 4,
        dark = v > 0;
      d[i] = dark ? 92 : 255; d[i + 1] = dark ? 74 : 252; d[i + 2] = dark ? 46 : 240;
      d[i + 3] = Math.min(60, Math.abs(v) * (dark ? 58 : 80));
    }
    g.putImageData(im, 0, 0); g.lineWidth = 0.6;
    for (let i = 0; i < 70; i++) {
      const x = rng.range(6, n - 26), y = rng.range(6, n - 14), a = rng.range(0, TAU), l = rng.range(5, 14);
      g.strokeStyle = rng.chance(0.5) ? 'rgba(110,88,56,0.16)' : 'rgba(255,253,244,0.26)'; g.beginPath(); g.moveTo(x, y);
      g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + 2, y + Math.sin(a) * l * 0.5, x + Math.abs(Math.cos(a)) * l,
        y + Math.abs(Math.sin(a)) * l * 0.6);
      g.stroke();
    }
    return cv;
  });
}
function hatchTile(side, half, dpr) {
  return tile(`${side}${half}${dpr}`, () => {
    const n = Math.round(12 * dpr * 1.4), cv = makeCanvas(n, n), g = cv.getContext('2d'); g.strokeStyle = PRINT[side];
    g.lineWidth = n * 0.085; g.beginPath();
    for (let k = -1; k <= 2; k++) {
      const o = (k + (half ? 0.5 : 0)) * n;
      if (side === 'blue') { g.moveTo(o - n, n); g.lineTo(o + n, -n); } else { g.moveTo(o - n, -n); g.lineTo(o + n, n); }
    }
    g.stroke(); return cv;
  });
}
const mod = (a, n) => ((a % n) + n) % n;
// Fills with a repeating tile whose corner sits on the world origin. `fill` does the filling in the scaled space.
function tiled(ctx, camera, cv, size, scale, alpha, fill) {
  const p = cv && ctx.createPattern && ctx.createPattern(cv, 'repeat'); if (!p || alpha <= 0.003) return;
  const span = size * scale, ox = mod(camera.w / 2 - camera.x * camera.zoom, span), oy = mod(camera.h / 2 - camera.y * camera.zoom, span),
    base = ctx.globalAlpha, k = span / cv.width;
  ctx.save(); ctx.globalAlpha = base * alpha; ctx.fillStyle = p; ctx.translate(ox, oy); ctx.scale(k, k);
  fill(-ox / k, -oy / k, camera.w / k, camera.h / k); ctx.restore();
}
export function drawGrain(ctx, camera, alpha = 1) {
  const cv = grainTile(), l = Math.log2(camera.zoom), s = 2 ** (l - Math.floor(l)), rect = (x, y, w, h) => ctx.fillRect(x, y, w, h);
  tiled(ctx, camera, cv, 256, s, alpha * (2 - s), rect); tiled(ctx, camera, cv, 256, s / 2, alpha * (s - 1), rect);
}

// ===============================================================================================================
// Small drawings

const KIND_SIGN = {
  urban: [[[-0.75, 0.6], [-0.75, -0.1], [-0.3, -0.1], [-0.3, 0.6]], [[-0.18, 0.6], [-0.18, -0.75], [0.28, -0.75], [0.28, 0.6]],
    [[0.4, 0.6], [0.4, -0.3], [0.8, -0.3], [0.8, 0.6]]],
  village: [[[-0.62, 0.6], [-0.62, -0.05], [0, -0.62], [0.62, -0.05], [0.62, 0.6]]],
  industrial: [[[-0.8, 0.6], [-0.8, -0.7], [-0.52, -0.7], [-0.52, -0.05], [-0.08, -0.4], [-0.08, -0.05], [0.36, -0.4], [0.36, -0.05],
    [0.8, -0.4], [0.8, 0.6]]],
  farmland: [[[-0.09, 0.8], [-0.09, -0.8], [0.09, -0.8], [0.09, 0.8]],
    ...[-0.55, -0.1, 0.35].flatMap(y => [-1, 1].map(s => [[0, y + 0.28], [s * 0.55, y - 0.18], [s * 0.6, y + 0.12], [0, y + 0.55]]))],
  // the control tower: the plane itself stands on the runway beside the town
  airfield: [[[-0.62, -0.72], [0.62, -0.72], [0.42, -0.12], [-0.42, -0.12]], [[-0.17, -0.02], [0.17, -0.02], [0.26, 0.74], [-0.26, 0.74]], [[-0.07, -1], [0.07, -1], [0.07, -0.78], [-0.07, -0.78]]],
};
const STAR = Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.4 : 0.95; return [Math.cos(a) * r, Math.sin(a) * r];
});
function shape(ctx, loops, x, y, s) {
  ctx.beginPath();
  for (const l of loops) {
    l.forEach(([a, b], i) => (i ? ctx.lineTo(x + a * s, y + b * s) : ctx.moveTo(x + a * s, y + b * s))); ctx.closePath();
  }
  ctx.fill();
}
// Town: a round sign, filled with the owner's ink.
function townSign(ctx, t, x, y, r) {
  ctx.fillStyle = PAPER; ctx.beginPath(); ctx.arc(x, y, r + 2, 0, TAU); ctx.fill();
  if (t.capital) { ctx.strokeStyle = INK; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.arc(x, y, r + 2.6, 0, TAU); ctx.stroke(); }
  ctx.fillStyle = PRINT[t.owner] || '#efe9d9'; ctx.strokeStyle = INK; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU);
  ctx.fill(); ctx.stroke();
  ctx.fillStyle = t.owner ? '#f6f1e2' : INK;
  shape(ctx, t.capital ? [STAR] : KIND_SIGN[t.kind] || KIND_SIGN.village, x, y + (t.capital ? 0.5 : 0), r * (t.capital ? 0.86 : 0.72));
}

// ===============================================================================================================
// The map itself

const SEAS = ['Halder Sea', 'Corrin Sea', 'Sea of Vesk', 'Maren Sound', 'Orlo Gulf', 'Skarn Bay', 'Tolmar Sea', 'Bight of Arn',
  'Kestrel Sound', 'Lower Vane Sea'];

export class WorldView {
  constructor(world) {
    this.world = world; this.land = landscapeOf(world); this.mw = this.land.w; this.mh = this.land.h; this.forces = new ForceLayer(); this.base = null; this.detail = null;
    this.old = null; this.job = null;
    this.time = 0; this.calmSince = 0; this.baseFade = 0; this.names = []; this.routes = new Map(); this.survey();
  }
  get ready() { return !!(this.base && this.base.ready); }
  get progress() { return this.base ? this.base.progress : 0; }
  dispose() {
    for (const s of [this.base, this.detail, this.old, this.job]) if (s) s.dispose(); this.base = this.detail = this.old = this.job = null;
    if (this.plate) { this.plate.width = this.plate.height = 1; this.plate = null; } this.plateKey = null;
  }
  // Prints the base sheet without drawing anything, for a loading screen. True when it is ready.
  prepare(ms = WORK_MS, camera = null, dpr = 1) {
    if (!this.base) {
      grainTile(); const { mw, mh } = this, px = camera ? camera.minZoom * dpr : 0.6 * WORLD_W / mw;
      // About the same number of pixels for every size of map, so printing takes as long and costs as much memory.
      const scale = clamp(px * 1.02, 0.55 * WORLD_W / mw, 0.76 * WORLD_W / mw);
      this.base = new Sheet(this.land, { x0: 0, y0: 0, x1: mw, y1: mh }, scale,
        clamp(scale / (camera ? camera.minZoom : 0.4), 1, 2.1));
    }
    if (!this.base.ready && this.base.work(ms)) this.nameSeas();
    return this.base.ready;
  }

  // Everything about the shapes on the map that never changes.
  survey() {
    const { world } = this, box = pts => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      return { x0, y0, x1, y1 };
    };
    const ring = pts => ({ pts, ...box(pts), inward: ringNormals(pts) });
    this.shapes = list(world.territories).map(t => ({
      id: t.id, x: t.x, y: t.y, rings: [t.polygon, ...list(t.islands)].filter(p => p && p.length > 2).map(ring),
    }));
    // A border is an edge two territories share.
    const edges = new Map(), key = p => `${p[0]},${p[1]}`;
    for (const s of this.shapes) for (const { pts } of s.rings) pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length], a = key(p), b = key(q), k = a < b ? `${a}|${b}` : `${b}|${a}`, e = edges.get(k);
      if (!e) edges.set(k, { p, q, ids: [s.id] }); else if (!e.ids.includes(s.id)) e.ids.push(s.id);
    });
    this.refine(edges, key);
    const pairs = new Map();
    for (const e of edges.values()) if (e.ids.length === 2) {
      const k = [...e.ids].sort().join(' '); if (!pairs.has(k)) pairs.set(k, []); pairs.get(k).push(e);
    }
    this.borders = [];
    for (const [k, set] of pairs) for (const pts of joinEdges(set, key)) {
      const [a, b] = k.split(' '); this.borders.push({ a, b, pts, fine: chaikin(pts), ...box(pts) });
    }
    // Roads are cut where they put to sea: ferries are printed differently.
    this.roads = [];
    for (const l of list(world.links)) {
      let run = null; const pts = l.points, wet = pts.map(p => l.sea && this.land.height(p[0], p[1]) < 0);
      for (let i = 0; i < pts.length - 1; i++) {
        const sea = wet[i] && wet[i + 1] || (l.sea && wet[i] !== wet[i + 1]);
        if (!run || run.sea !== sea) { run = { link: l, sea, pts: [pts[i]] }; this.roads.push(run); } run.pts.push(pts[i + 1]);
      }
    }
    for (const r of this.roads) Object.assign(r, box(r.pts));
    this.rivers = list(world.rivers).map(r => ({ ...r, ...box(r.points) })); this.bridges = [];
    for (const r of this.roads) if (!r.sea) for (const v of this.rivers) {
      for (let i = 0; i < r.pts.length - 1; i++) for (let j = 0; j < v.points.length - 1; j++) {
        const p = crossing(r.pts[i], r.pts[i + 1], v.points[j], v.points[j + 1]);
        if (p)
          this.bridges.push({ x: p[0], y: p[1], a: Math.atan2(r.pts[i + 1][1] - r.pts[i][1], r.pts[i + 1][0] - r.pts[i][0]),
            width: v.width });
      }
    }
  }
  // The outlines in the save are coarse. For a closer look the coast is walked in small steps along the real shore,
  // and inland borders are rounded, in a way that gives both neighbours the same line.
  refine(edges, key) {
    const { land } = this, shore = (x, y) => {
      const ox = x, oy = y;
      for (let k = 0; k < 4; k++) {
        const f = land.height(x, y), gx = (land.height(x + 1.5, y) - land.height(x - 1.5, y)) / 3,
          gy = (land.height(x, y + 1.5) - land.height(x, y - 1.5)) / 3, g = gx * gx + gy * gy;
        if (g < 1e-9 || Math.abs(f) < 4e-4) break; x -= clamp(f * gx / g, -6, 6); y -= clamp(f * gy / g, -6, 6);
      }
      return dist(x, y, ox, oy) < 16 ? [x, y] : [ox, oy];
    };
    const edgeOf = (p, q) => { const a = key(p), b = key(q); return edges.get(a < b ? `${a}|${b}` : `${b}|${a}`); };
    for (const s of this.shapes) for (const r of s.rings) {
      const n = r.pts.length,
        kinds = r.pts.map((p, i) => { const e = edgeOf(p, r.pts[(i + 1) % n]); return e.ids.length > 1 ? e.ids.join(' ') : ''; }),
        first = kinds.findIndex((k, i) => k !== kinds[(i + n - 1) % n]), out = [];
      // one stretch with the same neighbour at a time
      for (let k = 0, i = Math.max(0, first); k < n;) {
        const kind = kinds[i], run = [r.pts[i]]; do { i = (i + 1) % n; k++; run.push(r.pts[i]); } while (k < n && kinds[i] === kind);
        if (kind) out.push(...chaikin(run).slice(0, -1));
        else for (let j = 0; j < run.length - 1; j++) {
          const [ax, ay] = run[j], [bx, by] = run[j + 1], m = Math.max(1, Math.round(dist(ax, ay, bx, by) / 9)); out.push(run[j]);
          for (let q = 1; q < m; q++) out.push(shore(lerp(ax, bx, q / m), lerp(ay, by, q / m)));
        }
      }
      r.fine = out; r.fineInward = ringNormals(out);
    }
  }
  // Two names in the widest water, and the scale bar in the widest corner that is left.
  nameSeas() {
    const { base: { sea }, mw, mh } = this; if (!sea) return;
    const rng = new RNG(hashSeed('seas', this.world.seed)), pool = rng.shuffle([...SEAS]), at = [];
    const room = (x, y) => Math.min(sea.at(x, y), (x - 60) * 0.8, (mw - 60 - x) * 0.8, y - 40, mh - 40 - y);
    const find = (score, gap) => {
      let best = null, bs = 0;
      for (let y = 90; y < mh - 80; y += 30) for (let x = 120; x < mw - 100; x += 40) {
        if (at.some(p => Math.abs(p.x - x) < gap && Math.abs(p.y - y) < gap * 0.5)) continue; const s = score(x, y);
        if (s > bs) { bs = s; best = { x, y, room: room(x, y) }; }
      }
      if (best) at.push(best); return best;
    };
    // A name is wide and low, so what counts is the water to its left and right.
    for (let k = 0; k < 2; k++) {
      const p = find((x, y) => Math.min(room(x, y), room(x - 150, y) * 1.6, room(x + 150, y) * 1.6), 900);
      if (p && p.room > 55) this.names.push({ ...p, text: pool[k] });
    }
    const c = find((x, y) => Math.min(room(x, y), room(x - 90, y) * 1.4, room(x + 90, y) * 1.4) + y * 0.02, 420);
    this.legend = c && c.room > 50 ? c : null;
  }

  // ---------- which sheets to show ----------
  // Prints on, decides which sheets belong to this view and lets them fade in and out. Draws nothing. Runs every frame.
  turn(camera, dpr, dt) {
    const ready = this.prepare(WORK_MS, camera, dpr); if (this.old && this.detail && this.detail.fade >= 1) { this.old.dispose(); this.old = null; }
    if (ready) this.baseFade = Math.min(1, this.baseFade + dt * 2.6); if (!ready || this.baseFade < 1) return;
    this.calmSince = camera.moving || this.lastZoom !== camera.zoom ? 0 : this.calmSince + dt; this.lastZoom = camera.zoom;
    const want = camera.zoom * dpr, v = camera.bounds(), view = { x0: clamp(v.x0, 0, this.mw), y0: clamp(v.y0, 0, this.mh),
      x1: clamp(v.x1, 0, this.mw), y1: clamp(v.y1, 0, this.mh) };
    const covers = (s, m) => s.rect.x0 <= view.x0 + m && s.rect.y0 <= view.y0 + m && s.rect.x1 >= view.x1 - m && s.rect.y1 >= view.y1 - m;
    const needed = want > this.base.scale * 1.45 && camera.zoom < 26 && view.x1 - view.x0 > 1 && view.y1 - view.y0 > 1;
    const scale = Math.min(want, 20 * dpr, Math.sqrt(MAX_SHEET_PX / Math.max(1, camera.w * camera.h * 1.7)) * camera.zoom),
      fits = s => s.scale > scale * 0.64 && s.scale < scale * 2.1 && covers(s, 1);
    if (this.job && (!needed || !fits(this.job))) { this.job.dispose(); this.job = null; }
    if (needed && !this.job && !(this.detail && fits(this.detail)) && this.calmSince > 0.1) {
      const mx = (v.x1 - v.x0) * 0.15, my = (v.y1 - v.y0) * 0.15;
      const rect = {
        x0: Math.max(0, view.x0 - mx), y0: Math.max(0, view.y0 - my), x1: Math.min(this.mw, view.x1 + mx), y1: Math.min(this.mh, view.y1 + my),
      };
      this.job = new Sheet(this.land, rect, scale, clamp(scale / camera.zoom, 0.6, 2.1), this.base.sea);
    }
    if (this.job && this.job.work(DETAIL_MS)) {
      if (this.old) this.old.dispose(); this.old = this.detail; this.detail = this.job; this.job = null;
    }
    if (this.detail) {
      const d = this.detail, wanted = needed || want > d.scale * 0.55; d.fade = clamp(d.fade + (wanted ? dt : -dt) * 3.2, 0, 1);
      if (d.fade <= 0) { d.dispose(); this.detail = null; if (this.old) { this.old.dispose(); this.old = null; } }
    }
  }
  sheets(ctx, camera) {
    if (!this.ready) return; const base = ctx.globalAlpha; ctx.globalAlpha = base * this.baseFade; this.lay(ctx, camera, this.base); ctx.globalAlpha = base;
    if (this.baseFade < 1) return; if (this.old) this.lay(ctx, camera, this.old); if (this.detail) { ctx.globalAlpha = base * this.detail.fade; this.lay(ctx, camera, this.detail); ctx.globalAlpha = base; }
  }
  // Draws the part of a sheet that is in view, so the canvas never sees a huge or far-away rectangle.
  lay(ctx, camera, s) {
    const v = camera.bounds(2), x0 = Math.max(v.x0, s.rect.x0), y0 = Math.max(v.y0, s.rect.y0), x1 = Math.min(v.x1, s.rect.x1),
      y1 = Math.min(v.y1, s.rect.y1);
    if (x1 <= x0 || y1 <= y0 || !s.canvas) return;
    const kx = s.w / (s.rect.x1 - s.rect.x0), ky = s.h / (s.rect.y1 - s.rect.y0), p = camera.toScreen(x0, y0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(s.canvas, (x0 - s.rect.x0) * kx, (y0 - s.rect.y0) * ky, (x1 - x0) * kx, (y1 - y0) * ky, p.x, p.y, (x1 - x0) * camera.zoom,
      (y1 - y0) * camera.zoom);
  }

  // ---------- drawing ----------
  draw(ctx, camera, world = this.world, view = {}) {
    const time = Number.isFinite(view.time) ? view.time : now() / 1000,
      dt = clamp(time - (this.time || time), 0, 0.1) || (this.time ? 0 : 0.016);
    this.time = time;
    if (camera.land && (camera.land.w !== this.mw || camera.land.h !== this.mh)) { camera.land = { w: this.mw, h: this.mh }; camera.keepInside(); } // a net: whoever opens a campaign calls camera.setLand
    const m = ctx.getTransform ? ctx.getTransform() : null, dpr = view.dpr || (m && m.a) || 1, z = camera.zoom,
      A = this.alpha = ctx.globalAlpha;
    if (A < 0.004) return;
    this.cam = camera; this.X = x => (x - camera.x) * z + camera.w / 2; this.Y = y => (y - camera.y) * z + camera.h / 2;
    this.v = camera.bounds(30); this.S = signScale(z);
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; this.turn(camera, dpr, dt);
    const T = new Map(list(world.territories).map(t => [t.id, t])), hover = view.hover || null; if (!this.fromPlate(ctx, m, T, view, hover, dpr)) this.printed(ctx, T, view, hover, dpr);
    ctx.globalAlpha = A; if (view.selectedGroup || view.selectedTerritory || (view.selectedGroups && (view.selectedGroups.size || view.selectedGroups.length))) this.supply(ctx, world, view, T, time);
    if (z < 40) {
      // The countryside brings its own lettering, so ours leaves in time.
      const names = 1 - smooth(0.1, 0.5, layerAlphas(camera).region), print = draw => { if (names <= 0.01) return; this.alpha = ctx.globalAlpha = A * names; draw(); this.alpha = ctx.globalAlpha = A; };
      print(() => this.places(ctx, world, view, time));
      this.forces.draw(ctx, camera, world, view, { signs: () => print(() => { this.works(ctx, world, view); this.towns(ctx, world, view, hover); }), names: () => print(() => this.townNames(ctx, world, view, hover)) });
    }
    ctx.restore();
  }
  // Everything that is printed: it changes only with the view, with the owners and with what is pointed at.
  printed(ctx, T, view, hover, dpr) {
    const { cam, alpha: A } = this, z = cam.zoom, flat = 1 - smooth(9, 22, z); // how much this is still a map
    this.paper(ctx); this.sheets(ctx, cam); if (z < 60) drawGrain(ctx, cam, 0.9); if (z < 60) this.owners(ctx, T, flat, dpr); this.water(ctx);
    if (flat > 0.02) { ctx.globalAlpha = A * flat; this.grid(ctx); } if (z < 60) this.border(ctx, T, view, hover); this.roadNet(ctx);
    if (flat > 0.02) { ctx.globalAlpha = A * flat; this.folds(ctx); this.lettering(ctx); } ctx.globalAlpha = A;
  }
  // While the view stands still, which is most of the time, that part is kept as one finished picture. A map of 26 towns has twice the lines of the
  // first one, and this way it costs less to show than that one did.
  fromPlate(ctx, m, T, view, hover, dpr) {
    const { cam } = this, d = this.detail, still = this.ready && this.baseFade >= 1 && !this.old && (!d || d.fade >= 1) && this.alpha > 0.999 && cam.zoom < 12 && (!m || (m.a === dpr && m.d === dpr && !m.b && !m.c && !m.e && !m.f));
    const key = still ? [cam.x, cam.y, cam.zoom, cam.w, cam.h, dpr, d ? d.rect.x0 + d.scale : 0, view.selectedTerritory, hover && hover.kind !== 'group' ? hover.id : '', ...[...T.values()].map(t => `${t.owner}${t.supplied}`)].join() : null, same = key && key === this.plateKey;
    this.plateKey = key; if (!same) { this.plateReady = false; return false; }
    if (!this.plateReady) {
      const w = Math.ceil(cam.w * dpr), h = Math.ceil(cam.h * dpr); if (!this.plate) this.plate = makeCanvas(w, h); this.plate.width = w; this.plate.height = h; // setting the size wipes it
      const g = this.plate.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.save(); g.globalAlpha = 1; g.lineCap = 'round'; g.lineJoin = 'round'; g.textAlign = 'center'; g.textBaseline = 'middle';
      this.printed(g, T, view, hover, dpr); g.restore(); this.plateReady = true;
    }
    ctx.drawImage(this.plate, 0, 0, this.plate.width / dpr, this.plate.height / dpr); return true;
  }
  shows(b) { const v = this.v; return b.x1 > v.x0 && b.x0 < v.x1 && b.y1 > v.y0 && b.y0 < v.y1; }
  // Adds a line or a closed shape in world units to the current path. Close to the ground only the part in view is kept.
  path(ctx, pts, close = false) {
    const { X, Y, v } = this, tight = this.cam.zoom > 10; if (close && tight) pts = clipRing(pts, v);
    let pen = false;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[i - 1];
      if (tight && !close && i && !crosses(v, q, p, p)) { pen = false; continue; }
      if (!pen) { const s = i && !close ? q : p; ctx.moveTo(X(s[0]), Y(s[1])); pen = true; if (s === p) continue; }
      ctx.lineTo(X(p[0]), Y(p[1]));
    }
    if (close && pts.length) ctx.closePath();
  }

  paper(ctx) {
    const { X, Y, cam, mw, mh } = this, M = 60, x0 = Math.max(-4, X(-M)), y0 = Math.max(-4, Y(-M)), x1 = Math.min(cam.w + 4, X(mw + M)),
      y1 = Math.min(cam.h + 4, Y(mh + M));
    if (x1 <= x0 || y1 <= y0) return;
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(x0 + 3, y0 + 4, x1 - x0, y1 - y0); ctx.fillStyle = PAPER;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    if (cam.zoom > 6 && this.shows({ x0: 0, y0: 0, x1: mw, y1: mh }) && X(0) < 0 && Y(0) < 0 && X(mw) > cam.w
      && Y(mh) > cam.h)
      return;
    ctx.strokeStyle = INK;
    const frame = (o, w) => {
      ctx.lineWidth = w; ctx.strokeRect(X(-o), Y(-o), (mw + 2 * o) * cam.zoom, (mh + 2 * o) * cam.zoom);
    };
    ctx.globalAlpha = this.alpha * 0.8; frame(0, 1); frame(9, 2.2); ctx.globalAlpha = this.alpha;
  }
  // The sheet has been folded and carried around: faint creases.
  folds(ctx) {
    const { X, Y, cam, mw, mh } = this, a = ctx.globalAlpha, x0 = Math.max(0, X(0)), x1 = Math.min(cam.w, X(mw)), y0 = Math.max(0, Y(0)),
      y1 = Math.min(cam.h, Y(mh)), w = clamp(18 * cam.zoom, 5, 40);
    const crease = (x, y, vert) => {
      for (const [o, l, c] of [[-w, w, 'rgba(84,66,40,0.045)'], [-1, 1.2, 'rgba(84,66,40,0.16)'], [0.2, 1.2, 'rgba(255,252,240,0.28)']]) {
        ctx.fillStyle = c; if (vert) ctx.fillRect(x + o, y0, l, y1 - y0); else ctx.fillRect(x0, y + o, x1 - x0, l);
      }
    };
    for (const x of [mw / 4, mw / 2, mw * 3 / 4]) if (X(x) > 0 && X(x) < cam.w) crease(X(x), 0, true);
    for (const y of [mh / 3, mh * 2 / 3]) if (Y(y) > 0 && Y(y) < cam.h) crease(0, Y(y), false); ctx.globalAlpha = a;
  }
  grid(ctx) {
    const { X, Y, cam, v, mw, mh } = this, A = ctx.globalAlpha, cols = Math.floor(mw / GRID), rows = Math.floor(mh / GRID),
      x0 = Math.max(0, Math.ceil(v.x0 / GRID)),
      x1 = Math.min(cols, Math.floor(v.x1 / GRID)), y0 = Math.max(0, Math.ceil(v.y0 / GRID)), y1 = Math.min(rows, Math.floor(v.y1 / GRID));
    const L = Math.max(0, X(0)), R = Math.min(cam.w, X(mw)), T = Math.max(0, Y(0)), B = Math.min(cam.h, Y(mh));
    ctx.globalAlpha = A * 0.3; ctx.strokeStyle = '#4c5d66'; ctx.lineWidth = 0.7; ctx.beginPath();
    for (let i = x0; i <= x1; i++) { ctx.moveTo(X(i * GRID), T); ctx.lineTo(X(i * GRID), B); }
    for (let j = y0; j <= y1; j++) { ctx.moveTo(L, Y(j * GRID)); ctx.lineTo(R, Y(j * GRID)); } ctx.stroke();
    ctx.globalAlpha = A * 0.62; ctx.fillStyle = '#4c5d66'; ctx.font = `600 ${clamp(8.6 + cam.zoom * 2, 9, 13)}px ${CAPS}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; spaced(ctx, 0.4);
    for (let j = Math.max(0, y0 - 1); j * GRID < mh - 60 && j <= y1; j++)
      for (let i = Math.max(0, x0 - 1); i * GRID < mw - 60 && i <= x1; i++)
        ctx.fillText(String.fromCharCode(65 + i) + (j + 1), X(i * GRID) + 3, Y(j * GRID) + 3);
    spaced(ctx, 0); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  }

  // Who holds what: light hatching, and a band of colour along the inside of the border. Ours leans one way, theirs
  // the other, so it also reads without colour.
  owners(ctx, T, flat, dpr) {
    const { cam, alpha: A } = this, z = cam.zoom, l = Math.log2(z / 0.36), s = 2 ** (l - Math.floor(l)), band = clamp(3 + z * 1.6, 3.4, 11),
      fade = lerp(0.3, 1, flat), close = z > 0.8;
    for (const q of this.shapes) {
      const t = T.get(q.id); if (!t || !t.owner) continue; const cut = t.supplied === false;
      for (const r of q.rings) {
        if (!this.shows(r)) continue; const pts = close ? r.fine : r.pts, inward = close ? r.fineInward : r.inward;
        if (flat > 0.02) for (const [half, k] of [[0, 1 / s], [1, (s - 1) / s]]) {
          ctx.globalAlpha = A; ctx.beginPath(); this.path(ctx, pts, true);
          tiled(ctx, cam, hatchTile(t.owner, half, dpr > 1.4 ? 2 : 1), 12, s,
            k * flat * (cut ? 0.14 : 0.3) * lerp(1, 0.45, smooth(0.8, 4, z)), () => ctx.fill());
        }
        ctx.globalAlpha = A * fade * (cut ? 0.2 : 0.4); ctx.strokeStyle = PRINT[t.owner]; ctx.lineWidth = band;
        ctx.setLineDash(cut ? [band * 1.6, band * 1.4] : []); ctx.beginPath();
        const o = band / 2 / z; this.path(ctx, pts.map((p, i) => [p[0] + inward[i][0] * o, p[1] + inward[i][1] * o]), true); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.globalAlpha = A;
  }
  water(ctx) {
    const { X, Y, cam, alpha: A } = this, z = cam.zoom; ctx.globalAlpha = A;
    for (const r of this.rivers) { // thin at the source, full at the mouth
      if (!this.shows(r)) continue;
      const n = r.points.length, parts = 4, full = Math.max(clamp(r.width * 0.42, 1.1, 2.9) * Math.min(1.5, this.S * 1.05),
        r.width * 0.16 * z);
      for (const [color, extra] of [[RIVER_EDGE, 1.1], [RIVER, 0]]) for (let k = 0; k < parts; k++) {
        const a = Math.floor(k * (n - 1) / parts), b = Math.ceil((k + 1) * (n - 1) / parts), w = full * lerp(0.42, 1, (k + 0.5) / parts);
        ctx.strokeStyle = color; ctx.lineWidth = w + extra; ctx.beginPath(); smoothPath(ctx, r.points, a, b, X, Y, this.v); ctx.stroke();
      }
    }
  }
  border(ctx, T, view, hover) {
    const A = this.alpha, k = clamp(this.cam.zoom, 0.8, 1.6);
    for (const b of this.borders) {
      if (!this.shows(b)) continue; const p = T.get(b.a), q = T.get(b.b), front = p && q && p.owner !== q.owner && p.owner && q.owner;
      ctx.beginPath(); this.path(ctx, this.cam.zoom > 0.8 ? b.fine : b.pts);
      if (front) { ctx.globalAlpha = A * 0.85; ctx.strokeStyle = PAPER; ctx.lineWidth = 4.2; ctx.setLineDash([]); ctx.stroke(); }
      ctx.globalAlpha = A * (front ? 0.95 : 0.8); ctx.strokeStyle = front ? '#33291f' : BORDER; ctx.lineWidth = front ? 1.9 : 1.2;
      ctx.setLineDash(front ? [9 * k, 3.4 * k, 1.6 * k, 3.4 * k, 1.6 * k, 3.4 * k] : [7 * k, 3 * k, 1.2 * k, 3 * k]); ctx.stroke();
    }
    ctx.setLineDash([]);
    const mark = (id, width, color, wash) => {
      const q = this.shapes.find(s => s.id === id); if (!q) return;
      for (const r of q.rings) {
        if (!this.shows(r)) continue; ctx.beginPath(); this.path(ctx, r.fine, true);
        if (wash) { ctx.globalAlpha = A * wash; ctx.fillStyle = '#fffaf0'; ctx.fill(); } ctx.globalAlpha = A * 0.9; ctx.strokeStyle = PAPER;
        ctx.lineWidth = width + 2.6; ctx.stroke(); ctx.globalAlpha = A; ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
      }
    };
    const over = hover && hover.kind !== 'group' ? hover.id : null; if (this.cam.zoom > 14) return;
    if (over && over !== view.selectedTerritory) mark(over, 1.3, 'rgba(28,31,26,0.75)', 0.12);
    if (view.selectedTerritory) mark(view.selectedTerritory, 2.2, INK, 0.2); ctx.globalAlpha = A;
  }
  roadNet(ctx) {
    const { X, Y, alpha: A } = this, z = this.cam.zoom, w = Math.max(clamp(2.1 + Math.log2(z / 0.36) * 0.55, 1.9, 4.4), 0.2 * z),
      shown = this.roads.filter(r => this.shows(r));
    ctx.globalAlpha = A;
    const line = r => { ctx.beginPath(); smoothPath(ctx, r.pts, 0, r.pts.length - 1, X, Y, this.v); ctx.stroke(); };
    ctx.strokeStyle = ROAD_EDGE; ctx.lineWidth = w + 1.7; for (const r of shown) if (!r.sea) line(r); ctx.strokeStyle = ROAD_FILL;
    ctx.lineWidth = w; for (const r of shown) if (!r.sea) line(r);
    ctx.strokeStyle = '#3f626e'; ctx.lineWidth = 1.5; ctx.lineCap = 'butt'; ctx.setLineDash([6, 4]);
    for (const r of shown) if (r.sea) line(r); ctx.setLineDash([]); ctx.lineCap = 'round';
    ctx.strokeStyle = INK; ctx.lineWidth = 1.1;
    for (const b of this.bridges) { // two wing walls either side of the road
      if (!this.shows({ x0: b.x, y0: b.y, x1: b.x, y1: b.y })) continue;
      const c = Math.cos(b.a), s = Math.sin(b.a), l = 3.4 + w * 0.6, o = w / 2 + 1.6, x = X(b.x), y = Y(b.y);
      ctx.beginPath();
      for (const k of [-1, 1]) {
        const f = (u, q) => [x + u * c - q * k * s, y + u * s + q * k * c]; ctx.moveTo(...f(-l - 2, o + 2)); ctx.lineTo(...f(-l, o));
        ctx.lineTo(...f(l, o)); ctx.lineTo(...f(l + 2, o + 2));
      }
      ctx.stroke();
    }
    if (z > 0.62) for (const r of shown) if (r.sea && r.pts.length > 5) {
      const i = r.pts.length >> 1, a = r.pts[i - 1], b = r.pts[i + 1]; let q = Math.atan2(b[1] - a[1], b[0] - a[0]);
      if (Math.cos(q) < 0) q += Math.PI; ctx.save(); ctx.translate(X(r.pts[i][0]), Y(r.pts[i][1])); ctx.rotate(q);
      inked(ctx, 'Ferry', 0, -8, `italic ${11.5 * this.S}px ${WATER_FONT}`, '#3f626e', 2.5, 'rgba(197,211,207,0.9)'); ctx.restore();
    }
  }

  // ---------- supply ----------
  // The road from the capital to a place, through own ground where there is any.
  supplyRoute(world, side, to) {
    const T = new Map(list(world.territories).map(t => [t.id, t])), cap = world.sides && world.sides[side] && world.sides[side].capitalId;
    if (!cap || !T.has(to) || cap === to) return [];
    const key = `${side}${to}|${[...T.values()].map(t => (t.owner || '-')[0]).join('')}`;
    if (this.routes.has(key)) return this.routes.get(key); if (this.routes.size > 60) this.routes.clear();
    const cost = new Map([[cap, 0]]), prev = new Map(), open = new Set([cap]), done = new Set();
    while (open.size) {
      let at = null; for (const o of open) if (at === null || cost.get(o) < cost.get(at)) at = o; open.delete(at); done.add(at);
      if (at === to) break;
      for (const n of list(T.get(at).neighbors)) {
        const l = linkOf(world, at, n); if (done.has(n) || !l) continue;
        const c = cost.get(at) + (l.hours || 1) + (T.get(n).owner === side ? 0 : 40);
        if (!(cost.get(n) <= c)) { cost.set(n, c); prev.set(n, at); open.add(n); }
      }
    }
    const steps = [];
    for (let at = to; prev.has(at); at = prev.get(at)) {
      const a = prev.get(at); steps.unshift({ from: a, to: at, ok: T.get(a).owner === side && (T.get(at).owner === side || at === to) });
    }
    this.routes.set(key, steps); return steps;
  }
  // What the chosen task forces live on, or how the chosen town is supplied: { steps: [{ from, to, ok }], thin, cut: the town where it stops }.
  supplyLines(world, view, T) {
    const ids = new Set([...(view.selectedGroups || []), ...(view.selectedGroup ? [view.selectedGroup] : [])]), out = [];
    for (const g of list(world.groups)) {
      if (!ids.has(g.id) || g.side !== 'blue' || out.length > 5) continue; const q = typeof world.supplyOf === 'function' ? world.supplyOf(g.id) : null;
      if (!q || !q.path) { out.push({ side: 'blue', steps: this.supplyRoute(world, 'blue', g.territoryId) }); continue; }
      const gap = q.state === 'cut' ? Math.max(0, q.path.indexOf(q.cut)) : Infinity; out.push({ side: 'blue', thin: q.state === 'thin', steps: q.path.slice(1).map((to, i) => ({ from: q.path[i], to, ok: i + 1 < gap })) });
    }
    const t = T.get(view.selectedTerritory); if (!out.length && t && t.owner) out.push({ side: t.owner, steps: this.supplyRoute(world, t.owner, t.id) }); return out;
  }
  // Solid as long as lorries get through, dashed where they drive past the last town of ours, red from the place where the road is cut.
  supply(ctx, world, view, T, time) {
    const { X, Y, alpha: A } = this, legs = new Map(), calm = calmMotion(); let cut = null;
    for (const l of this.supplyLines(world, view, T)) l.steps.forEach((s, i) => { const key = `${s.from}>${s.to}`, was = legs.get(key), thin = !!l.thin && i === l.steps.length - 1; if (!was || (was.ok && !s.ok)) legs.set(key, { ...s, side: l.side, thin: was ? was.thin && thin : thin }); else if (was.thin && !thin) was.thin = false; });
    if (!legs.size) return; ctx.save(); ctx.lineCap = 'butt';
    for (const s of legs.values()) {
      const l = linkOf(world, s.from, s.to); if (!l) continue;
      const pts = roadFrom(l, s.from), line = () => {
        ctx.beginPath(); smoothPath(ctx, pts, 0, pts.length - 1, X, Y, this.v); ctx.stroke();
      };
      ctx.setLineDash([]); ctx.globalAlpha = A * 0.9; ctx.strokeStyle = PAPER; ctx.lineWidth = 7; line(); ctx.globalAlpha = A;
      if (!s.ok) { ctx.strokeStyle = CUT; ctx.lineWidth = 3.6; ctx.setLineDash([5, 7]); line(); if (!cut) cut = pts[pts.length >> 1]; continue; }
      ctx.strokeStyle = s.side === 'blue' ? SUPPLY : '#8a4a36'; ctx.lineWidth = 4.4; if (s.thin) ctx.setLineDash([9, 8]); ctx.lineDashOffset = s.thin && !calm ? -(time * 13) % 17 : 0; line(); ctx.lineDashOffset = 0; if (s.thin) continue;
      ctx.strokeStyle = '#f1ead6'; ctx.lineWidth = 1.7; ctx.setLineDash([5, 11]); ctx.lineDashOffset = calm ? 0 : -(time * 13) % 16; line(); ctx.lineDashOffset = 0;
    }
    ctx.setLineDash([]); ctx.lineCap = 'round';
    if (cut) {
      const x = X(cut[0]), y = Y(cut[1]), r = 8.5 * this.S; ctx.fillStyle = CUT; ctx.strokeStyle = PAPER; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.stroke(); ctx.lineWidth = 2.4; ctx.beginPath();
      for (const s of [-1, 1]) { ctx.moveTo(x - r * 0.45, y - r * 0.45 * s); ctx.lineTo(x + r * 0.45, y + r * 0.45 * s); } ctx.stroke();
      inked(ctx, 'Supply cut', x, y + r + 9 * this.S, `600 ${12 * this.S}px ${TEXT}`, '#8f2616');
    }
    ctx.restore();
  }

  // ---------- lettering ----------
  lettering(ctx) {
    const { X, Y, cam, S, base } = this, A = ctx.globalAlpha, z = cam.zoom; if (!base || !base.ready) return;
    for (const n of this.names) {
      const x = X(n.x), y = Y(n.y); if (x < -300 || x > cam.w + 300 || y < -80 || y > cam.h + 80) continue; ctx.globalAlpha = A * 0.8;
      spaced(ctx, 4.5 * S); ctx.font = `italic ${clamp(15 + Math.log2(z / 0.36) * 4, 14, 30)}px ${WATER_FONT}`; ctx.fillStyle = '#4b737f';
      ctx.fillText(n.text, x, y); spaced(ctx, 0);
    }
    ctx.globalAlpha = A * 0.8; const few = z < 0.6;
    (base.peaks || []).forEach((p, i) => {
      if (few && i > 8) return; const x = X(p.x), y = Y(p.y); if (x < -40 || y < -40 || x > cam.w + 40 || y > cam.h + 40) return;
      ctx.fillStyle = '#7a5230'; ctx.beginPath(); ctx.moveTo(x, y - 3.4); ctx.lineTo(x + 3, y + 2); ctx.lineTo(x - 3, y + 2);
      ctx.closePath(); ctx.fill();
      if (!few) {
        ctx.textAlign = 'left'; inked(ctx, String(Math.round(p.h * 260) * 10), x + 5.5, y, `${10.5 * S}px ${TEXT}`, '#7a5230', 2.2);
        ctx.textAlign = 'center';
      }
    });
    const l = this.legend;
    if (l && z < 5) { // north arrow and scale
      const x = X(l.x), y = Y(l.y), q = 1 / M_PER_WU * 1000 * 10 * z, w = q * (q < 70 ? 2 : 1), km = q < 70 ? 20 : 10;
      if (x < -w || y < -80 || x > cam.w + w || y > cam.h + 80) { ctx.globalAlpha = A; return; }
      ctx.globalAlpha = A * 0.75; ctx.strokeStyle = ctx.fillStyle = '#34505a'; ctx.lineWidth = 1.1; const r = 17 * S; ctx.beginPath();
      ctx.moveTo(x, y - r - 12); ctx.lineTo(x + r * 0.3, y - 6); ctx.lineTo(x, y - 12); ctx.closePath(); ctx.fill(); ctx.beginPath();
      ctx.moveTo(x, y - r - 12); ctx.lineTo(x - r * 0.3, y - 6); ctx.lineTo(x, y - 12); ctx.closePath(); ctx.stroke();
      ctx.font = `600 ${11 * S}px ${CAPS}`; ctx.fillText('N', x, y - r - 19 * S); const b = y + 10; ctx.strokeRect(x - w / 2, b, w, 4);
      ctx.fillRect(x - w / 2, b, w / 4, 4); ctx.fillRect(x, b, w / 4, 4);
      ctx.font = `600 ${10.5 * S}px ${CAPS}`; ctx.fillText('0', x - w / 2, b + 12); ctx.fillText(`${km} km`, x + w / 2, b + 12);
    }
    ctx.globalAlpha = A;
  }
  // Harbours and airfields. Where our troops can land now is asked twice a second.
  places(ctx, world, view, time) {
    const { X, Y, cam, S } = this;
    if (!this.landing || Math.abs(time - this.landing.at) > 0.5) this.landing = { at: time, open: new Set(typeof world.landingSites === 'function' ? world.landingSites('blue').map(t => t.id) : []) };
    drawPlaces(ctx, world, { X, Y, zoom: cam.zoom, w: cam.w, h: cam.h, open: this.landing.open, choosing: !!view.shopping, time: calmMotion() ? 0 : time });
    ctx.globalAlpha = this.alpha;
  }
  works(ctx, world, view) {
    const { X, Y, cam, S } = this;
    for (const t of list(world.territories)) if (t.works && !t.battleId) { const x = X(t.x), y = Y(t.y); if (x > -60 && y > -60 && x < cam.w + 60 && y < cam.h + 60) { ctx.globalAlpha = this.alpha * (view.shopping ? 0.5 : 1); drawWorks(ctx, t, x, y, S); } }
    ctx.globalAlpha = this.alpha;
  }
  on(t, view, hover) { return view.selectedTerritory === t.id || (hover && hover.kind === 'territory' && hover.id === t.id); }
  towns(ctx, world, view, hover) {
    const { X, Y, cam, S, alpha: A } = this;
    for (const t of list(world.territories)) {
      const x = X(t.x), y = Y(t.y); if (x < -120 || y < -60 || x > cam.w + 120 || y > cam.h + 60) continue; const r = (t.capital ? 9.6 : 7.8) * S * (this.on(t, view, hover) ? 1.12 : 1), land = this.landing.open.has(t.id);
      ctx.globalAlpha = A * (view.shopping && !land ? 0.38 : 1);
      if (view.shopping && land && t.capital) { ctx.strokeStyle = 'rgba(240,233,216,0.92)'; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(x, y, r + 8, 0, TAU); ctx.stroke(); ctx.strokeStyle = OPEN; ctx.lineWidth = 3.4; ctx.stroke(); }
      if (!t.battleId) townSign(ctx, t, x, y, r); ctx.globalAlpha = A;
      // Ground being taken. The enemy's progress shows only where it happens on our own ground.
      if (t.capture && t.capture.progress > 0 && !t.battleId && (t.capture.side === 'blue' || t.owner === 'blue')) {
        ctx.strokeStyle = t.capture.side === 'blue' ? BLUE_PENCIL : RED_PENCIL; ctx.lineWidth = 3; ctx.beginPath();
        ctx.arc(x, y, r + 5.5, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(t.capture.progress, 0, 1)); ctx.stroke();
      }
    }
    ctx.globalAlpha = A;
  }
  // Is there something of the troops on this spot, their notes included? Otherwise the notes of game.js keep off it.
  written(x, y, w, h) {
    const q = { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 }; for (const i of this.forces.items) { const b = i.full || i.box; if (b && b.x1 > q.x0 && b.x0 < q.x1 && b.y1 > q.y0 && b.y0 < q.y1) return true; }
    printedNames.push([q.x0, q.y0, q.x1, q.y1]); return false;
  }
  // Names come last of everything that is printed, so no road, route or quay runs through them. Works push them down a little. What a town is and earns stands below it, unless its card is open and says so.
  townNames(ctx, world, view, hover) {
    const { X, Y, cam, S, alpha: A } = this, z = cam.zoom; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; printedNames.length = 0;
    for (const t of list(world.territories)) {
      const x = X(t.x), y = Y(t.y), low = nameDrop(t); if (x < -120 || y < -60 || x > cam.w + 120 || y > cam.h + 60) continue;
      const on = this.on(t, view, hover), size = (t.capital ? 16 : 13.5) * S * (on ? 1.06 : 1), half = nameWidth(t) / 2 * S; printedNames.push([x - half, y + (low - 8) * S, x + half, y + (low + 8) * S]); ctx.globalAlpha = A * (view.shopping && !this.landing.open.has(t.id) ? 0.7 : 1); spaced(ctx, t.capital ? 1.6 : 0.9);
      inked(ctx, t.capital ? t.name.toUpperCase() : t.name, x, y + low * S, `${t.capital ? 700 : 600} ${size}px ${CAPS}`, INK, 3.4); spaced(ctx, 0);
      if (t.battleId) continue; const cut = t.owner && t.supplied === false;
      if (cut) inked(ctx, 'Cut off', x, y + (low + 13) * S, `600 ${11 * S}px ${TEXT}`, AMBER_INK);
      else if ((on || z > 1.1) && t.id !== view.selectedTerritory && t.income && !this.written(x, y + (low + 13) * S, (`${t.kind}, +${t.income} an hour`.length * 5.6 + 6) * S, 13 * S)) inked(ctx, `${t.kind}, +${t.income} an hour`, x, y + (low + 13) * S, `${10.5 * S}px ${TEXT}`, '#4c483c', 2.6);
    }
    ctx.globalAlpha = A;
  }

  // ---------- picking ----------
  // -> { kind:'battle'|'group'|'territory', id } | null. For a battle the id is its territory. Enemy groups are never
  // returned as groups: pointing at a report gives the territory it speaks of, with reportId.
  // townAt: the town whose sign or name lies under a point.
  townAt(sx, sy, camera, world = this.world) {
    const S = signScale(camera.zoom); let best = null, bd = 17 * S;
    for (const t of list(world.territories)) {
      const p = camera.toScreen(t.x, t.y), d = dist(sx, sy, p.x, p.y); if (d < bd) { bd = d; best = t; }
      if (!best && Math.abs(sx - p.x) < nameWidth(t) * S / 2 && Math.abs(sy - p.y - nameDrop(t) * S) < 8 * S) best = t;
    }
    return best;
  }
  // The town an order means, or null. The sign of a town counts before any counter or report that lies over it, and somebody on the road stands for the
  // town he is going to, never for the one he came from, a drone in the air for the town under it. p: what pick() gives there, when that is known already.
  goalAt(sx, sy, camera, world = this.world, p = this.pick(sx, sy, camera, world)) {
    const t = this.townAt(sx, sy, camera, world); if (t || !p) return t ? t.id : null;
    if (p.over) return p.over; if (p.kind === 'group') { const g = list(world.groups).find(q => q.id === p.id); return goal(g) || g.territoryId; }
    const r = p.reportId && list(world.enemyReports).find(q => q.id === p.reportId); if (!r) return p.id;
    return r.to || list(world.territories).reduce((a, b) => (dist(b.x, b.y, r.x, r.y) < dist(a.x, a.y, r.x, r.y) ? b : a)).id;
  }
  // groupsIn: our task forces inside a box on the screen, for choosing several at once.
  groupsIn(x0, y0, x1, y1, camera, world = this.world) { return this.forces.groupsIn(x0, y0, x1, y1, camera, world); }
  pick(sx, sy, camera, world = this.world) {
    const unit = this.forces.pick(sx, sy, camera, world); if (unit) return unit;
    const best = this.townAt(sx, sy, camera, world); if (best) return { kind: 'territory', id: best.id }; const up = this.forces.droneAt(sx, sy); if (up) return { kind: 'group', id: up.id, over: up.to };
    const { x, y } = camera.toWorld(sx, sy);
    for (const q of this.shapes)
      for (const r of q.rings)
        if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1 && inRing(r.pts, x, y)) return { kind: 'territory', id: q.id };
    return null;
  }
}

// ---------- geometry ----------
function inRing(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[j]; if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
// Unit vectors pointing into a ring at each corner, a little longer in sharp corners so a band keeps its width.
function ringNormals(pts) {
  const n = pts.length; let area = 0;
  for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; } const s = area > 0 ? 1 : -1;
  return pts.map((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], la = dist(...a, ...p) || 1, lb = dist(...p, ...b) || 1, ux = (p[0] - a[0]) / la,
      uy = (p[1] - a[1]) / la, vx = (b[0] - p[0]) / lb, vy = (b[1] - p[1]) / lb;
    let nx = -(uy + vy) * s, ny = (ux + vx) * s; const l = Math.hypot(nx, ny); if (l < 0.2) return [-uy * s, ux * s]; nx /= l; ny /= l;
    const c = Math.max(0.6, nx * -uy * s + ny * ux * s); return [nx / c, ny / c];
  });
}
function chaikin(pts, times = 2) { // rounds a line, keeps its ends
  for (; times > 0 && pts.length > 2; times--) {
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1]; if (i) out.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25]);
      if (i < pts.length - 2) out.push([ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]);
    }
    out.push(pts[pts.length - 1]); pts = out;
  }
  return pts;
}
// Joins loose edges into as few lines as possible.
function joinEdges(edges, key) {
  const at = new Map(), left = new Set(edges), out = [];
  for (const e of edges) for (const p of [e.p, e.q]) { const k = key(p); if (!at.has(k)) at.set(k, []); at.get(k).push(e); }
  while (left.size) {
    const e = left.values().next().value; left.delete(e); const line = [e.p, e.q];
    for (const front of [false, true]) for (;;) {
      const end = front ? line[0] : line[line.length - 1], k = key(end), next = at.get(k).find(o => left.has(o)); if (!next) break;
      left.delete(next); const p = key(next.p) === k ? next.q : next.p; if (front) line.unshift(p); else line.push(p);
    }
    out.push(line);
  }
  return out;
}
export function crossing(a, b, c, d) {
  const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
  return t >= 0 && t < 1 && u >= 0 && u < 1 ? [a[0] + rx * t, a[1] + ry * t] : null;
}
// The line smoothPath() draws, as points. The countryside follows it, so roads and rivers do not shift when it appears.
export function printedCurve(pts, step = 1.5) {
  if (pts.length < 3) return pts.slice();
  const out = [pts[0]], n = pts.length, mid = i => [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2]; let a = pts[0];
  for (let i = 1; i < n - 1; i++) {
    const c = pts[i], b = mid(i), k = Math.max(2, Math.min(40, Math.round((dist(...a, ...c) + dist(...c, ...b)) / step)));
    for (let q = 1; q <= k; q++) {
      const t = q / k, u = 1 - t;
      out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
    }
    a = b;
  }
  const z = pts[n - 1], k = Math.max(1, Math.round(dist(...a, ...z) / step));
  for (let q = 1; q <= k; q++) out.push([lerp(a[0], z[0], q / k), lerp(a[1], z[1], q / k)]); return out;
}
// A curve through the middles of a polyline, from point a to point b, as far as it is in view. Neighbouring parts meet exactly.
function smoothPath(ctx, pts, a, b, X, Y, v) {
  const mid = i => [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2]; let s = a === 0 ? pts[0] : mid(a - 1), pen = false;
  const piece = (c, e, bent) => {
    if (!crosses(v, s, c, e)) pen = false;
    else {
      if (!pen) ctx.moveTo(X(s[0]), Y(s[1])); pen = true; if (bent) ctx.quadraticCurveTo(X(c[0]), Y(c[1]), X(e[0]), Y(e[1]));
      else ctx.lineTo(X(e[0]), Y(e[1]));
    }
    s = e;
  };
  for (let i = Math.max(1, a); i < b; i++) piece(pts[i], mid(i), true);
  if (b === pts.length - 1) piece(pts[b], pts[b], false);
}
// Could a piece of line through these three points touch the box v?
const crosses = (v, a, b, c) => Math.max(a[0], b[0], c[0]) >= v.x0 && Math.min(a[0], b[0], c[0]) <= v.x1
  && Math.max(a[1], b[1], c[1]) >= v.y0 && Math.min(a[1], b[1], c[1]) <= v.y1;
// Cuts a closed shape to a box (Sutherland and Hodgman), so the canvas never gets corners from far away.
function clipRing(pts, v) {
  for (const [k, limit, sign] of [[0, v.x0, 1], [0, v.x1, -1], [1, v.y0, 1], [1, v.y1, -1]]) {
    const out = [], n = pts.length; if (!n) break;
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n], a = (p[k] - limit) * sign, b = (q[k] - limit) * sign; if (a >= 0) out.push(p);
      if ((a >= 0) !== (b >= 0)) { const t = a / (a - b); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
    pts = out;
  }
  return pts;
}
