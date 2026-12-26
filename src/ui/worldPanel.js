// World map panels: the campaign overview or one territory on the left, your task forces on the right. Buying is done in the Forces
// screen (forces.js), and marching on the map itself: click a task force, then right click a town, or drag it there.
// Enemy strength is read only from world.enemyReports, never from the red groups themselves.
import { UNIT_TYPES, WORKS } from '../data/units.js';
import { MAX_GROUP_SQUADS } from '../core/constants.js';
import { squadStrength } from '../world/roster.js';
import { MOST_DIGGERS } from '../world/rules.js';
import { SHELLING } from '../world/guns.js';
import { AIR, isDrone, flying, closed, known, cover, patriots, stale, canStrike, skies } from '../world/air.js';
import { h, setText, setClass, setAttr, setStyle, setHtml, setEnabled, show, onPress, KeyedList } from './dom.js';
import { icon, unitIcon } from './icons.js';
import { tip } from './tooltip.js';
import { toggle } from './menu.js';
import { cap, plural, idOf, reportAge, listText, KIND_BONUS, STRENGTH, rankName, squadXp, xpWord, rosterCounts, depotBlock, groupBlock, hasBattle, shortHours, num } from './format.js';
import {
  pct, ownGroups, placeName, shortName, chosenIds, selectGroup, shiftClicks, marchesOn, goalOf, waitOf, groupWhere, jointOf, jointText, dontWait, DONT_WAIT, mixText, stopsTanks, fillMix,
  makeChip, setChip, KitRow, SquadLine, PriceButton, refillState, trainState, transportText, carrierIcon, supplyState, convoyFor, convoyText, groupsToCome,
} from './troops.js';
import { AUTO } from './forces.js';

const OWNER = { blue: 'Yours', red: 'Enemy', none: 'Nobody' };
const field = (label, valueEl) => [h('dt', { text: label }), h('dd', null, valueEl)];
export const groupStrength = g => (g.squads.length ? g.squads.reduce((n, s) => n + squadStrength(s), 0) / g.squads.length : 0);
export const groupWounded = g => g.squads.reduce((n, s) => n + rosterCounts(s).wounded, 0);
const lateFor = (world, g) => world.incoming(g.id).reduce((n, t) => n + t.squads.length, 0);
const stamp = view => [...chosenIds(view)].join();
const ODDS = `${Math.round(AIR.stop * 10)} in 10`, troops = list => list.filter(g => !isDrone(g)); // a drone takes nobody on and holds no town
// Why the other batteries in range keep silent.
const idleText = ({ rest, empty, busy }) => (rest + empty + busy ? ` ready${rest ? `, ${rest} resting` : ''}${empty ? `, ${empty} without shells` : ''}${busy ? `, ${busy} busy` : ''}` : '');

// ---------- left, nothing selected ----------
export class Overview {
  constructor(ctx) {
    this.own = h('b'); this.enemy = h('b'); this.freeText = h('span'); this.supply = h('p.fine'); this.rule = tip(h('p.fine'), () => `Your capital is ${this.home}. The marks on the bar show how many towns it takes.`);
    this.bar = h('i.ours'); this.foe = h('i.theirs'); this.goal = h('i.goal'); this.foeGoal = h('i.goal');
    this.el = h('section.panel.overview', { 'aria-label': 'Campaign' }, h('header.panel-head', null, h('h2', { text: 'Campaign' })),
      h('p.score', null, h('span', null, 'You ', this.own), this.freeText, h('span', null, 'Enemy ', this.enemy)),
      h('span.bar.wide.held', { 'aria-hidden': 'true' }, this.bar, this.foe, this.goal, this.foeGoal), this.rule,
      h('div.row', null, tip(onPress(h('button.primary', { text: 'Raise troops' }), () => ctx.raise()), { title: 'Raise troops', key: 'B', text: 'New task forces, and new squads for the ones you have.' })), this.supply);
  }
  slow(state) {
    const { world } = state, total = world.territories.length, s = state.standing || world.standing(), cut = world.territories.filter(t => t.owner === 'blue' && !t.supplied).length;
    setText(this.own, s.blue); setText(this.enemy, s.red); setText(this.freeText, s.free ? `${s.free} open` : '');
    setStyle(this.bar, 'width', pct(s.blue / total)); setStyle(this.foe, 'width', pct(s.red / total)); setStyle(this.goal, 'left', pct(s.need / total)); setStyle(this.foeGoal, 'left', pct(1 - s.need / total));
    this.home = placeName(world, world.sides.blue.capitalId); setText(this.rule, `Whoever holds ${s.need} towns for ${s.hours} hours, or takes the other capital, wins.`);
    setText(this.supply, `${plural(cut, 'town')} cut off from the capital.`); setClass(this.supply, 'warn', cut > 0); show(this.supply, cut > 0);
  }
}

// ---------- left, one territory ----------
const LANDING = { base: { icon: 'capital', name: 'Capital', text: 'Everything can be raised here.' }, air: { icon: 'airfield', name: 'Airfield', text: 'Planes bring in infantry of every kind, and helicopters are at home here. Vehicles are too heavy.' }, sea: { icon: 'port', name: 'Port', text: 'Ships bring in everything except helicopters, tanks as well.' } };
export class TerritoryCard {
  constructor(ctx) {
    this.ctx = ctx; this.state = null; this.shownId = null; const act = ctx.actions, to = () => this.territory();
    this.kindIcon = tip(h('span.card-icon'), () => ({ title: `${cap(to().kind)}, ${to().biome}`, text: `${KIND_BONUS[to().kind] || 'No bonus'}.` })); this.name = h('h2'); this.capital = tip(h('span.capital', { html: icon('capital'), hidden: '' }), 'Capital. Losing it loses the war.');
    // Facts as labels. What they mean is in the text under the mouse.
    this.ownerMark = h('span.owner'); this.owner = h('span'); this.ownerTag = h('span.tag', null, this.ownerMark, this.owner);
    this.income = tip(h('span.tag'), () => ({ title: 'Income', text: to().supplied || to().owner !== 'blue' ? `${plural(to().income, 'point')} an hour for whoever holds it.` : `${plural(to().income, 'point')} an hour when connected. Half of it while cut off from the capital.` }));
    this.landIcon = h('span'); this.landText = h('span'); this.landTag = tip(h('span.tag.land', null, this.landIcon, this.landText), () => { const l = LANDING[this.landing()], left = this.runway(); return left ? { title: 'Runway closed', text: `Nothing lands or is raised here, and nothing flies from here, for ${shortHours(left)}.` } : l ? { title: l.name, text: l.text } : ''; });
    this.cut = tip(h('span.tag.warn', { text: 'Cut off' }), 'No road through your own ground leads to the capital. Half the income, no supply, no new squads.');
    this.gunText = h('span'); this.gunTag = tip(h('span.tag', null, h('span', { html: unitIcon('battery') }), this.gunText), () => this.gunTip());
    this.patText = h('span'); this.patTag = tip(h('span.tag', { hidden: '' }, h('span', { html: unitIcon('patriot') }), this.patText), () => this.patriotTip());
    this.shelled = tip(h('span.tag.bad', { text: 'Under shellfire' }), 'Enemy guns are firing at this town. Men are hit, the rest is shaken for some hours, and defenses may suffer.');
    this.tags = h('div.tags', null, this.ownerTag, this.income, this.landTag, this.gunTag, this.patTag, this.cut, this.shelled);
    // Who stands here, and who is on his way.
    this.hereHead = h('h3', { text: 'Task forces here' }); this.here = h('ul.stacks'); this.empty = h('p.fine.warn', { text: 'Nobody defends this town.' });
    const adds = shiftClicks(this.here);
    this.hereRows = new KeyedList(this.here, () => {
      const sign = (cls, html) => h(`span.stack-sign.${cls}`, { html }), row = { g: null, count: h('span.stack-count'), name: h('span.stack-name'), more: h('span.stack-more'), drill: sign('is-drill', icon('hourglass')), soft: sign('is-soft', unitIcon('tank')), low: sign('is-low', icon('supply')), strip: h('span.strip'), bar: h('i') };
      row.btn = tip(onPress(h('button.stack', null, h('span.stack-top', null, row.count, row.name, row.more, row.drill, row.soft, row.low), row.strip, row.barBox = h('span.bar', null, row.bar)), e => selectGroup(ctx, this.state.view, row.g, adds(e))), () => this.tileTip(row.g));
      row.el = h('li', null, row.btn); return row;
    }, (row, g) => this.fillTile(row, g));
    this.comeHead = h('h3'); this.come = h('ul.comers'); this.comeRows = new KeyedList(this.come, () => { const row = { mark: h('span'), name: h('span.comer-name'), when: h('span.cost'), text: '' }; row.el = tip(h('li', null, row.mark, row.name, row.when), () => row.text); return row; }, (row, c) => {
      if (c.g) { setHtml(row.mark, ''); row.mark.className = 'force'; setChip(row.mark, c.g); } else setHtml(row.mark, c.icon || carrierIcon(c.t)); setText(row.name, c.name); setText(row.when, c.when); row.text = c.text;
    });
    // Field works
    this.steps = h('span.steps', null, h('b'), h('b'), h('b')); this.worksText = h('span'); this.worksBar = h('i'); this.worksMeter = h('span.bar', null, this.worksBar); // not .wide: that one has no height in a column
    this.dig = tip(onPress(h('button.quiet.wide-btn', null, this.digName = h('span'), this.digCost = h('span.cost')), () => { const t = to(); if (this.digBlock(t) === 'engineers') this.wantEngineers(); else act.worldCommand({ type: 'fortify', territoryId: t.id }); }, () => ctx.say(`${this.digBlock(to())}.`)), () => this.digTip());
    this.works = h('div.works', null, tip(h('div.works-line', null, h('span.stat-label', { text: 'Defenses' }), this.steps, this.worksText), () => { const w = this.known(to()), job = to().owner === 'blue' && this.works0(to()).job; return { title: w ? WORKS[w].name : 'Defenses', text: w ? WORKS.slice(1, w + 1).map(k => k.desc).join(' ') : job ? WORKS[job.level].desc : to().owner === 'blue' ? 'Nothing has been dug here yet.' : 'As far as anybody has seen.', note: job ? this.jobNote(to(), job) : '' }; }), this.worksMeter, this.dig);
    this.enemy = h('ul.reports'); this.noReport = tip(h('p.fine', { text: 'No reports of the enemy' }), 'That does not mean it is empty.'); this.enemyHead = h('h3', { text: 'Enemy, as reported' });
    this.reports = new KeyedList(this.enemy, () => { const a = h('span'), b = h('span.report-age'); return { a, b, el: h('li', null, a, b) }; }, (row, r) => { setText(row.a, `${STRENGTH[r.strength] || STRENGTH.unknown}${r.to ? `, heading for ${placeName(this.state.world, r.to)}` : ''}`); setText(row.b, reportAge(r.age)); });
    // Shelling a town before anybody goes in
    this.fireBar = h('i'); this.fireMeter = h('span.bar', null, this.fireBar); this.fireText = h('p.fine');
    this.bomb = tip(onPress(h('button.quiet.wide-btn', null, h('span', { text: 'Bombard' }), this.bombCost = h('span.cost')), () => act.worldCommand({ type: 'bombard', territoryId: this.shownId }), () => ctx.say(`${this.can.reason}.`)), () => {
      const c = this.can; return { title: 'Bombard', text: `${c.many > c.guns.length ? `The ${plural(c.guns.length, 'battery', 'batteries')} with the most shells fire` : 'Every battery in range fires'} for ${c.hours} hours. Some men are hit, the others are shaken for six hours, and defenses may suffer.`, note: c.ok ? `${c.cost} points and ${plural(c.shells, 'load')} of shells, one from every battery. Afterwards the guns rest for six hours: they still fire into battles, with half their shells.` : `${c.reason}.`, tone: c.ok ? '' : 'warn' };
    });
    // With more batteries than the usual three there is a second button for all of them.
    this.bombAll = tip(onPress(h('button.quiet.wide-btn', null, this.allName = h('span'), this.allCost = h('span.cost')), () => act.worldCommand({ type: 'bombard', territoryId: this.shownId, all: true }), () => ctx.say(`${this.short}.`)), () => {
      const c = this.every; if (!c) return ''; if (this.short) return { title: 'Bombard with everything', text: `${plural(c.many, 'battery', 'batteries')} could fire together, at ${this.each} points each.`, note: `${this.short}.`, tone: 'warn' };
      return { title: 'Bombard with everything', text: `${plural(c.guns.length, 'battery', 'batteries')} fire together for ${c.hours} hours. The more guns, the more men are hit, up to four in five, and the sooner the defenses suffer. The others are shaken for six hours.${c.guns.length < c.many ? ` The points are not enough for all ${c.many}.` : ''}`, note: `${num(c.cost)} points and a load of shells from every battery. Afterwards all of them rest for six hours, so little is left for an attack right after it.` };
    });
    this.fires = h('div.works.fires', null, this.bomb, this.bombAll, this.fireMeter, this.fireText);
    // Cruise missiles, only in an air war. Two buttons that never move, and one line that says what the drones know.
    this.aims = [['guns', 'Guns', unitIcon('battery'), 'Destroys one battery, the dearest one we know of. If it has driven off, the missile hits a field.'], ['runway', 'Runway', icon('airfield'), `Closes the runway for ${AIR.closed} hours: no planes, no jets, no helicopters, no drones from there.`]].map(([aim, name, sign, text]) => {
      const a = { aim, name, can: null, word: h('span') }; a.el = tip(onPress(h('button.quiet.aim', { 'data-aim': aim }, h('span', { html: sign }), a.word), () => act.worldCommand({ type: 'strike', territoryId: this.shownId, aim }), () => ctx.say(`${a.can.reason}.`)), () => ({ title: aim === 'guns' ? 'Missile at the guns' : 'Missile at the runway', text, note: [a.can.reason && `${a.can.reason}.`, this.coverText()].filter(Boolean).join(' '), tone: 'warn' })); return a;
    });
    this.skyText = h('p.fine'); this.missile = h('div.works.missile', { hidden: '' }, h('div.missile-row', null, h('span', { text: 'Missile' }), ...this.aims.map(a => a.el), this.shotCost = tip(h('span.cost'), () => { const { wait } = this.aims[0].can || {}; return { title: `${AIR.price} points, ${shortHours(AIR.flight)} in the air`, text: wait ? `The next launch site is ready in ${shortHours(wait)}.` : 'Every launch site fires once in 12 hours.' }; })), this.skyText);
    this.fight = onPress(h('button.primary', { text: 'Go to the battle' }), () => act.focusBattle(this.shownId));
    this.raise = tip(onPress(h('button.primary', { text: 'Raise troops' }), () => this.raiseHere()), () => { const near = this.nearest(); return { title: 'Raise troops', key: 'B', text: this.landing() ? 'Opens the Forces screen, with this town as the place where they come in.' : `Nothing lands here. ${near ? `They come in at ${near.name}${this.guest() ? ', and go on by truck' : ', the nearest place where it does'}.` : 'You need the capital, an airfield or a port.'}` }; });
    this.zoom = tip(onPress(h('button.quiet', { text: 'Zoom in' }), () => act.focusTerritory(this.shownId)), 'Look at the ground. Double click the town to go all the way in.');
    this.el = h('section.panel.territory', { 'aria-label': 'Territory', hidden: '' },
      h('header.panel-head', null, this.kindIcon, this.name, this.capital), // first what can be pressed, each in its own place, then the lists that grow and shrink
      h('div.card-row', null, h('span.slot', null, this.fight, this.zoom), h('span.slot', null, this.raise)), this.works, this.fires, this.missile, this.tags, // the labels under them: one more of those would push the buttons down
      this.hereHead, this.here, this.empty, this.comeHead, this.come, this.enemyHead, this.noReport, this.enemy);
  }
  territory() { return this.state && this.state.world.territories.find(t => t.id === this.shownId); }
  shut() { this.shutFor = this.state && this.state.mode === 'region' ? this.shownId : null; }
  landing() { return this.state.world.landing(this.shownId); }
  cover() { return this.state.world.gunsFor(this.shownId, 'blue', ['guns', 'rockets']); }
  // Counted, and by the town they stand in: with 25 of them nobody reads a list.
  gunTip() {
    const l = this.cover(), rockets = l.filter(g => g.kind === 'rockets').length, at = place => `${listText([...new Set(l.filter(g => g.place === place).map(g => g.name.replace(/^Task Force /, '')))])} at ${place}`; if (!l.length) return { title: 'No guns in range', text: 'A battle here gets no artillery and no smoke. Bring a howitzer battery within 28 km.' };
    return { title: 'Guns in range', text: `${listText([rockets < l.length && plural(l.length - rockets, 'howitzer battery', 'howitzer batteries'), rockets && plural(rockets, 'rocket battery', 'rocket batteries')].filter(Boolean))}: ${listText([...new Set(l.map(g => g.place))].map(at))}. They can fire into a battle here.`, note: rockets === l.length ? 'Rockets alone make no smoke screen.' : '' };
  }
  // A counter like those on the map: the colour with the number of squads in it, what it is made of, and a sign only for what is wrong.
  fillTile(row, g) {
    const { world } = this.state, s = groupStrength(g), late = lateFor(world, g), feed = supplyState(world, g), low = isDrone(g) ? '' : feed.tone || (feed.shells && feed.shells.tone) || '', on = this.chosen.has(g.id); row.g = g;
    setChip(row.count, g); setText(row.count, g.squads.length); setText(row.name, shortName(g)); setText(row.more, late ? `+${late}` : ''); fillMix(row.strip, g.squads, { places: 5 });
    show(row.drill, !!g.training); show(row.soft, !stopsTanks(g) && g.squads.some(q => !UNIT_TYPES[q.type].offMap)); show(row.low, !!low); setClass(row.low, 'bad', low === 'bad'); // guns alone stop nobody anyway
    show(row.barBox, s < 0.98); setStyle(row.bar, 'width', pct(s)); setAttr(row.bar, 'data-tone', s > 0.65 ? 'good' : s > 0.35 ? 'warn' : 'bad');
    setClass(row.btn, 'is-on', on); setAttr(row.btn, 'aria-pressed', on ? 'true' : 'false'); setAttr(row.btn, 'aria-label', `${g.name}, ${plural(g.squads.length, 'squad')}`);
  }
  tileTip(g) {
    if (isDrone(g)) return { title: g.name, text: `${groupWhere(this.state.world, g)}.` };
    const { world } = this.state, s = groupStrength(g), hurt = groupWounded(g), late = lateFor(world, g), feed = supplyState(world, g);
    return { title: g.name, text: `${mixText(g.squads)}. ${feed.text}.${feed.shells ? ` ${feed.shells.text}.` : ''}${g.training ? ` Training, ${shortHours(g.training.left)} left.` : ''}${late ? ` ${plural(late, 'squad')} on the way.` : ''}`, note: [s < 0.98 && `Strength ${pct(s)}${hurt ? `, ${hurt} wounded` : ''}.`, !stopsTanks(g) && 'Nothing here stops a tank.'].filter(Boolean).join(' '), tone: 'warn' };
  }
  // ---------- the air war
  // Hours until the runway here opens, as far as we know. 0 when it is open.
  runway() { const { world } = this.state, t = this.territory(); return !world.air || !t.owner ? 0 : t.owner === 'blue' ? closed(world, t.id) : (known(world, 'blue', t.id) || { closed: 0 }).closed; }
  coverText() {
    const { world } = this.state, t = this.territory(), l = patriots(world, 'blue').filter(p => { const q = world.territory(p.id); return Math.hypot(q.x - t.x, q.y - t.y) <= AIR.ring; }).map(p => `${placeName(world, p.id)}${p.age >= 1 ? ` (${shortHours(p.age)} ago)` : ''}`);
    return !l.length ? '' : l.length > 1 ? `The Patriots at ${listText(l)} cover this town. Each stops ${ODDS}.` : `The Patriot at ${l[0]} covers this town. It stops ${ODDS}.`;
  }
  patriotTip() {
    const { world } = this.state, l = [...new Set(cover(world, this.shownId, 'blue').map(p => placeName(world, p.territoryId)))]; if (this.territory().owner !== 'blue') return { title: 'Patriot', text: this.coverText() };
    return l.length ? { title: 'Patriot', text: `${l.length > 1 ? `The Patriots at ${listText(l)} cover` : `The Patriot at ${l[0]} covers`} this town. ${l.length > 1 ? 'Each' : 'It'} stops ${ODDS} missiles and shoots at drones.` } : { title: 'No Patriot', text: 'Nothing stops a missile for this town. A Patriot that stands within 28 km would.' };
  }
  // What the drones have found, in one line.
  skyLine(t) {
    const { world } = this.state, shot = skies(world).missiles.find(m => m.side === 'blue' && m.to === t.id && !m.end), k = known(world, 'blue', t.id); if (shot) return `Missile, ${shortHours(shot.left)}`;
    if (!k || (k.age === null && k.wait === null)) { const f = ownGroups(world).filter(isDrone).map(g => flying(world, g)).find(f => { const to = f && world.territory(f.to); return to && Math.hypot(to.x - t.x, to.y - t.y) <= AIR.sight; }); return f ? `Drone on its way, ${shortHours(f.left)}` : stale(world, t.id) ? 'Seen too long ago, look again' : 'No drone has looked here'; }
    if (k.age === null) return `Drone overhead, finds the guns in ${shortHours(k.wait)}`;
    const pats = k.guns.filter(q => q.type === 'patriot').length, guns = k.guns.length - pats; return `${[guns && plural(guns, 'battery', 'batteries'), pats && plural(pats, 'Patriot')].filter(Boolean).join(', ') || 'No guns found'}, seen ${k.age < 0.15 ? 'now' : `${shortHours(k.age)} ago`}`;
  }
  // Every town he holds has the row, whatever is known of it, and what stands above it keeps its height meanwhile.
  fillAir(t) {
    const { world } = this.state, air = !!world.air, red = air && t.owner === 'red'; setClass(this.el, 'in-air', air); show(this.missile, red); show(this.patTag, air && (red ? !!this.coverText() : t.owner === 'blue')); setClass(this.landTag, 'warn', this.runway() > 0); setClass(this.fires, 'is-steady', red); if (!air) return;
    const ours = t.owner === 'blue', safe = ours && cover(world, t.id, 'blue').length > 0, left = this.runway(); setText(this.patText, ours && !safe ? 'No Patriot' : 'Patriot'); setClass(this.patTag, 'dim', ours && !safe); setClass(this.patTag, 'bad', red);
    if (left) setText(this.landText, `Runway closed, ${shortHours(left)}`); if (!red) return;
    setClass(this.fires, 'is-many', this.cover().length > SHELLING.most); setText(this.skyText, this.skyLine(t));
    for (const a of this.aims) { a.can = canStrike(world, t.id, a.aim); setEnabled(a.el, a.can.ok); setText(a.word, a.aim === 'guns' && a.can.n ? `Guns ${a.can.n}` : a.name); }
    const { wait } = this.aims[0].can; setText(this.shotCost, wait ? `in ${shortHours(wait)}` : `${AIR.price}, ${shortHours(AIR.flight)}`);
  }
  mine() { const w = this.state.world; return ownGroups(w).filter(g => g.territoryId === this.shownId && (!g.move || w.isWaiting(g))); }
  // The task force in a town where nothing lands, when there is room in it: fresh squads drive on to it.
  guest() { return this.landing() ? null : troops(this.mine()).find(g => g.squads.length < MAX_GROUP_SQUADS) || null; }
  nearest() { const w = this.state.world, way = q => (w.route('blue', q.id, this.shownId) || { hours: 99 }).hours; return w.landingSites('blue').map(q => ({ q, h: way(q) })).sort((a, b) => a.h - b.h).map(e => e.q)[0] || null; }
  raiseHere() { const g = this.guest(); this.ctx.raise(this.shownId, g ? { groupId: g.id } : {}); }
  // null when the works can be raised, 'engineers' when only they are missing, else the reason.
  digBlock(t) {
    const w = this.state.world, now = this.works0(t), next = WORKS[now.level + 1]; if (!next) return 'Nothing left to build here';
    return now.job ? 'They are digging already' : depotBlock(t) || (!w.engineersAt(t.id, 'blue') ? 'engineers' : w.sides.blue.points < next.cost ? `Needs ${Math.ceil(next.cost - w.sides.blue.points)} more points` : null);
  }
  digTip() {
    const t = this.territory(), now = this.works0(t), next = WORKS[now.level + 1], why = this.digBlock(t); if (!next) return 'Nothing left to build here.';
    return { title: `Upgrade defenses: ${next.name.toLowerCase()}`, text: `${next.desc} The game puts everything in place, facing the attacker.`, note: why === 'engineers' ? 'An engineer team has to be in this town, and stay until it is done. Click to raise one.' : why ? `${why}.` : this.digNote(t, next), tone: why ? 'warn' : '' };
  }
  // With the teams that stand here now, and what one more would save.
  digHours(t, next, more = 0) { const w = this.state.world; return next.hours / (w.digPace(w.engineersAt(t.id, 'blue') + more) || 1); }
  digNote(t, next) {
    const n = this.state.world.engineersAt(t.id, 'blue'), now = shortHours(this.digHours(t, next)), then = shortHours(this.digHours(t, next, 1));
    return `${plural(n, 'engineer team')} here: ${now}. ${n >= MOST_DIGGERS ? 'More would not help' : then === now ? `Up to ${MOST_DIGGERS} teams help` : `One more makes it ${then}, and up to ${MOST_DIGGERS} help`}. They stay until it is done.`;
  }
  // The same while they are at it.
  jobNote(t, job) {
    const w = this.state.world, n = w.engineersAt(t.id, 'blue'), left = more => shortHours(job.left / w.digPace(n + more)); if (!n) return 'The engineers are gone. An engineer team in this town goes on with it.';
    return `${plural(n, 'engineer team')} at work, ${left(0)} left. ${n >= MOST_DIGGERS ? 'More would not help' : left(1) === left(0) ? `Up to ${MOST_DIGGERS} teams help` : `One more makes it ${left(1)}, and up to ${MOST_DIGGERS} help`}.`;
  }
  // The Forces screen opens with an engineer team picked already, for the task force that stands here when it has room.
  wantEngineers() { const g = troops(this.mine()).find(o => o.squads.length < MAX_GROUP_SQUADS); this.ctx.want = ['engineer']; this.ctx.raise(this.shownId, g ? { groupId: g.id } : {}); }
  works0(t) { return t.works || { level: 0, job: null, seen: 0 }; }
  known(t) { return t.owner === 'blue' ? this.works0(t).level : this.works0(t).seen || 0; }
  // Marching here, flying in here, or driving to somebody here.
  comers(world, t) {
    const groups = ownGroups(world).filter(g => goalOf(g) === t.id && !(marchesOn(g) && g.territoryId === t.id)).map(g => ({ id: g.id, g, name: shortName(g), when: shortHours(world.eta(g.id)), text: { title: g.name, text: `${groupWhere(world, g)}.` } })), here = new Set(this.mine().map(g => g.id));
    const cargo = world.transportsFor('blue').filter(v => v.side === 'blue' && (v.groupId ? here.has(v.groupId) : v.siteId === t.id)).map(v => { const x = transportText(world, v), g = v.groupId ? world.groups.find(o => o.id === v.groupId) : v.newGroup; return { id: v.id, t: v, name: `${x.what}${g ? ` for ${shortName(g)}` : ''}`, when: x.when, text: { title: g ? g.name : x.what, text: `${v.squads.length ? `${mixText(v.squads)}. ` : ''}${x.where}` } }; });
    const lorries = [...here].map(id => convoyFor(world, id)).filter(Boolean).map(c => { const x = convoyText(world, c), g = world.groups.find(o => o.id === c.groupId); return { id: c.id, icon: icon('supply'), name: `${x.what} for ${shortName(g)}`, when: x.when, text: { title: `${x.what} for ${shortName(g)}`, text: x.where } }; });
    return [...groups, ...cargo, ...lorries];
  }
  slow(state) {
    this.state = state; const { world, view } = state, looked = state.mode === 'region' ? idOf(state.territory) : null; if (this.shutFor && looked !== this.shutFor) this.shutFor = null;
    const id = idOf(view.selectedTerritory) ?? (looked === this.shutFor ? null : looked); this.shownId = id; // zoomed in on a town its card shows by itself, until you close it
    const t = this.territory(); show(this.el, !!t); if (!t) return;
    const own = t.owner || 'none', ours = own === 'blue', cut = ours && !t.supplied, how = this.landing(); this.chosen = chosenIds(view);
    setHtml(this.kindIcon, icon(t.kind)); setText(this.name, t.name); show(this.capital, !!t.capital);
    // What the enemy does elsewhere is not ours to know, but we do notice him in our own streets.
    const by = t.capture && t.capture.side, falling = by === 'red' && ours, taking = by === 'blue' ? `, taking it: ${pct(t.capture.progress)}` : falling ? `, being taken: ${pct(t.capture.progress)}` : '';
    setAttr(this.ownerMark, 'data-owner', own); setText(this.owner, OWNER[own] + taking); setClass(this.ownerTag, 'bad', falling); setText(this.income, `+${cut ? Math.floor(t.income / 2) : t.income} an hour`); show(this.cut, cut);
    show(this.landTag, !!how && how !== 'base'); if (how) { setHtml(this.landIcon, icon(LANDING[how].icon)); setText(this.landText, LANDING[how].name); }
    const guns = this.cover().length; setText(this.gunText, guns ? plural(guns, 'battery', 'batteries') : 'No guns'); setClass(this.gunTag, 'dim', !guns); show(this.gunTag, !(world.air && own === 'red' && !guns)); const shells = side => (world.shellings || []).find(s => s.territoryId === t.id && s.side === side); show(this.shelled, ours && !!shells('red'));
    const here = this.mine(), coming = this.comers(world, t), fighting = hasBattle(t); this.hereRows.sync(here, g => g.id); show(this.here, here.length > 0); show(this.hereHead, here.length > 0); show(this.empty, ours && !troops(here).length && !fighting);
    const joint = world.joint ? world.joint(t.id, 'blue') : null; this.comeRows.sync(coming, c => c.id); show(this.come, coming.length > 0); show(this.comeHead, coming.length > 0); setText(this.comeHead, joint ? `${plural(joint.groupIds.length, 'task force')}, together in ${shortHours(joint.hours)}` : 'On the way');
    // digging
    const w = this.works0(t), lvl = this.known(t), next = WORKS[w.level + 1], why = ours ? this.digBlock(t) : ''; show(this.works, ours || lvl > 0 || (!!world.air && own === 'red')); setAttr(this.steps, 'data-n', lvl); show(this.worksMeter, ours && !!w.job); show(this.dig, ours && !w.job && !!next);
    if (ours && w.job) { const left = world.worksLeft(t.id); setText(this.worksText, Number.isFinite(left) ? `${WORKS[w.job.level].name}, ${shortHours(left)} left` : 'Waiting for engineers'); setClass(this.worksText, 'warn', !Number.isFinite(left)); setStyle(this.worksBar, 'width', pct(1 - w.job.left / w.job.total)); }
    else { setText(this.worksText, lvl ? WORKS[lvl].name : ours ? 'None yet' : 'None seen'); setClass(this.worksText, 'warn', false); }
    if (next) { setText(this.digName, why === 'engineers' ? 'Upgrade defenses: needs engineers' : 'Upgrade defenses'); setText(this.digCost, why === 'engineers' ? '' : `${next.cost}, ${shortHours(this.digHours(t, next))}`); setEnabled(this.dig, !why || why === 'engineers'); }
    // the enemy
    const reports = world.enemyReports.filter(r => r.territoryId === t.id).sort((a, b) => a.age - b.age); this.reports.sync(reports, r => r.id); show(this.enemyHead, reports.length > 0); show(this.noReport, !reports.length && !ours);
    const salvo = shells('blue'), can = this.can = world.canBombard(t.id, 'blue'), target = !ours && (!fighting || (!!world.air && own === 'red')) && (own === 'red' || reports.length > 0); show(this.fires, target); show(this.bomb, !salvo); show(this.fireMeter, !!salvo);
    // As many as the points allow. When they allow no more than the usual three the button stays, and says what is missing.
    const every = this.every = target && !salvo && can.many > SHELLING.most ? world.canBombard(t.id, 'blue', true) : null; show(this.bombAll, !!every);
    if (every) {
      const n = every.guns.length, more = every.ok && n > can.guns.length; this.each = every.cost / n; this.short = more ? null : `Needs ${num(Math.ceil((every.ok ? n + 1 : 1) * this.each - world.sides.blue.points))} more points${every.ok ? ' for one more battery' : ''}`;
      setText(this.allName, more && n < every.many ? `${n} of ${every.many} batteries` : `All ${every.many} batteries`); setText(this.allCost, `${num(more ? every.cost : every.many * this.each)}, ${shortHours(every.hours)}`); setEnabled(this.bombAll, more);
    }
    if (target) {
      const from = l => listText([...new Set(l)].map(q => placeName(world, q))); setText(this.bombCost, can.guns.length ? `${can.cost}, ${plural(can.shells, 'load')}, ${can.hours} h` : ''); setEnabled(this.bomb, can.ok); if (salvo) setStyle(this.fireBar, 'width', pct(1 - salvo.left / salvo.total));
      setText(this.fireText, salvo ? `${plural(salvo.guns, 'battery', 'batteries')} at ${from(salvo.from)} firing, ${shortHours(salvo.left)} left` : can.guns.length ? `${plural(can.many, 'battery', 'batteries')} at ${from(can.places)}${idleText(can.idle)}` : can.reason);
    }
    this.fillAir(t); show(this.fight, fighting); show(this.zoom, !fighting); show(this.raise, ours);
  }
}

// ---------- right, all task forces ----------
export class GroupList {
  constructor(ctx) {
    this.ctx = ctx; this.state = null; this.list = h('ul.groups'); this.adds = shiftClicks(this.list); this.none = h('p.fine', { text: 'No task forces left.' });
    this.rows = new KeyedList(this.list, g => this.make(g), (row, g) => this.fill(row, g));
    this.fresh = tip(onPress(h('button.quiet', { text: 'New' }), () => ctx.raise(null, { fresh: true })), { title: 'New task force', key: 'B', text: 'Opens the Forces screen.' });
    // Several chosen at once: what they are doing together, and the orders that make sense for all of them.
    this.many = h('strong'); this.manyText = h('span'); const chosen = () => ownGroups(this.state.world).filter(g => this.chosen.has(g.id));
    this.alone = tip(onPress(h('button.quiet', { text: 'Do not wait' }), () => dontWait(ctx, chosen().filter(g => waitOf(this.state.world, g)))), DONT_WAIT);
    this.halt = tip(onPress(h('button.quiet', { text: 'Halt' }), () => { for (const g of chosen()) if (haltable(g)) ctx.actions.worldCommand({ type: 'halt', groupId: g.id }); }), 'Stop the march of all of them.');
    this.none2 = tip(onPress(h('button.quiet', { text: 'Let go' }), () => { const { view } = this.state; if (ctx.actions.selectGroup) ctx.actions.selectGroup(null); if (view.selectedGroups) view.selectedGroups.clear(); view.selectedGroup = null; this.slow(this.state); }), 'Choose none of them.');
    this.several = h('div.several', { hidden: '' }, h('p', null, this.many, this.manyText), h('div.row', null, this.none2, this.halt, this.alone));
    this.el = h('section.panel.group-list', { 'aria-label': 'Task forces' }, h('header.panel-head', null, h('h2', { text: 'Task forces' }), this.fresh), this.list, this.none, this.several); // under the list: the next square he wants to click stays where it is
  }
  // A click chooses one, and its card takes the place of the list. The coloured square, or a click with Shift, adds one to those already chosen.
  add(g) { const { view } = this.state; if (g.t) { this.ctx.say(`${g.name} is still on its way.`); return; } selectGroup(this.ctx, view, g, true); this.ctx.adding = stamp(view); this.slow(this.state); }
  // One that has not landed yet: its town, where the card says what comes and when, and the map goes to the ship or the truck.
  landing(g) { const { view } = this.state, { focusSpot } = this.ctx.actions; if (focusSpot) focusSpot(g.t.x, g.t.y); view.selectedGroup = null; if (view.selectedGroups) view.selectedGroups.clear(); view.selectedTerritory = g.t.siteId; }
  make(g) {
    const row = { g, chip: makeChip(), front: h('span', { hidden: '' }), name: h('span'), where: h('span.group-where'), whereIcon: h('span'), whereText: h('span'), late: h('span.group-late'), lateIcon: h('span'), lateText: h('span'), have: h('span'), strip: h('span.strip'), bar: h('i'), low: h('span.group-low', { html: icon('supply'), 'aria-label': 'Short of supplies' }) }; row.where.append(row.whereIcon, row.whereText, row.low);
    row.late.append(row.lateIcon, row.lateText); row.count = h('span.group-count', null, row.late, row.have);
    row.tick = tip(onPress(h('button.force-tick', null, row.chip), () => this.add(row.g)), () => ({ title: this.chosen.has(row.g.id) ? 'Let go of this one' : 'Choose this one as well', key: 'Shift click', text: 'Task forces that get the same target arrive together.' }));
    row.btn = onPress(h('button.group', null, h('span.group-name', null, row.front, row.name), row.count, row.where, row.strip, h('span.bar-slot', null, row.barBox = h('span.bar', null, row.bar))), e => { if (this.adds(e)) { this.add(row.g); return; } if (row.g.t) { this.landing(row.g); return; } if (e.detail > 0) this.ctx.pickedAt = performance.now(); this.ctx.adding = null; selectGroup(this.ctx, this.state.view, row.g); });
    tip(row.btn, () => (isDrone(row.g) && !row.g.t ? { title: row.g.name, text: `${groupWhere(this.state.world, row.g)}.`, note: 'Click to select, then right click a town to send it there.' } : row.g.t ? { title: row.g.name, text: `${mixText(row.g.squads)}. ${row.g.note}.`, note: 'Click to see where it lands.' } : { title: row.g.name, text: `${mixText(row.g.squads)}. ${groupWhere(this.state.world, row.g)}. Strength ${pct(groupStrength(row.g))}. ${row.feed.text}.${row.feed.shells ? ` ${row.feed.shells.text}.` : ''}`, note: 'Click to select, double click to go there, Shift click to choose several.' }));
    row.el = h('li', null, row.tick, row.btn); return row;
  }
  fill(row, g) {
    const { world } = this.state, on = this.chosen.has(g.id), road = g.t ? [] : world.incoming(g.id).filter(t => t.squads.length).sort((a, b) => b.left - a.left), late = road.flatMap(t => t.squads); row.g = g; setText(row.front, g.name.slice(0, -shortName(g).length)); setText(row.name, shortName(g)); setChip(row.chip, g); // the head of the panel says "Task forces" already
    setText(row.have, isDrone(g) ? '' : `${g.squads.length}/${MAX_GROUP_SQUADS}`); show(row.late, late.length > 0); if (late.length) { setHtml(row.lateIcon, carrierIcon(road[0])); setText(row.lateText, `+${late.length}, ${transportText(world, road[0]).when}`); }
    fillMix(row.strip, g.t ? [] : g.squads, { late: g.t ? g.squads : late }); setClass(row.el, 'is-coming', !!g.t);  setClass(row.el, 'is-chosen', on); setAttr(row.tick, 'aria-pressed', on ? 'true' : 'false'); setAttr(row.tick, 'aria-label', `Choose ${g.name} as well`);
    if (g.t) { setHtml(row.whereIcon, carrierIcon(g.t)); show(row.whereIcon, true); setText(row.whereText, g.note); show(row.low, false); show(row.barBox, false); setClass(row.where, 'warn', false); setClass(row.where, 'plan', false); return; }
    const s = groupStrength(g), wait = waitOf(world, g);
    setHtml(row.whereIcon, wait ? icon('hourglass') : ''); show(row.whereIcon, !!wait); setText(row.whereText, `${groupWhere(world, g, true)}${g.training ? `, training, ${shortHours(g.training.left)}` : ''}`); row.feed = supplyState(world, g); const low = isDrone(g) ? '' : row.feed.tone || (row.feed.shells && row.feed.shells.tone) || ''; show(row.low, !!low); setClass(row.low, 'bad', low === 'bad'); setClass(row.where, 'warn', !!g.inBattle || (isDrone(g) && closed(world, g.territoryId) > 0)); setClass(row.where, 'plan', !!wait);
    show(row.barBox, s < 0.98); setStyle(row.bar, 'width', pct(s)); setAttr(row.bar, 'data-tone', s > 0.65 ? 'good' : s > 0.35 ? 'warn' : 'bad');
  }
  slow(state) {
    this.state = state; const { world, view } = state, list = ownGroups(world), come = groupsToCome(world); this.chosen = chosenIds(view); this.rows.sync([...list, ...come], g => g.id); show(this.none, !list.length && !come.length);
    const all = list.filter(g => this.chosen.has(g.id)); show(this.several, all.length > 1 || (all.length === 1 && this.ctx.adding === stamp(view))); if (!all.length) return;
    const joint = jointOf(world, all[0]), same = joint && all.every(g => joint.groupIds.includes(g.id)); setText(this.many, `${plural(all.length, 'task force')} chosen. `);
    setText(this.manyText, same ? `${jointText(world, joint, false).replace(/ (h|min)$/, '\u00a0$1')}.` : all.length > 1 ? 'Right click a town, or drag one of them there. They arrive together.' : 'Click the square of the next one, or Shift click it on the map.');
    show(this.alone, all.some(g => waitOf(world, g))); show(this.halt, all.some(haltable));
  }
}
const haltable = g => (!!g.move && !g.retreating) || marchesOn(g);

// ---------- right, one task force ----------
const DOWN = 'It is on the ground already. Right click a town to send it there.';
export class GroupCard {
  constructor(ctx) {
    this.ctx = ctx; this.state = null; this.shownId = null; this.openSquad = null; this.splitting = false; this.picked = new Set();
    this.chip = makeChip(); this.name = h('span'); this.size = h('span.head-note'); this.back = tip(onPress(h('button.quiet', { text: 'All' }), () => { this.state.view.selectedGroup = null; if (this.state.view.selectedGroups) this.state.view.selectedGroups.clear(); }), 'Back to the list of task forces.');
    this.where = tip(h('p.detail-line'), () => this.where.textContent); this.stops = tip(h('p.fine.warn', { text: 'Nothing here stops a tank.' }), 'Missile teams and tanks do. Everybody else can only hide from one.'); 
    // A sign and a figure, with the story under the mouse. What is in order is quiet, what runs out is amber.
    const tag = (name, say) => { const text = h('span'), o = { text, el: tip(h('span.tag', null, name && h('span', { html: icon(name) }), text), say) }; return o; };
    this.strength = tag('officer', () => ({ title: 'Strength', text: 'Men who are fit and vehicles that run, of what these squads should have. Refill brings the rest.' })); this.wounded = tag('wound', 'They come back by themselves on your own supplied ground, and sooner with Refill.');
    this.supply = tag('supply', () => this.feed && this.feed.tip()); this.shells = tag('artillery', () => this.feed && this.feed.shells && this.feed.shells.tip());
    this.jointText = h('span'); this.alone = tip(onPress(h('button.quiet', { text: 'Do not wait' }), () => dontWait(ctx, [this.group()])), DONT_WAIT); this.joint = h('div.joint', null, h('span', { html: icon('together') }), this.jointText, this.alone);
    this.come = h('ul.comers'); this.comeRows = new KeyedList(this.come, () => { const row = { mark: h('span'), name: h('span.comer-name'), when: h('span.cost'), text: '' }; row.el = tip(h('li', null, row.mark, row.name, row.when), () => row.text); return row; }, (row, t) => {
      if (t.groupId && t.path && !t.squads) { const x = convoyText(this.state.world, t); setHtml(row.mark, icon('supply')); setText(row.name, `${x.what} on the way`); setText(row.when, x.when); setClass(row.when, 'warn', x.when === 'waiting'); row.text = { title: x.what, text: x.where }; return; }
      const x = transportText(this.state.world, t); setHtml(row.mark, carrierIcon(t)); setText(row.name, `${x.what} on the way`); setText(row.when, x.when); setClass(row.when, 'warn', !!t.waiting); row.text = { title: x.what, text: `${t.squads.length ? `${mixText(t.squads)}. ` : ''}${x.where}` }; });
    this.joinRow = h('div.move-row', { role: 'group', 'aria-label': 'Merge into' });
    this.joins = new KeyedList(this.joinRow, o => {
      const row = { id: o.id, el: null }; row.el = tip(onPress(h('button.chip'), () => { const to = this.group() && ownGroups(this.state.world).find(q => q.id === row.id); ctx.actions.worldCommand({ type: 'merge', groupId: this.shownId, toGroupId: row.id }); if (to) selectGroup(ctx, this.state.view, to); }), 'Both task forces become one. Ten squads at most.');
      return row;
    }, (row, o) => setText(row.el, shortName(o)));
    this.add = tip(onPress(h('button.primary', { text: 'Add squads' }), () => ctx.raise(null, { groupId: this.shownId }), () => ctx.say(`${this.addBlock(this.group())}.`)), () => { const g = this.group(), why = g && this.addBlock(g); return { title: 'Add squads', key: 'B', text: 'Opens the Forces screen for this task force. New squads come to it wherever it is.', note: why ? `${why}.` : '', tone: 'warn' }; });
    this.halt = tip(onPress(h('button.quiet', { text: 'Halt' }), () => ctx.actions.worldCommand({ type: 'halt', groupId: this.shownId })), () => { const g = this.group(); return g && marchesOn(g) ? 'Stay here once the ground is taken.' : 'Stop the march.'; });
    // A drone needs no squads, no training and no shells. All there is to do is to call it home, and a town on the map sends it out.
    this.call = tip(onPress(h('button.quiet', { text: 'Call home' }), () => ctx.actions.worldCommand({ type: 'halt', groupId: this.shownId }), () => ctx.say(DOWN)), () => { const g = this.group(); return g && g.post ? 'It flies back to its airfield at once.' : { title: 'Call home', text: DOWN }; });
    this.refill = new PriceButton(ctx, 'Refill', 'refill', refillState); this.train = new PriceButton(ctx, 'Train', 'train', trainState); this.drillBar = h('i'); this.drill = h('span.bar', { hidden: '' }, this.drillBar); this.train.el.append(this.drill);
    this.split = onPress(h('button.quiet', { text: 'Split' }), () => this.pressSplit(), () => ctx.say(`${this.splitBlock() || 'Tick the squads that leave, and leave at least one behind'}.`));
    tip(this.split, () => ({ title: 'Split', text: this.splitting ? 'Tick the squads that leave, then confirm.' : 'Move some squads into a new task force.', note: this.splitBlock() || '', tone: 'warn' }));
    this.unsplit = onPress(h('button.quiet', { text: 'Cancel', hidden: '' }), () => { this.splitting = false; this.picked.clear(); this.slow(this.state); });
    this.auto = toggle('Refill by itself', () => { const g = this.group(); ctx.actions.worldCommand({ type: 'auto', groupId: g.id, on: !g.autoRefill }); }); tip(this.auto.el, { title: 'Refill by itself', text: AUTO }); this.allKits = new KitRow(ctx, true);
    this.list = h('ul.roster'); this.rows = new KeyedList(this.list, s => this.make(s), (row, s) => this.fill(row, s));
    this.el = h('section.panel.group-card', { 'aria-label': 'Task force', hidden: '' },
      h('header.panel-head', null, this.chip, h('h2', null, this.prefix = h('span.prefix', { text: 'Task Force ' }), this.name), this.size, this.back), this.where, // Halt, Train and Cancel never stand there together, so they share a place
      this.buttons = h('div.card-row', null, this.add, this.refill.el, h('span.slot', null, this.train.el, this.halt, this.unsplit), h('span.slot', null, this.split)), this.droneRow = h('div.card-row', { hidden: '' }, this.call),
      this.facts = h('div.tags.slim', null, this.strength.el, this.supply.el, this.shells.el, this.wounded.el), this.stops, this.tools = h('div.force-tools', null, this.auto.el, this.allKits.el), this.list, this.joint, this.come, this.joinRow);
    this.el.addEventListener('click', e => this.secondClick(e), true);
  }
  // The card takes the place of the list after one click, so the second half of a double click lands here. It means
  // "go there", and must never press the button that happens to lie under it.
  secondClick(e) {
    const g = this.group(); if (!g || !(performance.now() - this.ctx.pickedAt < (e.detail > 1 ? 700 : 350))) return;
    e.stopPropagation(); e.preventDefault(); this.ctx.pickedAt = undefined; if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    this.ctx.actions.focusTerritory(g.territoryId);
  }
  // Nobody while several are chosen, or while you are choosing them in the list: then the list stays.
  group() { const v = this.state && this.state.view; return v && chosenIds(v).size === 1 && this.ctx.adding !== stamp(v) ? ownGroups(this.state.world).find(g => g.id === this.shownId) : undefined; }
  addBlock(g) { return g.retreating ? 'It is falling back and takes nobody on yet' : g.squads.length + this.state.world.incoming(g.id).reduce((n, t) => n + t.squads.length, 0) >= MAX_GROUP_SQUADS ? 'This task force is full. Split it, or raise a new one' : null; }
  splitBlock() { const g = this.group(); return !g ? null : g.inBattle ? 'In battle' : groupBlock(this.state.world, g) === 'On the move' ? 'On the move' : g.squads.length < 2 ? 'Needs at least two squads' : null; }
  pressSplit() {
    const g = this.group(); if (!g) return;
    if (!this.splitting) { this.splitting = true; this.openSquad = null; this.picked.clear(); }
    else if (this.picked.size && this.picked.size < g.squads.length) {
      this.ctx.actions.worldCommand({ type: 'split', groupId: g.id, squadIds: [...this.picked] }); this.splitting = false; this.picked.clear();
    }
    this.slow(this.state);
  }
  make(sq) {
    const row = { sq, id: sq.id, more: null, line: new SquadLine(this.ctx) }; row.tick = h('span.tick', { hidden: '' });
    row.btn = onPress(h('button.roster-row', { 'aria-expanded': 'false' }, row.tick, ...row.line.parts), () => {
      if (this.splitting) { if (this.picked.has(row.id)) this.picked.delete(row.id); else this.picked.add(row.id); } else this.openSquad = this.openSquad === row.id ? null : row.id;
      this.slow(this.state);
    });
    tip(row.btn, () => row.line.tip(this.splitting ? '' : 'Click for the men, and to move or disband the squad.'));
    row.el = h('li', null, h('div.roster-line', null, row.btn, row.line.kits.el));
    return row;
  }
  fill(row, sq) {
    row.sq = sq; const c = rosterCounts(sq), open = this.openSquad === sq.id && !this.splitting, picked = this.picked.has(sq.id); row.line.set(this.state.world, this.group(), sq);
    show(row.tick, this.splitting); setClass(row.btn, 'is-ticking', this.splitting); setClass(row.tick, 'is-on', picked); setClass(row.btn, 'is-open', open); setAttr(row.btn, 'aria-expanded', this.splitting ? null : open ? 'true' : 'false'); setAttr(row.btn, 'aria-pressed', this.splitting ? (picked ? 'true' : 'false') : null);
    setAttr(row.btn, 'aria-label', `${sq.name}, ${UNIT_TYPES[sq.type].name}, ${c.ok} of ${c.full} fit, ${xpWord(squadXp(sq)).toLowerCase()}`);
    if (open && !row.more) { row.more = this.makeMore(row); row.el.append(row.more.el); }
    if (row.more) { show(row.more.el, open); if (open) this.fillMore(row.more, sq); }
  }
  // The opened part of a row: the men, and where the squad could go.
  makeMore(row) {
    const { actions } = this.ctx, more = { men: h('ul.men'), sendKey: '' };
    more.menList = new KeyedList(more.men, () => { const r = { mark: h('i.mark'), name: h('span.man-name'), note: h('span.man-state'), kills: h('span.man-gun') }; r.el = h('li', null, r.mark, r.name, r.note, r.kills); return r; }, (r, s) => { setText(r.name, `${rankName(s.rank)} ${s.name}`); setText(r.kills, s.kills ? plural(s.kills, 'kill') : ''); const st = s.status === 'ok' ? 'ok' : s.status === 'wounded' ? 'down' : 'dead'; setAttr(r.mark, 'data-s', st); setAttr(r.el, 'data-s', st); setText(r.note, s.status === 'wounded' ? (s.due === undefined ? 'Wounded' : 'In treatment') : s.status === 'dead' ? 'Killed' : xpWord(s.xp)); });
    more.send = h('div.move-row', { role: 'group', 'aria-label': 'Transfer' });
    let armed = false;
    more.disband = tip(onPress(h('button.quiet', { text: 'Disband' }), () => {
      if (!armed) { armed = true; setText(more.disband, 'Disband for good?'); setTimeout(() => { armed = false; setText(more.disband, 'Disband'); }, 2500); return; }
      actions.worldCommand({ type: 'disband', squadId: row.id });
    }, () => this.ctx.say(`${this.group().inBattle ? 'In battle' : 'On the move'}. Squads can be sent home when they stand still.`)), 'Sends the men home for good. Press twice.');
    more.el = h('div.roster-more', null, more.men, h('div.row', null, more.send, more.disband));
    return more;
  }
  fillMore(more, sq) {
    const { world } = this.state, g = this.group(), still = o => !o.inBattle && (!o.move || world.isWaiting(o)); more.menList.sync(sq.soldiers, s => s.id);
    // Other task forces standing on the same ground can take the squad.
    const near = troops(ownGroups(world)).filter(o => o !== g && o.territoryId === g.territoryId && still(o)), free = still(g);
    const key = free ? near.map(o => `${o.id}:${o.name}:${o.squads.length}`).join() + (g.squads.length > 1 ? '+' : '') : 'no';
    if (more.sendKey !== key) {
      more.sendKey = key; const { actions } = this.ctx, chips = [];
      if (free) for (const o of near) {
        const full = o.squads.length >= MAX_GROUP_SQUADS, b = tip(onPress(h('button.chip', { text: `To ${shortName(o)}` }), () => actions.worldCommand({ type: 'transfer', squadId: sq.id, toGroupId: o.id }), () => this.ctx.say(`${o.name} is full.`)), full ? `${o.name} is full.` : `Hand this squad to ${o.name}.`); setEnabled(b, !full); chips.push(b);
      }
      if (free && g.squads.length > 1) chips.push(tip(onPress(h('button.chip', { text: 'To a new one' }), () => actions.worldCommand({ type: 'transfer', squadId: sq.id, toGroupId: null })), 'Start a new task force with this squad.'));
      more.send.replaceChildren(...chips);
    }
    setEnabled(more.disband, free);
  }
  slow(state) {
    this.state = state; const id = idOf(state.view.selectedGroup) ?? [...chosenIds(state.view)][0] ?? null;
    if (id !== this.shownId) { this.shownId = id; this.openSquad = null; this.splitting = false; this.picked.clear(); }
    const g = this.group(); show(this.el, !!g); if (!g) return;
    const lone = isDrone(g); show(this.prefix, !lone); show(this.droneRow, lone); for (const part of [this.buttons, this.facts, this.tools, this.list]) show(part, !lone);
    if (lone) { for (const part of [this.stops, this.joint, this.come, this.joinRow]) show(part, false); setText(this.name, g.name); setChip(this.chip, g); setText(this.size, ''); setText(this.where, `${groupWhere(state.world, g)}.`); setEnabled(this.call, !!g.post); return; }
    const { world } = state, strength = groupStrength(g), wounded = groupWounded(g), joint = jointOf(world, g), free = !g.inBattle && (!g.move || world.isWaiting(g));
    if (this.splitBlock()) { this.splitting = false; this.picked.clear(); }
    for (const p of this.picked) if (!g.squads.some(s => s.id === p)) this.picked.delete(p);
    setText(this.name, shortName(g)); setChip(this.chip, g); setText(this.where, `${groupWhere(world, g)}.`); setText(this.size, `${g.squads.length}/${MAX_GROUP_SQUADS}`); show(this.stops, !stopsTanks(g));
    show(this.joint, !!joint); const early = !!waitOf(world, g) || !!(g.move && g.move.pace < 1); show(this.alone, early);
    if (joint) setText(this.jointText, `${early ? joint.groupIds.length : plural(joint.groupIds.length, 'task force') + ','} together in ${shortHours(joint.hours)}`); // beside the button there is room for the short version
    show(this.drill, !!g.training); setClass(this.train.el, 'drill', !!g.training); setText(this.train.name, g.training ? `Training, ${shortHours(g.training.left)} left` : 'Train'); if (g.training) { setStyle(this.drillBar, 'width', pct(1 - g.training.left / g.training.total)); }
    const feed = this.feed = supplyState(world, g), put = (o, text, tone, name = text) => { show(o.el, !!text); setText(o.text, text); setAttr(o.el, 'aria-label', name || null); setClass(o.el, 'warn', tone === 'warn'); setClass(o.el, 'bad', tone === 'bad'); };
    put(this.strength, pct(strength), strength < 0.5 ? 'warn' : '', `Strength ${pct(strength)}`); put(this.wounded, wounded ? `${wounded} wounded` : ''); put(this.supply, cap(feed.text.replace(/^Supply /, '')), feed.tone, feed.text); put(this.shells, feed.shells ? feed.shells.text.replace(/^Shells (\d+) of /, '$1/') : '', feed.shells ? feed.shells.tone : '', feed.shells ? feed.shells.text : '');
    const lorry = convoyFor(world, g.id), cargo = [...world.incoming(g.id), ...(lorry ? [lorry] : [])]; this.comeRows.sync(cargo, t => t.id); show(this.come, cargo.length > 0);
    const partners = free ? troops(ownGroups(world)).filter(o => o !== g && o.territoryId === g.territoryId && !o.inBattle && (!o.move || world.isWaiting(o)) && o.squads.length + g.squads.length <= MAX_GROUP_SQUADS) : [];
    show(this.joinRow, partners.length > 0); this.joins.sync(partners, o => o.id);
    const halt = haltable(g); show(this.unsplit, this.splitting); show(this.halt, halt && !this.splitting); show(this.train.el, !halt && !this.splitting && (free || !!g.training)); show(this.split, free); setEnabled(this.add, !this.addBlock(g)); this.refill.set(world, g); this.train.set(world, g); this.auto.set(!!g.autoRefill); this.allKits.set(world, g);
    setEnabled(this.split, !this.splitBlock() && !(this.splitting && (!this.picked.size || this.picked.size >= g.squads.length)));
    setText(this.split, this.splitting ? (this.picked.size ? `Split off ${plural(this.picked.size, 'squad')}` : 'Tick squads') : 'Split'); setClass(this.split, 'is-on', this.splitting);
    this.rows.sync(g.squads, s => s.id);
  }
}
