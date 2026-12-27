// The menu (Escape, or the button at the end of the top bar), and the parts it shares with the main menu on the title:
// how to play, the key list and the volume control.
import { ORDERS, SUPPORT } from '../data/units.js';
import { h, setText, setClass, setAttr, show, onPress } from './dom.js';
import { KEYS, SUPPORT_KEYS } from './keys.js';
import { PLACE_SIGNS } from './signs.js';
import { levelName, missionText, plural } from './format.js';

const HOW_TO = [
  ['In a battle', [
    ['Win', 'Attack: hold every flag for 25 seconds, before the time is up. Defend: keep one. A flag goes to whoever has twice the men there. Lose too many, and your side gives up.'],
    ['Command', 'Click or drag to select squads. Right click to move, or to fire on an enemy.'],
    ['Colours', 'Every order button shows its own.'],
    ['Where they go', [['stops', 'stops bullets'], ['hides', 'only hides'], ['both', 'both'], ['none', 'neither'], ['hides', 'on a squad: hidden']]],
    ['At the mouse', [['eye2', 'not noticed from afar, until they fire'], ['eye1', 'so so'], ['eye0', 'noticed soon'], ['', 'Metres: from how far']]],
    ['', [['shield2', 'covered towards the enemy'], ['shield1', 'partly'], ['shield0', 'hardly']]],
    ['Pause', 'Press Space. You can still give orders.'],
    ['Pale figures', 'Enemies as last seen. That can be old, or wrong.'],
  ]],
  ['In a campaign', [
    ['Win', 'Take the enemy capital, or hold most towns for 6 hours. The enemy can too.'],
    ['Troops', 'Press B to raise and refill them. Drag them to a town.'],
    ['Battles', 'Zoom in to lead one. Your lieutenant leads the rest.'],
    ['Supplies', 'Lorries bring them. A red line means the road is cut.'],
    ['In the air', 'A drone finds guns, a missile hits them. Patriots stop both.'],
  ], 'war-only'],
];
// Lines about the air war, for a campaign that has one, and lines about the war, which a single mission does not have. See .no-air and .no-war in style.css.
const AIR_ONLY = new Set(['In the air', 'Your drone, on the map']), WAR_ONLY = new Set(['Reinforcements', 'Send it to that town', 'Choose several task forces', 'Choose all of them in a box', 'Next battle', 'World map', 'Raise and refill troops']);
const line = what => (AIR_ONLY.has(what) ? { class: 'air-only', text: what } : WAR_ONLY.has(what) ? { class: 'war-only', text: what } : { text: what });
export const howTo = () => h('div.guide', null, ...HOW_TO.map(([title, lines, cls]) => h('section', { class: cls || null }, h('h3', { text: title }), h('dl', null, ...lines.flatMap(([a, b]) => [h('dt', line(a)), Array.isArray(b) ? h('dd', null, ...b.map(([sign, text]) => h('span.place-sign', null, sign && h('i', { html: PLACE_SIGNS[sign] }), text))) : h('dd', { ...line(a), text: b })])))));

const KEY_LIST = [
  ['Orders', [...Object.values(ORDERS).map(o => [o.key, o.name]), [KEYS.stop, 'Stop'], ['Shift click', 'Queue it after the current order'], [KEYS.hold, 'New orders wait for your go'], [KEYS.go, 'Go'], [KEYS.floor, 'Stay downstairs, or use every floor']]],
  ['Support', Object.keys(SUPPORT).map(k => [SUPPORT_KEYS[k], SUPPORT[k].name]).concat([['Shift, key', 'All guns that are ready, on one spot']])],
  ['In a battle', [[KEYS.situation, 'Situation'], [KEYS.help, 'Reinforcements'], [KEYS.lieutenant, 'Lieutenant leads, or you'], [KEYS.radio, 'Radio'], [KEYS.radar, 'Radar map']]],
  ['Mouse', [['Click, drag', 'Select squads'], ['Right click', 'Move, or fire on an enemy'], ['Double click', 'Select every squad of that kind'], ['D, drag', 'Defend, facing that way'], ['Right drag', 'Move the map'], ['Drag a force', 'Send it to that town'], ['Shift click', 'Choose several task forces'], ['Shift drag', 'Choose all of them in a box'], ['Scroll', 'Zoom']]],
  ['Everywhere', [[KEYS.pause, 'Pause'], [`${KEYS.slower}  ${KEYS.faster}`, 'Slower, faster'], ['1 to 0', 'Select a squad or a group, twice to go there'], ['Ctrl 1 to 9', 'Store the selection as a group'], [KEYS.begin, 'Begin the battle, or go to the chosen town'], [KEYS.nextBattle, 'Next battle'], [KEYS.world, 'World map'], [KEYS.forces || 'B', 'Raise and refill troops'], [KEYS.drone, 'Your drone, on the map'], [KEYS.clear, 'Hide the panels'], [KEYS.mute, 'Sound'], ['Esc', 'Cancel, then the menu']]],
  ['Replay', [[KEYS.enemies, 'Show enemies'], ['Esc', 'Continue']]],
];
// parts: only these, for the help of the main menu, which has less room and turns a page.
export const keyList = (parts = null) => h('div.key-list', null, ...KEY_LIST.filter(([title]) => !parts || parts.includes(title)).map(([title, keys]) => h('section', null, h('h3', { text: title }), h('dl', null, ...keys.flatMap(([k, what]) => [h('dt', { ...line(what), text: null }, h('kbd', { text: k })), h('dd', line(what))])))));

// Five steps instead of a slider: easier to hit, and you can tell somebody else which one you use.
const STEPS = [0, 0.25, 0.5, 0.75, 1];
export class Volume {
  constructor({ actions, state }) {
    this.steps = STEPS.map(v => onPress(h('button', { role: 'radio', text: `${v * 100}`, 'aria-label': v ? `Volume ${v * 100} percent` : 'Sound off' }), () => { actions.setVolume(v); if (v && state().muted) actions.toggleMute(); }));
    this.el = h('div.choice.volume', { role: 'radiogroup', 'aria-label': 'Volume, in percent' }, ...this.steps);
  }
  // Muted is not the same as volume 0: it remembers where the volume was.
  set({ volume = 1, muted = false } = {}) { this.steps.forEach((b, i) => { const on = muted ? !i : Math.abs(volume - STEPS[i]) < 0.13; setClass(b, 'is-on', on); setAttr(b, 'aria-checked', on ? 'true' : 'false'); }); }
}
export function toggle(text, fn) {
  const el = onPress(h('button.toggle', { role: 'switch' }, h('span.toggle-box'), h('span', { text })), fn);
  return { el, set: on => { setClass(el, 'is-on', on); setAttr(el, 'aria-checked', on ? 'true' : 'false'); } };
}

export class Menu {
  // edge: the screen edge setting, shared with the title screen.
  constructor({ actions, state }, edge) {
    this.edge = edge; this.local = false;
    this.set = on => { if (actions.menu) actions.menu(on); else this.local = on; };
    this.resume = onPress(h('button.primary.wide', { text: 'Resume' }), () => this.set(false));
    this.pages = { how: howTo(), keys: keyList() };
    this.tabs = [['how', 'How to play'], ['keys', 'Keys']].map(([key, text]) => ({ key, el: onPress(h('button.quiet', { text }), () => this.turn(key)) }));
    this.tips = toggle('Tips', () => actions.setTips(state().tips === false));
    this.edgePan = toggle('Move map at screen edge', () => edge.set(!edge.on));
    this.volume = new Volume({ actions, state });
    this.quit = onPress(h('button.quiet', { text: 'Save and quit to title' }), () => actions.toTitle());
    this.where = h('p.fine');
    this.el = h('div.menu', { hidden: '' }, h('section.panel.menu-card', { role: 'dialog', 'aria-label': 'Menu' },
      h('div.menu-side', null, h('h1', { text: 'Menu' }), this.where, this.resume, ...this.tabs.map(t => t.el), h('hr'), this.tips.el, this.edgePan.el, h('div.setting', null, h('span', { text: 'Volume' }), this.volume.el), h('hr'), this.quit),
      h('div.menu-page', null, this.pages.how, this.pages.keys)));
    this.el.addEventListener('click', e => { if (e.target === this.el) this.set(false); });
    this.turn('how');
  }
  turn(key) { for (const t of this.tabs) { const on = t.key === key; setClass(t.el, 'is-on', on); setAttr(t.el, 'aria-pressed', on ? 'true' : 'false'); show(this.pages[t.key], on); } }
  get isOpen() { return !this.el.hasAttribute('hidden'); }
  fast(state, possible) {
    const open = possible && !!(state.menuOpen ?? this.local), was = this.isOpen; show(this.el, open);
    if (open !== was) { if (open) this.resume.focus({ preventScroll: true }); else if (this.el.contains && this.el.contains(document.activeElement)) document.activeElement.blur(); }
    if (!open) return;
    const { world } = state;
    setText(this.where, world.mission ? `${missionText(world.mission, world.territory(world.mission.at).name)}.` : `Day ${Math.floor(world.time / 24) + 1}, ${world.territories.filter(t => t.owner === 'blue').length} of ${world.territories.length} towns, ${levelName(state.level || world.level).toLowerCase()} level${world.air ? ', air war' : ''}, seed ${world.seed}.`); setClass(this.el, 'no-air', !world.air); setClass(this.el, 'no-war', !!world.mission);
    this.tips.set(state.tips !== false); this.edgePan.set(this.edge.on); this.volume.set(state);
  }
}
