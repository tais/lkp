// Help from above, for trying things out. Everything here goes through actions.cheat(name, on).
// state.cheats: the switches that are on, and `off` when the campaign was started without cheats. An older save does not have that word.
import { h, setText, setClass, setAttr, setEnabled, show, onPress } from './dom.js';
import { icon } from './icons.js';
import { tip } from './tooltip.js';

const PRESS = [
  ['give', 'Give me 1,000 points', 'For squads, kits and replacements.'],
  ['heal', 'Heal and refill every task force', 'All of them that are not fighting. Free of charge.'],
  ['march', 'Finish the marches', 'Every task force on the road reaches the next town at once.'],
  ['win', 'Win this battle', 'The enemy here gives up and leaves the field.'],
];
const SWITCH = [
  ['points', 'Endless points', 'Your points never run out.'],
  ['support', 'Endless support', 'Everything you can call in is free in every battle.'],
  ['reveal', 'See every enemy', 'On the world map and in battle. Your men still have to find them.'],
  ['calm', 'Enemy stays home', 'He starts no new moves on the world map.'],
];

export class CheatPanel {
  constructor({ actions }) {
    this.open = false;
    this.button = tip(onPress(h('button.quiet.cheat-btn', { text: 'Cheats' }), () => this.toggle()), 'Points and other help, for trying things out.');
    this.presses = PRESS.map(([key, name, text]) => ({ key, el: tip(onPress(h('button.quiet', { text: name }), () => actions.cheat(key)), text) }));
    this.switches = SWITCH.map(([key, name, text]) => ({ key, el: tip(onPress(h('button.toggle', { role: 'switch' }, h('span.toggle-box'), h('span', { text: name })), () => actions.cheat(key, !(this.state.cheats || {})[key])), text) }));
    this.points = h('span.head-note');
    this.el = h('section.panel.cheats', { 'aria-label': 'Cheats', hidden: '' },
      h('header.panel-head', null, h('h2', { text: 'Cheats' }), this.points, onPress(h('button.head-btn', { html: icon('close'), 'aria-label': 'Close cheats' }), () => this.toggle(false))),
      h('div.cheat-list', null, ...this.switches.map(s => s.el)), h('div.cheat-list.presses', null, ...this.presses.map(p => p.el)));
  }
  toggle(on = !this.open) { this.open = on; show(this.el, on); setClass(this.button, 'is-on', on); }
  slow(state) {
    const none = !!(state.cheats || {}).off || !!(state.world && state.world.mission); show(this.button, !none); if (none && this.open) this.toggle(false); // chosen at the start of a campaign, for all of it. A single mission has none
    this.state = state; if (!this.open) return; const on = state.cheats || {}, own = state.world && state.world.sides.blue;
    for (const s of this.switches) { setClass(s.el, 'is-on', !!on[s.key]); setAttr(s.el, 'aria-checked', on[s.key] ? 'true' : 'false'); }
    for (const p of this.presses) if (p.key === 'win') setEnabled(p.el, !!state.battle && state.battle.phase === 'live');
    if (own) setText(this.points, on.points ? 'endless points' : `${Math.floor(own.points)} points`);
  }
}
