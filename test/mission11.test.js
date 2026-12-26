// Single missions: one battle without a campaign. What they are made of, how the game plays one, saves it, and leaves it without touching the campaign.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, until, key, toasts, errors, store, end, start } from './game.harness.js';
import { MISSION, DEFAULT_MISSION, ODDS, missionForces, missionOptions, createMission, forceWorth } from '../src/world/mission.js';
import { World } from '../src/world/world.js';
import { UNIT_TYPES } from '../src/data/units.js';
import { FIELDS } from '../src/core/constants.js';
import { Battle } from '../src/tactical/battle.js';
import { SAVE_KEY, MISSION_KEY, PREVIOUS_KEY, missionSummary, fingerprint } from '../src/save.js';
import { layerAlphas } from '../src/render/camera.js';
import { battleHour } from '../src/render/terrain.js';

const every = fn => { for (const size of MISSION.size) for (const troops of MISSION.troops) for (const enemy of MISSION.enemy) for (const role of MISSION.role) fn({ size, troops, enemy, role }); };
const heavy = types => types.some(t => t === 'tank' || t === 'ifv'), wheels = types => types.filter(t => UNIT_TYPES[t].kind === 'vehicle');
const shown = el => !el.hasAttribute('hidden'), ui = game.ui, a = game.actionsRef, only = () => [...game.fights.values()][0];
const mission = o => { a.newMission({ seed: 77, ...o }); frames(3); return only(); };
const begin = f => { a.begin(); frames(2); assert.equal(f.battle.phase, 'live'); };

test('every choice has a sensible mix: the side with more fills the field, a leader, and somebody against armour', () => {
  every(o => {
    const { blue, red } = missionForces(o), say = JSON.stringify(o), most = FIELDS[o.size].squads;
    assert.equal(Math.max(blue.length, red.length), most, say); assert.ok(Math.min(blue.length, red.length) >= 5, say);
    for (const [side, types] of [['blue', blue], ['red', red]]) {
      assert.ok(types.every(t => UNIT_TYPES[t] && UNIT_TYPES[t].sides.includes(side) && !UNIT_TYPES[t].offMap), say); assert.ok(UNIT_TYPES[types[0]].aura, `${say} has a leader`);
      if (o.troops === 'infantry') assert.equal(wheels(types).length, 0, say); else assert.ok(wheels(types).length, say);
      if (heavy(side === 'blue' ? red : blue)) assert.ok(types.includes(side === 'blue' ? 'at' : 'rpg'), `${say} ${side} can stop a tank`);
    }
    if (o.troops === 'armour') assert.ok(blue.includes('tank') && red.includes('tank'), say);
    const k = forceWorth(red) / forceWorth(blue) / ODDS[o.enemy]; assert.ok(k > 0.92 && k < 1.08, `${say}: ${k.toFixed(2)} of what was asked`);
  });
  assert.deepEqual(missionForces(DEFAULT_MISSION), missionForces({})); assert.deepEqual(missionOptions({ place: 'moon', size: 'large' }), { ...DEFAULT_MISSION, size: 'large' });
});

test('a mission is a world with one battle, the same for the same seed, and it survives a save', () => {
  const works = new Set(), biomes = new Set(), towns = new Set(); let jets = 0;
  for (let i = 0; i < 24; i++) {
    const o = { place: MISSION.place[i % 5], role: MISSION.role[i % 2], size: MISSION.size[i % 3], light: MISSION.light[(i >> 1) % 2], seed: 300 + i }, w = createMission(o), s = w.battleSpec(w.mission.at), text = JSON.stringify(w);
    if (i < 4) assert.equal(text, JSON.stringify(createMission(o)), 'the same dice'); assert.equal(text, JSON.stringify(World.fromJSON(JSON.parse(text))), 'the same after a save');
    assert.deepEqual({ ...w.mission, at: 0 }, { ...DEFAULT_MISSION, ...o, at: 0 }); assert.equal(w.battles.length, 1); assert.deepEqual(w.events, []);
    assert.equal(s.kind, o.place); assert.equal(s.attacker, o.role === 'attack' ? 'blue' : 'red'); assert.equal(s.field.size, o.size); assert.notEqual(s.entry.blue, s.entry.red);
    const want = missionForces(o); for (const side of ['blue', 'red']) { assert.deepEqual(s.forces[side].map(q => q.type).sort(), [...want[side]].sort()); assert.equal(s.fire[side].guns.length, o.size === 'small' ? 1 : 2); assert.equal(s.fire[side].fields, s.fire.blue.fields); }
    if (o.light === 'night') assert.ok(s.hour >= 21 && s.hour < 23); else assert.ok(s.hour >= 7 && s.hour <= 17); assert.ok(battleHour(s, 900) - s.hour < 0.3, 'a night does not turn into a morning');
    assert.ok(w.groups.every(g => g.squads.length <= 10)); works.add(s.works); biomes.add(s.biome); towns.add(s.name); jets += s.fire.blue.fields;
  }
  assert.ok(works.has(0) && works.size > 1, 'now and then the defender has dug in'); assert.ok(biomes.size > 1); assert.ok(towns.size > 12); assert.ok(jets > 12);
  const w = createMission({ seed: 4 }), b = new Battle(w.battleSpec(w.mission.at)); for (const kind of ['gun', 'eye']) assert.ok(b.sides.blue.tubes.some(t => t.kind === kind), kind);
});

test('Start leads straight to the ground where the squads are placed, and there is no world to go to', () => {
  frames(3); const f = mission({ size: 'small' }); assert.equal(game.started, true); assert.equal(game.fight, f); assert.equal(game.mode, 'battle'); assert.equal(f.battle.phase, 'deploy'); assert.equal(game.paused, false); assert.equal(f.battle.sides.blue.delegated, false);
  assert.equal(ui.title.isOpen, false); assert.ok(shown(ui.coach.el), 'the tips of the first battle'); assert.ok(!shown(ui.callout.el));
  for (const el of [ui.top.crumbWorld, ui.top.sep1, ui.top.money, ui.top.battle.help, ui.cheats.button, ui.territory.el, ui.overview.el]) assert.ok(!shown(el)); assert.ok(shown(ui.top.battle.situation) && shown(ui.top.battle.lead));
  for (const [code, say] of [['KeyM', /no world map/], ['KeyJ', /Nobody else can come/], ['Backquote', /no other battle/]]) { toasts.length = 0; key(code); frames(1); assert.match(toasts.join(), say, code); }
  a.openDebrief('x'); a.forces(true); assert.equal(game.forces, null); a.cheat('win'); assert.equal(f.battle.phase, 'deploy');
  key('KeyI'); frames(3); assert.ok(shown(ui.situation.el) && !shown(ui.situation.world)); key('KeyI');
});

test('zooming out stops at the countryside around the field, and the view stays there', () => {
  const f = only(), c = game.camera, { w, h } = f.battle.map;
  for (let i = 0; i < 30; i++) game.handlersRef.onZoom(700, 400, 0.6); frames(30); assert.equal(game.fight, f); assert.equal(layerAlphas(c, f.battle.map).battle, 1); assert.ok(w * h / 1600 * c.zoom ** 2 / (c.w * c.h) < 0.21, 'there is room around it');
  for (let i = 0; i < 50; i++) game.handlersRef.onPan(400, 300); frames(20); assert.equal(game.fight, f, 'never lost from sight'); a.zoomOut(); frames(30); assert.equal(game.mode, 'battle'); assert.ok(Math.abs(c.x - f.territory.x) < 0.01);
  game.resize(); frames(2); assert.equal(game.fight, f);
});

test('the world around it stands still, and a reload brings the battle back exactly', () => {
  const f = only(), time = game.world.time; begin(f); a.delegate(true); a.setSpeed(4); frames(300); assert.ok(f.battle.time > 60); assert.equal(game.world.time, time); assert.equal(game.world.battles.length, 1);
  game.save(); const text = store.get(MISSION_KEY), print = fingerprint(f.battle), sum = missionSummary(text); assert.equal(store.get(SAVE_KEY), undefined);
  assert.equal(sum.name, f.territory.name); assert.equal(sum.begun, true); assert.equal(sum.over, undefined); assert.equal(sum.role, 'attack'); assert.equal(sum.minutes, Math.floor(f.battle.time / 60));
  let told = null; const show_ = ui.showTitle.bind(ui); ui.showTitle = o => { told = o; show_(o); }; a.toTitle(); frames(2); assert.equal(game.started, false); assert.deepEqual(told.mission, sum); assert.equal(told.canContinue, false); ui.showTitle = show_;
  a.continueMission(); assert.ok(until(() => game.started && !game.restoring) >= 0); const back = only(); assert.notEqual(back, f); assert.equal(fingerprint(back.battle), print); assert.equal(back.explicit, true); assert.equal(back.battle.sides.blue.delegated, true); assert.equal(game.paused, true); frames(2); assert.equal(game.fight, back);
});

test('the debrief has no campaign in it, and three ways on', () => {
  const f = only(); game.paused = false; f.battle.command('red', { type: 'withdraw' }); assert.ok(until(() => game.replay) >= 0); frames(2); const d = ui.debrief; assert.ok(d.isOpen);
  assert.ok(shown(d.after) && !shown(d.done)); for (const el of [d.changeHead, d.changes, d.cost]) assert.ok(!shown(el)); game.save(); assert.equal(missionSummary(store.get(MISSION_KEY)).over, true);
  // closing the page over the debrief does not lose it
  a.toTitle(); game.replay = null; a.continueMission(); assert.ok(until(() => game.replay) >= 0); frames(2); assert.ok(d.isOpen);
  const was = game.mission; d.close('again'); frames(3); assert.equal(game.started, true); assert.equal(only().battle.phase, 'deploy'); assert.deepEqual({ ...game.mission, seed: 0, at: 0 }, { ...was, seed: 0, at: 0 }); assert.notEqual(game.mission.seed, was.seed);
  const page = []; const show_ = ui.showTitle.bind(ui); ui.showTitle = o => { page.push([o.page, o.mission]); show_(o); };
  begin(only()); end(only()); until(() => game.replay); frames(2); d.close('another'); frames(2); assert.equal(game.started, false); assert.equal(store.get(MISSION_KEY), undefined);
  mission({}); begin(only()); end(only()); until(() => game.replay); frames(2); key('Escape'); frames(3); assert.equal(game.started, false); assert.equal(store.get(MISSION_KEY), undefined); ui.showTitle = show_; assert.deepEqual(page, [['mission', null], [undefined, null]]);
});

test('auto-resolve shows how it goes and opens the debrief by itself, and the lieutenant can be watched', () => {
  const f = mission({ role: 'defend', seed: 12 }); a.spectate(f.territory.id); frames(3); assert.equal(f.battle.phase, 'live'); assert.equal(f.battle.sides.blue.delegated, true); assert.equal(game.fight, f);
  a.autoResolve(f.territory.id); frames(1); if (f.battle.phase === 'live') { frames(1); assert.equal(game.fight, null); assert.ok(!shown(ui.territory.el)); assert.ok(shown(ui.top.tabs), 'the bar keeps its places'); assert.equal(ui.top.tabList.rows.size, 0); assert.ok(shown(ui.callout.el)); toasts.length = 0; key('KeyQ'); assert.match(toasts.join(), /fighting this one out/); }
  assert.ok(until(() => game.replay) >= 0); frames(2); assert.ok(ui.debrief.isOpen); ui.debrief.close('title'); frames(2);
});

test('a mission never touches the saved campaign, and a campaign after it has its world again', () => {
  start(11); game.cheats.off = false; game.save(); frames(2); const kept = store.get(SAVE_KEY); assert.ok(kept); assert.ok(shown(ui.top.crumbWorld)); a.toTitle(); frames(1); const saved = store.get(SAVE_KEY), before = store.get(PREVIOUS_KEY);
  const f = mission({ troops: 'armour' }); begin(f); a.setSpeed(4); frames(100); game.save(); assert.equal(store.get(SAVE_KEY), saved); a.autoResolve(f.territory.id); until(() => game.replay); frames(2); game.save(); ui.debrief.close('title'); frames(2);
  assert.equal(store.get(SAVE_KEY), saved, 'byte for byte'); assert.equal(store.get(PREVIOUS_KEY), before); assert.equal(store.get(MISSION_KEY), undefined);
  a.continueGame(); assert.ok(until(() => game.started && !game.restoring) >= 0); frames(3); assert.equal(game.mission, null); assert.equal(game.camera.held, null); a.zoomOut(); frames(30); assert.equal(game.mode, 'world');
  for (const el of [ui.top.crumbWorld, ui.top.money, ui.cheats.button]) assert.ok(shown(el)); const { time } = game.world; game.paused = false; frames(20); assert.ok(game.world.time > time); toasts.length = 0; key('KeyM'); assert.equal(toasts.length, 0);
});

test('a mission that will not open is put away, and the title comes back', () => {
  a.toTitle(); const saved = store.get(SAVE_KEY); store.set(MISSION_KEY, '{"broken'); toasts.length = 0; a.continueMission(); frames(2); assert.match(toasts.join(), /could not be opened/); assert.equal(store.get(MISSION_KEY), undefined); assert.equal(game.started, false); assert.equal(store.get(SAVE_KEY), saved);
  assert.equal(missionSummary('{"broken'), null); assert.equal(missionSummary(saved), null); assert.deepEqual(errors.filter(e => !/JSON/.test(e)), []);
});
