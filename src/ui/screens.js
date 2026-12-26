// Full screens: the title and the end of a campaign.
import { hashSeed } from '../core/rng.js';
import { h, setText, setClass, setAttr, show, onPress } from './dom.js';
import { icon } from './icons.js';
import { titleMap } from './titleMap.js';
import { howTo, Volume } from './menu.js';
import { LEVELS, SIZES } from '../world/world.js';
import { plural, rankName, levelName, sizeName, savedText, listText } from './format.js';

// Words work as seeds too, so players can share "ardennes" instead of a number.
export function parseSeed(text) {
  const t = String(text ?? '').trim();
  if (!t) return randomSeed();
  return /^\d{1,9}$/.test(t) && Number(t) > 0 ? Number(t) : (hashSeed(t.toLowerCase()) % 899999999) + 1;
}
export const randomSeed = () => 1000 + Math.floor(Math.random() * 899000);

export class TitleScreen {
  // edge: the screen edge setting, shared with the menu.
  constructor({ actions, state }, edge, onNew, onContinue) {
    this.actions = actions; this.edge = edge; this.level = this.size = 'normal';
    this.cont = onPress(h('button.primary.wide', { text: 'Continue campaign' }), onContinue); this.saved = h('p.fine');
    this.savedBox = h('div.saved', { hidden: '' }, this.cont, this.saved);

    this.levels = Object.keys(LEVELS).map(key => ({ key, el: onPress(h('button', { role: 'radio', text: LEVELS[key].name }), () => this.pick(key)) }));
    this.sizes = Object.keys(SIZES).map(key => ({ key, el: onPress(h('button', { role: 'radio', text: SIZES[key].name }), () => this.pickSize(key)) }));
    this.terms = h('p.fine.terms', { id: 'level-terms' }); this.extent = h('p.fine.terms', { id: 'size-terms' });
    this.seed = h('input', { type: 'text', id: 'seed', autocomplete: 'off', spellcheck: 'false', maxlength: '24', title: 'A number or a word. The same seed always gives the same world.' });
    this.dice = onPress(h('button.square', { html: icon('dice'), 'aria-label': 'Another seed' }), () => { this.seed.value = String(randomSeed()); });
    this.start = h('button.primary', { type: 'submit', text: 'New campaign' });
    this.form = h('form.new-game', { on: { submit: e => { e.preventDefault(); onNew(parseSeed(this.seed.value), this.level, this.size); } } },
      h('div.pickers', null,
        h('div', null, h('h3', { text: 'Level' }), h('div.choice', { role: 'radiogroup', 'aria-label': 'Level', 'aria-describedby': 'level-terms' }, ...this.levels.map(l => l.el)), this.terms),
        h('div', null, h('h3', { text: 'Map' }), h('div.choice', { role: 'radiogroup', 'aria-label': 'Map', 'aria-describedby': 'size-terms' }, ...this.sizes.map(l => l.el)), this.extent)),
      h('div.seed-row', null, h('label', { for: 'seed', text: 'Seed' }), this.seed, this.dice, this.start));
    this.warning = h('p.fine.warn', { text: 'This replaces the saved campaign. You can undo it here.', hidden: '' });
    this.undoText = h('span'); this.undo = h('p.fine.undo', { hidden: '' }, this.undoText, onPress(h('button.quiet', { text: 'Bring it back' }), () => { if (actions.undoNewGame) actions.undoNewGame(); }));

    this.edgeBox = h('input', { type: 'checkbox', id: 'edge' }); this.edgeBox.addEventListener('change', () => edge.set(this.edgeBox.checked));
    this.volume = new Volume({ actions, state });
    this.map = h('div.title-map', { 'aria-hidden': 'true' });
    this.el = h('section.screen.title', { 'aria-label': 'Last Known Position', hidden: '' }, h('div.title-side', null,
      h('div.title-head', null, h('h1', null, h('span', { text: 'Last' }), ' ', h('span', { text: 'Known' }), ' ', h('span', { text: 'Position' })), h('p.tagline', { text: 'You command from the world map down to a single street. The map shows what your soldiers believe, not what is true.' })),
      this.savedBox, this.form, this.warning, this.undo,
      h('div.settings', null, h('div.setting', null, h('span', { text: 'Volume' }), this.volume.el), h('label.check', { for: 'edge' }, this.edgeBox, h('span', { text: 'Move map at screen edge' }))),
      h('div.howto', null, h('h2', { text: 'How to play' }), howTo(true))), this.map);
  }
  pick(level) {
    this.level = LEVELS[level] ? level : 'normal'; setText(this.terms, LEVELS[this.level].desc);
    for (const l of this.levels) { const on = l.key === this.level; setClass(l.el, 'is-on', on); setAttr(l.el, 'aria-checked', on ? 'true' : 'false'); }
  }
  pickSize(size) {
    this.size = SIZES[size] ? size : 'normal'; setText(this.extent, SIZES[this.size].desc);
    for (const l of this.sizes) { const on = l.key === this.size; setClass(l.el, 'is-on', on); setAttr(l.el, 'aria-checked', on ? 'true' : 'false'); }
  }
  // saved and previous: { day, held, towns, level, size, seed, battles:[name] }, the campaign to continue and the one the last new campaign replaced.
  open({ canContinue = false, seed = randomSeed(), saved = null, previous = null, level = 'normal', size = 'normal' } = {}) {
    this.edge.apply(); this.edgeBox.checked = this.edge.on; // not in the constructor: the game is still being built then
    this.seed.value = String(seed); this.pick(level); this.pickSize(size); show(this.savedBox, canContinue); show(this.warning, canContinue);
    setText(this.saved, saved ? `${savedText(saved)}${saved.battles && saved.battles.length ? ` Fighting at ${listText(saved.battles)}.` : ''}` : ''); show(this.saved, !!saved);
    show(this.undo, !!previous); if (previous) setText(this.undoText, `Replaced: ${savedText(previous).replace('Day', 'day')}`);
    this.start.className = canContinue ? 'quiet' : 'primary';
    if (!this.map.firstChild) this.map.innerHTML = titleMap(7);
    show(this.el, true); (canContinue ? this.cont : this.start).focus({ preventScroll: true });
  }
  fast(state) { if (this.isOpen) this.volume.set(state); }
  close() { show(this.el, false); }
  get isOpen() { return !this.el.hasAttribute('hidden'); }
}

export class EndScreen {
  constructor(onAgain) {
    this.title = h('h1'); this.text = h('p.tagline'); this.facts = h('dl.facts'); this.honours = h('ul.honours'); this.honoursHead = h('h2', { text: 'Those who made it' }); this.fallen = h('p.fine.fallen-roll'); this.fallenHead = h('h2', { text: 'Those who did not' });
    this.again = onPress(h('button.primary', { text: 'New campaign' }), onAgain);
    this.look = onPress(h('button.quiet', { text: 'Look at the map' }), () => this.close());
    this.el = h('section.screen.end', { role: 'dialog', 'aria-label': 'End of the campaign', hidden: '' }, h('div.end-card.panel', null, this.title, this.text, this.facts, this.honoursHead, this.honours, this.fallenHead, this.fallen, h('div.row', null, this.again, this.look)));
  }
  open(result) {
    const won = result.winner === 'blue', world = result.world; this.facts.replaceChildren(); this.honours.replaceChildren();
    setText(this.title, won ? 'Campaign won' : 'Campaign lost');
    setText(this.text, { capital: won ? 'You took the enemy capital. What is on the map is finally true.' : 'The enemy has taken your capital.', territories: won ? 'You hold so much ground that the enemy asks for terms.' : 'The enemy holds too much ground to go on.' }[result.reason] || (won ? 'The guns are quiet.' : 'The front has collapsed.'));
    const add = (k, v) => this.facts.append(h('dt', { text: k }), h('dd', { text: v })); let list = [];
    if (world) {
      const groups = world.groups.filter(g => g.side === 'blue'), men = groups.flatMap(g => g.squads.flatMap(s => s.soldiers.filter(m => m.status !== 'dead').map(m => ({ ...m, squad: s.name }))));
      add('Duration', plural(Math.max(1, Math.ceil(world.time / 24)), 'day')); add('Towns held', `${world.territories.filter(t => t.owner === 'blue').length} of ${world.territories.length}`);
      add('Still standing', `${plural(men.length, 'soldier')} in ${plural(groups.reduce((n, g) => n + g.squads.length, 0), 'squad')}`); add('Level', levelName(world.level)); add('Map', sizeName(world.size)); add('World seed', world.seed);
      list = men.sort((a, b) => b.battles - a.battles || b.kills - a.kills).slice(0, 6);
    }
    // Names are never cut off without saying so.
    const dead = (world && world.fallen) || [], shown = dead.slice(-24);
    show(this.fallenHead, dead.length > 0); show(this.fallen, dead.length > 0);
    setText(this.fallen, `${shown.map(m => `${rankName(m.rank)} ${m.name}`).join(', ')}${dead.length > shown.length ? `, and ${dead.length - shown.length} more` : ''}.`);
    for (const m of list) this.honours.append(h('li', null, h('span', { text: `${rankName(m.rank)} ${m.name}` }), h('span.muted', { text: `${m.squad}, ${plural(m.battles, 'battle')}, ${plural(m.kills, 'kill')}` })));
    show(this.honoursHead, list.length > 0); show(this.el, true); this.again.focus();
  }
  close() { show(this.el, false); }
  get isOpen() { return !this.el.hasAttribute('hidden'); }
}
