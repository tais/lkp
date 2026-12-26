// The figures and vehicles of the sprite bank as one flat shape in one colour, a little wider all round, and what can be
// made of it: only the line round it, or a small plain figure for when a man is a few pixels.
import { SpriteBank, Pen, VEHICLE_SHAPE } from './sprites.js';
import { makeCanvas } from './pencil.js';
import { TAU, clamp } from '../core/math.js';

// The bank paints at 8, 16 or 32 px a metre and stretches that. A line would be half as thick again at one zoom as at another, so lines are painted at the size they are shown.
const ROOM = 16 * 1024 * 1024;                               // canvas memory of the men of one bank of lines, a third of it for the parts of vehicles
const SHEETS = 24;                                           // vehicles whose line is kept, the one drawn longest ago goes first
const exact = ppm => Math.round(8 * Math.pow(1.12, Math.round(Math.log(clamp(ppm, 6, 44) / 8) / Math.log(1.12))) * 4) / 4;

export const WHEELS = new Set(['vehicle', 'tank', 'aa', 'cmdv', 'truck']);   // the kinds of report that are about a vehicle
export class RimBank extends SpriteBank {
  constructor(light, color, edge, hair = null) { super(light); this.dpr = 1; this.color = color; this.edge = edge; this.hair = hair; this.room = ROOM; } // edge: px, and 0 is the shape itself. hair: a thin second colour outside the line
  // The list of figures grows with every zoom. What nobody needed for the longest time goes, but never what this picture or the last one showed.
  begin() { super.begin(); if (this.bytes < this.room) return; for (const [k, e] of [...this.items].sort((a, b) => a[1].used - b[1].used)) { if (this.bytes < this.room * 0.7 || e.used >= this.frame - 1) break; this.items.delete(k); this.bytes -= e.bytes; e.cv.width = e.cv.height = 1; } }
  render(g, cx, cy, ppm, angle, lift, draw, clipW) {
    const p = new Pen(g); g.save(); g.beginPath(); g.rect(cx - clipW / 2, cy - clipW / 2, clipW, clipW); g.clip(); g.translate(cx, cy); g.rotate(angle); g.scale(ppm, ppm);
    for (const [c, px] of this.hair ? [[this.hair, this.edge + 0.8], [this.color, this.edge]] : [[this.color, this.edge]]) { p.sil = c; p.grow = px ? Math.max(0.04, px * this.dpr / ppm) : 0; draw(p, 0, 0); } g.restore();
  }
}
// Only that line, with nothing inside: it holds an old vehicle on sand while its paint fades.
export class LineBank extends RimBank {
  render(g, cx, cy, ppm, angle, lift, draw, clipW) {
    super.render(g, cx, cy, ppm, angle, lift, draw, clipW); const p = new Pen(g); p.sil = this.color; p.grow = 0;
    g.save(); g.beginPath(); g.rect(cx - clipW / 2, cy - clipW / 2, clipW, clipW); g.clip(); g.globalCompositeOperation = 'destination-out'; g.translate(cx, cy); g.rotate(angle); g.scale(ppm, ppm); draw(p, 0, 0); g.restore();
  }
}
// The line round somebody who is in sight. A man is painted once and kept. Hull and turret turn apart from each other, so
// a vehicle is laid on a sheet of its own, its inside is taken out of it, and the line that is left is kept until one of them turns.
export class EdgeBank extends LineBank {
  constructor(light, color, edge, hair) { super(light, color, edge, hair); this.outer = new RimBank(light, color, edge, hair); this.inner = new RimBank(light, color, 0); this.outer.room = this.inner.room = ROOM / 3; this.sheets = new Map(); }
  size(ppm) { return exact(ppm); }
  begin() { super.begin(); for (const k of [this.outer, this.inner]) { k.dpr = this.dpr; k.begin(); } }
  dispose() { super.dispose(); this.outer.dispose(); this.inner.dispose(); for (const c of this.sheets.values()) c.width = c.height = 1; this.sheets.clear(); }
  vehicle(ctx, x, y, heading, turret, scale, dpr, side, type, state) {
    const s = VEHICLE_SHAPE[type] || VEHICLE_SHAPE.mrap, r = Math.ceil((Math.max(s.half, Math.abs(s.pivot) + s.reach) + 0.6) * scale) + 4, n = Math.ceil(2 * r * dpr), key = `${type}${side}${heading.toFixed(2)}|${turret.toFixed(2)}|${(scale * dpr).toFixed(2)}`; let c = this.sheets.get(key);
    if (!c) {
      if (this.sheets.size >= SHEETS) { const [old] = this.sheets.keys(); c = this.sheets.get(old); this.sheets.delete(old); } else c = makeCanvas(n, n);
      c.width = c.height = n; const g = c.getContext('2d'); g.save(); g.scale(dpr, dpr); for (const [bank, how] of [[this.outer, 'source-over'], [this.inner, 'destination-out']]) { g.globalCompositeOperation = how; bank.vehicle(g, n / dpr / 2, n / dpr / 2, heading, turret, scale, dpr, side, type, state, 0); } g.restore();
    } else this.sheets.delete(key);
    this.sheets.set(key, c); ctx.drawImage(c, x - n / dpr / 2, y - n / dpr / 2, n / dpr, n / dpr); this.drawn++;
  }
}
// A man of a few pixels: one flat red shape with a hair of dark round it, so men who lie side by side can be counted.
export class PlainBank extends SpriteBank {
  constructor(light, color, dark) { super(light); this.dpr = 1; this.color = color; this.dark = dark; }
  size(ppm) { return exact(ppm); }
  render(g, cx, cy, ppm, angle, lift, draw, clipW) {
    g.save(); g.beginPath(); g.rect(cx - clipW / 2, cy - clipW / 2, clipW, clipW); g.clip(); g.translate(cx, cy); g.rotate(angle); g.scale(ppm, ppm);
    for (const [c, px] of [[this.dark, 0.9], [this.color, 0.1]]) { const p = new Pen(g); p.sil = c; p.grow = px * this.dpr / ppm; draw(p, 0, 0); } g.restore();
  }
}
// The figures themselves with a second thin coat of paint added to the first. Their clothes are dark, and from far away a
// dark man is a hole in the ground. Painted once and kept, so it costs nothing in a frame.
export class LightBank extends SpriteBank {
  render(g, cx, cy, ppm, angle, lift, draw, clipW, line) {
    super.render(g, cx, cy, ppm, angle, lift, draw, clipW, line); const c = Math.cos(angle), s = Math.sin(angle), L = this.light;
    g.save(); g.beginPath(); g.rect(cx - clipW / 2, cy - clipW / 2, clipW, clipW); g.clip(); g.translate(cx, cy); g.rotate(angle); g.scale(ppm, ppm); g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.25; draw(new Pen(g), -(L.x * c + L.y * s), L.x * s - L.y * c); g.restore();
  }
}

// People who are not in sight. From above a man is a dot, and from far away a red dot is nobody. So whoever is only
// remembered or reported is drawn from the side, like the figure on a sign: upright, on one knee or flat on the ground.
// Nobody who is really there looks like that. Pale, flat, and with a thin dark edge that holds on sand as well as in a wood.
// Vehicles stay as they are from above, with the tracks and the turret set apart. All of it is painted once and kept.
export const EDGE = '#4a3830', HOT = '#ffd75e';
const REAR = new Set(['#262219', '#1f1f1c', '#2c2f2b']);     // tracks, wheels and glass of an enemy vehicle, see PAINT in sprites.js
class FlatPen extends Pen {
  constructor(g, light, dark) { super(g); this.sil = light; this.dark = dark; }
  fill(c) { this.g.fillStyle = REAR.has(c) ? this.dark : this.sil; this.g.fill(); }
  inDark(draw) { const s = this.sil; this.sil = this.dark; draw(); this.sil = s; }
  box(x, y, w, h, r, c) { if (w > 4.5 && h < 0.7) this.inDark(() => super.box(x, y, w, h, r, c)); else super.box(x, y, w, h, r, c); }   // long and narrow: tracks and the plates over them
  line(pts, w, c) { this.inDark(() => this.limb(pts, w, c)); }
}
// Limbs as [width, x, y, x, y, ...] and a head [x, y], in px at the smallest size, looking to the right.
const MAN = {
  stand: { head: [0.3, -5.5], limbs: [[4, 0, -2.3, 0, 0.3], [2, -0.6, 0.6, -2.3, 6.1], [2, 0.6, 0.6, 2.4, 6.1], [1.7, 0.2, -2.7, 3.3, -2.5]], gun: [-1.2, -1, 0.92, -0.4] },
  crouch: { head: [0.7, -4.1], limbs: [[3.9, 0.1, -0.9, -0.5, 1.4], [2.1, -0.4, 2, 2.8, 1.5, 2.8, 5], [2.1, -0.6, 2.2, -2.8, 4.9], [1.7, 0.4, -1.2, 3.7, -1]], gun: [-0.6, 0, 0.97, -0.24] },
  prone: { head: [4.4, -1.1], limbs: [[3.5, 2, 0.9, -1.6, 1.4], [2.1, -2, 1.3, -7.8, 2.6], [2.1, -2, 1.3, -6.9, 0.1], [1.7, 2, 1.4, 5.2, 1.9]], gun: [3.6, 1.3, 1, -0.1] },
};
const LONG = { gpmg: [8.6, 1.9], lmg: [8, 1.7], sniper: [9.8, 1.2], dmr: [8.6, 1.2], smg: [5.4, 1.3], rpg: [9, 2.2], atgm: [9, 2.5], mortar: [6.5, 2.4] };   // px long and wide
export const MEN = { stand: [6, 8, 7], crouch: [7, 7, 6.5], prone: [10, 4, 4.5] };   // half their width, how far they reach up and down, px
export class ShadeBank extends SpriteBank {
  constructor(light, pale, dark) { super(light); this.dpr = 1; this.pale = pale; this.dark = dark; }
  render(g, cx, cy, ppm, angle, lift, draw, clipW) {
    const p = new Pen(g), q = new FlatPen(g, this.pale, this.dark); p.sil = EDGE; p.grow = Math.max(0.05, 0.8 * this.dpr / ppm);
    g.save(); g.beginPath(); g.rect(cx - clipW / 2, cy - clipW / 2, clipW, clipW); g.clip(); g.translate(cx, cy); g.rotate(angle); g.scale(ppm, ppm); draw(p, 0, 0); draw(q, 0, 0); g.restore();
  }
  // k: 1 is the smallest a man ever gets, 14 px from head to foot. hot: the mouse is on him.
  man(ctx, x, y, facing, k, stance, gun, hot) {
    const d = this.dpr, K = Math.max(4, Math.round(k * d * 8)) / 8, pose = MAN[stance] ? stance : 'stand', left = Math.cos(facing) < 0, W = 2 * Math.ceil(16 * K), H = 2 * Math.ceil(11 * K);
    const e = this.entry(`${pose}${gun}${left ? 'l' : 'r'}${K}${hot ? 'h' : ''}`, W, H, ({ g }) => {
      const m = MAN[pose], [len, wide] = LONG[gun] || [7.4, 1.3], [gx, gy, ux, uy] = m.gun, coat = (color, grow) => {
        g.fillStyle = g.strokeStyle = color; g.beginPath(); g.arc(m.head[0], m.head[1], 1.95 + grow, 0, TAU); g.fill();
        for (const [w, ...l] of m.limbs) { g.lineWidth = w + 2 * grow; g.beginPath(); g.moveTo(l[0], l[1]); for (let i = 2; i < l.length; i += 2) g.lineTo(l[i], l[i + 1]); g.stroke(); }
      };
      g.save(); g.translate(W / 2, H / 2); g.scale(left ? -K : K, K); g.lineCap = 'round'; g.lineJoin = 'round'; if (hot) coat(HOT, 2.7); coat(EDGE, 0.7); coat(this.pale, 0); g.strokeStyle = EDGE; g.lineWidth = wide; g.beginPath(); g.moveTo(gx, gy); g.lineTo(gx + ux * len, gy + uy * len); g.stroke(); g.restore();
    });
    ctx.drawImage(e.cv, Math.round(x * d - W / 2) / d, Math.round(y * d - H / 2) / d, W / d, H / d); this.drawn++;
  }
}
