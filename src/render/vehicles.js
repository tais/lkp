// Vehicles from straight above, hull and turret apart. Metres, facing +x. Paint, patches, tools and mud: see pen.js for the strokes.
import { TAU } from '../core/math.js';
import { Pen, tone, plate, patches, splash, dice } from './pen.js';
import { KIT, helmet } from './men.js';

// Blue is light and cool, red is dark and warm: the difference survives every common form of colour blindness.
export const PAINT = {
  blue: { hull: '#a7b2a5', roof: '#b0bbae', dark: '#56635a', track: '#262825', glass: '#2c3a44', mark: '#4d8fd6', patch: [['#8b8a86', 6, 0.6], ['#526066', 6, 0.4], ['#84938a', 5, 0.5]] },
  red: { hull: '#614f32', roof: '#685536', dark: '#40351f', track: '#262219', glass: '#2c2f2b', mark: '#e58a2c', patch: [['#3d2e1a', 7, 0.62], ['#8a7349', 5, 0.38], ['#2b2215', 4, 0.32]] },
  burnt: { hull: '#3b3733', dark: '#1f1c1a', track: '#191715', glass: '#0f0e0d', mark: '#3b3733', patch: [['#231f1c', 7, 0.6], ['#58524b', 6, 0.42], ['#44291d', 6, 0.3], ['#8b857b', 5, 0.17]] },
};
// Supply trucks have their own paint, olive or drab brown, and cloth over the load: nobody takes that for armour.
const LORRY = { blue: { hull: '#75814b', dark: '#454d2c', cloth: '#8a8f5f' }, red: { hull: '#86693f', dark: '#4a3820', cloth: '#7a5c35' } };
export const CIVIL = ['#c9c1ae', '#a65b3a', '#77807d', '#b39a62'];
const CREW = { blue: { cloth: '#7f8f96', vest: '#48555e', helmet: '#8d9ca3', band: '#4d8fd6' }, red: { cloth: '#6d4d33', vest: '#33271d', helmet: '#4a3826', band: '#e58a2c' } };
const BAGS = { blue: ['#6d7763', '#8b8d74', '#55615c', '#9aa08c'], red: ['#5b4a2c', '#7d6b45', '#4a4430', '#8a7245'] }, STEEL = '#23241d', WOOD = '#8a6a43', CAN = { blue: '#5f6b52', red: '#5e5433' };
const skins = new Map();
// From far away only a few large soft patches are left, or a vehicle is nothing but noise.
export function skinOf(c, seed, L, W, small, soft = 0.6) { if (!c.patch) return null; const key = [c.hull, seed, L, small, soft].join(); let s = skins.get(key); if (!s) skins.set(key, s = small ? patches(seed, c.patch.slice(0, 2).map(([k, n, r]) => [tone(k, 0.86), Math.ceil(n * 0.6), r * 1.35]), L, W, soft) : patches(seed, c.patch, L, W)); return s; }

// ---------- parts ----------
function track(p, len, y, w, c, thrown) {
  p.box(-len / 2, y - w / 2, len, w, 0.2, c.track); if (p.sil) return;
  p.comb([0.12, 0.29, 0.46, 0.63, 0.8].flatMap(d => [[len / 2 - d, y - w * 0.4, len / 2 - d, y + w * 0.4], [d - len / 2, y - w * 0.4, d - len / 2, y + w * 0.4]]), 0.06, tone(c.track, 1.16));   // the rest lies under the hull
  if (thrown) { p.limb([-len / 2 + 0.3, y, -len / 2 - 0.7, y + 0.15, -len / 2 - 1.3, y + 0.05], w * 0.8, tone(c.track, 1.08)); for (let i = 0; i < 9; i++) p.line([-len / 2 - i * 0.16, y - 0.16 + i * 0.012, -len / 2 - i * 0.16, y + 0.24], 0.05, tone(c.track, 1.3)); }
}
// Rubber: the tread shows outside the body, the hub does not.
function wheels(p, list, r, w) {
  for (const [x, y] of list) { p.box(x - r, y - w / 2, r * 2, w, 0.12, '#1f1f1c'); if (p.sil) continue; p.comb([-3, -2, -1, 0, 1, 2, 3].map(i => [x + i * r * 0.27, y - w * 0.36, x + i * r * 0.27, y + w * 0.36]), 0.05, '#383832'); p.line([x - r * 0.8, y + Math.sign(y) * w * 0.4, x + r * 0.8, y + Math.sign(y) * w * 0.4], 0.05, '#4a4a42'); }
}
function skirts(p, x0, x1, y, w, step, c, lx, ly) {
  if (p.small && !p.sil) { y -= 0.07; w -= 0.1; }   // the dark tracks frame it
  for (const s of [-1, 1]) {
    p.box(x0, s * y - w / 2, x1 - x0, w, 0.06, c.hull); if (p.sil) continue; const g = p.g;
    if (p.skin) { g.save(); g.beginPath(); g.rect(x0, s * y - w / 2, x1 - x0, w); g.clip(); p.skin(p, s * y - w / 2, s * y + w / 2); g.restore(); }
    p.box(x0, s * y - w / 2, x1 - x0, w, 0.06, s * ly > 0 ? 'rgba(255,250,232,0.12)' : 'rgba(9,11,12,0.3)'); const cuts = []; for (let x = x0 + step; x < x1 - 0.2; x += step) cuts.push([x, s * y - w / 2 + 0.02, x, s * y + w / 2 - 0.02]); p.comb(cuts, 0.045, tone(c.hull, 0.45));
    p.line([x0 + 0.05, s * (y - w / 2), x1 - 0.05, s * (y - w / 2)], 0.05, 'rgba(9,11,12,0.55)');
  }
}
// man: somebody stands in it and looks out, with his head and shoulders over the rim.
function hatch(p, x, y, r, color, open, lx = 0.6, ly = -0.6, man = null) {
  if (p.sil) { p.oval(x, y, r, r, color); return; } p.oval(x - lx * 0.05, y - ly * 0.05, r * 1.08, r * 1.08, 'rgba(9,11,12,0.5)');
  if (open || man) { p.oval(x - r * 1.25, y, r * 0.42, r * 0.9, tone(color, 0.78)); p.oval(x - r * 1.3, y, r * 0.3, r * 0.72, tone(color, 1.1)); }
  p.oval(x, y, r, r, open || man ? '#12110e' : tone(color, p.small ? 0.8 : 1.06)); if (p.small && !man) return; p.ring(x, y, r, 0.055, tone(color, 0.52)); p.g.beginPath(); p.g.arc(x, y, r * 0.86, Math.atan2(ly, lx) - 1, Math.atan2(ly, lx) + 1); p.g.lineWidth = 0.04; p.g.strokeStyle = open || man ? tone(color, 1.2) : 'rgba(255,250,232,0.4)'; p.g.stroke();
  if (man) { const k = CREW[man]; p.oval(x, y, r * 0.5, r * 0.88, k.cloth); p.oval(x + lx * 0.03, y + ly * 0.03, r * 0.4, r * 0.76, tone(k.cloth, 1.15)); p.oval(x - 0.03, y, r * 0.34, r * 0.46, k.vest); for (const s of [-1, 1]) p.line([x + 0.02, y + s * r * 0.78, x + r * 0.72, y + s * r * 0.62], 0.09, tone(k.cloth, 0.9)); helmet(p, k, x + 0.03, y, 0.125, man, lx, ly, 20); }
  else if (!open) p.line([x - r * 0.45, y + r * 0.1, x + r * 0.2, y + r * 0.1], 0.06, tone(color, 0.55));
}
function grille(p, x, y, w, h, n, color) {
  if (p.sil) { p.box(x, y, w, h, 0.05, color); return; } p.box(x, y, w, h, 0.05, tone(color, 0.36));
  p.comb(Array.from({ length: n }, (_, i) => { const at = x + 0.08 + i * (w - 0.16) / (n - 1); return [at, y + 0.07, at, y + h - 0.07]; }), 0.05, tone(color, 0.86));
}
// A round fan under a grating, as on the engine deck of our tank.
function fan(p, x, y, r, color, lx, ly) {
  if (p.sil) return; p.oval(x, y, r, r, tone(color, 0.3)); p.comb(Array.from({ length: 9 }, (_, i) => { const a = i * TAU / 9; return [x + Math.cos(a) * r * 0.25, y + Math.sin(a) * r * 0.25, x + Math.cos(a + 0.35) * r * 0.88, y + Math.sin(a + 0.35) * r * 0.88]; }), 0.05, tone(color, 0.74));
  p.ring(x, y, r, 0.07, tone(color, 0.66)); p.ring(x + lx * 0.02, y + ly * 0.02, r * 1.02, 0.03, tone(color, 1.2)); p.oval(x, y, r * 0.24, r * 0.24, tone(color, 0.8));
}
const vision = (p, x, y, a, c) => { if (p.sil || p.small) return; const g = p.g; g.save(); g.translate(x, y); g.rotate(a); p.box(-0.05, -0.1, 0.11, 0.2, 0.03, tone(c.dark, 0.9)); p.box(0.01, -0.08, 0.05, 0.16, 0.02, '#6f8894'); g.restore(); };
const tools = (p, x, y, s, c) => { if (p.sil || p.small) return; p.line([x, y, x + 1.05, y], 0.05, WOOD); p.line([x + 1.05, y, x + 1.3, y], 0.14, tone(c.dark, 0.8)); p.line([x + 0.1, y + s * 0.13, x + 0.95, y + s * 0.13], 0.045, tone(WOOD, 0.85)); p.line([x + 0.12, y + s * 0.07, x + 0.12, y + s * 0.2], 0.12, tone(c.dark, 0.7)); };
const rope = (p, pts, lx, ly) => { if (p.sil || p.small) return; p.rod(pts, 0.07, '#59554a', lx, ly, 0.03); p.ring(pts[0], pts[1], 0.09, 0.05, '#45423a'); p.ring(pts.at(-2), pts.at(-1), 0.09, 0.05, '#45423a'); };
const can = (p, x, y, side, lx, ly) => { p.lump(x, y, 0.2, 0.36, 0.04, CAN[side], lx, ly); p.line([x + 0.05, y + 0.08, x + 0.15, y + 0.28], 0.03, tone(CAN[side], 0.6)); };
// Bags, a rolled sheet and a net in a rack. set: which of the two ways it was packed.
function baggage(p, x, y0, y1, w, side, set, lx, ly) {
  if (p.sil) return; let y = y0, i = set * 5; const col = BAGS[side]; while (y < y1 - 0.12) { const h = Math.min(y1 - y, 0.3 + dice(i + 40) * 0.32); p.lump(x + dice(i + 60) * 0.08, y, w * (0.8 + dice(i + 80) * 0.2), h - 0.03, 0.1, col[(i + set) % 4], lx, ly, 0.04); p.line([x + w * 0.42, y + 0.05, x + w * 0.42, y + h - 0.08], 0.03, tone(col[(i + set) % 4], 0.55)); y += h; i++; }
}
const roll = (p, x, y, len, w, color, lx, ly, a = 0) => { if (p.sil) return; const g = p.g; g.save(); g.translate(x, y); g.rotate(a); const c = Math.cos(a), s = Math.sin(a); p.rod([0, -len / 2, 0, len / 2], w, color, lx * c + ly * s, ly * c - lx * s); for (const k of [-0.28, 0.28]) p.line([-w * 0.46, len * k, w * 0.46, len * k], 0.035, tone(color, 0.5)); g.restore(); };
const links = (p, x, y, n, c, dy = 0.2) => { if (!p.sil && !p.small) for (let i = 0; i < n; i++) { p.box(x, y + i * dy, 0.34, dy * 0.8, 0.03, tone(c.track, 1.1)); p.line([x + 0.06, y + i * dy + dy * 0.4, x + 0.28, y + i * dy + dy * 0.4], 0.04, tone(c.track, 1.35)); } };
const lamp = (p, x, y, st) => { if (p.sil) return; p.box(x - 0.09, y - 0.13, 0.2, 0.26, 0.05, '#2a2b26'); p.oval(x + 0.05, y, 0.055, 0.09, st === 'destroyed' ? '#15130f' : '#e9e3c4'); };
// A gun: a tube with a sleeve round it in sections, light on the side of the sun.
function gun(p, x0, x1, w, color, lx, ly, sleeve = 0, tip = 0.07) {
  if (p.shade && !p.far) return; if (p.small) { w = Math.max(w, 1.9 / p.px); if (!p.sil) { p.limb([x0, 0, x1, 0], w, tone(color, 0.5)); p.limb([x0 + lx * w * 0.2, ly * w * 0.2, x1, ly * w * 0.2], w * 0.45, tone(color, 1.12)); return; } } p.rod([x0, 0, x1, 0], w, color, lx, ly, 0); if (p.sil) { p.limb([x1 - 0.2, 0, x1, 0], w + tip, color); return; }
  p.g.lineCap = 'butt'; for (let x = x0 + 0.5; sleeve && x < x1 - 0.3; x += sleeve) p.line([x, -w / 2, x, w / 2], 0.04, tone(color, 0.55)); p.rod([x1 - 0.2, 0, x1 - 0.02, 0], w + tip, tone(color, 0.7), lx, ly, 0); p.oval(x1 + 0.05, 0, 0.03, w * 0.32, '#0c0c0a');
}
const whip = (p, x, y, dx, dy) => { if (!p.shade) { p.line([x, y, x + dx * 0.5, y + dy * 0.42, x + dx, y + dy], 0.035, '#1b1c18'); p.line([x, y, x + 0.01, y], 0.13, '#2a2b25'); } };
const panel = (p, x, y, w, h, c, st) => { if (st === 'destroyed') return; if (!p.sil) p.box(x - 0.02, y - 0.02, w + 0.04, h + 0.04, 0.04, 'rgba(12,14,12,0.55)'); p.box(x, y, w, h, 0.03, c.mark); if (!p.sil) p.line([x + w * 0.3, y + 0.04, x + w * 0.3, y + h - 0.04], 0.05, tone(c.mark, 1.25)); };
const tubes = (p, x, y, s, n, c, gap = 0.19) => { if (!p.sil && !p.small) for (let i = 0; i < n; i++) { p.line([x - i * gap, y, x - i * gap + 0.09, y + s * 0.17], 0.13, tone(c.dark, 0.85)); p.oval(x - i * gap + 0.09, y + s * 0.18, 0.045, 0.045, '#0f100d'); } };
// Mud that the tracks throw up: along both sides of the hull and over its rear. Black and grey on a wreck.
export function mud(p, tint, len, half, wide, deep = 0.75) {
  if (p.sil || !tint) return; if (p.small) deep *= 0.7; const g = p.g, m = splash(tint), was = g.globalCompositeOperation; g.save(); g.globalCompositeOperation = 'source-atop';
  g.drawImage(m, 0, 0, 256, 48, -len, -wide, len * 2, deep); g.save(); g.scale(1, -1); g.drawImage(m, 0, 0, 256, 48, -len, -wide, len * 2, deep); g.restore();
  g.save(); g.translate(-half, 0); g.rotate(-Math.PI / 2); g.drawImage(m, 60, 0, 128, 48, -wide, 0, wide * 2, 1.25); g.restore(); g.restore(); g.globalCompositeOperation = was;
}
const soot = (p, x, y, rx, ry, a = 0.5) => { if (p.sil) return; const g = p.g; g.save(); g.globalCompositeOperation = 'source-atop'; g.translate(x, y); g.scale(rx * 1.3, ry * 1.3); const f = g.createRadialGradient(0, 0, 0, 0, 0, 1); f.addColorStop(0, `rgba(14,12,10,${(a * 0.85).toFixed(3)})`); f.addColorStop(0.5, `rgba(14,12,10,${(a * 0.45).toFixed(3)})`); f.addColorStop(1, 'rgba(14,12,10,0)'); g.beginPath(); g.arc(0, 0, 1, 0, TAU); g.fillStyle = f; g.fill(); g.restore(); };

// o: { st: state, side, set: which of the two ways it is packed, mud: colour of the soil or null, seed: of a civilian car }
export const HULL = {
  tank(p, c, lx, ly, o) {
    const { st, side, set } = o, red = side === 'red', gone = st === 'destroyed', E = red ? 3.42 : 3.6;
    track(p, 7.2, -1.42, 0.66, c, st === 'immobile'); track(p, 7.2, 1.42, 0.66, c); skirts(p, -3.42, red ? 2.62 : 2.8, 1.58, 0.32, red ? 0.62 : 0.94, c, lx, ly);
    if (red) plate(p, [3.5, -0.85, 3.3, -1.06, 2.72, -1.08, 2.62, -1.44, -E, -1.44, -E - 0.1, -1.2, -E - 0.1, 1.2, -E, 1.44, 2.62, 1.44, 2.72, 1.08, 3.3, 1.06, 3.5, 0.85], 0.5, 0.13, c.hull, lx, ly);
    else plate(p, [E, -0.98, 3.48, -1.07, 2.92, -1.08, 2.8, -1.44, -3.45, -1.44, -E, -1.3, -E, 1.3, -3.45, 1.44, 2.8, 1.44, 2.92, 1.08, 3.48, 1.07, E, 0.98], 0.62, 0.12, c.hull, lx, ly);
    if (p.sil) { p.line([-3.2, -0.5, -2.2, -0.5], 0.5, c.dark); p.line([-3.2, 0.5, -2.2, 0.5], 0.5, c.dark); if (red) p.box(-4.0, -1.24, 0.7, 2.48, 0.14, c.hull); return; }
    p.line([2.5, -1.3, 2.5, 1.3], 0.05, tone(c.hull, 0.55)); for (const s of [-1, 1]) { p.line([-3.3, s * 1.18, 2.4, s * 1.18], 0.04, tone(c.hull, 0.6)); lamp(p, 3.14, s * 0.84, st); p.line([3.45, s * 0.6, 3.66, s * 0.6], 0.11, tone(c.dark, 0.7)); }
    if (red) {   // his: bricks on the bow, a louvre right across the back, two drums of fuel and a log behind it
      for (let j = 0; j < 2; j++) for (let i = -3; i <= 3; i++) p.lump(2.02 + j * 0.5 - Math.abs(i) * 0.06, i * 0.32 - 0.14, 0.42, 0.28, 0.03, tone(c.hull, 1.04 - 0.04 * ((i + j) & 1)), lx, ly, 0.05);
      grille(p, -2.5, -1.0, 0.5, 2.0, 5, c.hull); p.line([-1.7, -1.1, -1.7, 1.1], 0.04, tone(c.hull, 0.6)); p.lump(-3.3, -1.05, 0.62, 2.1, 0.05, tone(c.hull, 0.96), lx, ly); for (let i = -2; i <= 2; i++) p.line([-3.22, i * 0.4, -2.78, i * 0.4], 0.045, tone(c.hull, 0.6));
      if (!gone) for (const s of [-1, 1]) { p.rod([-3.78, s * 0.24, -3.78, s * 1.14], 0.44, tone(c.hull, s > 0 ? 0.92 : 1.02), lx, ly); for (const k of [0.45, 0.92]) p.line([-3.98, s * k, -3.58, s * k], 0.05, tone(c.hull, 0.5)); }
      for (let i = 0; i < 4; i++) p.lump(-1.3 + i * 0.86, 1.2, 0.8, 0.24, 0.04, tone(c.hull, 0.95 + 0.06 * (i & 1)), lx, ly, 0.04); p.lump(-1.5, -1.42, 1.1, 0.24, 0.04, tone(c.hull, 0.9), lx, ly, 0.04); tools(p, 0.1, -1.32, 1, c); rope(p, [-2.2, -1.12, 0, -1.08, 1.9, -1.14], lx, ly);
      soot(p, -1.4, -1.52, 0.75, 0.34, 0.7);
    } else {   // ours: two round fans on the engine deck, which nobody else has
      for (const s of [-1, 1]) { fan(p, -2.72, s * 0.62, 0.46, c.hull, lx, ly); grille(p, -1.95, s * 0.8 - 0.32, 0.42, 0.64, 4, c.hull); p.lump(-3.44, s * 1.0 - 0.18, 0.2, 0.36, 0.03, tone(c.dark, 0.8), lx, ly); }
      p.line([-2.15, -1.12, -2.15, 1.12], 0.045, tone(c.hull, 0.58)); p.line([-3.3, 0, -1.4, 0], 0.04, tone(c.hull, 0.62)); links(p, 2.72, -0.62, 6, c, 0.21);
      rope(p, [-3.1, -1.27, -1.0, -1.31, 1.2, -1.27], lx, ly); tools(p, -0.4, 1.3, -1, c); soot(p, -3.5, 0, 0.5, 0.7, 0.8);
    }
    const open = st === 'abandoned' || gone; hatch(p, red ? 1.72 : 2.0, red ? 0 : 0.56, 0.27, c.hull, open, lx, ly); if (!open) for (const k of [-0.18, 0.18]) vision(p, (red ? 1.72 : 2.0) + 0.32, (red ? 0 : 0.56) + k, 0, c);
    if (gone) { soot(p, -2.6, 0.1, 1.1, 1.0, 0.9); soot(p, 0.6, 0.9, 0.9, 0.5, 0.8); } mud(p, o.mud, 3.7, red ? 4 : 3.7, 1.75, 0.7);
  },
  ifv(p, c, lx, ly, o) {
    const { st, side, set } = o, red = side === 'red', open = st === 'abandoned' || st === 'destroyed';
    track(p, 6.0, -1.24, 0.56, c, st === 'immobile'); track(p, 6.0, 1.24, 0.56, c); skirts(p, -2.85, red ? 1.9 : 2.3, 1.36, 0.28, red ? 0.8 : 0.66, c, lx, ly);
    if (red) plate(p, [3.35, -0.62, 3.05, -0.98, 1.9, -1.26, -2.95, -1.26, -3.1, -1.1, -3.1, 1.1, -2.95, 1.26, 1.9, 1.26, 3.05, 0.98, 3.35, 0.62], 0.35, 0.13, c.hull, lx, ly);
    else plate(p, [3.12, -0.82, 3.0, -0.94, 2.42, -0.95, 2.3, -1.26, -2.95, -1.26, -3.12, -1.12, -3.12, 1.12, -2.95, 1.26, 2.3, 1.26, 2.42, 0.95, 3.0, 0.94, 3.12, 0.82], 0.7, 0.12, c.hull, lx, ly);
    if (p.sil) { for (const s of [-1, 1]) p.line([-2.7, s * 0.48, -1.45, s * 0.48], 0.09, c.dark); return; }
    for (const s of [-1, 1]) { lamp(p, 2.72, s * 0.74, st); p.line([-2.9, s * 1.08, 1.8, s * 1.08], 0.035, tone(c.hull, 0.6)); }
    if (red) {   // a sharp bow with ribs across it, and two rows of roof hatches over the men in the back
      for (let i = 0; i < 6; i++) p.line([1.95 + i * 0.17, -0.8 + i * 0.05, 1.95 + i * 0.17, 0.8 - i * 0.05], 0.055, tone(c.hull, i & 1 ? 0.62 : 1.16)); grille(p, 0.95, 0.12, 0.8, 0.85, 6, c.hull); hatch(p, 1.4, -0.55, 0.24, c.hull, open, lx, ly); hatch(p, 0.72, -0.66, 0.2, c.hull, false, lx, ly);
      for (const s of [-1, 1]) for (const x of [-2.25, -1.45]) { p.lump(x - 0.33, s * 0.5 - 0.31, 0.68, 0.62, 0.07, tone(c.hull, open && x < -2 ? 0.32 : 1), lx, ly, 0.05); p.line([x - 0.2, s * 0.24, x + 0.2, s * 0.24], 0.05, tone(c.hull, 0.55)); p.oval(x, s * 0.56, 0.09, 0.09, tone(c.hull, 0.6)); }
      for (const s of [-1, 1]) p.lump(-3.24, s * 0.55 - 0.46, 0.2, 0.92, 0.07, tone(c.hull, 0.86), lx, ly); tools(p, -0.6, -1.17, 1, c); soot(p, 1.0, 1.2, 0.6, 0.3, 0.8); if (set && st !== 'destroyed') roll(p, -2.86, 0, 1.7, 0.24, BAGS.red[1], lx, ly);
    } else {   // blocks of armour on the bow, a ramp at the back and packs strapped to the roof
      p.line([1.95, -1.05, 1.95, 1.05], 0.05, tone(c.hull, 0.55)); for (let i = -2; i <= 2; i++) p.lump(2.1 - Math.abs(i) * 0.03, i * 0.4 - 0.18, 0.5, 0.36, 0.03, tone(c.hull, 1.02), lx, ly, 0.04);
      hatch(p, 1.35, -0.62, 0.26, c.hull, open, lx, ly); if (!open) for (const k of [-0.16, 0.16]) vision(p, 1.68, -0.62 + k, 0, c); grille(p, 1.0, 0.12, 0.85, 0.85, 6, c.hull); soot(p, 1.1, 1.2, 0.5, 0.25, 0.7);
      for (const s of [-1, 1]) { p.lump(-2.6, s * 0.5 - 0.36, 1.2, 0.72, 0.06, tone(c.hull, open ? 0.34 : 1), lx, ly, 0.05); p.line([-2.5, s * 0.16, -1.5, s * 0.16], 0.045, tone(c.hull, 0.58)); } if (st !== 'destroyed') { can(p, -1.1, 0.78, side, lx, ly); can(p, -1.34, 0.78, side, lx, ly); if (set) baggage(p, -3.0, -0.95, 0.6, 0.36, side, 1, lx, ly); else roll(p, -2.83, 0.1, 1.6, 0.25, BAGS.blue[0], lx, ly); }
      rope(p, [-2.6, -1.16, -0.6, -1.19, 1.0, -1.14], lx, ly); tools(p, -0.5, 1.17, -1, c);
    }
    if (st === 'destroyed') { soot(p, -1.8, 0.2, 1.1, 0.9, 0.9); soot(p, 1.4, 0.5, 0.8, 0.6, 0.8); } mud(p, o.mud, 3.2, 3.25, 1.52, 0.62);
  },
  mrap(p, c, lx, ly, o) {
    const { st, side, set } = o, open = st === 'abandoned' || st === 'destroyed'; wheels(p, [[1.85, -1.18], [1.85, 1.18], [-1.75, -1.18], [-1.75, 1.18]], 0.56, 0.38); if (st === 'immobile') p.oval(2.3, 1.5, 0.5, 0.3, '#1f1f1c');
    plate(p, [2.85, -0.74, 2.62, -0.92, 1.25, -1.0, 1.0, -1.18, -2.7, -1.2, -2.85, -1.05, -2.85, 1.05, -2.7, 1.2, 1.0, 1.18, 1.25, 1.0, 2.62, 0.92, 2.85, 0.74], 0.18, 0.15, c.hull, lx, ly); front(p, c, lx, ly, st); if (p.sil) { spare(p, -2.98, 0.4, c); return; }
    p.line([0.72, -1.05, -2.6, -1.06], 0.035, tone(c.hull, 0.6)); p.line([0.72, 1.05, -2.6, 1.06], 0.035, tone(c.hull, 0.6)); p.line([-0.05, -1.05, -0.05, 1.05], 0.035, tone(c.hull, 0.62));
    hatch(p, -2.05, -0.5, 0.29, c.hull, open, lx, ly); hatch(p, -2.05, 0.5, 0.29, c.hull, false, lx, ly); for (const s of [-1, 1]) for (const x of [0.3, -0.85, -1.9]) { p.line([x - 0.2, s * 1.15, x + 0.2, s * 1.15], 0.09, c.glass); if (!open) p.line([x - 0.14, s * 1.15, x + 0.02, s * 1.15], 0.035, 'rgba(210,228,236,0.6)'); }
    if (st !== 'destroyed') { can(p, -2.78, -0.92, side, lx, ly); can(p, -2.78, -0.54, side, lx, ly); if (set) { baggage(p, -1.6, -1.0, -0.5, 0.5, side, 1, lx, ly); roll(p, -1.35, 0.8, 0.5, 0.2, BAGS[side][1], lx, ly, 1.57); } else baggage(p, -1.55, 0.55, 1.02, 0.55, side, 0, lx, ly); } spare(p, -2.98, 0.4, c); whip(p, -2.6, -1.02, -0.75, -0.22);
    if (st === 'destroyed') { soot(p, 1.8, 0, 0.9, 0.8, 0.9); soot(p, -1.2, 0.3, 1.2, 0.8, 0.8); } mud(p, o.mud, 3.0, 3.1, 1.4, 0.55);
  },
  // Air defence: ours is a Gepard, a battle tank's hull under a turret with a long gun on either side. Theirs is a Shilka on a lower and narrower one.
  aa(p, c, lx, ly, o) {
    const { st, side } = o, red = side === 'red', w = red ? 1.2 : 1.32, n = red ? 3.25 : 3.5, open = st === 'abandoned' || st === 'destroyed'; track(p, n * 2 - 0.3, -w, 0.62, c, st === 'immobile'); track(p, n * 2 - 0.3, w, 0.62, c); skirts(p, 0.4 - n, n - 0.78, w + 0.11, 0.28, 0.9, c, lx, ly);
    plate(p, [n, 0.44 - w, n - 0.12, 0.34 - w, n - 0.68, 0.33 - w, n - 0.78, -w, 0.3 - n, -w, 0.05 - n, 0.2 - w, 0.05 - n, w - 0.2, 0.3 - n, w, n - 0.78, w, n - 0.68, w - 0.33, n - 0.12, w - 0.34, n, w - 0.44], 0.55, 0.13, c.hull, lx, ly);
    for (const s of [-1, 1]) grille(p, 0.2 - n, s * 0.52 - 0.4, 0.9, 0.8, 6, c.hull); if (p.sil) return;   // the engine deck, behind the turret
    for (const s of [-1, 1]) { lamp(p, n - 0.42, s * (w - 0.56), st); p.line([0.3 - n, s * (w - 0.2), n - 0.7, s * (w - 0.2)], 0.035, tone(c.hull, 0.6)); } p.line([n - 0.95, -0.95, n - 0.95, 0.95], 0.045, tone(c.hull, 0.56)); links(p, n - 0.8, -0.5, 5, c, 0.2);
    hatch(p, n - 1.35, 0.46, 0.26, c.hull, open, lx, ly); if (!open) for (const k of [-0.16, 0.16]) vision(p, n - 1.03, 0.46 + k, 0, c); p.lump(n - 1.75, -0.92, 0.75, 0.6, 0.06, tone(c.hull, 0.94), lx, ly); rope(p, [0.6 - n, -w + 0.1, 0, -w + 0.06, n - 1.3, -w + 0.1], lx, ly); tools(p, -0.4, w - 0.09, -1, c); if (!open) { can(p, 1.2 - n, 0.78, side, lx, ly); can(p, 1.44 - n, 0.78, side, lx, ly); }
    soot(p, 0.1 - n, -0.8, 0.45, 0.4, 0.8); if (st === 'destroyed') { soot(p, -1.6, 0.2, 1.2, 0.9, 0.9); soot(p, 1.8, -0.3, 0.8, 0.7, 0.8); } mud(p, o.mud, n, n, w + 0.27, 0.62);
  },
  // The command vehicle: the armoured car with a tall box for the staff on its back, and two whip antennas nobody can overlook.
  cmdv(p, c, lx, ly, o) {
    const { st, side } = o; wheels(p, [[1.85, -1.18], [1.85, 1.18], [-1.75, -1.18], [-1.75, 1.18]], 0.56, 0.38); if (st === 'immobile') p.oval(2.3, 1.5, 0.5, 0.3, '#1f1f1c');
    plate(p, [2.85, -0.74, 2.62, -0.92, 1.25, -1.0, 1.0, -1.18, -2.85, -1.2, -3.0, -1.05, -3.0, 1.05, -2.85, 1.2, 1.0, 1.18, 1.25, 1.0, 2.62, 0.92, 2.85, 0.74], 0.18, 0.15, c.hull, lx, ly); front(p, c, lx, ly, st);
    if (!p.sil) p.poly([0.6 - lx * 0.1, -1.08 - ly * 0.1, -2.8 - lx * 0.1, -1.1 - ly * 0.1, -2.8 - lx * 0.1, 1.1 - ly * 0.1, 0.6 - lx * 0.1, 1.08 - ly * 0.1], 'rgba(9,11,12,0.4)'); plate(p, [0.55, -1.06, -2.8, -1.1, -2.8, 1.1, 0.55, 1.06], 0.2, 0.2, c.roof || c.hull, lx, ly, -1.1);
    if (!p.sil) { for (const x of [-0.3, -1.15, -2.0]) p.line([x, -0.86, x, 0.86], 0.035, tone(c.hull, 0.66)); hatch(p, -2.3, 0.5, 0.28, c.hull, st === 'abandoned', lx, ly); p.lump(-1.05, 0.35, 0.62, 0.5, 0.05, tone(c.hull, 0.92), lx, ly); for (let i = 0; i < 4; i++) p.line([-0.95 + i * 0.14, 0.42, -0.95 + i * 0.14, 0.78], 0.035, tone(c.hull, 0.55)); }
    if (st !== 'destroyed' && !p.sil) { p.lump(-2.62, -0.88, 0.7, 0.7, 0.05, tone(c.dark, 1.12), lx, ly); p.dome(-2.27, -0.53, 0.29, 0.29, tone(c.roof || c.hull, 1.12), lx, ly); p.line([-2.27, -0.53, -2.1, -0.53], 0.05, tone(c.dark, 0.7)); baggage(p, -0.2, -0.85, 0.1, 0.44, side, 1, lx, ly); }
    if (st === 'destroyed') { soot(p, 1.8, 0, 0.9, 0.8, 0.9); soot(p, -1.2, 0.3, 1.2, 0.8, 0.8); } mud(p, o.mud, 3.0, 3.1, 1.4, 0.5);
    if (!p.shade) for (const s of [-1, 1]) { p.limb([-2.6, s * 0.95, -3.35, s * 1.5, -4.0, s * 1.75], 0.04, '#1a1a17'); p.oval(-2.6, s * 0.95, 0.1, 0.1, '#1a1a17'); }
  },
  // The supply truck, the lorry of the world map from above: a narrow flat bonnet between its mudguards, an upright cab with a split windscreen, the
  // spare wheel behind it, and a long bed under cloth that hangs between its hoops. Burnt out only the hoops and the frame are left.
  truck(p, c, lx, ly, o) {
    const { st, side } = o, gone = st === 'destroyed', L = gone ? { hull: c.hull, dark: c.dark, cloth: c.dark } : LORRY[side] || LORRY.blue, steel = L.hull, up = ly < 0 ? -1 : 1; p.skin = null;
    wheels(p, [[2.72, -1.0], [2.72, 1.0], [-1.55, -1.08], [-1.55, 1.08], [-2.85, -1.08], [-2.85, 1.08]], 0.56, 0.4); if (st === 'immobile') p.oval(3.1, 1.5, 0.5, 0.3, '#1f1f1c');
    p.box(-3.6, -0.5, 7.3, 1, 0.05, '#20211b');   // the frame
    for (const s of [-1, 1]) p.poly([3.62, s * 0.62, 3.5, s * 1.18, 2.2, s * 1.2, 1.95, s * 1.02, 1.95, s * 0.6], tone(steel, s === up ? 1.02 : 0.8));  // mudguards
    p.box(3.6, -0.98, 0.22, 1.96, 0.05, L.dark); p.line([1.95, -0.68, 3.55, -0.6], 0.14, L.dark); p.line([1.95, 0.68, 3.55, 0.6], 0.14, L.dark);
    plate(p, [3.62, -0.44, 3.5, -0.54, 1.9, -0.62, 1.9, 0.62, 3.5, 0.54, 3.62, 0.44], 0.12, 0.1, steel, lx, ly, 2.7); // bumper and bonnet
    p.line([1.95, 0, 3.5, 0], 0.05, tone(steel, 0.66)); for (const s of [-1, 1]) { for (let i = 0; i < 5; i++) p.line([2.35 + i * 0.16, s * 0.28, 2.35 + i * 0.16, s * 0.45], 0.05, tone(steel, 0.55)); if (!gone) p.oval(3.52, s * 0.86, 0.13, 0.15, '#f3e8b8'); }
    plate(p, [2.05, -0.98, 1.0, -1.08, 0.95, -1.0, 0.95, 1.0, 1.0, 1.08, 2.05, 0.98], 0.14, 0.24, steel, lx, ly, 1.5);   // the cab
    p.poly([2.06, -0.9, 1.68, -0.86, 1.68, -0.07, 2.12, -0.07], c.glass); p.poly([2.12, 0.07, 1.68, 0.07, 1.68, 0.86, 2.06, 0.9], c.glass); if (!gone) for (const s of [-0.75, 0.18]) p.line([2.0, s, 1.82, s + 0.4], 0.06, 'rgba(225,238,240,0.6)');
    p.box(1.0, -0.86, 0.6, 1.72, 0.12, tone(gone ? L.dark : L.cloth, 1.12)); p.line([1.3, -0.82, 1.3, 0.82], 0.05, tone(L.dark, 1.1)); hatch(p, 1.28, 0.42, 0.22, L.hull, st === 'abandoned', lx, ly);
    p.oval(0.7, -0.5, 0.19, 0.5, '#1f201b'); p.oval(0.72, -0.5, 0.08, 0.24, tone(L.dark, 1.2)); p.box(0.58, 0.2, 0.26, 0.7, 0.05, L.dark);   // the spare wheel, and a box for tools
    if (gone) { p.box(-3.75, -1.14, 4.2, 2.28, 0.05, '#171412'); if (!p.sil) for (let i = 0; i < 14; i++) p.oval(-3.5 + dice(i + 5) * 3.7, dice(i + 25) * 1.9 - 0.95, 0.1 + dice(i + 45) * 0.3, 0.08 + dice(i + 65) * 0.18, ['#2b2622', '#4a4038', '#3a2a1f'][i % 3], i); for (let i = 0; i < 6; i++) { const x = -3.68 + i * 0.8; p.line([x, -1.12, x + 0.12, 0, x, 1.12], 0.1, '#6a6157'); } for (const s of [-1, 1]) p.line([-3.75, s * 1.12, 0.42, s * 1.12], 0.12, '#4b453e'); p.oval(-1.2, 0.3, 0.7, 0.4, '#241d18'); return; }
    plate(p, [0.45, -1.14, -3.7, -1.18, -3.7, 1.18, 0.45, 1.14], 0.1, 0.34, L.cloth, lx, ly, -1.6);
   // Between two hoops the cloth sags: dark in the valley, light on the hoop, and dark again on the side away from the sun.
    for (let i = 0; i < 5; i++) { const x = -3.62 + i * 0.81; if (!p.sil) for (const [k, a] of [[0.27, 0.22], [0.17, 0.2]]) p.oval(x + 0.42, 0, k, 0.98, tone(L.cloth, 0.55, a)); }
    for (let i = 0; i < 6; i++) { const x = -3.62 + i * 0.81; p.line([x + 0.1, -1.08, x + 0.13, 0, x + 0.1, 1.08], 0.07, tone(L.cloth, 0.62)); p.line([x, -1.1, x + 0.03, 0, x, 1.1], 0.1, tone(L.cloth, 1.28)); }
    p.box(-3.7, -up * 1.18 - (up < 0 ? 0.24 : 0), 4.15, 0.24, 0.05, tone(L.cloth, 0.5, 0.45));
    p.line([-3.6, 0, 0.35, 0], 0.09, 'rgba(255,250,232,0.16)'); for (const s of [-1, 1]) { p.comb([0, 1, 2, 3, 4, 5, 6, 7].map(i => [-3.5 + i * 0.53, s * 0.95, -3.4 + i * 0.53, s * 1.16]), 0.045, tone(L.cloth, 0.45)); p.line([1.85, s * 1.02, 1.95, s * 1.26], 0.1, L.dark); }   // the ridge, the ropes and the mirrors
    if (side === 'red') { p.box(-1.95, -0.52, 1.0, 1.04, 0.03, '#efe6d2'); p.box(-1.83, -0.4, 0.76, 0.8, 0.02, '#c8402b'); } else if (!p.sil) { p.g.beginPath(); for (let i = 0; i < 10; i++) { const a = i * TAU / 10, r = i % 2 ? 0.27 : 0.66; p.g.lineTo(-1.5 + Math.cos(a) * r, Math.sin(a) * r); } p.g.closePath(); p.fill('#f1eedf'); }
    p.box(-3.86, -0.98, 0.16, 1.96, 0.03, tone(steel, 0.7)); for (const s of [-1, 1]) p.oval(-3.86, s * 0.84, 0.07, 0.1, '#b8432c'); mud(p, o.mud, 3.8, 3.9, 1.3, 0.5);
  },
  technical(p, c, lx, ly, o) {
    const { st } = o, gone = st === 'destroyed', body = gone ? c.hull : CIVIL[o.seed % CIVIL.length]; if (!gone) p.skin = null; wheels(p, [[1.45, -0.86], [1.45, 0.86], [-1.5, -0.86], [-1.5, 0.86]], 0.38, 0.28);
    plate(p, [2.4, -0.64, 2.2, -0.84, -2.35, -0.86, -2.42, -0.8, -2.42, 0.8, -2.35, 0.86, 2.2, 0.84, 2.4, 0.64], 0.14, 0.09, body, lx, ly);
    p.line([2.15, -0.5, 1.15, -0.6], 0.035, tone(body, 0.62)); p.line([2.15, 0.5, 1.15, 0.6], 0.035, tone(body, 0.62)); p.line([2.1, 0.18, 1.2, 0.22], 0.03, tone(body, 0.8)); p.line([2.1, -0.18, 1.2, -0.22], 0.03, tone(body, 0.8));
    p.poly([1.12, -0.72, 0.68, -0.64, 0.68, 0.64, 1.12, 0.72], c.glass); if (!gone) { p.line([1.0, -0.5, 0.78, 0.06], 0.06, 'rgba(220,235,240,0.5)'); p.line([0.92, -0.56, 0.76, -0.2], 0.03, 'rgba(220,235,240,0.4)'); }
    p.box(-0.42, -0.68, 1.08, 1.36, 0.12, tone(body, 0.7)); p.box(-0.36, -0.63, 0.98, 1.26, 0.12, tone(body, 1.12)); p.box(-0.5, -0.6, 0.12, 1.2, 0.03, c.glass); p.box(-2.26, -0.68, 1.68, 1.36, 0.04, gone ? '#1c1815' : '#3a352c'); if (p.sil) return;
    p.line([-2.24, -ly * 0.62 - 0.02, -0.6, -ly * 0.62 - 0.02], 0.1, 'rgba(9,11,12,0.35)'); for (let i = 0; i < 6; i++) p.line([-2.2, -0.55 + i * 0.22, -0.64, -0.55 + i * 0.22], 0.03, 'rgba(255,250,232,0.1)');
    if (gone) { soot(p, -1.4, 0, 1.0, 0.7, 0.9); soot(p, 1.6, 0.1, 0.8, 0.6, 0.9); return; }
    p.lump(-2.16, -0.62, 0.42, 0.34, 0.03, '#6b6243', lx, ly); p.lump(-2.18, 0.24, 0.5, 0.36, 0.12, '#7a5a3c', lx, ly); p.lump(-0.98, 0.26, 0.3, 0.36, 0.03, '#59613f', lx, ly); p.lump(-0.96, -0.6, 0.26, 0.4, 0.08, '#8a7a52', lx, ly);
    for (const s of [-1, 1]) { p.line([2.36, s * 0.6, 2.36, s * 0.42], 0.09, '#f0ead2'); p.line([0.82, s * 0.86, 0.94, s * 1.0], 0.09, tone(body, 0.7)); p.line([0.5, s * 0.84, -0.4, s * 0.84], 0.05, tone(body, 0.72)); } p.line([0.1, -0.6, 0.1, 0.6], 0.12, c.mark); mud(p, o.mud, 2.5, 2.45, 0.92, 0.46);
  },
};
// Bonnet and windscreen of the armoured car, for the one with the gun and the one with the staff.
function front(p, c, lx, ly, st) {
  if (!p.sil) { p.lump(1.42, -0.62, 1.05, 1.24, 0.06, tone(c.hull, 1.02), lx, ly, 0.03); grille(p, 1.6, -0.42, 0.6, 0.84, 5, c.hull); p.line([2.86, -0.7, 2.86, 0.7], 0.14, tone(c.dark, 0.75)); for (const s of [-1, 1]) { lamp(p, 2.66, s * 0.72, st); p.line([1.3, s * 1.02, 1.42, s * 1.26], 0.08, tone(c.dark, 0.8)); } }
  for (const s of [-1, 1]) { p.poly([1.22, s * 0.92, 0.84, s * 0.98, 0.84, s * 0.06, 1.28, s * 0.06], c.glass); if (st !== 'destroyed') p.line(s < 0 ? [1.16, -0.8, 0.94, -0.36] : [1.16, 0.2, 0.94, 0.64], 0.07, 'rgba(214,230,238,0.42)'); }
}
// A car that somebody left in the street, l by w metres: rust, dents, broken glass and a flat tyre, never the same twice.
const OLD = ['#6b4a38', '#5f625f', '#7a694f', '#4e5a5c', '#7b776b', '#5c3f36'];
export function oldCar(g, l, w, seed, lx, ly, ppm) {
  const p = new Pen(g), d = i => dice(seed * 7 + i), burnt = d(1) < 0.2, body = burnt ? '#48423c' : OLD[(d(2) * 6) | 0], x0 = l / 2, y0 = w / 2, dark = '#14130f', glass = i => (burnt || d(i) < 0.4 ? dark : '#2b363a'); p.px = ppm;
  g.save(); g.scale(l * 0.62, w * 0.82); const f = g.createRadialGradient(0, 0, 0.55, -lx * 0.05, -ly * 0.05, 1); f.addColorStop(0, 'rgba(14,12,9,0.62)'); f.addColorStop(0.5, 'rgba(14,12,9,0.3)'); f.addColorStop(1, 'rgba(14,12,9,0)'); g.fillStyle = f; g.fillRect(-1.1, -1.1, 2.2, 2.2); g.restore();   // what lies under it is dark, and fades
  for (const [i, x, s] of [[3, 0.3, 1], [4, 0.3, -1], [5, -0.3, 1], [6, -0.3, -1]]) { const flat = d(i) < 0.3 ? 0.09 : 0; p.box(x * l - 0.31 - flat, s * (y0 - 0.02) - 0.1 - flat * 0.4, 0.62 + flat * 2, 0.2 + flat * 0.8, 0.06, '#1c1b18'); }
  p.skin = patches(seed & 1023, [[burnt ? '#2a2521' : tone(body, 0.9), 4, 0.5], ['#5f402e', burnt ? 6 : 3, 0.2], ['#73503a', 2, 0.1]], x0, y0, 0.8);
  p.box(-x0 - 0.03, -y0 - 0.03, l + 0.06, w + 0.06, 0.3, tone(body, 0.36)); plate(p, [x0, -y0 * 0.62, x0 - 0.24, -y0, 0.24 - x0, -y0, -x0, -y0 * 0.72, -x0, y0 * 0.72, 0.24 - x0, y0, x0 - 0.24, y0, x0, y0 * 0.62], 0.16, 0.12, body, lx, ly);
  const F = l * 0.2, R = -l * 0.3, m = (F + R) / 2;   // where bonnet and boot begin
  p.line([F + 0.1, -y0 * 0.8, x0 - 0.14, -y0 * 0.66], 0.035, tone(body, 0.55)); p.line([F + 0.1, y0 * 0.8, x0 - 0.14, y0 * 0.66], 0.035, tone(body, 0.55)); p.line([R - 0.16, -y0 * 0.78, R - 0.16, y0 * 0.78], 0.035, tone(body, 0.55));
  p.poly([F + 0.16, -y0 * 0.72, F - 0.34, -y0 * 0.6, F - 0.34, y0 * 0.6, F + 0.16, y0 * 0.72], glass(7)); p.poly([R - 0.08, -y0 * 0.66, R + 0.26, -y0 * 0.58, R + 0.26, y0 * 0.58, R - 0.08, y0 * 0.66], glass(8)); for (const s of [-1, 1]) p.poly([F - 0.16, s * y0 * 0.8, F - 0.44, s * y0 * 0.66, R + 0.36, s * y0 * 0.66, R + 0.1, s * y0 * 0.8], glass(9 + s));
  if (!burnt) plate(p, [F - 0.36, -y0 * 0.6, R + 0.26, -y0 * 0.6, R + 0.26, y0 * 0.6, F - 0.36, y0 * 0.6], 0.12, 0.1, tone(body, 1.08), lx, ly, m); else p.comb([-0.5, 0.1, 0.62].map(k => [m + k, -y0 * 0.6, m + k, y0 * 0.6]), 0.07, '#5b5148');
  if (d(7) >= 0.4 && !burnt) p.line([F + 0.04, -y0 * 0.4, F - 0.22, 0], 0.07, 'rgba(214,230,236,0.45)'); else for (let i = 0; i < 9; i++) p.oval(F + 0.1 + d(i + 20) * 0.6, (d(i + 30) - 0.5) * w * 0.8, 0.03, 0.022, 'rgba(206,222,222,0.7)');   // or splinters on the bonnet
  for (let i = 0; i < 3; i++) { const x = (d(i + 40) - 0.5) * l * 0.86, s = d(i + 43) < 0.5 ? -1 : 1, r = 0.12 + d(i + 46) * 0.16; p.oval(x, s * y0 * 0.84, r * 1.5, r * 0.6, 'rgba(12,11,9,0.38)'); p.oval(x - lx * 0.05, s * y0 * 0.84 - ly * 0.05, r * 1.1, r * 0.3, 'rgba(255,246,224,0.16)'); }
  for (const s of [-1, 1]) { p.oval(x0 - 0.09, s * y0 * 0.7, 0.06, 0.12, burnt || d(12 + s) < 0.4 ? dark : '#b9b6a2'); p.line([0.08 - x0, s * y0 * 0.8, 0.08 - x0, s * y0 * 0.55], 0.07, burnt ? dark : '#5e2a20'); }
  if (d(50) < 0.3) { g.save(); g.translate(x0 - 0.4, 0); g.rotate((d(51) - 0.5) * 0.5); p.box(-0.55, -y0 * 0.72, 0.95, w * 0.72, 0.08, tone(body, 0.42)); plate(p, [0.3, -y0 * 0.66, -0.52, -y0 * 0.7, -0.52, y0 * 0.7, 0.3, y0 * 0.66], 0.1, 0.1, tone(body, 1.1), lx, ly, -0.1); g.restore(); }   // the bonnet has sprung open
  if (burnt) { soot(p, F + 0.5, 0, 0.9, 0.8, 0.8); soot(p, m, 0, 1.1, 0.8, 0.7); }
}
const spare = (p, x, y) => { p.box(x - 0.14, y - 0.44, 0.28, 0.88, 0.1, '#1f1f1c'); for (let i = 0; i < 5; i++) p.line([x - 0.1, y - 0.32 + i * 0.16, x + 0.1, y - 0.32 + i * 0.16], 0.04, '#3a3a34'); };

export const TURRET = {
  tank(p, c, lx, ly, o) {
    const { st, side, set } = o, gone = st === 'destroyed', open = st === 'abandoned' || gone, crew = open ? null : side;
    if (side === 'red') {   // a round flat turret: bricks in a wedge round the front, a snorkel across the back
      gun(p, 1.1, 5.4, 0.2, tone(c.hull, 0.86), lx, ly, 0.62); if (!p.shade || p.far) p.rod([2.95, 0, 3.75, 0], 0.31, tone(c.hull, 0.9), lx, ly, 0);
      p.lump(-1.86, -0.92, 0.55, 1.84, 0.12, tone(c.hull, 0.82), lx, ly); const R = [], n = 22; for (let i = 0; i < n; i++) { const a = i * TAU / n, k = Math.cos(a) > 0.4 ? 1.04 : 1; R.push(Math.cos(a) * 1.42 * k, Math.sin(a) * 1.27); } plate(p, R, 0.3, 0.28, c.hull, lx, ly); if (p.sil) { p.box(-1.86, -0.92, 0.5, 1.84, 0.1, c.dark); return; }
      for (let j = 1; j >= 0; j--) for (let i = -4; i <= 4; i++) if (i) { const a = i * 0.255 + (i > 0 ? -0.05 : 0.05), r = 1.42 - j * 0.34, g = p.g, x = Math.cos(a) * r * 1.02, y = Math.sin(a) * r * 0.93, q = a * 0.72 + (i > 0 ? -0.18 : 0.18), u = Math.cos(q), v = Math.sin(q); g.save(); g.translate(x, y); g.rotate(q); p.lump(-0.17, -0.15, 0.36, 0.3, 0.03, tone(c.hull, 1.03 - 0.07 * ((i + j) & 1)), lx * u + ly * v, ly * u - lx * v, 0.055); g.restore(); }
      p.lump(0.98, -0.2, 0.42, 0.4, 0.05, tone(c.hull, 0.8), lx, ly); p.lump(0.5, -0.78, 0.38, 0.3, 0.04, tone(c.hull, 0.94), lx, ly); p.box(0.8, -0.74, 0.07, 0.22, 0.02, '#4d3f3a'); if (!gone) { p.rod([-1.66, -0.86, -1.66, 0.86], 0.24, tone(c.dark, 1.2), lx, ly); for (const k of [-0.5, 0.5]) p.line([-1.78, k, -1.54, k], 0.05, tone(c.dark, 0.6)); baggage(p, -1.35, set ? 0.5 : -1.0, set ? 1.0 : -0.5, 0.4, side, set, lx, ly); }
      hatch(p, -0.05, -0.5, 0.27, c.hull, open, lx, ly); p.ring(-0.32, 0.46, 0.41, 0.07, tone(c.hull, 0.6)); hatch(p, -0.32, 0.46, 0.31, c.hull, open, lx, ly, crew); if (!gone) { p.rod([-0.02, 0.72, 0.98, 0.82], 0.07, STEEL, lx, ly); p.lump(0.0, 0.76, 0.26, 0.2, 0.03, '#4c4a30', lx, ly); }
      tubes(p, 0.5, -1.13, -1, 3, c); tubes(p, 0.34, 1.15, 1, 2, c); panel(p, -1.32, -0.34, 0.32, 0.68, c, st); whip(p, -1.1, 0.95, -1.35, 0.42);
    } else {   // long and square, with an arrow of armour in front and a rack of bags behind
      gun(p, 1.6, 5.4, 0.19, tone(c.hull, 0.92), lx, ly, 0.7); if (!p.shade || p.far) p.rod([3.1, 0, 3.75, 0], 0.29, tone(c.hull, 0.94), lx, ly, 0);
      p.box(-2.62, -1.02, 0.75, 2.04, 0.08, c.dark); if (!gone) { baggage(p, -2.56, -0.94, 0.96, 0.44, side, set, lx, ly); roll(p, -2.1, set ? 0.1 : -0.15, 1.5, 0.24, BAGS.blue[set ? 0 : 3], lx, ly); } if (!p.sil) { p.g.beginPath(); p.g.roundRect(-2.62, -1.02, 0.75, 2.04, 0.08); p.g.lineWidth = 0.05; p.g.strokeStyle = tone(c.hull, 0.72); p.g.stroke(); }
      plate(p, [1.92, -0.3, 1.0, -1.24, -1.45, -1.3, -2.0, -1.08, -2.0, 1.08, -1.45, 1.3, 1.0, 1.24, 1.92, 0.3], 0.34, 0.2, c.hull, lx, ly); if (p.sil) { p.box(0.5, 0.42, 0.42, 0.34, 0.05, c.glass); return; }
      for (const s of [-1, 1]) { p.line([1.42, s * 0.3, 0.66, s * 1.2], 0.05, tone(c.hull, 0.5)); p.line([1.38, s * 0.3, 0.62, s * 1.2], 0.03, 'rgba(255,250,232,0.3)'); p.line([-1.3, s * 1.02, 0.5, s * 0.98], 0.035, tone(c.hull, 0.62)); tubes(p, -0.72, s * 1.2, s, 4, c); } p.lump(1.3, -0.27, 0.5, 0.54, 0.06, tone(c.hull, 0.84), lx, ly);
      p.lump(0.5, 0.46, 0.5, 0.42, 0.05, tone(c.hull, 0.96), lx, ly); p.box(0.88, 0.51, 0.09, 0.32, 0.02, gone ? '#0f0e0d' : c.glass); p.dome(0.22, 0.08, 0.2, 0.2, tone(c.dark, 1.05), lx, ly); p.box(0.29, 0.0, 0.08, 0.16, 0.02, c.glass);
      p.line([-1.34, -0.95, -1.34, 0.95], 0.04, tone(c.hull, 0.58)); hatch(p, -0.36, -0.5, 0.31, c.hull, open, lx, ly); p.ring(-0.4, 0.5, 0.44, 0.08, tone(c.hull, 0.6)); hatch(p, -0.4, 0.5, 0.33, c.hull, open, lx, ly, crew); if (!open) for (let i = 0; i < 7; i++) { const a = -1.5 + i * 0.5; vision(p, -0.4 + Math.cos(a) * 0.43, 0.5 + Math.sin(a) * 0.43, a, c); }
      if (!gone) { p.rod([-0.2, -0.78, 0.62, -0.86], 0.075, STEEL, lx, ly); p.lump(-0.2, -0.98, 0.24, 0.18, 0.03, '#55603f', lx, ly); } panel(p, -1.82, -0.36, 0.34, 0.72, c, st); for (const s of [-1, 1]) whip(p, -1.85, s * 0.9, -1.2, s * 0.32);
    }
    if (gone) { soot(p, 0, 0, 0.9, 0.8, 0.9); p.oval(0.2, -0.75, 0.13, 0.1, '#070605'); }
  },
  ifv(p, c, lx, ly, o) {
    const { st, side } = o, gone = st === 'destroyed', open = st === 'abandoned' || gone, crew = open ? null : side; gun(p, 0.6, 3.08, 0.12, tone(c.dark, 0.75), lx, ly, 0, 0.06);
    if (side === 'red') { const R = []; for (let i = 0; i < 18; i++) R.push(Math.cos(i * TAU / 18) * 0.94, Math.sin(i * TAU / 18) * 0.86); plate(p, R, 0.22, 0.2, c.hull, lx, ly); p.lump(0.5, -0.2, 0.42, 0.4, 0.05, tone(c.hull, 0.8), lx, ly); }
    else { p.box(-1.5, -0.62, 0.5, 1.24, 0.06, c.dark); if (!gone) baggage(p, -1.47, -0.56, 0.58, 0.4, side, o.set, lx, ly); plate(p, [1.02, -0.36, 0.7, -0.84, -0.85, -0.9, -1.14, -0.62, -1.14, 0.62, -0.85, 0.9, 0.7, 0.84, 1.02, 0.36], 0.2, 0.15, c.hull, lx, ly); p.lump(0.7, -0.2, 0.4, 0.4, 0.05, tone(c.hull, 0.82), lx, ly); }
    if (p.sil) { p.box(-0.5, -1.08, 0.95, 0.28, 0.05, c.dark); return; }
    if (side === 'red') { p.rod([-0.62, -1.0, 0.62, -0.92], 0.22, gone ? c.dark : '#5b5a38', lx, ly); p.line([0.5, -0.93, 0.62, -0.92], 0.24, '#2c2b1e'); } else { p.lump(-0.52, -1.1, 1.0, 0.3, 0.05, tone(c.hull, 0.86), lx, ly); p.line([-0.45, -0.95, 0.42, -0.95], 0.03, tone(c.hull, 0.5)); for (const k of [-1.03, -0.88]) p.oval(0.5, k, 0.03, 0.055, '#0f100d'); }
    p.lump(0.2, 0.3, 0.36, 0.3, 0.04, tone(c.hull, 0.94), lx, ly); p.box(0.49, 0.34, 0.07, 0.22, 0.02, c.glass); p.rod([0.5, 0.25, 1.35, 0.25], 0.06, STEEL, lx, ly, 0.03); hatch(p, -0.34, -0.36, 0.24, c.hull, open, lx, ly); hatch(p, -0.34, 0.36, 0.27, c.hull, open, lx, ly, crew);
    tubes(p, 0.36, 0.86, 1, 3, c, 0.17); if (side !== 'red') tubes(p, 0.36, -0.74, -1, 1, c); panel(p, -1.0, -0.26, 0.24, 0.52, c, st); whip(p, -0.8, 0.7, -1.1, 0.35); if (gone) soot(p, 0, 0, 0.7, 0.6, 0.9);
  },
  mrap(p, c, lx, ly, o) {   // the gunner behind his shields
    const { st } = o, gone = st === 'destroyed'; p.dome(0, 0, 0.62, 0.62, tone(c.hull, 0.86), lx, ly); if (p.sil) p.oval(0, 0, 0.62, 0.62, c.dark); p.ring(0, 0, 0.5, 0.05, tone(c.hull, 0.5)); if (!p.sil) p.oval(-0.1, 0, 0.38, 0.38, '#171713');
    p.rod([0.1, 0, 1.75, 0], 0.085, STEEL, lx, ly, 0.03); p.limb([0.1, 0, 0.72, 0], 0.17, '#2e2f29'); for (let i = 0; i < 4; i++) p.line([0.95 + i * 0.16, -0.05, 0.95 + i * 0.16, 0.05], 0.05, '#4a4b42'); if (!gone) p.lump(0.22, 0.12, 0.34, 0.24, 0.03, '#59643f', lx, ly);
    for (const s of [-1, 1]) { p.poly([0.6, s * 0.64, 0.76, s * 0.58, 0.76, s * 0.12, 0.6, s * 0.12], tone(c.hull, 0.8)); p.line([0.72, s * 0.56, 0.72, s * 0.15], 0.06, tone(c.hull, 1.22)); p.box(-0.62, s * 0.58 - 0.07, 1.22, 0.14, 0.03, tone(c.hull, s * ly > 0 ? 1.18 : 0.82)); p.line([-0.1, s * 0.58, 0.3, s * 0.58], 0.05, gone ? '#15130f' : '#4d626e'); }
    if (!gone && st !== 'abandoned') { p.oval(-0.14, 0, 0.16, 0.27, KIT.blue[0].cloth); p.limb([-0.1, -0.2, 0.14, -0.1], 0.1, KIT.blue[0].cloth); p.limb([-0.1, 0.2, 0.14, 0.1], 0.1, KIT.blue[0].cloth); helmet(p, KIT.blue[0], -0.08, 0, 0.15, 'blue', lx, ly, 20); } panel(p, -0.92, -0.26, 0.24, 0.52, c, st);
  },
  aa(p, c, lx, ly, o) {
    const { st, side } = o, gone = st === 'destroyed', open = st === 'abandoned' || gone, tip = '#17180f';
    if (side === 'red') {   // a Shilka: a broad flat turret, four thin barrels close together, the dish on its back
      if (!p.shade || p.far) for (const y of [-0.36, -0.12, 0.12, 0.36]) { p.rod([0.9, y, 3.15, y], 0.085, STEEL, lx, ly, 0.03); p.limb([2.9, y, 3.15, y], 0.14, tip); for (let i = 0; i < 3; i++) p.line([1.7 + i * 0.35, y - 0.03, 1.7 + i * 0.35, y + 0.03], 0.06, '#4a4a3c'); }
      plate(p, [1.3, -0.72, 0.95, -1.14, -1.2, -1.24, -1.62, -0.92, -1.62, 0.92, -1.2, 1.24, 0.95, 1.14, 1.3, 0.72], 0.24, 0.18, c.hull, lx, ly); if (p.sil) { p.oval(-1.1, 0, 0.52, 0.52, c.hull); return; }
      p.lump(0.66, -0.54, 0.7, 1.08, 0.06, tone(c.dark, 1.15), lx, ly); for (const y of [-0.27, 0, 0.27]) p.line([0.72, y, 1.3, y], 0.04, tone(c.dark, 0.6)); hatch(p, -0.2, -0.7, 0.25, c.hull, open, lx, ly); hatch(p, -0.2, 0.7, 0.27, c.hull, open, lx, ly, open ? null : side); for (const s of [-1, 1]) p.line([0.3, s * 1.02, -1.0, s * 1.06], 0.035, tone(c.hull, 0.58));
      if (!gone) { p.lump(-1.42, -0.2, 0.75, 0.4, 0.05, tone(c.hull, 0.75), lx, ly); p.dome(-1.1, 0, 0.55, 0.55, tone(c.hull, 1.12), lx, ly, 0, 0.12); p.ring(-1.1, 0, 0.53, 0.06, tone(c.hull, 0.6)); for (let i = 0; i < 6; i++) { const a = i * TAU / 6; p.line([-1.1, 0, -1.1 + Math.cos(a) * 0.48, Math.sin(a) * 0.48], 0.03, tone(c.hull, 0.78)); } p.oval(-1.1, 0, 0.13, 0.13, tone(c.dark, 0.9)); panel(p, 0.16, 0.3, 0.27, 0.5, c, st); whip(p, -1.3, -1.0, -1.1, -0.35); } else soot(p, -0.2, 0, 1.1, 0.8, 0.9);
      return;
    }
   // A Gepard: a turret between two arms, on each arm a long thin gun with a cage at the muzzle, a round radar dish in front and the turning one behind.
    for (const s of [-1, 1]) {
      const y = s * 1.44; if (!p.shade || p.far) {
        p.rod([1.0, y, 4.3, y], 0.13, STEEL, lx, ly, 0.04); if (!p.sil) for (let i = 0; i < 6; i++) p.line([2.25 + i * 0.3, y - 0.05, 2.25 + i * 0.3, y + 0.05], 0.035, '#55574b'); p.rod([1.0, y, 2.1, y], 0.23, tone(c.hull, 0.74), lx, ly, 0.04); for (const x of [1.45, 1.85]) p.line([x, y - 0.1, x, y + 0.1], 0.045, tone(c.hull, 0.45));
        p.rod([4.02, y, 4.5, y], 0.26, tip, lx, ly, 0.04); if (!p.sil) { for (let i = 0; i < 3; i++) p.line([4.06 + i * 0.17, y - 0.1, 4.06 + i * 0.17, y + 0.1], 0.05, '#63655a'); p.oval(4.6, y, 0.03, 0.07, '#050504'); }
      }
      p.limb([-0.1, s * 0.95, -0.1, y], 0.55, tone(c.dark, 1.05)); const a = [-1.12, y - 0.27, 0.95, y - 0.27, 1.16, y - 0.16, 1.16, y + 0.16, 0.95, y + 0.27, -1.12, y + 0.27, -1.24, y + 0.16, -1.24, y - 0.16]; plate(p, a, 0.12, 0.09, tone(c.hull, s * ly > 0 ? 1.04 : 0.92), lx, ly, 0, y);
      if (!p.sil) { p.lump(-0.95, y - 0.13, 0.62, 0.26, 0.04, tone(c.hull, 0.8), lx, ly, 0.03); p.lump(-0.2, y - 0.14, 0.75, 0.28, 0.04, tone(c.dark, 1.1), lx, ly, 0.03); for (let i = 0; i < 5; i++) p.line([-0.12 + i * 0.15, y - 0.09, -0.12 + i * 0.15, y + 0.09], 0.05, i & 1 ? '#8a7236' : tone(c.dark, 0.6)); }   // the belt of rounds under its cover
    }
    plate(p, [1.3, -0.66, 1.0, -1.04, -1.55, -1.08, -1.88, -0.82, -1.88, 0.82, -1.55, 1.08, 1.0, 1.04, 1.3, 0.66], 0.26, 0.17, c.hull, lx, ly); if (p.sil) { p.oval(1.52, 0, 0.3, 0.6, c.hull); return; }
    if (!gone) {   // the tracking radar looks where the guns look
      p.lump(0.95, -0.24, 0.5, 0.48, 0.06, tone(c.dark, 1.0), lx, ly); p.oval(1.5 - lx * 0.1, -ly * 0.1, 0.3, 0.63, 'rgba(9,11,12,0.45)'); p.oval(1.48, 0, 0.3, 0.62, tone(c.hull, 0.55)); p.oval(1.56, 0, 0.24, 0.56, tone(c.hull, 1.3)); p.oval(1.62 - lx * 0.03, -ly * 0.1, 0.16, 0.42, tone(c.hull, 1.02)); p.line([1.6, -0.36, 1.86, 0, 1.6, 0.36], 0.035, '#34362f'); p.oval(1.86, 0, 0.06, 0.07, '#22231e');
    }
    hatch(p, -0.05, -0.46, 0.27, c.hull, open, lx, ly); hatch(p, -0.05, 0.46, 0.3, c.hull, open, lx, ly, open ? null : side); p.lump(0.5, -0.24, 0.34, 0.48, 0.05, tone(c.hull, 0.92), lx, ly); p.box(0.78, -0.18, 0.07, 0.36, 0.02, c.glass);
    for (const s of [-1, 1]) { tubes(p, 0.92, s * 0.92, s, 4, c, 0.17); p.line([0.2, s * 0.9, -1.4, s * 0.92], 0.035, tone(c.hull, 0.6)); } p.lump(-1.56, -0.56, 0.5, 1.12, 0.06, tone(c.dark, 1.12), lx, ly); p.dome(-1.72, 0, 0.27, 0.27, tone(c.dark, 0.95), lx, ly); panel(p, -0.98, -0.28, 0.27, 0.56, c, st); if (gone) soot(p, -0.2, 0, 1.2, 0.8, 0.9); else whip(p, -1.6, 0.9, -1.0, 0.35);
  },
  cmdv(p, c, lx, ly, o) {   // a small station with the machine gun, fired from inside
    const { st } = o; if (p.sil) p.box(-0.34, -0.32, 0.68, 0.64, 0.08, c.dark); p.lump(-0.34, -0.32, 0.68, 0.64, 0.08, tone(c.dark, 1.1), lx, ly, 0.08); p.rod([0.1, 0.06, 1.75, 0.06], 0.085, STEEL, lx, ly, 0.04); p.limb([0.1, 0.06, 0.7, 0.06], 0.16, '#2e2f29'); if (st !== 'destroyed') p.lump(-0.12, 0.16, 0.36, 0.24, 0.03, '#59643f', lx, ly);
    p.lump(0.0, -0.3, 0.28, 0.24, 0.03, tone(c.hull, 0.9), lx, ly); p.box(0.22, -0.26, 0.06, 0.16, 0.02, c.glass); panel(p, -0.32, -0.26, 0.17, 0.52, c, st);
  },
  technical(p, c, lx, ly, o) {
    const { st } = o; p.rod([-0.1, 0, 1.55, 0], 0.085, STEEL, lx, ly, 0.04); p.limb([-0.1, 0, 0.5, 0], 0.17, '#2e2f29'); for (let i = 0; i < 4; i++) p.line([0.75 + i * 0.18, -0.05, 0.75 + i * 0.18, 0.05], 0.05, '#4a4b42'); p.box(0.1, 0.08, 0.26, 0.2, 0.03, '#59613f');
    for (const y of [-0.42, 0.06]) { p.box(0.42, y, 0.08, 0.36, 0.02, '#54513f'); p.line([0.48, y + 0.03, 0.48, y + 0.33], 0.03, '#7d7a63'); }
    if (st === 'ok' || st === 'immobile') { const k = KIT.red[2]; p.oval(-0.42, 0, 0.17, 0.28, k.cloth); p.box(-0.54, -0.16, 0.24, 0.32, 0.06, k.vest); p.limb([-0.4, -0.22, -0.12, -0.08], 0.11, k.cloth); p.limb([-0.4, 0.22, -0.12, 0.08], 0.11, k.cloth); helmet(p, k, -0.36, 0, 0.15, 'red', lx, ly, 20); }
  },
};
// The search radar that keeps turning on an air defence vehicle: a bent grating on a foot, with a horn in front of it.
export function dish(p, c, lx, ly) {
  p.rod([-0.12, 0, 0.42, 0], 0.12, tone(c.dark, 1.1), lx, ly); const out = [], back = []; for (let i = -6; i <= 6; i++) { const y = i * 0.17, x = 0.04 + y * y * 0.3; out.push(x + 0.17, y); back.unshift(x - 0.12, y); } p.poly([...out, ...back], tone(c.hull, 1.24)); if (p.sil) return;
  for (let i = -5; i <= 5; i++) { const y = i * 0.18, x = 0.04 + y * y * 0.3; p.line([x - 0.08, y, x + 0.13, y], 0.035, tone(c.hull, 0.62)); } const rim = out.map((v, i) => (i & 1 ? v : v - 0.02)); p.line(rim, 0.05, 'rgba(255,250,232,0.55)'); p.oval(0.46, 0, 0.09, 0.12, '#23241d'); p.oval(-0.04, 0, 0.1, 0.1, tone(c.dark, 0.7));
}
// Where the turret sits (metres ahead of the centre), how far the muzzle reaches, how tall it is for shadows, trackwidth, where the tracks end in front, and half the length and width of what throws the shadow, of the hull (body) and of the turret (top).
export const VEHICLE_SHAPE = {
  tank: { pivot: -0.25, muzzle: 5.5, tall: 1.5, half: 4.4, reach: 5.9, gauge: 1.42, front: 3.52, body: [3.45, 1.7], top: [1.5, 1.15] },
  ifv: { pivot: 0.1, muzzle: 3.1, tall: 1.5, half: 3.9, reach: 3.5, gauge: 1.24, front: 2.95, body: [2.95, 1.46], top: [0.75, 0.75] },
  mrap: { pivot: -0.55, muzzle: 1.8, tall: 1.7, half: 3.6, reach: 2.2, gauge: 1.16, body: [2.7, 1.12], top: [0.5, 0.55] },
  aa: { pivot: -0.2, muzzle: 4.55, tall: 2, half: 4.1, reach: 5, gauge: 1.32, front: 3.3, body: [3.2, 1.45], top: [1.2, 1.1], radar: { blue: -1.72, red: -1.1 } },
  cmdv: { pivot: 0.1, muzzle: 1.8, tall: 2.2, half: 4.0, reach: 2.2, gauge: 1.16, body: [2.8, 1.12], top: [0.3, 0.28] },
  truck: { pivot: 0, muzzle: 1.8, tall: 2.4, half: 3.85, reach: 1, gauge: 1.06, body: [3.55, 1.12] },
  technical: { pivot: -1.35, muzzle: 1.6, tall: 1.1, half: 3.1, reach: 2.0, gauge: 0.86, body: [2.3, 0.82] },
};
