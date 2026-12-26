// One shared tooltip. tip(el, content) registers an element; content is a string, an object or a function
// returning either, so a tooltip can show live values: { title, key, text, note, tone }.
import { h, setText, setClass, show } from './dom.js';

const DELAY = 380;
const contents = new WeakMap();

export function tip(el, content) { contents.set(el, content); return el; }
// For a button that opens something next to it: once that is open the tip would only lie over it.
const isOpen = el => el.hasAttribute('aria-haspopup') && el.getAttribute('aria-expanded') === 'true';
// Why something cannot be pressed, in the words of its own tooltip.
export function reasonFor(el) { let c = contents.get(el); if (typeof c === 'function') c = c(); return !c ? '' : typeof c === 'string' ? c : c.note || c.text || ''; }

export class Tooltip {
  constructor(root) {
    this.title = h('span.tip-title'); this.key = h('kbd');
    this.text = h('div.tip-text'); this.note = h('div.tip-note');
    this.el = h('div.tip', { role: 'tooltip', id: 'tooltip', hidden: '' }, h('div.tip-head', null, this.title, this.key), this.text, this.note);
    this.root = root; root.append(this.el);
    this.target = null; this.timer = 0; this.open = false; this.age = 0;
    // A panel that appears under a mouse that lies still also sends pointerover. Nobody is pointing at it, so a tip
    // waits for the mouse to move.
    const point = e => { if (e.pointerType !== 'touch') this.aim(this.find(e.target), DELAY); };
    root.addEventListener('pointerover', e => { this.still = e.clientX !== undefined && e.clientX === this.x && e.clientY === this.y; if (!this.still) point(e); else if (this.find(e.target) !== this.target) this.hide(); });
    window.addEventListener('pointermove', e => { this.x = e.clientX; this.y = e.clientY; if (this.still) { this.still = false; point(e); } });
    root.addEventListener('pointerleave', () => { this.still = false; this.hide(); });
    root.addEventListener('pointerdown', () => this.hide());
    root.addEventListener('focusin', e => { if (e.target.matches && e.target.matches(':focus-visible')) this.aim(this.find(e.target), 0); });
    root.addEventListener('focusout', () => this.hide());
  }
  find(node) {
    for (let n = node; n && n !== this.root; n = n.parentNode) if (contents.has(n)) return n;
    return null;
  }
  aim(el, delay) {
    if (el === this.target) return;
    const wasOpen = this.open; this.hide(); this.target = el;
    if (!el) return;
    // Moving from one button to the next shows the next tip at once.
    if (!delay || wasOpen) this.reveal(); else this.timer = setTimeout(() => this.reveal(), delay);
  }
  hide() {
    clearTimeout(this.timer);
    if (this.open) { show(this.el, false); if (this.target) this.target.removeAttribute('aria-describedby'); }
    this.open = false; this.target = null;
  }
  fill() {
    let c = contents.get(this.target); if (typeof c === 'function') c = c();
    if (!c || isOpen(this.target)) return false;
    if (typeof c === 'string') c = { text: c };
    setText(this.title, c.title || ''); show(this.title.parentNode, !!(c.title || c.key));
    setText(this.key, c.key || ''); show(this.key, !!c.key);
    setText(this.text, c.text || ''); show(this.text, !!c.text);
    setText(this.note, c.note || ''); show(this.note, !!c.note); setClass(this.note, 'warn', c.tone === 'warn');
    return true;
  }
  reveal() {
    if (!this.target || !this.fill()) return;
    show(this.el, true); this.open = true; this.age = 0;
    this.target.setAttribute('aria-describedby', 'tooltip');
    this.place();
  }
  place() {
    const a = this.target.getBoundingClientRect(), b = this.el.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight, gap = 8;
    let x = a.left + a.width / 2 - b.width / 2, y = a.top - b.height - gap;
    // Tall rows in the side panels get their tip beside them, so it never hides the row below.
    // On the rail at the left edge every tip stands beside the whole rail, so it never hides the tiles around the one you point at.
    const near = c => this.target.closest && this.target.closest(c), rail = near('.rail'), cards = near('.sel'); // over the whole panel, never on the card beside it
    if (rail) { x = rail.getBoundingClientRect().right + gap; y = a.top; }
    else if (a.width > 150 && !cards && a.right + gap + b.width < W) { x = a.right + gap; y = a.top; }
    else if (a.width > 150 && !cards && a.left - gap - b.width > 0) { x = a.left - gap - b.width; y = a.top; }
    else if (cards) y = cards.getBoundingClientRect().top - b.height - gap;
    else if (y < 4) y = a.bottom + gap;
    this.el.style.left = `${Math.round(Math.max(4, Math.min(W - b.width - 4, x)))}px`;
    this.el.style.top = `${Math.round(Math.max(4, Math.min(H - b.height - 4, y)))}px`;
  }
  // Keeps live values fresh; called at the slow refresh rate.
  refresh() {
    if (!this.open) return;
    const gone = !this.target.isConnected || (this.target.getClientRects && !this.target.getClientRects().length);
    if (gone || !this.fill()) this.hide();
  }
}
