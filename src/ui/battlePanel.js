// What a battle needs beside the rail: the order bar, the panel about what you have selected, and the two dialogs on the sector and on help.
import { ORDERS, ORDER_COLORS, SUPPORT, UNIT_TYPES } from '../data/units.js';
import { groupColor } from '../core/constants.js';
import { menOf, forceOf, tileState } from './rail.js';
import { Details, Gauges, onWheels } from './details.js';
import { SIGNS, FLAG } from './signs.js';
import { lostRide } from './hand.js';
import { shiftClicks } from './troops.js';
import { closed } from '../world/air.js';
import { hours } from '../world/rules.js';
import { floorsHere } from '../tactical/height.js';
import { h, setText, setClass, setAttr, setStyle, setHtml, setEnabled, show, onPress, KeyedList } from './dom.js';
import { icon, unitIcon } from './icons.js';
import { tip } from './tooltip.js';
import { spectateTip, autoTip } from './callout.js';
import { KEYS, SUPPORT_KEYS } from './keys.js';
import {
  mmss, plural, squadLine, moraleTone, contactCounts, contactLine, cap, xpWord, xpPips, listText, expectedLine, countdownText, num, goalWords,
} from './format.js';

const pct = v => `${Math.round(Math.max(0, Math.min(100, v)) / 2) * 2}%`; // 2 % steps keep the bars from repainting constantly
const who = list => (list || []).map(g => `${g.name}, at ${g.place}`).join('. '), line = text => (text ? `${text}.` : '');
const MOST_DOTS = 8;      // batteries that get a mark of their own on a key. More of them are one bar with the share that is ready
const shortWait = s => (s < 100 ? `${Math.ceil(s)}s` : `${Math.round(s / 60)}m`); // three digits would lie over the sign, and the tooltip has the seconds
const shooting = calls => calls.reduce((n, p) => n + gunsOf(p), 0); // batteries, not calls: one call may be for all of them
const HOLD_SECONDS = 25; // how long the attacker must hold every objective
const TAKING = 'It goes to whoever has at least twice as many men inside. Men with their heads down do not count, so pin them first and then walk in. A crewed vehicle counts as two men.';
const SUPPORT_ICON = { smoke: 'screen' }; // the others have a sign of their own name

const dotOf = type => { const el = h('i.order-dot', { 'aria-hidden': 'true' }); setStyle(el, '--order', ORDER_COLORS[type]); return el; }; // the colour of an order, as on the field
const gunsOf = p => Math.max(1, p.n || 1);
// Who fires what: the batteries, aircraft and drones of a side are its tubes, see Battle.battery().
const many = kind => ({ gunship: 'pairs of helicopters', airstrike: 'jets' }[kind] || 'batteries');
export const batteryOf = (battle, kind) => (typeof battle.battery === 'function' ? battle.battery('blue', kind) : null);
// "Castle at Karford: 2 times 3 left. Viper at Stenvale: ready in 12 s, 1 left."
function standing(B) {
  const list = B ? B.tubes : [], say = t => (t.state === 'empty' ? 'nothing left' : `${t.state === 'reload' && t.wait ? `ready in ${Math.ceil(t.wait)} s, ` : ''}${t.missions} left`), name = t => { const who = t.name.replace(/^Task Force /, ''); return who && t.place && who !== t.place ? `${who} at ${t.place}` : who || t.place; };
  const alike = new Map(); for (const t of list) { const k = `${name(t)}|${say(t)}`; alike.set(k, { t, n: (alike.get(k) || { n: 0 }).n + 1 }); } const rows = [...alike.values()];
  return rows.slice(0, 5).map(({ t, n }) => `${name(t) ? `${name(t)}: ` : ''}${n > 1 ? `${n} times ` : ''}${say(t)}.`).map(cap).join(' ') + (rows.length > 5 ? ` And ${rows.length - 5} more.` : '');
}
// In an air war our airfields may all be closed. The battle only knows that nothing flies, the world knows why.
const shutField = (world, kind) => { if (!world || !world.air || !['airstrike', 'recon', 'gunship'].includes(kind)) return null; const l = world.held('blue').filter(t => t.kind === 'airfield' && t.supplied && !t.battleId && (kind !== 'gunship' || world.groups.some(g => g.side === 'blue' && g.territoryId === t.id && g.squads.some(q => q.type === 'gunship')))), first = l.map(t => ({ t, left: closed(world, t.id) })).sort((a, b) => a.left - b.left)[0]; return first && first.left ? `The runway at ${first.t.name} is closed for ${hours(first.left)}` : null; };
// Why this cannot be called now, or null. Whoever attacks may plan guns, smoke and rockets while the squads are being placed.
export function supportWhy(battle, kind, world = null) {
  const K = SUPPORT[kind], own = battle.sides.blue, early = battle.phase === 'deploy'; if (!K) return 'Unknown support';
  if (!early && battle.phase !== 'live') return 'The battle is over'; if (own.withdrawing) return 'The force is withdrawing';
  const nobody = typeof battle.cannotCall === 'function' && battle.cannotCall('blue', kind); if (nobody) return (/^No (airfield|battery in range and|helicopters)/.test(nobody) && shutField(world, kind)) || nobody;
  return early && !(K.opening && battle.spec && battle.spec.attacker === 'blue') ? 'Available once the battle begins' : null;
}
// Is there anybody who fires it for us in this battle?
const offered = (battle, kind) => typeof battle.hasSupport !== 'function' || battle.hasSupport('blue', kind);
const delayOf = (battle, kind) => (typeof battle.supportDelay === 'function' ? battle.supportDelay('blue', kind) : SUPPORT[kind].delay);
const skyThreat = (battle, kind) => (kind === 'gunship' || kind === 'airstrike' || kind === 'recon') && typeof battle.airThreat === 'function' ? battle.airThreat('blue') : null;

// ---------- orders and support, bottom ----------
export class OrderBar {
  constructor({ actions, say = () => {} }) {
    this.actions = actions; this.say = say; this.state = null; const noSquad = () => 'Select a squad first'; this.goLeft = 0; this.any = this.deploying = false; this.deployInfo = '';
    const here = 'Press twice to do it where they stand. Drag to choose which way they face.', orderNote = { defend: here, ambush: here };
    this.orders = Object.keys(ORDERS).map(type => {
      const o = ORDERS[type], el = this.key(type, o.name, o.key, () => actions.order(type), noSquad); el.append(dotOf(type));
      tip(el, () => ({ title: o.name, key: o.key, text: o.desc, note: this.any ? `${orderNote[type] || ''} Hold Shift to queue it after the current order.${this.deploying ? ' It starts when you press Begin.' : ''}`.trim() : 'Select a squad first.', tone: this.any ? '' : 'warn' }));
      return { type, el };
    });
    this.stop = tip(this.key('stop', 'Stop', KEYS.stop, () => actions.cancel(), noSquad), () => ({ title: 'Stop', key: KEYS.stop, text: 'Drop the current order and everything queued.' }));
    this.stop.append(dotOf('hold'));
    this.hold = tip(this.key('code', 'Hold', KEYS.hold.replace('Shift ', '⇧'), () => actions.toggleGoCode()), () => ({ title: 'Hold for go-code', key: KEYS.hold, text: 'While this is on, new orders wait until you press Go. Use it to start several squads at once.' }));
    this.goCount = h('span.go-count');
    this.go = tip(onPress(h('button.key.go', null, h('span.key-hot', { text: KEYS.go }), h('span.key-icon', { html: icon('go') }), h('span.key-label', null, h('span', { text: 'Go' }), this.goCount)), () => actions.go(), () => this.say(this.deploying ? 'Press Begin first. Then Go starts the squads that wait for it.' : 'No squad is waiting for the go-code.')),
      () => ({ title: 'Go', key: KEYS.go, text: this.goLeft ? `${plural(this.goLeft, 'squad')} waiting for the go-code.` : 'No squad is waiting for the go-code.' }));
    // A dot for every battery, or one bar for a crowd: full is ready, hollow is reloading with a line that fills up, struck out has nothing left. The number is what they can still do together.
    this.support = Object.keys(SUPPORT).map(kind => {
      const s = SUPPORT[kind], left = h('span.key-left'), dots = h('span.key-dots', { 'aria-hidden': 'true' }), eta = h('span.key-eta'), row = { kind, left, dots, eta };
      row.el = this.key(SUPPORT_ICON[kind] || kind, s.name, SUPPORT_KEYS[kind], e => actions.support(kind, !!(e && e.shiftKey)), () => supportWhy(this.state.battle, kind, this.state.world), s.short); row.el.classList.add('support'); row.el.append(dots, left, eta);
      row.tubes = new KeyedList(dots, () => { const bar = h('i'); return { bar, el: h('b', null, bar) }; }, (d, t) => { setAttr(d.el, 'data-s', t.state); setStyle(d.bar, 'width', t.state === 'reload' ? pct(Math.max(6, 100 * t.part)) : t.state === 'share' ? pct(100 * t.part) : '0%'); });
      tip(row.el, () => {
        const b = this.state.battle, why = supportWhy(b, kind, this.state.world), sky = skyThreat(b, kind), early = b.phase === 'deploy' && s.opening && b.spec.attacker === 'blue', B = batteryOf(b, kind);
        return { title: s.name, key: SUPPORT_KEYS[kind], text: `${s.desc} ${early ? 'Planned now, it lands a few seconds after you begin.' : `Arrives after ${Math.round(delayOf(b, kind))}\u00a0s.`}${B && B.total > 1 && s.all ? ` Hold Shift and ${B.total === 2 ? 'both' : `all ${B.total}`} go for the same spot.` : ''}`, note: `${why ? `${why}. ` : sky ? `${sky}. It may not come through. ` : ''}${standing(B)}`, tone: why || sky ? 'warn' : '' };
      });
      return row;
    });
    this.hint = h('div.order-hint', { hidden: '', role: 'status' }); // stands above everything else, see ui.js
    // Three groups on places of their own. Whoever is not there now leaves his place empty, see .orderbar in style.css, so no key ever moves.
    this.forSquads = h('div.key-group.for-squads', { role: 'group', 'aria-label': 'Orders', hidden: '' }, ...this.orders.map(o => o.el), this.stop); // only while somebody is selected: without squads there is nothing to order
    this.codes = h('div.key-group', { role: 'group', 'aria-label': 'Go-code' }, this.hold, this.go); this.calls = h('div.key-group.calls', { role: 'group', 'aria-label': 'Support' }, ...this.support.map(s => s.el));
    this.el = h('section.orderbar', { 'aria-label': 'Orders' }, this.forSquads, this.codes, this.calls);
    // The bar for deployment lies on the order keys and is as wide as they are: they already work, and Begin keeps its place whatever is selected or said.
    this.begin = tip(onPress(h('button.primary', { text: 'Begin' }), () => actions.begin()), { title: 'Begin', key: KEYS.begin, text: 'Start the battle with your squads where they stand.' });
    this.deployText = tip(h('p'), () => this.deployText.textContent); const place = () => this.state.battle.spec.territoryId;
    this.watch = tip(onPress(h('button.quiet', { text: 'Spectate' }), () => actions.spectate(place())), spectateTip); this.auto = tip(onPress(h('button.quiet', { text: 'Auto-resolve' }), () => actions.autoResolve(place())), autoTip);
    this.goal = [h('span'), h('span')]; this.deploy = h('section.panel.deploybar', { 'aria-label': 'Deployment', hidden: '' }, h('h2', null, this.goal[0], ' ', this.goal[1]), this.deployText, this.begin, this.watch, this.auto);
  }
  // why: a press on a button that does nothing now says this.
  key(glyph, name, hot, fn, why = null, label = null) {
    const short = label || { 'Move fast': 'Fast', 'Smoke screen': 'Screen', 'Recon drone': 'Recon' }[name] || name;
    return onPress(h('button.key', { 'aria-label': `${name}, key ${hot}` }, h('span.key-hot', { text: hot }), h('span.key-icon', { html: icon(glyph) }), h('span.key-label', { text: short })), fn, why && (() => this.say(`${why()}.`)));
  }
  // The game only takes orders for squads that are in this battle and still in action.
  canOrder({ view, battle }) { for (const id of view.selected) { const q = battle.squad(id); if (q && q.side === 'blue' && q.active !== false) return true; } return false; }
  fast(state) {
    this.state = state;
    const { view, battle } = state, any = this.any = this.canOrder(state), deploying = this.deploying = battle.phase === 'deploy'; show(this.deploy, deploying); show(this.forSquads, any);
    for (const o of this.orders) { setEnabled(o.el, any); setClass(o.el, 'is-on', view.armed === o.type); setAttr(o.el, 'aria-pressed', view.armed === o.type ? 'true' : 'false'); }
    setEnabled(this.stop, any);
    const holding = !!view.goCode; setClass(this.hold, 'is-plan', holding); setAttr(this.hold, 'aria-pressed', holding ? 'true' : 'false');
    for (const s of this.support) setClass(s.el, 'is-on', view.armedSupport === s.kind);
    const sky = view.armedSupport && skyThreat(battle, view.armedSupport), ready = view.armedSupport && view.armedAll && batteryOf(battle, view.armedSupport), hint = view.armedSupport ? `${SUPPORT[view.armedSupport].name}${ready && ready.ready > 1 ? `, ${ready.ready === 2 ? `both ${many(view.armedSupport)}` : `all ${ready.ready} ${many(view.armedSupport)}`}` : ''}: ${sky ? `${sky.toLowerCase()}. Click` : 'click'} the target. ${deploying ? 'It lands right after you begin. ' : ''}Right click to cancel.`
      : view.armed ? `${ORDERS[view.armed].name}: ${view.armed === 'fire' ? 'click a contact or a spot' : 'click where'}. Right click to cancel.`
        : holding ? 'New orders wait for your go.' : '';
    this.said = hint; if (deploying) setText(this.deployText, hint || this.deployInfo); else if (hint) setText(this.hint, hint);
    show(this.hint, !!hint && !deploying); setClass(this.hint, 'plan', holding && !view.armedSupport);
  }
  slow(state) {
    this.state = state; const b = state.battle, own = b.sides.blue;
    this.goLeft = b.squadsOf('blue').filter(s => s.active !== false && s.waiting).length;
    setText(this.goCount, this.goLeft || ''); setClass(this.go, 'is-plan', this.goLeft > 0); setEnabled(this.go, this.goLeft > 0);
    setAttr(this.go, 'aria-label', `Go, key ${KEYS.go}, ${plural(this.goLeft, 'squad')} waiting`);
    for (const s of this.support) {
      const there = offered(b, s.kind), sky = there && skyThreat(b, s.kind), B = there && batteryOf(b, s.kind); show(s.el, there); setEnabled(s.el, !supportWhy(b, s.kind)); setClass(s.el, 'is-risky', !!sky); if (!there) continue;
      const crowd = B && B.tubes.length > MOST_DOTS; setClass(s.dots, 'is-share', !!crowd); s.tubes.sync(!B ? [] : crowd ? [{ id: 'share', state: 'share', part: B.tubes.filter(t => t.state === 'ready').length / B.tubes.length }] : B.tubes, t => t.id); const wait = B && !B.ready && B.missions > 0 && Number.isFinite(B.next) && B.next > 0;
      setText(s.left, !B || b.sides.blue.endless ? '' : wait ? shortWait(B.next) : B.missions); setClass(s.left, 'is-wait', !!wait); setAttr(s.el, 'aria-label', `${SUPPORT[s.kind].name}, key ${SUPPORT_KEYS[s.kind]}${B ? `, ${B.ready} of ${B.total} ready, ${B.missions} left` : ''}`);
      const plans = shooting((own.planned || []).filter(p => p.kind === s.kind)); if (plans) { setText(s.eta, `x ${plans}`); continue; }
      let eta = Infinity; for (const p of own.pendingSupport || []) if (p.kind === s.kind) eta = Math.min(eta, p.eta);
      setText(s.eta, eta < Infinity ? `${Math.max(0, Math.ceil(eta))} s` : '');
    }
    show(this.calls, this.support.some(s => offered(b, s.kind))); // nobody to call, so no empty box either
    if (this.deploying) goalWords(b).forEach((text, i) => setText(this.goal[i], text));
    if (this.deploying) { const fire = this.opening(b, own); this.deployInfo = (own.planned || []).length && fire ? fire : `Right click inside your zone to place squads.${this.outside(b)}${fire && ` ${fire}`}`; if (!this.said) setText(this.deployText, this.deployInfo); }
  }
  // What is planned, or that something can be: only for whoever attacks.
  opening(b, own) {
    if (!b.spec || b.spec.attacker !== 'blue') return ''; const plans = own.planned || [], kinds = this.support.filter(s => SUPPORT[s.kind].opening);
    if (plans.length) return `Opening fire: ${plural(shooting(plans), 'battery', 'batteries')}. Click a cross to take it back.`;
    const can = kinds.filter(s => offered(b, s.kind) && !supportWhy(b, s.kind)).map(s => SUPPORT_KEYS[s.kind]); return can.length ? `Opening fire: ${listText(can).replace(' and ', ' or ')}.` : '';
  }
  // Places of ours further forward, and what the engineers dug out there, each with a circle of its own where men may stand.
  outside(b) {
    const z = b.sides.blue.zone, { spots = [] } = z || {}, out = !z ? [] : b.objectives.filter(o => o.owner === 'blue' && (o.x < z.x || o.x > z.x + z.w || o.y < z.y || o.y > z.y + z.h) && spots.some(s => Math.hypot(s.x - o.x, s.y - o.y) < 1)).map(o => o.name);
    if (spots.some(s => s.works)) out.push('your field works');
    return out.length ? ` You can man ${listText(out)} too.` : '';
  }
}

// ---------- the sector, a dialog under "Situation" ----------
// Who has a place: 'blue', 'red', 'both' while they fight over it, or 'none'. The same for the flags in the top bar.
const SETTLED = 0.98; // how far it must lean to one side
export const holderOf = o => (Math.abs(o.progress) < SETTLED && (o.owner || Math.abs(o.progress) > 0.02) ? 'both' : o.owner || 'none');
export const HELD = { both: 'contested', blue: 'ours', red: 'theirs', none: 'open' };
const tag = (html, text, say) => tip(h('span.tag', null, h('span', { html }), h('span', { text })), say);
// Columns on the road here, ours with their time and the enemy's as far as anybody reported them.
const roadList = list => new KeyedList(list, () => { const a = h('span'), b = h('span.num'); return { a, b, el: h('li', null, a, b) }; }, (row, c) => { setText(row.a, c.title); setText(row.b, c.note); setAttr(row.el, 'data-side', c.side); });
export class Situation {
  constructor({ actions }) {
    this.actions = actions; this.state = null; this.confirming = false;
    this.name = h('h2'); this.timer = tip(h('span.head-note.num'), 'Time left. When it runs out, the defender keeps the ground.');
    this.role = h('p.role');
    this.list = h('ul.objectives'); this.items = new KeyedList(this.list, () => this.make(), (row, o) => this.fill(row, o));
    this.morale = h('i'); this.moraleText = h('span.meter-text');
    // Who can shoot for us here.
    this.guns = h('span.tag'); this.air = h('span.tag'); this.gunIcon = h('span', { html: unitIcon('battery') }); this.gunText = h('span'); this.guns.append(this.gunIcon, this.gunText); this.air.append(h('span', { html: icon('airfield') }), h('span', { text: 'Air support' }));
    tip(this.guns, () => { const F = this.fire(); return F && F.guns.length ? { title: 'Guns in range', text: `${F.guns.map(g => `${g.name}, at ${g.place}`).join('. ')}. They fire artillery and smoke for you.` } : { title: 'No guns in range', text: 'Artillery and smoke need a howitzer battery within 28 km that stands still. You can still march one closer.' }; }); tip(this.air, 'Air strikes and drones fly from your airfields.');
    this.rockets = tag(unitIcon('rockets'), 'Rockets', () => ({ title: 'Rocket battery in range', text: `${who((this.fire() || {}).rockets)}. One salvo each, and then they need new rockets.`, note: line((this.state.battle.cannotCall && this.state.battle.cannotCall('blue', 'rockets')) || ''), tone: 'warn' }));
    this.helis = tag(unitIcon('gunship'), 'Helicopters', () => ({ title: 'Attack helicopters', text: `${who((this.fire() || {}).gunships)}. One that is shot down is lost for good.`, note: line((this.state.battle.cannotCall && this.state.battle.cannotCall('blue', 'gunship')) || ''), tone: 'warn' }));
    // What covers us from the air, what threatens our own aircraft, and what has been dug here.
    this.flak = tag(unitIcon('aa'), 'Air defence', () => (this.flakHere() ? 'Shoots at their jets, drones and helicopters as long as its crew does not have to hide.' : 'The air defence in the next sector reaches this far. It gets about one aircraft in four.'));
    this.sky = tag(unitIcon('aa'), 'Their air defence', () => ({ title: 'Their air defence', text: line((this.state.battle.airThreat && this.state.battle.airThreat('blue')) || ''), note: 'Jets, drones and helicopters may not come through. Shell it, or pin its crew.', tone: 'warn' })); setClass(this.sky, 'warn', true);
    this.dugText = h('span'); this.dug = tip(h('span.tag', null, h('span', { html: icon('defend') }), this.dugText), () => { const w = this.state.works; return !w ? '' : w.ours ? { title: 'We are dug in', text: 'Men who stand in it are hard to hit. While you place your squads the works light up, and a right click puts a team into one.' } : { title: 'They are dug in', text: 'As far as anybody has seen. Rockets do little to it. Shells, smoke and a way round do more.' }; });
    this.fireRow = h('div.tags.slim', null, this.dug, this.guns, this.rockets, this.helis, this.air, this.flak, this.sky);
    this.contact = h('div.contact-line', { role: 'status' }); this.contactTitle = h('span.contact-title'); this.contactDetail = h('span.contact-detail'); this.theirs = h('ul.coming'); this.theirRows = roadList(this.theirs); this.contact.append(this.contactTitle, this.contactDetail, this.theirs);
    this.out = tip(onPress(h('button.quiet', { text: 'Withdraw' }), () => this.ask(true)), () => { const why = this.outBlock(); return { title: 'Withdraw', text: 'Give up the ground and bring everyone home.', note: why ? `${why}.` : '', tone: 'warn' }; });
    this.yes = onPress(h('button.danger', { text: 'Withdraw' }), () => { this.ask(false); actions.withdraw(); });
    this.no = onPress(h('button.quiet', { text: 'Stay' }), () => this.ask(false));
    this.auto = tip(onPress(h('button.quiet', { text: 'Auto-resolve' }), () => actions.autoResolve(this.state.battle.spec.territoryId)), autoTip);
    this.normal = h('div.row', null, this.auto, this.out);
    this.confirm = h('div.row.confirm', { hidden: '', role: 'alertdialog', 'aria-label': 'Withdraw all squads?' }, h('span', { text: 'Give up this ground?' }), this.yes, this.no);
    // The world outside goes on, slowly. In a battle the top bar has no room for it.
    this.world = tip(h('p.world-line'), 'The war outside this battle: the time of day, your points and what they grow by.'); this.war = h('p.world-line.warn', { hidden: '' });
    this.el = h('section.panel.situation', { 'aria-label': 'Situation' }, h('header.panel-head', null, this.name, this.timer), this.role, this.list,
      tip(h('div.meter', null, h('span.meter-label', { text: 'Our nerve' }), h('span.bar.wide', null, this.morale), this.moraleText), 'How much fight is left in your whole force. If it breaks, the battle is lost.'),
      this.contact, this.fireRow, this.war, this.world, h('div.actions', null, this.normal, this.confirm));
  }
  fire() { const b = this.state && this.state.battle; return (b && b.sides.blue.fire) || null; }
  flakHere() { return this.state.battle.squadsOf('blue').some(s => s.active !== false && s.def && s.def.airDefence); }
  outBlock() { const b = this.state && this.state.battle; return !b ? null : b.phase !== 'live' ? 'Available once the battle begins' : b.sides.blue.withdrawing ? 'Everyone is already falling back' : null; }
  ask(on) { // the dialog may have been closed over the question
    this.confirming = on; show(this.normal, !on); show(this.confirm, on); if (on) this.no.focus(); }
  // Every map calls its objectives o1, o2 and o3, so these rows serve all battles.
  make() { const row = { mark: h('span.obj-flag', { html: FLAG }), name: h('span.obj-name'), bar: h('i'), track: null, el: null, state: h('span.obj-state') }; row.track = h('span.bar.capture', null, row.bar); row.el = tip(h('li', null, row.mark, row.name, row.state, row.track), () => ({ title: row.name.textContent, text: TAKING })); return row; }
  fill(row, o) {
    // progress runs from -1 (theirs) to +1 (ours); the bar shows how far the ground leans to us.
    const who = holderOf(o), contested = who === 'both'; setText(row.name, cap(o.name)); setAttr(row.mark, 'data-owner', who); setStyle(row.bar, 'width', pct((o.progress + 1) * 50)); show(row.track, contested);
    setText(row.state, HELD[who]); setAttr(row.state, 'data-owner', who);
  }
  fast(state) {
    if (this.state && this.state.battle !== state.battle) this.ask(false);
    this.state = state;
  }
  slow(state) {
    this.state = state; const b = state.battle, own = b.sides.blue; setText(this.name, b.spec.name);
    const left = Math.max(0, (state.timeLimit || 900) - b.time);
    setText(this.timer, b.phase === 'deploy' ? 'not started' : `${mmss(left)} left`); setClass(this.timer, 'warn', b.phase === 'live' && left < 60);
    const attacking = b.spec.attacker === 'blue', lost = !attacking && b.objectives.length > 0 && b.objectives.every(o => o.owner === 'red');
    // Only our own countdown is known. When they hold everything we just say it is urgent.
    setText(this.role, own.withdrawing ? 'Withdrawing. Everyone is falling back.' : attacking ? (own.holdTimer > 0 ? `You hold everything. ${Math.max(1, Math.ceil(HOLD_SECONDS - own.holdTimer))} s to go.` : 'Attack: hold every objective.') : lost ? 'They hold everything. Take one back now.' : 'Defend: keep them off the objectives.');
    setClass(this.role, 'warn', lost || !!own.withdrawing); setEnabled(this.out, !this.outBlock()); if (this.confirming && this.outBlock()) this.ask(false);
    this.items.sync(b.objectives, o => o.id);
    const F = own.fire, w = state.works, tags = [[this.dug, !!w], [this.guns, !!F], [this.rockets, !!(F && F.rockets && F.rockets.length)], [this.helis, !!(F && F.gunships && F.gunships.length)], [this.air, !!(F && F.fields > 0)], [this.flak, this.flakHere() || !!(F && F.airDefence)], [this.sky, !!(b.airThreat && b.airThreat('blue'))]];
    for (const [el, on] of tags) show(el, on); if (typeof b.cannotCall === 'function') { setClass(this.rockets, 'dim', !!b.cannotCall('blue', 'rockets')); setClass(this.helis, 'dim', !!b.cannotCall('blue', 'gunship')); } show(this.fireRow, tags.some(t => t[1])); if (w) setText(this.dugText, `${w.ours ? 'Dug in' : 'They are dug in'}: ${w.text}`);
    if (F) { const at = [...new Set(F.guns.map(g => g.place))]; setText(this.gunText, F.guns.length ? `Guns at ${at.join(', ')}` : 'No guns in range'); setClass(this.guns, 'warn', !F.guns.length); }
    const coming = (state.columns || []).filter(c => c.side === 'red'); this.theirRows.sync(coming, c => c.key); show(this.theirs, coming.length > 0);
    const single = !!state.world.mission, side = state.world.sides.blue, war = state.ended || single ? null : countdownText(state.standing || state.world.standing()); setText(this.world, `${state.clockText ? `${state.clockText.replace(/\s+/g, ' ')}. ` : ''}${plural(Math.round(side.points || 0), 'point')}, +${num(side.income)} an hour.`);
    show(this.world, !single); show(this.war, !!war); if (war) { setText(this.war, `${war.title}. ${war.text}`); setClass(this.war, 'warn', !war.ours); }
    setStyle(this.morale, 'width', pct(own.forceMorale)); setAttr(this.morale, 'data-tone', moraleTone(own.forceMorale)); setText(this.moraleText, own.casualties ? `${own.casualties} hit` : 'no losses');
    const hover = state.view.hoverContact && own.contacts.find(c => c.id === state.view.hoverContact);
    if (hover) {
      const src = hover.sourceSquadId && b.squad(hover.sourceSquadId), l = contactLine(hover, b.time, src && src.side === 'blue' ? src.name : '');
      setText(this.contactTitle, l.title); setText(this.contactDetail, l.detail);
    } else {
      const c = contactCounts(b), l = c.seen || c.old ? { title: 'Enemy, as reported', detail: `${c.seen} in sight, ${c.old} last known. Point at one for the report.` } : expectedLine(state.world, b, state.expected);
      setText(this.contactTitle, l.title); setText(this.contactDetail, l.detail);
    }
  }
}

// ---------- help from other towns, a dialog under "Reinforcements" ----------
export class Reinforcements {
  constructor({ actions }) {
    this.state = null; this.coming = h('ul.coming'); this.comingRows = roadList(this.coming); this.nobody = h('p.fine');
    this.sendHead = h('h3', { text: 'Send' }); this.send = h('ul.send', { 'aria-label': 'Send help' });
    this.sendRows = new KeyedList(this.send, () => {
      const row = { g: null, chip: h('i.force', { 'aria-hidden': 'true' }), name: h('span.send-name'), size: h('span.head-note'), eta: h('span.num') };
      row.btn = tip(onPress(h('button.send-row', null, row.chip, row.name, row.size, row.eta), () => actions.worldCommand({ type: 'move', groupId: row.g.id, to: this.state.battle.spec.territoryId })), () => ({ title: row.g.name, text: `${plural(row.g.squads, 'squad')}. Marches here and joins the battle at the edge it comes from.`, note: row.g.covers && row.g.covers.length ? `Its ${listText(row.g.covers.map(k => ({ guns: 'guns', rockets: 'rockets', gunships: 'helicopters' })[k]))} stop helping this battle while it marches.` : '' }));
      row.el = h('li', null, row.btn); return row;
    }, (row, g) => { const own = forceOf(this.state.world, g.id); row.g = g; show(row.chip, !!own); if (own) setStyle(row.chip, 'background', groupColor(own)); setText(row.name, g.name.replace('Task Force ', '')); setText(row.size, plural(g.squads, 'squad')); setText(row.eta, g.eta); setAttr(row.btn, 'aria-label', `Send ${g.name}, ${plural(g.squads, 'squad')}, here in ${g.eta}`); });
    this.el = h('section.panel.reinforcements', { 'aria-label': 'Reinforcements' }, h('header.panel-head', null, h('h2', { text: 'Reinforcements' })), this.coming, this.nobody, this.sendHead, this.send);
  }
  // Those of ours who are on the way, or wait for room on the field. The number on the button.
  static coming(state) { return (state.columns || []).filter(c => c.side === 'blue'); }
  slow(state) {
    this.state = state; const b = state.battle, coming = Reinforcements.coming(state), free = b.phase === 'live' || b.phase === 'deploy' ? state.helpers || [] : [];
    this.comingRows.sync(coming, c => c.key); this.sendRows.sync(free, g => g.id); show(this.coming, coming.length > 0); show(this.send, free.length > 0); show(this.sendHead, free.length > 0);
    setText(this.nobody, coming.length ? '' : free.length ? 'Nobody is on the way.' : 'Nobody is near enough to come.'); show(this.nobody, !coming.length);
  }
}

// ---------- what you have selected, above the order bar: one squad with its men or its vehicle, or a row of signs ----------
export class Strip {
  constructor({ actions }) {
    this.actions = actions; this.sq = null; this.details = new Details(); this.gauges = new Gauges();
    this.sign = h('span.sel-sign'); this.name = tip(onPress(h('button.sel-name'), () => this.sq && actions.focusSquad(this.sq.id)), () => ({ title: this.sq ? `${this.sq.name}, ${UNIT_TYPES[this.sq.type].name.toLowerCase()}` : '', text: 'Click to go there.' }));
    this.xp = tip(h('span.xp', null, h('b'), h('b'), h('b'), h('b')), () => `${this.skill}.`);
    this.lineIcon = h('span.sel-icon'); this.gone = h('b.sel-lost'); this.line = h('span'); this.dot = dotOf('hold'); this.doing = tip(h('div.sel-line', null, this.dot, this.lineIcon, h('span.sel-text', null, this.gone, this.line)), () => `${this.gone.textContent}${this.line.textContent}.`); // first what it has lost, then what it does
    this.floor = tip(onPress(h('button.sel-floor'), () => this.sq && actions.setFloor(this.sq.id, !!this.sq.keepDown)), () => ({ title: this.sq && this.sq.keepDown ? 'Use every floor' : 'Stay on the ground floor', key: KEYS.floor, text: this.sq && this.sq.keepDown ? 'They spread over the house again: better view and better shots.' : 'Everybody comes down to the doors. Quicker to leave, safer when the roof is shelled.' }));
    this.one = h('div.sel-one', null, h('div.sel-who', null, h('div.sel-head', null, this.sign, this.name, this.xp, this.floor), this.doing, this.gauges.el), this.details.el);
    this.many = h('div.sel-many', { hidden: '' }); this.sum = h('span.sel-sum'); this.signs = h('span.sel-signs'); this.many.append(this.sum, this.signs); const adds = shiftClicks(this.signs);
    this.signRows = new KeyedList(this.signs, () => {
      const row = { sq: null }; row.el = tip(onPress(h('button.sel-pick'), e => actions.select(row.sq.id, adds(e))), () => ({ title: row.sq.name, text: `${row.gone ? `${row.gone}. ` : ''}${squadLine(row.sq).text}.`, note: 'Click to select only this one. Shift click to leave it out.' })); return row;
    }, (row, sq) => { row.sq = sq; row.gone = lostRide(this.state.battle, sq); const g = forceOf(this.state.world, sq.groupId); setHtml(row.el, unitIcon(sq.type, !!row.gone)); setStyle(row.el, '--force', g ? groupColor(g) : '#5d6552'); setAttr(row.el, 'data-state', tileState(sq) || null); setAttr(row.el, 'aria-label', `Select only ${sq.name}`); });
    this.el = h('section.panel.sel', { 'aria-label': 'Selected', hidden: '' }, this.one, this.many);
  }
  get tall() { return !!this.sq; } // the cards need more of the screen than the row of signs
  slow(state) {
    this.state = state; const b = state.battle, list = [...state.view.selected].map(id => b.squad(id)).filter(q => q && q.side === 'blue'), sq = this.sq = list.length === 1 ? list[0] : null;
    show(this.el, list.length > 0); show(this.one, !!sq); show(this.many, list.length > 1);
    if (list.length > 1) { setText(this.sum, plural(list.length, 'squad')); this.signRows.sync(list, q => q.id); }
    if (!sq) return;
    const men = menOf(b, sq), xp = men.length ? men.reduce((n, s) => n + s.xp, 0) / men.length : 0, line = squadLine(sq), g = forceOf(state.world, sq.groupId), gone = lostRide(b, sq);
    this.skill = xpWord(xp); setAttr(this.xp, 'data-n', xpPips(xp)); setHtml(this.sign, unitIcon(sq.type, !!gone)); setStyle(this.sign, '--force', g ? groupColor(g) : '#5d6552'); setText(this.name, sq.name);
    setStyle(this.dot, '--order', ORDER_COLORS[sq.order && sq.order.type] || ORDER_COLORS.hold); setHtml(this.lineIcon, icon(line.icon)); setText(this.gone, gone && `${gone}. `); setText(this.line, line.text); setAttr(this.doing, 'data-tone', line.tone);
    const tall = !onWheels(b, sq) && men.some(s => b.map && typeof b.map.buildingAt === 'function' && floorsHere(b.map, s.x, s.y) > 1); show(this.floor, tall); setHtml(this.floor, SIGNS[sq.keepDown ? 'floors' : 'ground']); setClass(this.floor, 'is-on', !!sq.keepDown); setAttr(this.floor, 'aria-label', sq.keepDown ? 'Use every floor' : 'Stay downstairs');
    this.gauges.slow(b, sq, men); this.details.slow(b, sq, men);
  }
  // Every frame: who fires.
  fast({ battle }) { if (this.sq && battle.squad(this.sq.id) === this.sq) this.details.fast(battle); }
}
