// The battlefield grid: tiles, sight, cover, bullets and damage. No DOM here.
import { MAP_W, MAP_H } from '../core/constants.js';
import { T, TILES } from '../data/tiles.js';

export class BattleMap {
  constructor(w = MAP_W, h = MAP_H) {
    this.w = w; this.h = h;
    this.tiles = new Uint8Array(w * h);            // tile id per metre
    this.hp = new Float32Array(w * h).fill(-1);    // -1 = undamaged
    this.smoke = new Float32Array(w * h);          // smoke density 0..1, owned by the sim
    this.building = new Int16Array(w * h).fill(-1);// building id per tile, -1 = outdoors
    this.buildings = [];   // {id, x, y, w, h, name|null, floors, roof: seed for roof colour}
    this.objectives = [];  // {id, name, x, y, r}
    this.exits = [];       // roads leaving the map: {edge:'west'|'east'|'north'|'south', pos (metres along the edge), width}
    this.zones = {};       // deployment zones: {west|east|north|south: {x, y, w, h}}
    this.kind = 'village'; this.biome = 'temperate'; this.seed = 0; this.name = '';
    this.version = 0;      // bumps whenever a tile changes (path caches, terrain redraw)
    this.dirty = [];       // tile indexes changed since the renderer last drained this
  }
  inside(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  idx(x, y) { return (y | 0) * this.w + (x | 0); }
  tile(x, y) { return this.inside(x, y) ? this.tiles[(y | 0) * this.w + (x | 0)] : T.WALL; }
  def(x, y) { return TILES[this.tile(x, y)]; }
  set(x, y, id) {
    if (!this.inside(x, y)) return;
    const i = this.idx(x, y); if (this.tiles[i] === id) return;
    this.tiles[i] = id; this.hp[i] = -1; this.version++; this.dirty.push(i);
  }
  walkable(x, y) { return this.inside(x, y) && TILES[this.tile(x, y)].inf < Infinity; }
  drivable(x, y) { if (!this.inside(x, y)) return false; const d = TILES[this.tile(x, y)]; return d.veh < Infinity || d.crush; }
  buildingAt(x, y) { return this.inside(x, y) ? this.building[this.idx(x, y)] : -1; }

  // Walk the grid from a to b. fn(tx, ty, metresInTile) returns true to stop.
  trace(x0, y0, x1, y1, fn) {
    let tx = Math.floor(x0), ty = Math.floor(y0);
    const ex = Math.floor(x1), ey = Math.floor(y1), dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1e-6;
    const sx = Math.sign(dx), sy = Math.sign(dy);
    const ix = dx ? Math.abs(1 / dx) : Infinity, iy = dy ? Math.abs(1 / dy) : Infinity;
    let mx = dx ? (sx > 0 ? tx + 1 - x0 : x0 - tx) * ix : Infinity, my = dy ? (sy > 0 ? ty + 1 - y0 : y0 - ty) * iy : Infinity, t = 0;
    for (let guard = 0; guard < 1200; guard++) {
      const nt = Math.min(mx, my, 1);
      if (fn(tx, ty, (nt - t) * len, t * len)) return true;
      if ((tx === ex && ty === ey) || nt >= 1) return false;
      t = nt;
      if (mx < my) { tx += sx; mx += ix; } else { ty += sy; my += iy; }
    }
    return false;
  }
  // Sight from a to b: 1 = clear, 0 = blocked. The two end tiles do not block (you see out of your own bush or window).
  los(x0, y0, x1, y1) {
    const ax = Math.floor(x0), ay = Math.floor(y0), bx = Math.floor(x1), by = Math.floor(y1);
    let v = 1;
    this.trace(x0, y0, x1, y1, (tx, ty, m) => {
      if (!this.inside(tx, ty)) { v = 0; return true; }
      const i = ty * this.w + tx, s = this.smoke[i];
      if (s > 0.02) v *= Math.pow(1 - Math.min(0.95, s * 0.6), m);
      if (!((tx === ax && ty === ay) || (tx === bx && ty === by))) {
        const o = TILES[this.tiles[i]].opacity;
        if (o >= 1) { if (m > 0.05) { v = 0; return true; } } else if (o > 0) v *= Math.pow(1 - o, m);
      }
      if (v < 0.03) { v = 0; return true; }
      return false;
    });
    return v;
  }
  // First bullet-stopping tile on the way, or null when the path is open.
  bulletStop(x0, y0, x1, y1) {
    const ax = Math.floor(x0), ay = Math.floor(y0); let hit = null;
    this.trace(x0, y0, x1, y1, (tx, ty, m, at) => {
      if (tx === ax && ty === ay) return false;
      if (!this.inside(tx, ty) || (TILES[this.tiles[ty * this.w + tx]].solid && m > 0.05)) {
        const len = Math.hypot(x1 - x0, y1 - y0) || 1e-6;
        hit = { x: x0 + (x1 - x0) * at / len, y: y0 + (y1 - y0) * at / len, tx, ty }; return true;
      }
      return false;
    });
    return hit;
  }
  // Protection (0..1) for someone at x,y against fire from fx,fy: own tile, plus the tile in front of them.
  cover(x, y, fx, fy) {
    const own = this.def(x, y); let c = own.cover;
    const d = Math.hypot(fx - x, fy - y); if (d < 1.5) return c * 0.3;
    const nx = x + (fx - x) / d * 1.1, ny = y + (fy - y) / d * 1.1, front = this.def(nx, ny);
    if (Math.floor(nx) !== Math.floor(x) || Math.floor(ny) !== Math.floor(y)) c = Math.max(c, front.cover);
    return c;
  }
  // Best cover from any direction: used to choose places to stop. Averages 8 directions unless a threat is given.
  coverScore(x, y, threat = null) {
    if (threat) return this.cover(x, y, threat.x, threat.y);
    let s = 0; for (let i = 0; i < 8; i++) s += this.cover(x, y, x + Math.cos(i * Math.PI / 4) * 30, y + Math.sin(i * Math.PI / 4) * 30);
    return s / 8;
  }
  // Returns true when the tile was destroyed.
  damage(x, y, amount) {
    if (!this.inside(x, y)) return false;
    const i = this.idx(x, y), d = TILES[this.tiles[i]]; if (!d.hp) return false;
    const left = (this.hp[i] < 0 ? d.hp : this.hp[i]) - amount;
    if (left > 0) { this.hp[i] = left; return false; }
    this.set(x, y, d.to); return true;
  }
}
