// Grease pencil on a map: the visual language for everything that is believed or planned rather than known.
// All coordinates are screen pixels. The wobble comes from `seed` and never from time, so a drawing sits still
// between frames. Every function multiplies the current globalAlpha and leaves the context as it found it.
//
// Shared options: color, width, alpha, seed, wobble (px), dash (true or [on, off]), halo (colour drawn underneath
// so the line stays readable on dark ground), edge (px the halo is wider than the line), grain (false for a plain stroke).

export const RED_PENCIL = '#d8452e';
export const BLUE_PENCIL = '#4d8fd6';
export const HAND_FONT = '"Marker Felt", "Segoe Print", "Bradley Hand", "Noteworthy", "Comic Sans MS", cursive';

// The one place that creates canvases, so the drawing code also runs in a worker or against a fake in tests.
export function makeCanvas(w, h) {
  w = Math.max(1, Math.ceil(w)); h = Math.max(1, Math.ceil(h));
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  }
  return new OffscreenCanvas(w, h);
}

// A whole circle, added to the path. Safari draws a path that is nothing but one arc without its dashes, so it begins with a point of its own.
export const ring = (ctx, x, y, r) => { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2); };

const hash = (seed, i) => {
  let n = Math.imul(i | 0, 374761393) ^ Math.imul(seed | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;   // -1..1
};
// Smooth one-dimensional noise, -1..1.
export function wobbleAt(seed, t) {
  const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f);
  return hash(seed, i) * (1 - u) + hash(seed, i + 1) * u;
}
// Turns any id into a stable seed.
export function seedOf(v) {
  if (typeof v === 'number') return v | 0;
  let h = 2166136261; const s = String(v);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h | 0;
}

// Waxy texture: the pencil skips over the tooth of the paper. One small repeating tile per colour.
const grains = new Map(), patterns = new WeakMap();
function grain(ctx, color, x, y) {
  let c = grains.get(color);
  if (c === undefined) {
    c = null;
    try {
      const n = 96, cv = makeCanvas(n, n), g = cv.getContext('2d');
      g.fillStyle = color; g.fillRect(0, 0, n, n);
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 620; i++) {
        g.globalAlpha = 0.16 + 0.34 * Math.abs(hash(5, i));
        const px = (hash(1, i) + 1) * n / 2, py = (hash(2, i) + 1) * n / 2, l = 1 + Math.abs(hash(3, i)) * 2.4;
        g.fillRect(px, py, l, 1);
      }
      c = cv;
    } catch { c = null; }
    grains.set(color, c);
  }
  if (!c) return color;
  let own = patterns.get(ctx); if (!own) patterns.set(ctx, own = new Map());
  let p = own.get(color); if (!p) { p = ctx.createPattern ? ctx.createPattern(c, 'repeat') : null; if (!p) return color; own.set(color, p); }
  // Tie the texture to the drawing instead of the screen, or it would swim while the camera pans.
  if (p.setTransform && typeof DOMMatrix !== 'undefined') p.setTransform(new DOMMatrix([1, 0, 0, 1, x, y]));
  return p;
}

const px = p => (p.x !== undefined ? p.x : p[0]), py = p => (p.y !== undefined ? p.y : p[1]);

// Walks the points at an even pace and pushes each step sideways a little.
function sketch(pts, seed, amp, step) {
  const out = [];
  let s = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = px(pts[i]), ay = py(pts[i]), bx = px(pts[i + 1]), by = py(pts[i + 1]);
    const len = Math.hypot(bx - ax, by - ay); if (len < 0.01) continue;
    const n = Math.max(1, Math.min(120, Math.round(len / step))), nx = -(by - ay) / len, ny = (bx - ax) / len;
    for (let k = i ? 1 : 0; k <= n; k++) {
      const t = k / n, d = s + len * t, ends = Math.min(1, Math.min(d, 12) / 12 + 0.25);
      const w = (wobbleAt(seed, d / 26) * 0.75 + wobbleAt(seed + 7, d / 9) * 0.25) * amp * ends;
      out.push(ax + (bx - ax) * t + nx * w, ay + (by - ay) * t + ny * w);
    }
    s += len;
  }
  return out;
}
function trace(ctx, a, dx = 0, dy = 0) {
  ctx.beginPath(); ctx.moveTo(a[0] + dx, a[1] + dy);
  for (let i = 2; i < a.length - 2; i += 2)
    ctx.quadraticCurveTo(a[i] + dx, a[i + 1] + dy, (a[i] + a[i + 2]) / 2 + dx, (a[i + 1] + a[i + 3]) / 2 + dy);
  ctx.lineTo(a[a.length - 2] + dx, a[a.length - 1] + dy);
}
function strokes(ctx, a, o) {
  const { color = RED_PENCIL, width = 2, halo = null, dash = null, seed = 1 } = o;
  const d = dash === true ? [width * 4, width * 3] : dash || [];
  const base = ctx.globalAlpha, al = o.alpha === undefined ? 1 : o.alpha;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash(d);
  if (halo) { ctx.globalAlpha = base * al; ctx.strokeStyle = halo; ctx.lineWidth = width + (o.edge || 2.4); trace(ctx, a); ctx.stroke(); }
  ctx.strokeStyle = o.grain === false ? color : grain(ctx, color, a[0], a[1]);
  ctx.globalAlpha = base * al * 0.92; ctx.lineWidth = width; trace(ctx, a); ctx.stroke();
  // A second, lighter pass beside the first gives the uneven weight of a hand-drawn line.
  ctx.globalAlpha = base * al * 0.45; ctx.lineWidth = Math.max(0.6, width * 0.6);
  trace(ctx, a, hash(seed, 91) * width * 0.35, hash(seed, 92) * width * 0.35); ctx.stroke();
  ctx.restore();
}

// pts: [{x, y}] or [[x, y]]. Extra options: arrow (true = at the end), head (px).
export function pencilLine(ctx, pts, o = {}) {
  if (!pts || pts.length < 2) return;
  const seed = seedOf(o.seed === undefined ? 1 : o.seed), amp = o.wobble === undefined ? 1.4 : o.wobble, width = o.width || 2;
  const list = o.closed ? [...pts, pts[0]] : pts, a = sketch(list, seed, amp, 7);
  if (a.length < 4) return;
  strokes(ctx, a, { ...o, width, seed });
  if (o.arrow) {
    const n = a.length, k = Math.max(0, n - 6), ang = Math.atan2(a[n - 1] - a[k + 1], a[n - 2] - a[k]);
    pencilArrowHead(ctx, a[n - 2], a[n - 1], ang, { ...o, width, seed });
  }
}
export function pencilArrowHead(ctx, x, y, ang, o = {}) {
  const w = o.width || 2, h = o.head || 6 + w * 2.2, seed = seedOf(o.seed || 1);
  const p = s => [x - Math.cos(ang + s) * h, y - Math.sin(ang + s) * h];
  const a = sketch([p(0.48 + hash(seed, 3) * 0.05), [x, y], p(-0.5 + hash(seed, 4) * 0.05)], seed + 3, 0.5, 5);
  strokes(ctx, a, { ...o, width: w, dash: null, seed });
}
// A loose loop whose ends miss each other slightly. Extra options: fill, from and to (radians) for an arc.
export function pencilCircle(ctx, x, y, r, o = {}) {
  if (!(r > 0.5)) return;
  const seed = seedOf(o.seed === undefined ? 1 : o.seed), amp = o.wobble === undefined ? 1.2 : o.wobble;
  const arc = o.from !== undefined, start = arc ? o.from : hash(seed, 11) * Math.PI, sweep = arc ? o.to - o.from : Math.PI * 2 + 0.22;
  const n = Math.max(8, Math.min(46, Math.round(Math.abs(sweep) * (3 + Math.sqrt(r))))), p1 = hash(seed, 12) * 3, p2 = hash(seed, 13) * 3;
  const loose = arc ? 0 : Math.min(1, r / 14), a = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, th = start + sweep * t;
    const k = 1 + loose * (0.035 * Math.sin(2 * th + p1) + 0.02 * Math.sin(3 * th + p2) + (t - 0.5) * 0.05);
    const rr = r * k + wobbleAt(seed + 5, t * 9) * amp;
    a.push(x + Math.cos(th) * rr, y + Math.sin(th) * rr);
  }
  if (o.fill) {
    const base = ctx.globalAlpha;
    ctx.save(); ctx.globalAlpha = base * (o.fillAlpha === undefined ? 0.1 : o.fillAlpha) * (o.alpha === undefined ? 1 : o.alpha);
    ctx.fillStyle = o.fill === true ? o.color || RED_PENCIL : o.fill; trace(ctx, a); ctx.fill(); ctx.restore();
  }
  strokes(ctx, a, { ...o, width: o.width || 2, seed });
}
// Handwritten note. Options: size, align, baseline, rot (radians, default a slight tilt from the seed).
export function pencilText(ctx, text, x, y, o = {}) {
  const seed = seedOf(o.seed === undefined ? 1 : o.seed), size = o.size || 13, base = ctx.globalAlpha;
  ctx.save();
  ctx.translate(x, y); ctx.rotate(o.rot === undefined ? hash(seed, 21) * 0.045 : o.rot);
  ctx.globalAlpha = base * (o.alpha === undefined ? 1 : o.alpha);
  ctx.font = `${o.weight ? o.weight + ' ' : ''}${size}px ${o.font || HAND_FONT}`;
  ctx.textAlign = o.align || 'left'; ctx.textBaseline = o.baseline || 'middle';
  if (o.halo) { ctx.strokeStyle = o.halo; ctx.lineWidth = Math.max(2.5, size * 0.24); ctx.lineJoin = 'round'; ctx.strokeText(text, 0, 0); }
  ctx.fillStyle = o.color || RED_PENCIL; ctx.fillText(text, 0, 0);
  ctx.restore();
}
