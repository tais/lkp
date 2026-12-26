// A clean view of the map: every panel folds to its title, cards can be closed, and one key clears the screen.
import { h, setClass, setAttr, setHtml, onPress, remember, recall } from './dom.js';
import { icon } from './icons.js';
import { tip } from './tooltip.js';

export class Tidy {
  constructor(hud) { this.hud = hud; this.bare = false; this.button = null; }
  // The top bar button and the H key.
  makeButton() {
    this.button = tip(onPress(h('button.square', { html: icon('panels') }), () => this.toggle()), () => ({ title: this.bare ? 'Show panels' : 'Clear the view', key: 'H', text: this.bare ? 'Brings the panels back.' : 'Only the top bar stays. Every key keeps working.' }));
    this.paint(); return this.button;
  }
  toggle(on = !this.bare) { this.bare = on; this.paint(); }
  paint() { setClass(this.hud, 'is-bare', this.bare); if (this.button) { setClass(this.button, 'is-on', this.bare); setAttr(this.button, 'aria-label', this.bare ? 'Show panels' : 'Clear the view'); setAttr(this.button, 'aria-pressed', this.bare ? 'true' : 'false'); } }
  // A small arrow in the title of a panel. What you folded stays folded, also next time.
  fold(panel, key, name) {
    const head = panel.querySelector('.panel-head'), btn = h('button.head-btn'); let shut = recall(`fold.${key}`) === '1';
    let tucked = false; const folded = () => shut || tucked;
    const paint = () => { const f = folded(); setClass(panel, 'is-folded', f); setHtml(btn, icon(f ? 'collapse' : 'expand')); setAttr(btn, 'aria-label', `${f ? 'Open' : 'Fold'} ${name}`); setAttr(btn, 'aria-expanded', f ? 'false' : 'true'); };
    onPress(btn, () => { shut = !folded(); tucked = false; remember(`fold.${key}`, shut ? '1' : '0'); paint(); });
    tip(btn, () => (folded() ? 'Open this panel.' : 'Fold this panel. Press H to clear everything.')); head.append(btn); paint();
    return on => { if (tucked !== on) { tucked = on; paint(); } }; // folded because something else needs the room: not his choice, so it is not remembered, and the arrow opens it
  }
  close(panel, name, fn) { panel.querySelector('.panel-head').append(tip(onPress(h('button.head-btn', { html: icon('close'), 'aria-label': `Close ${name}` }), fn), 'Close.')); }
}
