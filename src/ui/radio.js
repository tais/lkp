// The radio log. RadioModel decides what is worth a line, RadioLog draws it.
//
// A firefight can produce dozens of messages a second. Repeats are counted on one line, bad news goes
// straight through, and routine chatter waits for its turn and is dropped first when the net is busy.
import { h, setText, setClass, setHtml, show, onPress, recall, remember } from './dom.js';
import { mmss, plural } from './format.js';
import { icon } from './icons.js';
import { tip } from './tooltip.js';

const RATE = 2.2, BURST = 6, MAX_WAITING = 8, KEEP = 160, KEPT = 30, REPEAT_WINDOW = 14, LOOK_BACK = 7;
const URGENCY = { info: 0, good: 1, contact: 2, warn: 3, bad: 4 };
const TONES = Object.keys(URGENCY);

export class RadioModel {
  constructor() { this.lines = []; this.waiting = []; this.tokens = BURST; this.now = 0; this.nextId = 1; this.skipped = 0; }

  // Every line remembers the time of day and how far each battle was, so the log can show one clock at a time.
  // times: { battle id: seconds }. battleAt(territoryId) gives the id of the battle fought there.
  push(entries, find = () => null, { clock = '', times = {}, battleAt = () => null } = {}) {
    for (const e of entries) {
      if (!e || !e.text) continue;
      const world = e.source === 'world';
      if (e.side === 'red' && !world) continue; // the enemy net is not ours to read
      const tone = TONES.includes(e.tone) ? e.tone : 'info', sq = e.squadId ? find(e.squadId, e) : null;
      let name = (sq && sq.name) || '', text = String(e.text);
      // "Viper 2: we are pinned" is Viper 2 talking. "Viper 2 is falling back" is somebody talking about them.
      if (name && text.startsWith(name)) { const rest = text.slice(name.length); if (/^\s*[:,]/.test(rest)) text = rest.replace(/^\s*[:,]\s*/, '') || text; else name = ''; }
      text = text[0].toUpperCase() + text.slice(1);
      const line = {
        id: 0, name, squadId: sq ? e.squadId : null, territoryId: e.territoryId ?? null, place: e.source === 'remote' ? e.place || '' : '',
        world, text, tone, count: 1, clock, times, at: this.now, same: false,
      };
      const id = world ? null : battleAt(line.territoryId); if (id !== null && Number.isFinite(e.time)) line.times = { ...times, [id]: e.time };
      if (this.repeat(line)) continue;
      if (URGENCY[tone] >= 4 || this.tokens >= 1) { this.tokens = Math.max(0, this.tokens - 1); this.add(line); continue; }
      this.waiting.push(line);
      if (this.waiting.length > MAX_WAITING) {
        let worst = 0; for (let i = 1; i < this.waiting.length; i++) if (URGENCY[this.waiting[i].tone] < URGENCY[this.waiting[worst].tone]) worst = i;
        this.waiting.splice(worst, 1); this.skipped++;
      }
    }
  }
  repeat(line) {
    const same = l => l.text === line.text && l.name === line.name && l.territoryId === line.territoryId;
    const recent = this.lines.slice(-LOOK_BACK).find(l => same(l) && this.now - l.at < REPEAT_WINDOW);
    if (recent) { recent.count++; recent.at = this.now; return true; }
    const held = this.waiting.find(same); if (held) { held.count++; return true; }
    return false;
  }
  add(line) {
    const last = this.lines[this.lines.length - 1];
    line.id = this.nextId++; line.at = this.now;
    line.same = !!(last && line.name && last.name === line.name && last.territoryId === line.territoryId);
    this.lines.push(line);
    if (this.lines.length > KEEP) this.lines.splice(0, this.lines.length - KEEP);
  }
  step(dt) {
    this.now += dt; this.tokens = Math.min(BURST, this.tokens + dt * RATE);
    while (this.waiting.length && this.tokens >= 1) {
      let best = 0; for (let i = 1; i < this.waiting.length; i++) if (URGENCY[this.waiting[i].tone] > URGENCY[this.waiting[best].tone]) best = i;
      this.tokens--; this.add(this.waiting.splice(best, 1)[0]);
    }
    if (this.skipped && !this.waiting.length) {
      this.add({ name: '', squadId: null, territoryId: null, place: '', world: false, text: `${plural(this.skipped, 'routine report')} left out.`, tone: 'dim', count: 1, clock: '', times: {} });
      this.skipped = 0;
    }
  }
  clear() { this.lines = []; this.waiting = []; this.skipped = 0; this.tokens = BURST; }
  // The last lines, for the save, and back again in front of whatever has been said since.
  last() { return this.lines.slice(-KEPT).map(({ id, at, ...line }) => line); }
  recall(kept) { this.lines = [...kept.map(l => ({ ...l, at: -REPEAT_WINDOW })), ...this.lines].map(l => ({ ...l, id: this.nextId++ })); }
}

// In a battle everything carries the time of that battle, on the map the time of day. What came before the battle has none.
export const stampOf = (line, battleId) => (battleId === null ? line.clock : line.times[battleId] === undefined ? '' : mmss(line.times[battleId]));

// "Day 2  18:09" is 18:09 in the log.
const timeOf = s => (s && s.clockText ? s.clockText.trim().split(/\s+/).pop() : '');

const SIZES = ['small', 'normal', 'tall'];
export class RadioLog {
  constructor({ actions, state }) {
    this.actions = actions; this.state = state; this.model = new RadioModel(); this.rows = new Map(); this.atEnd = true; this.unread = 0; this.clockOf = null; // the battle whose clock is shown, null for the time of day
    this.world = this.old = null; this.seen = { top: 0, tall: 0, long: 0 }; // old: the state of a campaign that is over. seen: how the list stood when it was last at the end
    this.size = SIZES.includes(recall('radio')) ? recall('radio') : 'normal';
    this.list = h('ol.radio-list', { role: 'log', 'aria-label': 'Radio traffic', tabindex: '0' });
    this.more = onPress(h('button.radio-more', { hidden: '' }), () => this.toEnd());
    this.sizer = tip(onPress(h('button.quiet.radio-size', { 'aria-label': 'Resize the radio log' }), () => this.resize()), () => ({ title: 'Radio log', text: 'Switch between small, normal and tall.' }));
    this.el = h('section.panel.radio', { 'aria-label': 'Radio' }, h('header.panel-head', null, h('h2', { text: 'Radio' }), this.sizer), this.list, this.more);
    // Only the player stops the log from following, by going up. A panel that got smaller and a new line move the end away from under it as well.
    this.list.addEventListener('scroll', () => {
      const { scrollTop: top, clientHeight: tall, scrollHeight: long } = this.list, { seen } = this;
      if (top + tall >= long - 12) { this.seen = { top, tall, long }; this.atEnd = true; this.unread = 0; show(this.more, false); }
      else if (top < seen.top - 1 && tall === seen.tall && long === seen.long) this.atEnd = false;
      else if (this.atEnd) this.toEnd();
    });
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (this.atEnd) this.toEnd(); }).observe(this.list);
    this.applySize();
  }
  resize() { this.size = SIZES[(SIZES.indexOf(this.size) + 1) % SIZES.length]; remember('radio', this.size); this.applySize(); this.toEnd(); }
  applySize() {
    for (const s of SIZES) setClass(this.el, 'is-' + s, s === this.size);
    setHtml(this.sizer, icon(this.size === 'tall' ? 'collapse' : 'expand'));
  }
  find(id, entry) {
    const s = this.state(); if (!s) return null;
    const list = [s.battle, ...(s.battles || [])].filter(b => b && (entry.territoryId === undefined || (b.spec || {}).territoryId === entry.territoryId));
    for (const b of list) { const q = b.squad(id); if (q && q.side === 'blue') return q; }
    return null;
  }
  push(entries) {
    // The state is that of the last picture. When a campaign has just begun it is still the old one, so its battles do not count, and update() fills in the clock.
    const now = this.state() || {}, s = now === this.old ? {} : now, battles = [...new Set([s.battle, ...(s.battles || [])])].filter(Boolean);
    this.model.push(entries, (id, e) => this.find(id, e), {
      clock: null, times: Object.fromEntries(battles.map(b => [b.spec.id, b.time])),
      battleAt: territoryId => { const b = battles.find(q => q.spec.territoryId === territoryId) || (territoryId === null ? s.battle : null); return b ? b.spec.id : null; },
    });
  }
  toEnd() {
    const { list } = this; list.scrollTop = list.scrollHeight; this.seen = { top: list.scrollTop, tall: list.clientHeight, long: list.scrollHeight }; this.atEnd = true; this.unread = 0; show(this.more, false);
  }
  jump(line) {
    // The log outlives the battles in it. When the fight or the squad is gone, the place is still there.
    const s = this.state() || {}, there = b => !!b && (b.spec || {}).territoryId === line.territoryId;
    if (line.squadId && there(s.battle) && s.battle.squad(line.squadId)) this.actions.focusSquad(line.squadId);
    else if (!line.world && (s.battles || []).some(there)) this.actions.focusBattle(line.territoryId);
    else this.actions.focusTerritory(line.territoryId);
  }
  row(line) {
    const count = h('span.radio-count'), li = h('li', { class: `tone-${line.tone}${line.same ? ' same' : ''}${line.world ? ' is-world' : ''}` }), time = h('span.radio-time', { text: stampOf(line, this.clockOf) });
    li.append(time);
    const label = line.name || line.place || (line.world ? 'Command' : line.tone !== 'dim' ? 'HQ' : '');
    if (label && line.territoryId === null) li.append(h('span.radio-name.is-plain', { text: label })); // about no place in particular
    else if (label) li.append(onPress(h('button.radio-name', { text: line.place && line.name ? `${line.place}, ${line.name}` : label, 'aria-label': `Go to ${line.name || line.place || 'the place this message is about'}` }), () => this.jump(line)));
    li.append(h('span.radio-text', { text: line.text }), count);
    return { el: li, count, time, line };
  }
  // Runs at the slow refresh rate: only new lines and changed counts reach the DOM.
  update(dt) {
    this.model.step(dt);
    const s = this.state(); if (s && s.world && s.world !== this.world) { this.world = s.world; if (s.world.radio) this.model.recall(s.world.radio); } // a campaign that was saved brings its last lines along
    for (const l of [...this.model.lines, ...this.model.waiting]) if (l.clock === null) l.clock = timeOf(s);
    const clock = s && s.mode === 'battle' && s.battle ? s.battle.spec.id : null;
    if (clock !== this.clockOf) { this.clockOf = clock; setClass(this.el, 'in-battle', clock !== null); for (const row of this.rows.values()) setText(row.time, stampOf(row.line, clock)); }
    const lines = this.model.lines, first = lines.length ? lines[0].id : this.model.nextId; let added = 0, grew = false;
    for (const [id, row] of this.rows) { if (id >= first) break; row.el.remove(); this.rows.delete(id); }
    for (const l of lines) {
      let row = this.rows.get(l.id);
      if (!row) { row = this.row(l); this.rows.set(l.id, row); this.list.append(row.el); added++; }
      if (row.n !== l.count) { row.n = l.count; grew = true; setText(row.count, l.count > 1 ? `x${l.count}` : ''); }
    }
    if (grew && s && s.world) s.world.radio = this.model.last(); // pack() in save.js takes them from here
    if (this.atEnd) { if (grew) this.toEnd(); }
    else if (added) { this.unread += added; setText(this.more, `${plural(this.unread, 'new message')}`); show(this.more, true); }
  }
  clear() { this.model.clear(); this.old = this.state(); for (const row of this.rows.values()) row.el.remove(); this.rows.clear(); this.toEnd(); }
}

// In a battle there is no radio panel. What matters appears for a moment as plain text at the bottom right: who sees the enemy, who is hit, who
// arrives, what the lieutenant does. One new line every two seconds at most, the worst news first. What is not said here is in the log.
const SHOWN = 3, LINE_LIFE = 6, FADE = 0.7, PACE = 2, STALE = 5, TELLS = /reinforc|lieutenant|arriv|joins|on the field|comes? in/i;
export const matters = l => !l.world && l.tone !== 'dim' && (l.tone !== 'info' || TELLS.test(l.text));
// The same news in fewer words. The log and the tooltip keep all of it, and what no rule knows stays as it is.
const SHORTER = [
  [/^Contact\. /, ''], [/^No good, /, ''], [/^Correction\. /, 'No: '], [/^No: No\b/, 'No'], [/^No: Not\b/, 'Not'],
  [/ from the direction of /, ' from '], [/ Cannot see who\.$/, ''], [/, (\d+) metres [a-z-]+\.$/, ', $1 m.'],
  [/ (?:on|near|in|at) the open ground(?= (?:north|south|east|west|near|by)|[,.]|$)/, ' in the open'], [/ the open ground(?= (?:north|south|east|west))/, ' the open'],
  [/, (?:we are stuck here|I have the team now|with infantry close by)\.$/, '.'], [/^We have lost /, 'Lost '], [/^We lost /, 'Lost '],
];
export function brief(text) { const s = SHORTER.reduce((t, [find, put]) => t.replace(find, put), text); return s ? s[0].toUpperCase() + s.slice(1) : text; }
export class RadioLines {
  constructor(log) { this.log = log; this.after = 0; this.queue = []; this.shown = []; this.now = 0; this.last = -9; this.battle = null; this.el = h('div.radio-lines', { role: 'log', 'aria-label': 'Radio', hidden: '' }); }
  update(dt, battle, visible) {
    this.now += dt; const { lines } = this.log.model, id = battle ? battle.spec.id : null;
    if (id !== this.battle) { this.clear(); this.battle = id; this.after = lines.length ? lines[lines.length - 1].id : 0; } // what was said before you came is old
    for (const l of lines) if (l.id > this.after) { this.after = l.id; if (battle && matters(l)) this.queue.push({ l, at: this.now }); }
    this.queue = this.queue.filter(q => this.now - q.at < STALE);
    if (visible && this.queue.length && this.now - this.last >= PACE) { this.queue.sort((a, b) => URGENCY[b.l.tone] - URGENCY[a.l.tone] || b.at - a.at); this.say(this.queue.shift().l); }
    for (const s of this.shown) { const old = this.now - s.at; setClass(s.el, 'leaving', old > LINE_LIFE); if (old > LINE_LIFE + FADE) s.el.remove(); }
    this.shown = this.shown.filter(s => this.now - s.at <= LINE_LIFE + FADE); setClass(this.el, 'is-quiet', !visible);
  }
  say(l) {
    this.last = this.now; const him = !l.name && /^Lieutenant: /.test(l.text), said = him ? l.text.slice(12) : l.text, who = [l.place, him ? 'Lieutenant' : l.name].filter(Boolean).join(', ');
    const el = onPress(h('button.radio-line', { class: `tone-${l.tone}`, tabindex: '-1' }, h('span.radio-said', null, who ? h('b', { text: who }) : null, h('span', { text: brief(said) }))), () => this.log.jump(l)); // two lines at most, style.css sees to that
    tip(el, { title: who, text: said, note: 'Click to go there.' });
    this.shown.push({ el, at: this.now }); this.el.append(el); while (this.shown.length > SHOWN) this.shown.shift().el.remove();
  }
  // The words get thin while an enemy in sight is behind them: he counts for more. foe([x, y, w, h]): is there one in that part of the screen?
  thin(foe) { for (const { el } of this.shown) { const r = foe ? el.getBoundingClientRect() : null; setClass(el, 'is-thin', !!r && r.width > 0 && foe([r.left, r.top, r.width, r.height])); } }
  clear() { for (const s of this.shown) s.el.remove(); this.shown = []; this.queue = []; this.last = -9; }
}
