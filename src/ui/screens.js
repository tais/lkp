// Full screens: the title with the main menu, and the end of a campaign.
import { h, setText, setClass, show, onPress } from './dom.js';
import { MENU_SIGNS } from './signs.js';
import { titleMap } from './titleMap.js';
import { Volume } from './menu.js';
import { CampaignPage, MissionPage, HelpPage, askFirst, randomSeed, row } from './titlePages.js';
import { plural, rankName, levelName, sizeName, savedLine, missionLine } from './format.js';
export { parseSeed, randomSeed } from './titlePages.js';

// A large button of the main menu: a sign, a name, and at most one short line.
function entry(sign, name, fn) { const line = h('span.entry-line'); return { line, el: onPress(h('button.entry', null, h('span.entry-sign', { html: sign }), h('span.entry-words', null, h('span.entry-name', { text: name }), line)), fn) }; }
const SMALL = '(max-width: 760px), (max-height: 520px), (hover: none) and (pointer: coarse)', small = () => typeof matchMedia === 'function' && matchMedia(SMALL).matches; // the same as for .phone-line in style.css
const DIRECTION = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

// The main menu and its pages, all in the panel beside the map. Only what stands between the title and the settings changes.
export class TitleScreen {
  // edge: the screen edge setting, shared with the menu of the game. go: { start, resume, mission, resumeMission }.
  constructor({ actions, state }, edge, go) {
    this.edge = edge; this.page = 'main';
    const start = fn => (...chosen) => { if (this.asked || !small()) fn(...chosen); else this.ask(true); };
    this.pages = { campaign: new CampaignPage({ actions, start: start(go.start) }), mission: new MissionPage({ start: start(go.mission) }), help: new HelpPage({ actions, state }) };
    this.cont = entry(MENU_SIGNS.goOn, 'Continue', go.resume); this.contMission = entry(MENU_SIGNS.goOn, 'Continue mission', go.resumeMission);
    this.campaign = entry(MENU_SIGNS.campaign, 'New campaign', () => this.turn('campaign')); this.mission = entry(MENU_SIGNS.mission, 'Single mission', () => this.turn('mission')); this.help = entry(MENU_SIGNS.help, 'Help', () => this.turn('help'));
    this.entries = [this.cont, this.contMission, this.campaign, this.mission, this.help]; this.main = h('nav.entries', { 'aria-label': 'Main menu' }, ...this.entries.map(e => e.el)); setText(this.help.line, 'How to play, and every key');
    this.back = onPress(h('button.quiet.back', { html: MENU_SIGNS.back }, h('span', { text: 'Back' })), () => this.turn('main')); this.heading = h('h2'); this.head = h('div.page-head', { hidden: '' }, this.back, this.heading);

    this.edgeBox = h('input', { type: 'checkbox', id: 'edge' }); this.edgeBox.addEventListener('change', () => edge.set(this.edgeBox.checked));
    this.volume = new Volume({ actions, state });
    this.map = h('div.title-map', { 'aria-hidden': 'true' });
    this.side = h('div.title-side', null,
      h('div.title-head', null, h('h1', null, h('span', { text: 'Last' }), ' ', h('span', { text: 'Known' }), ' ', h('span', { text: 'Position' })), h('p.tagline', { text: 'The map shows what your soldiers believe, not the truth.' }), h('p.phone-line.warn', { text: 'Made for a computer with a mouse.' })),
      this.main, this.head, ...Object.values(this.pages).map(p => p.el),
      h('div.settings', null, h('div.setting', null, h('span', { text: 'Volume' }), this.volume.el), h('label.check', { for: 'edge' }, this.edgeBox, h('span', { text: 'Move map at screen edge' }))));
    this.el = h('section.screen.title', { 'aria-label': 'Last Known Position', hidden: '' }, this.side, this.map);
  }
  ask(on) { this.asked = on; askFirst(this.pages.campaign, on); askFirst(this.pages.mission, on); }
  // A word for what is on the screen, see twice.js.
  get at() { return this.isOpen ? `${this.page}${this.asked ? ', asked' : ''}` : ''; }
  get seed() { return this.pages.campaign.seed; }
  get form() { return this.pages.campaign.form; }
  // page: 'main', 'campaign', 'mission' or 'help'. Back on the main page the button that led away has the focus again.
  turn(page) {
    const from = this.page, to = this.pages[page]; this.page = to ? page : 'main'; show(this.main, !to); show(this.head, !!to); for (const k in this.pages) show(this.pages[k].el, k === page);
    if (page === 'help') to.open(this.air || this.pages.campaign.air.value); if (to) setText(this.heading, to.name); this.side.scrollTop = this.el.scrollTop = 0; this.first(from).focus({ preventScroll: true });
  }
  // What Enter presses when nothing else has the focus.
  first(from = 'main') { const to = this.pages[this.page]; if (to) return to.first; return (from !== 'main' && this[from] ? this[from] : this.entries.find(e => !e.el.hasAttribute('hidden'))).el; }
  // saved, previous and older: { day, held, towns, level, size, seed, battles: [name] }, the campaign to continue, the one that the last new campaign replaced, and the longest from before that.
  // mission: one that was left halfway, its choices and { name, minutes, over }, or null. choices: those the page of a single mission opens with.
  open({ canContinue = false, seed = randomSeed(), saved = null, previous = null, older = null, mission = null, choices = null, level = 'normal', size = 'normal', air = false, cheats = false, page = 'main' } = {}) {
    this.edge.apply(); this.edgeBox.checked = this.edge.on; // not in the constructor: the game is still being built then
    const fresh = !canContinue && !mission; show(this.cont.el, canContinue); show(this.contMission.el, !!mission);
    setText(this.cont.line, saved ? savedLine(saved) : 'Where you left off'); if (mission) setText(this.contMission.line, missionLine(mission));
    setText(this.campaign.line, previous || older ? 'Or bring back the one you replaced' : 'A war for every town on the map'); setText(this.mission.line, fresh ? 'Quick to try: one battle, about ten minutes' : 'One battle, about ten minutes');
    // Whoever has something to go on with gets one strong button. Somebody new gets two of the same weight.
    const strong = fresh ? [this.campaign, this.mission] : [canContinue ? this.cont : this.contMission]; for (const e of this.entries) setClass(e.el, 'is-strong', strong.includes(e));
    this.pages.campaign.open({ canContinue, previous, older, seed, level, size, air, cheats }); this.pages.mission.open({ mission, choices }); this.air = !!(saved && saved.air); this.ask(false);
    if (!this.map.firstChild) this.map.innerHTML = titleMap(7);
    show(this.el, true); this.page = 'main'; this.turn(page);
  }
  // The arrows go from line to line and along a line, Escape goes back. Tab and Enter do what they always do. True when the key was ours.
  // held: the key is still down from the last page, and Enter must not press Start there as well.
  key(code, target, held = false) {
    if (code === 'Enter' && held) return true;
    if (code === 'Escape') { if (this.page !== 'main') this.turn('main'); return true; }
    const rows = this.rows(), y = rows.findIndex(r => r.list.includes(target)), go = DIRECTION[code];
    if (code === 'Enter' && y < 0 && target !== this.back) { this.first().click(); return true; }
    if (!go || (go[0] && target === this.seed)) return false; // in the text field the cursor moves
    if (y < 0) { (go[1] < 0 ? rows[rows.length - 1] : rows[0]).at().focus(); return true; }
    if (go[1]) { rows[(y + go[1] + rows.length) % rows.length].at().focus(); return true; }
    const r = rows[y], i = r.list.indexOf(target) + go[0]; if (r.list[i]) { r.list[i].focus(); if (r.go) r.go(i); } return true;
  }
  rows() {
    const to = this.pages[this.page], foot = row(...this.volume.steps, this.edgeBox); foot.at = () => this.volume.steps.find(b => b.getAttribute('aria-checked') === 'true') || this.volume.steps[0];
    return [...(to ? [row(this.back), ...to.rows()] : this.entries.filter(e => !e.el.hasAttribute('hidden')).map(e => row(e.el))), foot];
  }
  fast(state) { if (this.isOpen) { this.volume.set(state); this.pages.help.fast(state); } }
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
