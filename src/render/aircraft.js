// Everything that flies over a battlefield, seen from above: attack helicopters with their rotor and shadow, jets that are gone before
// you have looked up, and what is left of them when they come down. The smoke, the dust and the tracers belong to effects.js.
//
// The simulation says where they are (battle.aircraft, battle.crashes). Everybody on the field sees and hears aircraft, so both sides'
// may always be drawn. x and y are the spot on the ground below, z the height: it is told by the shadow, which lies off to one side and
// comes nearer when the thing comes down.
import { TAU, clamp, lerp, angleDiff } from '../core/math.js';
import { PAINT, Pen, plate, tone } from './sprites.js';
import { makeCanvas } from './pencil.js';

export const ROTOR = 7.3, BADLY_HIT = 48;           // metres from the mast to the tip of a blade; hit points under which a helicopter smokes and goes home
const TURNS = 16, SIZES = [4, 8, 16], CELL = 19;    // headings a picture is made for, px per metre, metres of room round the middle
const SPIN = 15.5;                                  // radians a second. A real one turns faster, but on a screen that looks as if it stands still
const COAL = { ...PAINT.burnt, mark: '#3b3733' };
// Aircraft are a shade darker than the ground vehicles of their side: they stand against lit fields and roofs.
const COAT = { blue: { ...PAINT.blue, hull: '#7f8a86', dark: '#4d5654' }, red: { ...PAINT.red, hull: '#5d4a33', dark: '#372c1d' } };

// ---------- the drawings, in metres, nose along +x, the mast or the middle at 0, 0 ----------
function helicopter(p, c, lx, ly, side, wreck) {
  const wide = side === 'red' ? 0.82 : 0.62;
  p.poly([-1.8, -0.44, -7.7, -0.17, -7.7, 0.17, -1.8, 0.44], tone(c.hull, 0.92)); p.line([-2, 0, -7.6, 0], 0.07, tone(c.hull, 1.18));
  p.box(-7.25, -1.45, 0.6, 2.9, 0.08, tone(c.hull, 0.85)); p.poly([-7.0, -0.09, -8.6, -0.16, -8.6, 0.12, -7.0, 0.09], tone(c.hull, 1.1));   // stabiliser and fin
  p.limb([-8.15, 0.34, -8.15, 0.34], 0.2, '#22231f'); p.limb([-8.95, 0.36, -7.35, 0.36], 0.1, '#2a2b26');                                 // tail rotor
  for (const s of [-1, 1]) {
    p.poly([0.35, s * 0.5, -0.05, s * 2.55, -0.85, s * 2.55, -1.15, s * 0.5], tone(c.hull, s * ly > 0 ? 1.1 : 0.82));
    p.box(-1.25, s * 1.68 - 0.29, 2.0, 0.58, 0.24, c.dark); p.oval(0.72, s * 1.68, 0.12, 0.24, '#17180f');                                 // rocket pods
    p.limb([-0.95, s * 2.55, 0.65, s * 2.55], 0.17, tone(c.dark, 1.3));
    if (!wreck) p.box(-0.72, s * 1.16 - 0.17, 0.46, 0.34, 0.02, c.mark);
  }
  p.limb([4.0, 0, 6.0, 0], 0.13, '#1f201b');                                                                                              // the gun under the nose
  plate(p, [4.9, -0.24, 4.2, -wide * 0.82, 1.9, -wide, -1.9, -wide, -2.4, -0.42, -2.4, 0.42, -1.9, wide, 1.9, wide, 4.2, wide * 0.82, 4.9, 0.24], 0.3, 0.16, c.hull, lx, ly);
  for (const s of [-1, 1]) { p.box(-1.75, s * (wide + 0.12) - 0.3, 2.35, 0.6, 0.2, tone(c.hull, s * ly > 0 ? 1.06 : 0.76)); p.oval(-1.78, s * (wide + 0.12), 0.13, 0.2, '#15150f'); }
  if (side === 'red') { p.oval(3.55, -0.3, 0.62, 0.36, c.glass); p.oval(3.55, 0.3, 0.62, 0.36, c.glass); p.oval(2.3, 0, 0.62, 0.5, c.glass); }
  else { p.oval(3.4, 0, 0.82, 0.37, c.glass); p.oval(1.95, 0, 0.64, 0.42, c.glass); }
  if (!p.sil && !wreck) { p.oval(3.5 + lx * 0.2, ly * 0.14, 0.3, 0.1, 'rgba(225,238,242,0.5)'); p.oval(2.05 + lx * 0.2, ly * 0.16, 0.22, 0.1, 'rgba(225,238,242,0.4)'); }
  if (!wreck) p.box(-4.9, -0.36, 0.75, 0.72, 0.03, c.mark);
  p.oval(0, 0, 0.44, 0.44, '#2b2c27'); p.oval(0, 0, 0.2, 0.2, '#55574d');
}
function jet(p, c, lx, ly, side) {
  const back = side === 'red' ? -5.6 : -4.6;                                                                                              // swept, or almost straight like an attack aircraft of the west
  for (const s of [-1, 1]) {
    p.poly([2.2, s * 0.7, back + 2.4, s * 5.1, back + 0.7, s * 5.2, -3.7, s * 0.7], tone(c.hull, s * ly > 0 ? 1.12 : 0.9));
    p.poly([-4.6, s * 0.4, -6.9, s * 2.3, -7.7, s * 2.3, -6.8, s * 0.4], tone(c.hull, s * ly > 0 ? 1.05 : 0.84));
    p.limb([-0.6, s * 2.7, 1.5, s * 2.7], 0.3, tone(c.dark, 1.1)); p.poly([-4.7, s * 0.72, -6.9, s * 1.05, -6.9, s * 0.86, -4.9, s * 0.62], tone(c.dark, 1.2));
    p.line([back + 2.0, s * 4.4, back + 1.0, s * 4.4], 0.5, c.mark);
  }
  plate(p, [8.1, 0, 6.2, -0.42, 2.6, -0.85, -5.9, -0.78, -7.0, -0.5, -7.0, 0.5, -5.9, 0.78, 2.6, 0.85, 6.2, 0.42, 8.1, 0], 0.4, 0.24, c.hull, lx, ly);
  p.oval(4.3, 0, 1.15, 0.36, c.glass); if (!p.sil) p.oval(4.5 + lx * 0.2, ly * 0.14, 0.5, 0.1, 'rgba(225,238,242,0.55)');
  for (const s of [-1, 1]) p.oval(-6.95, s * 0.32, 0.2, 0.26, '#17150f');
}
const DRAW = { gunship: helicopter, jet };

export class Skies {
  // light: { x, y, len }, the sun of the terrain
  constructor(light) { this.light = light || { x: 0.6, y: 0.8, len: 1 }; this.pics = new Map(); this.seen = new Map(); this.list = []; }
  dispose() { for (const c of this.pics.values()) { c.width = 1; c.height = 1; } this.pics.clear(); this.seen.clear(); this.list = []; }

  picture(kind, side, look, ppm, i) { // look: 'ok' | 'wreck' | 'shade'
    const key = `${kind}${look === 'shade' ? '' : side}${look}${ppm}|${i}`; let cv = this.pics.get(key); if (cv) return cv;
    cv = makeCanvas(CELL * ppm, CELL * ppm); const g = cv.getContext('2d'), a = i * TAU / TURNS, L = this.light, c = Math.cos(a), s = Math.sin(a), lx = -(L.x * c + L.y * s), ly = -(-L.x * s + L.y * c),
      coat = look === 'wreck' ? COAL : COAT[side] || COAT.blue, p = new Pen(g), draw = DRAW[kind] || jet, wreck = look === 'wreck';
    g.save(); g.translate(CELL * ppm / 2, CELL * ppm / 2); g.rotate(a); g.scale(ppm, ppm);
    p.sil = look === 'shade' ? '#0d0f0c' : 'rgb(20,21,17)'; p.grow = look === 'shade' ? 0.05 : 0.09; draw(p, coat, lx, ly, side, wreck);
    if (look !== 'shade') { p.sil = null; p.grow = 0; draw(p, coat, lx, ly, side, wreck); }
    g.restore(); this.pics.set(key, cv); return cv;
  }
  blit(ctx, kind, side, look, x, y, heading, scale, dpr) {
    // A shadow is one small picture that is turned: drawn far too large it gets the soft edge it should have.
    const ppm = look === 'shade' ? 4 : SIZES.find(s => scale * dpr <= s * 1.3) || SIZES[SIZES.length - 1], a = ((heading % TAU) + TAU) % TAU, i = look === 'shade' ? 0 : Math.round(a / TAU * TURNS) % TURNS, cv = this.picture(kind, side, look, ppm, i), size = CELL * scale;
    ctx.save(); ctx.translate(x, y); ctx.rotate(a - i * TAU / TURNS); ctx.drawImage(cv, -size / 2, -size / 2, size, size); ctx.restore();
  }

  // Glides between two steps of the simulation. ticked: the battle has moved on since the last frame, u: how far this frame is on the way to the next step.
  follow(aircraft, ticked, u, dt) {
    this.list = []; const now = new Set();
    for (const a of aircraft || []) {
      now.add(a.id); let m = this.seen.get(a.id);
      if (!m) this.seen.set(a.id, m = { x: a.x, y: a.y, z: a.z, h: a.heading, fx: a.x, fy: a.y, fz: a.z, fh: a.heading, tx: a.x, ty: a.y, tz: a.z, th: a.heading, age: 0 });
      if (ticked && (a.x !== m.tx || a.y !== m.ty || a.heading !== m.th || a.z !== m.tz)) {
        const far = Math.hypot(a.x - m.x, a.y - m.y) > 32; m.fx = far ? a.x : m.x; m.fy = far ? a.y : m.y; m.fz = m.z; m.fh = m.h; m.tx = a.x; m.ty = a.y; m.tz = a.z; m.th = a.heading;
      }
      m.x = lerp(m.fx, m.tx, u); m.y = lerp(m.fy, m.ty, u); m.z = lerp(m.fz, m.tz, u); m.h = m.fh + angleDiff(m.fh, m.th) * u; m.age += dt; this.list.push({ a, m });
    }
    for (const id of this.seen.keys()) if (!now.has(id)) this.seen.delete(id);
  }
  // The same from a recording, which already gives the place at any moment.
  show(aircraft) { this.list = (aircraft || []).map(a => ({ a: { hp: 100, tx: a.x, ty: a.y, ...a }, m: { x: a.x, y: a.y, z: a.z, h: a.heading, age: 9 } })); }

  // Size on the screen: like the vehicles they shrink more slowly than the map, and height brings them a little nearer to the eye.
  static scale(s, z) { return (s >= 5 ? s : 5 * Math.pow(s / 5, 0.6)) * (1 + Math.min(80, Math.max(0, z)) / 210); }
  shadowAt(m) { const d = Math.min(1.1, this.light.len || 1) * m.z * (m.z > 40 ? 0.42 : 0.62); return { x: m.x + this.light.x * d, y: m.y + this.light.y * d }; }

  // On the ground, over the roofs: dark and quick for a jet, with the flicker of the blades for a helicopter.
  shadows(ctx, xf, dpr, time, night = 0) {
    const base = ctx.globalAlpha;
    for (const { a, m } of this.list) {
      const q = this.shadowAt(m), x = xf.ox + q.x * xf.scale, y = xf.oy + q.y * xf.scale, s = Skies.scale(xf.scale, 0) * (a.kind === 'jet' ? 1.12 : 1), k = (a.kind === 'jet' ? 0.42 : 0.4) * (1 - night * 0.55); ctx.globalAlpha = base * k;
      this.blit(ctx, a.kind, a.side, 'shade', x, y, m.h, s, dpr);
      if (a.kind === 'gunship') { ctx.globalAlpha = base * k * 0.4; ctx.fillStyle = '#0d0f0c'; ctx.beginPath(); ctx.arc(x, y, ROTOR * s, 0, TAU); ctx.fill(); this.blades(ctx, x, y, s, a, time, '#0d0f0c', base * k * 0.7); }
    }
    ctx.globalAlpha = base;
  }
  blades(ctx, x, y, s, a, time, color, alpha) {
    const n = a.side === 'red' ? 5 : 4, turn = time * SPIN * (a.state === 'falling' ? 0.45 : 1) * (a.side === 'red' ? -1 : 1), R = ROTOR * s; ctx.save(); ctx.strokeStyle = color; ctx.lineCap = 'butt';
    for (const [lag, k] of [[0.3, 0.16], [0.2, 0.28], [0.1, 0.45], [0, 1]]) { // each blade drags a little of its own blur along
      ctx.globalAlpha = alpha * k; ctx.lineWidth = Math.max(1, s * (lag ? 0.62 : 0.4)); ctx.beginPath();
      for (let i = 0; i < n; i++) { const q = turn - lag * (a.side === 'red' ? -1 : 1) + i * TAU / n; ctx.moveTo(x + Math.cos(q) * R * 0.08, y + Math.sin(q) * R * 0.08); ctx.lineTo(x + Math.cos(q) * R, y + Math.sin(q) * R); }
      ctx.stroke();
    }
    ctx.restore();
  }
  // The things themselves. alpha: a second, thinner coat at night, after the tint.
  draw(ctx, xf, dpr, time, alpha = 1) {
    const base = ctx.globalAlpha;
    for (const { a, m } of this.list) {
      const x = xf.ox + m.x * xf.scale, y = xf.oy + m.y * xf.scale, s = Skies.scale(xf.scale, m.z); ctx.globalAlpha = base * alpha; this.blit(ctx, a.kind, a.side, 'ok', x, y, m.h, s, dpr);
      if (a.kind !== 'gunship') continue;
      const R = ROTOR * s; ctx.globalAlpha = base * alpha * 0.1; ctx.fillStyle = '#e8ebe0'; ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.fill();
      ctx.globalAlpha = base * alpha * 0.34; ctx.strokeStyle = '#eef0e6'; ctx.lineWidth = Math.max(0.8, s * 0.09); ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.stroke();
      this.blades(ctx, x, y, s, a, time, '#171813', base * alpha * 0.72);
    }
    ctx.globalAlpha = base;
  }
  // Light of its own, drawn over the tint: engines of a jet, a small lamp at the tail so that a helicopter is not lost at night.
  lights(ctx, xf, time, night) {
    const base = ctx.globalAlpha; ctx.save(); ctx.globalCompositeOperation = 'lighter';
    const spot = (x, y, r, rgb, k) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, `rgba(${rgb},${k})`); g.addColorStop(1, `rgba(${rgb},0)`); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); };
    for (const { a, m } of this.list) {
      const s = Skies.scale(xf.scale, m.z), at = d => [xf.ox + m.x * xf.scale + Math.cos(m.h) * d * s, xf.oy + m.y * xf.scale + Math.sin(m.h) * d * s];
      if (a.kind === 'jet') { const [x, y] = at(-7.6); spot(x, y, Math.max(4, s * 1.9), '255,176,96', 0.75 * base); }
      else if (night > 0.25 && a.state !== 'falling') { const [x, y] = at(-7.9), on = (time * 1.1) % 1 < 0.16; spot(x, y, Math.max(3.5, s * (on ? 1.5 : 0.7)), a.side === 'blue' ? '150,200,255' : '255,140,90', (on ? 0.95 : 0.4) * base); }
    }
    ctx.restore();
  }
  // What came down: burnt, the tail broken off, the blades scattered.
  wreck(ctx, xf, dpr, c) {
    const s = Skies.scale(xf.scale, 0), x = xf.ox + c.x * xf.scale, y = xf.oy + c.y * xf.scale, base = ctx.globalAlpha; ctx.globalAlpha = base * 0.55; this.blit(ctx, c.kind, c.side, 'shade', x + this.light.x * s * 0.6, y + this.light.y * s * 0.6, c.heading, s, dpr); ctx.globalAlpha = base;
    if (c.kind === 'gunship') { // two pieces, not quite in line any more
      const cut = (from, to, turn) => { ctx.save(); ctx.translate(x, y); ctx.rotate(c.heading + turn); ctx.beginPath(); ctx.rect(from * s, -4 * s, (to - from) * s, 8 * s); ctx.clip(); ctx.rotate(-c.heading); ctx.translate(-x, -y); this.blit(ctx, c.kind, c.side, 'wreck', x, y, c.heading, s, dpr); ctx.restore(); };
      cut(-3.2, 9, 0); cut(-9.4, -3.6, 0.3); ctx.save(); ctx.strokeStyle = '#1b1a17'; ctx.lineWidth = Math.max(1, s * 0.34); ctx.lineCap = 'butt'; ctx.beginPath();
      for (const [q, l, d] of [[0.7, 6.6, 0], [2.5, 4.2, 0], [4.1, 5.2, 2.4], [5.3, 3.4, 0]]) { const a = c.heading + q; ctx.moveTo(x + Math.cos(a) * d * s, y + Math.sin(a) * d * s); ctx.lineTo(x + Math.cos(a) * (d + l) * s, y + Math.sin(a) * (d + l) * s); }
      ctx.stroke(); ctx.restore();
    } else this.blit(ctx, c.kind, c.side, 'wreck', x, y, c.heading, s, dpr);
  }
}
// Is it hurt badly enough to smoke?
export const smokes = a => a.state === 'falling' || (a.kind === 'gunship' && clamp(a.hp ?? 100, 0, 100) < BADLY_HIT);
