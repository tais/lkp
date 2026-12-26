// Supply trucks on the battlefield. A truck stands still at the back, and teams that run dry go to it: whoever is within 20 metres and not under
// fire fills up in about a quarter of a minute. One truck has enough for six teams. sq.stores: { left, max } of the truck, sq.filling: seconds a team has been at it.
import { crewed, menOf } from './movement.js';
import { newWeapon, vehicleAmmo } from './combat.js';
import { placeName, updateStatus } from './morale.js';
import { dist } from '../core/math.js';
import { WEAPONS } from '../data/weapons.js';

export const STORES_REACH = 20, FILL_TIME = 15; // metres from the truck, seconds
const EVERY = 5;                                // ticks between two looks
const SHORT = 0.7;                              // of their ammunition, or of the rounds of their launcher: with more than this nobody bothers
const ready = q => q.active && !q.broken && !q.pinned;

export const loaded = (b, sq) => { const v = sq.vehicleId && !sq.dismounted ? b.vehicle(sq.vehicleId) : null; return !!sq.stores && sq.stores.left > 0 && sq.active && !!v && crewed(v) ? v : null; };
const issue = (b, sq) => { const more = (sq.roster.kits || []).includes('grenades'); return { frags: sq.def.frag + (more ? 2 : 0), smokes: sq.def.smoke + (more ? 1 : 0) }; };
const part = w => (w.mag + w.ammo) / WEAPONS[w.key].ammo;
// Does this team need anything a truck has? 0: no. More than 1: badly.
export function wants(b, sq) {
  if (!sq.active || sq.def.stores) return 0; const v = sq.vehicleId && !sq.dismounted ? b.vehicle(sq.vehicleId) : null; let low = 1;
  if (v) for (const w of v.weapons) low = Math.min(low, part(w));
  else {
    const men = menOf(b, sq), it = issue(b, sq); if (!men.length || men[0].crew) return 0; low = sq.ammo;
    for (const s of men) if (['atgm', 'rpg', 'mortar', 'gpmg', 'lmg', 'sniper'].includes(s.weapon.key)) low = Math.min(low, part(s.weapon));
    const left = men.reduce((n, s) => n + s.smokes + s.frags, 0), full = men.length * (it.smokes + it.frags); if (full && left < full * 0.3) low = Math.min(low, 0.65);
  }
  return low < SHORT ? 1 + (SHORT - low) / SHORT : 0;
}
function fill(b, sq) {
  const v = sq.vehicleId && !sq.dismounted ? b.vehicle(sq.vehicleId) : null, up = w => { const n = newWeapon(w.key, 1); w.ammo = Math.max(w.ammo, n.ammo); if (w.mag <= 0 && w.reload <= 0) w.mag = n.mag; };
  if (v) { v.weapons.forEach(up); if (sq.def.vehicle.armor.side > 15) v.smokes = 2; sq.ammo = vehicleAmmo(v); return; }
  const it = issue(b, sq); let charges = sq.def.charges || 0;
  for (const s of menOf(b, sq)) {
    up(s.weapon); if (s.shells) up(s.shells); if (s.backup) up(s.backup); s.frags = Math.max(s.frags, it.frags); s.smokes = Math.max(s.smokes, it.smokes); if (charges-- > 0) s.charges = 1;
  }
  if (sq.def.drone) sq.kit.left = 2; sq.ammo = 1;
}

export function stepStores(b, dt) {
  if (b.tick % EVERY) return; const now = b.time, trucks = b.squads.filter(q => q.stores && q.active); if (!trucks.length) return;
  for (const t of trucks) {
    const v = loaded(b, t); t.serving = 0; if (!v || Math.abs(v.speed) > 0.5 || !ready(t)) continue;
    for (const q of b.squads) {
      if (q.side !== t.side || !ready(q) || q.inContact || q.contactUntil > now || dist(q.x, q.y, v.x, v.y) > STORES_REACH || !(q.filling > 0 || wants(b, q))) continue;
      const w = q.vehicleId && !q.dismounted && b.vehicle(q.vehicleId); if (w && Math.abs(w.speed) > 0.5) continue; if (t.stores.left - t.serving <= 0) break;
      if (q.fillAt === now) continue; // another truck is at it
      t.serving++; q.filling = (q.filling || 0) + dt * EVERY; q.fillAt = now; if (q.filling < FILL_TIME) continue;
      q.filling = 0; fill(b, q); t.stores.left--; t.serving--; t.ammo = t.stores.left / t.stores.max; updateStatus(b, q); b.emit({ t: 'refill', side: q.side, squadId: q.id, truckId: t.id, x: v.x, y: v.y, left: t.stores.left });
      b.radio(q, 'refilled', ['full load again, we are ready', 'ammunition taken on, ready to go'], 'good', { every: 20, force: true });
      if (!t.stores.left) b.radio(t, 'drained', [`that was the last of it, the trucks near ${placeName(b, v.x, v.y)} are empty`], 'warn', { every: 20, force: true });
    }
  }
  for (const q of b.squads) if (q.filling && now - q.fillAt > 1) q.filling = 0; // moved off, or came under fire: all over again
}
