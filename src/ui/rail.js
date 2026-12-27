// The squads of a battle as a narrow rail of tiles on the left edge. No words: the sign and the men say who, the border says how it goes, and the
// tooltip has the rest. Every task force has a small head in its colour, and saved groups are number tabs under the rail.
import { UNIT_TYPES } from '../data/units.js';
import { MAX_FIELDED, groupColor } from '../core/constants.js';
import { forcesIn, membersOf, keyOf, leaderOf, inAction, lostRide } from './hand.js';
import { h, setText, setClass, setAttr, setStyle, setHtml, show, onPress, KeyedList } from './dom.js';
import { icon, unitIcon } from './icons.js';
import { SIGNS, PLACE_SIGNS } from './signs.js';
import { shiftClicks } from './troops.js';
import { tip } from './tooltip.js';
import { plural, squadLine, squadTone, moraleWord, suppressionWord, ammoWord, soldierMark, cap, listText } from './format.js';

export const LOW_AMMO = 0.3;       // the share of ammunition from where a team is short
const TILE = 34, EASY = 24, SMALLEST = 18; // the height of a tile in pixels when there is room, when it is still easy to hit, and when there is no room
const HEADS = [18, 16], GAP = 2, BETWEEN = 5, BELOW = 32, FLAT = 30; // pixels, as in style.css: a head, and a head where every pixel counts, between tiles, between task forces, the groups under the rail, and a tile lower than this has a thinner row of men
const HURT = 5;                    // seconds a tile stays red after somebody was hit
const RUNS_DRY = q => !q.stores && q.ammo !== undefined && q.ammo <= LOW_AMMO;

// The only thing a border says: 'bad' broken or losing men now, 'warn' pinned or short of ammunition, 'gone' out of action, or nothing.
export function tileState(sq, hit = false) {
  if (!inAction(sq)) return 'gone';
  const tone = squadTone(sq); return hit || tone === 'bad' ? 'bad' : tone || RUNS_DRY(sq) ? 'warn' : '';
}
// 'fit', 'hurt', 'down', or 'off' for who left the field alive: out of the battle is not dead. The dead are not on the tile any more.
export function pipOf(s) { const k = soldierMark(s); return k === 'dead' || k === 'surrendered' ? null : k === 'gone' ? 'off' : k === 'down' ? 'down' : k === 'hurt' ? 'hurt' : 'fit'; }
const isLost = s => s.state === 'dead' || s.state === 'down' || s.state === 'surrendered';
export const menOf = (battle, sq) => (battle.soldiers.length ? sq.soldierIds.map(id => battle.soldier(id)).filter(Boolean) : []);
export const forceOf = (world, id) => (id && world && world.groups && world.groups.find(g => g.id === id)) || null;
export const shortForce = g => g.name.replace(/^Task Force /, '');

// One column, whatever comes. The height of a tile is settled when the battle begins, with everybody counted who is still to come, so that nothing
// moves when they do. Everybody keeps his tile, also when he is out: a click must not land on the next one because somebody fell. Only when more
// squads come than there is room for does one of the fallen leave the rail for each of them.
export function tileSize(squads, forces, height = window.innerHeight || 800, rem = remSize()) {
  const with_ = head => { const room = height - 2.9 * rem - 8 - BELOW - forces * (head + GAP) - Math.max(0, forces - 1) * BETWEEN, most = Math.max(1, Math.floor(room / (EASY + GAP))); return { most, head, tile: Math.max(SMALLEST, Math.min(TILE, Math.floor(room / Math.max(1, Math.min(squads, most))) - GAP)) }; };
  const [high, low] = HEADS.map(with_); return high.tile === low.tile && high.most >= Math.min(squads, low.most) ? high : low; // a head never costs a tile anything
}
const remSize = () => (typeof getComputedStyle === 'function' && parseFloat(getComputedStyle(document.documentElement).fontSize)) || 14;
const rosterOf = r => r.roster || r.squad || r;

export class Rail {
  constructor({ actions }) {
    this.actions = actions; this.state = null; this.unnumbered = 0; this.battle = null; this.left = new Set(); this.room = new Map(); this.count = this.heads = 0;
    this.forceBox = h('div.rail-forces'); this.adds = shiftClicks(this.forceBox); this.forces = new KeyedList(this.forceBox, f => this.makeForce(f), (row, f) => this.fillForce(row, f));
    this.teamBox = h('span.rail-tabs'); this.teams = new KeyedList(this.teamBox, t => this.makeTeam(t), (row, t) => this.fillTeam(row, t));
    this.store = tip(onPress(h('button.rail-tab.add', { html: icon('plus'), 'aria-label': 'Store the selection as a group', hidden: '' }), () => actions.storeTeam()), { title: 'New group', key: 'Ctrl 1 to 9', text: 'Keeps the selected squads under a number. Press that number to have them again, twice to go there.' });
    this.teamLine = h('div.rail-teams', { role: 'group', 'aria-label': 'Groups', hidden: '' }, this.teamBox, this.store);
    this.el = h('section.rail', { 'aria-label': 'Your squads' }, this.forceBox, this.teamLine);
  }
  // Every squad on it, for the selection and for tests.
  get tiles() { return [...this.forces.rows.values()].flatMap(f => [...f.list.rows.values()]); }

  // ---- the groups behind the numbers
  makeTeam({ n }) {
    const row = { n }; row.el = tip(onPress(h('button.rail-tab', { text: n }), e => this.actions.pickTeam(n, !!e.shiftKey)), () => ({ title: `Group ${n}${row.name ? `: ${row.name}` : ''}`, key: String(n), text: `${plural(row.size, 'squad')}. Twice quickly goes there. Ctrl ${n} stores what you have selected here instead.`, note: 'Right click to forget it.' }));
    row.el.addEventListener('contextmenu', e => { e.preventDefault(); this.actions.dropTeam(n); if (this.state) this.slow(this.state); }); return row;
  }
  fillTeam(row, { team, members }) {
    const g = team.force !== undefined ? this.force(team.force) : null; row.name = g ? shortForce(g) : ''; row.size = members.length; row.ids = members.map(s => s.id);
    setAttr(row.el, 'aria-label', `Group ${row.n}, ${plural(row.size, 'squad')}`);
  }
  // ---- a task force: its head and its tiles
  makeForce() {
    const row = { force: null, fit: [], key: h('b'), name: h('span.rail-name') };
    row.pick = tip(onPress(h('button.rail-pick', null, row.key, row.name), e => { if (row.fit.length) this.actions.selectSquads(row.fit, this.adds(e)); }), () => ({ title: row.full, key: row.hot, text: `${row.fit.length} of ${row.force.whole.length} in action. Click to select all of them.${row.lost ? ` Lost: ${row.lost}.` : ''}${row.more ? ` ${cap(row.more)}.` : ''}`, note: 'Shift click adds them to the selection.' }));
    row.lead = tip(onPress(h('button.rail-lead', { role: 'switch' }), () => this.actions.delegate(leaderOf(this.state.battle, row.force.whole) !== 'him', row.force.id)), () => ({ title: row.his ? 'Your lieutenant leads these' : 'You lead these', text: row.his ? `Click to lead them yourself. An order to one of them does the same.${this.state.battle.sides.blue.delegated ? '' : ' He leaves the guns to you.'}` : 'Click to let your lieutenant lead this task force, while you keep the other and the guns.' }));
    row.tiles = h('ul.rail-tiles'); row.list = new KeyedList(row.tiles, sq => this.make(sq), (t, sq) => this.fill(t, sq));
    row.late = h('div.rail-late', { 'aria-hidden': 'true' }); row.el = h('div.rail-force', null, h('div.rail-head', null, row.pick, row.lead), row.tiles, row.late); return row;
  }
  fillForce(row, force) {
    const g = this.force(force.id), fit = force.whole.filter(inAction), battle = this.state.battle, teams = this.state.view.teams || {};
    row.force = force; row.fit = fit.map(s => s.id); row.full = g ? g.name : this.several ? 'Other squads' : 'Your squads'; row.lost = listText(force.whole.filter(s => !inAction(s)).map(s => s.name)); row.more = this.more;
    row.hot = Object.keys(teams).find(n => teams[n].force === force.id) || ''; setText(row.key, row.hot); setText(row.name, this.several ? (g ? shortForce(g) : 'Others') : 'All'); setClass(row.el, 'is-lone', !this.several);
    setStyle(row.el, '--force', g ? groupColor(g) : '#5d6552'); setAttr(row.pick, 'aria-label', `${row.full}, ${row.fit.length} of ${force.whole.length} in action. Select all`);
    row.his = leaderOf(battle, force.whole) === 'him'; setHtml(row.lead, SIGNS[row.his ? 'him' : 'you']); setClass(row.lead, 'is-his', row.his); setAttr(row.lead, 'aria-checked', row.his ? 'true' : 'false'); setAttr(row.lead, 'aria-label', `Lieutenant leads ${row.full}`); show(row.lead, this.several); setClass(row.lead, 'is-void', !fit.length); // nobody left to lead, and the head keeps its shape
    row.list.sync(force.squads.filter(s => !this.left.has(s.id)), s => s.id); // everybody keeps his place, also when he is out: the hand knows where to go
    // Whoever is still to come has an empty place here already, or the task forces below would move down when he does.
    const late = force.late.map(r => r.type), key = late.join(); if (row.lateKey !== key) { row.lateKey = key; row.late.replaceChildren(...late.map(t => h('span.tile-late', { html: unitIcon(t) }))); } show(row.late, late.length > 0);
  }
  // ---- a squad
  make(sq) {
    const row = { sq, men: [], id: sq.id, lost: null, hitAt: -99 };
    row.num = h('span.tile-key'); row.sign = h('span.tile-sign'); row.pips = h('span.tile-men', { 'aria-hidden': 'true' });
    row.btn = h('button.tile', { 'aria-pressed': 'false' }, row.num, row.sign, h('span.tile-hid', { html: PLACE_SIGNS.hides }), row.pips);
    onPress(row.btn, e => this.actions.select(row.id, this.adds(e))); row.btn.addEventListener('dblclick', () => this.actions.focusSquad(row.id));
    tip(row.btn, () => {
      const s = row.sq, line = squadLine(s), g = this.force(s.groupId);
      return {
        title: `${s.name}, ${UNIT_TYPES[s.type].name.toLowerCase()}`, key: row.key,
        text: s.active === false ? `${line.text}.` : `${row.gone ? `${row.gone}. ` : ''}${line.text}. ${cap(moraleWord(s.morale))}, ${suppressionWord(s.suppression)}, ${ammoWord(s.ammo)}.`,
        note: `${g && this.several ? `${g.name}. ` : ''}Double click to go there. Shift click to select more.`,
      };
    });
    row.el = h('li', null, row.btn); return row;
  }
  fill(row, sq) {
    const { battle, view } = this.state, line = squadLine(sq), men = menOf(battle, sq), marks = men.map(pipOf).filter(Boolean), fit = marks.filter(m => m !== 'down' && m !== 'off').length, lost = men.filter(isLost).length; row.sq = sq;
    // A squad keeps its number for the whole battle. The key of a lost team stays dead until a newcomer takes it, and a stored group goes first.
    row.key = keyOf(view.teams, inAction(sq) ? sq.number ?? ++this.unnumbered : 0); setText(row.num, this.several ? (/(\d+)$/.exec(sq.name) || [''])[0] : row.key); // with several task forces the number on the map, the tooltip has the key
    row.gone = lostRide(battle, sq); setHtml(row.sign, unitIcon(sq.type, !!row.gone));
    if (row.lost !== null && lost > row.lost) row.hitAt = battle.time; row.lost = lost; // killed or down. Whoever walks off the field is no loss
    const hit = battle.time - row.hitAt < HURT && battle.time >= row.hitAt; setAttr(row.btn, 'data-state', tileState(sq, hit) || null); setClass(row.btn, 'is-hit', hit); setClass(row.btn, 'is-waiting', !!sq.waiting && inAction(sq));
    while (row.men.length < marks.length) { const m = h('i'); row.men.push(m); row.pips.append(m); }
    row.men.forEach((m, i) => { show(m, i < marks.length); if (i < marks.length) setAttr(m, 'data-s', marks[i]); });
    setAttr(row.btn, 'aria-label', `${sq.name}, ${fit} of ${men.length} fit. ${row.gone && inAction(sq) ? `${row.gone}. ` : ''}${line.text}`);
  }
  force(id) { return forceOf(this.state.world, id); }
  // Every task force has the places it had when the battle began. Whoever comes on top of that goes last, under a second head of his own task force that does the same as the first,
  // or everybody below it would move down under the mouse. The last one has nobody below it and simply grows.
  parts(forces, later) {
    const whose = r => r.groupId ?? null, out = forces.map(f => ({ ...f, whole: f.squads, key: String(f.id), late: later.filter(r => whose(r) === f.id) })), extra = [];
    out.forEach((f, i) => {
      const n = f.squads.length, all = n + f.late.length, had = this.room.get(f.id); if (had === undefined || all <= had) { if (had === undefined) this.room.set(f.id, all); return; }
      if (i === out.length - 1 && !extra.length) { this.room.set(f.id, all); return; }
      extra.push({ id: f.id, whole: f.whole, key: `${f.id}+`, squads: f.squads.slice(had), late: f.late.slice(Math.max(0, had - n)) }); f.squads = f.squads.slice(0, had); f.late = f.late.slice(0, Math.max(0, had - n));
    });
    return [...out, ...extra];
  }
  // Every frame: the selection, and who fires.
  fast(state) {
    this.state = state; const on = state.view.selected, { battle } = state;
    for (const f of this.forces.rows.values()) {
      const all = f.fit.length > 0 && f.fit.every(id => on.has(id)); setClass(f.pick, 'is-selected', all); setAttr(f.pick, 'aria-pressed', all ? 'true' : 'false');
      for (const row of f.list.rows.values()) { const mine = on.has(row.id); setClass(row.btn, 'is-selected', mine); setAttr(row.btn, 'aria-pressed', mine ? 'true' : 'false'); setClass(row.btn, 'is-firing', firing(battle, row.sq)); setClass(row.btn, 'is-hid', !!state.view.hid && state.view.hid.has(row.id)); }
    }
    for (const row of this.teams.rows.values()) { const all = row.ids.length > 0 && row.ids.length === on.size && row.ids.every(id => on.has(id)); setClass(row.el, 'is-on', all); setAttr(row.el, 'aria-pressed', all ? 'true' : 'false'); }
    show(this.store, on.size > 0); show(this.teamLine, on.size > 0 || this.teams.rows.size > 0);
  }
  slow(state) {
    this.state = state; this.unnumbered = 0; const { battle, view } = state, all = battle.squadsOf('blue'), forces = forcesIn(battle), room = battle.maxFielded || MAX_FIELDED, later = (battle.sides.blue.reserves || []).map(rosterOf), more = later.length;
    this.several = forces.length > 1; this.more = more ? `${more} more ${all.filter(inAction).length >= room ? 'when there is room' : 'on the way in'}` : '';
    if (battle !== this.battle) { this.battle = battle; this.left = new Set(); this.room.clear(); this.count = this.heads = 0; }
    const parts = this.parts(forces, later); this.count = Math.max(this.count, all.length + more); this.heads = Math.max(this.heads, parts.length, new Set([...all, ...later].map(s => s.groupId ?? null)).size);
    const { most, tile, head } = tileSize(this.count, this.heads); setStyle(this.el, '--tile', `${tile}px`); setStyle(this.el, '--head', `${head}px`); setClass(this.el, 'is-flat', tile < FLAT);
    if (this.count > most) for (const f of parts) f.late = [];
    for (const s of all) if (all.length - this.left.size > most && !inAction(s)) this.left.add(s.id);
    this.forces.sync(parts, f => f.key);
    // The key of a task force is on its head already.
    const heads = new Set(forces.map(f => f.id)), teams = Object.entries(view.teams || {}).map(([k, team]) => ({ n: Number(k), team, members: membersOf(battle, team) })).filter(t => t.members.length && !(t.team.force !== undefined && heads.has(t.team.force))); this.teams.sync(teams, t => t.n);
    this.fast(state);
  }
}
// Is anybody of this squad shooting right now?
function firing(battle, sq) {
  if (sq.active === false) return false; const t = battle.time;
  if (sq.vehicleId !== null && sq.vehicleId !== undefined && battle.vehicle) { const v = battle.vehicle(sq.vehicleId); if (v && v.firingUntil > t) return true; }
  return battle.soldiers.length > 0 && sq.soldierIds.some(id => { const s = battle.soldier(id); return !!s && s.firingUntil > t; });
}
