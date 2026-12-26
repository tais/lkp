// Dialogs under their button in the top bar: one at a time, and the battle runs on behind them. A click beside it, Escape or the button closes it.
import { setAttr, setClass, setStyle, show } from './dom.js';

export class Dialogs {
  constructor() {
    this.items = new Map(); this.open = null; // the name of the one that is open
    // The click itself still does its work: whoever goes back to the map does not have to click twice.
    window.addEventListener('pointerdown', e => { const d = this.items.get(this.open); if (d && !inside(d.el, e.target) && !d.buttons.some(b => inside(b, e.target))) this.close(); }, true);
    window.addEventListener('resize', () => this.place());
  }
  // buttons: the first one is where the dialog hangs, the others open it as well.
  add(name, el, buttons) {
    this.items.set(name, { el, buttons }); setAttr(el, 'role', 'dialog'); setClass(el, 'dialog', true); show(el, false);
    for (const b of buttons) { setAttr(b, 'aria-haspopup', 'dialog'); setAttr(b, 'aria-expanded', 'false'); }
  }
  toggle(name, on = this.open !== name) { this.set(on ? name : null); }
  close() { const was = this.open; this.set(null); return was !== null; }
  set(name) {
    if (name === this.open) return; this.open = name;
    for (const [key, { el, buttons }] of this.items) { const on = key === name; show(el, on); if (!on) setStyle(el, 'left', ''); // the radio is a panel on the map as well, and has a place of its own there
      for (const b of buttons) { setClass(b, 'is-open', on); setAttr(b, 'aria-expanded', on ? 'true' : 'false'); } }
    this.place();
  }
  place() {
    const d = this.items.get(this.open); if (!d) return;
    const a = d.buttons[0].getBoundingClientRect(), w = d.el.getBoundingClientRect().width, W = window.innerWidth;
    setStyle(d.el, 'left', `${Math.round(Math.max(6, Math.min(W - w - 6, a.left)))}px`);
  }
}
const inside = (el, node) => { for (let n = node; n; n = n.parentNode) if (n === el) return true; return false; };
