// How high a building is: one big, worn number in the middle, as if painted on the roof. When the roof is taken off to show the
// rooms, the same number lies on the floor.
import { T } from '../data/tiles.js';
const FONT = '"DIN Condensed", "Avenir Next Condensed", "Arial Narrow", sans-serif';
export const FROM = 3.2; // px per metre from which there is room for it

// known: the tiles as the player knows them. A house that has come down has no floors left to count.
export function standing(map, known, b) {
  let up = 0, n = 0; for (let x = b.x; x < b.x + b.w; x++) for (const y of [b.y, b.y + b.h - 1]) { n++; if (known[y * map.w + x] !== T.RUBBLE) up++; }
  for (let y = b.y + 1; y < b.y + b.h - 1; y++) for (const x of [b.x, b.x + b.w - 1]) { n++; if (known[y * map.w + x] !== T.RUBBLE) up++; }
  return up > n * 0.45;
}
// layer 'floor': on the ground, before anybody is drawn, so men walk over it. layer 'roof': on the roofs that are closed.
// openness: 0 (roof gone) to 1 (roof on) per building, as the terrain fades them.
export function drawFloors(ctx, xf, map, known, w, h, layer, openness) {
  const s = xf.scale; if (s < FROM) return; const base = ctx.globalAlpha; ctx.save(); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  for (const b of map.buildings) {
    const on = openness ? openness.get(b.id) ?? 1 : 1, seen = layer === 'roof' ? on : 1; if (seen < 0.02 || (layer === 'floor' && on > 0.98)) continue;
    const x = xf.ox + (b.x + b.w / 2) * s, y = xf.oy + (b.y + b.h / 2) * s; if (x < -b.w * s || y < -b.h * s || x > w + b.w * s || y > h + b.h * s || !standing(map, known, b)) continue;
    const size = Math.min(b.h * 0.78, b.w * 0.95, 13) * s; if (size < 12) continue; const n = String(b.floors || 1);
    ctx.font = `700 ${Math.round(size)}px ${FONT}`; const soft = layer === 'roof' ? 1 : 1.1;
    // Centred on the digit itself: a line of text has room above and below that differs from font to font.
    const m = ctx.measureText(n), up = m.actualBoundingBoxAscent ?? size * 0.7, down = m.actualBoundingBoxDescent ?? 0, l = m.actualBoundingBoxLeft ?? 0, r = m.actualBoundingBoxRight ?? m.width, tx = x - (r - l) / 2, ty = y + (up - down) / 2;
    // Worn paint: a dark edge first, then the light coat, both thin enough to let the roof show through.
    ctx.globalAlpha = base * seen * 0.3 * soft; ctx.fillStyle = '#14120e'; ctx.fillText(n, tx + size * 0.022, ty + size * 0.022); ctx.globalAlpha = base * seen * 0.38 * soft; ctx.fillStyle = '#fbf6e8'; ctx.fillText(n, tx, ty);
  }
  ctx.restore();
}
// The floor each of our men is on, as a small number at his shoulder: 2 is one flight up. Only close by, where men are more than dots.
export function drawUpstairs(ctx, xf, men) {
  const s = xf.scale; if (s < 7.5) return; const size = Math.round(Math.min(15, 8 + s * 0.28)), base = ctx.globalAlpha; ctx.save(); ctx.font = `700 ${size}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const { s: man, m } of men) {
    if (!man.up || man.side !== 'blue' || man.state === 'dead') continue; const x = xf.ox + m.x * s + s * 0.55 + 4, y = xf.oy + m.y * s - s * 0.55 - 3, r = size * 0.62;
    ctx.globalAlpha = base * 0.9; ctx.fillStyle = '#e6dfcc'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = base; ctx.fillStyle = '#1c1f1a'; ctx.fillText(String(man.up + 1), x, y + size * 0.06);
  }
  ctx.restore();
}
