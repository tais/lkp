// The small map in the bottom right corner of a battle: where our squads are, where the enemy is as far as we know, who holds the places, and
// which part of the field is on the screen. Click or drag looks there, the wheel zooms, a right click sends the selected squads.
//
// Of the enemy it knows what the field shows and no more: battle.visible.blue and battle.sides.blue.contacts, and the shells everybody hears coming.
// The ground is the one the battle began with, so it says nothing about damage nobody saw, and no trenches either.
//
// The ground is painted once. The marks are drawn five times a second, and only the frame of the screen follows every frame.
import { groupColor, SELECTED, MAP_W, MAP_H, M_PER_WU } from '../core/constants.js';
import { clamp, dist } from '../core/math.js';
import { SUPPORT } from '../data/units.js';
import { T } from '../data/tiles.js';
import { openingTiles } from '../render/terrain.js';
import { clearness } from '../render/lastseen.js';
import { ring } from '../render/pencil.js';
import { h, setClass, setAttr, setStyle, show, onPress, remember, recall } from './dom.js';
import { tip } from './tooltip.js';
import { KEYS } from './keys.js';
import { plural } from './format.js';

const EVERY = 0.2;                                            // seconds between two drawings
const TEAM = 20, SAME = 9;                                    // metres within which men of one enemy team are one mark, and within which a report is about somebody in sight
const HOT = 35;                                               // suppression from which a squad counts as under fire, the word for it is "heavy fire"
const PING = 3.6, QUIET = 6, APART = 24, MOST = 4;            // seconds a ring lasts, seconds after it before the same place may ring again, metres that are the same place, rings at once
const LANDS = 5;                                              // seconds before our own shells land that they get their ring
const HOP = 0.25, SLIP = 3;                                   // seconds the view takes to a place you click, and pixels before a click becomes a drag
const LAND = [42, 47, 38], CROP = [50, 54, 41], WOOD = [35, 63, 39], WATER = [33, 57, 74], ROAD = [84, 86, 74], PAVED = [62, 65, 56], DIRT = [54, 55, 45];
const HOUSE = '#8b8876', INK = '#15180f', LIGHT = '#e9e6da', OURS = '#7fb0e6', FIRE = '#cfe3f8', SEEN = '#ff4a30', TOLD = '#ee6a52', NOBODY = '#b9b7a6', PLAIN = '#4d8fd6';
const OWNER = { blue: OURS, red: '#ff6a52' };
const SIGN = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.6"/><path d="M12 12l5.6-6.4"/><circle class="fill" cx="8.6" cy="14.6" r="1.7"/></svg>';

// ---------- what the game gives and takes, see refresh() and actions() in game.js ----------
// The part of the field on the screen, in metres, and the enemy shells the field warns about.
export function radarSight({ camera: c }, { battle, territory, effects }) {
  const { w, h: H } = battle.map, k = c.zoom / M_PER_WU;
  return { x: w / 2 + (c.x - territory.x) * M_PER_WU - c.w / 2 / k, y: H / 2 + (c.y - territory.y) * M_PER_WU - c.h / 2 / k, w: c.w / k, h: c.h / k, shells: (effects && effects.warnings) || [] };
}
// x and y in metres on the field you stand in.
export function radarHands(game) {
  const free = () => !!game.fight && game.started && !game.replay && !game.forces && !game.menuOpen, at = (x, y) => game.onMap(game.fight, { x, y });
  return {
    radarLook: (x, y, seconds = 0) => { if (!free()) return; const c = game.camera; game.ownHand(); c.flyTo({ ...at(x, y), zoom: c.flight ? c.flight.zoom : c.zoom }, seconds); },
    // The same wheel as over the field. Closer goes towards that place, also when it is off the screen, and further away keeps the middle where it is.
    radarZoom: (e, x, y) => {
      if (!free()) return; const c = game.camera, p = at(x, y), s = c.toScreen(p.x, p.y), back = (e.deltaY || e.deltaX) > 0;
      game.input.wheel({ deltaMode: e.deltaMode, deltaX: e.deltaX, deltaY: e.deltaY, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, clientX: back ? c.w / 2 : clamp(s.x, 0, c.w), clientY: back ? c.h / 2 : clamp(s.y, 0, c.h), preventDefault() {} });
    },
    // What a right click on open ground does. Never an order to fire: at this size nobody can aim at one enemy. True when somebody goes.
    radarSend: (x, y, mods = {}) => {
      if (!free()) return false; const { view, fight: { battle } } = game, n = battle.log.length;
      if (view.armed || game.armedSupport) { game.setArmed(null); game.setSupport(null); return false; }
      if (battle.phase === 'deploy' && !mods.shift) game.placeAt(game.fight, { x, y });
      else if (!game.selectedSquads().length) game.refuse('Select a squad first, then right click the radar.');
      else game.give('move', 0, 0, mods, null, null, { x, y });
      return battle.log.length > n;
    },
  };
}

// ---------- the ground ----------
// One pixel for every metre: land, fields, woods as patches, water, and roads on top. The houses are drawn over it as sharp blocks.
export function groundPixels(map, tiles = openingTiles(map)) {
  const { w, h: H } = map, out = new Uint8ClampedArray(w * H * 4), leaves = new Float32Array(w * H), row = new Float32Array(w * H), R = 2, size = (2 * R + 1) ** 2;
  for (let i = 0; i < tiles.length; i++) leaves[i] = tiles[i] === T.TREE ? 1 : tiles[i] === T.BUSH || tiles[i] === T.HEDGE ? 0.55 : 0;
  const blur = (from, to, n, m, step, line) => { for (let a = 0; a < m; a++) { let sum = 0; for (let b = -R; b < n; b++) { if (b + R < n) sum += from[a * line + (b + R) * step]; if (b - R > 0) sum -= from[a * line + (b - R - 1) * step]; if (b >= 0) to[a * line + b * step] = sum; } } };
  blur(leaves, row, w, H, 1, w); blur(row, leaves, H, w, w, 1);
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i], hard = t === T.ROAD || t === T.BRIDGE ? ROAD : t === T.WATER ? WATER : t === T.PAVEMENT || t === T.CONCRETE ? PAVED : null, base = hard || (t === T.CROPS ? CROP : t === T.DIRT ? DIRT : LAND), k = hard ? 0 : Math.min(1, leaves[i] / size * 3.2);
    for (let q = 0; q < 3; q++) out[i * 4 + q] = base[q] + (WOOD[q] - base[q]) * k; out[i * 4 + 3] = 255;
  }
  return out;
}

// ---------- what we know ----------
// Enemies in sight, one mark for each team, or more when its men are far apart: [{ x, y, car }]. ids: battle.visible.blue.
export function seenMarks(b) {
  const out = [];
  for (const id of b.visible.blue) {
    const m = b.soldier(id), car = m ? null : b.vehicle(id), e = m || car; if (!e || (m && (m.crew || m.state === 'gone' || m.state === 'dead')) || (car && car.gone)) continue;
    const with_ = !car && out.find(q => !q.car && q.team === e.squadId && dist(q.x, q.y, e.x, e.y) < TEAM);
    if (with_) { with_.x += (e.x - with_.x) / ++with_.n; with_.y += (e.y - with_.y) / with_.n; } else out.push({ team: e.squadId, x: e.x, y: e.y, n: 1, car: !!car });
  }
  return out;
}
// Reports about people nobody sees now, as clear as on the field: [{ x, y, a, heard }].
export const toldMarks = (b, seen) => (b.sides.blue.contacts || []).filter(c => !c.visible && !seen.some(s => dist(s.x, s.y, c.x, c.y) < SAME)).map(c => ({ x: c.x, y: c.y, a: clearness(Math.max(0, (b.time || 0) - (c.lastSeen ?? b.time ?? 0))), heard: !!c.heard }));
// Squads in the same house would be one dot. They step aside by a few pixels, so that you can still count them. list: [{ x, y }], changed in place.
export function apart(list, gap) {
  for (let turn = 0; turn < 4; turn++) for (let i = 1; i < list.length; i++) for (let j = 0; j < i; j++) {
    const p = list[i], q = list[j]; let dx = p.x - q.x, dy = p.y - q.y, d = Math.hypot(dx, dy); if (d >= gap) continue; if (d < 0.01) { dx = Math.cos(i * 2.4); dy = Math.sin(i * 2.4); d = 1; }
    const m = (gap - Math.min(d, gap)) / 2 / d; p.x += dx * m; p.y += dy * m; q.x -= dx * m; q.y -= dy * m;
  }
  return list;
}
const healthOf = (b, q) => { const v = q.vehicleId && b.vehicle(q.vehicleId); let n = v ? v.hp : 0; for (const id of q.soldierIds) { const s = b.soldier(id); if (s && s.state !== 'dead' && s.state !== 'gone') n += s.health; } return n; };
const inside = (r, x, y) => !!r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
const isMac = () => /mac/i.test((window.navigator && (window.navigator.platform || window.navigator.userAgent)) || '');

export class Radar {
  constructor({ actions }, hud, tidy) {
    this.actions = actions; this.hud = hud; this.tidy = tidy; this.open = recall('fold.radar') !== '1'; this.used = recall('radar.used') === '1';
    this.battle = null; this.known = new Map(); this.pings = []; this.told = new WeakSet(); this.settled = false; this.since = 9; this.stamp = ''; this.now = 0; this.ground = null; this.cut = ''; this.drag = null;
    this.canvas = h('canvas.radar-field', { 'aria-hidden': 'true' }); this.ctx = this.canvas.getContext ? this.canvas.getContext('2d') : null;
    this.lens = h('i.radar-lens'); this.rings = h('div.radar-rings'); this.map = h('div.radar-map', { role: 'img', 'aria-label': 'Radar' }, this.canvas, this.rings, this.lens);
    this.button = onPress(h('button.radar-fold', { html: SIGN }), () => this.toggle());
    this.el = h('div.radar', { hidden: '' }, this.map, this.button);
    const how = 'Click or drag to look there. The wheel zooms. A right click sends the selected squads.';
    tip(this.map, () => (this.used ? null : { title: 'Radar', key: KEYS.radar, text: how }));                              // once, until he has used it: after that it would only be in the way
    tip(this.button, () => ({ title: this.open ? 'Fold the radar' : 'Show the radar', key: KEYS.radar, text: how }));
    const on = (type, fn, o) => this.map.addEventListener(type, fn, o);
    on('pointerdown', e => this.down(e)); on('pointermove', e => this.move(e)); on('pointerup', e => this.up(e)); for (const t of ['pointercancel', 'lostpointercapture']) on(t, () => { this.drag = null; });
    on('wheel', e => { e.preventDefault(); const p = this.where(e); if (p) actions.radarZoom(e, p.x, p.y); }, { passive: false });
    this.paint();
  }
  get size() { const m = this.battle && this.battle.map; return m && m.w ? m : { w: MAP_W, h: MAP_H }; }
  // What it covers now, [x, y, w, h], so that nothing is written under it. Null when the panels are cleared.
  get rect() { const r = (this.open ? this.map : this.button).getBoundingClientRect(); return r.width > 0 && !this.tidy.bare ? [r.left, r.top, r.width, r.height] : null; }
  toggle(on = !this.open) { this.open = on; remember('fold.radar', on ? '0' : '1'); this.rest(); this.paint(); }
  paint() { setClass(this.el, 'is-folded', !this.open); setAttr(this.button, 'aria-expanded', this.open ? 'true' : 'false'); setAttr(this.button, 'aria-label', this.open ? 'Fold the radar' : 'Show the radar'); setClass(this.hud, 'has-radar', this.open && !this.el.hasAttribute('hidden')); }
  // Nobody has looked for a while. What happened in the meantime is no news, so everything is learned afresh without a ring.
  rest() { for (const p of this.pings) p.el.remove(); this.pings = []; this.known.clear(); this.settled = false; this.since = 9; this.drag = null; }

  // ---------- the mouse ----------
  where(e) { const r = this.map.getBoundingClientRect(), { w, h: H } = this.size; return r.width > 0 && this.battle ? { x: clamp((e.clientX - r.left) / r.width, 0, 1) * w, y: clamp((e.clientY - r.top) / r.height, 0, 1) * H } : null; }
  down(e) {
    const p = this.where(e), el = document.activeElement; if (!p || this.drag) return; if (el && el !== document.body && el.blur) el.blur(); if (!this.used) { this.used = true; remember('radar.used', '1'); }
    const right = e.button === 2 || (e.button === 0 && e.ctrlKey && isMac()); if (!right && e.button !== 0) return;
    this.drag = { id: e.pointerId, right, x: e.clientX, y: e.clientY, moved: false }; try { this.map.setPointerCapture(e.pointerId); } catch { /* the pointer may already be gone */ }
    if (!right) this.actions.radarLook(p.x, p.y, HOP);
  }
  move(e) {
    const d = this.drag; if (!d || d.right || e.pointerId !== d.id) return; if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < SLIP) return;
    d.moved = true; const p = this.where(e); if (p) this.actions.radarLook(p.x, p.y, 0);
  }
  up(e) {
    const d = this.drag; if (!d || e.pointerId !== d.id) return; this.drag = null; const p = this.where(e); if (!p || !d.right) return;
    if (this.actions.radarSend(p.x, p.y, { shift: !!e.shiftKey, ctrl: !!e.ctrlKey, alt: !!e.altKey, meta: !!e.metaKey })) this.ping('order', p.x, p.y, true);
  }

  // ---------- every frame ----------
  fast(state, dt) {
    const b = state && state.battle, was = this.el.hasAttribute('hidden'); if (was === !!b) { show(this.el, !!b); this.paint(); }
    if (!b) { if (this.battle) { this.battle = this.ground = null; this.rest(); } return; }
    if (b !== this.battle) { this.battle = b; this.ground = null; this.rest(); }
    if (!this.open || this.tidy.bare) { if (this.settled) this.rest(); return; }
    this.now += dt; this.sight = state.radar || null; this.frame(this.sight);
    const stamp = `${b.phase}${[...state.view.selected].join()}`; this.since += dt; if (this.since < EVERY && stamp === this.stamp) return;
    this.since = 0; this.stamp = stamp; this.listen(b); const n = this.draw(b, state.view);
    setAttr(this.map, 'aria-label', `Radar. ${plural(n.ours, 'squad')} of ours, ${n.seen} of the enemy in sight, ${plural(n.told, 'older report')}.`);
  }
  frame(r) {
    show(this.lens, !!r); if (!r) return; const { w, h: H } = this.size, at = (v, all) => `${Math.round(v / all * 1000) / 10}%`;
    setStyle(this.lens, 'left', at(r.x, w)); setStyle(this.lens, 'top', at(r.y, H)); setStyle(this.lens, 'width', at(r.w, w)); setStyle(this.lens, 'height', at(r.h, H));
  }

  // ---------- short signals ----------
  // One ring at a time for each place, and a while of silence after it.
  ping(kind, x, y, now = false) {
    if (!now && (this.pings.filter(p => p.el.parentNode).length >= MOST || this.pings.some(p => dist(p.x, p.y, x, y) < APART))) return;
    const { w, h: H } = this.size, el = h('i.radar-ring', { 'data-kind': kind }); setStyle(el, 'left', `${x / w * 100}%`); setStyle(el, 'top', `${y / H * 100}%`); this.rings.append(el); this.pings.push({ kind, x, y, at: this.now, el });
  }
  listen(b) {
    for (const p of this.pings) if (p.el.parentNode && this.now - p.at > PING) p.el.remove(); this.pings = this.pings.filter(p => this.now - p.at < PING + QUIET);
    const live = b.phase === 'live', r = this.sight;
    for (const q of b.squadsOf('blue')) {
      const was = this.known.get(q.id), hp = healthOf(b, q), hot = q.suppression >= HOT; if (!was) { this.known.set(q.id, { hp, hot }); if (this.settled && live && q.active) this.ping('fresh', q.x, q.y); continue; }
      if (live && q.active && !inside(r, q.x, q.y)) { if (hp < was.hp - 0.5) this.ping('hit', q.x, q.y); else if (hot && !was.hot) this.ping('fire', q.x, q.y); } was.hp = hp; was.hot = hot;
    }
    for (const s of this.shells(b)) if (!this.told.has(s.of) && s.left < LANDS) { this.told.add(s.of); if (this.settled) this.ping(s.ours ? 'ours' : 'shells', s.x, s.y); }
    this.settled = true;
  }
  // Fire on its way, ours and theirs: [{ x, y, r, left, ours, of }].
  shells(b) {
    const now = b.time || 0, mine = (b.sides.blue.pendingSupport || []).filter(p => p.kind !== 'recon' && SUPPORT[p.kind]).map(p => ({ x: p.x, y: p.y, r: Math.max(p.r || 0, SUPPORT[p.kind].r), left: p.eta, ours: true, of: p }));
    return mine.concat(((this.sight && this.sight.shells) || []).filter(w => w.until > now && w.from <= now).map(w => ({ x: w.x, y: w.y, r: w.r, left: w.until - now, ours: false, of: w })));
  }

  // ---------- the picture ----------
  // The canvas has one pixel for every pixel of the screen, and is only measured again when the window changed.
  fit() {
    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1)), cut = `${window.innerWidth} ${window.innerHeight} ${dpr}`; if (cut === this.cut && this.ground) return;
    this.cut = cut; this.dpr = dpr; this.W = Math.round(this.map.clientWidth) || 200; this.H = Math.round(this.map.clientHeight) || 150; const { canvas } = this; canvas.width = Math.round(this.W * dpr); canvas.height = Math.round(this.H * dpr); this.ground = this.lay();
  }
  lay() {
    const make = (w, H) => { const c = document.createElement('canvas'); c.width = w; c.height = H; return c; }, { map } = this.battle, out = make(this.canvas.width, this.canvas.height), g = out.getContext('2d'), k = out.width / this.size.w, ky = out.height / this.size.h;
    g.fillStyle = `rgb(${LAND})`; g.fillRect(0, 0, out.width, out.height); if (!map || !map.tiles) return out;
    const raw = make(map.w, map.h), rg = raw.getContext('2d'), img = rg.createImageData(map.w, map.h); img.data.set(groundPixels(map)); rg.putImageData(img, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(raw, 0, 0, out.width, out.height);
    g.fillStyle = HOUSE; for (const q of map.buildings || []) { const x = Math.round(q.x * k), y = Math.round(q.y * ky); g.fillRect(x, y, Math.max(2, Math.round((q.x + q.w) * k) - x), Math.max(2, Math.round((q.y + q.h) * ky) - y)); }
    return out;
  }
  draw(b, view) {
    const seen = seenMarks(b), told = toldMarks(b, seen), ours = b.squadsOf('blue').filter(q => q.active), n = { ours: ours.length, seen: seen.length, told: told.length }, g = this.ctx; if (!g) return n;
    this.fit(); const { W, H } = this, k = W / this.size.w, u = clamp(W / 200, 0.9, 1.3), colors = new Map((view.groups || []).map(q => [q.id, groupColor(q)]));
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.drawImage(this.ground, 0, 0); g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (b.phase === 'deploy') this.zones(g, b.sides.blue, k);
    for (const o of b.objectives || []) { g.beginPath(); g.arc(o.x * k, o.y * k, Math.max(6 * u, o.r * k), 0, Math.PI * 2); g.fillStyle = g.strokeStyle = OWNER[o.owner] || NOBODY; g.globalAlpha = 0.18; g.fill(); g.globalAlpha = 1; g.lineWidth = 1.5; g.stroke(); }
    for (const s of this.shells(b)) { const x = s.x * k, y = s.y * k, r = Math.max(9.5 * u, s.r * k); g.strokeStyle = s.ours ? FIRE : SEEN; g.lineWidth = 1.5; g.setLineDash([3, 2.5]); g.beginPath(); ring(g, x, y, r); g.stroke(); g.setLineDash([]); g.beginPath(); g.moveTo(x - 2.5, y); g.lineTo(x + 2.5, y); g.moveTo(x, y - 2.5); g.lineTo(x, y + 2.5); g.stroke(); }
    const gem = (x, y, r) => { g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); };
    g.strokeStyle = g.fillStyle = TOLD; g.lineWidth = 1.2; for (const c of told) { gem(c.x * k, c.y * k, (c.heard ? 2.4 : 3.6) * u); if (!c.heard) { g.globalAlpha = 0.4 * c.a; g.fill(); } g.globalAlpha = 0.85 * c.a; g.stroke(); } g.globalAlpha = 1;
    for (const e of seen) { gem(e.x * k, e.y * k, (e.car ? 5.4 : 4.2) * u); g.lineWidth = 2; g.strokeStyle = INK; g.stroke(); g.fillStyle = SEEN; g.fill(); }
    const place = apart(ours.map(q => ({ x: q.x * k, y: q.y * k })), 5.5 * u), at = new Map(ours.map((q, i) => [q, place[i]]));
    const body = (q, grow) => { const m = 4.5 * u, p = at.get(q), x = clamp(p.x, m, W - m), y = clamp(p.y, m, H - m), r = 3 * u + grow; g.beginPath(); if (q.kind === 'vehicle' && !q.dismounted) g.rect(x - r, y - r, 2 * r, 2 * r); else g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }, picked = q => (view.selected.has(q.id) ? 1 : 0);
    for (const q of [...ours].sort((p, r) => picked(p) - picked(r))) { const sel = picked(q); g.fillStyle = INK; body(q, sel ? 3 : 1.9); g.fillStyle = sel ? SELECTED : LIGHT; body(q, sel ? 2.2 : 1.1); g.fillStyle = colors.get(q.groupId) || PLAIN; body(q, 0); }
    return n;
  }
  zones(g, S, k) {
    g.beginPath(); for (const z of S.zones && S.zones.length ? S.zones : S.zone ? [S.zone] : []) { g.rect(z.x * k, z.y * k, z.w * k, z.h * k); for (const p of z.spots || []) { g.moveTo((p.x + p.r) * k, p.y * k); g.arc(p.x * k, p.y * k, p.r * k, 0, Math.PI * 2); } }
    g.fillStyle = OURS; g.globalAlpha = 0.2; g.fill(); g.globalAlpha = 0.75; g.strokeStyle = OURS; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1;
  }
}
