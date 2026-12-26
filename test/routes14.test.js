// The colours and lines of orders: the same everywhere, never by colour alone, thick for the chosen ones and calm for the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ORDERS, ORDER_COLORS } from '../src/data/units.js';
import { SELECTED } from '../src/core/constants.js';
import { Routes, LEVEL, wayOf } from '../src/render/routes.js';
import { RED_PENCIL } from '../src/render/pencil.js';

// A context that remembers every stroke and fill with its colour, width, dash and the points of its path.
function paper() {
  const st = { globalAlpha: 1, lineWidth: 1, strokeStyle: '', fillStyle: '', dash: [], lineDashOffset: 0 }, out = [], stack = []; let path = [];
  const note = kind => out.push({ kind, col: kind === 'stroke' ? st.strokeStyle : st.fillStyle, w: st.lineWidth, dash: st.dash, off: st.lineDashOffset, a: st.globalAlpha, path });
  const own = { out, save() { stack.push({ ...st }); }, restore() { Object.assign(st, stack.pop()); }, setLineDash(d) { st.dash = d; }, beginPath() { path = []; }, moveTo(x, y) { path.push([x, y, true]); }, lineTo(x, y) { path.push([x, y]); }, closePath() {}, arc(x, y, r) { assert.ok(r >= 0); path.push([x, y]); }, stroke() { note('stroke'); }, fill() { note('fill'); }, fillText(t) { out.push({ kind: 'text', t }); } };
  return new Proxy(own, { get: (o, k) => (k in o ? o[k] : st[k]), set: (o, k, v) => { st[k] = v; return true; } });
}
const squad = (id, o = {}) => ({ id, side: 'blue', active: true, x: 20, y: 30, facing: 0, settled: false, queue: [], order: { type: 'hold', done: true }, ...o });
function field(squads, scale = 10) {
  const b = { phase: 'live', squads, squad: id => squads.find(q => q.id === id), map: { inside: () => true } };
  const v = { battle: b, base: 1, w: 1440, h: 900, xf: { scale }, man: scale, time: 1, dt: 0.05, symbols: 0, brief: false, placed: [], marks: new Map(), motion: new Map(), notes: [], X: x => x * scale, Y: y => y * scale, sight: () => ({ id: 'm', reach: 1, blind: false }), reachOf: () => 300, mouseNote(c, t) { this.notes.push(t); }, box: q => ({ x: q.x * scale, y: q.y * scale, x0: q.x * scale - 25, x1: q.x * scale + 25, y0: q.y * scale - 15, y1: q.y * scale + 15 }) };
  const r = v.routes = new Routes(v), look = view => { const c = paper(); r.draw(c, { selected: new Set(), ...view }); return c.out; }; return { b, v, r, look };
}
const go = (type, x = 60, y = 30, o = {}) => ({ type, x, y, facing: null, done: false, path: null, ...o }), COLORS = Object.values(ORDER_COLORS), inks = out => [...new Set(out.map(q => q.col).filter(c => COLORS.includes(c)))], lines = (out, col) => out.filter(q => q.kind === 'stroke' && q.col === col), one = new Set(['A']);
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), far = (p, q) => Math.hypot(...rgb(p).map((v, i) => v - rgb(q)[i])), light = h => { const [r, g, b] = rgb(h); return 0.3 * r + 0.59 * g + 0.11 * b; };

test('every order has a colour, none of them close to another or to what already means something', () => {
  for (const k in ORDERS) assert.match(ORDER_COLORS[k], /^#[0-9a-f]{6}$/); assert.ok(ORDER_COLORS.hold);
  const all = Object.entries(ORDER_COLORS); for (const [k, c] of all) { for (const [n, d] of all) if (n !== k) assert.ok(far(c, d) > 70, `${k} and ${n}: ${far(c, d) | 0}`); for (const [d, least] of [[SELECTED, 55], [RED_PENCIL, 55], ['#f4694f', 40]]) assert.ok(far(c, d) > least, `${k} and ${d}: ${far(c, d) | 0}`); }
  assert.ok(light(SELECTED) - light(ORDER_COLORS.sneak) > 50, 'the ochre is much darker than the selection'); assert.ok(light(ORDER_COLORS.move) - light(ORDER_COLORS.defend) > 40, 'and the two blues differ in the dark as well');
});
test('the way of an order is drawn in its colour and no other', () => {
  for (const type of Object.keys(ORDERS)) assert.deepEqual(inks(field([squad('A', { order: go(type) })]).look({ selected: one })), [ORDER_COLORS[type]], type);
});
test('and in a way of its own, for whoever cannot tell the colours apart', () => {
  const draw = type => field([squad('A', { order: go(type) })]).look({ selected: one }), way = type => lines(draw(type), ORDER_COLORS[type])[0], heads = type => draw(type).filter(q => q.kind === 'fill').reduce((n, q) => n + q.path.filter(p => p[2]).length, 0);
  assert.equal(way('move').dash.length, 0); assert.equal(heads('move'), 1); assert.ok(heads('fast') > 5, 'arrow heads along it'); assert.equal(way('sneak').dash.length, 2); assert.equal(way('sneak').w, way('move').w); assert.ok(way('fire').w < way('move').w); assert.equal(heads('fire'), 0, 'fire ends in a mark, not in an arrow');
  const pieces = type => draw(type).filter(q => q.kind === 'fill').at(-1).path.filter(p => p[2]).length; assert.equal(pieces('defend'), 2, 'one band and its arrow'); assert.equal(pieces('ambush'), 6, 'a broken one');
});
test('chosen squads are thick, the one under the mouse is in between, the rest is thin and faded', () => {
  const S = field([squad('A', { order: go('move') })]), at = view => lines(S.look(view), ORDER_COLORS.move)[0], rest = at({}), over = at({ hoverSquad: 'A' }), sel = at({ selected: one }), back = at({ selected: one, armed: 'fast' });
  assert.ok(sel.w >= 5 && sel.w > over.w && over.w > rest.w); assert.ok(sel.a === 1 && over.a < 1 && rest.a < over.a && rest.a <= 0.5); assert.ok(back.w < sel.w && back.a < sel.a, 'it steps back while a new order is in hand'); assert.ok(LEVEL.hand.w > LEVEL.chosen.w);
  const edge = S.look({ selected: one }).find(q => q.kind === 'stroke'); assert.ok(edge.w > sel.w && !COLORS.includes(edge.col), 'on a dark edge');
  const two = field([squad('A', { order: go('move') }), squad('B', { y: 50, order: go('move', 60, 50) }), squad('C', { y: 70, order: go('move', 60, 70) })]); assert.deepEqual(lines(two.look({ selected: new Set(['A', 'C']) }), ORDER_COLORS.move).map(q => q.w > 4), [false, true, true], 'every chosen one is clear, and they lie on top');
});
test('a chain shows every leg in its own colour, and at the end what they do there', () => {
  const S = field([squad('A', { order: go('move', 40, 30), queue: [go('fast', 60, 30), go('sneak', 60, 50), go('ambush', 40, 60, { facing: 1.2 })] })]), seen = [], A = S.r.arc; S.r.arc = function (c, x, y, R, face, type, L) { seen.push([x, y, face, type]); return A.call(this, c, x, y, R, face, type, L); };
  assert.deepEqual(inks(S.look({ selected: one })), ['move', 'fast', 'sneak', 'ambush'].map(k => ORDER_COLORS[k])); assert.deepEqual(seen, [[400, 600, 1.2, 'ambush']]);
});
test('a squad in place shows one arc, outside its men and on the side it looks at', () => {
  for (const face of [0, 1, 2.5, -1.57]) {
    const S = field([squad('A', { settled: true, facing: face, order: go('defend', 20, 30) })]), out = S.look({}), band = out.filter(q => q.kind === 'fill'); assert.equal(band.length, 1); assert.equal(band[0].col, ORDER_COLORS.defend);
    const mid = band[0].path.reduce((n, p) => [n[0] + p[0] / band[0].path.length, n[1] + p[1] / band[0].path.length], [0, 0]), dx = mid[0] - 200, dy = mid[1] - 300; assert.ok(Math.cos(Math.atan2(dy, dx) - face) > 0.97, `${face}`); assert.ok(Math.hypot(dx, dy) < 50, 'close to them'); assert.ok(!out.some(q => q.kind === 'stroke' && COLORS.includes(q.col)), 'no straight sides');
  }
});
test('a squad that only holds says which way it looks when it is asked, and nothing otherwise', () => {
  const S = field([squad('A')]); assert.deepEqual(S.look({}), []); assert.deepEqual(inks(S.look({ selected: one })), [ORDER_COLORS.hold]); S.b.squads[0].order = { type: 'retreat', x: 1, y: 1 }; assert.deepEqual(S.look({ selected: one }), []); S.b.squads[0].side = 'red'; assert.deepEqual(S.look({ selected: one }), []);
});
test('the order in hand has the same colour and is the thickest', () => {
  for (const type of ['move', 'fast', 'sneak', 'smoke', 'defend', 'ambush', 'fire']) { const S = field([squad('A')]), c = paper(); S.r.hand(c, { selected: one, armed: type, mouse: { sx: 700, sy: 300 } }, 70, 30); assert.deepEqual(inks(c.out), [ORDER_COLORS[type]], type); if (type === 'move') assert.equal(lines(c.out, ORDER_COLORS.move)[0].w, LEVEL.hand.w); }
  const S = field([squad('A')]), c = paper(); S.v.sight = () => ({ id: 'm', reach: 0.5, blind: false }); S.r.hand(c, { selected: one, armed: 'fire', mouse: { sx: 700, sy: 300 } }, 70, 30); assert.ok(lines(c.out, RED_PENCIL).length === 2 && lines(c.out, ORDER_COLORS.fire).length === 1, 'red from where the bullets stop'); assert.deepEqual(S.v.notes, ['no clear shot from here']);
  const none = paper(); S.r.hand(none, { selected: new Set(), armed: 'move', mouse: { sx: 1, sy: 1 } }, 0, 0); assert.deepEqual(none.out, []);
});
test('dashes and arrow heads lie still on the ground while the squad walks', () => {
  const dash = x => { const q = squad('A', { x, order: go('sneak', 90, 30) }), l = lines(field([q]).look({ selected: one }), ORDER_COLORS.sneak)[0], P = l.dash[0] + l.dash[1]; return (((l.path[0][0] - l.off) % P) + P) % P; }; assert.ok(Math.abs(dash(20) - dash(23.7)) < 0.01);
  const heads = x => field([squad('A', { x, order: go('fast', 90, 30) })]).look({ selected: one }).filter(q => q.kind === 'fill')[0].path.filter(p => p[2]).map(p => Math.round(p[0])); assert.deepEqual(heads(23.7), heads(20).slice(0, heads(23.7).length));
});
test('corners are round, and a way that is hardly there is no trouble', () => {
  const a = wayOf([[0, 0], [100, 0], [100, 100]]); assert.deepEqual([a[0], a[1], a.at(-2), a.at(-1)], [0, 0, 100, 100]); for (let i = 0; i < a.length; i += 2) assert.ok(Math.hypot(a[i] - 100, a[i + 1]) > 3, 'not through the corner itself'); assert.ok(Math.abs(wayOf([[0, 0], [100, 0]], 30)[0] - 30) < 0.01);
  for (const p of [[[5, 5], [5, 5]], [[5, 5]], [[5, 5], [6, 5], [5, 5]]]) assert.ok(wayOf(p, 20).every(Number.isFinite)); for (const x of [20, 20.1, 21]) field([squad('A', { order: go('fast', x, 30, { path: [{ x, y: 30 }] }) })]).look({ selected: one });
});
