// Soldiers from straight above. Drawn in metres, facing +x, centred on the chest. lx, ly points to the sun in the soldier's own frame.
// px is how many pixels a metre gets: under 14 pouches, straps, patches and hands are left out, and a weapon never gets thinner than a pixel.
import { clamp } from '../core/math.js';
import { tone, parseColor, dice } from './pen.js';

// Ours: patches of green, brown and pale tan, cool and light. His: sand and brown, older, and people in what they had at home.
// Looks differ in colour and gear, never in outline, because the line round a man is drawn from the first one (see rims.js). His second, fifth and eighth carry no pack.
const TAN = '#9c8c5e', FACE = '#977450', own = (cloth, marks, helmet, gear, vest, pack) => ({ cloth, marks, legs: shade(cloth, 0.84), helmet, head: 'helmet', gear, vest, pack, hands: TAN, boot: '#594e39', skin: '#c99f7f', band: '#66808c' });
const foe = (cloth, marks, helmet, gear, vest, pack) => ({ cloth, marks, legs: shade(cloth, 0.8), helmet, head: 'pot', gear, vest, pack, hands: FACE, boot: '#2b2219', skin: FACE, band: '#93542f' });
const cell = (cloth, legs, head, helmet, vest, pack, stripe = null) => ({ cloth, marks: null, legs, helmet, head, stripe, vest, pack, hands: FACE, boot: '#37302a', skin: FACE, band: '#93542f' });
export const KIT = {
  blue: [
    own('#a1a382', ['#5e734a', '#7a664a', '#b8ac82'], '#999f77', 'goggles', '#474e3b', '#6e7553'),
    own('#959d7b', ['#566c45', '#725f46', '#aca07a'], '#85946c', 'mount', '#414837', '#8a8059'),
    own('#aaaa88', ['#667a51', '#826d51', '#c2b489'], '#b1a981', 'lamp', '#575b44', '#5a6446'),
    own('#919975', ['#52693f', '#6c5a42', '#a59b74'], '#8e9871', 'net', '#4d4b39', '#767e58'),
  ],
  red: [
    foe('#92784a', ['#38281a', '#65522d', '#bda470'], '#575537', 'cover', '#271c12', '#5a4c2e'),
    foe('#836d43', ['#342518', '#5c4a29', '#a88f5b'], '#4c4e38', 'steel', '#231a11', '#54452c'),
    foe('#9d8150', ['#432d1b', '#6c5833', '#c8ae78'], '#6b5c38', 'net', '#2c2015', '#474027'),
    cell('#574c44', '#474c55', 'hood', '#574c44', '#33291f', '#6e5838'), cell('#6c3b2c', '#5b4e3c', 'cap', '#2f2822', '#3a2e1f', '#4d3b2b'), cell('#927039', '#4a3f33', 'scarf', '#bba47c', '#41331f', '#4a4433'),
    cell('#6a6038', '#4a5058', 'hair', '#2c211a', '#2f261b', '#644834'), cell('#786d5a', '#312d2a', 'beanie', '#6f3a2b', '#45372a', '#4d3b2b', '#c9bda4'), cell('#5a4230', '#83693f', 'hair', '#241812', '#2a2018', '#6b5f42'),
  ],
};
// What a number means. Ours: four looks, plus 4 for whoever leads and 8 for an engineer. His: three looks of a soldier, plus 3 for a leader, plus 6 or 9 for the men of a cell.
const LOOKS = { blue: v => [KIT.blue[v % 4], v >> 2], red: v => [KIT.red[v < 6 ? v % 3 : 3 + (v - 6) % 6], v >= 3 && v < 6 ? 1 : 0] };
// From far away only the tint is left, so whoever differs in small gear shares a picture with the others.
export const plain = (side, v) => (side === 'blue' ? v % 4 : v < 6 ? v % 3 : v);
function shade(hex, f) { return '#' + parseColor(hex).map(v => Math.round(Math.min(255, v * f)).toString(16).padStart(2, '0')).join(''); }
// The same clothes on a man who is out of it. He must not catch the eye like one who still fights: no light, no badge.
const faded = new Map();
function fade(kit, f) {
  let k = faded.get(kit); if (!k) faded.set(kit, k = {}); const dull = c => { const [r, g, b] = parseColor(c), m = (r + g + b) / 3; return '#' + [r, g, b].map((v, i) => Math.round((v * 0.72 + m * 0.28 + (i ? 0 : 4)) * f).toString(16).padStart(2, '0')).join(''); };
  return k[f] ||= Object.fromEntries(Object.entries(kit).map(([n, c]) => [n, Array.isArray(c) ? c.map(dull) : c && c[0] === '#' ? dull(c) : c]));
}

const GUN = '#1f201c', GUN2 = '#34352f', WOOD = '#7f5531', EDGE = '#80837a', BRASS = '#c19c4c', SUN = 'rgba(255,248,224,', DIM = 'rgba(9,11,15,';
export const thick = (w, px) => w * clamp(1.15 / (w * px), 1, 2.6);
// Round things: bright where they look at the sun, dark on the far side.
function swell(p, x, y, rx, ry, lx, ly, hi = 0.36, lo = 0.46, rot = 0) {
  if (p.sil) return; const r = Math.max(rx, ry), f = p.g.createRadialGradient(x + lx * r * 0.5, y + ly * r * 0.5, r * 0.08, x + lx * r * 0.1, y + ly * r * 0.1, r * 1.3);
  f.addColorStop(0, `${SUN}${hi})`); f.addColorStop(0.45, `${SUN}0)`); f.addColorStop(0.5, `${DIM}0)`); f.addColorStop(1, `${DIM}${lo})`); p.oval(x, y, rx, ry, f, rot);
}
// Patches of camouflage inside an oval: leaves of cloth, most of them lying across him.
function leaves(p, x, y, rx, ry, cols, seed, size = 0.08, n = 8, rot = 0) {
  if (p.sil || !cols) return; const g = p.g; g.save(); g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); g.clip();
  for (let i = 0; i < n; i++) { const a = dice(seed + i * 5), b = dice(seed + i * 5 + 1), s = size * (0.7 + 0.7 * dice(seed + i * 5 + 2)); p.oval(x + (a - 0.5) * rx * 2, y + ((i + b) / n * 2 - 1) * ry, s * 0.55, s * 1.1, cols[i % cols.length], (dice(seed + i * 5 + 3) - 0.5) * 1.9); }
  g.restore();
}
export function weapon(p, key, x, y, px = 32, ly = -1) {
  const s = ly > 0 ? 1 : -1, fine = px >= 14 && !p.sil, bar = (a, b, w, c = GUN) => p.limb([x + a, y, x + b, y], thick(w, px), c), leg = (a, b, dy, w = 0.03) => p.limb([x + a, y, x + b, y + dy], thick(w, px * 1.6), GUN2);
  const shine = (a, b, w) => { if (fine) p.line([x + a, y + s * w * 0.3, x + b, y + s * w * 0.3], 0.018, EDGE); }, block = (a, b, w, c) => { if (fine) p.box(x + a, y - w / 2, b - a, w, 0.015, c); };
  const scope = (a, b, w) => { if (!fine) return; p.limb([x + a, y, x + b, y], w, '#2b2d28'); p.limb([x + b, y, x + b + 0.03, y], w * 1.5, '#23251f'); p.line([x + a, y + s * w * 0.25, x + b, y + s * w * 0.25], 0.018, '#8d9086'); p.oval(x + b + 0.055, y, 0.014, w * 0.5, '#7fa0a8'); };
  switch (key) {
    case 'smg': bar(-0.05, 0.34, 0.06); bar(0.3, 0.54, 0.08, GUN2); leg(0.2, 0.2, 0.12, 0.045); block(0.04, 0.14, 0.06, '#4b4d45'); shine(0, 0.52, 0.07); break;
    case 'shotgun': bar(-0.07, 0.1, 0.08, WOOD); bar(0.06, 0.72, 0.055); bar(0.28, 0.46, 0.09, WOOD); if (fine) for (let i = 0; i < 4; i++) p.line([x + 0.09 + i * 0.04, y - s * 0.045, x + 0.09 + i * 0.04, y - s * 0.085], 0.026, i % 4 ? '#a83c2b' : BRASS); shine(0.46, 0.72, 0.055); break;
    case 'rifle': bar(-0.1, 0.08, 0.08, WOOD); bar(0.06, 0.7, 0.05); bar(0.1, 0.32, 0.075); bar(0.33, 0.48, 0.08, WOOD); p.limb([x + 0.23, y, x + 0.28, y + 0.08, x + 0.36, y + 0.13], thick(0.055, px * 1.3), GUN2); if (fine) p.line([x + 0.62, y - 0.03, x + 0.62, y + 0.03], 0.03, '#2a2b26'); shine(0.1, 0.68, 0.05); break;
    case 'lmg': bar(-0.08, 0.88, 0.055); bar(-0.1, 0.06, 0.085, GUN2); bar(0.1, 0.44, 0.095); p.box(x + 0.14, y + 0.03, 0.18, 0.16, 0.035, '#4a5138'); if (fine) { p.line([x + 0.16, y + 0.11, x + 0.3, y + 0.11], 0.02, '#6d7652'); p.line([x + 0.2, y + 0.045, x + 0.28, y + 0.02], 0.035, BRASS); } leg(0.62, 0.8, -0.15); leg(0.62, 0.8, 0.15); scope(0.12, 0.22, 0.055); shine(0.24, 0.86, 0.06); break;
    case 'gpmg': bar(-0.1, 1.04, 0.065); bar(-0.14, 0.06, 0.1, GUN2); bar(0.06, 0.5, 0.12); if (px >= 9) { const belt = [x + 0.26, y + 0.05, x + 0.24, y + 0.17, x + 0.13, y + 0.26, x - 0.02, y + 0.28]; p.limb(belt, 0.058, '#a88a45'); if (p.sil && !p.open) p.poly([...belt, x, y], GUN); } if (fine) { p.comb([[0.24, 0.1, 0.29, 0.11], [0.21, 0.16, 0.26, 0.19], [0.16, 0.2, 0.19, 0.25], [0.09, 0.23, 0.11, 0.285], [0.02, 0.25, 0.03, 0.3]].map(([a, b, c, d]) => [x + a, y + b, x + c, y + d]), 0.016, '#5b451f'); p.line([x + 0.5, y, x + 0.92, y], 0.02, '#4d4f47'); p.box(x + 0.1, y - 0.04, 0.26, 0.05, 0.015, '#3d3f37'); } leg(0.74, 0.94, -0.19, 0.034); leg(0.74, 0.94, 0.19, 0.034); shine(0.1, 1.02, 0.07); break;
    case 'dmr': bar(-0.1, 0.9, 0.05); bar(-0.12, 0.04, 0.085, '#5b5a45'); bar(0.04, 0.5, 0.075, '#5b5a45'); leg(0.7, 0.82, 0.11); leg(0.7, 0.82, -0.11); scope(0.1, 0.34, 0.065); shine(0.5, 0.88, 0.05); break;
    case 'sniper': bar(-0.12, 1.14, 0.045); bar(-0.14, 0.5, 0.085, '#565a44'); if (fine) for (const a of [-0.08, 0.02, 0.46]) p.line([x + a, y - 0.04, x + a + 0.03, y + 0.04], 0.03, '#7d7a5a'); bar(1.04, 1.18, 0.085); leg(0.6, 0.76, -0.16); leg(0.6, 0.76, 0.16); scope(0.08, 0.42, 0.075); if (!fine) bar(0.1, 0.42, 0.1, GUN2); shine(0.52, 1.02, 0.045); break;
    case 'rpg': bar(-0.36, 0.62, 0.085, '#4e5236'); bar(-0.5, -0.36, 0.15, GUN2); bar(-0.04, 0.2, 0.12, WOOD); if (fine) { p.oval(x - 0.51, y, 0.025, 0.07, '#0e0e0b'); for (const a of [0.02, 0.09, 0.16]) p.line([x + a, y - 0.05, x + a, y + 0.05], 0.014, '#4f331c'); p.box(x + 0.24, y - 0.1, 0.12, 0.06, 0.015, GUN); } p.poly([x + 0.58, y - 0.04, x + 0.72, y - 0.115, x + 0.84, y - 0.1, x + 1.08, y, x + 0.84, y + 0.1, x + 0.72, y + 0.115, x + 0.58, y + 0.04], '#6f7a41'); if (fine) { p.line([x + 0.74, y - 0.1, x + 0.74, y + 0.1], 0.022, '#3f4626'); p.line([x + 0.72, y + s * 0.06, x + 0.96, y + s * 0.03], 0.035, '#a9b26f'); p.oval(x + 1.05, y, 0.025, 0.02, '#c8b06a'); } shine(-0.34, 0.5, 0.085); break;
    case 'atgm': bar(-0.42, 0.74, 0.18, '#5f6548'); bar(-0.44, -0.39, 0.23, GUN2); bar(0.72, 0.77, 0.23, GUN2); p.box(x + 0.04, y - 0.27, 0.27, 0.2, 0.025, GUN2); if (fine) { p.line([x - 0.34, y + s * 0.055, x + 0.66, y + s * 0.055], 0.035, '#a0a680'); p.line([x - 0.34, y - s * 0.07, x + 0.66, y - s * 0.07], 0.03, '#3b402c'); for (const a of [-0.2, 0.44]) p.line([x + a, y - 0.08, x + a, y + 0.08], 0.03, '#454a33'); p.line([x + 0.55, y - 0.07, x + 0.55, y + 0.07], 0.025, '#c8a23a'); p.box(x + 0.07, y - 0.25, 0.2, 0.07, 0.015, '#4b4e44'); p.oval(x + 0.315, y - 0.18, 0.02, 0.055, '#7fa0a8'); } break;
    case 'mortar': p.oval(x + 0.42, y, 0.2, 0.2, '#3d4034'); if (fine) { p.ring(x + 0.42, y, 0.16, 0.03, '#5d614e'); p.comb([0, 1, 2, 3, 4, 5].map(i => [x + 0.42, y, x + 0.42 + Math.cos(i * 1.047) * 0.18, y + Math.sin(i * 1.047) * 0.18]), 0.02, '#23251d'); } p.limb([x + 0.42, y, x + 0.95, y], thick(0.12, px), '#4d5141'); leg(0.7, 0.84, -0.27, 0.04); leg(0.7, 0.84, 0.27, 0.04); if (fine) { p.line([x + 0.46, y + s * 0.035, x + 0.92, y + s * 0.035], 0.03, '#99a088'); p.line([x + 0.72, y - 0.09, x + 0.72, y + 0.09], 0.045, GUN2); p.oval(x + 0.97, y, 0.03, 0.05, '#0d0e0b'); p.box(x + 0.6, y - 0.14, 0.09, 0.07, 0.015, '#2b2d26'); } break;
    default: bar(-0.1, 0.05, 0.085, GUN2); bar(0.02, 0.66, 0.05); bar(0.08, 0.44, 0.08); p.limb([x + 0.21, y, x + 0.25, y + 0.11], thick(0.05, px * 1.4), GUN2); block(0.26, 0.46, 0.075, '#6b6650'); scope(0.1, 0.17, 0.06); shine(0.26, 0.64, 0.05);
  }
}
// A head from above: helmet with ears, rails and gear, an old steel one, or what people wear at home. side null: a man who is out of the fight.
export function helmet(p, k, x, y, r, side, lx, ly, px = 32, gun = null) {
  const far = px < 14, fine = !far && !p.sil, gear = k.gear || '', kind = k.head || (side === 'red' ? 'pot' : 'helmet'), hi = side ? (far ? 0.6 : kind === 'pot' ? 0.36 : 0.26) : 0.1; if (far && side) r *= 1.12;
  if (p.sil) { p.oval(x, y, r * 1.14, r * 1.02, k.helmet); return; } p.oval(x - lx * r * 0.36, y - ly * r * 0.36, r * 1.1, r * 0.98, `${DIM}0.36)`); if (far && side) k = { ...k, helmet: tone(k.helmet, side === 'blue' ? 1.5 : 1.34) };
  const face = (d = 0.42) => { p.oval(x + r * d, y, r * 0.62, r * 0.66, k.skin); p.oval(x + r * (d + 0.62), y, r * 0.17, r * 0.13, tone(k.skin, 0.9)); };
  if (gun === 'sniper' && k.marks) {   // a floppy hat with rags on it
    p.oval(x, y, r * 1.2, r * 1.14, tone(k.cloth, 0.8)); if (fine) leaves(p, x, y, r * 1.2, r * 1.14, k.marks, 61, 0.055, 9); swell(p, x, y, r * 1.2, r * 1.14, lx, ly, 0.2, 0.4); p.oval(x - lx * 0.02, y - ly * 0.02, r * 0.8, r * 0.76, `${DIM}0.35)`); p.oval(x, y, r * 0.74, r * 0.7, k.cloth); swell(p, x, y, r * 0.74, r * 0.7, lx, ly, hi, 0.4);
    if (fine) for (let i = 0; i < 9; i++) { const a = i * 0.7 + dice(i + 71), d = r * (0.75 + dice(i + 81) * 0.35); p.line([x + Math.cos(a) * d * 0.7, y + Math.sin(a) * d * 0.7, x + Math.cos(a + 0.25) * d, y + Math.sin(a + 0.25) * d], 0.026, k.marks[i % 3]); } return;
  }
  if (!k.head && k.band) { p.oval(x, y, r * 1.12, r, k.helmet); swell(p, x, y, r * 1.12, r, lx, ly, hi, 0.5); if (side === 'blue') p.line([x - r * 0.15, y - r * 0.74, x - r * 0.15, y + r * 0.74], r * 0.3, k.band); else p.line([x - r * 0.75, y, x + r * 0.35, y], r * 0.3, k.band); return; }   // the crew of a vehicle, looking out of the hatch
  switch (kind) {
    case 'helmet': {
      if (fine) for (const s of [-1, 1]) p.oval(x - r * 0.1, y + s * r * 0.9, r * 0.42, r * 0.24, '#565b45'); p.oval(x, y, r * 1.12, r * 0.94, k.helmet); if (fine) leaves(p, x, y, r * 1.12, r * 0.94, k.marks, gear.length * 11 + 5, 0.062, 7); swell(p, x, y, r * 1.12, r * 0.94, lx, ly, hi, 0.5); if (!fine) break;
      for (const s of [-1, 1]) p.line([x - r * 0.55, y + s * r * 0.76, x + r * 0.42, y + s * r * 0.8], 0.03, '#454939'); p.box(x + r * 0.82, y - r * 0.2, r * 0.32, r * 0.4, 0.01, '#33362d');
      if (gear === 'goggles') { p.line([x - r * 0.5, y - r * 0.8, x + r * 0.3, y - r * 0.74], 0.03, '#2a2c27'); p.line([x - r * 0.5, y + r * 0.8, x + r * 0.3, y + r * 0.74], 0.03, '#2a2c27'); p.limb([x + r * 0.36, y - r * 0.62, x + r * 0.62, y - r * 0.3, x + r * 0.62, y + r * 0.3, x + r * 0.36, y + r * 0.62], 0.066, '#22241f'); for (const s of [-1, 1]) p.line([x + r * 0.6, y + s * r * 0.16, x + r * 0.46, y + s * r * 0.48], 0.03, s * ly > 0 ? '#a7bdc0' : '#5f757b'); }
      else if (gear === 'mount') { p.limb([x + r * 0.9, y - r * 0.12, x + r * 1.02, y - r * 0.12], 0.045, '#1d1f1c'); p.limb([x + r * 0.9, y + r * 0.12, x + r * 1.02, y + r * 0.12], 0.045, '#1d1f1c'); p.box(x - r * 1.04, y - r * 0.34, r * 0.34, r * 0.68, 0.015, '#4a4e3f'); }
      else if (gear === 'lamp') { p.box(x + r * 0.05, y - r * 0.98, r * 0.5, r * 0.2, 0.01, '#24261f'); p.box(x - r * 0.7, y - r * 0.2, r * 0.34, r * 0.4, 0.01, '#6e7463'); }
      else for (let i = 0; i < 8; i++) p.line([x + (dice(i + 13) - 0.5) * r * 1.6, y + (dice(i + 23) - 0.5) * r * 1.3, x + (dice(i + 13) - 0.42) * r * 1.6, y + (dice(i + 23) - 0.36) * r * 1.3], 0.022, i & 1 ? '#5b6a4a' : '#c0bb9a'); break;
    }
    case 'pot': {   // rounder, with a rim, and it shines
      p.oval(x, y, r * 1.12, r * 1.02, tone(k.helmet, 0.62)); p.oval(x, y, r * 0.98, r * 0.88, k.helmet); if (fine && gear !== 'steel') leaves(p, x, y, r * 0.98, r * 0.88, k.marks, gear.length * 9 + 2, 0.05, 6); swell(p, x, y, r * 1.0, r * 0.9, lx, ly, hi, 0.5); if (!fine) break;
      if (gear === 'steel') p.oval(x + lx * r * 0.42, y + ly * r * 0.42, r * 0.2, r * 0.15, '#c9bd98'); if (gear === 'net') for (const a of [-0.45, 0, 0.45]) { p.line([x - r * 0.75, y + a * r, x + r * 0.75, y + a * r], 0.012, '#3d301d'); p.line([x + a * r, y - r * 0.7, x + a * r, y + r * 0.7], 0.012, '#3d301d'); } if (gear === 'cover') p.limb([x - r * 0.3, y - r * 0.82, x - r * 0.42, y, x - r * 0.3, y + r * 0.82], 0.02, '#463722'); break;
    }
    case 'hood': p.oval(x + r * 0.2, y, r * 0.86, r * 0.7, k.skin); p.oval(x + r * 0.16, y, r * 0.84, r * 0.8, '#1f1a17'); p.oval(x + r * 0.5, y, r * 0.42, r * 0.46, tone(k.skin, 0.82)); p.oval(x - r * 0.16, y, r * 1.0, r * 0.98, k.helmet); p.oval(x - r * 0.95, y, r * 0.3, r * 0.4, tone(k.helmet, 0.85)); swell(p, x - r * 0.16, y, r, r * 0.98, lx, ly, hi, 0.5); if (fine) p.line([x - r * 1.1, y, x + r * 0.7, y], 0.022, tone(k.helmet, 0.6)); break;
    case 'cap': p.oval(x - r * 0.05, y, r * 0.84, r * 0.86, k.skin); p.oval(x + r * 0.78, y, r * 0.52, r * 0.64, tone(k.helmet, 0.72)); if (fine) p.line([x + r * 0.95, y - r * 0.36, x + r * 0.95, y + r * 0.36], 0.018, tone(k.helmet, 1.4)); p.oval(x - r * 0.05, y, r * 0.86, r * 0.82, tone(k.helmet, 1.12)); swell(p, x - r * 0.05, y, r * 0.86, r * 0.82, lx, ly, hi, 0.4); if (fine) { p.line([x - r * 0.8, y, x + r * 0.7, y], 0.014, tone(k.helmet, 0.7)); p.line([x - r * 0.05, y - r * 0.7, x - r * 0.05, y + r * 0.7], 0.014, tone(k.helmet, 0.7)); p.oval(x - r * 0.05, y, 0.018, 0.018, k.band); } break;
    case 'beanie': face(0.24); p.oval(x - r * 0.06, y, r * 0.9, r * 0.88, k.helmet); swell(p, x - r * 0.06, y, r * 0.9, r * 0.88, lx, ly, hi, 0.45); if (fine) { p.ring(x - r * 0.06, y, r * 0.74, 0.022, tone(k.helmet, 0.72)); p.ring(x - r * 0.06, y, r * 0.42, 0.014, tone(k.helmet, 0.78)); } break;
    case 'scarf': p.oval(x - r * 0.75, y + r * 0.25, r * 0.62, r * 0.5, tone(k.helmet, 0.78), 0.5); face(0.3); p.oval(x - r * 0.05, y, r * 0.96, r * 0.94, k.helmet); if (fine) for (let i = -3; i <= 3; i++) p.line([x - r * 0.8 + Math.abs(i) * r * 0.1, y + i * r * 0.25, x + r * 0.7 - Math.abs(i) * r * 0.1, y + i * r * 0.25 + r * 0.12], 0.016, i & 1 ? '#7d5236' : '#8d6a48'); swell(p, x - r * 0.05, y, r * 0.96, r * 0.94, lx, ly, hi, 0.45); break;
    default: for (const s of [-1, 1]) p.oval(x + r * 0.05, y + s * r * 0.78, r * 0.16, r * 0.14, tone(k.skin, 0.85)); face(0.2); p.oval(x - r * 0.12, y, r * 0.84, r * 0.8, k.helmet); if (fine) for (let i = -3; i <= 3; i++) p.line([x - r * 0.12, y, x - r * 0.12 + Math.cos(i * 0.5) * r * 0.76, y + Math.sin(i * 0.5) * r * 0.74], 0.016, tone(k.helmet, i & 1 ? 1.22 : 0.7)); swell(p, x - r * 0.12, y, r * 0.84, r * 0.8, lx, ly, hi * 0.8, 0.4);
  }
}

const INK = '#000000', isGo = kind => kind === 'walk' || kind === 'run', stride = n => Math.sin(n / 6 * Math.PI * 2 + 0.5);
export function figure(p, side, gun, pose, variant, lx, ly, px = 32) {
  const kind = pose.replace(/\d/g, ''), n = Number(pose.replace(/\D/g, '')) || 0, dead = kind === 'dead', down = kind === 'down', [mine, role] = LOOKS[side](variant), k = dead ? fade(mine, 0.7) : down ? fade(mine, 0.82) : mine;
  const { cloth, marks } = k, boot = k.boot, fine = px >= 14 && !p.sil, out = dead || down, bare = side === 'red' && variant % 3 === 1, dabs = marks ? marks : [tone(cloth, 0.8), tone(cloth, 1.12)], hi = out ? 0.14 : 0.36; p.px = px;
  const along = (a, w, seed) => { for (let i = 0; i < 6; i++) { const t = (i + 0.5) / 3, j = t < 1 ? 0 : 2, u = t % 1, v = dice(seed + i) - 0.5; p.oval(a[j] + (a[j + 2] - a[j]) * u + v * w * 0.5, a[j + 1] + (a[j + 3] - a[j + 1]) * u - v * w * 0.5, w * 0.42, w * 0.27, dabs[i % dabs.length], dice(seed + i + 9) * 3); } };
  const bent = (a, d) => a.map((v, i) => v + (i & 1 ? ly : lx) * d), tube3 = (a, w, c, seed) => { p.limb(a, w, c); if (!fine) { if (!p.sil && !out) p.line(bent(a, w * 0.2), w * 0.42, tone(c, 1.16)); return; } if (marks) along(a, w, seed); p.line(bent(a, -w * 0.32), w * 0.36, `${DIM}0.3)`); p.line(bent(a, w * 0.24), w * 0.3, `${SUN}${out ? 0.08 : 0.26})`); };
  const leg = (x0, y0, x1, y1, x2, y2) => { const a = Math.atan2(y2 - y1, x2 - x1), c = Math.cos(a), s = Math.sin(a); p.oval(x2 + c * 0.02, y2 + s * 0.02, 0.115, 0.062, boot, a); tube3([x0, y0, x1, y1, x2 - c * 0.07, y2 - s * 0.07], 0.145, k.legs, y0 > 0 ? 41 : 51); if (!fine) return; p.line([x2 + c * 0.1 + s * 0.03, y2 + s * 0.1 - c * 0.03, x2 + c * 0.1 - s * 0.03, y2 + s * 0.1 + c * 0.03], 0.028, tone(boot, 0.55)); p.line([x2 + lx * 0.02, y2 + ly * 0.02, x2 + c * 0.05 + lx * 0.02, y2 + s * 0.05 + ly * 0.02], 0.035, tone(boot, 1.22)); if (k.stripe) p.line([x0, y0 * 1.4, x1 - s * 0.05, y1 + c * 0.05, x2 - c * 0.1, y2], 0.02, k.stripe); };
  const arm = (a, w = 0.125) => { const m = a.length, hx = a[m - 2], hy = a[m - 1], b = Math.atan2(hy - a[m - 3], hx - a[m - 4]), c = Math.cos(b), s = Math.sin(b); if (fine && !out) p.limb(bent(a, -0.035), w, `${DIM}0.28)`); tube3([...a.slice(0, m - 2), hx - c * 0.04, hy - s * 0.04], w, cloth, a[1] > 0 ? 11 : 31); if (fine) p.line([hx - c * 0.06 + s * 0.04, hy - s * 0.06 - c * 0.04, hx - c * 0.06 - s * 0.04, hy - s * 0.06 + c * 0.04], 0.026, tone(cloth, 0.6)); p.oval(hx, hy, 0.066, 0.05, k.hands, b); if (fine) { p.oval(hx + lx * 0.015, hy + ly * 0.015, 0.035, 0.026, tone(k.hands, out ? 1 : 1.24), b); if (a[1] < 0 && !out) p.line([a[0] + (a[2] - a[0]) * 0.36 - s * 0.05, a[1] + (a[3] - a[1]) * 0.36 - 0.045, a[0] + (a[2] - a[0]) * 0.36 + 0.03, a[1] + (a[3] - a[1]) * 0.36 + 0.045], 0.036, k.band); } };
  // Both arms. A line round him goes round what he holds in front of him, not into the hole between his arms. open: an edge or a shadow, where that hole stays, see SpriteBank.
  const both = (a, b) => { arm(a); arm(b); if (p.sil && !p.open && !out) p.poly([...a, b[4], b[5], b[2], b[3], b[0], b[1]], INK); };
  // Straps, pouches and magazines over the chest. Ours: a broad plate carrier. His: a rig of thin straps with three long magazines.
  const straps = (x, y0, w, h, front = true) => {
    if (side === 'blue') { p.box(x, y0 - h / 2, w, h, 0.05, k.vest); if (!fine) return; for (const s of [-1, 1]) { p.line([x + 0.03, y0 + s * h * 0.34, x + w - 0.03, y0 + s * h * 0.34], 0.05, tone(k.vest, s * ly > 0 ? 1.22 : 0.8)); p.box(x + w * 0.3, y0 + s * h * 0.5 - 0.035, 0.12, 0.07, 0.02, tone(k.vest, s * ly > 0 ? 1.12 : 0.82)); } p.line([x + 0.05, y0 - h * 0.18, x + 0.05, y0 + h * 0.18], 0.04, tone(k.vest, 0.62)); }
    else { if (!fine) { p.box(x + 0.02, y0 - h * 0.42, w - 0.04, h * 0.84, 0.05, k.vest); return; } for (const s of [-1, 1]) p.line([x, y0 + s * h * 0.2, x + w, y0 + s * h * 0.4], 0.05, k.vest); p.line([x + 0.04, y0 - h * 0.3, x + 0.04, y0 + h * 0.3], 0.05, k.vest); }
    if (front && fine) for (let i = -1; i <= 1; i++) { p.box(x + w - 0.05, y0 + i * 0.098 - 0.043, 0.105, 0.086, 0.018, tone(k.vest, side === 'blue' ? 1.12 : 1.05)); p.line([x + w + 0.035, y0 + i * 0.098 - 0.026, x + w + 0.035, y0 + i * 0.098 + 0.026], 0.024, side === 'blue' ? '#2a2c26' : '#6b4a2b'); }
  };
  // Shoulders from above, round and patched, with the gear over them.
  const torso = (x, rx, ry) => {
    p.oval(x, 0, rx, ry, fine || p.sil ? cloth : shade(cloth, 0.84)); if (p.sil) return; if (fine) leaves(p, x, 0, rx, ry, dabs, 3 + variant % 3 * 7, 0.075, 11); swell(p, x, 0, rx * 1.05, ry, lx, ly, hi * 0.6, 0.42); for (const s of [-1, 1]) swell(p, x, s * ry * 0.68, rx * 0.72, ry * 0.32, lx, ly, hi, 0.16); straps(x - rx * 0.95, 0, rx * 1.9, ry * 1.12);
  };
  const pack = (x, w, h) => {
    if (bare) { if (fine && !dead) { p.line([x + w - 0.02, -h * 0.3, x + w + 0.1, h * 0.3], 0.04, k.vest); p.line([x + w - 0.02, h * 0.3, x + w + 0.1, -h * 0.3], 0.04, k.vest); } return; } p.box(x, -h / 2, w, h, 0.07, k.pack); if (p.sil) return; if (!out) p.box(x + 0.03 + lx * 0.028, -h / 2 + 0.04 + ly * 0.028, w - 0.06, h - 0.08, 0.05, shade(k.pack, 1.24)); if (!fine) return;
    const look = variant % (side === 'blue' ? 4 : 3), dark = tone(k.pack, 0.58), pale = shade(k.pack, 1.5); if (look === 3 || (side === 'red' && !marks)) leaves(p, x + w / 2, 0, w * 0.42, h * 0.42, marks || [dark, tone(k.pack, 1.2)], 17, 0.05, 6);
    if (look === 1) { p.box(x + w * 0.22, -h * 0.2, w * 0.7, h * 0.4, 0.03, dark); p.box(x + w * 0.27, -h * 0.16, w * 0.6, h * 0.32, 0.025, tone(k.pack, 0.86)); p.line([x + w * 0.5, h * 0.18, x + w, h * 0.36], 0.024, '#3a5a68'); } else { p.line([x + w * 0.42, -h / 2 + 0.04, x + w * 0.42, h / 2 - 0.04], 0.024, dark); p.box(x + w * 0.52, -h * 0.26, w * 0.36, h * 0.52, 0.025, shade(k.pack, out ? 0.9 : 1.26)); }
    for (const s of [-1, 1]) { p.line([x + 0.03, s * h * 0.3, x + w - 0.02, s * h * 0.3], 0.022, dark); if (look === 2) p.box(x + w * 0.2, s * h * 0.43 - 0.035, w * 0.5, 0.07, 0.02, tone(k.pack, s * ly > 0 ? 1.1 : 0.75)); }
    if (look !== 1) { p.limb([x - 0.02, -h * 0.4, x - 0.02, h * 0.4], 0.09, side === 'blue' ? '#7d7756' : '#6e5a38'); p.line([x - 0.02 + lx * 0.02, -h * 0.38 + ly * 0.02, x - 0.02 + lx * 0.02, h * 0.38 + ly * 0.02], 0.03, side === 'blue' ? '#a1976f' : '#927b50'); for (const s of [-1, 1]) p.line([x - 0.06, s * h * 0.22, x + 0.03, s * h * 0.22], 0.02, dark); }
    if (role === 1 && !out) { p.box(x + w * 0.1, -h * 0.5, w * 0.5, h * 0.3, 0.02, '#2d3029'); p.line([x + w * 0.3, -h * 0.4, x - 0.12, -h * 0.72, x - 0.44, -h * 0.86], 0.02, '#15160f'); p.oval(x - 0.44, -h * 0.86, 0.018, 0.018, '#15160f'); p.line([x + w * 0.2, -h * 0.4, x + w * 0.5, -h * 0.4], 0.02, pale); }
    if (role === 2) { p.line([x - 0.06, h * 0.4, x + w * 0.75, -h * 0.3], 0.05, '#c09a5e'); p.poly([x + w * 0.62, -h * 0.34, x + w * 0.98, -h * 0.5, x + w * 1.0, -h * 0.2, x + w * 0.76, -h * 0.16], '#50544a'); p.box(x + w * 0.05, h * 0.02, w * 0.42, h * 0.36, 0.02, '#b0a058'); p.line([x + w * 0.26, h * 0.04, x + w * 0.26, h * 0.36], 0.024, '#5a4a26'); }
  };
  const turned = (x, y, a, draw) => { const g = p.g, c = Math.cos(a), s = Math.sin(a), ux = lx, uy = ly; g.save(); g.translate(x, y); g.rotate(a); lx = ux * c + uy * s; ly = uy * c - ux * s; draw(); lx = ux; ly = uy; g.restore(); };
  const arms = (x, y) => weapon(p, gun, x, y, px, ly), tube = gun === 'rpg' || gun === 'atgm', hat = (x, y, r) => helmet(p, k, x, y, r, out ? null : side, lx, ly, px, gun), hoodie = (x) => { if (fine && k.head !== 'hood' && !marks) p.oval(x, 0, 0.07, 0.12, tone(cloth, 0.72)); };

  if (kind === 'stand' || kind === 'aim' || isGo(kind)) {
   // Seen from above a man is all shoulders and pack, so the stride has to reach out from under him, and the shoulders swing against it.
    const go = kind === 'run' ? 0.62 : kind === 'walk' ? 0.48 : 0, w = go ? stride(n) : 0, up = go && Math.cos(n / 6 * Math.PI * 2 + 0.5) > 0 ? 1 : -1, low = kind === 'run' ? 0.12 : 0;
    if (go) for (const s of [-1, 1]) { const f = s * w * go, free = s === up; leg(-0.04, s * 0.09, f * 0.5 + (free ? 0.1 : 0.02), s * (free ? 0.16 : 0.12), f - (free ? 0.06 : 0), s * 0.12); }
    else if (kind === 'aim') { leg(0, -0.09, 0.14, -0.15, 0.24, -0.16); leg(0, 0.09, -0.12, 0.16, -0.24, 0.2); } else { leg(0, -0.09, 0.08, -0.13, 0.2, -0.16); leg(0, 0.09, 0, 0.14, 0.05, 0.19); }
    turned(low, 0, -0.24 * w, () => {
      pack(-0.38, 0.24, 0.35); torso(0, 0.16, 0.28); hoodie(-0.13);
      if (tube) { both([0, -0.24, 0.2, -0.25, 0.34, 0.08], [0, 0.24, 0.12, 0.3, 0.2, 0.18]); arms(kind === 'aim' ? 0.26 : 0.08, 0.17); }
      else if (gun === 'mortar' && go) { both([0, -0.24, 0.22, -0.2, 0.3, -0.02], [0, 0.24, 0.18, 0.22, 0.26, 0.06]); p.limb([-0.45, -0.2, 0.25, 0.22], 0.12, '#4d5141'); if (fine) p.line([-0.43 + lx * 0.03, -0.18 + ly * 0.03, 0.23 + lx * 0.03, 0.2 + ly * 0.03], 0.03, '#99a088'); }
      else if (kind === 'aim' || gun === 'mortar') { arms(0.24, 0.07); both([0, -0.24, 0.26, -0.21, 0.56, 0.04], [0, 0.24, 0.16, 0.26, 0.36, 0.1]); }
      else { turned(0.13, 0.2, go ? -0.62 : -0.85, () => arms(-0.08, 0)); both([0, -0.24, 0.23, -0.25, 0.34, -0.07], [0, 0.24, 0.12, 0.3, 0.17, 0.16]); }   // carried across the chest, so he does not look as if he aims
      hat(kind === 'aim' ? 0.05 : 0.04 + low * 0.4, kind === 'aim' ? 0.02 : 0, 0.15);
    });
  } else if (kind === 'crouch' || kind === 'crouchaim') {   // one knee out in front, the other leg on the ground behind him
    const aim = kind === 'crouchaim'; leg(-0.06, 0.09, -0.16, 0.2, -0.56, 0.17); leg(-0.04, -0.1, 0.27, -0.23, 0.2, -0.34); if (fine && marks) p.oval(0.27, -0.22, 0.055, 0.06, tone(k.vest, 0.95));
    pack(-0.33, 0.2, 0.32); torso(0, 0.16, 0.25); hoodie(-0.12);
    if (tube) { both([0, -0.21, 0.2, -0.22, 0.34, 0.08], [0, 0.21, 0.12, 0.27, 0.2, 0.18]); arms(aim ? 0.24 : 0.1, 0.16); }
    else if (aim || gun === 'mortar') { arms(0.2, 0.06); both([0, -0.21, 0.26, -0.18, 0.52, 0.03], [0, 0.21, 0.14, 0.24, 0.32, 0.08]); }
    else { turned(0.1, 0.16, -0.38, () => arms(-0.02, 0)); both([0, -0.21, 0.24, -0.2, 0.42, -0.03], [0, 0.21, 0.13, 0.24, 0.2, 0.11]); }
    hat(0.09, 0.01, 0.148);
  } else if (kind === 'prone' || kind === 'crawl') {   // flat: long legs, elbows out, the head up behind the weapon
    const c = kind === 'crawl' ? (n ? 0.16 : -0.16) : 0;
    leg(-0.36, -0.09, -0.72 + Math.max(0, c) * 1.2, -0.19 - Math.max(0, c) * 1.2, -1.12 + Math.max(0, c) * 1.9, -0.24 - Math.max(0, c) * 0.3); leg(-0.36, 0.09, -0.7 + Math.max(0, -c) * 1.2, 0.23 + Math.max(0, -c) * 1.2, -1.08 + Math.max(0, -c) * 1.9, 0.21 + Math.max(0, -c) * 0.3);
    back(-0.1, 0.35, 0.225); straps(-0.3, 0, 0.38, 0.27, false); pack(-0.32, 0.27, 0.25); hoodie(0.08);
    arms(0.24, 0.05); both([0.04, -0.19, 0.2 + c * 0.6, -0.33, 0.5 + c * 0.5, -0.0], [0.04, 0.19, 0.16 - c * 0.6, 0.32, 0.38 - c * 0.2, 0.08]); hat(0.24, 0, 0.145);
  } else if (kind === 'cower') {
    leg(-0.2, -0.1, 0.04, -0.27, -0.28, -0.27); leg(-0.2, 0.1, 0.04, 0.27, -0.28, 0.27); back(-0.06, 0.27, 0.23); straps(-0.26, 0, 0.34, 0.28, false); pack(-0.32, 0.24, 0.27);
    hat(0.24, 0, 0.145); both([0.02, -0.2, 0.22, -0.28, 0.32, -0.09], [0.02, 0.2, 0.22, 0.28, 0.32, 0.09]);
  } else if (kind === 'yield') {   // on his knees with his hands on his head
    leg(-0.05, -0.1, -0.24, -0.13, -0.52, -0.13); leg(-0.05, 0.1, -0.24, 0.13, -0.52, 0.13); torso(0, 0.16, 0.26); hat(0.04, 0, 0.148); both([0, -0.24, 0.06, -0.45, 0.08, -0.15], [0, 0.24, 0.06, 0.45, 0.08, 0.15]);
  } else if (down) {   // curled up on his side, with a pale dressing: he can still be saved
    if (!p.sil) p.oval(-0.16, 0.2, 0.17, 0.1, 'rgba(70,24,17,0.4)', 0.4); arms(-0.1, -0.52);
    leg(-0.24, -0.06, -0.36, -0.32, -0.66, -0.2); leg(-0.24, 0.06, -0.48, -0.02, -0.76, 0.12); back(-0.06, 0.28, 0.2, 0.2); straps(-0.22, 0.005, 0.32, 0.25, false);
    both([0.02, -0.16, 0.16, -0.24, 0.02, -0.02], [0.02, 0.17, 0.2, 0.3, 0.4, 0.26]); hat(0.27, 0.05, 0.145); p.line([-0.2, 0, 0.06, 0], 0.11, '#efeadb'); p.line([-0.07, -0.13, -0.07, 0.13], 0.11, '#efeadb');
  } else {   // dead: three ways to have fallen, and no more than a dark stain under him
    if (!p.sil) { const g = p.g, a = g.globalAlpha; g.globalAlpha = a * 0.45; p.oval([0.02, -0.12, 0.0][n], [0.17, -0.12, 0.14][n], 0.27, 0.17, 'rgba(78,18,13,0.75)', n); g.globalAlpha = a; }
    arms([0.1, -0.5, 0.3][n], [-0.54, 0.48, 0.48][n]);
    const L = [[-0.62, -0.34, -0.98, -0.44, -0.62, 0.16, -1.04, 0.1], [-0.6, -0.1, -0.94, -0.3, -0.52, 0.34, -0.82, 0.5], [-0.54, -0.32, -0.36, -0.56, -0.64, 0.06, -1.04, 0.0]][n]; leg(-0.32, -0.09, L[0], L[1], L[2], L[3]); leg(-0.32, 0.09, L[4], L[5], L[6], L[7]);
    back(-0.1, 0.32, 0.215); straps(-0.28, 0, 0.36, 0.26, false); if (n !== 1) pack(-0.32, 0.25, 0.25);
    const A = [[0.24, -0.36, 0.52, -0.32, 0.08, 0.42, -0.16, 0.54], [0.3, -0.3, 0.34, -0.58, 0.22, 0.4, 0.46, 0.48], [-0.02, -0.42, -0.24, -0.54, 0.3, 0.26, 0.6, 0.16]][n]; arm([0.04, -0.18, A[0], A[1], A[2], A[3]]); arm([0.04, 0.18, A[4], A[5], A[6], A[7]]); hat(0.27, [0.04, -0.05, 0.02][n], 0.142);
  }
  // The long back of somebody who lies down.
  function back(x, rx, ry, rot = 0) { p.oval(x, 0, rx, ry, cloth, rot); if (p.sil) return; if (fine) leaves(p, x, 0, rx, ry, dabs, 7 + variant % 3 * 7, 0.08, 10, rot); swell(p, x, 0, rx, ry, lx, ly, hi * 0.7, out ? 0.36 : 0.44, rot); }
}
// How far the head of his shadow lies from his feet, for every metre the shadow of a metre is long. Whoever stands throws a long one, whoever lies almost none.
export const UPRIGHT = /^(stand|walk|run|aim)/;
export const heightOf = pose => (UPRIGHT.test(pose) ? 1 : /^(crouch|yield|cower)/.test(pose) ? 0.52 : /^dead/.test(pose) ? 0.05 : 0.11);
// The shadow of somebody upright, a slice at height t from 0 at his feet to 1 at the top of his head: two legs, the body with its weapon, a head.
export function slice(p, side, gun, pose, variant, t, px) {
  const kind = pose.replace(/\d/g, ''), kneel = !UPRIGHT.test(pose), go = kind === 'run' ? 0.6 : kind === 'walk' ? 0.46 : 0.1, w = isGo(kind) ? stride(Number(pose.slice(-1))) : 1;
  if (t < (kneel ? 0.2 : 0.42)) { const u = 1 - t / 0.45; for (const s of [-1, 1]) p.oval(s * w * go * u, s * 0.1, kneel ? 0.2 : 0.075, 0.075, INK); return; }
  if (t < 0.78) { const u = (t - 0.2) / 0.58; p.oval(-0.03, 0, 0.13, 0.15 + 0.1 * u, INK); if (Math.abs(t - 0.66) < 0.035) figure(p, side, gun, pose, variant, 0, 0, px); } else if (t < 0.88) p.oval(0.03, 0, 0.08, 0.08, INK); else p.oval(0.05, 0, 0.125, 0.115, INK);
}
