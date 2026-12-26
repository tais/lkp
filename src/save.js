// Saving, and picking up where you left off. A save is the world as it stands, plus for every battle the paper it began
// from and the commands given since. The same paper and the same commands give the same battle, so a few kilobytes bring
// back every man, every mark and every hole in a wall. It costs about a second of thinking per battle, done in slices.
// Afterwards the dice are compared: rules that have changed since would quietly tell another story.
import { Battle } from './tactical/battle.js';
import { World, SIZES, START_HOUR } from './world/world.js';
import { TICK } from './core/constants.js';

export const SAVE_KEY = 'last-known-position.save.v1';         // the campaign
export const PREVIOUS_KEY = 'last-known-position.previous.v1'; // the one it replaced last, always
export const OLDER_KEY = 'last-known-position.older.v1';       // and the longest of those replaced before that
export const BROKEN_KEY = 'last-known-position.unreadable.v1'; // one that would not open, set aside instead of thrown away
export const MISSION_KEY = 'last-known-position.mission.v1';   // a single mission that was left halfway. It never touches the campaign
const SETTINGS_KEY = 'lkp.settings';
const RULES = 8;          // raise this when battles play out differently, so old ones are not run for nothing
const SLICE = 40;         // battle ticks in one go, about ten milliseconds
const WORTH_KEEPING = 3;  // world hours, a minute of play. Under that a campaign is only kept as the last one

// ---------- the shelf ----------
// The browser's storage can be full, blocked or missing. Then things stay in memory, at least until the page closes.
export class Shelf {
  constructor(storage = () => localStorage) { this.storage = storage; this.memory = new Map(); this.known = new Map(); } // known: what this tab last read or wrote
  get(key) { if (this.memory.has(key)) return this.memory.get(key); try { return this.storage().getItem(key); } catch { return null; } }
  // False when it will not survive the page.
  set(key, text) {
    this.known.set(key, text); try { this.storage().setItem(key, text); this.memory.delete(key); return true; }
    catch { this.memory.set(key, text); return false; }
  }
  drop(key) { this.memory.delete(key); this.known.set(key, null); try { this.storage().removeItem(key); } catch { /* it was never there */ } }

  // Two tabs can play the same campaign. What the other one wrote since is never overwritten or thrown away from here.
  open(key) { const text = this.get(key); this.known.set(key, text); return text; }
  newer(key) { const text = this.get(key); return !!text && this.known.has(key) && text !== this.known.get(key); }
  finish(key) { if (!this.newer(key)) this.drop(key); }

  // A new campaign takes the place of the old one. The last one replaced is always kept, and beside it the longest of those before it,
  // so a long campaign never goes for a short one. Only a war that is over is not kept.
  replace() {
    const text = this.get(SAVE_KEY), old = summary(text); if (text && !old) { this.setAside(); return; }
    this.drop(SAVE_KEY); if (!old || old.over) return; // first, so that a full browser has room for it
    const was = this.get(PREVIOUS_KEY), hours = t => (summary(t) || { hours: 0 }).hours;
    if (was && hours(was) >= Math.max(WORTH_KEEPING, hours(this.get(OLDER_KEY)))) this.set(OLDER_KEY, was); this.set(PREVIOUS_KEY, text);
  }
  // One of the two comes back, and what is there now takes its turn on the shelf.
  undoReplace(key = PREVIOUS_KEY) { const back = this.get(key); if (!back) return false; this.drop(key); this.replace(); this.set(SAVE_KEY, back); return true; }
  setAside() { const text = this.get(SAVE_KEY); if (text) this.set(BROKEN_KEY, text); this.drop(SAVE_KEY); }

  settings() {
    const old = { edgePan: this.get('lkp.edge') === '1' }; // had a key of its own before there was a menu
    let kept = {}; try { kept = JSON.parse(this.get(SETTINGS_KEY)) || {}; } catch { /* damaged: start from the defaults */ }
    return { muted: false, volume: 1, level: 'normal', size: 'normal', air: false, cheats: false, tips: true, ...old, ...kept };
  }
  keepSettings(settings) { this.set(SETTINGS_KEY, JSON.stringify(settings)); this.set('lkp.edge', settings.edgePan ? '1' : '0'); }
}

// ---------- writing ----------
// What tells two battles apart at the same tick: the dice, where everybody is, what flies, and what is planned or left to call.
export function fingerprint(b) {
  let n = 0; for (const s of b.soldiers) n += s.x + s.y * 1.7 + s.health * 0.01; for (const v of b.vehicles) n += v.x + v.y * 1.7 + v.hp * 0.01;
  for (const a of b.aircraft || []) n += a.x + a.y * 1.7 + a.hp * 0.01; for (const side of ['blue', 'red']) { const S = b.sides[side]; n += (S.support || 0) * 3.1; for (const t of S.tubes || []) n += t.missions * 0.37 + (t.readyAt > 0 && Number.isFinite(t.readyAt) ? t.readyAt * 0.01 : 0); for (const p of [...(S.planned || []), ...S.pendingSupport]) n += p.x + p.y * 1.7; }
  return `${b.tick}:${b.rng.s}:${n.toFixed(4)}`;
}
// The orders of the AI stay out: it gives them again by itself.
export const packBattle = b => ({ territoryId: b.spec.territoryId, spec: b.spec, log: b.log.filter(e => e.by !== 'ai'), tick: b.tick, check: fingerprint(b) });
const FLAGS = ['commanded', 'explicit', 'lent', 'idle', 'away', 'asked', 'auto', 'teams', 'his'];
export const packFight = f => ({ ...packBattle(f.battle), ...Object.fromEntries(FLAGS.map(k => [k, f[k]])) });
export const flagsOf = rec => Object.fromEntries(FLAGS.filter(k => rec[k] !== undefined).map(k => [k, rec[k]]));

// fights: running battles. unread: finished ones whose debrief still waits. at: the territory the player was looking at.
// cheats: the switches that are on, and `off` when this campaign has none at all. What they did to the world and to a battle is in there already.
// world.radio: the last lines of the radio log, which ui/radio.js leaves there. The world itself never reads them.
export function pack({ world, fights = [], unread = [], at = null, cheats = {} }) {
  return { rules: RULES, world: world.toJSON(), fights, unread, at, cheats, radio: world.radio || [] };
}

// ---------- reading ----------
// Older saves are the bare world, without the battles.
const unwrap = text => { const o = JSON.parse(text); return o && o.world ? o : { rules: 0, world: o, fights: [], unread: [], at: null, cheats: {} }; };

// What the title screen says about a save. Null when there is none, or when it cannot be read.
export function summary(text) {
  if (!text) return null;
  try {
    const { world: w } = unwrap(text);
    return {
      day: Math.floor(w.time / 24) + 1, hours: w.time - START_HOUR, held: w.territories.filter(t => t.owner === 'blue').length, level: w.level || 'normal', seed: w.seed,
      size: Object.hasOwn(SIZES, w.size) ? w.size : 'small', towns: w.territories.length, need: SIZES[Object.hasOwn(SIZES, w.size) ? w.size : 'small'].need,
      battles: w.territories.filter(t => t.battleId).map(t => t.name), over: !!w.over, ...(w.air ? { air: true } : {}),
    };
  } catch { return null; }
}
// The same for a single mission: its choices, the name of the place, and how far it is. over: it is fought, and its debrief still waits.
export function missionSummary(text) {
  if (!text) return null;
  try {
    const { rules, world: w, fights, unread } = unwrap(text), rec = (fights || [])[0], done = !rec && (unread || [])[0], town = w.territories.find(t => t.id === w.mission.at); if (!rec && !(done && rules === RULES)) return null;
    return { ...w.mission, name: town.name, begun: (rec || done).tick > 0, minutes: Math.floor((rec || done).tick * TICK / 60), ...(done ? { over: true, won: done.winner === 'blue' } : {}) };
  } catch { return null; }
}
// Throws when the save makes no sense. Nothing of the running game has been touched by then.
export function openSave(text) {
  const { rules, world: raw, fights, unread, at, cheats = {}, radio } = unwrap(text), world = World.fromJSON(raw);
  world.radio = Array.isArray(radio) ? radio.filter(l => l && typeof l.text === 'string' && l.times) : [];
  for (const list of ['territories', 'links', 'groups', 'battles']) if (!Array.isArray(world[list])) throw new Error(`The save has no ${list}`);
  for (const g of world.groups) for (const s of g.squads) if (!Array.isArray(s.soldiers)) throw new Error('A squad in the save has nobody in it');
  // A battle the world knows nothing about has no result to report to, so it is left out.
  const known = rec => rec && rec.spec && world.territories.some(t => t.id === rec.territoryId);
  return { world, at, cheats, sameRules: rules === RULES, fights: (fights || []).filter(rec => known(rec) && world.battleAt(rec.territoryId)), unread: (unread || []).filter(known) };
}

// Plays a saved battle again up to where it stood. A generator: every `yield` is a moment to draw a frame, and gives how
// far it is, 0 to 1. watch(battle) runs before the first tick, hear(events) after every slice. Returns the battle, or null
// when it did not come out the same.
export function* rebuild(rec, { watch = () => {}, hear = () => {} } = {}) {
  yield 0;
  const { battle, run } = Battle.rerun(rec.spec, rec.log, rec.tick); watch(battle);
  for (let left = rec.tick; ; ) {
    left = run(SLICE); hear(battle.drainEvents()); if (!left) break;
    yield 1 - left / rec.tick;
  }
  return fingerprint(battle) === rec.check ? battle : null;
}
