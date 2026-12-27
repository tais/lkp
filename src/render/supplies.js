// The supply truck at work: who is filling up, the boxes on the ground beside it, how far each team is, and how much it has left.
// Nothing here needs a canvas to load, because the sound asks the same question: is anybody filling up, and where?
import { clamp, dist, smooth, TAU } from '../core/math.js';
import { VEHICLE_SHAPE } from './sprites.js';
import { ring } from './pencil.js';

export const FILL_REACH = 20, FILL_TIME = 15;        // metres round a truck within which teams fill up, and the seconds it takes: STORES_REACH and FILL_TIME of tactical/stores.js
const PALE = '#b9d6f2', INK = '#1c1f1a', LIGHT = '#e9e6da', STAYS = 25; // STAYS: seconds the boxes lie there after the last team
export const isTruck = v => !!v && v.type === 'truck';
export const works = v => isTruck(v) && !v.gone && v.state !== 'destroyed' && v.state !== 'abandoned';
// How many teams a truck can still serve, or null for anybody else.
export const loadsOf = q => (q && q.stores && Number.isFinite(q.stores.left) ? Math.max(0, q.stores.left) : null);

// Which teams of a side are filling up right now: [{ squad, truck, share 0..1 }].
export function fillingNow(battle, side = 'blue') {
  const out = [], now = battle.time || 0; let trucks = null;
  for (const q of battle.squads || []) {
    if (q.side !== side || !(q.filling > 0) || q.active === false || now - (q.fillAt ?? now) > 1.2) continue; trucks ||= (battle.vehicles || []).filter(v => v.side === side && works(v));
    let truck = null, near = FILL_REACH + 8; for (const v of trucks) { const d = dist(v.x, v.y, q.x, q.y); if (d < near) { near = d; truck = v; } } if (truck) out.push({ squad: q, truck, share: clamp(q.filling / FILL_TIME, 0, 1) });
  }
  return out;
}

export class Supplies {
  constructor(battle) { this.battle = battle; this.stacks = new Map(); this.now = []; }
  // Once a frame. Boxes come off when the first team arrives, stay for as long as the truck stands there, and are left behind when it drives on.
  look(view) {
    const b = this.battle, time = b.time || 0; this.now = fillingNow(b); const at = new Map();
    for (const f of this.now) at.set(f.truck.id, f.truck);
    for (const v of at.values()) {
      let s = this.stacks.get(v.id); if (s && dist(s.vx, s.vy, v.x, v.y) > 6) s = null;
      if (!s) { const S = VEHICLE_SHAPE.truck, m = (view && view.motion.get(v.id)) || v, a = v.heading || 0; this.stacks.set(v.id, s = { vx: v.x, vy: v.y, x: m.x - Math.cos(a) * (S.half + 1.9), y: m.y - Math.sin(a) * (S.half + 1.9), a: a + 0.12, side: v.side, from: time }); }
      s.until = time + STAYS;
    }
    for (const [id, s] of this.stacks) if (time > s.until || time < s.from) this.stacks.delete(id);
  }
  // On the ground, under everybody: the boxes.
  ground(ctx, view) {
    if (view.symbols > 0.5) return; const time = this.battle.time || 0;
    for (const s of this.stacks.values()) if (view.onScreen(s.x, s.y)) { ctx.globalAlpha = view.base * clamp((s.until - time) / 3, 0, 1); view.bank.crates(ctx, view.X(s.x), view.Y(s.y), s.a, view.car, view.dpr, s.side, 6 - Math.max(0, STAYS - (s.until - time)) / 7); }
    ctx.globalAlpha = view.base;
  }
  // Above everybody: a thin line from the boxes to each team, and a ring that closes while it fills up.
  draw(ctx, view) {
    for (const { squad: q, truck, share } of this.now) {
      const s = this.stacks.get(truck.id) || truck, r0 = view.box(q), x = r0.x1 + 12, y = r0.y, sx = view.X(s.x), sy = view.Y(s.y), l = Math.hypot(x - sx, y - sy) || 1, r = 9, run = (view.time * 14) % 9; if (!view.onScreen(q.x, q.y, 10)) continue;
      ctx.save(); ctx.lineCap = 'round';
      if (l > r + 8) { ctx.setLineDash([2.5, 6.5]); ctx.lineDashOffset = -run; for (const [w, c, a] of [[4, INK, 0.4], [2, PALE, 0.95]]) { ctx.globalAlpha = view.base * a; ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(x - (x - sx) / l * r, y - (y - sy) / l * r); ctx.stroke(); } ctx.setLineDash([]); }
      ctx.globalAlpha = view.base * 0.8; ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.globalAlpha = view.base; ctx.strokeStyle = 'rgba(185,214,242,0.3)'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.arc(x, y, r - 2, 0, TAU); ctx.stroke();
      ctx.strokeStyle = PALE; ctx.beginPath(); ctx.arc(x, y, r - 2, -Math.PI / 2, -Math.PI / 2 + TAU * Math.max(0.02, share)); ctx.stroke();
      ctx.fillStyle = LIGHT; for (const k of [-2.6, 0, 2.6]) { ctx.fillRect(x + k - 0.8, y - 1.4, 1.6, 4.2); ctx.beginPath(); ctx.arc(x + k, y - 1.6, 0.8, 0, TAU); ctx.fill(); }   // three cartridges
      ctx.restore();
    }
  }
  // How far the chosen truck reaches, or the one under the mouse, and also as soon as a chosen team stands near enough to walk there.
  reach(ctx, view, chosen, hover) {
    const b = this.battle, s = view.xf.scale; if (s < 1.7) return;
    for (const q of b.squads || []) {
      const v = q.side === 'blue' && q.active !== false && q.vehicleId && b.vehicle(q.vehicleId); if (!works(v)) continue; const on = chosen.has(q.id) || hover === q.id;
      const near = on ? 0 : [...chosen].reduce((m, id) => { const k = b.squad(id); return k ? Math.min(m, dist(k.x, k.y, v.x, v.y)) : m; }, Infinity), a = on ? 0.9 : 0.6 * (1 - smooth(45, 70, near)); if (a < 0.03) continue;
      const m = view.motion.get(v.id) || v; ctx.save(); ctx.setLineDash([3, 7]); for (const [w, c, k] of [[3.6, INK, 0.35], [1.6, PALE, 1]]) { ctx.globalAlpha = view.base * a * k; ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ring(ctx, view.X(m.x), view.Y(m.y), FILL_REACH * s); ctx.stroke(); } ctx.restore();
    }
  }
}
