// What our squads are doing, drawn on the ground: the way they go, what they aim at and which way they look. Every order has a colour of its own (ORDER_COLORS)
// and a line of its own, so the colour is never the only sign: move is a plain line, fast has small arrow heads along it, sneak is short dashes, fire ends in an
// aiming mark and smoke in a cloud. A defence looks along a whole arc, an ambush along a broken one, and a squad that only holds along a thin pale one.
// The chosen squads are thick and clear, the one under the mouse comes up halfway, and everybody else is thin and faded. The order in hand is the clearest of all.
import { TAU, clamp, dist, lerp, angleDiff } from '../core/math.js';
import { ORDER_COLORS } from '../data/units.js';
import { RED_PENCIL } from './pencil.js';

const EDGE = '#10130c', LIGHT = '#f1eee2', CAPS = '"DIN Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif';
const RESTS = new Set(['defend', 'ambush']), SHOOTS = new Set(['fire', 'smoke']), GONE = new Set(['hold', 'retreat']);
// w: the line, arc: the band of an arc, long: half its length, all in px. a: how clear.
export const LEVEL = {
  rest: { w: 1.9, arc: 3.2, long: 21, a: 0.5 }, asked: { w: 2, arc: 3.4, long: 23, a: 0.65 },       // everybody else, while it runs and while you plan
  over: { w: 3.4, arc: 4.6, long: 40, a: 0.85 }, chosen: { w: 5, arc: 6.4, long: 58, a: 1 }, back: { w: 3, arc: 4.6, long: 46, a: 0.6 },   // back: chosen, while a new order is in hand
  hand: { w: 5.6, arc: 7, long: 60, a: 1 }, many: { w: 3.6, arc: 7, long: 60, a: 0.95 }, offer: { w: 2.6, arc: 5, long: 46, a: 0.62 },   // the order in hand, for one squad and for a crowd, and what the right button would do
};
const color = type => ORDER_COLORS[type] || ORDER_COLORS.hold, FEW = 3;

// The way as one list of numbers with round corners, from `skip` px behind its start: nobody needs a line across his own men.
export function wayOf(pts, skip = 0, r = 10) {
  const p = [pts[0]]; for (const q of pts) if (Math.hypot(q[0] - p[p.length - 1][0], q[1] - p[p.length - 1][1]) > 2.5) p.push(q); const end = pts[pts.length - 1], out = [];
  if (p.length < 2) return [...pts[0], ...end]; p[p.length - 1] = end; out.push(...p[0]);
  for (let i = 1; i < p.length - 1; i++) {
    const [x, y] = p[i], [ax, ay] = p[i - 1], [bx, by] = p[i + 1], la = Math.hypot(ax - x, ay - y) || 1, lb = Math.hypot(bx - x, by - y) || 1, u = Math.min(r, la / 2) / la, v = Math.min(r, lb / 2) / lb, x0 = x + (ax - x) * u, y0 = y + (ay - y) * u, x1 = x + (bx - x) * v, y1 = y + (by - y) * v;
    out.push(x0, y0, (x0 + 2 * x + x1) / 4, (y0 + 2 * y + y1) / 4, x1, y1);
  }
  out.push(...end); let left = Math.min(skip, lengthOf(out) - 4);
  while (left > 0 && out.length > 4) { const d = Math.hypot(out[2] - out[0], out[3] - out[1]); if (d > left) break; left -= d; out.splice(0, 2); }
  if (left > 0) { const d = Math.hypot(out[2] - out[0], out[3] - out[1]) || 1, k = Math.min(1, left / d); out[0] += (out[2] - out[0]) * k; out[1] += (out[3] - out[1]) * k; }
  return out;
}
const lengthOf = a => { let n = 0; for (let i = 2; i < a.length; i += 2) n += Math.hypot(a[i] - a[i - 2], a[i + 1] - a[i - 1]); return n; };
// Places along it, counted from its end so they lie still on the ground while the squad walks: calls fn(x, y, angle) at `first`, `first + step` and so on.
function along(a, first, step, fn) {
  let next = first, gone = 0;
  for (let i = a.length - 2; i >= 2; i -= 2) { const x = a[i], y = a[i + 1], px = a[i - 2], py = a[i - 1], d = Math.hypot(x - px, y - py); if (d < 0.01) continue; while (next <= gone + d) { const k = (next - gone) / d; if (fn(lerp(x, px, k), lerp(y, py, k), Math.atan2(y - py, x - px)) === false) return; next += step; } gone += d; }
}

export class Routes {
  constructor(view) { this.view = view; this.faces = new Map(); }
  dispose() { this.faces.clear(); }

  // ---------- strokes ----------
  // A dark edge first and the colour on it, so it holds on wheat, on snow and at night.
  line(ctx, a, col, w, al, dash = null) {
    const v = this.view, e = w > 3 ? 1.3 : 0.9; ctx.lineJoin = 'round'; ctx.lineCap = dash ? 'butt' : 'round'; ctx.beginPath(); ctx.moveTo(a[0], a[1]); for (let i = 2; i < a.length; i += 2) ctx.lineTo(a[i], a[i + 1]);
    if (dash) ctx.lineDashOffset = -lengthOf(a) % (dash[0] + dash[1]) + e;
    if (dash) ctx.setLineDash([dash[0] + 2 * e, dash[1] - 2 * e]); ctx.globalAlpha = v.base * al * (e < 1 ? 0.45 : 0.62); ctx.strokeStyle = EDGE; ctx.lineWidth = w + 2 * e; ctx.stroke();
    if (dash) { ctx.lineDashOffset -= e; ctx.setLineDash(dash); } ctx.globalAlpha = v.base * al; ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke(); if (dash) { ctx.setLineDash([]); ctx.lineDashOffset = 0; }
  }
  // The path that was just made, as a solid shape with the same edge.
  solid(ctx, col, al, e = 1.3) { const v = this.view; ctx.lineJoin = 'round'; ctx.globalAlpha = v.base * al * (e < 1 ? 0.45 : 0.62); ctx.strokeStyle = EDGE; ctx.lineWidth = 2 * e; ctx.stroke(); ctx.globalAlpha = v.base * al; ctx.fillStyle = col; ctx.fill(); }
  head(ctx, x, y, a, s) { const c = Math.cos(a), n = Math.sin(a); ctx.moveTo(x + c * s, y + n * s); ctx.lineTo(x - c * s * 0.7 - n * s * 0.8, y - n * s * 0.7 + c * s * 0.8); ctx.lineTo(x - c * s * 0.7 + n * s * 0.8, y - n * s * 0.7 - c * s * 0.8); ctx.closePath(); }
  // One leg in the way of its order. more: another leg follows, so it ends in a dot and not in an arrow.
  way(ctx, a, type, L, more = false) {
    const v = this.view, col = color(type), n = a.length, x = a[n - 2], y = a[n - 1], big = L.w > 3; this.line(ctx, a, col, L.w, L.a, type === 'sneak' ? [L.w * 1.5 + 2, L.w * 1.2 + 4] : null);
    if (type === 'fast') { ctx.beginPath(); let k = 0; along(a, big ? 34 : 30, big ? 38 : 46, (px, py, t) => { if (px > -20 && py > -20 && px < v.w + 20 && py < v.h + 20) this.head(ctx, px, py, t, L.w * 0.9 + 2.4); return ++k < 60; }); this.solid(ctx, col, L.a, big ? 1.3 : 0.9); }
    if (RESTS.has(type)) return; ctx.beginPath(); if (more) { ctx.moveTo(x + L.w, y); ctx.arc(x, y, L.w, 0, TAU); } else { let i = n - 4; while (i > 0 && Math.hypot(x - a[i], y - a[i + 1]) < 7) i -= 2; this.head(ctx, x, y, Math.atan2(y - a[i + 1], x - a[i]), L.w * 1.15 + 3.2); } this.solid(ctx, col, L.a, big ? 1.3 : 0.9);
  }
  // Something they throw or shoot: a thinner line that stops at its mark. Squads nobody asked about show only where it begins, or a mortar would cross the whole field.
  shot(ctx, x0, y0, x1, y1, type, L, skip = 0) {
    const d = Math.hypot(x1 - x0, y1 - y0), r = this.markSize(L), a = (skip + 2) / (d || 1), b = Math.min(1 - (r + 5) / (d || 1), L.w > 2.2 ? 1 : a + 30 / (d || 1)); if (b > a) this.line(ctx, [lerp(x0, x1, a), lerp(y0, y1, a), lerp(x0, x1, b), lerp(y0, y1, b)], color(type), Math.max(1.4, L.w * 0.6), L.a * 0.9); this[type === 'fire' ? 'aim' : 'cloud'](ctx, x1, y1, L);
  }
  markSize(L) { return L.w > 3 ? 8 : 5.5; }
  aim(ctx, x, y, L) {
    const v = this.view, r = this.markSize(L), w = L.w > 3 ? 2.2 : 1.5; ctx.lineCap = 'butt'; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); for (const [c, s] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) { ctx.moveTo(x + c * r * 0.45, y + s * r * 0.45); ctx.lineTo(x + c * r * 1.55, y + s * r * 1.55); }
    for (const [col, k, al] of [[EDGE, w + 2.2, 0.62], [color('fire'), w, 1]]) { ctx.globalAlpha = v.base * L.a * al; ctx.strokeStyle = col; ctx.lineWidth = k; ctx.stroke(); }
  }
  cloud(ctx, x, y, L) { const r = this.markSize(L) * 0.72; ctx.beginPath(); for (const [i, j, k] of [[-1.15, 0.35, 0.95], [0, -0.35, 1.25], [1.2, 0.3, 1]]) { ctx.moveTo(x + (i + k) * r, y + j * r); ctx.arc(x + i * r, y + j * r, k * r, 0, TAU); } this.solid(ctx, color('smoke'), L.a); }
  // Which way they look: a piece of a circle, thick in the middle and with ends that run out, and a small arrow outward. R: how far from (x, y).
  arc(ctx, x, y, R, face, type, L) {
    const half = clamp(L.long / R, 0.25, 0.95), w = type === 'hold' ? L.arc * 0.5 : L.arc, cuts = type === 'ambush' ? 5 : 1, gap = cuts > 1 ? 0.3 : 0, e = L.w > 3 ? 1.3 : 0.9, n = cuts > 1 ? 4 : 16;
    const at = (u, side) => { const r = R + side * w / 2 * Math.max(0.2, Math.pow(Math.max(0, 1 - u * u), 0.38)), k = face + u * half; return [x + Math.cos(k) * r, y + Math.sin(k) * r]; }; ctx.beginPath();
    for (let c = 0; c < cuts; c++) { const u0 = -1 + 2 * (c + gap / 2) / cuts, u1 = -1 + 2 * (c + 1 - gap / 2) / cuts; for (let i = 0; i <= n; i++) ctx[i ? 'lineTo' : 'moveTo'](...at(lerp(u0, u1, i / n), 1)); for (let i = n; i >= 0; i--) ctx.lineTo(...at(lerp(u0, u1, i / n), -1)); ctx.closePath(); }
    if (L.w > 2.2) { const c = Math.cos(face), s = Math.sin(face), r = R + w / 2 - 0.4, b = L.arc * 0.9, h = L.arc * 0.95; ctx.moveTo(x + c * (r + h), y + s * (r + h)); ctx.lineTo(x + c * r - s * b, y + s * r + c * b); ctx.lineTo(x + c * r + s * b, y + s * r - c * b); ctx.closePath(); } this.solid(ctx, color(type), L.a, e);
  }

  // ---------- every squad ----------
  draw(ctx, view) {
    const v = this.view, b = v.battle, chosen = view.selected || new Set(), planning = b.phase === 'deploy' || view.planning, held = !!(view.armed || view.aim), rows = [[], [], []]; if (v.xf.scale < 0.9 && !chosen.size && !view.hoverSquad) return;
    for (const q of b.squads || []) if (q.side === 'blue' && q.active !== false) { const k = chosen.has(q.id) ? 2 : view.hoverSquad === q.id ? 1 : 0; if (k || v.xf.scale >= 0.9) rows[k].push(q); }
    const rest = planning ? LEVEL.asked : LEVEL.rest, levels = [v.brief ? { ...rest, w: rest.w * 0.85, arc: 2.6 } : rest, LEVEL.over, held ? LEVEL.back : LEVEL.chosen];
    ctx.save(); rows.forEach((list, k) => { for (const q of list) this.squad(ctx, q, levels[k], k > 0); }); ctx.restore();
  }
  squad(ctx, q, L, asked) {
    const legs = [q.order, ...(q.queue || [])].filter(Boolean); let from = { x: q.x, y: q.y }, first = true;
    legs.forEach((o, i) => {
      const goes = !(o.done || GONE.has(o.type)), still = !goes || (RESTS.has(o.type) && first && !!q.settled);   // a squad that defends is never done, only settled
      if (still) { if (first && !SHOOTS.has(o.type) && o.type !== 'retreat' && (goes || (asked && legs.length < 2))) this.watch(ctx, q, goes ? o.type : 'hold', L); }
      else this.leg(ctx, q, o, from, L, first, legs.slice(i + 1).some(n => !SHOOTS.has(n.type)));
      if (goes && !SHOOTS.has(o.type)) from = o; first = false;
    });
  }
  // A squad in place: the arc lies just outside its men, on the side they look at, so nobody has to ask whose it is.
  watch(ctx, q, type, L) {
    const v = this.view, X = v.X(q.x), Y = v.Y(q.y), r = v.symbols > 0.5 ? { x: X, y: Y, x0: X - 14, x1: X + 14, y0: Y - 10, y1: Y + 10 } : v.box(q), a = this.faceOf(q, q.facing || 0, true, true), c = Math.cos(a), s = Math.sin(a);
    const d = Math.min(1.12 / Math.hypot(c / (r.x1 - r.x0) * 2, s / (r.y1 - r.y0) * 2), 48 + 3.2 * v.xf.scale) + 9, R = Math.min(d, 90), out = d - R + L.arc / 2 - 1.6, x = r.x + c * out, y = r.y + s * out; this.arc(ctx, x, y, R, a, type, L);
    if (type !== 'hold') { const hx = Math.abs(s) * 24 + 8, hy = Math.abs(c) * 24 + 8; v.placed.push([r.x + c * d - hx, r.y + s * d - hy, 2 * hx, 2 * hy]); }   // the plates leave it free, chosen or not, so none of them jumps when it is clicked
  }
  leg(ctx, q, o, from, L, first, more) {
    const v = this.view, x0 = v.X(from.x), y0 = v.Y(from.y), skip = first ? v.man * 0.8 : 0; let x = v.X(o.x), y = v.Y(o.y), a = null, ang = Math.atan2(y - y0, x - x0);
    if (SHOOTS.has(o.type)) { const c = o.type === 'fire' && o.contactId && (v.contactsNow || []).find(k => k.id === o.contactId); if (c) { x = v.X(c.x); y = v.Y(c.y); ang = Math.atan2(y - y0, x - x0); } this.shot(ctx, x0, y0, x, y, o.type, L, skip); }
    else {
      if (dist(x, y, x0, y0) > 12) { a = wayOf([[x0, y0], ...(o.path && o.path.length ? o.path.map(p => [v.X(p.x), v.Y(p.y)]) : [[x, y]])], skip); this.way(ctx, a, o.type, L, more); x = a[a.length - 2]; y = a[a.length - 1]; }
      if (RESTS.has(o.type)) this.arc(ctx, x, y, this.reach * (L.w > 3 ? 1 : 0.6), this.faceOf(q, o.facing ?? ang, false, first), o.type, L);
    }
    if (o.goCode && (q.waiting || !first)) this.code(ctx, x0 + Math.cos(ang) * 30, y0 + Math.sin(ang) * 30, o, L);
  }
  get reach() { return clamp(6 * this.view.xf.scale, 26, 60); }   // how far the arc lies from a spot where nobody stands yet
  code(ctx, x, y, o, L) { // they wait for this letter
    const v = this.view, al = v.base * Math.max(0.75, L.a); ctx.globalAlpha = al * 0.85; ctx.fillStyle = EDGE; ctx.beginPath(); ctx.arc(x, y, 9.5, 0, TAU); ctx.fill(); ctx.globalAlpha = al; ctx.strokeStyle = color(o.type); ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = LIGHT; ctx.font = `700 13px ${CAPS}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(o.goCode, x, y + 0.8);
  }
  // Which way the arc of a defending squad points: where the order says while they are on their way, and then where they really look, which is also what the
  // panel says. It turns there smoothly.
  faceOf(q, to, still, first) {
    if (!first) return to; const v = this.view; let f = this.faces.get(q.id); if (!f || !still || v.time - f.at > 0.5) this.faces.set(q.id, f = { a: to, at: 0 });
    f.a += angleDiff(f.a, to) * (1 - Math.exp(-v.dt * 5)); f.at = v.time; return f.a;
  }

  // ---------- the order in hand ----------
  // What a click would do now: the armed order, or without one what the right button would (view.cue). x, y: where the mouse is on the field.
  hand(ctx, view, x, y) {
    const v = this.view, b = v.battle, { aim, mouse } = view, cue = view.armed || aim ? null : view.cue, type = aim ? aim.order : view.armed || (cue && cue.kind); if (!type || !(aim || b.map.inside(x, y))) return;
    const team = [...(view.selected || [])].map(id => b.squad(id)).filter(q => q && q.active !== false), mark = cue && cue.contactId ? v.marks.get(cue.contactId) : null, L = cue ? LEVEL.offer : team.length > FEW ? LEVEL.many : LEVEL.hand; if (!team.length) return; ctx.save();
    const mid = { id: 'all', x: team.reduce((n, q) => n + q.x, 0) / team.length, y: team.reduce((n, q) => n + q.y, 0) / team.length }, tx = aim ? v.X(aim.x) : mouse.sx, ty = aim ? v.Y(aim.y) : mouse.sy;
    if (type === 'fire') { const at = mark || cue || { x, y }; for (const q of team) this.sight(ctx, q, at.x, at.y, mark ? null : [tx, ty], team.length === 1, L); ctx.restore(); return; }
    // Many squads going to one place are one arrow, as long as nothing has been ordered yet.
    for (const q of cue && team.length > FEW ? [mid] : team) { const x0 = v.X(q.x), y0 = v.Y(q.y), d = Math.hypot(tx - x0, ty - y0); if (d < 24) continue; const skip = Math.min(q === mid ? 0 : v.man * 0.8, d / 2); if (type === 'smoke') this.shot(ctx, x0, y0, tx, ty, type, L, skip); else this.way(ctx, wayOf([[x0, y0], [tx, ty]], skip), type, L); }
    if (RESTS.has(type)) this.arc(ctx, tx, ty, this.reach, this.face = aim ? aim.facing : Math.atan2(ty - v.Y(mid.y), tx - v.X(mid.x)), type, L); ctx.restore();
  }
  // From the man with the best line to the spot: orange as far as a bullet gets, then a bar across it and red dashes for the rest. mouse: where the note goes.
  sight(ctx, q, x, y, mouse, note, L) {
    const v = this.view, l = v.sight(q, x, y); if (!l) return; const m = v.motion.get(l.id) || q, x0 = v.X(m.x), y0 = v.Y(m.y), x1 = v.X(x), y1 = v.Y(y), free = l.reach >= 1, w = Math.max(1.6, L.w * 0.6), d = dist(q.x, q.y, x, y), range = v.reachOf(q);
    if (free) this.shot(ctx, x0, y0, x1, y1, 'fire', { ...L, w: w * 2 });
    else {
      const sx = lerp(x0, x1, l.reach), sy = lerp(y0, y1, l.reach), a = Math.atan2(y1 - y0, x1 - x0), c = Math.cos(a) * 8, s = Math.sin(a) * 8; this.line(ctx, [sx, sy, x1, y1], RED_PENCIL, 2, L.a * 0.9, [5, 7]);
      if (l.reach > 0.02) this.line(ctx, [x0, y0, sx, sy], color('fire'), w, L.a); this.line(ctx, [sx - s, sy + c, sx + s, sy - c], RED_PENCIL, 3, L.a);
    }
    if (note) v.mouseNote(ctx, free ? `${Math.round(d)} m${range && d > range * 1.15 ? ', out of range' : l.blind ? ', hidden from view' : ''}` : 'no clear shot from here', ...(mouse || [x1, y1]), free ? '#ffd9b8' : '#f0a08e');
  }
}
