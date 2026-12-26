// Soldiers, vehicles and drones seen from straight above. Everything is drawn once per type, side, pose and heading
// into small canvases, with light from the same sun as the terrain, and copied from there.
import { TAU, clamp } from '../core/math.js';
import { UNIT_TYPES } from '../data/units.js';
import { makeCanvas, seedOf } from './pencil.js';

export const HEADINGS = 32;
const SIZES = [8, 16, 32];            // px per metre the sprites are drawn at
const MAX_BYTES = 72 * 1024 * 1024;   // canvas memory we allow ourselves before dropping the oldest sprites

// Blue is light and cool, red is dark and warm: the difference survives every common form of colour blindness.
const KIT = {
  blue: [{ cloth: '#8f9fab', vest: '#5d6c7a', helmet: '#c3ced4', pack: '#6d7b80', band: '#4d8fd6', skin: '#c99f7f' }],
  red: [
    { cloth: '#6d4d33', vest: '#3d2f24', helmet: '#54402b', pack: '#463727', band: '#e58a2c', skin: '#b98d6c' },
    { cloth: '#4a3a33', vest: '#2f2723', helmet: '#7a3b26', pack: '#4d3b2b', band: '#e58a2c', skin: '#b98d6c' },
    { cloth: '#77603c', vest: '#40331f', helmet: '#33291f', pack: '#54422b', band: '#e58a2c', skin: '#c99f7f' },
  ],
};
export const PAINT = {
  blue: { hull: '#8d9682', roof: '#a3ab98', dark: '#5a6256', track: '#2f312c', glass: '#3a4a54', mark: '#4d8fd6' },
  red: { hull: '#675739', roof: '#7d6b49', dark: '#40361f', track: '#262219', glass: '#2c2f2b', mark: '#e58a2c' },
  burnt: { hull: '#3b3733', dark: '#1f1c1a', track: '#191715', glass: '#0f0e0d', mark: '#3b3733' },
};
// Supply trucks have their own paint, olive or drab brown, and cloth over the load: nobody takes that for armour.
const LORRY = { blue: { hull: '#75814b', dark: '#454d2c', cloth: '#8a8f5f' }, red: { hull: '#86693f', dark: '#4a3820', cloth: '#7a5c35' } };
const CIVIL = ['#c9c1ae', '#a65b3a', '#77807d', '#b39a62'];

const rgb = new Map();
export function parseColor(hex) {
  let c = rgb.get(hex);
  if (!c) { c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); rgb.set(hex, c); }
  return c;
}
// f below 1 darkens, above 1 moves towards white.
export function tone(hex, f, alpha = 1) {
  const c = parseColor(hex), q = v => Math.round(clamp(f <= 1 ? v * f : v + (255 - v) * (f - 1), 0, 255));
  return alpha >= 1 ? `rgb(${q(c[0])},${q(c[1])},${q(c[2])})` : `rgba(${q(c[0])},${q(c[1])},${q(c[2])},${alpha})`;
}

// The same clothes on a man who is out of it. He must not catch the eye like one who still fights: no light, no badge.
const faded = new Map();
function fade(kit, f) {
  let k = faded.get(kit); if (!k) faded.set(kit, k = {});
  return k[f] ||= Object.fromEntries(Object.entries(kit).map(([n, c]) => [n,
    '#' + parseColor(c).map(v => Math.round(v * f).toString(16).padStart(2, '0')).join('')]));
}

// A thin pen around a 2D context. In silhouette mode every shape is drawn in one colour, a little larger:
// that gives outlines and shadows without describing each figure twice.
export class Pen {
  constructor(g) { this.g = g; this.sil = null; this.grow = 0; this.shade = false; }                 // shade: this round is the shadow, where a whip antenna would leave a rake
  fill(c) { this.g.fillStyle = this.sil || c; this.g.fill(); }
  oval(x, y, rx, ry, c, rot = 0) { const g = this.g; g.beginPath(); g.ellipse(x, y, rx + this.grow, ry + this.grow, rot, 0, TAU); this.fill(c); }
  box(x, y, w, h, r, c) { const g = this.g, k = this.grow; g.beginPath(); g.roundRect(x - k, y - k, w + 2 * k, h + 2 * k, r + k); this.fill(c); }
  limb(pts, w, c) {
    const g = this.g; g.beginPath(); g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.lineWidth = w + 2 * this.grow; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = this.sil || c; g.stroke();
  }
  poly(pts, c) {
    const g = this.g; g.beginPath(); g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.closePath(); this.fill(c);
    if (this.sil && this.grow) { g.lineWidth = 2 * this.grow; g.lineJoin = 'round'; g.strokeStyle = this.sil; g.stroke(); }
  }
  // Fine lines are detail only: skipped in silhouettes.
  line(pts, w, c) { if (!this.sil) this.limb(pts, w, c); }
  ring(x, y, r, w, c) {
    if (this.sil) return; const g = this.g; g.beginPath(); g.arc(x, y, r, 0, TAU); g.lineWidth = w; g.strokeStyle = c; g.stroke();
  }
}

// ---------- soldiers ----------
// Drawn in metres, facing +x, centred on the torso. lx, ly points to the sun in the soldier's own frame.
const GUN = '#23241f', GUN2 = '#3a3b34', WOOD = '#7a5230';
function weapon(p, key, x, y) {
  const g = (len, w = 0.055, c = GUN) => p.limb([x, y, x + len, y], w, c);
  switch (key) {
    case 'smg': g(0.34, 0.06); p.limb([x + 0.3, y, x + 0.52, y], 0.075, GUN2); p.limb([x + 0.2, y, x + 0.2, y + 0.1], 0.04, GUN); break;
    case 'shotgun': g(0.68); p.limb([x + 0.28, y, x + 0.42, y], 0.075, WOOD); break;
    case 'rifle': p.limb([x - 0.06, y, x + 0.1, y], 0.065, WOOD); g(0.66); p.limb([x + 0.3, y, x + 0.4, y], 0.075, WOOD);
    p.limb([x + 0.24, y, x + 0.29, y + 0.12], 0.05, GUN2); break;
    case 'lmg': g(0.84, 0.065); p.box(x + 0.18, y + 0.02, 0.15, 0.14, 0.03, GUN2); p.limb([x + 0.66, y, x + 0.76, y - 0.1], 0.03, GUN2);
    p.limb([x + 0.66, y, x + 0.76, y + 0.1], 0.03, GUN2); break;
    case 'gpmg': g(1.0, 0.075); p.limb([x + 0.26, y + 0.04, x + 0.22, y + 0.17, x + 0.12, y + 0.24], 0.05, '#b08d42');
    p.limb([x + 0.78, y, x + 0.9, y - 0.13], 0.035, GUN2); p.limb([x + 0.78, y, x + 0.9, y + 0.13], 0.035, GUN2); break;
    case 'dmr': g(0.86); p.limb([x + 0.18, y, x + 0.38, y], 0.085, GUN2); break;
    case 'sniper': g(1.08, 0.05); p.limb([x + 0.14, y, x + 0.42, y], 0.09, GUN2); p.limb([x + 1.02, y, x + 1.12, y], 0.075, GUN); break;
    case 'rpg': p.limb([x - 0.32, y, x + 0.62, y], 0.085, '#54583a'); p.limb([x - 0.4, y, x - 0.32, y], 0.13, GUN2);
    p.poly([x + 0.6, y - 0.075, x + 0.76, y - 0.075, x + 0.98, y, x + 0.76, y + 0.075, x + 0.6, y + 0.075], '#6d7440'); break;
    case 'atgm': p.limb([x - 0.36, y, x + 0.72, y], 0.15, '#6a7050'); p.limb([x - 0.36, y, x - 0.32, y], 0.19, GUN2);
    p.limb([x + 0.68, y, x + 0.72, y], 0.19, GUN2); p.box(x + 0.06, y - 0.2, 0.2, 0.14, 0.02, GUN2); break;
    case 'mortar': p.oval(x + 0.42, y, 0.17, 0.17, '#4a4d40'); p.limb([x + 0.42, y, x + 0.86, y], 0.11, '#5a5e4c');
    p.limb([x + 0.7, y, x + 0.78, y - 0.2], 0.035, GUN2); p.limb([x + 0.7, y, x + 0.78, y + 0.2], 0.035, GUN2); break;
    default: g(0.6); p.limb([x + 0.12, y, x + 0.24, y], 0.08, GUN2); p.limb([x + 0.22, y, x + 0.24, y + 0.1], 0.045, GUN2);
  }
}
function helmet(p, k, x, y, r, side, lx, ly) {
  p.oval(x, y, r * 1.06, r, k.helmet);
  if (p.sil || !side) return;                                         // no side: a man who is out of the fight
  p.oval(x - lx * r * 0.2, y - ly * r * 0.2, r * 0.98, r * 0.92, tone(k.helmet, 0.8));
  p.oval(x + lx * r * 0.16, y + ly * r * 0.16, r * 0.8, r * 0.76, k.helmet);
  p.oval(x + lx * r * 0.42, y + ly * r * 0.42, r * 0.36, r * 0.32, tone(k.helmet, 1.3));
  // Recognition mark: blue wears a cross-band, red a stripe front to back.
  if (side === 'blue') p.line([x - r * 0.15, y - r * 0.78, x - r * 0.15, y + r * 0.78], r * 0.34, k.band);
  else p.line([x - r * 0.75, y, x + r * 0.35, y], r * 0.34, k.band);
}
function figure(p, side, gun, pose, variant, lx, ly) {
  const kind = pose.replace(/\d/g, ''), n = Number(pose.replace(/\D/g, '')) || 0, dead = kind === 'dead', down = kind === 'down',
    own = KIT[side][variant % KIT[side].length], k = dead ? fade(own, 0.55) : down ? fade(own, 0.75) : own, cloth = k.cloth, shadeC = tone(cloth, 0.72),
    boot = '#2a261f';
  const leg = (x0, y0, x1, y1, x2, y2) => {
    p.limb([x0, y0, x1, y1, x2, y2], 0.14, shadeC); p.oval(x2, y2, 0.085, 0.055, boot, Math.atan2(y2 - y1, x2 - x1));
  };
  const arm = (a, w = 0.115) => { p.limb(a, w, cloth); p.oval(a[a.length - 2], a[a.length - 1], 0.05, 0.05, side === 'blue' ? '#4c5248' : k.skin); };
  const torso = (x, rx, ry) => {
    p.oval(x, 0, rx, ry, cloth);
    if (!p.sil) p.oval(x + lx * 0.05, ly * 0.07, rx * 0.72, ry * 0.8, tone(cloth, 1.14));
    p.box(x - rx * 0.85, -ry * 0.62, rx * 1.75, ry * 1.24, 0.07, k.vest);
  };
  const pack = (x, w, h) => {
    if (side === 'red' && variant === 1) return;                     // some irregulars carry nothing
    p.box(x, -h / 2, w, h, 0.055, k.pack);
    if (!p.sil && !dead) {
      p.box(x + 0.03 + lx * 0.02, -h / 2 + 0.04 + ly * 0.02, w - 0.07, h - 0.08, 0.04, tone(k.pack, 1.16));
      p.line([x + w * 0.5, -h / 2 + 0.03, x + w * 0.5, h / 2 - 0.03], 0.025, tone(k.pack, 0.62));
    }
  };
  const turned = (x, y, a, draw) => { const g = p.g; g.save(); g.translate(x, y); g.rotate(a); draw(); g.restore(); };
  const tube = gun === 'rpg' || gun === 'atgm';

  if (kind === 'stand' || kind === 'walk' || kind === 'run' || kind === 'aim') {
    // Seen from above a man is all shoulders and pack, so the stride has to reach out from under him, and the shoulders swing against it.
    const go = kind === 'run' ? 0.6 : kind === 'walk' ? 0.42 : 0, s = go ? [1, 0.15, -1, -0.15][n] * go : 0.05, low = kind === 'run' ? 0.1 : 0;
    leg(-0.03, -0.1, s * 0.5, -0.13, s, -0.13); leg(-0.03, 0.1, -s * 0.5, 0.13, -s, 0.13);
    turned(low, 0, go ? [0.21, 0, -0.21, 0][n] : 0, () => {
      pack(-0.37, 0.24, 0.34); torso(0, 0.16, 0.28);
      if (tube) { arm([0, -0.24, 0.2, -0.24, 0.34, 0.08]); arm([0, 0.24, 0.12, 0.28, 0.2, 0.18]); weapon(p, gun, kind === 'aim' ? 0.26 : 0.08, 0.17); }
      else if (gun === 'mortar' && go) {
        arm([0, -0.24, 0.22, -0.2, 0.3, -0.02]); arm([0, 0.24, 0.18, 0.22, 0.26, 0.06]); p.limb([-0.45, -0.2, 0.25, 0.22], 0.12, '#5a5e4c');
      }
      else if (kind === 'aim' || gun === 'mortar') {
        weapon(p, gun, 0.26, 0.07); arm([0, -0.24, 0.24, -0.2, 0.56, 0.05]); arm([0, 0.24, 0.16, 0.24, 0.36, 0.1]);
      } else {                                                          // carried across the chest, so he does not look as if he aims
        turned(0.06, 0.18, go ? -0.6 : -0.8, () => weapon(p, gun, -0.04, 0));
        arm([0, -0.24, 0.24, -0.2, 0.3, -0.03]); arm([0, 0.24, 0.12, 0.26, 0.13, 0.13]);
      }
      helmet(p, k, kind === 'aim' ? 0.02 : 0.04 + low * 0.3, 0, 0.152, side, lx, ly);
    });
  } else if (kind === 'crouch') {                                     // small and round, one knee out to the side
    leg(-0.08, -0.1, 0.2, -0.34, -0.02, -0.38); leg(-0.12, 0.1, -0.2, 0.2, -0.38, 0.16);
    pack(-0.29, 0.18, 0.3); torso(-0.01, 0.17, 0.225);
    if (tube) { arm([0, -0.2, 0.2, -0.2, 0.34, 0.08]); arm([0, 0.2, 0.12, 0.25, 0.2, 0.18]); weapon(p, gun, 0.1, 0.16); }
    else { weapon(p, gun, 0.12, 0.05); arm([0, -0.2, 0.2, -0.18, 0.44, 0.02]); arm([0, 0.2, 0.12, 0.2, 0.26, 0.07]); }
    helmet(p, k, 0.06, 0.01, 0.15, side, lx, ly);
  } else if (kind === 'prone' || kind === 'crawl') {
    const c = kind === 'crawl' ? (n ? 0.16 : -0.16) : 0;
    leg(-0.34, -0.09, -0.62, -0.15 - Math.max(0, c) * 0.9, -0.94 + Math.max(0, c) * 1.6, -0.18 - Math.max(0, c) * 0.4);
    leg(-0.34, 0.09, -0.62, 0.15 + Math.max(0, -c) * 0.9, -0.94 + Math.max(0, -c) * 1.6, 0.18 + Math.max(0, -c) * 0.4);
    p.oval(-0.12, 0, 0.31, 0.215, cloth); p.box(-0.3, -0.13, 0.36, 0.26, 0.07, k.vest); pack(-0.3, 0.26, 0.24);
    weapon(p, gun, 0.2, 0.05);
    arm([0.02, -0.18, 0.16 + c * 0.6, -0.29, 0.44 + c * 0.5, -0.0]); arm([0.02, 0.18, 0.12 - c * 0.6, 0.28, 0.34 - c * 0.2, 0.08]);
    helmet(p, k, 0.22, 0, 0.145, side, lx, ly);
  } else if (kind === 'cower') {
    leg(-0.2, -0.1, 0.02, -0.24, -0.26, -0.24); leg(-0.2, 0.1, 0.02, 0.24, -0.26, 0.24);
    p.oval(-0.06, 0, 0.27, 0.23, cloth); p.box(-0.26, -0.14, 0.34, 0.28, 0.07, k.vest); pack(-0.3, 0.24, 0.26);
    helmet(p, k, 0.24, 0, 0.145, side, lx, ly);
    arm([0.02, -0.2, 0.2, -0.27, 0.3, -0.1]); arm([0.02, 0.2, 0.2, 0.27, 0.3, 0.1]);
  } else if (kind === 'yield') {
    leg(-0.05, -0.1, -0.24, -0.12, -0.4, -0.12); leg(-0.05, 0.1, -0.24, 0.12, -0.4, 0.12);
    torso(0, 0.16, 0.26); helmet(p, k, 0.04, 0, 0.148, side, lx, ly);
    arm([0, -0.24, 0.06, -0.42, 0.08, -0.16]); arm([0, 0.24, 0.06, 0.42, 0.08, 0.16]);
  } else if (down) {                                                  // curled up, with a pale dressing: he can still be saved
    if (!p.sil) p.oval(-0.12, 0.2, 0.3, 0.2, 'rgba(92,22,16,0.6)', 0.4);
    weapon(p, gun, -0.1, -0.5);
    leg(-0.24, -0.06, -0.4, -0.28, -0.62, -0.1); leg(-0.24, 0.06, -0.46, 0.02, -0.7, 0.16);
    p.oval(-0.06, 0, 0.27, 0.2, cloth, 0.2); p.box(-0.22, -0.12, 0.32, 0.25, 0.08, k.vest);
    arm([0.02, -0.16, 0.16, -0.24, 0.02, -0.02]); arm([0.02, 0.17, 0.2, 0.3, 0.4, 0.26]);
    helmet(p, k, 0.25, 0.05, 0.145, null, lx, ly);
    p.line([-0.21, 0, 0.07, 0], 0.115, '#efeadb'); p.line([-0.07, -0.14, -0.07, 0.14], 0.115, '#efeadb');
  } else {                                                            // dead: three ways to have fallen
    if (!p.sil) {
      p.oval([0.1, -0.16, 0.02][n], [0.2, -0.1, 0.16][n], 0.56, 0.42, 'rgba(78,18,13,0.75)', n);
      p.oval([0.46, -0.6, -0.4][n], [0.46, -0.34, 0.5][n], 0.2, 0.13, 'rgba(78,18,13,0.7)', n * 2);
    }
    weapon(p, gun, [0.1, -0.5, 0.3][n], [-0.52, 0.44, 0.46][n]);
    const L = [[-0.62, -0.34, -0.9, -0.42, -0.6, 0.16, -0.94, 0.12], [-0.58, -0.1, -0.86, -0.28, -0.5, 0.32, -0.76, 0.46],
      [-0.52, -0.3, -0.36, -0.52, -0.62, 0.06, -0.95, 0.02]][n];
    leg(-0.3, -0.09, L[0], L[1], L[2], L[3]); leg(-0.3, 0.09, L[4], L[5], L[6], L[7]);
    p.oval(-0.1, 0, 0.3, 0.215, cloth); p.box(-0.28, -0.13, 0.36, 0.26, 0.07, k.vest); if (n !== 1) pack(-0.3, 0.24, 0.24);
    const A = [[0.24, -0.36, 0.5, -0.3, 0.08, 0.4, -0.16, 0.5], [0.3, -0.3, 0.34, -0.54, 0.22, 0.38, 0.44, 0.44],
      [-0.02, -0.4, -0.24, -0.5, 0.3, 0.26, 0.56, 0.16]][n];
    arm([0.04, -0.18, A[0], A[1], A[2], A[3]]); arm([0.04, 0.18, A[4], A[5], A[6], A[7]]);
    helmet(p, k, 0.24, [0.04, -0.05, 0.02][n], 0.142, null, lx, ly);
  }
}
const STANDING = /^(stand|walk|run|aim)/;

// ---------- vehicles ----------
// A raised plate: the outer edge falls away on all sides and catches the light from the sun's side.
export function plate(p, pts, ix, iy, color, lx, ly) {
  p.poly(pts, color); if (p.sil) return;
  const inner = pts.map((v, i) => (i % 2 ? v - Math.sign(v) * iy : v - Math.sign(v) * ix)), n = pts.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n, ex = pts[j] - pts[i], ey = pts[j + 1] - pts[i + 1], l = Math.hypot(ex, ey) || 1;
    let nx = ey / l, ny = -ex / l; if (nx * (pts[i] + pts[j]) + ny * (pts[i + 1] + pts[j + 1]) < 0) { nx = -nx; ny = -ny; }
    p.poly([pts[i], pts[i + 1], pts[j], pts[j + 1], inner[j], inner[j + 1], inner[i], inner[i + 1]], tone(color, 0.92 + 0.36 * (nx * lx + ny * ly)));
  }
  p.poly(inner, tone(color, 1.08));
}
function track(p, len, y, w, c, thrown) {
  p.box(-len / 2, y - w / 2, len, w, 0.22, c.track); if (p.sil) return;
  for (let x = -len / 2 + 0.16; x < len / 2 - 0.1; x += 0.2) p.line([x, y - w * 0.42, x, y + w * 0.42], 0.05, tone(c.track, 1.22));
  if (thrown) p.limb([-len / 2 + 0.3, y, -len / 2 - 0.7, y + 0.15, -len / 2 - 1.3, y + 0.05], w * 0.8, tone(c.track, 1.1));
}
function wheels(p, list, r, w) {
  for (const [x, y] of list) { p.box(x - r, y - w / 2, r * 2, w, 0.09, '#1f1f1c'); p.line([x - r * 0.5, y, x + r * 0.5, y], w * 0.5, '#33332e'); }
}
function hatch(p, x, y, r, color, open) {
  p.oval(x, y, r, r, open ? '#14130f' : tone(color, 0.9)); if (p.sil) return;
  p.ring(x, y, r, 0.05, tone(color, 0.6));
  if (open) p.oval(x - r * 1.2, y, r * 0.55, r * 0.95, tone(color, 1.15)); else p.line([x - r * 0.4, y, x + r * 0.4, y], 0.05, tone(color, 0.65));
}
function grille(p, x, y, w, h, n, color) {
  p.box(x, y, w, h, 0.05, tone(color, 0.6));
  for (let i = 0; i < n; i++)
    p.line([x + 0.07 + i * (w - 0.14) / (n - 1), y + 0.07, x + 0.07 + i * (w - 0.14) / (n - 1), y + h - 0.07], 0.045, tone(color, 0.95));
}

const HULL = {
  tank(p, c, lx, ly, st, side) {
    track(p, 7.2, -1.42, 0.66, c, st === 'immobile'); track(p, 7.2, 1.42, 0.66, c);
    plate(p, [3.55, -0.95, 3.0, -1.32, -3.3, -1.32, -3.55, -1.1, -3.55, 1.1, -3.3, 1.32, 3.0, 1.32, 3.55, 0.95], 0.5, 0.16, c.hull, lx, ly);
    for (const s of [-1, 1]) {
      p.box(-3.2, s * 1.5 - 0.17, 6.2, 0.34, 0.08, tone(c.hull, s * ly > 0 ? 1.1 : 0.78));
      for (let x = -2.3; x < 2.9; x += 0.9) p.line([x, s * 1.5 - 0.16, x, s * 1.5 + 0.16], 0.045, tone(c.hull, 0.5));
    }
    if (side === 'red')
      for (let i = 0; i < 5; i++)
        for (const s of [-1, 1]) p.box(2.5 - (i % 2) * 0.02, s * (0.18 + i * 0.22) - 0.1, 0.5, 0.18, 0.03, tone(c.hull, 1.12 - 0.05 * i));
    grille(p, -3.2, -0.95, 1.0, 0.85, 7, c.hull); grille(p, -3.2, 0.1, 1.0, 0.85, 7, c.hull);
    hatch(p, 2.0, side === 'red' ? 0 : 0.42, 0.27, c.hull, st === 'abandoned'); p.line([2.9, -0.55, 2.95, 0.55], 0.06, tone(c.hull, 0.62));
    p.line([-2.0, -1.14, -0.2, -1.2, 1.4, -1.12], 0.055, '#4a463c');
  },
  ifv(p, c, lx, ly, st, side) {
    track(p, 6.0, -1.24, 0.56, c, st === 'immobile'); track(p, 6.0, 1.24, 0.56, c);
    plate(p, [3.15, -0.8, 2.3, -1.2, -2.9, -1.2, -3.1, -1.05, -3.1, 1.05, -2.9, 1.2, 2.3, 1.2, 3.15, 0.8], 0.42, 0.15, c.hull, lx, ly);
    for (const s of [-1, 1]) p.box(-2.8, s * 1.32 - 0.14, 5.1, 0.28, 0.07, tone(c.hull, s * ly > 0 ? 1.12 : 0.8));
    p.box(1.9, -0.85, 0.5, 1.7, 0.06, tone(c.hull, 0.88)); hatch(p, 1.45, -0.62, 0.25, c.hull, st === 'abandoned');
    grille(p, 1.0, 0.1, 0.95, 0.85, 6, c.hull);
    for (const s of [-1, 1]) {
      p.box(-2.75, s * 0.48 - 0.38, 1.35, 0.76, 0.07, tone(c.hull, st === 'abandoned' ? 0.3 : 0.93));
      p.line([-2.7, s * 0.48, -1.45, s * 0.48], 0.045, tone(c.hull, 0.6));
    }
    if (side === 'blue') p.box(-1.25, 0.72, 0.6, 0.3, 0.05, tone(c.dark, 1.1)); else p.box(-1.3, -1.0, 0.8, 0.28, 0.05, tone(c.dark, 1.15));
  },
  mrap(p, c, lx, ly, st) {
    wheels(p, [[1.85, -1.16], [1.85, 1.16], [-1.75, -1.16], [-1.75, 1.16]], 0.55, 0.36);
    if (st === 'immobile') p.oval(2.3, 1.5, 0.5, 0.3, '#1f1f1c');
    plate(p,
      [2.85, -0.78, 2.6, -0.95, 1.2, -1.0, 1.0, -1.2, -2.7, -1.2, -2.85, -1.05, -2.85, 1.05, -2.7, 1.2, 1.0, 1.2, 1.2, 1.0, 2.6, 0.95, 2.85, 0.78],
      0.2, 0.18, c.hull, lx, ly);
    grille(p, 1.75, -0.5, 0.8, 1.0, 5, c.hull);
    p.poly([1.18, -0.92, 0.82, -0.98, 0.82, -0.06, 1.24, -0.06], c.glass); p.poly([1.24, 0.06, 0.82, 0.06, 0.82, 0.98, 1.18, 0.92], c.glass);
    p.line([1.14, -0.8, 0.98, -0.3], 0.05, 'rgba(220,235,240,0.45)'); p.line([1.14, 0.2, 0.98, 0.7], 0.05, 'rgba(220,235,240,0.45)');
    hatch(p, -1.9, -0.45, 0.32, c.hull, st === 'abandoned'); hatch(p, -1.9, 0.5, 0.32, c.hull, false);
    p.oval(-2.98, 0.4, 0.13, 0.42, '#1f1f1c'); p.line([-2.5, -1.05, -2.6, -1.1], 0.09, '#22221e');
  },
  // Air defence: ours is a Gepard, a battle tank's hull under a turret with a long gun on either side. Theirs is a Shilka on a lower and narrower one.
  aa(p, c, lx, ly, st, side) {
    const w = side === 'red' ? 1.2 : 1.32, n = side === 'red' ? 3.25 : 3.5; track(p, n * 2 - 0.3, -w, 0.62, c, st === 'immobile'); track(p, n * 2 - 0.3, w, 0.62, c);
    plate(p, [n, -0.8, n - 0.62, -w + 0.1, 0.3 - n, -w + 0.1, 0.05 - n, 0.28 - w, 0.05 - n, w - 0.28, 0.3 - n, w - 0.1, n - 0.62, w - 0.1, n, 0.8], 0.5, 0.15, c.hull, lx, ly);
    for (const s of [-1, 1]) { p.box(0.4 - n, s * (w + 0.09) - 0.15, n * 2 - 1.1, 0.3, 0.07, tone(c.hull, s * ly > 0 ? 1.1 : 0.78)); for (let x = 1.1 - n; x < n - 0.8; x += 0.95) p.line([x, s * (w + 0.09) - 0.14, x, s * (w + 0.09) + 0.14], 0.045, tone(c.hull, 0.5)); }
    for (const s of [-1, 1]) grille(p, 0.2 - n, s * 0.52 - 0.4, 0.9, 0.8, 6, c.hull);                                                       // the engine deck, behind the turret
    hatch(p, n - 1.35, 0.46, 0.27, c.hull, st === 'abandoned'); p.box(n - 1.75, -0.86, 0.95, 0.62, 0.06, tone(c.hull, 0.9)); p.line([n - 1.6, -0.55, n - 0.95, -0.55], 0.05, tone(c.hull, 0.6));
    p.line([n - 0.5, -0.5, n - 0.45, 0.5], 0.06, tone(c.hull, 0.62));
  },
  // The command vehicle: the armoured car with a tall box for the staff on its back, and two whip antennas nobody can overlook.
  cmdv(p, c, lx, ly, st) {
    wheels(p, [[1.85, -1.16], [1.85, 1.16], [-1.75, -1.16], [-1.75, 1.16]], 0.55, 0.36);
    if (st === 'immobile') p.oval(2.3, 1.5, 0.5, 0.3, '#1f1f1c');
    plate(p, [2.85, -0.78, 2.6, -0.95, 1.2, -1.0, 1.0, -1.2, -2.85, -1.2, -3.0, -1.05, -3.0, 1.05, -2.85, 1.2, 1.0, 1.2, 1.2, 1.0, 2.6, 0.95, 2.85, 0.78], 0.2, 0.18, c.hull, lx, ly);
    grille(p, 1.75, -0.5, 0.8, 1.0, 5, c.hull);
    p.poly([1.18, -0.92, 0.9, -0.98, 0.9, -0.06, 1.24, -0.06], c.glass); p.poly([1.24, 0.06, 0.9, 0.06, 0.9, 0.98, 1.18, 0.92], c.glass);
    plate(p, [0.55, -1.08, -2.82, -1.12, -2.82, 1.12, 0.55, 1.08], 0.24, 0.24, c.roof || c.hull, lx, ly); hatch(p, -2.25, 0.5, 0.3, c.hull, st === 'abandoned');
    if (st !== 'destroyed') { p.box(-2.55, -0.86, 0.62, 0.62, 0.05, tone(c.dark, 1.2)); p.line([-2.24, -0.8, -2.24, -0.3], 0.05, tone(c.dark, 0.7)); }  // the satellite dish in its case
    if (!p.shade) for (const s of [-1, 1]) { p.limb([-2.6, s * 0.95, -3.35, s * 1.5, -4.0, s * 1.75], 0.045, '#1a1a17'); p.oval(-2.6, s * 0.95, 0.12, 0.12, '#1a1a17'); }
  },
  // The supply truck, the lorry of the world map from above: a narrow flat bonnet between its mudguards, an upright cab with a split windscreen, the
  // spare wheel behind it, and a long bed under cloth that hangs between its hoops. Burnt out only the hoops and the frame are left.
  truck(p, c, lx, ly, st, side) {
    const gone = st === 'destroyed', L = gone ? { hull: c.hull, dark: c.dark, cloth: c.dark } : LORRY[side] || LORRY.blue, steel = L.hull, up = ly < 0 ? -1 : 1;
    wheels(p, [[2.72, -1.0], [2.72, 1.0], [-1.55, -1.08], [-1.55, 1.08], [-2.85, -1.08], [-2.85, 1.08]], 0.56, 0.4); if (st === 'immobile') p.oval(3.1, 1.5, 0.5, 0.3, '#1f1f1c');
    p.box(-3.6, -0.5, 7.3, 1, 0.05, '#20211b');                                                                                                      // the frame
    for (const s of [-1, 1]) p.poly([3.62, s * 0.62, 3.5, s * 1.18, 2.2, s * 1.2, 1.95, s * 1.02, 1.95, s * 0.6], tone(steel, s === up ? 1.02 : 0.8));  // mudguards
    p.box(3.6, -0.98, 0.22, 1.96, 0.05, L.dark); p.line([1.95, -0.68, 3.55, -0.6], 0.14, L.dark); p.line([1.95, 0.68, 3.55, 0.6], 0.14, L.dark);
    plate(p, [3.62, -0.44, 3.5, -0.54, 1.9, -0.62, 1.9, 0.62, 3.5, 0.54, 3.62, 0.44], 0.12, 0.1, steel, lx, ly); // bumper and bonnet
    p.line([1.95, 0, 3.5, 0], 0.06, tone(steel, 0.66)); for (const s of [-1, 1]) { p.line([2.3, s * 0.44, 3.1, s * 0.4], 0.07, tone(steel, 0.6)); if (!gone) p.oval(3.52, s * 0.86, 0.13, 0.15, '#f3e8b8'); }
    plate(p, [2.05, -0.98, 1.0, -1.08, 0.95, -1.0, 0.95, 1.0, 1.0, 1.08, 2.05, 0.98], 0.14, 0.24, steel, lx, ly);                                         // the cab
    p.poly([2.06, -0.9, 1.68, -0.86, 1.68, -0.07, 2.12, -0.07], c.glass); p.poly([2.12, 0.07, 1.68, 0.07, 1.68, 0.86, 2.06, 0.9], c.glass); if (!gone) for (const s of [-0.75, 0.18]) p.line([2.0, s, 1.82, s + 0.4], 0.06, 'rgba(225,238,240,0.6)');
    p.box(1.0, -0.86, 0.6, 1.72, 0.12, tone(gone ? L.dark : L.cloth, 1.12)); p.line([1.3, -0.82, 1.3, 0.82], 0.05, tone(L.dark, 1.1)); hatch(p, 1.28, 0.42, 0.22, L.hull, st === 'abandoned');
    p.oval(0.7, -0.5, 0.19, 0.5, '#1f201b'); p.oval(0.72, -0.5, 0.08, 0.24, tone(L.dark, 1.2)); p.box(0.58, 0.2, 0.26, 0.7, 0.05, L.dark);              // the spare wheel, and a box for tools
    if (gone) { p.box(-3.75, -1.14, 4.2, 2.28, 0.05, '#171412'); for (let i = 0; i < 6; i++) { const x = -3.68 + i * 0.8; p.line([x, -1.12, x + 0.12, 0, x, 1.12], 0.1, '#6a6157'); } for (const s of [-1, 1]) p.line([-3.75, s * 1.12, 0.42, s * 1.12], 0.12, '#4b453e'); p.oval(-1.2, 0.3, 0.7, 0.4, '#241d18'); return; }
    plate(p, [0.45, -1.14, -3.7, -1.18, -3.7, 1.18, 0.45, 1.14], 0.1, 0.34, L.cloth, lx, ly);
    // Between two hoops the cloth sags: dark in the valley, light on the hoop, and dark again on the side away from the sun.
    for (let i = 0; i < 5; i++) { const x = -3.62 + i * 0.81; if (!p.sil) { const g = p.g; g.beginPath(); g.ellipse(x + 0.42, 0, 0.25, 0.98, 0, 0, TAU); g.fillStyle = tone(L.cloth, 0.6, 0.38); g.fill(); } }
    for (let i = 0; i < 6; i++) { const x = -3.62 + i * 0.81; p.line([x + 0.1, -1.08, x + 0.13, 0, x + 0.1, 1.08], 0.07, tone(L.cloth, 0.55)); p.line([x, -1.1, x + 0.03, 0, x, 1.1], 0.11, tone(L.cloth, 1.38)); }
    p.box(-3.7, -up * 1.18 - (up < 0 ? 0.24 : 0), 4.15, 0.24, 0.05, tone(L.cloth, 0.5, 0.45));
    if (side === 'red') { p.box(-1.95, -0.52, 1.0, 1.04, 0.03, '#efe6d2'); p.box(-1.83, -0.4, 0.76, 0.8, 0.02, '#c8402b'); } else if (!p.sil) { p.g.beginPath(); for (let i = 0; i < 10; i++) { const a = i * TAU / 10, r = i % 2 ? 0.27 : 0.66; p.g.lineTo(-1.5 + Math.cos(a) * r, Math.sin(a) * r); } p.g.closePath(); p.fill('#f1eedf'); }
    p.box(-3.86, -0.98, 0.16, 1.96, 0.03, tone(steel, 0.7)); for (const s of [-1, 1]) p.oval(-3.86, s * 0.84, 0.07, 0.1, '#b8432c');
  },
  technical(p, c, lx, ly, st, side, variant) {
    const body = st === 'destroyed' ? c.hull : CIVIL[variant % CIVIL.length];
    wheels(p, [[1.45, -0.86], [1.45, 0.86], [-1.5, -0.86], [-1.5, 0.86]], 0.38, 0.26);
    plate(p, [2.4, -0.68, 2.2, -0.86, -2.35, -0.86, -2.42, -0.8, -2.42, 0.8, -2.35, 0.86, 2.2, 0.86, 2.4, 0.68], 0.12, 0.09, body, lx, ly);
    p.line([2.05, -0.5, 1.15, -0.62], 0.035, tone(body, 0.7)); p.line([2.05, 0.5, 1.15, 0.62], 0.035, tone(body, 0.7));
    p.poly([1.05, -0.7, 0.68, -0.64, 0.68, 0.64, 1.05, 0.7], c.glass); p.line([0.98, -0.45, 0.8, 0.1], 0.05, 'rgba(220,235,240,0.5)');
    p.box(-0.42, -0.68, 1.08, 1.36, 0.1, tone(body, 1.14)); p.box(-0.5, -0.6, 0.14, 1.2, 0.03, c.glass);
    p.box(-2.26, -0.68, 1.68, 1.36, 0.04, '#3a352c'); p.box(-2.1, -0.6, 0.4, 0.34, 0.03, '#6b6243'); p.box(-0.98, 0.24, 0.3, 0.36, 0.03, '#59613f');
    if (st !== 'destroyed') {
      p.line([2.36, -0.6, 2.36, -0.42], 0.09, '#f0ead2'); p.line([2.36, 0.42, 2.36, 0.6], 0.09, '#f0ead2');
      p.line([0.1, -0.66, 0.1, 0.66], 0.1, c.mark);
    }
  },
};
const TURRET = {
  tank(p, c, lx, ly, st, side) {
    p.limb([1.2, 0, 5.35, 0], 0.2, tone(c.hull, 0.8)); p.limb([2.6, 0, 3.3, 0], 0.29, tone(c.hull, 0.88));
    p.limb([5.2, 0, 5.4, 0], 0.26, tone(c.hull, 0.6));
    p.line([1.4, -0.05, 5.2, -0.05], 0.05, tone(c.hull, ly < 0 ? 1.25 : 0.95));
    if (side === 'red') {                                             // low round turret with reactive bricks
      p.oval(0, 0, 1.38, 1.22, tone(c.hull, 0.8));
      if (!p.sil) { p.oval(lx * 0.12, ly * 0.12, 1.22, 1.06, tone(c.hull, 1.02)); p.oval(lx * 0.3, ly * 0.3, 0.8, 0.7, tone(c.hull, 1.16)); }
      for (let i = -3; i <= 3; i++)
        if (i) {
          const a = i * 0.3, x = Math.cos(a) * 1.3, y = Math.sin(a) * 1.18; p.oval(x, y, 0.22, 0.15, tone(c.hull, 1.08 - Math.abs(i) * 0.05), a);
        }
      p.box(-1.7, -0.62, 0.42, 1.24, 0.06, c.dark);
    } else {                                                          // long angular turret with a bustle rack
      p.box(-2.55, -0.98, 0.75, 1.96, 0.06, c.dark);
      for (let y = -0.7; y < 0.9; y += 0.45) p.box(-2.45, y - 0.16, 0.5, 0.34, 0.08, tone(c.dark, 1.25));
      plate(p, [1.65, -0.42, 1.2, -1.18, -1.4, -1.24, -1.95, -1.02, -1.95, 1.02, -1.4, 1.24, 1.2, 1.18, 1.65, 0.42], 0.3, 0.2, c.hull, lx, ly);
    }
    p.box(0.5, 0.42, 0.42, 0.34, 0.05, c.glass);
    hatch(p, -0.35, 0.5, 0.31, c.hull, st === 'abandoned' || st === 'destroyed'); hatch(p, -0.3, -0.5, 0.27, c.hull, st === 'abandoned');
    p.limb([-0.1, -0.5, 0.62, -0.62], 0.075, '#22221e');
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) p.oval(0.55 - i * 0.2, s * 1.18, 0.08, 0.08, c.dark);
    if (st !== 'destroyed') p.box(-1.55, -0.34, 0.34, 0.68, 0.04, c.mark);
    p.line([-1.75, 0.85, -2.7, 1.15], 0.035, '#1d1d1a');
  },
  ifv(p, c, lx, ly, st, side) {
    p.limb([0.6, 0, 3.0, 0], 0.13, tone(c.hull, 0.72)); p.limb([2.85, 0, 3.08, 0], 0.18, tone(c.hull, 0.55));
    p.limb([0.6, 0.22, 1.35, 0.22], 0.07, '#22221e');
    if (side === 'red') { p.oval(0, 0, 0.9, 0.82, tone(c.hull, 0.82)); if (!p.sil) p.oval(lx * 0.1, ly * 0.1, 0.74, 0.66, tone(c.hull, 1.14)); }
    else plate(p, [0.95, -0.4, 0.65, -0.82, -0.85, -0.86, -1.1, -0.6, -1.1, 0.6, -0.85, 0.86, 0.65, 0.82, 0.95, 0.4], 0.2, 0.14, c.hull, lx, ly);
    p.box(-0.5, -1.06, 0.95, 0.26, 0.05, tone(c.dark, 1.1)); p.box(0.25, 0.28, 0.32, 0.28, 0.04, c.glass);
    hatch(p, -0.3, 0.34, 0.25, c.hull, st === 'abandoned' || st === 'destroyed'); hatch(p, -0.3, -0.32, 0.23, c.hull, false);
    if (st !== 'destroyed') p.box(-0.98, -0.24, 0.24, 0.48, 0.03, c.mark);
  },
  mrap(p, c, lx, ly, st) {
    p.oval(0, 0, 0.62, 0.62, tone(c.hull, 0.8)); p.limb([0.1, 0, 1.75, 0], 0.09, '#22221e'); p.limb([0.1, 0, 0.7, 0], 0.17, '#2e2f29');
    p.poly([0.62, -0.62, 0.74, -0.58, 0.74, -0.12, 0.62, -0.12], tone(c.hull, 1.2));
    p.poly([0.62, 0.12, 0.74, 0.12, 0.74, 0.58, 0.62, 0.62], tone(c.hull, 1.2));
    p.box(-0.55, -0.62, 1.15, 0.12, 0.03, tone(c.hull, ly < 0 ? 1.2 : 0.85)); p.box(-0.55, 0.5, 1.15, 0.12, 0.03, tone(c.hull, ly > 0 ? 1.2 : 0.85));
    if (st === 'ok' || st === 'immobile') { p.oval(-0.12, 0, 0.16, 0.24, KIT.blue[0].cloth); helmet(p, KIT.blue[0], -0.08, 0, 0.15, 'blue', lx, ly); }
    if (st !== 'destroyed') p.box(-0.6, -0.2, 0.16, 0.4, 0.03, c.mark);
  },
  aa(p, c, lx, ly, st, side) {
    const open = st === 'abandoned' || st === 'destroyed', gun = '#23241d', tip = '#17180f';
    if (side === 'red') {                                             // a Shilka: a broad flat turret, four thin barrels close together, the dish on its back
      for (const y of [-0.36, -0.12, 0.12, 0.36]) { p.limb([0.9, y, 3.15, y], 0.085, gun); p.limb([2.95, y, 3.15, y], 0.13, tip); }
      plate(p, [1.3, -0.72, 0.95, -1.12, -1.2, -1.22, -1.6, -0.9, -1.6, 0.9, -1.2, 1.22, 0.95, 1.12, 1.3, 0.72], 0.24, 0.18, c.hull, lx, ly);
      p.box(0.62, -0.52, 0.72, 1.04, 0.06, tone(c.dark, 1.12)); hatch(p, -0.25, -0.62, 0.26, c.hull, open); hatch(p, -0.25, 0.62, 0.24, c.hull, false);
      if (st !== 'destroyed') { p.oval(-1.1, 0, 0.52, 0.52, tone(c.hull, 1.22)); p.ring(-1.1, 0, 0.5, 0.06, tone(c.hull, 0.6)); p.oval(-1.1, 0, 0.14, 0.14, tone(c.dark, 0.9)); p.box(0.12, 0.34, 0.26, 0.46, 0.03, c.mark); }
      return;
    }
    for (const s of [-1, 1]) {                                        // a Gepard: one long gun on either side of the turret, with a thick collar at the muzzle
      const y = s * 1.44; p.limb([-0.1, s * 1.0, -0.1, y], 0.5, tone(c.dark, 1.05)); p.limb([1.0, y, 4.35, y], 0.13, gun); p.limb([1.0, y, 2.1, y], 0.21, tone(c.hull, 0.7)); p.limb([4.12, y, 4.55, y], 0.25, tip);
      p.box(-1.05, y - 0.25, 2.15, 0.5, 0.1, tone(c.hull, s * ly > 0 ? 1.12 : 0.84)); p.box(-0.85, y - 0.13, 1.2, 0.26, 0.05, tone(c.hull, 0.68));
    }
    plate(p, [1.35, -0.62, 1.05, -1.02, -1.55, -1.06, -1.85, -0.8, -1.85, 0.8, -1.55, 1.06, 1.05, 1.02, 1.35, 0.62], 0.26, 0.17, c.hull, lx, ly);
    p.oval(1.52, 0, 0.26, 0.56, tone(c.hull, 0.62)); p.oval(1.58, 0, 0.2, 0.47, tone(c.hull, 1.34)); p.line([1.66, -0.26, 1.66, 0.26], 0.06, tone(c.hull, 0.8));   // the tracking radar looks where the guns look
    hatch(p, -0.05, -0.46, 0.28, c.hull, open); hatch(p, -0.05, 0.46, 0.26, c.hull, st === 'abandoned'); p.box(0.5, -0.24, 0.3, 0.48, 0.05, c.glass);
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) p.oval(0.92 - i * 0.2, s * 0.92, 0.075, 0.075, c.dark);                          // smoke launchers
    p.box(-1.5, -0.5, 0.42, 1.0, 0.06, tone(c.dark, 1.15)); p.oval(-1.72, 0, 0.27, 0.27, tone(c.dark, 0.95)); if (st !== 'destroyed') p.box(-0.95, -0.26, 0.26, 0.52, 0.03, c.mark);
  },
  cmdv(p, c, lx, ly, st) {                                            // a small station with the machine gun, fired from inside
    p.box(-0.32, -0.3, 0.64, 0.6, 0.08, tone(c.dark, 1.15)); p.limb([0.1, 0.06, 1.75, 0.06], 0.09, '#22221e'); p.limb([0.1, 0.06, 0.7, 0.06], 0.16, '#2e2f29');
    p.box(0.02, -0.28, 0.24, 0.2, 0.03, c.glass); if (st !== 'destroyed') p.box(-0.3, -0.24, 0.16, 0.48, 0.03, c.mark);
  },
  technical(p, c, lx, ly, st) {
    p.limb([-0.1, 0, 1.55, 0], 0.09, '#22221e'); p.limb([-0.1, 0, 0.5, 0], 0.17, '#2e2f29'); p.box(0.1, 0.08, 0.26, 0.2, 0.03, '#59613f');
    p.box(0.42, -0.42, 0.07, 0.36, 0.02, '#54513f'); p.box(0.42, 0.06, 0.07, 0.36, 0.02, '#54513f');
    if (st === 'ok' || st === 'immobile') {
      const k = KIT.red[2]; p.oval(-0.42, 0, 0.16, 0.27, k.cloth); p.limb([-0.4, -0.22, -0.12, -0.08], 0.11, k.cloth);
      p.limb([-0.4, 0.22, -0.12, 0.08], 0.11, k.cloth); helmet(p, k, -0.36, 0, 0.15, 'red', lx, ly);
    }
  },
};
// Where the turret sits (metres ahead of the centre), how far the muzzle reaches, how tall it is for shadows, trackwidth.
export const VEHICLE_SHAPE = {
  tank: { pivot: -0.25, muzzle: 5.5, tall: 1.5, half: 4.4, reach: 5.9, gauge: 1.42 },
  ifv: { pivot: 0.1, muzzle: 3.1, tall: 1.5, half: 3.9, reach: 3.5, gauge: 1.24 },
  mrap: { pivot: -0.55, muzzle: 1.8, tall: 1.7, half: 3.6, reach: 2.2, gauge: 1.16 },
  aa: { pivot: -0.2, muzzle: 4.55, tall: 2, half: 4.1, reach: 5, gauge: 1.32, radar: { blue: -1.72, red: -1.1 } },
  cmdv: { pivot: 0.1, muzzle: 1.8, tall: 2.2, half: 4.0, reach: 2.2, gauge: 1.16 },
  truck: { pivot: 0, muzzle: 1.8, tall: 2.4, half: 3.85, reach: 1, gauge: 1.06 },
  technical: { pivot: -1.35, muzzle: 1.6, tall: 1.1, half: 3.1, reach: 2.0, gauge: 0.86 },
};

const CRATES = [[-0.55, -0.42, 0.06], [0.5, -0.5, -0.12], [-0.5, 0.32, -0.05], [0.56, 0.24, 0.2], [0.02, 0.98, 0.5], [-0.1, -1.1, -0.3]]; // metres from the middle of the stack, and how each one lies
// ---------- the bank ----------
export class SpriteBank {
  // light: { x, y } unit direction shadows fall, len = shadow length per metre of height.
  constructor(light) { this.light = light || { x: 0.6, y: 0.8, len: 1 }; this.items = new Map(); this.bytes = 0; this.frame = 0; this.drawn = 0; }
  begin() { this.frame++; this.drawn = 0; }
  dispose() { for (const e of this.items.values()) { e.cv.width = 1; e.cv.height = 1; } this.items.clear(); this.bytes = 0; }
  size(ppm) { for (const s of SIZES) if (ppm <= s * 1.25) return s; return SIZES[SIZES.length - 1]; }
  entry(key, w, h, make) {
    let e = this.items.get(key);
    if (!e) {
      const cv = makeCanvas(w, h);
      e = { cv, g: cv.getContext('2d'), have: 0, bytes: w * h * 4, used: 0 };
      this.items.set(key, e); this.bytes += e.bytes; if (this.bytes > MAX_BYTES) this.evict(e);
      if (make) make(e);
    }
    e.used = this.frame; return e;
  }
  evict(keep) {
    const old = [...this.items].filter(([, e]) => e !== keep && e.used < this.frame).sort((a, b) => a[1].used - b[1].used);
    for (const [k, e] of old) {
      if (this.bytes < MAX_BYTES * 0.75) break; this.items.delete(k); this.bytes -= e.bytes; e.cv.width = 1; e.cv.height = 1;
    }
  }
  // Runs `draw(pen, lx, ly)` three times: shadow, dark outline, then the real thing.
  render(g, cx, cy, ppm, angle, lift, draw, clipW, line = 0.035) {
    const c = Math.cos(angle), s = Math.sin(angle), L = this.light, lx = -(L.x * c + L.y * s), ly = -(-L.x * s + L.y * c), p = new Pen(g);
    const aim = (dx, dy) => { g.translate(cx + dx * ppm, cy + dy * ppm); g.rotate(angle); g.scale(ppm, ppm); };
    g.save(); g.beginPath(); g.rect(cx - clipW / 2, cy - clipW / 2, clipW, clipW); g.clip();
    const steps = Math.max(1, Math.round(lift / 0.35)), len = lift * L.len;
    p.sil = '#0d0f0c'; p.shade = true;
    for (let i = steps; i > 0; i--) { g.save(); aim(L.x * len * i / steps, L.y * len * i / steps); p.grow = 0.02; draw(p, lx, ly); g.restore(); }
    g.globalCompositeOperation = 'destination-in'; g.fillStyle = 'rgba(0,0,0,0.36)'; g.fillRect(cx - clipW / 2, cy - clipW / 2, clipW, clipW);
    g.globalCompositeOperation = 'source-over';
    p.shade = false; g.save(); aim(0, 0); p.sil = 'rgb(24,24,20)'; p.grow = line; draw(p, lx, ly);
    p.sil = null; p.grow = 0; draw(p, lx, ly); g.restore();
    g.restore();
  }
  blit(ctx, e, sx, sy, cell, x, y, size, turn) {
    this.drawn++;
    if (Math.abs(turn) < 0.012) { ctx.drawImage(e.cv, sx, sy, cell, cell, x - size / 2, y - size / 2, size, size); return; }
    ctx.save(); ctx.translate(x, y); ctx.rotate(turn); ctx.drawImage(e.cv, sx, sy, cell, cell, -size / 2, -size / 2, size, size); ctx.restore();
  }
  // x, y in screen px, scale = px per metre to draw at, dpr = device px per screen px. bold: with a heavier outline.
  soldier(ctx, x, y, facing, scale, dpr, side, gun, pose, variant = 0, bold = false) {
    const ppm = this.size(scale * dpr), metres = 3.1, cell = Math.ceil(metres * ppm), cols = 8;
    const e = this.entry(`${side}${variant}${gun}${pose}${ppm}${bold ? 'b' : ''}`, cell * cols, cell * (HEADINGS / cols));
    const a = ((facing % TAU) + TAU) % TAU, i = Math.round(a / TAU * HEADINGS) % HEADINGS, sx = (i % cols) * cell, sy = ((i / cols) | 0) * cell,
      bit = 1 << i;
    if (!(e.have & bit)) {
      e.have |= bit; const up = STANDING.test(pose) ? 0.42 : /^(crouch|yield|cower)/.test(pose) ? 0.21 : /^dead/.test(pose) ? 0 : 0.08;
      this.render(e.g, sx + cell / 2, sy + cell / 2, ppm, i * TAU / HEADINGS, up, (p, lx, ly) => figure(p, side, gun, pose, variant, lx, ly), cell,
        bold ? 0.06 : 0.03);
    }
    let turn = a - i * TAU / HEADINGS; if (turn > Math.PI) turn -= TAU;
    this.blit(ctx, e, sx, sy, cell, x, y, metres * scale, scale * dpr > 14 ? turn : 0);
  }
  part(ctx, x, y, angle, scale, dpr, key, metres, lift, draw) {
    const ppm = this.size(scale * dpr), cell = Math.ceil(metres * ppm), a = ((angle % TAU) + TAU) % TAU,
      i = Math.round(a / TAU * HEADINGS) % HEADINGS;
    const e = this.entry(`${key}${ppm}|${i}`, cell, cell,
      en => this.render(en.g, cell / 2, cell / 2, ppm, i * TAU / HEADINGS, lift, draw, cell, 0.04));
    let turn = a - i * TAU / HEADINGS; if (turn > Math.PI) turn -= TAU;
    this.blit(ctx, e, 0, 0, cell, x, y, metres * scale, turn);
  }
  // Ammunition boxes on the ground, as they come off a truck. n: how many are left of the stack.
  crates(ctx, x, y, angle, scale, dpr, side, n = 6) {
    const k = clamp(Math.round(n), 1, 6), wood = side === 'red' ? '#7d6a3e' : '#7f8a63'; this.part(ctx, x, y, angle, scale, dpr, `crates${side}${k}`, 4.2, 0.32, p => {
      CRATES.slice(0, k).forEach(([a, b, r], i) => { const g = p.g; g.save(); g.translate(a, b); g.rotate(r); p.box(-0.46, -0.29, 0.92, 0.58, 0.04, tone(wood, 0.92 + (i % 3) * 0.1)); if (!p.sil) { p.line([-0.4, 0, 0.4, 0], 0.05, tone(wood, 0.6)); for (const e of [-0.3, 0.3]) p.line([e, -0.26, e, 0.26], 0.06, tone(wood, 1.4)); } g.restore(); });
    });
  }
  // state: 'ok' | 'immobile' | 'abandoned' | 'destroyed'
  vehicle(ctx, x, y, heading, turret, scale, dpr, side, type, state = 'ok', variant = 0) {
    const s = VEHICLE_SHAPE[type] || VEHICLE_SHAPE.mrap, t = HULL[type] ? type : 'mrap', c = state === 'destroyed' ? PAINT.burnt : PAINT[side],
      st = state;
    const key = `v${t}${side}${st}${t === 'technical' ? variant % CIVIL.length : 0}`;
    this.part(ctx, x, y, heading, scale, dpr, key + 'h', s.half * 2 + s.tall * this.light.len * 1.4 + 0.6, s.tall * 0.8,
      (p, lx, ly) => HULL[t](p, c, lx, ly, st, side, variant));
    if (!TURRET[t]) return; let px = x + Math.cos(heading) * s.pivot * scale, py = y + Math.sin(heading) * s.pivot * scale, ta = turret;
    if (st === 'destroyed') { ta += 0.35; px += Math.sin(heading) * 0.35 * scale; py -= Math.cos(heading) * 0.35 * scale; }  // knocked off its ring
    this.part(ctx, px, py, ta, scale, dpr, key + 't', s.reach * 2 + 0.8, 0.4, (p, lx, ly) => TURRET[t](p, c, lx, ly, st, side));
  }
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
  if (speed > 0.25) return (speed > 3 ? 'run' : 'walk') + (Math.floor(gait / (speed > 3 ? 0.62 : 0.42)) & 3);
  if (s.stance === 'crouch') return 'crouch';
  return s.firingUntil > time ? 'aim' : 'stand';
}
export const gunOf = s => {
  const k = s.weapon && s.weapon.key; return k && GUNS.has(k) ? k : s.side === 'red' ? 'rifle' : 'carbine';
};
const GUNS = new Set(['carbine', 'rifle', 'smg', 'shotgun', 'lmg', 'gpmg', 'dmr', 'sniper', 'rpg', 'atgm', 'mortar']);
export const variantOf = s => (s.side === 'blue' ? 0 : Math.abs(seedOf(s.id) >> 3) % 3);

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
