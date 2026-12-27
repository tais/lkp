// Before a click: where the men would stand, what that place does for them, and at the mouse an eye and a shield that sum it up, all out of foresight.js.
import { clamp, lerp, smooth, dist } from '../core/math.js';
import { foreseeing, firstNoticed, signsOf, STOPS } from '../tactical/foresight.js';
import { PLACES, PAIR } from '../ui/signs.js';
import { makeCanvas } from './pencil.js';

const LIGHT = '#f1eee2', DARK = '#10130c', CAPS = '"DIN Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif';
const SLOW = 110, FAST = 400; // px a second: a slower mouse looks for a place, a faster one only passes
const FEW = 3; // px a metre: from further up the places of a team would lie on each other, and it gets one mark
const STEP = 0.9, NEAR = 0.4; // metres to the next question, and metres that are still the same spot: no hand is quite still
const REST = 0.15, AGAIN = 0.5, STAY = 0.7, WORK = 4, SPEND = 1.5; // seconds: a mouse at rest, the same question again, how long marks stay after a click and fade. And squads worked out in one frame, fewer when they have taken this many ms
const W = 38, H = 31, BESIDE = [[17, 13], [-47, 13], [15, -42], [-49, -42], [17, 50], [-47, 50], [15, -79], [-49, -79]]; // px: the signs with the metres, and their corner from the mouse: the first that is free
const TURN = 0.18, SURE = 0.12, HOLD = 0.4, LATE = 1.5; // seconds: one colour goes over into the next, an answer has held, a colour stays at least, a better answer has held under a mouse at rest
const ONWARD = [0.5, 1.2]; // the same two while the mouse goes on: along a road every house and hedge has an answer of its own, and nobody reads them one by one
// By what the ground does: in ambush he is hidden on a bare road as well, and no mark would tell brush from road.
export const kindOf = p => (p.cover >= STOPS ? (p.hides ? 'both' : 'stops') : p.hides ? 'hides' : 'none');
const marksOf = answers => answers.flatMap(a => (a.places || []).map(p => ({ kind: kindOf(p), of: a.squad.id, x: p.x, y: p.y, tx: p.x, ty: p.y, a: 1 })));
// One mark for each team: what most of its men get, in their middle.
const teamsOf = list => [...new Set(list.filter(m => !m.gone).map(m => m.of))].map(id => { const all = list.filter(m => m.of === id && !m.gone), n = p => all.filter(m => m.kind === p.kind).length, mean = k => all.reduce((s, m) => s + m[k], 0) / all.length; return { ...all.reduce((p, m) => (n(m) > n(p) ? m : p)), x: mean('x'), y: mean('y') }; });
// Signs in layers on a grid of 24: how large, then each shape, its colour and the width of its line in px, none when it is filled.
const { SHIELD, EYE, PUPIL, SLASH, RING } = PLACES, shield = k => [k, [SHIELD, DARK, 2.6], [SHIELD, LIGHT]];
const LOOK = { none: [[1, [RING, DARK, 3.4], [RING, LIGHT, 1.5]]], stops: [shield(0.96)], both: [shield(1.1), [0.68, [EYE, DARK, 1.4], [PUPIL, DARK], [SLASH, DARK, 1.4]]], hides: [[1.1, [SLASH, DARK, 3.8], [EYE, DARK, 3.8], [EYE, LIGHT, 1.4], [PUPIL, LIGHT], [SLASH, DARK, 3.2], [SLASH, LIGHT, 1.4]]] };
for (const of in PAIR) PAIR[of].forEach((layers, i) => { LOOK[of + i] = [[1, ...layers]]; });

export class Posts {
  constructor(view) { this.view = view; this.list = []; this.left = []; this.on = this.speed = this.n = 0; this.movedAt = -9; this.pics = new Map(); }
  // ask: what a click would do now, see readPosts() in game.js, or null.
  step(ask, dt) {
    const v = this.view, t = v.time, px = v.xf.scale, k = 1 - Math.exp(-dt * 12), off = q => (q && ask ? dist(ask.x, ask.y, q.x, q.y) : 0), far = off(this.last), s = this.shut, a = this.asked; this.last = ask;
    if (dt > 0) this.speed = lerp(this.speed, far * px / dt, k); if (far) this.movedAt = t; if (ask) this.offer = ask.offer;
    if (s && ask) { s.x ??= ask.x; s.y ??= ask.y; s.who ??= ask.who; s.free ||= ask.offer; if ((s.free && !ask.offer) || s.who !== ask.who || off(s) * px > 14) this.shut = null; } // closed since a click, until the mouse goes on or something else is chosen
    const calm = ask && !this.shut ? 1 - smooth(SLOW, FAST, this.speed) : 0; if (!calm) this.work = null;
    else {
      const key = ask.type + ask.who + ask.jobs.map(j => (j.from ? [j.from.x, j.from.y] : '')), since = a ? t - a.at : 0;
      if (this.work?.key !== key && (a?.key !== key || since > AGAIN || (off(a) && t - this.movedAt > REST) || ((off(a) > STEP || a.facing !== ask.facing) && since > 0.08 + 0.012 * ask.jobs.length))) this.work = { ...ask, key, at: t, out: [], it: foreseeing(v.battle, ask.jobs, ask.type, { facing: ask.facing, ground: v.asDrawn }) };
      const from = performance.now(); for (let i = 0; i < WORK && this.work && (!i || performance.now() - from < SPEND); i++) { const w = this.work, r = w.it.next(); if (r.done) { this.answer(w); this.work = null; } else w.out.push(r.value); }
    }
    const to = this.asked ? calm : 0; this.on = Math.abs(to - this.on) < 0.02 ? to : lerp(this.on, to, 1 - Math.exp(-dt * 10)); if (!calm && !this.on) { this.asked = this.spot = null; this.list = []; }
    const [sure, hold] = t - this.movedAt < REST ? ONWARD : [SURE, HOLD]; for (const p of this.pair || []) if (p.to !== p.is && t - p.since >= (p.wait === SURE ? sure : p.wait) && t - p.at >= (p.wait === SURE ? hold : TURN)) Object.assign(p, { was: p.is, is: p.to, at: t });
    for (const m of this.list) { m.x = lerp(m.x, m.tx, k); m.y = lerp(m.y, m.ty, k); m.a = clamp(m.a + dt * (m.gone ? -7 : 7), 0, 1); } this.list = this.list.filter(m => !m.gone || m.a); this.left = this.left.filter(l => t - l.at < 2 * STAY);
  }
  // A mark slides to a place of the same kind close by, the rest comes and goes softly.
  answer(w) {
    const seen = this.on > 0.02, old = seen ? this.list : [], next = marksOf(w.out), a = this.asked, more = a && a.key === w.key, same = more && a.x === w.x && a.y === w.y && a.facing === w.facing, t = this.view.time; for (const m of old) m.gone = true; for (const p of next) p.a = old.length ? 0 : 1;
    for (const near of [0.1, 5]) next.forEach((p, i) => { const d = m => dist(m.tx, m.ty, p.x, p.y), m = !old.includes(p) && old.filter(m => m.gone && m.kind === p.kind && d(m) < near).sort((a, b) => d(a) - d(b))[0]; if (m) next[i] = Object.assign(m, { of: p.of, tx: p.x, ty: p.y, gone: false }); });
    this.list = [...old.filter(m => m.gone), ...next]; this.n = firstNoticed(w.out); this.asked = w;
    // Under a mouse at rest worse news comes at once and better news waits, but not a colour that was still on its way when the mouse stopped. Another order or squad starts anew.
    const now = w.signs = signsOf(w.out, more && !same ? a.signs : null), was = seen && this.pair;
    this.pair = now && Object.keys(PAIR).map((of, i) => { const to = now[of], p = was ? was[i] : { of, is: to, at: -9 }; if (p.to !== to || !same) p.wait = !more ? 0 : !same || (p.wait === SURE && p.to !== p.is) ? SURE : to < p.is ? 0 : LATE; if (p.to !== to) { p.to = to; p.since = t; } return p; });
  }
  // As long as the mouse is on the spot the marks are about, a click means what they show.
  about(p, type) { const a = this.asked; return a && this.on > 0.3 && a.type === type && dist(a.x, a.y, p.x, p.y) <= Math.min(NEAR, 5 / this.view.xf.scale) ? { x: a.x, y: a.y } : p; }
  // The order has been given. The next offer waits until the mouse leaves the spot where it is now, which is not the spot of the order when a direction was dragged.
  taken(answers) { this.left.push({ list: marksOf(answers), at: this.view.time }); this.shut = {}; this.on = 0; this.list = []; this.asked = this.work = null; }

  draw(ctx) {
    const v = this.view, see = v.base * (1 - v.symbols) * (1 - 0.15 * v.sky.night);
    for (const [marks, a] of [...this.left.map(l => [l.list, clamp(2 - (v.time - l.at) / STAY, 0, 1)]), [this.list, this.on * (this.offer ? 0.65 : 0.95)]]) {
      const list = v.xf.scale < FEW ? teamsOf(marks) : marks, size = Math.round(clamp(5.5 + v.man * 0.9, 13, 18) * (list.length > 15 ? 0.9 : 1)), done = [], taken = a * see > 0.01 && this.written(); if (taken) for (const m of list) { // two of a kind that lie on each other are one
        const x = v.X(m.x), y = v.Y(m.y), clear = this.beside(x, y, size, taken); if (!clear || done.some(d => d[2] === m.kind && Math.hypot(d[0] - x, d[1] - y) < size * 0.55)) continue; if (!m.gone && clear > 0.5) done.push([x, y, m.kind]); ctx.globalAlpha = a * see * m.a * clear * this.under(x, y); this.sign(ctx, m.kind, x, y, size); }
    } ctx.globalAlpha = v.base;
  }
  // Drawn once for its size and kept.
  sign(ctx, kind, x, y, size) {
    const { dpr } = this.view, n = Math.ceil((size + 6) * dpr), key = kind + n; let c = this.pics.get(key);
    if (!c) { if (this.pics.size > 60) this.pics.clear(); this.pics.set(key, c = makeCanvas(n, n)); const g = c.getContext('2d'); g.lineJoin = g.lineCap = 'round';
      for (const [k, ...layers] of LOOK[kind]) { const s = size * dpr * k / 24; g.setTransform(s, 0, 0, s, n / 2 - 12 * s, n / 2 - (k < 0.7 ? 13 : 12) * s); for (const [d, col, w] of layers) { const path = typeof Path2D === 'undefined' ? null : new Path2D(d); g.strokeStyle = g.fillStyle = col; g.lineWidth = (w || 1) * dpr / s; if (w) g.stroke(path); else g.fill(path); } } }
    ctx.drawImage(c, Math.round(x * dpr - n / 2) / dpr, Math.round(y * dpr - n / 2) / dpr, n / dpr, n / dpr);
  }
  // What has to stay readable: the plates of both sides, the flags, the line that says what is wrong with a squad, and the names of places. The name of the zone is written over them.
  written() { const v = this.view; return [...v.hits.filter(h => h.kind !== 'plan').map(h => [h.x, h.y, h.w, h.h]), ...v.words.filter(w => !w[4])]; }
  // How much is left of a mark there: all of it as long as it only touches the edge, nothing as soon as it would reach the letters.
  beside(x, y, size, taken) { let k = 1; for (const [a, b, w, h] of taken) { const in_ = 0.5 - Math.max(a - x, x - a - w, b - y, y - b - h) / size; if (in_ > 0.12) k = Math.min(k, 1 - smooth(0.12, 0.4, in_)); } return k; }
  // Marks under the signs step back.
  under(x, y) { const b = this.on && this.box; return b ? lerp(0.25, 1, smooth(2, 10, Math.max(b[0] - x, x - b[0] - W, b[1] - y, y - b[1] - H))) : 1; }
  // An eye with the metres under it, how well they would be hidden there, and a shield, how well covered. Always in the same place beside the mouse: only a plate, an enemy, the arc
  // of the order, the name of a place, a panel or the edge sends them to another, until their own has been free for a moment. With no room at all they go.
  note(ctx, { posts: ask, aim, mouse }) {
    const v = this.view, t = v.time, { foes, routes: { face, reach } } = v; this.box = null; if (!ask || !this.on || !this.pair) return; const x = aim ? v.X(aim.x) : mouse.sx, y = aim ? v.Y(aim.y) : mouse.sy, about = (a, b, k) => [a - k, b - k, 2 * k, 2 * k];
    const arc = !/defend|ambush/.test(ask.type) ? [] : [-0.8, -0.4, 0, 0.4, 0.8].map(k => about(x + Math.cos(face + k) * reach, y + Math.sin(face + k) * reach, 6)), soft = [...arc, ...(v.words || [])];
    const things = [...v.hits.map(h => [h.x, h.y, h.w, h.h]), ...[...foes.seen, ...foes.pale].map(({ m }) => about(v.X(m.x), v.Y(m.y), m.car ? v.car * 2 : v.man * 0.6)), ...[...foes.last.of.values()].flatMap(r => foes.last.rooms(r))];
    const cost = ([p, q], m) => { const l = x + p - m, u = y + q - m, r = l + W + 2 * m, d = u + H + 2 * m, on = ([a, b, w, h]) => a < r && a + w > l && b < d && b + h > u; return l < 3 || u < 3 || r > v.w - 3 || d > v.h - 3 || v.covers.some(on) ? 3 : things.some(on) ? 2 : +soft.some(on); };
    if (!this.spot) this.side = 0; const now = this.side, bad = cost(BESIDE[now], 0), all = bad && BESIDE.map((p, i) => cost(p, 0) * 9 + (i === now ? 0 : cost(p, 3))), least = all && Math.min(...all), to = bad ? all.indexOf(least) : now && !cost(BESIDE[0], 5) ? 0 : now;
    if (to === now) this.freeAt = t; else if (bad || t - this.freeAt > HOLD) this.side = to;
    const at = BESIDE[this.side]; this.spot = this.spot ? this.spot.map((p, i) => lerp(p, at[i], 1 - Math.exp(-v.dt * 16))) : at; if (least > 17) return; const [l, u] = this.box = [Math.round(x + this.spot[0]), Math.round(y + this.spot[1])], base = v.base * this.on * (this.offer ? 0.9 : 1); ctx.save();
    this.pair.forEach((p, i) => { const g = clamp((t - p.at) / TURN, 0, 1), show = (n, a) => { ctx.globalAlpha = base * a; this.sign(ctx, p.of + n, l + (i ? 28 : 9), u + 9, i ? 17 : 20); }; if (g < 1) show(p.was, 1 - g * g); show(p.is, 1 - (1 - g) ** 2); });
    const n = [...String(this.n)]; Object.assign(ctx, { globalAlpha: base, font: `700 14px ${CAPS}`, textAlign: 'center', textBaseline: 'middle', lineJoin: 'round', lineWidth: 3, strokeStyle: 'rgba(16,19,12,0.85)', fillStyle: LIGHT });
    for (const go of ['strokeText', 'fillText']) [...n, 'm'].forEach((d, i) => ctx[go](d, l + (i === n.length ? 19 : 12.5 + (i - n.length + 0.5) * 6.7), u + 24.7)); ctx.restore();
  }
}
