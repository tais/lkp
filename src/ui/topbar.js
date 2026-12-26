// The strip along the top. On the map: where you are, the battles, your points and the clock. In a battle it tells how that goes: who is winning, the
// objectives as flags, the buttons of the dialogs, and the time left where the clock of the map stands. Nothing in it moves while it is on the screen:
// every part has a room of its own, as wide as its longest word, and a town keeps the place of its tab from the first alarm to the debrief.
import { h, setText, setClass, setAttr, setStyle, setHtml, show, onPress, KeyedList } from './dom.js';
import { icon } from './icons.js';
import { SIGNS, FLAG } from './signs.js';
import { leaderOf, forcesIn } from './hand.js';
import { Reinforcements, holderOf, HELD } from './battlePanel.js';
import { tip } from './tooltip.js';
import { KEYS } from './keys.js';
import { odds, chosen } from './odds.js';
import { battleMood, battleState, troubleCount, goalWords, num, mmss, plural, crewText, cap } from './format.js';

const SPEEDS = [1, 2, 4], BREAKING = 35; // from this nerve on the whole force may give up, see battle.js
const LOOK = { plan: 'hourglass', fight: null, led: null, won: 'ready', lost: 'destroyed' }, SIGN_OF = { fight: SIGNS.swords, led: SIGNS.him }, lookOf = k => SIGN_OF[k] || icon(LOOK[k]);

export class TopBar {
  constructor({ actions, newCampaign, showResult, openMenu, toggleSound, raise = null, extra = [] }) {
    this.actions = actions; this.state = null; this.places = new Map(); this.arrived = 0; this.troubles = new Map(); // territoryId -> trouble count when last looked at

    this.crumbWorld = tip(onPress(h('button.crumb', { text: 'World' }), () => actions.zoomOut()), { title: 'World map', key: KEYS.world, text: 'Zoom all the way out.' });
    this.crumbTerritory = tip(onPress(h('button.crumb.is-town'), () => actions.focusTerritory(this.state.territory.id)), () => ({ title: this.state.territory ? this.state.territory.name : '', text: this.state.world.mission ? 'See the whole field.' : 'Zoom to this territory.' }));
    this.crumbBattle = tip(onPress(h('button.crumb', { text: 'Battle' }), () => actions.focusBattle(this.state.territory.id)), { title: 'Battle', text: 'Zoom in and take command.' });
    this.sep1 = h('span.crumb-sep', { text: '/', 'aria-hidden': 'true' }); this.sep2 = h('span.crumb-sep', { text: '/', 'aria-hidden': 'true' });

    this.clockDay = h('span.clock-day'); this.clockHour = h('span.clock-hour'); this.clock = tip(h('div.clock', null, this.clockDay, this.clockHour), 'World clock. One hour passes every 20 seconds at normal speed.');
    const lost = h('div.tab-set'), live = h('div.tab-set'), done = h('div.tab-set'); this.tabs = h('div.tabs', { role: 'group', 'aria-label': 'Battles' }, lost, live, done);
    this.threatList = new KeyedList(lost, t => this.makeThreat(t), (row, t) => this.updateThreat(row, t)); // our towns the enemy is walking into
    this.tabList = new KeyedList(live, b => this.makeTab(b), (row, b) => this.updateTab(row, b));
    this.doneList = new KeyedList(done, w => this.makeDone(w), (row, w) => this.updateDone(row, w)); // finished battles whose debrief waits

    this.points = h('span.stat-value'); this.income = h('span.stat-sub');
    this.money = tip(onPress(h('button.stat', { 'aria-label': 'Raise troops with your points' }, h('span.stat-label', { text: 'Points' }), this.points, this.income), () => raise && raise()), () => ({ title: 'Points', key: KEYS.forces, text: 'Click to spend them: new squads, replacements, training and kits. Territory pays income every hour, half when it is cut off.' }));

    // It shows how things are: a green play sign that moves, or a pause sign and the word on amber. A click changes it.
    this.pauseSign = h('span.pause-sign', { html: icon('play') }); this.pauseWord = h('span.pause-word', { text: 'Paused', role: 'status', hidden: '' });
    this.pause = tip(onPress(h('button.square.pause', null, this.pauseSign, this.pauseWord), () => actions.togglePause()), () => ({ title: this.state && this.state.paused ? 'Resume' : 'Pause', key: KEYS.pause, text: 'You can give orders while paused.' }));
    this.speeds = SPEEDS.map(n => tip(onPress(h('button.square.speed', { text: `${n}x`, 'aria-label': `Speed ${n} times` }), () => actions.setSpeed(n)), { title: n === 1 ? 'Normal speed' : `${n} times speed`, key: `${KEYS.slower} ${KEYS.faster}`, text: 'Slower or faster.' }));
    this.battle = new BattleBar({ actions });
    this.time = h('div.time', { role: 'group', 'aria-label': 'Time' }, h('div.time-slot', null, this.clock, this.battle.left), this.pause, ...this.speeds);
    // Once the war is over the clock stands still, so the way on takes the place of the time controls.
    this.after = h('div.after-war', { role: 'group', 'aria-label': 'End of the campaign', hidden: '' },
      tip(onPress(h('button.quiet', { text: 'Result' }), showResult), 'How the campaign ended, and who made it.'), tip(onPress(h('button.primary', { text: 'New campaign' }), newCampaign), 'Choose a seed and start again.'));
    this.mute = tip(onPress(h('button.square', { html: icon('sound') }), toggleSound), () => ({ title: this.silent ? 'Sound on' : 'Sound off', key: KEYS.mute, text: 'The menu has a volume control.' }));
    this.menu = tip(onPress(h('button.square', { html: icon('menu'), 'aria-label': 'Menu' }), openMenu), { title: 'Menu', key: 'Esc', text: 'How to play, keys, settings, and the way back to the title.' });

    this.el = h('header.topbar', null,
      h('nav.crumbs', { 'aria-label': 'Zoom level' }, this.crumbWorld, this.sep1, this.crumbTerritory, this.sep2, this.crumbBattle),
      this.battle.el, this.tabs, this.battle.tools, this.money,
      this.time, this.after, ...extra, h('div.sys', null, this.mute, this.menu));
  }

  makeThreat() {
    const row = { t: null, name: h('span.tab-name'), mood: h('span.tab-mood'), bar: h('i') };
    // Help has to come from somewhere else, so this leads to the map with the town picked, not to its streets.
    row.el = tip(onPress(h('button.tab.is-threat', null, h('span.tab-alert', { html: icon('alert') }), row.name, row.mood, h('span.bar', null, row.bar)), () => {
      const { view, mode } = this.state; view.selectedTerritory = row.t.territoryId; view.selectedGroup = null; if (mode !== 'world') this.actions.zoomOut();
    }), () => {
      const near = this.state.world.relief && this.state.world.relief(row.t.territoryId), help = near ? `${near.group.name} is the nearest, ${near.hours < 1.5 ? 'about an hour' : `about ${Math.round(near.hours)} hours`} away.` : 'Nobody is near enough to help.';
      return { title: `${row.t.name} is falling`, text: `${Math.round(row.t.progress * 100)}% taken, and nobody is defending it. ${help}`, note: row.t.capital ? 'This is your capital. Losing it loses the war.' : '', tone: 'warn' };
    });
    return row;
  }
  updateThreat(row, t) {
    row.t = t; const text = t.capital ? 'Capital falling' : 'Being taken'; setText(row.name, t.name); setText(row.mood, text); setAttr(row.el, 'aria-label', `${t.name}. ${text}, ${Math.round(t.progress * 100)} percent`);
    setStyle(row.bar, 'width', `${Math.round(t.progress * 50) * 2}%`);
  }

  makeTab(battle) {
    const look = h('span.tab-look'), name = h('span.tab-name'), left = h('span.tab-left'), alert = h('span.tab-alert', { html: icon('alert') });
    const row = { battle, name, look, left, alert, el: null };
    row.el = tip(onPress(h('button.tab', null, look, name, left, alert), () => this.actions.focusBattle(row.battle.spec.territoryId)), () => {
      const m = battleMood(row.battle), led = row.battle.sides.blue.delegated, left = this.planLeft(row.battle);
      if (this.auto(row.battle)) return { title: row.battle.spec.name, text: `${m.text}. Your lieutenant fights this one out in a few seconds.` };
      if (this.waits(row.battle)) return { title: row.battle.spec.name, key: KEYS.nextBattle, text: 'Your squads wait for you to place them.', note: left === null ? '' : `In ${mmss(left)} your lieutenant starts without you.`, tone: 'warn' };
      return { title: row.battle.spec.name, key: KEYS.nextBattle, text: `${m.text}. ${led ? 'Your lieutenant has command.' : 'You have command.'}`, note: row.bad ? 'Something went wrong here since you last looked.' : '', tone: 'warn' };
    });
    return row;
  }
  auto(battle) { return (this.state.calls || []).some(c => c.kind === 'running' && c.id === battle.spec.territoryId); }
  waits(battle) { return battle.phase === 'deploy' && this.state.battle !== battle; }
  // Real seconds until the lieutenant starts a battle that still waits for a plan, or null while he does not count.
  planLeft(battle) { const left = this.waits(battle) ? (this.state.planLeft || {})[battle.spec.territoryId] : null; return Number.isFinite(left) ? Math.max(0, Math.ceil(left)) : null; }
  updateTab(row, battle) {
    row.battle = battle;
    const id = battle.spec.territoryId, mood = battleMood(battle), here = this.state.battle === battle, trouble = troubleCount(battle);
    if (here || !this.troubles.has(id)) this.troubles.set(id, trouble);
    row.bad = !here && trouble > this.troubles.get(id);
    const left = this.planLeft(battle); setText(row.left, left === null ? '' : mmss(left)); show(row.left, left !== null); setClass(row.left, 'warn', left !== null && left <= 15);
    const look = battleState(battle, { auto: this.auto(battle) }), say = { plan: 'waits for your plan', fight: `you lead, ${mood.text.toLowerCase()}`, led: `your lieutenant leads, ${mood.text.toLowerCase()}`, won: 'won', lost: 'lost' }[look];
    setText(row.name, battle.spec.name); setHtml(row.look, lookOf(look)); setAttr(row.el, 'data-look', look); setAttr(row.el, 'aria-label', `${battle.spec.name}, ${say}${row.bad ? ', trouble' : ''}`);
    setClass(row.el, 'is-here', here); setAttr(row.el, 'aria-current', here ? 'true' : null);
    setClass(row.el, 'has-alert', row.bad);
  }
  makeDone(w) {
    const row = { w, name: h('span.tab-name'), look: h('span.tab-look'), el: null };
    row.el = tip(onPress(h('button.tab.is-done', null, row.look, row.name, h('span.tab-mood', { text: 'Debrief' })), () => this.actions.openDebrief(row.w.territoryId)),
      () => ({ title: row.w.name, text: `${row.w.winner === 'blue' ? 'We hold the ground' : 'We lost the ground'}${row.w.change ? `: ${lossLine(row.w.change.losses)}` : ''}. Watch it again, with the enemy.` }));
    return row;
  }
  updateDone(row, w) { row.w = w; setText(row.name, w.name); setAttr(row.el, 'aria-label', `${w.name}, debrief ready`); const look = w.winner === 'blue' ? 'won' : 'lost'; setAttr(row.el, 'data-look', look); setHtml(row.look, lookOf(look)); }
  // The battle that most needs attention, for the alert key and for tests.
  alerts() { return [...this.tabList.rows.values()].filter(r => r.bad).map(r => r.battle); }

  // Every frame: only what must react at once.
  // looking: no end screen or title in front.
  fast(state, looking = true) {
    this.state = state; show(this.time, !state.ended); show(this.after, !!state.ended && looking);
    const inBattle = state.mode === 'battle' && !!state.battle, still = inBattle && state.battle.phase !== 'live'; // while the squads are being placed nothing runs, whatever the speed
    setClass(this.el, 'is-paused', state.paused && !state.ended); setClass(this.el, 'is-still', still); setClass(this.el, 'in-battle', inBattle); setHtml(this.pauseSign, icon(state.paused ? 'pause' : 'play')); show(this.pauseWord, state.paused); setAttr(this.pause, 'aria-label', state.paused ? 'Resume' : 'Pause'); setAttr(this.pause, 'aria-pressed', state.paused ? 'true' : 'false');
    show(this.clock, !inBattle); show(this.money, !inBattle && !state.world.mission); for (const el of [this.battle.el, this.battle.tools, this.battle.left]) show(el, inBattle); if (inBattle) this.battle.fast(state);
    this.speeds.forEach((b, i) => { const on = !state.paused && state.speed === SPEEDS[i]; setClass(b, 'is-on', on); setAttr(b, 'aria-pressed', state.speed === SPEEDS[i] ? 'true' : 'false'); });
    this.silent = state.muted || state.volume === 0; setHtml(this.mute, icon(this.silent ? 'muted' : 'sound')); setAttr(this.mute, 'aria-label', this.silent ? 'Sound on' : 'Sound off');
    const [day, hour = ''] = (state.clockText || '').split(/\s{2,}/); setText(this.clockDay, day); setText(this.clockHour, hour);
    // On the world map a selected territory shows here too, as the way in.
    const t = state.territory, deep = t && t.name, single = !!state.world.mission, fight = !single && t && state.battles.some(b => b.spec.territoryId === t.id);
    setClass(this.crumbWorld, 'is-here', state.mode === 'world'); show(this.crumbWorld, !single); // around a single mission there is no world
    show(this.crumbTerritory, !!deep); show(this.sep1, !!deep && !single); if (deep) setText(this.crumbTerritory, t.name);
    setClass(this.crumbTerritory, 'is-here', state.mode === 'region' || inBattle);
    show(this.crumbBattle, !!(deep && fight && !inBattle)); show(this.sep2, !!(deep && fight && !inBattle)); // in the battle the name of the place says it
    setClass(this.crumbBattle, 'is-here', state.mode === 'battle');
  }
  slow(state) {
    const own = state.world.sides.blue; setText(this.points, num(own.points)); setText(this.income, `+${num(own.income)} an hour`);
    const threats = [...(state.threats || state.world.threats())].sort((a, b) => b.capital - a.capital || b.progress - a.progress); this.threatList.sync(threats, t => t.territoryId);
    const many = threats.length + state.battles.length + state.waiting.length; setClass(this.tabs, 'is-crowded', many > window.innerWidth / 300);
    const inBattle = state.mode === 'battle' && !!state.battle; if (inBattle) { this.battle.slow(state); this.troubles.set(state.battle.spec.territoryId, troubleCount(state.battle)); } // the battle you stand in has the whole bar, so its tab goes
    this.tabList.sync(state.world.mission ? [] : inBattle ? state.battles.filter(b => b !== state.battle) : state.battles, b => b.spec.id); this.doneList.sync(state.waiting, w => w.territoryId);
    const ids = [...threats.map(t => t.territoryId), ...state.battles.map(b => b.spec.territoryId), ...state.waiting.map(w => w.territoryId)]; for (const id of this.places.keys()) if (!ids.includes(id)) this.places.delete(id); for (const id of ids) if (!this.places.has(id)) this.places.set(id, ++this.arrived);
    for (const [list, of] of [[this.threatList, r => r.t.territoryId], [this.tabList, r => r.battle.spec.territoryId], [this.doneList, r => r.w.territoryId]]) for (const r of list.rows.values()) setStyle(r.el, 'order', String(this.places.get(of(r))));
    if (this.troubles.size > state.battles.length) {
      const live = new Set(state.battles.map(b => b.spec.territoryId));
      for (const id of this.troubles.keys()) if (!live.has(id)) this.troubles.delete(id);
    }
  }
}
// What the bar has while you stand in a battle: how it goes on the left, the buttons beside the time on the right, and the time left in the place of the clock.
export class BattleBar {
  constructor({ actions }) {
    this.state = null;
    this.flags = h('span.flags'); this.flagRows = new KeyedList(this.flags, () => this.makeFlag(), (row, o) => this.fillFlag(row, o));
    this.goals = tip(h('button.goals', null, this.flags), () => ({ title: goalWords(this.state.battle).join(' '), text: this.sayGoals(), note: 'Click for the whole situation.' }));
    // Blue pushes from the left, red from the right. Theirs is a guess from what our men saw, never the truth.
    this.oddsWord = h('span.odds-word'); this.oddsFill = h('i'); this.odds = tip(h('button.odds', null, this.oddsWord, h('span.odds-bar', null, this.oddsFill)), () => this.sayOdds());
    this.leftText = h('span'); this.left = tip(h('span.time-left', { hidden: '' }, h('span.time-sign', { html: icon('hourglass') }), this.leftText), () => ({ title: 'Time left', text: 'When it runs out, the defender keeps the ground.' }));
    const button = (name, sign, text, help) => tip(h(`button.top-btn.${name}`, { 'aria-label': text }, // on a narrow screen the word goes
      h('span.top-sign', { html: sign }), h('span.top-word', { text })), help);
    this.situation = button('situation-btn', SIGNS.situation, 'Situation', { title: 'Situation', key: KEYS.situation, text: 'The objectives, what we know of the enemy, who can help from afar. Auto-resolve and Withdraw are in here too.' });
    this.help = button('help-btn', SIGNS.help, 'Reinforcements', () => ({ title: 'Reinforcements', key: KEYS.help, text: this.coming.length ? `${this.coming.map(c => `${c.title}, ${c.note}`).join('. ')}.` : 'Who can come to this battle, and how long that takes.' }));
    this.count = h('span.top-count', { hidden: '' }); this.help.append(this.count); this.coming = [];
    this.lead = onPress(button('lead-btn', SIGNS.him, 'Lieutenant', () => ({ title: 'Lieutenant', key: KEYS.lieutenant, text: { him: 'He leads every squad. Any order you give takes command back.', both: 'He leads some of your task forces. Click to give him everybody.', you: 'You lead. Click to hand every squad to your lieutenant. Any order you give takes command back.' }[this.who], note: forcesIn(this.state.battle).length > 1 ? 'The sign on the head of a task force does this for that one.' : '' })), () => actions.delegate(this.who !== 'him'));
    setAttr(this.lead, 'role', 'switch');
    this.radio = button('radio-btn', SIGNS.radio, 'Radio', { title: 'Radio', key: KEYS.radio, text: 'Everything that was said, with the places it is about.' });
    this.el = h('div.battle-bar', { role: 'group', 'aria-label': 'This battle', hidden: '' }, this.odds, this.goals);
    this.tools = h('span.top-group', { role: 'group', 'aria-label': 'Dialogs', hidden: '' }, this.situation, this.help, this.lead, this.radio);
  }
  makeFlag() { const row = { ring: h('span.flag-ring', { html: FLAG }) }; row.el = row.ring; return row; }
  // progress runs from -1 (theirs) to +1 (ours). The ring is there only while both want the place, and fills with whoever is winning it.
  fillFlag(row, o) { setAttr(row.el, 'data-owner', holderOf(o)); setStyle(row.el, '--ours', `${Math.round((o.progress + 1) * 25) * 2}%`); }
  sayOdds() {
    const o = this.now, b = this.state.battle, five = v => `${Math.round(v * 20) * 5}%`, fell = [o.men && plural(o.men, 'man', 'men'), o.vehicles && plural(o.vehicles, 'vehicle')].filter(Boolean).join(' and '); if (!o) return '';
    return {
      title: `Who is winning: ${o.text.toLowerCase()}`, text: `We have ${five(o.ours)} of our strength left and hold ${o.mine} of ${o.total} objectives. They have about ${five(o.theirs)} left${fell ? `: we saw ${fell} go down` : ''}.`,
      note: b.sides.blue.forceMorale < BREAKING ? 'Our nerve is nearly gone. If it breaks, the battle is lost.' : 'Their side is a guess from reports and from what your men see.', tone: b.sides.blue.forceMorale < BREAKING ? 'warn' : '',
    };
  }
  sayGoals() { return this.state.battle.objectives.map(o => `${cap(o.name)}: ${HELD[holderOf(o)]}`).join('. ') + '.'; }
  fast(state) { this.state = state; show(this.help, !state.world.mission); } // nobody else can come to a single mission
  slow(state) {
    this.state = state; const b = state.battle, own = b.sides.blue, live = b.phase === 'live', left = Math.max(0, (state.timeLimit || 900) - b.time);
    this.flagRows.sync(b.objectives, o => o.id); setAttr(this.goals, 'aria-label', `Objectives. ${this.sayGoals()}`);
    const o = this.now = odds(b, chosen(state.world.mission)), breaking = live && own.forceMorale < BREAKING; setStyle(this.oddsFill, 'width', `${Math.round(o.share * 50) * 2}%`);
    setText(this.oddsWord, breaking ? 'Our men waver' : o.text); setAttr(this.odds, 'data-tone', breaking ? 'bad' : o.key); setAttr(this.odds, 'aria-label', `Who is winning: ${o.text.toLowerCase()}${breaking ? ', our men waver' : ''}`);
    setText(this.leftText, mmss(left)); setClass(this.left, 'warn', live && left < 60); setClass(this.left, 'is-off', !live);
    this.coming = Reinforcements.coming(state); setText(this.count, this.coming.length || ''); show(this.count, this.coming.length > 0); setAttr(this.help, 'aria-label', this.coming.length ? `Reinforcements, ${this.coming.length} on the way` : 'Reinforcements');
    this.who = leaderOf(b); setClass(this.lead, 'is-on', this.who === 'him'); setClass(this.lead, 'is-part', this.who === 'both'); setAttr(this.lead, 'aria-checked', { him: 'true', both: 'mixed', you: 'false' }[this.who]);
  }
}
// The price of a battle nobody watched.
const lossLine = ({ men = 0, captured = 0, wounded = 0, vehicles = 0, aircraft = 0, ...rest } = {}) => `${men - captured} killed${crewText({ ...rest, aircraft })}, ${wounded} wounded${captured ? `, ${captured} captured` : ''}${vehicles ? `, ${plural(vehicles, 'vehicle')} lost` : ''}${aircraft ? ', our helicopters shot down' : ''}`;
