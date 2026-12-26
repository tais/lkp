// Runs the real Game in Node against a stand-in DOM, driven by real mouse and key events. Used by game.test.js.
import { installDom } from './ui.dom.js';
const { win, doc, store } = installDom();
const noop = () => {};
class Ctx { constructor(c) { this.canvas = c; this.globalAlpha = 1; this.m = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; }
  measureText(s) { return { width: String(s).length * 6 }; } getTransform() { return this.m; } setTransform(a, b, c, d, e, f) { this.m = { a, b, c, d, e, f }; }
  createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; } getImageData(x, y, w, h) { return this.createImageData(w, h); }
  createPattern() { return { setTransform: noop }; } createLinearGradient() { return { addColorStop: noop }; } createRadialGradient() { return { addColorStop: noop }; } }
for (const k of 'save restore translate scale rotate moveTo lineTo quadraticCurveTo bezierCurveTo arc arcTo ellipse rect roundRect beginPath closePath clip fill stroke fillRect strokeRect clearRect fillText strokeText setLineDash drawImage putImageData transform'.split(' ')) Ctx.prototype[k] = noop;
const mk = doc.createElement;
doc.createElement = t => { const e = mk(t); if (t === 'canvas') { e.width = 300; e.height = 150; e.getContext = () => (e.c2 ||= new Ctx(e)); } return e; };
Object.assign(globalThis, { innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1, addEventListener: win.addEventListener, requestAnimationFrame: win.requestAnimationFrame, matchMedia: () => ({ matches: false }) });
const canvas = doc.createElement('canvas'); canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1440, bottom: 900, width: 1440, height: 900 });
const root = doc.createElement('div'); doc.body.append(canvas, root);
store.set('lkp.edge', '1'); // the box 'move the map at the screen edge' was ticked on an earlier visit
export const errors = []; const ce = console.error; console.error = (...a) => { errors.push(String((a[0] && a[0].stack) || a[0])); ce(...a); };
const { Game } = await import('../src/game.js');
export const game = new Game(canvas, root); game.waitForMe = false; // most tests want the clock to run on
let clock = 1000;
export const toasts = []; { const t = game.ui.toast.bind(game.ui); game.ui.toast = (x, k) => { toasts.push(x); t(x, k); }; }
export const frames = (n, ms = 100) => { for (let i = 0; i < n; i++) { clock += ms; win.clock = clock; win.runFrame(clock); } };
export const until = (fn, max = 5000) => { for (let i = 0; i < max; i++) { if (fn()) return i; frames(1); } return -1; };
const ev = (t, x, y, button, o) => canvas.dispatch(t, { clientX: x, clientY: y, pointerId: 1, button, ...o });
export const move = (x, y) => ev('pointermove', x, y, -1);
export const click = (x, y, o = {}) => { frames(5); move(x, y); ev('pointerdown', x, y, 0, o); ev('pointerup', x, y, 0, o); };
export const drag = (x, y, x1, y1, o = {}) => { move(x, y); ev('pointerdown', x, y, 0, o); move(x1, y1); ev('pointerup', x1, y1, 0, o); };
export const right = (x, y, o = {}) => { move(x, y); ev('pointerdown', x, y, 2, o); ev('pointerup', x, y, 2, o); };
export const key = (code, k = '', o = {}) => { win.dispatch('keydown', { code, key: k, ...o }); win.dispatch('keyup', { code, key: k, ...o }); };
export const at = (f, x, y) => { const c = game.camera, s = c.zoom / 40, { w, h } = f.battle.map; return [(f.territory.x - c.x) * c.zoom + c.w / 2 + (x - w / 2) * s, (f.territory.y - c.y) * c.zoom + c.h / 2 + (y - h / 2) * s]; }; // fields differ in size
export const start = (seed = 11) => { frames(3); game.ui.title.seed.value = String(seed); game.ui.title.form.dispatch('submit'); frames(2); if (game.paused) game.actionsRef.togglePause(); until(() => game.fights.size > 0); return [...game.fights.values()][0]; };
export const second = not => { const w = game.world, b = w.groups.find(g => g.side === 'blue' && !g.inBattle && !g.move && g.territoryId !== not), r = w.groups.find(g => g.side === 'red' && !g.inBattle), t = w.territory(b.territoryId);
  r.move = null; r.territoryId = t.id; w.startBattle(t.id, 'red', t.neighbors[0]); game.worldEvents(w.drainEvents()); return game.fights.get(t.id); };
export const enter = f => { game.actionsRef.focusBattle(f.territory.id); frames(25); if (game.fight !== f) throw new Error(`could not enter ${f.territory.name}`); };
export const end = f => { f.battle.command('red', { type: 'withdraw' }); for (const q of f.battle.squadsOf('red')) q.active = false; };
export { win, doc, store, canvas, root };
