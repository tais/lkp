// After a battle: the result in numbers, the squads as tiles with the names behind them, the moments that mattered, and the replay controls.
// This is the one place where the interface may show what was really there.
import { h, setText, setClass, setAttr, setStyle, setHtml, setEnabled, show, onPress } from './dom.js';
import { icon, unitIcon } from './icons.js';
import { UNIT_TYPES } from '../data/units.js';
import { groupColor } from '../core/constants.js';
import { forceOf } from './rail.js';
import { tip } from './tooltip.js';
import { KEYS } from './keys.js';
import { isControl } from './input.js';
import { shortName } from './troops.js';
import { mmss, resultText, losses, lossText, squadReport, plural, cap, rankName, listText, billText, shortHours } from './format.js';

const SPEEDS = [1, 2, 4, 8];
const MAX_SQUADS = 3; // so many are named in one line, more are counted
const FATE = { ok: '', down: 'Wounded', dead: 'Killed', surrendered: 'Captured' };
const MOMENT = { ghost: 'Never there', wrong: 'Wrong report', stale: 'Old report', missed: 'Not seen', contact: 'First report', loss: 'Loss', turning: 'Turning point' };

const ABOUT_REPORT = new Set(['ghost', 'wrong', 'stale']);

export class Debrief {
  constructor({ actions, state }) {
    this.actions = actions; this.state = state; this.data = null; this.local = null; this.onClose = null;
    this.title = h('h1'); this.why = h('p.why'); this.stats = h('dl.facts'); this.squadHead = h('h2', { text: 'Your squads' }); this.squads = h('ul.after-squads', { 'aria-label': 'Your squads' }); this.squadNote = h('p.fine'); this.men = h('div.after-men', { hidden: '' }); this.legend = h('p.legend', { 'aria-hidden': 'true' }); this.moments = h('ol.moments'); this.momentHead = h('h2', { text: 'Moments that mattered' });
    this.changeHead = h('h2', { text: 'What it changed' }); this.changes = h('ul.changes'); this.costText = h('p.fine');
    this.replace = tip(onPress(h('button.quiet', { text: 'Refill' }), () => this.replaceLosses(), () => actions.worldCommand && this.data && this.replaceLosses()), 'New men, care for the wounded, spare parts and lost squads. They come to the task force by themselves.');
    this.cost = h('div.row.replace-row', null, this.replace, this.costText);
    this.done = tip(onPress(h('button.primary', { text: 'Continue' }), () => this.close()), { title: 'Continue', key: 'Esc', text: 'Back to the map.' });
    // After a single mission there is no map to go back to: once more, the choices, or the title.
    const way = (how, text, kind, help) => tip(onPress(h(`button.${kind}`, { text }), () => this.close(how)), help);
    this.after = h('div.row.after-mission', { hidden: '' }, way('again', 'Again', 'primary', { title: 'Again', key: 'Enter', text: 'The same choices, in a new place.' }), way('another', 'Another mission', 'quiet', { title: 'Another mission', text: 'Back to the choices.' }), way('title', 'Main menu', 'quiet', { title: 'Main menu', key: 'Esc', text: 'Back to the title.' }));
    this.sheet = h('section.panel.sheet', { 'aria-label': 'After the battle', tabindex: '-1' }, h('div.sheet-body', null, this.title, this.why, this.stats, this.changeHead, this.changes, this.cost, this.squadHead, this.squadNote, this.squads, this.legend, this.men, this.momentHead, this.moments), h('footer', null, this.done, this.after));

    this.play = tip(onPress(h('button.square', { html: icon('play') }), () => this.toggle()), () => ({ title: this.now().playing ? 'Pause the replay' : 'Play the replay', key: KEYS.pause }));
    this.speeds = SPEEDS.map(n => onPress(h('button.square.speed', { text: `${n}x`, 'aria-label': `Replay speed ${n} times` }), () => this.send({ speed: n })));
    this.range = h('input.scrub', { type: 'range', min: '0', max: '100', step: '0.5', value: '0', 'aria-label': 'Replay time' });
    this.range.addEventListener('input', () => this.send({ seek: Number(this.range.value) }));
    this.marks = h('div.scrub-marks'); this.fill = h('i.scrub-fill'); this.time = h('span.replay-time');
    this.enemies = tip(onPress(h('button.toggle', { role: 'switch' }, h('span.toggle-box'), h('span', { text: 'Show enemies' })), () => this.send({ enemies: !this.now().enemies })), { title: 'Show enemies', key: KEYS.enemies, text: 'Off: only your own men, as you led them. On: everybody who was there.' });
    this.bar = h('section.panel.replaybar', { 'aria-label': 'Replay' }, this.play, h('div.scrub-wrap', null, h('div.scrub-track', { 'aria-hidden': 'true' }, this.fill), this.range, this.marks), this.time, h('div.time', { role: 'group', 'aria-label': 'Replay speed' }, ...this.speeds), h('div.switches', null, this.enemies));
    this.el = h('div.debrief', { hidden: '' }, this.sheet, this.bar);
  }
  get isOpen() { return !!this.data; }

  // change: what world.applyResult() says the battle did to the campaign.
  open({ battle, result, moments = [], territory = null, change = null, mission = null }, onClose) {
    const name = (territory && territory.name) || battle.spec.name, r = resultText(result, battle.spec, name, !!battle.sides.blue.delegated), hit = losses(battle, result), theirs = losses(battle, result, 'red'), away = change ? change.losses : {};
    const duration = (battle.recorder && battle.recorder.duration) || result.duration || 1;
    this.data = { battle, result, moments, duration, change }; this.onClose = onClose; this.single = !!mission; show(this.done, !mission); show(this.after, !!mission);
    this.local = { time: 0, playing: false, speed: 2, enemies: true };
    setText(this.title, r.title); setClass(this.sheet, 'is-won', r.won); setText(this.why, r.why);
    this.stats.replaceChildren(...[
      ['Fought for', mmss(result.duration)],
      ['We lost', lossText(hit, away)], ['They lost', lossText(theirs)],
    ].flatMap(([a, b]) => [h('dt', { text: a }), h('dd', { text: b })]));
    this.showSquads(squadReport(battle, result, change), hit, away.crew); this.spent = ''; this.showChange();
    show(this.momentHead, moments.length > 0);
    this.moments.replaceChildren(...moments.map(m => h('li', null, onPress(h('button.moment', { 'data-kind': m.kind }, h('span.moment-time', { text: mmss(m.time) }), h('span.moment-title', { text: m.title }), h('span.moment-kind', { text: MOMENT[m.kind] || '' }), h('span.moment-detail', { text: m.detail })), () => this.goTo(m)))));
    setAttr(this.range, 'max', duration); this.range.value = '0';
    this.marks.replaceChildren(...moments.map(m => {
      const b = tip(onPress(h('button.scrub-mark', { 'data-kind': m.kind, 'aria-label': `${mmss(m.time)}, ${m.title}` }), () => this.goTo(m)), { title: m.title, key: mmss(m.time), text: m.detail });
      setStyle(b, 'left', `${Math.min(100, (m.time / duration) * 100).toFixed(2)}%`); return b;
    }));
    show(this.el, true); this.sheet.querySelector('.sheet-body').scrollTop = 0; this.sheet.focus({ preventScroll: true }); // not the button: Space should play the replay, not close it
    this.fast(null, 0);
  }
  showChange() {
    const { change } = this.data, lines = change ? changeLines(change) : [];
    show(this.changeHead, !!change); show(this.changes, !!change); this.changes.replaceChildren(...lines.map(t => h('li', { text: t })));
    this.showCost();
  }
  // The groups that fought here and can still be brought up to strength, with what is in the way for each.
  hurtGroups() {
    const s = this.state(), world = s && s.world; if (!world || world.over || !this.data.change) return [];
    const ids = new Set(((this.data.result.survivors || {}).blue || []).map(q => q.id));
    return world.groups.filter(g => g.side === 'blue' && g.squads.some(q => ids.has(q.id))).map(g => { const bill = world.refillBill(g.id); return { g, bill, why: bill.block }; }).filter(x => x.bill.men + x.bill.wounded + x.bill.repairs + x.bill.squads.length > 0);
  }
  showCost() {
    const hurt = this.hurtGroups(), ready = hurt.filter(x => !x.why), world = hurt.length && this.state().world, points = world ? Math.floor(world.sides.blue.points) : 0;
    show(this.cost, hurt.length > 0 || !!this.spent); show(this.replace, ready.length > 0); const sum = ready.reduce((n, x) => n + x.bill.cost, 0), hours = Math.max(0, ...ready.map(x => x.bill.hours));
    if (ready.length) setText(this.costText, `${this.spent}${cap(billText(...ready.map(x => x.bill)))}, for ${plural(sum, 'point')}${hours >= 0.4 ? `, there in ${shortHours(hours)}` : ''}. You have ${plural(points, 'point')}.`);
    else setText(this.costText, `${this.spent}${waitText(hurt)}`);
  }
  replaceLosses() {
    const before = this.state().world.sides.blue.points; let done = false;
    for (const { g, why } of this.hurtGroups()) if (!why) done = (this.actions.worldCommand({ type: 'refill', groupId: g.id }) || {}).ok || done;
    const spent = Math.round(before - this.state().world.sides.blue.points);
    if (done && this.data) { this.spent = `Done, for ${plural(spent, 'point')}. `; this.showCost(); }
  }
  // Twenty squads have a hundred names. So every squad is a tile with its men as pips, and the names are behind a click.
  showSquads(list, hit, crew = 0) {
    const unhurt = !hit.killed.length && !hit.wounded.length && !hit.missing.length, s = this.state(), world = s && s.world; this.shownSquad = null; show(this.men, false);
    show(this.squadNote, unhurt); if (unhurt) setText(this.squadNote, crew ? 'Everyone on the field came back unhurt.' : 'Everyone came back unhurt.'); show(this.legend, !unhurt);
    this.legend.replaceChildren(...Object.entries(FATE).filter(([k]) => k === 'ok' || list.some(q => q.men.some(m => m.mark === k))).map(([k, word]) => h('span', null, h('i', { 'data-s': k }), h('span', { text: (word || 'Unhurt').toLowerCase() }))), ...(list.some(q => q.up || q.level) ? [h('span', null, h('b.tile-up'), h('span', { text: 'promoted' }))] : []));
    this.tiles = list.map(q => {
      const g = forceOf(world, q.groupId), btn = h('button.tile', { 'aria-pressed': 'false', 'data-state': q.wreck || q.killed + q.missing === q.men.length ? 'bad' : null }, h('span.tile-key', { text: (/(\d+)$/.exec(q.name) || [''])[0] }), h('span.tile-sign', { html: unitIcon(q.type, !!q.wreck) }), q.up || q.level ? h('span.tile-up') : null, h('span.tile-men', { 'aria-hidden': 'true' }, ...q.men.map(m => h('i', { 'data-s': m.mark }))));
      setStyle(btn, '--force', g ? groupColor(g) : '#5d6552'); setAttr(btn, 'aria-label', `${q.name}. ${toll(q)}`);
      onPress(btn, () => this.openSquad(this.shownSquad === q ? null : q)); tip(btn, () => ({ title: `${q.name}, ${UNIT_TYPES[q.type].name.toLowerCase()}`, text: toll(q), note: 'Click for the names.' })); return { q, btn };
    });
    this.squads.replaceChildren(...this.tiles.map(t => h('li', null, t.btn))); show(this.squadHead, list.length > 0);
  }
  openSquad(q) {
    this.shownSquad = q; for (const t of this.tiles) { setClass(t.btn, 'is-selected', t.q === q); setAttr(t.btn, 'aria-pressed', t.q === q ? 'true' : 'false'); } show(this.men, !!q); if (!q) return;
    this.men.replaceChildren(h('h3', { text: q.name }), h('p.fine', { text: toll(q) }), h('ul.fallen', null, ...q.men.map(m => h('li', null, h('i.mark', { 'data-s': m.mark }), h('span.man-name', { text: `${rankName(m.rank)} ${m.name}` }), h('span.muted', { text: cap([FATE[m.mark], m.up && 'promoted', m.kills && plural(m.kills, 'kill')].filter(Boolean).join(', ')) })))));
    if (this.men.scrollIntoView) this.men.scrollIntoView({ block: 'nearest' });
  }
  // The game loop owns the replay clock when it passes one in; otherwise we keep our own.
  now() { return this.shared || this.local || { time: 0, playing: false, speed: 1, enemies: true }; }
  send(patch) {
    if (!this.data) return;
    if (this.local) {
      if (patch.seek !== undefined) this.local.time = patch.seek;
      if (patch.play !== undefined) { if (patch.play && this.local.time >= this.data.duration) this.local.time = 0; this.local.playing = patch.play; }
      for (const k of ['speed', 'enemies']) if (patch[k] !== undefined) this.local[k] = patch[k];
    }
    this.actions.replay(patch);
  }
  toggle() { this.send({ play: !this.now().playing }); }
  // Start a few seconds early, so you see the moment coming. When it is about a wrong report, that one report is on the map as long as you are there.
  goTo(m) { this.send({ seek: Math.max(0, m.time - 5), play: true, focus: { x: m.x, y: m.y }, about: ABOUT_REPORT.has(m.kind) ? { x: m.x, y: m.y, time: m.time } : null }); }
  // how: the way on after a single mission, 'again', 'another' or 'title'.
  close(how = 'title') { if (!this.data) return; const done = this.onClose; this.data = null; this.onClose = null; this.shared = null; show(this.el, false); if (done) done(this.single ? how : undefined); }

  fast(state, dt) {
    if (!this.data) return;
    this.shared = (state && state.replay) || null; const n = this.now(), dur = this.data.duration;
    if (!this.shared && n.playing) { n.time = Math.min(dur, n.time + dt * n.speed); if (n.time >= dur) n.playing = false; }
    setHtml(this.play, icon(n.playing ? 'pause' : 'play')); setAttr(this.play, 'aria-label', n.playing ? 'Pause the replay' : 'Play the replay');
    this.speeds.forEach((b, i) => { const on = n.speed === SPEEDS[i]; setClass(b, 'is-on', on); setAttr(b, 'aria-pressed', on ? 'true' : 'false'); });
    setClass(this.enemies, 'is-on', !!n.enemies); setAttr(this.enemies, 'aria-checked', n.enemies ? 'true' : 'false');
    const v = String(Math.round(n.time * 2) / 2); if (this.range.value !== v) this.range.value = v;
    setStyle(this.fill, 'width', `${((n.time / dur) * 100).toFixed(1)}%`); setText(this.time, `${mmss(n.time)} / ${mmss(dur)}`); setAttr(this.range, 'aria-valuetext', `${mmss(n.time)} of ${mmss(dur)}`);
  }
  // on: what has the keyboard focus. Enter belongs to it when it is a button.
  key(code, on) {
    if (code === 'Escape' || (code === 'Enter' && !isControl(on))) this.close(code === 'Enter' ? 'again' : 'title'); else if (code === 'Space') this.toggle(); else if (code === 'Key' + KEYS.enemies) this.send({ enemies: !this.now().enemies });
    else return false;
    return true;
  }
}

// One sentence for all that wait for the same thing.
function waitText(hurt) {
  const by = new Map(), back = 'can refill as soon as'; for (const { g, why } of hurt) { const k = g.retreating ? back : why; by.set(k, [...(by.get(k) || []), g]); }
  return [...by].map(([k, list]) => { const many = list.length > 1, who = many ? listText(list.map(shortName)) : list[0].name; return k === back ? `${who} ${back} ${many ? 'they have' : 'it has'} fallen back.` : `${who} cannot refill now. ${many ? k.replace(/^This task force is/, 'They are') : k}.`; }).join(' ');
}
// "2 killed, 1 wounded, 1 promoted. An elite squad now."
function toll(q) {
  const parts = [q.killed && `${q.killed} killed`, q.wounded && `${q.wounded} wounded`, q.missing && `${q.missing} captured`, q.up && `${q.up} promoted`].filter(Boolean);
  return `${q.killed + q.wounded + q.missing ? '' : `Nobody hurt${parts.length ? ', ' : ''}`}${parts.join(', ')}.${q.wreck ? ' Its vehicle is lost.' : ''}${q.level ? ` ${q.level === 'elite' ? 'An elite' : `A ${q.level}`} squad now.` : ''}`;
}
// "Kelvik is ours now." and what follows from it, one short sentence a line. No names of men: they are behind the tiles.
export function changeLines(c) {
  const { before, after } = c.income || {}, out = [], lost = c.losses || {}, up = c.promoted ?? (c.veterans || []).length, better = new Map();
  out.push(c.held ? (c.ownerBefore === 'blue' ? `${c.name} is still ours.` : `${c.name} is ours now.`) : c.ownerBefore === 'blue' ? `${c.name} is theirs now.` : `${c.name} is still theirs.`);
  if (c.income) out.push(before === after ? `Income stays at ${plural(after, 'point')} an hour.` : `Income goes from ${before} to ${plural(after, 'point')} an hour.`);
  if (c.earned) out.push(`We earned ${plural(c.earned, 'point')} here.`);
  const back = new Map(); for (const r of c.retreats || []) back.set(r.to || '', [...(back.get(r.to || '') || []), r.name]);
  for (const [to, who] of back) { const many = who.length > 1, names = many ? listText(who.map(n => n.replace(/^Task Force /, ''))) : who[0]; out.push(to ? `${names} ${many ? 'fall' : 'falls'} back to ${to}.` : `${names} ${many ? 'are' : 'is'} lost.`); }
  const guns = lost.guns || 0, air = lost.aircraft || 0, teams = (lost.squads || 0) - guns - air; // batteries and helicopters are in the count of squads as well
  if (teams > 0) out.push(`${plural(teams, 'squad')} will not come back.`);
  if (guns) out.push(guns === 1 ? 'We left a battery behind.' : `We left ${guns} batteries behind.`);
  if (air) out.push(air === 1 ? 'Our attack helicopters were shot down.' : `${air} flights of our helicopters were shot down.`);
  for (const t of c.teams || []) better.set(t.level, [...(better.get(t.level) || []), t.squad]);
  for (const [level, who] of better) out.push(who.length === 1 ? `${who[0]} is ${level === 'elite' ? 'an elite' : `a ${level}`} squad now.` : `${who.length > MAX_SQUADS ? `${who.length} squads` : listText(who)} are ${level} now.`);
  if (up) out.push(`${plural(up, 'man was', 'men were')} promoted.`);
  return out;
}
