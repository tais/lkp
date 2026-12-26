// What every list of troops shares: the colour of a task force, what it is made of, where it is and whom it waits for,
// how good a squad is, and the small squares that show and buy its kits. The Forces screen and the map panels are built from these.
import { UNIT_TYPES, KITS } from '../data/units.js';
import { MAX_GROUP_SQUADS, groupColor } from '../core/constants.js';
import { h, setText, setClass, setAttr, setStyle, setHtml, setEnabled, show, onPress } from './dom.js';
import { squadStrength } from '../world/roster.js';
import { usesShells, loads, maxLoads } from '../world/supply.js';
import { fights } from '../world/rules.js';
import { isDrone, flying, closed } from '../world/air.js';
import { icon, unitIcon } from './icons.js';
import { tip } from './tooltip.js';
import { cap, num, plural, listText, idOf, rosterCounts, squadXp, xpWord, xpPips, xpNext, trainText, kitBlock, groupBlock, billText, shortHours, aboutHours } from './format.js';

export const pct = v => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
export const ownGroups = world => world.groups.filter(g => g.side === 'blue');
export const placeName = (world, id) => { const t = world.territories.find(x => x.id === id); return t ? t.name : 'the field'; };
// "Task Force Castle" is Castle to its friends, and in every list.
export const shortName = g => g.name.replace(/^Task Force /, '');
const last = list => list[list.length - 1];
// A reason from the rules, as a sentence.
const full = s => s.replace(/[^.!?]$/, '$&.');

// ---------- which ones are chosen ----------
// One task force, or several at once. The game keeps view.selectedGroups; without it view.selectedGroup counts alone.
export function chosenIds(view) { const one = idOf(view.selectedGroup), many = view.selectedGroups ? [...view.selectedGroups] : []; return new Set(one && !many.includes(one) ? [...many, one] : many); }
// Selecting on the map is done by the game loop; from a panel it goes the same way.
export function selectGroup(ctx, view, group, add = false) {
  if (ctx.actions.selectGroup) return ctx.actions.selectGroup(group.id, add);
  const set = view.selectedGroups || (view.selectedGroups = new Set());
  if (!add) set.clear(); else if (idOf(view.selectedGroup)) set.add(idOf(view.selectedGroup));
  if (add && set.has(group.id)) { set.delete(group.id); view.selectedGroup = last([...set]) || null; return; }
  set.add(group.id); view.selectedGroup = group.id; view.selectedTerritory = group.territoryId;
}
const adds = e => !!(e && (e.shiftKey || e.metaKey || e.ctrlKey));
// Shift click in a list. Fingers let go of Shift and of the mouse in any order, so what counts is how the press began.
export function shiftClicks(el) { let held = false; el.addEventListener('pointerdown', e => { held = adds(e); }); return e => adds(e) || (e.detail > 0 && held); }

// ---------- where it is ----------
// Standing on ground it is still taking, with the rest of the route waiting.
export const marchesOn = g => !g.move && !g.inBattle && !!(g.next && g.next.length);
export const goalOf = g => (g.move ? last(g.move.path && g.move.path.length ? g.move.path : [g.move.to]) : marchesOn(g) ? last(g.next) : null);
// Whom it waits for, where, and how long: now, or further down its road. null when it does not wait.
export function waitOf(world, g) {
  const w = g.move && g.move.wait; if (!w) return null; const others = (w.withIds || []).map(id => world.groups.find(o => o.id === id)).filter(Boolean);
  return { at: placeName(world, w.at), who: others.length ? shortName(others[0]) : 'the others', hours: Math.max(0, w.until - world.time), now: !!(world.isWaiting && world.isWaiting(g)) };
}
// brief: for a narrow row.
export function groupWhere(world, g, brief = false) {
  if (world.air && isDrone(g)) return droneWhere(world, g, brief);
  if (g.move) {
    const to = placeName(world, goalOf(g)), eta = typeof world.eta === 'function' ? world.eta(g.id) : 0, w = waitOf(world, g);
    if (w && w.now) return brief ? `Waits for ${w.who}, ${shortHours(w.hours)}` : `Waits at ${w.at} for ${w.who}, ${shortHours(w.hours)}, then on to ${to}`;
    if (brief) return `${g.retreating ? 'Back to' : 'To'} ${to}${eta > 0 ? `, ${shortHours(eta)}` : ''}`;
    return `${g.retreating ? 'Falling back to' : 'Marching to'} ${to}${eta > 0 ? `, ${aboutHours(eta)}` : ''}${w ? `. Will wait at ${w.at} for ${w.who}` : ''}`;
  }
  if (marchesOn(g)) return brief ? `Taking ${placeName(world, g.territoryId)}` : `Securing ${placeName(world, g.territoryId)}, then on to ${placeName(world, goalOf(g))}`;
  return `${g.inBattle ? 'Fighting at' : 'At'} ${placeName(world, g.territoryId)}`;
}
// A drone stands at its base in the books of the world, but what counts is the town under it, or why it is on the ground.
function droneWhere(world, g, brief) {
  const f = flying(world, g), base = placeName(world, g.territoryId), left = closed(world, g.territoryId);
  if (f) return f.over ? `Over ${placeName(world, f.to)}` : `${brief ? 'To' : 'On its way to'} ${placeName(world, f.to)}, ${shortHours(f.left)}`;
  if (left) return brief ? `Runway closed, ${shortHours(left)}` : `On the ground, the runway is closed for ${shortHours(left)}`;
  return g.inBattle ? `On the ground, fighting at ${base}` : `On the ground at ${base}`;
}
// The coordinated attack a task force takes part in: { territoryId, groupIds, hours, waiting } or null.
export function jointOf(world, g) { const to = goalOf(g), j = to && typeof world.joint === 'function' ? world.joint(to, 'blue') : null; return j && j.groupIds.includes(g.id) ? j : null; }
export const jointText = (world, j, count = true) => `${count ? `${plural(j.groupIds.length, 'task force')}, together` : 'Together'} at ${placeName(world, j.territoryId)} in ${shortHours(j.hours)}`;
// Go ahead without the others. The world hears it as the same order once more, without waiting.
export const dontWait = (ctx, groups) => { for (const to of new Set(groups.map(goalOf))) { const ids = groups.filter(g => goalOf(g) === to).map(g => g.id); if (to) ctx.actions.worldCommand({ type: 'move', ...(ids.length > 1 ? { groupIds: ids } : { groupId: ids[0] }), to, together: false }); } };
export const DONT_WAIT = 'Marches on at once and arrives alone. The others still come, at their own pace.';

// ---------- what it is made of ----------
const ORDER = Object.keys(UNIT_TYPES);
export const unitName = type => UNIT_TYPES[type].name.replace(/ (team|pair|squad|cell)$/, '');
// For a narrow row.
const TIGHT = { ifv: 'IFV', tank: 'Battle tank', cmdv: 'Command vehicle', aa: 'Air defence', battery: 'Howitzers', rockets: 'Rocket battery', gunship: 'Helicopters', truck: 'Supply trucks', patriot: 'Patriot' };
export const tightName = type => TIGHT[type] || UNIT_TYPES[type].name.replace(/ gun team$/, ' gun');
export const byType = squads => [...squads].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
const SAY = { battery: 'howitzer battery', gunship: 'attack helicopters', patriot: 'Patriot battery' };
export function typesText(types) { const n = new Map(); for (const t of [...types].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))) n.set(t, (n.get(t) || 0) + 1); return cap([...n].map(([t, k]) => `${k > 1 ? `${k} ` : ''}${SAY[t] || unitName(t).toLowerCase()}`).join(', ')); }
export const mixText = squads => typesText(squads.map(q => q.type));
// Who can deal with what. An IFV hurts everything on wheels, but its gun does not get through a tank.
// In a row that also tells what it still carries.
const LOADED = { truck: 'Trucks', rockets: 'Rockets' };
const TANK_STOPPERS = new Set(['at', 'rpg', 'tank']);
export const STOPS = [
  { key: 'infantry', name: 'Infantry', can: d => !d.offMap && d.role !== 'at' && !d.drone && !d.stores, how: 'Rifles, machine guns and everything with a gun.', without: 'Guns, trucks and helicopters alone hold no ground, and whoever walks in takes them.' },
  { key: 'tanks', name: 'Tanks', can: (d, type) => TANK_STOPPERS.has(type), how: 'Missile teams and tanks.', without: 'Everybody can only hide from a tank. Add a missile team or a tank of your own.' },
  { key: 'air', name: 'Aircraft', can: d => !!d.airDefence, how: 'Air defence tanks bring down jets, drones and helicopters.', without: 'Machine guns can chase off a helicopter, but nothing here stops a jet. Add an air defence vehicle.' },
];
export const stopsTanks = g => g.squads.filter(q => TANK_STOPPERS.has(q.type)).length;
// What a task force is made of, as kind and amount: one symbol for every type, with a number from two up. What most points went into comes first.
// late: on their way, faint and with a plus. free: hollow places behind it. With more types than places the last one says how many squads are left out.
const tally = squads => { const n = new Map(), worth = ([t, k]) => k * UNIT_TYPES[t].cost; for (const q of squads) n.set(q.type, (n.get(q.type) || 0) + 1); return [...n].sort((a, b) => worth(b) - worth(a) || ORDER.indexOf(a[0]) - ORDER.indexOf(b[0])); };
export function fillMix(el, squads, { late = [], free = 0, places = MAX_GROUP_SQUADS } = {}) {
  const have = tally(squads), come = tally(late), key = `${have.join()}|${come.join()}|${free}|${places}`; if (el.mixKey === key) return; el.mixKey = key;
  const all = [...have.map(([t, n]) => ({ t, n, text: n > 1 ? n : '' })), ...come.map(([t, n]) => ({ t, n, text: have.length ? `+${n}` : n > 1 ? n : '', late: true }))], fit = all.length > places ? places - 1 : all.length, rest = all.slice(fit).reduce((n, k) => n + k.n, 0);
  el.replaceChildren(...all.slice(0, fit).map(k => h(k.late ? 'span.mix.is-late' : 'span.mix', null, h('span', { html: unitIcon(k.t) }), k.text && h('b', { text: k.text }))), ...(rest ? [h('span.mix-rest', { text: `\u2026${rest}` })] : []), ...Array.from({ length: free }, () => h('i.gap')));
}
// The colour it has on the map.
export const makeChip = () => h('span.force', { 'aria-hidden': 'true' });
export const setChip = (el, g) => setStyle(el, 'background', groupColor(g));

// ---------- experience ----------
const TEACHES = 'Every battle teaches them, a win and every enemy they hit a little more. Training helps up to veteran, elite only comes from battle.', WORTH = 'Experienced men are harder to pin, shoot better and report what is really there.';
export class Experience {
  constructor() {
    this.xp = 0; this.pips = h('span.xp', null, h('b'), h('b'), h('b'), h('b')); this.bar = h('i');
    this.el = tip(h('span.xp-box', null, this.pips, h('span.xp-bar', null, this.bar)), () => { const { share, next } = xpNext(this.xp); return { title: next ? `${xpWord(this.xp)}, ${pct(share)} of the way to ${next.toLowerCase()}` : xpWord(this.xp), text: `${this.busy ? 'In training now. ' : ''}${TEACHES}`, note: WORTH }; });
  }
  set(sq, busy = false) { this.xp = squadXp(sq); this.busy = busy; setAttr(this.pips, 'data-n', xpPips(this.xp)); setStyle(this.bar, 'width', pct(Math.round(xpNext(this.xp).share * 40) / 40)); setClass(this.el, 'is-drill', busy); }
}

// ---------- kits ----------
const KIT_KEYS = Object.keys(KITS);
const fitsKit = (type, key) => fights({ type }) && (KITS[key].for === 'any' || KITS[key].for === UNIT_TYPES[type].kind);
// Every kit has a column of its own, the same in every row and in the head of the card, so whatever stands above a square buys that for all of them.
const COLUMN = { reactive: 1, plates: 2, optics: 3, radios: 4, grenades: 5 };
// Small squares: filled has it, outlined can be bought now, dim is not possible now. For one squad, or for all of them in the head of a card.
export class KitRow {
  constructor(ctx, whole = false) {
    this.ctx = ctx; this.group = null; this.squad = null;
    this.items = KIT_KEYS.map(key => {
      const item = { key, state: null, why: null }; item.el = tip(onPress(h('button.kit-sq', { html: icon(key) }), () => this.buy(item), () => ctx.say(full(item.why))), () => this.tip(item)); setStyle(item.el, 'grid-column', String(COLUMN[key])); return item;
    });
    this.el = h(whole ? 'span.kit-row.is-all' : 'span.kit-row', { role: 'group', 'aria-label': whole ? 'Kits for every squad' : 'Kits' }, ...this.items.map(i => i.el));
  }
  buy({ key, state }) {
    if (state === 'has') { this.ctx.say(`${this.squad ? this.squad.name : 'Every squad that can use it'} has ${KITS[key].name.toLowerCase()} already.`); return; }
    this.ctx.actions.worldCommand({ type: 'kit', ...(this.squad ? { squadId: this.squad.id } : { groupId: this.group.id }), kit: key });
  }
  tip({ key, state, why, cost, squads }) {
    const k = KITS[key], price = this.squad ? `${k.cost} points.` : `${cost} points for ${plural(squads, 'squad')}.`;
    return { title: k.name, text: k.desc, note: state === 'has' ? (this.squad ? 'Fitted.' : 'Every squad that can use it has it.') : why ? `${price} ${full(why)}` : `${price} Click to buy.`, tone: why ? 'warn' : '' };
  }
  // squad null: the whole task force.
  set(world, group, squad = null) {
    this.group = group; this.squad = squad;
    for (const i of this.items) {
      const fits = squad ? fitsKit(squad.type, i.key) : group.squads.some(q => fitsKit(q.type, i.key)); show(i.el, fits); if (!fits) continue;
      if (squad) { i.state = squad.kits.includes(i.key) ? 'has' : ''; i.why = i.state ? null : kitBlock(world, group, squad, i.key); }
      else {
        const c = world.kitCost(group.id, i.key), points = world.sides.blue.points; i.state = c.squads ? '' : 'has'; i.cost = c.cost; i.squads = c.squads;
        i.why = c.squads ? groupBlock(world, group) || (points < c.cost ? `Needs ${num(Math.ceil(c.cost - points))} more points` : null) : null;
      }
      setClass(i.el, 'has', i.state === 'has'); setEnabled(i.el, !i.why); setAttr(i.el, 'aria-label', `${KITS[i.key].name}${i.state === 'has' ? ', fitted' : i.why ? '' : `, ${squad ? KITS[i.key].cost : i.cost} points`}`);
    }
  }
}

// ---------- one squad on one line ----------
// Sign, number, name, men, experience and kits, each in a column of its own that is as wide in every row, see .roster-row and .place in style.css.
// "Castle 4" is number 4 in a list that belongs to Castle. Whoever came from elsewhere, or has a name from an old save, keeps it whole.
export const squadTag = (g, sq) => { const own = `${shortName(g)} `; return g && sq.name.startsWith(own) ? sq.name.slice(own.length) : sq.name; };
export class SquadLine {
  constructor(ctx) {
    this.icon = h('span.squad-icon'); this.tag = h('span.squad-tag'); this.type = h('span.roster-type'); this.men = h('span.men-count'); this.xp = new Experience(); this.kits = new KitRow(ctx); this.bar = h('i'); this.barBox = h('span.bar', null, this.bar);
    this.parts = [this.icon, this.tag, this.type, this.men, this.xp.el, this.barBox];
  }
  tip(note = '') {
    const { sq } = this, c = rosterCounts(sq); return { title: `${sq.name}, ${UNIT_TYPES[sq.type].name.toLowerCase()}`, text: `${xpWord(squadXp(sq))}. ${c.ok} of ${c.full} fit${c.wounded ? `, ${c.wounded} wounded` : ''}. ${plural(sq.battles, 'battle')}, ${plural(sq.kills, 'kill')}.${usesShells(sq) && this.world ? ` Shells for ${loads(this.world, sq)} of ${plural(maxLoads(this.world, sq), 'mission')}.` : sq.type === 'truck' ? ` ${pct(sq.stores ?? 1)} loaded.` : ''}`, note };
  }
  set(world, g, sq) {
    this.sq = sq; this.world = world; const c = rosterCounts(sq), s = squadStrength(sq), hurt = (c.wounded && c.missing ? `${c.ok} of ${c.full} fit` : c.wounded ? `${c.wounded} wounded` : c.missing ? `${c.missing} missing` : '') || (sq.vehicle && sq.vehicle.hp < 0.98 ? 'damaged' : '');
    setHtml(this.icon, unitIcon(sq.type)); setText(this.tag, squadTag(g, sq));
    // What is wrong with it takes the place of what it is, which the symbol says too.
    const stock = stockText(world, sq); setText(this.type, hurt || (stock ? `${LOADED[sq.type] || tightName(sq.type)} ${stock}` : tightName(sq.type))); setClass(this.type, 'warn', !!hurt || (usesShells(sq) && !loads(world, sq)));
    setText(this.men, `${c.ok}/${c.full}`); setClass(this.men, 'warn', c.ok < c.full);
    show(this.barBox, s < 0.98); setStyle(this.bar, 'width', pct(s)); setAttr(this.bar, 'data-tone', s > 0.65 ? 'good' : s > 0.35 ? 'warn' : 'bad');
    this.xp.set(sq, !!(g && g.training && g.training.squadIds.includes(sq.id))); this.kits.set(world, g, sq);
  }
}

// ---------- refill and training ----------
const COMPLETE = /^This task force is complete/;
// Everything the buttons say about it, worked out once per refresh. idle: there is nothing to do at all.
export function refillState(world, g) {
  const b = world.refillBill(g.id), idle = COMPLETE.test(b.block || ''), what = billText(b), coming = [b.coming.squads && plural(b.coming.squads, 'squad'), b.coming.men && plural(b.coming.men, 'man', 'men')].filter(Boolean);
  return { bill: b, idle, why: b.block, cost: b.cost, part: !b.block && world.sides.blue.points < b.cost ? partOf(world, g, b) : 0, tip: () => ({ title: 'Refill', text: idle ? 'Nothing is missing here.' : `New men, care for the wounded, spare parts and lost squads in one order. They come to the task force by themselves, wherever it is${b.siteId ? `, by way of ${placeName(world, b.siteId)}` : ''}.`,
    note: b.block && !idle ? `${what ? `${cap(what)} for ${plural(b.cost, 'point')}. ` : ''}${full(b.block)}` : idle ? '' : `${cap(what)}, for ${plural(b.cost, 'point')}${b.hours >= 0.4 ? `, there in ${shortHours(b.hours)}` : ''}.${world.sides.blue.points < b.cost ? ' With less you get what you can pay for.' : ''}${coming.length ? ` On the way already: ${listText(coming)}.` : ''}`, tone: b.block && !idle ? 'warn' : '' }) };
}
const SCHOOLED = /^Only battle/;
export function trainState(world, g) {
  const b = world.trainBill(g.id), t = g.training, idle = SCHOOLED.test(b.block || '');
  return { bill: b, idle, busy: t, why: b.block, cost: b.cost, tip: () => ({ title: 'Train', text: 'Eight hours of drill, up to veteran. Elite only comes from battle. Marching or fighting ends it, but what they have learned stays.',
    note: t ? `${shortHours(t.left)} left. ${trainText(world.trainPlan(g.id))}` : b.block ? full(b.block) : `${plural(b.squads, 'squad')}, for ${plural(b.cost, 'point')}. ${trainText(world.trainPlan(g.id))}`, tone: b.block && !t && !idle ? 'warn' : '' }) };
}
// What a refill takes out of a purse that is too small for all of it: the same things in the same order as the world buys them.
function partOf(world, g, bill) {
  let left = world.sides.blue.points, spent = 0; const pay = cost => { if (cost <= left) { left -= cost; spent += cost; } }, jobs = g.squads.flatMap(q => world.repairs(q));
  for (const kind of ['treat', 'man', 'repair']) for (const j of jobs) if (j.job === kind) pay(j.cost);
  for (const s of bill.sites) for (const u of s.units) pay(world.recruitCost(s.siteId, u, 'blue'));
  return spent;
}
// A button with a price that can always say why it does nothing. When the points buy only a part, it says which part.
export class PriceButton {
  constructor(ctx, text, kind, state, cls = 'quiet') {
    this.now = null; this.name = h('span', { text }); this.cost = h('span.cost');
    this.el = tip(onPress(h(`button.${cls}.price`, null, this.name, this.cost), () => this.buy(ctx, kind), () => ctx.say(full(this.now.why || 'Nothing to do'))), () => (this.now ? this.now.tip() : '')); this.state = state;
  }
  buy(ctx, kind) { const r = ctx.actions.worldCommand({ type: kind, groupId: this.g.id }); if (r && r.ok && r.short) ctx.say(`Bought for ${num(r.spent)}. ${plural(r.short, 'point')} short for the rest.`); }
  set(world, g) {
    this.g = g; this.now = this.state(world, g); const { cost, part, busy, why } = this.now;
    setText(this.cost, !cost || busy ? '' : part ? `${num(part)} of ${num(cost)}` : num(cost)); setClass(this.cost, 'warn', !!part); setEnabled(this.el, !why); return this.now;
  }
}

// ---------- supplies ----------
const SOON = 12; // hours before a task force runs dry from where that is worth a warning
// One label, and the rest under the mouse: where it comes from, what stops it, what the lorries with them still carry and when it is gone.
export function supplyState(world, g) {
  const S = typeof world.supplyOf === 'function' ? world.supplyOf(g.id) : null, share = g.supply > 0.95 ? 'full' : pct(g.supply); if (!S) return { S, text: `Supply ${share}`, tone: g.supply < 0.5 ? 'warn' : '', shells: null, tip: () => 'Food, fuel and ammunition.' };
  const dry = S.hours !== null && S.hours < SOON, home = S.from && placeName(world, S.from), [stock, trucks] = S.stores || [0, 0], at = g.move ? null : g.territoryId;
  const way = S.state === 'cut' ? `Nothing gets through${S.cut ? `: the road is cut at ${placeName(world, S.cut)}` : ''}.` : S.state === 'thin' ? `Supplies come from ${home}, but the last bit of the road is not ours. They use more than they get.` : home === (at && placeName(world, at)) ? 'They stand where the supplies come in.' : `Comes by itself from ${home}, over our own roads.`;
  return {
    S, dry, text: `Supply ${share}${dry ? `, dry in ${shortHours(Math.max(0.1, S.hours))}` : ''}`, tone: dry || S.state === 'cut' ? (S.hours !== null && S.hours < 3 ? 'bad' : 'warn') : g.supply < 0.5 ? 'warn' : '',
    tip: () => ({ title: `Supply ${share}`, text: `${way}${S.convoy ? ` The next convoy is here in ${shortHours(S.convoy.left)}.` : ''}`, note: [S.hours !== null && `Without more they run dry in ${shortHours(Math.max(0.1, S.hours))}, and then men drop out.`, trucks > 0 && `Their supply trucks are ${pct(stock / trucks)} full.`].filter(Boolean).join(' '), tone: dry ? 'warn' : '' }),
    shells: S.shells[1] ? { text: `Shells ${S.shells[0]} of ${S.shells[1]}`, tone: !S.shells[0] ? 'bad' : S.shells[0] < S.shells[1] / 2 ? 'warn' : '', tip: () => ({ title: `Shells for ${plural(S.shells[0], 'mission')}`, text: 'Howitzers carry three each, helicopters two, rocket batteries one salvo. Convoys and supply trucks bring more.' }) } : null,
  };
}
// Lorries on their way to a task force, or null.
export const convoyFor = (world, id) => (world.convoys || []).find(c => c.groupId === id && c.side === 'blue') || null;
export const convoyText = (world, c) => ({ what: [c.supply > 0 && 'Supplies', c.shells > 0 && 'shells'].filter(Boolean).map((t, i) => (i ? t : cap(t))).join(' and ') || 'Supplies', when: c.at && !c.path.length ? 'waiting' : shortHours(c.left), where: c.at && !c.path.length ? `Waits at ${placeName(world, c.at)}: the road ahead is cut.` : `By road from ${placeName(world, c.from)}. Lost when the enemy stands on that road.` });
// What a battery or a lorry has left, for a narrow row. '' for everybody else.
export const stockText = (world, sq) => (usesShells(sq) ? `${loads(world, sq)}/${maxLoads(world, sq)}` : sq.type === 'truck' ? pct(sq.stores ?? 1) : '');

// ---------- on the way ----------
export const CARRIER = { air: 'Plane', sea: 'Ship', road: 'Trucks' };
export function transportText(world, t) {
  const men = t.men ? plural(t.men, 'man', 'men') : '', squads = t.squads.length ? plural(t.squads.length, 'squad') : '', what = [squads, men].filter(Boolean).join(', ') || (t.jobs && t.jobs.some(j => j.job === 'repair') ? 'spare parts' : 'a field hospital');
  return { what: cap(what), when: t.waiting ? 'waiting' : shortHours(t.left), where: t.waiting ? full(t.waiting) : t.at || t.from ? `By road, past ${placeName(world, t.at || t.from)}.` : `${CARRIER[t.by]} to ${placeName(world, t.siteId)}.` };
}
export const carrierIcon = t => icon(t.by);
// Task forces that have been paid for and have not landed. There is no group yet, only transports that carry its name.
export function groupsToCome(world) {
  const named = new Map(); for (const t of world.transportsFor('blue')) if (t.side === 'blue' && t.newGroup && !t.groupId && !world.groups.some(g => g.id === t.newGroup.id)) named.set(t.newGroup.id, [...(named.get(t.newGroup.id) || []), t]);
  return [...named].map(([id, list]) => ({ id, name: list[0].newGroup.name, color: list[0].newGroup.color, squads: list.flatMap(t => t.squads), g: null, t: list[0], note: `${CARRIER[list[0].by]} to ${placeName(world, list[0].siteId)}, ${shortHours(Math.max(...list.map(t => t.left)))}` }));
}
