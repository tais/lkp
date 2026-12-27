// Round twenty on the screen: the marks at the mouse keep off plates, flags and names, the sign of a hidden squad keeps off numbers and words, the eye and the shield keep off the name
// of the zone, change calmly while the mouse goes on, and a frame never works longer on them than it has to.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, frames, until, at, move, doc, errors } from './game.harness.js';
import { signsOf } from '../src/tactical/foresight.js';
import { Posts } from '../src/render/posts.js';

const v = game.view, act = game.actionsRef, P = () => game.fight.view.posts, foot = f => f.battle.squadsOf('blue').filter(s => s.active && s.kind !== 'vehicle');
const mission = (o = {}, live = true) => { game.startMission({ place: 'village', role: 'attack', size: 'small', troops: 'mixed', enemy: 'even', light: 'day', seed: 7, ...o }); until(() => game.fight && !game.camera.flight); const f = game.fight; if (live) { act.begin(); frames(2); } if (!game.paused) act.togglePause(); frames(2); return f; };
const choose = (...list) => { v.selected.clear(); for (const q of list) v.selected.add(q.id); };
const over = ([a, b, w, h], [c, d, p, q]) => a < c + p && a + w > c && b < d + q && b + h > d, inside = ([a, b, w, h], x, y) => x > a && x < a + w && y > b && y < b + h;
// The marks and the pair of the next frame, as they are drawn: [kind, x, y, size, how clear].
const drawn = () => { const S = P(), G = S.sign, out = []; S.sign = function (c, kind, x, y, size) { if (!/^(eye|shield)/.test(kind)) out.push([kind, x, y, size, c.globalAlpha]); return G.apply(this, arguments); }; frames(1); delete S.sign; return out; };
// What stands on the field in letters of its own: [x, y, w, h] of every name, out of the letters that are really drawn.
const names = f => { const V = f.view, N = V.placeNames, out = []; V.placeNames = function (c) { const F = c.fillText; c.fillText = function (t, x, y) { const w = c.measureText(t).width; out.push([x - w / 2, y - 4, w, 8]); return F.apply(this, arguments); }; N.call(this, c); c.fillText = F; }; frames(1); delete V.placeNames; return out; };
const look = (f, x, y, scale) => { const m = f.battle.map, t = f.territory; game.camera.x = t.x + (x - m.w / 2) / 40; game.camera.y = t.y + (y - m.h / 2) / 40; game.camera.zoom = scale * 40; frames(3); };
const answers = (hides, cover = 0) => [{ squad: { id: 'x' }, noticed: hides ? 18 : 50, places: Array.from({ length: 100 }, (_, i) => ({ x: 9 + i / 50, y: 9, hides: i < hides, hidden: false, cover, watched: 0, noticed: hides ? 18 : 50 })) }];
const feed = fn => { const S = P(), A = Posts.prototype.answer; let n = 0; S.answer = w => { w.out = fn(n++, w); A.call(S, w); }; return () => { delete S.answer; }; }, colours = () => P().pair && P().pair.map(p => p.is);
// A spot of the field with nothing on it and nothing around it.
const free = f => { const { w, h } = f.battle.map; for (let y = 20; y < h - 20; y += 3) for (let x = 20; x < w - 20; x += 3) { const [a, b] = at(f, x, y); if (a > 300 && a < 1000 && b > 150 && b < 600 && !f.view.hits.some(q => over([a - 90, b - 90, 380, 180], [q.x, q.y, q.w, q.h])) && !f.view.pick(a, b)) return [a, b]; } throw new Error('no free spot'); };

test('a mark is not drawn on the plate of an enemy, on a flag or on the line under a plate, and one that only touches the edge stays as it is', () => {
  const f = mission(), V = f.view, q = foot(f)[1]; choose(q); const [x, y] = free(f); move(x, y); frames(14); P().under = () => 1; const all = drawn(); assert.ok(all.length > 2); const [kind, mx, my, size, clear] = all.sort((a, b) => Math.abs(b[1] - x) - Math.abs(a[1] - x))[0], away = mx > x ? 1 : -1, side = d => [away > 0 ? mx + d : mx - d - 60, my - 8, 60, 16];
  const E = V.foes.edges; let box = null, what = {}; V.foes.edges = function (...a) { V.hits.push({ ...what, x: box[0], y: box[1], w: box[2], h: box[3] }); return E.apply(this, a); }; const there = () => drawn().find(m => m[0] === kind && Math.hypot(m[1] - mx, m[2] - my) < 0.5);
  for (const w of [{ kind: 'contact', id: 'c' }, { kind: 'objective', id: 'o' }, {}, { kind: 'squad', id: 's' }]) { what = w; const why = w.kind || 'the line'; box = side(-9); assert.equal(there(), undefined, `${why}: on it`); box = side(1); assert.equal(there(), undefined, `${why}: half on it`); box = side(size / 2 - 1); assert.equal(there()?.[4], clear, `${why}: beside it`); }
  what = { kind: 'plan', id: 0 }; box = [mx - 15, my - 15, 30, 30]; assert.equal(there()?.[4], clear, 'opening fire is no plate'); delete V.foes.edges; delete P().under;
});
test('no mark lies in the letters of a place or a flag, wherever the mouse is', () => {
  let near = 0, n = 0; for (const o of [{ seed: 7 }, { place: 'urban', seed: 4 }]) { const f = mission(o), b = f.battle, m = b.map; choose(...foot(f).slice(0, 3)); const spots = [...b.objectives.map(o => [o.x, o.y - o.r]), ...m.buildings.filter(q => q.name).slice(0, 10).map(q => [q.x + q.w / 2, q.y + q.h - 2])];
    for (const [x, y] of spots) { look(f, x, y, 7); const [a, c] = at(f, x, y); if (f.view.onPlate(a, c)) continue; move(a, c); frames(20); if (!v.posts) continue; const words = [...names(f), ...f.view.hits.filter(h => h.kind === 'objective').map(h => [h.x, h.y, h.w, h.h])], marks = drawn(); n += marks.length;
      near += P().list.filter(q => words.some(w => inside(w, f.view.X(q.x), f.view.Y(q.y)))).length; for (const [k, mx, my, , clear] of marks) for (const w of words) assert.ok(!inside(w, mx, my), `${k} at ${mx.toFixed()}, ${my.toFixed()}, ${clear}`); } }
  assert.ok(near > 3 && n > 60, `${near} places under words, ${n} marks`);
});
test('the sign of a hidden squad lies on no number, whoever shares the plate', () => {
  const f = mission({ size: 'large', seed: 9 }, false), O = f.view.ours, Q = O.plate, E = O.eye, z = f.battle.sides.blue.zone, H = game.readHid; choose(); move(5, 500); game.readHid = () => { v.hid = new Set(f.battle.squadsOf('blue').map(q => q.id)); }; let on = null, n = 0, shared = 0;
  O.plate = function (c, o, x, y, w, how) { on = [w, how.one]; Q.apply(this, arguments); on = null; }; O.eye = function (c, x, y, w, h) { if (!on) return; n++; if (!on[1]) shared++; assert.ok(y + h <= 1 || y >= 17 || x >= on[0], `${x} ${y} on a plate of ${on[0]}`); };
  for (const scale of [6, 3.4, 2.6]) for (const u of [0.2, 0.5, 0.8]) { look(f, z.x + z.w * u, z.y + z.h * u, scale); frames(5); } delete O.plate; delete O.eye; game.readHid = H; assert.ok(shared > 40 && n > shared, `${n} ${shared}`);
});
test('beside a plate the sign covers no word of the map and no other plate, on a shared plate it goes to the other edge, and it does not hop', () => {
  const f = mission(), V = f.view, O = V.ours, q = foot(f)[1], ctx = doc.createElement('canvas').getContext('2d'), E = O.eye, { hits, words, pan } = V, own = { kind: 'squad', id: q.id, x: 280, y: 300, w: 40, h: 18 }; let got = null; O.eye = (c, ...a) => { got = a; }; O.k = 1; V.pan = [0, 0];
  const where = (h, w, one = true, foot = 340, anew = true) => { V.hits = [own, ...h]; V.words = w; if (anew) O.signs.clear(); O.plate(ctx, { q, r: { x: 300, y: foot }, sel: false, hover: false, all: 5, up: 5, mark: null, hid: true }, 280, 300, 40, { sign: true, one }); return got[0] >= 40 ? 'side' : got[1] < 0 ? 'top' : 'foot'; };
  const right = [322, 304, 40, 10], above = [270, 285, 60, 12], plate = ([x, y, w, h]) => ({ kind: 'squad', id: 'other', x, y, w, h });
  assert.equal(where([], []), 'side'); assert.equal(where([], [right]), 'top', 'a name'); assert.equal(where([plate(right)], []), 'top', 'a plate'); assert.equal(where([{ kind: 'objective', id: 'o', x: 322, y: 304, w: 40, h: 10 }], []), 'top', 'a flag'); assert.equal(where([plate(above)], [right]), 'foot'); assert.equal(where([plate(above)], [], false), 'foot', 'shared, with a plate above it'); assert.equal(where([], [], false), 'top'); assert.equal(where([], [], false, 260), 'foot', 'their arrow is on the upper edge');
  assert.equal(where([], [right]), 'top'); assert.equal(where([], [[338, 304, 40, 10]], true, 340, false), 'top', 'the name is hardly out of the way'); assert.equal(where([], [[342, 304, 40, 10]], true, 340, false), 'side', 'now it is'); assert.equal(where([], [[338, 304, 40, 10]], true, 340, false), 'side'); O.eye = E; Object.assign(V, { hits, words, pan }); O.signs.clear();
});
test('before the battle the name of the zone is never written over the eye and the shield', () => {
  const f = mission({ size: 'large', seed: 9 }, false), z = f.battle.sides.blue.zone, V = f.view; look(f, z.x + z.w / 2, z.y + z.h / 2, 8); choose(...foot(f).slice(0, 2)); let n = 0; const [{ x, y, text }] = V.zoneNames, w = Math.ceil(V.widthOf(doc.createElement('canvas').getContext('2d'), text, 14) * 18 / 14), name = [x - w / 2, y - 8, w, 16];
  for (let dx = -90; dx <= 60; dx += 15) for (const dy of [-36, -24, -12, 0, 12, 30]) { move(x + dx, y + dy); frames(16); const now = V.zoneNames[0]; assert.deepEqual([now.x, now.y], [x, y]); if (!P().box) continue; n++; assert.ok(!over([...P().box, 38, 31], name), `${dx} ${dy}`); } assert.ok(n > 30, `${n}`);
});
test('while the mouse goes on a colour stays at least 1.2 s, a short answer changes nothing, and at rest the signs say soon what the marks say', () => {
  const f = mission(), q = foot(f)[1]; choose(q); const [x, y] = free(f); let now = answers(0, 0), n = 0, clock = 0, last = -9; const end = feed(() => now), turns = []; move(x, y); frames(14); assert.deepEqual(colours(), [0, 0]); let was = colours().join();
  const go = (s, fn) => { for (let i = 0; i < s * 50; i++) { now = fn(i * 0.02); move(x + 0.8 * ++n, y); frames(1, 20); clock += 0.02; const c = colours().join(); if (c !== was) { turns.push(clock - last); last = clock; } was = c; } };
  go(3, t => (t % 1 < 0.4 ? answers(100, 0.6) : answers(0, 0))); assert.equal(turns.length, 0, 'a house of 0.4 s'); go(6, t => (t % 1.6 < 0.8 ? answers(100, 0.6) : answers(0, 0))); assert.ok(turns.length > 1, 'it does follow'); assert.ok(turns.slice(1).every(t => t > 1.18), turns.map(t => t.toFixed(2)).join(' '));
  now = answers(0, 0); frames(120, 20); assert.deepEqual(colours(), [0, 0]); go(0.3, () => answers(100, 0.6)); assert.deepEqual(colours(), [0, 0], 'on its way'); let t = 0; while (colours().join() !== '2,2' && t < 3) { frames(1, 20); t += 0.02; } assert.ok(t < 0.7, `${t.toFixed(2)} s: it was on its way already and does not wait like better news under a mouse at rest`);
  end(); frames(60, 20); const s = signsOf(P().asked.out); assert.deepEqual(colours(), [s.eye, s.shield]);
});
test('many squads are worked out over more frames when they take long, one a frame at least, and it is the same answer', () => {
  const f = mission({ size: 'large', troops: 'infantry', seed: 9 }), list = foot(f).slice(1, 13); assert.equal(list.length, 12); choose(...list); const S = P(), real = performance.now, [x, y] = free(f); let t = 0, slow = 0; const most = pace => { slow = pace; move(5, 5); frames(5); move(x, y); let max = 0, n = 0; for (let i = 0; i < 60 && (S.work || !n || i < 20); i++) { const had = S.work ? S.work.out.length : 0, w = S.work; frames(1); const now = S.work && S.work === w ? S.work.out.length - had : 0; max = Math.max(max, now); if (S.asked) n++; } return [max, JSON.stringify(S.list.filter(m => !m.gone).map(m => [m.kind, m.tx, m.ty]).sort())]; };
  performance.now = () => (t += slow); try { const [quick, a] = most(0), [late, b] = most(2); assert.equal(quick, 4); assert.equal(late, 1); assert.equal(a, b); assert.ok(a.length > 200); } finally { performance.now = real; } assert.equal(errors.length, 0, errors[0]);
});
