// Soldiers, vehicles and drones seen from straight above. Everything is painted once per type, side, pose and heading, with light
// from the same sun as the terrain, kept on a few sheets and copied from there. What they look like: men.js and vehicles.js.
import { TAU, clamp } from '../core/math.js';
import { UNIT_TYPES } from '../data/units.js';
import { makeCanvas, seedOf } from './pencil.js';
import { Pen, Ruler, plate, tone, parseColor, worn } from './pen.js';
import { figure, slice, heightOf, plain } from './men.js';
import { PAINT, HULL, TURRET, VEHICLE_SHAPE, CIVIL, skinOf, dish } from './vehicles.js';
export { Pen, plate, tone, parseColor, PAINT, VEHICLE_SHAPE };

export const HEADINGS = 32;
const MEN = [9, 12, 16, 24, 32], CARS = [8, 12, 20, 32];     // px a metre the pictures are painted at. The first one that is large enough is used, so nothing is ever blown up
const MAX_BYTES = 48 * 1024 * 1024;                           // canvas memory we allow ourselves before dropping the oldest pictures
const LOT = 24, WAIT = 20, PAGE = 512;                        // new pictures move to a sheet when there are so many of them, or after so many frames. px: a sheet, the first two are smaller
const INK = '#14150f', first = (list, ppm) => list.find(s => ppm <= s * 1.03) || list[list.length - 1];
const SHEETS = 24;                                           // vehicles that are kept put together, the one drawn longest ago goes first
let spare = null;                                             // the canvas on which shadows are put together, one for all

const ASH = [58, 52, 47];                                      // on a wreck instead of mud
const CRATES = [[-0.55, -0.42, 0.06], [0.5, -0.5, -0.12], [-0.5, 0.32, -0.05], [0.56, 0.24, 0.2], [0.02, 0.98, 0.5], [-0.1, -1.1, -0.3]]; // metres from the middle of the stack, and how each one lies
// ---------- the bank ----------
export class SpriteBank {
  // light: { x, y } unit direction shadows fall, len = shadow length per metre of height. mud: the soil of the land, for everything that drives through it.
  // items: every picture there is. own: those still on the canvas they were painted on. pages: the sheets. bytes: of the pictures. held: of the sheets, room is the most they may take.
  constructor(light, { mud = null } = {}) { this.light = light || { x: 0.6, y: 0.8, len: 1 }; this.mud = mud; this.items = new Map(); this.own = []; this.pages = []; this.idle = []; this.sheets = new Map(); this.lent = 0; this.room = MAX_BYTES; this.bytes = 0; this.held = 0; this.full = 0; this.frame = 0; this.drawn = 0; this.fresh = 0; this.row = []; this.nth = 0; }
  // New pictures a frame, as long as there is another one to show meanwhile. Banks of lines have no limit: their pictures end up on sheets that stay.
  get most() { return this.edge === undefined ? 6 : Infinity; }
  // Sheets are only written to here, before anything is copied from them: in some browsers writing to one that is in use costs a copy of all of it.
  begin() {
    this.frame++; this.drawn = 0; this.fresh = 0; this.row.length = Math.min(this.row.length, this.nth); this.nth = 0; if (this.own.length >= LOT || (this.own.length && this.frame - this.own[0].born > WAIT)) this.settle();
    if (this.held > Math.max(this.full, this.room)) this.tidy();
  }
  dispose() { for (const cv of [...[...this.own, ...this.pages].map(e => e.cv), ...this.sheets.values()]) cv.width = cv.height = 1; this.items.clear(); this.sheets.clear(); this.own = []; this.pages = []; this.idle = []; this.row = []; this.bytes = this.held = this.full = 0; }
  size(ppm, list = MEN) { return first(list, ppm); }
  // One picture of w by h px, painted on a canvas of its own and shown from there for a while. cost: see most. The empty px round it are left out, because they cost as much to copy as the others.
  // x, y, w, h: where it lies on cv. dx, dy: from the middle of the picture to that corner. cell: how wide it was with everything round it.
  entry(key, w, h, make, cost = 0) {
    let e = this.items.get(key);
    if (!e || !e.have) {
      const r = new Ruler(w, h); make({ g: r }); const [x, y, W, H] = r.whole(),
        cv = this.idle.pop() || makeCanvas(w, h), g = cv.getContext('2d'); if (!g) throw new Error('no canvas to paint on'); cv.width = w; cv.height = h; if (e) this.bytes -= e.bytes; this.items.set(key, e = { cv, g, have: 1, cell: w, x, y, w: W, h: H, dx: x - w / 2, dy: y - h / 2, bytes: W * H * 4, born: this.frame, used: 0 });
      this.own.push(e); this.bytes += e.bytes; this.fresh += cost; make(e);
    }
    e.used = this.frame; return e;
  }
  // The new ones move to the last sheet, many at a time and the tallest first, so the rows are full. A browser short of memory gives no sheet: then they stay where they are until the next time.
  settle() { const late = []; for (const e of this.own.splice(0, LOT * 2).sort((a, b) => b.h - a.h)) { const { cv } = e; if (e.have && (late.length || !this.lay(e))) { e.born = this.frame; late.push(e); continue; } cv.width = cv.height = 1; if (this.idle.length < LOT) this.idle.push(cv); } this.own.push(...late); }
  lay(e) {
    let s = this.pages[this.pages.length - 1]; if (s && s.x + e.w > s.n) { s.y += s.h + 1; s.x = s.h = 0; }
    if (!s || s.y + e.h > s.n || e.w > s.n) { let n = this.pages.length > 1 ? PAGE : 128 << this.pages.length; while (n < Math.max(e.w, e.h)) n *= 2; const cv = makeCanvas(n, n), g = cv.getContext('2d'); if (!g) return false; this.pages.push(s = { cv, g, n, x: 0, y: 0, h: 0 }); this.held += n * n * 4; }
    s.g.drawImage(e.cv, e.x, e.y, e.w, e.h, s.x, s.y, e.w, e.h); e.cv = s.cv; e.g = s.g; e.x = s.x; e.y = s.y; s.x += e.w + 1; s.h = Math.max(s.h, e.h); return true;
  }
  // Too much of it: what was used last moves to new sheets, sheet by sheet, and the rest goes. What is on the screen always stays, and if that is more than there is room for, then so be it.
  tidy() {
    const on = new Map(this.pages.map(s => [s.cv, []])); let left = this.room * 0.4;
    for (const [k, e] of [...this.items].sort((a, b) => b[1].used - a[1].used)) { const l = on.get(e.cv); if (!l) continue; left -= e.bytes; if (left > 0 || e.used >= this.frame - 2) l.push(e); else { this.items.delete(k); this.bytes -= e.bytes; e.have = 0; } }
    for (const { cv, n } of this.pages.splice(0)) { for (const e of on.get(cv).sort((a, b) => b.h - a.h)) if (!this.lay(e)) e.have = 0; cv.width = cv.height = 1; this.held -= n * n * 4; }
    this.full = this.held * 1.5;
  }
  // The thing itself, then under it an edge that is dark away from the sun, the shade where it touches the ground, and its shadow.
  // o: { line: width of the edge, bare: no shadow, skin: patches of paint, wear: half the length and width that gets weather and light over it, cast: how a slice of its shadow is drawn, body: half the length and width of a box that throws the shadow instead, burnt: 1 soot over it and 2 black ground under it as well, wash: a thin coat of light over it }
  render(g, cx, cy, ppm, angle, lift, draw, clipW, { line = 0.03, bare = false, skin = null, wear = null, cast = null, body = null, burnt = 0, wash = null } = {}) {
    const c = Math.cos(angle), s = Math.sin(angle), L = this.light, lx = -(L.x * c + L.y * s), ly = -(-L.x * s + L.y * c), p = new Pen(g), x0 = cx - clipW / 2, y0 = cy - clipW / 2;
    const aim = (t, x, y, k, dx, dy, how) => { t.save(); t.translate(x + dx * ppm, y + dy * ppm); t.rotate(angle); t.scale(k, k); how(); t.restore(); };
    g.save(); g.beginPath(); g.rect(x0, y0, clipW, clipW); g.clip(); p.skin = skin;
    aim(g, cx, cy, ppm, 0, 0, () => {
      draw(p, lx, ly); if (!wear) return; const [a, b] = wear, r = Math.abs(lx) * a + Math.abs(ly) * b, sun = g.createLinearGradient(lx * r, ly * r, -lx * r, -ly * r); g.globalCompositeOperation = 'source-atop'; g.globalAlpha = 0.55; g.drawImage(worn(), 0, 0, 128, Math.round(128 * b / a), -a, -b, a * 2, b * 2); g.globalAlpha = 1;
      sun.addColorStop(0, 'rgba(255,246,222,0.12)'); sun.addColorStop(0.45, 'rgba(255,246,222,0)'); sun.addColorStop(1, 'rgba(8,12,20,0.2)'); for (const c of burnt ? [sun, 'rgba(17,14,12,0.14)'] : [sun]) { g.fillStyle = c; g.fillRect(-a, -b, a * 2, b * 2); }
    });
    if (wash) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = wash; g.fillRect(x0, y0, clipW, clipW); }
    g.globalCompositeOperation = 'destination-over'; p.skin = null; p.sil = INK; p.open = true; p.grow = Math.max(line, 0.28 / ppm); aim(g, cx, cy, ppm, L.x * line, L.y * line, () => draw(p, lx, ly));
    if (!bare) this.shadow(g, x0, y0, ppm, angle, lift, clipW, aim, (t, u, q) => (cast ? cast(t, u) : draw(t, q[0], q[1])), [lx, ly], wear, body);
    if (burnt > 1) { const r = clipW * 0.44, f = g.createRadialGradient(cx, cy, r * 0.2, cx, cy, r); for (const [k, a] of [[0, 0.5], [0.45, 0.4], [0.75, 0.14], [1, 0]]) f.addColorStop(k, `rgba(17,14,11,${a})`); g.fillStyle = f; g.fillRect(x0, y0, clipW, clipW); } g.restore();
  }
  shadow(g, x0, y0, ppm, angle, lift, clipW, aim, draw, sun, wear, body) {
    const L = this.light, len = lift * L.len, n = Math.ceil(clipW);
    if (g instanceof Ruler) { const [a, b, c, d] = g.box, x = L.x * len * ppm, y = L.y * len * ppm, k = 0.14 * ppm + 1; g.box = [Math.min(a, a + x) - k, Math.min(b, b + y) - k, Math.max(c, c + x) + k, Math.max(d, d + y) + k]; return; }   // as large as he is, from his feet to where his head throws it
    if (!spare || spare.width < n) spare = makeCanvas(n, n); const t = spare.getContext('2d'), p = new Pen(t), mid = clipW / 2;
    t.clearRect(0, 0, n, n); p.sil = '#0b0e12'; p.shade = p.open = true; const steps = Math.max(1, Math.ceil(len / (wear ? 0.14 : 0.07)));
    for (let i = 0; i <= steps; i += body ? steps : 1) { const u = i / steps; p.grow = i ? 0.01 : 0.07; p.far = i === steps; aim(t, mid, mid, ppm, L.x * len * u, L.y * len * u, () => draw(p, u, sun)); }
    if (body) aim(t, mid, mid, ppm, 0, 0, () => { const [a, b] = body, x = -sun[0] * len, y = -sun[1] * len, u = x < 0 ? -a : a, v = y < 0 ? -b : b; p.grow = 0; p.poly([-u, -v, u, -v, u + x, y - v, u + x, v + y, x - u, v + y, -u, v], INK); });   // what lies between its foot and its top
    g.imageSmoothingEnabled = false; for (const [dx, dy, a] of wear ? (ppm < 16 ? [[0, 0, 0.47]] : [[0, 0, 0.3], [0.06, 0.04, 0.24]]) : [[0, 0, 0.2], [0.05, 0.02, 0.12], [-0.03, 0.05, 0.12]]) { const w = dx && body ? Math.min(n, 2 * Math.ceil((body[0] + len + 0.6) * ppm)) : n, o = (n - w) >> 1; g.globalAlpha = a; g.drawImage(spare, o, o, w, w, x0 + o + Math.round(dx * ppm), y0 + o + Math.round(dy * ppm), w, w); } g.globalAlpha = 1; g.imageSmoothingEnabled = true;   // whole pixels, or it takes four times as long
  }
  // Its middle at x, y. k: screen px for a px of the picture.
  blit(ctx, e, x, y, k, turn) {
    this.drawn++; const w = e.w * k, h = e.h * k, u = e.dx * k, v = e.dy * k; if (Math.abs(turn) < 0.012) { ctx.drawImage(e.cv, e.x, e.y, e.w, e.h, x + u, y + v, w, h); return; }
    ctx.save(); ctx.translate(x, y); ctx.rotate(turn); ctx.drawImage(e.cv, e.x, e.y, e.w, e.h, u, v, w, h); ctx.restore();
  }
  // Too many new pictures in this frame: is there one of the same thing in another size? sizes: px a metre. at: its key for a size. cost: a vehicle takes as long as two men
  other(sizes, at, cost = 1) { if (this.fresh + cost <= this.most) return null; for (const s of sizes) { const e = this.items.get(at(s)); if (e && e.have) { e.used = this.frame; this.lent++; return e; } } return null; }
  has(key) { const e = this.items.get(key); return e && e.have; }
  // x, y in screen px, scale = px per metre to draw at, dpr = device px per screen px. bold: with a firmer edge. bare: without his shadow, as he is drawn once more over crowns, smoke and the night. There ours get a thin pale coat, or they sink into the dark.
  soldier(ctx, x, y, facing, scale, dpr, side, gun, pose, variant = 0, bold = false, bare = false) {
    const a = ((facing % TAU) + TAU) % TAU, i = Math.round(a / TAU * HEADINGS) % HEADINGS, px = scale * dpr; let turn = a - i * TAU / HEADINGS; if (turn > Math.PI) turn -= TAU; if (px <= 14) turn = 0;
    // They come in the same order in every frame, so most look as the one with this number did in the last. Then no key is made for him, which took longer than drawing him.
    const o = this.row[this.nth++] ||= {}; if (o.e && o.e.have && o.px === px && o.pose === pose && o.gun === gun && o.side === side && o.variant === variant && o.bold === bold && o.bare === bare && o.i === i) { o.e.used = this.frame; this.blit(ctx, o.e, x, y, o.metres * scale / o.e.cell, turn); return; }
    const up = heightOf(pose), tall = Math.min(up * this.light.len, 1.35) / this.light.len, metres = up > 0.9 ? 3.6 : 3.1, ppm = this.size(px);
    const look = q => (q < 14 ? plain(side, variant) : variant), at = q => `${side}${look(q)}${gun}${pose}${q}${bold ? 'b' : ''}${bare ? 'n' : ''}|${i}`, key = at(ppm), cell = Math.ceil(metres * ppm), was = this.has(key) ? null : this.other(MEN, at);
    const e = was || this.entry(key, cell, cell, ({ g }) => {
      const draw = (p, lx, ly) => figure(p, side, gun, pose, look(ppm), lx, ly, ppm);
      this.render(g, cell / 2, cell / 2, ppm, i * TAU / HEADINGS, tall, draw, cell, { line: bold ? 0.045 : 0.022, bare, wash: bare && side === 'blue' ? 'rgba(226,236,220,0.34)' : null, cast: up > 0.3 ? (p, t) => slice(p, side, gun, pose, look(ppm), t, ppm) : null });
    }, 1);
    if (was) o.e = null; else Object.assign(o, { e, px, pose, gun, side, variant, bold, bare, i, metres }); this.blit(ctx, e, x, y, metres * scale / e.cell, turn);
  }
  part(ctx, x, y, angle, scale, dpr, key, metres, lift, draw, o) {
    const ppm = this.size(scale * dpr, CARS), a = ((angle % TAU) + TAU) % TAU, i = Math.round(a / TAU * HEADINGS) % HEADINGS, at = q => `${key}${q}|${i}`, name = at(ppm); let turn = a - i * TAU / HEADINGS; if (turn > Math.PI) turn -= TAU;
    const cell = Math.ceil(metres * ppm), e = (!this.has(name) && this.other(CARS, at, 2)) || this.entry(name, cell, cell, ({ g }) => this.render(g, cell / 2, cell / 2, ppm, i * TAU / HEADINGS, lift, (p, lx, ly) => { p.px = ppm; draw(p, lx, ly); }, cell, o && o(ppm < 16)), 2);
    this.blit(ctx, e, x, y, metres * scale / e.cell, turn);
  }
  // Hull and turret turn apart from each other. Where they have to be one picture they are put together on a canvas of their own, and that is kept until one of them turns.
  // n: px wide, with room to spare. parts: [bank, how it is laid on], the first is the largest. What was made with a picture lent from another size is made again.
  joined(ctx, x, y, key, n, dpr, parts, draw) {
    key += `|${n}|${dpr}`; let c = this.sheets.get(key); const half = n / dpr / 2; this.sheets.delete(key);
    if (!c || c.lent) {
      if (!c && this.sheets.size >= SHEETS) { const [old] = this.sheets.keys(); c = this.sheets.get(old); this.sheets.delete(old); }
      const r = new Ruler(n, n), { lent } = this; r.scale(dpr, dpr); draw(parts[0][0], r, half); const [u, v, w, h] = r.whole(); c ||= makeCanvas(w, h); c.width = w; c.height = h; c.at = [u / dpr, v / dpr];
      const g = c.getContext('2d'); g.translate(-u, -v); g.scale(dpr, dpr); for (const [bank, how] of parts) { g.globalCompositeOperation = how; draw(bank, g, half); } c.lent = this.lent > lent;
    }
    this.sheets.set(key, c); ctx.drawImage(c, x - half + c.at[0], y - half + c.at[1], c.width / dpr, c.height / dpr); this.drawn++;
  }
  // Ammunition boxes on the ground, as they come off a truck. n: how many are left of the stack.
  crates(ctx, x, y, angle, scale, dpr, side, n = 6) {
    const k = clamp(Math.round(n), 1, 6), wood = side === 'red' ? '#7d6a3e' : '#7f8a63'; this.part(ctx, x, y, angle, scale, dpr, `crates${side}${k}`, 4.2, 0.32, p => {
      CRATES.slice(0, k).forEach(([a, b, r], i) => { const g = p.g; g.save(); g.translate(a, b); g.rotate(r); p.box(-0.46, -0.29, 0.92, 0.58, 0.04, tone(wood, 0.92 + (i % 3) * 0.1)); if (!p.sil) { p.line([-0.4, 0, 0.4, 0], 0.05, tone(wood, 0.6)); for (const e of [-0.3, 0.3]) p.line([e, -0.26, e, 0.26], 0.06, tone(wood, 1.4)); } g.restore(); });
    });
  }
  // state: 'ok' | 'immobile' | 'abandoned' | 'destroyed'. variant: any number, it says how the thing is packed and painted.
  vehicle(ctx, x, y, heading, turret, scale, dpr, side, type, state = 'ok', variant = 0, bare = false, whole = false) {
    const s = VEHICLE_SHAPE[type] || VEHICLE_SHAPE.mrap;
    if (bare && !whole) {                                     // see-through, or the hull shows through the turret
      this.joined(ctx, x, y, [type, side, state, variant, heading, turret, scale].join(), Math.ceil((Math.max(s.half, Math.abs(s.pivot) + s.reach) + 0.5) * scale * dpr) * 2, dpr, [[this, 'source-over']], (k, g, m) => k.vehicle(g, m, m, heading, turret, scale, dpr, side, type, state, variant, true, true)); return;
    }
    const t = HULL[type] ? type : 'mrap', gone = state === 'destroyed', c = gone ? PAINT.burnt : PAINT[side], set = variant & 1;
    const o = { st: state, side, set, seed: variant, mud: gone ? ASH : this.mud }, key = `v${t}${side}${state}${t === 'technical' ? variant % CIVIL.length : set}${bare ? 'n' : ''}`, coat = (seed, wear, body) => small => ({ body, line: small && wear[0] < 4 ? 0.055 : 0.02, bare, wear, burnt: gone ? (wear[0] > 4 ? 2 : 1) : 0, skin: skinOf(c, seed + set, 3.6, 1.6, small, wear[0] < 4 ? 0.36 : 0.6) });
    this.part(ctx, x, y, heading, scale, dpr, key + 'h', s.half * 2 + s.tall * this.light.len * 1.4 + 0.6, s.tall * 0.85, (p, lx, ly) => HULL[t](p, c, lx, ly, o), coat(3, [4.3, 1.9], s.body));
    if (!TURRET[t]) return; let px = x + Math.cos(heading) * s.pivot * scale, py = y + Math.sin(heading) * s.pivot * scale, ta = turret;
    if (gone) { ta += 0.35; px += Math.sin(heading) * 0.35 * scale; py -= Math.cos(heading) * 0.35 * scale; }  // knocked off its ring
    this.part(ctx, px, py, ta, scale, dpr, key + 't', s.reach * 2 + 0.8, 0.5, (p, lx, ly) => { p.top = true; TURRET[t](p, c, lx, ly, o); }, coat(11, [2.8, 1.75], s.top));
  }
  radar(ctx, x, y, angle, scale, dpr, side) { this.part(ctx, x, y, angle, scale, dpr, 'dish' + side, 3.2, 0.5, (p, lx, ly) => dish(p, PAINT[side], lx, ly), () => ({ line: 0.03 })); }
  drone(ctx, x, y, scale, side, time) {
    const s = Math.max(0.5 * scale, 7), L = this.light, base = ctx.globalAlpha, c = side === 'blue' ? '#dfe7ea' : '#4b3524',
      b = side === 'blue' ? '#4d8fd6' : '#e58a2c';
    ctx.save(); ctx.globalAlpha = base * 0.28; ctx.fillStyle = '#0d0f0c';
    ctx.beginPath(); ctx.ellipse(x + L.x * s * 2.2, y + L.y * s * 2.2, s * 1.05, s * 0.9, 0, 0, TAU); ctx.fill();
    ctx.globalAlpha = base; ctx.strokeStyle = '#1c1f1a'; ctx.lineWidth = Math.max(1.4, s * 0.17); ctx.lineCap = 'round'; ctx.beginPath();
    for (const [i, j] of [[1, 1], [1, -1]]) { ctx.moveTo(x - i * s * 0.7, y - j * s * 0.7); ctx.lineTo(x + i * s * 0.7, y + j * s * 0.7); }
    ctx.stroke();
    ctx.fillStyle = 'rgba(235,238,232,0.32)'; ctx.beginPath();
    for (const [i, j] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      ctx.moveTo(x + i * s * 0.7 + s * 0.42, y + j * s * 0.7); ctx.arc(x + i * s * 0.7, y + j * s * 0.7, s * 0.42, 0, TAU);
    }
    ctx.fill();
    ctx.strokeStyle = 'rgba(28,31,26,0.7)'; ctx.lineWidth = Math.max(0.8, s * 0.07); ctx.beginPath();
    for (const [i, j, k] of [[1, 1, 0], [1, -1, 1], [-1, 1, 2], [-1, -1, 3]]) {
      const a = time * 31 + k, cx = Math.cos(a) * s * 0.4, cy = Math.sin(a) * s * 0.4; ctx.moveTo(x + i * s * 0.7 - cx, y + j * s * 0.7 - cy);
      ctx.lineTo(x + i * s * 0.7 + cx, y + j * s * 0.7 + cy);
    }
    ctx.stroke();
    ctx.fillStyle = c; ctx.beginPath(); ctx.roundRect(x - s * 0.34, y - s * 0.26, s * 0.68, s * 0.52, s * 0.14); ctx.fill();
    ctx.fillStyle = b; ctx.fillRect(x - s * 0.1, y - s * 0.26, s * 0.2, s * 0.52);
    ctx.restore();
  }
}

// ---------- choosing a pose ----------
// `gait` counts metres walked, so feet follow the ground instead of the clock.
export function poseOf(s, gait, speed, time) {
  switch (s.state) {
    case 'dead': return 'dead' + (Math.abs(seedOf(s.id)) % 3);
    case 'down': return 'down';
    case 'surrendered': return 'yield';
  }
  if ((s.state === 'panicked') && !s.moving) return 'cower';
  if (s.stance === 'prone') return speed > 0.12 ? 'crawl' + (Math.floor(gait / 0.45) & 1) : 'prone';
  if (speed > 0.25) return (speed > 3 ? 'run' : 'walk') + (Math.floor(Math.abs(gait) / (speed > 3 ? 0.42 : 0.28)) % 6);
  const fires = s.firingUntil > time; if (s.stance === 'crouch') return fires ? 'crouchaim' : 'crouch';
  return fires ? 'aim' : 'stand';
}
export const gunOf = s => {
  const k = s.weapon && s.weapon.key; return k && GUNS.has(k) ? k : s.side === 'red' ? 'rifle' : 'carbine';
};
const GUNS = new Set(['carbine', 'rifle', 'smg', 'shotgun', 'lmg', 'gpmg', 'dmr', 'sniper', 'rpg', 'atgm', 'mortar']);
// What a man wears, the same as long as he lives, see LOOKS in men.js. Five of ours who stand side by side in a squad are never five copies. job: the kind of his squad, only asked for ours.
// Of his people those who were never trained came in what they had at home. The remainder by three says who carries a pack, and the line round him counts on it.
export const variantOf = (s, job = null) => {
  const n = Math.abs(seedOf(s.id) >> 3); if (s.side === 'blue') return (s.slot === undefined ? n : s.slot + Math.abs(seedOf(s.squadId) >> 3)) % 4 + (s.rank >= 3 ? 4 : job === 'engineer' ? 8 : 0);
  return n % 3 + (s.xp < 0.25 ? 6 + 3 * (n >> 4 & 1) : s.rank >= 3 ? 3 : 0);
};

// ---------- symbols ----------
// Shapes in a box from -1 to 1. The same drawing is used solid for own units and in pencil for contacts.
const box = [[-1, -0.7], [1, -0.7], [1, 0.7], [-1, 0.7], [-1, -0.7]];
const oval = (rx, ry, n = 14) => Array.from({ length: n + 1 }, (_, i) => [Math.cos(i / n * TAU) * rx, Math.sin(i / n * TAU) * ry]);
export const SYMBOLS = {
  infantry: { lines: [box, [[-1, -0.7], [1, 0.7]], [[-1, 0.7], [1, -0.7]]] },
  assault: { lines: [box, [[-1, -0.7], [1, 0.7]], [[-1, 0.7], [1, -0.7]], [[-0.3, -1], [0, -1.25], [0.3, -1]]] },
  mg: { lines: [box, [[0, 0.45], [0, -0.45]], [[-0.24, -0.2], [0, -0.48], [0.24, -0.2]], [[-0.42, 0.45], [0.42, 0.45]]] },
  sniper: { lines: [oval(0.72, 0.72), [[-1, 0], [-0.3, 0]], [[0.3, 0], [1, 0]], [[0, -1], [0, -0.3]], [[0, 0.3], [0, 1]]] },
  at: { lines: [box, [[-0.7, 0.68], [0, -0.45], [0.7, 0.68]]] },
  mortar: { lines: [box, oval(0.2, 0.2, 8).map(([x, y]) => [x, y + 0.34]), [[0, 0.14], [0, -0.5]], [[-0.22, -0.26], [0, -0.52], [0.22, -0.26]]] },
  vehicle: { lines: [[[-1, 0.42], [-1, -0.2], [-0.35, -0.2], [-0.1, -0.7], [0.6, -0.7], [1, -0.2], [1, 0.42], [-1, 0.42]],
    oval(0.24, 0.24, 8).map(([x, y]) => [x - 0.55, y + 0.5]), oval(0.24, 0.24, 8).map(([x, y]) => [x + 0.55, y + 0.5])] },
  // an army lorry: cloth over hoops, an upright cab, a flat bonnet and three wheels. In pencil by its lines, printed as a solid shape (lorrySign)
  truck: { lines: [[[-1, 0.2], [-1, -0.62], [0.08, -0.62], [0.08, 0.2]], [[-0.64, -0.6], [-0.64, 0.18]], [[-0.28, -0.6], [-0.28, 0.18]], [[0.08, -0.44], [0.52, -0.44], [0.62, -0.1], [1, -0.06], [1, 0.2], [-1, 0.2]],
    ...[-0.72, -0.28, 0.66].map(k => oval(0.18, 0.18, 8).map(([x, y]) => [x + k, y + 0.42]))] },
  tank: { lines: [box, oval(0.62, 0.36)] },
  engineer: { lines: [box, [[-0.6, 0.35], [-0.6, -0.3], [0.6, -0.3], [0.6, 0.35]], [[0, -0.3], [0, 0.35]]] },
  drone: { lines: [box, [[-0.65, -0.1], [0, 0.3], [0.65, -0.1]], [[-0.3, -0.35], [0.3, -0.35]]] },
  aa: { lines: [box, Array.from({ length: 11 }, (_, i) => [-Math.cos(i / 10 * Math.PI) * 0.8, 0.7 - Math.sin(i / 10 * Math.PI) * 1.2]), oval(0.48, 0.2, 12).map(([x, y]) => [x, y + 0.24])] },   // the dome of air defence over the tracks of armour
  cmdv: { lines: [box, [[-0.4, 0.42], [-0.4, -0.5], [0.5, -0.24], [-0.4, 0.02]], ...[-0.55, 0.55].map(k => oval(0.2, 0.2, 8).map(([x, y]) => [x + k, y + 0.94]))] }, // the command flag, on wheels
  battery: { lines: [box, oval(0.26, 0.26, 10), oval(0.13, 0.13, 8)] },
  rockets: { lines: [box, oval(0.2, 0.2, 8).map(([x, y]) => [x, y + 0.3]), [[-0.42, 0.02], [0, -0.42], [0.42, 0.02]], [[-0.42, -0.14], [0, -0.58], [0.42, -0.14]]] },
  gunship: { lines: [box, [[0, 0], [-0.72, -0.36], [-0.72, 0.36], [0.72, -0.36], [0.72, 0.36], [0, 0]]] },                                 // the bow tie of rotary wings
  uav: { lines: [box, [[-0.78, -0.06], [0.78, -0.06]], [[0, -0.4], [0, 0.42]], [[-0.26, 0.42], [0.26, 0.42]]] },                                         // long thin wings and a small tail
  patriot: { lines: [box, Array.from({ length: 11 }, (_, i) => [-Math.cos(i / 10 * Math.PI) * 0.8, 0.7 - Math.sin(i / 10 * Math.PI) * 1.2]), [[0, 0.55], [0, -0.16]], [[-0.22, 0.08], [0, -0.16], [0.22, 0.08]]] },   // the dome of air defence, and a missile under it
  command: { lines: [box, [[-0.4, 0.5], [-0.4, -0.5], [0.5, -0.22], [-0.4, 0.05]]] },
  unknown: { lines: [], text: '?' },
};
export function symbolFor(type) {
  const d = UNIT_TYPES[type]; if (!d) return type === 'truck' ? type : 'unknown';
  if (type === 'assault' || type === 'engineer' || type === 'drone' || type === 'command' || type === 'aa' || type === 'cmdv' || type === 'truck') return type;
  return SYMBOLS[d.role] ? d.role : 'infantry';
}
// The lorry as a sign in one colour, 2 s wide: cloth with its hoops, cab, bonnet and three wheels. The gaps never close, however small it gets.
export function lorrySign(ctx, x, y, s, color = ctx.strokeStyle, dir = 1) {
  const X = v => x + v * s * dir, Y = v => y + v * s, gap = Math.max(0.075, 0.6 / s), wide = (1.08 - 2 * gap) / 3, was = ctx.fillStyle; ctx.fillStyle = color; ctx.beginPath();
  const poly = pts => { pts.forEach(([a, b], i) => (i ? ctx.lineTo(X(a), Y(b)) : ctx.moveTo(X(a), Y(b)))); ctx.closePath(); };
  for (let i = 0; i < 3; i++) { const a = -1 + i * (wide + gap); poly([[a, -0.58], [a + wide, -0.58], [a + wide, 0.12], [a, 0.12]]); }
  poly([[0.08 + gap, 0.12], [0.08 + gap, -0.42], [0.55, -0.42], [0.66, -0.12], [1, -0.08], [1, 0.12]]); if (s > 6) poly([[0.13 + gap, -0.3], [0.13 + gap, -0.1], [0.53, -0.1], [0.47, -0.3]]);   // the window is a hole
  ctx.fill('evenodd'); ctx.beginPath(); for (const k of [-0.74, -0.3, 0.66]) { ctx.moveTo(X(k) + 0.2 * s, Y(0.4)); ctx.arc(X(k), Y(0.4), 0.2 * s, 0, TAU); } ctx.fill(); ctx.fillStyle = was;
}
// A crew without its vehicle keeps the old sign, struck out, as on the tiles beside the field. q: a squad.
export function strikeOut(ctx, q, x, y, s) {
  if (!q.dismounted) return; ctx.save(); ctx.lineCap = 'round'; for (const [color, w] of [['#14160f', 4.4], ['#ff7a5c', 2]]) { ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x - s, y + s * 0.8); ctx.lineTo(x + s, y - s * 0.8); ctx.stroke(); } ctx.restore();
}
export function strokeSymbol(ctx, kind, x, y, s) {
  if (kind === 'truck') { lorrySign(ctx, x, y, s); return; }
  const sym = SYMBOLS[kind] || SYMBOLS.unknown; ctx.beginPath();
  for (const l of sym.lines) l.forEach(([a, b], i) => (i ? ctx.lineTo(x + a * s, y + b * s) : ctx.moveTo(x + a * s, y + b * s)));
  ctx.stroke();
}
