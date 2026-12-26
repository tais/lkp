// The vehicle you have selected, from straight above, all types on one scale. Around it its armour: the thicker the line the thicker the plate.
import { UNIT_TYPES } from '../data/units.js';
import { WEAPONS } from '../data/weapons.js';
import { SpriteBank, VEHICLE_SHAPE } from '../render/sprites.js';

const LONG = 11.6, HIGH = 5.4; // metres that fit in the picture
const STOPS = [['atgm', 'guided missiles'], ['rpg', 'launcher rockets'], ['autocannon', 'autocannons'], ['hmg', 'heavy machine guns'], ['gpmg', 'machine guns']]; // the worst that usually does not get through
export const stopsWhat = mm => (STOPS.find(([k]) => WEAPONS[k].pen <= mm) || ['', 'rifles'])[1];
export const plateWidth = mm => 1 + Math.sqrt(mm) / 5;
// "Front stops launcher rockets, sides autocannons, rear autocannons."
export const armourText = type => { const a = UNIT_TYPES[type].vehicle.armor, [f, s, r] = [a.front, a.side, a.rear].map(stopsWhat); return f === s && s === r ? `Its armour stops ${f} on all sides.` : s === r ? `The front stops ${f}, sides and rear only ${s}.` : f === s ? `Front and sides stop ${f}, the rear only ${r}.` : `The front stops ${f}, the sides ${s}, the rear only ${r}.`; };

let bank = null;
export function drawHull(cv, w, h, dpr, side, type, state) {
  const ctx = cv.getContext && cv.getContext('2d'); if (!ctx) return;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const k = Math.min(w / LONG, h / HIGH), D = UNIT_TYPES[type].vehicle, S = VEHICLE_SHAPE[type] || { pivot: 0, muzzle: 0 }, tip = Math.max(D.len / 2, S.pivot + S.muzzle), x = w / 2 - (tip - D.len / 2) / 2 * k, y = h / 2;
  bank ||= new SpriteBank({ x: 0.5, y: 0.5, len: 0.25 }); bank.begin(); bank.vehicle(ctx, x, y, 0, 0, k, dpr, side, type, state);
  if (state === 'destroyed') { bank.dispose(); return; }
  const a = (D.len / 2 + 0.42) * k, b = (D.wid / 2 + 0.42) * k, gap = 0.3 * k, line = (x0, y0, x1, y1, mm) => { ctx.lineWidth = plateWidth(mm); ctx.beginPath(); ctx.moveTo(x + x0, y + y0); ctx.lineTo(x + x1, y + y1); ctx.stroke(); };
  ctx.strokeStyle = '#e6dfcc'; ctx.lineCap = 'butt';
  line(a, -b + gap, a, b - gap, D.armor.front); line(-a, -b + gap, -a, b - gap, D.armor.rear); for (const s of [-1, 1]) line(-a + gap, s * b, a - gap, s * b, D.armor.side);
  bank.dispose(); // one picture for as long as it is selected, so nothing has to stay
}
