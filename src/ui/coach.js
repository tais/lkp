// A short coach in three parts: the first steps on the world map while the clock still stands still, six steps in the
// first battle, and one more on the map when that battle has cost men. A step finishes by doing it, or by pressing Next.
import { h, setText, setClass, show, onPress, remember, recall } from './dom.js';
import { icon } from './icons.js';
import { tip } from './tooltip.js';
import { isDrone, hasPatriot } from '../world/air.js';

const mine = (log, ok) => (log || []).some(l => l.side === 'blue' && l.by !== 'ai' && ok(l.cmd)), did = type => s => mine(s.world.log, c => c.type === type);
// The air war. It comes before everything else in the first campaign that has one.
const sent = s => c => c.type === 'move' && [c.groupId, ...(c.groupIds || [])].some(id => { const g = id && s.world.group(id); return g && hasPatriot(g); });
const pick = is => ({ text: 'Show me', run: ({ actions, state, say }) => { const g = state().world.groups.find(o => o.side === 'blue' && is(o)); if (g) actions.selectGroup(g.id); else say('We have none left.'); } });
const SKY = [
  { title: 'Your long range drone', text: 'Press V, then right click a town. It circles there and sees every column on the roads around it.', done: s => s.world.groups.some(g => g.side === 'blue' && g.post), next: 'Skip', go: pick(isDrone) },
  { title: 'Your Patriot', text: 'It stops missiles and shoots at drones, in a ring of 28 km. Click its task force to see the ring. Drag it to where your guns are.', done: s => mine(s.world.log, sent(s)), next: 'Skip', go: pick(hasPatriot) },
  { title: 'Cruise missiles', text: 'Keep an enemy town inside the circle of your drone for two hours. Then click that town and fire at its guns or its runway. The first one can go 20 hours after the start.', done: did('strike'), next: 'Done' },
];
const WORLD = [
  { title: 'Raise troops', text: 'Press B, or click your points at the top. Choose where they come in, click the units, then Send for them. Only missile teams and tanks stop a tank.', done: did('raise'), next: 'Skip', go: { text: 'Show me', run: ctx => ctx.raise(null, { fresh: true }) } },
  { title: 'Send them out', text: 'Drag a task force to a town. Or click it, then right click the town. Give several the same target and they arrive together. A town nobody defends is simply taken.', done: did('move'), next: 'Skip' },
  { title: 'Start the clock', text: 'Nothing moves yet. Press Space when you are ready. Planes, ships and trucks bring your fresh troops, and enemy columns are red marks.', done: s => !s.paused && !s.forces, next: 'Skip' },
  { title: 'When the shooting starts', text: 'Double click the battle on the map to take command. Your lieutenant runs the ones you leave.', done: s => fought(s.world) || s.battles.some(b => !b.sides.blue.delegated), next: 'Done' },
];
// In a battle the ground is what counts, so there it is one sentence at a time.
const BATTLE = [
  { title: 'Your squads', text: 'Every tile on the left is a squad: click one, or press its number.', done: s => s.view.selected.size > 0 || s.battle.phase !== 'deploy', next: 'Next',
    many: { title: 'Your squads', text: 'Click the coloured head of a task force on the left, or press its number, to select all of it.' } },
  // Dug-in squads start with a defend order, so only the log can tell whether the player gave one himself.
  { title: 'Give an order', text: 'Select a squad and right click the ground. Shields stop bullets, a crossed-out eye only hides.', done: s => s.battle.phase === 'live' && mine(s.battle.log, c => c.type === 'order'), next: 'Skip',
    deploy: { title: 'Place your squads', text: 'Right click inside your zone to place the selected squad.' } },
  { title: 'Pale figures', text: 'They show where an enemy was last seen and can be wrong: right click one to fire on it.', done: s => mine(s.battle.log, c => c.type === 'order' && c.order === 'fire'), next: 'Next' },
  { title: 'Taking a place', text: 'You need twice as many men inside as they have, and men with their heads down do not count.', done: () => false, next: 'Next' },
  { title: 'Stop and think', text: 'Press Space to pause: every order works while the clock stands still.', done: s => s.paused, next: 'Skip' },
  { title: 'Go together', text: 'Press Shift and G, order several squads, then press G: they all start at the same moment.', done: s => !!s.view.goCode, next: 'Done' },
];
const AFTER = [
  { title: 'Refill your losses', text: 'Click a task force that fought and press Refill. New men, spare parts and lost squads come to it by plane, ship and truck. Train helps squads that are still green.', done: s => did('refill')(s) || did('replace')(s), next: 'Done', go: { text: 'Show me', run: ctx => ctx.raise() } },
];
const fought = world => world.groups.some(g => g.side === 'blue' && g.squads.some(s => s.battles > 0));
const hurt = world => world.groups.some(g => g.side === 'blue' && !g.inBattle && ((g.plan || []).length > g.squads.length || world.replaceCost(g.id) > 0));
const onMap = s => s.mode === 'world' && !!s.world && !s.ended && !s.forces; // the Forces screen lies over it, and explains itself
// key: where the browser remembers how far you were. Somebody may have finished one part and not yet seen another.
// once: also for somebody whose tips are off, because he finished the others long ago. It goes first.
const PARTS = [
  { key: 'guide', steps: WORLD, on: onMap },
  { key: 'coach', steps: BATTLE, on: s => s.mode === 'battle' && !!s.battle && s.battle.phase !== 'over' },
  { key: 'after', steps: AFTER, on: s => onMap(s) && fought(s.world) && hurt(s.world) },
  { key: 'air', once: true, steps: SKY, on: s => onMap(s) && !!s.world.air },
];
const GUIDE = 0, AIR = 3;

const over = at => PARTS.every((p, i) => p.once || at[i] >= p.steps.length); // nothing left but what may never come

const READ = 20; // seconds a tip in a running battle stays open, after that only its title does. A click on the title opens it again

export class Coach {
  constructor(ctx = {}) {
    this.actions = ctx.actions || {}; this.settle = 0; this.open = 0; this.off = false; this.tips = null; // off: no more tips. The last word is the game's, when it keeps the setting: state.tips
    this.at = PARTS.map(p => { const kept = recall(p.key); return kept === 'done' ? p.steps.length : Number(kept) || 0; }); this.part = -1;
    this.num = h('span.head-note'); this.title = h('h2'); this.title.addEventListener('click', () => this.unfold()); this.more = tip(onPress(h('button.head-btn', { html: icon('collapse'), 'aria-label': 'Open this tip', hidden: '' }), () => this.unfold()), 'Open this tip.'); this.text = h('p');
    this.go = onPress(h('button.primary'), () => PARTS[this.part].steps[this.at[this.part]].go.run(ctx)); // some steps can be begun from here
    this.next = onPress(h('button.quiet'), () => this.advance());
    this.skip = onPress(h('button.quiet', { text: 'No more tips' }), () => this.finish());
    this.shut = tip(onPress(h('button.head-btn', { html: icon('close'), 'aria-label': 'Close the tips', hidden: '' }), () => this.finish()), 'No more tips. The menu brings them back.'); // the small card has no room for the words
    this.el = h('aside.panel.coach', { 'aria-label': 'Tips', hidden: '' }, h('header.panel-head', null, this.title, this.num, this.more, this.shut), this.text, h('div.row', null, this.go, this.next, this.skip));
  }
  unfold(on = true) { if (on) this.open = 0; setClass(this.el, 'is-folded', !on); show(this.more, !on); }
  put(i, at) { this.at[i] = at; remember(PARTS[i].key, at >= PARTS[i].steps.length ? 'done' : at); }
  advance() {
    this.settle = 0; this.unfold(); this.put(this.part, this.at[this.part] + 1);
    if (over(this.at) && !PARTS[this.part].once) this.finish();
  }
  // No more of these. The tips of another part, such as your first battle, still come once. Everything at once goes off in the menu.
  finish() {
    if (this.part >= 0) this.put(this.part, PARTS[this.part].steps.length); show(this.el, false);
    if (this.part >= 0 && PARTS[this.part].once) this.put(GUIDE, WORLD.length); // the first steps would come up in the same place at once
    if (over(this.at)) { this.off = true; if (this.actions.setTips) this.actions.setTips(false); }
  }
  // Switched on again in the menu: from the start, because whoever asks for tips wants to read them.
  switch(on) {
    if (on === this.tips) return; const before = this.tips; this.tips = on; this.off = !on;
    if (on && before === false) PARTS.forEach((_, i) => this.put(i, 0)); else if (!on && before && !over(this.at)) this.put(AIR, SKY.length); // he switched them off himself, so those of the air war as well
  }
  slow(state, dt) {
    if (typeof state.tips === 'boolean') this.switch(state.tips);
    const now = (p, i) => (p.once || !this.off) && this.at[i] < p.steps.length && p.on(state); this.part = now(PARTS[AIR], AIR) ? AIR : PARTS.findIndex(now); show(this.el, this.part >= 0); if (this.part < 0) return;
    // In a battle that runs nobody has to press Next to get his field back. While it stands still, or while you place your squads, there is time to read.
    if (PARTS[this.part].key !== 'coach' || state.battle.phase !== 'live') this.unfold(); else if (!state.paused && (this.open += dt) > READ) this.unfold(false);
    // A step that is already done stays readable for a moment before the next one takes its place.
    const { steps } = PARTS[this.part], at = this.at[this.part], s = steps[at];
    if (s.done(state)) { this.settle += dt; if (this.settle > 1.2) { this.advance(); this.slow(state, 0); return; } }
    const say = (state.battle && state.battle.phase === 'deploy' && s.deploy) || (s.many && Object.keys(state.view.teams || {}).length > 1 && s.many) || s;
    setText(this.title, say.title); setText(this.text, say.text); setText(this.num, steps.length > 1 ? `${at + 1} of ${steps.length}` : ''); setText(this.next, s.next); const small = PARTS[this.part].key === 'coach'; show(this.skip, !small); show(this.shut, small); show(this.go, !!s.go); if (s.go) setText(this.go, s.go.text);
  }
}
