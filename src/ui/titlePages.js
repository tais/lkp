// The pages behind the main menu: a new campaign, a single mission and the help. Each has `el`, `rows()` for the arrow keys, one line of the
// page after the other, and `first`, the button that Enter presses when nobody has chosen anything else.
import { hashSeed } from '../core/rng.js';
import { h, setText, setClass, setAttr, show, onPress } from './dom.js';
import { icon, unitIcon } from './icons.js';
import { MENU_SIGNS } from './signs.js';
import { howTo, keyList, toggle } from './menu.js';
import { LEVELS, SIZES } from '../world/world.js';
import { COUNT } from '../world/rules.js';
import { MISSION, DEFAULT_MISSION, missionForces } from '../world/mission.js';
import { UNIT_TYPES } from '../data/units.js';
import { cap, plural, savedText, missionWord } from './format.js';

// Words work as seeds too, so players can share "ardennes" instead of a number.
export function parseSeed(text) {
  const t = String(text ?? '').trim();
  if (!t) return randomSeed();
  return /^\d{1,9}$/.test(t) && Number(t) > 0 ? Number(t) : (hashSeed(t.toLowerCase()) % 899999999) + 1;
}
export const randomSeed = () => 1000 + Math.floor(Math.random() * 899000);

// A few options of which one is on: a word in front, then the buttons. options: [{ key, name, sign, say }]. look(option) while the mouse is over one.
export class Choice {
  constructor(label, options, { pick = () => {}, look = () => {}, cls = '' } = {}) {
    this.label = label; this.options = options; this.told = pick; this.value = null;
    this.buttons = options.map(o => { const b = onPress(h('button', { role: 'radio', html: o.sign || null }, o.sign ? h('span', { text: o.name }) : null), () => this.pick(o.key, true)); if (!o.sign) setText(b, o.name); b.addEventListener('pointerenter', () => look(o)); b.addEventListener('pointerleave', () => look(null)); return b; });
    this.el = h('div.pick', { class: cls }, h('h3', { text: label }), h('div.choice', { role: 'radiogroup', 'aria-label': label }, ...this.buttons)); this.pick(options[0].key);
  }
  get option() { return this.options.find(o => o.key === this.value); }
  // What does not exist leaves things as they are.
  pick(key, byHand = false) {
    if (!this.options.some(o => o.key === key)) return; this.value = key;
    this.options.forEach((o, i) => { const on = o.key === key, b = this.buttons[i]; setClass(b, 'is-on', on); setAttr(b, 'aria-checked', on ? 'true' : 'false'); setAttr(b, 'tabindex', on ? '0' : '-1'); }); // Tab goes from row to row, the arrows go through a row
    if (byHand) this.told(this.option);
  }
  get row() { return { list: this.buttons, at: () => this.buttons[this.options.indexOf(this.option)], go: i => this.pick(this.options[i].key, true) }; }
}
// On a phone, or in a very small window, the first press on Start says what the game needs, and the second one goes on all the same.
const NEEDS = 'You need a computer with a mouse to play this.';
export const askFirst = (page, on) => { show(page.needs, on); setText(page.first, on ? 'Start anyway' : 'Start'); };
export const row = (...list) => ({ list, at: () => list.find(el => !el.hasAttribute('hidden')) });
const onOff = (off, on) => [{ key: false, name: 'Off', say: off }, { key: true, name: 'On', say: on }];

// ---------- a new campaign ----------
const SLOW = { easy: ', and slow officers', hard: '. He attacks early and often' }; // the numbers come from the table of the world, so what you read is what you get
const levelLine = key => `${cap(COUNT[LEVELS[key].groups].toLowerCase())} enemy groups for every three of yours${SLOW[key] || ''}.`;
const sizeLine = ({ towns, need, desc }) => `${towns} towns, ${need} to win. ${desc.split('. ').pop()}`;
const SEED = { label: 'Seed', name: '', say: 'A number or a word. The same seed always gives the same world.' };

export class CampaignPage {
  constructor({ actions, start }) {
    this.name = 'New campaign'; const choice = (label, options, cls) => new Choice(label, options.map(o => ({ ...o, label })), { cls, pick: o => this.tell(o), look: o => this.tell(o, true) });
    this.level = choice('Level', Object.keys(LEVELS).map(key => ({ key, name: LEVELS[key].name, say: levelLine(key) })), 'level-row'); this.size = choice('Map', Object.keys(SIZES).map(key => ({ key, name: SIZES[key].name, say: sizeLine(SIZES[key]) })), 'size-row');
    this.air = choice('Air war', onOff('No drones, no missiles.', 'Drones find guns, missiles hit them, Patriots stop both.'), 'air-row');
    this.cheats = choice('Cheats', onOff('None in this campaign, and not later either.', 'A button at the top gives points, support and sight.'), 'cheat-row');
    this.seed = h('input', { type: 'text', id: 'seed', autocomplete: 'off', spellcheck: 'false', maxlength: '24' }); this.seed.addEventListener('focus', () => this.tell(SEED));
    this.dice = onPress(h('button.square', { html: icon('dice'), 'aria-label': 'Another seed' }), () => { this.seed.value = String(randomSeed()); this.tell(SEED); });
    this.what = h('strong'); this.say = h('span'); this.line = h('p.choice-line', { id: 'choice-line' }, this.what, ' ', this.say);
    this.warning = h('p.fine.warn', { hidden: '' });
    const undo = older => { const text = h('span'), back = onPress(h('button.quiet', { text: 'Bring it back' }), () => { if (actions.undoNewGame) actions.undoNewGame(older); }); return { text, back, el: h('div.undo.fine', { hidden: '' }, text, back) }; };
    this.last = undo(false); this.older = undo(true); this.needs = h('p.fine.warn', { text: NEEDS, hidden: '' }); // the last one that was replaced, and the longest of those before it
    this.first = h('button.primary.start', { type: 'submit', text: 'Start' });
    this.el = this.form = h('form.title-page.new-game', { 'aria-label': 'New campaign', hidden: '', on: { submit: e => { e.preventDefault(); start(parseSeed(this.seed.value), this.level.value, this.size.value, this.air.value, this.cheats.value); } } },
      this.level.el, this.size.el, this.air.el, this.cheats.el, h('div.pick.seed-row', null, h('label', { for: 'seed', text: 'Seed' }), h('div.seed-box', null, this.seed, this.dice)), this.line, h('div.page-end', null, this.last.el, this.older.el, this.warning, this.needs, h('div.start-row', null, this.first)));
  }
  // One line for all of it: what you chose last, or what the mouse is on.
  tell(o, passing = false) { if (o && !passing) this.told = o; const now = o || this.told; setText(this.what, `${now.label}${now.name ? `, ${now.name.toLowerCase()}` : ''}.`); setText(this.say, now.say); }
  open({ canContinue, previous, older, seed, level, size, air, cheats }) {
    this.seed.value = String(seed); this.level.pick('normal'); this.level.pick(level); this.size.pick('normal'); this.size.pick(size); this.air.pick(!!air); this.cheats.pick(!!cheats); this.tell(this.level.option);
    show(this.warning, canContinue); const gone = previous && older && (previous.hours < older.hours ? previous : older); // there is room for two, see Shelf.replace()
    setText(this.warning, `This replaces your saved campaign. You can bring it back here.${gone ? ` Seed ${gone.seed} is then gone for good.` : ''}`);
    for (const [r, was] of [[this.last, previous], [this.older, older]]) { show(r.el, !!was); if (was) setText(r.text, `Replaced: ${savedText(was).replace('Day', 'day')}`); }
  }
  rows() { return [this.level.row, this.size.row, this.air.row, this.cheats.row, row(this.seed, this.dice), ...[this.last, this.older].filter(r => !r.el.hasAttribute('hidden')).map(r => row(r.back)), row(this.first)]; }
}

// ---------- a single mission ----------
const ROWS = { place: 'Where', role: 'You', size: 'Size', troops: 'Troops', enemy: 'Enemy', light: 'Light' }, TROOPS = { mixed: 'ifv', infantry: 'rifle', armour: 'tank' };
const signOf = (what, key) => (what === 'place' ? icon(key) : what === 'troops' ? unitIcon(TROOPS[key]) : MENU_SIGNS[key] || '');

export class MissionPage {
  constructor({ start }) {
    this.name = 'Single mission';
    this.picks = Object.fromEntries(Object.keys(ROWS).map(what => [what, new Choice(ROWS[what], MISSION[what].map(key => ({ key, name: missionWord(what, key), sign: signOf(what, key) })), { cls: `${what}-row`, pick: () => this.count() })]));
    const side = (cls, name) => { const n = h('strong'), line = h('div.count-signs'); return { n, line, el: h(`div.count.${cls}`, null, h('p', null, h('span', { text: name }), n), line) }; }; this.ours = side('ours', 'You'); this.his = side('his', 'Enemy');
    this.warning = h('p.fine.warn', { text: 'This replaces the mission you left halfway.', hidden: '' }); this.needs = h('p.fine.warn', { text: NEEDS, hidden: '' });
    this.first = onPress(h('button.primary.start', { text: 'Start' }), () => start(this.options)); this.dice = onPress(h('button.quiet.random', { html: icon('dice') }, h('span', { text: 'Random' })), () => this.roll());
    this.el = h('section.title-page.new-mission', { 'aria-label': 'Single mission', hidden: '' }, ...Object.values(this.picks).map(p => p.el), h('div.counts', { role: 'status' }, this.ours.el, this.his.el), h('div.page-end', null, this.warning, this.needs, h('div.start-row', null, this.first, this.dice)));
    this.set(DEFAULT_MISSION);
  }
  get options() { return Object.fromEntries(Object.entries(this.picks).map(([what, p]) => [what, p.value])); }
  set(options) { for (const [what, p] of Object.entries(this.picks)) p.pick(options[what]); this.count(); }
  roll() { const was = JSON.stringify(this.options); do this.set(Object.fromEntries(Object.entries(MISSION).map(([what, keys]) => [what, keys[Math.floor(Math.random() * keys.length)]]))); while (JSON.stringify(this.options) === was); }
  // Ours with their signs. Of the enemy only how many: what they are is for your soldiers to find out.
  count() {
    const { blue, red } = missionForces(this.options), fill = (side, signs) => { setText(side.n, plural(signs.length, 'squad')); side.line.replaceChildren(...signs.map(html => h('i', { html }))); };
    fill(this.ours, [...blue].sort((a, b) => Object.keys(UNIT_TYPES).indexOf(a) - Object.keys(UNIT_TYPES).indexOf(b)).map(t => unitIcon(t))); fill(this.his, red.map(() => MENU_SIGNS.foe));
  }
  // choices: those of the last mission, for whoever comes back for another one.
  open({ mission, choices }) { show(this.warning, !!mission && !mission.over); if (choices) this.set({ ...this.options, ...choices }); }
  rows() { return [...Object.values(this.picks).map(p => p.row), row(this.first, this.dice)]; }
}

// ---------- help ----------
// The same words and keys as in the menu of the game, see menu.js.
export class HelpPage {
  constructor({ actions, state }) {
    this.name = 'Help'; this.parts = { how: howTo(), mouse: keyList(['Mouse']), battle: keyList(['Orders', 'Support', 'In a battle']), rest: keyList(['Everywhere', 'Replay']) }; setClass(this.parts.battle, 'is-double', true);
    this.tabs = new Choice('Help', [{ key: 'how', name: 'How to play' }, { key: 'mouse', name: 'Mouse' }, { key: 'battle', name: 'Battle keys' }, { key: 'rest', name: 'Other keys' }], { cls: 'help-row', pick: o => this.turn(o.key) });
    this.tips = toggle('Tips while you play', () => actions.setTips((state() || {}).tips === false));
    this.el = h('section.title-page.help', { 'aria-label': 'Help', hidden: '' }, this.tabs.el, h('div.help-part', null, ...Object.values(this.parts)), h('div.page-end', null, this.tips.el)); this.turn('how');
  }
  get first() { return this.tabs.row.at(); }
  turn(key) { for (const k in this.parts) show(this.parts[k], k === key); }
  // air: is there an air war to explain?
  open(air = false) { this.tabs.pick('how'); this.turn('how'); setClass(this.el, 'no-air', !air); }
  fast(state) { this.tips.set(state.tips !== false); }
  rows() { return [this.tabs.row, row(this.tips.el)]; }
}
