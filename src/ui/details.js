// The squad you have selected, as cards at the bottom of the screen: every man with his weapon, his state and what he has left, or the vehicle from
// above with its armour, its guns and its crew. Pictures and bars. The words are in the tooltips, and one word stands on a card only when something is wrong.
import { UNIT_TYPES } from '../data/units.js';
import { WEAPONS } from '../data/weapons.js';
import { weaponValue } from '../tactical/combat.js';
import { menOf } from './rail.js';
import { h, setText, setClass, setAttr, setStyle, setHtml, show, KeyedList } from './dom.js';
import { icon } from './icons.js';
import { armIcon, figure, LOADS, GAUGES } from './arms.js';
import { drawHull, armourText } from './hull.js';
import { tip } from './tooltip.js';
import { cap, soldierMark, soldierState, manWord, weaponName, rankName, moraleWord, moraleTone, suppressionWord, coverWord, xpWord, plural } from './format.js';

const step = v => `${Math.round(Math.max(0, Math.min(1, v)) * 20) * 5}%`; // 5 % steps, so a bar is written when it says something new
const leftOf = w => (w ? w.mag + w.ammo : 0), shareOf = w => Math.min(1, leftOf(w) / WEAPONS[w.key].ammo), FEW = 40, HEAVY = 4; // up to here rounds are counted, more of them are a bar. And from this value a weapon is no ordinary rifle, see combat.js
const UP = new Set(['ok', 'pinned', 'panicked', 'broken']);
const ammoTone = v => (v > 0.35 ? null : v > 0.12 ? 'warn' : 'bad');
// How well he is covered: what the battle keeps for whoever stands still, and for a man on the move the ground he is on, against fire from ahead.
export const coverOf = (b, s) => (s.moving && b.map && b.map.cover ? b.map.cover(s.x, s.y, s.x + Math.cos(s.facing) * 40, s.y + Math.sin(s.facing) * 40) : s.cover || 0);
export const onWheels = (b, sq) => (sq.vehicleId !== null && sq.vehicleId !== undefined && !sq.dismounted ? b.vehicle(sq.vehicleId) : null);
// The weapon this squad is there for: a heavy one that somebody can still use, or else what most of them carry.
export function mainArm(b, sq, men = menOf(b, sq)) {
  const v = onWheels(b, sq); if (v) return (v.weapons[0] && v.weapons[0].key) || null;
  const n = {}; let best = null; for (const s of men) if (UP.has(s.state) && s.weapon && !s.crew) { const k = s.weapon.key; n[k] = (n[k] || 0) + 1; }
  const worth = k => (weaponValue(k) >= HEAVY ? 100 * weaponValue(k) : 0) + n[k]; for (const k in n) if (!best || worth(k) > worth(best)) best = k; return best;
}
const load = (kind, say) => { const n = h('b'), el = tip(h('span.load', { 'data-k': kind }, h('span', { html: LOADS[kind] }), n), say); return { el, set(v, has) { show(el, has); if (!has) return; setText(n, v); setClass(el, 'is-out', v <= 0); } }; };

// ---------- how it goes with all of them: nerve, fire, cover, range ----------
export class Gauges {
  constructor() {
    this.said = {}; this.bars = {}; const bar = (key, title) => { const i = h('i'); this.bars[key] = i; return tip(h('span.gauge', { 'data-k': key }, h('span', { html: GAUGES[key] }), h('span.bar', null, i)), () => ({ title, text: this.said[key] })); };
    this.reach = h('b.num'); this.cover = bar('cover', 'Cover');
    this.range = tip(h('span.gauge', { 'data-k': 'range' }, h('span', { html: GAUGES.range }), this.reach), () => ({ title: 'Range', text: this.said.range }));
    this.el = h('div.gauges', null, bar('nerve', 'Nerve'), bar('fire', 'Under fire'), this.cover, this.range);
  }
  slow(b, sq, men) {
    const set = (k, v, tone, say) => { setStyle(this.bars[k], 'width', step(v)); setAttr(this.bars[k], 'data-tone', tone); this.said[k] = say; }, up = men.filter(s => UP.has(s.state) && !s.crew), fire = sq.suppression / 100, key = mainArm(b, sq, men), W = key && WEAPONS[key];
    set('nerve', sq.morale / 100, moraleTone(sq.morale), `${cap(moraleWord(sq.morale))}.`); set('fire', fire, fire > 0.65 ? 'bad' : 'warn', `${cap(suppressionWord(sq.suppression))}.`);
    setAttr(this.cover, 'data-off', up.length ? null : ''); if (up.length) { const c = up.reduce((n, s) => n + coverOf(b, s), 0) / up.length; set('cover', c, null, `${cap(coverWord(c))}, against fire from where they expect it.`); } else { set('cover', 0, null, 'A vehicle has its armour.'); }
    setText(this.reach, W ? `${W.range} m` : ''); setAttr(this.range, 'data-off', W ? null : ''); this.said.range = W ? `${W.name}: ${W.range} m${W.minRange >= 20 ? `, but nothing nearer than ${W.minRange} m` : ''}.` : 'Unarmed.';
  }
}

// ---------- one man ----------
class Man {
  constructor() {
    this.s = null; this.nerve = h('i'); this.fig = h('span.card-fig'); this.arm = h('span.card-arm'); this.name = h('span.man-name'); this.rounds = h('i'); this.word = h('span.card-word'); this.ammo = h('span.bar', null, this.rounds); this.count = h('b.card-count.num'); this.shell = h('span.card-shell', { html: LOADS.rocket, hidden: '' });
    this.frag = load('frag', 'Frag grenades.'); this.smoke = load('smoke', 'Smoke: grenades, or rounds for the mortar.'); this.charge = load('charge', 'A demolition charge, for a new door.');
    this.el = tip(h('li.card', null, h('span.card-nerve', null, this.nerve), h('span.card-top', null, this.fig, this.arm), this.name, h('span.card-rounds', null, this.ammo, this.shell, this.count), h('span.card-foot', null, this.frag.el, this.smoke.el, this.charge.el, this.word)), () => this.say());
  }
  say() {
    const s = this.s, w = s.weapon, up = UP.has(s.state); if (!up) return { title: `${rankName(s.rank)} ${s.name}`, text: `${soldierState(s)}.` };
    const left = leftOf(w); return { title: `${rankName(s.rank)} ${s.name}, ${xpWord(s.xp).toLowerCase()}`, text: this.aboard ? `Crew. ${cap(moraleWord(s.morale))}.` : `${weaponName(w.key)}, ${left ? `${plural(left, 'round')}${w.reload > 0 ? ', reloading' : ''}` : 'empty'}. ${cap(moraleWord(s.morale))}, ${suppressionWord(s.suppression)}.`, note: `${this.lead ? 'Leads the squad. ' : ''}${s.health < 60 ? 'Hit, but still in it.' : ''}`.trim() };
  }
  set(s, sq, aboard) { // aboard: he sits in a vehicle. Whoever fell in one that is lost is still marked as crew, but his card is one of the men's now
    this.s = s; this.lead = sq.leaderId === s.id; this.aboard = aboard = aboard && !!s.crew; const mark = soldierMark(s), up = UP.has(s.state), w = s.weapon, own = !aboard && !!w && !!WEAPONS[w.key], W = own && WEAPONS[w.key], few = own && W.ammo <= FEW, share = own ? shareOf(w) : 0;
    setAttr(this.el, 'data-s', mark); setClass(this.el, 'is-out', !up); setClass(this.el, 'is-lead', this.lead && up); setClass(this.el, 'is-crew', aboard); setHtml(this.fig, figure(s, aboard)); if (own) setHtml(this.arm, armIcon(w.key)); show(this.arm, own); setClass(this.arm, 'is-heavy', own && weaponValue(w.key) >= HEAVY); show(this.shell, own && up && (W.kind === 'rocket' || W.kind === 'missile'));
    setText(this.name, aboard ? s.name.replace(/^(\S)\S* /, '$1. ') : s.name); setStyle(this.nerve, 'height', up ? step(s.morale / 100) : '0%'); setAttr(this.nerve, 'data-tone', moraleTone(s.morale));
    show(this.ammo.parentNode, own); if (own) { setStyle(this.rounds, 'width', up ? step(share) : '0%'); setAttr(this.rounds, 'data-tone', ammoTone(share)); setText(this.count, few && up ? leftOf(w) : ''); setClass(this.ammo, 'is-loading', w.reload > 0); }
    this.frag.set(s.frags || 0, own && up && !!(sq.def.frag || s.frags)); this.smoke.set((s.shells ? leftOf(s.shells) : 0) + (s.smokes || 0), own && up && !!(sq.def.smoke || s.smokes)); this.charge.set(s.charges || 0, own && up && !!s.charges);
    setText(this.word, manWord(s) || (own && !leftOf(w) ? 'Empty' : ''));
  }
  fast(t) { setClass(this.el, 'is-firing', !this.aboard && this.s.firingUntil > t); }
}

// ---------- a vehicle ----------
class Hull {
  constructor() {
    this.cv = h('canvas.hull-pic', { 'aria-hidden': 'true' }); this.drawn = ''; this.hp = h('i'); this.word = h('span.hull-word');
    this.pic = tip(h('div.hull', null, this.cv, this.word, h('span.bar', null, this.hp)), () => ({ title: UNIT_TYPES[this.v.type].name, text: `${this.state()} ${armourText(this.v.type)}`, tone: 'warn' }));
    this.guns = [0, 1].map(i => { const row = { arm: h('span.card-arm'), bar: h('i'), n: h('b.card-count.num') }; row.track = h('span.bar', null, row.bar); row.el = tip(h('div.hull-gun', null, row.arm, row.track, row.n), () => { const w = this.v.weapons[i]; return { title: weaponName(w.key), text: `${leftOf(w) ? `${plural(leftOf(w), 'round')} left` : 'Empty'}${w.reload > 0 ? ', reloading' : ''}. Reaches ${WEAPONS[w.key].range} m.` }; }); return row; });
    this.smoke = load('smoke', 'Smoke launchers. The crew fires them when it is hit.'); this.plate = load('plate', () => (this.v.reactive ? 'Reactive armour. It stops the next rocket or missile.' : 'Its reactive armour is used up.'));
    this.crates = tip(h('div.crates', null, ...Array.from({ length: 6 }, () => h('span', { html: LOADS.crate }))), () => ({ title: 'Supplies', text: `Enough for ${plural(this.sq.stores.left, 'more team')}. Teams within 20 metres that are not under fire fill up.` }));
    this.store = h('div.hull-guns', null, ...this.guns.map(g => g.el), this.crates, h('div.hull-loads', null, this.smoke.el, this.plate.el)); this.el = h('div.hull-box', null, this.pic, this.store);
  }
  state() { const v = this.v, hull = `Hull ${Math.round(100 * v.hp / v.maxHp)}%.`; return v.state === 'destroyed' ? 'Destroyed.' : v.state === 'abandoned' ? 'Left by its crew.' : v.state === 'immobile' ? `${hull} It cannot move: ${UNIT_TYPES[v.type].vehicle.tracked ? 'a track' : 'a wheel'} is gone.` : hull; }
  set(v, sq) {
    this.v = v; this.sq = sq; const share = v.maxHp ? v.hp / v.maxHp : 0, off = v.state === 'destroyed' || v.state === 'abandoned', D = UNIT_TYPES[v.type].vehicle; setStyle(this.hp, 'width', step(off ? 0 : share)); setAttr(this.hp, 'data-tone', share > 0.6 ? 'good' : share > 0.3 ? 'warn' : 'bad');
    setText(this.word, v.state === 'immobile' ? (D.tracked ? 'Track lost' : 'Wheel lost') : v.state === 'destroyed' ? 'Destroyed' : v.state === 'abandoned' ? 'Left' : '');
    this.guns.forEach((g, i) => { const w = v.weapons[i]; show(g.el, !!w); if (!w) return; const part = shareOf(w); setHtml(g.arm, armIcon(w.key)); setStyle(g.bar, 'width', step(part)); setAttr(g.bar, 'data-tone', ammoTone(part)); setText(g.n, leftOf(w)); setClass(g.track, 'is-loading', w.reload > 0); });
    this.smoke.set(v.smokes || 0, D.armor.side > 15); this.plate.set(v.reactive ? 1 : 0, !!(sq.roster && (sq.roster.kits || []).includes('reactive')));
    show(this.crates, !!sq.stores); if (sq.stores) [...this.crates.childNodes].forEach((c, i) => setClass(c, 'is-out', i >= sq.stores.left)); this.draw();
  }
  draw() { // only for another vehicle, another state or another window
    const v = this.v, key = `${v.type}${v.side}${v.state}${window.innerWidth}x${window.innerHeight}`; if (key === this.drawn) return; const r = this.cv.getBoundingClientRect(); if (!r.width) return; this.drawn = key; drawHull(this.cv, r.width, r.height, window.devicePixelRatio || 1, v.side, v.type, v.state);
  }
  fast(t) { setClass(this.pic, 'is-firing', this.v.firingUntil > t); }
}

// ---------- the drone of a drone team ----------
class Eye {
  constructor() { this.n = h('b.num'); this.word = h('span.card-word'); this.el = tip(h('div.card.eye', null, h('span.eye-pic', { html: icon('recon') }), this.n, this.word), () => ({ title: 'Recon drone', text: this.say })); }
  set(b, sq) {
    const { left, readyAt } = sq.kit, wait = readyAt - b.time, up = b.drones.some(d => d.squadId === sq.id); setText(this.n, left); setClass(this.el, 'is-firing', up); setClass(this.el, 'is-out', left <= 0);
    setText(this.word, up ? 'In the air' : left <= 0 ? 'Lost' : wait > 0 && b.phase === 'live' ? `${Math.ceil(wait / 5) * 5} s` : ''); this.say = `${up ? 'It is in the air.' : left <= 0 ? 'None left.' : wait > 0 ? 'The next one is being made ready.' : 'Ready. It goes up when they stand still.'}${left > 0 ? ` ${plural(left, 'drone')} left.` : ''}`;
  }
}

export class Details {
  constructor() {
    this.hull = new Hull(); this.eye = new Eye(); this.list = h('ul.cards', { 'aria-label': 'Men' }); this.men = new KeyedList(this.list, () => new Man(), (m, s) => m.set(s, this.sq, !!this.v)); this.el = h('div.sel-body', null, this.hull.el, this.list, this.eye.el);
  }
  slow(b, sq, men) {
    this.sq = sq; const v = this.v = onWheels(b, sq); setClass(this.list, 'is-crew', !!v); show(this.hull.el, !!v); if (v) this.hull.set(v, sq); this.men.sync(men, s => s.id); const flies = !!(sq.def.drone && sq.kit); show(this.eye.el, flies); if (flies) this.eye.set(b, sq);
  }
  fast(b) { for (const m of this.men.rows.values()) m.fast(b.time); if (this.v) this.hull.fast(b.time); }
}
