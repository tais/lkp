// Our own people on the field, found at a glance. Everybody has a thin pale line round his real shape, a chosen squad a clear yellow one round every man
// and its vehicle, and every squad a plate in the colour of its task force with an arrow that points at it. The enemy keeps his red line, see foes.js.
import { clamp, smooth, dist } from '../core/math.js';
import { SELECTED } from '../core/constants.js';
import { T } from '../data/tiles.js';
import { strokeSymbol, strikeOut, symbolFor, poseOf, gunOf } from './sprites.js';
import { BLUE_PENCIL, makeCanvas } from './pencil.js';
import { loadsOf } from './supplies.js';
import { EdgeBank } from './rims.js';

export const CALM = '#d2f1ff', OVER = '#ffffff', SOFT = '#0d1922';   // the line of everybody, of the squad under the mouse, and the hair of dark outside both
const CAPS = '"DIN Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif', TEXT = '"Avenir Next", "Segoe UI", system-ui, sans-serif';
const DARK = '#14160f', WHITE = '#ffffff', OUT = new Set(['dead', 'gone', 'surrendered', 'destroyed', 'abandoned']);
const H = 18, TIP = 6, CELL = 22, ROW = 6, SIGNS = 3;        // px: a plate, its arrow, a number in a long row. Squads on one plate at most, and how many of them still have room for their sign
export const MARK = { dry: '#e0a030', pinned: '#e0a030', shaken: '#e0a030', refusing: '#d8452e', broken: '#d8452e', waiting: BLUE_PENCIL, reloading: '#a3a694' };   // what is wrong with a squad
const BACK = 2, LOW = 0.25;                                // seconds before a plate goes back above its squad, and how much of their ammunition is little: then they say so on the radio as well
// What stands on a plate: the number in the name of the squad. That is how the list of squads has it as well.
const tagOf = q => (/(\d+)$/.exec(q.name || '') || [])[1] || String(q.number || ''), wide = q => 24 + 8 * tagOf(q).length;
const inOrder = (p, q) => (p.groupId === q.groupId ? tagOf(p) - tagOf(q) || p.number - q.number : (p.number || 0) - (q.number || 0));
const trouble = key => (MARK[key] && key !== 'reloading' ? key : null), runsDry = q => !q.stores && !(q.filling > 0) && q.ammo !== undefined && q.ammo < LOW;

export class Ours {
  constructor(view) { this.view = view; this.banks = null; this.packs = new Map(); this.stack = []; this.away = new Map(); this.middle = new Map(); this.faces = new Map(); this.signs = new Map(); }
  dispose() { this.faces.clear(); for (const k of this.banks || []) k.dispose(); this.banks = null; this.packs.clear(); this.stack = []; }

  // ---------- lines ----------
  // Under trees and in smoke people are drawn faintly, and so is their line.
  covered(m) {
    const { map } = this.view.battle, { known } = this.view.terrain, w = map.w, x = m.x | 0, y = m.y | 0; if (map.inside(x, y) && map.smoke[y * w + x] > 0.18) return true;
    if (known) for (let j = Math.max(0, y - 2); j <= y + 2 && j < map.h; j++) for (let i = Math.max(0, x - 2); i <= x + 2 && i < w; i++) if (known[j * w + i] === T.TREE) return true;
    return false;
  }
  // After the men, the trees, the roofs and the smoke, and at night after the dark, so one coat is enough. Chosen ones come last and lie on top.
  lines(ctx, view) {
    const v = this.view, see = 1 - v.symbols; if (see < 0.02) return; const { light } = v.terrain;
    this.banks ||= [new EdgeBank(light, CALM, 1.2, SOFT), new EdgeBank(light, OVER, 1.6, SOFT), new EdgeBank(light, SELECTED, 1.8, DARK)]; for (const k of this.banks) { k.dpr = v.dpr; k.begin(); }
    const chosen = (view && view.selected) || new Set(), over = view && view.hoverSquad, rank = id => (chosen.has(id) ? 2 : id === over ? 1 : 0), calm = 0.95 - 0.35 * v.sky.night, list = [[], [], []];
    for (const { s, m } of v.men) if (s.side === 'blue' && !OUT.has(s.state)) list[rank(s.squadId)].push([s, m]);
    for (const { c, m } of v.cars) if (c.side === 'blue' && !OUT.has(c.state)) list[rank(c.squadId)].push([c, m, true]);
    list.forEach((all, n) => { for (const [e, m, car] of all) {
      const hidden = car ? v.battle.map.inside(m.x, m.y) && v.battle.map.smoke[v.battle.map.idx(m.x, m.y)] > 0.18 : this.covered(m); ctx.globalAlpha = v.base * see * m.alpha * (n ? 1 : calm) * (e.state === 'down' ? 0.4 : 1) * (hidden ? (n ? 0.85 : 0.6) : 1);
      if (car) this.banks[n].vehicle(ctx, v.X(m.x), v.Y(m.y), m.a, m.e, v.car, v.dpr, 'blue', e.type, 'ok'); else this.banks[n].soldier(ctx, v.X(m.x), v.Y(m.y), m.a, v.figure, v.dpr, 'blue', gunOf(e), poseOf(e, m.gait, m.speed, v.nowTime || 0));
    } });
    ctx.globalAlpha = v.base;
  }

  // ---------- plates ----------
  // Where our own people are on the screen, man by man: between the men of a squad that is spread out there is room.
  rooms() {
    const v = this.view, out = [], r = v.man * 0.75; for (const { s, m } of v.men) if (s.side === 'blue' && !OUT.has(s.state)) out.push([v.X(m.x) - r, v.Y(m.y) - r, 2 * r, 2 * r]);
    for (const { c, m } of v.cars) if (c.side === 'blue') { const l = v.car * 3.4, w = v.car * 1.6, a = Math.abs(Math.cos(m.a)), b = Math.abs(Math.sin(m.a)), x = l * a + w * b, y = l * b + w * a; out.push([v.X(m.x) - x, v.Y(m.y) - y, 2 * x, 2 * y]); }
    return out;
  }
  labels(ctx, view) {
    const v = this.view, b = v.battle, s = v.xf.scale, chosen = view.selected || new Set(), near = s >= 1.9 * v.far, list = [];
    for (const q of b.squads || []) {
      if (q.side !== 'blue' || q.active === false || !v.onScreen(q.x, q.y, 12)) continue; const x = v.X(q.x), y = v.Y(q.y), sel = chosen.has(q.id), hover = view.hoverSquad === q.id, key = q.status && q.status.key;
      if (v.symbols > 0.02) v.unitSymbol(ctx, q, x, y, sel, hover, v.symbols);
      if (!near) { v.hits.push({ kind: 'squad', id: q.id, x: x - 14, y: y - 10, w: 28, h: 20 }); if (trouble(key)) v.stateMark(ctx, key, x + 18, y - 7, q); else if (view.hid?.has(q.id)) this.eye(ctx, x + 12, y - 12, 16, 9); if (!hover && !(sel && chosen.size === 1)) continue; }
      const men = (q.soldierIds || []).map(id => b.soldier(id)).filter(Boolean), loads = loadsOf(q);
      list.push({ q, sel, hover, all: loads !== null ? 6 : men.length, up: loads !== null ? loads : men.filter(m => !['dead', 'down', 'gone'].includes(m.state)).length, loads: loads !== null, mark: trouble(key) || (runsDry(q) ? 'dry' : null),
        r: near ? this.spot(q, men) : { x0: x - 12, y0: y - 10, x1: x + 12, y1: y + 10, x, y }, full: hover || (sel && chosen.size === 1), hid: view.hid?.has(q.id) });
    }
    this.plates(ctx, list);
  }
  // What a plate hangs over: the squad as a whole, or when it is spread out the man in the middle, because over the middle itself there may be nobody.
  // He stays the one until another is clearly closer to it.
  spot(q, men) {
    const v = this.view, r = v.box(q), size = r.x1 - r.x0 + r.y1 - r.y0, old = this.middle.get(q.id); if (q.vehicleId || size < (old ? 110 : 170)) { this.middle.delete(q.id); return r; }
    let best = null, bd = Infinity; for (const s of men) { const m = v.motion.get(s.id); if (!m || s.crew || s.state === 'down' || OUT.has(s.state)) continue; const x = v.X(m.x), y = v.Y(m.y), d = Math.hypot(x - r.x, y - r.y) - (s.id === old ? 60 : 0); if (d < bd) { bd = d; best = { id: s.id, x, y }; } }
    if (!best) return r; this.middle.set(q.id, best.id); const k = v.man * 0.75, { x, y } = best; return { x0: x - k, y0: y - k, x1: x + k, y1: y + k, x, y };
  }
  // In the replay the same, with everybody as he was at that moment.
  replay(ctx, sample) {
    const v = this.view, b = v.battle, by = new Map(), list = []; for (const [all, half] of [[sample.soldiers, v.man * 0.75], [sample.vehicles, v.car * 3.5]]) for (const e of all || []) {
      if (e.side !== 'blue' || e.crew || !e.squadId || e.state === 'gone') continue; let g = by.get(e.squadId); if (!g) by.set(e.squadId, g = { all: 0, up: 0, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }); g.all++; if (OUT.has(e.state) || e.state === 'down') continue;
      const x = v.X(e.x), y = v.Y(e.y); g.up++; g.x0 = Math.min(g.x0, x - half); g.y0 = Math.min(g.y0, y - half); g.x1 = Math.max(g.x1, x + half); g.y1 = Math.max(g.y1, y + half);
    }
    for (const [id, g] of by) {
      const own = g.up && b.squad ? b.squad(id) : null, x = g.x = (g.x0 + g.x1) / 2, y = g.y = (g.y0 + g.y1) / 2; if (!own || x < -40 || y < -40 || x > v.w + 40 || y > v.h + 40) continue; const q = { id, name: own.name, number: own.number, type: own.type, groupId: own.groupId };
      if (v.symbols > 0.02) v.unitSymbol(ctx, q, x, y, false, false, v.symbols); if (v.xf.scale >= 2.2 * v.far) list.push({ q, r: g, up: g.up, all: g.all, sel: false, hover: false, mark: null, full: false });   // a large field on a small screen still shows men, so it shows who they are
    }
    v.placed.push(...this.rooms()); if (v.crowd) this.plates(ctx, list); else this.names(ctx, list); ctx.globalAlpha = v.base;
  }
  // Nobody points at anything in a replay, so there up to ten squads say their names at once.
  names(ctx, list) {
    const v = this.view, k = this.k = this.size, h = H * k, gap = (TIP + 2) * k; ctx.save(); ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const o of list) { const { r } = o, w = this.long(ctx, o), W = w * k, y = r.y0 - gap - h / 2, side = (r.x1 - r.x0) / 2 + W / 2 + gap, [cx, cy] = v.glide('r' + o.q.id, ...v.fit(r.x, y, W, h, [[0, 0], [0, r.y1 + gap + h / 2 - y], [side, r.y - y], [-side, r.y - y], [0, -h - 3]], 'r' + o.q.id)); this.plate(ctx, o, Math.round(cx - W / 2), Math.round(cy - h / 2), w, { sign: true, one: true, name: o.q.name.toUpperCase() }); }
    ctx.restore();
  }
  get size() { return 1 - Math.round(18 * smooth(13, 20, this.view.xf.scale)) / 100; }   // close by the men are easy to see, so the plates are smaller
  long(ctx, o) { ctx.font = `600 13px ${CAPS}`; return ctx.measureText(o.q.name.toUpperCase()).width + 30 + Math.min(o.all, 8) * 4; }
  // Squads whose plates would lie on each other share one, side by side, and each keeps an arrow of its own. Who shares a plate stays on it until they are well apart.
  // list: [{ q, r (box on the screen), sel, hover, up, all, mark, full }].
  plates(ctx, list) {
    const v = this.view, k = this.k = this.size, h = H * k, gap = (TIP + 2) * k, top = v.covers.reduce((n, [, y, w, u]) => (y <= 0 && w > v.w * 0.9 ? Math.max(n, y + u) : n), 0);   // top: under the bar along the top nobody reads a plate
    const at = c => { c.cell = c.of.length > SIGNS ? () => CELL * k : o => wide(o.q) * k; c.w = c.of.reduce((n, o) => n + c.cell(o), 0); c.x = c.sx / c.of.length; c.y = (c.sy / c.of.length + c.y0) / 2 - gap - h / 2; if (c.y1 > top) c.y = Math.max(c.y, top + h / 2 + 3); };
    const packs = [...list].sort((p, q) => (p.q.number || 0) - (q.q.number || 0)).map(o => { const { r } = o, c = { of: [o], sx: r.x, sy: r.y0, x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 }; at(c); return c; });
    const old = this.packs, close = (p, q) => { if (p.of.length + q.of.length > ROW) return false; const a = old.get(p.of[0].q.id), m = a !== undefined && a === old.get(q.of[0].q.id) ? 22 : -5; return Math.abs(p.x - q.x) < (p.w + q.w) / 2 + m && Math.abs(p.y - q.y) < h + gap / 2 + m; };
    for (let again = true; again;) { // the two that lie closest go first, so a plate gathers neighbours and not a chain across the field
      again = false; let best = Infinity, pi = -1, pj = -1; for (let i = 0; i < packs.length; i++) for (let j = i + 1; j < packs.length; j++) if (close(packs[i], packs[j])) { const d = dist(packs[i].x, packs[i].y, packs[j].x, packs[j].y); if (d < best) { best = d; pi = i; pj = j; } }
      if (pi >= 0) { const p = packs[pi], q = packs[pj]; p.x0 = Math.min(p.x0, q.x0); p.y0 = Math.min(p.y0, q.y0); p.x1 = Math.max(p.x1, q.x1); p.y1 = Math.max(p.y1, q.y1); p.of.push(...q.of); p.sx += q.sx; p.sy += q.sy; at(p); packs.splice(pj, 1); again = true; }
    }
    this.packs = new Map(); this.stack = packs; const cells = [];
    for (const c of packs) {
      const first = c.of.reduce((p, o) => ((o.q.number || 0) < (p.q.number || 0) ? o : p)).q.id, lead = new Map(); for (const { q } of c.of) { this.packs.set(q.id, first); lead.set(q.groupId, Math.min(lead.get(q.groupId) ?? Infinity, q.number || 0)); }
      c.of.sort((p, o) => lead.get(p.q.groupId) - lead.get(o.q.groupId) || inOrder(p.q, o.q)); c.ids = c.of.map(o => o.q); c.h = h;
      const { w } = c, under = c.y1 + gap + h / 2 - c.y, side = (c.x1 - c.x0) / 2 + w / 2 + gap, mid = (c.y0 + c.y1) / 2 - c.y, off = (c.x0 + c.x1) / 2 - c.x;
      const [cx, cy] = v.fit(c.x, c.y, w, h, [[0, 0], [0, -h - 3], [w * 0.55, 0], [-w * 0.55, 0], [off, under], [off + side, mid], [off - side, mid], [w * 0.55, -h - 3], [-w * 0.55, -h - 3], [0, -2 * h - 6], [off + w * 0.55, under], [off - w * 0.55, under], [off, under + h + 3], [0, -3 * h - 9]], 'p' + first, Infinity, 140);
      this.home(c, 'p' + first, w, h); let l = Math.round(cx - w / 2); const t = Math.round(cy - h / 2); for (const o of c.of) { const cw = c.cell(o), [mx, my] = v.glide(o.q.id, l + cw / 2, t + h / 2); cells.push({ o, l: mx - cw / 2, t: my - h / 2, w: cw, one: c.of.length < 2, sign: c.of.length <= SIGNS }); l += cw; }
    }
    ctx.save(); ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; cells.sort((p, q) => p.o.sel - q.o.sel || p.o.hover - q.o.hover);
    for (const c of cells) v.hits.push({ kind: 'squad', id: c.o.q.id, x: c.l, y: c.t, w: c.w, h }); for (const c of cells) if (!(c.o.full && c.one)) this.plate(ctx, c.o, c.l, c.t, c.w / k, c);
    for (const c of cells) if (c.o.full) this.named(ctx, c);
    ctx.restore();
  }
  // Above them is where a plate belongs. One that had to step aside goes back after a while, as soon as nothing is in the way there.
  home(c, key, w, h) {
    const v = this.view, mem = v.labels.get(key); if (!mem || !mem.i) { this.away.delete(key); return; } const l = c.x - w / 2 - 1, t = c.y - h / 2 - 1, r = l + w + 2, b = t + h + 2, own = v.placed.length - 1;
    if (l < 0 || t < 0 || r > v.w || b > v.h || v.placed.some(([x, y, p, q], i) => i !== own && x < r && x + p > l && y < b && y + q > t)) { this.away.delete(key); return; }
    const since = this.away.get(key); if (since === undefined) this.away.set(key, v.time); else if (v.time - since > BACK) { v.labels.delete(key); this.away.delete(key); }
  }
  // One squad on a plate: its sign, its number, and an arrow from the edge that looks at its men. Along the foot how much of it is left, once somebody is missing.
  // x, y: the corner on the screen. w: before it is scaled. name: instead of the number, with a stroke for every man.
  plate(ctx, o, x, y, w, { sign, one, name = null, arrow = true }) {
    const v = this.view, { q, r, sel, hover } = o, k = this.k, color = v.colorOf(q), dx = (r.x - x) / k - w / 2, dy = (r.y - y) / k - H / 2; ctx.save(); ctx.translate(x, y); ctx.scale(k, k);
    let tip = null; if (arrow) { const a = Math.max(1, Math.abs(dy)), e = Math.max(1, Math.abs(dx)), p = Math.sign(dy) || 1, z = Math.sign(dx) || 1;
      if (a * w > e * H) { const bx = clamp(w / 2 + dx / a * H / 2, 6, w - 6), by = p > 0 ? H : 0; tip = [bx - 5, by, bx + clamp(dx / a, -1, 1) * TIP, by + p * TIP, bx + 5, by]; } else { const bx = z > 0 ? w : 0, by = clamp(H / 2 + dy / e * w / 2, 5, H - 5); tip = [bx, by - 5, bx + z * TIP, by + clamp(dy / e, -1, 1) * TIP, bx, by + 5]; } }
    const body = () => { ctx.beginPath(); ctx.roundRect(0, 0, w, H, 2); }, point = () => { ctx.beginPath(); ctx.moveTo(tip[0], tip[1]); ctx.lineTo(tip[2], tip[3]); ctx.lineTo(tip[4], tip[5]); ctx.closePath(); };
    ctx.globalAlpha = v.base * (sel ? 1 : 0.85); for (const [c, wide] of sel ? [[DARK, 5.6], [SELECTED, 3.6]] : hover ? [[DARK, 4.4], [OVER, 2.4]] : [[DARK, 2.2]]) { ctx.strokeStyle = c; ctx.lineWidth = wide; body(); ctx.stroke(); if (tip) { point(); ctx.stroke(); } }
    ctx.globalAlpha = v.base; ctx.fillStyle = color; body(); ctx.fill(); if (tip) { point(); ctx.fill(); }
    if (name) this.write(ctx, q, name, w, true, v.base); else ctx.drawImage(this.face(q, w, sign), 0, 0, w, H);
    if (name) for (let i = 0, n = Math.min(o.all, 8); i < n; i++) { ctx.globalAlpha = v.base * (i < Math.ceil(o.up * n / (o.all || 1)) ? 1 : 0.35); ctx.fillStyle = i < Math.ceil(o.up * n / (o.all || 1)) ? (o.loads ? '#ffe9b0' : WHITE) : DARK; ctx.fillRect(w - 5 - (n - i) * 4, 4.5, 2.6, H - 9); }
    else if (o.up < o.all || (o.mark && !one)) { ctx.fillStyle = DARK; ctx.fillRect(1, H - 4, w - 2, 3); ctx.fillStyle = o.mark && !one ? MARK[o.mark] : WHITE; ctx.fillRect(1, H - 3.5, (w - 2) * (o.all ? o.up / o.all : 1), 2.2); }
    // What is wrong with them hangs on the side, so the plate stays where it is.
    if (o.mark && (one || name)) { ctx.globalAlpha = v.base * 0.9; ctx.fillStyle = DARK; ctx.beginPath(); ctx.roundRect(w + (sel || hover ? 2 : 1), 0, 16, H, 2); ctx.fill(); ctx.globalAlpha = v.base; const mx = w + 9; if (o.mark === 'dry') v.cartridge(ctx, mx, H / 2); else v.stateMark(ctx, o.mark, mx, H / 2, q); }
    else if (o.mark === 'dry') v.cartridge(ctx, w - 4, H / 2 - 1);
    if (o.hid && !o.mark) this.eye(ctx, ...this.room(q, x, y, w, sel || hover ? 2 : 1, one || name, tip && tip[3] < 0)); else this.signs.delete(q.id);
    ctx.globalAlpha = v.base; ctx.restore();
  }
  // They are hidden, and nothing is wrong: a crossed-out eye where trouble hangs, and on a shared plate, or where another plate or the name of a place is in the way, on its upper edge or
  // under it, first where its arrow is not. Never on the number, and it stays where it is until there is something in the way.
  room(q, x, y, w, gap, alone, up) {
    const v = this.view, k = this.k, all = { side: [w + gap, 0, 16, H], top: [w / 2 - 8, -gap - 8, 16, 9], foot: [w / 2 - 8, H + gap - 1, 16, 9] }, order = [...(alone ? ['side'] : []), ...(up ? ['foot', 'top'] : ['top', 'foot'])], was = v.pan && this.signs.get(q.id);
    const free = (at, m) => { const [a, b, p, h] = all[at], l = x + a * k - m, t = y + b * k - m, r = l + p * k + 2 * m, d = t + h * k + 2 * m; return !v.hits.some(o => o.id !== q.id && o.x < r && o.x + o.w > l && o.y < d && o.y + o.h > t) && !v.words.some(([e, f, g, u]) => e < r && e + g > l && f < d && f + u > t); };
    const at = order.find(s => free(s, !was || s === was ? 0 : 3)) || order.find(s => free(s, 0)) || order[order.length - 2]; this.signs.set(q.id, at); return all[at];
  }
  eye(ctx, x, y, w, h) { const v = this.view; ctx.globalAlpha = v.base * 0.8; ctx.fillStyle = DARK; ctx.beginPath(); ctx.roundRect(x, y, w, h, 2); ctx.fill(); ctx.globalAlpha = v.base * 0.92; v.posts.sign(ctx, 'hides', x + w / 2, y + h / 2, h > 9 ? 12 : 10); }
  // White on the colour, with a hair of dark behind it, because some of these colours are light.
  write(g, q, text, w, sign, base, font = `600 13px ${CAPS}`) {
    g.font = font; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.textAlign = sign ? 'left' : 'center'; const x = sign ? 21 : w / 2, y = H / 2 + 0.8;
    for (const [c, a, wide] of [[DARK, 0.5, 2.6], [WHITE, 1, 0]]) { g.globalAlpha = base * a; g.strokeStyle = c; g.lineWidth = wide || 1.3; if (sign) strokeSymbol(g, symbolFor(q.type), 11, H / 2, 5.8); if (wide) g.strokeText(text, x, y); else { g.fillStyle = c; g.fillText(text, x, y); } }
    g.globalAlpha = base; if (sign) strikeOut(g, q, 11, H / 2, 6);
  }
  // The sign and the number are written once and kept: letters are the slow part of a plate.
  face(q, w, sign) {
    const n = this.k * this.view.dpr, tag = tagOf(q), key = `${q.type}|${tag}|${sign}|${!!q.dismounted}|${n.toFixed(2)}`; let c = this.faces.get(key); if (c) return c; if (this.faces.size > 120) this.faces.clear();
    c = makeCanvas(Math.ceil(w * n), Math.ceil(H * n)); const g = c.getContext('2d'); g.scale(c.width / w, c.height / H); this.write(g, q, tag, w, sign, 1, `700 15px ${CAPS}`); this.faces.set(key, c); return c;
  }
  // The squad under the mouse, or the only one that is chosen: its name and a stroke for every man. A plate of its own just grows. On a shared plate the name stands beside it.
  named(ctx, c) {
    const v = this.view, { o, one } = c, { q } = o, { k } = this, h = H * k, name = q.name.toUpperCase(), st = q.status || { key: 'ready', text: '' }; const w = this.long(ctx, o), W = w * k, mx = c.l + W / 2, my = c.t + h / 2, d = h + 5;
    const [cx, cy] = v.fit(mx, my, W, h, one ? [[0, 0], [c.w - W, 0], [(c.w - W) / 2, 0]] : [[(c.w - W) / 2, -d], [(c.w - W) / 2, d + TIP], [0, -d], [c.w - W, -d]], 'n' + q.id), x = Math.round(cx - W / 2), y = Math.round(cy - h / 2);
    this.plate(ctx, o, x, y, w, { sign: true, one, name, arrow: one }); v.hits.push({ kind: 'squad', id: q.id, x, y, w: W, h }); if (!st.text || !(o.hover || o.mark || st.key === 'firing')) return;
    // the reason, always: the player should be angry at the machine gun, not at the game
    ctx.font = `500 12px ${TEXT}`; const dw = ctx.measureText(st.text).width + 14, dx = clamp(cx - dw / 2, 4, Math.max(4, v.w - dw - 4)), up = y - 22, dn = y + h + (cy < o.r.y ? TIP + 4 : 4);
    const lies = t => v.placed.reduce((n, [a, e, p, u]) => n + Math.max(0, Math.min(dx + dw, a + p) - Math.max(dx, a)) * Math.max(0, Math.min(t + 18, e + u) - Math.max(t, e)), 0), dy = up > 4 && lies(up) + (cy <= o.r.y ? 0 : 60) <= lies(dn) + (cy <= o.r.y ? 60 : 0) ? up : dn;
    ctx.globalAlpha = v.base * 0.9; ctx.fillStyle = '#262a23'; ctx.beginPath(); ctx.roundRect(dx, dy, dw, 18, 2); ctx.fill(); ctx.globalAlpha = v.base; ctx.fillStyle = o.mark ? { '#d8452e': '#f08a76', '#4d8fd6': '#a9cdf0' }[MARK[o.mark]] || '#efc274' : '#c9c9ba'; ctx.textAlign = 'left'; ctx.fillText(st.text, dx + 7, dy + 9.5); v.placed.push([dx, dy, dw, 18]); v.hits.push({ x: dx, y: dy, w: dw, h: 18 });
  }
}
