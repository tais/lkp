// The army lorry from the side: a flat bonnet, an upright cab, canvas over hoops on a long bed, and three axles of wheels that are too big for it.
// Drawn in a box of 26 x 15 units, wheels on the line y = 7.5, nose to the right. What cannot be seen at the size it is asked for is left out:
// at one pixel to the unit there is a dark hood, a cab with a window and three round wheels, and the bolts come when somebody zooms in.
// Below it the two others that bring troops, in the same hand: a four-engined transport plane from above and a landing ship from the side.
import { TAU, clamp } from '../core/math.js';
import { makeCanvas } from './pencil.js';
import { tone } from './sprites.js';

export const LORRY_W = 26, LORRY_H = 15;
const DARK = '#1c1f18', TYRE = '#24251f', WHITE = '#f4f1e4';
// steel: cab and bed, cloth: the hood over it. Ours olive, his a drab brown
export const LORRY_PAINT = {
  blue: { steel: '#79854d', cloth: '#5a643a', glass: '#c6d6d2' },
  red: { steel: '#8d7148', cloth: '#694f2f', glass: '#cdc7b2' },
};
const AXLES = [-9.8, -4.1, 8.8], AXLE_Y = 4.7, WHEEL = 2.8, HOOPS = [-9.9, -7, -4.1, -1.2], BED = [-12.9, 1.6], TOP = -7.4;
const path = (ctx, pts) => { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };
const strokes = (ctx, pairs) => { ctx.beginPath(); for (const [x, y, u, v] of pairs) { ctx.moveTo(x, y); ctx.lineTo(u, v); } ctx.stroke(); };
// The hood: straight walls, round shoulders, and the cloth hangs a little between one hoop and the next.
function hood(ctx, low = -0.7) {
  const [a, b] = BED, tops = [a + 1, ...HOOPS, b - 0.8]; ctx.beginPath(); ctx.moveTo(a, low); ctx.lineTo(a, TOP + 1.5); ctx.quadraticCurveTo(a, TOP, tops[0], TOP);
  for (let i = 1; i < tops.length; i++) ctx.quadraticCurveTo((tops[i - 1] + tops[i]) / 2, TOP + 0.55, tops[i], TOP); ctx.quadraticCurveTo(b, TOP, b, TOP + 1.5); ctx.lineTo(b, low); ctx.closePath();
}
const CAB = [[2.2, 2.6], [2.2, -5.1], [2.8, -5.7], [6.2, -5.7], [6.7, -5.2], [7.2, -1.6], [7.2, 2.6]], BONNET = [[7, 2.4], [7, -1.7], [12.2, -1.25], [12.6, -0.9], [12.6, 2.4]];
const FENDER = [[4.9, 2.7], [6.2, 0.9], [11.9, 0.7], [12.9, 1.2], [12.9, 2], [11.4, 2], [10.2, 1.7], [7.5, 1.8], [6.1, 3]], BUMPER = [[11.9, 2.4], [13.5, 2.4], [13.5, 3.6], [11.9, 3.6]];
export const star = (ctx, x, y, r) => { ctx.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * TAU / 10, q = i % 2 ? r * 0.42 : r; if (i) ctx.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); else ctx.moveTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } ctx.closePath(); };
// Everything it covers, for the pale edge that lifts it off the map.
function outline(ctx) {
  ctx.beginPath(); [[-13, 3], [-13, TOP + 1], [-12, TOP], [0.8, TOP], [1.7, TOP + 1.2], [2.4, -5.7], [6.4, -5.7], [7.3, -1.7], [12.4, -1.2], [13.5, 2.2], [13.5, 3.8], [-12, 4.4]].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
  for (const x of AXLES) { ctx.moveTo(x + WHEEL, AXLE_Y); ctx.arc(x, AXLE_Y, WHEEL, 0, TAU); }
}

// x, y: the middle of the box in screen px. s: px per unit. dir: 1 nose to the right, -1 to the left. side: whose paint.
// halo: the colour of a thin edge round it, ring: a second, stronger one (chosen). patch: the colour of the task force it is for. star: false leaves it plain.
// roll: metres it has driven, so that the wheels turn. dpr: device px per screen px, for how much detail pays.
export function drawLorry(ctx, x, y, s, { dir = 1, side = 'blue', halo = null, ring = null, patch = null, roll = 0, dpr = 1 } = {}) {
  const c = LORRY_PAINT[side] || LORRY_PAINT.blue, fine = s * dpr, near = fine > 1.7, close = fine > 3, line = clamp(0.62 + 0.3 * s, 0.9, 2.2) / s, flip = dir < 0, bob = near ? Math.sin(roll * 3) * 0.13 : 0;
  const ink = (w = 1) => { ctx.strokeStyle = DARK; ctx.lineWidth = line * w; ctx.stroke(); };
  ctx.save(); ctx.translate(x, y); ctx.scale(flip ? -s : s, s); ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
  if (ring) { outline(ctx); ctx.strokeStyle = DARK; ctx.lineWidth = 7.4 / s; ctx.stroke(); ctx.strokeStyle = ring; ctx.lineWidth = 5.4 / s; ctx.stroke(); }
  if (halo) { outline(ctx); ctx.strokeStyle = halo; ctx.lineWidth = (ring ? 2.4 : 3.2) / s; ctx.stroke(); }
  ctx.fillStyle = 'rgba(24,26,20,0.3)'; ctx.beginPath(); ctx.ellipse(-0.4, AXLE_Y + WHEEL, 13.4, 1, 0, 0, TAU); ctx.fill();
  // Below: the frame in shadow, and the wheels standing well clear of it.
  ctx.fillStyle = DARK; ctx.fillRect(-12.3, 1.8, 24.4, 1.5); if (near) { ctx.fillStyle = tone(c.steel, 0.62); ctx.beginPath(); ctx.roundRect(-0.5, 2.7, 3.6, 2.2, 0.5); ctx.fill(); ink(0.6); }   // the fuel tank
  for (const a of AXLES) {
    ctx.fillStyle = TYRE; ctx.beginPath(); ctx.arc(a, AXLE_Y, WHEEL, 0, TAU); ctx.fill(); ink(0.7); ctx.fillStyle = tone(c.steel, near ? 0.82 : 1.05); ctx.beginPath(); ctx.arc(a, AXLE_Y, WHEEL * (near ? 0.55 : 0.42), 0, TAU); ctx.fill();
    if (near) { ctx.fillStyle = DARK; ctx.beginPath(); ctx.arc(a, AXLE_Y, WHEEL * 0.17, 0, TAU); if (close || fine > 2.2) for (let i = 0; i < 5; i++) { const q = i * TAU / 5 + roll * (flip ? -1 : 1) * 0.6, bx = a + Math.cos(q) * WHEEL * 0.37, by = AXLE_Y + Math.sin(q) * WHEEL * 0.37; ctx.moveTo(bx + 0.2, by); ctx.arc(bx, by, 0.2, 0, TAU); } ctx.fill(); }
    if (close) { ctx.strokeStyle = 'rgba(255,255,255,0.13)'; ctx.lineWidth = 0.22; ctx.beginPath(); ctx.arc(a, AXLE_Y, WHEEL * 0.83, 0, TAU); ctx.stroke(); }
  }
  ctx.translate(0, bob);
  // The bed: boards with stakes, a shade darker than the cab.
  ctx.fillStyle = tone(c.steel, 0.8); ctx.beginPath(); ctx.rect(BED[0], -1, BED[1] - BED[0], 3.2); ctx.fill(); ink(0.8);
  if (near) { ctx.strokeStyle = tone(c.steel, 0.5); ctx.lineWidth = 0.3; strokes(ctx, [[BED[0] + 0.3, 0.7, BED[1] - 0.3, 0.7], ...[-11.4, -9.9, -8.4, -7, -5.6, -4.1, -2.7, -1.2, 0.2].map(k => [k, -0.7, k, 2])]); }
  hood(ctx); ctx.fillStyle = c.cloth; ctx.fill();
  ctx.save(); ctx.clip(); ctx.fillStyle = tone(c.cloth, 1.2); ctx.fillRect(BED[0], TOP, BED[1] - BED[0], near ? 1.5 : 1.8); ctx.fillStyle = tone(c.cloth, 0.82); ctx.fillRect(BED[0], -2.2, BED[1] - BED[0], 2);   // light on the roof, shade at the foot
  ctx.lineWidth = near ? 0.55 : 0.95; ctx.strokeStyle = tone(c.cloth, near ? 0.6 : 0.68); strokes(ctx, HOOPS.map(k => [k, TOP, k, 0])); if (near) { ctx.strokeStyle = tone(c.cloth, 1.32); ctx.lineWidth = 0.4; strokes(ctx, HOOPS.map(k => [k - 0.46, TOP, k - 0.46, 0])); }
  ctx.restore(); hood(ctx); ink();
  if (close) { ctx.strokeStyle = tone(c.cloth, 1.45); ctx.lineWidth = 0.2; strokes(ctx, [-11.3, ...HOOPS.map(k => k + 1.55)].map(k => [k, -1.7, k, -0.2])); }                // the ropes it is tied down with
  // Whose it is: a white star for us, a red block for him. The colour of the task force lies under the star.
  if (side === 'red') { ctx.fillStyle = '#d3412c'; ctx.beginPath(); ctx.rect(-7.9, -5.7, 4.6, 3.7); ctx.fill(); ctx.strokeStyle = WHITE; ctx.lineWidth = Math.max(0.35, 0.7 / s); ctx.stroke(); }
  else { if (patch) { ctx.fillStyle = patch; ctx.beginPath(); ctx.rect(-9, -6.7, 6.8, 5.6); ctx.fill(); ctx.strokeStyle = tone(c.cloth, 0.5); ctx.lineWidth = 0.4; ctx.stroke(); } ctx.fillStyle = WHITE; star(ctx, -5.6, -3.75, patch ? 2.6 : 2.9); ctx.fill(); }
  // The cab, upright, with a soft roof, a window in the door and the windscreen in front of it.
  if (near) { ctx.strokeStyle = DARK; ctx.lineWidth = 0.8; strokes(ctx, [[8.4, -1.2, 8.4, -5.3]]); ctx.strokeStyle = tone(c.steel, 0.6); ctx.lineWidth = 0.4; strokes(ctx, [[8.4, -1.2, 8.4, -5.1]]); }          // the exhaust stands up beside the bonnet
  ctx.fillStyle = c.steel; path(ctx, CAB); ctx.fill(); ctx.fillStyle = tone(c.cloth, 1.1); path(ctx, [[2.2, -4.7], [2.2, -5.1], [2.8, -5.7], [6.2, -5.7], [6.7, -5.2], [6.8, -4.7]]); ctx.fill(); path(ctx, CAB); ink();
  ctx.fillStyle = c.glass; path(ctx, near ? [[2.9, -4.3], [5.1, -4.3], [5.1, -1.7], [2.9, -1.7]] : [[3, -4.4], [6, -4.4], [6.4, -1.6], [3, -1.6]]); ctx.fill(); if (near) { ink(0.6); ctx.fillStyle = tone(c.glass, 1.35); path(ctx, [[5.7, -4.3], [6.2, -4.3], [6.6, -1.7], [5.7, -1.7]]); ctx.fill(); ink(0.6); }
  if (near) { ctx.strokeStyle = tone(c.steel, 0.55); ctx.lineWidth = 0.28; ctx.beginPath(); ctx.rect(2.7, -4.6, 2.7, 6.6); ctx.moveTo(3.1, -0.7); ctx.lineTo(4, -0.7); ctx.stroke(); }
  if (close) { ctx.fillStyle = 'rgba(40,44,36,0.75)'; ctx.beginPath(); ctx.arc(4.1, -2.95, 0.6, 0, TAU); ctx.rect(3.4, -2.4, 1.4, 0.7); ctx.fill(); }                          // somebody drives it
  // The bonnet: flat, square, with the radiator guard and a lamp, and the mudguard over the front wheel.
  ctx.fillStyle = tone(c.steel, 1.1); path(ctx, BONNET); ctx.fill(); ctx.fillStyle = tone(c.steel, 1.35); path(ctx, [[7.2, -1.7], [12.2, -1.25], [12.3, -0.75], [7.2, -1.05]]); ctx.fill(); path(ctx, BONNET); ink();
  if (near) { ctx.strokeStyle = tone(c.steel, 0.55); ctx.lineWidth = 0.26; strokes(ctx, [8.3, 9, 9.7, 10.4].map(k => [k, -0.5, k, 0.5])); ctx.lineWidth = 0.5; ctx.strokeStyle = DARK; strokes(ctx, [[12.9, -0.9, 12.9, 2.2]]); }
  ctx.fillStyle = tone(c.steel, 0.95); path(ctx, FENDER); ctx.fill(); ink(0.75); ctx.fillStyle = tone(c.steel, 0.7); path(ctx, BUMPER); ctx.fill(); ink(0.7);
  if (fine > 1.25) { ctx.fillStyle = '#f6e9b4'; ctx.beginPath(); ctx.arc(12.2, 0.1, near ? 0.62 : 0.8, 0, TAU); ctx.fill(); if (near) ink(0.5); }
  if (near) { ctx.fillStyle = '#b8432c'; ctx.fillRect(BED[0] - 0.1, 1.1, 0.5, 0.8); ctx.fillStyle = DARK; ctx.fillRect(-13, 2.6, 0.5, 2.6); ctx.strokeStyle = DARK; ctx.lineWidth = 0.35; strokes(ctx, [[7.1, -2.4, 7.6, -3]]); ctx.fillRect(7.3, -4.1, 0.55, 1.2); }   // tail light, mud flap, mirror
  ctx.restore();
}

// The same from a small store of pictures, because a long war has twenty of them on the road. Sizes go in steps of four per cent, the wheels in eighths of the way from
// one bolt to the next, after which everything on the lorry is where it was.
const TURN = TAU / 3, STEP = Math.log(1.04), kept = new Map();
export function paintLorry(ctx, x, y, s, o = {}) {
  const dpr = o.dpr || 1, S = Math.exp(Math.round(Math.log(s) / STEP) * STEP), phase = S * dpr > 1.7 && o.roll ? 1 + Math.floor((o.roll % TURN) / TURN * 8) % 8 : 0, key = [o.side, o.dir, o.halo, o.ring, o.patch, S.toFixed(3), dpr.toFixed(3), phase].join('|');
  let p = kept.get(key);
  if (!p) {
    if (kept.size > 240) { for (const q of kept.values()) q.width = q.height = 1; kept.clear(); }
    p = makeCanvas(Math.ceil(((LORRY_W + 2) * S + 10) * dpr), Math.ceil(((LORRY_H + 2) * S + 10) * dpr)); const g = p.getContext('2d'); g.scale(dpr, dpr); drawLorry(g, p.width / dpr / 2, p.height / dpr / 2, S, { ...o, dpr, roll: phase ? (phase - 0.5) / 8 * TURN : 0 }); kept.set(key, p);
  }
  const k = s / S / dpr; ctx.drawImage(p, x - p.width * k / 2, y - p.height * k / 2, p.width * k, p.height * k);
}

// Dust behind the wheels while it drives. k: 0 stands still, 1 drives. t: seconds, for the drift; standing still it hangs there and thins out.
export function drawDust(ctx, x, y, s, dir, t, k) {
  if (!(k > 0.02)) return; ctx.save(); const base = ctx.globalAlpha, puffs = [];
  for (let i = 0; i < 6; i++) { const age = (t * 0.55 + i / 6) % 1, seed = Math.floor(t * 0.55 + i / 6) * 6 + i; const wild = Math.sin(seed * 12.9), wide = Math.cos(seed * 7.3); puffs.push([age, x - dir * (11.6 + age * (12 + 4 * wide)) * s, y + (6 - age * (3.6 - 2 * wide) + wild * 1.1) * s, (1.3 + (3 + wild) * age) * s, base * k * (1 - age) * Math.min(1, age * 8)]); }
  puffs.sort((a, b) => b[0] - a[0]);                                                                                  // the oldest at the back
  for (const [, px, py, r, a] of puffs) { ctx.globalAlpha = a * 0.5; ctx.fillStyle = '#7d6640'; ctx.beginPath(); ctx.arc(px, py + r * 0.22, r, 0, TAU); ctx.fill(); ctx.globalAlpha = a * 0.85; ctx.fillStyle = '#dfcfa6'; ctx.beginPath(); ctx.arc(px, py, r * 0.86, 0, TAU); ctx.fill(); }   // lit from above, so that it shows on paper, on sand and on grass
  ctx.restore();
}

const GREY = { blue: { body: '#93a0a3', dark: '#5d6a6e' }, red: { body: '#97876b', dark: '#5f5038' } };
const WINGS = [[2.6, -1.4], [2.3, -12.6], [1.5, -13], [-0.6, -13], [-1, -12.6], [-1.6, -1.4]], TAIL = [[-7.6, -0.7], [-8.2, -4.7], [-9.8, -4.7], [-9.9, -0.5]];
const both = (ctx, pts) => { ctx.beginPath(); for (const k of [1, -1]) { pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y * k) : ctx.moveTo(x, y * k))); ctx.closePath(); } };
const hull = ctx => { ctx.beginPath(); ctx.moveTo(-10.4, 0); ctx.lineTo(-9.8, -0.6); ctx.lineTo(-5, -1.7); ctx.lineTo(6.6, -1.7); ctx.quadraticCurveTo(9.8, -1.5, 9.8, 0); ctx.quadraticCurveTo(9.8, 1.5, 6.6, 1.7); ctx.lineTo(-5, 1.7); ctx.lineTo(-9.8, 0.6); ctx.closePath(); };
const ENGINES = [4.3, 8.3];
// From above, nose along `angle`: straight high wings with four propellers, a fat body, a broad tail. 26 units from tip to tip. patch: the colour of whose troops are in it.
export function drawPlane(ctx, x, y, s, angle, { side = 'blue', halo = null, ring = null, patch = '#4d8fd6', t = 0, dpr = 1 } = {}) {
  const c = GREY[side] || GREY.blue, line = clamp(0.62 + 0.3 * s, 0.9, 2) / s, near = s * dpr > 1.7, all = draw => { hull(ctx); draw(); both(ctx, WINGS); draw(); both(ctx, TAIL); draw(); }, ink = (w = 1) => { ctx.strokeStyle = DARK; ctx.lineWidth = line * w; ctx.stroke(); };
  ctx.save(); ctx.lineJoin = 'round'; const place = (dx, dy) => { ctx.translate(x + dx, y + dy); ctx.rotate(angle); ctx.scale(s, s); };
  ctx.save(); place(3.2 * s, 5 * s); ctx.fillStyle = 'rgba(24,26,20,0.16)'; all(() => ctx.fill()); ctx.restore(); place(0, 0);                       // its shadow falls well beside it: it flies
  if (ring) { ctx.strokeStyle = DARK; ctx.lineWidth = 7.4 / s; all(() => ctx.stroke()); ctx.strokeStyle = ring; ctx.lineWidth = 5.4 / s; all(() => ctx.stroke()); } if (halo) { ctx.strokeStyle = halo; ctx.lineWidth = (ring ? 2.4 : 3.2) / s; all(() => ctx.stroke()); }
  both(ctx, TAIL); ctx.fillStyle = c.body; ctx.fill(); ink(); both(ctx, WINGS); ctx.fill(); ink(); ctx.fillStyle = patch; both(ctx, [[2.35, -10.2], [2.3, -12.2], [-0.95, -12.2], [-1.05, -10.2]]); ctx.fill();   // the tips in its colour
  for (const e of ENGINES) for (const k of [e, -e]) { ctx.fillStyle = c.dark; ctx.beginPath(); ctx.roundRect(0.4, k - 0.75, 4.2, 1.5, 0.6); ctx.fill(); ink(0.6); }
  ctx.fillStyle = 'rgba(244,241,228,0.75)'; ctx.strokeStyle = DARK; ctx.lineWidth = 0.3; for (const [i, e] of ENGINES.entries()) for (const k of [e, -e]) { ctx.beginPath(); ctx.ellipse(5, k, 0.45, 1.75, 0, 0, TAU); ctx.fill(); if (near) { const r = 1.7 * Math.cos(t * 23 + i + k); ctx.beginPath(); ctx.moveTo(5, k - r); ctx.lineTo(5, k + r); ctx.stroke(); } }
  hull(ctx); ctx.fillStyle = tone(c.body, 1.18); ctx.fill(); ink(); ctx.fillStyle = patch; ctx.fillRect(-5.2, -1.6, 1.9, 3.2); ctx.fillStyle = '#26313a'; ctx.beginPath(); ctx.ellipse(8, 0, 0.75, 1.15, 0, 0, TAU); ctx.fill(); ctx.strokeStyle = c.dark; ctx.lineWidth = 0.7; strokes(ctx, [[-6.4, 0, -10.2, 0]]);
  if (near) { ctx.fillStyle = side === 'red' ? '#d3412c' : WHITE; if (side === 'red') { ctx.beginPath(); ctx.rect(-0.7, 5.4, 2, 2); ctx.fill(); } else for (const k of [6.3, -6.3]) { star(ctx, 0, k, 1.15); ctx.fill(); } }
  ctx.restore();
}
const SHIP = [[-14.6, 0.6], [9.4, 0.6], [10.2, -0.9], [15.4, -1.7], [12.4, 5.6], [-13.4, 5.6]], TOWER = [[-13, 0.6], [-13, -3.6], [-11.8, -3.6], [-11.8, -6.4], [-5.6, -6.4], [-5.2, -3.6], [-4.2, -3.6], [-4.2, 0.6]];
// From the side, bow to the right or with dir -1 to the left, the water at y = 5.6: a grey landing ship with its bridge aft and lorries under canvas on deck. 30 x 17 units.
export function drawShip(ctx, x, y, s, { dir = 1, side = 'blue', halo = null, ring = null, patch = '#4d8fd6', t = 0, dpr = 1, tied = false } = {}) {
  const c = GREY[side] || GREY.blue, line = clamp(0.62 + 0.3 * s, 0.9, 2) / s, near = s * dpr > 1.7, ink = (w = 1) => { ctx.strokeStyle = DARK; ctx.lineWidth = line * w; ctx.stroke(); }, edge = () => { path(ctx, [[-14.8, 0.4], [-13.2, 0.4], [-13.2, -3.8], [-12, -3.8], [-12, -6.6], [-9.6, -6.6], [-9.2, -10], [-7.6, -10], [-5.4, -6.6], [-4, -3.8], [9.2, -3.2], [9.8, -0.9], [15.6, -1.9], [12.5, 5.8], [-13.6, 5.8]]); ctx.stroke(); };
  ctx.save(); ctx.translate(x, y); ctx.scale(dir < 0 ? -s : s, s); ctx.lineJoin = 'round';
  if (ring) { ctx.strokeStyle = DARK; ctx.lineWidth = 7.4 / s; edge(); ctx.strokeStyle = ring; ctx.lineWidth = 5.4 / s; edge(); } if (halo) { ctx.strokeStyle = halo; ctx.lineWidth = (ring ? 2.4 : 3.2) / s; edge(); }
  ctx.strokeStyle = DARK; ctx.lineWidth = Math.max(0.6, line); strokes(ctx, [[-8.6, -6.4, -8.6, -9.6], [-10.2, -9.7, -7, -9.7], [-8.6, -8.6, -6.4, -6.4]]);   // the mast with its radar
  for (const k of [-2.9, 1.4, 5.7]) { ctx.fillStyle = (LORRY_PAINT[side] || LORRY_PAINT.blue).cloth; ctx.beginPath(); ctx.roundRect(k, -2.9, 3.5, 3.6, 0.8); ctx.fill(); ink(0.8); if (near) { ctx.strokeStyle = 'rgba(240,236,214,0.35)'; ctx.lineWidth = 0.35; strokes(ctx, [[k + 1.2, -2.6, k + 1.2, 0.4], [k + 2.4, -2.6, k + 2.4, 0.4]]); } }
  ctx.fillStyle = tone(c.body, 1.3); path(ctx, TOWER); ctx.fill(); ink(); ctx.fillStyle = patch; ctx.fillRect(-12.9, -3.4, 8.6, 1.5); ctx.fillStyle = '#26313a'; ctx.fillRect(-10.9, -5.7, 5, 1.2);                                     // a band in the colour of whose troops they are, and the bridge
  path(ctx, SHIP); ctx.fillStyle = c.body; ctx.fill(); ctx.save(); ctx.clip(); ctx.fillStyle = c.dark; ctx.fillRect(-15, 3.9, 31, 2); ctx.restore(); path(ctx, SHIP); ink();
  if (side === 'red') { ctx.fillStyle = '#d3412c'; ctx.beginPath(); ctx.rect(8.6, 0.9, 2.4, 2.1); ctx.fill(); } else { ctx.fillStyle = WHITE; star(ctx, 10, 1.7, 1.6); ctx.fill(); }
  const w = tied ? 0 : t * 1.6; ctx.strokeStyle = WHITE; ctx.lineWidth = 0.9; ctx.beginPath(); for (let i = 0; i <= 16; i++) { const px = -14.8 + i * 1.85, py = 5.9 + Math.sin(i * 1.9 + w) * 0.45; if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); } if (!tied) { ctx.moveTo(13, 5.2); ctx.lineTo(14.7, 5.9); } ctx.stroke();
  ctx.restore();
}
