// Field works as things with a name. On the ground they are only sandbags, ditches and concrete, and nobody notices them. So before a battle
// ours light up with a word beside them, in blue pencil. His get the same in red, one by one, as soon as somebody of ours has seen them.
import { T } from '../data/tiles.js';
import { dist, clamp, smooth } from '../core/math.js';
import { openingTiles } from './terrain.js';
import { pencilLine, pencilText, seedOf, makeCanvas, BLUE_PENCIL } from './pencil.js';

export const WORK_NAME = { sandbags: 'Sandbags', trench: 'Trench', wire: 'Wire', bunker: 'Bunker', teeth: 'Tank obstacles' };
const FRESH = 12, LOOK = 0.6, CALM = 10;            // seconds a new sighting stands out, seconds between two looks, frames without movement before a picture is kept
const RANK = { bunker: 0, trench: 1, teeth: 2, sandbags: 3, wire: 4 }; // who gets the best place for his name
const PALE = '#b9d6f2', NOTE_HALO = 'rgba(20,24,18,0.8)', RED = '#f4694f', NOTE_RED = '#ff8f78';

// Tiles of one kind that hang together, starting near (x, y). gap: metres that may be missing in between.
function grow(map, tiles, id, x, y, near, gap, used, keep = null) {
  let first = null, bd = near; for (let j = Math.floor(y - near); j <= y + near; j++) for (let i = Math.floor(x - near); i <= x + near; i++) if (map.inside(i, j) && tiles[j * map.w + i] === id && !used.has(j * map.w + i)) { const d = dist(i + 0.5, j + 0.5, x, y); if (d < bd && (!keep || keep(i + 0.5, j + 0.5))) { bd = d; first = [i, j]; } }
  if (!first) return []; const out = [first]; used.add(first[1] * map.w + first[0]);
  for (let k = 0; k < out.length; k++) for (let j = -gap; j <= gap; j++) for (let i = -gap; i <= gap; i++) {
    const a = out[k][0] + i, b = out[k][1] + j, n = b * map.w + a; if (!map.inside(a, b) || tiles[n] !== id || used.has(n) || (keep && !keep(a + 0.5, b + 0.5))) continue; used.add(n); out.push([a, b]);
  }
  return out.map(([i, j]) => [i + 0.5, j + 0.5]);
}
// A loop round a row of tiles that runs across `dir`, wide metres to either side of it.
function loopRound(pts, dir, wide) {
  const nx = Math.cos(dir), ny = Math.sin(dir), at = pts.map(([x, y]) => [-x * ny + y * nx, x * nx + y * ny]).sort((a, b) => a[0] - b[0]), s0 = at[0][0], s1 = at[at.length - 1][0], n = Math.max(1, Math.round((s1 - s0) / 4.5)), mid = [];
  for (let k = 0; k <= n; k++) { const s = s0 + (s1 - s0) * k / n, near = at.filter(p => Math.abs(p[0] - s) <= Math.max(1.6, (s1 - s0) / n * 0.6)); if (near.length) mid.push([k === 0 ? s - wide * 0.8 : k === n ? s + wide * 0.8 : s, near.reduce((v, p) => Math.min(v, p[1]), Infinity) - wide, near.reduce((v, p) => Math.max(v, p[1]), -Infinity) + wide]); }
  const world = (s, d) => [d * nx - s * ny, d * ny + s * nx]; return [...mid.map(([s, lo]) => world(s, lo)), ...mid.reverse().map(([s, , hi]) => world(s, hi))];
}
// All field works of a battlefield: [{ id, kind, name, x, y, loop: [[x, y]...], tiles: [[x, y]...], obj }]
export function findWorks(map, tiles = openingTiles(map)) {
  const W = map.works, out = []; if (!W || !W.level || !W.posts.length) return out; const used = new Set();
  const add = (kind, pts, dir, wide, obj, least) => { if (pts.length < least) return; const x = pts.reduce((n, p) => n + p[0], 0) / pts.length, y = pts.reduce((n, p) => n + p[1], 0) / pts.length, m = pts.reduce((a, b) => (dist(b[0], b[1], x, y) < dist(a[0], a[1], x, y) ? b : a)); out.push({ id: `${kind}${Math.round(m[0])}-${Math.round(m[1])}`, kind, name: WORK_NAME[kind], x: m[0], y: m[1], loop: loopRound(pts, dir, wide), tiles: pts, obj }); };
  for (const p of W.posts) if (p.kind === 'bunker') {
    const b = map.buildings.find(q => q.style === 'bunker' && p.x >= q.x - 0.5 && p.x <= q.x + q.w + 0.5 && p.y >= q.y - 0.5 && p.y <= q.y + q.h + 0.5); if (!b) continue; const k = 1; const pts = []; for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) if (!i || !j || i === b.w - 1 || j === b.h - 1) pts.push([b.x + i + 0.5, b.y + j + 0.5]);
    out.push({ id: `bunker${b.x}-${b.y}`, kind: 'bunker', name: WORK_NAME.bunker, x: b.x + b.w / 2, y: b.y + b.h / 2, loop: [[b.x - k, b.y - k], [b.x + b.w + k, b.y - k], [b.x + b.w + k, b.y + b.h + k], [b.x - k, b.y + b.h + k]], tiles: pts, obj: p.obj });
  }
  const dug = new Set();
  for (const p of W.posts) if (p.kind === 'trench') {
    const pts = grow(map, tiles, T.TRENCH, p.x, p.y, 5, 3, dug); if (!pts.length) continue; add('trench', pts, p.facing, 1.7, p.obj, 3);
    // Wire is an ordinary fence as far as the ground knows. What stands in a row a few metres in front of a trench is ours.
    const nx = Math.cos(p.facing), ny = Math.sin(p.facing), o = map.objectives.find(q => q.id === p.obj); if (!o) continue; const line = (p.x - o.x) * nx + (p.y - o.y) * ny, band = (x, y) => { const d = (x - o.x) * nx + (y - o.y) * ny - line; return d > 5.5 && d < 17.5 && Math.abs(-(x - o.x) * ny + (y - o.y) * nx) < 21; };
    for (const s of [-10, 0, 10]) { const q = grow(map, tiles, T.FENCE, o.x + nx * (line + 11.5) - ny * s, o.y + ny * (line + 11.5) + nx * s, 9, 3, used, band); add('wire', q, p.facing, 1.1, p.obj, 5); }
  }
  for (const p of W.posts) if (p.kind === 'sandbags') add('sandbags', grow(map, tiles, T.SANDBAG, p.x + Math.cos(p.facing) * 1.7, p.y + Math.sin(p.facing) * 1.7, 4, 1, used), p.facing, 1.2, p.obj, 2);
  let left = 0; for (let i = 0; i < tiles.length; i++) if (tiles[i] === T.TEETH && !used.has(i)) {
    const x = i % map.w, y = (i / map.w) | 0, pts = grow(map, tiles, T.TEETH, x + 0.5, y + 0.5, 1, 5, used), flat = pts.reduce((m, p) => Math.max(m, p[0]), 0) - pts.reduce((m, p) => Math.min(m, p[0]), Infinity) > pts.reduce((m, p) => Math.max(m, p[1]), 0) - pts.reduce((m, p) => Math.min(m, p[1]), Infinity);
    if (left++ < 12) add('teeth', pts, flat ? Math.PI / 2 : 0, 1.4, null, 5);
  }
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind]);
}

export class FieldWorks {
  constructor(battle) { this.battle = battle; this.side = battle.defender || (battle.spec && battle.spec.attacker === 'blue' ? 'red' : 'blue'); this.list = findWorks(battle.map).map(w => ({ ...w, side: this.side, seen: this.side === 'blue', since: -99, whole: true })); this.lookIn = 0; }
  // Has somebody seen it by now, and is it still there? known: the ground as the player knows it.
  look(dt, known) {
    if ((this.lookIn -= dt) > 0) return; this.lookIn = LOOK; const b = this.battle, map = b.map;
    for (const w of this.list) {
      if (!w.seen && b.visAt) for (const k of [0, 0.5, 0.99]) { const [x, y] = w.tiles[Math.floor(w.tiles.length * k)]; if (b.visAt(x, y)) { w.seen = true; w.since = b.phase === 'deploy' ? -99 : b.time || 0; break; } }
      if (known && w.seen) { const id = { trench: T.TRENCH, sandbags: T.SANDBAG, wire: T.FENCE, teeth: T.TEETH }[w.kind]; let n = 0; for (const [x, y] of w.tiles) { const t = known[map.idx(x, y)]; if (id !== undefined ? t === id : t !== T.RUBBLE && t !== T.CRATER) n++; } w.whole = n > w.tiles.length * 0.35; }
    }
  }
  // Names of places the map maker gave to works. Nobody should read "trench" on ground where none of us has seen one, nor read it twice.
  hides(place) { return /^the (trench|bunker)$/.test(place.name) && this.list.some(w => (w.kind === 'trench' || w.kind === 'bunker') && (!w.seen || (this.now || []).some(q => q.w === w && q.bright)) && dist(w.x, w.y, place.x, place.y) < 20); }
  // How strongly a thing is drawn now: 0 nothing, 1 as bright as it gets.
  strength(w, view) {
    if (!w.seen || !w.whole) return 0; const b = this.battle; if (b.phase === 'deploy') return 1; if (b.phase !== 'live') return 0;
    if (w.side === 'blue') return view && view.planning ? 0.55 : 0;
    return Math.max(view && view.planning ? 0.8 : 0.42, 1 - smooth(FRESH - 3, FRESH, (b.time || 0) - w.since));
  }
  shown(V, view) { const out = []; for (const w of this.list) { const a = this.strength(w, view); if (a > 0 && V.onScreen(w.x, w.y, 40)) out.push({ w, a, own: w.side === 'blue', bright: a > 0.6, pts: w.loop.map(([x, y]) => [V.X(x), V.Y(y)]), seed: seedOf(w.id) }); } return out; }
  // V: the BattleView, for its scale, its places and its memory of labels. First the light and the line round every work, under all other marks.
  // While the view stands still, and before a battle it mostly does, the bright ones are one finished picture. The quiet lines of a running
  // battle are cheaper to draw than a picture as large as the field.
  draw(ctx, V, view) {
    this.now = this.shown(V, view); const lit = this.now.filter(q => q.bright); this.loops(ctx, V, this.now.filter(q => !q.bright)); if (!lit.length) { this.key = null; return; } const { ox, oy, scale } = V.xf, key = `${ox} ${oy} ${scale} ${V.w} ${V.h} ${V.dpr} ${lit.map(q => q.w.id + q.a.toFixed(2)).join()}`; this.calm = key === this.key ? this.calm + 1 : 0; this.key = key;
    if (this.calm < CALM) { this.loops(ctx, V, lit); return; }
    if (this.calm === CALM || !this.pic) { // no larger than what is on it
      const all = lit.flatMap(q => q.pts), at = (k, f, a, b) => clamp(f(...all.map(p => p[k])), a, b), x0 = Math.floor(at(0, Math.min, 0, V.w)) - 6, y0 = Math.floor(at(1, Math.min, 0, V.h)) - 6, x1 = at(0, Math.max, 0, V.w) + 6, y1 = at(1, Math.max, 0, V.h) + 6; if (this.pic) this.pic.cv.width = 1;
      const cv = makeCanvas((x1 - x0) * V.dpr, (y1 - y0) * V.dpr), g = cv.getContext('2d'), base = V.base; g.scale(V.dpr, V.dpr); g.translate(-x0, -y0); V.base = 1; this.loops(g, V, lit); V.base = base; this.pic = { cv, x0, y0 };
    }
    ctx.globalAlpha = V.base; ctx.drawImage(this.pic.cv, this.pic.x0, this.pic.y0, this.pic.cv.width / V.dpr, this.pic.cv.height / V.dpr);
  }
  dispose() { if (this.pic) this.pic.cv.width = 1; this.pic = null; this.key = null; }
  loops(ctx, V, list) {
    ctx.save(); ctx.globalAlpha = V.base;
    for (const { a, own, bright, pts, seed } of list) {
      if (bright) { // a light on the ground itself: this is what makes you see the ditch that was always there
        ctx.globalAlpha = V.base * (own ? 0.27 : 0.22) * a; ctx.fillStyle = own ? '#d6e8fb' : '#ffb9a6'; ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); ctx.globalAlpha = V.base;
      }
      pencilLine(ctx, pts, { color: own ? BLUE_PENCIL : RED, closed: true, seed, width: bright ? 2 : 1.5, alpha: a, halo: bright ? 'rgba(20,24,18,0.5)' : null, grain: bright, wobble: 0.9 });
    }
    ctx.restore();
  }
  // Then the words, when everything else has its place.
  names(ctx, V) {
    const named = new Set(), s = V.xf.scale; if (s < 2.2) return; ctx.save();
    for (const { w, bright } of this.now || []) if (bright) for (let i = 0; i < w.tiles.length; i += Math.max(3, Math.round(14 / s))) V.placed.push([V.X(w.tiles[i][0]) - 6, V.Y(w.tiles[i][1]) - 6, 12, 12]); // no word lies across a trench
    for (const { w, a, own, bright, pts, seed } of this.now || []) {
      const key = `${w.kind}${w.obj ?? ''}`; if (!bright || (named.has(key) && s < 11)) continue; // one word is enough for two rows of bags
      const size = clamp(12 + s * 0.35, 14, 18), wide = V.widthOf(ctx, w.name, 14) * size / 14 + 4, xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), cx = V.X(w.x), cy = V.Y(w.y);
      if (cx < 0 || cy < 40 || cx > V.w || cy > V.h - 20) continue;
      const long = w.kind === 'teeth', up = long && y1 - y0 > x1 - x0, R = wide / 2 + 6, steps = long ? [0, 60, -60, 130, -130, 220, -220].flatMap(k => (up ? [[x1 - cx + R, k], [x0 - cx - R, k]] : [[k, y1 - cy + 11], [k, y0 - cy - 11]])) : [[x1 - cx + R, 0], [x0 - cx - R, 0], [0, y1 - cy + 11], [0, y0 - cy - 11], [x1 - cx + R, 14], [x1 - cx + R, -14], [x0 - cx - R, 14], [x0 - cx - R, -14]];
      const [px, py] = V.fit(cx, cy, wide, size, steps, w.id, w.kind === 'sandbags' || w.kind === 'wire' ? wide * size * 0.3 : Infinity); if (px === null) continue; named.add(key); // small things go without a word when there is no room
      pencilText(ctx, w.name, px, py, { color: own ? PALE : NOTE_RED, size, align: 'center', seed, halo: NOTE_HALO, alpha: a, rot: 0 });
    }
    ctx.restore();
  }
}
