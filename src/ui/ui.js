// The interface: builds every panel once, then only writes what changed.
// update() runs each frame. Anything that must react at once goes through fast(); lists refresh about 6 times a second.
import { h, setText, setClass, setAttr, setStyle, show, isShown, onPress, remember, recall } from './dom.js';
import { Tooltip, reasonFor } from './tooltip.js';
import { TopBar } from './topbar.js';
import { RadioLog, RadioLines } from './radio.js';
import { Rail } from './rail.js';
import { Dialogs } from './dialogs.js';
import { OrderBar, Situation, Reinforcements, Strip, supportWhy } from './battlePanel.js';
import { Overview, TerritoryCard, GroupList, GroupCard } from './worldPanel.js';
import { ForcesScreen } from './forces.js';
import { Debrief } from './debrief.js';
import { TitleScreen, EndScreen } from './screens.js';
import { Coach } from './coach.js';
import { Tidy } from './tidy.js';
import { Callout } from './callout.js';
import { CheatPanel } from './cheats.js';
import { Menu } from './menu.js';
import { Radar } from './radar.js';
import { guardTwice } from './twice.js';
import { KEYS, SUPPORT_KEYS } from './keys.js';
import { idOf, countdownText } from './format.js';
import { isTyping, isControl, keyCode } from './input.js';

const SLOW = 1 / 6, TOAST_TIME = 3.8, READING = 0.055, MAX_TOASTS = 3; // seconds, and a longer message stays as long as it takes to read
const FOOT = 7.4, FOOT_CARDS = 12, FOOT_DEPLOY = 15.4; // rem that the order bar covers, with the cards of one squad on it, and with the bar for deployment between them
const RAIL = 56; // pixels of the rail, with the gap beside the edge
const STEADY = 0.6; // seconds a press may hold the panels still. Whoever keeps the button down longer sees them move again
const DIALOG_KEYS = Object.fromEntries(['situation', 'help', 'radio'].map(name => ['Key' + KEYS[name], name]));
const SUPPORT_BY_CODE = Object.fromEntries(Object.entries(SUPPORT_KEYS).map(([kind, key]) => ['Key' + key, kind]));

export class UI {
  constructor(root, actions) {
    this.root = root; this.actions = actions; this.state = null; this.since = 1; this.last = 0; this.stamp = ''; this.toasts = []; this.covers = []; this.tuck = {}; this.seen = {}; this.tipsAt = {};
    const ctx = {
      actions, state: () => this.state, newCampaign: () => { if (actions.newCampaign) actions.newCampaign(); else this.showTitle({ page: 'campaign' }); },
      // Opens the Forces screen: for this place, for this task force, or for a new one. Without any of them the screen picks what makes sense.
      raise: (siteId = null, { groupId = null, fresh = false } = {}) => actions.forces(true, { siteId, groupId, fresh }),
      say: text => this.toast(text, 'info'),
      // Volume 0 is as silent as muted, so the sound button has to mean the same for both.
      toggleSound: () => { const s = this.state; if (s && !s.muted && s.volume === 0) actions.setVolume(0.5); else actions.toggleMute(); },
      showResult: () => { const { world } = this.state; this.showEnd({ ...world.over, world }); },
    };
    this.hud = h('div.hud', { hidden: '' }); this.tidy = new Tidy(this.hud); this.cheats = new CheatPanel(ctx); this.callout = new Callout(ctx);
    ctx.extra = [this.cheats.button, this.tidy.makeButton()];
    // One setting, two places to change it: the title screen and the menu.
    this.toggleSound = ctx.toggleSound;
    const edge = this.edge = { on: recall('edge') === '1', set(on) { this.on = on; remember('edge', on ? '1' : '0'); this.tell(); }, apply() { if (this.on) this.tell(); }, tell() { if (actions.setEdgePan) actions.setEdgePan(this.on); } };
    this.menu = new Menu(ctx, edge); ctx.openMenu = () => this.menu.set(true);
    this.top = new TopBar(ctx); this.radioLog = new RadioLog(ctx);
    this.rail = new Rail(ctx); this.orders = new OrderBar(ctx); this.situation = new Situation(ctx); this.help = new Reinforcements(ctx); this.strip = new Strip(ctx); this.lines = new RadioLines(this.radioLog);
    this.overview = new Overview(ctx); this.territory = new TerritoryCard(ctx); this.groups = new GroupList(ctx); this.group = new GroupCard(ctx);
    this.forces = new ForcesScreen(ctx); this.debrief = new Debrief(ctx); this.coach = new Coach(ctx);
    this.title = new TitleScreen(ctx, edge, {
      start: (...choices) => { this.reset(); actions.newGame(...choices); this.title.close(); }, resume: () => { this.reset(); this.awaitStart = true; actions.continueGame(); },
      mission: options => { this.reset(); this.awaitStart = true; actions.newMission(options); }, resumeMission: () => { this.reset(); this.awaitStart = true; actions.continueMission(); },
    });
    this.end = new EndScreen(() => { this.end.close(); ctx.newCampaign(); });
    this.warTitle = h('strong'); this.warText = h('span'); this.warClock = h('div.war-clock', { hidden: '', role: 'status' }, this.warTitle, this.warText);
    this.toastBox = h('div.toasts', { role: 'status', 'aria-live': 'polite' });
    this.left = h('div.col.left', null, this.coach.el, this.overview.el, this.territory.el);
    this.right = h('div.col.right', null, this.groups.el, this.group.el, this.radioLog.el);
    this.foot = h('div.foot', null, this.orders.hint, h('div.foot-bar', null, this.strip.el, this.orders.deploy, this.orders.el));
    this.calls = h('div.foot.calls', null, this.callout.el);
    this.hud.append(this.top.el, h('div.banners', null, this.warClock), this.rail.el, this.left, this.right, this.lines.el, this.foot, this.calls, this.situation.el, this.help.el, this.cheats.el);
    this.radar = new Radar(ctx, this.hud, this.tidy); this.hud.insertBefore(this.radar.el, this.left);
    // What the top bar of a battle opens. The radio is a panel on the map, and one of these in a battle.
    const bar = this.top.battle; this.dialogs = new Dialogs(); this.dialogs.add('situation', this.situation.el, [bar.situation, bar.goals, bar.odds]); this.dialogs.add('help', this.help.el, [bar.help]); this.dialogs.add('radio', this.radioLog.el, [bar.radio]);
    for (const [name, b] of [['situation', bar.situation], ['situation', bar.goals], ['situation', bar.odds], ['help', bar.help], ['radio', bar.radio]]) onPress(b, () => this.openDialog(name));
    const drop = keys => () => { const v = this.state.view; for (const k of keys) v[k] = null; };
    for (const [p, key, name] of [[this.overview, 'overview', 'campaign'], [this.territory, 'territory', 'territory'], [this.groups, 'groups', 'task forces'], [this.group, 'group', 'task force']]) this.tuck[key] = this.tidy.fold(p.el, key, name);
    this.tidy.close(this.territory.el, 'territory', () => { drop(['selectedTerritory'])(); this.territory.shut(); }); this.tidy.close(this.group.el, 'task force', drop(['selectedGroup']));
    this.restoreText = h('p'); this.restoreBar = h('i'); this.restore = h('div.restoring', { hidden: '', role: 'status' }, h('div.panel', null, this.restoreText, h('span.bar.wide', null, this.restoreBar)));
    root.append(this.hud, this.forces.el, this.debrief.el, this.toastBox, this.menu.el, this.title.el, this.end.el, this.restore);
    setClass(root, 'wide-labels', !narrowFont());
    this.tooltip = new Tooltip(root);
    window.addEventListener('keydown', e => this.key(e)); this.drawn = guardTwice(window, () => this.page());
    // Between press and release nothing in a panel may move, or a new line in a list pushes the button away from under the finger.
    this.pressedAt = -9; root.addEventListener('pointerdown', () => { this.pressedAt = this.last; }); for (const t of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(t, () => { this.pressedAt = -9; });
    // A button that cannot be pressed says why, instead of doing nothing.
    root.addEventListener('click', e => { if (e.told) return; let n = e.target; while (n && n !== root && !(n.getAttribute && n.getAttribute('aria-disabled') === 'true')) n = n.parentNode; const why = n && n !== root && reasonFor(n); if (why) this.toast(why, 'info'); });
    // Right clicks on panels are never meant for the browser menu, except in text fields.
    root.addEventListener('contextmenu', e => { if (!isTyping(e.target)) e.preventDefault(); });
  }
  // One dialog at a time. It is filled before it shows, or it would open with the figures of the last time.
  openDialog(name, on = this.dialogs.open !== name) {
    const s = this.state; if (!s || s.mode !== 'battle' || !s.battle) return; if (name === 'help' && s.world.mission) { this.toast('This is a single mission. Nobody else can come.', 'info'); return; } if (this.cheats.open) this.cheats.toggle(false);
    if (on) { if (name === 'situation') { this.situation.ask(false); this.situation.slow(s); } if (name === 'help') this.help.slow(s); } this.dialogs.toggle(name, on); if (on && name === 'radio') this.radioLog.toEnd(); this.cover();
  }
  // A word for what fills the screen. Nothing of it when the map or a battle is there.
  page() { return [this.title.at, ...[this.debrief, this.menu, this.forces, this.end].map(p => +p.isOpen), +isShown(this.restore)].join(); }
  reset() { this.dialogs.close(); this.lines.clear(); this.radioLog.clear(); this.top.troubles.clear(); this.end.close(); }

  // Hotkeys that live only in the interface. Orders, go-codes and speed are handled by the game loop.
  key(e) {
    if (this.title.isOpen) { if (!e.ctrlKey && !e.metaKey && !e.altKey && this.title.key(keyCode(e), e.target, e.repeat)) { e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); } return; }
    const s = this.state; if (s && s.forces && e.code === 'Escape' && isTyping(e.target)) { e.target.blur(); return; } // out of the text field first, then out of the screen
    if (!s || e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || this.end.isOpen || this.menu.isOpen) return;
    const code = keyCode(e);
    if (this.debrief.isOpen) {
      if (code === 'Space' && isControl(e.target) && e.target.type !== 'range') return;
      // The game listens to the same key and would act on it again, on the map behind the debrief.
      if (this.debrief.key(code, e.target)) { e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }
      return;
    }
    if (s.forces) { // the screen may use a key itself. Escape, B and Space are the game's: it closes the screen, or says why the clock stands still
      if (code !== 'Space' && this.forces.key(code, e.target)) { e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); } else if (code === 'KeyN') this.toggleSound();
      return;
    }
    if (code === 'Escape' && this.cheats.open) { this.cheats.toggle(false); e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); return; }
    if (code === 'Escape' && !s.view.armed && !s.view.armedSupport && this.dialogs.close()) { e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); return; } // an armed order goes first, the dialog after it
    if (s.mode === 'battle' && s.battle && DIALOG_KEYS[code]) { this.openDialog(DIALOG_KEYS[code]); return; }
    if (s.mode === 'battle' && s.battle && code === 'Key' + KEYS.radar) { this.radar.toggle(); this.cover(); return; }
    if (code === 'KeyN') { this.toggleSound(); return; }
    if (code === 'KeyH') { this.tidy.toggle(); return; }
    const kind = SUPPORT_BY_CODE[code];
    if (kind && s.mode === 'battle' && s.battle) { const why = supportWhy(s.battle, kind, s.world); if (why) this.toast(`${why}.`, 'info'); else this.actions.support(kind, !!e.shiftKey); } // with Shift every battery that is ready
  }

  update(state) {
    const now = performance.now() / 1000, dt = Math.min(0.5, Math.max(0, now - (this.last || now))); this.last = now;
    this.state = state = { battles: [], waiting: [], ...state }; this.drawn(performance.now());
    if (this.awaitStart) { if (state.started !== false) this.title.close(); this.awaitStart = false; }
    if (typeof state.edgePan === 'boolean') this.edge.on = state.edgePan;
    this.stepToasts(dt); this.title.fast(state); if (this.title.isOpen && typeof state.tips === 'boolean') this.coach.switch(state.tips); // the help of the main menu has that switch too, and asking for tips brings them all back
    if (state.restoring !== undefined) this.showRestoring(state.restoring);
    const playing = !this.title.isOpen && !!state.world, replay = this.debrief.isOpen; show(this.hud, playing && !replay);
    this.debrief.fast(state, dt);
    this.menu.fast(state, playing && !replay && !this.end.isOpen); this.forces.fast(playing && !replay && !this.end.isOpen ? state : { ...state, forces: null }); setAttr(this.hud, 'inert', this.menu.isOpen || this.forces.isOpen ? '' : null);
    if (!playing || replay) return;
    const battle = state.mode === 'battle' && state.battle ? state.battle : null;
    this.top.fast(state, !this.end.isOpen); setClass(this.hud, 'in-battle', !!battle); setClass(this.hud, 'is-deploying', !!battle && battle.phase === 'deploy');
    this.radar.fast(battle ? state : null, dt);
    show(this.rail.el, !!battle); show(this.foot, !!battle); show(this.lines.el, !!battle); if (!battle && this.dialogs.open) this.dialogs.close(); show(this.radioLog.el, !battle || this.dialogs.open === 'radio'); setClass(this.radioLog.el, 'dialog', !!battle); setAttr(this.radioLog.el, 'role', battle ? 'dialog' : null);
    if (battle) { this.rail.fast(state); this.orders.fast(state); this.strip.fast(state); this.situation.fast(state); }
    // A new selection, mode, battle or world must not wait for the next slow refresh.
    const v = state.view, stamp = `${state.mode}|${v.teams ? JSON.stringify(v.teams) : ''}|${battle ? `${battle.spec.id}${battle.phase}${battle.sides.blue.delegated}${battle.sides.blue.led || ''}` : ''}|${[...v.selected].join()}|${idOf(v.selectedGroup)}|${v.selectedGroups ? [...v.selectedGroups].join() : ''}|${idOf(v.selectedTerritory)}|${v.hoverContact}|${idOf(state.territory)}|${state.forces ? state.forces.n : ''}|${state.world.seed}|${!!(state.cheats || {}).off}`;
    this.since += dt; if ((this.since < SLOW && stamp === this.stamp) || now - this.pressedAt < STEADY) return;
    this.slow(state, battle, this.since); this.stamp = stamp; this.since = 0;
  }
  slow(state, battle, dt) {
    this.top.slow(state); this.radioLog.update(dt); this.lines.update(dt, battle, this.dialogs.open !== 'radio');
    const war = state.ended || battle ? null : countdownText(state.standing || state.world.standing()); show(this.warClock, !!war);
    if (war) { setText(this.warTitle, war.title); setText(this.warText, war.text); setClass(this.warClock, 'is-ours', war.ours); }
    if (battle) {
      show(this.overview.el, false); show(this.territory.el, false); show(this.groups.el, false); show(this.group.el, false);
      this.rail.slow(state); this.orders.slow(state); this.strip.slow(state); if (this.dialogs.open === 'situation') this.situation.slow(state); if (this.dialogs.open === 'help') this.help.slow(state);
    } else {
      this.territory.slow(state); this.group.slow(state);
      if (state.world.mission) show(this.territory.el, false); // a mission that resolves itself is only looked at
      const t = !!this.territory.territory(), g = !!this.group.group();
      show(this.overview.el, !t && state.mode === 'world'); if (!t) this.overview.slow(state);
      show(this.groups.el, !g && state.mode === 'world'); if (!g) this.groups.slow(state);
    }
    this.callout.slow(state); this.cheats.slow(state); if (state.forces) this.forces.slow(state);
    this.coach.slow(state, dt); this.giveWay(state, battle); this.tipsAside(state, battle); this.tooltip.refresh();
    this.cover(); this.lines.thin(battle && state.foeUnder);
  }
  // In a battle the tips hang under the top bar, beside the rail: that corner has no other panel, and a card that hangs from its head folds without moving
  // it. When that is the very ground where you place your squads they go to the other side, once, before you see them. state.ground: that ground and
  // those squads on the screen, [[x, y, w, h]], and null while the camera still flies there. After that the card stays where it is until the battle is over.
  tipsAside({ ground }, battle) {
    const id = battle ? battle.spec.id : null, card = this.coach.el; if (id === null) setAttr(this.left, 'data-at', null); if (id === null || card.hasAttribute('hidden')) return;
    if (!(id in this.tipsAt)) {
      if (battle.phase === 'deploy' && ground === null) { show(card, false); return; }
      const { width: w, height: h } = card.getBoundingClientRect(), rem = remSize(), y = 2.9 * rem + 8, under = x => (ground || []).reduce((n, [p, q, u, v]) => n + Math.max(0, Math.min(x + w, p + u) - Math.max(x, p)) * Math.max(0, Math.min(y + h, q + v) - Math.max(y, q)), 0);
      this.tipsAt[id] = under(window.innerWidth - w - rem) < under(62) * 0.6 ? 'right' : null;
    }
    setAttr(this.left, 'data-at', this.tipsAt[id]);
  }
  // On the map a tip would push the panels under it down over his towns, so they fold to their heads until it is gone. The arrow opens
  // one all the same, and so does a click on a town: whoever asks for a card gets it. The town of a task force he picks is no such question.
  giveWay({ world, view }, battle) {
    const was = this.seen, now = this.seen = { tip: !battle && !this.coach.el.hasAttribute('hidden'), town: idOf(view.selectedTerritory), group: idOf(view.selectedGroup) }, { overview, territory } = this.tuck;
    if (now.tip !== !!was.tip) { overview(now.tip); territory(now.tip); return; } if (!now.tip) return;
    const with_ = world.groups.some(g => g.side === 'blue' && g.id === now.group && g.territoryId === now.town); if (now.town !== was.town && now.town && !with_) territory(false); else if (now.group !== was.group && with_) territory(true);
  }
  // Every panel of a battle as it lies now, [[x, y, w, h]], so that nothing is written under one and nobody hides behind one.
  cover() {
    const s = this.state, battle = s && s.mode === 'battle' && s.battle, list = [this.top, this.rail, this.coach, this.strip, this.situation, this.help, this.radioLog, this.cheats].map(p => p.el).concat(this.orders.forSquads, this.orders.codes, this.orders.calls, this.orders.deploy, this.lines.shown.map(l => l.el));
    this.covers = battle ? list.filter(el => !el.hasAttribute('hidden')).map(el => el.getBoundingClientRect()).filter(r => r.width > 0).map(r => [r.left, r.top, r.width, r.height]) : [];
    if (battle && this.radar.rect) this.covers.push(this.radar.rect);
  }

  radio(entries) { this.radioLog.push(Array.isArray(entries) ? entries : [entries]); }

  toast(text, tone = 'info') {
    if (!text) return;
    const time = Math.max(TOAST_TIME, text.length * READING), old = this.toasts.find(t => t.text === text); if (old) { old.left = time; return; }
    const t = { text, left: time, el: h('div.toast', { class: `tone-${tone}`, text }) }; this.toasts.push(t); this.toastBox.append(t.el);
    while (this.toasts.length > MAX_TOASTS) this.toasts.shift().el.remove();
  }
  stepToasts(dt) {
    for (const t of this.toasts) { t.left -= dt; setClass(t.el, 'leaving', t.left < 0.3); if (t.left <= 0) t.el.remove(); }
    if (this.toasts.some(t => t.left <= 0)) this.toasts = this.toasts.filter(t => t.left > 0);
  }

  showDebrief(data, onClose) { this.tooltip.hide(); this.debrief.open(data, onClose); show(this.hud, false); }
  showTitle(opts) { this.tooltip.hide(); this.clearToasts(); show(this.hud, false); this.title.open(opts); }
  showEnd(result) { this.tooltip.hide(); this.clearToasts(); this.end.open(result || {}); }
  // Back into a battle that was saved half way: it is fought again up to that moment, which takes a few seconds.
  showRestoring(what) {
    show(this.restore, !!what); if (!what) return;
    setText(this.restoreText, `Going back to the battle at ${what.name}`); setStyle(this.restoreBar, 'width', `${Math.round(Math.max(0, Math.min(1, what.done || 0)) * 100)}%`);
  }
  // Screen edges that are covered during a battle, in pixels: the top bar, the rail and the order bar with the strip above it. The right side is
  // free. The sizes are those of .rail and .foot in style.css. battle: the one you stand in, or the one the view is about to fly to.
  margins(battle = this.state && this.state.battle) {
    const rem = remSize(), { bare } = this.tidy; return { left: bare ? rem : RAIL + rem, right: rem, top: 3.6 * rem, bottom: bare ? rem : (battle && battle.phase === 'deploy' ? FOOT_DEPLOY : this.strip.tall ? FOOT_CARDS : FOOT) * rem };
  }
  // What the debrief covers: the sheet on the left and the replay controls along the bottom.
  debriefMargins() {
    const sheet = this.debrief.sheet.getBoundingClientRect(), bar = this.debrief.bar.getBoundingClientRect(); return { left: Math.min(sheet.right, window.innerWidth * 0.5), bottom: Math.min(window.innerHeight - bar.top, window.innerHeight * 0.3) };
  }
  // The same on the world map. A column counts at full width once a card is open in it; the short lists that are always
  // there do not, or the map would have to move aside for empty space. `rects` has every panel as it is now,
  // [{ x0, y0, x1, y1 }], for whoever wants to keep towns out from under those too. bare: the panels are hidden (H).
  worldMargins() {
    const rem = remSize(), rects = [], { bare } = this.tidy;
    for (const el of [this.overview.el, this.territory.el, this.groups.el, this.group.el, this.radioLog.el, this.coach.el]) {
      if (bare || this.hud.hasAttribute('hidden') || el.hasAttribute('hidden')) continue;
      const r = el.getBoundingClientRect(); if (r.width > 0) rects.push({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
    }
    const open = card => !bare && !card.el.hasAttribute('hidden');
    return { left: open(this.territory) ? 21.3 * rem : rem, right: open(this.group) ? 24 * rem : rem, top: 3.6 * rem, bottom: rem, rects, bare };
  }
  // News from before a new screen is old news, and it would cover the buttons.
  clearToasts() { for (const t of this.toasts) t.el.remove(); this.toasts = []; }
}

const remSize = () => (typeof getComputedStyle === 'function' && parseFloat(getComputedStyle(document.documentElement).fontSize)) || 14;
// Not every computer has a condensed font. Where all of them are missing the labels get smaller, so they still fit.
function narrowFont() {
  try {
    const c = document.createElement('canvas').getContext('2d'), width = font => { c.font = `40px ${font}`; return c.measureText('Defend Ambush').width; };
    return ['DIN Condensed', 'Avenir Next Condensed', 'Arial Narrow'].some(f => ['monospace', 'serif'].every(or => width(`"${f}", ${or}`) !== width(or)));
  } catch { return true; }
}
