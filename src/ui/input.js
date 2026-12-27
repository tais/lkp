// Mouse, wheel, trackpad and keyboard on the canvas, turned into plain handler calls.
//
//   onClick(sx, sy, mods)   onDouble(sx, sy)   onContext(sx, sy, mods)   onMove(sx, sy)
//   mods of a click count from press to release. press.mods are those of the press
//   onBoxMove(rect | null, press) while dragging a box, then onBox(x0, y0, x1, y1, mods, press) with x0 <= x1 and
//                           y0 <= y1. press = { x0, y0, x, y } is the drag as it was made, from start to end. When the
//                           drag is called off there is no onBox, and the last onBoxMove(null, null) has no press either
//   onPan(dx, dy)           how far the picture should move on screen, in CSS pixels
//   onZoom(sx, sy, factor)  factor above 1 zooms in, around the cursor
//   onKey(code, mods, event)
//
// All positions are CSS pixels relative to the canvas. mods = { shift, ctrl, alt, meta }.

// No hand is perfectly still, least of all in a hurry. A short press may slip further than a long one and still be a click.
const STILL = 6, SLIP = 14, QUICK_MS = 400; // pixels, pixels, and how long a press counts as short
const DOUBLE_MS = 330, DOUBLE_PX = 10;
const LINE = 33, PAGE = 400; // wheel deltas that are not in pixels
const WHEEL_ZOOM = 0.0024, PINCH_ZOOM = 0.012, MAX_STEP = 260;
const ZOOM_EASE = 16;      // higher settles faster
const PAN_SPEED = 950, EDGE = 3;
const ARROWS = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

export function isTyping(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === 'INPUT') return !['checkbox', 'radio', 'button', 'range', 'submit'].includes((el.type || 'text').toLowerCase());
  return tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}
// Something the keyboard can operate by itself: Space and Enter belong to it, not to the game.
export function isControl(el) {
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toUpperCase();
  return tag === 'BUTTON' || tag === 'INPUT' || tag === 'A' || tag === 'SUMMARY' || (!!el.getAttribute && el.getAttribute('role') === 'button');
}
// Letters, plus and minus follow what is printed on the key, so "Q" is Q on every keyboard layout. Everything else goes
// by position, and so does the number row: on a French keyboard the 6 types a minus. The key left of 1 is reported as
// Tab: it cycles battles, while the real Tab key keeps moving the keyboard focus.
const PRINTED = { '+': 'Equal', '=': 'Equal', '-': 'Minus' };
export function keyCode(e) {
  if (e.key && /^[a-z]$/i.test(e.key)) return 'Key' + e.key.toUpperCase();
  if (PRINTED[e.key] && !/^Digit/.test(e.code || '')) return PRINTED[e.key];
  if (e.code === 'Backquote' || e.code === 'IntlBackslash') return 'Tab';
  if (e.code === 'NumpadEnter') return 'Enter';
  return e.code || '';
}
const mods = e => ({ shift: !!e.shiftKey, ctrl: !!e.ctrlKey, alt: !!e.altKey, meta: !!e.metaKey });
// Shift held at the press or at the release: a finger that comes off the key a moment before the mouse button still meant it.
const held = (d, e) => { const at = mods(e); for (const k in at) at[k] ||= d.mods[k]; return at; };

export class Input {
  // panels: the element that holds the interface. Pinching over a panel must not zoom the whole page either.
  constructor(canvas, handlers, { win = window, edgePan = false, panels = null } = {}) {
    this.canvas = canvas; this.h = handlers; this.win = win; this.edgePan = edgePan;
    this.isMac = /mac/i.test((win.navigator && (win.navigator.platform || win.navigator.userAgent)) || '');
    this.press = null;        // { id, button, x0, y0, x, y, at (ms), mode: 'wait' | 'box' | 'pan', mods }
    this.lastClick = null;    // for double clicks
    this.space = null;        // { used } while the space bar is down
    this.arrows = new Set(); this.mouse = { x: 0, y: 0, over: false };
    this.shift = false;       // the key is down, also between two clicks
    this.zoomLeft = 0; this.frame = 0; this.lastFrame = 0; this.off = [];
    const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); this.off.push(() => target.removeEventListener(type, fn, opts)); };
    if (canvas.style) canvas.style.touchAction = 'none';
    on(canvas, 'pointerdown', e => this.down(e)); on(canvas, 'pointermove', e => this.move(e));
    on(canvas, 'pointerup', e => this.up(e)); on(canvas, 'pointercancel', () => this.cancelPress()); on(canvas, 'lostpointercapture', () => this.cancelPress());
    on(canvas, 'pointerleave', () => { this.mouse.over = false; if (!this.press) this.call('onLeave'); });
    on(canvas, 'contextmenu', e => e.preventDefault());
    on(canvas, 'wheel', e => this.wheel(e), { passive: false });
    // Safari sends its own pinch events; without this the whole page would zoom.
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) on(canvas, t, e => this.gesture(e));
    if (panels) {
      on(panels, 'wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
      for (const t of ['gesturestart', 'gesturechange', 'gestureend']) on(panels, t, e => e.preventDefault());
    }
    for (const [t, fn] of [['keydown', e => this.keydown(e)], ['keyup', e => this.keyup(e)]]) on(win, t, e => { this.shift = !!e.shiftKey; fn(e); });
    on(win, 'blur', () => this.release());
    if (win.document) on(win.document, 'visibilitychange', () => { if (win.document.hidden) this.release(); });
  }
  destroy() { this.release(); for (const fn of this.off) fn(); this.off = []; }
  setEdgePan(on) { this.edgePan = !!on; if (on) this.wake(); }
  call(name, ...args) { const fn = this.h[name]; if (fn) fn(...args); }
  at(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  // ---------- mouse ----------
  down(e) {
    if (this.press) return; // a second button during a drag changes nothing
    const p = this.at(e), doc = this.win.document, active = doc && doc.activeElement;
    // Clicking the map takes the keyboard back from whatever panel had it.
    if (active && active !== this.canvas && active !== doc.body && active.blur) active.blur();
    let button = e.button; if (button === 0 && e.ctrlKey && this.isMac) button = 2; // control click is a right click on a Mac
    if (button > 2) return;
    this.press = { id: e.pointerId, button, x0: p.x, y0: p.y, x: p.x, y: p.y, at: this.time(), mods: mods(e), mode: button === 0 && this.space ? 'pan' : 'wait' };
    if (button === 1) { this.press.mode = 'pan'; e.preventDefault(); }
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* the pointer may already be gone */ }
  }
  slipped(d, p) { const far = Math.hypot(p.x - d.x0, p.y - d.y0); return far >= SLIP || (far >= STILL && this.time() - d.at >= QUICK_MS); }
  move(e) {
    const p = this.at(e), d = this.press; this.shift = !!e.shiftKey; this.mouse.x = p.x; this.mouse.y = p.y; this.mouse.over = true;
    if (this.edgePan && this.edgeDir()) this.wake();
    this.call('onMove', p.x, p.y);
    if (!d || e.pointerId !== d.id) return;
    if (d.mode === 'wait' && this.slipped(d, p)) d.mode = d.button === 0 && !this.space ? 'box' : 'pan';
    if (d.mode === 'pan') this.drag(d, p);
    else if (d.mode === 'box') this.drawBox(d, p);
  }
  drawBox(d, p) { d.x = p.x; d.y = p.y; this.call('onBoxMove', this.rect(d, p), d); }
  // d.x and d.y stay where the map was last moved to, so what was held back while it might still be a click is caught up.
  drag(d, p) {
    const dx = p.x - d.x, dy = p.y - d.y; d.x = p.x; d.y = p.y;
    if (dx || dy) { if (this.space) this.space.used = true; this.call('onPan', dx, dy); }
  }
  up(e) {
    const d = this.press; if (!d || e.pointerId !== d.id) return;
    const p = this.at(e); this.press = null; // first, because releasing the capture calls cancelPress
    try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    if (d.mode === 'wait' && this.slipped(d, p)) { d.mode = d.button === 0 ? 'box' : 'pan'; if (d.mode === 'box') this.drawBox(d, p); }
    if (d.mode === 'box') { const r = this.rect(d, p); d.x = p.x; d.y = p.y; this.call('onBoxMove', null, d); this.call('onBox', r.x0, r.y0, r.x1, r.y1, held(d, e), d); this.lastClick = null; return; }
    if (d.mode === 'pan') { this.drag(d, p); return; }
    // A hand that slipped had already aimed when it pressed. Otherwise the click is where the mouse is, as the picture shows.
    const { x, y } = Math.hypot(p.x - d.x0, p.y - d.y0) < STILL ? p : { x: d.x0, y: d.y0 };
    if (d.button === 2) { this.call('onContext', x, y, held(d, e)); return; }
    if (d.button !== 0) return;
    const t = this.time(), c = this.lastClick;
    if (c && t - c.t < DOUBLE_MS && Math.hypot(x - c.x, y - c.y) < DOUBLE_PX) { this.lastClick = null; this.call('onDouble', x, y); return; }
    this.lastClick = { t, x, y }; this.call('onClick', x, y, held(d, e));
  }
  rect(d, p) { return { x0: Math.min(d.x0, p.x), y0: Math.min(d.y0, p.y), x1: Math.max(d.x0, p.x), y1: Math.max(d.y0, p.y) }; }
  cancelPress() { const d = this.press; this.press = null; if (d && d.mode === 'box') this.call('onBoxMove', null, null); }
  time() { return this.win.performance ? this.win.performance.now() : Date.now(); }

  // ---------- zoom ----------
  // Wheel notches arrive in jumps and trackpads in a stream; both feed the same easing, so both feel smooth.
  wheel(e) {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? PAGE : 1; let d = e.deltaY || (e.shiftKey ? e.deltaX : 0);
    d = Math.max(-MAX_STEP, Math.min(MAX_STEP, d * unit)); if (!d) return;
    const p = this.at(e); this.mouse.x = p.x; this.mouse.y = p.y;
    this.zoomLeft -= d * (e.ctrlKey ? PINCH_ZOOM : WHEEL_ZOOM);
    this.wake();
  }
  gesture(e) {
    e.preventDefault(); const s = e.scale || 1;
    if (e.type === 'gesturechange' && this.pinch) { const p = Number.isFinite(e.clientX) ? this.at(e) : this.mouse; this.call('onZoom', p.x, p.y, s / this.pinch); }
    this.pinch = e.type === 'gestureend' ? 0 : s;
  }

  // ---------- keys ----------
  keydown(e) {
    if (isTyping(e.target)) return;
    const code = keyCode(e);
    if (code === 'Space') {
      if (isControl(e.target)) return;
      e.preventDefault(); if (!this.space) this.space = { used: false }; return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.repeat && this.h.keeps && this.h.keeps(code)) { e.preventDefault(); this.call('onKey', code, mods(e), e); return; } // the few the game needs for itself
    if (e.metaKey || e.ctrlKey || e.altKey) return; // browser and system shortcuts
    if (ARROWS[code]) {
      if (e.target && e.target.type === 'range') return;
      e.preventDefault(); this.arrows.add(code); this.fastPan = e.shiftKey; this.wake(); return;
    }
    if (e.code === 'Tab' || e.repeat || e.defaultPrevented) return; // a key the interface has already used
    if (code === 'Enter' && isControl(e.target)) return;
    if (code === 'Slash' || code === 'Quote' || code === 'Tab') e.preventDefault(); // quick find in some browsers
    this.call('onKey', code, mods(e), e);
  }
  keyup(e) {
    const code = keyCode(e);
    if (/^(Meta|OS)/.test(e.code)) { this.arrows.clear(); this.space = null; } // a Mac does not tell when a key comes up while Cmd is down, and the map would run on for ever
    this.arrows.delete(code); this.fastPan = e.shiftKey;
    if (code === 'Space' && this.space) { const used = this.space.used; this.space = null; if (!used) { e.preventDefault(); this.call('onKey', 'Space', mods(e), e); } }
  }
  // The window lost focus: nothing may stay pressed.
  release() { this.cancelPress(); this.space = null; this.shift = false; this.arrows.clear(); this.zoomLeft = 0; this.lastClick = null; this.pinch = 0; this.mouse.over = false; }

  // ---------- a small loop that only runs while something is moving ----------
  edgeDir() {
    if (!this.edgePan || !this.mouse.over || this.press) return null;
    const r = this.canvas.getBoundingClientRect(), { x, y } = this.mouse;
    const dx = x <= EDGE ? 1 : x >= r.width - 1 - EDGE ? -1 : 0, dy = y <= EDGE ? 1 : y >= r.height - 1 - EDGE ? -1 : 0;
    return dx || dy ? [dx, dy] : null;
  }
  wake() { if (!this.frame) { this.lastFrame = 0; this.frame = this.win.requestAnimationFrame(t => this.tick(t)); } }
  tick(now) {
    this.frame = 0; const dt = this.lastFrame ? Math.min(0.05, (now - this.lastFrame) / 1000) : 1 / 60;
    if (this.zoomLeft) {
      let part = this.zoomLeft * (1 - Math.exp(-dt * ZOOM_EASE)); if (Math.abs(this.zoomLeft) < 0.002) part = this.zoomLeft;
      this.zoomLeft = part === this.zoomLeft ? 0 : this.zoomLeft - part;
      this.call('onZoom', this.mouse.x, this.mouse.y, Math.exp(part));
    }
    let dx = 0, dy = 0; for (const a of this.arrows) { dx += ARROWS[a][0]; dy += ARROWS[a][1]; }
    const edge = this.edgeDir(); if (edge) { dx += edge[0]; dy += edge[1]; }
    if (dx || dy) { const k = PAN_SPEED * dt * (this.fastPan ? 2 : 1) / (dx && dy ? Math.SQRT2 : 1); this.call('onPan', Math.sign(dx) * k, Math.sign(dy) * k); }
    if (this.zoomLeft || this.arrows.size || edge) { this.frame = this.win.requestAnimationFrame(t => this.tick(t)); this.lastFrame = now; }
  }
}
