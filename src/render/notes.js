// World map: a few words that rise from a town where something has just happened, with a ring around it. They keep off the names of the
// towns, off the signs above those names, off each other and off the edges of the screen, because a note that is cut in half says nothing.
import { printedNames, placesOf, placeSpot } from './places.js';
import { BLUE_PENCIL, RED_PENCIL, pencilCircle, pencilText } from './pencil.js';

export const NOTE_LIFE = 4.5; // seconds
const INK = '#245a94', BAD = '#b93522', HALO = 'rgba(240,233,216,0.9)', LETTER = 7.6, clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Harbours and airfields beside their towns, as boxes on the screen.
const quays = (camera, world) => [...placesOf(world)].map(([id, place]) => { const t = world.territories.find(q => q.id === id), p = camera.toScreen(t.x, t.y), s = placeSpot(place, camera.zoom), x = p.x + s.x, y = p.y + s.y; return [x - s.w / 2, y - s.h / 2, x + s.w / 2, y + s.h / 2]; });

// list: [{ x, y (world), text, age, row (more than one at the same town), bad (red: what the enemy does to us) }]. others: what else is written or stands there, [{ x0, y0, x1, y1 }].
// world: for its harbours and airfields.
export function drawNotes(ctx, camera, list, others = [], world = null) {
  const signs = printedNames.map(([x0, y0, x1]) => [(x0 + x1) / 2 - 13, y0 - 26, (x0 + x1) / 2 + 13, y0]), taken = !list.length ? [] : [...printedNames, ...signs, ...(world ? quays(camera, world) : []), ...others.map(b => [b.x0, b.y0, b.x1, b.y1])];
  for (const n of list) {
    const p = camera.toScreen(n.x, n.y), a = clamp((NOTE_LIFE - n.age) / 1.2, 0, 1), half = n.text.length * LETTER / 2; if (p.x < -40 || p.x > camera.w + 40 || p.y < -90 || p.y > camera.h + 40) continue;
    const x = half * 2 + 20 > camera.w ? camera.w / 2 : clamp(p.x, half + 10, camera.w - half - 10), free = y => !taken.some(q => x + half > q[0] && x - half < q[2] && y + 9 > q[1] && y - 9 < q[3]);
    // The nearest free place under the town or over it. It is chosen for where the note comes to rest, so it does not jump on its way there.
    let y = p.y + 82 + n.row * 20, down = 1; for (let k = 0; k < 28; k++) { const side = k % 2 ? -1 : 1, at = p.y + side * ((side > 0 ? 82 : 58) + n.row * 20 + (k >> 1) * 12); if (at > 56 && at < camera.h - 14 && free(at)) { y = at; down = side; break; } }
    taken.push([x - half, y - 9, x + half, y + 9]); y -= down * 22 * (1 - Math.min(1, n.age / 0.5));
    const wave = (n.age * 22) % 30; pencilCircle(ctx, p.x, p.y, 16 + wave, { color: n.bad ? RED_PENCIL : BLUE_PENCIL, seed: n.text, width: 2.4, alpha: a * (1 - wave / 30) });
    pencilText(ctx, n.text, x, Math.min(y, camera.h - 14), { color: n.bad ? BAD : INK, size: 16, halo: HALO, align: 'center', rot: 0, alpha: a });
  }
}
