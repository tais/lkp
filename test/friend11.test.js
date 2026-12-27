// What a newcomer stumbled over: double clicks on a new page, how a battle is won, campaigns that were replaced, a second tab, the bar in a mission, the help, and small windows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { game, win, doc, store, frames, until, toasts, errors } from './game.harness.js';
import { shown } from './ui.dom.js';
const { Shelf, SAVE_KEY, PREVIOUS_KEY, OLDER_KEY, MISSION_KEY, BROKEN_KEY, summary } = await import('../src/save.js');
const { guardTwice } = await import('../src/ui/twice.js'), { odds, chosen } = await import('../src/ui/odds.js'), { goalWords } = await import('../src/ui/format.js');
const { FIELDS } = await import('../src/core/constants.js'), { MISSION } = await import('../src/world/mission.js'), { Battle } = await import('../src/tactical/battle.js');
const { ui, actionsRef: act } = game, { title } = ui, css = readFileSync(new URL('../style.css', import.meta.url), 'utf8'), battleCode = readFileSync(new URL('../src/tactical/battle.js', import.meta.url), 'utf8');
const mission = (options = {}) => { act.newMission({ seed: 5, ...options }); frames(2); return game.fight; }, seedOf = key => (summary(store.get(key)) || {}).seed, live = f => { f.battle.command('blue', { type: 'begin' }); frames(3); };
const start = seed => { title.seed.value = String(seed); title.form.dispatch('submit'); frames(2); };
const say = text => toasts.filter(t => t.includes(text)).length;
frames(3);

// ---------- double clicks ----------
test('the second click of a double click presses nothing on a page that has just come', () => {
  const on = {}, fake = { addEventListener: (type, fn) => { (on[type] ||= []).push(fn); } }; let page = 'main'; const drawn = guardTwice(fake, () => page);
  const fire = (type, t, x = 100, o = {}) => { const e = { type, timeStamp: t, clientX: x, clientY: 50, detail: 1, stopped: false, preventDefault() {}, stopImmediatePropagation() { this.stopped = true; }, ...o }; for (const fn of on[type] || []) fn(e); return e.stopped; };
  const press = (t, x) => ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map(type => fire(type, t, x)); const none = Array(5).fill(false), all = Array(5).fill(true);
  assert.deepEqual(press(-900), all, 'before there is anything to see'); drawn(-800); assert.deepEqual(press(0), none); page = 'help'; drawn(20); assert.deepEqual(press(180), all, 'the second one'); assert.deepEqual(press(330), all, 'and a third'); assert.deepEqual(press(1000), none, 'a new click works');
  assert.deepEqual(press(1200), none, 'on a page that stays every click counts'); page = 'main'; assert.deepEqual(press(1300, 300), all, 'not drawn yet'); drawn(3000); assert.deepEqual(press(2900, 400), all, 'clicked before it was drawn'); assert.deepEqual(press(3050, 500), all, 'nobody aims so fast'); assert.deepEqual(press(3150, 700), none); page = 'battle'; drawn(3310); press(3400, 700); assert.equal(fire('click', 3500, 0, { detail: 0 }), false, 'Enter is not a click of the mouse');
});
test('every page of the title, the report, the menu and a battle has a word of its own', () => {
  const words = []; for (const page of ['main', 'campaign', 'mission', 'help']) { title.turn(page); words.push(ui.page()); } title.turn('main'); const f = mission(); words.push(ui.page()); act.menu(true); frames(2); words.push(ui.page()); act.menu(false); frames(2);
  live(f); act.autoResolve(f.territory.id); until(() => game.replay); frames(2); words.push(ui.page()); assert.equal(new Set(words).size, words.length, words.join(' | ')); ui.debrief.close('title'); frames(2); assert.equal(ui.page(), words[0]); assert.equal(store.get('lkp.edge'), '1');
});

// ---------- how a battle is won ----------
test('the bar for deployment says what wins, by the rules', () => {
  for (const [size, field] of Object.entries(FIELDS)) for (const role of MISSION.role) {
    const f = mission({ size, role }), { battle } = f, words = ['', '', '', 'three', 'four', 'five'][battle.objectives.length]; frames(4); assert.equal(battle.timeLimit, field.minutes * 60);
    assert.equal(goalWords(battle).join(' '), role === 'attack' ? `Take all ${words} flags in ${field.minutes} minutes` : `Hold one of the ${words} flags for ${field.minutes} minutes`); assert.equal(ui.orders.deploy.childNodes[0].textContent, goalWords(battle).join(' ')); act.toTitle();
  }
  assert.deepEqual(goalWords({ objectives: [1], timeLimit: 60, spec: { attacker: 'blue' } }), ['Take the flag', 'in 1 minute']); assert.deepEqual(goalWords({ objectives: [1, 2], timeLimit: 900, spec: { attacker: 'red' } }), ['Hold one of the two flags', 'for 15 minutes']);
});
test('and it is true: every flag for 25 seconds wins the attack, one flag at the end of the time holds the ground', () => {
  const play = (role, own, seconds) => { const { battle: b } = mission({ role }); const copy = new Battle(b.spec); copy.command('blue', { type: 'begin' }); copy.time = copy.timeLimit - seconds; copy._stepObjectives = () => {}; const hold = copy.attacker; copy.objectives.forEach((o, i) => { o.owner = own(i) ? hold : copy.defender; }); if (copy.objectives.every(o => o.owner === hold)) copy.sides[hold].holdTimer = 25; for (let i = 0; i < 40 && !copy.result; i++) { copy.time += 0.05; copy._checkEnd(); } act.toTitle(); return copy.result && [copy.result.winner, copy.result.reason]; };
  assert.deepEqual(play('attack', () => true, 100), ['blue', 'objectives']); assert.deepEqual(play('defend', i => i > 0, 1), ['blue', 'time']); assert.deepEqual(play('attack', i => i > 0, 1), ['red', 'time']); assert.match(battleCode, /HOLD_TIME = 25;/); assert.match(ui.menu.pages.how.textContent, /every flag for 25 seconds/);
});
test('the help has two short groups, the battle first, and a mission shows only that one', () => {
  const groups = ui.menu.pages.how.querySelectorAll('section'); assert.deepEqual(groups.map(g => g.childNodes[0].textContent), ['In a battle', 'In a campaign']); for (const g of groups) assert.equal(g.querySelector('dt').textContent, 'Win'); assert.ok(groups[1].classList.contains('war-only') && !groups[0].classList.contains('war-only')); assert.match(css, /\.no-war \.war-only \{ display: none; \}/);
  assert.doesNotMatch(groups[0].textContent, /campaign|town|capital|drone/i); assert.ok(ui.menu.pages.how.textContent.split(/\s+/).length < 160, 'short, also with the signs of round nineteen'); assert.doesNotMatch(ui.menu.pages.how.textContent, /[\u2013\u2014;]/);
  mission(); act.menu(true); frames(2); assert.ok(ui.menu.el.classList.contains('no-war') && ui.menu.el.classList.contains('no-air')); act.menu(false); act.toTitle();
});
test('the help on the title speaks of drones only when there is an air war', () => {
  const help = title.pages.help.el, off = () => { title.turn('help'); const is = help.classList.contains('no-air'); title.turn('main'); return is; }; ui.showTitle({}); assert.equal(off(), true); ui.showTitle({ canContinue: true, saved: { day: 1, held: 1, level: 'normal', seed: 1, air: true } }); assert.equal(off(), false);
  ui.showTitle({}); title.pages.campaign.air.pick(true); assert.equal(off(), false, 'chosen for the next one'); ui.showTitle({}); assert.ok(help.querySelectorAll('.air-only').length > 0);
});

// ---------- the bar at the top ----------
test('in a mission the bar starts from the enemy you chose, in a campaign from the reports', () => {
  const word = enemy => { mission({ enemy }); frames(9); const said = ui.top.battle.oddsWord.textContent; act.toTitle(); return said; }; assert.deepEqual(MISSION.enemy.map(word), ['Ahead', 'Even', 'Behind']);
  assert.equal(chosen(null), undefined); const { battle } = mission(), told = { ...battle.spec, reported: 3 }, b = new Battle(told); assert.equal(odds(b, undefined).share, odds(b).share); assert.ok(odds(b).share < odds(b, 1).share); act.toTitle();
});

// ---------- replaced campaigns ----------
const campaign = (seed, hours) => { start(seed); game.world.time += hours; game.save(); act.toTitle(); };
test('the last campaign that was replaced can always come back, and a long one never goes for a short one', () => {
  store.clear(); campaign(101, 90); campaign(102, 8); assert.equal(seedOf(PREVIOUS_KEY), 101); campaign(103, 0); assert.deepEqual([SAVE_KEY, PREVIOUS_KEY, OLDER_KEY].map(seedOf), [103, 102, 101]);
  title.turn('campaign'); const p = title.pages.campaign; assert.match(p.warning.textContent, /You can bring it back here\. Seed 102 is then gone for good\.$/); assert.ok(shown(p.last.el) && shown(p.older.el)); assert.match(p.last.text.textContent, /seed 102/); assert.match(p.older.text.textContent, /seed 101/);
  campaign(104, 0); assert.deepEqual([SAVE_KEY, PREVIOUS_KEY, OLDER_KEY].map(seedOf), [104, 103, 101], 'what the page said'); for (let i = 0; i < 4; i++) campaign(110 + i, 2); assert.equal(seedOf(OLDER_KEY), 101, 'and still there after many');
  title.turn('campaign'); p.older.back.click(); assert.deepEqual([SAVE_KEY, PREVIOUS_KEY, OLDER_KEY].map(seedOf), [101, 113, undefined], 'one of two hours is only kept as the last one'); title.turn('campaign'); p.last.back.click(); assert.deepEqual([SAVE_KEY, PREVIOUS_KEY].map(seedOf), [113, 101], 'the two change places');
  assert.equal(new Shelf(() => localStorage).undoReplace(OLDER_KEY), false);
});
test('a save that cannot be read is set aside when a new campaign takes its place, and a war that is over is not kept', () => {
  store.clear(); store.set(SAVE_KEY, '{"from":"later"}'); const s = new Shelf(() => localStorage); s.replace(); assert.equal(store.get(BROKEN_KEY), '{"from":"later"}'); assert.ok(!store.has(SAVE_KEY) && !store.has(PREVIOUS_KEY));
  campaign(120, 5); const o = JSON.parse(store.get(SAVE_KEY)); o.world.over = { winner: 'red' }; s.set(SAVE_KEY, JSON.stringify(o)); s.replace(); assert.ok(!store.has(PREVIOUS_KEY)); store.clear(); act.toTitle();
});

// ---------- two tabs ----------
test('what another tab saved since is not overwritten, and the game says so once a minute and on the way out', () => {
  store.clear(); start(130); game.save(); const other = JSON.parse(store.get(SAVE_KEY)); other.world.time += 9; other.world.sides.blue.points = 1234; const theirs = JSON.stringify(other); store.set(SAVE_KEY, theirs); toasts.length = 0; frames(5); game.save(); assert.equal(store.get(SAVE_KEY), theirs); assert.equal(say('another tab'), 1); game.save(); frames(20); game.save(); assert.equal(say('another tab'), 1);
  const t = game.view.time; until(() => game.view.time > t + 61); frames(110); assert.equal(say('another tab'), 2); act.toTitle(); assert.equal(say('another tab'), 3); assert.equal(store.get(SAVE_KEY), theirs); assert.match(ui.toastBox.textContent, /another tab/, 'it stands on the title');
  toasts.length = 0; act.continueGame(); until(() => game.started && !game.restoring); frames(3); game.save(); assert.equal(say('another tab'), 0); assert.notEqual(store.get(SAVE_KEY), theirs, 'this tab has it now'); assert.ok(game.world.sides.blue.points >= 1234);
});
test('coming back to a tab tells at once, and a war that ends there does not throw the other save away', () => {
  const o = JSON.parse(store.get(SAVE_KEY)); o.world.time += 5; const theirs = JSON.stringify(o); store.set(SAVE_KEY, theirs); toasts.length = 0; game.shelf.finish(SAVE_KEY); assert.equal(store.get(SAVE_KEY), theirs); game.save(); assert.equal(say('another tab'), 1);
  act.toTitle(); title.seed.value = '131'; title.form.dispatch('submit'); frames(2); assert.equal(seedOf(SAVE_KEY), 131); assert.equal(store.get(PREVIOUS_KEY), theirs, 'a new campaign puts the newer one on the shelf'); act.toTitle();
});
test('a mission has the same care, and a new one takes the place of the old one as the page says', () => {
  mission(); game.save(); const o = JSON.parse(store.get(MISSION_KEY)); o.world.time += 1; const theirs = JSON.stringify(o); store.set(MISSION_KEY, theirs); toasts.length = 0; game.save(); assert.equal(store.get(MISSION_KEY), theirs); assert.equal(say('another tab'), 1); act.toTitle(); assert.equal(store.get(MISSION_KEY), theirs);
  toasts.length = 0; mission({ size: 'normal' }); game.save(); assert.notEqual(store.get(MISSION_KEY), theirs); assert.equal(say('another tab'), 0); act.toTitle(); store.clear();
});

// ---------- small windows ----------
test('on a phone the first press on Start says what the game needs, and the second one goes on', () => {
  const was = globalThis.matchMedia, asked = []; globalThis.matchMedia = q => { asked.push(q); return { matches: true }; };
  try {
    ui.showTitle({ page: 'mission' }); const p = title.pages.mission, before = ui.page(); assert.ok(!shown(p.needs)); p.first.click(); frames(2); assert.ok(title.isOpen && !game.started); assert.ok(shown(p.needs)); assert.equal(p.needs.textContent, 'You need a computer with a mouse to play this.'); assert.equal(p.first.textContent, 'Start anyway'); assert.notEqual(ui.page(), before, 'a double click does not go past it');
    p.first.click(); frames(2); assert.ok(game.started && game.mission); act.toTitle(); assert.equal(p.first.textContent, 'Start'); title.turn('campaign'); title.form.dispatch('submit'); assert.ok(!game.started); title.form.dispatch('submit'); frames(2); assert.ok(game.started && !game.mission); act.toTitle();
    assert.ok(css.includes(`@media ${asked[0]} { .phone-line`), 'the same windows as the line on the title');
  } finally { globalThis.matchMedia = was; }
  ui.showTitle({ page: 'mission' }); title.pages.mission.first.click(); frames(2); assert.ok(game.started, 'on a computer at once'); act.toTitle();
});
test('style.css: the menu is one height, and stays on a narrow screen', () => {
  assert.match(css, /\.menu-card \{[^}]* height: 48rem;/); assert.match(css, /@media \(max-width: 1000px\) \{ \.sys \{ position: absolute; right: 0;/); assert.match(css, /\.deploybar h2 span \{ display: block; \}/);
});
test('nothing threw along the way', () => { assert.deepEqual(errors, []); assert.ok(doc && win); });
