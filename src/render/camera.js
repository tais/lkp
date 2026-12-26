// One camera from the whole printed world map down to a single soldier. Position and zoom are JavaScript doubles in
// world units; everything that reaches the canvas is a small screen number, so nothing jitters at high zoom.
import { WORLD_W, WORLD_H, MAP_W, MAP_H, M_PER_WU } from '../core/constants.js';
import { clamp, smooth } from '../core/math.js';

export const FIELD_W = MAP_W / M_PER_WU, FIELD_H = MAP_H / M_PER_WU; // a small battlefield in world units: 6.4 x 4.8
const SMALL = { w: MAP_W, h: MAP_H };                                // what a field measures as long as nobody says so
export const REGION_W = 80, REGION_H = 60;                           // the countryside painted around a site, world units
const MAX_ZOOM = 960;                 // 24 px per metre
const ZOOM_RATE = 20;                 // how fast a zoom settles, per second
const GLIDE = 0.16;                   // seconds a pan keeps rolling after the hand lets go
const GLIDE_FROM = 70, GLIDE_TO = 10; // px per second: slower moves stop dead, so careful placing stays careful
const RHO = 1.45;                     // how far a flight pulls back on its way: higher pulls back more
const HELD = 0.2;                     // a single mission: the least share of the screen its field covers, which is as far out as a battle is drawn in full
const NUDGE_PX = 6, NUDGE_ZOOM = 0.04; // a flight ignores less than this, so the tail of a scroll cannot cancel it

// People who asked their system for less motion get jumps instead of flights, and nothing that drifts or pulses.
let motionQuery;
export function calmMotion() {
  if (motionQuery === undefined) {
    try {
      motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    } catch { motionQuery = null; }
  }
  return !!(motionQuery && motionQuery.matches);
}

export class Camera {
  // land: anything with w and h in world units, so the world itself will do.
  constructor(w = 1440, h = 900, land = null) {
    this.w = w; this.h = h; this.land = { w: (land && land.w) || WORLD_W, h: (land && land.h) || WORLD_H }; this.held = null;
    this.x = this.land.w / 2; this.y = this.land.h / 2; this.zoom = this.minZoom; this.flight = null; this.reset();
  }
  // Another campaign on the table, perhaps on a larger map. Call it before asking for minZoom or a home view. Nothing happens when the size is the same.
  setLand(land) {
    const w = (land && land.w) || WORLD_W, h = (land && land.h) || WORLD_H; if (w === this.land.w && h === this.land.h) return false;
    this.land = { w, h }; this.stop(); this.x = w / 2; this.y = h / 2; this.zoom = this.minZoom; return true;
  }
  // A single mission has no world around it. at: { x, y, w, h }, the middle of its field and its size in world units. The view stays with that
  // field and the countryside around it. null lets go.
  hold(at) { this.held = at || null; this.stop(); this.zoom = clamp(this.zoom, this.minZoom, MAX_ZOOM); this.keepInside(); }
  reset() {
    // log zoom still to come, and around which point
    this.zoomLeft = 0; this.anchor = { sx: this.w / 2, sy: this.h / 2 }; this.centring = false;
    this.moved = { x: 0, y: 0 }; this.speed = { x: 0, y: 0 }; this.debt = { x: 0, y: 0 }; this.idle = 1;
  }
  get minZoom() { const h = this.held, all = Math.min(this.w / this.land.w, this.h / this.land.h); return h ? Math.max(all, Math.sqrt(HELD * this.w * this.h / (h.w * h.h))) : all; }
  get maxZoom() { return MAX_ZOOM; }
  // True while the picture is still changing. The map waits for a steady view before it prints a sharper sheet.
  get moving() { return !!this.flight || Math.abs(this.zoomLeft) > 0.01 || Math.hypot(this.speed.x, this.speed.y) > GLIDE_FROM; }

  toScreen(wx, wy) { return { x: (wx - this.x) * this.zoom + this.w / 2, y: (wy - this.y) * this.zoom + this.h / 2 }; }
  toWorld(sx, sy) { return { x: this.x + (sx - this.w / 2) / this.zoom, y: this.y + (sy - this.h / 2) / this.zoom }; }
  bounds(padPx = 0) {
    const hw = (this.w / 2 + padPx) / this.zoom, hh = (this.h / 2 + padPx) / this.zoom;
    return { x0: this.x - hw, y0: this.y - hh, x1: this.x + hw, y1: this.y + hh };
  }

  resize(w, h) {
    const whole = this.zoom <= this.minZoom * 1.001;   // someone looking at the whole world keeps looking at the whole world
    this.w = Math.max(1, w); this.h = Math.max(1, h);
    this.zoom = whole ? this.minZoom : clamp(this.zoom, this.minZoom, MAX_ZOOM); this.keepInside();
  }
  // The centre may move so far that a strip beside the map shows: panels cover the sides, and a town under a panel
  // must still be reachable.
  limits(zoom = this.zoom) {
    const f = this.held; if (f) return { x0: f.x - f.w / 2, x1: f.x + f.w / 2, y0: f.y - f.h / 2, y1: f.y + f.h / 2 };
    const slack = (size, share, least) => Math.min(size * 0.42, Math.max(size * share, least));
    const range = (world, size, extra) => {
      const half = size / 2 / zoom, e = extra / zoom, a = Math.min(world / 2, half - e); return [a, world - a];
    };
    const [x0, x1] = range(this.land.w, this.w, slack(this.w, 0.26, 360)), [y0, y1] = range(this.land.h, this.h, slack(this.h, 0.2, 150));
    return { x0, x1, y0, y1 };
  }
  keepInside() { const l = this.limits(); this.x = clamp(this.x, l.x0, l.x1); this.y = clamp(this.y, l.y0, l.y1); }

  // ---------- what the hand does ----------
  zoomAt(sx, sy, factor) {
    if (!(factor > 0) || !Number.isFinite(factor) || !Number.isFinite(sx) || !Number.isFinite(sy)) return;
    const d = Math.log(factor); if (!d) return;
    if (this.flight) { this.flight.zoomed += Math.abs(d); if (this.flight.zoomed < NUDGE_ZOOM) return; this.stop(); }
    this.anchor.sx = sx; this.anchor.sy = sy;
    if (d * this.zoomLeft < 0) this.zoomLeft = 0;      // turning round takes effect at once
    this.zoomLeft = clamp(this.zoomLeft + d, Math.log(this.minZoom / this.zoom), Math.log(MAX_ZOOM / this.zoom));
    this.centring = d < 0 && this.zoom <= this.minZoom * 1.002;  // zooming out past the end straightens the map on the table
  }
  pan(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (this.flight) { this.flight.panned += Math.hypot(dx, dy); if (this.flight.panned < NUDGE_PX) return; this.stop(); }
    this.centring = false; this.moved.x += dx; this.moved.y += dy;
    // Mouse events do not arrive every frame. What the glide already did in the gap is taken off again, so the map
    // stays stuck to the hand.
    if (this.idle < 0.1) { dx -= this.debt.x; dy -= this.debt.y; }
    this.debt.x = this.debt.y = 0; this.touched = true;
    this.x -= dx / this.zoom; this.y -= dy / this.zoom; this.keepInside();
  }
  stop() { this.flight = null; this.reset(); }

  // ---------- flights ----------
  // Follows the smoothest path between two views (van Wijk and Nuij, 2003): pulls back, travels, comes down.
  flyTo(target, seconds) {
    if (!target) return;
    const pick = (v, or) => (Number.isFinite(v) ? v : or), zoom = clamp(pick(target.zoom, this.zoom), this.minZoom, MAX_ZOOM),
      l = this.limits(zoom);
    const x = clamp(pick(target.x, this.x), l.x0, l.x1), y = clamp(pick(target.y, this.y), l.y0, l.y1);
    this.stop();
    const land = () => { this.x = x; this.y = y; this.zoom = zoom; };
    if (seconds === 0 || calmMotion()) { land(); return; }
    const w0 = this.w / this.zoom, w1 = this.w / zoom, dx = x - this.x, dy = y - this.y, u = Math.hypot(dx, dy), r2 = RHO * RHO;
    if (u * this.zoom < 0.5 && Math.abs(Math.log(w1 / w0)) < 0.002) { land(); return; }
    const f = { x0: this.x, y0: this.y, x, y, zoom, dx, dy, u, w0, r0: 0, length: 0, straight: u < w0 * 1e-6 || u < 1e-9, t: 0, seconds: 0,
      panned: 0, zoomed: 0 };
    if (f.straight) { f.length = Math.abs(Math.log(w1 / w0)) / RHO; f.way = Math.sign(w1 - w0); }
    else {
      const b0 = (w1 * w1 - w0 * w0 + r2 * r2 * u * u) / (2 * w0 * r2 * u), b1 = (w1 * w1 - w0 * w0 - r2 * r2 * u * u) / (2 * w1 * r2 * u);
      f.r0 = Math.asinh(-b0); f.length = (Math.asinh(-b1) - f.r0) / RHO;
    }
    f.seconds = Number.isFinite(seconds) && seconds > 0 ? seconds : clamp(0.35 + f.length * 0.32, 0.35, 2.4);
    this.flight = f;
  }
  fly(dt) {
    const f = this.flight; f.t += dt / f.seconds;
    if (f.t >= 1) { this.x = f.x; this.y = f.y; this.zoom = f.zoom; this.flight = null; return; }
    const s = (0.5 - 0.5 * Math.cos(Math.PI * f.t)) * f.length * RHO; let w, along;
    if (f.straight) { w = f.w0 * Math.exp(f.way * s); along = f.t; }
    else { w = f.w0 * Math.cosh(f.r0) / Math.cosh(s + f.r0); along = f.w0 / (RHO * RHO) * Math.sinh(s) / Math.cosh(s + f.r0) / f.u; }
    this.zoom = clamp(this.w / w, this.minZoom, MAX_ZOOM);
    // Measured from the end that is closer to the ground: at high zoom the last metres are what the eye sees.
    if (along < 0.5) {
      this.x = f.x0 + f.dx * along; this.y = f.y0 + f.dy * along;
    } else { this.x = f.x - f.dx * (1 - along); this.y = f.y - f.dy * (1 - along); }
    this.keepInside();
  }

  update(dt) {
    if (!(dt > 0)) return;
    if (this.flight) { this.fly(dt); return; }
    if (this.zoomLeft) {
      let part = this.zoomLeft * (1 - Math.exp(-dt * ZOOM_RATE)); if (Math.abs(this.zoomLeft) < 0.0008) part = this.zoomLeft;
      this.zoomLeft = part === this.zoomLeft ? 0 : this.zoomLeft - part;
      const { sx, sy } = this.anchor, p = this.toWorld(sx, sy);
      this.zoom = clamp(this.zoom * Math.exp(part), this.minZoom, MAX_ZOOM);
      this.x = p.x - (sx - this.w / 2) / this.zoom; this.y = p.y - (sy - this.h / 2) / this.zoom; this.keepInside();
    }
    if (this.centring) {
      const k = 1 - Math.exp(-dt * 6), cx = this.held ? this.held.x : this.land.w / 2, cy = this.held ? this.held.y : this.land.h / 2; this.x += (cx - this.x) * k; this.y += (cy - this.y) * k;
      if (Math.hypot(this.x - cx, this.y - cy) * this.zoom < 0.3) this.centring = false;
    }
    this.glide(dt);
  }
  glide(dt) {
    const v = this.speed;
    if (this.touched) {
      const span = Math.min(this.idle, 0.1) + dt, k = 1 - Math.exp(-span / 0.035); this.touched = false; this.idle = 0;
      v.x += (this.moved.x / span - v.x) * k; v.y += (this.moved.y / span - v.y) * k; this.moved.x = this.moved.y = 0; return;
    }
    this.idle += dt; const speed = Math.hypot(v.x, v.y);
    if (!speed) return;
    if (speed < GLIDE_TO || (this.idle <= dt && speed < GLIDE_FROM) || calmMotion()) { v.x = v.y = 0; return; }
    const k = GLIDE * (1 - Math.exp(-dt / GLIDE)), dx = v.x * k, dy = v.y * k, fade = Math.exp(-dt / GLIDE);
    this.x -= dx / this.zoom; this.y -= dy / this.zoom; this.debt.x += dx; this.debt.y += dy; v.x *= fade; v.y *= fade; this.keepInside();
  }
}

// Where the battlefield of a territory sits on screen: screen = ox + metres * scale. The site is its centre.
// field: anything with w and h in metres, so battle.map will do. Without one the field is small.
export function battleTransform(camera, territory, field) {
  const scale = camera.zoom / M_PER_WU, { w, h } = field && field.w && field.h ? field : SMALL;
  return {
    ox: (territory.x - camera.x) * camera.zoom + camera.w / 2 - w / 2 * scale,
    oy: (territory.y - camera.y) * camera.zoom + camera.h / 2 - h / 2 * scale, scale,
  };
}

// How much of each layer shows. The countryside comes in while it grows to fill the screen, the battlefield once it
// covers about a fifth of it. The paper map stays underneath all the way: it shows wherever the countryside ends,
// and far below its own scale it costs almost nothing to draw. field: as above, a larger one covers the screen sooner.
export function layerAlphas(camera, field) {
  const { w, h, zoom } = camera, F = field && field.w && field.h ? field : SMALL, full = clamp(0.9 * Math.max(w / REGION_W, h / REGION_H), 13, 20);
  const region = smooth(Math.log(full * 0.4), Math.log(full), Math.log(zoom));
  const battle = smooth(0.08, 0.2, F.w * F.h / (M_PER_WU * M_PER_WU) * zoom * zoom / (w * h));
  return { world: 1, region, battle };
}
