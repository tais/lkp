// Houses with the roof off: walls of plaster and brick, light that falls in through the windows, and rooms somebody lived in.
// All of it is darker and greyer than any man in it.
import { T } from '../data/tiles.js';
import { clamp, TAU } from '../core/math.js';
import { tone } from './sprites.js';

const LONG = new Set(['bed', 'sofa', 'shelf', 'bench', 'table', 'sink', 'wardrobe', 'pew', 'desk', 'machine']);
// What stands along the walls and what in the middle, by the kind of room.
const SET = {
  living: { wall: ['sofa', 'shelf', 'chest', 'chair', 'sofa', 'plant'], free: ['table'] }, bed: { wall: ['bed', 'wardrobe', 'chest', 'bed', 'chair'], free: [] }, kitchen: { wall: ['sink', 'stove', 'chest', 'sink', 'crate'], free: ['table'] },
  store: { wall: ['shelf', 'barrel', 'sacks', 'crate', 'shelf'], free: ['crate'] }, shop: { wall: ['shelf', 'shelf', 'chest', 'crate'], free: ['desk'] }, school: { wall: ['shelf', 'chest', 'desk'], free: ['desk'] },
  hall: { wall: ['crate', 'pallet', 'bench', 'barrel', 'sacks', 'machine'], free: ['pallet', 'crate', 'machine'] }, barn: { wall: ['hay', 'sacks', 'hay', 'barrel', 'crate'], free: ['hay', 'pallet'] },
};
const RUGS = ['#6b5a4a', '#5c6058', '#6f6450', '#5a5660'];

export function roomKind(t, c, big, r) {
  const b = t.map.buildings.find(q => q.id === t.map.building[c.first]), n = (b && b.name) || '', s = (b && b.style) || ''; if (/church/.test(n) || s === 'church') return 'church';
  if (/barn|farm|granary|mill/.test(n) && big || s === 'barn') return 'barn'; if (big) return /school/.test(n) ? 'school' : 'hall'; if (/school|town hall|station/.test(n)) return r < 0.7 ? 'school' : 'store'; if (/bakery|shop|store|cinema|cafe/.test(n) || s === 'shop') return r < 0.6 ? 'shop' : 'store';
  if (s === 'shed' || s === 'bunker' || c.tiles.length < 9) return r < 0.5 || s ? 'store' : 'kitchen'; return r < 0.36 ? 'living' : r < 0.68 ? 'bed' : r < 0.92 ? 'kitchen' : 'store';
}
// Puts furniture into one room, never where a door opens, and never where the ground plan has a wall.
export function furnishRoom(t, c, big, hash) {
  const { w, known } = t, area = c.tiles.length; if (area < 6) return; const set = new Set(c.tiles), used = new Set(), solid = j => known[j] === T.WALL || known[j] === T.WINDOW, near = (j, k) => [j - 1, j + 1, j - w, j + w].some(q => known[q] === k), kind = roomKind(t, c, big, hash(c.first, 41)), put = f => t.furniture.push(f), floor = t.rooms[t.room[c.first]], other = hash(c.first, 48);
  floor.style = kind === 'barn' ? 4 : kind === 'church' ? 1 : kind === 'kitchen' ? (other < 0.65 ? 3 : 1) : kind === 'living' || kind === 'bed' ? (other < 0.88 ? 0 : 1) : floor.style;
  const W = c.x1 - c.x0, H = c.y1 - c.y0;
  if (kind === 'church') { // rows of pews with a way through the middle, facing the short end
    const flat = W >= H, mid = (flat ? c.y0 + c.y1 : c.x0 + c.x1) / 2; for (const i of c.tiles) { const x = i % w, y = (i / w) | 0, a = flat ? x - c.x0 : y - c.y0, s = flat ? y + 0.5 - mid : x + 0.5 - mid; if (a < 3 || a > (flat ? W : H) - 2 || a % 2 || Math.abs(s) < 1 || solid(i - 1) || solid(i + 1) || solid(i - w) || solid(i + w) || near(i, T.DOOR) || hash(i, 43) < 0.08) continue; put({ kind: 'pew', x: x + 0.5, y: y + 0.5, rot: flat ? 0 : Math.PI / 2, seed: i, i }); } return;
  }
  // A carpet in the middle, where there is a middle. It is under everything else.
  if ((kind === 'living' || kind === 'bed') && W > 4 && H > 4 && hash(c.first, 44) < 0.8) { const rw = Math.min(W - 2.6, 3.4), rh = Math.min(H - 2.6, 2.4), x = (c.x0 + c.x1) / 2, y = (c.y0 + c.y1) / 2, i = (y | 0) * w + (x | 0); if (set.has(i) && [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([a, b]) => set.has(((y + b * rh / 2) | 0) * w + ((x + a * rw / 2) | 0)))) put({ kind: 'rug', x, y, w: rw, h: rh, rot: (hash(i, 45) - 0.5) * 0.12, seed: i, i }); }
  const S = SET[kind], want = clamp(Math.round(area / (big ? 13 : 5.5)), 1, big ? 16 : 9); let made = 0, free = 0;
  for (let k = 0; k < want * 8 && made < want; k++) {
    const i = c.tiles[(hash(c.first + k * 31, 17) * area) | 0], x = i % w, y = (i / w) | 0, side = solid(i - w) ? 1 : solid(i + w) ? 3 : solid(i - 1) ? 0 : solid(i + 1) ? 2 : -1, list = side < 0 ? S.free : S.wall; if (!list.length || (side < 0 && !big && (area < 16 || free > area / 30))) continue; // side: which way it faces, away from the wall
    const what = list[(side < 0 ? hash(c.first + k, 18) * list.length : made + hash(c.first, 19) * 2) % list.length | 0], long = LONG.has(what), dx = side === 1 || side === 3 ? 1 : 0, j = i + (long ? (dx ? 1 : w) : 0); if (used.has(i) || used.has(j) || !set.has(j) || near(i, T.DOOR) || near(j, T.DOOR)) continue;
    if (what === 'hay' || (kind === 'barn' && side >= 0 && hash(i, 49) < 0.5)) put({ kind: 'straw', x: x + 0.5, y: y + 0.5, rot: 0, seed: i, i }); if (side < 0 && ++free) for (const q of [1, w, -1, -w]) used.add(i + q); used.add(i); used.add(j); made++; put({ kind: what, x: x + 0.5 + (long && dx ? 0.5 : 0), y: y + 0.5 + (long && !dx ? 0.5 : 0), rot: side < 0 ? (dx ? 0 : Math.PI / 2) : side * Math.PI / 2, seed: i, i });
  }
  for (let k = 0; k < area / 14; k++) { const i = c.tiles[(hash(c.first + k * 17, 46) * area) | 0]; if (!used.has(i)) put({ kind: 'litter', x: i % w + 0.5, y: ((i / w) | 0) + 0.5, rot: hash(i, 47) * TAU, seed: i, i }); }
}

export function drawPiece(t, g, f, hash, ppm) {
  if (ppm < 4 && f.kind === 'litter') return;
  const q = t.shadeAt(f.x, f.y) * 0.9, v = hash(f.seed, 22), r = (x, y, w, h, c, rad = 0.05) => { g.fillStyle = tone(c, q); g.beginPath(); g.roundRect(x, y, w, h, rad); g.fill(); }, o = (x, y, a, c) => { g.fillStyle = tone(c, q); g.beginPath(); g.arc(x, y, a, 0, TAU); g.fill(); };
  const line = (c, w, ...p) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); for (let i = 0; i < p.length; i += 4) { g.moveTo(p[i], p[i + 1]); g.lineTo(p[i + 2], p[i + 3]); } g.stroke(); };
  const loose = f.kind === 'crate' || f.kind === 'pallet' || f.kind === 'machine', rot = loose ? (v - 0.5) * 0.3 : f.rot, L = t.light, lx = (L.x * Math.cos(rot) + L.y * Math.sin(rot)) * 0.11, ly = (L.y * Math.cos(rot) - L.x * Math.sin(rot)) * 0.11;
  g.save(); g.translate(f.x, f.y); g.rotate(rot); if (ppm < 4 && f.kind !== 'rug') { const l = LONG.has(f.kind) ? 0.92 : 0.42; r(-0.46, -l, 0.8, 2 * l, f.kind === 'bed' ? '#7f7564' : '#625440', 0.01); g.restore(); return; } // for the first rough picture
  // A dark foot all round, the shadow away from the sun, then the thing with a lit edge.
  const block = (x, y, w, h, c, rad = 0.05, tall = 1) => { g.fillStyle = 'rgba(16,13,9,0.34)'; g.beginPath(); g.roundRect(x - 0.03 + lx * tall, y - 0.03 + ly * tall, w + 0.06, h + 0.06, rad); g.fill(); r(x, y, w, h, tone6(c, 0.62), rad); r(x + 0.03 - lx * 0.2, y + 0.03 - ly * 0.2, w - 0.06, h - 0.06, c, rad); };
  // Local frame: the wall is on the left (x = -0.5), the long side runs along y.
  switch (f.kind) {
    case 'rug': { const c = RUGS[(v * 4) | 0], W = f.w, H = f.h; g.globalAlpha = 0.8; r(-W / 2, -H / 2, W, H, tone6(c, 0.72), 0.03); r(-W / 2 + 0.1, -H / 2 + 0.1, W - 0.2, H - 0.2, tone6(c, 1.12), 0.02); r(-W / 2 + 0.2, -H / 2 + 0.2, W - 0.4, H - 0.4, c, 0.02); g.fillStyle = tone(tone6(c, 1.25), q, 0.5); for (let k = 0; k < 3; k++) { const x = (k - 1) * W * 0.27, s = Math.min(W * 0.1, H * 0.2); g.beginPath(); g.moveTo(x - s, 0); g.lineTo(x, -s); g.lineTo(x + s, 0); g.lineTo(x, s); g.closePath(); g.fill(); } break; }
    case 'bed': block(-0.46, -0.96, 0.94, 1.92, '#6a5440'); r(-0.4, -0.88, 0.82, 1.78, '#9c9686'); r(-0.42, -0.34, 0.87, 1.24, v < 0.35 ? '#5f6d72' : v < 0.7 ? '#75584a' : '#6b6d54', 0.08); r(-0.42, -0.42, 0.87, 0.2, '#aaa391', 0.06); r(-0.3, -0.83, 0.6, 0.33, '#b1ab9a', 0.12); line('rgba(20,16,12,0.22)', 0.035, -0.3, 0, 0.1, 0.24, -0.1, 0.4, 0.34, 0.52, -0.32, 0.6, 0, 0.8); break;
    case 'sofa': block(-0.47, -0.92, 0.84, 1.84, '#4f4c44', 0.12); for (const y of [-0.74, 0.02]) r(-0.22, y, 0.54, 0.72, v < 0.5 ? '#6c6656' : '#5b6462', 0.1); r(-0.24, -0.72, 0.2, 0.34, '#80694e', 0.07); break;
    case 'chair': block(-0.4, -0.4, 0.78, 0.8, '#5d5344', 0.14); r(-0.2, -0.24, 0.52, 0.48, '#746a58', 0.1); break;
    case 'shelf': block(-0.49, -0.94, 0.4, 1.88, '#5e4833'); for (let k = 0; k < 9; k++) if (hash(f.seed, k + 60) < 0.85) r(-0.44, -0.87 + k * 0.195, 0.2 + hash(f.seed, k + 70) * 0.1, 0.15, ['#7a5242', '#52606a', '#8d7f5e', '#5d6549', '#6b6258'][(hash(f.seed, k) * 5) | 0], 0.02); break;
    case 'wardrobe': block(-0.49, -0.92, 0.6, 1.84, '#665039', 0.03, 1.6); line('rgba(20,14,8,0.5)', 0.035, -0.46, 0, 0.08, 0); r(0.02, -0.16, 0.05, 0.1, '#8f8468'); r(0.02, 0.06, 0.05, 0.1, '#8f8468'); break;
    case 'chest': block(-0.49, -0.46, 0.5, 0.92, '#6f5840'); o(-0.26, -0.18, 0.1, '#8a8470'); r(-0.36, 0.08, 0.22, 0.26, '#7f7a68', 0.02); break;
    case 'plant': block(-0.36, -0.3, 0.44, 0.44, '#7a5a44', 0.2); for (let k = 0; k < 7; k++) { const a = k / 7 * TAU + v; o(-0.14 + Math.cos(a) * 0.2, -0.08 + Math.sin(a) * 0.2, 0.13, k & 1 ? '#4e5f38' : '#5e7044'); } break;
    case 'sink': block(-0.49, -0.95, 0.62, 1.9, '#7d7768', 0.02); r(-0.4, -0.7, 0.42, 0.6, '#5a5f60', 0.08); r(-0.35, -0.65, 0.32, 0.5, '#3f4546', 0.08); line('rgba(150,154,150,0.8)', 0.05, -0.44, -0.4, -0.24, -0.4); o(-0.22, 0.3, 0.13, '#8c8878'); o(-0.22, 0.3, 0.08, '#6a675b'); r(-0.4, 0.55, 0.3, 0.22, '#8d6f4c', 0.02); break;
    case 'stove': block(-0.48, -0.42, 0.74, 0.84, '#4c4d4b', 0.05, 1.3); for (const [a, b] of [[-0.28, -0.2], [0.05, -0.2], [-0.28, 0.18], [0.05, 0.18]]) { o(a, b, 0.13, '#2a2a29'); o(a, b, 0.07, '#5a4036'); } break;
    case 'table': for (const [a, b, z] of [[-0.62, -0.38, 0], [-0.64, 0.42, 0.1], [0.64, -0.42, 0], [0.7, 0.36, 0.3]]) { g.save(); g.translate(a, b); g.rotate(z * (v < 0.5 ? 1 : -2)); block(-0.19, -0.19, 0.38, 0.38, '#604c33', 0.06, 0.5); r(a < 0 ? -0.19 : 0.12, -0.19, 0.07, 0.38, '#4d3b27'); g.restore(); } block(-0.46, -0.82, 0.92, 1.64, '#7a5d3e', 0.05, 1.2); line('rgba(38,26,14,0.28)', 0.025, -0.16, -0.78, -0.16, 0.78, 0.15, -0.78, 0.15, 0.78); o(-0.2, -0.4, 0.14, '#98927f'); o(-0.2, -0.4, 0.09, '#7e7969'); o(0.18, 0.3, 0.14, '#98927f'); o(0.2, -0.1, 0.05, '#4c5a44'); r(-0.3, 0.25, 0.22, 0.3, '#a09984', 0.01); break;
    case 'desk': block(-0.4, -0.75, 0.62, 1.5, '#76603f'); r(-0.3, -0.5, 0.26, 0.34, '#a09984', 0.01); r(-0.2, 0.1, 0.28, 0.2, '#575f60', 0.02); block(0.34, -0.2, 0.36, 0.4, '#574833', 0.06, 0.5); break;
    case 'pew': block(-0.24, -0.5, 0.44, 1, '#5d472f', 0.01); r(-0.24, -0.5, 0.1, 1, '#7a6142', 0.01); break;
    case 'bench': block(-0.48, -0.97, 0.72, 1.94, '#66614f', 0.02, 1.2); r(-0.4, -0.7, 0.34, 0.42, '#434846'); r(-0.32, 0.1, 0.3, 0.12, '#7d7048'); r(-0.36, 0.42, 0.12, 0.4, '#77726a', 0.02); o(0.02, 0.62, 0.1, '#4c4a42'); break;
    case 'machine': block(-0.7, -0.85, 1.4, 1.7, '#58645f', 0.04, 1.8); r(-0.5, -0.6, 0.6, 0.7, '#3f4744', 0.05); o(0.35, 0.4, 0.22, '#33372f'); o(0.35, 0.4, 0.12, '#74715f'); r(-0.55, 0.35, 0.5, 0.25, '#8a7a4a', 0.02); break;
    case 'barrel': for (const [a, b, c] of v < 0.6 ? [[-0.18, -0.2, '#4f5f66'], [-0.14, 0.36, '#6b4a38']] : [[-0.16, 0, '#5c6148']]) { g.fillStyle = 'rgba(16,13,9,0.34)'; g.beginPath(); g.arc(a + lx, b + ly, 0.31, 0, TAU); g.fill(); o(a, b, 0.29, tone6(c, 0.6)); o(a - lx * 0.2, b - ly * 0.2, 0.25, c); o(a, b, 0.17, tone6(c, 0.84)); } break;
    case 'sacks': for (let k = 0; k < 4; k++) { g.save(); g.translate(-0.2 + (k & 1) * 0.4, -0.3 + (k >> 1) * 0.42 + (k & 1) * 0.12); g.rotate(hash(f.seed, k + 80) - 0.5); block(-0.24, -0.17, 0.48, 0.34, k % 3 ? '#80735a' : '#746a55', 0.14, 0.7); g.restore(); } break;
    case 'hay': block(-0.47, -0.45, 0.94, 0.9, '#8d7a48', 0.05, 1.4); for (let k = 0; k < 9; k++) { const y = -0.38 + k * 0.09; line(k & 1 ? 'rgba(60,48,22,0.35)' : 'rgba(178,158,102,0.3)', 0.03, -0.42 + hash(f.seed, k) * 0.2, y, 0.42 - hash(f.seed, k + 9) * 0.2, y + 0.03); } line('rgba(50,38,20,0.6)', 0.03, -0.2, -0.43, -0.2, 0.43, 0.2, -0.43, 0.2, 0.43); break;
    case 'straw': for (let c = 0; c < 3; c++) { g.strokeStyle = tone(['#cbb67c', '#a48e58', '#dcc992'][c], q, 0.85); g.lineWidth = 0.045; g.beginPath(); for (let k = c; k < 27; k += 3) { const a = hash(f.seed, k + 90) * TAU, d = 0.35 + hash(f.seed, k + 120) * 0.75, u = Math.cos(a) * d, w = Math.sin(a) * d, b = hash(f.seed, k + 150) * TAU; g.moveTo(u, w); g.lineTo(u + Math.cos(b) * 0.2, w + Math.sin(b) * 0.2); } g.stroke(); } break;
    case 'pallet': g.fillStyle = 'rgba(16,13,9,0.34)'; g.fillRect(-0.52 + lx * 0.6, -0.47 + ly * 0.6, 1.04, 0.95); for (let k = 0; k < 5; k++) r(-0.5, -0.45 + k * 0.19, 1, 0.13, k % 2 ? '#7f6846' : '#8a724d', 0.01); if (v > 0.55) block(-0.36, -0.34, 0.6, 0.56, '#6d6650', 0.03, 1.2); break;
    case 'litter': for (let k = 0; k < 4; k++) { g.save(); g.translate(hash(f.seed, k + 50) - 0.5, hash(f.seed, k + 55) - 0.5); g.rotate(hash(f.seed, k + 58) * TAU); if (hash(f.seed, k + 65) < 0.6) r(-0.09, -0.12, 0.17, 0.23, k & 1 ? '#96907e' : '#857d6a', 0.01); else r(-0.03, -0.1, 0.07, 0.2, '#4c5148', 0.03); g.restore(); } break;
    default: { const s = 0.62 + v * 0.26; block(-s / 2, -s / 2, s, s, v < 0.4 ? '#7a633f' : v < 0.7 ? '#5d6446' : '#6d6858', 0.02, 1.3); for (let k = 1; k < 4; k++) line('rgba(26,20,12,0.32)', 0.025, -s / 2 + 0.05, -s / 2 + k * s / 4, s / 2 - 0.05, -s / 2 + k * s / 4); line('rgba(26,20,12,0.4)', 0.05, -s / 2 + 0.06, -s / 2 + 0.06, s / 2 - 0.06, s / 2 - 0.06); }
  }
  g.restore();
}
const six = new Map();
function tone6(c, f) { const k = c + f; let s = six.get(k); if (!s) six.set(k, s = '#' + [1, 3, 5].map(i => clamp(Math.round(parseInt(c.slice(i, i + 2), 16) * f), 0, 255).toString(16).padStart(2, '0')).join('')); return s; }

const WALLISH = new Set([T.WALL, T.WINDOW, T.DOOR, T.BREACH]), HALF = 0.35;
// No two stones quite the same: from 0, a dark one, over nothing in the middle to 1, a pale one.
const WORN = Array.from({ length: 13 }, (_, i) => (i < 6 ? `rgba(28,20,12,${((6 - i) * 0.05).toFixed(2)})` : `rgba(255,243,218,${((i - 6) * 0.036).toFixed(3)})`)), worn = () => { // all stones of one shade go down in one stroke
  const list = WORN.map(() => []); return { add: (h, ...q) => { const i = Math.round(h * 12); if (i !== 6) list[i].push(q); }, lay: g => list.forEach((l, i) => { if (!l.length) return; g.fillStyle = WORN[i]; g.beginPath(); for (const q of l) g.rect(...q); g.fill(); }) };
};
export function drawHouseWalls(t, g, each, at, ppm, hash) {
  const { light: L, map, w } = t, fine = ppm > 12, joins = (x, y) => WALLISH.has(at(x, y)), solid = (x, y) => at(x, y) === T.WALL, inside = (x, y) => at(x, y) === T.FLOOR || (x >= 0 && y >= 0 && x < w && y < t.h && t.inside[y * w + x] > 0 && !joins(x, y)), by = new Map(), sun = L.night > 0.6 ? '150,176,214' : '255,222,160', beam = Math.min(2.1, 1.35 * L.len);
  each(T.WINDOW, (x, y) => { // the light it lets in lies on the floor behind it
    const hz = joins(x + 1, y) || joins(x - 1, y), dx = hz ? 0 : Math.sign(L.x), dy = hz ? 1 : 0; if ((!hz && Math.abs(L.x) < 0.2) || !inside(x + dx, y + dy)) return; let l = beam / Math.max(0.4, hz ? L.y : Math.abs(L.x)) * 0.7; if (!inside(x + dx * 2, y + dy * 2)) l = Math.min(l, 1.05); l = Math.min(l, 2.1);
    const sx = hz ? L.x / L.y * l : dx * l, sy = hz ? l : L.y / Math.abs(L.x) * l; if (!inside(Math.floor(x + 0.5 + dx * 0.5 + sx), Math.floor(y + 0.5 + dy * 0.5 + sy))) return; const X = x + 0.5 + dx * HALF, Y = y + 0.5 + dy * HALF, e = 0.44, q = g.createLinearGradient(X, Y, X + sx, Y + sy); q.addColorStop(0, `rgba(${sun},0.3)`); q.addColorStop(0.7, `rgba(${sun},0.17)`); q.addColorStop(1, `rgba(${sun},0)`); g.fillStyle = q;
    for (const [a, b] of [[-e, -0.05], [0.05, e]]) { g.beginPath(); if (hz) { g.moveTo(X + a, Y); g.lineTo(X + b, Y); g.lineTo(X + b + sx, Y + sy); g.lineTo(X + a + sx, Y + sy); } else { g.moveTo(X, Y + a); g.lineTo(X, Y + b); g.lineTo(X + sx, Y + b + sy); g.lineTo(X + sx, Y + a + sy); } g.closePath(); g.fill(); }
  });
  const list = []; each(T.WALL, (x, y, i) => { const b = map.building[i], c = b >= 0 ? t.wallColor(b) : t.pal.stone; let o = by.get(c); if (!o) by.set(c, o = { rects: [], tiles: [] }); o.tiles.push([x, y, i]); list.push([x, y, i]);
    o.rects.push(x + 0.5 - HALF, y + 0.5 - HALF, 2 * HALF, 2 * HALF); for (const [a, d] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) if (joins(x + a, y + d)) { const s = solid(x + a, y + d); if (s && a + d < 0) continue; const l = s ? 1 : 0.52 - HALF, x0 = a < 0 ? x : x + 0.5 - HALF, y0 = d < 0 ? y : y + 0.5 - HALF; if (a) o.rects.push(x0, y0, l + 2 * HALF - (s ? 0 : a < 0 ? 0.02 : 0), 2 * HALF); else o.rects.push(x0, y0, 2 * HALF, l + 2 * HALF - (s ? 0 : d < 0 ? 0.02 : 0)); } });
  each(T.WINDOW, (x, y) => { // the wall drops to a sill with a pane in it
    const hz = joins(x + 1, y) || joins(x - 1, y), r = (o, s, c) => { g.fillStyle = c; if (hz) g.fillRect(x - 0.02, y + 0.5 - s + o, 1.04, s * 2); else g.fillRect(x + 0.5 - s + o, y - 0.02, s * 2, 1.04); };
    r(0, 0.36, '#4a443a'); r(0, 0.32, '#aaa292'); r(0.14, 0.12, '#857e6f'); r(0, 0.1, '#e0dac9'); r(0, 0.06, '#33434a'); r(-0.02, 0.03, '#9fb6bc'); g.fillStyle = '#d3ccbb'; if (hz) g.fillRect(x + 0.46, y + 0.38, 0.08, 0.24); else g.fillRect(x + 0.38, y + 0.46, 0.24, 0.08);
  });
  each(T.DOOR, (x, y, i) => {
    const hz = joins(x + 1, y) || joins(x - 1, y), a = (hash(i, 3) < 0.5 ? 1 : -1) * (1 + hash(i, 4) * 0.5), box = (c, p, q, l, d) => { g.fillStyle = c; g.fillRect(p, q, l, d); }; box('#6d6250', hz ? x : x + 0.16, hz ? y + 0.16 : y, hz ? 1 : 0.68, hz ? 0.68 : 1); box('#857862', hz ? x : x + 0.24, hz ? y + 0.24 : y, hz ? 1 : 0.52, hz ? 0.52 : 1); // the worn step
    g.save(); g.translate(x + (hz ? 0.06 : 0.5), y + (hz ? 0.5 : 0.06)); g.rotate((hz ? 0 : Math.PI / 2) + a); box('rgba(16,12,8,0.4)', L.x * 0.08, L.y * 0.08, 0.88, 0.12); box('#46321f', 0, -0.06, 0.9, 0.12); box('#83623f', 0.02, -0.04, 0.86, 0.06); box('#b3a06a', 0.76, -0.07, 0.07, 0.05); g.restore();
  });
  for (const [c, { rects, tiles }] of by) {
    const brick = parseInt(c.slice(1, 3), 16) > parseInt(c.slice(5, 7), 16) * 1.5, core = brick ? c : '#' + [1, 3, 5].map((k, i) => ((parseInt(c.slice(k, k + 2), 16) + [183, 170, 146][i]) >> 1).toString(16).padStart(2, '0')).join(''), fill = (s, dx, dy, k) => { g.fillStyle = s; g.beginPath(); for (let i = 0; i < rects.length; i += 4) g.rect(rects[i] - k + dx, rects[i + 1] - k + dy, rects[i + 2] + 2 * k, rects[i + 3] + 2 * k); g.fill(); };
    fill('rgba(18,16,12,0.46)', L.x * 0.24, L.y * 0.24, 0.02); fill(tone(c, 0.46), 0, 0, 0.03); fill(tone(c, 1.2), -L.x * 0.015, -L.y * 0.015, 0); fill(tone(c, 0.76), L.x * 0.03, L.y * 0.03, -0.04); fill(tone(core, 0.9), 0, 0, -0.08);
    // The top of the wall: two rows of stones or bricks, no two quite the same, with plaster on the side of the room.
    const top = worn(), deep = brick ? 0.95 : 0.6; if (ppm > 4) for (const [x, y, i] of tiles) {
      const flat = joins(x + 1, y) || joins(x - 1, y), up = joins(x, y + 1) || joins(x, y - 1), n = fine ? 8 : 3, along = flat && (!up || hash(i, 33) < 0.5);
      for (let k = 0; k < n; k++) { const h = hash(i, k + 34), z = fine ? k >> 1 : k, u = z / (fine ? 4 : 3) + (fine && k & 1 ? 0.12 : 0), d = fine ? (k & 1 ? 0.02 : -0.25) : -0.24, l = fine ? 0.225 : 0.31, s = fine ? 0.23 : 0.48; if ((u < 0.15 && !joins(along ? x - 1 : x, along ? y : y - 1)) || (u + l > 0.86 && !joins(along ? x + 1 : x, along ? y : y + 1))) continue; if (along) top.add(0.5 + (h - 0.5) * deep, x + u, y + 0.5 + d, l, s); else if (up) top.add(0.5 + (h - 0.5) * deep, x + 0.5 + d, y + u, s, l); }
    }
    top.lay(g);
    g.fillStyle = tone('#d2cab6', 1); g.beginPath(); for (const [x, y] of tiles) for (const [a, d] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (inside(x + a, y + d)) { if (a) g.rect(x + 0.5 + (a > 0 ? HALF - 0.09 : -HALF), y + (joins(x, y - 1) ? -0.02 : 0.5 - HALF), 0.09, joins(x, y - 1) && joins(x, y + 1) ? 1.04 : 0.5 + HALF); else g.rect(x + (joins(x - 1, y) ? -0.02 : 0.5 - HALF), y + 0.5 + (d > 0 ? HALF - 0.09 : -HALF), joins(x - 1, y) && joins(x + 1, y) ? 1.04 : 0.5 + HALF, 0.09); } g.fill();
  }
}
// Moss, pale and dark stones, and here and there a gap, laid over the plain coats of a low wall.
export function ageStones(t, g, tiles, square, hash) {
  const { stones, light: L, known } = t, wet = t.biome !== 'arid', low = i => known[i] === T.LOWWALL || known[i] === T.WALL, top = worn(), moss = [], gaps = [];
  for (const [x, y, i] of tiles) {
    const p = stones.get(i) || [x + 0.5, y + 0.5, 0], straight = square(i), flat = low(i - 1) || low(i + 1), a = straight ? (flat ? 0 : Math.PI / 2) : p[2], c = Math.cos(a), s = Math.sin(a);
    if (straight) for (let k = 0; k < 3; k++) { if (flat) top.add(hash(i, k + 110), p[0] - 0.5 + k / 3, p[1] - 0.15, 0.31, 0.3); else top.add(hash(i, k + 110), p[0] - 0.15, p[1] - 0.5 + k / 3, 0.3, 0.31); }
    if (straight && hash(i, 120) < 0.045) gaps.push([p[0] - (flat ? 0.18 : 0.2), p[1] - (flat ? 0.2 : 0.18), flat ? 0.3 : 0.4, flat ? 0.4 : 0.3]);
    if (wet && hash(i, 121) < 0.34) for (let k = 0; k < 3; k++) { const u = (hash(i, k + 122) - 0.5) * 0.9, v = (hash(i, k + 126) - 0.3) * 0.24 * (L.y * c - L.x * s >= 0 ? 1 : -1); moss.push([p[0] + u * c - v * s, p[1] + u * s + v * c, 0.09 + hash(i, k + 130) * 0.1]); }
  }
  top.lay(g); g.fillStyle = 'rgba(26,22,16,0.6)'; g.beginPath(); for (const q of gaps) g.rect(...q); g.fill(); g.fillStyle = 'rgba(84,96,50,0.42)'; g.beginPath(); for (const [x, y, m] of moss) { g.moveTo(x + m, y); g.arc(x, y, m, 0, TAU); } g.fill();
}
