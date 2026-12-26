// Round two of the conductor: saving in the middle of a battle, timers, the end of a war, the menu, planning before Begin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, until, click, right, key, at, second, enter, end, move, store, toasts, errors, canvas, win } from './game.harness.js';
import { SAVE_KEY, PREVIOUS_KEY, OLDER_KEY, BROKEN_KEY, Shelf, summary, openSave, rebuild, packBattle, fingerprint } from '../src/save.js';
import { outcome } from '../src/game.js';
import { keyCode } from '../src/ui/input.js';
import { Battle } from '../src/tactical/battle.js';

const act = game.actionsRef, blue = f => f.battle.squadsOf('blue').filter(s => s.active), first = () => [...game.fights.values()][0], saved = () => JSON.parse(store.get(SAVE_KEY));
const heard = []; { const ui = game.audio.ui.bind(game.audio); game.audio.ui = n => { heard.push(n); ui(n); }; }
const campaign = seed => { act.newGame(seed); act.togglePause(); until(() => game.fights.size); return first(); }; // a new war waits until you start the clock
const said = text => toasts.some(t => t.includes(text)), since = fn => { toasts.length = heard.length = 0; fn(); return { toasts: [...toasts], heard: [...heard] }; };
const quietly = fn => { const n = errors.length, ce = console.error; fn(); errors.length = n; console.error = ce; }; // for errors the game should log and survive
const finish = b => { while (b.phase === 'live') b.step(); return b; };
const drive = (gen, r = gen.next()) => { while (!r.done) r = gen.next(); return r.value; };
const press = (x0, y0, x1, y1, ms, button = 0, o = {}) => { const e = { pointerId: 1, button, ...o }; canvas.dispatch('pointerdown', { ...e, clientX: x0, clientY: y0 }); win.clock += ms; canvas.dispatch('pointermove', { ...e, clientX: x1, clientY: y1 }); canvas.dispatch('pointerup', { ...e, clientX: x1, clientY: y1 }); };
let A;

// ---------- the save file ----------
test('a battle comes back exactly from its paper and its commands, and not at all when the rules are different', () => {
  A = campaign(11); const b = new Battle(JSON.parse(JSON.stringify(A.battle.spec))), z = b.sides.blue.zone; b.command('blue', { type: 'begin' });
  for (let i = 0; i < 900; i++) {
    const q = b.squadsOf('blue').filter(s => s.active);
    if (i % 70 === 5 && q.length) b.command('blue', { type: 'order', squadIds: [q[i % q.length].id], order: ['move', 'defend', 'fire', 'ambush'][i % 4], x: z.x + 40 + i % 60, y: z.y + 30, queue: i % 3 === 0 });
    if (i === 300) b.command('blue', { type: 'delegate', on: true }); if (i === 450) b.command('blue', { type: 'support', kind: 'artillery', x: 120, y: 90 });
    if (i === 500) b.reinforce('red', JSON.parse(JSON.stringify(b.spec.forces.red.slice(0, 2))).map((s, k) => ({ ...s, id: `x${k}` })), 'north');
    b.step();
  }
  const rec = JSON.parse(JSON.stringify(packBattle(b))); assert.ok(rec.log.every(e => e.by !== 'ai')); assert.ok(b.log.length > rec.log.length);
  const back = drive(rebuild(rec)); assert.ok(back, 'rebuilt'); assert.equal(fingerprint(back), fingerprint(b)); assert.deepEqual([...back.map.tiles], [...b.map.tiles]); assert.deepEqual(back.sides.blue.contacts, b.sides.blue.contacts);
  finish(b); finish(back); assert.deepEqual(back.result, b.result, 'and it goes on the same way');
  assert.equal(drive(rebuild({ ...rec, check: 'x' })), null);
});
test('the title knows what is on the shelf, for old saves and new ones', () => {
  const bare = JSON.stringify(game.world.toJSON()), s = summary(bare); assert.equal(s.day, 1); assert.equal(s.seed, 11); assert.equal(s.held, game.world.held('blue').length); assert.deepEqual(s.battles, [A.territory.name]);
  game.save(); assert.deepEqual(summary(store.get(SAVE_KEY)), s); assert.equal(summary('{'), null); assert.equal(summary(null), null); assert.deepEqual(openSave(bare).fights, []);
});
test('a save that makes no sense is refused before anything is touched', () => {
  const o = game.world.toJSON(); for (const broken of [{ ...o, groups: undefined }, { ...o, version: 9 }, { ...o, groups: o.groups.map(g => ({ ...g, squads: g.squads.map(s => ({ ...s, soldiers: undefined })) })) }, null]) assert.throws(() => openSave(JSON.stringify(broken)));
});
test('when the browser keeps nothing, the campaign stays in memory', () => {
  const s = new Shelf(() => { throw new Error('blocked'); }); assert.equal(s.set('a', '1'), false); assert.equal(s.get('a'), '1'); s.drop('a'); assert.equal(s.get('a'), null); assert.equal(s.settings().volume, 1);
});

// ---------- picking up where you left off ----------
test('a reload in the middle of a battle brings you back into it, paused', () => {
  enter(A); key('Enter', 'Enter'); frames(6); const [a] = blue(A); game.select(a.id, false); right(...at(A, a.x + 12, a.y + 4)); frames(120);
  win.document.hidden = true; win.document.listeners.visibilitychange.forEach(fn => fn()); win.document.hidden = false; // the page goes away
  const was = fingerprint(A.battle), time = game.world.time, orders = JSON.stringify(blue(A).map(s => s.order)); act.toTitle(); frames(3); assert.equal(game.started, false); assert.ok(game.ui.title.isOpen);
  act.continueGame(); assert.ok(game.restoring, 'it takes more than one frame'); assert.equal(game.started, false); until(() => !game.restoring); frames(2);
  const f = first(); assert.notEqual(f, A); assert.equal(fingerprint(f.battle), was); assert.equal(JSON.stringify(blue(f).map(s => s.order)), orders); assert.equal(game.world.time, time);
  assert.equal(game.paused, true, 'paused'); assert.equal(game.fight, f, 'the camera is on your battle'); assert.equal(f.commanded, true, 'commanded'); assert.equal(game.ui.title.isOpen, false); act.togglePause(); A = f;
});
test('a battle that comes out differently starts again, and the game says so', () => {
  const o = saved(); o.fights[0].check = 'other'; store.set(SAVE_KEY, JSON.stringify(o)); const r = since(() => { act.toTitle(); store.set(SAVE_KEY, JSON.stringify(o)); act.continueGame(); until(() => !game.restoring); });
  assert.equal(first().battle.phase, 'deploy'); assert.ok(r.toasts.some(t => t.includes(first().territory.name) && t.includes('again from deployment')), r.toasts.join()); act.togglePause();
});
test('a broken save leaves you on the title and is set aside', () => {
  act.toTitle(); store.set(SAVE_KEY, '{"version":1}'); const world = game.world; quietly(() => act.continueGame()); assert.equal(game.started, false); assert.equal(game.world, world); assert.equal(store.get(BROKEN_KEY), '{"version":1}'); assert.equal(store.has(SAVE_KEY), false); assert.ok(said('could not be opened'));
});
test('a new campaign keeps the one it replaced last, and the longest from before that', () => {
  store.clear(); campaign(11); game.world.step(20 * 5); game.world.drainEvents(); game.save(); const old = store.get(SAVE_KEY);
  act.newGame(23); frames(2); assert.equal(summary(store.get(SAVE_KEY)).seed, 23); assert.equal(summary(store.get(PREVIOUS_KEY)).seed, 11);
  act.toTitle(); act.newGame(24); frames(2); assert.equal(summary(store.get(PREVIOUS_KEY)).seed, 23, 'the last one, however short'); assert.equal(summary(store.get(OLDER_KEY)).seed, 11, 'a campaign of a few seconds does not push it out');
  act.undoNewGame(true); assert.equal(game.started, false); assert.equal(summary(store.get(SAVE_KEY)).seed, 11); assert.equal(summary(store.get(SAVE_KEY)).day, summary(old).day); assert.equal(summary(store.get(PREVIOUS_KEY)).seed, 24, 'what was there now takes its place'); assert.equal(store.has(OLDER_KEY), false);
});
test('a browser that keeps nothing is mentioned once', () => {
  const set = game.shelf.storage; game.shelf.storage = () => { throw new Error('full'); };
  try { const r = since(() => { act.newGame(23); frames(2); game.save(); game.save(); }); assert.equal(r.toasts.filter(t => t.includes('does not keep saves')).length, 1); } finally { game.shelf.storage = set; }
});

// ---------- waiting for the player ----------
test('waiting is measured in the time of the player, at any speed', () => {
  act.newGame(11); act.setSpeed(4); assert.equal(game.paused, false); until(() => game.fights.size); A = first(); assert.equal(game.speed, 1, 'contact on the world map slows the clock'); act.setSpeed(4); frames(100);
  assert.equal(A.battle.phase, 'deploy', 'ten seconds are ten seconds'); const left = game.view.planLeft[A.territory.id]; assert.ok(left > 33 && left < 36, `${left}`);
  const r = since(() => until(() => A.battle.phase !== 'deploy', 500)); assert.ok(r.toasts.some(t => t.includes('started the battle at')), r.toasts.join()); assert.ok(r.heard.includes('alert')); assert.equal(game.view.planLeft[A.territory.id], undefined);
});
test('the lieutenant hands a battle back that he was only minding', () => {
  enter(A); assert.equal(A.battle.sides.blue.delegated, true, 'you never commanded this one'); act.delegate(false); act.zoomOut(); frames(30); act.setSpeed(4); frames(60); assert.equal(A.battle.sides.blue.delegated, false, 'eight seconds away');
  until(() => A.battle.sides.blue.delegated, 300); assert.ok(A.lent); act.setSpeed(1); enter(A); frames(2); assert.equal(A.battle.sides.blue.delegated, false); assert.equal(A.commanded, true);
  act.delegate(true); act.zoomOut(); frames(30); enter(A); assert.equal(A.battle.sides.blue.delegated, true, 'given away on purpose stays given away');
});
test('every battle can be read afterwards, only the one you watched opens by itself', () => {
  act.delegate(false); act.zoomOut(); frames(30); const r = since(() => { A.battle.command('red', { type: 'withdraw' }); finish(A.battle); frames(3); });
  assert.equal(game.replay, null); assert.equal(game.debriefs.length, 1); assert.equal(A.view, null); assert.ok(r.toasts.some(t => t.startsWith(A.territory.name) && /lost|wounded|No losses/.test(t)), r.toasts.join());
  frames(2); act.toTitle(); act.continueGame(); until(() => !game.restoring); frames(2); assert.equal(game.debriefs.length, 1, 'also after a reload');
  if (game.paused) act.togglePause(); act.setSpeed(4); act.openDebrief(A.territory.id); until(() => game.replay, 200); assert.ok(game.replay.moments.length); assert.equal(game.replay.fight.battle.result.winner, 'blue'); game.ui.debrief.close(); assert.equal(game.speed, 1); assert.equal(game.debriefs.length, 0);
});
test('no more than three unread battles are kept', () => {
  frames(30); const t = game.world.territories.map(q => q.id); game.debriefs = t.slice(0, 3).map(id => ({ territory: game.territory(id), name: id, winner: 'red', change: null, loud: false, card: null, saved: { territoryId: id, spec: {}, log: [], tick: 0 } }));
  const f = second(null); f.battle.command('blue', { type: 'begin' }); end(f); until(() => !game.fights.has(f.territory.id), 400); assert.equal(game.debriefs.length, 3); assert.equal(game.debriefs.at(-1).territory, f.territory); game.debriefs = [];
});
test('the price of a battle in one line', () => {
  const b = { spec: { name: 'Stenvale', attacker: 'red' }, result: { winner: 'red', stats: { blue: { killed: 3, wounded: 1 } } } }, change = { losses: { men: 10, wounded: 11 }, retreats: [{ name: 'Task Force Castle', to: 'Margrad' }] };
  assert.equal(outcome(b, change), 'Stenvale is lost. 10 men lost, 11 wounded. Task Force Castle falls back to Margrad.'); assert.equal(outcome({ ...b, result: { ...b.result, winner: 'blue' } }, { losses: { men: 0, wounded: 0 }, retreats: [] }), 'Stenvale has held. No losses.');
  assert.equal(outcome({ ...b, spec: { ...b.spec, attacker: 'blue' } }), 'The attack on Stenvale has failed. 3 men lost, 1 wounded.');
});

// ---------- giving orders ----------
test('orders before Begin are kept, start with it, and a plain right click still places', () => {
  A = campaign(11); enter(A); const [a, b] = blue(A), z = A.battle.sides.blue.zone; game.select(a.id, false); right(...at(A, z.x + z.w / 2, z.y + z.h / 2)); assert.notEqual(a.order.type, 'move');
  key('KeyF', 'f'); assert.equal(game.view.armed, 'ambush'); click(...at(A, a.x + 6, a.y)); assert.equal(a.order.type, 'ambush'); right(...at(A, a.x + 12, a.y), { shiftKey: true }); assert.equal(A.battle.phase, 'deploy');
  game.select(b.id, false); right(...at(A, b.x + 6, b.y), { shiftKey: true }); assert.equal(b.order.type, 'move'); key('Enter', 'Enter'); frames(2); assert.equal(A.battle.phase, 'live'); assert.equal(b.order.type, 'move');
});
test('a drag gives Defend a direction, a click leaves the choice to the squad', () => {
  const [a] = blue(A), seen = []; frames(6); const cmd = A.battle.command.bind(A.battle); A.battle.command = (s, c) => { if (s === 'blue') seen.push(c); return cmd(s, c); };
  game.select(a.id, false); key('KeyD', 'd'); const [x, y] = at(A, a.x + 5, a.y); move(x, y); canvas.dispatch('pointerdown', { clientX: x, clientY: y, pointerId: 1, button: 0 }); move(x, y + 60);
  assert.equal(game.view.aim.order, 'defend'); assert.ok(Math.abs(game.view.aim.facing - Math.PI / 2) < 0.01); assert.equal(game.view.drag, null); canvas.dispatch('pointerup', { clientX: x, clientY: y + 60, pointerId: 1, button: 0 });
  const o = seen.find(c => c.order === 'defend'); assert.ok(Math.abs(o.facing - Math.PI / 2) < 0.01); assert.ok(Math.abs(o.x - a.x - 5) < 0.6 && Math.abs(o.y - a.y) < 0.6, 'the place is where the drag began'); assert.equal(game.view.aim, null); assert.equal(game.view.armed, null);
  seen.length = 0; key('KeyD', 'd'); click(x, y); assert.equal('facing' in seen.find(c => c.order === 'defend'), false);
  key('KeyD', 'd'); move(x, y); canvas.dispatch('pointerdown', { clientX: x, clientY: y, pointerId: 1, button: 0 }); move(x, y + 60); seen.length = 0; key('Escape', 'Escape'); canvas.dispatch('pointerup', { clientX: x, clientY: y + 60, pointerId: 1, button: 0 }); assert.equal(seen.length, 0); assert.deepEqual([...game.view.selected], [a.id], 'Escape lets go of the drag, not of the squad');
  delete A.battle.command;
});
test('squads sent into one house all get a place inside it', () => {
  const m = A.battle.map, area = new Map(); for (const id of m.building) if (id >= 0) area.set(id, (area.get(id) || 0) + 1);
  const house = m.buildings.find(q => area.get(q.id) >= 60 && area.get(q.id) <= 200 && m.buildingAt(q.x + q.w / 2, q.y + q.h / 2) === q.id), squads = blue(A).filter(s => s.kind === 'infantry').slice(0, 3); assert.ok(house);
  game.view.selected.clear(); for (const s of squads) game.view.selected.add(s.id); game.give('move', ...at(A, house.x + house.w / 2, house.y + house.h / 2)); for (const s of squads) assert.equal(m.buildingAt(s.order.x, s.order.y), house.id, s.name);
});
test('the cue says what a right click would do', () => {
  const [a] = blue(A); game.select(a.id, false); const pick = A.view.pick; A.view.pick = () => ({ kind: 'contact', id: 'c9' }); move(700, 400); frames(1); assert.equal(game.view.cue.kind, 'fire'); assert.equal(game.view.cue.contactId, 'c9'); assert.equal(canvas.style.cursor, 'crosshair');
  A.view.pick = () => null; frames(1); assert.equal(game.view.cue.kind, 'move'); assert.equal(canvas.style.cursor, 'default'); game.setArmed('move'); frames(1); assert.equal(game.view.cue, null); game.setArmed(null); game.view.selected.clear(); frames(1); assert.equal(game.view.cue, null); A.view.pick = pick;
});
test('the order bar is deaf for a moment after Begin, the order keys are not', () => {
  A = campaign(17); enter(A); game.view.selected.add(blue(A)[0].id); act.begin(); act.support('smoke'); act.order('move'); assert.equal(game.armedSupport, null); assert.equal(game.view.armed, null);
  game.handlersRef.onClick(700, 300, {}); assert.equal(game.view.selected.size, 1, 'the second half of a double click on Begin clears nothing'); frames(1); key('KeyQ', 'q'); assert.equal(game.view.armed, 'move'); game.setArmed(null); frames(5); act.support('smoke'); assert.equal(game.armedSupport, 'smoke'); game.setSupport(null);
});
test('a squad keeps its key, and the key of a lost squad stays dead', () => {
  const [a, b, c] = blue(A); key('Digit3', '3'); assert.deepEqual([...game.view.selected], [c.id]); if (c.number === undefined) return; b.active = false; key('Digit2', '2'); assert.deepEqual([...game.view.selected], [c.id]); key('Digit1', '1'); assert.deepEqual([...game.view.selected], [a.id]); b.active = true;
});
test('nothing is refused in silence', () => {
  let r = since(() => key('KeyG', 'g')); assert.ok(r.toasts.length && r.heard.includes('deny')); const [a] = blue(A); a.broken = true; game.select(a.id, false); r = since(() => key('KeyX', 'x')); assert.ok(r.toasts.some(t => t.includes('will not listen'))); a.broken = false;
  r = since(() => act.worldCommand({ type: 'move', groupId: 'nobody', to: 'x' })); assert.ok(r.heard.includes('deny')); r = since(() => { key('KeyD', 'd'); game.setArmed(null); }); assert.ok(r.heard.includes('tick'));
});

// ---------- hands and keys ----------
test('a quick press may slip fourteen pixels, a slow one six, and a slow slip pans without a jump', () => {
  const [a] = blue(A), [x, y] = at(A, a.x + 20, a.y + 12), log = [], h = game.input.h, old = { ...h }; for (const k of ['onClick', 'onContext', 'onPan', 'onBox']) h[k] = (...q) => log.push([k, ...q]);
  try {
    press(x, y, x + 10, y, 80); press(x, y, x + 10, y, 80, 2); assert.deepEqual(log.map(l => [l[0], l[1]]), [['onClick', x], ['onContext', x]]); log.length = 0;
    press(x, y, x + 5, y, 600); assert.equal(log[0][0], 'onClick'); log.length = 0; press(x, y, x + 9, y, 600, 2); assert.deepEqual(log, [['onPan', 9, 0]]); log.length = 0; press(x, y, x + 40, y, 60, 2); assert.deepEqual(log, [['onPan', 40, 0]]); log.length = 0; press(x, y, x + 40, y + 9, 60); assert.equal(log[0][0], 'onBox');
  } finally { Object.assign(h, old); }
  frames(10); game.view.selected.clear(); const man = A.battle.soldier(a.soldierIds[0]); press(...at(A, man.x, man.y), ...at(A, man.x, man.y).map(v => v + 7), 400); // on one of its men: the middle of a squad may be an empty spot assert.deepEqual([...game.view.selected], [a.id], 'a very small box is a click');
});
test('plus and minus follow the print, the number row does not', () => {
  assert.equal(keyCode({ key: '+', code: 'BracketRight' }), 'Equal'); assert.equal(keyCode({ key: '-', code: 'Slash' }), 'Minus'); assert.equal(keyCode({ key: '=', code: 'Equal' }), 'Equal'); assert.equal(keyCode({ key: '-', code: 'Digit6' }), 'Digit6'); assert.equal(keyCode({ key: 'Enter', code: 'NumpadEnter' }), 'Enter');
});
test('Escape takes things back one by one, then opens the menu, and closes it again', () => {
  act.setSpeed(2); const [a] = blue(A); game.select(a.id, false); key('KeyQ', 'q'); const esc = () => { key('Escape', 'Escape'); frames(1); };
  esc(); assert.equal(game.view.armed, null); assert.equal(game.view.selected.size, 1); esc(); assert.equal(game.view.selected.size, 0); assert.equal(game.menuOpen, false); esc(); assert.equal(game.menuOpen, true); assert.equal(game.paused, true);
  key('KeyM', 'm'); assert.equal(game.camera.flight, null, 'the game does not listen behind the menu'); esc(); assert.equal(game.menuOpen, false); assert.equal(game.paused, false); assert.equal(game.speed, 2);
});
test('sound, tips and the screen edge are remembered', () => {
  act.setVolume(0.5); act.toggleMute(); act.setTips(false); act.setEdgePan(false); assert.deepEqual((({ volume, muted, tips, edgePan }) => ({ volume, muted, tips, edgePan }))(new Shelf().settings()), { volume: 0.5, muted: true, tips: false, edgePan: false }); act.toggleMute(); act.setVolume(1);
});

// ---------- after the fight ----------
test('Escape closes the debrief and does not open the menu; the replay can be heard at normal speed', () => {
  until(() => A.battle.recorder.duration > 20, 400); end(A); until(() => game.replay, 400); const got = [], consume = game.audio.consume; game.audio.consume = (e, s) => got.push([e, s]);
  try {
    const rec = game.replay.fight.battle.recorder; rec.explosions.push({ t: 3, x: 100, y: 100, r: 5, kind: 'he' }); act.replay({ seek: 0, play: true, speed: 1 }); frames(60); assert.ok(got.length && got.every(([, s]) => s.focused && s.replay)); assert.equal(got.flatMap(([e]) => e).filter(e => e.t === 'explosion' && e.x === 100).length, 1, 'once');
    got.length = 0; act.replay({ seek: 0, play: true, speed: 8 }); frames(20); assert.equal(got.length, 0);
  } finally { game.audio.consume = consume; }
  key('Escape', 'Escape'); frames(1); assert.equal(game.replay, null); assert.equal(game.menuOpen, false);
});
test('a moment about a wrong report brings that one report back, and only while you are at it', () => {
  const r = { fight: A, time: 0, playing: false, speed: 2, enemies: true, about: null, spot: null }, rec = A.battle.recorder, c = { id: 'c1', x: 60, y: 60 }, frame = rec.frames.findIndex(f => f.t >= 6);
  rec.contactIds.push('c1'); for (const f of rec.frames.slice(frame, frame + 6)) f.c = Uint16Array.from([rec.contactIds.length - 1, (60 + 16) * 145, (60 + 16) * 145, 900, 0, 500, 65535, 65535, 65535]); // one report that was never true
  const was = game.replay; game.replay = r; try {
    act.replay({ seek: 7, about: { ...c, time: 8 } }); game.stepReplay(0); assert.equal(r.spot.id, c.id); act.replay({ seek: 7 }); game.stepReplay(0); assert.equal(r.spot, null, 'moving through the replay by hand drops it');
    act.replay({ enemies: false }); assert.equal(r.enemies, false);
  } finally { game.replay = was; }
});
test('the end of the war waits for the battle you command, and for its debrief', () => {
  A = campaign(11); enter(A); act.begin(); frames(10); game.world.finish('red', 'territories'); const r = since(() => frames(20)); assert.equal(game.ended, false); assert.ok(r.toasts.some(t => t.includes('Finish your battle'))); assert.equal(summary(store.get(SAVE_KEY)).over, false);
  end(A); until(() => game.replay, 400); assert.equal(game.ended, false); frames(3); game.ui.debrief.close(); frames(3); assert.equal(game.ended, true); assert.ok(game.ui.end.isOpen);
  assert.equal(summary(store.get(SAVE_KEY)).over, true, 'a reload shows the end again'); game.ui.end.close(); frames(2); assert.equal(store.has(SAVE_KEY), false); game.save(); assert.equal(store.has(SAVE_KEY), false);
});
test('danger is loud', () => {
  act.newGame(11); frames(2); const r = since(() => game.worldEvents([{ t: 'danger', territoryId: 't1', capital: true, tone: 'bad', text: 'The enemy is in Salstead.' }])); assert.deepEqual(r.toasts, ['The enemy is in Salstead.']); assert.ok(r.heard.includes('alert'));
});

// ---------- the map between the panels ----------
test('our capital is never behind a panel, and a card that opens makes room for what it is about', () => {
  const had = game.ui.worldMargins, panel = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 }), left = panel(8, 50, 282, 270), radio = panel(1130, 727, 1432, 892); let rects = [];
  game.ui.worldMargins = () => ({ left: 287, right: 315, top: 50, bottom: 14, rects });
  const seen = t => { const { x, y } = game.camera.toScreen(t.x, t.y); return x > 14 && x < 1426 && y > 50 && y < 886 && !rects.some(r => x > r.x0 - 14 && x < r.x1 + 14 && y > r.y0 - 14 && y < r.y1 + 14); };
  try {
    for (const seed of [11, 23, 8107, 8110, 8121, 8133]) {
      rects = [left, radio, panel(1130, 50, 1432, 250)]; act.newGame(seed); frames(3); const w = game.world, home = w.territory(w.sides.blue.capitalId); assert.ok(seen(home), `${seed}: capital`);
      const g = w.groups.find(q => q.side === 'blue' && !q.move); rects = [left, radio, panel(1130, 50, 1432, 720)]; act.selectGroup(g.id); frames(12); const at = w.territory(g.territoryId); assert.ok(seen(at), `${seed}: ${at.name}`); assert.ok(seen(home), `${seed}: capital with a card open`);
      const { x, y } = game.camera; game.input.call('onPan', 60, 0); frames(20); act.selectGroup(null); frames(2); assert.ok(Math.hypot(game.camera.x - x, game.camera.y - y) < 900, 'and the map stays where the player puts it');
      act.zoomOut(); frames(25); assert.ok(seen(home)); 
    }
  } finally { game.ui.worldMargins = had; }
});
test('nothing threw along the way', () => assert.deepEqual(errors, []));
