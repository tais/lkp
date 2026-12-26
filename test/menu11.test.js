// The main menu: what is on it with and without a save, its pages, the arrow keys, cheats on or off for a whole campaign, the help, and the card of a link.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { game, win, doc, store, frames, toasts, errors, start } from './game.harness.js';
import { shown, writes } from './ui.dom.js';
const { Shelf, SAVE_KEY, PREVIOUS_KEY, pack, openSave } = await import('../src/save.js');
const { MISSION, DEFAULT_MISSION, missionForces } = await import('../src/world/mission.js');
const { MISSION_WORDS, missionLine, savedLine } = await import('../src/ui/format.js');
const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

const { ui, actionsRef: act } = game, { title } = ui, page = name => title.pages[name], sent = [];
act.newMission = options => { sent.push(options); }; act.continueMission = () => { sent.push('continue'); };
const menu = () => title.entries.filter(e => shown(e.el)).map(e => e.el.querySelector('.entry-name').textContent), strong = () => title.entries.filter(e => shown(e.el) && e.el.classList.contains('is-strong')).map(e => e.el.querySelector('.entry-name').textContent);
const press = code => win.dispatch('keydown', { code, key: code.length === 1 ? code : '', target: doc.activeElement, stopImmediatePropagation() {} }), at = () => doc.activeElement, cheats = () => ui.cheats.button;
const goOn = () => { act.continueGame(); for (let i = 0; i < 3000 && game.restoring; i++) frames(1); frames(8); }; // the battles of a save are played again first
const saved = { day: 2, held: 9, towns: 20, level: 'normal', seed: 5, battles: [] }, half = { ...DEFAULT_MISSION, role: 'defend', place: 'airfield', enemy: 'stronger', light: 'night' };
frames(3);

test('somebody new sees three buttons, and two of them weigh the same', () => {
  assert.ok(title.isOpen); assert.deepEqual(menu(), ['New campaign', 'Single mission', 'Help']); assert.deepEqual(strong(), ['New campaign', 'Single mission']);
  assert.match(title.mission.el.textContent, /Quick to try: one battle, about ten minutes/); assert.ok(!shown(title.head)); for (const p of Object.values(title.pages)) assert.ok(!shown(p.el));
});
test('with a save there is one strong button, and a line that says what it leads to', () => {
  ui.showTitle({ canContinue: true, saved }); assert.deepEqual(menu(), ['Continue', 'New campaign', 'Single mission', 'Help']); assert.deepEqual(strong(), ['Continue']); assert.equal(title.cont.line.textContent, 'Day 2, 9 of 20 towns, normal level');
  ui.showTitle({ canContinue: true, saved, mission: half }); assert.deepEqual(menu(), ['Continue', 'Continue mission', 'New campaign', 'Single mission', 'Help']); assert.deepEqual(strong(), ['Continue']); assert.equal(title.contMission.line.textContent, 'Defence of an airfield, small, at night'); assert.equal(missionLine({ ...half, name: 'Kelvik', minutes: 6 }).replace(/\u00a0/g, ' '), 'Defence of Kelvik, small, at night, 6 min in'); assert.match(missionLine({ ...DEFAULT_MISSION, name: 'Kelvik', minutes: 9, over: true }), /^Attack on Kelvik, small, the report waits$/);
  title.contMission.el.click(); assert.equal(sent.pop(), 'continue'); assert.ok(title.isOpen, 'it closes when the mission is there');
  ui.showTitle({ mission: half }); assert.deepEqual(menu(), ['Continue mission', 'New campaign', 'Single mission', 'Help']); assert.deepEqual(strong(), ['Continue mission']);
  assert.equal(savedLine({ ...saved, air: true, battles: ['a'] }).replace('\u00a0', ' '), 'Day 2, 9 of 20 towns, normal level, air war, 1 battle'); assert.equal(savedLine({ ...saved, over: true }), 'Day 2, 9 of 20 towns, the war is over');
});
test('every button opens its page, Back and Escape lead to the menu again', () => {
  ui.showTitle({}); for (const [name, words] of [['campaign', 'New campaign'], ['mission', 'Single mission'], ['help', 'Help']]) for (const leave of [() => title.back.click(), () => press('Escape')]) {
    title[name].el.click(); assert.equal(title.heading.textContent, words); assert.ok(shown(page(name).el) && shown(title.back) && !shown(title.main)); assert.equal(Object.values(title.pages).filter(p => shown(p.el)).length, 1);
    leave(); assert.ok(shown(title.main) && !shown(title.head) && !shown(page(name).el)); assert.equal(at(), title[name].el, 'where you were');
  }
  press('Escape'); assert.ok(title.isOpen && !game.menuOpen, 'on the first page there is nothing to go back to');
});
test('the arrows go from line to line and through a line, and Enter presses the strong button when nothing is chosen', () => {
  ui.showTitle({}); assert.equal(at(), title.campaign.el); press('ArrowDown'); assert.equal(at(), title.mission.el); press('ArrowDown'); press('ArrowDown'); assert.ok(title.volume.steps.includes(at()), 'the settings come last'); press('ArrowDown'); assert.equal(at(), title.campaign.el); press('ArrowUp'); press('ArrowUp'); press('ArrowUp'); assert.equal(at(), title.mission.el);
  title.turn('mission'); const { picks, first, dice } = page('mission'); assert.equal(at(), first, 'Start is ready'); assert.equal(win.dispatch('keydown', { code: 'Enter', key: 'Enter', repeat: true, target: first, stopImmediatePropagation() {} }).defaultPrevented, true, 'a key that is held down does not run on to it'); press('ArrowRight'); assert.equal(at(), dice); press('ArrowLeft'); press('ArrowUp'); assert.equal(at().textContent, 'Day'); press('ArrowRight'); assert.equal(picks.light.value, 'night'); assert.equal(at().textContent, 'Night'); press('ArrowRight'); assert.equal(picks.light.value, 'night'); press('ArrowUp'); assert.equal(at().getAttribute('aria-checked'), 'true', 'a line is entered at what is chosen'); picks.light.pick('day');
  doc.activeElement = doc.body; press('Enter'); assert.deepEqual(sent.pop(), page('mission').options); title.turn('campaign'); title.seed.focus(); press('ArrowLeft'); assert.equal(at(), title.seed, 'in the text the cursor moves'); press('ArrowUp'); assert.equal(at().textContent, 'Off'); assert.equal(win.dispatch('keydown', { code: 'KeyN', key: 'n', target: doc.body }).defaultPrevented, false); title.turn('main');
});
test('a single mission: Start alone is a good battle, and every choice there is can be made', () => {
  ui.showTitle({ page: 'mission' }); const p = page('mission'); assert.equal(title.heading.textContent, 'Single mission'); assert.deepEqual(p.options, DEFAULT_MISSION); p.first.click(); assert.deepEqual(sent.pop(), DEFAULT_MISSION); assert.ok(title.isOpen);
  const numbers = () => p.el.querySelectorAll('.count').map(c => [Number(c.querySelector('strong').textContent.split(' ')[0]), c.querySelectorAll('i').length]);
  for (const [what, keys] of Object.entries(MISSION)) { assert.equal(p.picks[what].buttons.length, keys.length); keys.forEach((key, i) => { assert.ok(MISSION_WORDS[what][key], `${what} ${key} has a word`); assert.match(p.picks[what].buttons[i].innerHTML, /<svg/); p.picks[what].buttons[i].click(); assert.equal(p.options[what], key); const { blue, red } = missionForces(p.options); assert.deepEqual(numbers(), [[blue.length, blue.length], [red.length, red.length]]); }); }
  assert.ok(!/Tank|Militia/.test(p.el.textContent), 'what the enemy has is for your soldiers to find out'); for (let i = 0; i < 20; i++) { const was = JSON.stringify(p.options); p.dice.click(); assert.notEqual(JSON.stringify(p.options), was); for (const [what, key] of Object.entries(p.options)) assert.ok(MISSION[what].includes(key)); }
  assert.ok(!shown(p.warning)); ui.showTitle({ page: 'mission', mission: half, choices: { ...half, seed: 7, at: 't3' } }); assert.ok(shown(p.warning)); assert.deepEqual(p.options, half, 'only the choices'); p.set(DEFAULT_MISSION);
  for (const place of MISSION.place) assert.match(missionLine({ ...DEFAULT_MISSION, place }), /^Attack on (a |an )?[a-z ]+, small$/);
});
test('the help says the same as the menu of the game, and brings the tips back', () => {
  const words = el => el.querySelectorAll('dt').concat(el.querySelectorAll('dd')).map(e => e.textContent).sort(), help = page('help'); assert.deepEqual(words(help.el), words(ui.menu.el)); assert.ok(words(help.el).length > 100);
  ui.showTitle({ page: 'help' }); const parts = Object.values(help.parts), one = () => parts.filter(shown).length; assert.equal(one(), 1); for (const b of help.tabs.buttons) { b.click(); assert.equal(one(), 1); } assert.ok(shown(help.parts.rest));
  frames(2); const { tips } = game.settings; help.tips.el.click(); frames(2); assert.equal(game.settings.tips, !tips); assert.equal(help.tips.el.getAttribute('aria-checked'), String(!tips)); if (game.settings.tips) help.tips.el.click(); frames(2); ui.coach.at.fill(99); help.tips.el.click(); frames(2); assert.equal(game.settings.tips, true); assert.ok(ui.coach.at.every(n => n === 0), 'who asks for tips gets them from the start');
});
test('a campaign without cheats has no button for them and refuses the command, also after a reload', () => {
  assert.equal(new Shelf(() => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} })).settings().cheats, false, 'off by default'); start(11); assert.equal(game.cheats.off, true); frames(8); assert.ok(!shown(cheats())); const had = game.world.sides.blue.points, n = toasts.length;
  act.cheat('give'); act.cheat('points', true); assert.equal(game.world.sides.blue.points, had); assert.ok(!game.cheats.points); assert.deepEqual(toasts.slice(n), Array(2).fill('This campaign was started without cheats.')); game.save(); act.toTitle(); goOn(); assert.equal(game.cheats.off, true); assert.ok(!shown(cheats()));
});
test('with cheats the button is there, and the choice is remembered', () => {
  act.toTitle(); title.turn('campaign'); assert.equal(page('campaign').cheats.value, false); page('campaign').cheats.buttons[1].click(); assert.match(page('campaign').line.textContent, /^Cheats, on\. /); title.form.dispatch('submit'); frames(8); assert.equal(game.cheats.off, false); assert.ok(shown(cheats()));
  const had = game.world.sides.blue.points; act.cheat('give'); assert.equal(game.world.sides.blue.points, had + 1000); cheats().click(); assert.ok(ui.cheats.open); assert.equal(new Shelf().settings().cheats, true); act.toTitle(); assert.equal(page('campaign').cheats.value, true); assert.ok(shown(title.main));
  act.newGame(12, 'normal', 'small', false, false); frames(8); assert.ok(!shown(cheats()) && !ui.cheats.open, 'the panel does not stay behind'); assert.equal(new Shelf().settings().cheats, false);
});
test('a campaign saved by an older version keeps its button', () => {
  game.save(); const old = JSON.parse(store.get(SAVE_KEY)); old.cheats = { calm: false }; const { cheats: kept } = openSave(JSON.stringify(old)); assert.ok(!kept.off); act.toTitle(); store.set(SAVE_KEY, JSON.stringify(old)); game.started = false; goOn(); assert.ok(shown(cheats())); const had = game.world.sides.blue.points; act.cheat('give'); assert.equal(game.world.sides.blue.points, had + 1000);
  assert.ok(!('off' in JSON.parse(JSON.stringify(pack({ world: game.world, cheats: { calm: false } }))).cheats));
});
test('a new campaign says what it replaces, and the page brings it back', () => {
  act.toTitle(); store.delete(PREVIOUS_KEY); game.showTitle('campaign'); const p = page('campaign'); assert.ok(shown(p.warning) && !shown(p.last.el)); const { seed } = game.world; title.seed.value = '999'; title.form.dispatch('submit'); frames(3); assert.equal(game.world.seed, 999); act.toTitle(); assert.equal(title.campaign.line.textContent, 'Or bring back the one you replaced'); title.turn('campaign'); assert.ok(shown(p.last.el) && !shown(p.older.el)); assert.match(p.last.text.textContent, new RegExp(`^Replaced: day 1, .* seed ${seed}\\.$`));
  p.last.back.click(); assert.ok(shown(title.main)); assert.deepEqual(strong(), ['Continue']); assert.equal(at(), title.cont.el); assert.equal(JSON.parse(store.get(SAVE_KEY)).world.seed, seed);
});
test('the mouse over a choice shows its line for as long as it is there', () => {
  const p = page('campaign'); title.turn('campaign'); p.level.buttons[1].click(); const was = p.line.textContent; p.size.buttons[2].dispatch('pointerenter'); assert.match(p.line.textContent, /^Map, large\. 26 towns/); p.size.buttons[2].dispatch('pointerleave'); assert.equal(p.line.textContent, was); assert.equal(p.size.value, game.settings.size, 'looking is not choosing');
});
test('a menu that stands still writes nothing, and no text has a dash or a semicolon', () => {
  for (const name of ['main', 'campaign', 'mission', 'help']) { title.turn(name); frames(3); const n = writes.n; frames(5); assert.equal(writes.n, n, name); } assert.doesNotMatch(title.el.textContent, /[\u2013\u2014;]/);
});
test('a link shows a card, and a phone reads what the game is made for', () => {
  const html = read('index.html'), meta = name => (new RegExp(`<meta (?:property|name)="${name}" content="([^"]+)">`).exec(html) || [])[1], css = read('style.css');
  for (const s of ['og', 'twitter']) { assert.equal(meta(`${s}:title`), 'Last Known Position'); assert.equal(meta(`${s}:image`), 'https://tais.github.io/lkp/docs/img/battle.jpg'); assert.match(meta(`${s}:description`), /^[^.]{40,200}\.$/, 'one sentence'); } assert.equal(meta('og:url'), 'https://tais.github.io/lkp/'); assert.equal(meta('twitter:card'), 'summary_large_image');
  assert.equal(title.el.querySelector('.phone-line').textContent, 'Made for a computer with a mouse.'); assert.match(css, /\.phone-line \{ display: none;/); assert.match(css, /@media [^{]*\(max-width: 760px\)[^{]*\(pointer: coarse\) \{ \.phone-line \{ display: block; \} \}/);
});
test('nothing threw along the way', () => assert.deepEqual(errors, []));
