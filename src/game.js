// The conductor: owns the world, every running battle, the camera and the frame loop.
// It only reads simulation state and changes it through battle.command() and world.command().
import { TICK, FIELDS, M_PER_WU, MAP_W, MAP_H, WORLD_HOURS_PER_SEC, BATTLE_TIME_LIMIT, MAX_FIELDED, SELECTED } from './core/constants.js';
import { clamp, dist } from './core/math.js';
import { ORDERS, SUPPORT, UNIT_TYPES, WORKS } from './data/units.js';
import { createWorld, START_HOUR } from './world/world.js';
import { crewSize, makeSoldier } from './world/roster.js';
import { Battle } from './tactical/battle.js';
import { sampleReplay, debrief } from './tactical/replay.js';
import { foresee, recall } from './tactical/foresight.js';
import { nearestOpen } from './tactical/path.js';
import { T } from './data/tiles.js';
import { wellHidden } from './tactical/intel.js';
import { Camera, battleTransform, layerAlphas, REGION_W, REGION_H } from './render/camera.js';
import { WorldView } from './render/worldView.js';
import { RegionView } from './render/regionView.js';
import { BattleView } from './render/battleView.js';
import { Effects } from './render/effects.js';
import { drawColumns, drawNewcomers, drawGuns, isNew } from './render/arrivals.js';
import { drawNotes, NOTE_LIFE } from './render/notes.js';
import { battleHour, warmGround } from './render/terrain.js';
import { droneShot, skyCues, undecided } from './render/skyLayer.js';
import { goal, timing } from './world/together.js';
import { createMission, missionOptions } from './world/mission.js';
import { isDrone, skies } from './world/air.js';
import { UI } from './ui/ui.js';
import { supportWhy, batteryOf } from './ui/battlePanel.js';
import { listText, plural, shortHours, battleState, risenText } from './ui/format.js';
import { forcesIn, firstTeams, makeTeam, membersOf, isLed, leaderOf, inAction, spread, roomFor } from './ui/hand.js';
import { Input, isControl } from './ui/input.js';
import { KEYS, SUPPORT_KEYS } from './ui/keys.js';
import { radarSight, radarHands } from './ui/radar.js';
import { GameAudio } from './audio/audio.js';
import { Shelf, SAVE_KEY, PREVIOUS_KEY, OLDER_KEY, MISSION_KEY, pack, packFight, packBattle, flagsOf, summary, missionSummary, openSave, rebuild } from './save.js';

// Whatever waits for the player waits in his own seconds, not in those of the game: at 4x he does not read faster.
const AUTO_BEGIN = 45;       // before a battle nobody attends starts under the lieutenant
const LIEUTENANT_AFTER = 20; // away, before the lieutenant takes over a battle you left
const HANDS_OFF = 0.4;       // after a click on Begin the order keys appear under the mouse, and a second click there was not meant for them
const SAVE_EVERY = 10;
const OTHER_TAB = 'You played on in another tab, and this one no longer saves. Go on from the title.', FROM_THERE = 'You played on in another tab. Continue opens what you saved there.', TELL_AGAIN = 60; // seconds
const RESTORE_MS = 50;       // work per frame while battles are being picked up
const SOFT_EDGE = 18;        // world units at the rim of the countryside where the paper map shines through
const KEEP_UNREAD = 3;       // debriefs of battles you did not see
const WORLD_PACE = 0.4;      // the world clock slows down while you are busy commanding a battle
const MAX_PIXELS = 4e6;
const MAX_CATCHUP = 0.12;    // longest frame we simulate, so a hiccup never becomes a freeze
// How far a stretch lo..hi must slide to lie between a and b. What does not fit is centred.
const inView = (lo, hi, a, b) => (hi - lo > b - a ? (a + b - lo - hi) / 2 : lo < a ? a - lo : hi > b ? b - hi : 0);
const AUTO_MS = 11, AUTO_MAP_MS = 16; // how much of a frame the battles that resolve themselves may use together, inside another battle and on the world map
const FOUGHT_OUT = 'Your lieutenant is fighting this one out. It takes a few seconds.';
const NO_WORLD = 'This is a single mission. There is no world map to go to.', NO_HELP = 'This is a single mission. Nobody else can come.';
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const SLIDE_STEP = 20;       // pixels, when looking for the best place for the map between the panels
const AIM_FROM = 16;         // pixels of dragging before Defend and Ambush take a direction from it
const SMALL_BOX = 12;        // a box this small was a click
const AIMED = new Set(['defend', 'ambush']), WALKS = new Set(['move', 'fast', 'sneak', 'defend', 'ambush', 'deploy']); // orders that take a direction, and those that send men to a place
const UNSEEN = 2;            // seconds before a hidden squad has its sign, or it would flicker
const SLIDE_AFTER = 1, SLIDE = 0.45, SLIDE_LATE = 0.15; // seconds the mouse must rest before the map makes room for a card, how long that takes, and how much later a click may still mean the old picture
const TWICE = 0.45;          // seconds between two presses of a number that mean: go there
const COVERS = { gun: 'guns', rocket: 'rockets', gunship: 'gunships' }; // tubes of a battle and what we call them
const REPORT_NEAR = 45;      // metres from a moment in the debrief to the report it is about
const CHIME_GAP = 0.8;        // seconds between two sounds for news from the map
const short = name => name.replace(/^Task Force /, '');
// Battlefields come in three sizes, and the map knows its own. Before there is one it counts as the small one.
const SMALL_FIELD = { w: MAP_W, h: MAP_H };
export const sizeOf = f => { const m = f && f.battle && f.battle.map; return m && m.w && m.h ? m : SMALL_FIELD; };
// How many squads a side may have in this battle, and how long it may take, both set by the field.
export const roomIn = b => b.maxFielded || (b.spec && b.spec.field && b.spec.field.squads) || MAX_FIELDED;
export const limitOf = b => (b && b.timeLimit) || (b && b.spec && b.spec.field && b.spec.field.minutes ? b.spec.field.minutes * 60 : BATTLE_TIME_LIMIT);
const within = (z, p) => p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h;
const ORDER_KEYS = Object.fromEntries(Object.entries(ORDERS).map(([type, o]) => ['Key' + o.key, type]));
// What means nothing on the map. There B raises troops, so that one is not in it.
const BATTLE_KEYS = new Set([...Object.keys(ORDER_KEYS), ...[...Object.values(SUPPORT_KEYS), KEYS.stop, KEYS.go, KEYS.floor, KEYS.lieutenant, KEYS.situation, KEYS.help, KEYS.radio, KEYS.radar].map(k => 'Key' + k), ...'0123456789'.split('').map(n => 'Digit' + n)].filter(k => k !== 'Key' + KEYS.forces));

// Our losses in one battle. Without word from the world only what the battle itself counted.
const casualties = ({ result }, change) => (change ? change.losses : { men: result.stats.blue.killed, wounded: result.stats.blue.wounded });
// What a battle nobody watched has cost, in one line: "Stenvale is lost. 10 men lost, 11 wounded. Task Force Castle falls back to Margrad."
export function outcome({ spec, result }, change) {
  const won = result.winner === 'blue', own = spec.attacker !== 'blue', hit = casualties({ result }, change);
  const cost = [hit.men && `${hit.men} ${hit.men === 1 ? 'man' : 'men'} lost`, hit.wounded && `${hit.wounded} wounded`, hit.aircraft && 'our helicopters shot down'].filter(Boolean).join(', ');
  return [won ? `${spec.name} ${own ? 'has held' : 'is ours'}.` : own ? `${spec.name} is lost.` : `The attack on ${spec.name} has failed.`, `${cost || 'No losses'}.`,
    ...((change && change.retreats) || []).map(r => (r.to ? `${r.name} falls back to ${r.to}.` : `${r.name} did not get out.`))].join(' ');
}

export class Game {
  constructor(canvas, uiRoot) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.camera = new Camera();
    this.regionView = new RegionView();
    this.audio = new GameAudio();
    this.world = null; this.worldView = null;
    this.fights = new Map();  // territoryId -> { battle, view, effects, territory, acc, away, idle, commanded, explicit, lent }
    this.replay = null;       // { unread, fight, result, moments, time, playing, speed, enemies, about, spot }
    this.debriefs = [];       // finished battles waiting to be read: { fight or saved, territory, name, winner, change, auto }
    this.restoring = null;    // battles being picked up: { name, done:0..1, work, then }
    this.speed = 1; this.paused = false; this.started = false; this.ended = false; this.menuOpen = false;
    this.shelf = new Shelf(); this.settings = this.shelf.settings();
    this.goArmed = false;     // new orders wait for the go-code
    this.cheats = {}; this.notes = []; this.salvos = []; this.airNews = []; this.waitForMe = true; this.heldBy = null; // the clock waits when a battle needs a decision
    this.armedSupport = null;
    this.forces = null; this.asked = 0; // the Forces screen: null, or what it was opened for, see openForces()
    this.box = null;          // the box around several task forces, on the screen
    this.view = {
      selected: new Set(), hoverSquad: null, hoverContact: null, goal: null, armed: null, armedSupport: null, armedAll: false, teams: null, drag: null, mouse: { sx: 0, sy: 0 }, posts: null, hid: new Set(),
      selectedGroup: null, selectedGroups: new Set(), selectedTerritory: null, groups: [], shopping: false, hoverPlan: null, planning: false, goCode: false, time: 0, dpr: 1, cue: null, aim: null, planLeft: {},
    };
    this.view.battles = [];
    this.ui = new UI(uiRoot, this.actions());
    this.input = new Input(canvas, this.handlers(), { edgePan: this.settings.edgePan, panels: uiRoot });
    this.audio.setVolume?.(this.settings.volume); this.audio.setMuted(this.settings.muted);
    this.last = 0; this.bare = false; this.warming = warmGround(); this.saveIn = SAVE_EVERY; this.busyAt = this.begunAt = this.movedAt = -1; this.slide = null;
    this.resize();
    addEventListener('resize', () => this.resize());
    const unlock = () => this.audio.unlock(); // at every click and key: it costs nothing while the sound runs, and brings it back when a call or another program has stopped it
    addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
    // The last moment before the page goes away.
    addEventListener('pagehide', () => this.save()); document.addEventListener('visibilitychange', () => this.save()); // and on the way back, to hear at once that another tab went on with it
    this.adopt(createWorld(this.randomSeed(), { size: 'small' })); this.showTitle(); // only there until the first campaign, so the quickest will do
    requestAnimationFrame(t => this.frame(t));
  }

  // ---------- set-up ----------
  resize() {
    const w = innerWidth, h = innerHeight;
    // Sharp, but never more pixels than a laptop can fill sixty times a second.
    const dpr = Math.max(1, Math.min(2, devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (w * h))));
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.view.dpr = dpr;
    const whole = this.camera.zoom <= this.camera.minZoom * 1.001;
    if (this.camera.resize) this.camera.resize(w, h); else { this.camera.w = w; this.camera.h = h; }
    if (whole && this.world) this.goHome(0);
  }
  randomSeed() { return (Date.now() % 900000) + 1000; }
  // The territory of a fight is that of its own world, which may not be the current one yet while a save is being opened.
  makeFight(battle, world = this.world) {
    const territory = world.territories.find(t => t.id === battle.spec.territoryId);
    // asked: the card about this battle has been answered. held: the clock has stood still for it. auto: it resolves itself. teams: the groups behind the
    // keys 1 to 9. his: the task forces you gave the lieutenant, for when he has had all of them for a while.
    return { battle, territory, view: new BattleView(battle), effects: new Effects(), acc: 0, away: 0, idle: 0, commanded: false, explicit: false, lent: false, asked: false, held: false, auto: false, teams: null, his: [] };
  }
  // A new battle, under the lieutenant until somebody says otherwise.
  newFight(spec, world = this.world, cheats = this.cheats) {
    const f = this.delegated(this.makeFight(new Battle(spec), world)); if (cheats.support) this.freeSupport(f, true); return f;
  }
  adopt(world, map = new WorldView(world), fights = [], unread = [], cheats = {}) {
    for (const f of [...this.fights.values(), ...this.debriefs.map(d => d.fight), this.replay && this.replay.fight]) if (f && f.view) f.view.dispose();
    this.fights = new Map(fights.map(f => [f.territory.id, f])); this.debriefs = unread; this.replay = this.returnTo = null;
    this.ended = this.warOver = this.closed = false; this.toldOther = -Infinity; this.world = world; this.worldView = map; this.camera.setLand(world); this.camera.hold(this.missionGround());
    this.slide = null; this.notes = []; this.salvos = []; this.airNews = []; this.heldBy = this.carried = this.dragged = null; this.cheats = { ...cheats, calm: !!(world.ai && world.ai.red && world.ai.red.asleep) };
    this.lastFight = this.fight = null; this.dropPlans(); this.view.selectedGroup = null; this.view.selectedGroups.clear(); this.view.selectedTerritory = null; this.view.hover = null; this.cards = 'null|null'; this.forces = this.box = null;
    this.goHome(0);
  }
  begin() {
    this.started = true; this.paused = this.menuOpen = false; this.forces = null; this.speed = 1; this.saveIn = 0; this.busyAt = this.view.time; // the first save comes at once
    const { title } = this.ui, focus = document.activeElement; if (title && title.isOpen) title.close();
    if (focus && focus.blur) focus.blur(); // or Space would press a button that is no longer there
  }
  // What the title offers: the campaign on the shelf, and the two it replaced, and a mission that was left halfway. page: 'mission' opens it at the choices for one.
  showTitle(page = null) {
    const { shelf } = this; this.started = this.paused = this.menuOpen = false; this.forces = null;
    this.ui.showTitle({ canContinue: !!shelf.get(SAVE_KEY), saved: summary(shelf.get(SAVE_KEY)), previous: summary(shelf.get(PREVIOUS_KEY)), older: summary(shelf.get(OLDER_KEY)), seed: this.randomSeed(), level: this.settings.level, size: this.settings.size, air: !!this.settings.air,
      mission: missionSummary(shelf.get(MISSION_KEY)), choices: missionOptions(this.settings.mission), cheats: !!this.settings.cheats, ...(page ? { page } : {}) });
  }
  set(key, value) { this.settings[key] = value; this.shelf.keepSettings(this.settings); }

  // ---------- saving ----------
  // Only between frames or at the very end of one: then no event is still on its way from the world to a battle. False when another tab has written since.
  save() {
    if (!this.started || this.closed) return true; const key = this.mission ? MISSION_KEY : SAVE_KEY;
    if (this.shelf.newer(key)) { if (this.view.time - this.toldOther >= TELL_AGAIN) { this.toldOther = this.view.time; this.ui.toast(OTHER_TAB, 'warn'); } return false; }
    const unread = [this.replay && this.replay.unread, ...this.debriefs].filter(Boolean)
      .map(d => ({ ...(d.saved ||= { ...packBattle(d.fight.battle), name: d.name, winner: d.winner, change: d.change, loud: d.loud }), card: d.card }));
    const text = JSON.stringify(pack({ world: this.world, fights: [...this.fights.values()].map(packFight), unread, at: this.fight && !this.replay ? this.fight.territory.id : null, cheats: this.cheats }));
    const pace = ([...this.fights.values()].find(f => f.pace && this.asking(f)) || {}).pace || this.speed; if (!this.replay && pace !== this.settings.pace) this.set('pace', pace); // the speed he chose is his, like the volume, and still there when he comes back
    if (this.shelf.set(key, text) || this.toldNoSaves) return true;
    this.toldNoSaves = true; this.ui.toast(`This browser does not keep saves. Your ${this.mission ? 'mission' : 'campaign'} is lost when you close the page.`, 'bad'); return true;
  }
  // Everything is read and rebuilt first. Only when all of it stands does the new world take the place of the old one.
  // key: the campaign, or the mission that was left halfway.
  continueGame(key = SAVE_KEY) {
    let kept, map; const single = key === MISSION_KEY, giveUp = err => {
      console.error(err); if (single) this.shelf.drop(key); else this.shelf.setAside(); this.showTitle();
      this.ui.toast(single ? 'That mission could not be opened. Start a new one.' : 'That save could not be opened. It has been set aside.', 'bad');
    };
    try { kept = openSave(this.shelf.open(key)); map = new WorldView(kept.world); } catch (err) { giveUp(err); return; }
    this.restore(kept.world.territories.find(t => t.battleId)?.name || '', this.bringBack(kept), ({ fights, again }) => {
      this.adopt(kept.world, map, fights, (kept.sameRules ? kept.unread : []).map(rec => ({ saved: rec, territory: kept.world.territory(rec.territoryId), name: rec.name, winner: rec.winner, change: rec.change, loud: rec.loud, card: rec.card || null })), kept.cheats);
      this.begin(); this.speed = this.settings.pace || 1; this.paused = single ? fights.some(f => f.battle.phase === 'live') : fights.some(f => !this.asking(f)) || kept.world.time <= START_HOUR; // a war whose clock you never started still waits for you, and a battle you have not answered brings its card, which holds the clock itself
      // Back to where the player was, or else to the battle he commanded.
      const back = this.fights.get(kept.at) || fights.find(f => f.commanded || single); if (back) this.frameBattle(back.territory, 0);
      // What was fought by other rules cannot be played again, neither to go on with nor to look back at.
      const gone = !kept.sameRules && kept.unread.length, news = [again.length && `${again.join(' and ')} ${again.length > 1 ? 'start' : 'starts'} again from deployment.`, gone && `${gone > 1 ? 'The debriefs' : 'The debrief'} of ${listText(kept.unread.map(rec => rec.name || rec.spec.name))} can no longer be played.`].filter(Boolean).join(' ');
      if (news) this.ui.toast(`The game has changed since you saved. ${news}`, 'warn');
    }, giveUp);
  }
  *bringBack({ world, fights, sameRules, cheats }) {
    const out = [], again = [], total = fights.reduce((n, r) => n + r.tick + 200, 1); let before = 0; // a new battlefield takes as long as 200 ticks
    for (const rec of fights) {
      const fight = sameRules ? yield* this.rerun(rec, world, part => (before + part * (rec.tick + 200)) / total) : null; before += rec.tick + 200;
      if (fight) out.push(Object.assign(fight, flagsOf(rec)));
    }
    // What could not be brought back starts again from its opening, with everybody who has arrived since. So do the battles of older saves.
    for (const t of world.territories) if (t.battleId && !out.some(f => f.territory === t)) {
      const f = this.newFight(world.battleSpec(t.id), world, cheats), was = fights.find(r => r.territoryId === t.id); out.push(f); again.push(t.name);
      if (was && was.commanded) { f.battle.command('blue', { type: 'delegate', on: false }); f.commanded = true; } // he led it himself, so it does not come back with the lieutenant in command
      yield before / total;
    }
    return { fights: out, again };
  }
  // One battle, played again up to where it stood. Its scars are kept, its noise is not. Null when it came out differently.
  *rerun(rec, world, share = part => part) {
    let fight = null; const work = rebuild(rec, {
      watch: battle => { fight = this.makeFight(battle, world); }, // before the first shot: the view remembers the ground as it was
      hear: events => { fight.effects.consume(this.scars(events), fight.battle); fight.effects.clear(); },
    });
    for (;;) {
      let s; try { s = work.next(); } catch (err) { console.error(err); return null; } // one bad battle does not cost you the campaign
      if (s.done) return s.value ? fight : null; this.restoring.name = rec.spec.name; yield share(s.value);
    }
  }
  // Work that takes longer than a frame. then(result) runs when it is done, failed(error) when it throws.
  restore(name, work, then, failed) { this.restoring = { name, done: 0, work, then, failed }; this.stepRestore(0); }
  stepRestore(ms) {
    const r = this.restoring, until = performance.now() + ms; let s;
    try { do { s = r.work.next(); if (!s.done) r.done = s.value; } while (!s.done && performance.now() < until); }
    catch (err) { this.restoring = null; this.ui.showRestoring?.(null); r.failed(err); return; }
    this.ui.showRestoring?.(s.done ? null : { name: r.name, done: r.done });
    if (s.done) { this.restoring = null; r.then(s.value); }
  }

  // ---------- a single mission ----------
  // One battle, and no world around it: { place, role, size, troops, enemy, light, seed, at }, or null in a campaign. See world/mission.js.
  get mission() { return (this.world && this.world.mission) || null; }
  missionGround() { const m = this.mission, t = m && this.territory(m.at), field = m && FIELDS[m.size]; return t ? { x: t.x, y: t.y, w: field.w / M_PER_WU, h: field.h / M_PER_WU } : null; }
  // Straight to the ground where the squads are placed. You lead them, unless you leave it to the lieutenant there.
  startMission(options = {}) {
    if (this.restoring) return; this.save(); const choice = missionOptions(options), world = createMission({ ...choice, seed: Number(options.seed) || this.randomSeed() }), f = this.newFight(world.battleSpec(world.mission.at), world, {});
    this.ui.reset?.(); this.set('mission', choice); this.shelf.open(MISSION_KEY); f.battle.command('blue', { type: 'delegate', on: false }); f.commanded = f.asked = true;
    this.adopt(world, new WorldView(world), [f]); this.begin(); this.frameBattle(f.territory, 0);
  }
  // The debrief has been read: once more with the same choices, back to the choices, or to the title. The mission is over, so its save goes.
  leaveMission(how = 'title') {
    const choice = this.mission; this.closed = true; this.shelf.finish(MISSION_KEY); if (this.replay) { this.replay.fight.view.dispose(); this.replay = null; } this.debriefs = []; this.returnTo = null; this.busyAt = this.view.time; this.dropPlans();
    if (how === 'again') this.startMission({ ...choice, seed: null }); else this.showTitle(how === 'another' ? 'mission' : null);
  }

  // ---------- where are we looking ----------
  territory(id) { return this.world.territories.find(t => t.id === id) || null; }
  nearestTerritory() {
    let best = null, bd = Infinity;
    for (const t of this.world.territories) { const d = dist(t.x, t.y, this.camera.x, this.camera.y); if (d < bd) { bd = d; best = t; } }
    return best;
  }
  locate() {
    const t = this.nearestTerritory(), a = layerAlphas(this.camera, sizeOf(this.replay ? this.replay.fight : t && this.fights.get(t.id)));
    const half = Math.max(this.camera.w, this.camera.h) / this.camera.zoom / 2;
    const near = t && dist(t.x, t.y, this.camera.x, this.camera.y) < half + REGION_W / 2;
    this.alphas = a; this.here = near && a.region > 0.01 ? t : null;
    const shown = this.replay ? this.replay.fight : this.here && this.fights.get(this.here.id);
    const before = this.lastFight; this.fight = shown && a.battle > 0.35 && (this.replay || !this.mission || !shown.auto) ? shown : null; // a mission that resolves itself is only looked at
    if (this.fight && this.fight !== before) { this.lastFight = this.fight; if (before) this.dropPlans(); }
    this.mode = this.fight ? 'battle' : a.region > 0.5 && this.here ? 'region' : 'world';
  }
  // Selection, armed orders and the go-code belong to one battle and never travel to the next.
  dropPlans() {
    const v = this.view; v.selected.clear(); v.hoverSquad = v.hoverContact = v.hoverPlan = null; v.drag = null;
    this.setArmed(null); this.setSupport(null); this.goArmed = v.goCode = false; v.cue = v.posts = null;
  }
  toField(sx, sy) { const x = battleTransform(this.camera, this.fight.territory, sizeOf(this.fight)); return { x: (sx - x.ox) / x.scale, y: (sy - x.oy) / x.scale }; }

  // A spot on a battlefield, in units of the world map.
  onMap(f, p) { const { w, h } = sizeOf(f); return { x: f.territory.x + (p.x - w / 2) / M_PER_WU, y: f.territory.y + (p.y - h / 2) / M_PER_WU }; }

  // ---------- battles ----------
  startFight(spec) {
    const known = this.fights.get(spec.territoryId); if (known && known.battle.spec.id === spec.id) return;
    const f = this.newFight(spec); this.fights.set(spec.territoryId, f);
    if (!this.started) return;
    if (this.fight) { this.alarm(`Contact at ${f.territory.name}.`, 'contact'); return; } // nobody can see the card from in there
    f.pace = this.speed; this.speed = 1; this.audio.ui('alert'); // time to look at the map, but never a change of pace in the middle of another battle
  }
  delegated(f) { f.battle.command('blue', { type: 'delegate', on: true }); return f; }
  // squads: whom the order is for. When he leads only some task forces, you take back those that get an order, and he keeps the rest.
  takeCommand(f, squads = null) {
    const b = f.battle; f.auto = false;
    if (b.sides.blue.delegated) {
      const back = f.lent ? f.his : []; b.command('blue', { type: 'delegate', on: false }); f.his = []; // he was minding it for you, and some of it was his before that
      for (const id of back) if (!(squads || []).some(s => (s.groupId ?? null) === id)) this.giveForce(f, id, true); this.ui.toast(f.his.length ? 'You have command again.' : 'You have command.', 'good');
    } else for (const id of new Set((squads || []).filter(s => isLed(b, s)).map(s => s.groupId ?? null))) { this.giveForce(f, id, false); this.ui.toast(`You lead ${this.forceName(id)}.`, 'good'); }
    f.commanded = true; f.explicit = f.lent = false;
  }
  forceName(id) { const g = this.world.groups.find(q => q.id === id); return g ? short(g.name) : 'these squads'; }
  // One task force to the lieutenant, or back to you.
  giveForce(f, id, on) {
    const b = f.battle, ids = b.squadsOf('blue').filter(s => inAction(s) && (s.groupId ?? null) === id).map(s => s.id), r = b.command('blue', { type: 'delegate', on, squadIds: ids });
    if (r.ok) f.his = leaderOf(b) === 'him' ? [] : forcesIn(b).filter(q => q.squads.some(inAction) && leaderOf(b, q.squads) === 'him').map(q => q.id); return r;
  }
  // The answer to a battle card: the clock goes on when it was only waiting for this.
  answered(f) { f.asked = true; if (this.heldBy === f.territory.id) { this.heldBy = null; this.paused = false; } }
  // On the world map a card asks who takes a new battle, and the clock waits for the answer, once for every battle. From
  // inside another battle nobody sees that card. There the tab counts down, and the card comes back with the map.
  waitForAnswer() {
    if (this.fight) this.answered(this.fight); // going there is an answer too
    if (this.fight || this.headedFor()) {
      if (this.heldBy) { const f = this.fights.get(this.heldBy); this.heldBy = null; this.paused = false; if (f) f.held = false; }
      return;
    }
    if (!this.waitForMe || !this.started || this.paused || this.forces || this.replay || this.ended) return;
    const f = [...this.fights.values()].find(q => this.asking(q) && !q.held); if (f) { f.held = true; this.paused = true; this.heldBy = f.territory.id; }
  }
  // The player starts or stops the clock himself. That is no answer to a card, but it no longer holds him up.
  ownClock() { this.heldBy = null; for (const f of this.fights.values()) f.held = true; }
  asking(f) { return f.battle.phase === 'deploy' && !f.asked && !f.auto; }
  // Is the lieutenant counting down to start this battle without you? Also when you let the clock run on and leave the card where it is.
  counting(f) { return f.battle.phase === 'deploy' && f !== this.fight && (f.asked || !this.waitForMe || !!this.fight || (f.held && !this.paused && this.heldBy !== f.territory.id)); }
  handOver(f) {
    this.answered(f); f.his = []; f.explicit = true; f.commanded = f.lent = false; this.delegated(f);
    if (f.battle.phase === 'deploy') f.battle.command('blue', { type: 'begin' });
  }
  // Nothing here needed your attention after all: on at the speed you had chosen.
  keepPace(f) { if (f.pace && !this.fight) this.speed = f.pace; f.pace = 0; }
  spectate(f) { this.handOver(f); this.paused = false; this.frameBattle(f.territory); }
  autoResolve(f) {
    if (f.auto || f.battle.phase === 'over') return; this.handOver(f); f.auto = true; this.saveIn = 0; if (this.fight !== f) f.view.shut(); this.keepPace(f); if (this.mission) this.paused = false; // nothing else is waiting here
    if (this.fight === f) { this.view.selected.clear(); this.zoomOut(); }
  }
  // Fights on as fast as the machine can without the game stuttering, also while the world stands still.
  runAuto() {
    if (!this.started || this.replay || this.restoring || this.menuOpen || this.forces || this.ended) return;
    const list = [...this.fights.values()].filter(f => f.auto), ms = (this.fight ? AUTO_MS : AUTO_MAP_MS) / list.length;
    for (const f of list) {
      const b = f.battle, until = performance.now() + ms;
      while (b.phase === 'live' && performance.now() < until) { b.step(); if (b.events.length > 400) this.autoEvents(f, b.drainEvents()); }
    }
  }
  // Of a battle that resolves itself only the scars are kept, for when you take command after all, and the shells on the world map.
  autoEvents(f, events) { this.salvosIn(f, events); f.effects.consume(this.scars(events), f.battle); f.effects.clear(); }
  stepFight(f, dt, real) {
    const b = f.battle, watching = this.fight === f; if (f.auto) return;
    if (b.phase === 'deploy') {
      if (watching) f.idle = 0;
      else if (this.counting(f) && (f.idle += real) > AUTO_BEGIN) {
        this.delegated(f); b.command('blue', { type: 'begin' }); f.lent = f.commanded; f.commanded = false;
        this.alarm(`Your lieutenant has started the battle at ${f.territory.name}.`, 'contact');
      }
      return;
    }
    if (b.phase !== 'live') return;
    f.away = watching ? 0 : f.away + real;
    if (watching && f.lent) this.takeCommand(f); // he was only minding it for you
    if (f.commanded && !f.explicit && f.away > LIEUTENANT_AFTER && !b.sides.blue.delegated) {
      this.delegated(f); f.commanded = false; f.lent = true;
      this.ui.toast(`Your lieutenant took over at ${f.territory.name}.`, 'info');
    }
    f.acc = Math.min(f.acc + dt, 1);
    while (f.acc >= TICK && b.phase === 'live') { b.step(); f.acc -= TICK; }
  }
  // Every battle can be read afterwards, but only one you were watching opens its debrief by itself.
  finishFight(f) {
    const { result } = f.battle, t = f.territory, watching = !!this.mission || (this.fight === f && !f.auto), { change = null } = this.world.applyResult(result) || {};
    const d = { fight: f, territory: t, name: t.name, winner: result.winner, change, loud: watching, card: null };
    this.fights.delete(t.id); this.debriefs = this.debriefs.filter(q => q.loud || q.territory !== t); this.debriefs.push(d); this.saveIn = 0;
    if (watching) return;
    if (this.fight === f) { this.fight = null; this.dropPlans(); }
    f.view.dispose(); f.view = f.effects = null; // a battle to be read later keeps its record, not its paintings
    const others = this.debriefs.filter(q => !q.loud); if (others.length > KEEP_UNREAD) this.debriefs.splice(this.debriefs.indexOf(others[0]), 1);
    // A battle that resolved itself reports on a card at the bottom of the world map. Everything else, and everybody who cannot see that card, gets a line.
    if (f.auto) { const { men, wounded, aircraft = 0 } = casualties(f.battle, change); d.card = { men, wounded, aircraft, theirs: result.stats.red.killed }; }
    if (!f.auto || this.fight) this.ui.toast(outcome(f.battle, change), result.winner === 'blue' ? 'good' : 'bad');
  }
  openDebrief(d) {
    d.card = null; if (d.fight) { this.showDebrief(d); return; }
    const gone = () => { this.debriefs = this.debriefs.filter(q => q !== d); this.returnTo = null; if (this.mission) this.leaveMission(); this.ui.toast(`The game has changed since. The record of ${d.name} can no longer be played.`, 'warn'); };
    this.restore(d.name, this.rerun(d.saved, this.world), f => { if (f) { d.fight = f; this.showDebrief(d); } else gone(); }, err => { console.error(err); gone(); });
  }
  showDebrief(d) {
    const { fight, change, territory } = d, { battle } = fight, result = battle.result, moments = debrief(battle);
    fight.view ||= new BattleView(battle); this.debriefs = this.debriefs.filter(q => q !== d);
    this.replay = { unread: d, fight, result, moments, time: 0, playing: false, speed: 2, enemies: true, about: null, spot: null, sample: null };
    this.dropPlans(); if (this.mission) this.ui.clearToasts?.(); this.ui.showDebrief({ battle, result, moments, territory, change: this.mission ? null : change, mission: this.mission }, how => this.closeReplay(how));
    this.frameBattle(territory, 0.8);
  }
  closeReplay(how) {
    if (!this.replay) return; if (this.mission) { this.leaveMission(how); return; }
    this.replay.fight.view.dispose(); this.replay = null; this.speed = 1; this.saveIn = 0; this.busyAt = this.view.time;
    const back = this.returnTo; this.returnTo = null;
    if (back && this.fights.has(back.territory.id)) { this.frameBattle(back.territory, 0.8); this.paused = true; } // you left a live battle to read this
    else if (!this.debriefs.some(d => d.loud)) this.zoomOut();
  }

  // ---------- frame ----------
  frame(now) {
    requestAnimationFrame(t => this.frame(t));
    const real = Math.min(MAX_CATCHUP, (now - (this.last || now)) / 1000); this.last = now;
    this.guard(() => this.update(real)); if (!this.restoring) this.guard(() => this.draw(real)); this.guard(() => this.refresh()); // while a battle is being picked up the picture stands still, and all time goes there
  }
  // One failing part must not freeze the others; each distinct error is logged once.
  guard(fn) {
    try { fn(); } catch (err) {
      const key = String(err && err.stack).slice(0, 300);
      if (!(this.seenErrors ||= new Set()).has(key)) { this.seenErrors.add(key); console.error(err); }
    }
  }
  update(real) {
    const v = this.view;
    v.time += real; this.camera.update(real); this.straighten(); this.locate(); this.evenOut(); if (this.forces && (this.fight || this.headedFor())) this.openForces(false); this.waitForAnswer();
    if (this.restoring) this.stepRestore(RESTORE_MS);
    const running = this.started && !this.paused && !this.forces && !this.replay && !this.ended && !this.restoring, dt = running ? real * this.speed : 0;
    if (this.fight) this.fight.teams ||= firstTeams(this.fight.battle); v.teams = this.fight ? this.fight.teams : null;
    if (this.fight && !this.replay) for (const id of v.selected) { const q = this.fight.battle.squad(id); if (!q || !q.active) v.selected.delete(id); }
    v.still = !running; v.pace = !running ? 0 : this.speed * WORLD_HOURS_PER_SEC * (!this.fight ? 1 : this.fight.battle.phase === 'deploy' ? 0 : WORLD_PACE); // hours of the world in a second, for what flies over the map
    v.planning = this.paused; v.shopping = !!this.forces; v.groups = this.world.groups; v.battles = [...this.fights.values()].map(f => f.battle);
    if (running) {
      // The world waits while you are placing your squads, so planning never costs you the campaign. Around a single mission nothing happens at all.
      if (this.mission) { /* only its battle runs */ } else if (!this.fight) this.world.step(dt);
      else if (this.fight.battle.phase !== 'deploy') this.world.step(dt * WORLD_PACE);
      for (const f of [...this.fights.values()]) this.stepFight(f, dt, real);
    }
    this.runAuto();
    this.applyCheats();
    this.worldEvents(this.world.drainEvents()); if (this.world.air) this.tellAir();
    for (const f of [...this.fights.values()]) this.battleEvents(f, real);
    v.fightState = {}; for (const f of this.fights.values()) v.fightState[f.territory.id] = battleState(f.battle, { auto: !!f.auto }); // the colour of each battle, for the map as well
    for (const d of this.debriefs) v.fightState[d.territory.id] ||= d.winner === 'blue' ? 'won' : 'lost';
    v.planLeft = {}; for (const f of this.fights.values()) if (this.counting(f)) v.planLeft[f.territory.id] = Math.max(0, AUTO_BEGIN - f.idle);
    if (this.replay) this.stepReplay(real); else if (this.started && !this.restoring) this.whatIsNext();
    v.expected = this.fight && !this.replay ? this.expected(this.fight) : [];
    this.readCue(); this.readHid();
    if ((this.saveIn -= real) < 0) { this.saveIn = SAVE_EVERY; this.save(); }
    this.paintAhead();
    this.audio.update(real, { battle: this.fight && !this.replay ? this.fight.battle : null, camera: this.camera, territory: this.here, world: this.world, mode: this.mode, paused: this.paused, replay: !!this.replay });
  }
  // Debriefs first, then the end of the war. Neither may come between you and a battle you are fighting.
  whatIsNext() {
    const first = this.debriefs.find(d => d.loud), live = [...this.fights.values()].filter(f => f.battle.phase === 'live');
    if (first) { if (!(this.fight && this.fight.battle.phase !== 'over') && !this.headedFor()) this.openDebrief(first); return; }
    if (!this.world.over) return;
    if (this.ended) { // the save goes when the last screen has been read, so a reload before that shows it again
      if (!this.closed && this.ui.end && !this.ui.end.isOpen) { this.closed = true; this.shelf.finish(SAVE_KEY); }
      return;
    }
    if (live.some(f => f.auto)) return; // a few seconds, and its dead belong on the last screen
    const mine = live.find(f => f === this.fight || f.commanded);
    if (mine) { if (!this.warOver) { this.warOver = true; this.ui.toast(`The war is decided. Finish your battle at ${mine.territory.name} first.`, 'info'); } return; }
    this.ended = true; this.showEnd(); this.audio.sting?.(this.world.over.winner === 'blue' ? 'won' : 'lost');
  }
  showEnd() { this.ui.showEnd({ ...this.world.over, world: this.world }); }
  // While the player looks at the world map, paint the places they will probably visit next: the field of a battle that waits for an answer or that the camera flies to, and the countryside.
  paintAhead() {
    if (this.warming && this.warming.next().done) this.warming = null;
    if (this.started && this.alphas.battle < 0.01 && !this.replay && !this.restoring) { const to = this.headedFor(), f = to || [...this.fights.values()].find(q => this.asking(q)); if (f && !f.auto) f.view.ahead(to ? 7 : 4); }
    if (this.alphas.region > 0.01 || !this.started) return;
    const v = this.view, g = this.world.groups.find(x => x.id === v.selectedGroup), places = [...this.fights.values()].slice(0, 2).map(f => [f.territory, f.battle.map]);
    const chosen = this.territory(v.selectedTerritory || (g && g.territoryId)); if (chosen && !this.fights.has(chosen.id)) places.push([chosen, null]);
    for (const [t, map] of places) if (!this.regionView.prepare(this.world, t, map, 2.5)) return;
  }
  worldEvents(events) {
    if (this.mission) return; const log = [];
    for (const e of events) {
      if (e.t === 'air') { if (this.started) this.airNews.push({ e, at: this.view.time }); continue; }
      if (e.t === 'battle') this.startFight(e.spec);
      else if (e.t === 'danger') { if (this.started) this.alarm(e.text, 'bad'); }
      else if (e.t === 'recruit' && e.side === 'blue') { if (this.started) { this.noteFresh(e); this.chime('landed'); } }
      else if (e.t === 'transport' || e.t === 'bombard' || e.t === 'train' || e.t === 'works') this.news(e);
      else if (e.t === 'fire') { const f = this.fights.get(e.territoryId); if (f) f.battle.setFire(e.side, e.fire, e.points); }
      else if (e.t === 'reinforce') { const f = this.fights.get(e.territoryId); if (f) f.battle.reinforce(e.side, e.squads, e.edge); }
      if (this.started && e.t === 'headline' && e.tone === 'bad' && /supply convoy/i.test(e.text || '')) { this.ui.toast(e.text, 'bad'); this.note(e.territoryId, 'Convoy lost'); this.chime('alert'); } // the rest of the lorries travel without a word, you see them on the map
      if (e.text) log.push({ ...e, tone: e.tone || (e.t === 'battle' ? 'contact' : e.t === 'attrition' ? 'warn' : 'info'), source: 'world' });
    }
    if (log.length && this.started) this.ui.radio(log);
  }
  // The air war. As long as a Patriot's missile is on its way over the map nobody knows how it ends, so the words wait for the picture. In a battle
  // there is only word of what is fired at us, of what it hit and of a drone of ours that is lost. The radio has the rest.
  tellAir() {
    if (this.mode !== 'battle') for (const name of skyCues(this.world)) this.audio.ui(name);
    while (this.airNews.length) {
      const [{ e, at, seen }] = this.airNews, w = this.world, his = e.side === 'red', aloft = this.mode === 'world' && !this.replay && !this.forces;
      if (!seen) { this.airNews[0].seen = true; if (aloft && (e.what === 'shot' || e.what === 'lost')) droneShot(w, { townId: e.territoryId, side: e.side, hit: e.what === 'lost', from: (w.territories.filter(t => e.text.includes(`Patriot at ${t.name}`)).sort((a, b) => b.name.length - a.name.length)[0] || {}).id }); }
      if (aloft && (this.view.time === at || undecided(w, e.territoryId)) && this.view.time - at < 3) return; // the picture starts with the next frame
      this.airNews.shift(); const blind = skies(w).missiles.some(m => m.to === e.territoryId && m.end === 'unseen'), sent = e.what === 'sent' || (e.what === 'missile' && !his);
      const words = sent ? e.text : { drone: 'Enemy drone', missile: 'Missile', down: 'Shot down', hit: `${{ patriot: 'Patriot', battery: 'Howitzers', rockets: 'Rockets' }[e.unit] || 'Battery'} ${his ? 'lost' : 'destroyed'}`, closed: 'Runway closed', empty: blind ? 'Nobody saw it' : 'Missed', shot: 'Missed', lost: his ? 'Drone shot down' : 'Drone lost', ground: 'On the ground' }[e.what];
      const grave = his ? ['missile', 'hit', 'closed'].includes(e.what) : e.what === 'lost', quiet = !e.text || e.quiet || sent || (his && e.what === 'shot'); this.note(e.territoryId, words, his ? ['drone', 'missile', 'hit', 'closed'].includes(e.what) : ['lost', 'shot', 'down', 'ground'].includes(e.what));
      if (his && e.what === 'missile' && this.mode === 'world' && !this.fight && this.speed > 1) this.speed = 1; // an hour is five seconds at four times the speed. He can go faster again at once
      if (!quiet && (!this.fight || grave)) this.ui.toast(e.text, e.tone || 'info'); if (!sent) { if (his && e.what === 'missile') this.audio.ui('siren'); else if (e.what !== 'shot' && (!this.fight || grave)) this.chime(e.tone === 'bad' || e.tone === 'warn' ? 'alert' : e.tone === 'good' ? 'landed' : 'select'); }
      if (e.text) this.ui.radio([{ ...e, text: sent ? `${e.text.replace(/, an hour$/, '')} on its way to ${this.territory(e.territoryId).name}, an hour.` : e.text, tone: e.tone || 'info', source: 'world' }]);
    }
  }
  battleEvents(f, real) {
    const events = f.battle.drainEvents(), watching = this.fight === f; this.spotNewcomers(f);
    if (events.length && f.auto) this.autoEvents(f, events);
    else if (events.length) {
      this.salvosIn(f, events); f.effects.consume(watching ? events : this.scars(events), f.battle);
      this.audio.consume(events, { battle: f.battle, camera: this.camera, territory: f.territory, focused: watching });
      const radio = events.filter(e => e.t === 'radio' && e.side === 'blue')
        .filter(e => watching || e.tone === 'bad' || e.tone === 'good')
        .map(e => ({ ...e, territoryId: f.territory.id, place: f.territory.name, source: watching ? 'battle' : 'remote' }));
      if (radio.length) this.ui.radio(radio);
    }
    f.effects.update(this.paused || this.replay ? 0 : real * this.speed);
    if (f.battle.phase === 'over') this.finishFight(f);
  }
  // What is on its way, who shells which town, what the engineers have finished: a few words over the town and a sound, and a message when
  // something goes wrong. The radio has the whole story.
  news(e) {
    if (!this.started || e.side === 'red' && e.t !== 'bombard') return; const w = this.world, say = (text, sound) => { this.note(e.territoryId, text); this.chime(sound); };
    if (e.t === 'transport') {
      const v = w.transports.find(q => q.id === e.id), g = v && (v.groupId ? w.groups.find(q => q.id === v.groupId) : v.newGroup);
      if (e.what === 'sent') say(v && g && isDrone(v) ? `${g.name} is ready in ${shortHours(v.left)}` : `${g ? `${short(g.name)}: ` : ''}${v && v.squads.length ? plural(v.squads.length, 'squad') : v && v.men ? plural(v.men, 'new man', 'new men') : 'help'}${{ air: ' by plane', sea: ' by ship' }[v && v.by] || ''}${v ? `, ${shortHours(v.left)}` : ' on the way'}`, 'order');
      else { if (!this.fight || e.tone === 'bad') this.ui.toast(e.text, e.tone); say({ waiting: 'Fresh troops wait here', diverted: 'Fresh troops come here', lost: 'Fresh troops lost' }[e.what] || 'Fresh troops', e.tone === 'bad' ? 'alert' : 'deny'); }
    } else if (e.t === 'bombard') {
      const ours = e.side === 'blue'; if (e.phase === 'start') { if (!ours) this.ui.toast(e.text, 'bad'); say(ours ? 'Our guns open fire' : 'Under shell fire', ours ? 'shelling' : 'alert'); return; }
      if (e.tone === 'bad' || !this.inSight(e.territoryId)) this.ui.toast(e.text, e.tone); say(ours ? 'The guns have stopped' : 'The shelling is over', 'select'); // on the map the note is enough, and the radio has the numbers
    } else if (e.t === 'train') { if (e.tone === 'info') return; const up = e.up && e.up.length ? `, ${risenText(e.up)}` : ''; if (up && !this.fight && !this.inSight(e.territoryId)) this.ui.toast(e.text, e.tone); say(`${e.tone === 'good' ? 'Training done' : 'Training broken off'}${up}`, e.tone === 'good' ? 'landed' : 'deny'); }
    else if (e.tone === 'good') say(`Dug in: ${WORKS[(this.territory(e.territoryId).works || {}).level || 1].short}`, 'landed');
  }
  // Does he look at the world map, with this town on it, no panel over it and the radio open?
  inSight(id) {
    const t = this.territory(id), c = this.camera; if (!t || this.mode !== 'world' || this.replay || this.forces || this.ui.tidy.bare) return false; const p = c.toScreen(t.x, t.y), { top, rects } = this.panels();
    return p.x > 0 && p.x < c.w && p.y > top && p.y < c.h && !rects.some(r => p.x > r.x0 && p.x < r.x1 && p.y > r.y0 && p.y < r.y1);
  }
  // One sound for whatever happens in the same moment.
  chime(name) { if (this.view.time - (this.chimedAt ?? -9) < CHIME_GAP) return; this.chimedAt = this.view.time; this.audio.ui(name); }
  // Shells, rockets or aircraft on their way, for the world map: from whoever fires, or from the nearest airfield.
  salvo(f, kind) {
    const t = f.territory, S = f.battle.sides.blue, F = S.fire, jet = kind === 'airstrike', air = jet || kind === 'gunship', field = jet && this.world.held('blue').filter(q => q.kind === 'airfield').sort((a, b) => dist(a.x, a.y, t.x, t.y) - dist(b.x, b.y, t.x, t.y))[0];
    const list = (F && F[{ rockets: 'rockets', gunship: 'gunships' }[kind] || 'guns']) || [], who = list.find(g => kind === 'rockets' && g.squadId === (S.fired || []).at(-1)) || list.find(g => g.territoryId !== t.id) || list[0], from = jet ? field : who && this.territory(who.territoryId); if (!from) return;
    this.salvos = this.salvos.filter(s => this.view.time - s.at < s.life); this.salvos.push({ key: `${t.id}${this.view.time}`, from: { x: from.x, y: from.y }, to: { x: t.x, y: t.y }, air, at: this.view.time, life: 9 });
  }
  salvosIn(f, events) { for (const e of events) if (e.t === 'support' && e.side === 'blue' && e.kind !== 'recon') this.salvo(f, e.kind); }
  // What still shows when you come back to a battle later: damage, blood, bodies and wrecks.
  scars(events) { return events.filter(e => e.t === 'tile' || e.t === 'explosion' || e.t === 'casualty' || e.t === 'wreck'); }

  // ---------- who is on the way ----------
  note(territoryId, text, bad = false) {
    const t = this.territory(territoryId); if (!t) return; this.notes = this.notes.filter(n => this.view.time - n.at < NOTE_LIFE);
    if (this.notes.some(n => n.id === t.id && n.text === text)) return; const row = this.notes.filter(n => n.id === t.id).length; if (row < 4) this.notes.push({ id: t.id, x: t.x, y: t.y, text, bad, at: this.view.time, row });
  }
  // Replacements for several task forces in the same town are one line.
  noteFresh(e) {
    const text = e.text.replace(/\.$/, '').replace(/Task Force /g, ''), END = / takes? on replacements$/, was = END.test(text) && this.notes.find(n => n.id === e.territoryId && END.test(n.text) && this.view.time - n.at < NOTE_LIFE);
    if (was) { was.many = (was.many || 1) + 1; was.text = `${was.many} task forces take on replacements`; was.at = this.view.time; } else this.note(e.territoryId, text);
  }
  // Teams that were not there a moment ago get a ring around them for a while.
  spotNewcomers(f) {
    const mine = f.battle.squadsOf('blue'); f.known ||= new Set(mine.map(s => s.id)); f.fresh ||= new Map();
    for (const s of mine) if (!f.known.has(s.id)) { f.known.add(s.id); f.fresh.set(s.id, this.view.time); if (f.his.includes(s.groupId ?? null) && !isLed(f.battle, s)) this.giveForce(f, s.groupId ?? null, true); } // whoever joins a task force of the lieutenant is his too
    for (const [id, at] of f.fresh) if (!isNew(this.view.time - at)) f.fresh.delete(id);
  }
  // Seconds of play until a march of so many hours is over, as the clock runs while you command.
  marchTime(hours) { return hours / (WORLD_HOURS_PER_SEC * WORLD_PACE); }
  // Columns on the road to this battle, ours with their time and the enemy's as far as anyone reported them, and teams waiting to come in.
  columns(f) {
    const w = this.world, id = f.territory.id, b = f.battle, out = [];
    const { w: W, h: H } = sizeOf(f), gate = edge => { const e = b.map.exits.filter(x => x.edge === edge), m = e.find(x => !x.minor) || e[0], pos = m ? m.pos : edge === 'west' || edge === 'east' ? H / 2 : W / 2;
      return edge === 'west' ? { x: 0, y: pos } : edge === 'east' ? { x: W, y: pos } : edge === 'north' ? { x: pos, y: 0 } : { x: pos, y: H }; };
    const add = (key, side, from, title, note) => { const edge = from && w.link(id, from) && w.edge(id, from); if (edge) out.push({ key, side, edge, ...gate(edge), title, note }); };
    for (const g of w.groups) if (g.side === 'blue' && g.move && !g.inBattle && g.move.path && g.move.path[g.move.path.length - 1] === id)
      add(g.id, 'blue', g.move.path.length > 1 ? g.move.path[g.move.path.length - 2] : g.move.from, `${g.name}, ${g.squads.length} squad${g.squads.length === 1 ? '' : 's'}`, `here in ${mmss(this.marchTime(w.eta(g.id)))}`);
    for (const r of w.enemyReports) if (r.to === id && r.age < 3) { const t = w.territory(r.from || r.territoryId); if (t && t.neighbors.includes(id)) add(r.id, 'red', t.id, 'Enemy column', `reported ${r.strength === 'unknown' ? 'on the road' : r.strength}`); }
    const waiting = b.sides.blue.reserves || [], idle = b.squadsOf('blue').filter(s => s.active).length >= roomIn(b), edges = [...new Set(waiting.map(r => r.edge))];
    for (const edge of edges) { const n = waiting.filter(r => r.edge === edge).length; out.push({ key: `wait-${edge}`, side: 'blue', edge, ...gate(edge), title: `${n} more squad${n === 1 ? '' : 's'}${edges.length > 1 ? `, ${edge}` : ''}`, note: idle ? 'when there is room' : b.phase === 'deploy' ? 'after you begin' : 'coming in', idle }); } // idle: the field is full, so nobody is on his way
    return out;
  }
  // The sides from which he is coming to attack this town, as far as anybody told us, the main one first: [{ edge, sizes, age, road }]. sizes: one for
  // every reported column, 'light' to 'heavy' or 'unknown', and none when all we have is the direction. road: they are still on the march.
  expected(f) {
    const w = this.world, { spec } = f.battle, id = f.territory.id, columns = (spec.columns || {}).red || []; if (spec.attacker !== 'red') return [];
    const out = [{ edge: spec.entry.red, sizes: [], age: null, road: false }];
    for (const r of [...w.enemyReports].sort((a, b) => a.age - b.age)) {
      const here = columns.find(c => c.groupId === r.groupId), from = !here && r.to === id && r.age < 3 && (r.from || r.territoryId), edge = here ? here.edge : from && w.link(id, from) && w.edge(id, from); if (!edge) continue;
      let e = out.find(q => q.edge === edge); if (!e) out.push(e = { edge, sizes: [], age: null, road: true }); e.sizes.push(r.strength); e.age ??= r.age; if (here) e.road = false;
    }
    return out;
  }
  // Who can come to this battle, the quickest first. Guns and helicopters alone have no business on the field. covers: what a task force does for this
  // battle from where it stands, 'guns', 'rockets' or 'gunships', and stops doing as soon as it marches.
  helpers(f) {
    if (this.mission) return []; const w = this.world, id = f.territory.id, tubes = (f.battle.sides.blue || {}).tubes || [], covers = g => Object.entries(COVERS).filter(([kind]) => tubes.some(q => q.kind === kind && g.squads.some(s => s.id === q.id))).map(([, name]) => name);
    return w.groups.filter(g => g.side === 'blue' && w.fighters(g) && !g.inBattle && !g.retreating && !(g.move && g.move.path[g.move.path.length - 1] === id)).map(g => { const hours = this.hoursTo(g, id); return hours !== null && { id: g.id, name: g.name, squads: g.squads.length, covers: covers(g), hours, eta: mmss(this.marchTime(hours)) }; }).filter(Boolean).sort((a, b) => a.hours - b.hours).slice(0, 4);
  }
  // How long that task force would be on its way to this battle: the same sum as world.eta() makes once it has its orders, with the towns it has to take on
  // the way and what is left of the road it is on, so the number does not jump when you send it. Which way it turns on the road is as in the order to march.
  hoursTo(g, id) {
    const w = this.world, m = g.move && g.move.progress ? g.move : null, on = w.route('blue', m ? m.to : g.territoryId, id); if (!on) return null; let move;
    if (!m) move = on.path.length ? { from: g.territoryId, to: on.path[0], progress: 0, path: on.path } : null;
    else {
      const h = w.link(m.from, m.to).hours, back = w.route('blue', m.from, id), through = m.to === id || w.territory(m.to).owner === 'blue' ? 0 : 2.5;
      move = id !== m.to && back && !back.path.includes(m.to) && back.hours + m.progress * h < on.hours + (1 - m.progress) * h + through ? { from: m.to, to: m.from, progress: 1 - m.progress, path: [m.from, ...back.path] } : { from: m.from, to: m.to, progress: m.progress, path: [m.to, ...on.path] };
    }
    return move ? timing(w, { ...g, move, next: null }, id).h : 0;
  }
  // The field works here as far as we know them: our own, or what the map or the men have seen of theirs.
  dugIn(f) {
    const { spec } = f.battle, level = spec.works || 0; if (!level) return null; if (spec.attacker !== 'blue') return { ours: true, text: WORKS[level].short };
    const known = Math.min(level, (f.territory.works || {}).seen || 0), seen = [...new Set(((f.view && f.view.works) || []).filter(w => w.seen && w.side === 'red').map(w => w.name.toLowerCase()))].slice(0, 3);
    return known ? { ours: false, text: WORKS[known].short } : seen.length ? { ours: false, text: seen.join(', ') } : null;
  }
  // Cards for the bottom of the world map.
  calls() {
    const out = [];
    for (const f of this.fights.values()) {
      const b = f.battle, id = f.territory.id, name = f.territory.name;
      if (f.auto) out.push({ kind: 'running', id, name, time: b.time, done: b.time / limitOf(b), hits: b.sides.blue.casualties });
      else if (this.asking(f)) {
        const r = this.world.enemyReports.filter(x => x.territoryId === id || x.to === id).sort((x, y) => x.age - y.age)[0];
        const F = b.sides.blue.fire, dug = this.dugIn(f), columns = (b.spec.columns && b.spec.columns.blue) || [];
        out.push({ kind: 'ask', id, name, guns: F ? F.guns.length : null, rockets: F && F.rockets ? F.rockets.length : 0, gunships: F && F.gunships ? F.gunships.length : 0, attacking: b.spec.attacker === 'blue', squads: b.spec.forces.blue.length, columns: columns.length, edges: new Set(columns.map(c => c.edge)).size, shaken: b.spec.attacker === 'blue' && ((b.spec.shaken || {}).red || 0) > 0.1, works: dug ? dug.text : '', enemy: r && r.strength !== 'unknown' ? r.strength : null, left: this.counting(f) ? Math.max(0, AUTO_BEGIN - f.idle) : null, stopped: this.paused });
      }
    }
    for (const d of this.debriefs) if (d.card) out.push({ kind: 'done', id: d.territory.id, name: d.name, won: d.winner === 'blue', ours: d.card.men, theirs: d.card.theirs, wounded: d.card.wounded, aircraft: d.card.aircraft || 0 });
    const rank = { ask: 0, done: 1, running: 2 }; return out.sort((a, b) => rank[a.kind] - rank[b.kind]);
  }

  // ---------- cheats ----------
  // The world is saved whole, so it may be changed directly. A battle is saved as its commands, so what helps in a battle is a command too.
  cheat(name, on) {
    if (this.mission) { this.refuse('There are no cheats in a single mission.'); return; } if (this.cheats.off) { this.refuse('This campaign was started without cheats.'); return; }
    const w = this.world, mine = w.groups.filter(g => g.side === 'blue' && !g.inBattle); this.audio.ui('order');
    if (name === 'give') { w.sides.blue.points += 1000; this.ui.toast('1,000 points added.', 'good'); }
    else if (name === 'heal') {
      for (const g of mine) { for (const s of g.squads) { for (const m of s.soldiers) if (m.status === 'wounded') { m.status = 'ok'; delete m.due; } if (s.vehicle) s.vehicle = { hp: 1, immobile: false }; while (s.soldiers.length < crewSize(s.type)) s.soldiers.push(makeSoldier(w.rng, s.type)); } w.restock(g); }
      this.ui.toast('Every task force is at full strength, with full supplies and shells.', 'good');
    } else if (name === 'march') { const list = mine.filter(g => g.move); for (const g of list) g.move.progress = 0.9999; this.ui.toast(list.length ? 'They are there as soon as the clock runs.' : 'Nobody is on the road.', 'info'); }
    else if (name === 'win') { if (this.fight) { this.fight.battle.command('red', { type: 'withdraw' }); this.ui.toast('The enemy is leaving the field.', 'good'); } }
    else {
      this.cheats[name] = !!on; if (name === 'calm' && w.ai.red) w.ai.red.asleep = !!on; if (name === 'support') for (const f of this.fights.values()) this.freeSupport(f, on);
      if (name === 'points' && !on) w.sides.blue.points = Math.min(w.sides.blue.points, 1500);
    }
  }
  freeSupport(f, on) { f.battle.command('blue', { type: 'cheat', what: 'support', on: !!on }); }
  applyCheats() { if (this.cheats.points) this.world.sides.blue.points = 99999; }
  // Only for the eyes: what the simulation knows and believes stays as it was.
  revealed(fn, battle = null) {
    if (!this.cheats.reveal) return fn();
    const w = this.world, was = w.reports.blue, seen = battle && battle.visible.blue, dark = w.transports.filter(t => !t.seen); for (const t of dark) t.seen = true;
    w.reports.blue = w.groups.filter(g => g.side === 'red').map(g => { const n = g.squads.length; return { id: `x${g.id}`, groupId: g.id, territoryId: g.territoryId, x: g.x, y: g.y, strength: n < 5 ? 'light' : n < 8 ? 'medium' : 'heavy', age: 0, power: 0, to: g.move ? g.move.to : null, clear: true }; });
    if (battle) battle.visible.blue = new Set([...battle.soldiers.filter(s => s.side === 'red' && !['dead', 'down', 'gone', 'surrendered'].includes(s.state)), ...battle.vehicles.filter(v => v.side === 'red' && v.state !== 'destroyed' && v.state !== 'abandoned')].map(o => o.id));
    try { return fn(); } finally { w.reports.blue = was; for (const t of dark) t.seen = false; if (battle) battle.visible.blue = seen; }
  }
  headedFor() {
    const to = this.camera.flight; return (to && [...this.fights.values()].find(f => dist(f.territory.x, f.territory.y, to.x, to.y) < sizeOf(f).w / M_PER_WU && layerAlphas({ w: this.camera.w, h: this.camera.h, zoom: to.zoom }, sizeOf(f)).battle > 0.35)) || null;
  }
  stepReplay(real) {
    const r = this.replay, rec = r.fight.battle.recorder, before = r.time;
    if (r.playing) { r.time += real * r.speed; if (r.time >= rec.duration) { r.time = rec.duration; r.playing = false; } }
    r.sample = sampleReplay(rec, r.time);
    // A moment about a wrong report: that one report is on the map while you are at it.
    const m = r.about; if (m && (r.time < m.time - 8 || r.time > m.time + 14)) r.about = null;
    r.spot = r.about ? r.sample.contacts.map(c => [Math.min(dist(c.x, c.y, m.x, m.y), c.tx === null ? Infinity : dist(c.tx, c.ty, m.x, m.y)), c]).filter(q => q[0] < REPORT_NEAR).sort((a, b) => a[0] - b[0]).map(q => q[1])[0] || null : null;
    if (r.time > before && r.speed <= 2) this.replaySound(r, r.time - before);
  }
  // You hear what you see: every shot and every shell since the last frame, unless it is running too fast to follow.
  replaySound({ sample, enemies, fight }, passed) {
    const events = sample.shots.filter(s => s.age < passed && (enemies || s.side === 'blue')).map(s => ({ t: 'shot', weapon: 'rifle', ...s, vis: true }));
    for (const e of sample.explosions) if (e.age < passed) events.push({ ...e, t: 'explosion', vis: true });
    if (events.length) this.audio.consume(events, { battle: fight.battle, camera: this.camera, territory: fight.territory, focused: true, replay: true });
  }

  draw(real) {
    const { ctx, camera, view } = this, a = this.alphas;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.globalAlpha = 1; ctx.fillStyle = '#1c1f1a'; ctx.fillRect(0, 0, camera.w, camera.h);
    const shown = this.replay ? this.replay.fight : this.here && this.fights.get(this.here.id);
    // Layers that lie completely under another one are not drawn. That saves half of the work when you are close.
    const field = shown && this.fieldCovers(shown), land = field || (this.here && this.landCovers(this.here));
    if (a.world > 0.01 && !land) { ctx.save(); ctx.globalAlpha = a.world; this.drawMap(); ctx.restore(); }
    const own = shown && this.here && shown.territory.id === this.here.id ? shown : this.here && this.fights.get(this.here.id);
    if (this.here && a.region > 0.01 && !field) { ctx.save(); this.regionView.draw(ctx, camera, this.world, this.here, own ? own.battle.map : null, a.region, view); ctx.restore(); }
    if (shown && a.battle > 0.01) {
      const xf = battleTransform(camera, shown.territory, sizeOf(shown)), shake = this.replay || view.time < 0 ? null : shown.effects.sway(view.selected.size > 0 || !!view.armedSupport || !!view.armed, real);
      if (shake) { xf.ox += shake.x; xf.oy += shake.y; }
      ctx.save(); ctx.globalAlpha = a.battle;
      if (this.replay) { if (this.replay.sample) shown.view.drawReplay(ctx, xf, this.replay.sample, this.replay); }
      else {
        this.revealed(() => shown.view.draw(ctx, xf, view, real, shown.effects), shown.battle);
        if (this.fight === shown && !shown.auto) {
          const m = this.ui.margins(), frame = { left: m.left, right: camera.w - m.right, top: m.top, bottom: camera.h - m.bottom };
          drawColumns(ctx, xf, this.columns(shown).filter(c => !c.idle), frame, view.time, (shown.view.hits || []).filter(h => h.kind === 'squad').map(h => [h.x, h.y, h.x + h.w, h.y + h.h]));
          drawNewcomers(ctx, xf, [...shown.fresh || []].map(([id, at]) => { const s = shown.battle.squad(id); return { id, x: s.x, y: s.y, age: view.time - at }; }));
        }
      }
      ctx.restore();
    }
  }
  // The paper map with everything on it, and on top of that shells on their way to a battle, news, and the box you are dragging.
  drawMap() {
    const { ctx, camera, world, view } = this, now = view.time; this.revealed(() => this.worldView.draw(ctx, camera, world, view)); if (this.mode !== 'world') return;
    drawGuns(ctx, camera, world, view, this.salvos.map(s => ({ ...s, age: now - s.at })).filter(s => s.age < s.life)); drawNotes(ctx, camera, this.notes.map(n => ({ ...n, age: now - n.at })), this.worldView.forces.items.map(i => i.full || i.box).filter(Boolean), world);
    if (!this.box) return; const { x0, y0, x1, y1 } = this.box; ctx.save(); ctx.fillStyle = 'rgba(28,31,26,0.16)'; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    for (const [w, style] of [[4, 'rgba(28,31,26,0.7)'], [1.8, SELECTED]]) { ctx.lineWidth = w; ctx.strokeStyle = style; ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); } ctx.restore();
  }
  // Does the painted battlefield fill the screen, also when a shell shakes the picture? And does the countryside, whose edges are soft?
  fieldCovers(f) {
    const { territory, view } = f, { w, h } = sizeOf(f), m = 24 / this.camera.zoom; if (this.alphas.battle < 0.999 || !view || !view.terrain || !view.terrain.ready) return false;
    return this.spans(territory, w / M_PER_WU / 2 - m, h / M_PER_WU / 2 - m);
  }
  landCovers(t) {
    const s = this.regionView.current; if (this.alphas.region < 0.999 || !s || s.id !== t.id || !s.ready || s.fade < 1) return false;
    return this.spans(t, REGION_W / 2 - SOFT_EDGE, REGION_H / 2 - SOFT_EDGE);
  }
  spans(t, hw, hh) { const c = this.camera; return Math.abs(t.x - c.x) + c.w / 2 / c.zoom < hw && Math.abs(t.y - c.y) + c.h / 2 / c.zoom < hh; }
  refresh() {
    this.goAlong(); const { view, world, settings } = this, f = this.fight && !this.replay ? this.fight : null;
    this.revealed(() => this.ui.update({ calls: this.replay ? [] : this.calls(), cheats: this.cheats, columns: f ? this.columns(f) : [], helpers: f ? this.helpers(f) : [], expected: view.expected,
      mode: this.mode, world, battle: f && f.battle, battles: view.battles,
      territory: this.here || this.territory(view.selectedTerritory), view, speed: this.speed, paused: this.paused || !!this.forces, forces: this.forces, works: f ? this.dugIn(f) : null, muted: settings.muted, volume: settings.volume, tips: settings.tips, edgePan: settings.edgePan,
      clockText: this.clockText(), replay: this.replay, ended: this.ended,
      ground: f && f.battle.phase === 'deploy' && !this.camera.flight ? this.groundOnScreen(f) : null, foeUnder: f ? box => this.foeUnder(f, box) : null,
      waiting: this.debriefs.map(d => ({ territoryId: d.territory.id, name: d.name, winner: d.winner, change: d.change })), started: this.started, timeLimit: limitOf(f && f.battle), menuOpen: this.menuOpen,
      level: world.level || 'normal', size: world.size || 'small', standing: world.standing ? world.standing() : null, threats: world.threats ? world.threats() : [], planLeft: view.planLeft,
      restoring: this.restoring && { name: this.restoring.name, done: this.restoring.done },
      radar: f ? radarSight(this, f) : null,
    }));
    view.covers = this.ui.covers || []; view.panels = this.mode === 'world' && !this.ui.tidy.bare ? this.mapPanels : null; this.makeRoom();
  }
  alarm(text, tone) { this.ui.toast(text, tone); this.audio.ui('alert'); }
  refuse(text) { this.ui.toast(text, 'warn'); this.audio.ui('deny'); }
  clockText() {
    const own = this.mission && this.fights.get(this.mission.at), h = own ? battleHour(own.battle.spec, own.battle.time) : this.world.time, day = Math.floor(h / 24) + 1, m = Math.floor((h % 1) * 60);
    return `${this.mission ? '' : `Day ${day}`}  ${String(Math.floor(h % 24)).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  // ---------- orders ----------
  selectedSquads() { return this.fight ? [...this.view.selected].map(id => this.fight.battle.squad(id)).filter(s => s && s.active && s.side === 'blue') : []; }
  give(order, sx, sy, mods = {}, contactId = null, facing = null, spot = null) { // spot: where the men are when the mouse is on their plate
    const f = this.fight, squads = this.selectedSquads(); if (!f || !squads.length) return;
    this.takeCommand(f, squads);
    const at = this.toField(sx, sy), p = { ...(spot || (WALKS.has(order) && facing === null ? f.view.posts.about(at, order) : at)) }, { w: W, h: H } = sizeOf(f); p.x = clamp(p.x, 1, W - 1); p.y = clamp(p.y, 1, H - 1);
    // Fire and smoke go where you point. Whoever walks there gets a place of his own in the line.
    const places = WALKS.has(order) ? this.share(p, !!mods.shift, facing) : squads.map(squad => ({ squad, ...p })), posts = WALKS.has(order) ? foresee(f.battle, places, order, { facing, ground: f.view.asDrawn }) : [], went = new Set(); let refused = null;
    for (const { squad: s, x, y } of places) {
      const cmd = { type: 'order', squadIds: [s.id], order, x, y, queue: !!mods.shift };
      if (contactId) cmd.contactId = contactId;
      if (facing !== null) cmd.facing = facing;
      // Later legs of a queue follow by themselves: one go-code starts the whole plan.
      if (this.goArmed && !(mods.shift && (s.waiting || s.queue.some(o => o.goCode)))) cmd.goCode = 'A';
      const r = f.battle.command('blue', cmd); if (r.ok) went.add(s); else refused = r.reason;
    }
    if (went.size) f.view.posts.taken(posts.filter(a => went.has(a.squad))); if (refused) this.refuse(refused); else this.audio.ui('order');
    if (mods.shift) this.armedQueued = !!this.view.armed; else this.setArmed(null);
  }
  // The chosen squads divide a place: [{ squad, x, y, from }]. An order for later starts where the one before it ends. Whose share is a wall nobody pointed at
  // goes beside it: engineers would blow a hole in it.
  share(p, later, facing = null) {
    const f = this.fight, map = f.view.asDrawn || f.battle.map, at = map.buildingAt(p.x, p.y), wall = q => map.tile(q.x, q.y) === T.WALL, house = at >= 0 ? { room: roomFor(map, at), inside: (x, y) => map.buildingAt(x, y) === at } : null;
    const from = s => { const o = later ? s.queue[s.queue.length - 1] || (s.order && s.order.type !== 'hold' && !s.order.done ? s.order : null) : null; return o && Number.isFinite(o.x) && Number.isFinite(o.y) ? { id: s.id, type: s.type, kind: s.kind, facing: s.facing, x: o.x, y: o.y, later } : s; };
    return spread(this.selectedSquads().map(from), p, { ...sizeOf(f), facing, house }).map(({ squad: q, ...o }) => { const { x, y } = (q.kind !== 'vehicle' && wall(o) && !wall(p) && nearestOpen(map, o.x, o.y, 'inf', 14)) || o; return { squad: f.battle.squad(q.id), x, y, from: q.later ? q : undefined }; });
  }
  beginBattle() {
    const f = this.fight; if (!f) return;
    this.takeCommand(f); const r = f.battle.command('blue', { type: 'begin' }); if (!r.ok) { this.refuse(r.reason); return; }
    this.audio.ui('go'); this.saveIn = 0;
  }
  holdHere(order) {
    const f = this.fight; if (!f) return; this.takeCommand(f, this.selectedSquads());
    for (const s of this.selectedSquads()) f.battle.command('blue', { type: 'order', squadIds: [s.id], order, x: s.x, y: s.y });
    this.setArmed(null); this.audio.ui('order');
  }
  setArmed(order) { this.view.armed = order; this.view.aim = null; this.armedQueued = false; if (order) { this.setSupport(null); this.audio.ui('tick'); } this.cursor(); }
  setSupport(kind, all = false) { this.armedSupport = kind; this.view.armedSupport = kind; this.view.armedAll = !!kind && !!all && !!SUPPORT[kind].all; if (kind) { this.view.armed = this.view.aim = null; this.audio.ui('tick'); } this.cursor(); }
  // An order key. Defend and Ambush pressed twice mean: right where you stand.
  arm(type) {
    if (!this.selectedSquads().length) return this.refuse('Select a squad first.');
    if (this.view.armed === type && AIMED.has(type)) return this.holdHere(type);
    this.setArmed(this.view.armed === type ? null : type);
  }
  cursor() {
    const v = this.view, over = this.fight && !this.replay && !this.overEdge ? v.armed || this.armedSupport || (v.cue && v.cue.kind === 'fire') : false;
    this.canvas.style.cursor = over ? 'crosshair' : (this.mode === 'world' && v.hover) || (this.fight && (v.hoverPlan !== null || this.overEdge)) ? 'pointer' : 'default';
  }
  // What a right click would do now. Worked out every frame, because men and marks also move under a mouse that rests.
  readCue() {
    const v = this.view, f = this.fight, { sx, sy } = v.mouse, was = v.cue && v.cue.kind; v.cue = v.posts = null;
    if (f && !this.replay && !this.menuOpen && f.battle.phase !== 'over' && (this.input.mouse.over || v.aim) && !this.armedSupport && !v.drag && this.selectedSquads().length) {
      const p = v.aim ? null : f.view.pick(sx, sy), hit = p && p.kind === 'contact', at = (hit && p.at) || this.toField(sx, sy);
      if (f.battle.map.inside(at.x, at.y) && !(p && p.kind === 'edge') && f.battle.phase === 'live' && !v.armed) v.cue = { kind: hit ? 'fire' : 'move', contactId: hit ? p.id : null, x: at.x, y: at.y };
      v.posts = this.readPosts(f, at, p);
    }
    if ((v.cue && v.cue.kind) !== was) this.cursor();
  }
  // Whom a click would send where, for the marks at the mouse: { type, who, offer (only what the right button would do), facing, jobs, x, y }. null over an enemy or a
  // plate, over the chosen squad itself, and when the order sends nobody anywhere.
  readPosts(f, at, p) {
    const v = this.view, { aim, armed } = v, { shift } = this.input, { map, phase } = f.battle, placing = !armed && phase === 'deploy' && !shift, type = aim ? aim.order : armed || (placing ? 'deploy' : 'move'), { x, y } = aim || f.view.posts.about(at, type), facing = aim ? aim.facing : null;
    if (!WALKS.has(type) || !map.inside(x, y) || (p && (/contact|edge/.test(p.kind) || f.view.onPlate(v.mouse.sx, v.mouse.sy) || (!armed && (p.kind === 'plan' || v.selected.has(p.id))))) || (armed && this.armedQueued && !shift)) return null;
    return { type, who: [...v.selected].join(), offer: !armed, facing, x, y, jobs: placing ? this.rows(f, { x, y }).spots : this.share({ x: clamp(x, 1, map.w - 1), y: clamp(y, 1, map.h - 1) }, shift, facing) };
  }
  // Our squads that have been out of sight for a moment, as far as they know themselves: the sign on their plate and on their tile.
  readHid() {
    const v = this.view, f = this.fight, b = f && !this.replay && f.battle; v.hid = new Set(); if (!b || b.phase === 'over') return; recall(b, 'blue', f.view.asDrawn);
    f.hid = new Map(b.squadsOf('blue').filter(q => wellHidden(b, q)).map(q => [q.id, f.hid?.get(q.id) ?? v.time])); for (const [id, t] of f.hid) if (v.time - t >= UNSEEN) v.hid.add(id);
  }

  // ---------- the Forces screen ----------
  // want: { siteId, groupId, fresh }, all optional: where they should land, whom to add to, or a new task force. The clock stands still as long as it is open.
  openForces(open, want = {}) {
    const v = this.view, el = document.activeElement;
    if (!open) { if (!this.forces) return; this.forces = null; v.shopping = false; this.busyAt = v.time; if (el && el.blur) el.blur(); this.audio.ui('tick'); return; }
    if (!this.started || this.replay || this.restoring || this.menuOpen) return; if (this.mission) { this.refuse(NO_HELP); return; }
    if (this.ended) { this.ui.toast('The war is over.', 'info'); return; }
    if (this.fight || this.headedFor()) { this.ui.toast('Troops are raised on the world map. Press M to go there.', 'info'); return; }
    const g = this.ownGroup(), { siteId = null, groupId = null, fresh = false } = want || {};
    this.forces = { siteId, groupId: groupId || (!siteId && !fresh && g ? g.id : null), fresh: !!fresh, n: ++this.asked }; v.shopping = true; this.audio.ui('select');
  }

  // ---------- which task forces your orders go to ----------
  // view.selectedGroup is the last one chosen, and the one on the card. Panels may write it directly: the set follows it.
  evenOut() {
    const v = this.view, set = v.selectedGroups, ours = id => this.world.groups.some(g => g.id === id && g.side === 'blue');
    for (const id of set) if (!ours(id)) set.delete(id);
    if (v.selectedGroup && !ours(v.selectedGroup)) v.selectedGroup = [...set].pop() || null;
    if (!v.selectedGroup) set.clear(); else if (!set.has(v.selectedGroup)) { set.clear(); set.add(v.selectedGroup); }
  }
  chosen() { this.evenOut(); return this.world.groups.filter(g => this.view.selectedGroups.has(g.id)); }
  // add: it joins the others, or leaves them. The map keeps still then, because the next click is already on its way.
  chooseGroups(ids, add = false) {
    this.evenOut(); const v = this.view, set = v.selectedGroups, list = ids.map(id => this.world.groups.find(g => g.id === id && g.side === 'blue')).filter(Boolean);
    if (!add) set.clear(); const only = list.length === 1 && add && set.has(list[0].id); if (only) set.delete(list[0].id); else for (const g of list) { set.delete(g.id); set.add(g.id); }
    const last = this.world.groups.find(g => g.id === [...set].pop()); v.selectedGroup = last ? last.id : null; if (last) v.selectedTerritory = last.post ? last.post.to : last.territoryId; /* with a drone in the air: the town it looks at */ if (add) this.cards = this.cardsNow();
  }
  // From a key, a list or a tip. A drone brings no town card then when none was open: the map is what he needs now.
  pickForce(id, add = false) { const v = this.view, open = v.selectedTerritory; this.chooseGroups([id], add); const g = this.ownGroup(); if (!open && g && isDrone(g)) v.selectedTerritory = null; }
  // The town that came with a task force goes along when it marches on. The map keeps still: he has not asked for anything.
  goAlong() {
    const v = this.view, was = this.stood, g = this.world.groups.find(q => q.id === v.selectedGroup), at = g && (g.post ? g.post.to : g.territoryId); this.stood = g ? { id: g.id, at } : null; // of a drone in the air the town it looks at
    if (!g || !was || was.id !== g.id || was.at === at || v.selectedTerritory !== was.at) return;
    const still = this.cards === this.cardsNow(); v.selectedTerritory = at; if (still) this.cards = this.cardsNow();
  }
  letGo() { const v = this.view; v.selectedGroup = v.selectedTerritory = null; v.selectedGroups.clear(); }
  names(list) { return list.length > 3 ? `${list.length} task forces` : listText(list.map(g => short(g.name))); }

  // ---------- camera moves ----------
  frameBattle(t, seconds = 1.6) {
    const f = this.replay ? this.replay.fight : this.fights.get(t.id), { w: W, h: H } = sizeOf(f), { w, h } = this.camera, whole = Math.min(w * M_PER_WU / W, h * M_PER_WU / H) * 0.98; let zoom = whole;
    if (this.replay) { const { left = 0, bottom = 0 } = this.ui.debriefMargins?.() || {}; this.besideSheet(t, Math.min((w - left) * M_PER_WU / W, (h - bottom) * M_PER_WU / H) * 0.98, seconds); return; }
    const g = f && this.ownGround(f.battle); let x = t.x, y = t.y;
    if (g) { // panels cover the sides of the screen, and your own men should not start behind them
      const m = this.ui.margins(f.battle), fit = Math.min((w - m.left - m.right) * M_PER_WU / (g.x1 - g.x0), (h - m.top - m.bottom) * M_PER_WU / (g.y1 - g.y0)), near = Math.min(w * M_PER_WU / MAP_W, h * M_PER_WU / MAP_H) * 0.98;
      // A larger field starts as near as a small one always did, but never so near that some of them are out of sight. Task forces that start on two
      // sides are both in sight, so from a little higher up.
      const split = f.battle.phase === 'deploy' && f.battle.spec.attacker === 'blue' && (f.battle.sides.blue.zones || []).length > 1; zoom = clamp(fit, split ? whole * 0.5 : whole, Math.max(whole, near));
      const px = zoom / M_PER_WU;
      x -= inView(w / 2 + (g.x0 - W / 2) * px, w / 2 + (g.x1 - W / 2) * px, m.left, w - m.right) / zoom;
      y -= inView(h / 2 + (g.y0 - H / 2) * px, h / 2 + (g.y1 - H / 2) * px, m.top, h - m.bottom) / zoom;
    }
    this.camera.flyTo({ x, y, zoom }, seconds);
  }
  // What the tips must not cover while you place your squads, in pixels: [[x, y, w, h]]. The ground where men may stand, and in a defence, where that is
  // half of the map, the squads themselves.
  groundOnScreen(f) {
    const b = f.battle, { ox, oy, scale } = battleTransform(this.camera, f.territory, sizeOf(f)), own = b.sides.blue, box = (x, y, w, h) => [ox + x * scale, oy + y * scale, w * scale, h * scale];
    if (b.spec.attacker === 'blue' && own.zone) return (own.zones && own.zones.length ? own.zones : [own.zone]).map(z => box(z.x, z.y, z.w, z.h));
    return b.squadsOf('blue').filter(s => s.active).map(s => box(s.x - 6, s.y - 6, 12, 12));
  }
  // Is an enemy we see right now in this part of the screen? Only from what our men see, like everything else on it.
  foeUnder(f, [x, y, w, h], m = 10) {
    const b = f.battle, { ox, oy, scale } = battleTransform(this.camera, f.territory, sizeOf(f));
    for (const id of b.visible.blue) { const o = b.soldier(id) || b.vehicle(id); if (!o) continue; const sx = ox + o.x * scale, sy = oy + o.y * scale; if (sx > x - m && sx < x + w + m && sy > y - m && sy < y + h + m) return true; }
    return false;
  }
  // The middle of what the debrief leaves free.
  besideSheet(at, zoom, seconds) { const { left = 0, bottom = 0 } = this.ui.debriefMargins?.() || {}; this.camera.flyTo({ x: at.x - left / 2 / zoom, y: at.y + bottom / 2 / zoom, zoom }, seconds); }
  // Where your men are, or where they may be placed when they still have to walk in.
  ownGround(b) {
    const own = b.sides.blue, z = own.zone, squads = b.squadsOf('blue').filter(s => s.active);
    if (b.phase === 'deploy' && b.spec.attacker === 'blue' && z) { const all = own.zones && own.zones.length > 1 ? own.zones : [z], low = k => Math.min(...all.map(q => q[k])), high = (k, d) => Math.max(...all.map(q => q[k] + q[d])); return { x0: low('x'), y0: low('y'), x1: high('x', 'w'), y1: high('y', 'h') }; }
    if (b.phase === 'over' || !squads.length) return null;
    const xs = squads.map(s => s.x), ys = squads.map(s => s.y);
    return { x0: Math.min(...xs) - 8, y0: Math.min(...ys) - 8, x1: Math.max(...xs) + 8, y1: Math.max(...ys) + 8 };
  }
  // What covers the world map. In a battle the panels of the map are not there to be measured, so they are remembered.
  // Before they were ever shown, both columns count as full.
  panels() {
    const m = (this.ui.worldMargins && this.ui.worldMargins()) || { left: 0, right: 0, top: 0, bottom: 0 }, { w, h } = this.camera, { left, right, top } = m;
    if (m.bare) return { top, rects: [] }; // the player has hidden them all
    if (this.mode === 'world' && this.started && !this.replay && m.rects && m.rects.length) this.mapPanels = m.rects;
    return { top, rects: this.mapPanels || [{ x0: 0, y0: 0, x1: left, y1: h }, { x0: w - right, y0: 0, x1: w, y1: h }] };
  }
  // Where the map must lie so that these places are clear of the panels: [{ x, y, weight }]. It tries every spot within
  // reach. A place behind a panel costs its weight, a covered name or group symbol less, and a long slide costs a little too.
  clearOf(places, from) {
    const c = this.camera, { w, h } = c, { zoom } = from, { top, rects } = this.panels(), l = c.limits(zoom); let best = from, least = Infinity;
    const hidden = (x0, y0, x1, y1) => x0 < 0 || y0 < top || x1 > w || y1 > h || rects.some(r => x1 > r.x0 && x0 < r.x1 && y1 > r.y0 && y0 < r.y1);
    for (let i = -22; i <= 22; i++) for (let j = -10; j <= 10; j++) {
      const x = clamp(from.x + i * SLIDE_STEP / zoom, l.x0, l.x1), y = clamp(from.y + j * SLIDE_STEP / zoom, l.y0, l.y1); let cost = dist(x, y, from.x, from.y) * zoom * 0.005;
      for (const p of places) {
        const sx = (p.x - x) * zoom + w / 2, sy = (p.y - y) * zoom + h / 2;
        cost += hidden(sx - 15, sy - 15, sx + 15, sy + 15) ? p.weight : hidden(sx - 40, sy - (p.troops ? 62 : 20), sx + 40, sy + 32) ? p.weight * 0.4 : 0; if (cost >= least) break;
      }
      if (cost < least) { least = cost; best = { x, y, zoom }; }
    }
    return best;
  }
  // Our own capital comes first, then what is selected, where it is going and the towns next to it, then the enemy capital.
  placesOfInterest(whole) {
    const { world, view } = this, { blue, red } = world.sides, g = world.groups.find(x => x.id === view.selectedGroup), at = this.territory(g ? (g.post ? g.post.to : g.territoryId) : view.selectedTerritory); const goal = g && g.move ? g.move.path.at(-1) : null;
    const weight = t => Math.max(at && t === at ? 60 : t.id === goal ? 40 : at && at.neighbors.includes(t.id) ? 12 : 0, !whole ? 0 : t.id === blue.capitalId ? 100 : t.id === red.capitalId ? 6 : t.owner === 'blue' ? 2.5 : 1.5);
    return [...(g && g.move ? [{ x: g.x, y: g.y, weight: 20 }] : []), ...world.territories.map(t => ({ x: t.x, y: t.y, weight: weight(t), troops: world.groups.some(o => o.side === 'blue' && !o.move && o.territoryId === t.id) }))].filter(p => p.weight).sort((a, b) => b.weight - a.weight);
  }
  homeView() { const { land, minZoom, held } = this.camera; if (held) return { x: held.x, y: held.y, zoom: minZoom }; return this.clearOf(this.placesOfInterest(true), { x: land.w / 2, y: land.h / 2, zoom: minZoom }); }
  goHome(seconds) { this.unsettled = seconds ? 'home' : 'start'; this.home = this.homeView(); this.camera.flyTo(this.home, seconds); }
  zoomOut() { this.goHome(1.6); }
  // Zooming out past the end puts the map straight. Straight is where the panels leave it free, not the middle of the screen.
  straighten() { const c = this.camera; if (c.centring && !c.flight && this.started) this.goHome(0.6); }
  cardsNow() { return `${this.view.selectedGroup}|${this.view.selectedTerritory}`; }
  // Runs after the panels have been updated. When you arrive on the world map they can be measured, and when a card has just
  // opened the map slides until the place it is about, and every town next to it, can be seen.
  makeRoom() {
    const c = this.camera, cards = this.cardsNow(), bare = this.ui.tidy.bare; if (!this.started || this.replay) return;
    if (cards !== this.cards) { this.cards = cards; this.unsettled ||= 'card'; }
    if (bare !== this.bare) { this.bare = bare; this.unsettled = 'home'; } // panels hidden or back: straight is somewhere else now
    if (!this.unsettled || c.flight || this.input.press || this.forces) return; // never under a hand that is dragging
    // Whoever is still pointing at the map may want the counter next to it as well. It keeps still until his hand does.
    if (this.unsettled === 'card' && this.mode === 'world' && this.input.mouse.over && (this.input.shift || this.view.time - this.movedAt < SLIDE_AFTER)) return;
    const why = this.unsettled; this.unsettled = null; if (this.mode !== 'world') return;
    // home: where the game last put the map. Anywhere else the player has taken it in his own hands, and only a card may move it.
    const ours = dist(c.x, c.y, this.home.x, this.home.y) * c.zoom <= 2 && Math.abs(c.zoom / this.home.zoom - 1) < 0.01; if (why !== 'card' && !ours) return;
    const { x, y, zoom } = why === 'card' ? this.clearOf(this.placesOfInterest(c.zoom < c.minZoom * 1.2), c) : this.homeView(), to = { x, y, zoom }; if (ours) this.home = to;
    if (dist(to.x, to.y, c.x, c.y) * c.zoom <= 6) return; if (why === 'card') this.slide = { from: Object.assign(new Camera(c.w, c.h, c.land), { x: c.x, y: c.y, zoom: c.zoom }), until: this.view.time + SLIDE + SLIDE_LATE };
    c.flyTo(to, why === 'start' ? 0 : SLIDE);
  }
  // A red arrow at the edge of the screen points at somebody who just came in sight out there. A click on it goes to him, and who is selected or what is armed stays.
  toEdge(f, p) { if (!p || p.kind !== 'edge') return false; const at = this.onMap(f, p); this.actionsRef.focusSpot(at.x, at.y); return true; }
  // The camera for whatever is clicked: while the map slides aside by itself a click means what lay there when that began.
  eye() { return this.slide && this.view.time < this.slide.until ? this.slide.from : this.camera; }
  // The player moves the map himself: nothing slides under him any more.
  ownHand() { this.slide = null; if (this.unsettled === 'card') this.unsettled = null; }
  cycleBattle() {
    if (this.mission) { this.refuse('This is a single mission. There is no other battle.'); return; } const list = [...this.fights.values()].filter(f => !f.auto); if (!list.length) { this.refuse('There is no battle to go to.'); return; }
    this.frameBattle(list[(list.indexOf(this.fight) + 1) % list.length].territory);
  }

  // ---------- input ----------
  handlers() {
    const v = this.view;
    return this.handlersRef = {
      onMove: (sx, sy) => {
        if (sx !== v.mouse.sx || sy !== v.mouse.sy) this.movedAt = v.time; v.mouse.sx = sx; v.mouse.sy = sy; v.hoverSquad = v.hoverContact = v.hoverPlan = null; v.hover = v.goal = null; this.overEdge = false;
        if (this.fight && !this.replay) {
          const p = this.fight.view.pick(sx, sy);
          if (p && p.kind === 'squad') v.hoverSquad = p.id; else if (p && p.kind === 'contact') v.hoverContact = p.id; else if (p && p.kind === 'plan') v.hoverPlan = p.id; this.overEdge = !!p && p.kind === 'edge';
        } else if (this.mode === 'world') { v.hover = this.worldView.pick(sx, sy, this.camera, this.world); if (v.selectedGroup) v.goal = this.worldView.goalAt(sx, sy, this.camera, this.world, v.hover); }
        this.cursor();
      },
      onLeave: () => { v.hover = v.goal = v.hoverSquad = v.hoverContact = v.hoverPlan = null; }, // the mouse is on a panel now: nothing on the map is being pointed at
      onClick: (sx, sy, mods) => {
        if (!this.started || this.replay || !this.barReady()) return; if (this.forces) { this.openForces(false); return; } if (this.mission && !this.fight) { this.refuse(FOUGHT_OUT); return; }
        if (this.fight) {
          const f = this.fight, p = f.view.pick(sx, sy); if (this.toEdge(f, p)) return;
          if (this.armedSupport) {
            // A battery fires for whoever asks, so this takes no squads back from the lieutenant when he leads only some of them.
            this.takeCommand(f); const at = this.toField(sx, sy), all = v.armedAll && batteryOf(f.battle, this.armedSupport);
            const r = f.battle.command('blue', { type: 'support', kind: this.armedSupport, x: at.x, y: at.y, ...(all ? { all: true } : {}) }), { name } = SUPPORT[this.armedSupport], early = f.battle.phase === 'deploy', many = all && all.ready > 1 ? `${name}, ${this.armedSupport === 'airstrike' ? `${all.ready} jets` : plural(all.ready, 'battery', 'batteries')},` : name;
            if (r.ok) { this.ui.toast(early ? `${many} planned. ${all && all.ready > 1 ? 'They land' : 'It lands'} right after you begin.` : `${many} on the way.`, 'good'); this.audio.ui('order'); } else this.refuse(r.reason);
            if (!r.ok || !mods.shift || supportWhy(f.battle, this.armedSupport)) this.setSupport(null); return; // with Shift the next one follows
          }
          // After queueing with Shift, a plain click means the plan for these squads is finished.
          if (v.armed && (!this.selectedSquads().length || (this.armedQueued && !mods.shift))) this.setArmed(null);
          if (v.armed) { this.give(v.armed, sx, sy, mods, p && p.kind === 'contact' ? p.id : null, null, v.armed === 'fire' && p ? p.at : null); return; }
          if (p && p.kind === 'plan') { this.takeBack(p.id); return; }
          if (p && p.kind === 'squad') { this.select(p.id, mods.shift); return; }
          if (!mods.shift) v.selected.clear();
          return;
        }
        const p = this.clicked = this.worldView.pick(sx, sy, this.eye(), this.world);
        const more = mods.shift || mods.meta || mods.ctrl; if (more && this.mode === 'world' && (!p || p.kind === 'territory')) { this.refuse('No task force of yours there.'); return; } if (!p) { if (this.mode === 'world') this.letGo(); return; }
        if (p.kind === 'group') this.chooseGroups([p.id], more);
        else if (p.kind === 'battle') this.actionsRef.focusBattle(p.id);
        else if (this.mode !== 'world') return; // standing on this very ground: its card is open already
        else {
          v.selectedTerritory = p.id; const list = this.chosen().filter(g => g.move || g.territoryId !== p.id); if (!this.ownGroup()) v.selectedGroup = null; // your task forces stay chosen, to be sent there
          if (list.length && !this.settings.marched) this.ui.toast(`Right click ${this.territory(p.id).name} to send ${this.names(list)} there.`, 'info');
        }
        this.audio.ui('select');
      },
      onDouble: (sx, sy) => {
        if (!this.started || this.replay || (this.mission && !this.fight)) return;
        if (this.fight) {
          // Double click picks every squad of the same kind, as in any strategy game.
          const p = this.fight.view.pick(sx, sy), s = p && p.kind === 'squad' && this.fight.battle.squad(p.id);
          if (s) for (const q of this.fight.battle.squadsOf('blue')) if (q.active && q.type === s.type) v.selected.add(q.id);
          return;
        }
        // The first click may have opened a card and set the map sliding, so what it hit still counts.
        const p = this.clicked || this.worldView.pick(sx, sy, this.camera, this.world), w = this.camera.toWorld(sx, sy);
        const g = p && p.kind === 'group' && this.world.groups.find(x => x.id === p.id);
        const t = p && (p.kind === 'group' ? g && this.territory(g.territoryId) : this.territory(p.id));
        if (t) this.frameBattle(t); else this.camera.flyTo({ x: w.x, y: w.y, zoom: this.camera.zoom * 3 }, 0.9);
      },
      onContext: (sx, sy, mods) => {
        if (!this.started || this.replay) return; if (this.forces) { this.openForces(false); return; } if (this.mission && !this.fight) { this.refuse(FOUGHT_OUT); return; }
        if (this.fight) {
          if (v.armed || this.armedSupport) { this.setArmed(null); this.setSupport(null); return; }
          const f = this.fight, p = f.view.pick(sx, sy); if (this.toEdge(f, p)) return; // never an order to march to the arrow itself
          // While you place your squads a plain right click puts one down. With Shift it is already an order for later.
          if (p && p.kind === 'plan') { this.takeBack(p.id); return; }
          if (f.battle.phase === 'deploy' && !mods.shift) { this.placeAt(f, this.toField(sx, sy)); return; }
          if (!this.selectedSquads().length) { this.refuse('Select a squad first, then right click the ground or an enemy.'); return; }
          this.give(p && p.kind === 'contact' ? 'fire' : 'move', sx, sy, mods, p && p.kind === 'contact' ? p.id : null, null, p && p.at); return;
        }
        const list = this.chosen(); if (!list.length) { this.refuse('Click one of your task forces first, then right click a town.'); return; }
        this.march(list, sx, sy);
      },
      // press: the drag from start to end, { x0, y0, x, y }.
      onBox: (x0, y0, x1, y1, mods, press) => {
        const { aim, carried, boxed } = this, small = Math.max(x1 - x0, y1 - y0) < SMALL_BOX; this.aim = this.carried = this.dragged = this.boxed = null; if (this.replay || !this.started) return;
        if (!this.fight) { // the map moved along with a slow hand, a task force did not, and under a box it lay still
          const still = carried || boxed; if (small) { this.handlersRef.onClick(still ? press.x0 : press.x, still ? press.y0 : press.y, mods); return; }
          if (carried) this.march(carried, press.x, press.y, true);
          else if (boxed) { const ids = this.worldView.groupsIn(x0, y0, x1, y1, this.camera, this.world); if (ids.length) { this.chooseGroups(ids.filter(id => !v.selectedGroups.has(id)), true); this.audio.ui('select'); } else this.ui.toast('None of your task forces is in that box.', 'info'); }
          return;
        }
        if (aim && v.armed) { this.give(aim.order, press.x0, press.y0, mods, null, aim.facing); return; }
        // A click with a slightly moving hand arrives as a small box. With an order armed any box is still a click.
        if (v.armed || this.armedSupport) { this.handlersRef.onClick(v.mouse.sx, v.mouse.sy, mods); return; }
        if (small) { this.handlersRef.onClick(press.x0, press.y0, mods); return; }
        const a = this.toField(Math.min(x0, x1), Math.min(y0, y1)), b = this.toField(Math.max(x0, x1), Math.max(y0, y1));
        if (!mods.shift) v.selected.clear();
        for (const s of this.fight.battle.squadsOf('blue')) if (s.active && s.x >= a.x && s.x <= b.x && s.y >= a.y && s.y <= b.y) v.selected.add(s.id);
        if (v.selected.size) this.audio.ui('select');
      },
      onBoxMove: (rect, press) => {
        this.aim = press ? v.aim : null; this.boxed = press ? this.box : null; v.drag = v.aim = this.box = null; if (!rect) { this.dragged = null; if (!press) this.carried = null; return; } // let go, or without a press: called off
        if (this.replay || !this.started || this.forces) return;
        if (!this.fight) { if (press.mods && press.mods.shift && this.mode === 'world') this.box = rect; else this.dragMap(press); return; }
        if (!AIMED.has(v.armed)) { if (!v.armed && !this.armedSupport) v.drag = rect; return; }
        // Where the press began is the place, and the drag points the way they should look.
        const dx = press.x - press.x0, dy = press.y - press.y0; if (Math.hypot(dx, dy) >= AIM_FROM) v.aim = { order: v.armed, ...this.toField(press.x0, press.y0), facing: Math.atan2(dy, dx) };
      },
      onPan: (dx, dy) => { if (!this.forces) { this.ownHand(); this.camera.pan(dx, dy); } },
      onZoom: (sx, sy, k) => { if (!this.forces) { this.ownHand(); this.camera.zoomAt(sx, sy, k); } },
      onKey: (code, mods) => this.key(code, mods),
      // Ctrl and Cmd belong to the browser, except with a number while you lead a battle.
      keeps: code => /^Digit[1-9]$/.test(code) && !!this.fight && !this.replay && !this.menuOpen && this.started,
    };
  }
  // A plain right click puts squads down while you place them. Several stand in a row, and nobody ends up on top of a neighbour.
  placeAt(f, at) {
    const list = this.selectedSquads(); let refused = null; if (!list.length) { this.refuse('Select a squad first, then right click where it should stand.'); return; } at = f.view.posts.about(at, 'deploy');
    const { spots, left } = this.rows(f, at), posts = foresee(f.battle, spots, 'deploy'), went = new Set();
    for (const { squad, x, y } of spots) { const r = f.battle.command('blue', { type: 'deploy', squadId: squad.id, x, y }); if (r.ok) went.add(squad); else refused = r.reason; }
    if (went.size) f.view.posts.taken(posts.filter(a => went.has(a.squad))); if (refused) this.refuse(refused); else { this.audio.ui('order'); if (left.length) this.ui.toast(`${left.length > 3 ? plural(left.length, 'squad') : listText(left.map(s => s.name))} ${left.length > 1 ? 'come' : 'comes'} in from the ${left[0].edge} and ${left.length > 1 ? 'start' : 'starts'} there.`, 'info'); }
  }
  // { spots: [{ squad, x, y }], left: those who start on other ground }.
  rows(f, at) {
    const S = f.battle.sides.blue, list = this.selectedSquads(), rows = new Map(), spots = [];
    // Task forces that came by different roads each have ground of their own. The click is for those who may start there.
    for (const s of list) { const z = f.battle.zoneOf ? f.battle.zoneOf(s) : S.zone; if (!rows.has(z)) rows.set(z, []); rows.get(z).push(s); }
    const open = z => !!z && (within(z, at) || (z.spots || []).some(k => dist(k.x, k.y, at.x, at.y) <= k.r)), fit = [...rows].filter(([z]) => open(z));
    for (const [z, men] of fit.length ? fit : rows) {
      const wide = !z || z.w > z.h, n = men.length, inside = z && within(z, at), mid = { ...at };
      // Keep the whole row inside the zone by moving its middle.
      const step = inside ? Math.min(8, ((wide ? z.w : z.h) - 2) / n) : 8, half = (n - 1) / 2 * step;
      if (inside) { if (wide) mid.x = clamp(at.x, z.x + 1 + half, z.x + z.w - 1 - half); else mid.y = clamp(at.y, z.y + 1 + half, z.y + z.h - 1 - half); }
      // Around a place that sticks out of the zone they stand inside its circle.
      const ring = !inside && z && (z.spots || []).find(k => dist(k.x, k.y, at.x, at.y) <= k.r);
      men.forEach((s, i) => {
        const off = i * step - half, spot = { x: mid.x + (wide ? off : 0), y: mid.y + (wide ? 0 : off) }, far = ring ? dist(ring.x, ring.y, spot.x, spot.y) : 0;
        if (ring && far > ring.r - 1) { const k = (ring.r - 1) / far; spot.x = ring.x + (spot.x - ring.x) * k; spot.y = ring.y + (spot.y - ring.y) * k; }
        spots.push({ squad: s, ...spot });
      });
    }
    return { spots, left: fit.length ? [...rows].filter(([z]) => !open(z)).flatMap(([, men]) => men) : [] };
  }
  // Opening fire that has been planned, taken off the plan again. The battery keeps its shells.
  takeBack(index) {
    const f = this.fight, p = f && (f.battle.sides.blue.planned || [])[index]; if (!p) return; this.takeCommand(f); const r = f.battle.command('blue', { type: 'unplan', index }); this.view.hoverPlan = null;
    if (r.ok) { this.ui.toast(`${SUPPORT[p.kind].name} taken off the plan. The battery has it back.`, 'info'); this.audio.ui('order'); } else this.refuse(r.reason);
  }
  // On the world map you drag a task force to a town, and every other chosen one goes with it. Dragging anything else moves the map, and with Shift
  // it draws a box around several.
  dragMap(press) {
    const v = this.view;
    if (!this.dragged) {
      this.dragged = { x: press.x0, y: press.y0 }; const p = this.mode === 'world' && this.worldView.pick(press.x0, press.y0, this.eye(), this.world);
      const g = (p && p.kind === 'group' && this.world.groups.find(x => x.id === p.id && x.side === 'blue')) || null; this.carried = null;
      if (g) { if (!this.chosen().includes(g)) this.chooseGroups([g.id]); else { v.selectedGroup = g.id; v.selectedTerritory = g.territoryId; } this.carried = this.chosen(); }
    }
    if (!this.carried) { this.ownHand(); this.camera.pan(press.x - this.dragged.x, press.y - this.dragged.y); }
    this.dragged = { x: press.x, y: press.y }; this.canvas.style.cursor = 'grabbing';
  }
  ownGroup() { return this.world.groups.find(g => g.id === this.view.selectedGroup && g.side === 'blue') || null; }
  // dropped: they were dragged there, so back on the counter that was picked up means nothing.
  march(list, sx, sy, dropped = false) {
    const eye = this.eye(), p = this.worldView.pick(sx, sy, eye, this.world), to = this.worldView.goalAt(sx, sy, eye, this.world, p), own = this.ownGroup();
    if (dropped && own && p && p.id === own.id && (!to || to === own.territoryId || to === goal(own) || (own.post && to === own.post.to))) return; if (!to) { this.ui.toast(`Send ${this.names(list)} to a town.`, 'info'); return; }
    const going = list.filter(g => g.move || g.next || g.territoryId !== to || isDrone(g)); // a drone may well circle over its own base
    if (!going.length) { this.refuse(`${this.names(list)} ${list.length > 1 ? 'are' : 'is'} already at ${this.territory(to).name}.`); return; }
    const r = this.actionsRef.worldCommand({ type: 'move', ...(going.length > 1 ? { groupIds: going.map(g => g.id) } : { groupId: going[0].id }), to }); if (r.ok && !this.settings.marched) { this.set('marched', true); this.ui.clearToasts(); } // he knows how it works now
  }
  // What an order to march takes away. Guns, rockets and helicopters help a battle from where they stand, and helicopters need an airfield or the capital.
  leaving(ids, to) {
    const w = this.world, mine = w.groups.filter(g => ids.includes(g.id) && g.move && !w.isWaiting(g)), at = this.territory(to), who = list => `${this.names(list)} while ${list.length > 1 ? 'they march' : 'it marches'}`;
    for (const f of this.fights.values()) {
      const fire = f.battle.sides.blue.fire || {}, kinds = [['guns', 'guns'], ['rockets', 'rockets'], ['gunships', 'helicopters']].filter(([k]) => (fire[k] || []).some(q => mine.some(g => g.id === q.groupId)));
      if (kinds.length) this.ui.toast(`${f.territory.name} loses the ${listText(kinds.map(k => k[1]))} of ${who(mine.filter(g => kinds.some(([k]) => fire[k].some(q => q.groupId === g.id))))}.`, 'warn');
    }
    const flying = mine.filter(g => g.squads.some(s => UNIT_TYPES[s.type].air)); if (flying.length && !at.capital && at.kind !== 'airfield') this.ui.toast(`No airfield at ${at.name}. The helicopters of ${this.names(flying)} cannot fly from there.`, 'warn');
  }
  // V on the map: the drone, and the next one when that is chosen already. The mouse may lie on a town: then its circle is there at once.
  nextDrone() {
    const list = this.world.groups.filter(g => g.side === 'blue' && isDrone(g)), v = this.view; if (!list.length) return this.refuse('We have no drone. Press B, it is under Long range.');
    this.pickForce(list[(list.findIndex(g => g.id === v.selectedGroup) + 1) % list.length].id); this.audio.ui('select'); if (this.input.mouse.over) this.handlersRef.onMove(v.mouse.sx, v.mouse.sy);
  }
  select(id, add) {
    const s = this.view.selected;
    if (!add) { s.clear(); s.add(id); } else if (s.has(id)) s.delete(id); else s.add(id);
    this.audio.ui('select');
  }
  key(code, mods) {
    // The interface hears every key first. What it has just closed with this one is not closed a second time.
    if (!this.started || this.restoring || this.busyAt === this.view.time || (this.ui.title && this.ui.title.isOpen)) return;
    const a = this.actionsRef;
    if (code === 'Escape') return this.escape();
    if (this.menuOpen) return;
    if (this.forces) { if (code === 'KeyB') a.forces(false); else if (/^(Key.|Digit.|Space|Tab|Enter|Equal|Minus)$/.test(code)) this.refuse('Close this screen first, with B or Escape.'); return; }
    if (this.replay) { if (code === 'Enter') this.ui.debrief.close('again'); return; }
    if (code === 'Space') return a.togglePause();
    if (code === 'KeyM') return this.mission ? this.refuse(NO_WORLD) : a.zoomOut();
    if (code === 'Tab') return this.cycleBattle();
    if (code === 'Equal' || code === 'NumpadAdd') return a.setSpeed(Math.min(4, this.speed * 2));
    if (code === 'Minus' || code === 'NumpadSubtract') return a.setSpeed(Math.max(1, this.speed / 2));
    if (this.mission && !this.fight) { if (code === 'Enter' || BATTLE_KEYS.has(code)) this.refuse(FOUGHT_OUT); return; }
    if (code === 'Enter') {
      if (this.fight && this.fight.battle.phase === 'deploy') return this.beginBattle();
      const t = this.territory(this.view.selectedTerritory); if (t && !this.fight) this.frameBattle(t); else if (!this.fight) this.refuse('Click a town first, then Enter goes there.'); return;
    }
    if (!this.fight) { if (code === 'KeyB') a.forces(true); else if (code === `Key${SUPPORT_KEYS.recon}` && this.world.air) this.nextDrone(); else if (BATTLE_KEYS.has(code)) this.refuse(this.fights.size ? 'That key works in a battle. Zoom into one first.' : 'That key works in a battle, and there is none now.'); return; }
    if (ORDER_KEYS[code]) return this.arm(ORDER_KEYS[code]);
    if (code === 'KeyG') return mods.shift ? a.toggleGoCode() : a.go();
    if (code === 'KeyX') return a.cancel();
    if (code === 'KeyU') { const list = this.selectedSquads(); if (list.length) a.setFloor(null, list.some(s => s.keepDown)); else this.refuse('Select a squad first.'); return; }
    if (code === 'KeyL') return a.delegate(leaderOf(this.fight.battle) !== 'him');
    const n = /^Digit([0-9])$/.exec(code); if (!n) return;
    if (mods.ctrl || mods.meta) { if (n[1] !== '0') this.storeTeam(Number(n[1])); } else this.pickNumber(Number(n[1]) || 10, mods.shift);
  }
  // Ctrl or Cmd with a number keeps the selection under that key. Without a number: the first one that is free.
  storeTeam(n) {
    const f = this.fight, squads = this.selectedSquads(); if (!f) return; if (!squads.length) { this.refuse('Select the squads first, then store them as a group.'); return; }
    const teams = f.teams ||= {}; n ??= [1, 2, 3, 4, 5, 6, 7, 8, 9].find(k => !membersOf(f.battle, teams[k]).length); if (!n) { this.refuse('All nine groups are taken. Ctrl and a number replaces one.'); return; }
    teams[n] = makeTeam(f.battle, squads); this.ui.toast(`Group ${n}: ${plural(squads.length, 'squad')}. Press ${n} to select ${squads.length > 1 ? 'them' : 'it'}.`, 'info'); this.audio.ui('tick');
  }
  // A number: the group that is stored there, or else the squad that has it. Twice quickly also goes there.
  pickNumber(n, add) {
    const f = this.fight, v = this.view, team = f.teams && f.teams[n], list = team ? membersOf(f.battle, team) : f.battle.squadsOf('blue').filter((q, i) => inAction(q) && (q.number ?? i + 1) === n), twice = !add && this.pressed && this.pressed.n === n && v.time - this.pressed.at < TWICE;
    this.pressed = { n, at: v.time };
    if (!list.length) { // the key of a lost squad stays dead, and says so
      const lost = !team && f.battle.squadsOf('blue').find((q, i) => (q.number ?? i + 1) === n); if (team) delete f.teams[n]; this.refuse(team ? `Nobody is left in group ${n}.` : lost ? `${lost.name} is out of action.` : `Nobody has number ${n}.`); return;
    }
    if (twice) { this.goThere(list); return; }
    if (!team) this.select(list[0].id, add); else this.actionsRef.selectSquads(list.map(s => s.id), add);
  }
  // The view moves to these squads, and only as far out as it takes to see all of them.
  goThere(squads) {
    const xs = squads.map(s => s.x), ys = squads.map(s => s.y), x0 = Math.min(...xs) - 10, x1 = Math.max(...xs) + 10, y0 = Math.min(...ys) - 10, y1 = Math.max(...ys) + 10, m = this.ui.margins(), { w, h } = this.camera;
    const fit = Math.min((w - m.left - m.right) / (x1 - x0), (h - m.top - m.bottom) / (y1 - y0)) * M_PER_WU, zoom = Math.min(fit, Math.max(this.camera.zoom, 6 * M_PER_WU)), c = this.onMap(this.fight, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
    this.camera.flyTo({ x: c.x - (m.left - m.right) / 2 / zoom, y: c.y - (m.top - m.bottom) / 2 / zoom, zoom }, 0.6);
  }
  // Escape takes back one thing at a time. When nothing is left to take back, it opens the menu.
  escape() {
    const v = this.view, el = document.activeElement, focused = isControl(el); if (focused) el.blur();
    if (this.replay) return this.ui.debrief.close();
    if (this.menuOpen) return this.actionsRef.menu(false);
    if (this.forces) return this.openForces(false);
    if (v.armed || this.armedSupport) { this.setArmed(null); this.setSupport(null); this.input.cancelPress(); }
    else if (this.carried || this.box) this.input.cancelPress(); // the task force in your hand goes back where it was
    else if (this.fight && v.selected.size) v.selected.clear();
    else if (!this.fight && (v.selectedGroup || v.selectedTerritory)) this.letGo();
    else if (focused) return;
    else if (this.ended) this.showEnd();
    else this.actionsRef.menu(true);
  }

  // ---------- what the interface may do ----------
  actions() {
    const run = fn => (...args) => { fn(...args); };
    return this.actionsRef = {
      ...radarHands(this),
      order: run(type => { if (this.barReady()) this.arm(type); }),
      cancel: run(() => {
        const list = this.selectedSquads(); if (!this.barReady()) return; this.setArmed(null); if (!list.length) { if (this.fight) this.refuse('Select a squad first.'); return; }
        this.takeCommand(this.fight, list); const r = this.fight.battle.command('blue', { type: 'cancel', squadIds: list.map(s => s.id) });
        if (r.ok) this.audio.ui('order'); else this.refuse(list.every(s => s.broken) ? `${list[0].name} is broken and will not listen.` : 'They are already leaving the field.');
      }),
      openDebrief: run(id => { const d = this.debriefs.find(q => q.territory.id === id); if (d && !this.replay && !this.restoring) { this.returnTo = this.fight; this.openDebrief(d); } }),
      spectate: run(id => { const f = this.fights.get(id); if (f) this.spectate(f); }),
      autoResolve: run(id => { const f = this.fights.get(id); if (f) this.autoResolve(f); }),
      // Closing a card: decide later, or the report has been read.
      dismissCall: run(id => { const f = this.fights.get(id); if (f) { this.answered(f); this.keepPace(f); } else for (const d of this.debriefs) if (d.territory.id === id) d.card = null; }),
      cheat: run((name, on) => this.cheat(name, on)),
      setFloor: run((id, up) => { const f = this.fight; if (!f) return; const r = f.battle.command('blue', { type: 'floor', squadIds: id ? [id] : this.selectedSquads().map(s => s.id), up }); if (!r.ok) this.refuse(r.reason); else this.audio.ui('order'); }),
      go: run(() => {
        if (!this.fight || !this.barReady()) return; const r = this.fight.battle.command('blue', { type: 'go', code: 'A' });
        if (r.ok) { this.audio.ui('go'); this.goArmed = this.view.goCode = false; } else this.refuse(this.fight.battle.phase === 'deploy' ? 'Press Begin first. Then Go starts the squads that wait for it.' : 'No squad is waiting for your go.');
      }),
      toggleGoCode: run(() => { if (!this.barReady()) return; this.goArmed = this.view.goCode = !this.goArmed; if (this.goArmed) this.audio.ui('tick'); }),
      // all: every battery that is ready, on the same spot in the same seconds.
      support: run((kind, all = false) => {
        if (!this.fight || !this.barReady()) return; const same = this.armedSupport === kind && this.view.armedAll === (!!all && !!SUPPORT[kind].all), why = !same && supportWhy(this.fight.battle, kind);
        if (why) this.refuse(`${why}.`); else this.setSupport(same ? null : kind, all);
      }),
      unplan: run(index => this.takeBack(index)),
      forces: run((open = !this.forces, want) => this.openForces(open, want)),
      begin: run(() => { this.beginBattle(); this.begunAt = this.view.time; }),
      withdraw: run(() => { if (this.fight) { this.takeCommand(this.fight); const r = this.fight.battle.command('blue', { type: 'withdraw' }); if (!r.ok) this.refuse(r.reason); } }),
      // forceId: one task force only. You lead that one and he leads the rest, or the other way round.
      delegate: run((on, forceId = null) => {
        const f = this.fight; if (!f) return; const b = f.battle, forces = forcesIn(b).filter(q => q.squads.some(inAction));
        if (forceId !== null && forces.length > 1) {
          const r = this.giveForce(f, forceId, on); if (!r.ok) { this.refuse(r.reason); return; }
          const all = leaderOf(b) === 'him'; f.commanded = !all; f.explicit = all; f.lent = false; if (!all) f.auto = false; this.ui.toast(on ? `Your lieutenant leads ${this.forceName(forceId)}.` : `You lead ${this.forceName(forceId)}.`, 'good'); this.audio.ui('order'); return;
        }
        b.command('blue', { type: 'delegate', on });
        f.his = []; f.commanded = !on; f.explicit = on; f.lent = false; if (!on) f.auto = false;
        this.ui.toast(on ? 'Your lieutenant has command.' : 'You have command.', 'good');
      }),
      select: run((id, add) => this.select(id, add)),
      // A whole task force, or several squads from a list. With Shift they join, or leave when all of them were in already.
      selectSquads: run((ids, add = false) => {
        const s = this.view.selected, list = ids.filter(id => { const q = this.fight && this.fight.battle.squad(id); return q && inAction(q); }); if (!list.length) return;
        const had = add && list.every(id => s.has(id)); if (!add) s.clear(); for (const id of list) if (had) s.delete(id); else s.add(id); this.audio.ui('select');
      }),
      storeTeam: run((n = null) => this.storeTeam(n)),
      pickTeam: run((n, add = false) => this.pickNumber(n, add)),
      dropTeam: run(n => { if (this.fight && this.fight.teams) delete this.fight.teams[n]; }),
      selectGroup: run((id, add = false) => { if (id) this.pickForce(id, add); else { this.view.selectedGroup = null; this.view.selectedGroups.clear(); } }),
      selectGroups: run(ids => this.chooseGroups([...(ids || [])])),
      setEdgePan: run(on => { this.set('edgePan', !!on); this.input.setEdgePan(on); }),
      setTips: run(on => this.set('tips', !!on)),
      focusSquad: run(id => {
        const s = this.fight && this.fight.battle.squad(id); if (!s) return;
        this.view.selected.clear(); this.view.selected.add(id);
        this.camera.flyTo({ ...this.onMap(this.fight, s), zoom: Math.max(this.camera.zoom, 9 * M_PER_WU) }, 0.7);
      }),
      // The answer on a battle card. Whoever just zooms in only looks: there the lieutenant keeps it until you give an order or press Begin.
      takeBattle: run(id => { const f = this.fights.get(id); this.actionsRef.focusBattle(id); if (f && !f.auto) this.takeCommand(f); }),
      focusBattle: run(id => { const f = this.fights.get(id) || [...this.fights.values()].find(x => x.battle.id === id); if (!f) return; if (f.auto) { this.ui.toast(`${f.territory.name} is being fought out. It takes a few seconds.`, 'info'); return; } this.answered(f); this.frameBattle(f.territory); }),
      focusSpot: run((x, y) => { const c = this.camera; if (Number.isFinite(x) && Number.isFinite(y)) c.flyTo({ x, y, zoom: c.zoom }, 0.9); }),
      focusTerritory: run(id => { const t = this.territory(id); if (t) this.camera.flyTo({ x: t.x, y: t.y, zoom: 22 }, 1.4); }),
      zoomOut: run(() => this.zoomOut()),
      setSpeed: run(n => { if (this.forces) this.openForces(false); this.speed = n; this.paused = false; this.ownClock(); }),
      togglePause: run(() => { if (this.forces) { this.openForces(false); this.paused = false; } else this.paused = !this.paused; this.ownClock(); }), // the Forces screen holds the clock too, so there it means: go on
      toggleMute: run(() => { this.set('muted', !this.settings.muted); this.audio.setMuted(this.settings.muted); }),
      setVolume: run(v => { this.set('volume', clamp(Number(v) || 0, 0, 1)); this.audio.setVolume?.(this.settings.volume); }),
      // The game stands still behind the menu, and goes on as it was.
      menu: run((open = !this.menuOpen) => {
        if (open === this.menuOpen || (open && (!this.started || this.replay || this.restoring))) return; if (open && this.forces) this.openForces(false);
        if (open) { this.pausedBefore = this.paused; this.paused = true; } else this.paused = this.pausedBefore;
        this.menuOpen = open; this.busyAt = this.view.time;
      }),
      toTitle: run(() => { const kept = this.save(); this.dropPlans(); this.showTitle(); if (!kept) this.ui.toast(FROM_THERE, 'warn'); }),
      worldCommand: cmd => {
        const r = this.world.command('blue', cmd);
        if (!r.ok) this.refuse(r.reason || 'That is not possible right now.'); else this.audio.ui('order');
        // Several task forces, and not all of them can go: say who stays, and why.
        if (r.ok && cmd.type === 'move') this.leaving(r.moved, cmd.to);
        const why = new Map(); for (const q of (r.ok && r.failed) || []) why.set(q.reason, [...(why.get(q.reason) || []), q]); for (const [reason, list] of why) this.refuse(`${this.names(list)} ${list.length > 1 ? 'stay' : 'stays'} behind. ${reason}.`);
        return r;
      },
      // The clock stands still at first: time to look around, raise troops and send them off.
      newGame: run((seed, level = this.settings.level, size = this.settings.size, air = this.settings.air, cheats = this.settings.cheats) => {
        if (this.restoring) return; this.save(); this.shelf.replace(); this.set('level', level); this.set('size', size); if (air !== undefined) this.set('air', !!air); this.set('cheats', !!cheats);
        this.adopt(createWorld(Number(seed) || this.randomSeed(), { level, size, ...(air ? { air: true } : {}) }), undefined, [], [], { off: !cheats }); this.begin(); this.paused = true;
      }),
      // After the end of a war, to the page where the next one is chosen. Its last screen has been read, so its save goes.
      newCampaign: run(() => { if (this.ended && !this.closed) { this.closed = true; this.shelf.finish(SAVE_KEY); } this.showTitle('campaign'); }),
      newMission: run(options => this.startMission(options)),
      continueMission: run(() => { if (this.restoring) return; this.ui.reset?.(); this.continueGame(MISSION_KEY); }),
      undoNewGame: run(older => { if (this.shelf.undoReplace(older === true ? OLDER_KEY : PREVIOUS_KEY)) this.showTitle(); }), // older: the other one of the two
      continueGame: run(() => { if (!this.restoring) this.continueGame(); }),
      replay: run(cmd => {
        const r = this.replay; if (!r) return;
        if (cmd.seek !== undefined) { r.about = cmd.about || null; r.time = clamp(cmd.seek, 0, r.fight.battle.recorder.duration); }
        if (cmd.play !== undefined) { if (cmd.play && r.time >= r.fight.battle.recorder.duration) r.time = 0; r.playing = cmd.play; }
        for (const k of ['enemies', 'speed']) if (cmd[k] !== undefined) r[k] = cmd[k];
        if (cmd.focus) this.besideSheet(this.onMap(r.fight, cmd.focus), 9 * M_PER_WU, 0.8);
        if (cmd.close) this.closeReplay();
      }),
    };
  }
  // True once the order bar has been there long enough to be aimed at.
  barReady() { return this.view.time - this.begunAt >= HANDS_OFF; }
}
