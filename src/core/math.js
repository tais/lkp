export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const hyp = (dx, dy) => Math.sqrt(dx * dx + dy * dy); // not Math.hypot: that one rounds differently per browser
export const dist = (ax, ay, bx, by) => hyp(bx - ax, by - ay);
export const dist2 = (ax, ay, bx, by) => (bx - ax) ** 2 + (by - ay) ** 2;
export const angleTo = (ax, ay, bx, by) => Math.atan2(by - ay, bx - ax);
export function angleDiff(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
export function turnToward(a, b, max) { const d = angleDiff(a, b); return Math.abs(d) <= max ? b : a + Math.sign(d) * max; }
export const thousands = v => String(v).replace(/^\d{4,}$/, s => s.replace(/\B(?=(\d{3})+$)/g, ',')); // 3,376 everywhere
const DIRS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
export function compass(ax, ay, bx, by) { return DIRS[((Math.round(angleTo(ax, ay, bx, by) / (Math.PI / 4)) % 8) + 8) % 8]; }
