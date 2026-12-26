// The Forces screen: everything about raising troops, in the middle of the map. On the left the task forces there are, in the middle where
// fresh troops come in and which ones, on the right the task force you are putting together. Nothing is paid before "Send for them".
// The game decides when it is open (state.forces, see docs/CONTRACT.md) and stops the clock meanwhile.
import { UNIT_TYPES } from '../data/units.js';
import { MAX_GROUP_SQUADS } from '../core/constants.js';
import { isDrone, droneRule, closed } from '../world/air.js';
import { h, setText, setClass, setAttr, setHtml, setEnabled, show, onPress, KeyedList } from './dom.js';
import { icon, unitIcon } from './icons.js';
import { tip } from './tooltip.js';
import { isControl } from './input.js';
import { toggle } from './menu.js';
import { num, plural, idOf, shortHours } from './format.js';
import { ownGroups, placeName, shortName, groupWhere, chosenIds, fillMix, makeChip, setChip, STOPS, KitRow, SquadLine, PriceButton, refillState, trainState, transportText, carrierIcon, CARRIER, tightName, typesText, supplyState, convoyFor, convoyText, groupsToCome } from './troops.js';

const ALONE = 'A drone flies alone', FULL = MAX_GROUP_SQUADS, BROKE = /^Needs [\d,]+ more point/, NO_ROAD = /^No road/;
// What a unit is good for, and one thing to remember about it. The whole story is in the text under the mouse.
const UNITS = {
  rifle: ['Against infantry', 'Steady in any job'], assault: ['Against men in houses', 'Fast, weak in the open'], mg: ['Against men in the open', 'Pins what it sees, slow'],
  sniper: ['Against men far away', 'Best eyes on the field'], at: ['Against tanks, vehicles', 'Five guided missiles'], mortar: ['Against men behind cover', 'Fires over buildings'],
  engineer: ['Upgrades defenses', 'Blows doors into houses'], drone: ['Finds the enemy', 'Flies until it is shot down'], command: ['Steadies teams near it', 'Within 30 metres'],
  mrap: ['Against infantry', 'Rifles cannot hurt it'], ifv: ['Against men, vehicles', 'No match for a tank'], tank: ['Against tanks, vehicles', 'Half blind in a town'],
  truck: ['Supplies and shells', 'Fills up teams in battle'], aa: ['Against aircraft', 'Frightens infantry too'], cmdv: ['Steadies teams near it', 'Guns fire sooner, closer'],
  battery: ['Shells and smoke', 'Reaches 28 km'], rockets: ['Against men in the open', 'One salvo a battle, 46 km'], gunship: ['Against tanks, vehicles', 'From an airfield, 52 km'],
  uav: ['Finds columns and guns', 'Any town, flies alone'], patriot: ['Stops missiles, drones', 'Reaches 28 km'],
};
const KINDS = [['Infantry', d => d.kind === 'infantry' && !d.offMap], ['Vehicles', d => d.kind === 'vehicle'], ['Long range, never on the battlefield', d => !!d.offMap]];
const OURS = Object.keys(UNIT_TYPES).filter(t => UNIT_TYPES[t].sides.includes('blue')), LIST = OURS.filter(t => !UNIT_TYPES[t].airWar), AIR = OURS.filter(t => UNIT_TYPES[t].airWar), INDEX = t => { const i = Object.keys(UNITS).indexOf(t); return i < 0 ? 99 : i; };
export const PACKAGES = [
  { name: 'Infantry platoon', units: ['rifle', 'rifle', 'mg'], text: 'Takes a town nobody defends, and holds it.' },
  { name: 'Tank hunters', units: ['at', 'at', 'rifle'], text: 'Two missile teams, and somebody to guard them.' },
  { name: 'Fire support', units: ['battery', 'rifle'], text: 'Shells and smoke for every battle within 28 km. The rifles keep the guns from being overrun.' },
  { name: 'Armoured fist', units: ['tank', 'ifv', 'rifle'], text: 'For an attack over open ground.' },
  { name: 'Air defence', units: ['aa', 'rifle'], text: 'Keeps jets, drones and helicopters away.' },
];
const LANDS = { base: { icon: 'capital', name: 'Capital', text: 'Everything' }, air: { icon: 'airfield', name: 'Airfield', text: 'no vehicles' }, sea: { icon: 'port', name: 'Port', text: 'no helicopters' } };
const LAND_TIP = { base: 'Everything can be raised in the capital, in half an hour.', air: 'Planes bring infantry of every kind, in an hour. Helicopters fly in themselves. Vehicles and guns are too heavy.', sea: 'Ships bring everything except helicopters, tanks as well. They take two hours.' };
const COMES = { base: 'Gathers at', air: 'By plane to', sea: 'By ship to' }, comes = (world, id) => `${COMES[world.landing(id)]} ${placeName(world, id)}`;

export class ForcesScreen {
  constructor(ctx) {
    this.ctx = ctx; this.state = null; this.world = null; this.asked = null;
    this.target = null; this.site = null; this.sent = ''; this.picks = []; // sent: what went out last, until he picks or chooses something. target: the task force they join, null a new one
    const redo = () => this.slow(this.state);
    // ---- left
    this.fresh = tip(onPress(h('button.force-new', null, h('span', { html: icon('plus') }), h('span', { text: 'New task force' })), () => this.choose(null)), 'Put a new task force together. Up to ten squads.');
    this.list = h('ul.force-list'); this.rows = new KeyedList(this.list, () => this.makeRow(), (row, e) => this.fillRow(row, e));
    // ---- middle
    this.siteBox = h('div.site-list', { role: 'group', 'aria-label': 'Where they come in' }); this.noSite = h('p.fine.warn', { text: 'Nothing can land right now. You need the capital, an airfield or a port, connected and without fighting.' }); this.siteNote = h('p.fine');
    this.sites = new KeyedList(this.siteBox, () => {
      const row = { s: null, icon: h('span'), name: h('span.site-name'), time: h('span.cost'), sub: h('span.site-sub') };
      row.el = tip(onPress(h('button.site', null, row.icon, row.name, row.time, row.sub), () => { this.site = row.s.id; redo(); }, () => ctx.say(`${row.s.name}: ${row.s.why.toLowerCase()}.`)), () => ({ title: `${row.s.name}, ${LANDS[row.s.how].name.toLowerCase()}`, text: LAND_TIP[row.s.how], note: row.s.why ? `${row.s.why}.` : this.target ? `There in ${shortHours(row.s.hours)}, the way by truck included.` : '', tone: row.s.why ? 'warn' : '' }));
      return row;
    }, (row, s) => {
      row.s = s; const L = LANDS[s.how], on = s.id === this.site; setHtml(row.icon, icon(L.icon)); setText(row.name, s.name); setText(row.time, s.why ? '' : shortHours(s.hours)); setText(row.sub, s.left ? `Runway closed, ${shortHours(s.left)}` : s.why || (s.how === 'base' ? 'Capital, everything' : `${L.name}, ${L.text}`));
      setClass(row.sub, 'warn', !!s.why); setClass(row.el, 'is-on', on); setAttr(row.el, 'aria-pressed', on ? 'true' : 'false'); setEnabled(row.el, !s.why);
    });
    this.packs = PACKAGES.map(p => {
      const cost = h('span.cost'), el = onPress(h('button.pack', null, h('span.pack-name', { text: p.name }), h('span.strip', null, ...p.units.map(u => h('span.mix', { html: unitIcon(u) }))), cost), () => this.add(p.units), () => ctx.say(`${this.why(p.units)}.`));
      tip(el, () => { const why = this.why(p.units); return { title: p.name, text: `${typesText(p.units)}. ${p.text}`, note: why ? `${why}.` : 'Click to add them.', tone: why ? 'warn' : '' }; }); return { p, el, cost };
    });
    const makeCard = type => {
      const d = UNIT_TYPES[type], [good, line] = UNITS[type] || [d.desc, ''], cost = h('span.cost'), count = h('span.unit-count'), note = h('span.unit-line'), against = h('span.unit-good', { text: good });
      const el = onPress(h('button.unit-card', null, h('span.squad-icon', { html: unitIcon(type) }), h('span.unit-name', { text: { mg: 'Machine gun', battery: 'Howitzer battery', gunship: 'Attack helicopters' }[type] || tightName(type) }), count, cost, against, note), () => this.add([type]), () => ctx.say(`${this.why([type])}.`));
      tip(el, () => { const why = this.why([type]); return { title: d.name, text: d.desc, note: why ? `${why}.` : `${this.price(type)} points. Click to add it.`, tone: why ? 'warn' : '' }; });
      return { type, el, cost, count, note, line, d };
    };
    this.cards = [...LIST].sort((a, b) => INDEX(a) - INDEX(b)).map(makeCard); this.airCards = AIR.map(makeCard); this.hasAir = false; // those two lie in a drawer until there is an air war
    const sections = KINDS.map(([title, is]) => [h('h3', { text: title }), this.grid = h('div.unit-grid', { role: 'group', 'aria-label': title }, ...this.cards.filter(c => is(c.d)).map(c => c.el))]).flat();
    // ---- right
    this.chip = makeChip(); this.name = h('h2'); this.where = h('p.fine'); this.size = h('span.head-note');
    this.auto = toggle('Refill by itself', () => { const g = this.group(); if (g) ctx.actions.worldCommand({ type: 'auto', groupId: g.id, on: !g.autoRefill }); redo(); }); tip(this.auto.el, { title: 'Refill by itself', text: AUTO });
    this.allKits = new KitRow(ctx, true); this.tools = h('div.force-tools', null, this.auto.el, this.allKits.el);
    this.places = h('ol.places'); this.placeRows = new KeyedList(this.places, e => this.makePlace(e), (row, e) => row.set(e));
    this.stops = STOPS.map(s => { const mark = h('span'), el = h('span.tag', null, mark, h('span', { text: s.name })), o = { s, el, mark, on: false }; tip(el, () => ({ title: o.on ? `Can stop ${s.name.toLowerCase()}` : `Cannot stop ${s.name.toLowerCase()}`, text: o.on ? s.how : s.without })); return o; });
    this.stopBox = h('div.tags.stops', null, h('span.stat-label', { text: 'Can stop' }), ...this.stops.map(o => o.el));
    this.route = h('p.route'); this.total = h('span.total'); this.purse = h('span.fine'); this.whyText = h('p.fine.why-not', { role: 'status' });
    this.go = tip(onPress(h('button.primary.send-btn', { text: 'Send for them' }), () => this.send(), () => ctx.say(this.block)), () => ({ title: 'Send for them', key: 'Enter', text: 'Pays for the squads and brings them in. This screen stays open for the next task force.', note: this.block || '', tone: 'warn' }));
    this.undo = tip(onPress(h('button.quiet.reset-btn', { text: 'Reset' }), () => this.reset(), () => ctx.say('Nothing to reset.')), { title: 'Reset', text: 'Takes out everything you picked and have not sent for yet. It costs nothing. Squads that are on their way still come.' });
    this.shut = tip(onPress(h('button.head-btn', { html: icon('close'), 'aria-label': 'Close' }), () => this.close()), { title: 'Close', key: 'Esc', text: 'What you picked stays here until you come back.' });
    this.card = h('section.panel.forces-card', { role: 'dialog', 'aria-label': 'Forces', tabindex: '-1' },
      h('div.forces-left', null, h('header.panel-head', null, h('h2', { text: 'Your task forces' })), this.fresh, this.list),
      h('div.forces-mid', null, h('header.panel-head', null, h('h2', { text: 'Where they come in' })), h('div.forces-scroll', null, this.siteBox, this.noSite, h('div.site-note', null, this.siteNote), h('h3', { text: 'Ready-made' }), h('div.pack-list', { role: 'group', 'aria-label': 'Ready-made' }, ...this.packs.map(p => p.el)), ...sections)),
      h('div.forces-right', null, h('header.panel-head', null, this.chip, this.name, this.size, this.shut), this.where, this.tools, this.places, this.stopBox,
        h('footer', null, h('div.route-slot', null, this.route), h('div.pay', null, this.total, this.purse, this.undo, this.go), this.whyText)));
    this.el = h('div.forces', { hidden: '' }, this.card);
    this.el.addEventListener('pointerdown', e => { this.pressed = e.target; }); // a click that began on the card and slipped off it closes nothing
    this.el.addEventListener('click', e => { if (e.target === this.el && (!this.pressed || this.pressed === this.el)) this.close(); });
  }
  get isOpen() { return !this.el.hasAttribute('hidden'); }
  open({ siteId = null, groupId = null, fresh = false } = {}) { this.ctx.actions.forces(true, { siteId, groupId, fresh }); }
  close() { this.ctx.actions.forces(false); }

  // ---------- open or shut ----------
  fast(state) {
    this.state = state; const q = state.forces || null, was = this.isOpen, fresh = q && state.world && (!was || q.n !== this.asked || state.world !== this.world);
    if (fresh) { this.answer(q); this.slow(state); }
    show(this.el, !!q); if (q && fresh) { const row = this.rows.rows.get(this.target); if (row && row.el.scrollIntoView) row.el.scrollIntoView({ block: 'nearest' }); }
    if (!!q === was) return;
    if (q) this.card.focus({ preventScroll: true }); else if (this.el.contains && this.el.contains(document.activeElement)) document.activeElement.blur();
  }
  // Somebody asks for troops: here, for this task force, or just so. ctx.want: units that are needed, asked for by a panel.
  answer(q) {
    const { world, view } = this.state, want = this.ctx.want; this.ctx.want = null; this.asked = q.n; this.sent = '';
    if (world !== this.world) { this.world = world; this.picks = []; this.target = this.site = null; }
    const was = this.target, chosen = [...chosenIds(view)], only = chosen.length === 1 && ownGroups(world).find(g => g.id === chosen[0]);
    if (q.groupId) this.target = q.groupId; else if (q.fresh || q.siteId) this.target = null; else if (!this.picks.length) this.target = only && this.room(only.id) > 0 ? only.id : null; // what lies ready from last time stays
    if (this.target !== was) this.picks = [];
    if (want) { this.picks = want.slice(0, this.room(this.target)); }
    this.asksFor = q.siteId; this.pickSite(q.siteId || (this.target ? null : idOf(view.selectedTerritory)));
  }
  // The place that was asked for when something can land there, else the one that is there first. For a task force about half an hour more
  // is worth it where more can land: whoever starts at an airfield finds every vehicle too heavy. Then the town where it stands counts.
  pickSite(wish = null) {
    const { world } = this.state, open = this.siteList(world).filter(s => !s.why), fits = s => this.picks.every(u => world.canLand(s.id, u)), good = open.filter(fits), list = good.length ? good : open, near = s => (wish && !this.target && world.route ? (world.route('blue', s.id, wish) || { hours: 99 }).hours : s.hours);
    const g = this.group(), soon = Math.min(...list.map(near)) + 0.6, lands = s => LIST.filter(u => world.canLand(s.id, u)).length, here = s => (g && s.id === g.territoryId ? 1 : 0);
    const most = () => list.filter(s => near(s) <= soon).sort((a, b) => lands(b) - lands(a) || here(b) - here(a) || near(a) - near(b))[0], nearest = () => [...list].sort((a, b) => near(a) - near(b))[0];
    const at = list.find(s => s.id === wish) || (this.target ? most() : wish && !world.landing(wish) ? nearest() : list[0]); this.site = at ? at.id : null;
  }
  // Our own support sectors, the ones that are cut off or fought over included: why says so.
  siteList(world) {
    const works = new Set(world.landingSites('blue').map(t => t.id)), rank = { base: 0, sea: 1, air: 2 };
    return world.held('blue').filter(t => world.landing(t.id)).map(t => {
      const ask = world.canRaise(t.id, ['rifle'], this.target), why = !works.has(t.id) ? (ask.reason && !BROKE.test(ask.reason) && !NO_ROAD.test(ask.reason) && !/full$/.test(ask.reason) ? ask.reason : 'There is fighting here') : NO_ROAD.test(ask.reason || '') ? `No open road to ${this.shortTarget()}` : null;
      return { id: t.id, name: t.name, how: world.landing(t.id), hours: ask.hours, why, left: closed(world, t.id) };
    }).sort((a, b) => rank[a.how] - rank[b.how]);
  }

  // ---------- who they are for ----------
  group() { return this.target ? ownGroups(this.state.world).find(g => g.id === this.target) || null : null; }
  // A task force that is still on its way has no group yet, only transports that carry its name.
  incoming(id) { return id ? this.state.world.incoming(id) : []; }
  taken(id) { const g = ownGroups(this.state.world).find(o => o.id === id); return (g ? g.squads.length : 0) + this.incoming(id).reduce((n, t) => n + t.squads.length, 0); }
  room(id) { return this.alone(id) ? 0 : Math.max(0, FULL - this.taken(id)); } // two task forces that merged may expect more than there is room for
  alone(id) { const g = id && this.state.world.group(id); return !!g && isDrone(g) || this.incoming(id).some(isDrone); }
  targetName() { const g = this.group(), t = this.incoming(this.target)[0]; return g ? g.name : t && t.newGroup ? t.newGroup.name : 'New task force'; }
  shortTarget() { return shortName({ name: this.targetName() }); }
  choose(id) {
    this.sent = ''; this.target = id; this.picks.length = Math.min(this.picks.length, this.room(id)); this.pickSite(id ? null : idOf(this.state.view.selectedTerritory)); this.slow(this.state);
  }

  // ---------- what to bring ----------
  price(type) { return this.state.world.recruitCost(this.site, type, 'blue'); }
  // Why these cannot be added, or null. Too few points is no reason: planning costs nothing.
  why(types) {
    const { world } = this.state, room = this.room(this.target) - this.picks.length; if (!this.site) return 'Nothing can land right now';
    if (this.picks.includes('uav')) return `${ALONE}. Send it first`;
    if (types[0] === 'uav') { if (this.picks.length) return `${ALONE}. Send the others first`; const rule = droneRule(world, 'blue', types, null); if (rule) return rule; }
    const no = types.find(u => !world.canLand(this.site, u)); if (no) return UNIT_TYPES[no].air ? `${world.air ? 'Drones and helicopters' : 'Helicopters'} need an airfield or the capital` : 'Too heavy to fly in. Use a port or the capital';
    return types[0] === 'uav' || room >= types.length ? null : room > 0 ? `There is room for ${room} more` : this.target ? `${this.shortTarget()} is full, with ten squads` : 'A task force holds ten squads at most';
  }
  add(types) { const why = this.why(types); if (why) this.ctx.say(`${why}.`); else { if (types[0] === 'uav') this.target = null; this.sent = ''; this.picks.push(...types); } this.slow(this.state); } // a drone is always a new task force
  reset() { this.picks = []; this.slow(this.state); }
  drop(i) { this.picks.splice(i, 1); this.slow(this.state); }
  send() {
    this.slow(this.state); if (this.block) { this.ctx.say(this.block); return; }
    const r = this.ctx.actions.worldCommand({ type: 'raise', siteId: this.site, units: [...this.picks], ...(this.target ? { groupId: this.target } : {}) }); if (!r || !r.ok) return;
    const { world } = this.state, way = comes(world, this.site); this.sent = `Sent. ${way}, ${shortHours(r.hours || 0)}.`;
    // The screen stays open, on the task force they are for: there they stand, on their way. No note over the screen, it would lie on the
    // cards he wants next: the line above the price says it. A drone flies alone, so nobody can join it.
    this.target = this.picks.includes('uav') ? null : this.target || r.newGroupId; this.picks = []; this.slow(this.state); const row = this.rows.rows.get(this.target); if (row && row.el.scrollIntoView) row.el.scrollIntoView({ block: 'nearest' });
  }
  // on: what has the keyboard focus. Escape and B belong to the game.
  key(code, on) {
    if (code === 'Enter' && !isControl(on)) { this.send(); return true; }
    if (code === 'Backspace' && this.picks.length) { this.drop(this.picks.length - 1); return true; }
    return false;
  }

  // ---------- the lists ----------
  makeRow() {
    const row = { e: null, chip: makeChip(), name: h('span.group-name'), count: h('span.group-count'), where: h('span.group-where'), strip: h('span.strip'), text: h('span'), low: h('span.group-low', { html: icon('supply') }) }; row.where.append(row.text, row.low);
    row.refill = new PriceButton(this.ctx, 'Refill', 'refill', refillState); row.train = new PriceButton(this.ctx, 'Train', 'train', trainState);
    row.btn = tip(onPress(h('button.force-row', null, row.chip, row.name, row.count, row.where, row.strip), () => this.choose(row.e.id), () => this.ctx.say(`${ALONE}.`)), () => (row.lone ? { title: row.e.name, text: `${row.e.g ? groupWhere(this.state.world, row.e.g) : row.e.note}.`, note: `${ALONE}.` } : { title: row.e.name, text: `${typesText(row.e.squads.map(s => s.type)) || 'Nobody yet'}. ${row.e.g ? `${groupWhere(this.state.world, row.e.g)}. ${row.feed.text}.${row.feed.shells ? ` ${row.feed.shells.text}.` : ''}${row.lorry ? ` ${row.lorry.what} on the way, ${row.lorry.when}.` : ''}` : row.e.note}`, note: 'Click to add squads to it.' }));
    row.el = h('li', null, row.btn, row.tools = h('div.force-buttons', null, row.refill.el, row.train.el)); return row;
  }
  fillRow(row, e) {
    row.e = e; const { world } = this.state, on = this.target === e.id, lone = row.lone = isDrone(e); setEnabled(row.btn, !lone); setText(row.name, shortName(e)); setChip(row.chip, e); setText(row.count, lone ? '' : `${e.squads.length}/${FULL}`); setText(row.text, e.g ? groupWhere(world, e.g, true) : e.note); setClass(row.where, 'warn', !!(e.g && e.g.inBattle)); row.feed = e.g && supplyState(world, e.g); const c = e.g && convoyFor(world, e.g.id), low = row.feed ? row.feed.tone || (row.feed.shells && row.feed.shells.tone) || '' : ''; row.lorry = c && convoyText(world, c); show(row.low, !lone && (!!low || !!c)); setClass(row.low, 'bad', low === 'bad'); setClass(row.low, 'plan', !!c); // a lorry in amber: short of something. In blue: it is on its way
    const late = e.g ? this.incoming(e.id).flatMap(t => t.squads) : []; fillMix(row.strip, e.squads, { late, free: lone ? 0 : Math.max(0, FULL - e.squads.length - late.length) }); // here he fills them up, so the free places stay in sight
    setClass(row.el, 'is-chosen', on); setAttr(row.btn, 'aria-pressed', on ? 'true' : 'false'); setClass(row.el, 'is-coming', !e.g); show(row.tools, !!e.g && !lone); if (!e.g || lone) return;
    // Only what there is to do. A task force that is complete needs no button that says so, but its row stays as high: the buttons under it would jump.
    const r = row.refill.set(world, e.g), t = row.train.set(world, e.g); show(row.refill.el, !r.idle); show(row.train.el, !t.idle); setText(row.train.name, t.busy ? 'Training' : 'Train');
  }
  makePlace(e) {
    if (e.kind === 'pick') { const cost = h('span.cost'), row = { i: e.i, why: h('span.fine.warn') }; row.el = h('li', null, tip(onPress(h('button.place.is-pick', null, h('span.squad-icon', { html: unitIcon(e.type) }), h('span.place-name', { text: UNIT_TYPES[e.type].name }), row.why, cost, h('span.place-out', { html: icon('close') })), () => this.drop(row.i)), 'Click to take it out again.')); row.set = q => { const no = !!this.site && !this.state.world.canLand(this.site, e.type); row.i = q.i; setText(cost, this.price(e.type)); setText(row.why, no ? 'Cannot land here' : ''); show(row.why, no); }; return row; }
    if (e.kind === 'have') { const line = new SquadLine(this.ctx); return { el: tip(h('li.place', null, ...line.parts, line.kits.el), () => line.tip()), set: q => line.set(this.state.world, this.group(), q.sq) }; }
    if (e.kind === 'coming') { const when = h('span.cost'), way = h('span'); return { el: h('li.place.is-coming', null, h('span.squad-icon', { html: unitIcon(e.sq.type) }), h('span.place-name', { text: tightName(e.sq.type) }), way, when), set: q => { setHtml(way, carrierIcon(q.t)); setText(when, transportText(this.state.world, q.t).when); } }; }
    const text = h('span'); return { el: h('li.place.is-empty', null, text), set: q => setText(text, q.text) };
  }
  slow(state) {
    this.state = state; if (!state || !state.forces || !state.world) return; const { world } = state, points = Math.floor(world.sides.blue.points);
    if (this.target && !this.group() && !this.incoming(this.target).length) this.target = null; // gone while we looked elsewhere
    // left
    this.rows.sync([...ownGroups(world).map(g => ({ id: g.id, name: g.name, color: g.color, squads: g.squads, g })), ...groupsToCome(world)], e => e.id);
    setClass(this.fresh, 'is-chosen', !this.target); setAttr(this.fresh, 'aria-pressed', this.target ? 'false' : 'true');
    // middle
    const sites = this.siteList(world); if (!sites.some(s => s.id === this.site && !s.why)) this.pickSite(); this.sites.sync(sites, s => s.id); show(this.noSite, !this.site);
    const asked = this.asksFor && !world.landing(this.asksFor) && !this.target && this.site; const full = !this.room(this.target); show(this.siteNote, !!asked || full); setClass(this.siteNote, 'warn', full); if (full) setText(this.siteNote, `${this.targetName()} is full, with ten squads. Choose another one on the left, or a new task force.`); else if (asked) setText(this.siteNote, `Nothing lands at ${placeName(world, this.asksFor)}. ${placeName(world, this.site)} is the nearest place where it does.`);
    for (const p of this.packs) { setText(p.cost, this.site ? p.p.units.reduce((n, u) => n + this.price(u), 0) : ''); setEnabled(p.el, !this.why(p.p.units)); }
    if (this.hasAir !== !!world.air) { this.hasAir = !!world.air; for (const c of this.airCards) if (this.hasAir) this.grid.append(c.el); else c.el.remove(); } // the grid of the last kind
    for (const c of this.hasAir ? [...this.cards, ...this.airCards] : this.cards) {
      const why = this.why([c.type]), land = this.site && !world.canLand(this.site, c.type), n = this.picks.filter(t => t === c.type).length, most = c.type === 'uav' && !this.picks.length && droneRule(world, 'blue', ['uav'], null);
      setText(c.cost, this.site ? this.price(c.type) : UNIT_TYPES[c.type].cost); setEnabled(c.el, !why); setText(c.note, most ? most.replace(/^.*\. /, '') : land ? (c.d.air ? 'Needs an airfield' : 'Too heavy to fly in') : c.line); setClass(c.note, 'warn', !!land || !!most); setText(c.count, n ? `${n}\u00d7` : ''); show(c.count, n > 0);
    }
    // right
    const g = this.group(), coming = this.incoming(this.target), first = coming[0], look = g || (first && first.newGroup); setText(this.name, this.targetName()); show(this.chip, !!look); if (look) setChip(this.chip, look);
    const here = g ? g.squads : [], road = coming.flatMap(t => t.squads.map(sq => ({ sq, t }))), used = here.length + road.length + this.picks.length; const lone = this.picks.includes('uav'); setText(this.size, lone ? '' : `${used} of ${FULL}`); show(this.tools, !!g); show(this.where, !!look);
    if (g) { setText(this.where, `${groupWhere(world, g)}.`); this.auto.set(!!g.autoRefill); this.allKits.set(world, g); } else if (first) setText(this.where, `${CARRIER[first.by]} to ${placeName(world, first.siteId)}, ${shortHours(first.left)}.`);
    this.placeRows.sync([
      ...here.map(sq => ({ kind: 'have', key: sq.id, sq })), ...road.map(({ sq, t }) => ({ kind: 'coming', key: sq.id, sq, t })), ...this.picks.map((type, i) => ({ kind: 'pick', type, i, key: `${type}${i}` })),
      ...Array.from({ length: lone ? 0 : Math.max(0, FULL - used) }, (_, i) => ({ kind: 'empty', key: `e${i}`, text: i ? '' : used ? 'Room for more' : 'Click a unit to add it' })),
    ], e => `${e.kind}${e.key}`);
    const types = [...here.map(s => s.type), ...road.map(r => r.sq.type), ...this.picks]; show(this.stopBox, types.some(t => !UNIT_TYPES[t].offMap)); // guns and helicopters never stand on the field, so nobody has to get past them
    for (const o of this.stops) { o.on = types.some(t => o.s.can(UNIT_TYPES[t], t)); setHtml(o.mark, icon(o.on ? 'ready' : 'close')); setClass(o.el, 'dim', !o.on); }
    const ask = this.site ? world.canRaise(this.site, this.picks, this.target) : null, cost = this.picks.reduce((n, u) => n + this.price(u), 0);
    this.block = !this.site ? 'Nothing can land right now.' : !this.picks.length ? 'Pick the units first.' : ask.ok ? null : `${ask.reason}.`;
    const arrives = this.picks.length && sites.find(q => q.id === this.site); show(this.route, !!arrives || !!this.sent); setClass(this.route, 'good', !arrives); if (!arrives) setText(this.route, this.sent); else { const on = g && g.territoryId !== this.site; setText(this.route, `${comes(world, this.site)}${on ? `, then by road to ${shortName(g)}` : ''}. ${arrives.how === 'base' && !on ? 'Ready' : 'There'} in ${shortHours(arrives.hours)}.`); }
    setText(this.total, num(cost)); setClass(this.total, 'warn', cost > points); setText(this.purse, `of ${num(points)} points`); setEnabled(this.go, !this.block); setEnabled(this.undo, this.picks.length > 0); setText(this.whyText, this.picks.length || !this.site ? this.block || '' : ''); setClass(this.whyText, 'warn', !!this.block);
  }
}
const AUTO = 'Whenever this task force stands still, is in supply and there are at least 30 points, it orders whatever is missing.';
export { AUTO };
