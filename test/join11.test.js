// The main menu, cheats and single missions together: what each of them leaves for the others.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { game, frames, until, toasts, errors, store, start } from './game.harness.js';
import { SAVE_KEY, MISSION_KEY } from '../src/save.js';
import { MISSION } from '../src/world/mission.js';
import { missionText, missionLine } from '../src/ui/format.js';
import { battleHour } from '../src/render/terrain.js';

const { ui, actionsRef: a } = game, { title } = ui, shown = el => !el.hasAttribute('hidden'), page = name => title.pages[name], only = () => [...game.fights.values()][0];
const goOn = () => { assert.ok(until(() => game.started && !game.restoring) >= 0); frames(3); };
frames(3);

test('the page starts the mission that was chosen, and it is there again after leaving halfway', () => {
  title.mission.el.click(); page('mission').set({ place: 'farmland', role: 'defend', size: 'small', troops: 'infantry', enemy: 'weaker', light: 'night' }); const want = page('mission').options; page('mission').first.click(); frames(3);
  assert.ok(game.started && !title.isOpen); for (const k of Object.keys(MISSION)) assert.equal(game.mission[k], want[k]); const { name } = only().territory; a.toTitle(); frames(2);
  assert.ok(shown(title.contMission.el) && !shown(title.cont.el)); assert.equal(title.contMission.line.textContent, `Defence of ${name}, small, at night`); assert.equal(at(), title.contMission.el); title.turn('mission'); assert.ok(shown(page('mission').warning)); assert.deepEqual(page('mission').options, want, 'the choices of the last one');
  title.turn('main'); title.contMission.el.click(); goOn(); assert.equal(only().territory.name, name); assert.ok(!title.isOpen);
});
const at = () => globalThis.document.activeElement;
test('the menu of the game leaves the war out during a mission, and brings it back in a campaign', () => {
  a.menu(true); frames(2); const { el, where } = ui.menu; assert.ok(el.classList.contains('no-war') && el.classList.contains('no-air')); assert.match(where.textContent, /^Single mission: defence of .+, farmland, at night, a small battle against a weaker enemy\.$/); a.menu(false); frames(2);
  const war = el.querySelectorAll('.war-only').map(e => e.textContent); for (const s of ['World map', 'Reinforcements', 'Raise and refill troops']) assert.ok(war.includes(s), s); assert.match(war[0], /^In a campaignWin.*Troops.*Battles.*Supplies/); assert.ok(!war.some(t => /Command|Pause/.test(t))); assert.match(readFileSync(new URL('../style.css', import.meta.url), 'utf8'), /\.no-war \.war-only \{ display: none; \}/);
});
test('a minute of a mission is a minute on the clock, so the night stays a night, and a campaign keeps its own pace', () => {
  const f = only(), { hour } = f.battle.spec, was = game.clockText(); f.battle.time += 600; assert.ok(Math.abs(battleHour(f.battle.spec, f.battle.time) - hour - f.battle.time / 3600) < 1e-9); assert.notEqual(game.clockText(), was); assert.doesNotMatch(game.clockText(), /Day/); f.battle.time -= 600; assert.equal(battleHour({ hour: 10 }, 50), 11);
});
test('auto-resolve goes on when the clock stood still, and says so', () => { game.paused = true; a.autoResolve(only().territory.id); frames(1); assert.equal(game.paused, false); assert.ok(until(() => game.replay) >= 0); frames(2); ui.debrief.close('title'); frames(2); assert.ok(title.isOpen); assert.equal(store.get(MISSION_KEY), undefined); });
test('neither a mission nor a campaign without cheats takes one, and each says why', () => {
  a.newMission({}); frames(3); toasts.length = 0; a.cheat('give'); assert.match(toasts.join(), /no cheats in a single mission/); a.toTitle(); start(11); toasts.length = 0; a.cheat('give'); assert.match(toasts.join(), /started without cheats/); assert.equal(game.mission, null); frames(3); assert.ok(!shown(ui.cheats.button));
});
test('the end of a war leads to the page of a new one, and a mission left halfway is still there', () => {
  game.world.finish('blue', 'territories'); assert.ok(until(() => game.ended && ui.end.isOpen) >= 0); ui.end.close(); a.newCampaign(); frames(2);
  assert.ok(title.isOpen); assert.equal(title.page, 'campaign'); assert.equal(store.get(SAVE_KEY), undefined); assert.ok(!shown(page('campaign').warning)); title.back.click(); assert.ok(!shown(title.cont.el) && shown(title.contMission.el)); game.save(); assert.equal(store.get(SAVE_KEY), undefined, 'a war that is over stays gone');
});
test('every place reads well in both lines', () => { for (const place of MISSION.place) for (const role of MISSION.role) { const m = { place, role, size: 'normal', enemy: 'even', light: 'day' }; assert.match(missionText(m, 'Kelvik'), /^Single mission: (attack on|defence of) Kelvik, (an? [a-z ]+|farmland), by day, a medium battle against an even enemy$/); assert.match(missionLine({ ...m, name: 'Kelvik' }), /^(Attack on|Defence of) Kelvik, medium$/); } });
test('nothing threw along the way', () => assert.deepEqual(errors, []));
