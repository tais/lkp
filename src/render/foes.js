// The enemies somebody sees right now, and the pale shapes of those who were here a moment ago. The rest of the red on
// the field is pencil, and pencil is belief. This is what our people have in front of them, so it has to be found at a
// glance and still be calm: every man in his own clothes with one thin red line round him, from far away a small plain red
// figure, and one dark plate with a red edge for each team with the number of men in sight. Nothing red lies on the ground.
//
// Fed by BattleView.track() with men and vehicles from battle.visible.blue and with nothing else. What went out of
// sight is remembered here as it was last seen, in this.pale: it never moves and it learns nothing new. A man whose team
// is still there fades in a few seconds. When the whole team is gone, lastseen.js keeps their shapes with the report.
// In the replay the sample fills the same lists, and there everything is true.
import { TAU, clamp, smooth, dist } from '../core/math.js';
import { strokeSymbol, symbolFor, poseOf, gunOf, variantOf } from './sprites.js';
import { EdgeBank, PlainBank, LightBank, WHEELS } from './rims.js';
import { LastSeen } from './lastseen.js';

export const PALE = 5, ARROW = 3;                           // seconds a man who went out of sight stays as a pale shape while his team is there or nobody reported it, and an arrow at the edge of the screen
export const RIM = '#d4281a', GONE = '#cdb3a8';
const PLAIN = '#c42f20', PLATE = '#1c1f1a', DARK = '#15160f', LIGHT = '#f1e6da', STEP = ['#17180f', '#cfd3c8'], CAPS = '"DIN Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif';
const POP = 0.3, AWAY = 60, EDGE = 1.1, SMALL = 8.5, H = 16, INSET = 22;   // seconds, seconds out of sight before a team counts as new again, px, px a metre a man never gets below, px, px
const FAR = 4.6, APART = 90;                                // px a metre under which a man is a small plain figure, and px from the rest of his team where a man gets a plate of his own
const over = (p, x, y, m = 0) => x > p[0] - m && x < p[0] + p[2] + m && y > p[1] - m && y < p[1] + p[3] + m;

export class Foes {
  constructor(view) {
    this.view = view; this.bank = this.plain = this.lit = null; this.split = new Set(); this.shown = []; this.board = []; this.clock = 0;     // clock: real seconds, but it stands still while the battle does
    this.seen = []; this.pale = []; this.teams = new Map(); // men and vehicles in sight; those who were; by team
    this.known = new Map(); this.claims = new Map(); this.edge = []; this.last = new LastSeen(this);
  }
  dispose() { for (const k of [this.bank, this.plain, this.lit]) if (k) k.dispose(); this.bank = this.plain = this.lit = null; this.last.dispose(); this.reset(); }
  reset() { this.seen = []; this.pale = []; this.teams.clear(); this.known.clear(); this.claims.clear(); this.split.clear(); this.edge = []; this.last.reset(); }
  begin(dt, runs) { this.frame = (this.frame || 0) + 1; if (runs) this.clock += dt; this.seen.length = 0; this.pale.length = 0; const { light } = this.view.terrain; this.bank ||= new EdgeBank(light, RIM, EDGE); this.plain ||= new PlainBank(light, PLAIN, DARK); this.lit ||= new LightBank(light); for (const k of [this.bank, this.plain, this.lit]) { k.dpr = this.view.dpr; k.begin(); } this.last.begin(); }

  // One who is in sight, with the way he moves on the screen. car: a vehicle.
  see(e, m, car, fresh) {
    if (!m.now || m.shownAt === undefined) m.shownAt = this.clock - (fresh && !(this.clock - m.lostAt < PALE) ? 0 : 9);      // no entrance for somebody whose shape was still there
    m.squad = e.squadId; m.car = car; m.kind = car ? e.type : 'men'; m.gun = e.weapon; this.seen.push({ e, m, car }); if (car) return;
    const gap = Math.max(0.8, 7 / this.view.xf.scale), steps = m.steps ||= []; if (m.stepAt === undefined || m.gait < m.stepAt) m.stepAt = m.gait;
    if (m.speed > 0.3 && m.gait - m.stepAt > gap) { m.stepAt = m.gait; m.foot = -(m.foot || 1); steps.push({ x: m.x, y: m.y, a: Math.atan2(m.ty - m.fy, m.tx - m.fx), k: m.foot, at: this.clock }); if (steps.length > 7) steps.shift(); }
  }
  // One who is not: the place and the pose stay as they were.
  lose(id, m) {
    if (!m.now && m.lostAt === undefined) return false; if (m.now) { m.now = false; m.lostAt = this.clock; m.x = m.fx = m.tx; m.y = m.fy = m.ty; m.speed = 0; }
    const left = 1 - (this.clock - m.lostAt) / PALE; if (left <= 0) { m.lostAt = undefined; return false; }
    this.pale.push({ id, m, left }); return true;
  }
  // By team: where they are, how many, and whether they fire. shots: only in the replay, where nobody knows who pulled the trigger.
  gather(time, shots = null) {
    const T = this.teams; T.clear(); const team = id => { let g = T.get(id); if (!g) T.set(id, g = { id, n: 0, cars: 0, type: null, x: 0, y: 0, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, men: [], shapes: [], wheels: false, fires: false, at: -Infinity, contact: null }); return g; };
    for (const q of this.seen) {
      const { e, m, car } = q, g = team(e.squadId), r = car ? 3 : 0.6; if (car) { g.cars++; g.type = e.type; g.wheels = true; } else g.n++; g.men.push(q); g.x += m.x; g.y += m.y; g.at = Math.max(g.at, m.shownAt ?? -9);
      g.x0 = Math.min(g.x0, m.x - r); g.y0 = Math.min(g.y0, m.y - r); g.x1 = Math.max(g.x1, m.x + r); g.y1 = Math.max(g.y1, m.y + r);
      q.fires = !!(e.firingUntil && e.firingUntil > time - 0.12) || !!(shots && shots.some(s => s.side === 'red' && Math.abs(s.x - m.x) + Math.abs(s.y - m.y) < (car ? 4 : 1.2))); if (q.fires) g.fires = true;
    }
    for (const g of T.values()) { g.x /= g.men.length; g.y /= g.men.length; }
    for (const p of this.pale) { const g = team(p.m.squad); g.shapes.push(p); if (p.m.car) g.wheels = true; if (!g.men.length) { g.x = p.m.x; g.y = p.m.y; } }
  }
  // Which report is about whom. Only what lies on the map and what we see now say so: a report close to people in sight is theirs.
  // As long as they are there it needs no shapes, and when they are gone their own shapes are its shapes.
  claim(list) {
    const T = this.teams, has = new Set(list.map(c => c.id)), taken = this.claims; for (const [id, team] of taken) if (!has.has(id) || !T.has(team)) taken.delete(id);
    const theirs = new Map(); for (const [id, team] of taken) { const c = list.find(q => q.id === id), g = T.get(team); if (!g.contact || c.visible) g.contact = c; if (c.visible) theirs.set(team, c); }
    for (const g of T.values()) {
      if (theirs.has(g.id)) continue; let best = null, bd = Infinity;
      for (const c of list) {
        if (taken.has(c.id) || (!c.visible && g.contact) || (c.kind !== 'unknown' && WHEELS.has(c.kind) !== g.wheels)) continue;
        const reach = c.visible ? Math.max(10, c.error + 6) : Math.min(22, c.error + 4); let d = dist(c.x, c.y, g.x, g.y); for (const { m } of g.men) d = Math.min(d, dist(c.x, c.y, m.x, m.y)); if (d > reach) continue;
        d += c.visible ? 0 : 1000; if (d < bd) { bd = d; best = c; }
      }
      if (best) { taken.set(best.id, g.id); g.contact = best; }
    }
    this.last.look(list, taken, T); return taken;
  }
  forget(team) { this.pale = this.pale.filter(p => p.m.squad !== team || ((p.m.lostAt = undefined), false)); }  // the shapes of a team that turned up somewhere else
  // The sign of a team: what stands there on wheels everybody can see, about men on foot we only know what was reported.
  signOf(g) { const c = g.contact; if (g.cars) return symbolFor(g.type); return c && c.kind !== 'unknown' && !WHEELS.has(c.kind) ? c.kind : 'infantry'; }

  // ---------- drawing ----------
  // How large a man is drawn, px per metre: a quarter larger than ours from far away, like ours from close by.
  get size() { const v = this.view, s = v.xf.scale; return Math.max(SMALL, v.figure * (1 + 0.25 * (1 - smooth(8, 18, s)))); }
  pop(m) { const u = clamp((this.clock - (m.shownAt ?? -9)) / POP, 0, 1); return u >= 1 ? 1 : u < 0.6 ? 0.35 + 1.0 * (u / 0.6) : 1.35 - 0.35 * (u - 0.6) / 0.4; }
  get far() { return this.view.xf.scale < FAR; }
  // What a man is drawn with: plain from far away, a little lighter than he is in the middle, and himself from close by.
  get coat() { return this.far ? this.plain : this.view.xf.scale < 12 ? this.lit : this.view.bank; }
  // The night lies over the whole picture. What has to be seen in it is laid on top once more.
  night(ctx) { if (this.shown.length) this.steps(ctx, 1); }
  // Faint prints behind men who move, the newest the clearest: dark by day and pale by night, and never red.
  steps(ctx, dark = 0) {
    const v = this.view, r = clamp(v.figure * 0.08, 1, 2.2), side = v.figure * 0.17; ctx.fillStyle = STEP[dark];
    for (const [from, to, a] of [[0, 0.7, 0.42], [0.7, 1.5, 0.28], [1.5, 2.4, 0.14]]) {
      let any = false; ctx.beginPath();
      for (const { m } of this.seen) for (const p of m.steps || []) { const age = this.clock - p.at; if (age < from || age >= to) continue; const x = v.X(p.x) - Math.sin(p.a) * side * p.k, y = v.Y(p.y) + Math.cos(p.a) * side * p.k; if (x < 0 || y < 0 || x > v.w || y > v.h) continue; ctx.moveTo(x + r * 1.7, y); ctx.ellipse(x, y, r * 1.7, r, p.a, 0, TAU); any = true; }
      if (any) { ctx.globalAlpha = v.base * a; ctx.fill(); }
    }
  }
  // The red line round somebody. It comes after he himself is drawn, so his shadow does not lie on one side of it. A plain figure needs none.
  rim(ctx, e, m, car, a) {
    const v = this.view; if (!car && this.far) return; ctx.globalAlpha = v.base * a;
    if (car) this.bank.vehicle(ctx, v.X(m.x), v.Y(m.y), m.a, m.e, v.car, v.dpr, 'red', e.type, 'ok');
    else this.bank.soldier(ctx, v.X(m.x), v.Y(m.y), m.a, this.size * this.pop(m), v.dpr, 'red', gunOf(e), poseOf(e, m.gait, m.speed, v.nowTime || 0), variantOf(e) % 3 === 1 ? 1 : 0);   // some of them carry no pack
  }
  line(...a) { if (this.view.sky.night <= 0.5) this.rim(...a); }   // on the field. In the dark it comes after the tint and not twice
  // On the ground, between the houses: who is on the screen, and their prints. The people themselves come after it, from BattleView.
  ground(ctx) {
    const v = this.view, list = this.shown; list.length = 0; for (const q of this.seen) { const x = v.X(q.m.x), y = v.Y(q.m.y), pad = q.car ? 60 : 24; if (x > -pad && y > -pad && x < v.w + pad && y < v.h + pad) list.push({ ...q, x, y }); }
    if (list.length && v.sky.night <= 0.5) { this.steps(ctx); ctx.globalAlpha = v.base; }   // at night they are laid over the dark, see night()
  }
  // Those who were here a moment ago: flat, pale, and over the roofs, because a man who went into a house is behind its wall and not on it.
  shadows(ctx) {
    const v = this.view, kept = new Set(); for (const r of this.last.of.values()) if (r.team) kept.add(r.team);
    for (const { m, left } of this.pale) {
      if (kept.has(m.squad) || !v.onScreen(m.x, m.y, 9)) continue;
      if (v.symbols > 0.5) { ctx.globalAlpha = v.base * 0.5 * left; ctx.fillStyle = GONE; ctx.beginPath(); ctx.arc(v.X(m.x), v.Y(m.y), m.car ? 5 : 2.5, 0, TAU); ctx.fill(); } else this.last.shape(ctx, this.last.sharp, { x: m.x, y: m.y, a: m.a, e: m.e, stance: m.stance || 'stand', gun: m.gun, car: m.car ? m.kind : null }, 0.6 * Math.pow(left, 0.8));
    }
    ctx.globalAlpha = v.base;
  }
  // Whoever is really there stands in front of the pale shapes around him and of the name of the place he is in.
  front(ctx) {
    const v = this.view, { drawn } = this.last, names = v.hits.filter(h => h.kind === 'objective').map(h => [h.x, h.y, h.w, h.h]); if (!drawn.length && !names.length) return;
    for (const { e, m, car, x, y } of this.shown) { const r = car ? 34 : 17; let near = names.some(p => over(p, x, y, 3)); for (let i = 0; i < drawn.length && !near; i += 2) near = Math.abs(drawn[i] - x) < r && Math.abs(drawn[i + 1] - y) < r; if (!near) continue; if (car) v.drawCar(ctx, e, m, m.alpha); else v.drawMan(ctx, e, m, m.alpha); this.rim(ctx, e, m, car, m.alpha); }
    ctx.globalAlpha = v.base;
  }
  // The men of a team who are together on the screen. Mostly that is all of them. Somebody who stands far from the rest gets a plate of his own,
  // or his number would hang over other people. Once apart they stay so until they are clearly together again. The largest part comes first.
  parts(g) {
    const v = this.view, { men } = g; if (men.length < 2 || (g.x1 - g.x0 + g.y1 - g.y0) * v.xf.scale < APART * 0.8) { this.split.delete(g.id); return [g]; }
    const far = this.split.has(g.id) ? APART * 0.8 : APART, left = new Set(men), out = [];
    while (left.size) {
      const [first] = left, some = [first]; left.delete(first); for (let i = 0; i < some.length; i++) for (const q of left) if (dist(v.X(q.m.x), v.Y(q.m.y), v.X(some[i].m.x), v.Y(some[i].m.y)) <= far) { left.delete(q); some.push(q); }
      out.push(some);
    }
    if (out.length < 2) { this.split.delete(g.id); return [g]; } this.split.add(g.id);
    return out.sort((a, b) => b.length - a.length).map((some, i) => {
      const p = { ...g, men: some, n: 0, cars: 0, x: 0, y: 0, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, fires: some.some(q => q.fires), key: i ? g.id + ':' + some[0].e.id : g.id };
      for (const { e, m, car } of some) { const r = car ? 3 : 0.6; if (car) { p.cars++; p.type = e.type; } else p.n++; p.x += m.x / some.length; p.y += m.y / some.length; p.x0 = Math.min(p.x0, m.x - r); p.y0 = Math.min(p.y0, m.y - r); p.x1 = Math.max(p.x1, m.x + r); p.y1 = Math.max(p.y1, m.y + r); }
      return p;
    });
  }
  // A plate for each team: its sign and how many of it are in sight. A small flash hangs under it while they fire.
  // place() comes early, so the plates of the enemy get the best spots, and plates() late, so no line runs over them.
  place(view = null) {
    const v = this.view, list = this.board = [], far = v.symbols > 0.5, top = v.covers.reduce((n, [, y, w, h]) => (y <= 0 && w > v.w * 0.9 ? Math.max(n, y + h) : n), 0); // top: under the bar along the top nobody reads a plate
    for (const team of this.teams.values()) for (const g of team.men.length ? far ? [team] : this.parts(team) : []) {
      const pad = g.cars ? v.car * 0.6 : this.size * 0.4, X0 = v.X(g.x0), X1 = v.X(g.x1), Y0 = v.Y(g.y0) - pad, Y1 = v.Y(g.y1) + pad; if (X1 < -10 || Y1 < -10 || X0 > v.w + 10 || Y0 > v.h + 10) continue;
      const text = g.n ? String(g.n) : '', w = text ? 24 + text.length * 7 : 24; let x = (X0 + X1) / 2; if (!far) v.placed.push([X0 - 3, Y0, X1 - X0 + 6, Y1 - Y0]);
      if (X1 - X0 > 170) { let top = Infinity; for (const { m } of g.men) if (v.onScreen(m.x, m.y, 0) && m.y < top) { top = m.y; x = v.X(m.x); } }   // spread out: above one of them, not over nobody
      list.push({ g, text, w, x: far ? v.X(g.x) : clamp(x, w / 2 + 3, v.w - w / 2 - 3), y: far ? v.Y(g.y) : Math.max(Y0 - H / 2 - 5, top + H / 2 + 3), down: Y1 + H / 2 + 8, wide: X1 - X0 });
    }
    // Our own men and the pale shapes stay in view as well. They count for the plates only: names of ours find their room later, see reserve().
    const from = v.placed.length, keep = far ? [] : v.men.filter(q => q.own).map(({ m }) => [v.X(m.x) - 5, v.Y(m.y) - 5, 10, 10]); if (!far) for (const r of this.last.of.values()) keep.push(...this.last.rooms(r)); v.placed.push(...keep);
    for (const p of list) {
      const { g, w } = p, down = p.down - p.y, side = p.wide / 2 + w / 2 + 6;
      [p.x, p.y] = v.fit(p.x, p.y, w, H, far ? [[0, 0], [w + 2, 0], [-w - 2, 0], [0, H + 2], [0, -H - 2]] : [[0, 0], [w * 0.6, 0], [-w * 0.6, 0], [0, -H - 2], [0, down], [side, down / 2], [-side, down / 2], [w * 1.2, -4], [-w * 1.2, -4], [w * 0.6, -H - 2], [-w * 0.6, -H - 2], [w * 0.6, down], [-w * 0.6, down], [0, -2 * H - 4], [0, down + H + 2]], 'f' + (g.key || g.id)); [p.x, p.y] = v.glide('f' + (g.key || g.id), p.x, p.y);
      const mid = g.men.reduce((a, b) => (dist(a.m.x, a.m.y, g.x, g.y) <= dist(b.m.x, b.m.y, g.x, g.y) ? a : b)).m;       // whoever fires at a plate means the man in the middle of it, not the plate
      if (view) v.hits.push({ kind: 'contact', id: g.contact ? g.contact.id : null, at: { x: mid.x, y: mid.y }, x: p.x - w / 2 - 2, y: p.y - H / 2 - 2, w: w + 4, h: H + 4 });
    }
    v.placed.splice(from, keep.length);
  }
  // kindOf: in the replay nobody has to guess what they are.
  plates(ctx, view = null, kindOf = null) {
    const v = this.view; ctx.save(); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const { g, text, w, x, y } of this.board) {
      const u = clamp((this.clock - g.at) / POP, 0, 1), k = 1 + 0.25 * Math.sin(u * Math.PI), id = g.contact && g.contact.id, hot = view && g.contact && (view.hoverContact === id || (view.cue && view.cue.contactId === id));
      ctx.save(); ctx.translate(Math.round(x), Math.round(y)); ctx.scale(k, k); ctx.globalAlpha = v.base; if (g.fires) this.burst(ctx, 0, H / 2 + 2);
      ctx.globalAlpha = v.base * 0.85; ctx.fillStyle = PLATE; ctx.beginPath(); ctx.roundRect(-w / 2, -H / 2, w, H, 2); ctx.fill(); ctx.globalAlpha = v.base; ctx.strokeStyle = hot ? '#ffd75e' : RIM; ctx.lineWidth = hot ? 2 : 1.4; ctx.stroke();
      ctx.strokeStyle = LIGHT; ctx.lineWidth = 1.1; strokeSymbol(ctx, kindOf ? kindOf(g.id) : this.signOf(g), text ? -w / 2 + 11 : 0, 0.5, 5.4);
      if (text) { ctx.fillStyle = LIGHT; ctx.font = `700 14px ${CAPS}`; ctx.fillText(text, -w / 2 + 20, 1); } ctx.restore();
    }
    ctx.restore();
  }
  burst(ctx, x, y) { // a muzzle flash in ink: five points, hot in the middle
    const t = this.view.time * 23, r = 5.2 + 1.3 * Math.sin(t); ctx.fillStyle = '#ffb52e'; ctx.strokeStyle = DARK; ctx.lineWidth = 1; ctx.beginPath();
    for (let i = 0; i < 9; i++) { const a = Math.PI * i / 8, q = i % 2 ? r * 0.5 : r; ctx.lineTo(x + Math.cos(a) * q * 1.25, y + Math.sin(a) * q); } ctx.closePath(); ctx.stroke(); ctx.fill(); ctx.fillStyle = '#fff3c2'; ctx.beginPath(); ctx.arc(x, y + 0.5, 2, 0, TAU); ctx.fill();
  }
  // A team that comes in sight, or is back after a minute: a ring that closes on it, and an arrow at the edge when nobody can see it from here.
  news(fresh) {
    for (const g of this.teams.values()) {
      if (!g.men.length) continue; let k = this.known.get(g.id); if (!k || this.clock - k.at > AWAY) this.known.set(g.id, k = { at: this.clock, from: fresh ? this.clock : -99, frame: -9, since: 0 });
      if (k.frame !== this.frame - 1) { k.since = this.clock; for (const p of g.shapes) if (p.m.lostAt < k.since - 0.05) p.m.lostAt = undefined; g.shapes = g.shapes.filter(p => p.m.lostAt !== undefined); this.pale = this.pale.filter(p => p.m.lostAt !== undefined); } // back again: the old shapes go at once
      k.at = this.clock; k.frame = this.frame;
    }
  }
  rings(ctx) {
    const v = this.view; for (const g of this.teams.values()) {
      const k = this.known.get(g.id), u = k ? (this.clock - k.from) / 0.5 : 1; if (!(u < 1) || !g.men.length || !v.onScreen(g.x, g.y, 9)) continue; const r = Math.max(26, (g.x1 - g.x0) * 0.6 * v.xf.scale) + 26 * (1 - u) * (1 - u);
      ctx.beginPath(); ctx.arc(v.X(g.x), v.Y(g.y), r, 0, TAU); for (const [w, c, a] of [[2.8, DARK, 0.3], [1.3, RIM, 0.9]]) { ctx.globalAlpha = v.base * a * Math.min(1, (1 - u) * 2); ctx.lineWidth = w; ctx.strokeStyle = c; ctx.stroke(); }
    }
  }
  // Where the arrows are: on the way from the middle of the screen to the team, the last spot that is free. dir: the way it points.
  edges(ctx, covers) {
    const v = this.view, out = this.edge = [], cx = v.w / 2, cy = v.h / 2, bare = (x, y, m) => !covers.some(p => over(p, x, y, m)), free = (x, y) => bare(x, y, 17) && !this.board.some(p => Math.abs(x - p.x) < p.w / 2 + 15 && Math.abs(y - p.y) < H / 2 + 15); ctx.save(); ctx.lineJoin = 'round'; // free: on no panel and on no red plate
    for (const g of this.teams.values()) {
      const k = this.known.get(g.id); if (!k || !g.men.length) continue; const age = this.clock - k.from; if (age > ARROW) continue;
      const tx = v.X(g.x), ty = v.Y(g.y), inside = tx > 6 && ty > 6 && tx < v.w - 6 && ty < v.h - 6; if (inside && bare(tx, ty, 0)) continue;
      const dx = tx - cx, dy = ty - cy, d = Math.hypot(dx, dy) || 1; let far = Math.min(d, (v.w / 2 - INSET) / Math.max(1e-6, Math.abs(dx) / d), (v.h / 2 - INSET) / Math.max(1e-6, Math.abs(dy) / d));
      while (far > 40 && (!free(cx + dx / d * far, cy + dy / d * far) || out.some(o => dist(o.sx, o.sy, cx + dx / d * far, cy + dy / d * far) < 30))) far -= 6;
      let sx = cx + dx / d * far, sy = cy + dy / d * far;
      if (!bare(sx, sy, 17)) for (let r = 24, found = false; r < 900 && !found; r += 14) for (let i = 0; i < 16 && !found; i++) { // a panel lies over the middle as well: the free spot closest to them
        const x = tx + Math.cos(i * TAU / 16) * r, y = ty + Math.sin(i * TAU / 16) * r; if (x > INSET && y > INSET && x < v.w - INSET && y < v.h - INSET && bare(x, y, 17)) { sx = x; sy = y; found = true; } }
      const dir = Math.atan2(ty - sy, tx - sx), beat = 1 + 0.06 * Math.sin(age * 7); out.push({ id: g.id, x: g.x, y: g.y, sx, sy, dir, left: ARROW - age, n: g.n });
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(dir); ctx.scale(beat, beat); ctx.globalAlpha = v.base * smooth(0, 0.15, age) * smooth(0, 0.6, ARROW - age);
      ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(-6, -7.5); ctx.lineTo(-2.5, 0); ctx.lineTo(-6, 7.5); ctx.closePath(); ctx.strokeStyle = DARK; ctx.lineWidth = 3.4; ctx.stroke(); ctx.strokeStyle = LIGHT; ctx.lineWidth = 1.2; ctx.stroke(); ctx.fillStyle = RIM; ctx.fill(); ctx.restore();
    }
    ctx.restore();
  }
  edgeAt(mx, my) { return this.edge.find(e => Math.hypot(e.sx - mx, e.sy - my) < 20) || null; }
}
